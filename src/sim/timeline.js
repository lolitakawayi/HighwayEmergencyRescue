/**
 * 时序推演（仿真层）。
 * 根据调度计划中每类资源的出警准备时间与到达耗时，生成按时间排序的事件序列。
 * 推演完全基于调度结果计算，不依赖地图服务。
 *
 * 除基础的“出发/到达/转运”外，这里还按事故类型补充安全、环境、结构等
 * 特殊处置环节：
 * - 危化/隧道桥梁事故：交巡警到场后设置安全距离与隔离区；
 * - 危化事故：环境监测到场开展监测，洗消后给出“环境监测与洗消确认”；
 * - 隧道/桥梁事故：机电抢险力量开展结构排查。
 */
import { PREP_TIME_MIN } from '../model/types.js';

/** 环境监测与洗消作业耗时（分钟） */
const ENV_WORK_MIN = 10;
/** 隧道/桥梁结构排查耗时（分钟） */
const STRUCT_INSPECT_MIN = 8;

/** 求某类资源最早到达时刻（分钟）；无该资源返回 -1 */
function earliestArrival(assignments, type) {
  const times = assignments
    .filter((a) => a.depot && a.request.type === type && a.route)
    .map((a) => (PREP_TIME_MIN[type] || 0) + a.route.duration_s / 60);
  return times.length ? Math.min(...times) : -1;
}

/**
 * 生成救援时序事件数组。
 * 每个事件形如 { timeMin, label, kind, key, type }。
 */
export function buildTimeline(plan) {
  const events = [{ timeMin: 0, label: '事故报警并接警', kind: 'info', key: false }];

  for (const a of plan.assignments) {
    if (!a.depot) {
      events.push({
        timeMin: -1,
        label: `${a.request.label}：无可用救援资源`,
        kind: 'error',
        key: a.request.key,
        type: a.request.type,
      });
      continue;
    }

    const prep = PREP_TIME_MIN[a.request.type] || 0;
    const travelMin = a.route ? a.route.duration_s / 60 : 0;
    const arriveMin = prep + travelMin;
    const name = `${a.request.label} · ${a.unit.name}（${a.depot.name}）`;

    events.push({ timeMin: prep, label: `${name} 出发`, kind: 'depart', key: a.request.key, type: a.request.type });
    events.push({ timeMin: arriveMin, label: `${name} 到达现场`, kind: 'arrive', key: a.request.key, type: a.request.type });

    if (a.request.type === 'traffic') {
      events.push({ timeMin: arriveMin + 1, label: '交巡警开始实施交通管制', kind: 'info', key: false });
    }

    if (a.transfer) {
      const hospArriveMin = arriveMin + a.transfer.route.duration_s / 60;
      events.push({
        timeMin: arriveMin,
        label: `伤员上车，转运至 ${a.transfer.hospital.name}`,
        kind: 'transfer',
        key: a.request.key,
        type: a.request.type,
      });
      events.push({
        timeMin: hospArriveMin,
        label: `伤员送达 ${a.transfer.hospital.name}`,
        kind: 'transfer',
        key: a.request.key,
        type: a.request.type,
      });
    }
  }

  // 安全约束：危化/隧道桥梁事故在交巡警管制后设置安全距离与隔离区，防止二次事故
  const type = plan.scenario.type;
  const trafficArr = earliestArrival(plan.assignments, 'traffic');
  if ((type === 'hazmat' || type === 'tunnel_bridge') && trafficArr >= 0) {
    events.push({
      timeMin: trafficArr + 1,
      label: '划定警戒区与作业区，设置安全距离与隔离区',
      kind: 'info',
      key: false,
    });
  }

  // 环境约束：危化事故纳入环境监测与洗消确认环节
  if (type === 'hazmat') {
    const envArr = earliestArrival(plan.assignments, 'environment');
    if (envArr >= 0) {
      events.push({ timeMin: envArr, label: '环境监测车到场开展环境监测', kind: 'info', key: false });
      events.push({
        timeMin: envArr + ENV_WORK_MIN,
        label: '洗消与现场清理完成，环境监测与洗消确认',
        kind: 'info',
        key: false,
      });
    }
  }

  // 隧道/桥梁事故：结构排查
  if (type === 'tunnel_bridge') {
    const maintArr = earliestArrival(plan.assignments, 'maintenance');
    if (maintArr >= 0) {
      events.push({ timeMin: maintArr, label: '机电抢险力量到场，开展隧道/桥梁结构排查', kind: 'info', key: false });
      events.push({
        timeMin: maintArr + STRUCT_INSPECT_MIN,
        label: '结构排查完成，确认现场安全',
        kind: 'info',
        key: false,
      });
    }
  }

  // 前往事故地点需经过桥梁/隧道：桥隧两端交通管制与通行保障
  if (plan.scenario.via_tunnel_bridge && type !== 'tunnel_bridge') {
    if (trafficArr >= 0) {
      events.push({
        timeMin: trafficArr + 1,
        label: '桥隧两端实施交通管制与通行保障',
        kind: 'info',
        key: false,
      });
    }
    const maintArr = earliestArrival(plan.assignments, 'maintenance');
    if (maintArr >= 0) {
      events.push({
        timeMin: maintArr,
        label: '机电/养护力量到场，保障桥隧通行',
        kind: 'info',
        key: false,
      });
    }
  }

  events.sort((x, y) => (x.timeMin < 0 ? Infinity : x.timeMin) - (y.timeMin < 0 ? Infinity : y.timeMin));
  return events;
}