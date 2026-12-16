/**
 * 时序推演（仿真层）。
 * 以统一时序框架的五阶段主时钟（P0—P4）为骨架，根据调度计划生成按时间排序的
 * 事件序列。推演完全基于调度结果计算，不依赖地图服务。
 *
 * 与旧版“时间堆叠”式推演不同，本版强调“任务前置条件校验”：
 *  - 消防/医疗/清障等专业力量均受 P1 写入的交通管制约束；
 *  - 清障作业以消防确认无燃爆风险（或抢通）为前置；
 *  - 养护清理以清障完成为前置；
 *  - 解除管制以全部恢复条件满足为前置；
 *  - 抢通至少一个车道被建模为显式的中间状态。
 */
import { PREP_TIME_MIN } from '../model/types.js';
import { AVIATION_RESPONSE_MIN } from '../model/config.js';
import { computePhases } from './phases.js';

/** 各资源类型到场所属阶段（用于事件标注） */
function arrivePhase(reqType) {
  switch (reqType) {
    case 'traffic':
      return 'P1';
    case 'fire':
    case 'medical':
    case 'environment':
      return 'P2';
    case 'towing':
      return 'P3';
    case 'maintenance':
      return 'P4';
    default:
      return '';
  }
}

/**
 * 生成救援时序事件数组。
 * 每个事件形如 { timeMin, label, kind, key, type, phase }。
 */
export function buildTimeline(plan) {
  const ph = computePhases(plan);
  const events = [];

  // ---------- P0 接警与初判 ----------
  events.push({
    timeMin: 0,
    label: '事故报警并接警，记录位置与事故类型初判',
    kind: 'info',
    key: false,
    phase: 'P0',
  });

  for (const a of plan.assignments) {
    if (!a.depot) {
      events.push({
        timeMin: -1,
        label: `${a.request.label}：无可用救援资源`,
        kind: 'error',
        key: a.request.key,
        type: a.request.type,
        phase: 'P0',
      });
      continue;
    }

    const prep = PREP_TIME_MIN[a.request.type] || 0;
    const arriveMin = prep + (a.route ? a.route.duration_s / 60 : 0);
    const name = `${a.request.label} · ${a.unit.name}（${a.depot.name}）`;

    events.push({
      timeMin: prep,
      label: `${name} 出发（派出指令）`,
      kind: 'depart',
      key: a.request.key,
      type: a.request.type,
      phase: 'P0',
    });
    events.push({
      timeMin: arriveMin,
      label: `${name} 到达现场`,
      kind: 'arrive',
      key: a.request.key,
      type: a.request.type,
      phase: arrivePhase(a.request.type),
    });

    // 伤员转运事件（触发航空救援时，地面转运被航空方案取代，不再生成地面送达）
    if (a.transfer && !ph.aviationTriggered) {
      const hospArriveMin = arriveMin + a.transfer.route.duration_s / 60;
      events.push({
        timeMin: arriveMin,
        label: `伤员上车，转运至 ${a.transfer.hospital.name}`,
        kind: 'transfer',
        key: a.request.key,
        type: a.request.type,
        phase: 'P3',
      });
      events.push({
        timeMin: hospArriveMin,
        label: `伤员送达 ${a.transfer.hospital.name}`,
        kind: 'transfer',
        key: a.request.key,
        type: a.request.type,
        phase: 'P3',
      });
    }
  }

  // ---------- P1 先期管控与“抢通” ----------
  if (ph.controlReady >= 0) {
    events.push({
      timeMin: ph.trafficArr,
      label: '交巡警到场，实施先期管控：设置警告区、警戒区与分流点',
      kind: 'info',
      key: false,
      phase: 'P1',
    });
    events.push({
      timeMin: ph.controlReady,
      label: '交通管制建立，管制状态写入调度引擎（后续路径以管制区为避让约束）',
      kind: 'info',
      key: false,
      phase: 'P1',
    });
  }
  if (ph.laneOpen >= 0) {
    events.push({
      timeMin: ph.laneOpen,
      label: '抢通完成：至少一个车道恢复通行（进入单道通行/单道双通）',
      kind: 'info',
      key: true,
      phase: 'P1',
    });
  }

  // ---------- P2 专业处置并行 ----------
  if (ph.fireDone >= 0) {
    events.push({
      timeMin: ph.fireDone,
      label: '明火扑灭/破拆完成，消防确认无燃爆风险（清障作业前置条件满足）',
      kind: 'done',
      key: true,
      phase: 'P2',
    });
  }
  if (ph.hasHazmat && ph.envArr >= 0) {
    events.push({
      timeMin: ph.envArr,
      label: '环境监测车到场，划定热区/温区/冷区并开展监测',
      kind: 'info',
      key: false,
      phase: 'P2',
    });
  }

  // 黄金 1 小时 / 航空救援分支：检伤分诊时即预测地面转运耗时，超阈值则申请航空
  if (ph.aviationTriggered) {
    const airDeliverMin = Math.round(ph.medicalArr + AVIATION_RESPONSE_MIN);
    const gain = ph.firstHospitalMin - airDeliverMin;
    events.push({
      timeMin: ph.medicalArr,
      label: `检伤发现危重伤员：地面转运预计 ${ph.firstHospitalMin.toFixed(1)} 分钟，超过黄金 1 小时阈值，申请航空救援`,
      kind: 'warn',
      key: true,
      phase: 'P2',
    });
    events.push({
      timeMin: airDeliverMin,
      label:
        gain >= 0
          ? `航空救援送达（直升机→空中 ICU→医院），较地面方案提前约 ${gain.toFixed(0)} 分钟`
          : '航空救援送达（直升机→空中 ICU→医院），空地交接完成',
      kind: 'transfer',
      key: true,
      phase: 'P3',
    });
  }

  // ---------- P3 伤员转运与清障 ----------
  if (ph.towingDone >= 0) {
    events.push({
      timeMin: ph.towingDone,
      label: '事故车辆清撤完成，具备养护清扫作业面',
      kind: 'done',
      key: true,
      phase: 'P3',
    });
  }

  // ---------- P4 养护恢复与管制解除 ----------
  if (ph.maintDone >= 0) {
    events.push({
      timeMin: ph.maintDone,
      label: ph.hasTunnelBridge
        ? '隧道/桥梁结构排查完成，确认现场安全'
        : '路面清理完成，设施检查确认',
      kind: 'done',
      key: true,
      phase: 'P4',
    });
  }
  if (ph.hasHazmat && ph.envDone >= 0) {
    events.push({
      timeMin: ph.envDone,
      label: '洗消与现场清理完成，环境监测确认（解除管制前置条件）',
      kind: 'done',
      key: true,
      phase: 'P4',
    });
  }
  if (ph.releaseMin > 0) {
    events.push({
      timeMin: ph.releaseMin,
      label: '管制解除：全部恢复条件满足，恢复通行并发布信息',
      kind: 'info',
      key: true,
      phase: 'P4',
    });
  }

  // ---------- 超时升级规则 ----------
  for (const w of ph.timeoutWarnings) {
    events.push({ timeMin: w.timeMin, label: `超时预警：${w.label}`, kind: 'warn', key: true, phase: w.phase });
  }
  if (ph.hazmatOverflow) {
    events.push({
      timeMin: 50,
      label: '危化事故全流程 50 分钟参考节点已到，仍未恢复通行，提示复盘',
      kind: 'warn',
      key: true,
      phase: 'P4',
    });
  }

  events.sort((x, y) => (x.timeMin < 0 ? Infinity : x.timeMin) - (y.timeMin < 0 ? Infinity : y.timeMin));
  return events;
}