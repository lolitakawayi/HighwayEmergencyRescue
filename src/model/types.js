/**
 * 业务常量与枚举定义（模型层）。
 * 这里只声明“是什么”，不包含任何地图或调度逻辑，供各层统一引用，
 * 避免字符串散落在代码各处造成拼写不一致。
 */

// ---------- 资源类型 ----------
export const RESOURCE_TYPES = {
  traffic: 'traffic', // 交巡警/交通执法
  fire: 'fire', // 消防救援
  medical: 'medical', // 医疗急救
  towing: 'towing', // 车辆清障救援
  maintenance: 'maintenance', // 养护/机电抢险
  environment: 'environment', // 环境监测与处置
};

export const RESOURCE_TYPE_NAMES = {
  traffic: '交巡警/交通执法',
  fire: '消防救援',
  medical: '医疗急救',
  towing: '车辆清障',
  maintenance: '养护/机电抢险',
  environment: '环境监测与处置',
};

// 各资源类型出警前的准备（响应）时间（分钟），用于体现时序上的先后
export const PREP_TIME_MIN = {
  traffic: 0, // 交巡警接警后立即出警（安全约束：最先派出）
  fire: 2,
  medical: 1,
  towing: 3,
  maintenance: 3,
  environment: 4, // 环境监测需装载检测/洗消装备，准备时间较长
};

// 资源占用成本权重（用于“最小化资源占用成本”目标）
export const UNIT_COST = {
  traffic: 1,
  fire: 3,
  medical: 2,
  towing: 2,
  maintenance: 3,
  environment: 4,
};

// ---------- 事故类型 ----------
export const ACCIDENT_TYPES = {
  minor: 'minor', // 一般车辆故障或轻微碰撞
  fire_trapped: 'fire_trapped', // 车辆起火或人员被困
  hazmat: 'hazmat', // 危化品泄漏或涉危事故
  tunnel_bridge: 'tunnel_bridge', // 隧道或桥梁段事故
};

export const ACCIDENT_TYPE_NAMES = {
  minor: '一般车辆故障或轻微碰撞',
  fire_trapped: '车辆起火或人员被困',
  hazmat: '危化品泄漏或涉危事故',
  tunnel_bridge: '隧道或桥梁段事故',
};

// 各事故类型对应的差异化处置要求（用于界面明确标注，而非简单概括为“消防/医疗”）
export const ACCIDENT_TYPE_REQUIREMENTS = {
  minor: '交巡警先期管控 + 拖车/吊车清障，一般无需消防与医疗。',
  fire_trapped: '消防灭火/破拆 + 医疗急救 + 清障协同，伤员尽快转运。',
  hazmat: '大范围交通管制 + 危化处置（泡沫/洗消）+ 环境监测与洗消 + 隔离区。',
  tunnel_bridge: '消防排烟/破拆 + 机电抢险 + 结构排查 + 吊装清障 + 隔离区。',
};

// ---------- 严重程度 ----------
export const SEVERITY_NAMES = {
  1: '轻微',
  2: '一般',
  3: '严重',
  4: '特别严重',
};

// ---------- 装备类型 ----------
export const EQUIPMENT_NAMES = {
  patrol_car: '巡逻车',
  fire_truck: '消防车',
  hazmat_truck: '危化处置车',
  ambulance: '救护车',
  tow_truck: '拖车',
  crane: '吊车',
  engineering_vehicle: '工程抢险车',
  monitor_vehicle: '环境监测车',
  decon_vehicle: '洗消处置车',
};

// ---------- 地图标注与路径配色（供地图适配层取用） ----------
export const RESOURCE_COLORS = {
  traffic: '#1e6fd9', // 蓝
  fire: '#ff7a00', // 橙
  medical: '#2f9e6e', // 绿
  towing: '#e6b800', // 黄
  maintenance: '#8a4fd8', // 紫
  environment: '#0ea5b7', // 青（环境监测与处置）
};

export const HOSPITAL_COLOR = '#e5484d';
export const ACCIDENT_COLOR = '#d40000';

// ---------- 每种事故类型下决定“关键资源到达时间”的资源类型集合 ----------
export const KEY_RESOURCE_TYPES = {
  minor: ['towing'],
  fire_trapped: ['fire', 'medical'],
  hazmat: ['fire', 'medical'],
  tunnel_bridge: ['fire', 'medical'],
};

// ---------- 坐标合法范围（中国境内经纬度大致范围） ----------
// 供数据加载校验与资源点编辑器复用，避免多处重复定义。
export const CHINA_LNG = [73, 135];
export const CHINA_LAT = [18, 54];