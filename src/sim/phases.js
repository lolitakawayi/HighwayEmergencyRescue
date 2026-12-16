/**
 * 统一时序框架的五阶段主时钟（仿真层）。
 * 参照《仿真环境的基础参数与统一时序框架》：
 *   P0 接警与初判（T=0 至首轮派出指令）
 *   P1 先期管控与“抢通”（交巡警到场管制，抢通至少一个车道）
 *   P2 专业处置并行（消防、医疗、专业处置按需作业）
 *   P3 伤员转运与清障（伤员送医、事故车清撤）
 *   P4 养护恢复与管制解除（路面清理、设施确认、恢复通行）
 *
 * 本模块只根据调度计划计算各阶段里程碑时刻与超时预警，不依赖地图服务，
 * 供时序推演（timeline.js）与指标统计（metrics.js）共用，保证口径一致。
 */
import { PREP_TIME_MIN } from '../model/types.js';
import {
  CONTROL_SETUP_MIN,
  LANE_OPEN_WORK_MIN,
  FIRE_WORK_MIN,
  TOWING_WORK_MIN,
  MAINT_CLEAN_MIN,
  STRUCT_INSPECT_MIN,
  ENV_WORK_MIN,
  TOWING_ARRIVAL_TARGET_MIN,
  FIRE_ARRIVAL_HIGHWAY_MIN,
  GOLDEN_HOUR_MIN,
  HAZMAT_FULL_FLOW_MIN,
} from '../model/config.js';

/** 某单元自接警起的到达时刻（分钟），已含绕行/桥隧/等待管制等延误 */
export function arrivalOf(a) {
  return (PREP_TIME_MIN[a.request.type] || 0) + (a.route ? a.route.duration_s / 60 : 0);
}

/** 某单元到达事故外围的“原始”时刻（分钟），即不含等待交巡警建立管制的等待 */
export function rawArrivalOf(a) {
  return arrivalOf(a) - (a.entryWaitMin || 0);
}

/** 求某类资源最早到达时刻（分钟）；无该资源返回 -1 */
export function earliestArrival(assignments, type, raw = false) {
  const fn = raw ? rawArrivalOf : arrivalOf;
  const times = assignments
    .filter((a) => a.depot && a.request.type === type && a.route)
    .map(fn);
  return times.length ? Math.min(...times) : -1;
}

/** 计算伤员最早送达医院时刻（分钟）；无转运返回 null */
export function earliestHospitalArrival(plan) {
  let first = null;
  for (const a of plan.assignments) {
    if (a.transfer && a.transfer.route) {
      const t = arrivalOf(a) + a.transfer.route.duration_s / 60;
      if (first == null || t < first) first = t;
    }
  }
  return first;
}

/**
 * 计算五阶段主时钟的里程碑与超时预警。
 * @param {object} plan 调度计划
 * @returns {object} 各阶段时刻、恢复通行时刻、黄金1小时/航空救援判定与超时预警数组
 */
export function computePhases(plan) {
  const sc = plan.scenario;
  const type = sc.type;
  const hasFire = type === 'fire_trapped' || type === 'hazmat' || type === 'tunnel_bridge';
  const hasHazmat = type === 'hazmat';
  const hasTunnelBridge = type === 'tunnel_bridge';

  const trafficArr = earliestArrival(plan.assignments, 'traffic');
  const fireArr = earliestArrival(plan.assignments, 'fire');
  const medicalArr = earliestArrival(plan.assignments, 'medical');
  const towingArr = earliestArrival(plan.assignments, 'towing');
  const maintArr = earliestArrival(plan.assignments, 'maintenance');
  const envArr = earliestArrival(plan.assignments, 'environment');

  // ---------- P1 先期管控与“抢通” ----------
  let controlReady = -1;
  let laneOpen = -1;
  if (trafficArr >= 0) {
    controlReady = trafficArr + CONTROL_SETUP_MIN;
    // 抢通需交巡警协同清障/养护力量；两者均不可用时交巡警单独开辟应急通道
    const crew = [towingArr, maintArr].filter((t) => t >= 0);
    const openStart = crew.length ? Math.max(controlReady, Math.min(...crew)) : controlReady;
    laneOpen = openStart + LANE_OPEN_WORK_MIN;
  }

  // ---------- P2 专业处置并行（消防完成确认无燃爆，作为清障前置） ----------
  let fireDone = -1;
  if (hasFire && fireArr >= 0) fireDone = fireArr + FIRE_WORK_MIN;

  let envDone = -1;
  if (hasHazmat && envArr >= 0) envDone = envArr + ENV_WORK_MIN;

  // ---------- P3 伤员转运与清障 ----------
  // 清障前置条件：消防确认无燃爆风险（有消防时），否则抢通后具备作业面
  let towingDone = -1;
  if (towingArr >= 0) {
    const gate = fireDone >= 0 ? fireDone : laneOpen >= 0 ? laneOpen : towingArr;
    towingDone = Math.max(towingArr, gate) + TOWING_WORK_MIN;
  }

  // ---------- P4 养护恢复与管制解除 ----------
  // 养护前置条件：清障完成；隧道/桥梁场景做结构排查，其余做路面清理
  let maintDone = -1;
  if (maintArr >= 0) {
    const gate = towingDone >= 0 ? towingDone : laneOpen >= 0 ? laneOpen : maintArr;
    maintDone = Math.max(maintArr, gate) + (hasTunnelBridge ? STRUCT_INSPECT_MIN : MAINT_CLEAN_MIN);
  }

  // 管制解除条件校验：清障完成 + 养护完成 + 消防/危化确认无次生风险 + 结构安全确认
  const gates = [towingDone, maintDone, fireDone, envDone].filter((t) => t >= 0);
  const releaseMin = gates.length ? Math.max(...gates) : laneOpen >= 0 ? laneOpen : 0;

  // ---------- 伤员转运与“黄金 1 小时” / 航空救援分支 ----------
  const firstHospitalMin = earliestHospitalArrival(plan);
  const severeInjured = sc.severity >= 3 && sc.injured > 0;
  const aviationTriggered =
    severeInjured && firstHospitalMin != null && firstHospitalMin > GOLDEN_HOUR_MIN;
  const goldenHourMet = firstHospitalMin != null ? firstHospitalMin <= GOLDEN_HOUR_MIN : null;

  // ---------- 超时升级规则 ----------
  const timeoutWarnings = [];
  const towingRawArr = earliestArrival(plan.assignments, 'towing', true);
  const fireRawArr = earliestArrival(plan.assignments, 'fire', true);
  const medicalRawArr = earliestArrival(plan.assignments, 'medical', true);

  if (towingRawArr > TOWING_ARRIVAL_TARGET_MIN) {
    timeoutWarnings.push({
      timeMin: TOWING_ARRIVAL_TARGET_MIN,
      label: '清障单元预计到场超过 30 分钟到场目标，建议改派相邻驻点可用单元',
      phase: 'P3',
    });
  }
  if (hasFire && fireRawArr >= 0 && fireRawArr > FIRE_ARRIVAL_HIGHWAY_MIN) {
    timeoutWarnings.push({
      timeMin: FIRE_ARRIVAL_HIGHWAY_MIN,
      label: '消防高速到场超过 20 分钟参考值，提示重新比较路径方案或请求管制调整',
      phase: 'P2',
    });
  }
  if (controlReady >= 0) {
    const pros = [fireRawArr, medicalRawArr].filter((t) => t >= 0);
    if (pros.length && controlReady > Math.min(...pros)) {
      timeoutWarnings.push({
        timeMin: controlReady,
        label: '交巡警未在专业力量到场前完成先期管控，触发增派交巡警/路巡力量',
        phase: 'P1',
      });
    }
  }
  const hazmatOverflow = hasHazmat && releaseMin > HAZMAT_FULL_FLOW_MIN;

  return {
    type,
    hasFire,
    hasHazmat,
    hasTunnelBridge,
    trafficArr,
    fireArr,
    medicalArr,
    towingArr,
    maintArr,
    envArr,
    controlReady,
    laneOpen,
    fireDone,
    towingDone,
    maintDone,
    envDone,
    releaseMin,
    firstHospitalMin,
    aviationTriggered,
    goldenHourMet,
    timeoutWarnings,
    hazmatOverflow,
  };
}