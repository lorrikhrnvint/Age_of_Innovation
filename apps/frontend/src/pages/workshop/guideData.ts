// “写法说明”里的查表、模板，和“让 AI 帮你写”的那段提示词（12-16）。给第一次写能力文件的人用。
// 这里只有数据和文字，不画页面：页面在 guide/ 里，提示词也是照这里的表拼出来的，两边不会说得不一样。
// 表里的名字（事件、玩家身上的数、引擎的函数、能改的数）都是照引擎的类型写的：写错了、引擎加了新的，这里编不过。
import type * as Engine from "@aoi/engine/aoi";
import type { Decision, GameEvent, GameState, Modifiers, PlayerState, StructureType } from "@aoi/engine/aoi";
import { ABILITY_CATEGORIES, ABILITY_SOURCE_MAX, BUNDLE_KEYS, type BundleKey, type Kit } from "@aoi/community";

// ---------- 模板 ----------

/** 模板文件的文字：packages/community/templates/ 里的 .js 原样当文字收进来（它们过的是和上传的文件一样的检查，test/abilityTemplates.test.ts） */
const RAW = import.meta.glob("../../../../../packages/community/templates/*.js", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
/** 模板开头的三行：// 模板：… // 我想做：… // 会用到：… */
const HEAD = /^\/\/ 模板：(.+)\n\/\/ 我想做：(.+)\n\/\/ 会用到：(.+)\n/;

export interface Template {
    /** 文件里写的名字（也是文件名） */
    key: string;
    /** 是哪一种模板（“改一个数”） */
    title: string;
    /** 什么时候用它 */
    want: string;
    /** 会用到哪几样 */
    uses: string;
    code: string;
}

/** 新手照这个顺序看：从最简单的到要写得多的 */
const ORDER = ["guildDiscount", "schoolVp", "poorRelief", "roundGift", "powerToTool", "guildChoice", "upgradeCounter", "perBuildingIncome"];

export const TEMPLATES: Template[] = Object.entries(RAW)
    .flatMap(([path, code]): Template[] => {
        const head = HEAD.exec(code);
        return head === null ? [] : [{ key: path.slice(path.lastIndexOf("/") + 1, -3), title: head[1], want: head[2], uses: head[3], code }];
    })
    .sort((a, b) => (ORDER.indexOf(a.key) + 1 || 99) - (ORDER.indexOf(b.key) + 1 || 99) || a.key.localeCompare(b.key));

/** 给东西、付东西（工具箱第 2 版的 kit.give、kit.pay）：怎么写、返回什么 */
export const GIVE_PAY_DOCS: Record<Extract<keyof Kit, "give" | "pay">, { call: string; what: string }> = {
    give: {
        call: "kit.give(state, seat, { coins: 2, vp: 1 }, 编号)",
        what: "给这位玩家一份资源。返回 { state, events }，可以直接 return。books 写数字，是任选颜色的书（会让玩家选颜色）。编号写成 `brick-${state.version}-你的名字`",
    },
    pay: {
        call: "kit.pay(state, seat, { coins: 3 })",
        what: "让这位玩家付一份资源。付不起返回 null（所以也用它来问“付不付得起”）；付得起返回 { state, events }：付完以后的局面，和日志里“付了什么”的那一条。"
            + "接着做别的要从它的 state 接着改，最后把它的 events 带上。付书要写明颜色：{ books: { law: 1 } }",
    },
};

// ---------- 查表 ----------

/** 一份资源里能写的几样 */
export const RESOURCE_DOCS: Record<BundleKey, string> = {
    coins: "金币", tools: "工具", scholars: "学者（从自己的供应区拿，拿光了就拿不到）", power: "能量（照能量碗的规矩流动）",
    books: "书（写数字是任选颜色，玩家自己挑）", vp: "分", unlocks: "解锁（过去与未来扩展）", chronos: "时间旅行标记（过去与未来扩展）",
};

export const STRUCTURE_DOCS: Record<StructureType, string> = {
    workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿", tower: "塔", monument: "纪念碑", shipyard: "船厂",
};

/** 引擎让派系改的数：是什么；base（引擎算出来的）长什么样、ctx 里有什么 */
export const MODIFY_DOCS: Record<keyof Modifiers, { what: string; shape: string }> = {
    structurePower: { what: "一座建筑的能量值（组城、吸能时算的）", shape: "base 是数字；ctx.structure 是那座建筑（ctx.structure.type 种类）" },
    cityMinBuildings: { what: "组成城市最少要几座建筑", shape: "base 是数字（平常 4）" },
    cityBridgePower: { what: "组城时，连着这组建筑的每座桥算几点能量值", shape: "base 是数字（平常 0）" },
    cityBridgeCount: { what: "组城时，连着这组建筑的每座桥算几座建筑", shape: "base 是数字（平常 0）" },
    sailingValue: { what: "航行值（够不够得着、终局连片）", shape: "base 是数字；ctx.player 是这位玩家" },
    canUpgrade: { what: "能不能把一种建筑升级成另一种", shape: "base 是 true / false；ctx.from 原来是什么、ctx.to 升成什么、ctx.hex 哪一格" },
    upgradeCost: { what: "升级一座建筑的费用", shape: "base 是一份资源，比如 { tools: 2, coins: 6 }；ctx.to 升成什么、ctx.hex 哪一格" },
    trackCost: { what: "升航行轨、改造轨的费用", shape: "base 是一份资源；ctx.track 是 \"sailing\"（航行轨）或 \"terraforming\"（改造轨）" },
    scholarLevels: { what: "派一个学者，那门学科前进几级", shape: "base 是数字；ctx.discipline 哪门学科" },
    powerActionCost: { what: "能量行动花多少能量、得几分", shape: "base 是 { power, vp }；ctx.id 是哪个能量行动" },
    innovationCost: { what: "研发创新板块的费用", shape: "base 是 { books, coins }；ctx.space 是哪一格" },
    buildSpadeDiscount: { what: "铲并建造工坊时要几把铲子，减免几把", shape: "base 是数字（已经减过宫殿板块那一层）；ctx.hex 哪一格、ctx.build 是不是要建工坊" },
    leechDisabled: { what: "是否禁用常规建筑/升级吸能", shape: "base 是 { give: false, receive: false }；give 为 true 不给别人吸能，receive 为 true 自己不吸能" },
    lockedHexes: { what: "当前被领域/能力封锁的格子列表（禁止改造、新建建筑与放附楼，不影响升级与建桥）", shape: "base 是格子编号数组 HexId[]；ctx.state、ctx.player" },
    scienceBonusLevels: { what: "轮末科学奖励时，回合计分板块指定的那门学科的等级加几级（可以是负数，等级不会算成负的）", shape: "base 是数字（派系记录与能力板块加过的）；ctx.discipline 哪门学科、ctx.round 第几轮" },
    cityTileOnCity: { what: "组成一座城市时给不给城市奖励片", shape: "base 是 true / false；ctx.cityId 是第几座城市（宫殿板块 11 那种直接给的写 -1）" },
    canBuild: { what: "这一格能不能建这种建筑（只看建，升级和开局摆放不管）", shape: "base 是 true / false；ctx.hex 哪一格、ctx.type 建的是什么（平常就是 workshop）" },
    toolSpades: { what: "能不能用工具换铲子（金币买铲子那条路不看这个）", shape: "base 是 true / false；ctx.player 是这位玩家" },
    extraBonusTiles: { what: "除主回合奖励板块外额外生效的回合奖励板块列表（收入、特殊行动、航行、计分都生效）", shape: "base 是 BonusTileId[]；ctx.player 是这位玩家" },
    extraPalaceTiles: { what: "除主宫殿板块外额外生效的宫殿板块列表（建出宫殿后收入、一次性奖励、特殊行动、计分都生效）", shape: "base 是 PalaceTileId[]；ctx.player 是这位玩家" },
    virtualBridges: { what: "问相邻、可达与组城时额外加入的虚拟桥（不算木桥数与桥收入）", shape: "base 是 Bridge[]；ctx.state、ctx.seat、ctx.geo" },
    virtualCityHexes: { what: "算城市时临时补进的虚拟建筑格视图（不写回 state.hexes）", shape: "base 是 Record<HexId, HexState>；ctx.state、ctx.seat、ctx.cities" },
    extraBuildings: { what: "建筑守恒检查时额外计入的该类型建筑数量（如暂存在 player.ext 中的建筑）", shape: "base 是数字；ctx.state、ctx.player、ctx.type" },
    extraScholars: { what: "学者守恒检查时额外计入的学者数量（如暂存在 player.ext 中的学者）", shape: "base 是数字；ctx.state、ctx.player" },
    reachOrigins: { what: "可达范围从哪些格子算起，额外再加几格（如机械师河流格上的塔）", shape: "base 是格子编号数组 HexId[]；ctx.state、ctx.player、ctx.geo" },
    bridgeAnchors: { what: "建桥时桥的一头还可以是哪些格子，额外再加几格（只对可以跨过陆地格的陆桥，付工具建桥不算）", shape: "base 是格子编号数组 HexId[]；ctx.state、ctx.player、ctx.geo、ctx.overLand 是不是陆桥、ctx.tool 是不是付工具建桥" },
    powerAvailable: { what: "碗 III 里的能量现在能当几点用（默认就是碗 III 的指示物数）", shape: "base 是默认的点数；ctx.player 是这位玩家" },
    powerSpend: { what: "付 n 点能量：返回付完以后的玩家，付不起返回 null（默认从碗 III 花、花掉的回碗 I）", shape: "base 是引擎照常规规矩算的付费结果（PlayerState 或 null）；ctx.player、ctx.amount 要付几点" },
    powerSacrifice: { what: "牺牲能量 times 次：返回牺牲以后的玩家，牺牲不起返回 null（默认每次碗 II 里 1 个移出游戏、1 个进碗 III）", shape: "base 是引擎照常规规矩算的结果；ctx.player、ctx.times 牺牲几次" },
    powerGained: { what: "获得若干点能量之后改自己身上的记录（特殊指示物优先移动这类规则）", shape: "base 是已经照能量碗流过以后的玩家；ctx.player、ctx.amount 获得了几点" },
};

/** 一步里会发生的事：每一种带什么。fields 照事件的类型一个不落（少写、写错名字编不过） */
type EventDocs = {
    [T in GameEvent["type"]]: {
        what: string;
        /** 写能力时最常用的几种，排在前面 */
        common?: true;
        fields: { [K in Exclude<keyof Extract<GameEvent, { type: T }>, "type">]: string };
    };
};
const WHO = "谁（座位号）";
const HEX = "哪一格";
export const EVENT_DOCS: EventDocs = {
    customSetupApplied: { what: "房主完成了自主开局设置（回合计分板、创新板块、能力板块、书本行动）", fields: { seat: WHO } },
    customBonusTilesApplied: { what: "房主在轮抽完成后自主设置了摆放到场上的剩余回合奖励板块", fields: { seat: WHO, bonusTiles: "摆放到场上的回合奖励板块编号列表" } },
    built: { what: "建了一座建筑（开局摆放的也算，见表下面的说明）", common: true, fields: { seat: WHO, hex: HEX, structure: "建筑的种类", second: "这一格的第二座（小人族再盖的那座工坊）" } },
    upgraded: { what: "升级了一座建筑", common: true, fields: { seat: WHO, hex: HEX, from: "原来是什么", to: "升成了什么" } },
    terraformed: { what: "改造了一格地形（用几把铲子就有几次）", common: true, fields: { seat: WHO, hex: HEX, from: "原来的地形", to: "改成的地形", spades: "实际消耗了多少把铲子（缺省按 1 计；如边D宫殿省铲为 0）" } },
    cityFounded: { what: "组成了一座城市", common: true, fields: { seat: WHO, cityId: "第几座城市", hexes: "城里的格子", river: "隔着哪格河组的（宫殿板块 14 才有）" } },
    science: { what: "一门学科的等级变了（前进、下降都是它，看 from 和 to 谁大）", common: true, fields: { seat: WHO, discipline: "哪门学科", from: "原来几级", to: "现在几级" } },
    scienceDropped: { what: "船扩：船厂技能板块 10 号，把一门学科降 4 级（降到 7 级以下返还 1 把钥匙）", fields: { seat: WHO, discipline: "哪门学科", from: "原来几级", to: "现在几级", keyBack: "钥匙有没有还回来" } },
    scienceSwapped: { what: "船扩创新板块 28 科学交流：把两门学科（都不到 12 级）的等级对调", fields: { seat: WHO, a: "第一门学科", b: "第二门学科", aLevel: "第一门现在几级", bLevel: "第二门现在几级" } },
    scienceKeySkipped: { what: "学科到 7 级可继续前进时，玩家选择不用城市钥匙、停在 7 级", fields: { seat: WHO, discipline: "哪门学科" } },
    buildingSwapped: { what: "船扩创新板块 30 迁都：把自己的一座要塞和一座工坊换了位置", fields: { seat: WHO, a: "原来要塞在哪一格", b: "原来工坊在哪一格" } },
    shipMoved: { what: "船扩：挪了一艘帆船（船只移动特殊行动）", fields: { seat: WHO, ship: "第几艘船（0 起）", from: "从哪一格", to: "挪到哪一格" } },
    shipTraded: { what: "船扩：帆船停在别人的建筑上，换成了本人的贸易标记", fields: { seat: WHO, hex: "哪一格" } },
    shipReturned: { what: "船扩：帆船回到供应堆（换成了贸易标记，或者是殖民——退一艘紧邻的船抵掉工坊的 1 工具 2 金币）", fields: { seat: WHO, ship: "第几艘船（0 起）", forBuild: "有这一项就是殖民（退船建工坊），没有就是换成贸易标记" } },
    dockPlaced: { what: "船扩：码头标记放到了自己的一座临河建筑下面", fields: { seat: WHO, hex: "放在哪一格建筑下" } },
    shipSkillUsed: { what: "船扩：船厂技能板块的特殊行动（once 没有时），或者船厂建好那一下发牌上“1x”的一次性奖励（once: true）", fields: { seat: WHO, skill: "哪一块牌（01 ~ 10）", once: "是不是一次性那一下" } },
    shipPlaced: { what: "船扩：一艘新拿到的帆船下水，放到码头旁边的河流格", fields: { seat: WHO, ship: "第几艘船（0 起）", hex: "放进哪一格河" } },
    tradeBonus: { what: "船扩：船换成贸易标记时，船的主人按被贸易建筑的类型拿箱子与分（工坊、行会、灯塔、学院 2 箱 1 分；船厂、要塞、大学、纪念碑 3 箱 2 分）", fields: { seat: WHO, hex: "被贸易的是哪一格", structure: "那座建筑是什么", boxes: "拿了几个箱子", vp: "拿了几分" } },
    tradeBox: { what: "船扩：被贸易的建筑所有者回应了\"-1 分换 1 箱\"", fields: { seat: WHO, hex: "哪一格建筑的贸易", accepted: "要不要这个箱子" } },
    shipPayBox: { what: "船扩：用一艘帆船抵掉工坊花费以后，回应\"-1 分换 1 个箱子（交易点）\"", fields: { seat: WHO, hex: "建工坊的那一格", accepted: "要不要失 1 分换这个箱子" } },
    scholarSent: { what: "派了一个学者到学科板上", common: true, fields: { seat: WHO, discipline: "哪门学科", space: "放在第几格；\"return\" 是退回供应区的那一种" } },
    track: { what: "航行轨、改造轨前进了", common: true, fields: { seat: WHO, track: "\"sailing\" 航行轨 / \"terraforming\" 改造轨", from: "原来几级", to: "现在几级" } },
    bridgeBuilt: { what: "建了一座桥", common: true, fields: { seat: WHO, a: "桥的一头", b: "桥的另一头" } },
    tileTaken: { what: "拿了一块板块", common: true, fields: { seat: WHO, tile: "哪一块", kind: "哪一类：\"competency\" 能力板块、\"innovation\" 创新板块、\"palace\" 宫殿板块、\"city\" 城市板块、\"bonus\" 回合奖励板块" } },
    leech: { what: "吸能有了结果", common: true, fields: { seat: "谁吸", from: "从谁的建造、升级吸的", power: "几点能量", vpCost: "付了几分", accepted: "true 是吸了，false 是没要" } },
    passed: { what: "有人 pass 了（这一轮不再行动）", common: true, fields: { seat: WHO, bonusTile: "拿走了哪块回合奖励板块" } },
    resources: { what: "资源变了（得到是正数，付出是负数）", common: true, fields: { seat: WHO, delta: "变了多少，一份资源", reason: "为什么：\"faction\" 是派系能力给的" } },
    annexPlaced: { what: "放了一个附楼", fields: { seat: WHO, hex: HEX } },
    downgraded: { what: "建筑降级了（宫殿板块 3：学校变回行会）", fields: { seat: WHO, hex: HEX, from: "原来是什么", to: "降成了什么" } },
    milestone: { what: "建筑能量值合计到了派系写的倍数", fields: { seat: WHO, value: "到了多少" } },
    phase: { what: "换阶段了", fields: { round: "第几轮", phase: "哪个阶段：\"income\" 收入、\"actions\" 行动、\"scienceBonus\" 轮末学科奖励、\"ended\" 结束" } },
    turn: { what: "轮到某人了", fields: { seat: WHO } },
    faction: { what: "派系能力写进日志的一句话（你自己也可以发这种事）", fields: { seat: WHO, text: "那句话" } },
    palace: { what: "宫殿能力写进日志的一句话", fields: { seat: WHO, text: "那句话" } },
    towerSwapped: { what: "奥马尔（DIY）把塔和行会对调了", fields: { seat: WHO, tower: "塔在哪一格", guild: "行会在哪一格" } },
    unlockUsed: { what: "用了一个解锁（过去与未来扩展）", fields: { seat: WHO, space: "解开了哪个行动格" } },
    chronoPlaced: { what: "放了时间旅行板块（过去与未来扩展）", fields: { seat: WHO, hex: HEX } },
    chronoResolved: { what: "在自己的时间旅行板块上建了建筑", fields: { seat: WHO, hex: HEX } },
    travelMarkPlaced: { what: "放了时间旅行标记（拆城与重建扩展）", fields: { seat: WHO, hex: HEX } },
    travelMarkResolved: { what: "在时间旅行标记那格建了工坊，拿奖励", fields: { seat: WHO, hex: HEX } },
    futuristSetup: { what: "未来人摆好了板块", fields: { seat: WHO, income: "收入板块", profit30: "30 分的利润板块", profit40: "40 分的利润板块" } },
    futuristProfit: { what: "未来人到了 30 / 40 分，拿利润板块", fields: { seat: WHO, vp: "30 还是 40", side: "哪一面" } },
    areaTileRevealed: { what: "双人局第 6 轮翻开了区域计分板块", fields: { area: "哪一块" } },
    gameEnded: { what: "游戏结束了", fields: { scores: "每个人的终局分数" } },
};

/** 玩家身上的数（state.players[seat]）：挑写能力时用得着的 */
export const PLAYER_DOCS: Partial<Record<keyof PlayerState, string>> = {
    coins: "金币", tools: "工具", vp: "分数", scholars: "手上的学者", scholarsInSupply: "供应区里还没拿到的学者",
    power: "能量碗，三个数：[第 I 区, 第 II 区, 第 III 区]。能花的是第 III 区：player.power[2]",
    books: "书，按颜色：{ banking: 1, law: 0, engineering: 2, medicine: 0 }",
    science: "四门学科各几级（0~12）：player.science.banking",
    sailing: "航行轨几级", terraforming: "改造轨几级", keys: "有几把城市钥匙（组了几座城）", bridges: "还剩几座桥没建",
    buildingsLeft: "规划板上还没建出去的建筑各几座：player.buildingsLeft.guild",
    annexes: "手上还没放出去的附楼", competencies: "拿了的能力板块", innovations: "研发了的创新板块", cityTiles: "拿了的城市板块",
    palaceTile: "宫殿板块（宫殿建好了才生效）", bonusTile: "手上的回合奖励板块", homeTerrain: "家园地形", passed: "这一轮 pass 了没有",
    seat: "座位号", faction: "派系的编号",
};

/** 局面（state）里用得着的几样 */
export const STATE_DOCS: Partial<Record<keyof GameState, string>> = {
    players: "所有玩家，按座位号：state.players[seat] 是有这项能力的人",
    round: "第几轮（1~6；开局摆放时是 0）",
    phase: "现在是哪个阶段：\"setup\" 开局、\"income\" 收入、\"actions\" 行动、\"scienceBonus\" 轮末学科奖励、\"ended\" 结束",
    hexes: "地图上的陆地格：state.hexes[格子].terrain 是地形，.structure 是上面的建筑（没有是 null；有的话 .owner 是谁的、.type 种类、.neutral 是不是中立的）",
    pending: "等着回应的决定，排在前面的先回应。排自己的决定就是往这里面放",
    turn: "现在是谁的回合：state.turn.seat（不在行动阶段时是 null）",
    turnOrder: "这一轮的行动顺序（座位号）",
    bridges: "版图上所有的桥：{ owner, a, b }",
    cities: "版图上所有的城市：{ id, owner, hexes }",
    version: "每走一步加 1。给决定、给东西起编号时用它：`brick-${state.version}-你的名字`",
};

/** 引擎的函数和常数（kit.engine.名字）：挑写能力时用得着的 */
export const ENGINE_DOCS: Partial<Record<keyof typeof Engine, { call: string; what: string }>> = {
    structuresOf: { call: "structuresOf(state, seat)", what: "这位玩家所有建筑所在的格子（中立建筑也算）" },
    structuresOn: { call: "structuresOn(hexState)", what: "这一格上的全部建筑（含一格两座与外派工坊）；数建筑或找邻居时优先用它" },
    structurePower: { call: "structurePower(建筑, state)", what: "一座建筑的能量值（含附楼 +1 与派系修正）" },
    occupiedError: { call: "occupiedError(state, seat, hex)", what: "这一格能不能落建筑/时间旅行板块（检查已有建筑、别人时间旅行板块、领域封锁；通过返回 null）" },
    canBuildHere: { call: "canBuildHere(state, player, hex, type)", what: "按派系 canBuild 修正检查这一格能不能建指定类型建筑（例如地质学家地形环限制）" },
    canSingleUpgradeHex: { call: "canSingleUpgradeHex(hexState)", what: "这一格的主建筑能不能按单座升级/降级（排除拆城两座和外派工坊，兼容带外派工坊的单主建筑）" },
    isHexLocked: { call: "isHexLocked(state, hex)", what: "这一格当前是否被领域/能力封锁（封锁格禁止改造、新建建筑、放时间旅行板块和放附楼）" },
    toolSpadesAllowed: { call: "toolSpadesAllowed(state, player)", what: "这位玩家能不能用工具买铲子（地质学家为 false）" },
    isInReach: { call: "isInReach(state, seat, hex)", what: "这一格是否在航行/桥/时间旅行板块可达范围内（含虚拟桥）" },
    shipReachSet: { call: "shipReachSet(state, seat)", what: "船扩中通过己方帆船额外可达的陆地格集合" },
    bridgesFor: { call: "bridgesFor(state, seat, geo)", what: "这位玩家用于连通、可达与组城的桥列表（真桥 + 派系 virtualBridges 虚拟桥）" },
    virtualCityView: { call: "virtualCityView(state, seat)", what: "算城市时的临时 hexes 视图（含派系 virtualCityHexes 虚拟建筑格）" },
    isAdjacent: { call: "isAdjacent(geometryOf(state), bridgesFor(state, seat, geo), 格子甲, 格子乙)", what: "两格是不是直接相邻（挨着，或者有桥/虚拟桥连着）" },
    geometryOf: { call: "geometryOf(state)", what: "这张地图的几何形状（邻居、河流、边缘等判断都传它）" },
    isRiverside: { call: "isRiverside(geo, hex)", what: "这一陆地格是否临河（至少与 1 格河相邻）" },
    isEdgeHex: { call: "isEdgeHex(geo, hex)", what: "这一陆地格是否在版图最外圈边缘" },
    isRiverHex: { call: "isRiverHex(state, hex)", what: "这一格是不是河流格" },
    riverHexes: { call: "riverHexes(state)", what: "版图上所有河流格的编号（已排序）" },
    advanceScience: { call: "advanceScience(state, seat, 学科, 几级)", what: "一门学科直接前进几级（自动处理能量格与 7 级钥匙决策）。返回 { state, events }" },
    advanceTrackFree: { call: "advanceTrackFree(state, seat, \"sailing\", 几格, 编号)", what: "航行轨（\"terraforming\" 是改造轨）免费前进，那一格印的奖励照拿。返回 { state, events }" },
    upgradeWorkshopOptions: { call: "upgradeWorkshopOptions(state, seat)", what: "现在能免费升成行会的工坊在哪几格（已走 canSingleUpgradeHex 与 canUpgrade 检查）" },
    competencyOptions: { call: "competencyOptions(state, seat)", what: "现在能拿的能力板块列表（排除已拥有和被盖住的）" },
    chronoDecision: { call: "chronoDecision(id, seat)", what: "构造标准时间旅行板块决策（需扣个人供应区学者、占格阻挡对手、终局 -5 分）" },
    updateCities: { call: "updateCities(state, seat)", what: "你的代码自己往版图上放了建筑、建了桥以后调一下，整理城市。返回 { state, events }" },
    palaceTilesOf: { call: "palaceTilesOf(player)", what: "这位玩家建出宫殿后当前生效的全部宫殿板块（主板块 + extraPalaceTiles）" },
    extraPalaceTilesOf: { call: "extraPalaceTilesOf(player)", what: "除主宫殿板块外额外持有的宫殿板块（如女帝第二块）" },
    bonusTilesOf: { call: "bonusTilesOf(player)", what: "这位玩家当前持有的全部回合奖励板块（主板块 + extraBonusTiles）" },
    bonusTilePassRewards: { call: "bonusTilePassRewards(state, seat, tile, idPrefix)", what: "按标准规则结算一块回合奖励板块的全部 pass 奖励（含船扩贸易标记、拆城扩航行/聚落分）" },
    grantBonusTileIncome: { call: "grantBonusTileIncome(state, seat, tile, idPrefix)", what: "按标准规则发放一块回合奖励板块的全部收入（含资源、选色书、学科等级、帆船下水）" },
    DISCIPLINES: { call: "DISCIPLINES", what: "四门学科的名字：[\"banking\", \"law\", \"engineering\", \"medicine\"]（银行、法律、工程、医学）" },
    SCIENCE_MAX: { call: "SCIENCE_MAX", what: "学科最高几级（12）" },
    BUILDINGS_TOTAL: { call: "BUILDINGS_TOTAL", what: "每种建筑一共有几座：BUILDINGS_TOTAL.guild" },
};

/** 引擎现成的决定：往 state.pending 里放一个，引擎会问玩家、照规矩做完 */
export const DECISION_DOCS: Partial<Record<Decision["kind"], { write: string; what: string }>> = {
    scienceLevels: { write: "{ id, seat, kind: \"scienceLevels\", levels: 2 }", what: "让玩家选一门学科前进 2 级（可以放弃；pass 阶段发的请用 pass- 开头 id）" },
    spades: { write: "{ id, seat, kind: \"spades\", spades: 1, canBuild: true }", what: "给 1 把免费铲子去改造；canBuild 是 true 时改造完可以接着建工坊" },
    placeBuilding: { write: "{ id, seat, kind: \"placeBuilding\", structure: \"workshop\" }", what: "在任意空的原生地形格免费放置一座建筑（走标准占格与 canBuild 校验）" },
    upgradeWorkshop: { write: "{ id, seat, kind: \"upgradeWorkshop\" }", what: "免费把自己的一座工坊升成行会（玩家选哪一座；吸能、算分、组城都照常）" },
    chrono: { write: "kit.engine.chronoDecision(id, seat)", what: "拿 1 个标准时间旅行板块并放下（扣个人供应区学者，阻挡他人改造建造）" },
    bookColor: { write: "{ id, seat, kind: \"bookColor\", count: 1 }", what: "拿 1 本书，玩家选颜色。用 kit.give 给 { books: 1 } 时会自动排，不用自己写" },
    faction: { write: "{ id, seat, kind: \"faction\", key: \"你的决定的名字\", data: {} }", what: "你自己的决定：选项和选了以后做什么，写在 decisions 里；附带数据放在 decision.data" },
};

/** 名词：说明里反复出现的几个词 */
export const WORDS: [string, string][] = [
    ["局面 state", "整局游戏现在的样子：每个人有什么、地图上有什么、轮到谁。引擎每次来问都把它传给你"],
    ["座位 seat", "玩家的编号（0、1、2……）。传给你的 seat 是“有这项能力的那位玩家”"],
    ["一步 step", "任何人做的一件事（建造、升级、回应一个决定……）。step.actor 是做这一步的人，不一定是你"],
    ["事 event", "一步里发生的每一件事（建了什么、得了什么）。日志里的每一行就是一件事"],
    ["决定 decision", "要玩家选的一件事（弹出来的那个面板）。排在 state.pending 里，排在前面的先回应"],
    ["一份资源", "写成 { coins: 2, tools: 1 } 这样：哪几样、各几个"],
    ["主行动 / 自由行动", "主行动一回合只能做一个；自由行动不占这个名额，可以做好几个"],
    ["格子 hex", "地图上的一格，名字像 \"C4\""],
];

/** 这几类能力文件做不了（引擎没留口子），先别花时间 */
export const CANNOT: [string, string][] = [
    ["改开局放什么建筑", "那是“开局变体”，在派系工坊的表单里选，一个派系只能有一个"],
    ["改吸能：付几分、能吸几点", "引擎里写死了。能力文件只能在吸完以后另外给东西"],
    ["改规划板上印的收入（建出行会、大学以后露出来的那些）", "只能另外加收入（看模板“表单里能填好几样的”），不能减、不能换"],
    ["改官方那 7 种资源转换的比例", "只能另外加一种自己的转换（看模板“能反复做的自由行动”）"],
    ["改回合计分板块、终局计分怎么算", "引擎里写死了。能力文件只能在事情发生的时候另外给分"],
];

// ---------- 让 AI 帮你写 ----------

const table = (rows: [string, string][]) => rows.map(([a, b]) => `- ${a}：${b}`).join("\n");

/**
 * 给 AI 助手的提示词：规矩、能用的东西、三份能通过检查的范例，加上玩家写的“我想做的能力”。
 * 贴给任何一个 AI 助手都行；它写出来的文件贴回“我的试跑”点检查
 */
export function buildAiPrompt(idea: string): string {
    const samples = ["schoolVp", "powerToTool", "guildChoice"].flatMap((key) => TEMPLATES.filter((t) => t.key === key));
    const want = idea.trim() === "" ? "（在这里写：什么时候、谁、得到或者付出什么。越具体越好，比如“每当我建成一座学校，得 2 分”）" : idea.trim();
    return `请帮我写一份桌游《大创造时代》（Age of Innovation）网页版的“派系能力文件”。这个网站让玩家自己写派系能力：一项能力一个 JS 文件，上传以后网站会自动检查。
请严格照下面的规矩写，只输出一份完整的 JS 文件，放在一个代码块里。按钮上、说明里给玩家看的字都用中文。

【我想做的能力】
${want}

如果我想做的属于最后“做不了的”那几类，请直接告诉我做不了、为什么，不要硬写。有说不清的地方请先问我。

【文件的样子】
- 整个文件只有一个函数：export default function ability(kit) { return { key, label, from, category, params, brick(params) { return { … }; } }; }
- 不能 import、require 别的文件，要用的东西都从 kit 里拿。除了开头那一个 export default，不能有别的 export。
- 文件最大 ${ABILITY_SOURCE_MAX / 1024} KB。
- 网站会查文件里的字样（注释以外的任何地方，变量名、字符串里也算），出现下面任何一个词都不收：
  import、require、window、document、globalThis、self、navigator、location、history、fetch、XMLHttpRequest、WebSocket、EventSource、Worker、postMessage、
  localStorage、sessionStorage、indexedDB、cookie、eval、Function、process、Deno、Bun、Date、performance、Math.random、crypto、async、await、Promise、setTimeout、setInterval、queueMicrotask
- 三条规矩：
  1. 结果只由传进来的局面决定：不读时间、不用随机数（同一局存档重放，结果要一模一样）。
  2. 自己的数据只能记在玩家身上（kit.ext.get / kit.ext.set），不能记在文件里的变量上。
  3. 局面不能就地改：要返回新的（{ ...state, players: state.players.map(…) }）。

【最外面一层写什么】
- key：名字。小写字母开头，只用英文字母和数字，2~40 个字符。请起一个 my 开头的名字（比如 mySchoolVp）。
- label：派系工坊表单里这一项的那句话（最多 120 个字）。
- from：出自哪个派系（最多 40 个字，没有出处写“自创”）。
- category：表单里放在哪一类，只能是：${ABILITY_CATEGORIES.map((c) => `${c.key}（${c.label}）`).join("、")}
- params：表单里让人填的参数，最多 40 个，没有就写 []。每个都要有 key（小写字母开头，只用字母和数字）和 label（最多 80 个字），kind 有 6 种：
  - int：整数，要写 min、max、default（0~99，min ≤ default ≤ max）
  - bool：勾选框
  - bundle：一份资源，要写 max: { coins: 3, tools: 2 }（哪几样能填、每样最多几个）。填出来的值是 { coins: 2 } 这样，默认是空的 {}
  - pick：下拉框，要写 options: [{ value, label }, …]（2~20 个）和 default（其中一个 value）
  - byCount：按人数填的数（2、3、4、5 人各一个），要写 min、max、default
  - multi：在 min~max 里勾几个整数，要写 min、max
- check(params)（可选）：这一项单独的要求，不满足返回一句中文，满足返回 null。
- usesSpecial: () => true（可选）：这项能力占派系板上的八边形（每轮一次的派系特殊行动）时写。
- brick(params)：照填的参数生成这项能力，返回下面这些。

【brick 返回什么】
- lines：能力说明，["一句话", …]，必须有，每句最多 300 个字。
- modify：改引擎算出来的数，{ 名字: (base, ctx) => 新的数 }。只能改下面“能改的 ${Object.keys(MODIFY_DOCS).length} 个数”。
- afterMove(state, seat, step)：任何人每走完一步以后。seat 是有这项能力的人；step.actor 是走这一步的人；step.events 是这一步里发生的事；step.move 是这一步的指令。返回 { state, events }。
- spadeInstead(state, seat, decision)：（可选）把发给自己的免费铲子决策替换成别的效果/决策；不管时返回 null。
- roundStart(state, seat)：每轮开始、发收入之前。返回 { state, events }。
- setupBefore(state, seat) / setupDone(state, seat)：开局摆放前 / 摆放结束时的初始化钩子，返回新的 state。
- draftExtra：（可选）轮抽开局时给某类多摆几块，例如 { palaceTile: 1 }。
- spot：（可选）派系特殊行动八边形在角色卡上的位置 { x, y, d }（比例坐标）。
- actions：专属行动，{ 行动的名字: { list(state, seat), apply(state, seat, args) } }。
  - list 现在能做就返回 { label: "按钮上的字", main: true 是主行动 / false 是自由行动, options?: [{ args, label }] }，不能做返回 null。
  - apply 返回 { state, events }。
  - 自由行动一定要有“每轮最多几次”的限制（用 kit.ext 记次数、roundStart 里清零）：有的电脑玩家付东西不花钱，光有花费不够。
- decisions：专属决定，{ 决定的名字: { title: "面板上的标题（最多 80 个字）", choices(state, seat, decision) 返回 [{ value, label }], apply(state, seat, decision, value) 返回 { state, events } } }。
  - 排一个决定：往 state.pending 最前面放 { id: \`brick-\${state.version}-名字\`, seat, kind: "faction", key: "决定的名字" }。
  - choices 至少要返回一个选项，不然游戏会卡住。
- status(player)：玩家卡片上显示的几行，返回 [{ label, value }]。
- 行动、决定的名字用自己的 key 开头（比如 mySchoolVpPick），规矩和 key 一样。
- 没有事要做的时候原样返回：return { state, events: [] }。
- 不能写 setup（开局摆放能力文件改不了）。

【给资源、付资源】
- 给资源：return kit.give(state, seat, { coins: 2, vp: 1 }, \`brick-\${state.version}-名字\`)。它返回 { state, events }。
- 一份资源里能写的：${BUNDLE_KEYS.map((k) => `${k} ${RESOURCE_DOCS[k]}`).join("；")}。个数是 0 以上的整数。
- 付资源：const paid = kit.pay(state, seat, { coins: 3 })。付不起时返回 null（list 里用 kit.pay(state, seat, 费用) === null 判断能不能做）。
  付得起时返回 { state, events }：付完以后的局面，和日志里“付了什么”的那一条。接着做别的要从 paid.state 接着改，最后返回的 events 要把 paid.events 带上：
  const given = kit.give(paid.state, seat, { tools: 1 }, 编号); return { state: given.state, events: [...paid.events, ...given.events] };
- 付书要写明颜色：kit.pay(state, seat, { books: { law: 1 } })（banking、law、engineering、medicine）。铲子不能付。
- kit.give、kit.pay 的前两样是局面 state 和座位 seat，不是玩家。资源的名字写错了、个数不是 0 以上的整数，它们会当场报错。
- 往日志里写一句话：events 里加 { type: "faction", seat, text: "一句话" }。
- 不要直接改 player.coins 这样的数，都走上面两种办法。

【工具箱 kit 里别的东西】
- kit.ext.get(player, "名字")、kit.ext.set(state, seat, "名字", 值)：在玩家身上读、写这项能力自己的数据（set 返回新的局面）。名字用自己的 key 开头。
- kit.special.used(player)、kit.special.mark(state, seat, true)、...kit.special.common、kit.special.head(是不是主行动)：每轮一次的派系特殊行动用（以 player.specialsUsed 的 "faction" 为唯一事实源；占八边形的能力要写 usesSpecial: () => true，brick 返回的东西里展开 ...kit.special.common）。
- kit.city.clusters / unmark / syncStacked / detach / settleDecision：移塔、拆桥、搬建筑、收工坊导致城市拆簇时共用的重整辅助函数。
- kit.effect.describeGain({ coins: 3 })：把一份资源写成“3 金币”，写说明、按钮上的字时用。
- kit.science.lower(state, seat, 学科, 几级)：学科下降（返回 { state, events }）；kit.science.label：{ banking: "银行", … }。
- kit.engine：引擎的函数和常数，常用的见下面。

【能改的 ${Object.keys(MODIFY_DOCS).length} 个数（modify）】
${table(Object.entries(MODIFY_DOCS).map(([key, d]): [string, string] => [key, `${d.what}。${d.shape}`]))}

【一步里会发生的事（step.events 里每一项的 type，和它带的东西）】
${table(Object.entries(EVENT_DOCS).map(([type, d]): [string, string] => [type, `${d.what}。${Object.entries(d.fields).map(([f, text]) => `${f} ${text}`).join("；")}`]))}
- 开局摆放的建筑也会有 built。只想算行动阶段的，用这一句判断是不是开局摆放：step.move.t === "decide" && (step.move.id.startsWith("initialWorkshop-") || step.move.id.startsWith("setup-"))
- 建筑的种类：${Object.entries(STRUCTURE_DOCS).map(([k, v]) => `${k} ${v}`).join("、")}

【玩家身上的数（const player = state.players[seat]）】
${table(Object.entries(PLAYER_DOCS) as [string, string][])}

【局面 state 里用得着的】
${table(Object.entries(STATE_DOCS) as [string, string][])}

【常用的引擎函数（前面都要写 kit.engine.）】
${table(Object.values(ENGINE_DOCS).map((d): [string, string] => [d.call, d.what]))}

【引擎现成的决定（往 state.pending 最前面放一个，引擎会问玩家、照规矩做完）】
${table(Object.values(DECISION_DOCS).map((d): [string, string] => [d.write, d.what]))}

【做不了的】
${table(CANNOT)}

【三份能通过检查的范例，写法照它们来】
${samples.map((t) => `// ===== 范例：${t.title} =====\n${t.code}`).join("\n")}

【之后】
我会把你写的文件贴到网站上检查。如果没通过，我把报错贴给你：请只改出错的地方，然后重新输出完整的文件。
`;
}

/** 检查没通过时，贴给 AI 的那段话：报错、网站对这几条报错的解释、现在的代码 */
export function buildAiFix(code: string, problems: string[], hints: string[] = []): string {
    return `我把文件贴到网站上检查，没通过。报错是这些：
${problems.map((p) => `- ${p}`).join("\n")}
${hints.length === 0 ? "" : `\n网站对这些报错的解释：\n${hints.map((h) => `- ${h}`).join("\n")}\n`}
这是我现在的文件：
\`\`\`js
${code}
\`\`\`

请只改出错的地方，然后重新输出完整的文件（放在一个代码块里）。规矩还是之前说的那些；如果你没见过这个网站的规矩，先告诉我，我把规矩贴给你。
`;
}
