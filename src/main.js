/**
 * 界面层入口。
 * 负责初始化、事件绑定、以及把各层（数据层/业务层/地图适配层/仿真层）串起来。
 * 本文件不含具体业务算法，只做“调用与展示”的编排。
 */
import './styles.css';

import { loadAllData, saveDataFile } from './data/dataLoader.js';
import { mapService } from './map/mapAdapter.js';
import { createResourceEditor } from './view/resourceEditor.js';
import { runScheduler } from './dispatch/scheduler.js';
import { buildDispatchFlow } from './dispatch/flow.js';
import { buildRequests } from './dispatch/requirement.js';
import { createDecisionEditor } from './view/decisionEditor.js';
import { computeMetrics } from './sim/metrics.js';
import { buildTimeline } from './sim/timeline.js';
import { buildRandomScenario, buildScenarioFromPoint } from './model/entities.js';
import {
  renderStatus,
  renderLegend,
  renderDataSummary,
  populateScenarioSelect,
  renderScenarioInfo,
  renderMetrics,
  renderTimeline,
  renderAssignments,
  renderCompare,
  hideCompare,
  showToast,
  fmtMin,
  renderDispatchSteps,
  renderDispatchMessage,
  resetDispatchConsole,
} from './view/render.js';
import { ACCIDENT_TYPE_NAMES, SEVERITY_NAMES } from './model/types.js';

const $ = (id) => document.getElementById(id);

let data = null;
let currentScenario = null;
let picking = false;
let dispatchFlow = null; // 当前分阶段调度流程状态 { stages, split, assessment, currentIndex }
let dispatchDone = false; // 本次调度流程是否已跑完（跑完才允许对比）
let resourceEditor = null; // 右键资源点编辑器
let decisionEditor = null; // P2 阶段调度决策面板
let viaTunnelBridgeChoice = false; // 用户上一次对“经过桥梁/隧道”的自主选择（解锁后恢复）

// ---------- 读取界面控件 ----------

function readControls() {
  return {
    type: $('accident-type').value,
    severity: Number($('accident-severity').value),
    injured: Number($('accident-injured').value) || 0,
    viaTunnelBridge: $('via-tunnel-bridge').checked,
    routePolicy: $('route-policy').value,
    goal: $('dispatch-goal').value,
    algorithm: $('algorithm').value,
    control: $('control-switch').checked,
  };
}

// ---------- 合成“当前生效的事故场景”（以控件值为准） ----------

function getEffectiveScenario() {
  if (!currentScenario) return null;
  const c = readControls();
  const injuryType =
    c.type === 'hazmat'
      ? 'hazmat'
      : c.type === 'fire_trapped'
      ? 'burn'
      : c.type === 'minor'
      ? 'general'
      : 'trauma';
  return {
    ...currentScenario,
    type: c.type,
    severity: c.severity,
    injured: c.injured,
    via_tunnel_bridge: c.viaTunnelBridge,
    type_name: ACCIDENT_TYPE_NAMES[c.type] || currentScenario.type_name,
    severity_name: SEVERITY_NAMES[c.severity] || currentScenario.severity_name,
    injury_type: c.injured > 0 ? injuryType : 'general',
  };
}

// ---------- 场景切换 ----------

/**
 * 依据事故类型锁定/解锁“经过桥梁/隧道”选项：
 * 隧道/桥梁段事故必然需要经过桥隧才能到达，强制勾选并锁定为“是”。
 */
function syncViaTunnelBridgeLock() {
  const box = $('via-tunnel-bridge');
  if ($('accident-type').value === 'tunnel_bridge') {
    box.checked = true;
    box.disabled = true;
    box.title = '隧道/桥梁段事故必须经过桥梁/隧道';
  } else {
    box.disabled = false;
    box.checked = viaTunnelBridgeChoice;
    box.title = '';
  }
}

function setScenario(scenario, { syncControls = true } = {}) {
  currentScenario = scenario;
  if (syncControls) {
    $('accident-type').value = scenario.type;
    $('accident-severity').value = String(scenario.severity);
    $('accident-injured').value = scenario.injured;
    viaTunnelBridgeChoice = !!scenario.via_tunnel_bridge;
    syncViaTunnelBridgeLock();
  }
  // 若下拉中无此场景（随机/选点），追加一项并选中
  const sel = $('scenario-select');
  if (scenario.id && data && ![...sel.options].some((o) => o.value === scenario.id)) {
    const opt = document.createElement('option');
    opt.value = scenario.id;
    opt.textContent = scenario.name;
    sel.appendChild(opt);
  }
  if (scenario.id) sel.value = scenario.id;
  renderScenarioInfo(scenario);
  mapService.clearDynamic();
  // 切换场景后重置调度流程与对比入口：必须先完整跑完一次调度才能对比
  dispatchFlow = null;
  dispatchDone = false;
  if (decisionEditor) decisionEditor.hide();
  resetDispatchConsole();
  $('run-btn').disabled = false;
  $('compare-btn').disabled = true;
  $('compare-btn').title = '请先完成一次调度仿真';
}

// ---------- 运行单次调度（分阶段指挥流程） ----------

async function runCurrent() {
  if (!currentScenario || !data) {
    showToast('请先选择事故场景');
    return;
  }
  const scenario = getEffectiveScenario();
  const c = readControls();
  $('run-btn').disabled = true;
  $('compare-btn').disabled = true;
  $('compare-btn').title = '调度进行中，完成后可对比';
  dispatchDone = false;
  if (decisionEditor) decisionEditor.hide();
  resetDispatchConsole();
  showToast('指挥中心受理报警，正在生成调度方案…');
  try {
    // 先生成完整调度计划（先行部队与增援同源，保证最终指标与时序一致），
    // 再按统一时序框架 P0—P4（接警与初判 → 先期管控与抢通 → 专业处置
    // → 伤员转运与清障 → 养护恢复与管制解除）逐段呈现。
    const plan = await runScheduler({
      scenario,
      depots: data.depots,
      hospitals: data.hospitals,
      algorithm: c.algorithm,
      routePolicy: c.routePolicy,
      goal: c.goal,
      control: c.control,
    });
    dispatchFlow = buildDispatchFlow(scenario, plan);
    dispatchFlow.currentIndex = -1;
    enterDispatchStage(0);
  } catch (e) {
    console.error(e);
    showToast('调度失败：' + e.message);
    $('run-btn').disabled = false;
    resetDispatchConsole();
  }
}

/** 进入某个调度阶段：渲染步骤、指挥文案，并按阶段刷新地图 */
function enterDispatchStage(index) {
  const flow = dispatchFlow;
  if (!flow || index >= flow.stages.length) return;
  const stage = flow.stages[index];
  flow.currentIndex = index;
  renderDispatchSteps(flow.stages, index);
  renderDispatchMessage(stage);
  renderStageMap(stage);

  // P2 现场评估与专业处置：开放调度决策面板，供调度员调整资源与转运医院
  if (index === 2 && decisionEditor) {
    decisionEditor.render(flow.plan);
  } else if (decisionEditor) {
    decisionEditor.hide();
  }
}

/** 依据阶段的地图模式绘制相应图层（事故点/先行部队/完整计划） */
function renderStageMap(stage) {
  const { plan, split } = dispatchFlow;
  const scenario = plan.scenario;
  try {
    if (stage.mapMode === 'accident') {
      mapService.renderPlan({ scenario, assignments: [] });
    } else if (stage.mapMode === 'vanguard') {
      // 先行部队阶段只画“事故点 + 先行部队路线”，暂不画转运路线
      mapService.renderPlan({
        scenario,
        assignments: split.vanguard.map((a) => ({ ...a, transfer: null })),
      });
    } else {
      mapService.renderPlan(plan);
    }
  } catch (e) {
    console.error(e);
    showToast('地图渲染异常：' + e.message);
  }
}

/** 用户点击“确认”后进入下一阶段；跑完则生成最终调度结果 */
function onDispatchConfirm() {
  const flow = dispatchFlow;
  if (!flow) return;
  const next = flow.currentIndex + 1;
  if (next < flow.stages.length) {
    // P2 阶段：先按调度员调整后的决策重新调度，再进入 P3 增援与转运
    if (flow.currentIndex === 2) {
      applyDecisionsAndAdvance();
      return;
    }
    enterDispatchStage(next);
  } else {
    finishDispatch();
  }
}

/**
 * P2 阶段确认：读取决策面板中调度员调整后的资源数量与转运医院，
 * 基于自定义需求重新执行单元匹配、路径计算与转运分配，并进入 P3。
 * 重新调度会真正改变后续增援、转运、清障等阶段的内容与最终指标。
 */
async function applyDecisionsAndAdvance() {
  const flow = dispatchFlow;
  if (!flow || !decisionEditor) return;

  const { counts, transferOverrides } = decisionEditor.getDecisions();
  const scenario = flow.plan.scenario;
  const requirements = buildRequests(scenario, counts);
  const btn = $('dispatch-confirm-btn');
  btn.disabled = true;
  showToast('正在按调整后的决策重新生成调度方案…');

  try {
    const plan = await runScheduler({
      scenario,
      depots: data.depots,
      hospitals: data.hospitals,
      algorithm: flow.plan.algorithm,
      routePolicy: flow.plan.routePolicy,
      goal: flow.plan.goal,
      control: flow.plan.control,
      requirements,
      transferOverrides,
    });
    decisionEditor.hide();
    // 以新的调度计划重建流程描述（后续阶段的指挥文案、地图与指标随之更新）
    dispatchFlow = buildDispatchFlow(scenario, plan);
    dispatchFlow.currentIndex = 2;
    enterDispatchStage(3);
  } catch (e) {
    console.error(e);
    btn.disabled = false;
    showToast('决策应用失败：' + (e && e.message ? e.message : e));
  }
}

/** 调度流程全部跑完：输出指标、时序、派出明细，并放开对比入口 */
function finishDispatch() {
  const plan = dispatchFlow.plan;
  renderMetrics(computeMetrics(plan));
  renderTimeline(buildTimeline(plan));
  renderAssignments(plan.assignments);
  // 地图渲染失败不应影响调度结果展示，单独捕获，避免误报“调度失败”
  try {
    mapService.renderPlan(plan);
  } catch (e) {
    console.error(e);
    showToast('调度已完成，但地图渲染异常：' + e.message);
  }
  dispatchDone = true;
  $('run-btn').disabled = false;
  $('compare-btn').disabled = false;
  $('compare-btn').title = '';
  showToast('调度流程完成，可进行结果对比');
}

// ---------- 对比分析 ----------

async function runCompare() {
  if (!currentScenario || !data) {
    showToast('请先选择事故场景');
    return;
  }
  const dim = $('compare-dim').value;
  const c = readControls();
  const scenario = getEffectiveScenario();
  $('compare-btn').disabled = true;
  try {
    if (dim === 'policy') {
      const policies = [
        ['time', '时间优先'],
        ['distance', '距离优先'],
        ['highway', '高速优先'],
        ['congestion', '避开拥堵'],
      ];
      const rows = [];
      let best = -1;
      let bestKey = Infinity;
      for (const [p, name] of policies) {
        const plan = await runScheduler({
          scenario,
          depots: data.depots,
          hospitals: data.hospitals,
          algorithm: c.algorithm,
          routePolicy: p,
          goal: c.goal,
          control: c.control,
        });
        const m = computeMetrics(plan);
        rows.push([name, fmtMin(m.keyArrivalMin), fmtMin(m.towingCompletionMin), fmtMin(m.firstHospitalMin), `${m.cost}`]);
        if (m.keyArrivalMin < bestKey) {
          bestKey = m.keyArrivalMin;
          best = rows.length - 1;
        }
      }
      renderCompare('对比：不同路线策略（关键资源到达时间越小越优）', ['路线策略', '关键资源到达', '清障完成', '伤员送达', '成本'], rows, best);
    } else {
      const goals = [
        ['keyArrival', '关键资源到达'],
        ['towingCompletion', '清障完成'],
        ['cost', '资源占用成本'],
      ];
      const rows = [];
      let best = -1;
      let bestCost = Infinity;
      for (const [g, name] of goals) {
        const plan = await runScheduler({
          scenario,
          depots: data.depots,
          hospitals: data.hospitals,
          algorithm: c.algorithm,
          routePolicy: c.routePolicy,
          goal: g,
          control: c.control,
        });
        const m = computeMetrics(plan);
        rows.push([name, fmtMin(m.keyArrivalMin), fmtMin(m.towingCompletionMin), `${m.cost}`, `${m.dispatched} 个`]);
        if (m.cost < bestCost) {
          bestCost = m.cost;
          best = rows.length - 1;
        }
      }
      renderCompare('对比：不同调度目标（成本越小越优）', ['调度目标', '关键资源到达', '清障完成', '占用成本', '派出单元'], rows, best);
    }
  } catch (e) {
    console.error(e);
    showToast('对比失败：' + e.message);
  } finally {
    // 对比完成后保持对比入口仅在“已跑完一次调度”时可用
    $('compare-btn').disabled = !dispatchDone;
  }
}

// ---------- 地图选点回调 ----------

function onMapPick({ lng, lat }) {
  picking = false;
  $('pick-btn').textContent = '地图选点';
  $('pick-btn').classList.remove('btn-primary');
  mapService.setAccidentClickListener(null);
  const c = readControls();
  const s = buildScenarioFromPoint({ lng, lat }, { type: c.type, severity: c.severity, injured: c.injured, viaTunnelBridge: c.viaTunnelBridge });
  setScenario(s);
  showToast('已在地图上指定事故点');
}

// ---------- 事件绑定 ----------

function wireEvents() {
  $('scenario-select').addEventListener('change', (e) => {
    const s = data.scenarios.find((x) => x.id === e.target.value);
    if (s) setScenario(s);
  });

  $('random-btn').addEventListener('click', () => {
    setScenario(buildRandomScenario());
    showToast('已随机生成事故场景');
  });

  $('pick-btn').addEventListener('click', () => {
    picking = !picking;
    $('pick-btn').textContent = picking ? '点击地图完成选点' : '地图选点';
    $('pick-btn').classList.toggle('btn-primary', picking);
    mapService.setAccidentClickListener(picking ? onMapPick : null);
    if (picking) showToast('请在地图上点击事故位置');
  });

  $('run-btn').addEventListener('click', runCurrent);
  $('compare-btn').addEventListener('click', runCompare);
  $('compare-close').addEventListener('click', hideCompare);
  $('dispatch-confirm-btn').addEventListener('click', onDispatchConfirm);

  $('accident-type').addEventListener('change', () => {
    syncViaTunnelBridgeLock();
    renderScenarioInfo(getEffectiveScenario());
  });
  $('accident-severity').addEventListener('change', () => renderScenarioInfo(getEffectiveScenario()));
  $('accident-injured').addEventListener('change', () => renderScenarioInfo(getEffectiveScenario()));
  $('via-tunnel-bridge').addEventListener('change', () => {
    // 锁定状态下不可交互，仅记录用户主动勾选/取消的值，供后续解锁恢复
    if (!$('via-tunnel-bridge').disabled) viaTunnelBridgeChoice = $('via-tunnel-bridge').checked;
    renderScenarioInfo(getEffectiveScenario());
  });
}

// ---------- 资源点持久化 ----------

/**
 * 编辑器修改驻点/医院数据后调用：把变更写回 JSON 文件，并重新加载、刷新地图标注。
 * @param {'resources'|'hospitals'} kind 需要持久化的数据种类
 */
async function persistData(kind) {
  const file = kind === 'resources' ? 'resources.json' : 'hospitals.json';
  const patch = kind === 'resources' ? { depots: data.depots } : { hospitals: data.hospitals };
  let message = '资源点已保存到 JSON 文件';

  try {
    await saveDataFile(file, patch);
    // 写盘成功后重新加载，确保内存与文件内容一致
    try {
      data = await loadAllData();
    } catch (reloadErr) {
      console.error(reloadErr);
      message = '资源点已写入文件，但重新加载失败：' + (reloadErr && reloadErr.message ? reloadErr.message : reloadErr);
    }
  } catch (saveErr) {
    console.error(saveErr);
    // 例如未通过开发服务器打开（无 /api/data 接口）时，仍用内存数据刷新地图
    message = '资源点已更新，但写入 JSON 文件失败：' + (saveErr && saveErr.message ? saveErr.message : saveErr);
  }

  mapService.drawBase(data.depots, data.hospitals);
  renderDataSummary(data);
  showToast(message);
}

/**
 * 监听地图容器的右键事件：
 *   - 右键已有资源点标注（驻点/医院）：弹出“查看编辑 / 删除”菜单；
 *   - 右键空白处：换算经纬度后弹出“新建资源点”菜单。
 */
function wireMapContextMenu() {
  const mapEl = $('map');
  mapEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!data) return;

    // 命中资源点标注（标注内容带 data-kind / data-id）
    const markerEl =
      e.target && typeof e.target.closest === 'function'
        ? e.target.closest('[data-kind]')
        : null;
    if (markerEl) {
      const kind = markerEl.dataset.kind;
      const id = markerEl.dataset.id;
      if (kind === 'depot') {
        const depot = data.depots.find((d) => d.id === id);
        if (depot) {
          resourceEditor.openContextMenu({ x: e.clientX, y: e.clientY, target: { kind: 'depot', depot } });
        }
      } else if (kind === 'hospital') {
        const hospital = data.hospitals.find((h) => h.id === id);
        if (hospital) {
          resourceEditor.openContextMenu({ x: e.clientX, y: e.clientY, target: { kind: 'hospital', hospital } });
        }
      }
      return;
    }

    // 空白处：屏幕坐标 -> 经纬度
    const rect = mapEl.getBoundingClientRect();
    const lnglat = mapService.screenToLngLat(e.clientX - rect.left, e.clientY - rect.top);
    if (lnglat) {
      resourceEditor.openContextMenu({
        x: e.clientX,
        y: e.clientY,
        target: { kind: 'blank', lng: lnglat.lng, lat: lnglat.lat },
      });
    }
  });
}

// ---------- 初始化 ----------

async function init() {
  renderLegend();

  try {
    data = await loadAllData();
  } catch (e) {
    console.error(e);
    showToast('数据加载失败：' + e.message);
    $('data-summary').textContent = '数据加载失败：' + e.message;
  }

  if (data) {
    populateScenarioSelect(data.scenarios);
    renderDataSummary(data);
  }

  const ok = await mapService.init('map');
  renderStatus(ok);
  if (ok && data) mapService.drawBase(data.depots, data.hospitals);

  if (data && data.scenarios.length) setScenario(data.scenarios[0]);

  resourceEditor = createResourceEditor({ getData: () => data, save: persistData });
  decisionEditor = createDecisionEditor({ getData: () => data });
  wireMapContextMenu();
  wireEvents();
}

init();