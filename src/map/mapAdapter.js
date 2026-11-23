/**
 * 地图适配层（唯一与地图服务打交道的模块）。
 *
 * 全项目所有与高德地图 AMap 相关的代码只出现在本文件（及同目录的 loader.js /
 * fallback.js）。对外统一返回组内约定的格式，业务层、调度层、界面层绝不直接
 * 使用 AMap 对象。
 *
 * 对外提供的 mapService 方法：
 *   init / drawBase / renderPlan / clearDynamic / setAccidentClickListener /
 *   queryRoutes / geocode
 */
import { waitMapReady } from './loader.js';
import { estimateRoutes } from './fallback.js';
import {
  RESOURCE_COLORS,
  RESOURCE_TYPE_NAMES,
  ACCIDENT_COLOR,
} from '../model/types.js';

// 界面路线策略 → 高德 DrivingPolicy 常量（换平台只需改这一张表）
const POLICY_MAP = {
  time: 'LEAST_TIME', // 时间优先
  distance: 'LEAST_DISTANCE', // 距离优先
  highway: 'LEAST_TIME', // 高速优先（高德无直接常量，近似最快到达，见配置说明）
  congestion: 'REAL_TRAFFIC', // 避开拥堵（结合实时路况）
};

// 地图实例与插件实例（内部状态）
let map = null;
let AMapRef = null;
let driving = null;
let geocoder = null;
let infoWin = null;
let clickHandler = null;
const baseLayer = []; // 基础标注（驻点、医院）
const dynamicLayer = []; // 动态标注与路径（事故点、救援路线）
const routeCache = new Map(); // 路径查询缓存，避免重复请求

// ---------------- 内部工具 ----------------

/** 清除某个图层里的全部覆盖物 */
function clearLayer(layer) {
  for (const o of layer) {
    try {
      o.setMap(null);
    } catch (e) {
      /* 忽略 */
    }
  }
  layer.length = 0;
}

/**
 * 根据一组 [lng,lat] 点自适应地图视野。
 * 这里手动计算边界并调用 setBounds，而不是 setFitView 传 LngLat 数组：
 * 部分 AMap 版本会对传入项调用 getBounds()，而 LngLat 没有该方法，会抛
 * “getBounds is not a function”。
 */
function fitMapToPoints(points) {
  if (!map || !points || !points.length) return;
  let minLng = Infinity;
  let maxLng = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const p of points) {
    if (p[0] < minLng) minLng = p[0];
    if (p[0] > maxLng) maxLng = p[0];
    if (p[1] < minLat) minLat = p[1];
    if (p[1] > maxLat) maxLat = p[1];
  }
  // 预留边距，避免点位贴到地图边缘
  const padLng = Math.max((maxLng - minLng) * 0.15, 0.01);
  const padLat = Math.max((maxLat - minLat) * 0.25, 0.01);
  const sw = new AMapRef.LngLat(minLng - padLng, minLat - padLat);
  const ne = new AMapRef.LngLat(maxLng + padLng, maxLat + padLat);
  map.setBounds(new AMapRef.Bounds(sw, ne));
}

/** 生成彩色圆点标注的 HTML */
function dotContent(color, size = 14) {
  return `<div class="marker-dot" style="background:${color};width:${size}px;height:${size}px;"></div>`;
}

/** 点选标注时弹出的信息窗内容 */
function buildInfoContent(ext) {
  if (!ext) return '';
  const { kind, name, typeName, detail } = ext;
  const lines = [`<strong>${name}</strong>`, `<div>${typeName || ''}</div>`];
  if (detail) {
    if (detail.highway) lines.push(`<div>${detail.highway}${detail.stake ? ' ' + detail.stake : ''}</div>`);
    if (detail.address) lines.push(`<div>${detail.address}</div>`);
    if (detail.direction) lines.push(`<div>方向：${detail.direction}</div>`);
    if (kind === 'depot' && detail.units) lines.push(`<div>可派出单元：${detail.units.length}</div>`);
    if (kind === 'hospital') lines.push(`<div>可接收：${(detail.can_receive || []).join('、')}</div>`);
    if (kind === 'accident') lines.push(`<div>严重程度：${detail.severity_name || ''}</div>`);
  }
  return lines.join('');
}

/** 显示标注信息窗 */
function showInfo(marker) {
  if (!map || !infoWin) return;
  const ext = marker.getExtData();
  infoWin.setContent(buildInfoContent(ext));
  infoWin.open(map, marker.getPosition());
}

/** 懒加载驾车规划插件（只初始化一次） */
function loadDriving() {
  return new Promise((resolve, reject) => {
    if (driving) return resolve(driving);
    if (!AMapRef) return reject(new Error('地图不可用'));
    AMapRef.plugin('AMap.Driving', () => {
      driving = new AMapRef.Driving({});
      resolve(driving);
    });
    // 超时兜底
    setTimeout(() => {
      if (!driving) reject(new Error('驾车规划插件加载超时'));
    }, 8000);
  });
}

/** 懒加载地理编码插件 */
function loadGeocoder() {
  return new Promise((resolve, reject) => {
    if (geocoder) return resolve(geocoder);
    if (!AMapRef) return reject(new Error('地图不可用'));
    AMapRef.plugin('AMap.Geocoder', () => {
      geocoder = new AMapRef.Geocoder({});
      resolve(geocoder);
    });
    setTimeout(() => {
      if (!geocoder) reject(new Error('地理编码插件加载超时'));
    }, 8000);
  });
}

/** 把高德返回的一条路线归一化为组内统一格式 */
function normalizeRoute(route) {
  const path = [];
  if (route.steps) {
    for (const s of route.steps) {
      if (s.path) for (const p of s.path) path.push([p.lng, p.lat]);
    }
  }
  return {
    distance_m: route.distance,
    duration_s: route.time,
    pathPoints: path,
    cost: route.distance, // 成本以距离为代理（供自研评分使用）
  };
}

// ---------------- 对外服务 ----------------

export const mapService = {
  /** 地图是否已初始化成功 */
  get ready() {
    return !!map;
  },
  /** AMap 全局对象是否可用 */
  get available() {
    return !!AMapRef;
  },

  /**
   * 初始化地图实例。
   * @returns {Promise<boolean>} 成功返回 true；失败返回 false（进入估算模式）
   */
  async init(containerId) {
    try {
      AMapRef = await waitMapReady();
      map = new AMapRef.Map(containerId, {
        center: [106.55, 29.56], // 重庆市中心附近
        zoom: 10,
        viewMode: '2D',
      });
      infoWin = new AMapRef.InfoWindow({ offset: new AMapRef.Pixel(0, -24) });
      return true;
    } catch (e) {
      console.warn('[map] 地图初始化失败，进入估算模式：', e);
      AMapRef = null;
      map = null;
      return false;
    }
  },

  /**
   * 绘制基础标注（救援驻点 + 医院），通常在初始化时调用一次。
   */
  drawBase(depots, hospitals) {
    if (!map) return;
    clearLayer(baseLayer);

    for (const d of depots) {
      const color = RESOURCE_COLORS[d.type] || '#999999';
      const m = new AMapRef.Marker({
        position: [d.lng, d.lat],
        content: dotContent(color),
        offset: new AMapRef.Pixel(-7, -7),
        title: d.name,
      });
      m.setExtData({ kind: 'depot', name: d.name, typeName: RESOURCE_TYPE_NAMES[d.type], detail: d });
      m.on('click', () => showInfo(m));
      m.setMap(map);
      baseLayer.push(m);
    }

    for (const h of hospitals) {
      const m = new AMapRef.Marker({
        position: [h.lng, h.lat],
        content: `<div class="marker-hospital">H</div>`,
        offset: new AMapRef.Pixel(-9, -9),
        title: h.name,
      });
      m.setExtData({ kind: 'hospital', name: h.name, typeName: h.level_name, detail: h });
      m.on('click', () => showInfo(m));
      m.setMap(map);
      baseLayer.push(m);
    }
  },

  /**
   * 清除动态图层（事故点、救援路线），切换场景时调用。
   */
  clearDynamic() {
    clearLayer(dynamicLayer);
  },

  /**
   * 根据一次调度结果绘制事故点与救援路径。
   * 绘制内容与调度结果同源，保证“图上画的 = 系统算的”。
   */
  renderPlan(plan) {
    if (!map) return;
    this.clearDynamic();

    const s = plan.scenario;
    // 事故点
    const accMarker = new AMapRef.Marker({
      position: [s.lng, s.lat],
      content: dotContent(ACCIDENT_COLOR, 18),
      offset: new AMapRef.Pixel(-9, -9),
      title: s.name,
    });
    accMarker.setExtData({ kind: 'accident', name: s.name, typeName: s.type_name, detail: s });
    accMarker.on('click', () => showInfo(accMarker));
    accMarker.setMap(map);
    dynamicLayer.push(accMarker);

    const fitPoints = [[s.lng, s.lat]];

    for (const a of plan.assignments) {
      const color = RESOURCE_COLORS[a.request.type] || '#999999';
      const path =
        a.route && a.route.pathPoints && a.route.pathPoints.length
          ? a.route.pathPoints
          : [
              [a.depot.lng, a.depot.lat],
              [s.lng, s.lat],
            ];
      const poly = new AMapRef.Polyline({
        path,
        strokeColor: color,
        strokeWeight: 3,
        strokeOpacity: 0.85,
        strokeStyle: 'solid',
      });
      poly.setMap(map);
      dynamicLayer.push(poly);
      fitPoints.push([a.depot.lng, a.depot.lat]);

      // 伤员转运路线（虚线）
      if (a.transfer && a.transfer.route && a.transfer.route.pathPoints.length) {
        const tpoly = new AMapRef.Polyline({
          path: a.transfer.route.pathPoints,
          strokeColor: color,
          strokeWeight: 3,
          strokeOpacity: 0.8,
          strokeStyle: 'dashed',
        });
        tpoly.setMap(map);
        dynamicLayer.push(tpoly);
        fitPoints.push([a.transfer.hospital.lng, a.transfer.hospital.lat]);
      }
    }

    // 自适应视野，让所有关键点都进入画面（失败也不影响调度结果展示）
    try {
      fitMapToPoints(fitPoints);
    } catch (e) {
      console.warn('[map] 视野自适应失败，已忽略：', e);
    }
  },

  /**
   * 设置“地图选点”监听：点击地图回调 {lng, lat}。
   * 传 null 表示取消监听。
   */
  setAccidentClickListener(cb) {
    if (!map) return;
    if (clickHandler) {
      map.off('click', clickHandler);
      clickHandler = null;
    }
    if (cb) {
      clickHandler = (e) => cb({ lng: e.lnglat.getLng(), lat: e.lnglat.getLat() });
      map.on('click', clickHandler);
    }
  },

  /**
   * 驾车路径规划（统一出口）。
   * @param {[number,number]} from 起点 [lng, lat]
   * @param {[number,number]} to 终点 [lng, lat]
   * @param {object} opts { policy: 'time'|'distance'|'highway'|'congestion', waypoints: [[lng,lat],...] }
   * @returns {Promise<{source, reason, alternatives}>}
   */
  async queryRoutes(from, to, { policy = 'time', waypoints = [] } = {}) {
    const wpts = (waypoints || []).map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`);
    const key = `${from[0].toFixed(5)},${from[1].toFixed(5)}_${to[0].toFixed(5)},${to[1].toFixed(5)}_${policy}_${wpts.join(';')}`;
    if (routeCache.has(key)) return routeCache.get(key);

    // 地图不可用：直接估算兜底
    if (!AMapRef) {
      const fb = estimateRoutes(from, to);
      fb.reason = '地图服务不可用，使用估算兜底';
      return fb;
    }

    try {
      const d = await loadDriving();
      const amapPolicy = AMapRef.DrivingPolicy[POLICY_MAP[policy]];
      const res = await new Promise((resolve) => {
        d.search(
          from,
          to,
          {
            policy: amapPolicy,
            waypoints: wpts.length ? waypoints.map((p) => new AMapRef.LngLat(p[0], p[1])) : undefined,
          },
          (status, result) => resolve({ status, result })
        );
      });

      if (res.status === 'complete' && res.result && res.result.routes && res.result.routes.length) {
        const alternatives = res.result.routes.map(normalizeRoute);
        const out = { source: 'live', reason: '', alternatives, policy };
        routeCache.set(key, out);
        return out;
      }
      const fb = estimateRoutes(from, to);
      fb.reason = '地图返回异常，使用估算兜底';
      return fb;
    } catch (e) {
      const fb = estimateRoutes(from, to);
      fb.reason = '路径查询失败：' + (e && e.message ? e.message : e);
      return fb;
    }
  },

  /**
   * 地理编码：地址 → 坐标。
   */
  async geocode(address) {
    if (!AMapRef) throw new Error('地图不可用');
    const g = await loadGeocoder();
    return new Promise((resolve, reject) => {
      g.getLocation(address, (status, result) => {
        if (status === 'complete' && result.geocodes && result.geocodes.length) {
          const loc = result.geocodes[0].location;
          resolve({
            lng: loc.getLng(),
            lat: loc.getLat(),
            address: result.geocodes[0].formattedAddress,
          });
        } else {
          reject(new Error('地址解析失败'));
        }
      });
    });
  },
};