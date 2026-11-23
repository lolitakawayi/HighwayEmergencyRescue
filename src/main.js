/**
 * 界面层入口。
 * 负责初始化、事件绑定、以及把各层（数据层/业务层/地图适配层/仿真层）串起来。
 * 本文件不含具体业务算法，只做“调用与展示”的编排。
 */
import './styles.css';

import { loadAllData } from './data/dataLoader.js';
import { mapService } from './map/mapAdapter.js';
import { runScheduler } from './dispatch/scheduler.js';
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
} from './view/render.js';
import { ACCIDENT_TYPE_NAMES, SEVERITY_NAMES } from './model/types.js';

const $ = (id) => document.getElementById(id);

let data = null;
let currentScenario = null;
let picking = false;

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
}

// ---------- 运行单次调度 ----------

async function runCurrent() {
  if (!currentScenario || !data) {
    showToast('请先选择事故场景');
    return;
  }
  const scenario = getEffectiveScenario();
  const c = readControls();
  $('run-btn').disabled = true;
  try {
    const plan = await runScheduler({
      scenario,
      depots: data.depots,
      hospitals: data.hospitals,
      algorithm: c.algorithm,
      routePolicy: c.routePolicy,
      goal: c.goal,
      control: c.control,
    });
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
  } catch (e) {
    console.error(e);
    showToast('调度失败：' + e.message);
  } finally {
    $('run-btn').disabled = false;
  }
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
    $('compare-btn').disabled = false;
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