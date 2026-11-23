/**
 * 时序推演（仿真层）。
 * 根据调度计划中每类资源的出警准备时间与到达耗时，生成按时间排序的事件序列。
 * 推演完全基于调度结果计算，不依赖地图服务。
 */
import { PREP_TIME_MIN } from '../model/types.js';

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

  events.sort((x, y) => (x.timeMin < 0 ? Infinity : x.timeMin) - (y.timeMin < 0 ? Infinity : y.timeMin));
  return events;
}