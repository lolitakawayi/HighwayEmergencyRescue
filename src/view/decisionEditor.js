/**
 * 调度决策面板（界面层）。
 *
 * 在 P2「现场评估与专业处置」阶段，为“调度员”提供交互式决策空间：
 *   - 增 / 减各类型救援资源数量（可新增原方案没有的资源类型，如为轻微事故加派消防）；
 *   - 为每辆救护车单独指定伤员转运医院；
 *   - 所有资源都受“事故处置下限”约束，不能把关键资源删到下限以下
 *     （例如有伤员时必须至少保留 1 辆救护车）。
 *
 * 本模块只负责收集调度员的决策输入；真正按新决策重新调度（单元匹配、路径
 * 计算、转运分配）由 main.js 调用 scheduler 完成。
 */
import { RESOURCE_TYPE_NAMES, RESOURCE_COLORS } from '../model/types.js';
import { escapeHtml } from '../model/utils.js';
import { minimumCounts } from '../dispatch/requirement.js';

// 面板按固定顺序展示全部资源类型，便于调度员横向比较
const RESOURCE_TYPES = ['traffic', 'fire', 'medical', 'towing', 'maintenance', 'environment'];

export function createDecisionEditor({ getData }) {
  const panel = document.getElementById('decision-panel');
  const rowsEl = panel.querySelector('.decision-rows');
  const transfersEl = panel.querySelector('.decision-transfers');

  let plan = null;
  let scenario = null;
  let counts = {}; // type -> number
  let mins = {}; // type -> 下限
  let transferByUnit = {}; // 救护车单元 id -> 医院 id
  let hospitalCandidates = [];

  /** 某类型资源在全部驻点中的可用单元总数（供调度员判断增派上限） */
  function availableCount(type) {
    const data = getData();
    return data.depots
      .filter((d) => d.type === type)
      .reduce((sum, d) => sum + (d.units ? d.units.length : 0), 0);
  }

  function paintRows() {
    rowsEl.innerHTML = RESOURCE_TYPES.map((t) => {
      const n = counts[t] || 0;
      const min = mins[t] || 0;
      const avail = availableCount(t);
      const atMin = n <= min;
      const over = n > avail; // 超过可用单元，调度时会出现“无可用资源”
      return `
        <div class="decision-row">
          <span class="decision-type">
            <span class="decision-dot" style="background:${RESOURCE_COLORS[t]}"></span>${RESOURCE_TYPE_NAMES[t]}
          </span>
          <span class="decision-control">
            <button type="button" class="decision-btn" data-action="dec" data-type="${t}"${atMin ? ' disabled' : ''} title="减少">−</button>
            <span class="decision-count${over ? ' over' : ''}">${n}</span>
            <button type="button" class="decision-btn" data-action="inc" data-type="${t}" title="增加">＋</button>
          </span>
          <span class="decision-meta">下限 ${min} · 可用 ${avail}</span>
        </div>`;
    }).join('');
  }

  function paintTransfers() {
    const medical = plan.assignments.filter((a) => a.depot && a.request.type === 'medical');
    if (!medical.length || !hospitalCandidates.length) {
      transfersEl.innerHTML = '';
      transfersEl.hidden = true;
      return;
    }
    transfersEl.hidden = false;
    const rows = medical
      .map((a) => {
        const current =
          transferByUnit[a.unit.id] ||
          (a.transfer && a.transfer.hospital ? a.transfer.hospital.id : hospitalCandidates[0].id);
        const opts = hospitalCandidates
          .map(
            (h) =>
              `<option value="${escapeHtml(h.id)}"${h.id === current ? ' selected' : ''}>${escapeHtml(
                h.name
              )}</option>`
          )
          .join('');
        return `<label class="decision-transfer">
          <span class="decision-transfer-unit">${escapeHtml(a.unit.name)}</span>
          <select data-unit="${escapeHtml(a.unit.id)}">${opts}</select>
        </label>`;
      })
      .join('');
    transfersEl.innerHTML =
      `<div class="decision-subtitle">伤员转运医院（每辆救护车单独指定）</div>` + rows;
  }

  /** 依据当前调度计划渲染面板（P2 进入时调用） */
  function render(nextPlan) {
    plan = nextPlan;
    scenario = nextPlan.scenario;
    hospitalCandidates = nextPlan.hospitalCandidates || [];
    mins = minimumCounts(scenario);

    // 初值：以当前计划的需求数量为准（含“无可用资源”的未满足需求，
    // 让调度员看到系统原本想派多少，而不是只看到成功派出的部分）
    counts = {};
    for (const t of RESOURCE_TYPES) counts[t] = 0;
    for (const a of nextPlan.assignments) {
      counts[a.request.type] = (counts[a.request.type] || 0) + 1;
    }

    transferByUnit = {};
    for (const a of nextPlan.assignments) {
      if (a.depot && a.request.type === 'medical' && a.transfer && a.transfer.hospital) {
        transferByUnit[a.unit.id] = a.transfer.hospital.id;
      }
    }

    paintRows();
    paintTransfers();
    panel.hidden = false;
  }

  function hide() {
    panel.hidden = true;
  }

  /** 收集调度员最终决策：{ counts, transferOverrides } */
  function getDecisions() {
    return { counts: { ...counts }, transferOverrides: { ...transferByUnit } };
  }

  // 增/减按钮：点击后更新数量并重绘（受下限约束，下限处“−”按钮禁用）
  panel.addEventListener('click', (e) => {
    const btn = e.target.closest('.decision-btn');
    if (!btn || btn.disabled) return;
    const t = btn.dataset.type;
    const delta = btn.dataset.action === 'inc' ? 1 : -1;
    counts[t] = Math.max(mins[t] || 0, (counts[t] || 0) + delta);
    paintRows();
  });

  // 转运医院下拉：记录“救护车单元 → 医院”
  panel.addEventListener('change', (e) => {
    const sel = e.target.closest('select[data-unit]');
    if (!sel) return;
    transferByUnit[sel.dataset.unit] = sel.value;
  });

  return { render, hide, getDecisions, get visible() { return !panel.hidden; } };
}