/**
 * 仿真环境基础参数（模型层）。
 * 集中管理可调参数，使推演口径具备现实参照（重庆高速实践与行业时限规范），
 * 统一在此处调整即可全局生效，避免参数散落各处导致口径不一致。
 *
 * 参照《仿真环境的基础参数与统一时序框架》整理：
 *  - 救援驻点平均辐射半径约 18 公里；
 *  - 清障到场目标 30 分钟、出动响应白天 5 / 夜间 10 分钟；
 *  - 消防高速到场参考不超过 20 分钟；
 *  - 危化品事故全流程参考 50 分钟恢复通行；
 *  - 重伤员“黄金 1 小时”救治窗口；
 *  - 管制区白天在来车方向 50—150 米外放置锥筒和警告标志。
 */

// ---------- 一、可内置的“真实环境”参考参数 ----------

/** 救援驻点平均辐射半径（公里）——参照重庆高速平均 18 公里布设救援驻点 */
export const DEPOT_RADIUS_KM = 18;

/** 清障救援到场目标（分钟）——参照重庆 125 个常驻清障点实现 30 分钟到达 */
export const TOWING_ARRIVAL_TARGET_MIN = 30;

/** 清障出动响应时间（分钟）：白天 / 夜间 */
export const TOWING_DISPATCH_DAY_MIN = 5;
export const TOWING_DISPATCH_NIGHT_MIN = 10;

/** 消防到场参考值（分钟）：城市 / 高速 */
export const FIRE_ARRIVAL_CITY_MIN = 10;
export const FIRE_ARRIVAL_HIGHWAY_MIN = 20;

/** 危化品事故全流程参考（分钟）——从启动预案到恢复通行 */
export const HAZMAT_FULL_FLOW_MIN = 50;

/** 重伤员“黄金 1 小时”救治窗口（分钟） */
export const GOLDEN_HOUR_MIN = 60;

/** 航空救援：自检伤决定申请至伤员送达医院的响应时间（分钟）。
 *  地面转运超黄金 1 小时时触发，用于与地面方案对比“提前量”。 */
export const AVIATION_RESPONSE_MIN = 20;

/** 管制区设置：白天在来车方向放置锥筒和警告标志的距离（米） */
export const CONTROL_CONE_MIN_M = 50;
export const CONTROL_CONE_MAX_M = 150;

// ---------- 二、时序推演作业耗时参数 ----------

/** 交巡警到场后完成交通管制、打开“允许进入作业区”开关所需时间（分钟） */
export const CONTROL_SETUP_MIN = 1;

/** 抢通至少一个车道所需作业耗时（分钟）——交巡警协同清障/养护完成 */
export const LANE_OPEN_WORK_MIN = 6;

/** 消防灭火/破拆现场作业耗时（分钟），完成后确认无燃爆风险 */
export const FIRE_WORK_MIN = 10;

/** 清障现场作业平均耗时（分钟），用于估算清障完成时间 */
export const TOWING_WORK_MIN = 15;

/** 养护路面清理与设施检查耗时（分钟） */
export const MAINT_CLEAN_MIN = 8;

/** 环境监测与洗消作业耗时（分钟） */
export const ENV_WORK_MIN = 10;

/** 隧道/桥梁结构排查耗时（分钟） */
export const STRUCT_INSPECT_MIN = 8;

// ---------- 三、交通管制绕行与桥隧通行影响 ----------

/** 管制绕行：绕行点偏离事故点约 2~3 公里，去程加回程合计多绕约 5 公里 */
export const DETOUR_KM = 5;

/** 救援车辆在高速上的平均绕行速度（公里/小时），用于估算绕行耗时 */
export const DETOUR_SPEED_KMH = 40;

/** 桥隧通行影响：救援车辆经桥梁/隧道时，受限高限宽、单洞交替通行、
 *  隧道内限速、桥面横风减速等影响，等效增加的通行时间（分钟） */
export const TUNNEL_BRIDGE_DELAY_MIN = 4;

/** 桥隧通行影响的等效绕行距离（公里） */
export const TUNNEL_BRIDGE_EXTRA_KM = 3;