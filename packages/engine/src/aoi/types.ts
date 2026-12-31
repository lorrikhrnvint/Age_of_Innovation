// ============================================================
// 大创造时代 · 前后端接口约定（类型部分）
// 这个文件是前后端共用的"合同"。改动前先更新 docs/接口约定.md，
// 并把 CONTRACT_VERSION 加 1。
// 所有类型都必须能直接 JSON 序列化：不用 class、Map、Set、Date。
// ============================================================

export const CONTRACT_VERSION = 104; // 27、28 在分支 feat/bot-handicap 上（电脑的开关和强度）；39 在分支 feat/community-factions 上；42 起在分支 feat/diy-pyc 上（DIY@pyc）；49：HexState 加可选字段 second（一格两座建筑，改造家）；50：学科 7 级可用钥匙继续前进时增加 scienceKey 决策与 scienceKeySkipped 事件；51：登记宫殿扩展（palaceExtension）、SetupOptions.communityPalaces、Structure.scholarAnnex、Move.palaceAction/coinSpades、Decision.palace、terraformed.spades；52：船扩——玩家加 boxes（箱子），指令加 shipExchange（船厂兑换）；53：船扩——玩家加 shipyard（船坞建好没有）、ships（供应区里的帆船）；54：船扩——船厂成为第 6 种可升级建筑（行会 4 工具 6 金币升成船厂，能量值 3，每人 1 座），去掉玩家上的 shipyard 开关（改看 buildingsLeft.shipyard）；55：船扩——船只移动特殊行动（玩家加 shipPos、marks，格子加 mark，指令加 shipMove、shipMoveEnd，回合加 shipMoveActive）；56：船扩——码头标记（玩家加 dock，事件加 dockPlaced）；57：船扩——开局码头按行动顺序自己挑（dock 决策），船厂兑换第 3 项实装（4 箱换 1 船 / 拿掉船只移动的叉，指令加 shipPlace 决策与 shipPlaced 事件），船只移动改成八边形玩法（指令加 shipMoveStart，点一下就先占主行动、盖叉）；58：船扩——4 箱拿掉"船只移动"上的叉（回合曾加 shipMoveReopened）；59：船扩——一艘船可以分几步走（回合加 shipWalk、shipPower、shipDone，替掉 shipMoved）；60：船扩——帆船当起点（旁边的地形格能改造 / 建造），建工坊时可以退一艘相邻的帆船免掉工坊花费（指令 terraformAndBuild 加 shipPay）；61：船扩——一栋建筑能被其他玩家各放一个贸易标记，格子的 mark（一个座位）换成 marks（座位数组）；62：船扩——城市板块多了"3 分 + 1 钥匙 + 2 艘帆船"和"5 分 + 1 钥匙 + 航行轨前进 1 格"两种（每种 3 张）；63：船扩——主版图下面新增 3 个公共行动（4 能量：建桥（可以是陆地桥）/ 获得 1 艘帆船 / 做一次船只移动），建桥决策加 overLand；64：船扩——船换成贸易标记时船的主人按建筑类型拿箱子与分（指令加 tradeBox 决策与 tradeBonus / tradeBox 事件），被贸易的建筑所有者可以 -1 分换 1 箱；65：船扩——船厂技能板块（10 块，每局抽 5 块，开局每人选 1 块）：玩家加 shipSkill / shipSkillDone、版图加 shipSkills，开局加 shipSkill 决策，事件加 shipSkillUsed；66：船扩技能板块改成一类轮抽项（DraftCategory 加 shipSkill、DraftPool / DraftPicks 加 shipSkill）；67：船厂技能板块 2~4 人 5 块、5 人 6 块、全摆轮抽 10 块，10 号降 4 级学科（决策 scienceDrop、事件 scienceDropped），09 号自选颜色付书（决策 bookPay），船只移动不再要求先有船厂；68：船扩新增创新板块 22~24、26~29；69：再补 25 贸易船队（docks、shipSlots、dock.thenShips）与 30 迁都；70：船扩新增 3 个书本行动（shipMove2、tradeMarkVp、shipPlusAnnex）；71：船扩新增 7 种能力板块与 pendingDocks，能力板块张数随人数；72：用帆船抵工坊建造费后可选失 1 分换 1 箱（决策与事件 shipPayBox）；73：三处船只移动按钮分开盖叉；74：能力板块额外底版 4 格（extraCompetencySlots）；75：回合计分板块新增 4 块；76：终局回合计分板块新增 2 块；77：回合奖励板块「大建筑」算上船厂；78：回合奖励板块新增 7 块；79：贵族建大建筑算上船厂；80：SetupOptions 加 ships 开关（开船扩必开过去与未来扩展）；81：船扩创新板块定为 22~26 五块；82：船厂面板第 3 项（4 箱）改为只拿掉一处「船只移动」上的叉（决策 clearShipMoveX）；83：主版图 E7、E8 之间加运河（MapDef.canals）；84：免费铲子建工坊支持退相邻帆船抵费（spades.shipPay）；船厂技能收入与持续效果需先建出船厂；船扩能力板块每叠张数改为人数减 1；船厂技能板块抽取数改为人数+1（全摆轮抽仍全摆 10 块）；同时保留 6 经济学 1 解锁与 6 经济学 1 航行两种回合计分板（tradeMarkBankingSailing）；新增可选第 2 终局计分板（SetupOptions.secondFinalScore、BoardState.secondFinalScore、SecondFinalScoreId）；85：船扩全部 16 种能力板块张数改为 2~3 人 2 张、4 人 3 张、5 人 4 张；船只移动每艘船至多额外支付 1 点魔力多走 1 格；86：船扩回合计分板移出 tradeMarkBankingSailing，按规则书保留 4 块新板（共 16 块）；87：自己回合存在本人待决策时允许自由转换与牺牲魔力；箱子码头船可自由选择放码头/下船顺序且新船可放于任意码头旁河格；88：船扩 4 箱清叉恢复可选其他板件提供的船只移动（clearShipMoveX）；开局设置新增自主设置（SetupOptions.customSetup/customSetupSeat、Decision/DecisionChoice customSetup、GameEvent customSetupApplied）；89：自主设置开启时，轮抽完成后房主可自主设置剩下的回合奖励板块（Decision/DecisionChoice customBonusTiles、GameEvent customBonusTilesApplied）；90：自制扩展「拆城与重建」——SetupOptions 加 rebuild 开关（与船扩互斥、强制带上过去与未来），新增创新板块 27~35、回合奖励板块 21~27、能力板块 25~31、书本行动 13~21、公共行动 3 个（rebuildBridge4 / rebuildSailing6 / rebuildCompetency6），格子加 travel（时间旅行标记），决策加 travelMark / cityTileCopy / bonusSwap / order / trackStep / scienceThree，事件加 travelMarkPlaced / travelMarkResolved；91：占卜师（DIY）——格子加 seer（放在格上的派系学者，学者总数也数它）；92：女巫（DIY）——玩家加 stashed（升级时放在角色板上的建筑，不算规划板剩下的）；93：护宝人（DIY）——玩家加 lockedScholars（锁在藏宝库里的学者，不在手上也不在供应堆）；94：博物学家（DIY）——派系可以改轮末科学奖励时这门学科的等级（Modifiers.scienceBonusLevels，可为负）；95：人鱼族（DIY）——派系可以让组成城市时不给城市奖励片（Modifiers.cityTileOnCity）；96：版图加 bonusTilesShown（轮抽开局时摆出来过的回合奖励板块，含没人拿走收回盒子的），固定组合开局不写；97：武僧（DIY）——局面加 beans（放在河流格上的能量豆），Bridge 加 bean（豆连出来的虚拟桥，只用来算直接相邻）；98：女帝（DIY）——玩家加 secondPalaceTile（压在角色板左下角的第二块宫殿板块，宫殿建好后它的效果也生效），派系模块加 palaceDraftExtra（轮抽时这一类多摆 1 块宫殿板块）；99：双筑人（DIY）——派系模块加 stackedBuild / stackedUpgrade（一格两座建筑可以一次建两座、两座一起升级），terraformAndBuild 加 double / shipPay2，upgrade 加 second；100：双筑人（DIY）——免费铲子 / 免费工坊这条路上也能一格放两座（DecisionChoice 的 spades 加 double / shipPay2）；101：机械师（DIY）——局面加 towers（放在河流格上的塔，每人 1 座，算城市时当河流格上的一座 2 点能量建筑）；102：熊猫人（DIY）——创新板块的格位加 extra（开局额外摆出来的那一块，费用固定写在这一格上，不再加规划板的书）；103：女帝（DIY）——派系模块加 setupBefore（开局摆放开始前先排自己的决策，第二块宫殿板块改在摆放前挑）；武僧（DIY）——beans 的每颗豆记下付的书的颜色（book），拿片与五档只认第一次发片时锁定的那片城市（kit 记录里加 cityId）；104：地质学家（DIY）——派系模块加 spadeInstead（排出来的铲子决策整条换成别的，收入 / 轮末给的那种也管），Modifiers 加 canBuild（这一格能不能建）与 toolSpades（能不能用工具换铲子）

// ---------- 基础 ----------

/** 座位号：0 ~ 4 */
export type Seat = number;

/** 7 种地形（terrain） */
export type Terrain = "desert" | "plains" | "swamp" | "lake" | "forest" | "mountain" | "wasteland";

/** 4 门学科（discipline） */
export type Discipline = "banking" | "law" | "engineering" | "medicine";

/**
 * 书的颜色：4 门学科各一种。
 * "gray" 只出现在收益和费用里，表示"任选颜色"：
 *  - 在收益里：由玩家自己选颜色（会产生一个 bookColor 决策）
 *  - 在费用里：任意颜色都可以付
 * 玩家手上的书一定有具体颜色，没有灰色书。
 */
export type BookColor = Discipline | "gray";

/** 玩家自己的 6 种建筑 */
// 工坊｜工会｜学校｜大学｜宫殿｜船厂（船扩：行会可以升成船厂，每人只有 1 座）
export type BuildingType = "workshop" | "guild" | "school" | "university" | "palace" | "shipyard";

/** 地图上可能出现的所有建筑：玩家建筑 + 只能以中立方式获得的塔楼、纪念碑 */
export type StructureType = BuildingType | "tower" | "monument";

/** 格子编号：行字母 + 列号（从 1 开始，河流格也计数），例如 "E7" */
export type HexId = string;

/** 能直接存进存档的普通数据。登记进来的派系（extension.ts）用它放自己的东西 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** 一组资源，用于费用、收益、事件 */
export interface ResourceBundle {
    coins?: number;  // 钱币
    tools?: number;  // 工具
    scholars?: number;   // 学者
    vp?: number; // 分数
    /** 获得能量（按能量碗规则流动），不是能量指示物个数 */
    power?: number;
    books?: Partial<Record<BookColor, number>>;   // 书
    spades?: number; // 铲子
    /** 解锁（过去与未来扩展）：从公共储备拿，储备只有 9 个，拿完就没有了 */
    unlocks?: number;
    /** 时间旅行标记（过去与未来扩展）：拿到时排对应数量的 chrono 决策，马上放到版图上 */
    chronos?: number;
    /** 箱子（船扩）：船厂面板左边的商品轨，每人最多 15 个 */
    boxes?: number;
}

// ---------- 内容 ID ----------

/** 官方的派系：基础游戏 12 个，过去与未来扩展 6 个 */
export type OfficialFactionId =
    | "blessed"      // 圣者
    | "felines"      // 猫人族
    | "goblins"      // 哥布林
    | "illusionists" // 魔术师
    | "inventors"    // 发明家
    | "lizards"      // 蜥蜴
    | "moles"        // 鼹鼠
    | "monks"        // 僧侣
    | "navigators"   // 航海家
    | "omar"         // 奥马尔
    | "philosophers" // 哲学家
    | "psychics"     // 通灵者
    // ---- 过去与未来扩展 ----
    | "aristocrats"  // 贵族
    | "mechas"       // 机械人
    | "urbaneers"    // 城市规划师
    | "riverguards"  // 河流守卫
    | "libellas"     // 蜻蜓人
    | "futurists";   // 未来人

/**
 * 派系编号：官方的，加上登记进来的派系（extension.ts）。
 * "c-…" 是内置的民间派系，"u-…" 是玩家自己做的派系
 */
export type FactionId = OfficialFactionId | `c-${string}` | `u-${string}`;

/**
 * 蜻蜓人的 4 块专属能力板块（过去与未来扩展）：前 4 次拿普通能力板块时，各再拿 1 块。
 * toolUnlock：1 工具、1 解锁；toolCoins：1 工具、3 金币；scholar：1 学者；powerBridge：4 能量、免费建一座桥
 */
export type LibellasTileId = "toolUnlock" | "toolCoins" | "scholar" | "powerBridge";
/** 未来人的 3 块收入板块（过去与未来扩展）：2 工具、2 本任选颜色的书、1 解锁 */
export type FuturistIncomeId = "tools" | "books" | "unlock";
/** 未来人 30 分利润板块哪一面朝上：4 金币，或者拿 1 个时间旅行板块并放下 */
export type FuturistProfit30 = "coins" | "chrono";
/** 未来人 40 分利润板块哪一面朝上：3 工具，或者任选学科一共前进 4 级 */
export type FuturistProfit40 = "tools" | "levels";
/** 未来人摆好的板块 */
export interface FuturistState {
    /** 3 块收入板块：下标 0、1、2 是放在第 2、4、6 轮旁边的；那一轮收入拿过以后变成 null */
    income: (FuturistIncomeId | null)[];
    /** 计分轨 30 格上的利润板块朝上的那一面；第一次到达或越过 30 分、拿过以后变成 null */
    profit30: FuturistProfit30 | null;
    /** 计分轨 40 格上的利润板块，同上 */
    profit40: FuturistProfit40 | null;
}
/** 规划板：7 块，每块对应一种家园地形，所以直接用地形当编号 */
export type PlanningId = Terrain;
export type PalaceTileId = number; // 宫殿板块 1~17（过去与未来扩展再加 18~20），效果见 content/palaceTiles.ts
/** 18 种创新板块。效果见 content/innovations.ts。顺序和图片编号 85~102 一样 */
export type InnovationId =
    | "palace"         // 宫殿：放一座中立宫殿，碗 III 加 3 个能量指示物；收入 6 能量
    | "colleges"       // 高等学院：每座学校 6 分（DIY 版；基础版 5 分）
    | "workshop"       // 工坊：放一座中立工坊，1 工具；收入 3 工具
    | "libraries"      // 图书馆：最高的两门学科加起来有几级就得几分
    | "steel"          // 炼钢厂：连着自己建筑的桥每座 6 分
    | "school"         // 学校：放一座中立学校，拿一块能力板块
    | "university"     // 大学：放一座中立大学（不拿能力板块）；收入 1 分、1 学者
    | "monument"       // 纪念碑：放一座中立纪念碑，7 分
    | "guild"          // 公会：放一座中立行会，3 金币；收入 6 金币
    | "deusExMachina"  // 机械神：每门学科前进 2 级；特殊行动：1 铲改造并建造
    | "tradingRoutes"  // 商贸之路：pass 时行会 1 / 2 / 3 / 4+ 座得 3 / 5 / 7 / 10 分
    | "professors"     // 教授：特殊行动：1 学者、3 分
    | "communications" // 通讯：建筑分成几组，每组 3 分
    | "architecture"   // 建筑学：有几种不同形状的建筑就任选学科前进几级，另得 10 分
    | "steamPower"     // 蒸汽动力：1 学者，航行轨、改造轨各免费前进 1 格
    | "leagueOfCities" // 城市联盟：每个城市板块 6 分
    | "sewerage"       // 排水系统：每座工坊 2 分
    | "census"         // 人口普查：9~10 / 11~12 / 13+ 座建筑得 12 / 18 / 24 分
    // ---- 过去与未来扩展 ----
    | "ponteVecchio"   // 老桥：立即建一座白桥；组城时自己的桥各算能量值 1；组城后城里每座桥 2 金币、任选一门学科前进 2 级
    | "metropolis"     // 大都会：最大一组建筑 6 / 7 / 8+ 座得 12 / 18 / 24 分
    | "constitution"  // 宪法：自己所有建筑的能量值加起来，多少就得多少分
    // ---- 船扩（DIY）新增 5 块（编号 22 ~ 26，官方 1~21 已占）----
    | "dockyard"        // 22 船坞：放一座白色船厂；特殊行动：1 艘帆船
    | "landmark"        // 23 地标：大学 / 要塞 / 船厂 / 纪念碑（中立的也算）每座 6 分
    | "tradeLeague"     // 24 贸易联盟：贸易标记 6~8 / 9~11 / 12~15 个得 12 / 18 / 24 分
    | "tradeFleet"      // 25 贸易船队：航行 +1、2 艘自己的帆船（上限 +2）、1 个码头标记；特殊行动：船只移动
    | "smallExemption"  // 26 小额豁免：拿到时自己压在别人的工坊 / 行会 / 塔楼 / 学校上的贸易标记，每个 3 分
    // ---- 拆城与重建扩展（DIY，编号 27 ~ 35）。前 5 块是原来船扩删掉的 26~30，80 版起挪到这个扩展里 ----
    | "outpost"         // 27 前哨：版图边缘的建筑 3~4 / 5~6 / 7+ 座得 12 / 18 / 24 分
    | "waterTransport"  // 28 水路运输：自己最远的两座建筑 8~9 / 10~11 / 12+ 格得 12 / 18 / 24 分
    | "scienceExchange" // 29 科学交流：交换两门不到 12 级的学科；pass 时每名常驻学者 1 分
    | "lighthouse"      // 30 灯塔：免费放一座白色灯塔，一次带 3 把免费铲子的改造并建造；收入 2 能量、2 金币
    | "relocation"      // 31 迁都：有要塞（含白色要塞）的城市只要 3 格 / 7 魔力；拿城市板块 +2 分；特殊行动：要塞和工坊换位
    | "tradeCooperation" // 32 经贸合作：自己的宫殿、大学每座 6 分，行会每座 3 分
    | "threeLine"       // 33 三线建设：内陆（不沿海）的建筑 4 / 5 / 6+ 座得 12 / 18 / 24 分
    | "cityBuild"       // 34 城市建设：1 个附楼、2 座白桥，再领一张自己城市板块的分数和资源（不拿钥匙、不算建城）
    | "timeTravel";     // 35 时间旅行：特殊行动得 1 个时间旅行标记；在那格建工坊时 1 金币 + 1 本任选颜色的书
/** 12 种能力板块（每种 4 张）。效果见 content/competencies.ts。顺序和图片编号 #1~#12 一样 */
export type CompetencyId =
    | "incomeBookPower"   // #1 收入：1 本任选颜色的书、1 能量
    | "bonusToolVpCoins"  // #2 立即：1 工具、5 分、2 金币
    | "passLowestScience" // #3 pass 时：最低的那门学科有几级就得几分
    | "incomeToolLevel"   // #4 收入：1 工具，任选学科前进 1 级
    | "bonusSpades"       // #5 立即：一次"改造并建造"，带 2 把免费铲子
    | "tower"             // #6 立即：建一座中立塔楼；收入 2 能量、2 金币
    | "incomeVpCoins"     // #7 收入：3 分、2 金币
    | "passCityVp"        // #8 pass 时：每个城市板块 2 分
    | "borderWorkshopVp"  // #9 在版图边缘的格子上建工坊得 3 分
    | "actionPower4"      // #10 特殊行动：获得 4 能量
    | "scholarVp"         // #11 派学者（含退回学者）得 2 分
    | "annexes"           // #12 立即：2 个中立附楼，每放一个要用一次主行动
    // ---- 过去与未来扩展 ----
    | "bookUnlock"        // 立即：1 本任选颜色的书、1 解锁
    | "timeTravelPowerTool" // 立即：拿 1 个时间旅行板块并放下；6 能量、1 工具
    | "cityVpBook"        // 每组成一座城市：4 分、1 本任选颜色的书
    | "sailingTool"       // 立即：1 工具；航行范围一直 +1（不动航行轨）
    | "actionGuildVpCoins" // 特殊行动：每座行会 1 分、1 金币
    // ---- 船扩 ----
    | "shipColonise"     // 用 1 艘帆船抵掉工坊的建造费用时得 3 分
    | "shipPassBig"      // pass 时：沿河的宫殿 / 大学 / 船厂 / 纪念碑（含白色的）每座 2 分
    | "shipSpecial"      // 特殊行动：免费获得 1 艘帆船
    | "shipGoodsPort"    // 拿牌时：3 箱、1 艘帆船、1 个码头标记
    | "shipPublicCoins"  // 每做一次公共行动（书本行动、能量行动）得 2 金币
    | "shipTradeScore"   // 在别人建筑上放贸易标记时：大建筑 2 分、小建筑 1 分
    | "shipPassTrade"    // pass 时：1 分，再每 3 个贸易标记 2 分
    // ---- 拆城与重建扩展（DIY，编号 25 ~ 31）----
    | "rebuildButtonSpade"       // 25 按钮铲：特殊行动得 1 把铲子
    | "rebuildFaith4"            // 26 +4 信仰奖励：每大轮学科奖励阶段学科等级视为 +4
    | "rebuildBonusSwap"         // 27 回合奖励板块：一次性与公共区 1 块回合奖励板块交换
    | "rebuildExtraRoundScore"   // 28 额外得分：按回合计分板得分时再得「该分数 -1」
    | "rebuildNearbyScore"       // 29 附近得分：紧邻其他玩家的格子上建 / 升级建筑，按不同玩家数得分
    | "rebuildSpadeSkip"         // 30 铲跳过得分：pass 时 5 个条件各 2 分
    | "rebuildSailingSkip";      // 31 航跳过得分：pass 时 5 个条件各 2 分
/** 9 种城市板块（每种 3 张）。每张都给 1 把钥匙，再加上这里写的分数和奖励 */
export type CityTileId =
    | "tools"    // 4 分、3 工具
    | "spades"   // 5 分、一次"改造并建造"，带 2 把免费铲子
    | "books"    // 5 分、2 本任选颜色的书
    | "coins"    // 6 分、6 金币
    | "levels"   // 7 分、每门学科前进 1 级
    | "power"    // 8 分、8 能量
    | "scholar"  // 8 分、1 学者
    // ---- 船扩 ----
    | "ships"    // 3 分、2 艘帆船（供应堆里的不够也给，能拿几艘算几艘）
    | "sailing"  // 5 分、航行轨前进 1 格（照常拿这一格的奖励；已经到顶就只拿前两样）
    // ---- 过去与未来扩展 ----
    | "unlock";  // 6 分、1 解锁
/** 10 个回合奖励板块（船扩再加 7 个、过去与未来扩展再加 3 个） */
export type BonusTileId =
    | "riverWorkshop"    // 行动：在河边建工坊得 2 分；航行范围 +1
    | "scholarSend"      // 行动：派学者得 2 分；收入 1 学者
    | "guildBuild"       // 行动：建行会得 3 分；收入 3 能量
    | "bigBuildingsPass" // pass 时每座大学、宫殿、船厂（含白色船厂）得 4 分；收入 1 工具
    | "spadeAction"      // 特殊行动：1 铲改造并建造；收入 1 本任选颜色的书
    | "bridgeAction"     // 特殊行动：免费建桥；收入 1 本任选颜色的书
    | "levelAction"      // 特殊行动：任选学科前进 1 级；收入 2 工具
    | "schoolsPass"      // pass 时每座学校任选学科前进 1 级；收入 4 金币
    | "power4coins2"     // 收入 4 能量、2 金币
    | "coins6"           // 收入 6 金币
    // ---- 过去与未来扩展 ----
    | "timeTravelAction"  // 特殊行动：拿 1 个时间旅行板块并放下；收入 4 能量
    | "bridgePass"        // pass 时每座桥 3 分；收入 3 金币
    | "workshopPass"      // pass 时每座工坊 1 分；收入任选学科前进 1 级
    // ---- 船扩 ----
    | "tradeMarkScholar"  // pass 时版图上自己每 3 个贸易标记任选学科前进 1 级；收入 1 艘帆船
    | "competencyBook"    // 拿到能力板块时额外 1 本任选颜色的书；收入 3 金币
    | "guildTools"        // 特殊行动：版图上自己每座行会 1 工具；收入 3 能量
    | "tradeMarkScore"    // 放置贸易标记 1 分（拿着这块的时候）；特殊行动：拿 1 艘帆船
    | "coloniseScore"     // 用帆船抵掉工坊建造费用 3 分（拿着这块的时候）；收入 4 能量
    | "cityShip"          // 组成城市 2 分 + 1 艘帆船；收入 2 金币
    | "shipMoveBonus"    // 特殊行动：做一次船只移动（另盖一个叉）；收入 1 艘帆船
    // ---- 拆城与重建扩展（DIY，编号 21 ~ 27）----
    | "rebuildGuildScore"        // 21 行会得分：特殊行动每座自己的行会 1 分 1 金币；收入 1 工具
    | "rebuildBigBooks"          // 22 大建得书：特殊行动自己的宫殿、大学每座 1 本任选颜色的书；收入 3 金币
    | "rebuildSailingPass"       // 23 航行等级得分：pass 时每 1 点航行等级（只算航行轨）3 分；收入 2 金币
    | "rebuildCityScore"         // 24 起城得分：拿着时每组成一座城市 4 分 + 任选学科前进 2 级；收入 3 能量
    | "rebuildSettlementPass"    // 25 聚落得分：pass 时每个聚落 1 分；特殊行动 1 把能多伸 1 格的铲子
    | "rebuildPublicBean"        // 26 公共行动得豆：拿着时每做一次公共行动 1 金币 + 1 颗能量豆进碗 III；收入 1 工具
    | "rebuildInnovationDiscount"; // 27 创新板块少书：拿着时拿创新板块少付 1 本任选颜色的书；收入 1 本任选颜色的书
/**
 * 12 个回合计分板块。名字 = 左半边（这一轮做什么行动得分）+ 右半边（轮末按哪门学科给科学奖励）。
 * 具体分数和奖励见 content/roundScores.ts
 */
export type RoundScoreId =
    | "workshopLaw"      // 建工坊 2 分；法律每 3 级 1 学者
    | "workshopBanking"  // 建工坊 2 分；银行每 3 级 4 能量
    | "guildLaw"         // 建行会 3 分；法律每 3 级 1 本书
    | "guildMedicine"    // 建行会 3 分；医学每 4 级 1 铲
    | "schoolBanking"    // 建学校 4 分；银行每 1 级 1 金币
    | "bigMedicine"      // 建宫殿或大学 5 分；医学每 2 级 1 工具
    | "bigBanking"       // 建宫殿或大学 5 分；银行每 2 级 1 工具
    | "spadeEngineering" // 每用 1 把铲子 2 分；工程每 1 级 1 金币
    | "levelMedicine"    // 学科每前进 1 级 1 分；医学每 3 级 1 本书
    | "cityEngineering"  // 拿城市板块 5 分；工程每 4 级 1 铲
    | "trackEngineering" // 推进航行轨或改造轨 3 分；工程每 3 级 1 学者
    | "innovationLaw"    // 拿创新板块 5 分；法律每 2 级 3 能量
    // ---- 船扩加的 5 块 ----
    | "coloniseMedicine"        // 殖民 3 分；医学每 4 级 1 艘帆船
    | "tradeMarkEngineering"    // 放置贸易标记 2 分；工程每 6 级免费 1 级航行
    | "cityLaw"                 // 拿城市板块 5 分；法律每 4 级 1 艘帆船
    | "tradeMarkBanking"        // 放置贸易标记 2 分；经济学每 6 级 1 个解锁
    | "tradeMarkBankingSailing"; // 放置贸易标记 2 分；经济学每 6 级免费 1 级航行
/** 船扩可选的第 2 终局计分板（第二大链，6 选 1，第 1/2/3 名 18/12/6 分） */
export type SecondFinalScoreId =
    | "edge"                 // 边地建筑数（同一直接或间接相连建筑群内边缘格建筑数）
    | "clusters"             // 建筑聚落数（同一直接或间接相连建筑群内直接相连聚落数）
    | "largestCluster"       // 最大聚落建筑数（最大一块直接相连聚落内的建筑数）
    | "maxDistance"          // 最大距离（同一相连建筑群中两座建筑间的最长最短路径格数）
    | "bigBuildingDistance"  // 大型建筑最大距离（同一相连建筑群中宫殿/大学/船厂任意两座之间的最长距离）
    | "tradeMarks";          // 最多贸易标记数（版图上自己贸易标记总数，无需相连）
/** 4 个终局回合计分板块：第 6 轮盖在回合计分板块的右半边（Images 117~120） */
export type FinalRoundScoreId =
    | "guild"           // 建行会 3 分
    | "borderWorkshop"  // 在版图边缘建工坊 3 分
    | "school"          // 建学校 4 分
    | "workshop"        // 建工坊 2 分
    // ---- 船扩加的两块 ----
    | "tradeMark"       // 放置贸易标记 2 分
    | "bigBuilding";    // 建大建筑（宫殿、大学、船厂，白色/中立的也算）5 分
/** 开局时一组"派系 + 规划板 + 回合奖励板块"的编号 */
export type SetupSetId = number;

/** 6 个能量行动（固定）＋船扩的 3 个公共行动（画在主版图下方，也是"每格每轮一次、用过的盖 X"） */
export type PowerActionId =
    | "bridge"   // 3 能量：建一座桥
    | "scholar"  // 3 能量：1 学者
    | "tools2"   // 4 能量：2 工具
    | "coins7"   // 4 能量：7 金币
    | "spade1"   // 4 能量：免费 1 铲改造并建造
    | "spade2"   // 6 能量：免费 2 铲改造并建造
    // ---- 船扩：主版图下面新增的 3 块公共行动 ----
    | "bridge4"  // 4 能量：建一座桥，这种桥可以跨过陆地格（"陆地桥"）
    | "ship4"    // 4 能量：获得 1 艘帆船（和码头下水、船上建筑上一样走"获得船只"的流程）
    | "shipMove4" // 4 能量：做一次船只移动（和船厂面板最下面那块、八边形特殊行动一样）
    // ---- 拆城与重建扩展：主版图下面新增的 3 块公共行动 ----
    | "rebuildBridge4"   // 4 能量：建一座桥，可以跨过陆地格
    | "rebuildSailing6"  // 6 能量：航行轨前进 1 级（照常拿这一格的奖励）
    | "rebuildCompetency6"; // 6 能量 + 退还 1 名学者到供应堆：拿 1 块能力板块（不拿那格的学科和书）

/** 6 个书本行动（每局翻开 3 个） */
export type BookActionId =
    | "power5"   // 1 书：5 能量
    | "levels2"  // 1 书：某学科前进 2 级
    | "coins6"   // 2 书：6 金币
    | "freeGuild"// 2 书：免费把一个工坊升级为行会
    | "guildVp"  // 2 书：每个行会 2 分
    | "spade3"   // 3 书：免费 3 铲改造并建造
    // ---- 过去与未来扩展 ----
    | "scholar1"     // 1 书：1 学者
    | "workshopVp"   // 2 书：每座工坊 1 分
    | "freeWorkshop" // 2 书：在任意一个空的家园地形格上免费建一座工坊（不用在可达范围内，不能改造）
    // ---- 船扩（和别的书本行动一起洗，每局照常翻开 3 个）----
    | "shipMove2"    // 1 书：版图上自己的每艘帆船各走最多 2 步（固定 2 步，不看航行等级，不能付能量多走）
    | "tradeMarkVp"  // 2 书：版图上自己的每个贸易标记 1 分
    | "shipPlusAnnex" // 3 书：1 艘帆船 + 1 个附楼
    // ---- 拆城与重建扩展（13 ~ 21）----
    | "rebuildScholarVp"      // 13 1 书：常驻学者每名 1 分
    | "rebuildFreeWorkshop"   // 14 1 书：免费建 1 座工坊，缺的铲子按改造等级用工具补
    | "rebuildTrackVp"        // 15 2 书：航海等级、改造等级每级各 1 分 1 金币
    | "rebuildBridgeSpade"    // 16 2 书：1 座桥 + 1 把免费铲，顺序自选
    | "rebuildTravelPower"    // 17 2 书：1 个时间旅行标记 + 4 能量
    | "rebuildCoinAnnex"      // 18 2 书：1 金币 + 1 个附楼
    | "rebuildCityCopy"       // 19 3 书：挑一张自己已有的城市板块，领「分数 -2」和它的资源
    | "rebuildToolThree"      // 20 2 书：1 工具 + 3 门各不相同的学科各前进 1 级
    | "rebuildSailingSpade";  // 21 3 书：航行轨前进 1 级（照常拿奖励）+ 1 把免费铲，顺序自选

/** 资源转换（free action） */
export type ConversionId =
    | "power5ToScholar" // 5 能量 → 1 学者
    | "power5ToBook"    // 5 能量 → 1 本书（需指定 color）
    | "power3ToTool"    // 3 能量 → 1 工具
    | "power1ToCoin"    // 1 能量 → 1 金币
    | "scholarToTool"   // 1 学者 → 1 工具
    | "toolToCoin"      // 1 工具 → 1 金币
    | "bookToCoin";     // 1 本书 → 1 金币（需指定 color）

// ---------- 地图（静态数据） ----------

/** 地形代码：地图文件里每个字符代表一格 */
export type TerrainCode = "D" | "P" | "S" | "L" | "F" | "M" | "W";

/**
 * 地图定义。rows 的每个字符是一格：地形代码，或 "~" 表示河流；"." 表示版图外（不是格子）。
 * 六边形尖头朝上（pointy-top），奇数行（第 2、4、6… 行，即 B、D、F…）整体向右错开半格。
 */
export interface MapDef {
    id: string;
    name: string;
    rows: string[];
    /**
     * 运河（82 版）：每一条是一对河流格，船在这两格之间走 1 格就到（两边都算）。
     * 运河不算任何人的桥，也不影响陆地格之间的相邻关系
     */
    canals?: [HexId, HexId][];
}

/** 解析后的一个格子（静态） */
export interface HexInfo {
    id: HexId;
    /** 行下标，从 0 开始（A 行是 0） */
    row: number;
    /** 列下标，从 0 开始（第 1 列是 0） */
    col: number;
    river: boolean;
    /** 河流格为 null */
    terrain: Terrain | null;
}

/** 解析后的地图：引擎用它算邻接和可达范围，前端用 row/col 画格子 */
export interface MapGeometry {
    id: string;
    name: string;
    rowCount: number;
    /** 按行、再按列的顺序 */
    hexes: HexInfo[];
    byId: Record<HexId, HexInfo>;
    /** 运河（82 版）：一对河流格，船在这两格之间走 1 格就到。没有运河的地图是空数组 */
    canals: [HexId, HexId][];
}

// ---------- 地图（动态状态） ----------

export interface Structure {
    owner: Seat;
    type: StructureType;
    /** 中立建筑：通过创新板块等获得，算作 owner 的建筑，但不能升级 */
    neutral: boolean;
    /** 附楼：能量值 +1 */
    annex: boolean;
    /** 由学者永久充当的附楼（DIY 宫殿扩展，如点豆宫殿）：计入 7 学者守恒，不退回供应区 */
    scholarAnnex?: true;
    /** 所属城市编号；还没组成城市时为 null */
    city: number | null;
    /**
     * 探险家的外派工坊（DIY）：放在别人建筑同一格上的那座。它和这一格的主建筑不是同一个人的、
     * 永远不进城市（city 恒为 null）、不能升级、不能被拆，但照常算 1 座建筑、照常算能量值
     */
    outpost?: true;
}

export interface HexState {
    terrain: Terrain;
    structure: Structure | null;
    /**
     * 同一格上的第二座建筑（改造家拆出来的那一座）。平常没有这一项。
     * 有它时这一格算"拆过了"：永久不能拆分、升级、降级（stack.ts 的 isStacked）。
     * 两座一定是同一个人的，城市编号也一样
     */
    second?: Structure;
    /**
     * 时间旅行板块（过去与未来扩展）：哪位玩家放的（板块上有他的 1 个学者）。没有时不写这一项。
     * 放着时别人不能在这格改造、建造；放的人以后在这格建了建筑，板块拿走、学者回到他手上
     */
    chrono?: Seat;
    /**
     * 占卜师（DIY）放在这一格上的学者：哪位玩家的。放着时这一格不是他的原生地形，
     * 新的一个大轮开始时直接变成他的原生地形；谁在这格建了工坊，学者回到放的人手上（自己建的）
     * 或他的供应区（别人建的）。没有时不写这一项
     */
    seer?: Seat;
    /** 登记进来的派系放在这一格上的东西（extension.ts）。没有时不写这一项 */
    ext?: Record<string, Json>;
    /**
     * 船扩：这格建筑上面放着谁放的贸易标记。
     * 一栋建筑可以被其他玩家各放一个（自己不能放自己的），所以是数组，按放下去的先后排
     */
    marks?: Seat[];
    /**
     * 拆城与重建扩展（创新板块 35 时间旅行）：哪位玩家放的时间旅行标记。
     * 放的人以后在这格建了工坊（含白色工坊），拿到时得 1 金币 + 1 本任选颜色的书，标记拿走。
     * 建别的建筑不给。没有时不写这一项
     */
    travel?: Seat;
}

export interface Bridge {
    owner: Seat;
    a: HexId;
    b: HexId;
    /** 白桥（过去与未来扩展创新板块"老桥"给的中立桥）：不占自己 3 座桥的名额，别的和木桥一样。木桥不写这一项 */
    neutral?: true;
    /**
     * 武僧（DIY）放在河流格上的能量豆连出来的"虚拟桥"：只用来算"视为直接相邻"，
     * 不算真的桥（不算桥的收入、不算老桥的能量值、不算桥的座数）。这种桥不进 state.bridges，只在问相邻时临时生成
     */
    bean?: true;
}

export interface City {
    id: number;
    owner: Seat;
    hexes: HexId[];
    tile: CityTileId | null;   // 选城市板块之前为 null
    /** 宫殿板块 14 隔着一格河组成的城市：隔着的那格河（城市板块放在这一格上）。普通的城市没有这一项 */
    river?: HexId;
}

// ---------- 玩家 ----------

/** 能量碗 I、II、III 里的指示物个数 */
export type PowerBowls = [number, number, number];

/** 船扩：船厂技能板块的编号，01 ~ 10，和素材文件名、牌上印的字一致（数值见 shipSkills.ts） */
export type ShipSkillId = "01" | "02" | "03" | "04" | "05" | "06" | "07" | "08" | "09" | "10";

export interface PlayerState {
    seat: Seat; // 座位号
    faction: FactionId; // 派系
    planning: PlanningId;   // 规划板块
    homeTerrain: Terrain;   // 地形

    vp: number; // 分数
    coins: number;  // 钱币
    tools: number;  // 工具
    /** 手上可用的学者 */
    scholars: number;
    /** 还在个人供应区、尚未获得的学者（每人共 7 个） */
    scholarsInSupply: number;
    /**
     * 护宝人（DIY）：锁在藏宝库里的学者（不写就是 0）。既不在手上、也不在个人供应区，
     * 这段时间用不了；藏宝库取回时才回来。学者总数（invariants）数它
     */
    lockedScholars?: number;
    books: Record<Discipline, number>;   // 书（没有灰色，颜色和学科对应）
    power: PowerBowls;  // 能量

    /** 剩余可建的桥（每人 3 座） */
    bridges: number;
    sailing: number;    // 航行等级
    /** 派系一直有的航行值 +N（派系数值表的 sailingBonus，僧侣 pyc）：算航行值时加上，航行轨上的标记不动。别的派系没有这一项 */
    sailingBonus?: number;
    terraforming: number;   // 改造等级
    /** 学科等级 0 ~ 12 */
    science: Record<Discipline, number>;
    /** 城市钥匙数 */
    keys: number;

    /** 规划板上还没建出去的建筑；空出来的格子决定收入 */
    buildingsLeft: Record<BuildingType, number>;
    /**
     * 女巫（DIY）：升级时换下来、放在角色板上的建筑（每种各几座，不写就是没有）。
     * 这些不算"规划板上剩下"的：不能再建出去，规划板上的格子照旧算空的（收入照算）。
     * 角色板上攒到 4 座时由能力一次放回，见 packages/community/src/abilities/witchBoard.js
     */
    stashed?: Partial<Record<BuildingType, number>>;

    /** 宫殿板块。固定组合开局：升级宫殿时才选；轮抽开局：一开始就有，宫殿建好后才生效 */
    palaceTile: PalaceTileId | null;
    /**
     * 女帝（DIY）：开局多拿的、压在角色板左下角的第二块宫殿板块（不写就是没有）。
     * 宫殿建好以后，它的效果和宫殿板块一起生效（一次性奖励、收入、特殊行动、pass、行动得分、组城条件……），
     * 见 palace.ts 的 palaceTilesOf
     */
    secondPalaceTile?: PalaceTileId | null;
    /** 研发了的创新板块，按放上规划板的先后（规划板右边从下往上放）。最多 3 块 */
    innovations: InnovationId[];
    competencies: CompetencyId[];   // 能力板块
    cityTiles: CityTileId[];    // 城市板块
    bonusTile: BonusTileId | null;  // 奖励板块

    /** 本轮已经用过的特殊行动（填来源 id） */
    specialsUsed: string[];
    /** 手上还没放出去的中立附楼（能力板块"附楼"给 2 个） */
    annexes: number;
    /**
     * 派系的"建筑能量值合计每到 N 的倍数"（派系数值表的 milestone，猫人族、蜥蜴、城市规划师 pyc）：已经拿到第几个倍数的奖励。
     * 第一次拿到时才写；别的派系没有这一项
     */
    milestones?: number;
    /** 手上的解锁（过去与未来扩展）。主行动之前可以用 1 个，拿掉一个行动格上的叉 */
    unlocks: number;
    /** 手上的箱子（船扩，船厂面板左边那一列，0 ~ 15）。船厂兑换时付掉。不写就是 0（老对局） */
    boxes?: number;
    /** 船扩：供应区里还没下水的帆船（开局 3 艘）。不写就是 0（老对局） */
    ships?: number;
    /**
     * 船扩：地图上的帆船。键是船编号（0 起到 START_SHIPS-1），值是它停在哪一格：
     * 河流格，或者别人的建筑格（落到建筑上的船在这次行动结束时换成本人的贸易标记）。
     * 不在这一项里的船就是在供应堆里（ships 也算着它）
     */
    shipPos?: Record<number, HexId>;
    /** 船扩：供应堆里还有几个贸易标记（每人 15 个，放到别人建筑上去；一栋楼每家最多一个） */
    marks?: number;
    /**
     * 船扩：轮抽时选的船厂技能板块（01 ~ 10）。放在自己的船厂面板上，一局跟着这个人。
     * 只有建好船厂才能做这块牌上的特殊行动；建好船厂的那一瞬间触发一次牌上的"1x"奖励（shipSkillDone 记着已经发过）
     */
    shipSkill?: ShipSkillId;
    /** 船扩：船厂技能板块的"1x"奖励已经发过了（船厂建好的瞬间只发一次） */
    shipSkillDone?: boolean;
    /**
     * 船扩：码头标记压在自己哪一座建筑下面（锚）。只有压在自己的一座"临河"建筑下面才有意义。
     * 没有码头也没有临河船厂的人拿不到帆船（ships.ts 的 canGetShip）。不写就是还没有码头
     */
    dock?: HexId;
    /** 船扩创新板块 25 贸易船队：额外的码头标记（一个人可以有好几个码头；第一个还是写在 dock 里） */
    docks?: HexId[];
    /**
     * 船扩能力板块「箱子码头船」：拿了这块牌、手上却没有能压码头的临河建筑时，
     * 先记下要补放几个码头标记，等建出临河建筑时由 docks.ts 的 syncDocks 补上
     */
    pendingDocks?: number;
    /** 船扩创新板块 25：帆船上限加几艘（不写就是只有 SHIPS_TOTAL 艘） */
    shipSlots?: number;
    /** 蜻蜓人：身边还没拿的专属能力板块（开局 4 块）。别的派系没有这一项 */
    libellasTiles?: LibellasTileId[];
    /** 未来人：摆好的收入板块、利润板块。开局摆好以前、别的派系没有这一项 */
    futurist?: FuturistState;
    /** 电脑的开关（SetupOptions.bots 里这个座位开了的那几项），建立玩家时抄过来。没开的、真人没有这一项 */
    free?: { resources?: true; tracks?: true };
    /** 开了"无视资源"的电脑这一轮已经做了几个主行动（pass 时清零）。电脑按它决定什么时候 pass；别的玩家没有这一项 */
    botActions?: number;
    /** 派系"一局一次"的奖励已经拿过了（僧侣 DIY：工坊第一次都建出去时拿一块能力板块）。不写就是还没拿 */
    factionBonusUsed?: boolean;
    /** 登记进来的派系自己的数据（extension.ts）。没有时不写这一项 */
    ext?: Record<string, Json>;
    passed: boolean;
}

// ---------- 公共版图 ----------

export interface BonusTileOnBoard {
    id: BonusTileId;
    coins: number;
}

/** 开局时摆出的一组"规划板 + 派系 + 回合奖励板块"，玩家从中选一组 */
export interface SetupSet {
    id: SetupSetId;
    planning: PlanningId;
    faction: FactionId;
    bonusTile: BonusTileId;
    /** 被哪个座位选走了；还没人选为 null */
    takenBy: Seat | null;
}

/** 轮抽开局时可以拿的 5 类东西（船扩的船厂技能板块也在一起抽） */
export type DraftCategory = "planning" | "faction" | "bonusTile" | "palaceTile" | "shipSkill";

/** 轮抽时拿的一样东西：哪一类、哪一个 */
export type DraftItem =
    | { category: "planning"; id: PlanningId }
    | { category: "faction"; id: FactionId }
    | { category: "bonusTile"; id: BonusTileId }
    | { category: "palaceTile"; id: PalaceTileId }
    | { category: "shipSkill"; id: ShipSkillId };

/** 一个座位在轮抽里已经拿到的东西，还没拿的是 null */
export interface DraftPicks {
    planning: PlanningId | null;
    faction: FactionId | null;
    bonusTile: BonusTileId | null;
    palaceTile: PalaceTileId | null;
    shipSkill: ShipSkillId | null;
}

/** 轮抽开局时摆出来的东西 */
export interface DraftPool {
    /** 还没被拿走的 */
    planning: PlanningId[];
    faction: FactionId[];
    bonusTile: BonusTileId[];
    palaceTile: PalaceTileId[];
    /** 船扩：这局翻开的船厂技能板块（和 board.shipSkills 是同一批） */
    shipSkill: ShipSkillId[];
    /** 每个座位已经拿到的东西，下标 = 座位号 */
    picks: DraftPicks[];
}

/** 创新展示区的一格，上面放着一块创新板块 */
export interface InnovationSpace {
    tile: InnovationId;
    /**
     * 研发要付的书：学科颜色是指定颜色，灰色是任选颜色。
     * 另外，没建宫殿的人还要付 5 金币；规划板上放板块的那一格可能还要加书（见 content/planning.ts）
     */
    books: Partial<Record<BookColor, number>>;
    /** 被谁拿走了；还在展示区上是 null */
    takenBy: Seat | null;
    /**
     * 多摆出来的那一块（熊猫人：开局额外抽 1 块带中立建筑的创新板块，摆在创新版图上方）：
     * 费用固定写在 books 里（5 本任选颜色的书），不再加规划板那一格的书
     */
    extra?: true;
}

/** 学者格上放着谁的学者："neutral" 是双人局中立派系的，null 是空格 */
export type ScholarSpaceOwner = Seat | "neutral" | null;

/**
 * 双人局的中立派系（规则书"双人游戏"）：不行动、不得分，只在终局计分时和两个人一起排名区域和学科
 */
export interface NeutralFaction {
    /**
     * 区域计分板块上的数字，当作它最大一片建筑有几座。
     * 板块第 6 轮开始时才翻开，在那之前发给客户端时是 null
     */
    area: number | null;
    /** 4 门学科的等级（开局就算好了，之后不变） */
    science: Record<Discipline, number>;
}

/** 能力板块展示区下面那块额外底版上的一格（船扩，73 版起） */
export interface ExtraCompetencySlot {
    /** 这一格左边印着的那门学科：从这一格拿板块，就是这门 +1 级、+2 本书 */
    discipline: Discipline;
    /** 开局摆在这一格上的能力板块；这一格的张数记在 competenciesLeft 里，拿完就空了 */
    tile: CompetencyId;
}

export interface BoardState {
    /** 固定组合开局的 7 组选择（选完后留着，前端可以显示谁选了什么）；轮抽开局时为空数组 */
    setupSets: SetupSet[];
    /** 轮抽开局摆出来的东西；固定组合开局时为 null */
    draft: DraftPool | null;
    powerActionsUsed: PowerActionId[];   // 已用的能量行动
    /** 本局翻开的 3 个书本行动 */
    bookActions: BookActionId[];
    bookActionsUsed: BookActionId[];  // 已用的书本行动
    /** 每门学科下的 4 个学者格，记录放在那里的座位（双人局有一格是中立派系的） */
    scholarSpaces: Record<Discipline, ScholarSpaceOwner[]>;
    /** 每门学科第 12 级被谁占了 */
    level12: Record<Discipline, Seat | null>;
    /** 第 1~6 轮的回合计分板块 */
    roundScores: RoundScoreId[];
    finalRoundScore: FinalRoundScoreId; // 终局回合计分板块
    /** 场上可选的回合奖励板块（含上面累积的金币） */
    bonusTiles: BonusTileOnBoard[];
    /**
     * 这一局出现过的回合奖励板块：轮抽开局时，轮抽池里摆出来的都算（没人拿走、最后收回盒子的也算）。
     * 固定组合开局不写这一项（场上摆着的、玩家手上拿着的就是全部出现过的）。
     * 给「从本局没出现的板块里取一块」这类能力用
     */
    bonusTilesShown?: BonusTileId[];
    /**
     * 创新展示区上半部分的格子，开局按人数摆好（content/innovations.ts 的 layInnovations）。
     * 被拿走的格子还留着，takenBy 记下是谁拿的
     */
    innovationDisplay: InnovationSpace[];
    /**
     * 能力板块展示区：每门学科一列，每列从上到下 3 格，开局随机摆放。
     * 从第 1、2、3 行拿，分别得到这一列学科的 3 级 / 2 级 + 1 本书 / 1 级 + 2 本书
     */
    competencyGrid: Record<Discipline, CompetencyId[]>;
    /**
     * 船扩：展示板下面那块额外底版，每格印着一门学科（顺序同 DISCIPLINES），开局各摆 1 种这局没上展示区的能力板块。
     * 拿这一格：那一格的学科 +1 级、+2 本书（和展示区最下面那行一样）；张数和展示区一样随人数，拿完这格就空了。
     * 73 版起的对局才有；老存档没有这一项
     */
    extraCompetencySlots?: ExtraCompetencySlot[];
    /** 剩余的能力板块（开局各 4 张）。只记这局洗进来的那几种：没开扩展时是基础的 12 种；开了扩展时拿掉的 5 种是 0。没记的当 0 */
    competenciesLeft: Partial<Record<CompetencyId, number>>;
    /** 过去与未来扩展：洗进池子却没摆上桌、这局不用的种类（73 版起 24 种里用 16 种，剩下 8 种是这里的；更早的存档只有扩展拿掉的那 5 种） */
    competenciesOut: CompetencyId[];
    palaceTilesAvailable: PalaceTileId[];   // 可选的宫殿板块
    /** 剩余的城市板块。没开扩展时只记基础的 7 种（扩展的没记，当 0） */
    cityTilesLeft: Partial<Record<CityTileId, number>>;
    /** 双人局的中立派系；3~5 人局是 null */
    neutral: NeutralFaction | null;
    /** 船扩：这局翻开给大家挑的船厂技能板块（人数 + 1 块，全摆轮抽 10 块）。老对局没有这一项 */
    shipSkills?: ShipSkillId[];
    /** 船扩（可选）：第 2 终局计分板（第二大链，6 选 1）；未开启时不写或为 null */
    secondFinalScore?: SecondFinalScoreId | null;
}

// ---------- 流程 ----------

export type Phase = "setup" | "income" | "actions" | "scienceBonus" | "ended";

export interface TurnInfo {
    seat: Seat;
    /** 本回合是否已经做过主行动 */
    mainActionDone: boolean;
    /** 本回合新建或升级了建筑的格子，一次记一项（同一格先建后升是两项）。回合结束时，每一项向邻居发起一次吸能 */
    builtHexes: HexId[];
    /**
     * 和 builtHexes 一一对应：那一次建造 / 升级时版图上已经有几座桥（GameState.bridges 的长度；桥只会多、不会少）。
     * 吸能看的是建造、升级那一刻谁和这一格相邻：同一回合后来才建的桥不算（比如宫殿板块 15 先升宫殿、再建桥）。
     * applyMove 统一记。没有这一项、或者比 builtHexes 短的（测试里手摆的局面），缺的按回合结束时所有的桥算
     */
    builtBridges?: number[];
    /** 本回合已经用过解锁了（每回合最多 1 个）。不写就是没用过 */
    unlockUsed?: boolean;
    /** 本回合已经做过船厂兑换了（船扩：回合开始时最多 1 次）。不写就是还没做 */
    shipExchangeUsed?: boolean;
    /**
     * 本回合的主行动只能是"改造并建造"（船扩：船厂兑换选了"5 箱换 1 铲 + 1 书"那一项）。
     * 不写就是随便做哪个主行动
     */
    mustTerraform?: boolean;
    /** 船厂特殊行动"船只移动"正在进行：主行动已经被它占了，但还能接着挪别的船（shipMoveEnd 结束）。不写就是没在挪 */
    shipMoveActive?: boolean;
    /**
     * 这次船只移动里每艘船已经走了几格（船编号 → 格数）。一艘船可以分几步走，累计不超过航行等级。
     * 不写就是还没挪过
     */
    shipWalk?: Record<string, number>;
    /** 这次船只移动里哪几艘船已经付过 1 点能量（每艘最多多走 1 格，付过就不能再付）。不写就是都没付 */
    shipPower?: number[];
    /** 这次船只移动里已经走完的船：走满额度，或者上了别人的建筑（落上去就结束这艘船）。不写就是都还能动 */
    shipDone?: number[];
    /**
     * 这一轮用 4 箱拿掉过"船只移动"上的叉（船扩）：主行动已经用掉也能再做一次船只移动。
     * 不写就是不写（按平常的规则：主行动用掉就不能再开）
     */
    shipMoveReopened?: boolean;
    /**
     * 船扩书本行动 1（1 书：版图上每艘帆船各走最多 2 步）：这次船只移动每艘船固定几格，
     * 不看航行等级、也不能付能量多走。写了就是用这个数当额度；不写就按航行等级算（八边形那块）
     */
    shipMoveSteps?: number;
    /**
     * 这次船只移动不是船厂面板那块八边形开的（船扩：主版图下面 4 能量那个公共行动）。
     * 挪船时不往 specialsUsed 里记"shipyard"——那一轮的八边形特殊行动是另一回事，不能被这个公共行动顺手用掉
     */
    shipMoveNoCross?: boolean;
}

/**
 * 轮抽的顺序：
 *  - snake：蛇形，起始玩家先拿（1-2-3-3-2-1-1-2-3…）
 *  - reverseSnake：逆序蛇形，后手玩家先拿（3-2-1-1-2-3-3-2-1…）
 * 以后要加别的顺序，在这里加一个名字，再在引擎的 draftOrder 里加一种排法。
 */
export type DraftOrder = "snake" | "reverseSnake";

/**
 * 开局方式：
 *  - 固定组合：7 块规划板各配 1 个派系、1 个回合奖励板块，每人选一组
 *  - 轮抽：规划板、派系、回合奖励板块、宫殿板块分开摆，轮流拿。
 *        all 不写或 false：规划板随机摆 6 块（拿掉 1 种地形），别的每类随机摆"人数 + 几"个；true（全摆轮抽）：所有能选的都摆出来
 */
export type SetupMode =
    | { kind: "sets" }
    | { kind: "draft"; order: DraftOrder; all?: boolean };

/**
 * 一套 DIY 派系版本：
 *  - luorui："DIY@洛瑞"，开局工具里的派系板（以前叫"DIY 平衡"）
 *  - pyc："DIY@pyc"，《DIY官方种族修改202612》里的派系板
 */
export type DiySet = "luorui" | "pyc";

export interface SetupOptions {
    playerCount: number; // 2~5
    mapId: string;
    setupMode: SetupMode;
    /** 用派系强化包（魔术师、航海家、鼹鼠改过的数值）；不写或 false 不用 */
    enhanced?: boolean;
    /**
     * 创新板块用 DIY 版；没写 diyFactions 时，派系也用"DIY@洛瑞"版（开局工具里的派系板，以前叫"DIY 平衡"）。不写或 false 不用。
     * 界面上的"DIY@洛瑞""DIY@pyc"两个开关开了任何一个，这一项和 diyTiles 都是 true（两个开关共用同一份板块）
     */
    diyBalance?: boolean;
    /**
     * DIY 的第二批：能力板块、回合奖励板块、宫殿板块、书本行动也用开局工具里改过的数值；不写或 false 不用。
     * 和 diyBalance 分开记是为了老存档：以前开了"DIY 平衡"的局没有这一项，重放时这些还是官方的数值。
     * 新开的局两项一起开
     */
    diyTiles?: boolean;
    /**
     * 这局每个官方派系用哪一套 DIY 版；没写到的派系用官方版（开了强化包就是强化包版）。
     * 只有开了"DIY@pyc"的局才写这一项，由 content/factions.ts 的 diyFactionsOf 算出来。
     * 不写就是老规矩：diyBalance、diyTiles 开了，改过的派系用"DIY@洛瑞"版。老存档、只开"DIY@洛瑞"的局都不写
     */
    diyFactions?: Partial<Record<OfficialFactionId, DiySet>>;
    /** 过去与未来扩展（Future & Past）；不写或 false 不用 */
    expansion?: boolean;
    /**
     * 船扩（Ships）。79 版起这一项管着船扩的全部内容：船厂面板、船厂技能板块 10 块、创新板块 22~30、
     * 船扩的 7 种能力板块和额外底版、船扩的 3 个书本行动、回合计分板块 4 块、终局回合计分板块 2 块、
     * 回合奖励板块 7 块、额外公共行动条 3 格、城市板块 2 种，还有帆船、贸易标记、箱子和船厂这种建筑。
     *  - 写了 false：这一局一处船扩内容都没有（开局的池子里、版图上都拿不到，船厂升不了，公共行动条不出现）
     *  - 不写（老存档、老测试）：和以前一样当作开着，所以老对局重放出来和当时一模一样
     *  - 写了 true：过去与未来扩展一定跟着开（规则见 rules.ts 的 shipsEnabled / expansionEnabled）
     */
    ships?: boolean;
    /** 船扩可选子开关：开启第 2 终局计分（第二大链，6 张随机抽 1 张）；仅在 ships 开启时生效，默认 false */
    secondFinalScore?: boolean;
    /** 自主设置（88 版起）：开启后在轮抽 / 选开局组合前，由房主自己设置回合计分板、创新板块、能力板块、书本行动 */
    customSetup?: boolean;
    /** 自主设置由哪个座位操作（联机时为房主座位；不写默认为 0） */
    customSetupSeat?: Seat;
    /**
     * 拆城与重建扩展（自制，纸质板件，90 版起）：创新板块 27~35、回合奖励板块 21~27、能力板块 25~31、
     * 书本行动 13~21、主版图下方 3 个公共行动。与船扩互斥，开启时自动带上过去与未来扩展。
     */
    rebuild?: boolean;
    /** 人机对战里开了开关的电脑（见 BotOption）。一个开关都没开的电脑不写在这里；都没有时不写这一项 */
    bots?: BotOption[];
    /**
     * 这局不要的官方派系：洗派系池之前先拿掉（setup.ts 的 factionPoolOf）。不写或空的就是都要。
     * 这局池子里本来就没有的（没开扩展时的扩展派系）写了也没有影响
     */
    excludedFactions?: OfficialFactionId[];
    /** 这局和官方派系一起洗进随机池的派系（都要先登记，extension.ts）。不写或空的就是只用官方派系 */
    communityFactions?: FactionId[];
    /** 这局和官方宫殿一起洗进随机池的宫殿（都要先登记，palaceExtension.ts）。不写或空的就是只用官方/扩展宫殿 */
    communityPalaces?: PalaceTileId[];
    /** 玩家自己做的派系的完整记录，开局时抄进来。引擎只存着，不读它 */
    customFactions?: Json[];
}

/** 电脑的强度：只在开了"无视资源"时有用，决定它每轮做几个主行动（bot.ts 的 BOT_ACTIONS_PER_ROUND） */
export type BotStrength = "low" | "mid" | "high";

/**
 * 一个电脑玩家的开关（人机对战，房主开局前定的，开局以后不能改）。
 *  - freeResources 无视资源：金币、工具、能量、书不用付（学者、分数、解锁照常付）；终局不算剩余资源的分
 *  - freeTracks 无视航行轨 / 改造轨：这两条轨一直按推到头算：航行 3 级（可达范围、终局区域计分都按 3 级），
 *    每把铲子 1 个工具。不是哪里都能建；它自己轨道上的标记不动，也拿不到推轨道的奖励
 *  - strength 强度，不写是 mid
 */
export interface BotOption {
    seat: Seat;
    freeResources?: true;
    freeTracks?: true;
    strength?: BotStrength;
}

export interface FinalScore {
    seat: Seat;
    total: number;
    /** 计分明细：{ game: 游戏中拿到的分, area: 区域, science: 学科, resources: 剩下的资源 }，total 是四项之和 */
    breakdown: Record<string, number>;
}

export interface GameState {
    contractVersion: number;
    /** 每执行一条指令 +1 */
    version: number;
    options: SetupOptions;
    /** 随机数生成器的内部状态 */
    rng: number;

    round: number; // 0 = 开局设置，1~6
    phase: Phase;
    turnOrder: Seat[];
    nextTurnOrder: Seat[];
    turn: TurnInfo | null;
    pending: Decision[];

    hexes: Record<HexId, HexState>; // 只含陆地格
    bridges: Bridge[];
    /**
     * 武僧（DIY）放在河流格上的能量豆（按放下去的先后排）。河流格不在 hexes 里，所以豆单独记在这里。
     * 有豆的河流格，它四周的陆地格对放豆的人"视为直接相邻"（beans.ts 的 bridgesFor）；
     * 豆本身不算建筑、不算能量值，终局可达计分还是从建筑出发。
     * book 是放这颗豆时付掉的那本书的颜色（前端把豆画成这格河上的一本对应颜色的书；老存档没有这个字段）
     */
    beans?: { seat: Seat; hex: HexId; book?: Discipline }[];
    /**
     * 机械师（DIY）放在河流格上的塔（每人至多 1 座）。河流格不在 hexes 里，所以塔单独记在这里。
     * 算城市时塔当作河流格上的一座建筑：2 点能量值、算 1 格（city.ts 的 towerView 临时把它补进去）。
     * 塔不阻碍航行和船只停留；移塔不算建造，别人不会因为移塔吸到能量
     */
    towers?: { seat: Seat; hex: HexId }[];
    cities: City[];
    players: PlayerState[]; // 下标 = 座位号
    board: BoardState;

    finalScores: FinalScore[] | null;
}

// ---------- 待决策（可能不是当前行动的玩家来做） ----------

/**
 * 几份"顺序自己定、但不能混着做"的奖励里的一份（宫殿板块 15）。
 * set 是这几份奖励共同的编号，part 是其中哪一份。
 * started：这一份已经开始做了（比如建了或放弃了第 1 座桥）。做完或放弃之前，别的决策（同一个 set 里别的份也一样）都不能动
 */
export interface DecisionPack {
    set: string;
    part: RewardPackage;
    started?: boolean;
}

interface DecisionBase {
    id: string;
    seat: Seat;
    pack?: DecisionPack;
    /**
     * 同一批的几个决策（编号只差最后的序号：几次"学科前进 1 级"、宫殿板块 15 的 2 座桥）里已经做了（或放弃了）一个，
     * 剩下的标上 begun：这一批做完之前，别的决策都不能动（decisionGroup）
     */
    begun?: true;
}

export type Decision =
    /** 88 版起：自主设置阶段，轮抽 / 选开局组合前由房主设置回合计分板、创新板块、能力板块、书本行动 */
    | (DecisionBase & { kind: "customSetup" })
    /** 89 版起：自主设置开启时，轮抽完成后由房主自主设置摆放到场上的剩余回合奖励板块（3 块） */
    | (DecisionBase & { kind: "customBonusTiles"; count: number; options: BonusTileId[] })
    | (DecisionBase & { kind: "pickSet"; options: SetupSetId[] })   // 选择开局组合
    /**
     * 船扩：放码头标记。开局初始建筑放完以后按行动顺序问一次，options 是自己所有临河的建筑格（一格都没有就不问）；
     * 游戏中途建出第一个临河建筑时会自动放上去，不再问
     */
    | (DecisionBase & { kind: "dock"; options: HexId[]; thenShips?: number })
    /**
     * 船扩创新板块 30 迁都：把自己的一座要塞（含白色要塞）和一座工坊（含白色工坊）对调位置。
     * options 是能对调的每一组（要塞格, 工坊格），可以不对调
     */
    | (DecisionBase & { kind: "swapBuilding"; options: [HexId, HexId][] })
    /**
     * 船扩：拿到 1 艘帆船、让它下水。options 是码头旁边的河流格（船厂兑换第 3 项 4 箱换 1 船时问一次）。
     * 下水一艘，供应区里就少一艘
     */
    | (DecisionBase & { kind: "shipPlace"; options: HexId[] })
    /**
     * 船扩 81 版起：船厂面板第 3 项（4 箱）拿掉一处「船只移动」上的叉。
     * options 是现在盖着叉、可以拿掉的那几处来源（"shipyard"＝船厂面板下方那块八边形、
     * "bonus:板块编号"＝回合奖励板块「船只+移动」、"innovation:tradeFleet"＝25 号创新板块）。
     * 额外公共行动条上 4 能量那一次船只移动不记在 specialsUsed 里，不会出现在 options 里
     */
    | (DecisionBase & { kind: "clearShipMoveX"; options: string[] })
    /**
     * 船扩：自己的建筑被别人的船贸易了（船换成了对方的贸易标记），可以选"-1 分换 1 箱"。
     * 每被贸易一座建筑问一次，hex 是被贸易的那一格
     */
    | (DecisionBase & { kind: "tradeBox"; hex: HexId; boxes: number; vp: number })
    /**
     * 船扩：建工坊时退了一艘相邻的帆船抵掉工坊花费，可以选"失去 1 分换 1 交易点（1 箱）"。
     * 每个用船抵费的工坊问一次，hex 是建工坊的那一格（只给界面写日志用）
     */
    | (DecisionBase & { kind: "shipPayBox"; hex: HexId })
    | (DecisionBase & { kind: "initialWorkshop" })  // 放初始工坊
    | (DecisionBase & { kind: "leech"; from: Seat; power: number; vpCost: number }) // 吸能
    /**
 * 使用免费铲子。flown：这次改造并建造已经飞过一次了（宫殿板块 9），剩下的铲子不能再飞；
 *      * tunneled：已经挖过一次隧道了（鼹鼠），剩下的铲子不能再挖；
     * freeWorkshop：建工坊不花钱，已经是家园地形的格子也能直接建（蜥蜴组成城市以后的那一次改造并建造）
     */
    /**
     * 免费铲子的顺序（不管铲子从哪来）：
     *  - 先用在一格上，朝家园地形改。行动阶段的铲子（canBuild）缺的可以付工具买，也可以不买，停在中间的地形；
     *    开局、轮末奖励的铲子不能买
     *  - 这一格改成家园地形以后还有多的铲子，才能用到下一格：下一格只能改造，不能买铲子；也改成家园地形了还有多的，再下一格。
     *    一格没改到家园地形，没用的铲子作废
     *  - 行动阶段的铲子：多的都用完（或放弃）以后，才决定要不要在第一格建工坊。没有多的铲子时，建不建在第一格那一步就选了
     * canBuild：行动阶段的铲子，能建工坊、能买缺的铲子；开局、轮末奖励的铲子是 false。
     * firstHex：第一格（改成家园地形以后还有多的铲子才记）。带 firstHex、spades 大于 0：多的铲子用在别的格子；
     * 带 firstHex、spades 为 0：只剩"要不要在 firstHex 建工坊"，回应 { hex: firstHex, build: true } 或者 skip。
     * reach：这一次的可达范围再 +N（蜥蜴 pyc 的 7 的倍数，铲子和免费工坊都算）；平常不写
     * anyHome：二选一（蜥蜴 DIY@洛瑞 组成城市的那一次，和 freeWorkshop 一起带）。铲子还没用时，也可以不用铲子，
     * 把这座免费工坊放到任意一个空的家园地形格上，不用在可达范围内（回应还是 { hex: 家园地形格, build: true }）；
     * 用了铲子就没有这个标记了，免费工坊只能建在可达范围内
     */
    | (DecisionBase & { kind: "spades"; spades: number; canBuild: boolean; firstHex?: HexId; flown?: boolean; tunneled?: boolean; freeWorkshop?: boolean; reach?: number; anyHome?: true; topUp?: true })
    | (DecisionBase & { kind: "bridge"; neutral?: true; overLand?: true })   // 建桥；neutral：建的是白桥（创新板块"老桥"），不占名额；overLand：可以架在两个陆地格之间（"陆地桥"，船扩的 4 能量公共行动）
    | (DecisionBase & { kind: "scienceLevels"; levels: number })    // 选科学轨前进
    | (DecisionBase & { kind: "scienceKey"; discipline: Discipline; levels: number }) // 学科到 7 级且有空余城市钥匙：选择是否使用钥匙继续前进
    /** 选能力板块。extra：拿到的这块那一格的学科多前进几级、那种颜色的书多拿几本（宫殿板块 5 的 DIY 版）；平常不写 */
    // extra：宫殿板块 5（DIY 版）这一格多给的学科、书；plain（M7-4）：这一块不拿那一格的学科和书（混沌法师建出学校另拿的那块），写了 extra 也不给
    | (DecisionBase & { kind: "competency"; options: CompetencyId[]; extra?: { levels: number; books: number }; plain?: true })
    | (DecisionBase & { kind: "palaceTile"; options: PalaceTileId[] })  // 选宫殿板块
    /** 选城市板块。cityId 是地图上哪座城市；-1 表示不在地图上（宫殿板块 11 直接给一个城市板块） */
    | (DecisionBase & { kind: "cityTile"; cityId: number; options: CityTileId[] }) // 选城市板块
    | (DecisionBase & { kind: "bookColor"; count: number })   // 获得 count 本任选颜色的书，选颜色
    /**
     * 船扩：付书给船厂技能板块的特殊行动（09 号 2 本任意颜色）。颜色由玩家自己挑，
     * count 是要付的本数；能不能这么付由 validateBookPay 按手上的书判
     */
    | (DecisionBase & { kind: "bookPay"; count: number })
    /**
     * 船扩：船厂技能板块 10 号——把某一门学科下降 4 级（rules：不足 4 级的那门不能挑；
     * 降到 7 级以下时把当初越过 7 级用掉的那把钥匙还回来）。options 是手上够 4 级的学科
     */
    | (DecisionBase & { kind: "scienceDrop"; options: Discipline[]; levels: number })
    /**
     * 船扩创新板块 28 科学交流：挑两门"都不到 12 级"的学科对调等级。
     * options 是能对调的组合（两门都不到 12 级），选一组或者放弃
     */
    | (DecisionBase & { kind: "scienceSwap"; options: [Discipline, Discipline][] })
    | (DecisionBase & { kind: "draftPick"; options: DraftItem[] }) // 轮抽开局：从还能拿的东西里拿一样
    /**
     * 船扩：选船厂技能板块。轮抽（或者固定组合选完）以后按行动顺序每人选 1 块，
     * options 是这局翻开的 5 块里还没被选走的
     */
    | (DecisionBase & { kind: "shipSkill"; options: ShipSkillId[] })
    | (DecisionBase & { kind: "neutralBuilding"; structure: StructureType }) // 放一座中立建筑（能力板块"塔楼"等）
    /**
     * 放一座建筑到任意一个空的家园地形格上（不能改造，不用在可达范围内）：
     * 宫殿板块 16 的行会；开局时奥马尔的塔（neutral：中立建筑，不从规划板上拿）、僧侣的大学。开局放的不能放弃
     */
    | (DecisionBase & { kind: "placeBuilding"; structure: StructureType; neutral?: boolean; double?: boolean })
    /** 未来人开局：3 块收入板块分给第 2、4、6 轮，两块利润板块各选一面 */
    | (DecisionBase & { kind: "futuristSetup" })
    /** 蜻蜓人拿了普通能力板块：选一块专属能力板块；同时在 discipline（那块普通能力板块所在的学科）前进 1 级、拿 1 本这种颜色的书 */
    | (DecisionBase & { kind: "libellasTile"; options: LibellasTileId[]; discipline: Discipline })
    // 免费把自己的一座工坊升成行会，可以不升（城市规划师组成城市时）。
    // schoolVp：DIY 版也可以改成把自己的一座学校降成行会，得这么多分（回应还是 hex，填学校的格子）
    | (DecisionBase & { kind: "upgradeWorkshop"; schoolVp?: number })
    | (DecisionBase & { kind: "chrono" }) // 放一个时间旅行板块（过去与未来扩展）：没有能放的格子时可以跳过
    /**
     * 拆城与重建扩展（创新板块 35 时间旅行）：放一个时间旅行标记到任意一格空的陆地格上。
     * 那格不能有建筑、别人的时间旅行板块或别人的标记；没有能放的格子时可以跳过
     */
    | (DecisionBase & { kind: "travelMark" })
    /**
     * 拆城与重建扩展（创新板块 34 城市建设）：挑一张自己已经拿到的城市板块，领它上面的分数和资源
     * （不拿钥匙、不触发任何建城计分）。options 是自己手上有的那几种
     */
    | (DecisionBase & { kind: "cityTileCopy"; options: CityTileId[]; minus?: number })
    /**
     * 拆城与重建扩展（能力板块 27 回合奖励板块）：把自己手上的回合奖励板块与公共区的一块交换。
     * options 是公共区现在摆着的那几块；换回来那块还给公共区
     */
    | (DecisionBase & { kind: "bonusSwap"; options: BonusTileId[] })
    /**
     * 拆城与重建扩展（书行动 16 桥 + 铲、21 航海等级 + 铲）：两件事先做哪一件自己定。
     * steps 按牌面写的顺序排，回应里写先做第几步（见 rebuildExtra.ts）
     */
    | (DecisionBase & { kind: "order"; steps: OrderStep[] })
    /** 拆城与重建扩展：轨道免费前进（"两件事顺序自选"里的航行那一步，只确认、没有别的选项） */
    | (DecisionBase & { kind: "trackStep"; track: "sailing"; steps: number })
    /** 拆城与重建扩展（书行动 20）：选 3 门各不相同的学科，各前进 levels 级 */
    | (DecisionBase & { kind: "scienceThree"; levels: number })
    | (DecisionBase & { kind: "swapTower" }) // 奥马尔（DIY）建大学时：要不要把自己的一座塔和一座行会对调位置
    /**
     * count 份奖励，每一份从 options 两样里挑一样（可以一部分拿这样、一部分拿那样）。
     * 回应写几份拿第一样（0~count），剩下的拿第二样（奥马尔 pyc pass 时，每座中立建筑 1 分或 1 金币）
     */
    | (DecisionBase & { kind: "split"; count: number; options: [ResourceBundle, ResourceBundle] })
    /** 登记进来的派系自己的决策（extension.ts）。key：是哪一种；data：这次决策带的数据。能选什么由派系列出来 */
    | (DecisionBase & { kind: "faction"; key: string; data?: Json })
    /** 登记进来的宫殿自己的决策（palaceExtension.ts）。key：是哪一种；data：这次决策带的数据。能选什么由宫殿模块列出来 */
    | (DecisionBase & { kind: "palace"; key: string; data?: Json })

/** 宫殿板块 15 的三份奖励：一次带 2 把免费铲子的改造并建造、免费建 2 座桥、2 本任选颜色的书 */
export type RewardPackage = "spades" | "bridges" | "books";

/**
 * 拆城与重建扩展"两件事先做哪一件"里的一步：建一座桥、几把免费铲子（改造并建造）、航行轨前进几级
 */
export type OrderStep = "bridge" | { spade: number } | { sailing: number };

export type DecisionChoice =
    | {
        kind: "customSetup";
        roundScores: RoundScoreId[];
        finalRoundScore: FinalRoundScoreId;
        secondFinalScore?: SecondFinalScoreId | null;
        innovations: InnovationId[];
        competencies: CompetencyId[];
        extraCompetencies?: CompetencyId[];
        bookActions: BookActionId[];
    }
    | { kind: "customBonusTiles"; bonusTiles: BonusTileId[] }
    | { kind: "pickSet"; set: SetupSetId }
    | { kind: "dock"; hex: HexId } // 船扩：码头标记放到自己的哪座临河建筑下面
    | { kind: "shipPlace"; hex: HexId } // 船扩：新拿到的帆船放到码头旁边的哪个河流格
    | { kind: "clearShipMoveX"; source: string } // 船扩 81 版起：4 箱拿掉哪一处「船只移动」上的叉
    | { kind: "swapBuilding"; a: HexId; b: HexId } // 船扩创新板块 30：a 上的要塞和 b 上的工坊对调
    | { kind: "swapBuilding"; skip: true } // 不对调
    /**
     * 开局放置的一次。structure（M7-4）：这次放哪种。"tower" 是奥马尔的中立塔（占掉一次放置）；
     * 建筑是登记的派系摆放单里还没放的一件（比如圣禽族两圈里哪一圈放行会自己挑）。不写就放摆放单里剩下的第一件（官方派系是工坊）。
     * tower：老写法，只给老存档读，等于 structure: "tower"
     */
    | { kind: "initialWorkshop"; hex: HexId; structure?: StructureType; tower?: boolean }
    | { kind: "leech"; accept: boolean }
    | { kind: "tradeBox"; accept: boolean } // 船扩：被贸易的建筑，-1 分换 1 箱要不要
    | { kind: "shipPayBox"; accept: boolean } // 船扩：用船抵掉工坊花费以后，-1 分换 1 交易点（1 箱）要不要
    // flight：飞过去（宫殿板块 9）；tunnel：挖隧道（鼹鼠）。
    // use：这一格只用几把免费铲子（朝家园地形改几步，剩下的留给下一格）；toHome：不建工坊，缺的铲子付工具，直接改成家园地形。
    // 两个都不填：用"剩下的"和"还差几铲"里小的那个数（和以前一样）
    | { kind: "spades"; hex: HexId; build: boolean; flight?: boolean; tunnel?: boolean; use?: number; toHome?: boolean; coinSpades?: number; shipPay?: boolean; double?: boolean; shipPay2?: boolean }
    | { kind: "spades"; skip: true }
    | { kind: "bridge"; a: HexId; b: HexId }
    | { kind: "bridge"; skip: true } // 放弃建桥
    | { kind: "scienceLevels"; discipline: Discipline }
    | { kind: "scienceLevels"; skip: true } // 放弃前进
    | { kind: "scienceKey"; useKey: boolean } // 学科到 7 级时：使用钥匙继续前进 / 不用钥匙不前进
    | { kind: "bookColor"; books: Partial<Record<Discipline, number>> }
    | { kind: "bookPay"; books: Partial<Record<Discipline, number>> } // 船扩：付书时自己挑颜色（09 号牌 2 本任意颜色）
    | { kind: "scienceDrop"; discipline: Discipline } // 船扩：10 号牌，挑哪一门学科降 4 级
    | { kind: "scienceSwap"; a: Discipline; b: Discipline } // 船扩创新板块 28：把 a、b 两门学科的等级对调
    | { kind: "scienceSwap"; skip: true } // 不对调
    | { kind: "draftPick"; item: DraftItem }
    | { kind: "shipSkill"; tile: ShipSkillId } // 船扩：选哪一块船厂技能板块
    | { kind: "competency"; tile: CompetencyId }
    | { kind: "palaceTile"; tile: PalaceTileId }
    | { kind: "cityTile"; tile: CityTileId }
    // flight：飞过去（宫殿板块 9）；tunnel：挖隧道过去（鼹鼠）。只有行动阶段能用，代价和奖励跟改造并建造时一样
    | { kind: "neutralBuilding"; hex: HexId; flight?: boolean; tunnel?: boolean }
    | { kind: "neutralBuilding"; skip: true } // 不放（之后也不能再放）
    | { kind: "placeBuilding"; hex: HexId }
    | { kind: "placeBuilding"; skip: true }
    | { kind: "swapTower"; tower: HexId; guild: HexId } // tower 上的塔和 guild 上的行会对调
    | { kind: "swapTower"; skip: true }
    | { kind: "split"; first: number } // 几份拿第一样，剩下的拿第二样
    /** income：依次是放在第 2、4、6 轮旁边的收入板块（3 种各一块） */
    | { kind: "futuristSetup"; income: FuturistIncomeId[]; profit30: FuturistProfit30; profit40: FuturistProfit40 }
    | { kind: "libellasTile"; tile: LibellasTileId }
    | { kind: "upgradeWorkshop"; hex: HexId }
    | { kind: "upgradeWorkshop"; skip: true }
    | { kind: "chrono"; hex: HexId }
    | { kind: "chrono"; skip: true } // 版图上没有能放的格子（或者没有学者、板块用完了）时才能跳过
    // 拆城与重建扩展 35 时间旅行：标记放到哪一格空的陆地格；一格都放不下才能跳过
    | { kind: "travelMark"; hex: HexId }
    | { kind: "travelMark"; skip: true }
    // 拆城与重建扩展 34 城市建设：领哪一张自己已经拿到的城市板块（只拿分数与资源）
    | { kind: "cityTileCopy"; tile: CityTileId }
    // 拆城与重建扩展：与公共区交换回合奖励板块（挑公共区的那一块）
    | { kind: "bonusSwap"; tile: BonusTileId }
    // 拆城与重建扩展：两件事的顺序，先做 steps[first] 那一步
    | { kind: "order"; first: number }
    // 拆城与重建扩展：轨道前进（"两件事顺序自选"里的航行那一步）
    | { kind: "trackStep" }
    // 拆城与重建扩展书行动 20：3 门各不相同的学科
    | { kind: "scienceThree"; disciplines: [Discipline, Discipline, Discipline] }
    | { kind: "faction"; value: Json } // 登记进来的派系自己的决策：选了派系列出来的哪一项
    | { kind: "palace"; value: Json }; // 登记进来的宫殿自己的决策：选了宫殿模块列出来的哪一项

// ---------- 指令（客户端发给服务器的 move） ----------

/**
 * 解锁能拿掉叉的行动格（过去与未来扩展）：
 *  - power：公共的能量行动格；book：这局翻开的书本行动格
 *  - special：自己的特殊行动八边形，source 和 specialAction 的写法一样（"bonus:…"、"competency:…"、"palace:…"、"innovation:…"、"faction"）
 */
export type ActionSpace =
    | { kind: "power"; id: PowerActionId }
    | { kind: "book"; id: BookActionId }
    | { kind: "special"; source: string };

/** 付书时写清楚每种颜色各付几本 */
export type BookPayment = Partial<Record<Discipline, number>>;

/** 二选一的特殊行动选哪个：spades 改造并建造、sailing 航行轨前进 */
export type SpecialPick = "spades" | "sailing";

/**
 * 船厂兑换（船扩，船厂面板上半部分印的 6 项）：1 ~ 6 对应图上的 6 格。
 * 回合开始时能且只能从这 6 项里选一个做一次，不占用主行动
 */
export type ShipOption = 1 | 2 | 3 | 4 | 5 | 6;

export type Move =
    // 自由行动：自己回合内，主行动前后都能做
    | { t: "convert"; conversion: ConversionId; times: number; color?: Discipline } // 资源转换
    | { t: "sacrificePower"; times: number }    // 爆能
    /**
     * 船厂兑换（船扩）：回合开始时、做主行动之前，从船厂面板上 6 项里选一项做一次（每回合最多 1 次）。
     * 不占用主行动，也不放叉。
     * 第 3 项（4 箱）：81 版起只能拿掉一处「船只移动」上的叉（不再给帆船，指令不写 pick，
     * 接着排 clearShipMoveX 决策挑哪一处）；80 版及更早的存档照旧二选一：pick "ship" 拿 1 艘船
     * （接着排 shipPlace 决策选哪个河格下水），"clearX" 拿掉船厂面板下方"船只移动"上的叉。
     * 别的项不能写 pick
     */
    | { t: "shipExchange"; option: ShipOption; pick?: "ship" | "clearX" }
    /**
     * 开始船厂特殊行动"船只移动"（船扩）：点了面板最下面那条橙色区域就先占掉主行动、盖上叉、进入挪船状态。
     * 之后每一艘船各发一条 shipMove，挪完再 shipMoveEnd
     */
    | { t: "shipMoveStart" }
    /**
     * 船厂特殊行动"船只移动"（船扩，船厂面板最下面那条橙色区域）：挪一艘自己在地图上的帆船。
     * ship 是船编号（0 起）；to 是落到哪一格；power 为真时给这艘船多付 1 点能量、多走 1 格。
     * 占主行动，每个大轮只能做一次（开始挪的时候占掉），但这一次行动里可以把几艘船都挪一遍
     */
    | { t: "shipMove"; ship: number; to: HexId; power?: boolean }
    /** 结束这次船只移动：停在别人建筑上的船换成本人的贸易标记 */
    | { t: "shipMoveEnd" }
    /** 用 1 个解锁拿掉 space 上的叉（过去与未来扩展）。自由行动，只能在主行动之前、每回合最多 1 次 */
    | { t: "unlock"; space: ActionSpace }
    /** 隔着一格河组成城市（宫殿板块 14）。自由行动：自己的回合里，主行动前后都能做 */
    | { t: "riverCity"; river: HexId }
    // 主行动：每回合一个
    /**
     * 改造和建筑。flight：飞过去（宫殿板块 9，付 1 学者、得 5 分）；tunnel：挖隧道越过一格（鼹鼠，付 1 工具、得分）。
     * 两个都不用可以不写，不能同时用
     */
    | { t: "terraformAndBuild"; hex: HexId; spades: number; build: boolean; flight?: boolean; tunnel?: boolean; coinSpades?: number; shipPay?: boolean; double?: boolean; shipPay2?: boolean }
    | { t: "upgrade"; hex: HexId; to: "guild" | "school" | "palace" | "university" | "shipyard"; second?: "guild" | "school" | "palace" }    // 升级建筑（船扩：行会升船厂；双筑人 second：同一格两座一起升）
    | { t: "advanceTrack"; track: "sailing" | "terraforming" }  // 升级航行/改造轨
    | { t: "sendScholar"; discipline: Discipline; space: number | "return" }    // 学者爬轨
    /** 研发创新：tile 是展示区上的哪一块；books 写清楚每种颜色付几本（规划板那一格要加的书也算在里面） */
    | { t: "developInnovation"; tile: InnovationId; books: BookPayment }
    /**
     * 能量行动。occupied：魔术师、机械人（DIY）的派系特殊行动，做一个这轮已经有人做过的能量行动；平常不写。
     * pay："coins" 是改用金币付，付的金币数和要花的能量数一样（派系数值表的 powerActionCoins，通灵者 pyc）；不写就是付能量
     */
    | { t: "powerAction"; id: PowerActionId; occupied?: boolean; pay?: "coins" }
    /** freeGuild（免费把工坊升成行会）要用 hex 说明升哪一个；别的书本行动不填 hex */
    /** 书本行动。occupied：机械人（DIY）的派系特殊行动，做一个这轮已经有人做过的书本行动；平常不写 */
    | { t: "bookAction"; id: BookActionId; books: BookPayment; hex?: HexId; occupied?: boolean }
    /** source：特殊行动从哪来。回合奖励板块上的写成 "bonus:板块编号"（比如 "bonus:spadeAction"），能力板块上的写成 "competency:板块编号"，宫殿板块上的写成 "palace:板块编号"，创新板块上的写成 "innovation:板块编号"，派系板上的写成 "faction" */
    /** 宫殿板块 3、4 的特殊行动要用 hex 说明对哪座建筑做；别的特殊行动不填 hex */
    /** pick：特殊行动是二选一的（宫殿板块 2 的 DIY 版：2 把免费铲子或者航行轨前进 1 格）时选哪个；别的特殊行动不填 */
    /**
     * round：派系特殊行动"立刻拿学科奖励"（圣者 pyc）在第 6 轮做时，拿第几轮（1~5）的那一份；别的时候不写
     */
    | { t: "specialAction"; source: string; hex?: HexId; pick?: SpecialPick; round?: number }
    /** 把一个手上的中立附楼放到自己的一座建筑上（这座建筑还没有附楼） */
    | { t: "placeAnnex"; hex: HexId }
    /** 鼹鼠：付 1 工具，在 a 和 b 之间建一座桥（可以跨过陆地格） */
    | { t: "toolBridge"; a: HexId; b: HexId }
    | { t: "pass"; bonusTile: BonusTileId | null } // 过轮，第 6 轮传 null
    /** 登记进来的派系自己的行动（extension.ts）：action 是哪一个，args 是选的参数。是不是主行动由派系说了算 */
    | { t: "factionAction"; action: string; args?: Json }
    /** 登记进来的宫殿自己的行动（palaceExtension.ts）：action 是哪一个，args 是选的参数。是不是主行动由宫殿模块说了算 */
    | { t: "palaceAction"; action: string; args?: Json }
    // 回合控制与决策
    | { t: "endTurn" }
    | { t: "decide"; id: string; choice: DecisionChoice };

// ---------- 事件（服务器随快照下发，用于日志和动画） ----------

export type GameEvent =
    | { type: "customSetupApplied"; seat: Seat }    // 房主完成了自主开局设置
    | { type: "customBonusTilesApplied"; seat: Seat; bonusTiles: BonusTileId[] }    // 房主在轮抽完成后自主设置了剩余回合奖励板块
    | { type: "phase"; round: number; phase: Phase }    // 阶段切换
    | { type: "turn"; seat: Seat }  // 轮到某人
    | { type: "resources"; seat: Seat; delta: ResourceBundle; reason: string }  // 资源变化
    | { type: "terraformed"; seat: Seat; hex: HexId; from: Terrain; to: Terrain; spades?: number }   // 改造地形（spades 仅在减铲等导致实际用铲数不等于地形距离时写入）
    | { type: "built"; seat: Seat; hex: HexId; structure: StructureType }   // 建造
    | { type: "upgraded"; seat: Seat; hex: HexId; from: BuildingType; to: BuildingType }    // 建筑升级
    | { type: "bridgeBuilt"; seat: Seat; a: HexId; b: HexId }   // 建桥
    | { type: "leech"; seat: Seat; from: Seat; power: number; vpCost: number; accepted: boolean }   // 吸能结果
    | { type: "science"; seat: Seat; discipline: Discipline; from: number; to: number } // 学科前进
    | { type: "scienceKeySkipped"; seat: Seat; discipline: Discipline } // 学科到 7 级且可继续前进时，选择不用钥匙不前进
    | { type: "cityFounded"; seat: Seat; cityId: number; hexes: HexId[]; river?: HexId }   // 组成城市（river：隔着这格河，宫殿板块 14）
    | { type: "track"; seat: Seat; track: "sailing" | "terraforming"; from: number; to: number }   // 航行轨、改造轨前进
    | { type: "scholarSent"; seat: Seat; discipline: Discipline; space: number | "return" }   // 派学者
    | { type: "tileTaken"; seat: Seat; tile: string; kind: "palace" | "innovation" | "competency" | "city" | "bonus" | "libellas" }  // 拿了板块（libellas：蜻蜓人的专属能力板块）
    | { type: "passed"; seat: Seat; bonusTile: BonusTileId | null } // 结束本轮
    | { type: "annexPlaced"; seat: Seat; hex: HexId }  // 放了附楼
    | { type: "towerSwapped"; seat: Seat; tower: HexId; guild: HexId }  // 奥马尔（DIY）：tower 格上的塔和 guild 格上的行会对调了
    | { type: "downgraded"; seat: Seat; hex: HexId; from: BuildingType; to: BuildingType }  // 建筑降级（宫殿板块 3：学校变回行会）
    | { type: "areaTileRevealed"; area: number }  // 双人局第 6 轮开始时翻开区域计分板块
    | { type: "unlockUsed"; seat: Seat; space: ActionSpace }  // 用解锁拿掉了一个行动格上的叉（过去与未来扩展）
    | { type: "futuristSetup"; seat: Seat; income: FuturistIncomeId[]; profit30: FuturistProfit30; profit40: FuturistProfit40 }  // 未来人摆好了板块
    | { type: "futuristProfit"; seat: Seat; vp: 30 | 40; side: FuturistProfit30 | FuturistProfit40 }
    /** 建筑能量值合计第一次到达或越过 value（派系的 milestone 每几点的倍数），拿派系的奖励（猫人族、蜥蜴、城市规划师 pyc） */
    | { type: "milestone"; seat: Seat; value: number }  // 未来人第一次到达或越过 30 / 40 分，拿利润板块
    | { type: "chronoPlaced"; seat: Seat; hex: HexId }  // 放了时间旅行板块（从供应区拿 1 个学者放在上面）
    | { type: "chronoResolved"; seat: Seat; hex: HexId }  // 在自己的时间旅行板块上建了建筑：板块拿走，学者回到手上
    | { type: "travelMarkPlaced"; seat: Seat; hex: HexId }  // 拆城扩：时间旅行标记放到哪一格
    | { type: "travelMarkResolved"; seat: Seat; hex: HexId }  // 拆城扩：在标记那一格建了工坊，标记拿走
    | { type: "shipMoved"; seat: Seat; ship: number; from: HexId; to: HexId }  // 船扩：挪了一艘帆船
    | { type: "shipTraded"; seat: Seat; hex: HexId }  // 船扩：船停在别人的建筑上，换成了本人的贸易标记
    /**
     * 船扩：帆船回到供应堆。两种来路：
     *  - 跟 shipTraded 一起来的：这次贸易把那艘船换成了贸易标记
     *  - forBuild 为真：这次是"殖民"——用与工坊所在格紧邻的河流格上的 1 艘船，代替付 1 工具 2 金币
     */
    | { type: "shipReturned"; seat: Seat; ship: number; forBuild?: true }
    /**
     * 船扩：船换成贸易标记时，船的主人按被贸易建筑的类型拿箱子与分
     * （工坊、行会、灯塔、学院 2 箱 1 分；船厂、要塞、大学、纪念碑 3 箱 2 分）
     */
    | { type: "tradeBonus"; seat: Seat; hex: HexId; structure: StructureType; boxes: number; vp: number }
    /** 船扩：被贸易的建筑所有者回应了"-1 分换 1 箱" */
    | { type: "tradeBox"; seat: Seat; hex: HexId; accepted: boolean }
    /** 船扩：用船抵掉工坊花费的人回应了"-1 分换 1 交易点（1 箱）" */
    | { type: "shipPayBox"; seat: Seat; hex: HexId; accepted: boolean }
    | { type: "shipPlaced"; seat: Seat; ship: number; hex: HexId }  // 船扩：新拿到的帆船下水，放到码头的哪个河格
    | { type: "dockPlaced"; seat: Seat; hex: HexId }  // 船扩：码头标记放到自己这座临河建筑下面了
    /**
     * 船扩：用了船厂技能板块。once 有值：船厂建好的那一瞬间发的"1x"奖励；
     * 没有 once：做了牌上的特殊行动（付费用、拿帆船）
     */
    | { type: "shipSkillUsed"; seat: Seat; skill: ShipSkillId; once?: boolean }
    /**
     * 船扩：10 号牌把一门学科降了 4 级。keyBack：这次降级让学科回到 7 级及以下，
     * 当初越过 7 级用掉的那把钥匙还回来了
     */
    | { type: "scienceDropped"; seat: Seat; discipline: Discipline; from: number; to: number; keyBack: boolean }
    /** 船扩创新板块 28 科学交流：把 a、b 两门学科的等级对调（aLevel / bLevel 是对调后的值） */
    | { type: "scienceSwapped"; seat: Seat; a: Discipline; b: Discipline; aLevel: number; bLevel: number }
    /** 船扩创新板块 30 迁都：两格上的建筑（要塞、工坊）对调了位置 */
    | { type: "buildingSwapped"; seat: Seat; a: HexId; b: HexId }
    | { type: "faction"; seat: Seat; text: string }  // 登记进来的派系写进日志的一句话
    | { type: "palace"; seat: Seat; text: string }  // 登记进来的宫殿写进日志的一句话
    | { type: "gameEnded"; scores: FinalScore[] };  // 游戏结束

// ---------- 违规原因（服务器 ctx.reject 的 reason） ----------

export type RuleError =
    | "game-over"   // 游戏已经结束	
    | "wrong-phase" // 阶段不对，现在不能做这个
    | "not-your-turn"   // 不是你的回合
    | "not-your-decision"   // 这不是你的决定
    | "decision-pending"    // 有决策没处理完
    | "main-action-done"    // 本回合已经做过主行动了
    | "main-action-missing" // 还没做主行动，不能结束回合	
    | "insufficient-resources"  // 资源不够
    | "insufficient-power"  // 能量不够
    | "not-in-reach"    // 目标格离你的建筑太远
    | "not-home-terrain"    // 只能在家园地形上建造
    | "hex-occupied"    // 这里已经有建筑了
    | "no-own-building" // 这里没有你的建筑
    | "cannot-upgrade"  // 这个建筑不能这样升级
    | "limit-reached"   // 已经达到上限
    | "action-taken"    // 这个行动本轮已经被用过了
    | "tile-unavailable"    // 这个板块已经没有了
    | "space-occupied"  // 这个学者格已经有人了
    | "nothing-to-undo" // 没有能撤销的步（只能撤销自己这一回合里走的）
    | "must-terraform"  // 本回合兑换了"5 箱换 1 铲 + 1 书"：主行动只能做"改造并建造"
    | "not-implemented" // 这一项还没做进引擎（船扩里先占位的按钮）
    | "no-shipyard"     // 船扩：牌上的特殊行动要先建好船厂
    | "no-ship-skill"   // 船扩：还没挑船厂技能板块
    | "invalid-choice"  // 选择无效	
    | "bad-move";   // 操作格式不对
