# 包分层架构说明与编码原则（`packages/`）

本目录承载《大创造时代》（Age of Innovation）的核心规则、民间扩展与 AI 逻辑。所有新增功能、扩展组件、民间派系与 DIY 宫殿必须遵守以下分层边界与编码原则。

---

## 一、包分层与依赖方向

```
packages/
├── engine/      (@aoi/engine)     纯规则引擎与官方/船扩核心（零外部业务依赖）
├── community/   (@aoi/community)  民间派系、开局/能力清单与原子积木、DIY 宫殿、社区扩展板块（按类别分目录）、地图工坊、前端只读投影
└── bot/         (@aoi/bot)        AI 决策策略（random / ai / plus / nn / nnExp 等）
```

**严格单向依赖：**
- `packages/engine` **不得**引用 `packages/community`、`packages/bot`、`apps/frontend` 或 `apps/backend`。
- `packages/community` **仅**从 `@aoi/engine/aoi` 统一入口引用引擎公开 API，不跨模块深层引用引擎私有实现。本包自身的目录职责、注册生命周期与编写细则详见 [`packages/community/ARCHITECTURE_AND_CODING_PRINCIPLES.md`](./community/ARCHITECTURE_AND_CODING_PRINCIPLES.md)。
- `packages/bot` 通过引擎的 `getLegalMoves` / `validateMove` 保证所有 AI 走法 100% 合规，必要时结合 `@aoi/community` 注册自定义派系与宫殿。
- `apps/frontend` / `apps/backend` 通过 `@aoi/engine/aoi` + `@aoi/community`（含 `overlays.ts` 投影函数）读取展示数据，不在前端直接硬编码单个派系的专有引擎字段。

---

## 二、核心引擎抽象原则（`packages/engine`）

1. **禁止在引擎顶层新增单派系专属字段或文件**
   - 引擎只维护通用概念（地形、建筑、桥、城市、学科、轨道、板块、时间旅行板块 `chrono`、通用 `ext` 等）。
   - 单个民间派系的状态一律存放在 `player.ext[key]`（通过 `kit.ext.get` / `kit.ext.set` 读写），不得新增类似 `state.beans`、`state.towers`、`player.stashed`、`player.lockedScholars`、`player.secondPalaceTile`、`hex.seer` 的顶层字段（既有旧字段仅作为 `@deprecated legacy <= 105` 只读回放兼容保留）。
   - 如确需引擎支持新的通用机制，必须抽象为**可复用的通用钩子**（如 `Modifiers`、`FactionModule`、`PalaceModule`、以及 5 类板块注册表 `tileExtension.ts`）：
     - 5 类板块与公共行动注册表（`tileExtension.ts`）：`InnovationModule`（`registerInnovation`）、`CompetencyModule`（`registerCompetency`）、`BonusTileModule`（`registerBonusTile`）、`BookActionModule`（`registerBookAction`）、`PowerActionModule`（`registerPowerAction`），统一按 `pool`（`"rebuild"` / `"custom"`）注入开局池与规则派发，同时支持声明式字段（`def`）与行为钩子（`onBonus` / `onTaken` / `onSpecial` / `onPass` / `passVp` / `actionVp` / `validate` / `apply`）与数据驱动文案/热区（`text` / `spot`）。
     - 额外持有板块：`extraBonusTiles`、`extraPalaceTiles`、`draftExtra`、`secondWorkshop`（改造并建造时在自己一座建筑的格子再盖一座工坊，`terraformAndBuild` 的 `stack`）
     - 拓扑与城市视图扩展：`virtualBridges`、`virtualCityHexes`、`reachOrigins`、`bridgeAnchors`
     - 守恒校验扩展：`extraBuildings`、`extraScholars`
     - 建造/升级/买铲约束：`canBuild`、`canUpgrade`、`toolSpades`、`lockedHexes`、`buildSpadeDiscount`、`spadeInstead`、`outpostBuild`
     - 特殊开局：`setup.main` / `setup.late` / `setup.lateDouble`、`setupBefore`、`setupDone`

2. **单一事实源（Single Source of Truth）**
   - 派系特殊行动八边形是否已用，以 `player.specialsUsed` 中的 `"faction"` 为唯一事实源（社区能力统一用 `kit.special`），确保解锁（Lock Breaker）与轮末清叉自动兼容。
   - 派系八边形位置配置通过派系层 `FactionRecord.spot` / `FactionModule.text.spot`（宫殿通过 `PalaceModule.text.spot` / `actionSpot`，扩展板块通过 `InnovationModule` / `CompetencyModule` / `BonusTileModule` 的 `text.spot`）数据驱动声明，不在前端按 ID 或中文名硬编码坐标与文案，也不把单个派系的卡图坐标硬编码到通用可复用能力积木上。
   - 城市板块奖励结算统一走 `grantCityTileRewards`；回合奖励板块 pass 与收入统一走 `bonusTilePassRewards` 与 `grantBonusTileIncome`。

3. **禁止绕开标准规则管道**
   - **时间旅行**：凡规则书意义上的「时间旅行板块」，一律走标准 `chrono` 管道（`chronoDecision` / `occupiedError` / `resolveChronos` / `reachOrigins` / 终局 `-5` 分），绝不再发明旁路标记字段。
   - **占格与建造校验**：落建筑或标记前必须走 `occupiedError(state, seat, hex)`、`canBuildHere(state, player, hex, type)`、`isHexLocked(state, hex)`；涉及可达性时同时考虑 `isInReach(state, seat, hex)` 与船扩 `shipReachSet(state, seat)`；涉及工具买铲时检查 `toolSpadesAllowed(state, player)`。
   - **单座升级/降级校验**：判断某格主建筑能否单座升级/降级必须用 `canSingleUpgradeHex(hexState)`（放行带探险家外派工坊 `outpost` 的单主建筑，禁止拆城两座与外派工坊自身），同时调用 `modified("canUpgrade", ...)`。
   - **多建筑与外派工坊兼容**：统计建筑或邻接关系时使用空安全的 `structuresOn(hexState)`（传入河道格或 `undefined` 时返回空数组 `[]`，不抛异常）；涉及码头、附楼、可达起点、终局连片、搬建筑时按规则排除 `s.outpost === true`。
   - **铲子决策（`spades`）与补铲语义（`topUp`）**：当 `spades === 0` 且 `topUp === true`（如拆城扩 1 书免费工坊 `rebuildFreeWorkshop`）时，允许玩家对非家园地形按改造等级用工具补铲并免费建造工坊，但必须建造（禁止 `{ build: false }` 空转或只改造不建）；前端生成候选动作与高亮目标格时不得用 `spades === 0` 短路屏蔽 `topUp` 决策。
   - **多宫殿/多回合奖励板块兼容**：凡读取玩家当前生效的宫殿板块或回合奖励板块，一律用 `palaceTilesOf(player)` / `extraPalaceTilesOf(player)` 与 `bonusTilesOf(player)`，不直接只读 `player.palaceTile` 或 `player.bonusTile`。
   - **宫殿一次性奖励（`1x`）**：通过 `player.palaceBonusClaimed` 保证每块宫殿板块的建宫一次性奖励每局最多领取一次，防止拆宫重建（如改造家）重复刷奖励。
   - **跨桥与中立建筑**：连通与聚落计算使用 `bridgesFor(state, seat, geo)`；回合内建过建筑后的跨桥吸能以建造瞬间的 `turn.builtBridgeSnapshots` 快照为准，防止同回合拆桥导致吸能丢失。

---

## 三、民间扩展与能力文件编写原则（`packages/community`）

1. **纯函数与确定性（Deterministic & Immutable）**
   - 所有钩子（`afterMove`、`roundStart`、`setupBefore`、`setupDone`、`actions`、`decisions`、`modify`）必须是纯函数：严禁就地修改 `state` / `player` / `hexes`，严禁使用 `Date`、`Math.random`、模块级可变全局变量、网络或浏览器存储。
   - 任何需要随机性的开局逻辑只能使用引擎提供的 `engine.randomInt(state.rng, n)` 并写回新 `rng`。
   - 专属决策附带上下文必须写入 `decision.data`（禁止自造非标准字段如 `meta`）。

2. **资源、建筑与学者守恒（Invariants）**
   - 增减资源优先走 `kit.give` / `kit.pay`；自由行动（`main: false`）**必须**检查真实余额并设置每轮次数上限，且在 `player.free?.resources === true`（无视资源 AI）下避免出现无限刷分/空转死循环。
   - 暂存在 `player.ext` 里的建筑或学者，必须同步实现 `modify.extraBuildings` / `modify.extraScholars`，确保 `invariantErrors(state)` 全程为空。
   - 移除建筑（如回收边缘工坊）时，必须检查 `h.second`（避免丢失第二座建筑）与 `scholarAnnex === true`（将永久学者附楼退回 `scholarsInSupply`）。
   - 移塔、拆桥、搬建筑、回收建筑导致已拿片城市拆簇时，统一复用 `kit.city`（`clusters` / `unmark` / `syncStacked` / `detach` / `settleDecision`）。

3. **社区扩展板块按类别组织（`packages/community/src/tiles/`）**
   - 拆城与重建（及后续社区板块扩展）按板块类别拆分为 `innovations.ts`、`competencies.ts`、`bonusTiles.ts`、`bookActions.ts`、`powerActions.ts` 并在 `tiles/index.ts` 中由 `registerCommunity()` 统一登记。
   - **登记顺序即洗牌池顺序**：同一 `pool` 内板块的登记顺序必须保持稳定，以保证同种子对局与历史存档重放 100% 确定性一致。
   - 引擎与前端查询扩展板块定义、费用、文案与热区时，一律通过 `innovationDef` / `competencyDef` / `bonusTileDef` / `bookActionDef` / `bookActionCost` / `powerActionBaseCost` 与前端 `innovationLabel` / `competencyLabel` / `bonusTileLabel` / `bookActionLabel` / `powerActionLabel` / `bonusSpecialLabel` / `spotOf` 统一读取，禁止直接用扩展 ID 索引静态官方表（如 `COMPETENCIES[id]`、`POWER_ACTION_COST[id]`）。

4. **只读前端投影（`packages/community/src/overlays.ts`）**
   - 前端地图与玩家板展示民间派系专有视觉元素（如能量豆、河流塔、占卜师学者、女巫角色板暂存建筑）时，统一调用 `@aoi/community` 导出的只读投影函数（`beansOfState`、`towersOfState`、`towerHexOfState`、`seerOfHex`、`seerHexesOf`、`stashedBuildingsOf`），同时自动兼容 `<= 105` 旧存档顶层字段。

5. **派系身份、开局/能力分离与能力原子化规范**
   - 所有通过派系工坊创作/收录的民间派系一律使用内容哈希 `u-<16位十六进制>` ID，通过 `BUILTIN_RECORDS` 与 `packages/community/src/abilities/` 管理；不再向 `COMMUNITY_FACTIONS` 新增 `c-` 硬编码派系。
   - **开局与能力严格分离**：开局资源、起始学科、任选学科、附楼与开局变体一律填在派系记录标准开局字段（`start`、`startScience`、`scienceChoices`、`startAnnexes`、`setup`），不得在能力文件中硬编码发开局资源或在标题重复写起始学科；需要代码实现的开局效果一律拆成独立的 `category: "opening"`（自动归入 `group: "opening"`）开局积木，归入派系工坊「开局」区块的开局清单。
   - **能力原子化与通用积木复用**：对局中生效的能力按单一职责原子化归入能力清单各分类；标准基础收入等已有通用积木（如 `income`）直接复用，禁止把多个独立效果或开局效果打包成单个大文件。
   - **存量内置派系自动升级**：若内置派系因原子化拆分更换了积木编号，服务端 `builtinFactions.ts` 在启动时自动将库内未认领且未修改的旧记录通过 `replaces` 替换为原子化新版。

---

## 四、向后兼容与存档重放规范

- 任何可能改变已有对局重放结果的规则或数据口径变更，**必须**递增 `CONTRACT_VERSION`（当前 `111`；110 = 轮抽时派系预留回合奖励板块 `draft.besideBonusTile`，111 = 小人族“同一格再盖一座工坊”（`terraformAndBuild` 的 `stack`、派系模块 `secondWorkshop`）与开局摆出来的大学也排能力板块；更早的版本没有这些项，按版本分支关掉），并对旧版本存档（`(state.contractVersion ?? CONTRACT_VERSION) <= 105`）保留兼容分支。
- 凡给 `Move` 或 `DecisionChoice` 新增字段（尤其是可选字段），**必须**同步更新 `apps/backend/src/rooms/moveSchema.ts` 并在 `apps/backend/test/moveSchema.test.ts` 补充原样 `MoveSchema.parse` 往返测试（TypeScript 结构化子类型不会拦截 Zod 漏配可选字段，漏配会导致联机时字段被 Zod 静默剥离）。
- 修改或新增能力文件后，在 `packages/community` 运行 `npm run gen` 更新 `src/abilities/index.ts`。
- 每次提交前必须通过：
  1. `npm run typecheck`（全部 5 个工作区 0 错误）
  2. `npm test -w packages/engine`、`npm test -w packages/community`、`npm test -w packages/bot` 及 `apps/backend` 回归/重放测试
  3. `npm run build`（生产构建通过）
