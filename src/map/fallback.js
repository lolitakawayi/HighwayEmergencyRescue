/**
 * 地图服务的“估算兜底”模块。
 * 当地图脚本加载失败、查询异常或配额不足时，用直线距离 + 平均速度估算
 * 路径距离与耗时，保证调度与时序演示不中断，并在结果上打 estimate 标记。
 */
import { haversineMeters } from '../model/geo.js';

/** 救援车辆在高速上的平均估算速度（公里/小时） */
const AVG_SPEED_KMH = 40;
/** 直线距离换算为路网距离的折弯系数 */
const ROAD_FACTOR = 1.35;

/**
 * 估算一对起终点的路径方案。
 * 返回与地图服务归一化后一致的格式（alternatives 数组）。
 */
export function estimateRoutes(from, to) {
  const straight = haversineMeters(from, to);
  const distance_m = Math.round(straight * ROAD_FACTOR);
  const duration_s = Math.round((distance_m / 1000 / AVG_SPEED_KMH) * 3600);

  // 生成两套轻微不同的估算方案，供自研择优算法比较
  const alternatives = [
    { distance_m, duration_s, pathPoints: [from, to], cost: distance_m },
    {
      distance_m: Math.round(distance_m * 1.08),
      duration_s: Math.round(duration_s * 0.95),
      pathPoints: [from, to],
      cost: Math.round(distance_m * 1.08),
    },
  ];

  return { source: 'estimate', reason: '', alternatives };
}