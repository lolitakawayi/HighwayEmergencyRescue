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
import {
  DETOUR_KM,
  DETOUR_SPEED_KMH,
  TUNNEL_BRIDGE_DELAY_MIN,
  TUNNEL_BRIDGE_EXTRA_KM,
  CONTROL_SETUP_MIN,
} from '../model/config.js';

/** 在若干备选方案中按策略挑出最优的一条（自研择优，替代依赖地图自带排序） */
function pickBest(alternatives, policy) {
  if (!alternatives || !alternatives.length) return null;
  if (policy === 'distance') {
    return alternatives.reduce((m, r) => (r.distance_m < m.distance_m ? r : m));
  }
  if (policy === 'highway') {
    // 高速优先：优先选取“高速路段里程占比”更高的方案；占比相同时取耗时更短者。
    // 与 time 策略的区别就体现在这里——time 只看耗时，highway 看高速占比。
    const ratio = (r) => (r && r.distance_m ? (r.highway_m || 0) / r.distance_m : 0);
    return alternatives.reduce((m, r) => {
      const rm = ratio(r);
      const mm = ratio(m);
      if (rm !== mm) return rm > mm ? r : m;
      return r.duration_s < m.duration_s ? r : m;
    });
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

/** 估算交通管制绕行的额外耗时（分钟）——参数见 config.js */
function estimateControlDelayMin() {
  return Math.round((DETOUR_KM / DETOUR_SPEED_KMH) * 60);
}

/** 计算交巡警最早到达时刻（分钟）；无可用交巡警资源时返回 -1 */
function earliestTrafficArrivalMin(assignments) {
  const times = assignments
    .filter((a) => a.depot && a.request.type === 'traffic' && a.route)
    .map((a) => (PREP_TIME_MIN.traffic || 0) + a.route.duration_s / 60);
  return times.length ? Math.min(...times) : -1;
}

/**
 * 按医院床位容量为救护车分配转运目标医院，实现真正的“分流”。
 * 医院候选已按（创伤中心 → 床位 → 距离）排序，这里顺着候选顺序装满一家再装下一家，
 * 避免所有救护车都只去第一家医院，与现场评估的“床位不足则分流”文案保持一致。
 * @returns {Array} 与 medicalAssignments 一一对应的目标医院数组（可能为 undefined 项）
 */
function allocateTransfers(medicalAssignments, hospitalCandidates, injured) {
  const targets = new Array(medicalAssignments.length);
  if (!medicalAssignments.length || !hospitalCandidates.length) return targets;

  // 每辆救护车平均承载的伤员数；伤员数为 0 或缺失时按每车 1 名计，保证仍能生成转运目标
  const perAmbulance = injured > 0 ? Math.max(1, Math.ceil(injured / medicalAssignments.length)) : 1;
  const usedBeds = new Map();
  let hi = 0;

  medicalAssignments.forEach((_, i) => {
    // 跳过已满员的医院，把伤员分流到下一家有富余床位的医院
    while (hi < hospitalCandidates.length) {
      const h = hospitalCandidates[hi];
      const cap = Math.max(0, Number(h.beds) || 0);
      const used = usedBeds.get(h.id) || 0;
      if (cap > 0 && used + perAmbulance > cap) {
        hi += 1;
        continue;
      }
      break;
    }
    // 所有医院都装不下时退到最后一家（超出容量，实际应协调加床或转院）
    if (hi >= hospitalCandidates.length) hi = hospitalCandidates.length - 1;
    const h = hospitalCandidates[hi];
    usedBeds.set(h.id, (usedBeds.get(h.id) || 0) + perAmbulance);
    targets[i] = h;
  });

  return targets;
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
 * @param {Array} [p.requirements] 自定义救援需求（决策面板产出，覆盖默认派生）
 * @param {Record<string,string>} [p.transferOverrides] 救护车→医院 手动指定映射
 */
export async function runScheduler({
  scenario,
  depots,
  hospitals,
  algorithm = 'greedy',
  routePolicy = 'time',
  goal = 'keyArrival',
  control = true,
  requirements = null,
  transferOverrides = null,
}) {
  // 事故类型/严重程度/桥隧/并发 → 救援需求；P2 阶段调度员手动调整后以自定义需求为准
  const requests = requirements || deriveRequirements(scenario, goal);
  const assignments = selectUnits(depots, requests, algorithm, goal, scenario);

  // 医疗资源关联医院候选（按可接收伤情与距离排序）
  const medicalLinked = assignments
    .filter((a) => a.depot && a.request.type === 'medical')
    .flatMap((a) => a.depot.linked_hospitals || []);
  const hospitalCandidates = matchHospitals(scenario, hospitals, medicalLinked);

  const accident = [scenario.lng, scenario.lat];

  // 预先为“已匹配到驻点”的救护车分配各自的目标医院（按床位容量分流）
  const medicalAssignments = assignments.filter((a) => a.depot && a.request.type === 'medical');
  const hospitalTargets = allocateTransfers(medicalAssignments, hospitalCandidates, scenario.injured || 0);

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

    // 桥隧通行影响：前往事故地点需经过桥梁/隧道时，所有救援单元均受
    // 通行效率下降影响，叠加额外耗时与等效绕行距离。
    if (scenario.via_tunnel_bridge && a.route) {
      a.tunnelBridgeDelayMin = TUNNEL_BRIDGE_DELAY_MIN;
      a.route.duration_s += TUNNEL_BRIDGE_DELAY_MIN * 60;
      a.route.distance_m += Math.round(TUNNEL_BRIDGE_EXTRA_KM * 1000);
    }

    // 医疗资源：规划伤员转运路线（事故点 → 各自的目标医院）
    if (a.request.type === 'medical' && hospitalCandidates.length && a.route) {
      const idx = medicalAssignments.indexOf(a);
      const hosp = idx >= 0 ? hospitalTargets[idx] : hospitalCandidates[0];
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

  // 调度员手动指定的伤员转运医院（P2 决策面板产出）：覆盖默认床位分流结果。
  // 指定医院的转运路线与到达路线相互独立，不受“管制等待”影响（转运由现场出发）。
  if (transferOverrides && typeof transferOverrides === 'object') {
    for (const a of assignments) {
      if (!a.depot || a.request.type !== 'medical') continue;
      const hid = transferOverrides[a.unit.id];
      if (!hid) continue;
      const hosp = hospitals.find((h) => h.id === hid);
      if (!hosp) continue;
      const trRes = await mapService.queryRoutes(accident, [hosp.lng, hosp.lat], { policy: routePolicy });
      a.transfer = { hospital: hosp, route: pickBest(trRes.alternatives, routePolicy), routeSource: trRes.source };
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