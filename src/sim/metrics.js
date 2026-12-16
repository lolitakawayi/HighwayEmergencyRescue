/**
 * 调度指标计算（仿真层）。
 * 从调度计划中提取关键 KPI：关键资源到达时间、抢通/清障/全面恢复时刻、
 * 伤员送达时间、资源占用成本、超时预警数等。计算过程不依赖地图服务。
 */
import { PREP_TIME_MIN, UNIT_COST } from '../model/types.js';
import { computePhases } from './phases.js';

/**
 * 计算调度指标。
 * @param {object} plan 调度计划
 * @returns {object} metrics
 */
export function computeMetrics(plan) {
  const ph = computePhases(plan);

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

  // 清障完成时间：清障作业完成（含消防确认无燃爆等前置条件的等待）
  const towingCompletionMin = ph.towingDone >= 0 ? ph.towingDone : 0;

  // 伤员最早送达医院时间
  const firstHospitalMin = ph.firstHospitalMin;

  // 资源占用成本
  const cost = plan.assignments
    .filter((a) => a.depot)
    .reduce((s, a) => s + (UNIT_COST[a.request.type] || 1), 0);

  // 总救援时长（所有资源到达的最晚时刻）
  const totalMin = arrive.length ? Math.max(...arrive.map((a) => a.arriveMin)) : 0;

  const dispatched = plan.assignments.filter((a) => a.depot).length;
  const unmet = plan.assignments.filter((a) => !a.depot).length;

  // 管制影响量化：绕行延误 + 等待交巡警建立管制的延误，取最大值
  const controlDelayMin = plan.assignments
    .filter((a) => a.depot)
    .reduce((m, a) => Math.max(m, (a.controlDelayMin || 0) + (a.entryWaitMin || 0)), 0);

  // 桥隧通行影响：经过桥梁/隧道的额外通行延误（取最大值）
  const tunnelBridgeDelayMin = plan.assignments
    .filter((a) => a.depot)
    .reduce((m, a) => Math.max(m, a.tunnelBridgeDelayMin || 0), 0);

  // 统一时序框架指标：抢通、管制建立、全面恢复、管制持续时间
  // 无对应资源/未发生相应阶段时归一为 null，界面显示“—”，避免误导
  const laneOpenMin = ph.laneOpen >= 0 ? ph.laneOpen : null;
  const controlReadyMin = ph.controlReady >= 0 ? ph.controlReady : null;
  const restoreMin = ph.releaseMin > 0 ? ph.releaseMin : null;
  const controlDurationMin =
    ph.controlReady >= 0 ? Math.max(0, ph.releaseMin - ph.controlReady) : null;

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
    laneOpenMin,
    controlReadyMin,
    restoreMin,
    controlDurationMin,
    timeoutWarnings: ph.timeoutWarnings.length,
    aviationTriggered: ph.aviationTriggered,
    goldenHourMet: ph.goldenHourMet,
    mapSource: plan.mapSource,
  };
}