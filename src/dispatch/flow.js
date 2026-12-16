/**
 * 调度流程编排（业务层）。
 * 把原来“一键直接出结果”的单次调度，拆成贴近现实应急指挥的“分阶段推进”，
 * 采用统一时序框架的五阶段主时钟：
 *   P0 接警与初判 → P1 先期管控与抢通 → P2 现场评估与专业处置
 *   → P3 增援、伤员转运与清障 → P4 养护恢复与管制解除。
 *
 * 本模块只负责“把一份完整调度计划拆成可交互的阶段，并生成每阶段的指挥文案”，
 * 不直接访问地图服务；真正的路径计算仍由 scheduler / mapAdapter 完成。
 * 界面层（main.js）据此在每个阶段暂停、等待用户确认后再进入下一阶段。
 */
import {
  RESOURCE_TYPE_NAMES,
  ACCIDENT_TYPE_NAMES,
  SEVERITY_NAMES,
  PREP_TIME_MIN,
} from '../model/types.js';
import { fmtMin } from '../model/utils.js';

/** 某单元自接警起的到达时刻（分钟） */
function arriveMin(assignment) {
  return (PREP_TIME_MIN[assignment.request.type] || 0) +
    (assignment.route ? assignment.route.duration_s / 60 : 0);
}

/** 用一条单元指派生成“类型：单元（驻点），预计 X 到场”的可读文本 */
function unitLine(assignment) {
  const eta = assignment.route ? fmtMin(arriveMin(assignment)) : '—';
  return `· ${RESOURCE_TYPE_NAMES[assignment.request.type]}：${assignment.unit.name}（${assignment.depot.name}），预计 ${eta} 到场`;
}

/**
 * 从完整调度计划中拆出“先行部队”与“增援部队”。
 * 先行部队 = 交巡警（1）+ 有伤员时的救护车（1）+ 涉及起火/危化/隧道时的消防（1）。
 * 先行部队先到场评估与控制现场，增援部队根据评估反馈再出动。
 */
export function splitVanguard(plan) {
  const byType = {};
  for (const a of plan.assignments) {
    if (!a.depot) continue;
    (byType[a.request.type] || (byType[a.request.type] = [])).push(a);
  }

  const vanguard = [];
  const pushFirst = (type) => {
    if (byType[type] && byType[type].length) vanguard.push(byType[type][0]);
  };
  pushFirst('traffic'); // 交巡警最先到场，实施交通管制、控制现场
  if (plan.scenario.injured > 0) pushFirst('medical'); // 有伤员时先派少量救护车
  // 只有事故本身涉及起火/危化/隧道时，消防才作为先行部队；否则即便调度员在
  // P2 阶段临时加派消防，也归入“增援部队”于 P3 展示，避免先行部队口径被改写。
  const needsFire = ['fire_trapped', 'hazmat', 'tunnel_bridge'].includes(plan.scenario.type);
  if (needsFire) pushFirst('fire');

  const vSet = new Set(vanguard);
  const reinforcement = plan.assignments.filter((a) => a.depot && !vSet.has(a));
  const unmet = plan.assignments.filter((a) => !a.depot);
  return { vanguard, reinforcement, unmet };
}

/**
 * 生成“现场评估反馈”决策：
 * - 是否轻微/误报（无需消防与医疗增援）；
 * - 伤员转运至哪家医院、需预留多少床位、床位不足如何分流；
 * - 需要增派哪些资源。
 */
export function buildAssessment(scenario, plan, split) {
  const injured = scenario.injured;
  const type = scenario.type;
  const sev = scenario.severity;

  let transferPlan = null;
  if (injured > 0 && plan.hospitalCandidates && plan.hospitalCandidates.length) {
    const hospital = plan.hospitalCandidates[0];
    const bedsNeeded = injured;
    const bedsAvailable = hospital.beds || 0;
    const shortage = bedsNeeded > bedsAvailable;
    transferPlan = {
      hospital,
      bedsNeeded,
      bedsAvailable,
      shortage,
      overflowHospital: shortage ? plan.hospitalCandidates[1] || null : null,
    };
  }

  // 增援决策：全量需求 - 先行部队已派出的资源
  const requestCounts = {};
  for (const r of plan.requests) requestCounts[r.type] = (requestCounts[r.type] || 0) + 1;
  const vanguardCounts = {};
  for (const a of split.vanguard) vanguardCounts[a.request.type] = (vanguardCounts[a.request.type] || 0) + 1;
  const reinforce = [];
  for (const t of Object.keys(requestCounts)) {
    const delta = requestCounts[t] - (vanguardCounts[t] || 0);
    if (delta > 0) reinforce.push({ type: t, count: delta });
  }

  const falseAlarm = type === 'minor' && injured === 0 && sev <= 1;

  return { injured, falseAlarm, transferPlan, reinforce, unmet: split.unmet };
}

/**
 * 组装各阶段的指挥文案与确认按钮文案，供界面层逐段呈现。
 * @returns {Array<{title, message, confirmText, mapMode}>}
 */
export function buildStages(scenario, plan, split, assessment) {
  const vanguardLines = split.vanguard.map(unitLine).join('\n');

  const stages = [];

  stages.push({
    title: 'P0 接警与初判',
    message: [
      `已接到报警：${scenario.name}`,
      `位置：${scenario.highway} ${scenario.stake || ''}${scenario.tunnel_bridge ? '（隧道/桥梁）' : ''}`,
      `初步信息：${ACCIDENT_TYPE_NAMES[scenario.type]}，${SEVERITY_NAMES[scenario.severity]}，受伤 ${scenario.injured} 人。`,
      ...(scenario.via_tunnel_bridge
        ? ['通行提示：前往现场需经过桥梁/隧道，已增派桥隧两端交通管制与机电保障，通行耗时相应增加。']
        : []),
      '指挥中心已受理，将先行派出交巡警与少量救援力量到场评估、控制现场。',
      '阶段目标：定位、定性、定级并启动响应；结束标志：首轮资源派出指令下达。',
    ].join('\n'),
    confirmText: '确认受理，派出先行部队',
    mapMode: 'accident',
  });

  stages.push({
    title: 'P1 先期管控与抢通',
    message: [
      '先行部队已出动（先期处置，控制现场）：',
      vanguardLines || '· 无可用先行部队',
      '交巡警到场后将立即实施交通管制、划定警戒区，并评估现场情况。',
      '阶段目标：交巡警到场管制并抢通至少一个车道；结束标志：单车道恢复通行或单道双通。',
    ].join('\n'),
    confirmText: '先行部队已到达，查看现场评估',
    mapMode: 'vanguard',
  });

  // 现场评估反馈
  const assess = [`现场评估结论：${ACCIDENT_TYPE_NAMES[scenario.type]}，严重程度「${SEVERITY_NAMES[scenario.severity]}」，受伤 ${assessment.injured} 人。`];
  if (assessment.falseAlarm) {
    assess.push('评估判定：轻微事故，无人员伤亡，无需消防/医疗增援，仅安排清障拖离。');
  }
  if (assessment.transferPlan) {
    const tp = assessment.transferPlan;
    assess.push(`伤员转运决策：转运至 ${tp.hospital.name}（${tp.hospital.level_name}），需预留 ${tp.bedsNeeded} 张床位（可用 ${tp.bedsAvailable} 张）。`);
    if (tp.shortage) {
      assess.push(`床位缺口：该院床位不足，其余伤员分流至 ${tp.overflowHospital ? tp.overflowHospital.name : '其他医院'}。`);
    }
  } else if (assessment.injured > 0) {
    assess.push('伤员转运决策：暂无可用接收医院，先就地救治并请求增援。');
  }
  if (assessment.reinforce.length) {
    const r = assessment.reinforce.map((x) => `${RESOURCE_TYPE_NAMES[x.type]} ×${x.count}`).join('、');
    assess.push(`增援决策：再增派 ${r}。`);
  } else {
    assess.push('增援决策：无需额外增派资源。');
  }
  if (assessment.unmet.length) {
    assess.push(`资源缺口：${assessment.unmet.map((a) => a.request.label).join('、')} 暂无可用资源。`);
  }

  assess.push('阶段目标：消防、医疗、专业处置按需作业；结束标志：明火消除、泄漏控制或被困人员救出。');
  assess.push('调度员决策：可在下方「调度决策调整」面板增派/撤减资源、指定转运医院（红色为处置下限，不可再减）。');
  stages.push({
    title: 'P2 现场评估与专业处置',
    message: assess.join('\n'),
    confirmText: '确认决策，派出增援与转运',
    mapMode: 'vanguard',
  });

  // 增援与转运
  const reinfLines = split.reinforcement.map(unitLine);
  const transferLines = [];
  for (const a of plan.assignments) {
    if (a.transfer && a.transfer.hospital) {
      transferLines.push(`· ${a.unit.name} 转运伤员至 ${a.transfer.hospital.name}`);
    }
  }
  stages.push({
    title: 'P3 增援、伤员转运与清障',
    message: [
      '增援部队已出动：',
      ...(reinfLines.length ? reinfLines : ['· 无需额外增援']),
      ...(transferLines.length ? ['伤员转运：', ...transferLines] : []),
      '各单元正沿规划路线赶赴现场并开展处置。',
      '阶段目标：伤员送医、拖车或吊车清撤；结束标志：伤员离场、事故车清撤。',
    ].join('\n'),
    confirmText: '确认增援到位，进入处置完成',
    mapMode: 'full',
  });

  // 处置完成
  const done = ['· 伤员已全部转运并入院（如有）。', '· 事故车辆已拖离，现场清理完毕。'];
  if (scenario.type === 'hazmat') done.push('· 危化品处置与路面洗消完成，环境监测达标。');
  if (scenario.type === 'tunnel_bridge') done.push('· 隧道/桥梁结构排查完成，确认现场安全。');
  done.push('· 交通管制解除，恢复通行。');
  done.push('阶段目标：路面清理、设施确认、恢复通行；结束标志：交通全面恢复。');
  stages.push({
    title: 'P4 养护恢复与管制解除',
    message: ['处置完成：', ...done, '本次调度流程执行完毕，可查看调度指标与对比分析。'].join('\n'),
    confirmText: '完成调度，生成调度结果',
    mapMode: 'full',
  });

  return stages;
}

/**
 * 生成完整的分阶段调度流程描述对象，供界面层驱动。
 */
export function buildDispatchFlow(scenario, plan) {
  const split = splitVanguard(plan);
  const assessment = buildAssessment(scenario, plan, split);
  const stages = buildStages(scenario, plan, split, assessment);
  return { plan, split, assessment, stages };
}