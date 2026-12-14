/**
 * 界面层入口。
 * 负责初始化、事件绑定、以及把各层（数据层/业务层/地图适配层/仿真层）串起来。
 * 本文件不含具体业务算法，只做“调用与展示”的编排。
 */
import './styles.css';

import { loadAllData } from './data/dataLoader.js';
import { mapService } from './map/mapAdapter.js';
import { runScheduler } from './dispatch/scheduler.js';
import { buildDispatchFlow } from './dispatch/flow.js';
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

// ---------- 读取界面控件 ----------

function readControls() {
  return {
    type: $('accident-type').value,
    severity: Number($('accident-severity').value),
    injured: Number($('accident-injured').value) || 0,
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
    type_name: ACCIDENT_TYPE_NAMES[c.type] || currentScenario.type_name,
    severity_name: SEVERITY_NAMES[c.severity] || currentScenario.severity_name,
    injury_type: c.injured > 0 ? injuryType : 'general',
  };
}

// ---------- 场景切换 ----------

function setScenario(scenario, { syncControls = true } = {}) {
  currentScenario = scenario;
  if (syncControls) {
    $('accident-type').value = scenario.type;
    $('accident-severity').value = String(scenario.severity);
    $('accident-injured').value = scenario.injured;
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
  resetDispatchConsole();
  showToast('指挥中心受理报警，正在生成调度方案…');
  try {
    // 先生成完整调度计划（先行部队与增援同源，保证最终指标与时序一致），
    // 再按“接警受理 → 先行部队出动 → 现场评估 → 增援与转运 → 处置完成”逐段呈现。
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
    enterDispatchStage(next);
  } else {
    finishDispatch();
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
  const s = buildScenarioFromPoint({ lng, lat }, { type: c.type, severity: c.severity, injured: c.injured });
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

  ['accident-type', 'accident-severity', 'accident-injured'].forEach((id) => {
    $(id).addEventListener('change', () => renderScenarioInfo(getEffectiveScenario()));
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

  wireEvents();
}

init();