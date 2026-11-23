/**
 * 数据层：读取三份 JSON 数据文件并做字段校验。
 * 数据文件位于 public/data/，运行时通过 fetch 加载，替换文件即可更新数据。
 */

const CHINA_LNG = [73, 135];
const CHINA_LAT = [18, 54];

/** 加载并解析 JSON 文件 */
async function loadJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`数据文件加载失败：${url}（HTTP ${res.status}）`);
  return res.json();
}

/** 校验坐标字段是否合法 */
function assertCoord(lng, lat, label) {
  if (typeof lng !== 'number' || typeof lat !== 'number') {
    throw new Error(`${label} 缺少有效经纬度（lng/lat 必须为数字）`);
  }
  if (lng < CHINA_LNG[0] || lng > CHINA_LNG[1] || lat < CHINA_LAT[0] || lat > CHINA_LAT[1]) {
    throw new Error(`${label} 坐标越界：(${lng}, ${lat})`);
  }
}

/** 校验救援资源文件 */
function validateResources(data) {
  if (!Array.isArray(data.depots)) throw new Error('resources.json 缺少 depots 数组');
  for (const d of data.depots) {
    if (!d.id || !d.name || !d.type) throw new Error('驻点缺少 id/name/type 字段');
    assertCoord(d.lng, d.lat, `驻点 ${d.name}`);
    if (!Array.isArray(d.units) || !d.units.length) {
      throw new Error(`驻点 ${d.name} 缺少可派出单元 units`);
    }
    for (const u of d.units) {
      if (!u.id || !u.equipment) throw new Error(`驻点 ${d.name} 的单元缺少 id/equipment`);
    }
  }
}

/** 校验医院文件 */
function validateHospitals(data) {
  if (!Array.isArray(data.hospitals)) throw new Error('hospitals.json 缺少 hospitals 数组');
  for (const h of data.hospitals) {
    if (!h.id || !h.name) throw new Error('医院缺少 id/name 字段');
    assertCoord(h.lng, h.lat, `医院 ${h.name}`);
    if (!Array.isArray(h.can_receive)) throw new Error(`医院 ${h.name} 缺少 can_receive`);
  }
}

/** 校验事故场景文件 */
function validateScenarios(data) {
  if (!Array.isArray(data.scenarios)) throw new Error('scenarios.json 缺少 scenarios 数组');
  for (const s of data.scenarios) {
    if (!s.id || !s.type) throw new Error('场景缺少 id/type 字段');
    assertCoord(s.lng, s.lat, `场景 ${s.name || s.id}`);
    if (!Number.isInteger(s.severity)) throw new Error(`场景 ${s.name} 缺少 severity`);
  }
}

/**
 * 加载全部数据，返回 { depots, hospitals, scenarios, coordSystem }。
 */
export async function loadAllData() {
  const [resources, hospitals, scenarios] = await Promise.all([
    loadJSON('/data/resources.json'),
    loadJSON('/data/hospitals.json'),
    loadJSON('/data/scenarios.json'),
  ]);
  validateResources(resources);
  validateHospitals(hospitals);
  validateScenarios(scenarios);
  return {
    depots: resources.depots,
    hospitals: hospitals.hospitals,
    scenarios: scenarios.scenarios,
    coordSystem: resources.coord_system || 'GCJ-02',
  };
}