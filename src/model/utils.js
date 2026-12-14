/**
 * 通用纯函数工具（模型层）。
 * 供各层共用的字符串转义与格式化函数，避免在界面层/业务层重复实现。
 */

/**
 * HTML 转义，防止数据中的特殊字符破坏 DOM 结构或注入脚本。
 * 数据文件（驻点/医院/场景）内容进入 innerHTML 前必须先经过本函数。
 * @param {*} s 任意值
 * @returns {string}
 */
export function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 把分钟格式化为可读文本（小于 1 分钟显示秒） */
export function fmtMin(min) {
  if (min == null || Number.isNaN(min)) return '—';
  if (min < 1) return `${Math.round(min * 60)} 秒`;
  return `${min.toFixed(1)} 分`;
}

/** 把米格式化为公里文本 */
export function fmtKm(m) {
  if (m == null) return '—';
  return `${(m / 1000).toFixed(1)} km`;
}