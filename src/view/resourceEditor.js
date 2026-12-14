/**
 * 资源点编辑器（界面层）。
 *
 * 在地图上实现“右键创建 / 查看编辑 / 删除资源点”：
 *   - 右键空白处：弹出“新建救援驻点 / 新建医院”菜单；
 *   - 右键已有资源点（驻点/医院）：弹出“编辑 / 删除”菜单；
 *   - 编辑通过模态表单完成，保存后由调用方写回 JSON 文件并刷新地图。
 *
 * 本模块只负责弹出菜单与表单、收集用户输入，不直接访问地图与数据文件；
 * 数据写回与重绘由 main.js 通过回调完成。
 */
import {
  RESOURCE_TYPE_NAMES,
  EQUIPMENT_NAMES,
} from '../model/types.js';
import { showToast } from './render.js';

// 医院可接收的伤情类型（与 docs/字段说明.md 保持一致）
const INJURY_LABELS = {
  general: '一般外伤',
  burn: '烧伤',
  trauma: '严重创伤',
  hazmat: '中毒/化学品伤害',
};

// 医院等级默认名称
const LEVEL_NAMES = {
  A: '三级甲等综合医院',
  B: '三级综合医院',
  C: '二级医院',
};

// 各资源类型可配备的装备（创建/编辑单元时据此提供下拉选项）
const TYPE_EQUIPMENT = {
  traffic: ['patrol_car'],
  fire: ['fire_truck', 'hazmat_truck'],
  medical: ['ambulance'],
  towing: ['tow_truck', 'crane'],
  maintenance: ['engineering_vehicle'],
  environment: ['monitor_vehicle', 'decon_vehicle'],
};

// 空白处右键时，各驻点类型的“新建”菜单文案（除医院外覆盖全部驻点类型）
const DEPOT_CREATE_LABELS = {
  traffic: '新建交巡警执法站',
  fire: '新建消防救援站',
  medical: '新建医疗急救站',
  towing: '新建车辆清障驻点',
  maintenance: '新建养护/机电抢险驻点',
  environment: '新建环境监测与处置驻点',
};

const $id = (id) => document.getElementById(id);

/** 生成唯一 ID（仅含字母数字与连字符，可安全写入 HTML 属性与 JSON） */
function newId(prefix) {
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** HTML 转义，防止名称等内容破坏属性或结构 */
function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 把经纬度保留 6 位小数（与数据文件中坐标精度一致） */
function round6(n) {
  return Math.round(Number(n) * 1e6) / 1e6;
}

// 数据加载层对坐标的合法范围（中国境内），超出会被拒绝
const CHINA_LNG = [73, 135];
const CHINA_LAT = [18, 54];
function validCoord(lng, lat) {
  return (
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= CHINA_LNG[0] &&
    lng <= CHINA_LNG[1] &&
    lat >= CHINA_LAT[0] &&
    lat <= CHINA_LAT[1]
  );
}

/**
 * 创建资源点编辑器。
 * @param {object} opts
 * @param {() => {depots:Array, hospitals:Array}} opts.getData 获取当前数据引用
 * @param {(kind:'resources'|'hospitals') => void} opts.save 在数据被修改后触发持久化
 */
export function createResourceEditor({ getData, save }) {
  // ---------- 右键菜单 ----------
  const menu = document.createElement('div');
  menu.className = 'ctx-menu';
  menu.hidden = true;
  document.body.appendChild(menu);

  // ---------- 模态框 ----------
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.hidden = true;
  document.body.appendChild(overlay);

  // 最近一次打开菜单时的右键目标
  let ctxTarget = null;

  // ---------- 菜单 ----------

  function buildMenuItems(target) {
    if (!target || target.kind === 'blank') {
      // 空白处：列出全部驻点类型 + 医院，均可直接新建
      return [
        ...Object.keys(DEPOT_CREATE_LABELS).map((t) => ({
          action: `create-depot-${t}`,
          label: DEPOT_CREATE_LABELS[t],
        })),
        { action: 'create-hospital', label: '新建医院' },
      ];
    }
    if (target.kind === 'depot') {
      return [
        { action: 'edit-depot', label: '查看 / 编辑驻点' },
        { action: 'delete-depot', label: '删除驻点', danger: true },
      ];
    }
    return [
      { action: 'edit-hospital', label: '查看 / 编辑医院' },
      { action: 'delete-hospital', label: '删除医院', danger: true },
    ];
  }

  function closeMenu() {
    menu.hidden = true;
    ctxTarget = null;
  }

  function openContextMenu({ x, y, target }) {
    ctxTarget = target;
    const items = buildMenuItems(target);
    menu.innerHTML = items
      .map(
        (it) =>
          `<div class="ctx-menu-item${it.danger ? ' danger' : ''}" data-action="${it.action}">${esc(it.label)}</div>`
      )
      .join('');
    menu.hidden = false;
    // 先显示再量尺寸，避免菜单溢出视口
    const rect = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 8))}px`;
    menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 8))}px`;
  }

  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.ctx-menu-item');
    if (!item) return;
    const action = item.dataset.action;
    const target = ctxTarget;
    closeMenu();
    handleAction(action, target);
  });

  // ---------- 动作分发 ----------

  function handleAction(action, target) {
    // 空白处：按具体驻点类型新建（create-depot-traffic / create-depot-fire / ...）
    if (action && action.startsWith('create-depot-')) {
      const type = action.slice('create-depot-'.length);
      openDepotEditor(null, { lng: target.lng, lat: target.lat }, type);
      return;
    }
    switch (action) {
      case 'edit-depot':
        openDepotEditor(target.depot, null);
        break;
      case 'delete-depot':
        confirmDelete('depot', target.depot);
        break;
      case 'create-hospital':
        openHospitalEditor(null, { lng: target.lng, lat: target.lat });
        break;
      case 'edit-hospital':
        openHospitalEditor(target.hospital, null);
        break;
      case 'delete-hospital':
        confirmDelete('hospital', target.hospital);
        break;
      default:
        break;
    }
  }

  function confirmDelete(kind, item) {
    const label = kind === 'depot' ? `驻点「${item.name}」` : `医院「${item.name}」`;
    if (!window.confirm(`确定删除${label}吗？删除后将写入 JSON 文件。`)) return;
    const data = getData();
    const list = kind === 'depot' ? data.depots : data.hospitals;
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) list.splice(idx, 1);
    save(kind === 'depot' ? 'resources' : 'hospitals');
  }

  // ---------- 模态框 ----------

  function closeModal() {
    overlay.hidden = true;
    overlay.innerHTML = '';
  }

  function showModal(title, bodyHtml) {
    overlay.innerHTML = `
      <div class="modal">
        <div class="modal-head">
          <h3>${esc(title)}</h3>
          <button type="button" class="modal-close" title="关闭">×</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        <div class="modal-foot">
          <button type="button" id="f-cancel" class="btn btn-secondary">取消</button>
          <button type="button" id="f-save" class="btn btn-primary">保存</button>
        </div>
      </div>`;
    overlay.hidden = false;
    overlay.querySelector('.modal-close').addEventListener('click', closeModal);
    overlay.querySelector('#f-cancel').addEventListener('click', closeModal);
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!overlay.hidden) closeModal();
      else closeMenu();
    }
  });

  document.addEventListener('click', () => closeMenu());

  // ---------- 驻点编辑 ----------

  function equipmentOptions(type, selected) {
    const allowed = new Set(TYPE_EQUIPMENT[type] || []);
    if (selected) allowed.add(selected);
    return [...allowed]
      .map(
        (eq) =>
          `<option value="${esc(eq)}"${eq === selected ? ' selected' : ''}>${esc(EQUIPMENT_NAMES[eq] || eq)}</option>`
      )
      .join('');
  }

  function defaultUnitName(type) {
    const eq = (TYPE_EQUIPMENT[type] || [])[0];
    const label = EQUIPMENT_NAMES[eq] || '单元';
    const n = ($id('f-units').querySelectorAll('.unit-row').length || 0) + 1;
    return `${label}${n}号`;
  }

  function addUnitRow(unit) {
    const type = $id('f-type').value;
    const equipment = unit && unit.equipment ? unit.equipment : (TYPE_EQUIPMENT[type] || [])[0];
    const name = unit && unit.name ? unit.name : defaultUnitName(type);
    const row = document.createElement('div');
    row.className = 'unit-row';
    row.dataset.id = (unit && unit.id) || '';
    row.innerHTML = `
      <input class="unit-name" type="text" value="${esc(name)}" placeholder="单元名称">
      <select class="unit-equipment">${equipmentOptions(type, equipment)}</select>
      <button type="button" class="unit-remove" title="删除该单元">删除</button>`;
    row.querySelector('.unit-remove').addEventListener('click', () => row.remove());
    $id('f-units').appendChild(row);
  }

  function renderLinkedHospitals(selectedIds) {
    const set = new Set(selectedIds || []);
    const data = getData();
    const box = $id('f-linked');
    box.innerHTML = data.hospitals
      .map(
        (h) =>
          `<label><input type="checkbox" value="${esc(h.id)}"${set.has(h.id) ? ' checked' : ''}>${esc(h.name)}</label>`
      )
      .join('');
  }

  function openDepotEditor(depot, pos, defaultType = 'traffic') {
    const isEdit = !!depot;
    const d = depot || {
      id: newId('res'),
      name: '',
      type: defaultType,
      lng: pos ? round6(pos.lng) : 106.55,
      lat: pos ? round6(pos.lat) : 29.56,
      highway: '',
      address: '',
      units: [],
    };

    const typeOptions = Object.keys(RESOURCE_TYPE_NAMES)
      .map(
        (t) =>
          `<option value="${t}"${t === d.type ? ' selected' : ''}>${RESOURCE_TYPE_NAMES[t]}</option>`
      )
      .join('');

    showModal(
      isEdit ? '编辑救援驻点' : '新建救援驻点',
      `
      <label class="field"><span>名称</span><input id="f-name" type="text" value="${esc(d.name)}" placeholder="例如：渝北交巡警执法站"></label>
      <div class="field-row">
        <label class="field"><span>类型</span><select id="f-type">${typeOptions}</select></label>
        <label class="field"><span>所属高速/路段</span><input id="f-highway" type="text" value="${esc(d.highway)}"></label>
      </div>
      <label class="field"><span>地址</span><input id="f-address" type="text" value="${esc(d.address)}"></label>
      <div class="field-row">
        <label class="field"><span>经度</span><input id="f-lng" type="number" step="0.0001" value="${d.lng}"></label>
        <label class="field"><span>纬度</span><input id="f-lat" type="number" step="0.0001" value="${d.lat}"></label>
      </div>
      <div class="field" id="f-linked-wrap" ${d.type === 'medical' ? '' : 'hidden'}>
        <span>关联医院（可多选）</span>
        <div id="f-linked" class="check-group"></div>
      </div>
      <div class="field">
        <span>可派出救援单元</span>
        <div id="f-units"></div>
        <button type="button" id="f-add-unit" class="btn btn-secondary">＋ 添加单元</button>
      </div>`
    );

    for (const u of d.units || []) addUnitRow(u);
    if (!(d.units || []).length) addUnitRow(null);
    if (d.type === 'medical') renderLinkedHospitals(d.linked_hospitals);

    const syncLinked = () => {
      $id('f-linked-wrap').hidden = $id('f-type').value !== 'medical';
      if ($id('f-type').value === 'medical' && !$id('f-linked').innerHTML) {
        renderLinkedHospitals(d.linked_hospitals);
      }
    };

    $id('f-type').addEventListener('change', () => {
      // 类型切换后，刷新每个单元装备下拉的可选项
      document.querySelectorAll('#f-units .unit-equipment').forEach((sel) => {
        const cur = sel.value;
        sel.innerHTML = equipmentOptions($id('f-type').value, cur);
      });
      syncLinked();
    });
    $id('f-add-unit').addEventListener('click', () => addUnitRow(null));
    $id('f-save').addEventListener('click', () => saveDepot(isEdit ? d : null));
  }

  function saveDepot(original) {
    const id = original ? original.id : newId('res');
    const name = $id('f-name').value.trim();
    const type = $id('f-type').value;
    const lng = Number($id('f-lng').value);
    const lat = Number($id('f-lat').value);

    if (!name) return showToast('请填写驻点名称');
    if (!validCoord(lng, lat)) return showToast('经纬度必须为数字，且位于中国范围内');

    const units = [];
    document.querySelectorAll('#f-units .unit-row').forEach((row) => {
      const uname = row.querySelector('.unit-name').value.trim();
      if (!uname) return;
      units.push({
        id: row.dataset.id || newId(id),
        name: uname,
        equipment: row.querySelector('.unit-equipment').value,
      });
    });
    if (!units.length) return showToast('请至少添加一个可派出单元');

    const depot = {
      id,
      name,
      type,
      lng: round6(lng),
      lat: round6(lat),
      highway: $id('f-highway').value.trim(),
      address: $id('f-address').value.trim(),
      units,
    };
    if (type === 'medical') {
      const linked = [...document.querySelectorAll('#f-linked input:checked')].map((c) => c.value);
      depot.linked_hospitals = linked;
    }

    const data = getData();
    const idx = data.depots.findIndex((x) => x.id === id);
    if (idx >= 0) data.depots[idx] = depot;
    else data.depots.push(depot);

    closeModal();
    save('resources');
  }

  // ---------- 医院编辑 ----------

  function openHospitalEditor(hospital, pos) {
    const isEdit = !!hospital;
    const h = hospital || {
      id: newId('hosp'),
      name: '',
      lng: pos ? round6(pos.lng) : 106.55,
      lat: pos ? round6(pos.lat) : 29.56,
      level: 'A',
      level_name: LEVEL_NAMES.A,
      trauma_center: false,
      can_receive: ['general'],
      beds: 20,
    };

    const levelOptions = Object.keys(LEVEL_NAMES)
      .map(
        (l) =>
          `<option value="${l}"${l === h.level ? ' selected' : ''}>${l} 级</option>`
      )
      .join('');

    const canReceiveBoxes = Object.keys(INJURY_LABELS)
      .map((t) => {
        const checked = (h.can_receive || []).includes(t) ? ' checked' : '';
        return `<label><input type="checkbox" value="${t}"${checked}>${INJURY_LABELS[t]}</label>`;
      })
      .join('');

    showModal(
      isEdit ? '编辑医院' : '新建医院',
      `
      <label class="field"><span>名称</span><input id="f-name" type="text" value="${esc(h.name)}" placeholder="例如：重庆市急救医疗中心"></label>
      <div class="field-row">
        <label class="field"><span>等级</span><select id="f-level">${levelOptions}</select></label>
        <label class="field"><span>等级名称</span><input id="f-level-name" type="text" value="${esc(h.level_name)}"></label>
      </div>
      <div class="field-row">
        <label class="field"><span>可用床位</span><input id="f-beds" type="number" min="0" value="${h.beds}"></label>
        <label class="field field-check" style="margin-top:22px"><input id="f-trauma" type="checkbox"${h.trauma_center ? ' checked' : ''}><span>创伤中心</span></label>
      </div>
      <div class="field">
        <span>可接收伤情</span>
        <div id="f-can-receive" class="check-group">${canReceiveBoxes}</div>
      </div>
      <div class="field-row">
        <label class="field"><span>经度</span><input id="f-lng" type="number" step="0.0001" value="${h.lng}"></label>
        <label class="field"><span>纬度</span><input id="f-lat" type="number" step="0.0001" value="${h.lat}"></label>
      </div>`
    );

    $id('f-level').addEventListener('change', () => {
      const lv = $id('f-level').value;
      $id('f-level-name').value = LEVEL_NAMES[lv] || '';
    });
    $id('f-save').addEventListener('click', () => saveHospital(isEdit ? h : null));
  }

  function saveHospital(original) {
    const id = original ? original.id : newId('hosp');
    const name = $id('f-name').value.trim();
    const lng = Number($id('f-lng').value);
    const lat = Number($id('f-lat').value);
    if (!name) return showToast('请填写医院名称');
    if (!validCoord(lng, lat)) return showToast('经纬度必须为数字，且位于中国范围内');

    const level = $id('f-level').value;
    const can_receive = [...document.querySelectorAll('#f-can-receive input:checked')].map((c) => c.value);
    const hospital = {
      id,
      name,
      lng: round6(lng),
      lat: round6(lat),
      level,
      level_name: $id('f-level-name').value.trim() || LEVEL_NAMES[level],
      trauma_center: $id('f-trauma').checked,
      can_receive,
      beds: Number($id('f-beds').value) || 0,
    };

    const data = getData();
    const idx = data.hospitals.findIndex((x) => x.id === id);
    if (idx >= 0) data.hospitals[idx] = hospital;
    else data.hospitals.push(hospital);

    closeModal();
    save('hospitals');
  }

  return { openContextMenu, closeMenu, closeModal };
}