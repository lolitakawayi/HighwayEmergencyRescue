/**
 * 纯几何工具：球面距离计算等。
 * 不依赖任何地图服务，供模型层、调度层与地图适配层的“估算兜底”共同使用。
 */

/** 地球平均半径（米） */
const EARTH_RADIUS_M = 6371000;

/**
 * 计算两个经纬度点之间的球面距离（米）。
 * @param {[number, number]} a [lng, lat]
 * @param {[number, number]} b [lng, lat]
 */
export function haversineMeters(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b[1] - a[1]);
  const dLng = rad(b[0] - a[0]);
  const lat1 = rad(a[1]);
  const lat2 = rad(b[1]);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}