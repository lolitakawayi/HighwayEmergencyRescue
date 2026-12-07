/**
 * 调度编排器（业务层核心）。
 * 串起“需求派生 → 单元匹配 → 路线查询 → 转运规划”，产出一份完整的调度计划 plan。
 *
 * 这里调用的是地图适配层 mapService 的统一接口，只拿到归一化的路径数据，
 * 不接触任何 AMap 对象。
 */
import { deriveRequirements } from './requirement.js';
import { selectUnits } from './unitSelector.js';
import { matchHospitals } from '../model/entities.js';
import { mapService } from '../map/mapAdapter.js';
import { PREP_TIME_MIN } from '../model/types.js';

/** 在若干备选方案中按策略挑出最优的一条（自研择优，替代依赖地图自带排序） */
function pickBest(alternatives, policy) {
  if (!alternatives || !alternatives.length) return null;
  if (policy === 'distance') {
    return alternatives.reduce((m, r) => (r.distance_m < m.distance_m ? r : m));
  }
  return alternatives.reduce((m, r) => (r.duration_s < m.duration_s ? r : m));
}

/** 简单并发限制器，避免同时发起过多路径请求 */
async function runWithConcurrency(tasks, limit = 3) {
  const results = new Array(tasks.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (cursor < tasks.length) {
      const i = cursor++;
      results[i] = await tasks[i]();
    }
  });
  await Promise.all(workers);
  return results;
}

// 交通管制绕行示意参数：绕行点偏离事故点约 2~3 公里，去程加回程合计多绕约
// 5 公里，按救援车辆在高速上的平均速度 40 km/h 估算，约增加 8 分钟绕行耗时。
const DETOUR_KM = 5;
const DETOUR_SPEED_KMH = 40;

/** 估算交通管制绕行的额外耗时（分钟） */
function estimateControlDelayMin() {
  return Math.round((DETOUR_KM / DETOUR_SPEED_KMH) * 60);
}

// 交巡警到场后完成交通管制、打开“允许进入作业区”开关所需的时间（分钟）。
// 与 timeline.js 中“交巡警开始实施交通管制”的时间口径保持一致。
const CONTROL_SETUP_MIN = 1;

/** 计算交巡警最早到达时刻（分钟）；无可用交巡警资源时返回 -1 */
function earliestTrafficArrivalMin(assignments) {
  const times = assignments
    .filter((a) => a.depot && a.request.type === 'traffic' && a.route)
    .map((a) => (PREP_TIME_MIN.traffic || 0) + a.route.duration_s / 60);
  return times.length ? Math.min(...times) : -1;
}

/**
 * 执行一次完整调度。
 * @param {object} p
 * @param {object} p.scenario 事故场景
 * @param {Array} p.depots 救援驻点
 * @param {Array} p.hospitals 医院
 * @param {'greedy'|'priority'} p.algorithm 调度算法
 * @param {'time'|'distance'|'highway'|'congestion'} p.routePolicy 路线策略
 * @param {'keyArrival'|'towingCompletion'|'cost'} p.goal 调度目标
 * @param {boolean} p.control 是否启用交通管制绕行影响
 */
export async function runScheduler({
  scenario,
  depots,
  hospitals,
  algorithm = 'greedy',
  routePolicy = 'time',
  goal = 'keyArrival',
  control = true,
}) {
  const requests = deriveRequirements(scenario, goal);
  const assignments = selectUnits(depots, requests, algorithm, goal, scenario);

  // 医疗资源关联医院候选（按可接收伤情与距离排序）
  const medicalLinked = assignments
    .filter((a) => a.depot && a.request.type === 'medical')
    .flatMap((a) => a.depot.linked_hospitals || []);
  const hospitalCandidates = matchHospitals(scenario, hospitals, medicalLinked);

  const accident = [scenario.lng, scenario.lat];

  const tasks = assignments.map((a) => async () => {
    if (!a.depot) return a; // 无可用资源，保留为空

    const from = [a.depot.lng, a.depot.lat];
    const isTraffic = a.request.type === 'traffic';

    // 交通管制绕行：不再用“事故点偏移得到的示意点”当途经点算路——该点通常
    // 不在道路上，会导致地图服务算路失败或返回直线，从而画出两点长直线。
    // 改为先计算正常沿道路的路线，再叠加一段示意性绕行耗时体现管制影响。
    const affectedByControl = control && !isTraffic;

    const routeRes = await mapService.queryRoutes(from, accident, { policy: routePolicy });
    a.route = pickBest(routeRes.alternatives, routePolicy);
    a.routeSource = routeRes.source;
    a.routeReason = routeRes.reason;

    if (affectedByControl && a.route) {
      const detourMin = estimateControlDelayMin();
      a.controlDelayMin = detourMin;
      a.route.duration_s += detourMin * 60;
      a.route.distance_m += Math.round(DETOUR_KM * 1000);
    }

    // 医疗资源：规划伤员转运路线（事故点 → 医院）
    if (a.request.type === 'medical' && hospitalCandidates.length && a.route) {
      const hosp = hospitalCandidates[0];
      const trRes = await mapService.queryRoutes(accident, [hosp.lng, hosp.lat], { policy: routePolicy });
      const tr = pickBest(trRes.alternatives, routePolicy);
      a.transfer = { hospital: hosp, route: tr, routeSource: trRes.source };
    }

    return a;
  });

  await runWithConcurrency(tasks, 3);

  // 安全约束（硬性规则，不依赖“管制绕行”开关）：现场遵循“先期管控、后进入
  // 作业”。交巡警必须先到场并完成交通管制后，其余资源才被允许进入作业区。
  // 因此凡早于“管制就绪时刻”到达的非交巡警资源，均需在作业区外等待，
  // 等待时长计入其到达时间，并单独量化“等待管制 +X 分钟”。
  const trafficArrivalMin = earliestTrafficArrivalMin(assignments);
  if (trafficArrivalMin >= 0) {
    const controlReadyMin = trafficArrivalMin + CONTROL_SETUP_MIN;
    for (const a of assignments) {
      if (!a.depot || !a.route || a.request.type === 'traffic') continue;
      const ownArriveMin = (PREP_TIME_MIN[a.request.type] || 0) + a.route.duration_s / 60;
      if (ownArriveMin < controlReadyMin) {
        const waitMin = controlReadyMin - ownArriveMin;
        a.entryWaitMin = Math.round(waitMin * 10) / 10;
        a.route.duration_s += waitMin * 60;
      }
    }
  }

  const mapSource = assignments.some((a) => a.routeSource === 'live') ? 'live' : 'estimate';

  return {
    scenario,
    algorithm,
    routePolicy,
    goal,
    control,
    requests,
    assignments,
    hospitalCandidates,
    mapSource,
  };
}