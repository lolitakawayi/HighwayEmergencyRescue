/**
 * 调度需求派生（业务层）。
 * 根据事故类型、严重程度、是否并发、以及调度目标，推导出需要派出的救援单元清单。
 *
 * 说明：本模块只负责“需要什么”，不涉及“派谁去、怎么走”，那些由 unitSelector /
 * scheduler 负责。救援力量组合按事故类型差异化设计（不简单概括为“消防+医疗”）：
 * - 一般故障：交巡警先期管控 + 清障（拖车/吊车），无需消防与医疗；
 * - 起火/被困：消防灭火破拆 + 医疗急救 + 清障协同；
 * - 危化泄漏：大范围交巡警管制 + 危化处置（泡沫/洗消）+ 医疗 + 环境监测与洗消；
 * - 隧道/桥梁：消防排烟破拆 + 医疗 + 机电抢险/结构排查 + 吊装清障。
 *
 * 硬性设计约束在此落地：
 * - 安全约束：交巡警准备时间最短（0 分钟）且始终最先派出，其余资源待管制后进入；
 * - 环境约束：危化事故强制加入环境监测与洗消处置资源。
 */
import { KEY_RESOURCE_TYPES } from '../model/types.js';

// 各事故类型的基础资源数量（不区分严重程度）
// environment 为“环境监测与处置”资源，仅在危化/涉危事故中强制派生。
const BASE_COUNTS = {
  minor: { traffic: 1, fire: 0, medical: 0, towing: 1, maintenance: 0, environment: 0 },
  fire_trapped: { traffic: 1, fire: 2, medical: 1, towing: 1, maintenance: 0, environment: 0 },
  hazmat: { traffic: 2, fire: 2, medical: 2, towing: 1, maintenance: 2, environment: 2 },
  tunnel_bridge: { traffic: 2, fire: 2, medical: 2, towing: 1, maintenance: 1, environment: 0 },
};

/**
 * 根据事故场景与调度目标推导救援单元需求。
 * @param {object} scenario 事故场景
 * @param {'keyArrival'|'towingCompletion'|'cost'} goal 调度目标
 * @returns {Array<{type,equipment,label,key}>}
 */
export function deriveRequirements(scenario, goal = 'keyArrival') {
  const t = scenario.type;
  const sev = scenario.severity || 2;
  const concurrent = !!scenario.concurrent;

  const counts = { ...(BASE_COUNTS[t] || BASE_COUNTS.minor) };

  // 非“成本最优”目标下，严重程度越高越要加派救援力量（并行救援，缩短处置时间）
  if (goal !== 'cost') {
    if (sev >= 3) {
      counts.fire += 1;
      counts.medical += 1;
    }
    if (sev === 4) {
      counts.traffic += 1;
      counts.towing += 1;
      counts.maintenance += 1;
    }
  }

  // 重庆特色约束：前往事故地点需经过桥梁/隧道时，增派桥隧两端交通管制与
  // 机电/养护力量，保障限高限宽、单洞交替通行等条件下的通行安全。
  if (scenario.via_tunnel_bridge) {
    counts.traffic += 1;
    counts.maintenance += 1;
  }

  const mult = concurrent ? 2 : 1;
  const reqs = [];
  const push = (type, equipment, label) => {
    const n = (counts[type] || 0) * mult;
    for (let i = 0; i < n; i++) reqs.push({ type, equipment, label });
  };

  push('traffic', 'patrol_car', '交巡警/交通执法');

  // 消防：危化事故首车带危化处置装备（泡沫/洗消），其余为常规灭火
  const fireUnits = (counts.fire || 0) * mult;
  for (let i = 0; i < fireUnits; i++) {
    const eq = t === 'hazmat' && i === 0 ? 'hazmat_truck' : 'fire_truck';
    reqs.push({ type: 'fire', equipment: eq, label: eq === 'hazmat_truck' ? '危化处置' : '消防灭火' });
  }

  push('medical', 'ambulance', '医疗急救');

  // 清障：隧道桥梁或严重事故优先吊车
  const towUnits = (counts.towing || 0) * mult;
  const needCrane = t === 'tunnel_bridge' || sev >= 3;
  for (let i = 0; i < towUnits; i++) {
    const eq = needCrane && i === 0 ? 'crane' : 'tow_truck';
    reqs.push({ type: 'towing', equipment: eq, label: eq === 'crane' ? '吊装清障' : '拖车清障' });
  }

  push('maintenance', 'engineering_vehicle', '养护/机电抢险');

  // 环境监测与处置：危化/涉危事故强制加入，首车监测、后续洗消
  const envUnits = (counts.environment || 0) * mult;
  for (let i = 0; i < envUnits; i++) {
    const eq = i === 0 ? 'monitor_vehicle' : 'decon_vehicle';
    reqs.push({ type: 'environment', equipment: eq, label: eq === 'monitor_vehicle' ? '环境监测' : '洗消处置' });
  }

  // 标记“关键资源”（决定“关键资源到达时间”指标）
  const keyTypes = KEY_RESOURCE_TYPES[t] || [];
  reqs.forEach((r) => {
    r.key = keyTypes.includes(r.type);
  });

  return reqs;
}