// 把引擎里的数据写成一句中文：资源、待决策、指令、事件。
// labels.ts 放"一个 id 对应一个名字"的表，这里放"拼句子"的函数。
import {
    DISCIPLINES, FUTURIST_INCOME_ROUNDS, INNOVATION_COINS_WITHOUT_PALACE, SCIENCE_KEY_THRESHOLD, SCIENCE_MAX, SHIP_EXCHANGES, SHIP_SKILLS,
    factionDef, factionModule, factionVersion, nextSetupPiece, palaceModule, palaceTileIncome, palaceTilesOf, scienceCap, setupPieceChoices,
    type ActionSpace, type FactionId, type FactionReward, type FactionRules, type FactionVersion, type GameState, type FuturistIncomeId, type FuturistProfit30, type FuturistProfit40, type LibellasTileId, type SetupOptions,
    type BonusTileId, type BookColor, type CompetencyId, type Decision, type DraftItem, type GameEvent, type HexId,
    type InnovationId, type Move, type PalaceTileId, type ResourceBundle, type Seat, type StructureType,
} from "@aoi/engine/aoi";
import {
    BONUS_TILE_LABEL, BOOK_NAME, bonusTileLabel, bookActionLabel, competencyLabel, palaceEffect, palaceName, CITY_TILE_LABEL, COMPETENCY_LABEL, CONVERSION_LABEL, DISCIPLINE_NAME,
    DRAFT_CATEGORY_NAME, FUTURIST_INCOME_LABEL, FUTURIST_PROFIT_LABEL, INNOVATION_LABEL, LIBELLAS_TILE_LABEL, PHASE_NAME, powerActionLabel,
    STRUCTURE_NAME, TERRAIN_NAME, factionName, innovationLabel, shipMoveXLabel,
} from "./labels.ts";
import { boardLabels, mapGeometryOf } from "./mapView.ts";

/** 把座位号换成名字、把引擎格子编号换成版图上印的编号 */
export interface Namer {
    name: (seat: Seat) => string;
    hex: (id: HexId) => string;
    /** 这局开没开"DIY 平衡"（创新板块的名字跟着变） */
    diy?: boolean;
    /** 这局开没开"DIY 平衡"的板块部分（options.diyTiles：书本行动、回合奖励板块的说明跟着变） */
    tiles?: boolean;
    /** 这局开没开船扩（options.ships：影响带锚修改版书本行动文案） */
    ships?: boolean;
}

const BOOK_ORDER: BookColor[] = [...DISCIPLINES, "gray"];

/** 一组资源写成"2 金币、1 工具、3 能量"。负数写成"-2 金币"。空的资源写成"无" */
export function describeBundle(b: ResourceBundle): string {
    const parts: string[] = [];
    const add = (n: number | undefined, unit: string) => {
        if (n !== undefined && n !== 0) parts.push(`${n} ${unit}`);
    };
    add(b.coins, "金币");
    add(b.tools, "工具");
    add(b.scholars, "学者");
    add(b.vp, "分");
    add(b.power, "能量");
    add(b.spades, "铲");
    add(b.unlocks, "解锁");
    add(b.chronos, "个时间旅行标记");
    add(b.boxes, "箱");
    for (const color of BOOK_ORDER) {
        const n = b.books?.[color];
        if (n) parts.push(color === "gray" ? `${n} 本任选颜色的书` : `${n} 本${BOOK_NAME[color]}书`);
    }
    return parts.length === 0 ? "无" : parts.join("、");
}

/** 收益和付出一起写：正数前面加"+"，负数前面是"-" */
export function describeDelta(b: ResourceBundle): string {
    const text = describeBundle(b);
    return text.replace(/(^|、)(\d)/g, "$1+$2");
}

/** 资源事件的原因（引擎里的 reason 字段） */
const REASON: Record<string, string> = {
    build: "建造",
    shipExchange: "船厂兑换",
    shipSkill: "船厂技能板块",
    shipMove: "船只移动",
    innovation: "创新板块",
    terraform: "改造",
    upgrade: "升级",
    science: "学科升级拿能量",
    sendScholar: "派学者",
    advanceTrack: "推进轨道",
    trackReward: "轨道奖励",
    competency: "能力板块",
    competencyBonus: "能力板块",
    competencyPass: "能力板块 pass 奖励",
    competencyAction: "能力板块",
    palaceBonus: "建宫殿",
    palacePass: "宫殿板块 pass 奖励",
    palaceAction: "宫殿板块",
    developInnovation: "研发创新",
    innovationBonus: "创新板块",
    innovationPass: "创新板块 pass 奖励",
    flight: "飞行",
    specialAction: "特殊行动",
    income: "收入",
    scienceIncome: "学科 9 级收入",
    bookColor: "选书",
    powerAction: "能量行动",
    bookAction: "书本行动",
    pass: "pass 奖励",
    bonusTile: "回合奖励板块上的金币",
    bonusTileAction: "回合奖励板块",
    roundScore: "回合计分板块",
    scienceBonus: "轮末学科奖励",
    cityTile: "城市板块",
    finalRoundScore: "终局回合计分板块",
    finalArea: "终局计分：最大区域",
    finalSecondArea: "终局计分：第 2 终局计分",
    finalScience: "终局计分：学科",
    finalResources: "终局计分：剩余资源",
    faction: "派系能力",
    tunnel: "挖隧道",
    toolBridge: "付工具建桥",
    unlock: "用解锁",
    unlockSupply: "解锁的公共储备不够，还回去",
    finalChrono: "终局计分：版图上的时间旅行板块",
    palaceLevels: "宫殿板块：学科每前进 1 级 1 分",
    competencyCity: "能力板块：组成城市",
    innovationCity: "创新板块「老桥」：城里的桥",
    futuristIncome: "未来人的收入板块",
    futuristProfit: "未来人的利润板块",
};

/** 解锁拿掉叉的那一格写成人看的名字 */
export function actionSpaceName(space: ActionSpace, diy: boolean, tiles = false, ships = false): string {
    switch (space.kind) {
        case "power": return `能量行动「${powerActionLabel(space.id)}」`;
        case "book": return `书本行动「${bookActionLabel(space.id, { diyTiles: tiles, ships })}」`;
        case "special": return `特殊行动：${specialSourceName(space.source, diy, tiles)}`;
    }
}

/** 特殊行动的来源 "bonus:板块编号"、"competency:板块编号" 写成人看的名字；以后别的来源在这里加 */
function specialSourceName(source: string, diy: boolean, tiles = false): string {
    const [kind, id] = source.split(":");
    if (kind === "bonus" && (id in BONUS_TILE_LABEL || bonusTileLabel(id).short !== id)) return `回合奖励板块「${bonusTileLabel(id as BonusTileId, { diyTiles: tiles }).short}」`;
    if (kind === "competency" && (id in COMPETENCY_LABEL || competencyLabel(id).short !== id)) return `能力板块「${competencyLabel(id as CompetencyId, { diyTiles: tiles }).short}」`;
    if (kind === "palace") return palaceName(Number(id));
    if (kind === "innovation" && (id in INNOVATION_LABEL || innovationLabel(id).name !== id)) return `创新板块「${innovationLabel(id as InnovationId, { diyBalance: diy }).name}」`;
    if (kind === "faction") return "派系板";
    if (source === "shipyard") return "船厂面板下方的船只移动";
    if (source === "shipSkill") return "船厂技能板块";
    return source;
}

/**
 * 研发创新的书费写成一句话："银行书至少 2 本，一共 5 本"。
 * 跨两列的格子："银行书、法律书各至少 2 本，一共 5 本"。没有指定颜色的："一共 5 本，颜色随意"
 */
export function innovationBooksText(books: Partial<Record<BookColor, number>>): string {
    const total = Object.values(books).reduce((sum, n) => sum + n, 0);
    const named = DISCIPLINES.filter((d) => (books[d] ?? 0) > 0);
    if (named.length === 0) return `一共 ${total} 本书，颜色随意`;
    const same = named.every((d) => books[d] === books[named[0]]);
    const list = named.map((d) => `${BOOK_NAME[d]}书`).join("、");
    const least = same ? `${named.length > 1 ? "各" : ""}至少 ${books[named[0]]} 本` : named.map((d) => `${BOOK_NAME[d]}书至少 ${books[d]} 本`).join("，");
    return same ? `${list}${least}，一共 ${total} 本` : `${least}，一共 ${total} 本`;
}

/** 研发创新的全部费用：书，另外还没有宫殿（规划板上的、版图上自己的中立宫殿都没有）的话 5 金币 */
export function innovationCostText(cost: { books: Partial<Record<BookColor, number>>; coins: number }): string {
    return innovationBooksText(cost.books) + (cost.coins > 0 ? `；还没有宫殿，另付 ${INNOVATION_COINS_WITHOUT_PALACE} 金币` : "");
}

/** 创新板块的说明：名字和效果，鼠标悬停时显示 */
export function innovationTitle(id: InnovationId, options: Pick<SetupOptions, "diyBalance">): string {
    const { name, text } = innovationLabel(id, options);
    return `创新板块「${name}」：${text}`;
}

/** 宫殿板块的说明：效果和收入，鼠标悬停时显示 */
export function palaceTitle(id: PalaceTileId, options: Pick<SetupOptions, "diyTiles"> = {}): string {
    const income = describeBundle(palaceTileIncome(id, options));
    return `${palaceName(id)}：${palaceEffect(id, options)}；收入 ${income === "" ? "无" : income}（宫殿建好以后才生效）`;
}

function draftItemName(item: DraftItem): string {
    switch (item.category) {
        case "planning": return `${TERRAIN_NAME[item.id]}规划板`;
        case "faction": return factionName(item.id);
        case "bonusTile": return `回合奖励板块「${bonusTileLabel(item.id).short}」`;
        case "palaceTile": return palaceName(item.id);
        // 船扩：牌上不印名字，日志里也只写编号（外面已经有"船厂技能板块"几个字）
        case "shipSkill": return `${item.id} 号`;
    }
}

/** 把一条待决策写成一句话。state 传了的话，民间派系的专属决策、开局放的不是工坊时，能写得更具体 */
export function describeDecision(d: Decision, name: (seat: Seat) => string, state?: GameState): string {
    switch (d.kind) {
        case "customSetup": return "自主设置本局的回合计分板、创新板块、能力板块和书本行动";
        case "customBonusTiles": return `轮抽已完成：请自主设置摆放到场上的 ${d.count} 块剩余回合奖励板块`;
        case "pickSet": return "选择开局组合（派系、规划板、回合奖励板块）";
        case "initialWorkshop": {
            // 民间派系开局放的可能不是工坊（看它的摆放单）；能挑的（圣禽族，M7-4）写成"工坊或行会"
            if (state?.players[d.seat] === undefined) return `放置一个初始${STRUCTURE_NAME.workshop}`;
            const pieces = setupPieceChoices(state, d.seat);
            return `放置一个初始${pieces.length >= 2 ? pieces.map((t) => STRUCTURE_NAME[t]).join("或") : STRUCTURE_NAME[nextSetupPiece(state, d.seat)]}`;
        }
        case "leech":
            return `${name(d.from)}在旁边建造：可以获得 ${d.power} 点能量，扣 ${d.vpCost} 分`;
        case "spades": {
            // 蜥蜴 pyc 的那一次：可达范围 +N，接在说明后面
            const reach = (d.reach ?? 0) > 0 ? `（这一次可达范围 +${d.reach}）` : "";
            // 双筑人：同一格可以一次放两座（仅可建造的铲子决策才提示）
            const double = "同一格可以一次放两座工坊（第二座照付 1 工具 2 金币）";
            return spadesText(d) + (d.canBuild && isStackedFaction(state, d.seat) ? `；${double}` : "") + reach;
        }
        case "bridge": return d.id.startsWith("setup-bridge-") ? "河流守卫开局：免费建一座桥（用自己的桥），选择位置"
            : d.neutral === true ? "建一座白桥（创新板块「老桥」，不占自己 3 座桥的名额）：选择位置" : "选择桥的位置";
        case "scienceLevels": return `选择一门学科前进 ${d.levels} 级`;
        case "scienceKey": {
            const cap = state !== undefined ? scienceCap(state, d.seat, d.discipline) : SCIENCE_MAX;
            const to = Math.min(SCIENCE_KEY_THRESHOLD + d.levels, cap);
            return `${DISCIPLINE_NAME[d.discipline]}已到 7 级：是否使用 1 把城市钥匙继续前进到 ${to} 级`;
        }
        case "competency": return d.plain === true ? "选择一个能力板块（这一块不拿那一格的学科和书）"
            : d.extra === undefined ? "选择一个能力板块"
            : `选择一个能力板块（宫殿板块：那一格的学科多前进 ${d.extra.levels} 级、那种颜色的书多拿 ${d.extra.books} 本）`;
        case "palaceTile": return "选择一个宫殿板块";
        case "cityTile": return "选择一个城市板块";
        case "bookColor": return `获得 ${d.count} 本书，选择颜色`;
        // 船扩：09 号牌付书时自己挑颜色（只列手上有的颜色，本数凑够 d.count）
        case "bookPay": return `付 ${d.count} 本书：自己挑颜色（手上有的都可以用）`;
        // 船扩：10 号牌某一门学科降 4 级
        case "scienceDrop": return `挑一门学科降 ${d.levels} 级（不到 ${d.levels} 级的那门不能降；降到 7 级以下腾出占用的钥匙额度）`;
        // 船扩创新板块 28 科学交流：两门不到 12 级的学科对调
        case "scienceSwap": return "挑两门不到 12 级的学科，把它们的等级对调（可以不对调）";
        // 船扩创新板块 30 迁都：自己的要塞和工坊换位置
        case "swapBuilding": return "挑自己的一座要塞（含白色要塞）和一座工坊（含白色工坊）换个位置（可以不换；不触发别人蹭魔力）";
        // 船扩：船厂技能板块也是一类轮抽项
        case "draftPick": return "轮抽：从规划板、派系、回合奖励板块、宫殿板块、船厂技能板块里拿一样";
        case "neutralBuilding": return `放一座中立${STRUCTURE_NAME[d.structure]}（可以不放，不放的话以后也不能再放）`;
        case "placeBuilding": {
            const what = `${d.neutral === true ? "中立" : ""}${STRUCTURE_NAME[d.structure]}`;
            return `把${d.double === true ? "两座" : "一座"}${what}放到任意一个空的家园地形格上（不用在范围内）`;
        }
        case "swapTower": return "刚建了大学：可以把自己的一座塔和一座行会对调位置";
        case "split": {
            const each = `从「${describeBundle(d.options[0])}」「${describeBundle(d.options[1])}」里挑一样（可以一部分拿这样、一部分拿那样）`;
            return d.id.endsWith("-pass-neutral") ? `pass：自己的 ${d.count} 座中立建筑，每座${each}` : `${d.count} 份奖励，每份${each}`;
        }
        case "upgradeWorkshop": {
            // 城市规划师 pyc 是建筑能量值合计到了倍数时给的（编号里有 -milestone-），学校降成行会不得分。
            // 能力文件自己给的（编号是 brick- 开头，比如元素祭司的"学科降级，换免费升行会"）不是组城给的，前面不写原因
            const why = d.id.includes("-milestone-") ? "建筑能量值合计到了新的倍数：" : d.id.startsWith("brick-") ? "" : "组成了城市：";
            if (d.schoolVp === undefined) return `${why}可以免费把自己的一座工坊升成行会`;
            return `${why}可以免费把自己的一座工坊升成行会，或者把一座学校降成行会${d.schoolVp > 0 ? `并得 ${d.schoolVp} 分` : "（不得分）"}`;
        }
        case "futuristSetup": return "未来人开局：3 块收入板块分给第 2、4、6 轮，两块利润板块各选一面朝上";
        case "libellasTile": return `蜻蜓人：选一块专属能力板块；同时${DISCIPLINE_NAME[d.discipline]}前进 1 级、拿 1 本${BOOK_NAME[d.discipline]}书`;
        case "chrono": return "放一个时间旅行板块：从供应区拿 1 个学者放上去，放在可达范围内一个空格子上";
        case "travelMark": return "拆城与重建 35 时间旅行：把时间旅行标记放到版图上一个空地格；以后自己在这格建工坊得 1 金币、1 本任选颜色的书";
        case "cityTileCopy": return d.minus !== undefined
            ? `拆城与重建 书行动：挑一张自己的城市板块，领上面印的分数减 ${d.minus} 和它的资源（不拿钥匙，也不触发任何组城计分）`
            : "拆城与重建 34 城市建设：挑一张自己已经拿到过的城市板块，再领一次它的分数和资源（不拿钥匙，也不触发任何组城计分）";
        case "bonusSwap": return `拆城扩 27「换板块」：把手上这块回合奖励板块与公共区的 1 块交换（旧板块的跳过奖励照结算，新板块的收入、持有期间的能力和本大轮的跳过奖励都生效）`;
        case "order": return `这 ${d.steps.length} 件事先做哪一件由你定（选后做的那件会排到后面）`;
        case "trackStep": return "航行轨前进 1 级，照常拿这一格的奖励（点一下就继续）";
        case "scienceThree": return "挑 3 门各不相同的学科，每门前进 1 级";
        case "dock": return "船扩：把自己的码头标记放到一座临河建筑下面（开局按顺位放；只有一个临河建筑时不用挑）";
        case "shipPlace": return "船扩：新拿到一艘帆船，把它放到码头旁边的一格河里";
        case "clearShipMoveX": return "船扩：4 箱不再给帆船，改拿掉一处「船只移动」上的叉（船厂面板下方 / 回合奖励「船只+移动」/ 25 号创新板块，挑一处；额外公共行动那格拿不掉）";
        case "shipSkill": return "船扩：挑一块船厂技能板块（每人 1 块，挂在自己的船厂面板上）";
        case "tradeBox": {
            // 船扩：自己的建筑被别人的船贸易了，可以 -1 分换 1 箱
            const type = state?.hexes[d.hex]?.structure?.type;
            const what = type === undefined ? "你的建筑" : `你的${STRUCTURE_NAME[type]}`;
            const label = state === undefined ? d.hex : (boardLabels(mapGeometryOf(state.options))[d.hex] ?? d.hex);
            return `船扩：${what}被贸易了（${label}），可以 -${d.vp} 分换 ${d.boxes} 个箱子`;
        }
        case "shipPayBox": {
            // 船扩：刚用一艘帆船抵掉工坊的建造花费，可以 -1 分换 1 交易点（1 箱）
            const label = state === undefined ? d.hex : (boardLabels(mapGeometryOf(state.options))[d.hex] ?? d.hex);
            return `船扩：用一艘帆船抵掉了 ${label} 这座工坊的建造花费，可以 -1 分换 1 个箱子（交易点），也可以不要`;
        }
        case "faction": {
            // 民间派系的专属决策：标题是模块自己写的（text.decisions 里按决策的 key 找）
            const faction = state?.players[d.seat]?.faction;
            const title = faction === undefined ? undefined : factionModule(faction)?.text.decisions?.[d.key];
            return title ?? "派系能力：选一项";
        }
        case "palace": {
            const p = state?.players[d.seat];
            const title = p === undefined
                ? undefined
                : palaceTilesOf(p).map((tile) => palaceModule(tile)?.text.decisions?.[d.key]).find((t) => t !== undefined);
            return title ?? "宫殿能力：选一项";
        }
        default: {
            // 穷尽检查：接口里新增了一种决策而这里没处理时，这一行会报类型错误
            const unhandled: never = d;
            return unhandled;
        }
    }
}

/** 把一条指令写成一句话（日志里用）。不含"谁"，调用的地方自己加 */
export function describeMove(m: Move, n: Namer, noPay = false, events?: readonly GameEvent[]): string {
    // noPay：走这一步的是开了"无视资源"的电脑，书没有真的付，不写"付几本书"
    // events：这一步引擎返回的事件（日志里有）。只用来分清免费铲子那一步有没有真的改造
    const paid = (books: Extract<Move, { t: "bookAction" }>["books"]) => (noPay ? "" : `，付 ${describeBundle({ books })}`);
    switch (m.t) {
        case "convert":
            return `转换 ${CONVERSION_LABEL[m.conversion]}${m.times > 1 ? ` ×${m.times}` : ""}${m.color ? `（${BOOK_NAME[m.color]}）` : ""}`;
        case "sacrificePower": return `牺牲能量 ×${m.times}`;
        case "shipExchange": {
            const pick = m.pick === "ship" ? "（拿 1 艘帆船）" : m.pick === "clearX" ? "（拿掉船只移动上的叉）" : "";
            return `船厂兑换：${SHIP_EXCHANGES[m.option].boxes} 箱 → ${SHIP_EXCHANGES[m.option].text}${pick}`;
        }
        case "shipMoveStart": return "船只移动（占这个回合的主行动，船厂面板下方盖叉）";
        case "shipMove": return `把第 ${m.ship + 1} 艘船挪到 ${n.hex(m.to)}${m.power === true ? "（多走的格子每格付 1 点能量）" : ""}`;
        case "shipMoveEnd": return "结束船只移动（停在别人建筑上的船换成贸易标记）";
        case "riverCity": return `隔着 ${n.hex(m.river)}组成城市`;
        case "unlock": return `用解锁拿掉${actionSpaceName(m.space, n.diy === true, n.tiles === true, n.ships === true)}的叉`;
        case "terraformAndBuild": {
            if (m.outpost === true) return `在 ${n.hex(m.hex)} 建外派工坊（别人建筑那一格的第二座，不付铲子、不改地形）`;
            if (m.stack === true) return `在 ${n.hex(m.hex)} 再盖 1 座工坊（同一格第二座${m.shipPay === true ? "，退 1 艘帆船免掉工坊花费" : ""}，得 1 本书）`;
            const fly = m.flight ? "飞过去，" : m.tunnel ? "挖隧道过去，" : "";
            const pay = (m.shipPay === true ? "，退 1 艘帆船免掉工坊花费" : "") + (m.shipPay2 === true ? "，再退 1 艘帆船免掉第二座" : "");
            const count = m.double === true ? " 2 座工坊" : "工坊";
            if (m.spades === 0) return `${fly}在 ${n.hex(m.hex)} 建${count}${pay}`;
            return `${fly}改造 ${n.hex(m.hex)}（${m.spades} 铲）${m.build ? `并建${count}${pay}` : ""}`;
        }
        case "upgrade":
            return m.second === undefined
                ? `把 ${n.hex(m.hex)} 升级成${STRUCTURE_NAME[m.to]}`
                : `把 ${n.hex(m.hex)} 的两座一起升级成${STRUCTURE_NAME[m.to]} + ${STRUCTURE_NAME[m.second]}`;
        case "advanceTrack": return `推进${m.track === "sailing" ? "航行" : "改造"}轨`;
        case "sendScholar":
            return m.space === "return"
                ? `派学者：${DISCIPLINE_NAME[m.discipline]}，学者退回供应区`
                : `派学者：${DISCIPLINE_NAME[m.discipline]}第 ${m.space + 1} 格`;
        case "developInnovation": return `研发创新板块「${innovationLabel(m.tile, { diyBalance: n.diy }).name}」${paid(m.books)}`;
        case "powerAction": return `能量行动：${powerActionLabel(m.id)}${m.occupied ? "（派系特殊行动：这一格已经有人做过）" : ""}${m.pay === "coins" ? "（用金币付）" : ""}`;
        case "toolBridge": return `付 1 工具，在 ${n.hex(m.a)} 和 ${n.hex(m.b)} 之间建桥`;
        case "bookAction": {
            const guild = m.id !== "freeGuild" ? "" : m.hex ? `（${n.hex(m.hex)}）` : "（放弃升级）";
            const occupied = m.occupied === true ? "（派系特殊行动：这一格已经有人做过）" : "";
            return `书本行动：${bookActionLabel(m.id, { diyTiles: n.tiles, ships: n.ships })}${guild}${occupied}${paid(m.books)}`;
        }
        case "specialAction": return `特殊行动：${specialSourceName(m.source, n.diy === true, n.tiles === true)}${m.hex === undefined ? "" : `（${n.hex(m.hex)}）`}${m.round === undefined ? "" : `（拿第 ${m.round} 轮的学科奖励）`}`;
        case "placeAnnex": return `在 ${n.hex(m.hex)} 放附楼`;
        case "pass": return m.bonusTile ? `pass，拿回合奖励板块「${bonusTileLabel(m.bonusTile).short}」` : "pass（最后一轮，碗 II 的能量自动牺牲）";
        case "endTurn": return "结束回合";
        case "factionAction": return "做派系行动"; // 民间派系的专属行动：做了什么，看下面模块自己写的那一行
        case "palaceAction": return "做宫殿行动"; // DIY 宫殿的专属行动：做了什么，看下面模块自己写的那一行
        case "decide": {
            const c = m.choice;
            switch (c.kind) {
                case "customSetup": return "完成自主开局设置（回合计分板、创新板块、能力板块、书本行动）";
                case "customBonusTiles": return `自主设置场上剩余回合奖励板块：${c.bonusTiles.map((id) => `「${bonusTileLabel(id).short}」`).join("、")}`;
                case "pickSet": return `选了第 ${c.set + 1} 组`;
                case "draftPick": return `轮抽拿了${DRAFT_CATEGORY_NAME[c.item.category]}：${draftItemName(c.item)}`;

                case "initialWorkshop": {
                    // 放的是什么：M7-4 起写在 structure 里（奥马尔的塔是 "tower"）；老指令的 tower: true 也是塔；都没写是工坊
                    const what = c.structure ?? (c.tower === true ? "tower" : "workshop");
                    return what === "tower" ? `在 ${n.hex(c.hex)} 放中立塔` : `在 ${n.hex(c.hex)} 放初始${STRUCTURE_NAME[what]}`;
                }
                case "leech": return c.accept ? "接受吸能" : "不要这次吸能";
                case "tradeBox": return c.accept ? "要这 1 个箱子（-1 分）" : "不要这个箱子";
                case "shipPayBox": return c.accept ? "失 1 分，拿 1 个箱子（交易点）" : "不失分，也不要这个箱子";
                case "spades": {
                    const dbl = !("skip" in c) && c.double === true;
                    const shipPayTag = !("skip" in c)
                        ? c.shipPay === true && c.shipPay2 === true ? "，退 2 艘帆船免掉两座工坊花费"
                            : c.shipPay === true ? "，退 1 艘帆船免掉工坊花费"
                                : c.shipPay2 === true ? "，第二座退 1 艘帆船抵费" : ""
                        : "";
                    const ws = dbl ? " 2 座工坊" : "工坊";
                    // 多的铲子都用完以后的那一步（决策编号以 -build 结尾）：在第一格建工坊，或者不建
                    if (m.id.endsWith("-build")) return "skip" in c ? "不建工坊" : `在 ${n.hex(c.hex)} 建${ws}${shipPayTag}`;
                    if ("skip" in c) return "不用免费铲子";
                    // 蜥蜴的免费工坊直接放在家园地形上（没用铲子，或者铲子已经用在别的格子上了）：这一步没有改造
                    if (c.build && events !== undefined && !events.some((e) => e.type === "terraformed")) return `直接在 ${n.hex(c.hex)} 建${dbl ? " 2 座工坊（第一座免费）" : "免费工坊"}${shipPayTag}`;
                    return `${c.flight ? "飞过去，" : c.tunnel ? "挖隧道过去，" : ""}用免费铲子改造 ${n.hex(c.hex)}${c.build ? `并建${ws}${shipPayTag}` : c.toHome ? "（付工具改成家园地形）" : c.use !== undefined ? `（用 ${c.use} 把）` : ""}`;
                }
                case "bridge": return "skip" in c ? "放弃建桥" : `在 ${n.hex(c.a)} 和 ${n.hex(c.b)} 之间建桥`;
                case "scienceLevels": return "skip" in c ? "放弃学科前进" : `选学科：${DISCIPLINE_NAME[c.discipline]}`;
                case "scienceKey": return c.useKey ? "使用钥匙继续前进" : "不用钥匙，不前进";
                case "bookColor": return `选书：${describeBundle({ books: c.books })}`;
                case "bookPay": return `付书：${describeBundle({ books: c.books })}`;
                case "scienceDrop": return `${DISCIPLINE_NAME[c.discipline]}降 4 级`;
                case "scienceSwap": return "skip" in c ? "学科不对调" : `把${DISCIPLINE_NAME[c.a]}和${DISCIPLINE_NAME[c.b]}对调`;
                case "swapBuilding": return "skip" in c ? "不换位置" : `把 ${n.hex(c.a)} 的要塞和 ${n.hex(c.b)} 的工坊对调`;
                case "competency": return `拿能力板块「${competencyLabel(c.tile, { diyTiles: n.tiles }).short}」`;
                case "palaceTile": return `拿${palaceName(c.tile)}`;
                case "cityTile": return `拿城市板块「${CITY_TILE_LABEL[c.tile] ?? c.tile}」`;
                case "neutralBuilding": return "skip" in c ? "不放中立建筑" : `${c.flight ? "飞过去，" : c.tunnel ? "挖隧道过去，" : ""}在 ${n.hex(c.hex)} 放中立建筑`;
                case "placeBuilding": return "skip" in c ? "不放建筑" : `在 ${n.hex(c.hex)} 放下建筑`;
                case "swapTower": return "skip" in c ? "不对调" : `把 ${n.hex(c.tower)} 的塔和 ${n.hex(c.guild)} 的行会对调`;
                case "split": return `分好了：${c.first} 份拿第一样，其余拿第二样`; // 下一行的资源事件写着拿了什么
                case "futuristSetup": return `摆板块：${futuristSetupText(c.income, c.profit30, c.profit40)}`;
                case "libellasTile": return `拿专属能力板块「${LIBELLAS_TILE_LABEL[c.tile].short}」`;
                // DIY 版的城市规划师也可以选学校（日志里下一行的事件会写"学校变回行会"）
                case "upgradeWorkshop": return "skip" in c ? "不升行会" : n.tiles === true ? `把 ${n.hex(c.hex)} 的建筑变成行会` : `把 ${n.hex(c.hex)} 的工坊免费升成行会`;
                case "chrono": return "skip" in c ? "没有能放的格子，不放时间旅行板块" : `在 ${n.hex(c.hex)} 放时间旅行板块`;
                case "travelMark": return "skip" in c ? "没有能放的格子，不放时间旅行标记" : `在 ${n.hex(c.hex)} 放时间旅行标记`;
                case "cityTileCopy": return `领城市板块「${CITY_TILE_LABEL[c.tile]}」的分数和资源`;
                case "bonusSwap": return `换成「${bonusTileLabel(c.tile, { diyTiles: n.tiles }).short}」`;
                case "order": return c.first === 0 ? "先做第 1 件" : "先做第 2 件";
                case "trackStep": return "航行轨前进 1 级";
                case "scienceThree": return `选 3 门学科：${c.disciplines.map((x) => DISCIPLINE_NAME[x]).join("、")}`;
                case "dock": return `把码头标记放到 ${n.hex(c.hex)} 的临河建筑下面`;
                case "shipPlace": return `把新拿到的帆船放到 ${n.hex(c.hex)} 下水`;
                case "clearShipMoveX": return `拿掉${shipMoveXLabel(c.source, { diyBalance: n.diy, diyTiles: n.tiles })}上的叉`;
                case "shipSkill": return `挑船厂技能板块 ${c.tile}`;
                case "faction": return "回应派系能力"; // 民间派系的专属决策
                case "palace": return "回应宫殿能力"; // DIY 宫殿的专属决策
            }
        }
    }
}

const TILE_KIND: Record<Extract<GameEvent, { type: "tileTaken" }>["kind"], string> = {
    palace: "宫殿板块", innovation: "创新板块", competency: "能力板块", city: "城市板块", bonus: "回合奖励板块",
    libellas: "专属能力板块",
};

/** 未来人的摆法写成一句话 */
export function futuristSetupText(income: readonly FuturistIncomeId[], profit30: FuturistProfit30, profit40: FuturistProfit40): string {
    const rounds = income.map((id, i) => `第 ${FUTURIST_INCOME_ROUNDS[i]} 轮 ${FUTURIST_INCOME_LABEL[id].short}`).join("，");
    return `${rounds}；30 分：${FUTURIST_PROFIT_LABEL[profit30].short}；40 分：${FUTURIST_PROFIT_LABEL[profit40].short}`;
}

/** 这个座位是不是"一格能放两座"的派系（双筑人） */
function isStackedFaction(state: GameState | undefined, seat: Seat): boolean {
    return state !== undefined && factionModule(state.players[seat].faction)?.stackedBuild === true;
}

/** 免费铲子的决定写成一句话（不含可达范围 +N） */
function spadesText(d: Extract<Decision, { kind: "spades" }>): string {
    // 第一格已经改成家园地形了：多的铲子用在别的格子；行动阶段的铲子都用完了再问建不建
    if (d.firstHex !== undefined) {
        if (d.spades === 0) return "铲子都用完了：决定要不要在第一格建工坊";
        return `还多 ${d.spades} 把免费铲子，可以用在别的格子（只能改造）${d.canBuild ? "；用完再决定要不要在第一格建工坊" : ""}`;
    }
    // 二选一（蜥蜴 DIY@洛瑞 组成城市）：铲子还没用，也可以不用铲子、把工坊放到任意一个空的家园地形格上
    if (d.anyHome === true && d.canBuild) {
        if (d.spades === 0) return "把一座工坊放到任意一个空的家园地形格上（不用在范围内，不花钱）";
        return `二选一：使用 ${d.spades} 把免费铲子，可以顺带建工坊（工坊不花钱）；或者不用铲子，把一座工坊放到任意一个空的家园地形格上（不用在范围内，不能改造）`;
    }
    if (d.spades === 0) return d.topUp === true
        ? "免费建一座工坊（可达范围内，非家园地形按改造等级付工具补铲）"
        : "免费建一座工坊（建在可达范围内的家园地形上，不花钱）";
    return `使用 ${d.spades} 把免费铲子${d.canBuild ? (d.freeWorkshop === true ? "，可以顺带建工坊（工坊不花钱）" : "，可以顺带建工坊") : ""}`;
}

/**
 * 派系的一组奖励（组成城市时、建筑能量值合计到 N 的倍数时给的）写成一句话。
 * orInstead：和"再来一次改造并建造"二选一的另一样（蜥蜴 DIY@洛瑞 组成城市时放工坊），写了就接在那一样后面
 */
function factionRewardText(r: FactionReward, orInstead?: string): string {
    const parts: string[] = [];
    if (r.power !== undefined) parts.push(`${r.power} 能量`);
    if (r.levels !== undefined) parts.push(`任选学科前进 ${r.levels} 次（每次 1 级）`);
    if (r.books !== undefined) parts.push(`${r.books} 本任选颜色的书`);
    if (r.spadeAndWorkshop === true) {
        const spade = (r.reach ?? 0) > 0
            ? `再来一次改造并建造：1 把免费铲子（不够再用工具买），建工坊不花钱，铲子和工坊可以用在不同的格子，这一次可达范围 +${r.reach}`
            : "再来一次改造并建造：1 把免费铲子（不够再用工具买），建工坊不花钱";
        parts.push(orInstead === undefined ? spade : `二选一（可以都不做）：${spade}；或者不用铲子，${orInstead}`);
    }
    if (r.freeGuild === true) {
        parts.push(r.schoolGuildVp === undefined
            ? "可以免费把自己的一座工坊升成行会"
            : `二选一（可以都不做）：免费把自己的一座工坊升成行会，或者把自己的一座学校降成行会${r.schoolGuildVp > 0 ? `并得 ${r.schoolGuildVp} 分` : "（不得分）"}（都算建了一座行会）`);
    }
    return parts.join("；");
}

/** 把一个事件写成一句话 */
export function describeEvent(e: GameEvent, n: Namer): string {
    switch (e.type) {
        case "customSetupApplied": return `${n.name(e.seat)}完成了自主开局设置`;
        case "customBonusTilesApplied": return `${n.name(e.seat)}设置了场上剩余回合奖励板块：${e.bonusTiles.map((id) => `「${bonusTileLabel(id).short}」`).join("、")}`;
        case "phase": return `第 ${e.round} 轮：${PHASE_NAME[e.phase]}`;
        case "areaTileRevealed": return `翻开区域计分板块：中立派系的最大区域算 ${e.area} 座`;
        case "unlockUsed": return `${n.name(e.seat)}用解锁拿掉了${actionSpaceName(e.space, n.diy === true, n.tiles === true, n.ships === true)}的叉`;
        case "futuristSetup": return `${n.name(e.seat)}摆好了未来人的板块：${futuristSetupText(e.income, e.profit30, e.profit40)}`;
        case "futuristProfit": return `${n.name(e.seat)}到了 ${e.vp} 分，拿利润板块：${FUTURIST_PROFIT_LABEL[e.side].short}`;
        case "milestone": return `${n.name(e.seat)}的建筑能量值合计到了 ${e.value}，拿派系奖励`;
        case "chronoPlaced": return `${n.name(e.seat)}在 ${n.hex(e.hex)} 放了时间旅行板块（供应区的 1 个学者放在上面）`;
        case "chronoResolved": return `${n.name(e.seat)}在自己的时间旅行板块 ${n.hex(e.hex)} 上建了建筑：板块拿走，学者回到手上`;
        case "travelMarkPlaced": return `${n.name(e.seat)}在 ${n.hex(e.hex)} 放了时间旅行标记`;
        case "travelMarkResolved": return `${n.name(e.seat)}在自己时间旅行标记所在的那格 ${n.hex(e.hex)} 建了工坊：标记拿走，得 1 金币、1 本任选颜色的书`;
        case "faction": return `${n.name(e.seat)}：${e.text}`; // 登记的派系（M7-1）自己写的一句话
        case "palace": return `${n.name(e.seat)}：${e.text}`; // 登记的宫殿自己写的一句话
        case "turn": return `轮到${n.name(e.seat)}`;
        case "resources": return `${n.name(e.seat)} ${describeDelta(e.delta)}（${REASON[e.reason] ?? e.reason}）`;
        case "terraformed": return `${n.hex(e.hex)}：${TERRAIN_NAME[e.from]} → ${TERRAIN_NAME[e.to]}`;
        case "built": return `${n.name(e.seat)}在 ${n.hex(e.hex)} 建了${STRUCTURE_NAME[e.structure]}`;
        case "upgraded": return `${n.hex(e.hex)}：${STRUCTURE_NAME[e.from]} → ${STRUCTURE_NAME[e.to]}`;
        case "bridgeBuilt": return `${n.name(e.seat)}在 ${n.hex(e.a)} 和 ${n.hex(e.b)} 之间建了桥`;
        case "leech":
            return e.accepted
                ? `${n.name(e.seat)}吸了 ${e.power} 能量${e.vpCost > 0 ? `，扣 ${e.vpCost} 分` : ""}`
                : `${n.name(e.seat)}没要这 ${e.power} 能量`;
        case "science": return `${n.name(e.seat)}的${DISCIPLINE_NAME[e.discipline]}：${e.from} → ${e.to} 级`;
        case "scienceKeySkipped": return `${n.name(e.seat)}的${DISCIPLINE_NAME[e.discipline]}停在 7 级（不用钥匙，不前进）`;
        case "scienceDropped":
            return `${n.name(e.seat)}的${DISCIPLINE_NAME[e.discipline]}：${e.from} → ${e.to} 级${e.keyBack ? "（腾出 1 把钥匙额度）" : ""}`;
        case "scienceSwapped":
            return `${n.name(e.seat)}交换了${DISCIPLINE_NAME[e.a]}和${DISCIPLINE_NAME[e.b]}：${DISCIPLINE_NAME[e.a]} ${e.aLevel} 级、${DISCIPLINE_NAME[e.b]} ${e.bLevel} 级`;
        case "buildingSwapped":
            return `${n.name(e.seat)}把${n.hex(e.a)}的要塞和${n.hex(e.b)}的工坊换了位置`;
        case "cityFounded":
            return `${n.name(e.seat)}组成了城市（${e.hexes.length} 个格子${e.river === undefined ? "" : `，隔着 ${n.hex(e.river)}`}）`;
        case "track": return `${n.name(e.seat)}的${e.track === "sailing" ? "航行" : "改造"}轨：${e.from} → ${e.to} 级`;
        case "scholarSent":
            return e.space === "return"
                ? `${n.name(e.seat)}的学者退回供应区（${DISCIPLINE_NAME[e.discipline]}）`
                : `${n.name(e.seat)}派学者到${DISCIPLINE_NAME[e.discipline]}第 ${e.space + 1} 格`;
        case "tileTaken": {
            const tile = e.kind === "competency" && (e.tile in COMPETENCY_LABEL || competencyLabel(e.tile).short !== e.tile)
                ? `「${competencyLabel(e.tile as CompetencyId, { diyTiles: n.tiles }).short}」`
                : e.kind === "bonus" && (e.tile in BONUS_TILE_LABEL || bonusTileLabel(e.tile).short !== e.tile)
                    ? `「${bonusTileLabel(e.tile as BonusTileId).short}」`
                    : e.kind === "city" && e.tile in CITY_TILE_LABEL
                        ? `「${CITY_TILE_LABEL[e.tile]}」`
                        : e.kind === "libellas" && e.tile in LIBELLAS_TILE_LABEL
                            ? `「${LIBELLAS_TILE_LABEL[e.tile as LibellasTileId].short}」`
                            : e.kind === "innovation" && (e.tile in INNOVATION_LABEL || innovationLabel(e.tile).name !== e.tile)
                                ? `「${innovationLabel(e.tile as InnovationId, { diyBalance: n.diy }).name}」`
                                : e.tile;
            return `${n.name(e.seat)}拿了${TILE_KIND[e.kind]}${tile.startsWith("「") ? "" : " "}${tile}`;
        }
        case "passed": return `${n.name(e.seat)}结束本轮`;
        case "annexPlaced": return `${n.name(e.seat)}在 ${n.hex(e.hex)} 放了附楼`;
        case "towerSwapped": return `${n.name(e.seat)}把 ${n.hex(e.tower)} 的塔和 ${n.hex(e.guild)} 的行会对调了`;
        case "downgraded": return `${n.name(e.seat)}把 ${n.hex(e.hex)} 的${STRUCTURE_NAME[e.from]}变回${STRUCTURE_NAME[e.to]}`;
        case "shipMoved": return `${n.name(e.seat)}把第 ${e.ship + 1} 艘船从 ${n.hex(e.from)} 挪到 ${n.hex(e.to)}`;
        case "shipTraded": return `${n.name(e.seat)}的船停在 ${n.hex(e.hex)} 的外族建筑上，换成了贸易标记`;
        case "shipReturned": return `${n.name(e.seat)}的这艘船回到供应堆`;
        case "tradeBonus": return `${n.name(e.seat)}贸易了 ${n.hex(e.hex)} 的${STRUCTURE_NAME[e.structure]}：拿 ${e.boxes} 个箱子、${e.vp} 分`;
        case "tradeBox": return e.accepted
            ? `${n.name(e.seat)}把 ${n.hex(e.hex)} 被贸易换来的 1 个箱子留下（-1 分）`
            : `${n.name(e.seat)}没要 ${n.hex(e.hex)} 被贸易换来的 1 个箱子`;
        case "shipPayBox": return e.accepted
            ? `${n.name(e.seat)}用船抵掉 ${n.hex(e.hex)} 工坊的花费以后，失了 1 分换 1 个箱子`
            : `${n.name(e.seat)}用船抵掉 ${n.hex(e.hex)} 工坊的花费，没有失分换箱子`;
        case "dockPlaced": return `${n.name(e.seat)}把码头标记放到了 ${n.hex(e.hex)} 的临河建筑下面`;
        case "shipSkillUsed": return e.once === true
            ? `${n.name(e.seat)}的船厂建好了：船厂技能板块 ${e.skill} 上"1x"的一次性奖励发一次（${SHIP_SKILLS[e.skill].text}）`
            : `${n.name(e.seat)}做了船厂技能板块 ${e.skill} 上的特殊行动（${SHIP_SKILLS[e.skill].text}）`;
        case "shipPlaced": return `${n.name(e.seat)}把第 ${e.ship + 1} 艘帆船放到 ${n.hex(e.hex)} 下水`;
        case "gameEnded": {
            const top = Math.max(...e.scores.map((s) => s.total));
            const winners = e.scores.filter((s) => s.total === top).map((s) => n.name(s.seat));
            return `游戏结束：${winners.join("、")}${winners.length > 1 ? "并列第一" : "获胜"}（${top} 分）`;
        }
    }
}

/** 两套 DIY 派系在界面上的名字（"DIY@洛瑞"以前叫"DIY 平衡"） */
export const DIY_SET_NAME = { luorui: "DIY@洛瑞", pyc: "DIY@pyc" } as const;

/**
 * 这局用了哪几套 DIY 派系。开了"DIY@pyc"的局看开局设置里的 diyFactions（每个派系写着用哪一套）；
 * 没写这一项的局（老存档、只开"DIY@洛瑞"）：diyBalance 开了就是洛瑞
 */
export function diySetsOf(options: Pick<SetupOptions, "diyBalance" | "diyFactions">): ("luorui" | "pyc")[] {
    if (options.diyFactions === undefined) return options.diyBalance === true ? ["luorui"] : [];
    const used = Object.values(options.diyFactions);
    return (["luorui", "pyc"] as const).filter((set) => used.includes(set));
}

/** 这局开了哪些派系规则："官方规则"、"派系强化包"、"DIY@洛瑞"、"派系强化包 + DIY@洛瑞 + DIY@pyc"…… */
export function factionRulesText(options: Pick<SetupOptions, "enhanced" | "diyBalance" | "diyFactions">): string {
    const on = [...(options.enhanced === true ? ["派系强化包"] : []), ...diySetsOf(options).map((set) => DIY_SET_NAME[set])];
    return on.length === 0 ? "官方规则" : on.join(" + ");
}

/** 一个派系这局用的是哪一版，写成字（一局里可能两套 DIY 混着用，所以按派系写，不按整局写） */
const VERSION_NAME: Record<FactionVersion, string> = {
    community: "民间派系", pyc: `${DIY_SET_NAME.pyc} 版`, luorui: `${DIY_SET_NAME.luorui} 版`, enhanced: "强化包版", official: "官方版",
};
export function factionVersionName(id: FactionId, options: FactionRules): string {
    return VERSION_NAME[factionVersion(id, options)];
}

/** 规划板标题里派系名字后面的小尾巴：" · DIY@pyc"、" · DIY@洛瑞"、" · 强化包"、" · 民间"；官方版不写 */
export function factionVersionTag(id: FactionId, options: FactionRules): string {
    const version = factionVersion(id, options);
    if (version === "official") return "";
    return ` · ${version === "community" ? "民间" : version === "enhanced" ? "强化包" : DIY_SET_NAME[version]}`;
}

/** 开局学科等级写成"银行 1、医学 1" */
function scienceText(levels: Partial<Record<(typeof DISCIPLINES)[number], number>>): string {
    return DISCIPLINES.filter((d) => (levels[d] ?? 0) > 0).map((d) => `${DISCIPLINE_NAME[d]} ${levels[d]}`).join("、");
}

/**
 * 派系能力写成几行字（鼠标悬停在派系板上时显示）。照这局开的规则（派系强化包、DIY 平衡）和人数算，
 * 数据全从引擎的 factionDef 来，界面不另记一份
 */
export function factionAbilityLines(id: FactionId, options: Pick<SetupOptions, "playerCount"> & FactionRules): string[] {
    const f = factionDef(id, options);
    const n = options.playerCount;
    const lines: string[] = [];
    const start: string[] = [];
    if (Object.keys(f.startScience).length > 0) start.push(`学科 ${scienceText(f.startScience)}`);
    if (f.scienceChoices > 0) start.push(`自选学科前进 ${f.scienceChoices} 次（每次 1 级）`);
    if (Object.keys(f.start).length > 0) start.push(`多 ${describeBundle(f.start)}`);
    if (f.startAnnexes > 0) start.push(`手上有 ${f.startAnnexes} 个附楼`);
    if (start.length > 0) lines.push(`开局：${start.join("；")}`);
    if (f.setup === "tower") lines.push("开局：放完工坊以后，再放一座中立塔（任意一个空的家园地形格）");
    if (f.setup === "university") lines.push("开局：不放工坊，放一座大学（任意一个空的家园地形格），再拿一块能力板块");
    if (f.setup === "competency") lines.push("开局：拿一块能力板块");
    if (f.income !== undefined) lines.push(`每轮收入另外得到 ${describeBundle(f.income)}`);
    if (f.scienceBonusLevels !== undefined) lines.push(`轮末学科奖励时，学科等级当作高 ${f.scienceBonusLevels} 级`);
    // 得到的资源、任选学科的级数写成一行（哥布林 pyc、航海家 pyc 两样都有；官方版只有资源）
    const gainAndLevels = (gain: ResourceBundle | undefined, levels: number | undefined): string | null => {
        const parts = [
            ...(gain !== undefined ? [`得到 ${describeBundle(gain)}`] : []),
            ...((levels ?? 0) > 0 ? [levels === 1 ? "任选学科前进 1 级" : `任选学科前进 ${levels} 次（每次 1 级）`] : []),
        ];
        return parts.length > 0 ? parts.join("，") : null;
    };
    const perSpade = gainAndLevels(f.perSpade, f.perSpadeLevels);
    if (perSpade !== null) lines.push(`每用一把铲子改造，${perSpade}`);
    if (f.powerActionCoins === true) lines.push("做能量行动可以改用金币付：付的金币数和要花的能量数一样（不能一半能量一半金币）");
    if ((f.sailingBonus ?? 0) > 0) lines.push(`航行值 +${f.sailingBonus}（够不够得着、终局最大区域都算；航行轨上的标记不动）`);
    if (f.powerAction !== undefined) {
        lines.push(`做能量行动少花 ${f.powerAction.discount} 能量，得 ${f.powerAction.vp[n] ?? 0} 分（${n} 人局）`);
        if (f.powerAction.anyOccupied === true) lines.push("特殊行动（每轮一次）：做一个这轮已经有人做过的能量行动");
    }
    const riverWorkshop = gainAndLevels(f.riverWorkshop, f.riverWorkshopLevels);
    if (riverWorkshop !== null) lines.push(`在河边建工坊，${riverWorkshop}`);
    // 把一座工坊放到任意一个空的家园地形格上（cityHomeWorkshop）：和"再来一次改造并建造"都有时是二选一（蜥蜴 DIY@洛瑞）
    const homeWorkshop = "把一座工坊放到任意一个空的家园地形格上（不用在可达范围内，不能改造，不花钱）";
    if (f.city !== undefined) {
        const choice = f.cityHomeWorkshop === true && f.city.spadeAndWorkshop === true;
        lines.push(`组成城市时：${factionRewardText(f.city, choice ? homeWorkshop : undefined)}`);
        if (f.cityHomeWorkshop === true && !choice) lines.push(`组成城市时：可以${homeWorkshop}`);
    } else if (f.cityHomeWorkshop === true) {
        lines.push(`组成城市时：可以${homeWorkshop}`);
    }
    if (f.milestone !== undefined) {
        const m = f.milestone;
        lines.push(`版图上自己的建筑（中立的也算）能量值合计（附楼 +1）第一次到达或越过 ${m.every} 的每个倍数（${m.every}、${m.every * 2}、${m.every * 3}……）时：${factionRewardText(m.reward)}`);
    }
    if (f.competencyBook === true) lines.push("拿能力板块时，另外拿 1 本这块板块所在学科的书");
    if (f.special !== undefined) {
        lines.push(`特殊行动（每轮一次）：获得 ${describeBundle(f.special.gain)}${f.special.freeAction === true ? "，不算主行动（要在主行动之前做）" : ""}`);
    }
    if (f.scienceBonusAction !== undefined) {
        lines.push(`特殊行动（每轮一次）：立刻拿这一轮回合计分板块上的学科奖励，学科等级当作高 ${f.scienceBonusAction.levels} 级（铲子能顺带建工坊、缺的能付工具补）；第 6 轮从第 1~5 轮里任选一份`);
        lines.push("轮末不再拿学科奖励");
    }
    if (f.passPerNeutral !== undefined) {
        lines.push(`pass 时：自己的每座中立建筑，${describeBundle(f.passPerNeutral[0])}或者 ${describeBundle(f.passPerNeutral[1])}（可以一部分拿这样、一部分拿那样）`);
    }
    if (f.tunnel !== undefined) {
        const levels = f.tunnel.levels > 0 ? `，再任选学科前进 ${f.tunnel.levels} 级` : "";
        lines.push(`改造并建造时可以挖隧道：付 ${f.tunnel.tools} 工具，越过一格；得 ${f.tunnel.vp[n] ?? 0} 分（${n} 人局）${levels}`);
        lines.push("终局区域计分时，隔一格的建筑也算连在一起");
    }
    if (f.toolBridge === true) lines.push("主行动：付 1 工具建一座桥，桥可以跨过陆地格");
    if (f.allWorkshopsCompetency === true) lines.push("版图上第一次有 9 座工坊时（中立工坊也算），拿一块能力板块");
    if (f.swapTowerOnUniversity === true) lines.push("建大学时，可以把自己的一座塔和一座行会对调位置");
    if (f.bigBuilding !== undefined) {
        lines.push(`每建成一座宫殿、大学或船厂（中立的也算）：${describeBundle(f.bigBuilding.gain)}，再来一次改造并建造，带 ${f.bigBuilding.spades[n] ?? 0} 把免费铲子（${n} 人局）`);
    }
    if (f.bookAction !== undefined) {
        lines.push(f.bookAction.perBook === true
            ? `每做一次书本行动，付了 X 本书：${f.bookAction.vp === 1 ? "X" : `${f.bookAction.vp}X`} 分，选一门学科前进 ${f.bookAction.levels === 1 ? "X" : `${f.bookAction.levels}X`} 级`
            : `每做一次书本行动：${f.bookAction.vp} 分，任选学科前进 ${f.bookAction.levels} 级`);
    }
    if (f.occupiedActions === true) {
        // 括号里补一句：这个派系做书本行动、能量行动本来有的好处，做有人做过的那一个时照样有
        const kept = [
            ...(f.bookAction !== undefined ? ["书本行动照样拿上面的分和学科"] : []),
            ...(f.powerAction !== undefined ? ["能量行动照样少花能量、得分"] : []),
        ];
        lines.push(`特殊行动（每轮一次）：做一个这轮已经有人做过的书本行动或能量行动（${["书、能量照付", ...kept].join("，")}）`);
    }
    if (f.libellas === true) {
        lines.push("开局：4 块专属能力板块放在身边（1 工具 + 1 解锁 / 1 工具 + 3 金币 / 1 学者 / 4 能量 + 免费建一座桥）");
        lines.push("前 4 次拿普通能力板块时：再选一块专属能力板块，并在那块普通能力板块所在的学科前进 1 级、拿 1 本同色的书");
    }
    if (f.futurist === true) {
        lines.push("开局：3 块收入板块（2 工具 / 2 本任选颜色的书 / 1 解锁）分给第 2、4、6 轮，那一轮收入时多拿");
        lines.push("开局：两块利润板块各选一面。第一次到达或越过 30 分：4 金币，或 1 个时间旅行板块；40 分：3 工具，或任选学科一共前进 4 级");
        lines.push("开局：所有人放完工坊以后、别的开局能力之前，拿 1 个时间旅行板块并放下");
    }
    if (f.setupBridge === true) lines.push("开局：所有人放完工坊以后，免费建一座桥（用自己的 3 座桥里的一座，可以不建）");
    if (f.incomePerBridge !== undefined) lines.push(`每轮收入：版图上自己的每座桥（白桥也算）${describeBundle(f.incomePerBridge)}`);
    if (f.bridgeEndIncome !== undefined) {
        // 按 STRUCTURE_NAME 的顺序写：塔 1 本任选颜色的书、工坊 1 工具……
        const parts = (Object.keys(STRUCTURE_NAME) as StructureType[]).flatMap((t) => {
            const r = f.bridgeEndIncome![t];
            if (r === undefined) return [];
            const what = [...(r.gain !== undefined ? [describeBundle(r.gain)] : []), ...((r.levels ?? 0) > 0 ? [`任选学科前进 ${r.levels} 级`] : [])];
            return [`${STRUCTURE_NAME[t]} ${what.join("、")}`];
        });
        lines.push(`每轮收入：自己的每座桥（白桥也算）两头格子上的建筑，不管是谁的，每一种只算一次：${parts.join("；")}`);
    }
    // 民间派系：上面是从它的数值算出来的几行，后面接它自己写的能力说明
    const own = factionModule(id)?.text.lines ?? [];
    return [...lines, ...own];
}

/** 派系板上鼠标悬停的说明：名字、这个派系这局用的是哪一版、能力 */
export function factionTitle(id: FactionId, options: Pick<SetupOptions, "playerCount"> & FactionRules): string {
    // 民间派系只有一个版本，不看强化包、DIY 这几个开关
    return [`派系：${factionName(id)}（${factionVersionName(id, options)}）`, ...factionAbilityLines(id, options).map((l) => `· ${l}`)].join("\n");
}
