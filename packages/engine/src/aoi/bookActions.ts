// 主行动"书本行动"：付书，做本局翻开的 3 个书本行动之一。和能量行动一样，每一格每轮只能用一次。
// 付书时颜色随意，只要总数对。只要付得起就能做，拿到的效果可以放弃（免费升行会不填 hex，学科前进、铲子的决策选放弃）。
// 机械人（DIY）的派系特殊行动：occupied 为真时做一个这轮已经有人做过的书本行动（书照付，每轮一次，和能量行动合起来算）。
import { BOOK_ACTION_COST, DISCIPLINES } from "./constants.js";
import { chronoDecision } from "./chrono.js";
import { bonusTileDef, publicActionBonusOf } from "./content/bonusTiles.js";
import { publicActionCoins } from "./content/competencies.js";
import { bookActionDef } from "./content/tiles.js";
import { residentScholars } from "./innovation.js";
import { travelMarkDecision } from "./rebuild.js";
import { freeWorkshopSpadesDecision } from "./rebuildExtra.js";
import { sailingLevel, structuresOf } from "./reach.js";
import { addBundles, gainResources, negateBundle, payResources, scaleBundle } from "./resources.js";
import { occupiedSpecialError } from "./powerActions.js";
import { shipDecisions } from "./shipSkills.js";
import { allOwnStructures, canSingleUpgradeHex, isStacked } from "./stack.js";
import { factionModule, modified } from "./extension.js";
import { upgradeCost } from "./upgrade.js";
import { checkMainAction, type Applied } from "./turn.js";
import {
    CONTRACT_VERSION,
    type BookActionId, type BookPayment, type Decision, type GameEvent, type GameState, type HexId, type ResourceBundle, type RuleError, type Seat,
} from "./types.js";

/** 付的书：每种颜色都是学科颜色、都是不小于 0 的整数，总数正好是 cost。不对返回 false */
function isValidPayment(books: BookPayment, cost: number): boolean {
    let total = 0;
    for (const [color, n] of Object.entries(books)) {
        if (!(DISCIPLINES as readonly string[]).includes(color)) return false; // 不能付灰色，也不能写错颜色
        if (!Number.isInteger(n) || n! < 0) return false;
        total += n!;
    }
    return total === cost;
}

/** 免费升行会：不填 hex 就是放弃升级；填了的话，hex 上要有自己的工坊（不能是中立建筑），规划板上还有行会 */
function validateFreeGuild(state: GameState, seat: Seat, hex: HexId | undefined): RuleError | null {
    if (hex === undefined) return null;
    const h = state.hexes[hex];
    const s = h?.structure;
    if (s === undefined || s === null || s.owner !== seat) return "no-own-building";
    if (s.neutral || s.type !== "workshop") return "cannot-upgrade";
    const p = state.players[seat];
    if (!modified("canUpgrade", p, true, { state, player: p, hex, from: "workshop", to: "guild" })) return "cannot-upgrade";
    // 拆过的格子（改造家、小人族）永久不能再升级；探险家外派工坊本身不能升，但坐在别人格子第二座时不挡主建筑升；
    // 双筑人一格两座工坊可以两座一起升，但"免费"只免第一座，第二座照常付钱（卡面上的口径）
    if (!canSingleUpgradeHex(h)) {
        if (!isStacked(h) || factionModule(p.faction)?.stackedUpgrade !== true) return "cannot-upgrade";
        if (h.second === undefined || h.second.owner !== seat || h.second.neutral || h.second.type !== "workshop") return "cannot-upgrade";
        if (p.buildingsLeft.guild < 2) return "limit-reached";
        if (payResources(p, upgradeCost(state, seat, hex, "guild")) === null) return "insufficient-resources";
        return null;
    }
    if (p.buildingsLeft.guild === 0) return "limit-reached";
    return null;
}

export function validateBookAction(
    state: GameState, seat: Seat, id: BookActionId, books: BookPayment, hex?: HexId, occupied = false,
): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (!state.board.bookActions.includes(id)) return "bad-move"; // 这一局没翻开这个行动
    const taken = state.board.bookActionsUsed.includes(id);
    if (occupied) {
        const special = occupiedSpecialError(state, seat, "book", taken);
        if (special !== null) return special;
    } else if (taken) {
        return "action-taken";
    }
    if (!isValidPayment(books, BOOK_ACTION_COST[id])) return "bad-move";
    if (payResources(state.players[seat], { books }) === null) return "insufficient-resources";
    if (id === "freeGuild") return validateFreeGuild(state, seat, hex);
    // 拆城扩 19：手上连一张城市板块都没有，就没东西可领（付 3 本书白花，所以直接不让做）
    if (id === "rebuildCityCopy" && state.players[seat].cityTiles.length === 0) return "limit-reached";
    // 船扩 1 书（shipMove2）：版图上一艘帆船都没有也允许做——1 本书白花，进"船只移动"以后直接"结束船只移动"
    // 就完（用户的口径：和"放不下也能点"一起放开，别因为没船就点不动）
    if (hex !== undefined) return "bad-move"; // 别的书本行动不用填 hex
    return null;
}

/** 做书本行动。调用前先用 validateBookAction 检查 */
export function applyBookAction(
    state: GameState, seat: Seat, id: BookActionId, books: BookPayment, hex?: HexId, occupied = false,
): Applied {
    let player = payResources(state.players[seat], { books })!;
    if (occupied) player = { ...player, specialsUsed: [...player.specialsUsed, "faction"] };
    let hexes = state.hexes;
    const pending: Decision[] = [...state.pending];
    const turn = state.turn!;
    let builtHexes = turn.builtHexes;
    const events: GameEvent[] = [];

    // 直接拿的东西照这局用的那一份（官方 / DIY 平衡 / 船扩带锚修改，content/tiles.ts）：固定拿的，加上自己每座行会、每座工坊另拿的
    const def = bookActionDef(id, {
        diyTiles: state.options.diyTiles,
        ships: state.options.ships === true && (state.contractVersion ?? CONTRACT_VERSION) >= 84,
    });
    // 拆过的格子（改造家）两座都算，外派工坊归探险家自己，所以按主人摊开数
    const count = (type: "guild" | "workshop") =>
        allOwnStructures(state, seat).filter(({ structure }) => structure.type === type).length;
    let gain: ResourceBundle = def.gain ?? {};
    if (def.perGuild !== undefined) gain = addBundles(gain, scaleBundle(def.perGuild, count("guild")));
    if (def.perWorkshop !== undefined) gain = addBundles(gain, scaleBundle(def.perWorkshop, count("workshop")));
    // 船扩 2 书：版图上自己的每个贸易标记 1 分（格子上的 marks 数组里自己的那几个）
    if (def.perMark !== undefined) {
        const marks = Object.values(state.hexes).reduce(
            (sum, h) => sum + (h.marks ?? []).filter((m) => m === seat).length, 0,
        );
        gain = addBundles(gain, scaleBundle(def.perMark, marks));
    }
    // 拆城扩 13：学科版图上的常驻学者每名拿这些（只算压着学者格的，不算手上和供应区的）
    if (def.perResidentScholar !== undefined) {
        gain = addBundles(gain, scaleBundle(def.perResidentScholar, residentScholars(state, seat)));
    }
    // 拆城扩 15：航行轨每 1 级、改造轨每 1 级各拿这些（只算轨本身：能力板块 / 派系给的 +1、河边工坊的 +1 都不算）
    if (def.perTrackLevel !== undefined) {
        const p = state.players[seat];
        if (def.perTrackLevel.sailing !== undefined) gain = addBundles(gain, scaleBundle(def.perTrackLevel.sailing, sailingLevel(p)));
        if (def.perTrackLevel.terraforming !== undefined) {
            gain = addBundles(gain, scaleBundle(def.perTrackLevel.terraforming, p.terraforming));
        }
    }
    // 船扩 3 书：1 个附楼（放在规划板上，以后每次用一个主行动放出去，和灯塔给的一样）
    if (def.annexes !== undefined) player = { ...player, annexes: player.annexes + def.annexes };
    // 过去与未来扩展"1 学者"：7 个学者都拿出来了，行动照做，学者拿不到
    if ((gain.scholars ?? 0) > 0 && state.players[seat].scholarsInSupply === 0) gain = { ...gain, scholars: 0 };
    player = gainResources(player, gain).player;

    if (id === "levels2") pending.push({ id: `levels-${state.version}`, seat, kind: "scienceLevels", levels: 2 });
    if (id === "spade3") pending.push({ id: `spades-${state.version}`, seat, kind: "spades", spades: 3, canBuild: true });
    // 免费工坊（过去与未来扩展）：任意一个空的家园地形格，不用在可达范围内，不能改造；可以不放
    if (id === "freeWorkshop") {
        // 双筑人：免费的这一座和"再付一座"在同一个决定里选（第二座照付 1 工具 2 金币）
        if (factionModule(state.players[seat].faction)?.stackedBuild === true) {
            pending.push({ id: `workshop-${state.version}`, seat, kind: "spades", spades: 0, canBuild: true, freeWorkshop: true, anyHome: true });
        } else {
            pending.push({ id: `workshop-${state.version}`, seat, kind: "placeBuilding", structure: "workshop" });
        }
    }
    // 拆城扩 14：免费建 1 座工坊，缺的铲子按改造等级付工具补（工坊本身不要钱，等于 0 把免费铲的"改造并建造"）
    if (id === "rebuildFreeWorkshop") pending.push(freeWorkshopSpadesDecision(`workshop-${state.version}`, seat));
    // 拆城扩 16：1 座桥 + 1 把免费铲，先做哪件自己定
    if (id === "rebuildBridgeSpade") {
        pending.push({ id: `order-${state.version}`, seat, kind: "order", steps: ["bridge", { spade: 1 }] });
    }
    // 拆城扩 17：1 个标准时间旅行板块（chrono，4 能量在 gain 里给；<= 105 老存档兼容旧 travelMark）
    if (id === "rebuildTravelPower") {
        pending.push((state.contractVersion ?? CONTRACT_VERSION) >= 106
            ? chronoDecision(`chrono-${state.version}`, seat)
            : travelMarkDecision(`travel-${state.version}`, seat));
    }
    // 拆城扩 19：挑一张自己已经拿到的城市板块，领「牌面分数 -2」和它的资源（不拿钥匙、不触发建城计分）
    if (id === "rebuildCityCopy") {
        pending.push({ id: `cityCopy-${state.version}`, seat, kind: "cityTileCopy", options: [...player.cityTiles], minus: 2 });
    }
    // 拆城扩 20：1 工具（在 gain 里）+ 3 门各不相同的学科各前进 1 级
    if (id === "rebuildToolThree") pending.push({ id: `three-${state.version}`, seat, kind: "scienceThree", levels: 3 });
    // 拆城扩 21：航行轨前进 1 级（照常拿这一格的奖励）+ 1 把免费铲，先做哪件自己定
    if (id === "rebuildSailingSpade") {
        pending.push({ id: `order-${state.version}`, seat, kind: "order", steps: [{ sailing: 1 }, { spade: 1 }] });
    }
    if (id === "freeGuild" && hex !== undefined) {
        // 和升级一样：行会从规划板上拿走，工坊放回去；算作建造，回合结束时邻居可以吸能
        const h = state.hexes[hex];
        if (!canSingleUpgradeHex(h) && isStacked(h) && factionModule(state.players[seat].faction)?.stackedUpgrade === true) {
            // 双筑人：两座工坊一起变行会。第一座免费，第二座按单座的升级费用付
            const second = upgradeCost(state, seat, hex, "guild");
            player = payResources(player, second)!;
            hexes = { ...hexes, [hex]: { ...h, structure: { ...h.structure!, type: "guild" }, second: { ...h.second!, type: "guild" } } };
            const left = player.buildingsLeft;
            player = { ...player, buildingsLeft: { ...left, guild: left.guild - 2, workshop: left.workshop + 2 } };
            builtHexes = [...builtHexes, hex, hex];
            events.push({ type: "upgraded", seat, hex, from: "workshop", to: "guild" });
            events.push({ type: "upgraded", seat, hex, from: "workshop", to: "guild" });
            events.push({ type: "resources", seat, delta: negateBundle(second), reason: "upgrade" });
        } else {
            hexes = { ...hexes, [hex]: { ...h, structure: { ...h.structure!, type: "guild" } } };
            const left = player.buildingsLeft;
            player = { ...player, buildingsLeft: { ...left, guild: left.guild - 1, workshop: left.workshop + 1 } };
            builtHexes = [...builtHexes, hex];
            events.push({ type: "upgraded", seat, hex, from: "workshop", to: "guild" });
        }
    }
    events.push({ type: "resources", seat, delta: addBundles(negateBundle({ books }), gain), reason: "bookAction" });
    // 船扩能力板块「公共行动金币」：每做一次公共行动（书本行动）立刻得 2 金币
    const actionCoins = publicActionCoins(state.players[seat]);
    if (actionCoins > 0) {
        player = { ...player, coins: player.coins + actionCoins };
        events.push({ type: "resources", seat, delta: { coins: actionCoins }, reason: "competency" });
    }
    // 拆城扩 26 公共行动得豆：拿着这块回合奖励板块时，每做一次公共行动 1 金币 + 1 颗能量豆（直接进碗 III）
    const bonusTile = publicActionBonusOf(state.players[seat], state.options);
    if (bonusTile.coins > 0) {
        player = { ...player, coins: player.coins + bonusTile.coins };
        events.push({ type: "resources", seat, delta: { coins: bonusTile.coins }, reason: "bonusTile" });
    }
    if (bonusTile.beans > 0) {
        player = { ...player, power: [player.power[0], player.power[1], player.power[2] + bonusTile.beans] };
        events.push({ type: "resources", seat, delta: { power: bonusTile.beans }, reason: "bonusTile" });
    }

    // 船扩 3 书：1 艘帆船。规则里每拿到一艘帆船都要立刻摆到"自己码头标记相邻的河流格"上（不留在供应堆等），
    // 所以供应堆里没船、没有码头、码头旁边没有河格时这艘船就拿不到——行动照做，附楼照拿
    const shipsGained = def.ships ?? 0;
    if (shipsGained > 0) {
        const placing: GameState = { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)) };
        pending.push(...shipDecisions(placing, seat, shipsGained, `book-${state.version}-ship`));
    }
    // 船扩 1 书：每艘帆船固定走 2 步，直接进"船只移动"（一艘一艘挪，挪完 shipMoveEnd）
    const steps = def.shipsMove;
    const moveTurn = steps === undefined ? {} : {
        shipMoveActive: true as const, shipMoveSteps: steps, shipWalk: {}, shipPower: [], shipDone: [],
    };

    return {
        state: {
            ...state,
            hexes,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            board: { ...state.board, bookActionsUsed: occupied ? state.board.bookActionsUsed : [...state.board.bookActionsUsed, id] },
            pending,
            turn: { ...turn, mainActionDone: true, builtHexes, ...moveTurn },
        },
        events,
    };
}