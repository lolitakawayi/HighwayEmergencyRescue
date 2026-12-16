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
import { escapeHtml } from '../model/utils.js';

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

// 路线层级控制：点击某条彩色路线后将其置顶显示
let routeZ = 100; // 路线 zIndex 计数器（起始值高于基础标注，事故点标记另设为更高值）
let activeRoute = null; // 当前被置顶高亮的路线对 { casing, line }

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
  const lines = [`<strong>${escapeHtml(name)}</strong>`, `<div>${escapeHtml(typeName || '')}</div>`];
  if (detail) {
    if (detail.highway) lines.push(`<div>${escapeHtml(detail.highway)}${detail.stake ? ' ' + escapeHtml(detail.stake) : ''}</div>`);
    if (detail.address) lines.push(`<div>${escapeHtml(detail.address)}</div>`);
    if (detail.direction) lines.push(`<div>方向：${escapeHtml(detail.direction)}</div>`);
    if (kind === 'depot' && detail.units) lines.push(`<div>可派出单元：${detail.units.length}</div>`);
    if (kind === 'hospital') lines.push(`<div>可接收：${escapeHtml((detail.can_receive || []).join('、'))}</div>`);
    if (kind === 'accident') lines.push(`<div>严重程度：${escapeHtml(detail.severity_name || '')}</div>`);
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
      // extensions: 'all' 必须在构造参数里指定，高德才会在 route.steps 中返回
      // 每步折线点 path；若只在 search 传参，部分版本会忽略并导致拿不到坐标，
      // 上层只能退化成两点直线。这里在构造层就固定开启。
      driving = new AMapRef.Driving({
        policy: AMapRef.DrivingPolicy.LEAST_TIME,
        extensions: 'all',
      });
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

/**
 * 把高德的坐标点统一为 [lng, lat]。
 * 不同接口返回的坐标点可能是 LngLat 实例（getLng/getLat），也可能是
 * { lng, lat } 普通对象，这里兼容两种形态，避免个别步骤丢点。
 */
function toCoord(p) {
  if (!p) return null;
  if (typeof p.getLng === 'function' && typeof p.getLat === 'function') {
    return [p.getLng(), p.getLat()];
  }
  const lng = typeof p.lng === 'number' ? p.lng : p[0];
  const lat = typeof p.lat === 'number' ? p.lat : p[1];
  if (typeof lng === 'number' && typeof lat === 'number') return [lng, lat];
  return null;
}

/** 把高德返回的一条路线归一化为组内统一格式 */
function normalizeRoute(route) {
  const path = [];
  let highway_m = 0;
  if (route && Array.isArray(route.steps)) {
    for (const s of route.steps) {
      if (!s) continue;
      // 高速优先“二次评分”依据：累计位于高速/快速/绕城路段上的里程
      const road = typeof s.road === 'string' ? s.road : '';
      const stepDist = Number(s.distance) || 0;
      if (/高速|快速|绕城|环路|G\d{1,2}|S\d{1,2}/.test(road)) {
        highway_m += stepDist;
      }
      // 优先使用步骤自带的折线点 path（extensions: 'all' 时返回）
      if (Array.isArray(s.path) && s.path.length) {
        for (const p of s.path) {
          const c = toCoord(p);
          if (c) path.push(c);
        }
        continue;
      }
      // 个别步骤未返回 path 时，用“步骤起点→步骤终点”重建，避免整段丢失
      const start = s.start_location ? toCoord(s.start_location) : null;
      const end = s.end_location ? toCoord(s.end_location) : null;
      if (start && path.length && path[path.length - 1][0] !== start[0] && path[path.length - 1][1] !== start[1]) {
        path.push(start);
      } else if (start && !path.length) {
        path.push(start);
      }
      if (end) path.push(end);
    }
  }

  // 注意：这里不再用“路线起终点”兜底拼一条两点直线——那种退化结果会被误画成
  // 跨越地图的长直线。拿不到折线时返回空数组，交由 queryRoutes 重试或估算兜底。
  return {
    distance_m: route.distance,
    duration_s: route.time,
    pathPoints: path,
    highway_m, // 高速路段里程（米），供高速优先策略二次评分
    cost: route.distance, // 成本以距离为代理（供自研评分使用）
  };
}

/** 计算一条归一化路线的高速里程占比（0~1） */
function highwayRatio(route) {
  const total = route && route.distance_m ? route.distance_m : 0;
  return total > 0 ? (route.highway_m || 0) / total : 0;
}

/** 判断一条归一化路线是否含可用折线（至少两个真实步骤点） */
function hasUsablePath(route) {
  return !!route && Array.isArray(route.pathPoints) && route.pathPoints.length >= 2;
}

/** 暂停指定毫秒 */
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 绘制一条救援路径（带深色描边）。
 * 先用一条更粗的深色线做“描边”，再叠加彩色主线，使彩色路径即使与浅色底图
 * 或相似背景色（如黄色清障线）重叠也能清晰可辨；估算路线用虚线区分。
 * 前往事故地点需经过桥梁/隧道时，在路径中点额外放置“经桥隧”角标，便于
 * 快速识别该救援路线受桥隧通行影响。
 */
function drawRoutePolyline(path, color, { dashed = false, viaTunnelBridge = false } = {}) {
  if (!path || path.length < 2) return;
  const casing = new AMapRef.Polyline({
    path,
    strokeColor: '#0f172a', // 深色描边，增强与底图的对比
    strokeWeight: 9,
    strokeOpacity: 0.95,
    strokeStyle: 'solid',
    lineJoin: 'round',
    lineCap: 'round',
    zIndex: routeZ++,
  });
  casing.setMap(map);
  dynamicLayer.push(casing);

  const line = new AMapRef.Polyline({
    path,
    strokeColor: color,
    strokeWeight: 5,
    strokeOpacity: 1, // 提升至不透明，避免浅色线被底图吞掉
    strokeStyle: dashed ? 'dashed' : 'solid',
    lineJoin: 'round',
    lineCap: 'round',
    showDir: true, // 沿路径绘制方向箭头，指示救援单元行进方向
    zIndex: routeZ++,
  });
  line.setMap(map);
  dynamicLayer.push(line);

  // 桥隧路线角标：放在路径中点，随动态图层一起清除
  if (viaTunnelBridge) {
    const mid = path[Math.floor(path.length / 2)];
    const badge = new AMapRef.Marker({
      position: mid,
      content: '<div class="marker-tunnel-badge">经桥隧</div>',
      offset: new AMapRef.Pixel(-26, -14),
      zIndex: routeZ++,
    });
    badge.setMap(map);
    dynamicLayer.push(badge);
  }

  // 点击某条路线后，把这条路线（描边 + 主线）移到最上层，并略微加粗以便观察
  const pair = { casing, line };
  const bringToFront = () => {
    // 恢复上一条被置顶路线的常规粗细
    if (activeRoute && activeRoute !== pair) {
      activeRoute.casing.setOptions({ strokeWeight: 9 });
      activeRoute.line.setOptions({ strokeWeight: 5 });
    }
    pair.casing.setOptions({ strokeWeight: 11, zIndex: ++routeZ });
    pair.line.setOptions({ strokeWeight: 7, zIndex: ++routeZ });
    activeRoute = pair;
  };
  casing.on('click', bringToFront);
  line.on('click', bringToFront);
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
        // 标注内容带上 data-kind / data-id，供界面层识别“右键命中哪个资源点”
        content: `<div class="marker-dot" data-kind="depot" data-id="${escapeHtml(d.id)}" style="background:${color};"></div>`,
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
        content: `<div class="marker-hospital" data-kind="hospital" data-id="${escapeHtml(h.id)}">H</div>`,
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
    activeRoute = null; // 置顶高亮状态随图层一起清空
  },

  /**
   * 根据一次调度结果绘制事故点与救援路径。
   * 绘制内容与调度结果同源，保证“图上画的 = 系统算的”。
   */
  renderPlan(plan) {
    if (!map) return;
    this.clearDynamic();

    const s = plan.scenario;
    // 事故点（zIndex 设高，保证路线被置顶时事故点仍清晰可见）
    const accMarker = new AMapRef.Marker({
      position: [s.lng, s.lat],
      content: dotContent(ACCIDENT_COLOR, 18),
      offset: new AMapRef.Pixel(-9, -9),
      title: s.name,
      zIndex: 10000,
    });
    accMarker.setExtData({ kind: 'accident', name: s.name, typeName: s.type_name, detail: s });
    accMarker.on('click', () => showInfo(accMarker));
    accMarker.setMap(map);
    dynamicLayer.push(accMarker);

    const fitPoints = [[s.lng, s.lat]];
    // 前往事故地点是否需经过桥梁/隧道（作用于所有前往事故点的救援路线）
    const viaTunnelBridge = !!s.via_tunnel_bridge;

    for (const a of plan.assignments) {
      // 调度员可把资源增派到超过驻点可用数量，此时该需求无匹配单元（depot 为空），
      // 跳过绘制，避免访问空坐标导致整幅地图渲染失败。
      if (!a.depot) continue;
      const color = RESOURCE_COLORS[a.request.type] || '#999999';
      fitPoints.push([a.depot.lng, a.depot.lat]);

      // 只有拿到至少两个有效折线点才画路线。实时算路异常、拿不到沿路折线时，
      // 不再退化为“驻点—事故点”两点直线，避免误导为实际道路。
      const path = a.route && Array.isArray(a.route.pathPoints) ? a.route.pathPoints : [];
      if (path.length >= 2) {
        // 估算兜底路线本身是直线，用虚线 + 深色描边与真实沿路路线区分
        const isEstimate = a.routeSource === 'estimate';
        drawRoutePolyline(path, color, { dashed: isEstimate, viaTunnelBridge });
      }

      // 伤员转运路线（虚线）
      if (a.transfer && a.transfer.route && Array.isArray(a.transfer.route.pathPoints) && a.transfer.route.pathPoints.length >= 2) {
        drawRoutePolyline(a.transfer.route.pathPoints, color, { dashed: true });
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
   * 把地图容器内的像素坐标换算为经纬度（用于右键空白处新建资源点）。
   * @param {number} x 相对地图容器左上角的横向像素
   * @param {number} y 相对地图容器左上角的纵向像素
   * @returns {{lng:number, lat:number}|null}
   */
  screenToLngLat(x, y) {
    if (!map || !AMapRef) return null;
    const p = map.containerToLngLat(new AMapRef.Pixel(x, y));
    return { lng: p.getLng(), lat: p.getLat() };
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
      // policy 常量异常时退回“时间最短”，避免因策略失效导致算路失败
      const amapPolicy =
        AMapRef.DrivingPolicy[POLICY_MAP[policy]] || AMapRef.DrivingPolicy.LEAST_TIME;
      const amapWpts = wpts.length
        ? waypoints.map((p) => new AMapRef.LngLat(p[0], p[1]))
        : undefined;

      // extensions: 'all' 才会在 route.steps 中返回每步折线点 path，
      // 否则拿不到坐标，上层只能退化成两点直线。
      const search = (wp) =>
        new Promise((resolve) => {
          const opts = { policy: amapPolicy, extensions: 'all' };
          if (wp && wp.length) opts.waypoints = wp;
          d.search(from, to, opts, (status, result) => resolve({ status, result }));
        });

      // 关键点：插件刚加载完的第一次请求，有时会返回“只有起终点、无折线”的
      // 退化结果。这里做“带校验的重试”——只要拿不到可用折线就重试，绝不把
      // 退化结果缓存或画成跨越地图的长直线。
      const tries = [
        amapWpts && amapWpts.length ? amapWpts : undefined, // 有途经点先带途经点
        undefined,
        undefined,
      ];
      let alternatives = null;
      let lastStatus = '';
      for (let i = 0; i < tries.length; i++) {
        const res = await search(tries[i]);
        lastStatus = res.status;
        if (res.status === 'complete' && res.result && res.result.routes && res.result.routes.length) {
          const alts = res.result.routes.map(normalizeRoute);
          if (alts.some(hasUsablePath)) {
            alternatives = alts;
            break;
          }
        }
        if (i < tries.length - 1) await sleep(500);
      }

      if (alternatives) {
        // 高速优先的“二次评分”：高德没有直接的高速优先 DrivingPolicy，这里仍用
        // 最短时间算路拿到候选集，再按“高速里程占比”重新排序，让高速优先与
        // 时间优先真正区分开（上层 pickBest 也会按同一口径再次择优）。
        if (policy === 'highway') {
          alternatives = [...alternatives].sort((a, b) => {
            const ra = highwayRatio(a);
            const rb = highwayRatio(b);
            if (ra !== rb) return rb - ra;
            return a.duration_s - b.duration_s;
          });
        }
        const out = { source: 'live', reason: '', alternatives, policy };
        routeCache.set(key, out);
        return out;
      }

      const fb = estimateRoutes(from, to);
      fb.reason =
        lastStatus && lastStatus !== 'complete'
          ? `地图返回异常(${lastStatus})，使用估算兜底`
          : '地图未返回有效折线，使用估算兜底';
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