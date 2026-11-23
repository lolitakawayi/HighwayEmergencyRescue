/**
 * 调度需求派生（业务层）。
 * 根据事故类型、严重程度、是否并发、以及调度目标，推导出需要派出的救援单元清单。
 *
 * 说明：本模块只负责“需要什么”，不涉及“派谁去、怎么走”，那些由 unitSelector /
 * scheduler 负责。救援力量的组合规则参考《高速公路交通事故应急救援》常见做法：
 * 一般故障以交巡警+清障为主；起火/被困需消防+医疗+清障；危化需危化处置+大范围
 * 管制+洗消；隧道桥梁需消防+机电抢险+结构排查。
 */
import { KEY_RESOURCE_TYPES } from '../model/types.js';

// 各事故类型的基础资源数量（不区分严重程度）
const BASE_COUNTS = {
  minor: { traffic: 1, fire: 0, medical: 0, towing: 1, maintenance: 0 },
  fire_trapped: { traffic: 1, fire: 2, medical: 1, towing: 1, maintenance: 0 },
  hazmat: { traffic: 2, fire: 2, medical: 2, towing: 1, maintenance: 2 },
  tunnel_bridge: { traffic: 2, fire: 2, medical: 2, towing: 1, maintenance: 1 },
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

  const mult = concurrent ? 2 : 1;
  const reqs = [];
  const push = (type, equipment, label) => {
    const n = (counts[type] || 0) * mult;
    for (let i = 0; i < n; i++) reqs.push({ type, equipment, label });
  };

  push('traffic', 'patrol_car', '交巡警/交通执法');

  // 消防：危化事故首车带危化处置装备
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

  // 标记“关键资源”（决定“关键资源到达时间”指标）
  const keyTypes = KEY_RESOURCE_TYPES[t] || [];
  reqs.forEach((r) => {
    r.key = keyTypes.includes(r.type);
  });

  return reqs;
}