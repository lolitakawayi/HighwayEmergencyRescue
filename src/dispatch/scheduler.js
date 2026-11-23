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
  // 交通管制绕行点：以事故点偏移得到的示意绕行区（仅用于演示绕行影响）
  const detourPoint = control ? [scenario.lng + 0.02, scenario.lat - 0.015] : null;

  const tasks = assignments.map((a) => async () => {
    if (!a.depot) return a; // 无可用资源，保留为空

    const from = [a.depot.lng, a.depot.lat];
    const isTraffic = a.request.type === 'traffic';
    const waypoints = detourPoint && !isTraffic ? [detourPoint] : [];

    const routeRes = await mapService.queryRoutes(from, accident, { policy: routePolicy, waypoints });
    a.route = pickBest(routeRes.alternatives, routePolicy);
    a.routeSource = routeRes.source;
    a.routeReason = routeRes.reason;

    // 量化交通管制影响：与不绕行方案比较
    if (waypoints.length) {
      const baseRes = await mapService.queryRoutes(from, accident, { policy: routePolicy, waypoints: [] });
      const base = pickBest(baseRes.alternatives, routePolicy);
      if (a.route && base) {
        a.controlDelayMin = Math.max(0, Math.round((a.route.duration_s - base.duration_s) / 60));
      }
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