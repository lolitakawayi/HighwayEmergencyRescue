/**
 * 界面层渲染工具。
 * 只负责把数据变成 DOM，不包含任何业务逻辑。
 */
import {
  RESOURCE_COLORS,
  RESOURCE_TYPE_NAMES,
  EQUIPMENT_NAMES,
  ACCIDENT_TYPE_NAMES,
  ACCIDENT_TYPE_REQUIREMENTS,
  SEVERITY_NAMES,
  PREP_TIME_MIN,
  HOSPITAL_COLOR,
  ACCIDENT_COLOR,
} from '../model/types.js';
import { escapeHtml, fmtMin, fmtKm } from '../model/utils.js';

// 保持对外导出一致（main.js 等调用方仍从本模块引入格式化函数）
export { fmtMin, fmtKm };

// ---------- DOM 便捷方法 ----------

const $ = (id) => document.getElementById(id);

export function showToast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => {
    t.hidden = true;
  }, ms);
}

// ---------- 地图状态 ----------

export function renderStatus(mapReady) {
  const el = $('map-status');
  if (mapReady) {
    el.textContent = '地图已连接（实时路径）';
    el.className = 'status-tag ok';
  } else {
    el.textContent = '地图不可用（估算模式）';
    el.className = 'status-tag warn';
  }
}

// ---------- 图例 ----------

export function renderLegend() {
  const items = [];
  for (const [type, color] of Object.entries(RESOURCE_COLORS)) {
    items.push(`<div><span class="dot" style="background:${color}"></span>${RESOURCE_TYPE_NAMES[type]}</div>`);
  }
  items.push(`<div><span class="dot" style="background:${HOSPITAL_COLOR}"></span>医院</div>`);
  items.push(`<div><span class="dot" style="background:${ACCIDENT_COLOR}"></span>事故点</div>`);
  items.push(`<div><span class="line" style="background:#1e6fd9;box-shadow:0 0 0 2px #0f172a"></span>救援路径（实线）</div>`);
  items.push(`<div><span class="line" style="background:#999;border-top:2px dashed #999"></span>转运 / 估算路径（虚线）</div>`);
  $('legend').innerHTML = items.join('');
}

// ---------- 数据概览 ----------

export function renderDataSummary(data) {
  const unitCount = data.depots.reduce((s, d) => s + d.units.length, 0);
  $('data-summary').textContent =
    `救援驻点 ${data.depots.length} 处 / 救援单元 ${unitCount} 个\n` +
    `医院 ${data.hospitals.length} 家\n` +
    `预置事故场景 ${data.scenarios.length} 个\n` +
    `坐标系：${data.coordSystem}`;
}

// ---------- 场景下拉 ----------

export function populateScenarioSelect(scenarios) {
  const sel = $('scenario-select');
  sel.innerHTML = scenarios
    .map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`)
    .join('');
}

// ---------- 场景信息 ----------

export function renderScenarioInfo(scenario) {
  if (!scenario) {
    $('scenario-info').textContent = '尚未选择事故场景。';
    return;
  }
  const req = ACCIDENT_TYPE_REQUIREMENTS[scenario.type];
  const lines = [
    `类型：${ACCIDENT_TYPE_NAMES[scenario.type] || scenario.type_name}`,
    `严重程度：${SEVERITY_NAMES[scenario.severity] || scenario.severity_name}`,
    `位置：${scenario.highway} ${scenario.stake || ''}${scenario.tunnel_bridge ? '（隧道/桥梁）' : ''}`,
    `前往现场需经过桥梁/隧道：${scenario.via_tunnel_bridge ? '是' : '否'}`,
    `受伤人数：${scenario.injured}`,
    req ? `处置要求：${req}` : '',
    scenario.concurrent ? '（并发事故，资源需求加倍）' : '',
  ];
  $('scenario-info').textContent = lines.filter(Boolean).join('\n');
}

// ---------- 调度指标 ----------

export function renderMetrics(metrics) {
  const cards = [
    { label: '关键资源到达时间', value: fmtMin(metrics.keyArrivalMin) },
    { label: '抢通完成时间', value: fmtMin(metrics.laneOpenMin) },
    { label: '清障完成时间', value: fmtMin(metrics.towingCompletionMin) },
    { label: '伤员最早送达', value: fmtMin(metrics.firstHospitalMin) },
    { label: '黄金1小时', value: metrics.goldenHourMet == null ? '—' : metrics.goldenHourMet ? '达标' : '超时', small: true },
    { label: '全面恢复时间', value: fmtMin(metrics.restoreMin) },
    { label: '管制持续时间', value: fmtMin(metrics.controlDurationMin) },
    { label: '总救援时长', value: fmtMin(metrics.totalMin) },
    { label: '派出单元数', value: `${metrics.dispatched} 个` },
    { label: '资源占用成本', value: `${metrics.cost}` },
    { label: '最大管制延误', value: fmtMin(metrics.controlDelayMin) },
    { label: '桥隧通行延误', value: fmtMin(metrics.tunnelBridgeDelayMin) },
    { label: '超时预警', value: `${metrics.timeoutWarnings} 次` },
    { label: '航空救援', value: metrics.aviationTriggered ? '已触发' : '未触发', small: true },
    { label: '未满足需求', value: `${metrics.unmet}` },
    { label: '路径数据来源', value: metrics.mapSource === 'live' ? '实时' : '估算', small: true },
  ];
  $('metrics').innerHTML = cards
    .map(
      (c) =>
        `<div class="metric-card"><div class="m-label">${c.label}</div>` +
        `<div class="m-value${c.small ? ' small' : ''}">${c.value}</div></div>`
    )
    .join('');
}

// ---------- 时序推演 ----------

export function renderTimeline(events) {
  const el = $('timeline');
  if (!events || !events.length) {
    el.innerHTML = '<div class="info-box">暂无时序事件。</div>';
    return;
  }
  el.innerHTML = events
    .map((e) => {
      const cls = [];
      if ((e.kind === 'arrive' && e.key) || e.kind === 'error') cls.push('key');
      if (e.kind === 'done') cls.push('done');
      if (e.kind === 'warn') cls.push('warn');
      const timeText = e.timeMin < 0 ? '—' : fmtMin(e.timeMin);
      const phase = e.phase ? `<span class="tl-phase">${e.phase}</span>` : '';
      return `<div class="tl-event${cls.length ? ' ' + cls.join(' ') : ''}"><span class="tl-time">${timeText}</span>${phase}${escapeHtml(e.label)}</div>`;
    })
    .join('');
}

// ---------- 资源派出明细 ----------

export function renderAssignments(assignments) {
  const el = $('assignments');
  if (!assignments || !assignments.length) {
    el.innerHTML = '<div class="info-box">暂无派出明细。</div>';
    return;
  }
  const rows = assignments
    .map((a) => {
      const color = RESOURCE_COLORS[a.request.type] || '#999';
      if (!a.depot) {
        return `<tr><td><span class="badge" style="background:${color}">${RESOURCE_TYPE_NAMES[a.request.type]}</span></td>` +
          `<td colspan="4">无可用资源（${escapeHtml(a.request.label)}）</td></tr>`;
      }
      const dist = a.route ? fmtKm(a.route.distance_m) : '—';
      const arrive = a.route
        ? fmtMin((PREP_TIME_MIN[a.request.type] || 0) + a.route.duration_s / 60)
        : '—';
      const notes = [];
      if (a.request.equipment === 'crane') notes.push('吊车');
      if (a.controlDelayMin > 0) notes.push(`管制绕行 +${a.controlDelayMin} 分`);
      if (a.tunnelBridgeDelayMin > 0) notes.push(`桥隧通行 +${a.tunnelBridgeDelayMin} 分`);
      if (a.entryWaitMin > 0) notes.push(`等待管制 +${a.entryWaitMin} 分`);
      if (a.transfer) notes.push(`转运→${escapeHtml(a.transfer.hospital.name)}`);
      if (a.routeSource !== 'live') notes.push('估算');
      return (
        `<tr>` +
        `<td><span class="badge" style="background:${color}">${RESOURCE_TYPE_NAMES[a.request.type]}</span></td>` +
        `<td>${escapeHtml(a.unit.name)}<br/><span style="color:#6b7280">${escapeHtml(EQUIPMENT_NAMES[a.unit.equipment] || a.unit.equipment)}</span></td>` +
        `<td>${escapeHtml(a.depot.name)}</td>` +
        `<td>${dist}</td>` +
        `<td>${arrive}</td>` +
        `<td>${notes.join('；') || '—'}</td>` +
        `</tr>`
      );
    })
    .join('');
  el.innerHTML =
    `<table class="assign-table"><thead><tr>` +
    `<th>类型</th><th>单元</th><th>驻点</th><th>距离</th><th>到达</th><th>备注</th>` +
    `</tr></thead><tbody>${rows}</tbody></table>`;
}

// ---------- 调度指挥台（分阶段流程） ----------

export function renderDispatchSteps(stages, currentIndex) {
  $('dispatch-steps').innerHTML = stages
    .map((s, i) => {
      const cls = i < currentIndex ? 'done' : i === currentIndex ? 'active' : '';
      return `<span class="dispatch-step ${cls}">${s.title}</span>`;
    })
    .join('');
}

export function renderDispatchMessage(stage) {
  const el = $('dispatch-message');

  // 移除初始提示占位（首次进入阶段时）
  const placeholder = el.querySelector('.dispatch-message-placeholder');
  if (placeholder) placeholder.remove();

  // 若已有历史消息，先插入一个向下箭头作为两步之间的连接
  if (el.querySelector('.dispatch-message-block')) {
    const arrow = document.createElement('div');
    arrow.className = 'dispatch-message-arrow';
    arrow.textContent = '↓';
    el.appendChild(arrow);
  }

  // 新信息追加到上一步信息下方（保留历史，便于回顾检查）
  const block = document.createElement('div');
  block.className = 'dispatch-message-block';

  const title = document.createElement('div');
  title.className = 'dispatch-message-title';
  title.textContent = stage.title;

  const body = document.createElement('div');
  body.className = 'dispatch-message-body';
  body.textContent = stage.message;

  block.appendChild(title);
  block.appendChild(body);
  el.appendChild(block);

  // 滚动到最新一条
  el.scrollTop = el.scrollHeight;

  $('dispatch-confirm-btn').textContent = stage.confirmText;
  $('dispatch-confirm-btn').disabled = false;
}

export function resetDispatchConsole() {
  $('dispatch-steps').innerHTML = '';
  const el = $('dispatch-message');
  el.innerHTML = '';
  const placeholder = document.createElement('div');
  placeholder.className = 'dispatch-message-placeholder';
  placeholder.textContent = '点击左侧「运行调度仿真」开始指挥调度。';
  el.appendChild(placeholder);
  $('dispatch-confirm-btn').textContent = '等待启动';
  $('dispatch-confirm-btn').disabled = true;
}

// ---------- 对比结果 ----------

export function renderCompare(title, headers, rows, bestIndex = -1) {
  $('compare-title').textContent = title;
  const head = headers.map((h) => `<th>${h}</th>`).join('');
  const body = rows
    .map((r, i) => {
      const cls = i === bestIndex ? ' class="best"' : '';
      return `<tr${cls}>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`;
    })
    .join('');
  $('compare-table-wrap').innerHTML =
    `<table class="compare-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  $('compare-bar').hidden = false;
}

export function hideCompare() {
  $('compare-bar').hidden = true;
}