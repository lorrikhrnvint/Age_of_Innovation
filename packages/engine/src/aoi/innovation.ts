// 创新板块（M3-4）。数据在 content/innovations.ts。
//  - 主行动"研发创新"：付书（还没建宫殿再付 5 金币），从展示区拿一块，放到规划板右边最下面的空格
//  - pass 时的奖励：innovationPassVp
// 收入在 income.ts，特殊行动在 specialActions.ts。
import { competencyOptions } from "./competency.js";
import { DISCIPLINES, INNOVATION_COINS_WITHOUT_PALACE, MAX_INNOVATIONS, SCIENCE_KEY_THRESHOLD, SCIENCE_MAX } from "./constants.js";
import { innovationDef, type InnovationCount, type InnovationDef } from "./content/innovations.js";
import { innovationBookDiscountOf } from "./content/bonusTiles.js";
import { PLANNING_DISPLAYS } from "./content/planning.js";
import { structurePower } from "./city.js";
import { dockHexes, dockOptions, dockRiverHexes } from "./docks.js";
import { modified } from "./extension.js";
import { groupHexes, isAdjacent, neighbors } from "./map.js";
import { geometryOf, structuresOf } from "./reach.js";
import { addBundles, gainResources, negateBundle, payResources } from "./resources.js";
import { advanceScience } from "./science.js";
import { shipSlots } from "./ships.js";
import { advanceTrackFree } from "./tracks.js";
import { structuresOn } from "./stack.js";
import { checkMainAction, type Applied } from "./turn.js";
import type {
    BookColor, BookPayment, Decision, Discipline, GameEvent, GameState, HexId, InnovationId, InnovationSpace, PlayerState,
    ResourceBundle, RuleError, Seat, Structure, StructureType,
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

/**
 * 拆城扩 27「创新板块少书」能接受哪几种付法：拿着那块回合奖励板块时最多少付 1 本，
 * 减哪一门颜色由玩家自己挑（减的那门不能减成负数；书需求本来就是 0 的不减）。
 * 返回的第一项是原价，后面每项是少付某一门之后的价钱
 */
export function innovationCostVariants(
    books: Partial<Record<BookColor, number>>, discount: number,
): Partial<Record<BookColor, number>>[] {
    const out: Partial<Record<BookColor, number>>[] = [books];
    if (discount <= 0) return out;
    const total = (Object.values(books) as number[]).reduce((sum, n) => sum + n, 0);
    if (total <= 0) return out; // 本来就不用付书：减不出负数，也就不减
    for (const color of Object.keys(books) as BookColor[]) {
        const n = books[color] ?? 0;
        if (n <= 0) continue;
        out.push({ ...books, [color]: n - Math.min(discount, n) });
    }
    return out;
}

export function validateDevelopInnovation(state: GameState, seat: Seat, tile: InnovationId, books: BookPayment): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const space = innovationSpace(state, tile);
    if (space === undefined) return "tile-unavailable";
    const p = state.players[seat];
    if (p.innovations.length >= MAX_INNOVATIONS) return "limit-reached";
    const cost = innovationCost(p, space, state.hexes);
    // 拆城扩 27：手上那块回合奖励板块让这次少付 1 本任选颜色的书
    const variants = innovationCostVariants(cost.books, innovationBookDiscountOf(p, state.options));
    if (!variants.some((variant) => isBookPaymentFor(books, variant))) return "bad-move";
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

/**
 * 船扩的"小建筑"：工坊、行会、塔楼、学校（能量值 1~2）；大学、宫殿、船厂、纪念碑算大建筑。
 * 和 ships.ts 的 TRADE_BONUS 那两档一致。小额豁免数的是自己压在别人这几座小建筑上的贸易标记
 */
const SMALL_STRUCTURES: readonly StructureType[] = ["workshop", "guild", "school", "tower"];

/** 一格在版图上算不算边缘：邻居不足 6 格（版图是锯齿边，最外圈的格子都少邻居） */
export function isEdgeHex(state: GameState, hex: HexId): boolean {
    const geo = geometryOf(state);
    const h = geo.byId[hex];
    if (h === undefined) return false;
    const dirs: [number, number][] = h.row % 2 === 0
        ? [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]]
        : [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];
    let n = 0;
    for (const [dr, dc] of dirs) {
        const row = h.row + dr;
        const col = h.col + dc;
        if (row < 0 || col < 0) continue;
        if (String.fromCharCode(65 + row) + (col + 1) in geo.byId) n++;
    }
    return n < 6;
}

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
        case "landmark": // 船扩 23：大学 / 要塞 / 船厂 / 纪念碑（中立的也算）
            return all.filter((s) => s.type === "university" || s.type === "palace"
                || s.type === "shipyard" || s.type === "monument").length;
        case "marks": // 船扩 24：自己放在版图上的贸易标记
            return Object.values(state.hexes).reduce(
                (sum, h) => sum + (h.marks ?? []).filter((m) => m === seat).length, 0,
            );
        case "edge": // 船扩 26：建在版图边缘的格子上（一格两座都算）
            return own.reduce((sum, hex) => sum + (isEdgeHex(state, hex) ? structuresOn(state.hexes[hex]).length : 0), 0);
        case "inland": // 拆城扩 33 三线建设：建在内陆（不沿海，6 个邻居都在版图内）的格子上（一格两座都算）
            return own.reduce((sum, hex) => sum + (isEdgeHex(state, hex) ? 0 : structuresOn(state.hexes[hex]).length), 0);
        case "exemptMarks": // 船扩 26 小额豁免：自己压在"别人的工坊 / 行会 / 塔楼 / 学校"上的贸易标记
            // 和"贸易得分"那张能力板块的小建筑是同一组（ships.ts 的 TRADE_BONUS：能量值 1~2 的那四种）
            return Object.values(state.hexes).reduce((sum, h) => {
                const structure = h.structure;
                if (structure === null || structure.owner === seat) return sum;
                if (!SMALL_STRUCTURES.includes(structure.type)) return sum;
                return sum + (h.marks ?? []).filter((m) => m === seat).length;
            }, 0);
        case "span": { // 船扩 27：自己最远的两座建筑之间要走几格
            let far = 0;
            for (let i = 0; i < own.length; i++) {
                for (let j = i + 1; j < own.length; j++) {
                    far = Math.max(far, spanDistance(state, own[i], own[j]));
                }
            }
            return far;
        }
    }
}

/**
 * 船扩 27 水路运输："走几格"就是把最短路线上的格子数出来——相邻两格算 1 步，河流格也算 1 格
 * （河流格不额外加步，只是别把它跳过不数）。全图都能走（不分地形、不绕路），走法取最省的那条。
 * 例：图上 G1 → H8（G1~G5、H5~H8 八座建筑里最远的两座）是 10 格
 */
function spanDistance(state: GameState, from: HexId, to: HexId): number {
    if (from === to) return 0;
    const geo = geometryOf(state);
    const best = new Map<HexId, number>([[from, 0]]);
    const queue: HexId[] = [from];
    while (queue.length > 0) {
        queue.sort((a, b) => (best.get(a) ?? 0) - (best.get(b) ?? 0));
        const hex = queue.shift()!;
        const cost = best.get(hex) ?? 0;
        if (hex === to) return cost;
        for (const next of neighbors(geo, hex)) {
            if (cost + 1 >= (best.get(next) ?? Infinity)) continue;
            best.set(next, cost + 1);
            queue.push(next);
        }
    }
    return best.get(to) ?? 0;
}

/** 按地图上的东西得几分：每个几分，或者够哪一档拿哪一档 */
export function innovationPoints(state: GameState, seat: Seat, points: NonNullable<InnovationDef["points"]>): number {
    const n = innovationCount(state, seat, points.count);
    if (points.each !== undefined) return n * points.each;
    return points.tiers!.find(([min]) => n >= min)?.[1] ?? 0;
}

/** 拆城扩 32 经贸合作：自己版图上每种建筑各几座，按表里写的分数加起来（中立的也算，拆过的格子两座都算） */
export function structurePoints(state: GameState, seat: Seat, table: NonNullable<InnovationDef["pointsByStructure"]>): number {
    const all = structuresOf(state, seat).flatMap((h) => structuresOn(state.hexes[h]));
    return all.reduce((sum, s) => sum + (table[s.type] ?? 0), 0);
}

/** seat 在学科版图上的常驻学者有几名：学者格上压着他的人（船扩 28 科学交流的 PASS 用） */
export function residentScholars(state: GameState, seat: Seat): number {
    return DISCIPLINES.reduce(
        (sum, d) => sum + (state.board.scholarSpaces[d] ?? []).filter((o) => o === seat).length, 0,
    );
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

    const vp = (def.points === undefined ? 0 : innovationPoints(state, seat, def.points))
        + (def.pointsByStructure === undefined ? 0 : structurePoints(state, seat, def.pointsByStructure));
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
    // 船扩 29 灯塔：2 个中立附楼（以后每次用一个主行动放出去）
    if (def.annexes !== undefined) player = { ...player, annexes: player.annexes + def.annexes };
    // 拆城扩 30 灯塔：立刻一次"改造并建造"，带 3 把免费铲子（铲子可以分到几格用，盖不盖工坊还是只在第一格问）
    if (def.buildSpades !== undefined && def.buildSpades > 0) {
        next.push({ id: `${id}-build`, seat, kind: "spades", spades: def.buildSpades, canBuild: true });
    }
    // 拆城扩 34 城市建设：2 座白桥（不占自己 3 座桥的名额，和"老桥"那座一样）
    for (let i = 0; i < (def.bridges ?? 0); i++) {
        next.push({ id: `${id}-bridge-${i}`, seat, kind: "bridge", neutral: true });
    }
    // 拆城扩 34 城市建设：再挑一张自己已经拿到的城市板块，领它的分数和资源（不拿钥匙、不触发建城计分）
    if (def.chooseCityTile === true) {
        const options = [...new Set(player.cityTiles)];
        if (options.length > 0) next.push({ id: `${id}-city`, seat, kind: "cityTileCopy", options });
    }
    if (def.neutral !== undefined) next.push({ id: `${id}-neutral`, seat, kind: "neutralBuilding", structure: def.neutral });
    // 船扩 29 灯塔：免费放一座白色灯塔到任意一格自家家园地形上
    if (def.place !== undefined) {
        next.push({ id: `${id}-place`, seat, kind: "placeBuilding", structure: def.place.structure, neutral: def.place.neutral });
    }
    // 船扩 28 科学交流：两门"都不到 12 级"的学科可以对调
    if (def.bonusExtra === "scienceSwap") {
        const options = DISCIPLINES
            .filter((d) => player.science[d] < SCIENCE_MAX)
            .flatMap((a, i, list) => list.slice(i + 1).map((b): [Discipline, Discipline] => [a, b]))
            .filter(([a, b]) => swapIsLegal(player, a, b));
        if (options.length > 0) next.push({ id: `${id}-swap`, seat, kind: "scienceSwap", options });
    }
    // 老桥（过去与未来扩展）：建一座白桥，不占名额；没地方建可以放弃
    if (def.bonusExtra === "whiteBridge") next.push({ id: `${id}-bridge`, seat, kind: "bridge", neutral: true });
    // 船扩 25 贸易船队：供应堆多 2 艘船（船位上限也 +2），再挑一格放个码头，两艘船跟着那个码头下水
    if (def.bonusExtra === "fleet") {
        player = { ...player, ships: (player.ships ?? 0) + 2, shipSlots: shipSlots(player) + 2 };
        const taken = dockHexes(state, state.players[seat]);
        const options = dockOptions(state, seat).filter((hex) => !taken.includes(hex));
        if (options.length > 0) {
            next.push({ id: `${id}-dock`, seat, kind: "dock", options, thenShips: 2 });
        } else {
            // 还没有空余临河建筑能压码头：先把这 1 个码头标记记在 pendingDocks 里等以后建出临河建筑自动补；若已有码头则船照常从现有码头下水
            player = { ...player, pendingDocks: (player.pendingDocks ?? 0) + 1 };
            const rivers = dockRiverHexes(state, seat);
            const count = Math.min(2, player.ships ?? 0);
            if (rivers.length > 0) {
                for (let i = 0; i < count; i++) next.push({ id: `${id}-ship-${i}`, seat, kind: "shipPlace", options: rivers });
            }
        }
    }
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
    // 船扩 25 贸易船队：航行轨也 +1 级（照常拿这一格的奖励）
    const trackAdvance = def.bonusExtra === "tracks" ? ["sailing", "terraforming"] as const
        : def.bonusExtra === "fleet" ? ["sailing"] as const
            : [];
    for (const track of trackAdvance) {
        const result = advanceTrackFree(after, seat, track, 1, `${id}-${track}`);
        after = result.state;
        events.push(...result.events);
    }
    return { state: after, events };
}

// ---------- 船扩 28 科学交流：两门学科对调 ----------

/**
 * 这两门能不能对调：两门都不到 12 级；对调以后钥匙还够——
 * 每门超过 7 级的学科都要求"别的超过 7 级的有几门"小于手上的钥匙数（science.ts 的 scienceCap 同一套规则）
 */
function swapIsLegal(p: PlayerState, a: Discipline, b: Discipline): boolean {
    if (a === b) return false;
    if (p.science[a] >= SCIENCE_MAX || p.science[b] >= SCIENCE_MAX) return false;
    const next = { ...p.science, [a]: p.science[b], [b]: p.science[a] };
    return DISCIPLINES.every((d) => {
        if (next[d] <= SCIENCE_KEY_THRESHOLD) return true;
        const keysUsed = DISCIPLINES.filter((x) => x !== d && next[x] > SCIENCE_KEY_THRESHOLD).length;
        return keysUsed < p.keys;
    });
}

export function validateScienceSwap(state: GameState, seat: Seat, a: Discipline, b: Discipline): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "scienceSwap") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) return "invalid-choice";
    return null;
}

/** 把两门学科的等级对调（书、学者、钥匙、学科板上的学者格都不动）。调用前先用 validateScienceSwap 检查 */
export function applyScienceSwap(state: GameState, seat: Seat, a: Discipline, b: Discipline): Applied {
    const p = state.players[seat];
    const aLevel = p.science[b];
    const bLevel = p.science[a];
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat
                ? { ...q, science: { ...q.science, [a]: aLevel, [b]: bLevel } }
                : q)),
            pending: state.pending.slice(1),
        },
        events: [{ type: "scienceSwapped", seat, a, b, aLevel, bLevel }],
    };
}

// ---------- 船扩 30 迁都：自己的要塞和工坊对调位置 ----------

/**
 * 能对调的组合：自己的要塞（含白色要塞）× 自己的工坊（含白色工坊），两格上都只放着一座建筑
 * （拆过的格子两座叠在一起，换位置说不清楚，先不给换）
 */
export function swapBuildingOptions(state: GameState, seat: Seat): [HexId, HexId][] {
    const single = (hex: HexId, type: string): boolean => {
        const h = state.hexes[hex];
        const mine = structuresOn(h).filter((s) => s.owner === seat && s.type === type);
        return mine.length === 1 && structuresOn(h).length === 1;
    };
    const palaces = structuresOf(state, seat)
        .filter((hex) => single(hex, "palace"));
    const workshops = structuresOf(state, seat)
        .filter((hex) => single(hex, "workshop"));
    return palaces.flatMap((a): [HexId, HexId][] => workshops.map((b) => [a, b]));
}

export function validateSwapBuilding(state: GameState, seat: Seat, a: HexId, b: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "swapBuilding") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) return "invalid-choice";
    return null;
}

/**
 * 把自己的要塞和工坊换个位置。磁场、附楼、桥、城市归属都留在原地（只有建筑本身挪），
 * 所以不会触发别人蹭魔力（规则里也明说不触发）
 */
export function applySwapBuilding(state: GameState, seat: Seat, a: HexId, b: HexId): Applied {
    const sa = state.hexes[a].structure;
    const sb = state.hexes[b].structure;
    if (sa == null || sb == null) return { state, events: [] };
    // 城市的归属跟着"格子"走（两个格子原来属于哪座城市就还在哪座城市），只换建筑本身
    const moved: Structure[] = [{ ...sb, city: sa.city }, { ...sa, city: sb.city }];
    return {
        state: {
            ...state,
            hexes: {
                ...state.hexes,
                [a]: { ...state.hexes[a], structure: moved[0] },
                [b]: { ...state.hexes[b], structure: moved[1] },
            },
            pending: state.pending.slice(1),
        },
        events: [{ type: "buildingSwapped", seat, a, b }],
    };
}

// ---------- pass ----------

/**
 * 创新板块的 pass 奖励：数自己地图上有几座某种建筑（中立的也算），每座几分或者按分档得分。
 * 商贸之路：DIY 版行会 1 / 2 / 3 / 4+ 座得 3 / 5 / 7 / 10 分；基础版每座行会 2 分
 */
export function innovationPassVp(state: GameState, seat: Seat): number {
    let vp = 0;
    for (const tile of state.players[seat].innovations) {
        const def = innovationDef(tile, state.options);
        // 船扩 28 科学交流：学科版图上的常驻学者（学者格上压着自己的人）每名 1 分
        if (def.passScholars !== undefined) {
            vp += residentScholars(state, seat) * def.passScholars;
        }
        const pass = def.pass;
        if (pass === undefined) continue;
        const count = structuresOf(state, seat)
            .flatMap((h) => structuresOn(state.hexes[h]))
            .filter((s) => s.type === pass.building).length;
        vp += pass.each !== undefined ? count * pass.each : (pass.tiers!.find(([min]) => count >= min)?.[1] ?? 0);
    }
    return vp;
}