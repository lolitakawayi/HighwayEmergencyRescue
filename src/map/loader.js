/**
 * 地图脚本就绪等待器（地图适配层入口兜底）。
 * 高德脚本通过 <script> 异步加载，页面代码若抢跑会拿不到全局 AMap 对象，
 * 因此统一在这里轮询等待，避免“还没加载完就调用”。
 */

/**
 * 等待高德地图脚本就绪，返回全局 AMap 对象。
 * @param {number} timeoutMs 超时时间（毫秒）
 * @returns {Promise<object>} 就绪后的 window.AMap
 */
export function waitMapReady(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    // 已经就绪：直接返回
    if (window.AMap) return resolve(window.AMap);
    const started = Date.now();
    const timer = setInterval(() => {
      if (window.AMap) {
        clearInterval(timer);
        resolve(window.AMap);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        reject(new Error('地图脚本加载超时'));
      }
    }, 100);
  });
}