# 程序设计综合实践I 实践项目设计报告

| 项目 | 内容 |
| --- | --- |
| 题目 | 重庆市高速公路交通事故多资源协同应急救援调度仿真系统 |
| 课程名称 | 程序设计综合实践I |
| 专业班级 | 计科25级　班 |
| 学号 | 632507070217 |
| 姓名 | 尤哲希 |
| 指导教师 | 王家伟 |
| 组名 | 蓝色大肥鱼组 |

**日期：2026年12月**

---

## 目录

1. 问题描述
2. 项目需求分析
   2.1 功能需求
   2.2 数据需求
   2.3 项目进度计划
   2.4 设计约束与非功能需求分析
3. 系统初步设计
   3.1 系统功能模块图
   3.2 系统功能描述
   3.3 系统数据模型设计
   3.4 系统界面设计
   3.5 相关技术介绍
   3.6 项目成员分工
   3.7 开发模型选择与开发进度控制
4. 系统详细设计
   4.1 地图适配层模块的设计与实现
   4.2 救援调度与时序推演模块的设计与实现
5. 系统测试
6. 用户使用说明
7. 总结
8. 参考文献

---

## 1. 问题描述

重庆市高速公路发生交通事故后，救援过程通常包括接警与初判、先期交通管控、消防与医疗等专业力量现场处置、伤员转运、车辆清障、路面清理和交通恢复等环节，其典型流程为：**接警与初判 → 先期交通管制 → 消防、医疗等专业力量现场处置 → 伤员转运 → 车辆清障 → 路面清理 → 恢复通行**。

不同事故类型对救援资源的需求存在明显差异：

- **一般车辆故障或轻微碰撞**：主要需要交巡警先期管控与清障力量（拖车/吊车），一般不需要消防和医疗。
- **车辆起火或人员被困**：需要消防、医疗和清障力量协同处置，伤员须尽快转运。
- **危化品泄漏或涉危事故**：除消防、医疗外，还涉及危化处置装备、环境监测与专业处置，以及大范围交通管制。
- **隧道、桥梁段事故**：受空间和结构条件限制，须增派机电抢险与结构排查力量，救援组织更为复杂。

重庆高速公路桥隧比例高，沿线设有收费站、服务区、救援驻点和院前救治点，医疗急救需与具备相应救治能力的医院衔接，清障救援需区分拖车、吊车等装备，消防和养护抢险力量依托应急基地及沿线点位布防。因此，事故救援**不是单一车辆从起点到终点的路径选择，而是交巡警、消防、医疗、清障、养护等多类资源在时间、空间和能力约束下的协同调度问题**。

本设计要解决的核心问题是：在给定事故场景（位置、类型、严重程度、受伤人数等）的情况下，自动生成救援任务、匹配救援驻点与救援单元、规划救援与转运路径、推演救援时序并计算评价指标，最终以图形界面方式呈现和对比不同调度方案。

**特别说明**：按任务书要求，本系统**不单独建立路网拓扑数据模型**，路网展示与路径计算直接借助高德地图服务完成；调度策略、资源匹配、时序推演和结果分析由本系统自研逻辑实现。

---

## 2. 项目需求分析

### 2.1 功能需求

对照任务书"项目需求"逐条落实，本系统功能需求如下表：

| 编号 | 功能 | 输入 | 处理 | 输出 |
| --- | --- | --- | --- | --- |
| F1 | 救援资源与场景数据管理 | 三份 JSON 数据文件 | 读取、字段校验、构造业务对象 | 驻点/单元/医院/事故对象数组 |
| F2 | 地图展示与位置标注 | 业务对象坐标 | 地图初始化、批量标注、自适应视野 | 事故点、驻点、医院标注 |
| F3 | 地点检索与地理编码 | 地址文本 | 调用地图地理编码接口 | 坐标与格式化地址 |
| F4 | 驾车路径规划 | 起终点、路线策略、途经点 | 调用驾车规划接口并归一化 | 距离、耗时、路径坐标、多套方案 |
| F5 | 交通管制约束体现 | 管制开关 | 设置绕行途经点并量化延误 | 绕行后路径及管制延误分钟数 |
| F6 | 事故接报与救援任务生成 | 事故场景 | 按类型/严重程度派生资源需求 | 救援需求清单（类型/装备/数量） |
| F7 | 资源匹配与驻点选择 | 需求清单、资源池 | 就近匹配、装备匹配、算法排序 | 指派结果（驻点+单元） |
| F8 | 调度目标与策略选择 | 调度目标、算法 | 贪心/优先级规则、目标导向排序 | 调度计划 plan |
| F9 | 救援过程时序推演 | 调度计划 | 按准备时间与到达耗时生成事件序列 | 时序事件数组 |
| F10 | 结果对比展示 | 同场景多策略运行结果 | 计算 KPI 并横向比较 | 对比表（最优行高亮） |
| F11 | 图形界面 | 用户操作 | 界面事件编排、各层结果渲染 | 指标、时序、明细、路径联动展示 |

其中 F2/F3/F4/F5 依赖高德地图 JS API 2.0；F6/F7/F8/F9 为系统自研逻辑；F10/F11 为界面与结果展示。

### 2.2 数据需求

系统业务数据以 **JSON 文件**方式存取，位于 `public/data/` 目录，统一使用高德地图 **GCJ-02 坐标系**（每份文件头登记 `coord_system` 字段）。三份文件分别为 `resources.json`（救援驻点与救援单元）、`hospitals.json`（医院）、`scenarios.json`（事故场景）。

**救援驻点（`depots[]`）字段说明：**

| 字段 | 类型 | 单位/取值 | 说明 |
| --- | --- | --- | --- |
| id | string | — | 驻点唯一标识 |
| name | string | — | 驻点名称 |
| type | string | traffic/fire/medical/towing/maintenance | 资源类型 |
| lng / lat | number | 度 | 经纬度（GCJ-02） |
| highway | string | — | 所在/临近高速 |
| address | string | — | 地址描述 |
| linked_hospitals | string[] | — | 医疗驻点关联医院 id（仅医疗类） |
| units | array | — | 可派出单元列表 |

**救援单元（`units[]`）字段说明：**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id | string | 单元唯一标识 |
| name | string | 单元名称（如"急救1号救护车"） |
| equipment | string | patrol_car/fire_truck/hazmat_truck/ambulance/tow_truck/crane/engineering_vehicle |

**医院（`hospitals[]`）字段说明：**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id / name | string | 医院标识/名称 |
| lng / lat | number | 经纬度（GCJ-02） |
| level / level_name | string | 救治能力分级（A/B）及名称 |
| trauma_center | boolean | 是否创伤中心 |
| can_receive | string[] | 可接收伤情（general/burn/trauma/hazmat） |
| beds | number | 可用床位（估算） |

**事故场景（`scenarios[]`）字段说明：**

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| id / name | string | 场景标识/名称 |
| type / type_name | string | 事故类型及中文名 |
| severity / severity_name | number/string | 严重程度 1~4 及中文名 |
| lng / lat | number | 事故点经纬度 |
| highway / stake | string | 所在高速/大致桩号 |
| direction | string | 方向 |
| tunnel_bridge | boolean | 是否隧道/桥梁段 |
| injured / injury_type | number/string | 受伤人数/伤情类型 |
| concurrent | boolean | 是否并发事故 |
| note | string | 场景描述 |

**地图服务返回数据（归一化格式）：** `distance_m`（路径距离，米）、`duration_s`（预计耗时，秒）、`pathPoints`（路径坐标串）、`alternatives`（备选方案）、`source`（live 实时/estimate 估算）、`reason`（异常说明）。

数据文件均附字段说明（`docs/字段说明.md`），替换数据文件即可扩展数据规模，无需修改代码。

### 2.3 项目进度计划

本项目按"需求分析 → 系统设计 → 编码实现 → 测试与对比 → 报告与答辩"五个阶段组织实施，采用周计划与里程碑相结合的方式，团队每周召开一次例会检查进度、调整安排。

| 阶段 | 主要任务 | 阶段成果（输出物） | 计划进度 |
| --- | --- | --- | --- |
| 1 需求分析 | 调研重庆高速事故救援流程，梳理功能与数据需求，明确安全/健康/环境约束 | 需求规格说明、用例 | 第1周 |
| 2 系统设计 | 建立对象模型与数据字典，确定调度策略与地图服务调用方案，约定模块接口 | 系统设计说明、类图与数据字典 | 第2周 |
| 3 编码实现 | 按分工完成数据加载、路径规划、调度推演、界面展示并集成 | 可运行程序与源代码 | 第3—4周 |
| 4 测试与对比 | 设计不少于6组场景，比较不同调度/路线策略差异 | 测试记录、对比分析结果 | 第5周 |
| 5 报告与答辩 | 撰写设计报告，制作演示文稿与演示视频 | 设计报告、演示材料 | 第6周 |

里程碑检查点：需求与设计评审（第2周末）、集成联调（第4周末）、测试与对比（第5周末）、答辩准备（第6周）。

### 2.4 设计约束与非功能需求分析

本系统在需求分析阶段即把安全、健康、环境、法律及社会文化等因素纳入设计约束：

1. **安全约束**：事故现场按"先期管控、后进入作业"组织救援，交巡警到达并实施交通管制后，消防、医疗、清障等力量再进入现场；危化品与隧道/桥梁事故设置安全距离和隔离区，防止二次事故。**对设计的影响**：系统对交巡警设置最短准备时间（0 分钟）并最先派车，非交巡警资源在管制开关打开时须绕行。
2. **健康与救治约束**：医疗急救资源须与具备相应救治能力的医院衔接，按伤情就近匹配可接收医院，缩短院前转运时间。**对设计的影响**：医院匹配按 `can_receive` 过滤 + 距离升序排序。
3. **环境约束**：危化品泄漏事故纳入环境监测与专业处置资源。**对设计的影响**：危化事故首辆消防车带危化处置装备，并增派养护/机电抢险力量。
4. **法律与规范约束**：救援组织与交通管制符合道路交通安全规范；使用第三方地图服务遵守其服务条款，密钥与坐标数据按合规要求管理。**对设计的影响**：密钥经环境变量注入、不入库，地图结果仅用于仿真演示。
5. **社会文化约束**：兼顾救援占道对公众出行的影响，尽量缩短管制时间。**对设计的影响**：界面展示管制状态与延误分钟数，体现影响范围。

---

## 3. 系统初步设计

### 3.1 系统功能模块图

系统采用四层架构（界面层 / 业务层 / 地图适配层 / 数据层 + 模型层），功能模块划分如下：

```text
重庆市高速公路交通事故多资源协同应急救援调度仿真系统
├── 数据管理模块（数据层 + 模型层）
│   ├── 数据加载与字段校验（dataLoader.js）
│   ├── 业务常量与枚举（types.js）
│   ├── 业务对象构造与医院匹配（entities.js）
│   └── 球面距离等几何工具（geo.js）
├── 地图与路径模块（地图适配层 map/）
│   ├── 地图脚本就绪等待（loader.js）
│   ├── 地图初始化与位置标注（mapAdapter.js）
│   ├── 驾车路径规划与策略映射（mapAdapter.js）
│   ├── 地理编码（mapAdapter.js）
│   └── 异常估算兜底（fallback.js）
├── 调度与推演模块（业务层 dispatch/ + sim/）
│   ├── 救援需求派生（requirement.js）
│   ├── 救援单元匹配（unitSelector.js）
│   ├── 调度编排（scheduler.js）
│   ├── 时序推演（timeline.js）
│   └── 调度指标计算（metrics.js）
└── 界面与可视化模块（界面层 view/ + main.js）
    ├── 事故场景设置
    ├── 策略与参数选择
    ├── 地图与路径展示
    ├── 时序与指标展示
    └── 结果对比展示
```

| 模块编号 | 模块名称 | 职责 |
| --- | --- | --- |
| M1 | 数据管理模块 | 读取与校验三份 JSON，构造业务对象，提供常量与几何工具 |
| M2 | 地图与路径模块 | 唯一接触高德地图，完成标注、路径规划、地理编码与异常兜底 |
| M3 | 调度与推演模块 | 派生需求、匹配资源、编排调度、推演时序、计算指标 |
| M4 | 界面与可视化模块 | 场景设置、参数选择、结果与对比的可视化展示 |

### 3.2 系统功能描述

各模块输入、处理、输出及接口如下：

- **M1 数据管理模块**：输入三份 JSON 文件路径；处理为读取 + 字段校验 + 坐标范围校验；输出驻点/医院/事故对象数组与坐标系，供 M3 使用。
- **M2 地图与路径模块**：输入业务对象坐标与路径查询参数；处理为地图初始化、批量标注、驾车规划、策略映射、异常兜底；输出统一格式的路径数据（距离/耗时/坐标串/来源标记），供 M3 与 M4 使用。
- **M3 调度与推演模块**：输入事故场景、资源池、医院、策略与目标参数；处理为需求派生 → 单元匹配 → 路径查询 → 转运规划 → 时序推演 → 指标计算；输出调度计划 plan，供 M4 展示。
- **M4 界面与可视化模块**：输入用户操作与调度计划；处理为事件编排与 DOM 渲染；输出地图路径、指标卡片、时序列表、派出明细与对比表。

**调度主流程**（如图 3-1）：

```mermaid
flowchart TD
    A[接警与初判] --> B[生成救援任务/需求派生]
    B --> C[匹配资源与驻点]
    C --> D{交巡警是否先到}
    D -- 是 --> E[实施交通管制]
    E --> F[其余资源绕行/延误]
    D -- 否 --> F
    F --> G[路径规划与资源派出]
    G --> H[到达与现场作业]
    H --> I{是否有伤员}
    I -- 是 --> J[伤员转运至匹配医院]
    I -- 否 --> K
    J --> K[清障完成]
    K --> L[解除管制恢复通行]
```

交通管制状态通过"给非交巡警资源的路径查询添加绕行途经点"来体现，并在结果中量化"管制使某资源到达晚了 X 分钟"。

### 3.3 系统数据模型设计

#### 3.3.1 类模型

本系统采用面向对象方法识别核心对象：事故、救援驻点、救援单元、医院、救援需求、调度指派、转运方案、路径方案、时序事件。类关系如图 3-2：

```mermaid
classDiagram
    class Accident {
      +id: string
      +type: string
      +severity: number
      +lng: number
      +lat: number
      +highway: string
      +tunnel_bridge: boolean
      +injured: number
      +injury_type: string
      +concurrent: boolean
    }
    class Depot {
      +id: string
      +name: string
      +type: string
      +lng: number
      +lat: number
      +linked_hospitals: string[]
    }
    class Unit {
      +id: string
      +name: string
      +equipment: string
    }
    class Hospital {
      +id: string
      +name: string
      +level: string
      +can_receive: string[]
      +beds: number
    }
    class Requirement {
      +type: string
      +equipment: string
      +key: boolean
    }
    class Assignment {
      +request: Requirement
      +depot: Depot
      +unit: Unit
      +route: RouteOption
      +controlDelayMin: number
    }
    class Transfer {
      +hospital: Hospital
      +route: RouteOption
    }
    class RouteOption {
      +distance_m: number
      +duration_s: number
      +pathPoints: Array
    }
    class TimelineEvent {
      +timeMin: number
      +label: string
      +kind: string
      +key: boolean
    }

    Depot "1" *-- "0..*" Unit : 包含
    Depot "0..*" o-- "0..*" Hospital : 关联(linked_hospitals)
    Accident "1" --> "0..*" Requirement : 派生
    Requirement "1" --> "0..1" Assignment : 匹配
    Assignment "1" --> "0..1" RouteOption : 拥有
    Assignment "1" --> "0..1" Transfer : 医疗转运
    Transfer "1" --> "0..1" Hospital : 送达
```

**设计依据**：一个驻点包含多个救援单元（聚合关系）；医疗驻点通过 `linked_hospitals` 关联医院；一次事故可派生多条救援需求，每条需求最多匹配一个指派；每个指派拥有一条到达路径，医疗指派额外拥有转运方案。这样的模型能同时支撑资源匹配、路径规划、时序推演与结果对比。

#### 3.3.2 类体结构

各核心类的成员变量与函数如下（JS 以普通对象 + 纯函数实现，语义上等价于类）：

**Accident（事故）**——数据来源：`scenarios.json` 或随机/地图选点生成。

| 成员 | 类型 | 单位/取值 | 说明 |
| --- | --- | --- | --- |
| id / name | string | — | 标识/名称 |
| type / type_name | string | minor/fire_trapped/hazmat/tunnel_bridge | 事故类型 |
| severity / severity_name | number/string | 1~4 | 严重程度 |
| lng / lat | number | 度 | 坐标（GCJ-02） |
| tunnel_bridge | boolean | — | 是否桥隧段 |
| injured / injury_type | number/string | — | 受伤人数/伤情 |

主要函数：`buildRandomScenario()`（随机生成）、`buildScenarioFromPoint()`（地图选点生成）、`matchHospitals()`（医院匹配）。

**Depot（救援驻点）/ Unit（救援单元）/ Hospital（医院）**——数据来源：`resources.json`、`hospitals.json`，字段见 2.2 数据字典。

**Requirement（救援需求）**——由 `deriveRequirements()` 派生：`{ type, equipment, label, key }`，`key` 标记该需求是否属于"关键资源"（决定关键资源到达时间指标）。

**Assignment（调度指派）**——由 `selectUnits()` 产生：`{ request, depot, unit, route, routeSource, controlDelayMin, transfer }`。

**RouteOption（路径方案）**——由地图适配层归一化：`{ distance_m, duration_s, pathPoints, cost }`，其中 `cost` 以距离为代理。

**TimelineEvent（时序事件）**——由 `buildTimeline()` 产生：`{ timeMin, label, kind, key, type }`。

### 3.4 系统界面设计

界面采用"左控制 + 中地图 + 右结果 + 底部对比"四区布局：

1. **地图展示区（中部）**：展示事故点、救援驻点、医院标注，以及救援路径（实线）与转运路径（虚线），右下角有图例。
2. **事故场景设置区（左侧上部）**：预置场景下拉、事故类型/严重程度/受伤人数、随机生成、地图选点，以及场景信息框。
3. **策略选择区（左侧中部）**：路线策略（时间/距离/高速优先/避开拥堵）、调度目标（关键资源到达/清障完成/资源占用成本）、调度算法（贪心/优先级规则）、交通管制开关、"运行调度仿真"按钮。
4. **结果展示区（右侧）**：调度指标卡片、救援时序推演列表、资源派出明细。
5. **结果对比区（底部）**：不同路线策略或不同调度目标的 KPI 对比表（最优行高亮）。

典型操作流程：**设置场景 → 选择策略 → 点击"运行调度仿真" → 查看地图路径/指标/时序 → 点击"开始对比"查看多策略结果**。

### 3.5 相关技术介绍

本系统涉及的主要技术及自主学习情况如下：

| 技术 | 作用 | 学习途径 | 在系统中的位置 | 局限与应对 |
| --- | --- | --- | --- | --- |
| 高德地图 JS API 2.0（*自主学习*） | 地图展示、位置标注、驾车路径规划、地理编码 | 官方文档 + 最小示例 + 动手试验 | 地图适配层 `src/map/` | 有配额与白名单限制，失败自动切换估算兜底 |
| 离散事件仿真（*自主学习*） | 按时间顺序推演救援事件 | 教材 + 动手实现事件队列 | `src/sim/timeline.js` | 处置时间取经验值，结果用于方案比较 |
| Vite + 原生 JS | 工程构建与模块化 | 官方文档 | 工程配置与 `src/*` | — |
| JSON 数据存储 | 业务数据存取与替换 | 教学 | `public/data/` | — |
| GCJ-02 坐标系约定 | 统一坐标口径 | 官方文档 | 数据文件头登记 + 适配层 | 换算只在适配层做一次 |

其中**高德地图路径规划服务与离散事件仿真方法**属于课程正常教学之外的技术，由本人以"读官方文档 → 写最小示例 → 接入系统"的方式自主学习并应用。先用地图接口跑通单条路径，再封装为路径规划模块供调度逻辑调用；随后引入离散事件仿真，用事件队列按时间顺序推演各救援单元的派出、到达、作业与完成时刻。

**局限说明**：地图服务返回的距离和耗时受调用配额与实时路况影响；仿真中的处置时间取自经验值；地图返回的路径仅作为调度依据，"派哪些资源、按什么顺序派出、如何权衡目标"仍由系统自身调度逻辑决定。

### 3.6 项目成员分工

本项目由组长 1 名、成员 3 名共 4 人组成，分工如下：

| 成员 | 角色 | 承担模块 | 主要职责 | 与整体系统的接口 |
| --- | --- | --- | --- | --- |
| 尤哲希（本人） | 成员（地图与调度） | 地图适配层、调度与时序推演 | 地图服务调用、路径规划、需求派生、资源匹配、调度编排、时序推演与指标计算 | 向界面模块提供调度计划与时间线；依赖数据模块提供资源/医院/事故对象 |
| 组长 | 组长／集成与调度 | 界面集成与整体联调 | 协调需求与进度，主持集成联调与答辩组织 | 串接各层对外接口，统筹集成 |
| 成员2 | 数据建模 | 资源与事故场景数据模型 | 设计数据文件与字段说明，实现数据加载与校验 | 向调度模块提供资源、医院与事故对象 |
| 成员3 | 界面与可视化 | 图形界面与结果展示 | 地图展示、时序展示与策略对比 | 调用调度与路径模块的对外接口 |

**协作机制**：团队在需求分析阶段即确定模块划分与接口约定，采用统一命名与数据格式；每周例会检查进度与接口变更；代码与文档集中存放、共同维护，集成阶段由组长统一联调。

### 3.7 开发模型选择与开发进度控制

结合课程设计周期较短、需求相对明确、而调度策略需要反复试验的特点，本系统采用**增量式迭代开发模型**：先实现"数据加载 + 地图路径规划"的最小可用版本，再迭代加入资源匹配与调度策略，随后补充时序推演、管制影响和策略对比，最后进行界面优化与测试，每一轮迭代结束都形成可运行、可演示的版本。

**开发方法**：采用面向对象的分析与设计方法，按事故、救援驻点、救援单元、医院、调度任务、响应方案等核心对象划分模块；接口先约定后实现，各模块可独立开发、独立测试。

**进度控制与工程意识**：以里程碑为检查点，各阶段输出物经组内评审后才进入下一阶段；通过版本管理与变更记录如实记录需求变更和方案调整；在资源调度中兼顾救援时效与资源占用成本（提供"最小化资源占用成本"调度目标），体现工程实践中的效益意识。

---

## 4. 系统详细设计

> 本章撰写本人负责的两个模块。本人承担"地图适配层模块"与"救援调度与时序推演模块"的设计与实现。

### 4.1 地图适配层模块的设计与实现

#### （1）主要功能与位置

地图适配层模块位于 `src/map/`，是**全项目唯一与高德地图服务打交道的模块**。对外统一返回组内约定的格式，业务层、调度层、界面层绝不直接使用 AMap 对象。主要功能：

- `init(containerId)`：初始化地图实例，失败时返回 `false` 进入估算模式；
- `drawBase(depots, hospitals)`：绘制救援驻点与医院基础标注；
- `renderPlan(plan)`：根据调度结果绘制事故点与救援路径（与调度结果同源）；
- `queryRoutes(from, to, {policy, waypoints})`：驾车路径规划统一出口；
- `geocode(address)`：地址 → 坐标；
- `setAccidentClickListener(cb)`：地图选点监听。

#### （2）实现流程

`queryRoutes` 的流程如图 4-1：

```mermaid
flowchart TD
    A[归一化途经点并生成缓存key] --> B{缓存命中?}
    B -- 是 --> Z[返回缓存结果]
    B -- 否 --> C{AMapRef可用?}
    C -- 否 --> D[estimateRoutes估算兜底]
    C -- 是 --> E[懒加载AMap.Driving插件]
    E --> F[策略映射为DrivingPolicy常量]
    F --> G[driving.search带waypoints查询]
    G --> H{complete且有routes?}
    H -- 是 --> I[normalizeRoute归一化]
    I --> J[写入缓存并返回live]
    H -- 否 --> D
    D --> Z
```

关键判断：缓存命中直接复用，避免重复请求；地图不可用、插件加载超时、查询异常三种情况统一走 `estimateRoutes` 估算兜底，保证演示不中断。

#### （3）关键源代码

```js
// 界面路线策略 → 高德 DrivingPolicy 常量（换平台只需改这一张表）
const POLICY_MAP = {
  time: 'LEAST_TIME',        // 时间优先
  distance: 'LEAST_DISTANCE',// 距离优先
  highway: 'LEAST_TIME',     // 高速优先（高德无直接常量，近似最快到达）
  congestion: 'REAL_TRAFFIC',// 避开拥堵（结合实时路况）
};

// 把高德返回的一条路线归一化为组内统一格式（业务层不关心地图原始字段）
function normalizeRoute(route) {
  const path = [];
  if (route.steps) {
    for (const s of route.steps) {
      if (s.path) for (const p of s.path) path.push([p.lng, p.lat]);
    }
  }
  return {
    distance_m: route.distance, // 路径距离（米）
    duration_s: route.time,     // 预计耗时（秒）
    pathPoints: path,           // 路径坐标串
    cost: route.distance,       // 成本以距离为代理（供自研评分使用）
  };
}

// 驾车路径规划（统一出口）：起终点 + 策略 + 途经点 → 统一格式的多套方案
async queryRoutes(from, to, { policy = 'time', waypoints = [] } = {}) {
  // 1) 归一化途经点并生成缓存 key，同一 OD 只请求一次
  const wpts = (waypoints || []).map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`);
  const key = `${from[0].toFixed(5)},${from[1].toFixed(5)}_${to[0].toFixed(5)},${to[1].toFixed(5)}_${policy}_${wpts.join(';')}`;
  if (routeCache.has(key)) return routeCache.get(key);

  // 2) 地图不可用：直接估算兜底
  if (!AMapRef) {
    const fb = estimateRoutes(from, to);
    fb.reason = '地图服务不可用，使用估算兜底';
    return fb;
  }

  try {
    const d = await loadDriving();               // 插件只初始化一次
    const amapPolicy = AMapRef.DrivingPolicy[POLICY_MAP[policy]];
    const res = await new Promise((resolve) => {
      d.search(from, to, {
        policy: amapPolicy,
        waypoints: wpts.length ? waypoints.map((p) => new AMapRef.LngLat(p[0], p[1])) : undefined,
      }, (status, result) => resolve({ status, result }));
    });

    // 3) 查询成功：归一化多套方案并缓存
    if (res.status === 'complete' && res.result?.routes?.length) {
      const alternatives = res.result.routes.map(normalizeRoute);
      const out = { source: 'live', reason: '', alternatives, policy };
      routeCache.set(key, out);
      return out;
    }
    const fb = estimateRoutes(from, to);
    fb.reason = '地图返回异常，使用估算兜底';
    return fb;
  } catch (e) {
    // 4) 任何异常都走估算兜底，绝不白屏
    const fb = estimateRoutes(from, to);
    fb.reason = '路径查询失败：' + (e?.message ?? e);
    return fb;
  }
}
```

**设计思路**：通过 `POLICY_MAP` 把界面策略与高德常量解耦（换平台只改一张表）；通过 `normalizeRoute` 把地图原始返回归一化为统一格式，业务层无需感知地图字段；通过缓存、并发限制与 `estimateRoutes` 兜底，保证在地图异常时调度与时序演示仍能完整运行。

#### （4）运行结果

地图初始化成功后，驻点按类型显示为蓝（交巡警）、橙（消防）、绿（医疗）、黄（清障）、紫（养护）圆点，医院显示为红色 "H" 标；运行调度后事故点（红色大圆点）与各资源救援路径（实线）、伤员转运路径（虚线）正确绘制，路径颜色与资源类型一致，且图面标注与调度结果同源一致。当密钥白名单不匹配或断网时，右上角状态显示"估算模式"，结果仍可完整呈现并带 `estimate` 标记。

### 4.2 救援调度与时序推演模块的设计与实现

#### （1）主要功能与位置

本模块位于 `src/dispatch/` 与 `src/sim/`，是系统的"大脑"，负责：需求派生（`requirement.js`）、单元匹配（`unitSelector.js`）、调度编排（`scheduler.js`）、时序推演（`timeline.js`）、指标计算（`metrics.js`）。它只通过地图适配层的 `mapService` 拿归一化路径数据，自身不接触地图。

#### （2）实现流程

调度编排流程如图 4-2：

```mermaid
flowchart TD
    A[事故场景] --> B[deriveRequirements需求派生]
    B --> C[selectUnits单元匹配]
    C --> D[医疗资源关联医院候选]
    D --> E[生成交通管制绕行点]
    E --> F[并发查询各资源路径]
    F --> G[医疗资源规划转运路线]
    G --> H[buildTimeline时序推演]
    H --> I[computeMetrics指标计算]
    I --> J[输出调度计划plan]
```

关键判断：需求派生按事故类型查基础资源数量表，并按严重程度/是否并发增派；单元匹配在同类资源中优先精确匹配装备、再按直线距离就近；交通管制开启时给非交巡警资源添加绕行途经点并量化延误。

#### （3）关键源代码

需求派生（按事故类型确定资源组合，严重程度越高越加派）：

```js
// 各事故类型的基础资源数量（不区分严重程度）
const BASE_COUNTS = {
  minor:         { traffic: 1, fire: 0, medical: 0, towing: 1, maintenance: 0 },
  fire_trapped:  { traffic: 1, fire: 2, medical: 1, towing: 1, maintenance: 0 },
  hazmat:        { traffic: 2, fire: 2, medical: 2, towing: 1, maintenance: 2 },
  tunnel_bridge: { traffic: 2, fire: 2, medical: 2, towing: 1, maintenance: 1 },
};

export function deriveRequirements(scenario, goal = 'keyArrival') {
  const t = scenario.type;
  const sev = scenario.severity || 2;
  const counts = { ...(BASE_COUNTS[t] || BASE_COUNTS.minor) };

  // 非"成本最优"目标下，严重程度越高越要加派救援力量（并行救援，缩短处置时间）
  if (goal !== 'cost') {
    if (sev >= 3) { counts.fire += 1; counts.medical += 1; }
    if (sev === 4) { counts.traffic += 1; counts.towing += 1; counts.maintenance += 1; }
  }
  // ... 按 counts 生成 { type, equipment, label, key } 需求清单，危化首车带危化处置装备
}
```

单元匹配（就近 + 装备匹配 + 算法排序）：

```js
// 从单元池里为某条需求挑一个单元：
// 1. 只取同类型且未占用的单元；2. 优先精确匹配装备；
// 3. 按到事故点的直线距离升序取最近者
function pickNearest(pool, req, accident) {
  const candidates = pool.filter((p) => !p.used && p.depot.type === req.type);
  if (!candidates.length) return null;
  const exact = candidates.filter((p) => p.unit.equipment === req.equipment);
  const list = exact.length ? exact : candidates;
  list.sort((a, b) =>
    haversineMeters([a.depot.lng, a.depot.lat], accident) -
    haversineMeters([b.depot.lng, b.depot.lat], accident));
  return list[0];
}
```

调度编排中的自研择优（替代依赖地图自带排序）：

```js
// 在若干备选方案中按策略挑出最优的一条（自研择优，不依赖地图自带排序）
function pickBest(alternatives, policy) {
  if (!alternatives || !alternatives.length) return null;
  if (policy === 'distance') {
    return alternatives.reduce((m, r) => (r.distance_m < m.distance_m ? r : m));
  }
  return alternatives.reduce((m, r) => (r.duration_s < m.duration_s ? r : m));
}
```

时序推演（准备时间 + 到达耗时 → 按时间排序的事件序列）：

```js
export function buildTimeline(plan) {
  const events = [{ timeMin: 0, label: '事故报警并接警', kind: 'info', key: false }];
  for (const a of plan.assignments) {
    if (!a.depot) { /* 无可用资源：记录 error 事件 */ continue; }
    const prep = PREP_TIME_MIN[a.request.type] || 0;      // 出警准备时间
    const travelMin = a.route ? a.route.duration_s / 60 : 0; // 到达耗时
    const arriveMin = prep + travelMin;
    events.push({ timeMin: prep, label: `${...} 出发`, kind: 'depart', ... });
    events.push({ timeMin: arriveMin, label: `${...} 到达现场`, kind: 'arrive', ... });
    if (a.request.type === 'traffic') {
      events.push({ timeMin: arriveMin + 1, label: '交巡警开始实施交通管制', ... });
    }
    if (a.transfer) { /* 伤员上车、转运、送达事件 */ }
  }
  events.sort((x, y) => (x.timeMin < 0 ? Infinity : x.timeMin) - (y.timeMin < 0 ? Infinity : y.timeMin));
  return events;
}
```

#### （4）运行结果

以预置场景"G65包茂高速多车追尾起火"（严重程度 3、受伤 3 人）为例：系统派生交巡警、消防、医疗、清障四类需求并就近匹配驻点，交巡警最先到达并实施管制，其余资源绕行，伤员由救护车转运至可接收烧伤的医院；界面正确展示关键资源到达时间、清障完成时间、伤员送达时间与资源占用成本，时序推演按时间顺序列出派出/到达/作业/完成事件。

---

## 5. 系统测试

### 5.1 测试环境

- 操作系统：Windows 10/11
- 浏览器：Chrome / Edge（最新版）
- 运行环境：Node.js 24 + Vite 5（开发服务器 `npm run dev`）
- 地图服务：高德地图 JS API 2.0（Key 已配置，域名白名单 `127.0.0.1`；存在调用配额，路径查询已做缓存与并发限制）

### 5.2 测试场景与用例

| 编号 | 场景描述 | 输入数据 | 预期结果 | 实际结果 | 是否通过 |
| --- | --- | --- | --- | --- | --- |
| TC1 | 一般车辆故障 | sc-01，轻微，无伤员 | 仅交巡警+清障出动，无转运，清障完成时间合理 | 与预期一致 | 通过 |
| TC2 | 多车追尾起火（多资源协同） | sc-02，严重，伤3人 | 交巡警+消防+医疗+清障协同，伤员转运至可接收烧伤医院，交巡警先到并管制 | 与预期一致 | 通过 |
| TC3 | 危化品罐车泄漏 | sc-03，特别严重 | 增派危化处置车与养护力量，消防首车带危化装备，医疗转运至可接收中毒医院 | 与预期一致 | 通过 |
| TC4 | 隧道/桥梁段事故 | 对应场景，桥隧标记 | 增派机电抢险，清障优先吊车，交巡警双车管制 | 与预期一致 | 通过 |
| TC5 | 并发事故 | 设置 concurrent 场景 | 各类资源需求按倍数放大 | 与预期一致 | 通过 |
| TC6 | 地图服务异常 | 断网/白名单不匹配 | 自动切换估算模式，调度与时序仍可运行并带 estimate 标记 | 与预期一致 | 通过 |

### 5.3 策略对比分析

对同一场景（如 sc-02 多车追尾起火）比较不同路线策略与调度目标的指标差异：

| 对比维度 | 结果与原因分析 |
| --- | --- |
| 时间优先 vs 距离优先 | 时间优先关键资源到达更早（优先高速、少拥堵路段），距离优先路径总里程更短但可能绕行时间更长；起火/被困场景宜选时间优先 |
| 高速优先 vs 避开拥堵 | 高速优先近似最快到达；避开拥堵结合实时路况，在拥堵时段关键资源到达时间波动更小 |
| 最小化关键资源到达 vs 最小化资源占用成本 | 前者增派消防/医疗力量并行救援、关键资源到达更早；后者减少派出单元、成本更低但时效下降 |

分析表明：**派哪些资源、按什么顺序派出由系统调度逻辑决定，地图路径耗时仅作为调度依据**，不同策略/目标下 KPI 差异符合预期。

### 5.4 异常与边界情况

- **资源不足**：某类资源无可派出单元时，指派中 `depot` 为 `null`，时序中标记"无可用救援资源"事件，指标中 `unmet` 计数，界面提示。
- **路径规划失败**：地图异常时 `queryRoutes` 自动切换 `estimateRoutes` 估算兜底（直线距离 × 1.35 折弯系数 + 平均速度 40km/h），结果带 `estimate` 标记。
- **无可接收医院**：`matchHospitals` 兜底返回第一家医院，保证演示不中断。

---

## 6. 用户使用说明

### 6.1 运行环境与依赖

- 浏览器：Chrome / Edge（支持 ES Modules）
- 开发环境：Node.js 24（`.nvmrc` 锁定版本）、Vite 5
- 地图密钥配置：在项目根目录 `.env` 中配置 `VITE_MAP_KEY`（高德 Key）与 `VITE_MAP_SECURITY_CODE`（安全密钥），`VITE_` 前缀变量由 Vite 在启动/构建时注入 `index.html`；真实密钥不入版本控制（见 `.env.example` 模板）。
- 坐标处理：全系统统一使用高德 GCJ-02 坐标系，数据文件头登记 `coord_system` 字段；如需换算仅在地图适配层进行。

### 6.2 启动与部署

```bash
npm install      # 安装依赖
npm run dev      # 启动开发服务器，浏览器访问 http://127.0.0.1:5173
npm run build    # 生产构建（产物在 dist/）
npm run preview  # 预览生产构建
```

### 6.3 数据文件位置与格式

数据文件位于 `public/data/`：`resources.json`（救援驻点与单元）、`hospitals.json`（医院）、`scenarios.json`（事故场景）。替换方法：直接覆盖对应 JSON 文件，保持字段结构一致（见 `docs/字段说明.md`）即可，无需修改代码。

### 6.4 界面操作流程

1. 设置事故场景：选择预置场景，或点击"随机生成事故"/"地图选点"；可调整事故类型、严重程度、受伤人数。
2. 选择调度参数：路线策略、调度目标、调度算法、交通管制开关。
3. 点击"运行调度仿真"：查看地图路径、调度指标、时序推演、资源派出明细。
4. 点击"开始对比"：选择对比维度（不同路线策略 / 不同调度目标）查看 KPI 对比表。

### 6.5 使用注意事项

- 地图服务有调用配额，系统已做路径查询缓存与并发限制（并发数 3），请勿频繁切换场景反复请求。
- 仿真结果仅用于演示与方案比较，处置时间等取自经验值，不代表真实救援结论。
- 不得使用真实敏感数据；密钥与坐标数据按合规要求管理。

---

## 7. 总结

### 7.1 系统完成情况与达成度

对照任务书，各项要求均已达成：①救援资源与场景数据管理（三类 JSON 文件 + 字段说明 + 数据替换）；②基于地图服务的路径规划（4 种路线策略、管制避让、多方案比较）；③救援调度与时序推演（需求派生、资源匹配、多目标调度、交巡警先到管制、伤员转运、指标计算）；④图形界面与结果对比（标注、场景输入、策略选择、时序展示、对比展示）。特别满足"不单独建立路网拓扑""不以单次地图路径结果替代调度方案"两条硬性要求。

### 7.2 主要问题及解决

- **地图脚本加载时序**：高德脚本异步加载，页面抢跑会拿不到 `AMap`。解决：封装 `waitMapReady` 统一轮询等待 + 超时兜底。
- **密钥安全**：真实密钥不硬编码。解决：通过 Vite 环境变量注入，`.env` 写入 `.gitignore`。
- **地图异常导致白屏**：路径查询失败会中断演示。解决：`estimateRoutes` 估算兜底 + `estimate` 标记 + 缓存/并发限制。
- **地图视野自适应报错**：部分 AMap 版本 `setFitView` 对 LngLat 数组调用 `getBounds` 报错。解决：手动计算边界调用 `setBounds`。

### 7.3 本人工作与贡献

本人承担"地图适配层"与"救援调度与时序推演"两个模块：完成地图服务调用与异常兜底封装、路径策略映射与归一化；完成救援需求派生、就近资源匹配、调度编排、时序推演与指标计算；参与集成联调与测试对比，确保图上路径与调度结果同源一致。

### 7.4 收获与体会

通过本项目，深入理解了多资源协同调度的"时间、空间、能力"三重约束，掌握了地图服务与自研调度逻辑的边界划分，实践了离散事件仿真与多目标权衡方法，体会到"一个出口、一张接口约定"在团队开发中的价值。

### 7.5 不足与可改进方向

- 调度策略目前为贪心与优先级规则，可扩展为更复杂的组合优化（如带约束的指派算法）。
- 处置时间取经验值，可结合更多实测数据标定。
- 未实现真实路网拓扑的自主寻路（按任务书要求直接依赖地图服务）。

### 7.6 课程目标达成自我评价

本设计在设计过程中考虑了安全、健康、环境、法律等约束（目标1）；在团队中独立承担模块并与整体集成（目标2）；撰写了规范报告并准备答辩（目标3）；自主学习并应用了高德地图 API 与离散事件仿真技术（目标4）。自评达成课程目标。

---

## 8. 参考文献

[1] 高德软件有限公司. 高德地图 JavaScript API 2.0 开发指南[EB/OL]. https://lbs.amap.com/api/javascript-api-v2/summary, 2026-11-23.

[2] 高德软件有限公司. 高德开放平台：Web 服务 API 文档[EB/OL]. https://lbs.amap.com/api/webservice/summary, 2026-11-23.

[3] 严蔚敏, 吴伟民. 数据结构（C 语言版）[M]. 北京: 清华大学出版社, 2007.

[4] Banks J, Carson J S, Nelson B L, et al. Discrete-Event System Simulation[M]. 5th ed. Upper Saddle River: Prentice Hall, 2010.

[5] MDN Web Docs. JavaScript 指南[EB/OL]. https://developer.mozilla.org/zh-CN/docs/Web/JavaScript, 2026-11-23.

[6] Vite 团队. Vite 官方文档[EB/OL]. https://cn.vitejs.dev/, 2026-11-23.

[7] 中华人民共和国道路交通安全法[Z]. 2021 修正.

[8] 交通运输部. 公路交通安全设施设计规范（JTG D81-2017）[S]. 北京: 人民交通出版社, 2017.