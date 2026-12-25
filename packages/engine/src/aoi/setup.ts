// 开局：摆版图、选规划板和派系（固定组合或轮抽两种方式）、放初始工坊。
import {
    AREA_SCORE_TILES, BRIDGES_TOTAL, BUILDINGS_TOTAL, COMPETENCY_COPIES, COMPETENCY_SLOTS, DISCIPLINES, DRAFT_EXTRA, DRAFT_PLANNING, SCHOLARS_TOTAL, SCIENCE_POWER, STARTING_POWER,
    STARTING_VP,
} from "./constants.js";
import { BONUS_TILE_IDS, EXPANSION_BONUS_TILE_IDS } from "./content/bonusTiles.js";
import { EXPANSION_FACTION_IDS, FACTION_IDS, LIBELLAS_TILE_IDS, diyFactionsError, factionDef, type FactionRules } from "./content/factions.js";
import { MAPS } from "./content/maps.js";
import { EXPANSION_PALACE_TILE_IDS, PALACE_TILE_ALWAYS, PALACE_TILE_IDS } from "./content/palaceTiles.js";
import { PLANNING_DISPLAYS, PLANNING_IDS } from "./content/planning.js";
import { BOOK_ACTION_IDS, EXPANSION_BOOK_ACTION_IDS } from "./content/tiles.js";
import { FINAL_ROUND_SCORE_IDS, ROUND_SCORE_IDS, pickFinalRoundScore, pickRoundScores } from "./content/roundScores.js";
import { ALL_CITY_TILE_IDS, CITY_TILE_COPIES, CITY_TILE_IDS } from "./content/cityTiles.js";
import { COMPETENCY_IDS, EXPANSION_COMPETENCY_IDS, layCompetencies } from "./content/competencies.js";
import { EXPANSION_INNOVATION_IDS, INNOVATION_IDS, layInnovations } from "./content/innovations.js";
import { chronoDecision, occupiedError } from "./chrono.js";
import { competencyOptions } from "./competency.js";
import { factionModule, setupDoneHooks, setupLatePieces, setupMainPieces } from "./extension.js";
import { palaceModule } from "./palaceExtension.js";
import { factionOf } from "./faction.js";
import { isFuturistSetup } from "./futurist.js";
import { initialHexes, parseMap } from "./map.js";
import { addBundles, gainResources } from "./resources.js";
import { randomInt, seedFromString, shuffle } from "./rng.js";
import { neutralFaction, startingScholarSpaces } from "./twoPlayer.js";
import {
    CONTRACT_VERSION,
    type BonusTileId, type BuildingType, type CityTileId, type CompetencyId, type Decision, type DraftCategory, type DraftItem, type DraftPicks, type DraftPool,
    type Discipline, type FactionId,
    type FuturistIncomeId, type FuturistProfit30, type FuturistProfit40,
    type GameState, type HexId, type HexState, type PalaceTileId, type PlayerState, type RuleError,
    type Seat, type SetupOptions, type SetupSet, type SetupSetId, type StructureType,
} from "./types.js";

/**
 * 这局的派系随机池：官方派系（开了扩展再加上扩展的）去掉 excludedFactions 里的，后面接上勾了的登记派系。
 * 顺序不能变：同一个种子开出来的局要和以前一样（一个都不去掉时，池子和以前一模一样）
 */
export function factionPoolOf(options: Pick<SetupOptions, "expansion" | "excludedFactions" | "communityFactions">): FactionId[] {
    const excluded = options.excludedFactions ?? [];
    const official = [...FACTION_IDS, ...(options.expansion === true ? EXPANSION_FACTION_IDS : [])];
    return [...official.filter((id) => !excluded.includes(id)), ...new Set(options.communityFactions ?? [])];
}

/**
 * 这种开局方式，随机池里至少要有几个派系：
 * 固定组合 7 组各配 1 个；轮抽摆"人数 + 1"个；全摆轮抽全都摆出来，每人拿得到 1 个就行
 */
export function factionsNeeded(options: Pick<SetupOptions, "playerCount" | "setupMode">): number {
    if (options.setupMode.kind === "sets") return PLANNING_IDS.length;
    return options.playerCount + (options.setupMode.all === true ? 0 : DRAFT_EXTRA.faction);
}

/**
 * 开一局新游戏。同一个 seed 永远得到同一局。
 * contractVersion 默认为当前最新版；重放老存档时传入存档记录的 contractVersion，
 * 引擎自动按旧版规则重放（不触发新版才有的决策/结算顺序改动），保证老对局回放不受影响。
 */
export function createGame(options: SetupOptions, seed: string, contractVersion = CONTRACT_VERSION): GameState {
    const n = options.playerCount;
    if (!Number.isInteger(n) || n < 2 || n > 5) throw new Error(`人数必须是 2~5，收到 ${n}`);
    const mapDef = MAPS[options.mapId];
    if (mapDef === undefined) throw new Error(`没有这张地图：${options.mapId}`);
    // 每个派系用哪一套 DIY 版（开了"DIY@pyc"才有）：写错了不开局。没写这一项时什么都不查
    const diyError = diyFactionsError(options.diyFactions);
    if (diyError !== null) throw new Error(diyError);

    // 随机数状态只在这个函数里面变；每抽一次，rng 就换成新的状态
    let rng = seedFromString(seed);
    function take<T>(items: readonly T[]): T[] {
        const [result, next] = shuffle(items, rng);
        rng = next;
        return result;
    }

    // 随机选起始玩家，然后按座位顺时针排行动顺序
    let start: number;
    [start, rng] = randomInt(rng, n);
    const turnOrder = Array.from({ length: n }, (_, i) => (start + i) % n);

    // 两种开局方式摆的东西不一样
    // 开了过去与未来扩展：扩展的板块也混进随机池（没开时和以前一模一样）
    const expansion = options.expansion === true;
    const communityPalaces = [...new Set(options.communityPalaces ?? [])];
    for (const id of communityPalaces) if (palaceModule(id) === undefined) throw new Error(`这局要用的宫殿没有登记：${id}`);
    const otherPalaces = [
        ...PALACE_TILE_IDS,
        ...(expansion ? EXPANSION_PALACE_TILE_IDS : []),
        ...communityPalaces,
    ].filter((id) => id !== PALACE_TILE_ALWAYS);
    // 登记的派系（M7-1）：这局勾了的接在官方派系后面一起洗；一个都没勾时和以前一模一样
    for (const id of new Set(options.communityFactions ?? [])) if (factionModule(id) === undefined) throw new Error(`这局要用的派系没有登记：${id}`);
    const factionPool = factionPoolOf(options);
    // 去掉的官方派系太多时（excludedFactions）不够摆。只用官方派系、一个都不去掉时永远够
    if (factionPool.length < factionsNeeded(options)) {
        throw new Error(`派系不够：这种开局方式要 ${factionsNeeded(options)} 个，随机池里只有 ${factionPool.length} 个`);
    }
    const bonusPool = expansion ? [...BONUS_TILE_IDS, ...EXPANSION_BONUS_TILE_IDS] : BONUS_TILE_IDS;
    let setupSets: SetupSet[] = [];
    let draft: DraftPool | null = null;
    let bonusOnBoard: BonusTileId[] = [];
    let palaceTiles: PalaceTileId[] = [];
    if (options.setupMode.kind === "sets") {
        // 7 块规划板旁边各放 1 个随机派系和 1 个随机回合奖励板块；剩下 3 个回合奖励板块放到场上
        const factions = take(factionPool);
        const bonusTiles = take(bonusPool);
        setupSets = PLANNING_IDS.map((planning, i): SetupSet => ({
            id: i, planning, faction: factions[i], bonusTile: bonusTiles[i], takenBy: null,
        }));
        // 场上的个数和基础游戏一样是 3 个（开了扩展时多出来的这局不用）
        bonusOnBoard = bonusTiles.slice(PLANNING_IDS.length, BONUS_TILE_IDS.length);
        // 宫殿板块：17 号每局都在，另外随机放"人数 + 1"个，升级宫殿时再选
        palaceTiles = [PALACE_TILE_ALWAYS, ...take(otherPalaces).slice(0, n + 1)];
    } else {
        // 轮抽：4 类东西分开摆；宫殿板块不用 17 号。
        // 普通轮抽：规划板洗好摆 6 块（随机拿掉 1 种地形），别的每类随机摆"人数 + 几"个；
        // 全摆轮抽：所有能选的都摆出来，按编号排好，不用洗
        const all = options.setupMode.all === true;
        const lay = <T>(ids: readonly T[], count: number): T[] => (all ? [...ids] : take(ids).slice(0, count));
        draft = {
            planning: lay(PLANNING_IDS, DRAFT_PLANNING),
            faction: lay(factionPool, n + DRAFT_EXTRA.faction),
            bonusTile: lay(bonusPool, n + DRAFT_EXTRA.bonusTile),
            palaceTile: lay(otherPalaces, n + DRAFT_EXTRA.palaceTile),
            picks: Array.from({ length: n }, (): DraftPicks => ({
                planning: null, faction: null, bonusTile: null, palaceTile: null,
            })),
        };
    }

    // 下面三样按原来的顺序洗（洗的顺序一变，同一个种子开出来的局就不一样了）
    const bookActions = take(expansion ? [...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS] : BOOK_ACTION_IDS).slice(0, 3);
    const roundScores = pickRoundScores(take(ROUND_SCORE_IDS));
    // 终局回合计分板块不能和第 6 轮的回合计分板块是同一种建筑
    const finalRoundScore = pickFinalRoundScore(take(FINAL_ROUND_SCORE_IDS), roundScores[5]);
    // 能力板块：没开扩展时洗基础的 12 种（和以前一样）；开了扩展时连扩展的一起洗，取前 12 种，剩下的这局不用
    const competencyOrder = take(expansion ? [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS] : COMPETENCY_IDS);
    const competencyGrid = layCompetencies(competencyOrder);
    const competenciesOut = competencyOrder.slice(COMPETENCY_SLOTS);
    // 创新板块最后洗：放在别的东西后面，同一个种子开出来的局别的地方都和以前一样
    const innovationDisplay = layInnovations(take(expansion ? [...INNOVATION_IDS, ...EXPANSION_INNOVATION_IDS] : INNOVATION_IDS), n);
    // 双人局再抽一块区域计分板块，摆好中立派系（twoPlayer.ts）。放在最后抽，3~5 人局开出来的和以前一样
    const neutral = n === 2 ? neutralFaction(take(AREA_SCORE_TILES)[0], roundScores) : null;

    const state: GameState = {
        contractVersion,
        version: 0,
        options,
        rng: 0, // 最后再填，等所有随机都抽完
        round: 0,
        phase: "setup",
        turnOrder,
        nextTurnOrder: [],
        turn: null,
        pending: [],
        hexes: initialHexes(parseMap(mapDef)),
        bridges: [],
        cities: [],
        players: [], // 所有人选完之后才建立
        board: {
            setupSets,
            draft,
            powerActionsUsed: [],
            bookActions,
            bookActionsUsed: [],
            scholarSpaces: startingScholarSpaces(n === 2),
            level12: { banking: null, law: null, engineering: null, medicine: null },
            roundScores,
            finalRoundScore,
            bonusTiles: bonusOnBoard.map((id) => ({ id, coins: 1 })),
            innovationDisplay,
            competencyGrid,
            // 只记这局洗进来的那几种（没开扩展时和以前一样是基础的 12 种）；拿掉的 5 种是 0
            competenciesLeft: Object.fromEntries(
                competencyOrder.map((id) => [id, competenciesOut.includes(id) ? 0 : COMPETENCY_COPIES]),
            ) as Partial<Record<CompetencyId, number>>,
            competenciesOut,
            palaceTilesAvailable: palaceTiles,
            // 开了扩展才有扩展的城市板块（没开扩展时和以前一样只有基础的 7 种）
            cityTilesLeft: Object.fromEntries(
                (expansion ? ALL_CITY_TILE_IDS : CITY_TILE_IDS).map((id) => [id, CITY_TILE_COPIES]),
            ) as Partial<Record<CityTileId, number>>,
            neutral,
        },
        finalScores: null,
    };
    const first = options.setupMode.kind === "sets" ? nextPickSet(state) : nextDraftPick(state);
    return { ...state, rng, pending: [first!] };
}

// ---------- 方式一：固定组合 ----------

/** 选组合的顺序：从起始玩家右手边开始逆时针，也就是行动顺序倒过来 */
export function pickSetOrder(state: GameState): Seat[] {
    return [...state.turnOrder].reverse();
}

/** 下一个要选组合的决策；所有人都选完了返回 null */
function nextPickSet(state: GameState): Decision | null {
    const sets = state.board.setupSets;
    const taken = sets.filter((s) => s.takenBy !== null).length;
    const order = pickSetOrder(state);
    if (taken >= order.length) return null;
    const seat = order[taken];
    return {
        id: `pickSet-${seat}`,
        seat,
        kind: "pickSet",
        options: sets.filter((s) => s.takenBy === null).map((s) => s.id),
    };
}

export function validatePickSet(state: GameState, seat: Seat, setId: SetupSetId): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "pickSet") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(setId)) return "invalid-choice";
    return null;
}

/** 选一组。调用前先用 validatePickSet 检查 */
export function applyPickSet(state: GameState, seat: Seat, setId: SetupSetId): GameState {
    const setupSets = state.board.setupSets.map((s) => (s.id === setId ? { ...s, takenBy: seat } : s));
    const next: GameState = { ...state, board: { ...state.board, setupSets } };

    const decision = nextPickSet(next);
    if (decision !== null) return { ...next, pending: [decision] };

    // 所有人都选完了：按座位建立玩家，然后开始放初始工坊
    const players = Array.from({ length: state.options.playerCount }, (_, s) =>
        createPlayer(s, setupSets.find((set) => set.takenBy === s)!, state.options),
    );
    return startInitialWorkshops({ ...next, players });
}

// ---------- 方式二：轮抽 ----------

/** 轮抽的 4 类东西；每人每类拿 1 个，所以一共绕 4 圈 */
export const DRAFT_CATEGORIES: readonly DraftCategory[] = ["planning", "faction", "bonusTile", "palaceTile"];

/**
 * 轮抽每一步轮到谁。按开局设置里的 order 排；
 * 以后要加别的顺序，就在 DraftOrder 类型里加一个名字，再在这里加一个 case。
 */
export function draftOrder(state: GameState): Seat[] {
    const mode = state.options.setupMode;
    if (mode.kind !== "draft") return [];
    const t = state.turnOrder;
    switch (mode.order) {
        case "snake":
        case "reverseSnake": {
            // 蛇形 1-2-3, 3-2-1, 1-2-3, 3-2-1；逆序蛇形从后手开始：3-2-1, 1-2-3, 3-2-1, 1-2-3
            const first = mode.order === "snake" ? t : [...t].reverse();
            const result: Seat[] = [];
            for (let lap = 0; lap < DRAFT_CATEGORIES.length; lap++) {
                result.push(...(lap % 2 === 0 ? first : [...first].reverse()));
            }
            return result;
        }
        default: {
            const unhandled: never = mode.order;
            return unhandled;
        }
    }
}

/** 这个座位现在能拿的东西：自己还没拿过的类别里，池子中剩下的 */
export function draftOptions(pool: DraftPool, seat: Seat): DraftItem[] {
    const mine = pool.picks[seat];
    const items: DraftItem[] = [];
    if (mine.planning === null) for (const id of pool.planning) items.push({ category: "planning", id });
    if (mine.faction === null) for (const id of pool.faction) items.push({ category: "faction", id });
    if (mine.bonusTile === null) for (const id of pool.bonusTile) items.push({ category: "bonusTile", id });
    if (mine.palaceTile === null) for (const id of pool.palaceTile) items.push({ category: "palaceTile", id });
    return items;
}

/** 已经拿了几样：数每个人手上不是 null 的格子，不用另外记 */
function draftPicksMade(pool: DraftPool): number {
    return pool.picks.reduce((sum, p) => sum + DRAFT_CATEGORIES.filter((c) => p[c] !== null).length, 0);
}

function nextDraftPick(state: GameState): Decision | null {
    const pool = state.board.draft!;
    const order = draftOrder(state);
    const k = draftPicksMade(pool);
    if (k >= order.length) return null;
    const seat = order[k];
    return { id: `draftPick-${k}`, seat, kind: "draftPick", options: draftOptions(pool, seat) };
}

export function validateDraftPick(state: GameState, seat: Seat, item: DraftItem): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "draftPick") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.some((o) => o.category === item.category && o.id === item.id)) return "invalid-choice";
    return null;
}

/** 把一样东西从池子里拿走，记到这个座位名下 */
function takeFromPool(pool: DraftPool, seat: Seat, item: DraftItem): DraftPool {
    const picks = [...pool.picks];
    const mine = picks[seat];
    switch (item.category) {
        case "planning":
            picks[seat] = { ...mine, planning: item.id };
            return { ...pool, picks, planning: pool.planning.filter((id) => id !== item.id) };
        case "faction":
            picks[seat] = { ...mine, faction: item.id };
            return { ...pool, picks, faction: pool.faction.filter((id) => id !== item.id) };
        case "bonusTile":
            picks[seat] = { ...mine, bonusTile: item.id };
            return { ...pool, picks, bonusTile: pool.bonusTile.filter((id) => id !== item.id) };
        case "palaceTile":
            picks[seat] = { ...mine, palaceTile: item.id };
            return { ...pool, picks, palaceTile: pool.palaceTile.filter((id) => id !== item.id) };
    }
}

/** 拿一样东西。调用前先用 validateDraftPick 检查 */
export function applyDraftPick(state: GameState, seat: Seat, item: DraftItem): GameState {
    const pool = takeFromPool(state.board.draft!, seat, item);
    const next: GameState = { ...state, board: { ...state.board, draft: pool } };

    const decision = nextDraftPick(next);
    if (decision !== null) return { ...next, pending: [decision] };

    // 所有人都拿完了：按座位建立玩家，宫殿板块先拿在手上（宫殿建好后才生效）
    const players = pool.picks.map((p, s) => ({
        ...createPlayer(s, { planning: p.planning!, faction: p.faction!, bonusTile: p.bonusTile! }, state.options),
        palaceTile: p.palaceTile,
    }));
    // 剩下的回合奖励板块放到场上，各放 1 金币；其他剩下的收回盒子。
    // 全摆轮抽剩下的多：随机抽 3 块放到场上（和别的开局方式一样，场上比人数多 3 块）
    let onBoard = pool.bonusTile;
    let rng = state.rng;
    if (onBoard.length > DRAFT_EXTRA.bonusTile) {
        [onBoard, rng] = shuffle(onBoard, rng);
        onBoard = onBoard.slice(0, DRAFT_EXTRA.bonusTile);
    }
    const leftover: DraftPool = { ...pool, bonusTile: [] };
    const board = { ...next.board, draft: leftover, bonusTiles: onBoard.map((id) => ({ id, coins: 1 })) };
    return startInitialWorkshops({ ...next, rng, board, players });
}

// ---------- 建立玩家 ----------

/** 建立一个玩家需要知道的三样东西 */
export type SetupChoice = Pick<SetupSet, "planning" | "faction" | "bonusTile">;

/** 根据选到的规划板、派系、回合奖励板块建立玩家：开局资源 = 规划板 + 派系。rules 是这局的两个开关（派系强化包、DIY 平衡） */
export function createPlayer(seat: Seat, choice: SetupChoice, rules: FactionRules & Pick<SetupOptions, "bots"> = {}): PlayerState {
    const display = PLANNING_DISPLAYS[choice.planning];
    const faction = factionDef(choice.faction, rules);
    const science = { banking: 0, law: 0, engineering: 0, medicine: 0 };
    for (const d of DISCIPLINES) {
        science[d] = (display.startScience[d] ?? 0) + (faction.startScience[d] ?? 0);
    }
    const blank: PlayerState = {
        seat,
        faction: choice.faction,
        planning: choice.planning,
        homeTerrain: choice.planning,
        vp: STARTING_VP,
        coins: 0,
        tools: 0,
        scholars: 0,
        scholarsInSupply: SCHOLARS_TOTAL,
        books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        power: STARTING_POWER[choice.planning],
        bridges: BRIDGES_TOTAL,
        sailing: display.startSailing,
        terraforming: 0,
        science,
        keys: 0,
        buildingsLeft: { ...BUILDINGS_TOTAL },
        palaceTile: null,
        innovations: [],
        competencies: [],
        cityTiles: [],
        bonusTile: choice.bonusTile,
        specialsUsed: [],
        annexes: faction.startAnnexes,
        unlocks: 0,
        passed: false,
        // 蜻蜓人（过去与未来扩展）：4 块专属能力板块放在身边
        ...(faction.libellas === true ? { libellasTiles: [...LIBELLAS_TILE_IDS] } : {}),
        // 派系一直有的航行值 +N（僧侣 pyc）：记在玩家身上，算航行值时加（reach.ts 的 sailingValue）。没有这一项的派系不写
        ...((faction.sailingBonus ?? 0) > 0 ? { sailingBonus: faction.sailingBonus } : {}),
        ...botFree(rules.bots, seat),
    };
    // 开局的学科等级（规划板 + 派系，比如航海家法律 3 级）也算"升上去的"：经过 3、5、7 级的能量格照样拿（startSciencePower）
    // 任选颜色的书（荒地）在这里先不加，放完工坊后再让玩家选
    const power = startSciencePower(science);
    return gainResources(blank, addBundles(addBundles(display.start, faction.start), power > 0 ? { power } : {})).player;
}

/** 开局学科等级经过的能量格加起来（从 0 级升到开局等级时经过的 3、5、7、12 级），和后来在学科轨上前进时拿的一样 */
export function startSciencePower(science: Record<Discipline, number>): number {
    let power = 0;
    for (const d of DISCIPLINES) {
        for (let level = 1; level <= science[d]; level++) power += SCIENCE_POWER[level] ?? 0;
    }
    return power;
}

/** 这个座位的电脑开了哪几个规则开关（SetupOptions.bots），写成 PlayerState.free；一个都没开就什么都不加 */
function botFree(bots: SetupOptions["bots"], seat: Seat): Pick<PlayerState, "free"> {
    const bot = bots?.find((b) => b.seat === seat);
    if (bot === undefined || (bot.freeResources !== true && bot.freeTracks !== true)) return {};
    return { free: { ...(bot.freeResources === true ? { resources: true } : {}), ...(bot.freeTracks === true ? { tracks: true } : {}) } };
}

// ---------- 放初始工坊 ----------

/**
 * 放初始工坊的顺序：按行动顺序每人放一个，再倒过来每人放一个。僧侣不放工坊。奥马尔的中立塔见 setupPlacementOrder。
 * 登记的派系（M7-1）看自己的摆放单（setupMainPieces）：0 件的整个跳过，只有 1 件的第二圈不放
 */
export function initialWorkshopOrder(state: GameState): Seat[] {
    const pieces = (seat: Seat) => setupMainPieces(factionOf(state, seat)).length;
    const first = state.turnOrder.filter((seat) => pieces(seat) >= 1);
    const second = [...state.turnOrder].reverse().filter((seat) => pieces(seat) >= 2);
    return [...first, ...second];
}

/**
 * 开局放置的顺序：放初始工坊的顺序（initialWorkshopOrder），后面再给奥马尔加一次（他一共放 3 次：2 座工坊、1 座中立塔）。
 * 奥马尔每次轮到都可以自己选这次放工坊还是放塔，塔占掉一次放置的机会
 */
export function setupPlacementOrder(state: GameState): Seat[] {
    const towers = state.turnOrder.filter((seat) => factionOf(state, seat).setup === "tower");
    return [...initialWorkshopOrder(state), ...towers];
}

/** seat 开局已经放了几座自己的建筑：从规划板上少了几座算出来，不用另外记（官方派系在蛇形顺序里放的都是工坊） */
function piecesPlacedBy(state: GameState, seat: Seat): number {
    const left = state.players[seat].buildingsLeft;
    return (Object.keys(BUILDINGS_TOTAL) as BuildingType[]).reduce((sum, type) => sum + BUILDINGS_TOTAL[type] - left[type], 0);
}

/** seat 已经放了几座初始工坊（登记的派系：摆放单 main 里已经放了几件） */
function workshopsPlacedBy(state: GameState, seat: Seat): number {
    return Math.min(piecesPlacedBy(state, seat), setupMainPieces(factionOf(state, seat)).length);
}

/**
 * seat 的摆放单 main 里还没放的那几件，按摆放单的顺序（M7-4）。已经放了哪几种从规划板上少了几座算出来，
 * 所以放的先后可以和摆放单不一样（圣禽族可以先放行会）
 */
function remainingSetupPieces(state: GameState, seat: Seat): BuildingType[] {
    const left = state.players[seat].buildingsLeft;
    const placed = Object.fromEntries((Object.keys(BUILDINGS_TOTAL) as BuildingType[]).map((t) => [t, BUILDINGS_TOTAL[t] - left[t]])) as Record<BuildingType, number>;
    const out: BuildingType[] = [];
    for (const piece of setupMainPieces(factionOf(state, seat))) {
        if (placed[piece] > 0) placed[piece] -= 1;
        else out.push(piece);
    }
    return out;
}

/** seat 这次在蛇形顺序里不挑的话放哪种建筑：官方派系都是工坊，登记的派系是摆放单里剩下的第一件 */
export function nextSetupPiece(state: GameState, seat: Seat): BuildingType {
    return remainingSetupPieces(state, seat)[0] ?? "workshop";
}

/** seat 这次能挑哪几种建筑来放（M7-4）：摆放单里还没放的，去掉重复的。只有一种时不用挑 */
export function setupPieceChoices(state: GameState, seat: Seat): BuildingType[] {
    return [...new Set(remainingSetupPieces(state, seat))];
}

/** 已经放了几次：所有人放的初始工坊，加上奥马尔放的中立塔 */
function placementsDone(state: GameState): number {
    const workshops = state.players.reduce((sum, p) => sum + workshopsPlacedBy(state, p.seat), 0);
    const towers = state.players.filter((p) => setupTowerPlaced(state, p.seat)).length;
    return workshops + towers;
}

function nextInitialWorkshop(state: GameState): Decision | null {
    const order = setupPlacementOrder(state);
    const k = placementsDone(state);
    if (k >= order.length) return null;
    return { id: `initialWorkshop-${k}`, seat: order[k], kind: "initialWorkshop" };
}

/** 未来人（过去与未来扩展）还没摆收入板块、利润板块：排一个摆板块的决策；不用摆返回 null */
function nextFuturistSetup(state: GameState): Decision | null {
    const seat = state.turnOrder.find((s) => factionOf(state, s).futurist === true && state.players[s].futurist === undefined);
    return seat === undefined ? null : { id: `futurist-setup-${seat}`, seat, kind: "futuristSetup" };
}

/**
 * 两种开局方式选完后都从这里接着走：未来人先摆好板块，然后开始放初始工坊。
 * 没有人要放初始工坊时（登记的派系可以不放工坊，比如 2 人局一边僧侣、一边熔岩族），直接去放后面的建筑
 */
function startInitialWorkshops(state: GameState): GameState {
    const decision = nextFuturistSetup(state) ?? nextInitialWorkshop(state);
    return decision === null ? continueSetup(state) : { ...state, pending: [decision] };
}

export function validateFuturistSetup(
    state: GameState, seat: Seat, income: FuturistIncomeId[], profit30: FuturistProfit30, profit40: FuturistProfit40,
): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "futuristSetup") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return isFuturistSetup(income, profit30, profit40) ? null : "invalid-choice";
}

/** 未来人摆好板块，接着开始放初始工坊。调用前先用 validateFuturistSetup 检查 */
export function applyFuturistSetup(
    state: GameState, seat: Seat, income: FuturistIncomeId[], profit30: FuturistProfit30, profit40: FuturistProfit40,
): GameState {
    const players = state.players.map((p) => (p.seat === seat ? { ...p, futurist: { income: [...income], profit30, profit40 } } : p));
    return startInitialWorkshops({ ...state, players });
}

/** 奥马尔的中立塔放了没有 */
function setupTowerPlaced(state: GameState, seat: Seat): boolean {
    return Object.values(state.hexes).some((h) => h.structure?.owner === seat && h.structure.type === "tower");
}

/** 这次放置能不能放中立塔：奥马尔、塔还没放 */
export function canPlaceSetupTower(state: GameState, seat: Seat): boolean {
    return factionOf(state, seat).setup === "tower" && !setupTowerPlaced(state, seat);
}

/** 这次放置能不能放工坊：一般都能；奥马尔的 2 座工坊放完了，最后一次只能放塔 */
export function canPlaceSetupWorkshop(state: GameState, seat: Seat): boolean {
    const allowed = initialWorkshopOrder(state).filter((x) => x === seat).length;
    return workshopsPlacedBy(state, seat) < allowed;
}

/**
 * 开局放置的一次：放初始工坊，或者（structure 是 "tower"，奥马尔）放中立塔。
 * structure 写了别的建筑（M7-4）：放摆放单里还没放的那一种（圣禽族挑这次放工坊还是行会）。
 * 都放在空的家园地形格上
 */
export function validateInitialWorkshop(state: GameState, seat: Seat, hex: HexId, structure?: StructureType): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "initialWorkshop") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const tower = structure === "tower";
    if (tower ? !canPlaceSetupTower(state, seat) : !canPlaceSetupWorkshop(state, seat)) return "invalid-choice";
    if (!tower && structure !== undefined && !setupPieceChoices(state, seat).includes(structure as BuildingType)) return "invalid-choice";
    const h = state.hexes[hex];
    if (h === undefined) return "invalid-choice"; // 不存在的格子，或者是河流
    const occupied = occupiedError(state, seat, hex); // 有建筑，或者有别人的时间旅行板块（未来人开局放的）
    if (occupied !== null) return occupied;
    if (h.terrain !== state.players[seat].homeTerrain) return "not-home-terrain";
    return null;
}

/**
 * 放一个初始工坊（不花钱、不吸能）。登记的派系放 structure 写的那种，不写就放 nextSetupPiece 那种（M7-4）。
 * 调用前先用 validateInitialWorkshop 检查
 */
export function applyInitialWorkshop(state: GameState, seat: Seat, hex: HexId, structure?: BuildingType): GameState {
    const type = structure ?? nextSetupPiece(state, seat);
    const hexes: Record<HexId, HexState> = {
        ...state.hexes,
        [hex]: {
            ...state.hexes[hex],
            structure: { owner: seat, type, neutral: false, annex: false, city: null },
        },
    };
    const players = state.players.map((p) =>
        p.seat === seat ? { ...p, buildingsLeft: { ...p.buildingsLeft, [type]: p.buildingsLeft[type] - 1 } } : p,
    );
    const next: GameState = { ...state, hexes, players };

    const decision = nextInitialWorkshop(next);
    if (decision !== null) return { ...next, pending: [decision] };
    return continueSetup(next);
}

/**
 * 奥马尔这次放置选了中立塔：塔放下（中立的，不从规划板上拿），占掉这一次，接着轮到下一个人放。
 * 调用前先用 validateInitialWorkshop(…, true) 检查
 */
export function applySetupTower(state: GameState, seat: Seat, hex: HexId): GameState {
    const next: GameState = {
        ...state,
        hexes: {
            ...state.hexes,
            [hex]: { ...state.hexes[hex], structure: { owner: seat, type: "tower", neutral: true, annex: false, city: null } },
        },
    };
    const decision = nextInitialWorkshop(next);
    if (decision !== null) return { ...next, pending: [decision] };
    return continueSetup(next);
}

/**
 * 初始工坊都放完以后，还要放的建筑（M3-5）：僧侣的大学。
 * 奥马尔的中立塔现在排在放置顺序里（setupPlacementOrder），一般走到这里已经放了；没放的话（老存档）这里补上
 * 都放在任意一个空的家园地形格上（placeBuilding 决策），不能放弃。都放完了返回 null
 */
function nextSetupBuilding(state: GameState): Decision | null {
    for (const kind of ["tower", "university"] as const) {
        for (const seat of state.turnOrder) {
            if (factionOf(state, seat).setup !== kind) continue;
            if (kind === "tower") {
                if (!setupTowerPlaced(state, seat)) return { id: `setup-tower-${seat}`, seat, kind: "placeBuilding", structure: "tower", neutral: true };
            } else if (state.players[seat].buildingsLeft.university > 0) {
                return { id: `setup-university-${seat}`, seat, kind: "placeBuilding", structure: "university" };
            }
        }
    }
    // 登记的派系（M7-1）：摆放单 late 里的建筑，按行动顺序一件一件放。放到第几件了，从规划板上少了几座算出来
    for (const seat of state.turnOrder) {
        const faction = factionOf(state, seat);
        const late = setupLatePieces(faction);
        if (late.length === 0) continue;
        const done = piecesPlacedBy(state, seat) - setupMainPieces(faction).length - (faction.setup === "university" ? 1 : 0);
        if (done < late.length) return { id: `setup-late-${seat}-${done}`, seat, kind: "placeBuilding", structure: late[done] };
    }
    return null;
}

/** 开局摆放的下一步：还有奥马尔的塔、僧侣的大学要放就放，都放完了就结束开局设置 */
export function continueSetup(state: GameState): GameState {
    const decision = nextSetupBuilding(state);
    return decision === null ? finishSetup(state) : { ...state, pending: [decision] };
}

/**
 * 建筑都放完了：开局设置结束，进入第 1 轮的收入阶段。
 * 开局时要自己选的东西排进待决策队列。最前面是未来人的时间旅行板块，然后按行动顺序：
 *  - 荒地：1 本任选颜色的书
 *  - 蜥蜴（DIY 版还有僧侣）：任选学科前进 1 级
 *  - 发明家、僧侣（建了大学）：选一块能力板块
 *  - 河流守卫（过去与未来扩展）：免费建一座桥
 *  - 沙漠：1 把免费铲子，不能顺带建工坊
 */
function finishSetup(state: GameState): GameState {
    const pending: Decision[] = [];
    // 未来人（过去与未来扩展）：别的开局能力之前，先拿 1 个时间旅行板块并放下
    for (const seat of state.turnOrder) {
        if (factionOf(state, seat).futurist === true) pending.push(chronoDecision(`setup-chrono-${seat}`, seat));
    }
    for (const seat of state.turnOrder) {
        const p = state.players[seat];
        const display = PLANNING_DISPLAYS[p.planning];
        const faction = factionOf(state, seat);
        const books = (display.start.books?.gray ?? 0) + (faction.start.books?.gray ?? 0);
        if (books > 0) pending.push({ id: `setup-book-${seat}`, seat, kind: "bookColor", count: books });
        for (let i = 0; i < faction.scienceChoices; i++) {
            pending.push({ id: `setup-level-${seat}-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
        if (faction.setup === "competency" || faction.setup === "university") {
            pending.push({ id: `setup-competency-${seat}`, seat, kind: "competency", options: competencyOptions(state, seat) });
        }
        // 河流守卫（过去与未来扩展）：免费建一座桥。排在沙漠的铲子前面，铲子就能用到桥对面
        if (faction.setupBridge === true) pending.push({ id: `setup-bridge-${seat}`, seat, kind: "bridge" });
        if (display.startSpades > 0) {
            pending.push({ id: `setup-spade-${seat}`, seat, kind: "spades", spades: display.startSpades, canBuild: false });
        }
    }
    return setupDoneHooks({ ...state, round: 1, phase: "income", pending });
}