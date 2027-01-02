# 社区扩展包架构说明与编码原则（`packages/community`）

本包（`@aoi/community`）承载《大创造时代》（Age of Innovation）的所有非官方扩展内容：民间派系、能力积木与能力文件、DIY 宫殿板块、社区扩展板块（如《拆城与重建》）以及前端只读状态投影。

上层全局包分层与引擎抽象原则见 [`packages/ARCHITECTURE_AND_CODING_PRINCIPLES.md`](../ARCHITECTURE_AND_CODING_PRINCIPLES.md)。本文档聚焦于 `packages/community` 内部的目录职责、注册生命周期、编写规范与验收红线。

---

## 一、目录结构与职责边界

```
packages/community/
├── scripts/
│   └── gen-index.mjs           扫描 src/abilities/*.js 自动生成 src/abilities/index.ts
├── src/
│   ├── index.ts                包唯一入口：导出 registerCommunity() 及全部公开 API
│   ├── builtin.ts              内置收录的民间派系记录列表（BUILTIN_RECORDS，统一 u-<hash> ID）
│   ├── overlays.ts             前端只读状态投影（能量豆、河流塔、占卜师学者、女巫板暂存等，兼容 <= 105 旧存档）
│   ├── maps/                   地图工坊核心（MapRecord 区分基础/船扩地图、BGA 风格平衡校验与确定性随机生成器）
│   ├── factions/               极早期代码派系（bison / lava / reformer，保留作历史兼容；不再新增 c-* 派系）
│   ├── palaces/                DIY 宫殿板块（simple.ts 简单数值型 / complex.ts 含钩子与专属决策型 / index.ts）
│   ├── tiles/                  社区扩展板块（按类别划分，通过引擎 tileExtension.ts 5 类注册表注入）
│   │   ├── innovations.ts      创新板块（如拆城与重建 #27~#35）
│   │   ├── competencies.ts     能力板块（如拆城与重建 #25~#31）
│   │   ├── bonusTiles.ts       回合奖励板块（如拆城与重建 #21~#27）
│   │   ├── bookActions.ts      书本行动（如拆城与重建 #13~#21）
│   │   ├── powerActions.ts     公共能量行动（如拆城与重建 3 个公共行动）
│   │   └── index.ts            统一注册入口（registerRebuildTiles 等）与 ID 常量导出
│   ├── abilities/              民间派系自定义能力文件（*.js）+ 运行时与脚手架
│   │   ├── kit.ts              能力代码沙箱工具箱（kit.give / kit.pay / kit.ext / kit.special / kit.city / kit.engine）
│   │   ├── load.ts             静态安全审查（abilityCheck）与能力文件加载器
│   │   ├── register.ts         能力注册表（registerAbility / registeredAbilities）
│   │   ├── trial.ts            派系工坊试跑与能力装配工具
│   │   ├── help.ts             面向派系工坊的《能力代码写法说明》与完整能力查表（ABILITY_HELP）
│   │   └── index.ts            【自动生成，勿手改】由 npm run gen 生成
│   ├── bricks/                 声明式能力积木解释器（modifiers / triggers / effects / special / scienceDown / citySplit 等）
│   ├── catalog/                能力清单目录（派系工坊可选能力池与参数 schema）
│   ├── record/                 派系记录 schema、内容哈希 ID 计算（sha256 → u-<16hex>）与差异对比（diff）
│   └── accept/                 投稿派系自动验收检查
└── test/                       全量单元测试与审计回归测试（Vitest）
```

---

## 二、依赖边界与注册生命周期

1. **严格单向依赖与单入口引用**
   - `packages/community` **只能**从 `@aoi/engine/aoi` 导入引擎公开符号；禁止深层引用 `packages/engine/src/...` 内部路径。
   - `packages/engine` 对 `packages/community` **零依赖**。应用启动时（后端启动、前端入口、测试 `beforeAll`）统一调用 `registerCommunity()`，把民间派系、DIY 宫殿与社区扩展板块注册进引擎全局注册表。
   - `registerCommunity()` 必须保持**幂等**：重复调用不得产生重复条目或副作用。

2. **确定性注册顺序（RNG / 存档重放红线）**
   - `COMMUNITY_PALACES` 与 `tiles/` 下每个 `pool`（如 `"rebuild"`）的注册顺序直接决定 `setup.ts` 洗牌池的元素顺序。
   - **禁止**随意打乱已有板块或宫殿的注册顺序；新增扩展板块必须追加在列表末尾或使用新的 `pool` 名称，确保既有种子的洗牌结果与全部历史 SQLite 存档（`<= 106`）100% 确定性重放。

---

## 三、四类社区扩展的编写规范

### 1. 社区扩展板块（`src/tiles/`）

- **按类别归档**：无论新增哪个社区扩展，都按板块类型归入 `innovations.ts`、`competencies.ts`、`bonusTiles.ts`、`bookActions.ts`、`powerActions.ts`，在模块对象中用 `pool` 标明所属扩展开关（如 `pool: "rebuild"`）。
- **声明式优先，钩子补充**：
  - 静态数值、收入、常规特殊行动、费用等优先写在 `def`（与 `cost`）中，让引擎原生逻辑与 AI 特征提取自动感知。
  - 仅在声明式字段无法表达时，编写 `onTaken`、`onBonus`、`onSpecial`、`onPass`、`actionVp`、`passVp`、`validate`、`apply` 等纯函数钩子。
- **数据驱动文案与热区**：每个模块必须完整提供 `text`（标题/短名/描述）及（若有特殊行动八边形）`text.spot`（卡图坐标百分比），前端通过统一查询函数读取，禁止在前端硬编码扩展板块 ID、费用或热区坐标。
- **防御性边界检查**：
  - 遍历 `neighbors(geo, hex)` 时，河道格（`~`）位于 `geo.byId` 中但**不在** `state.hexes` 中，读取 `state.hexes[next]` 前必须判空（或使用空安全的 `structuresOn(state.hexes[next])`）。
  - 校验格子是否存在于当前地图几何体中（`hex in geo.byId`），避免测试或特殊事件传入越界格导致异常。

### 2. DIY 宫殿板块（`src/palaces/`）

- 仅含静态收入与标准修饰的宫殿放 `simple.ts`；包含 `actions` / `decisions` / `afterMove` / `roundStart` 等动态逻辑的宫殿放 `complex.ts`。
- 必须提供 `text.name`、`text.effect`，有八边形行动时提供 `text.spot` / `text.actionSpot`。
- 宫殿建好时的一次性奖励（`1x`）统一交由引擎 `player.palaceBonusClaimed` 去重，不得在 `afterMove` 中重复发奖。
- **图鉴与开关解耦**：DIY 宫殿在组件图鉴中作为独立版本页签（`diyPalaces`）展示，开局设置中由独立开关 `diyPalaces` + `diyPalacesOff` 控制是否加入随机池。

### 3. 民间派系与能力文件（`src/abilities/` & `builtin.ts`）

- **ID 规范**：所有新民间派系一律通过派系工坊记录（`BUILTIN_RECORDS`）管理，ID 由记录内容哈希自动生成 `u-<16位十六进制>`；禁止向 `src/factions/` 新增硬编码的 `c-*` 派系。
- **开局与能力分离、能力原子化**：
  - 标准开局资源、起始学科、任选学科、初始附楼与开局变体必须写在派系记录标准字段（`start` / `startScience` / `scienceChoices` / `startAnnexes` / `setup`），禁止在 `setupDone` 中私自发标准开局资源或在能力 `label` 里重复写「起始 X 学科 / 没有初始学科」。
  - 需要代码实现的专属开局效果（如 `startCityTile`、`startTrack`、`startNeutralInnovation`、`startRiverTower`、`startWorkshopAnnex`、`extraBonusTile`、`empress`）一律作为独立 `category: "opening"` 文件登记（`registerAbility` 自动设置 `group: "opening"`），展示在派系工坊「开局」区块的**开局清单**中。
  - 对局中生效的被动/收入/触发/行动能力按单一职责原子化拆入对应分类（`income` / `build` / `city` / `science` / `action` / `pass` 等），凡可用通用积木表达的效果（如每轮固定收入 `income`）直接复用，不再塞进单派系大包能力文件。
  - 服务端 `builtinFactions.ts` 在启动时对未认领且未修改、但仍引用已下线旧积木的内置记录，通过 `replaces` 自动升级至原子化新版。
- **唯一状态容器（`kit.ext`）**：派系自定义运行时状态一律存入 `player.ext[key]`（通过 `kit.ext.get` / `kit.ext.set` 读写），禁止在引擎 `GameState` / `PlayerState` / `HexState` 上新增单派系顶层字段。
- **轮抽预留板块（`besideBonusTile`，110 版起）**：能力文件只能返回布尔开关 `besideBonusTile: true`（积木白名单字段，见 `load.ts` 的 `PART_KEYS`）；真正抽牌在引擎 `setup.ts` 建轮抽池时完成——从没摆进轮抽池的板块里抽 1 块写进 `BoardState.draft.besideBonusTile`（`DraftPool` 上唯一的通用新增字段，禁止再为单个派系加字段）。这一块不参与轮抽、不能被别人拿走；开局结束由能力的 `setupDone` 读回并写入 `player.ext`（如博物学家 `extraBonusTile`）。固定组合开局不生效，`contractVersion < 110` 一律不抽。
- **唯一八边形状态源（`kit.special`）与热区归属**：派系特殊行动八边形是否已用统一通过 `kit.special.isUsed` / `kit.special.markUsed`（底层写入 `player.specialsUsed`）管理，自动兼容「过去与未来」扩展的解锁（Lock Breaker）与每轮清叉。八边形卡图热区（`spot`）挂在具体派系层（`FactionRecord.spot` / 派系装配层或单派系专属能力文件），**禁止**把某个具体派系的卡图坐标硬编码进通用可复用积木（如 `specialPick`、`specialRefill`、`scienceSwap`、`scienceShift`）。
- **纯函数与沙箱限制**：能力 `.js` 文件必须通过 `abilityCheck`（`src/abilities/load.ts`）静态检查：
  - 禁止修改入参、使用全局变量/闭包可变状态、`Date`、`Math.random`、`eval` / `Function`、网络/存储 API。
  - 随机抽取只能使用 `kit.engine.randomInt(state.rng, n)` 并写回新 `rng`。
  - 自定义决策的上下文负载必须放在 `decision.data` 中。
- **资源、建筑、学者守恒与 AI 安全**：
  - 暂存在 `player.ext` 中的建筑或学者必须同步实现 `modify.extraBuildings` / `modify.extraScholars`，确保 `invariantErrors(state)` 始终为空。
  - 自由行动（`main: false`）必须显式校验资源余额与每轮次数上限，并在 `player.free?.resources === true`（无视资源测试/AI 模式）下避免无限循环刷分。
  - 涉及拆簇、搬建筑、回收边缘建筑导致既有城市分裂时，统一复用 `kit.city` 辅助函数；移除带 `scholarAnnex === true` 的建筑时必须把永久学者退回供应堆，并检查 `hex.second` 避免丢失叠建的第二座建筑。
  - 涉及建造/改造/时间旅行的派系能力必须调用引擎标准校验（`occupiedError`、`canBuildHere`、`canSingleUpgradeHex`、`isHexLocked`、`toolSpadesAllowed`、`chronoDecision`），禁止绕开引擎规则管道。
- **生成与查表同步**：
  - 新增或修改 `src/abilities/*.js` 后，必须运行 `npm run gen -w packages/community` 更新 `src/abilities/index.ts`。
  - 同步更新 `src/abilities/help.ts` 中的能力查表（`ABILITY_HELP`），确保派系工坊文档与实际注册能力一致（由 `test/abilityHelp.test.ts` 校验）。

### 4. 前端只读投影（`src/overlays.ts`）

- 当某个民间派系需要在前端地图或玩家板上渲染专属标记（如能量豆、河流塔、占卜师学者、角色板暂存建筑）时，**必须**在 `src/overlays.ts` 提供纯只读投影函数，并同时兼容 `contractVersion >= 106`（读取 `player.ext`）与 `<= 105`（读取旧存档顶层遗留字段）。
- 前端组件只调用 `overlays.ts` 导出的函数，禁止在前端直接解析 `player.ext` 内部结构。

---

## 四、测试与提交前检查清单

1. **单元测试覆盖**：
   - 每个新能力/宫殿/扩展板块至少覆盖：正常触发、资源/条件不足拒绝、边界情况（如河道相邻格、双建筑格、中立建筑、解锁清叉、无视资源 AI 不死循环）、`invariantErrors(state)` 为空。
   - 涉及 `spades` 决策时，测试完整 `validateMove` + `applyMove` 端到端链路，而不仅仅测单步 helper。
2. **变更后必跑命令**：
   - `npm run gen -w packages/community`（若增删能力文件）
   - `npm run typecheck`（全仓库 5 个 workspace 0 错误）
   - `npm test -w packages/community -- --testTimeout=15000`
   - `npm test -w packages/engine`、`npm test -w packages/bot` 及 `apps/backend` 重放/schema 回归测试
   - `npm run build`
