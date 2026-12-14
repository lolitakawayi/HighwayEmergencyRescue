/**
 * 业务对象辅助函数（模型层）。
 * 数据文件加载后得到的是普通 JSON 对象，这里提供构造、匹配等纯函数，
 * 保持“数据对象”的语义清晰，且不依赖地图服务。
 */
import {
  ACCIDENT_TYPES,
  ACCIDENT_TYPE_NAMES,
  SEVERITY_NAMES,
} from './types.js';
import { haversineMeters } from './geo.js';

/**
 * 随机生成一个事故场景对象（用于“随机生成事故”）。
 * 随机点落在重庆高速公路走廊的经纬度范围内，类型/严重程度随机。
 */
export function buildRandomScenario() {
  const types = Object.values(ACCIDENT_TYPES);
  const type = types[Math.floor(Math.random() * types.length)];
  const severity = 1 + Math.floor(Math.random() * 4);
  // 重庆高速公路走廊大致范围
  const lng = 106.45 + Math.random() * 0.3;
  const lat = 29.4 + Math.random() * 0.35;
  const highways = ['G50沪渝高速', 'G65包茂高速', 'G75兰海高速', 'G42沪蓉高速', '内环快速路'];
  const injured = type === ACCIDENT_TYPES.minor ? 0 : 1 + Math.floor(Math.random() * 4);
  const injuryType =
    type === ACCIDENT_TYPES.hazmat ? 'hazmat' : type === ACCIDENT_TYPES.fire_trapped ? 'burn' : 'trauma';
  const highway = highways[Math.floor(Math.random() * highways.length)];
  const stake = `K${1000 + Math.floor(Math.random() * 500)}+${100 + Math.floor(Math.random() * 800)}`;

  return {
    id: `rand-${Date.now()}`,
    name: `随机生成事故（${highway}）`,
    type,
    type_name: ACCIDENT_TYPE_NAMES[type],
    severity,
    severity_name: SEVERITY_NAMES[severity],
    lng: Number(lng.toFixed(4)),
    lat: Number(lat.toFixed(4)),
    highway,
    stake,
    direction: Math.random() > 0.5 ? '上行' : '下行',
    tunnel_bridge: type === ACCIDENT_TYPES.tunnel_bridge,
    // 前往事故地点是否需经过桥梁/隧道：隧道/桥梁段事故强制为是，其余随机体现重庆桥隧密集特点
    via_tunnel_bridge: type === ACCIDENT_TYPES.tunnel_bridge ? true : Math.random() > 0.5,
    injured,
    injury_type: injured > 0 ? injuryType : 'general',
    concurrent: false,
    note: '随机生成的仿真事故场景。',
  };
}

/**
 * 构造一个“地图选点”产生的事故场景对象。
 * 位置由用户点击地图得到，类型/严重程度/受伤人数由界面控件提供。
 */
export function buildScenarioFromPoint({ lng, lat }, { type, severity, injured, viaTunnelBridge }) {
  const injuryType =
    type === ACCIDENT_TYPES.hazmat ? 'hazmat' : type === ACCIDENT_TYPES.fire_trapped ? 'burn' : 'trauma';
  return {
    id: `picked-${Date.now()}`,
    name: '地图选点事故',
    type,
    type_name: ACCIDENT_TYPE_NAMES[type],
    severity,
    severity_name: SEVERITY_NAMES[severity],
    lng,
    lat,
    highway: '地图选点（待标注）',
    stake: '—',
    direction: '—',
    tunnel_bridge: type === ACCIDENT_TYPES.tunnel_bridge,
    // 隧道/桥梁段事故强制经过桥隧；其余类型沿用界面上的勾选
    via_tunnel_bridge: type === ACCIDENT_TYPES.tunnel_bridge ? true : !!viaTunnelBridge,
    injured: injured > 0 ? injured : type === ACCIDENT_TYPES.minor ? 0 : 1,
    injury_type: type === ACCIDENT_TYPES.minor ? 'general' : injuryType,
    concurrent: false,
    note: '通过地图选点指定的事故位置。',
  };
}

/**
 * 为伤员匹配可接收医院：
 * 1. 优先选择医疗驻点关联的医院（linked_hospitals）中可接收该伤情者；
 * 2. 否则在全部可接收医院中按到事故点的直线距离升序选择。
 * 返回按优先级排序的候选医院数组。
 */
export function matchHospitals(scenario, hospitals, linkedIds = []) {
  const injury = scenario.injury_type || 'general';
  // 健康与救治约束：先按伤情 can_receive 过滤，只保留“能接收该伤情”的医院
  const capable = hospitals.filter((h) => (h.can_receive || []).includes(injury));
  if (!capable.length) return hospitals.slice(0, 1); // 兜底：无匹配时返回第一家
  const [lng, lat] = [scenario.lng, scenario.lat];

  // 先为每家医院缓存一次直线距离，排序比较时不再反复计算球面距离
  const withDist = capable.map((h) => ({
    h,
    dist: haversineMeters([h.lng, h.lat], [lng, lat]),
  }));

  // 在“可接收”的前提下排序：创伤中心资质优先 → 可用床位多者优先 → 距离升序
  const byCapability = (a, b) => {
    const ta = a.h.trauma_center ? 0 : 1;
    const tb = b.h.trauma_center ? 0 : 1;
    if (ta !== tb) return ta - tb;
    if ((b.h.beds || 0) !== (a.h.beds || 0)) return (b.h.beds || 0) - (a.h.beds || 0);
    return a.dist - b.dist;
  };

  const linked = linkedIds
    .map((id) => withDist.find((x) => x.h.id === id))
    .filter(Boolean)
    .sort(byCapability)
    .map((x) => x.h);
  const rest = withDist
    .filter((x) => !linked.includes(x.h))
    .sort(byCapability)
    .map((x) => x.h);
  return [...linked, ...rest];
}