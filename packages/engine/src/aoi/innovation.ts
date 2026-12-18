// 创新板块（M3-4）。数据在 content/innovations.ts。
//  - 主行动"研发创新"：付书（还没建宫殿再付 5 金币），从展示区拿一块，放到规划板右边最下面的空格
//  - pass 时的奖励：innovationPassVp
// 收入在 income.ts，特殊行动在 specialActions.ts。
import { competencyOptions } from "./competency.js";
import { DISCIPLINES, INNOVATION_COINS_WITHOUT_PALACE, MAX_INNOVATIONS } from "./constants.js";
import { innovationDef, type InnovationCount, type InnovationDef } from "./content/innovations.js";
import { PLANNING_DISPLAYS } from "./content/planning.js";
import { structurePower } from "./city.js";
import { modified } from "./extension.js";
import { groupHexes, isAdjacent } from "./map.js";
import { geometryOf, structuresOf } from "./reach.js";
import { addBundles, gainResources, negateBundle, payResources } from "./resources.js";
import { advanceScience } from "./science.js";
import { advanceTrackFree } from "./tracks.js";
import { structuresOn } from "./stack.js";
import { checkMainAction, type Applied } from "./turn.js";
import type {
    BookColor, BookPayment, Decision, GameEvent, GameState, InnovationId, InnovationSpace, PlayerState, ResourceBundle,
    RuleError, Seat,
} from "./types.js";

/** 展示区上还没被拿走的这一块；不在展示区上、已经被拿走了返回 undefined */
export function innovationSpace(state: GameState, tile: InnovationId): InnovationSpace | undefined {
    return state.board.innovationDisplay.find((s) => s.tile === tile && s.takenBy === null);
}

/**
 * 这位玩家研发 space 这一格的板块要付多少：
 *  - 书：这一格印的，再加上规划板下一个空格要另付的任选颜色的书
 *  - 金币：还没有宫殿的话 5 金币。版图上有自己的中立宫殿（贵族、创新板块给的等）也算有宫殿；
 *    要看中立宫殿得传 hexes（局面的 state.hexes），不传就只看规划板上的宫殿建了没有
 */
export function innovationCost(
    p: PlayerState, space: InnovationSpace, hexes?: GameState["hexes"],
): { books: Partial<Record<BookColor, number>>; coins: number } {
    const extra = PLANNING_DISPLAYS[p.planning].innovationBooks[p.innovations.length] ?? 0;
    const books = { ...space.books, gray: (space.books.gray ?? 0) + extra };
    const hasPalace = p.buildingsLeft.palace === 0
        || (hexes !== undefined && Object.values(hexes).some((h) => h.structure?.owner === p.seat && h.structure.type === "palace"));
    const coins = hasPalace ? 0 : INNOVATION_COINS_WITHOUT_PALACE;
    return modified("innovationCost", p, { books, coins }, { player: p, space }); // 登记的派系（M7-1）可以改
}

/**
 * 付的书对不对：每种颜色都是学科颜色、都是不小于 0 的整数；
 * 指定颜色的每种都够数；总数正好等于要付的总数（多出来的就是付任选颜色的那几本）
 */
export function isBookPaymentFor(books: BookPayment, cost: Partial<Record<BookColor, number>>): boolean {
    let paid = 0;
    for (const [color, n] of Object.entries(books)) {
        if (!(DISCIPLINES as readonly string[]).includes(color)) return false; // 不能付灰色，也不能写错颜色
        if (!Number.isInteger(n) || n! < 0) return false;
        paid += n!;
    }
    let required = 0;
    for (const [color, n] of Object.entries(cost) as [BookColor, number][]) {
        required += n;
        if (color !== "gray" && (books[color] ?? 0) < n) return false;
    }
    return paid === required;
}

export function validateDevelopInnovation(state: GameState, seat: Seat, tile: InnovationId, books: BookPayment): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const space = innovationSpace(state, tile);
    if (space === undefined) return "tile-unavailable";
    const p = state.players[seat];
    if (p.innovations.length >= MAX_INNOVATIONS) return "limit-reached";
    const cost = innovationCost(p, space, state.hexes);
    if (!isBookPaymentFor(books, cost.books)) return "bad-move";
    if (payResources(p, { books, coins: cost.coins }) === null) return "insufficient-resources";
    return null;
}

/** 研发创新：付钱、拿走板块，再拿板块立刻生效的效果。调用前先用 validateDevelopInnovation 检查 */
export function applyDevelopInnovation(state: GameState, seat: Seat, tile: InnovationId, books: BookPayment): Applied {
    const p = state.players[seat];
    const paid: ResourceBundle = { books, coins: innovationCost(p, innovationSpace(state, tile)!, state.hexes).coins };
    const player: PlayerState = { ...payResources(p, paid)!, innovations: [...p.innovations, tile] };
    const taken: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat ? player : q)),
        board: {
            ...state.board,
            innovationDisplay: state.board.innovationDisplay.map((s) => (s.tile === tile ? { ...s, takenBy: seat } : s)),
        },
        turn: { ...state.turn!, mainActionDone: true },
    };
    const events: GameEvent[] = [
        { type: "tileTaken", seat, tile, kind: "innovation" },
        { type: "resources", seat, delta: negateBundle(paid), reason: "developInnovation" },
    ];
    const bonus = innovationBonus(taken, seat, tile);
    return { state: bonus.state, events: [...events, ...bonus.events] };
}

// ---------- 拿到时立刻生效 ----------

/** 数一数 seat 有几个 count（含义见 InnovationCount） */
export function innovationCount(state: GameState, seat: Seat, count: InnovationCount): number {
    const own = structuresOf(state, seat);
    // 拆过的格子（改造家）两座都算：按建筑数的几项都要摊开数，不能只数每格的第一座
    const all = own.flatMap((h) => structuresOn(state.hexes[h]));
    const p = state.players[seat];
    switch (count) {
        case "school":
        case "workshop":
            return all.filter((s) => s.type === count).length;
        case "cityTile":
            return p.cityTiles.length;
        case "topTwoLevels": {
            const levels = DISCIPLINES.map((d) => p.science[d]).sort((a, b) => b - a);
            return levels[0] + levels[1];
        }
        case "bridge":
            return state.bridges.filter((b) => b.owner === seat && (own.includes(b.a) || own.includes(b.b))).length;
        case "group": {
            const geo = geometryOf(state);
            const bridges = state.bridges.filter((b) => b.owner === seat);
            return groupHexes(own, (a, b) => isAdjacent(geo, bridges, a, b)).length;
        }
        case "building":
            return all.length;
        case "largestGroup": {
            const geo = geometryOf(state);
            const bridges = state.bridges.filter((b) => b.owner === seat);
            return Math.max(0, ...groupHexes(own, (a, b) => isAdjacent(geo, bridges, a, b)).map((g) => g.length));
        }
        case "power":
            return all.reduce((sum, s) => sum + structurePower(s, state), 0);
    }
}

/** 按地图上的东西得几分：每个几分，或者够哪一档拿哪一档 */
export function innovationPoints(state: GameState, seat: Seat, points: NonNullable<InnovationDef["points"]>): number {
    const n = innovationCount(state, seat, points.count);
    if (points.each !== undefined) return n * points.each;
    return points.tiers!.find(([min]) => n >= min)?.[1] ?? 0;
}

/** seat 地图上有几种不同形状的建筑（建筑学）。中立建筑按它的形状算 */
export function buildingShapes(state: GameState, seat: Seat): number {
    return new Set(structuresOf(state, seat).flatMap((h) => structuresOn(state.hexes[h])).map((s) => s.type)).size;
}

/**
 * 拿到创新板块时立刻生效的效果：
 *  - 分数、学者马上加；任选颜色的书排一个选颜色的决策
 *  - 碗 III 里加能量指示物（宫殿：DIY 版 3 个，基础版 2 个）
 *  - 每门学科前进几级（机械神 2 级 / 基础版扭转乾坤 1 级），航行轨、改造轨各前进 1 格（蒸汽动力）：马上做
 *  - 要玩家选的（中立建筑放在哪、拿哪块能力板块、任选学科前进）排成决策，插在队列最前面，接着就做
 */
export function innovationBonus(state: GameState, seat: Seat, tile: InnovationId): Applied {
    const def = innovationDef(tile, state.options);
    const id = `innovation-${state.version}`;
    let player = state.players[seat];
    const events: GameEvent[] = [];
    const next: Decision[] = [];

    const vp = def.points === undefined ? 0 : innovationPoints(state, seat, def.points);
    const gain = addBundles(def.bonus ?? {}, { vp }); // 加起来是 0 的项会去掉
    if (Object.keys(gain).length > 0) {
        const gained = gainResources(player, gain);
        player = gained.player;
        events.push({ type: "resources", seat, delta: gain, reason: "innovationBonus" });
        if (gained.bookChoices > 0) next.push({ id: `${id}-books`, seat, kind: "bookColor", count: gained.bookChoices });
    }
    if (def.bonusExtra === "powerTokens") {
        player = { ...player, power: [player.power[0], player.power[1], player.power[2] + (def.tokens ?? 3)] };
    }
    if (def.neutral !== undefined) next.push({ id: `${id}-neutral`, seat, kind: "neutralBuilding", structure: def.neutral });
    // 老桥（过去与未来扩展）：建一座白桥，不占名额；没地方建可以放弃
    if (def.bonusExtra === "whiteBridge") next.push({ id: `${id}-bridge`, seat, kind: "bridge", neutral: true });
    if (def.bonusExtra === "competency") {
        const options = competencyOptions(state, seat);
        if (options.length > 0) next.push({ id: `${id}-competency`, seat, kind: "competency", options });
    }
    if (def.bonusExtra === "levelsPerShape") {
        for (let i = 0; i < buildingShapes(state, seat); i++) {
            next.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
    }

    let after: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat ? player : q)),
        pending: [...next, ...state.pending],
    };
    if (def.bonusExtra === "levelsEach") {
        for (const d of DISCIPLINES) {
            const result = advanceScience(after, seat, d, def.levels ?? 2);
            after = result.state;
            events.push(...result.events);
        }
    }
    if (def.bonusExtra === "tracks") {
        for (const track of ["sailing", "terraforming"] as const) {
            const result = advanceTrackFree(after, seat, track, 1, `${id}-${track}`);
            after = result.state;
            events.push(...result.events);
        }
    }
    return { state: after, events };
}

// ---------- pass ----------

/**
 * 创新板块的 pass 奖励：数自己地图上有几座某种建筑（中立的也算），每座几分或者按分档得分。
 * 商贸之路：DIY 版行会 1 / 2 / 3 / 4+ 座得 3 / 5 / 7 / 10 分；基础版每座行会 2 分
 */
export function innovationPassVp(state: GameState, seat: Seat): number {
    let vp = 0;
    for (const tile of state.players[seat].innovations) {
        const pass = innovationDef(tile, state.options).pass;
        if (pass === undefined) continue;
        const count = structuresOf(state, seat)
            .flatMap((h) => structuresOn(state.hexes[h]))
            .filter((s) => s.type === pass.building).length;
        vp += pass.each !== undefined ? count * pass.each : (pass.tiers!.find(([min]) => count >= min)?.[1] ?? 0);
    }
    return vp;
}