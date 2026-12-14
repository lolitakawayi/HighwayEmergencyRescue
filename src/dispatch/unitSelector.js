/**
 * 救援单元选择（业务层）。
 * 从驻点资源池中为每条救援需求挑选“派哪个驻点的哪个单元”。
 *
 * 只使用纯几何距离（球面距离）作为“就近”依据，不直接访问地图服务；
 * 真正的道路距离与耗时由 scheduler 通过地图适配层计算。
 */
import { haversineMeters } from '../model/geo.js';

// 各调度目标下的资源类型优先级（数值为顺序，越小越先被满足）
const GOAL_ORDER = {
  keyArrival: ['fire', 'medical', 'traffic', 'maintenance', 'towing'],
  towingCompletion: ['towing', 'fire', 'medical', 'traffic', 'maintenance'],
  cost: ['traffic', 'towing', 'medical', 'fire', 'maintenance'],
};

function typeRank(type, goal) {
  const arr = GOAL_ORDER[goal] || GOAL_ORDER.keyArrival;
  const i = arr.indexOf(type);
  return i === -1 ? 99 : i;
}

/**
 * 把驻点数组展开为“可用单元池”。
 */
function buildUnitPool(depots) {
  const pool = [];
  for (const d of depots) {
    for (const u of d.units || []) {
      pool.push({ unit: u, depot: d, used: false });
    }
  }
  return pool;
}

/**
 * 从单元池里为某条需求挑一个单元：
 * 1. 只取同类型且未占用的单元；
 * 2. 优先精确匹配装备，匹配不到则退化为任意同类型单元；
 * 3. 按到事故点的直线距离升序取最近者。
 */
function pickNearest(pool, req, accident) {
  const candidates = pool.filter((p) => !p.used && p.depot.type === req.type);
  if (!candidates.length) return null;
  const exact = candidates.filter((p) => p.unit.equipment === req.equipment);
  const list = exact.length ? exact : candidates;
  list.sort(
    (a, b) =>
      haversineMeters([a.depot.lng, a.depot.lat], accident) -
      haversineMeters([b.depot.lng, b.depot.lat], accident)
  );
  return list[0];
}

/** 某需求当前还可选的同类型未占用单元数（贪心“最受约束优先”的依据） */
function candidateCount(pool, req) {
  return pool.filter((p) => !p.used && p.depot.type === req.type).length;
}

/**
 * 需求排序：优先级算法按“关键资源 > 目标类型优先级”排序。
 */
function sortByPriority(requests, goal) {
  return [...requests].sort((a, b) => {
    if (!!a.key !== !!b.key) return a.key ? -1 : 1;
    const ra = typeRank(a.type, goal);
    const rb = typeRank(b.type, goal);
    if (ra !== rb) return ra - rb;
    return 0;
  });
}

/**
 * 为所有需求完成单元匹配，返回 assignment 数组。
 * 每项形如 { request, depot, unit }；找不到可用资源时 depot/unit 为 null。
 *
 * 两种算法在此真正区分：
 * - greedy（贪心）：每步先满足“可选单元最少”的需求（最受约束者先挑最近的单元），
 *   每步都做局部最优选择，紧缺资源不会被后处理的需求抢走；
 * - priority（优先级）：严格按“关键资源 → 目标类型优先级”的顺序依次满足。
 */
export function selectUnits(depots, requests, algorithm, goal, scenario) {
  const pool = buildUnitPool(depots);
  const accident = [scenario.lng, scenario.lat];
  const pending = [...requests];
  const result = new Map();

  const pickNext = () => {
    if (algorithm === 'greedy') {
      let best = null;
      let bestN = Infinity;
      for (const r of pending) {
        const n = candidateCount(pool, r);
        if (n < bestN) {
          bestN = n;
          best = r;
        }
      }
      return best;
    }
    return sortByPriority(pending, goal)[0];
  };

  while (pending.length) {
    const request = pickNext();
    pending.splice(pending.indexOf(request), 1);
    const picked = pickNearest(pool, request, accident);
    if (picked) picked.used = true;
    result.set(
      request,
      picked ? { request, depot: picked.depot, unit: picked.unit } : { request, depot: null, unit: null }
    );
  }

  // 输出顺序与输入需求顺序一致，保证下游（时序/明细）展示稳定
  return requests.map((r) => result.get(r));
}