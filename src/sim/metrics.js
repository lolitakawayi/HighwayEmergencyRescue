/**
 * 调度指标计算（仿真层）。
 * 从调度计划中提取关键 KPI：关键资源到达时间、清障完成时间、伤员送达时间、
 * 资源占用成本等。计算过程不依赖地图服务。
 */
import { PREP_TIME_MIN, UNIT_COST } from '../model/types.js';

/** 清障现场作业平均耗时（分钟），用于估算清障完成时间 */
const TOWING_WORK_MIN = 15;

/**
 * 计算调度指标。
 * @param {object} plan 调度计划
 * @returns {object} metrics
 */
export function computeMetrics(plan) {
  const arrive = plan.assignments
    .filter((a) => a.depot && a.route)
    .map((a) => ({
      type: a.request.type,
      key: a.request.key,
      arriveMin: (PREP_TIME_MIN[a.request.type] || 0) + a.route.duration_s / 60,
    }));

  // 关键资源到达时间：所有关键资源中最晚到达的时刻
  const keyArr = arrive.filter((a) => a.key);
  const keyArrivalMin = keyArr.length ? Math.max(...keyArr.map((a) => a.arriveMin)) : 0;

  // 清障完成时间：最早到达的清障单元 + 现场作业（多台清障车时以最先到场者计）
  const towingArrivals = arrive.filter((a) => a.type === 'towing').map((a) => a.arriveMin);
  const towingCompletionMin = towingArrivals.length
    ? Math.min(...towingArrivals) + TOWING_WORK_MIN
    : 0;

  // 伤员送达医院时间（取最早一批）
  const transfers = plan.assignments
    .filter((a) => a.transfer && a.transfer.route)
    .map(
      (a) =>
        (PREP_TIME_MIN[a.request.type] || 0) +
        a.route.duration_s / 60 +
        a.transfer.route.duration_s / 60
    );
  const firstHospitalMin = transfers.length ? Math.min(...transfers) : null;

  // 资源占用成本
  const cost = plan.assignments
    .filter((a) => a.depot)
    .reduce((s, a) => s + (UNIT_COST[a.request.type] || 1), 0);

  // 总救援时长（所有资源到达的最晚时刻）
  const totalMin = arrive.length ? Math.max(...arrive.map((a) => a.arriveMin)) : 0;

  const dispatched = plan.assignments.filter((a) => a.depot).length;
  const unmet = plan.assignments.filter((a) => !a.depot).length;

  // 管制影响量化：绕行延误 + 等待交巡警建立管制的延误，取最大值，
  // 用于直观展示“救援占道/封路使某资源到达晚了多久”。
  const controlDelayMin = plan.assignments
    .filter((a) => a.depot)
    .reduce((m, a) => Math.max(m, (a.controlDelayMin || 0) + (a.entryWaitMin || 0)), 0);

  // 桥隧通行影响：经过桥梁/隧道的额外通行延误（取最大值）
  const tunnelBridgeDelayMin = plan.assignments
    .filter((a) => a.depot)
    .reduce((m, a) => Math.max(m, a.tunnelBridgeDelayMin || 0), 0);

  return {
    keyArrivalMin,
    towingCompletionMin,
    firstHospitalMin,
    cost,
    totalMin,
    dispatched,
    unmet,
    controlDelayMin,
    tunnelBridgeDelayMin,
    mapSource: plan.mapSource,
  };
}