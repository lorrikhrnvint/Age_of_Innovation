// 通用局面特征提取器（训练导出与线上纯 TS 推理 100% 共用，彻底消除 Train-Serve Skew）。
// 包含：
//  1. 官方专属 ID 条件掩码（Official-ID Conditional Masking）：扩展 / DIY 改动 / 民间派系自动置 0 并激活 unknown 位
//  2. 人数无关的对手聚合（[对手均值 Mean, 最高分对手 Max]）：天然兼容 2~5 人局
//  3. 已 pass 座位的活跃手牌资源显式解耦（乘 0），根治"揣满手资源提前 pass"的离线估值盲区
//  4. 置信度门控系数 confidenceAlpha(state) 与零和中心化基线 evaluateRelativeAll(state, weights)
import {
    BOOK_ACTION_IDS, BONUS_TILE_IDS, COMPETENCY_IDS, DISCIPLINES,
    DIY_BOOK_ACTIONS, DIY_BONUS_TILES, DIY_COMPETENCIES, DIY_FACTIONS, DIY_PALACE_TILES,
    DIY_PALACE_TILE_INCOME, FACTION_IDS, FINAL_ROUND_SCORE_IDS_BASE, INNOVATIONS_BASE, INNOVATION_IDS,
    LAST_ROUND, PALACE_TILE_IDS, PLANNING_IDS, ROUND_SCORE_TILES, SCIENCE_KEY_THRESHOLD,
    activePalace, bonusTileDef, bonusTileModule, competencyDef, expansionOf, geometryOf, incomeOf, isAdjacent, largestArea, reachRange,
    resourceValue, scienceBonusOf, shipsOf, toolsPerSpade,
    type BookActionId, type BonusTileId, type CityTileId, type CompetencyId, type FactionId, type GameState,
    type HexId, type InnovationId, type OfficialFactionId, type PalaceTileId, type PowerActionId,
    type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { evaluate, scoresNow } from "../evaluate/evaluate.js";
import { expansionCost, thisRoundVp } from "../evaluate/expansion.js";
import { roundSpecialSources } from "../evaluate/longTerm.js";
import { cityProgress } from "../evaluate/potential.js";
import { futureRoundVp } from "../evaluate/roundAhead.js";
import type { Weights } from "../evaluate/weights.js";

const POWER_ACTION_LIST: readonly PowerActionId[] = [
    "bridge", "scholar", "tools2", "coins7", "spade1", "spade2",
];

/**
 * 城市板块那一列（7 + 1 unknown）是按基础 7 种训练的，权重文件把维度写死了 267。
 * 船扩后来加的两种（ships、sailing）不进这一列，按"不认识的城市板块"那个位置算，维度才不会变
 */
export const TRAINED_CITY_TILES: readonly CityTileId[] = ["tools", "spades", "books", "coins", "levels", "power", "scholar"];

const BASE_FACTION_SET = new Set<string>(FACTION_IDS);
const BASE_PALACE_SET = new Set<number>(PALACE_TILE_IDS);
const BASE_COMP_SET = new Set<string>(COMPETENCY_IDS);
const BASE_INNOV_SET = new Set<string>(INNOVATION_IDS);
const BASE_BONUS_SET = new Set<string>(BONUS_TILE_IDS);
const BASE_BOOK_ACT_SET = new Set<string>(BOOK_ACTION_IDS);

/** 判断派系是否属于官方基础 12 派系且本局未被 DIY 修改 */
export function isOfficialUnmodifiedFaction(faction: FactionId, options: SetupOptions): faction is OfficialFactionId {
    if (!BASE_FACTION_SET.has(faction)) return false;
    const fid = faction as OfficialFactionId;
    if (options.diyFactions !== undefined) {
        return options.diyFactions[fid] === undefined;
    }
    if (options.diyBalance === true && fid in DIY_FACTIONS) {
        return false;
    }
    return true;
}

/** 判断宫殿板块是否属于官方基础 1~17 号且本局未被 DIY 修改 */
export function isOfficialUnmodifiedPalace(tile: PalaceTileId | null, options: SetupOptions): tile is PalaceTileId {
    if (tile === null || !BASE_PALACE_SET.has(tile)) return false;
    if (options.diyTiles === true && (tile in DIY_PALACE_TILES || tile in DIY_PALACE_TILE_INCOME)) {
        return false;
    }
    return true;
}

/** 判断能力板块是否属于官方基础 12 块且本局未被 DIY 修改 */
export function isOfficialUnmodifiedCompetency(tile: CompetencyId, options: SetupOptions): boolean {
    if (!BASE_COMP_SET.has(tile)) return false;
    if (options.diyTiles === true && tile in DIY_COMPETENCIES) return false;
    return true;
}

/** 判断创新板块是否属于官方基础 18 块且本局未被 DIY 平衡修改 */
export function isOfficialUnmodifiedInnovation(tile: InnovationId, options: SetupOptions): boolean {
    if (!BASE_INNOV_SET.has(tile)) return false;
    if (options.diyBalance === true && tile in INNOVATIONS_BASE) return false;
    // 高等学院（学院）：碰了任何一个 DIY 包（含只开 DIY@pyc）就不是官方那 5 分了，算"改过"
    if (tile === "colleges" && options.diyFactions !== undefined) return false;
    return true;
}

/** 判断轮次奖励板块是否属于官方基础 10 块且本局未被 DIY 修改 */
export function isOfficialUnmodifiedBonusTile(tile: BonusTileId | null, options: SetupOptions): tile is BonusTileId {
    if (tile === null || !BASE_BONUS_SET.has(tile)) return false;
    if (options.diyTiles === true && tile in DIY_BONUS_TILES) return false;
    return true;
}

/** 判断书本行动是否属于官方基础 6 项且本局未被 DIY / 船扩修改 */
export function isOfficialUnmodifiedBookAction(id: BookActionId, options: SetupOptions): boolean {
    if (!BASE_BOOK_ACT_SET.has(id)) return false;
    if ((options.diyTiles === true || options.ships === true) && id in DIY_BOOK_ACTIONS) return false;
    return true;
}

/**
 * 置信度门控 α(s)：
 *  - 标准 4 人主配置（基础大地图 aoi-base、无扩展、无 DIY、无民间派系、无作弊电脑开关）返回 1.0
 *  - 扩展 / DIY / 民间派系 / 2,3,5 人局 / 小地图等场景自动收敛为 0.65，由现有 evaluate 稳住下限
 */
export function confidenceAlpha(state: GameState): number {
    const opt = state.options;
    if (opt.playerCount !== 4) return 0.65;
    if (opt.mapId !== "aoi-base") return 0.65;
    if (opt.expansion === true || opt.ships === true) return 0.65;
    if (opt.diyBalance === true || opt.diyTiles === true) return 0.65;
    if (opt.diyFactions !== undefined && Object.keys(opt.diyFactions).length > 0) return 0.65;
    if ((opt.communityPalaces?.length ?? 0) > 0) return 0.65;
    for (const p of state.players) {
        if (!BASE_FACTION_SET.has(p.faction)) return 0.65;
        if (p.free?.resources === true || p.free?.tracks === true) return 0.65;
    }
    return 1.0;
}

/**
 * 计算场上所有座位零和中心化后的 AI+ 相对估值：
 *   E_rel(s, i) = E_AI+(s, i) - mean_{j != i} E_AI+(s, j)
 */
export function evaluateRelativeAll(state: GameState, weights: Weights): number[] {
    const n = state.players.length;
    if (n <= 1) return state.players.map((p) => evaluate(state, p.seat, weights).total);
    const raw = state.players.map((p) => evaluate(state, p.seat, weights).total);
    const sumAll = raw.reduce((a, b) => a + b, 0);
    return raw.map((v) => v - (sumAll - v) / (n - 1));
}

export function evaluateRelative(state: GameState, seat: Seat, weights: Weights): number {
    return evaluateRelativeAll(state, weights)[seat] ?? 0;
}

function clampFinite(v: number, lo = -10, hi = 10): number {
    if (!Number.isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
}

interface SeatSummary {
    nowScore: number;
    vp: number;
    passed: number;
    coins: number;
    tools: number;
    scholars: number;
    booksTotal: number;
    powerTotal: number;
    powerBowl2: number;
    powerBowl3: number;
    endgameResVp: number;
    incCoins: number;
    incTools: number;
    incPower: number;
    incScholars: number;
    incBooks: number;
    incTotal: number;
    sciSum: number;
    sciMin: number;
    sciMax: number;
    sci9Plus: number;
    sci12: number;
    freeKeys: number;
    sailing: number;
    reach: number;
    terraforming: number;
    spadeToolDiscount: number;
    workshops: number;
    guilds: number;
    schools: number;
    hasPalace: number;
    universities: number;
    monuments: number;
    towers: number;
    annexes: number;
    totalBuildings: number;
    citiesCount: number;
    bridgesCount: number;
    area: number;
    cityProg: number;
    innovCount: number;
    compCount: number;
}

function summarizeSeat(state: GameState, seat: Seat, nowScores: readonly number[]): SeatSummary {
    const p = state.players[seat];
    const booksTotal = DISCIPLINES.reduce((acc, d) => acc + p.books[d], 0);
    const powerTotal = p.power[0] + p.power[1] + p.power[2];
    const endgameCoins = resourceValue(p) + Math.floor(p.power[1] / 2);
    const endgameResVp = p.free?.resources === true ? 0 : Math.floor(endgameCoins / 5);

    const inc = incomeOf(p, state.options, state.bridges, state.hexes);
    const incCoins = inc.coins ?? 0;
    const incTools = inc.tools ?? 0;
    const incPower = inc.power ?? 0;
    const incScholars = inc.scholars ?? 0;
    const incBooks = (inc.books?.gray ?? 0) + DISCIPLINES.reduce((s, d) => s + (inc.books?.[d] ?? 0), 0);
    const incTotal = incCoins + incTools * 2 + incPower * 0.5 + incScholars * 3 + incBooks * 2.5;

    const sciVals = DISCIPLINES.map((d) => p.science[d]);
    const sciSum = sciVals.reduce((a, b) => a + b, 0);
    const sciMin = Math.min(...sciVals);
    const sciMax = Math.max(...sciVals);
    const sci9Plus = sciVals.filter((v) => v >= 9).length;
    const sci12 = sciVals.filter((v) => v >= 12).length;
    const keysUsed = sciVals.filter((v) => v > SCIENCE_KEY_THRESHOLD).length;
    const freeKeys = p.keys - keysUsed;

    let workshops = 0;
    let guilds = 0;
    let schools = 0;
    let hasPalace = 0;
    let universities = 0;
    let monuments = 0;
    let towers = 0;
    let annexes = 0;
    for (const h of Object.values(state.hexes)) {
        const st = h.structure;
        if (!st || st.owner !== seat) continue;
        if (st.type === "workshop") workshops++;
        else if (st.type === "guild") guilds++;
        else if (st.type === "school") schools++;
        else if (st.type === "palace") hasPalace = 1;
        else if (st.type === "university") universities++;
        else if (st.type === "monument") monuments++;
        else if (st.type === "tower") towers++;
        if (st.annex) annexes++;
    }
    const totalBuildings = workshops + guilds + schools + hasPalace + universities + monuments + towers;
    const bridgesCount = state.bridges.filter((b) => b.owner === seat).length;

    return {
        nowScore: nowScores[seat] ?? p.vp,
        vp: p.vp,
        passed: p.passed ? 1 : 0,
        coins: p.coins,
        tools: p.tools,
        scholars: p.scholars,
        booksTotal,
        powerTotal,
        powerBowl2: p.power[1],
        powerBowl3: p.power[2],
        endgameResVp,
        incCoins,
        incTools,
        incPower,
        incScholars,
        incBooks,
        incTotal,
        sciSum,
        sciMin,
        sciMax,
        sci9Plus,
        sci12,
        freeKeys,
        sailing: p.sailing,
        reach: reachRange(p),
        terraforming: p.terraforming,
        spadeToolDiscount: 3 - toolsPerSpade(p),
        workshops,
        guilds,
        schools,
        hasPalace,
        universities,
        monuments,
        towers,
        annexes,
        totalBuildings,
        citiesCount: p.cityTiles.length,
        bridgesCount,
        area: largestArea(state, seat),
        cityProg: cityProgress(state, seat),
        innovCount: p.innovations.length,
        compCount: p.competencies.length,
    };
}

/**
 * TurnResidualNet 输入特征总维数：
 *  - Block 1（全局与回合进度）：36 维
 *  - Block 2（本方连续特征，含已 pass 手牌解耦）：65 维
 *  - Block 3（对手 Mean + Max 聚合连续特征）：44 维
 *  - Block 4（官方专属 ID 条件掩码编码）：122 维
 *  合计 = 267 维
 */
export const COMMON_FEATURE_DIM = 267;

interface PrecomputedBoardContext {
    nowScores: number[];
    summaries: SeatSummary[];
    geo: ReturnType<typeof geometryOf>;
    structHexesBySeat: Array<Array<{ hx: HexId; isWorkshop: boolean }>>;
    allStructHexes: Array<{ hx: HexId; owner: Seat }>;
    spatialBySeat: Array<{ adjOppStructs: number; cheapGuildSites: number } | undefined>;
}

const boardContextCache = new WeakMap<GameState, PrecomputedBoardContext>();

function buildBoardContext(state: GameState): PrecomputedBoardContext {
    const cached = boardContextCache.get(state);
    if (cached !== undefined) return cached;
    const n = state.players.length;
    const nowScores = scoresNow(state);
    const summaries = state.players.map((pl) => summarizeSeat(state, pl.seat, nowScores));
    const geo = geometryOf(state);
    const structHexesBySeat: Array<Array<{ hx: HexId; isWorkshop: boolean }>> = Array.from({ length: n }, () => []);
    const allStructHexes: Array<{ hx: HexId; owner: Seat }> = [];
    for (const hx of Object.keys(state.hexes) as HexId[]) {
        const st = state.hexes[hx].structure;
        if (!st) continue;
        if (structHexesBySeat[st.owner]) {
            structHexesBySeat[st.owner].push({ hx, isWorkshop: st.type === "workshop" });
        }
        allStructHexes.push({ hx, owner: st.owner });
    }
    const ctx: PrecomputedBoardContext = {
        nowScores,
        summaries,
        geo,
        structHexesBySeat,
        allStructHexes,
        spatialBySeat: new Array(n),
    };
    boardContextCache.set(state, ctx);
    return ctx;
}

function getSeatSpatial(state: GameState, seat: Seat, ctx: PrecomputedBoardContext): { adjOppStructs: number; cheapGuildSites: number } {
    const hit = ctx.spatialBySeat[seat];
    if (hit !== undefined) return hit;
    const ownStructHexes = ctx.structHexesBySeat[seat] ?? [];
    let adjOppStructs = 0;
    let cheapGuildSites = 0;
    for (const own of ownStructHexes) {
        let touchesOpp = false;
        for (const other of ctx.allStructHexes) {
            if (other.owner === seat) continue;
            if (isAdjacent(ctx.geo, state.bridges, own.hx, other.hx)) {
                adjOppStructs++;
                touchesOpp = true;
            }
        }
        if (own.isWorkshop && touchesOpp) cheapGuildSites++;
    }
    const res = { adjOppStructs, cheapGuildSites };
    ctx.spatialBySeat[seat] = res;
    return res;
}

/** 供 PolicyNet 提取候选终点增量时 O(1) 复用已算好的单座摘要与空间邻接计数 */
export function getCachedSeatFastMetrics(state: GameState, seat: Seat) {
    const ctx = buildBoardContext(state);
    const sum = ctx.summaries[seat];
    const sp = getSeatSpatial(state, seat, ctx);
    return {
        nowScore: sum.nowScore,
        incTotal: sum.incTotal,
        sciSum: sum.sciSum,
        freeKeys: sum.freeKeys,
        booksTotal: sum.booksTotal,
        area: sum.area,
        cityProg: sum.cityProg,
        adjOppStructs: sp.adjOppStructs,
        cheapGuildSites: sp.cheapGuildSites,
    };
}

function extractCommonWithContext(
    state: GameState,
    seat: Seat,
    ctx: PrecomputedBoardContext,
    out?: Float32Array,
): Float32Array {
    const buf = out && out.length === COMMON_FEATURE_DIM ? out : new Float32Array(COMMON_FEATURE_DIM);
    buf.fill(0);
    let idx = 0;
    const put = (v: number) => {
        buf[idx++] = clampFinite(v);
    };

    const nPlayers = state.players.length;
    const p = state.players[seat];
    const summaries = ctx.summaries;
    const me = summaries[seat];
    const opps = summaries.filter((_, s) => s !== seat);
    const meanOppNow = opps.length > 0 ? opps.reduce((a, b) => a + b.nowScore, 0) / opps.length : me.nowScore;

    // ---------------- Block 1: 全局与进度特征 (35 维) ----------------
    const round = Math.max(1, Math.min(LAST_ROUND, state.round || 1));
    for (let r = 1; r <= LAST_ROUND; r++) put(round === r ? 1 : 0); // 6
    put(round / LAST_ROUND); // 1
    put((LAST_ROUND - round) / LAST_ROUND); // 1
    put(nPlayers / 5); // 1
    const passedCount = summaries.reduce((a, b) => a + b.passed, 0);
    put(passedCount / Math.max(1, nPlayers)); // 1

    // 下一轮顺位优势（若已 pass 则看在 nextTurnOrder 中的名次，否则看当前 turnOrder 名次）
    const nextIdx = state.nextTurnOrder.indexOf(seat);
    const curIdx = state.turnOrder.indexOf(seat);
    const orderPos = nextIdx !== -1 ? nextIdx : (curIdx !== -1 ? passedCount + curIdx * 0.5 : 0);
    put(1 - orderPos / Math.max(1, nPlayers)); // 1
    put(me.passed); // 1
    const active = me.passed === 1 ? 0 : 1;
    put(active); // 1

    // 当前轮回合计分板动作特征 (6)
    const curRsId = state.board.roundScores[round - 1];
    const curRs = curRsId !== undefined ? ROUND_SCORE_TILES[curRsId] : undefined;
    put(curRs?.action === "workshop" ? curRs.vp / 5 : 0);
    put(curRs?.action === "guild" ? curRs.vp / 5 : 0);
    put(curRs?.action === "school" ? curRs.vp / 5 : 0);
    put(curRs?.action === "bigBuilding" ? curRs.vp / 5 : 0);
    put(curRs?.action === "spade" ? curRs.vp / 5 : 0);
    put(curRs?.action === "scholar" || curRs?.action === "track" ? curRs.vp / 5 : 0);

    // 终局额外回合计分板 one-hot (4)：权重文件把维度写死 267，只能保留基础 4 块；
    // 船扩那两块（贸易标记 / 大建筑）在这一列全 0，按"其他"处理
    for (const fid of FINAL_ROUND_SCORE_IDS_BASE) {
        put(state.board.finalRoundScore === fid ? 1 : 0);
    }

    // 版面剩余可用魔力行动 (6)
    const usedPa = new Set(state.board.powerActionsUsed);
    for (const pa of POWER_ACTION_LIST) {
        put(usedPa.has(pa) ? 0 : 1);
    }

    // 版面剩余可用官方书本行动 (6，带条件掩码)
    const usedBa = new Set(state.board.bookActionsUsed);
    const boardBa = new Set(state.board.bookActions);
    for (const ba of BOOK_ACTION_IDS) {
        const avail = boardBa.has(ba) && !usedBa.has(ba) && isOfficialUnmodifiedBookAction(ba, state.options);
        put(avail ? 1 : 0);
    }
    // 是否有未知/扩展/DIY 书本行动在场 (1)
    const hasUnknownBa = state.board.bookActions.some((ba) => !isOfficialUnmodifiedBookAction(ba, state.options));
    put(hasUnknownBa ? 1 : 0);

    // ---------------- Block 2: 本方连续特征 (63 维) ----------------
    // 活跃手牌资源在 passed === 1 时显式乘 0，仅通过 endgameResVp 反映终局 5:1 折分
    put((me.nowScore - meanOppNow) / 30);
    put(me.vp / 100);
    put((me.coins / 15) * active);
    put((me.tools / 10) * active);
    put((me.scholars / 4) * active);
    put((me.booksTotal / 6) * active);
    for (const d of DISCIPLINES) {
        put((p.books[d] / 3) * active); // 4
    }
    put((p.power[0] / 12) * active);
    put((me.powerBowl2 / 12) * active);
    put((me.powerBowl3 / 12) * active);
    put(((me.powerBowl3 + Math.floor(me.powerBowl2 / 2)) / 12) * active);
    put(me.powerTotal / 16);
    put(me.endgameResVp / 6);
    put(round === LAST_ROUND ? me.endgameResVp / 6 : 0);

    // 本方下轮收入与剩余轮次乘积 (8)
    const roundsLeft = Math.max(0, LAST_ROUND - round);
    put(me.incCoins / 10);
    put(me.incTools / 10);
    put(me.incPower / 12);
    put(me.incScholars / 4);
    put(me.incBooks / 3);
    put(me.incTotal / 20);
    put((me.incTotal * roundsLeft) / 60);
    const compIncLv = p.competencies.reduce((s, c) => s + (competencyDef(c)?.incomeLevels ?? 0), 0);
    put(compIncLv / 2);

    // 本轮尚未使用的特殊行动数 (2)
    const usedSpec = new Set(p.specialsUsed);
    const remSpecs = roundSpecialSources(state, seat).filter((s) => !usedSpec.has(s)).length;
    const bonusHasAct = p.bonusTile !== null
        && (bonusTileDef(p.bonusTile, state.options)?.special !== undefined || bonusTileModule(p.bonusTile)?.onSpecial !== undefined)
        && !usedSpec.has(`bonus:${p.bonusTile}`) ? 1 : 0;
    put(((remSpecs + bonusHasAct) / 3) * active);
    put(roundSpecialSources(state, seat).length / 3);

    // 四门学科等级、门槛与钥匙余量 (12)
    for (const d of DISCIPLINES) {
        put(p.science[d] / 12); // 4
    }
    for (const d of DISCIPLINES) {
        put(state.board.level12[d] === seat ? 1 : state.board.level12[d] !== null ? -0.5 : 0); // 4
    }
    put(me.sciSum / 48);
    put(me.sciMin / 12);
    put(me.sci9Plus / 4);
    put(me.freeKeys / 3);

    // 科技轨与扩建成本 (6)
    put(me.sailing / 3);
    put(me.reach / 4);
    put(me.terraforming / 2);
    put(me.spadeToolDiscount / 2);
    put(expansionCost(state, seat) / 12);
    put(p.buildingsLeft.workshop / 9);

    // 建筑、城市、连通片与邻接吸能密度 (18)
    put(me.workshops / 9);
    put(me.guilds / 4);
    put(me.schools / 3);
    put(me.hasPalace);
    put(me.universities / 2);
    put(me.monuments / 2);
    put(me.towers / 2);
    put(me.annexes / 2);
    put(me.totalBuildings / 16);
    put(me.citiesCount / 4);
    put(me.bridgesCount / 3);
    put(me.area / 16);
    put(me.cityProg);
    put(me.innovCount / 3);
    put(me.compCount / 4);

    const { adjOppStructs, cheapGuildSites } = getSeatSpatial(state, seat, ctx);
    put(adjOppStructs / 12);
    put(cheapGuildSites / 5);

    // 计分板与科学奖励契合度 (3)
    put((thisRoundVp(state, seat) / 12) * active);
    put(futureRoundVp(state, seat) / 20);
    const curSciBonus = round < LAST_ROUND && state.board.roundScores[round - 1] !== undefined
        ? scienceBonusOf(state, seat, round)
        : { gain: {}, spades: 0 };
    const sciBonusEst = (curSciBonus.gain.coins ?? 0) + (curSciBonus.gain.tools ?? 0) * 2 + (curSciBonus.gain.power ?? 0) * 0.5 + (curSciBonus.gain.scholars ?? 0) * 3 + curSciBonus.spades * 2.5;
    put(sciBonusEst / 10);

    // ---------------- Block 3: 对手 [Mean, Max] 聚合连续特征 (22 × 2 = 44 维) ----------------
    const oppExtractors: Array<(o: SeatSummary) => number> = [
        (o) => (o.nowScore - me.nowScore) / 30,
        (o) => o.vp / 100,
        (o) => o.passed,
        (o) => o.coins / 15,
        (o) => o.tools / 10,
        (o) => o.scholars / 4,
        (o) => o.booksTotal / 6,
        (o) => o.powerTotal / 16,
        (o) => (o.powerBowl3 + Math.floor(o.powerBowl2 / 2)) / 12,
        (o) => o.incTotal / 20,
        (o) => o.sciSum / 48,
        (o) => o.sciMax / 12,
        (o) => o.sailing / 3,
        (o) => o.terraforming / 2,
        (o) => o.workshops / 9,
        (o) => o.guilds / 4,
        (o) => o.schools / 3,
        (o) => (o.hasPalace + o.universities + o.monuments) / 3,
        (o) => o.citiesCount / 4,
        (o) => o.area / 16,
        (o) => o.cityProg,
        (o) => o.innovCount / 3,
    ];
    for (const fn of oppExtractors) {
        if (opps.length === 0) {
            put(0);
            put(0);
        } else {
            let s = 0;
            let mx = -Infinity;
            for (const o of opps) {
                const v = fn(o);
                s += v;
                if (v > mx) mx = v;
            }
            put(s / opps.length);
            put(mx);
        }
    }

    // ---------------- Block 4: 官方专属 ID 条件掩码编码 (122 维) ----------------
    // 4.1 本方派系 (12 + 1 = 13)
    const meFacOfficial = isOfficialUnmodifiedFaction(p.faction, state.options);
    for (const fid of FACTION_IDS) {
        put(meFacOfficial && p.faction === fid ? 1 : 0);
    }
    put(meFacOfficial ? 0 : 1);

    // 4.2 本方家园地形 (7)
    for (const pid of PLANNING_IDS) {
        put(p.homeTerrain === pid ? 1 : 0);
    }

    // 4.3 本方宫殿板块 (17 + 1 active + 1 unknown = 19)
    const mePalOfficial = isOfficialUnmodifiedPalace(p.palaceTile, state.options);
    for (const pid of PALACE_TILE_IDS) {
        put(mePalOfficial && p.palaceTile === pid ? 1 : 0);
    }
    put(activePalace(p) !== null ? 1 : 0);
    put(p.palaceTile !== null && !mePalOfficial ? 1 : 0);

    // 4.4 本方能力板块 (12 + 1 unknownCount = 13)
    const meCompSet = new Set(p.competencies);
    let unknownComp = 0;
    for (const cid of p.competencies) {
        if (!isOfficialUnmodifiedCompetency(cid, state.options)) unknownComp++;
    }
    for (const cid of COMPETENCY_IDS) {
        put(meCompSet.has(cid) && isOfficialUnmodifiedCompetency(cid, state.options) ? 1 : 0);
    }
    put(unknownComp / 3);

    // 4.5 本方已购创新板块 (18 + 1 unknownCount = 19)
    const meInnovSet = new Set(p.innovations);
    let unknownInnov = 0;
    for (const iid of p.innovations) {
        if (!isOfficialUnmodifiedInnovation(iid, state.options)) unknownInnov++;
    }
    for (const iid of INNOVATION_IDS) {
        put(meInnovSet.has(iid) && isOfficialUnmodifiedInnovation(iid, state.options) ? 1 : 0);
    }
    put(unknownInnov / 3);

    // 4.6 本方当前奖励板块 (10 + 1 unknown = 11)
    const meBonusOfficial = isOfficialUnmodifiedBonusTile(p.bonusTile, state.options);
    for (const bid of BONUS_TILE_IDS) {
        put(meBonusOfficial && p.bonusTile === bid ? 1 : 0);
    }
    put(p.bonusTile !== null && !meBonusOfficial ? 1 : 0);

    // 4.7 本方已拿城市板块计数 (7 + 1 unknown = 8)
    let unknownCity = 0;
    for (const cid of p.cityTiles) {
        if (!(TRAINED_CITY_TILES as readonly string[]).includes(cid)) unknownCity++;
    }
    for (const cid of TRAINED_CITY_TILES) {
        const cnt = p.cityTiles.filter((x) => x === cid).length;
        put(cnt / 2);
    }
    put(unknownCity / 2);

    // 4.8 版面剩余可购买创新板块 (18 + 1 unknown = 19)
    const availInnov = new Set<InnovationId>(
        state.board.innovationDisplay.filter((x) => x.takenBy === null).map((x) => x.tile),
    );
    let unknownBoardInnov = 0;
    for (const id of availInnov) {
        if (!isOfficialUnmodifiedInnovation(id, state.options)) unknownBoardInnov++;
    }
    for (const iid of INNOVATION_IDS) {
        put(availInnov.has(iid) && isOfficialUnmodifiedInnovation(iid, state.options) ? 1 : 0);
    }
    put(unknownBoardInnov / 5);

    // 4.9 对手派系存在标记 (12 + 1 unknownOpp = 13)
    let unknownOppFac = 0;
    const oppOfficialFacs = new Set<string>();
    for (const op of state.players) {
        if (op.seat === seat) continue;
        if (isOfficialUnmodifiedFaction(op.faction, state.options)) oppOfficialFacs.add(op.faction);
        else unknownOppFac++;
    }
    for (const fid of FACTION_IDS) {
        put(oppOfficialFacs.has(fid) ? 1 : 0);
    }
    put(unknownOppFac / Math.max(1, nPlayers - 1));

    if (idx !== COMMON_FEATURE_DIM) {
        throw new Error(`COMMON_FEATURE_DIM mismatch: expected ${COMMON_FEATURE_DIM}, wrote ${idx}`);
    }
    return buf;
}

export function extractCommonFeatures(state: GameState, seat: Seat, out?: Float32Array): Float32Array {
    return extractCommonWithContext(state, seat, buildBoardContext(state), out);
}

/** 一次共享 scoresNow 与全图扫描提取全场所有座位特征，供双异构 TD(λ) 价值集成四座同步估值提速 3.5 倍 */
export function extractCommonFeaturesAllSeats(state: GameState, outs?: Float32Array[]): Float32Array[] {
    const ctx = buildBoardContext(state);
    const n = state.players.length;
    const res = new Array<Float32Array>(n);
    for (let s = 0; s < n; s++) {
        res[s] = extractCommonWithContext(state, s as Seat, ctx, outs?.[s]);
    }
    return res;
}
