// 二期 PolicyNet（State-Action 策略先验头）特征提取器：
// 训练导出与线上纯 TS 推理 100% 复用，覆盖：
//   1. 第 1~6 轮全部主行动候选（含配转换 convertPlan 后的主行动及 pass）
//   2. 关键局中子决策：付费吸能 (decide: leech)、选能力板块 (decide: competency)、选城市板块 (decide: cityTile)
// 编码结构（共 148 维）：
//   - Section 1 (42 维)：决策模式与动作语义细粒度编码（含付费吸能收益/扣分比、特殊行动来源、升级目标等）
//   - Section 2 (12 维)：公共行动争抢紧迫度与版面稀缺度（未 pass 对手抢魔力/书本/创新板威胁）
//   - Section 3 (26 维)：走完本回合的局面净增量 Δ(endState - stateBefore) 与一期锚点相对分差
//   - Section 4 (68 维)：当前玩家盘面摘要 + 官方专属 ID 条件掩码（本方派系 / 候选能力板 / 城市板 / pass 奖励板）
import {
    BOOK_ACTION_IDS, BONUS_TILE_IDS, CITY_TILE_IDS, COMPETENCY_IDS, DISCIPLINES,
    FACTION_IDS, FINAL_ROUND_SCORES, LAST_ROUND, ROUND_SCORE_TILES, SCIENCE_KEY_THRESHOLD,
    geometryOf, incomeOf, isAdjacent, largestArea,
    type BookActionId, type BonusTileId, type CityTileId, type CompetencyId, type GameState,
    type HexId, type Move, type PowerActionId, type Seat,
} from "@aoi/engine/aoi";
import { scoresNow } from "../evaluate/evaluate.js";
import { expansionCost, thisRoundVp } from "../evaluate/expansion.js";
import { cityProgress } from "../evaluate/potential.js";
import {
    isOfficialUnmodifiedBookAction, isOfficialUnmodifiedBonusTile,
    isOfficialUnmodifiedCompetency, isOfficialUnmodifiedFaction,
} from "./commonFeatures.js";

const POWER_ACTIONS: readonly PowerActionId[] = [
    "bridge", "scholar", "tools2", "coins7", "spade1", "spade2",
];

function clampFinite(v: number, lo = -10, hi = 10): number {
    if (!Number.isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
}

/** 判断某一步是否属于由二期 PolicyNet 接管的局中子决策（吸能 / 选能力板 / 选城市板） */
export function isPolicySubDecisionMove(state: GameState, move: Move): boolean {
    if (state.phase !== "actions" || move.t !== "decide") return false;
    const k = move.choice.kind;
    return k === "leech" || k === "competency" || k === "cityTile";
}

/** 同一决策起点在评估多个候选前预计算一次的快照，避免对每个候选重复扫描整张地图 */
export interface PolicyStartSnapshot {
    seat: Seat;
    round: number;
    nowScore: number;
    oppMeanNow: number;
    vp: number;
    passed: number;
    coins: number;
    tools: number;
    scholars: number;
    booksTotal: number;
    bowl1: number;
    bowl2: number;
    bowl3: number;
    usablePower: number;
    incTotal: number;
    sciSum: number;
    sciMin: number;
    freeKeys: number;
    sailing: number;
    terraforming: number;
    workshops: number;
    guilds: number;
    schools: number;
    hasPalace: number;
    citiesCount: number;
    area: number;
    oppMaxArea: number;
    cityProg: number;
    expCost: number;
    adjOppStructs: number;
    cheapGuildSites: number;
    remThisRoundVp: number;
    activeOpps: number;
    oppsPower3Plus: number;
    oppsBooks2Plus: number;
    oppsCoins7Plus: number;
    remPowerActions: number;
    remBookActions: number;
    remInnovations: number;
    level12CountMe: number;
    pendingLeechPower: number;
    pendingLeechCost: number;
}

function countSpatialAndStructs(state: GameState, seat: Seat) {
    const geo = geometryOf(state);
    const ownHexes: Array<{ hx: HexId; type: string }> = [];
    const oppHexes: HexId[] = [];
    let workshops = 0, guilds = 0, schools = 0, hasPalace = 0;

    for (const hx of Object.keys(state.hexes) as HexId[]) {
        const st = state.hexes[hx].structure;
        if (!st) continue;
        if (st.owner === seat) {
            ownHexes.push({ hx, type: st.type });
            if (st.type === "workshop") workshops++;
            else if (st.type === "guild") guilds++;
            else if (st.type === "school") schools++;
            else if (st.type === "palace") hasPalace = 1;
        } else {
            oppHexes.push(hx);
        }
    }

    let adjOppStructs = 0;
    let cheapGuildSites = 0;
    for (const own of ownHexes) {
        let touches = false;
        for (const oh of oppHexes) {
            if (isAdjacent(geo, state.bridges, own.hx, oh)) {
                adjOppStructs++;
                touches = true;
            }
        }
        if (own.type === "workshop" && touches) cheapGuildSites++;
    }
    return { workshops, guilds, schools, hasPalace, adjOppStructs, cheapGuildSites };
}

function computeIncTotal(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    const inc = incomeOf(p, state.options, state.bridges, state.hexes);
    const incBooks = (inc.books?.gray ?? 0) + DISCIPLINES.reduce((s, d) => s + (inc.books?.[d] ?? 0), 0);
    return (inc.coins ?? 0) + (inc.tools ?? 0) * 2 + (inc.power ?? 0) * 0.5 + (inc.scholars ?? 0) * 3 + incBooks * 2.5;
}

export function capturePolicyStartSnapshot(state: GameState, seat: Seat): PolicyStartSnapshot {
    const p = state.players[seat];
    const n = state.players.length;
    const nows = scoresNow(state);
    const myNow = nows[seat] ?? p.vp;
    let oppNowSum = 0;
    let oppMaxArea = 0;
    let activeOpps = 0;
    let oppsPower3Plus = 0;
    let oppsBooks2Plus = 0;
    let oppsCoins7Plus = 0;

    for (const op of state.players) {
        if (op.seat === seat) continue;
        oppNowSum += nows[op.seat] ?? op.vp;
        const oa = largestArea(state, op.seat);
        if (oa > oppMaxArea) oppMaxArea = oa;
        if (!op.passed) {
            activeOpps++;
            const uPow = op.power[2] + Math.floor(op.power[1] / 2);
            if (uPow >= 3) oppsPower3Plus++;
            const bks = DISCIPLINES.reduce((s, d) => s + op.books[d], 0);
            if (bks >= 2) oppsBooks2Plus++;
            if (op.coins >= 7) oppsCoins7Plus++;
        }
    }
    const oppMeanNow = n > 1 ? oppNowSum / (n - 1) : myNow;
    const booksTotal = DISCIPLINES.reduce((s, d) => s + p.books[d], 0);
    const sciVals = DISCIPLINES.map((d) => p.science[d]);
    const sciSum = sciVals.reduce((a, b) => a + b, 0);
    const sciMin = Math.min(...sciVals);
    const keysUsed = sciVals.filter((v) => v > SCIENCE_KEY_THRESHOLD).length;
    const freeKeys = p.keys - keysUsed;
    const sp = countSpatialAndStructs(state, seat);

    let level12CountMe = 0;
    for (const d of DISCIPLINES) {
        if (state.board.level12[d] === seat) level12CountMe++;
    }

    let pendingLeechPower = 0;
    let pendingLeechCost = 0;
    const pend = state.pending[0];
    if (pend && pend.seat === seat && pend.kind === "leech") {
        pendingLeechPower = pend.power;
        pendingLeechCost = pend.vpCost;
    }

    return {
        seat,
        round: Math.max(1, Math.min(LAST_ROUND, state.round || 1)),
        nowScore: myNow,
        oppMeanNow,
        vp: p.vp,
        passed: p.passed ? 1 : 0,
        coins: p.coins,
        tools: p.tools,
        scholars: p.scholars,
        booksTotal,
        bowl1: p.power[0],
        bowl2: p.power[1],
        bowl3: p.power[2],
        usablePower: p.power[2] + Math.floor(p.power[1] / 2),
        incTotal: computeIncTotal(state, seat),
        sciSum,
        sciMin,
        freeKeys,
        sailing: p.sailing,
        terraforming: p.terraforming,
        workshops: sp.workshops,
        guilds: sp.guilds,
        schools: sp.schools,
        hasPalace: sp.hasPalace,
        citiesCount: p.cityTiles.length,
        area: largestArea(state, seat),
        oppMaxArea,
        cityProg: cityProgress(state, seat),
        expCost: expansionCost(state, seat),
        adjOppStructs: sp.adjOppStructs,
        cheapGuildSites: sp.cheapGuildSites,
        remThisRoundVp: thisRoundVp(state, seat),
        activeOpps,
        oppsPower3Plus,
        oppsBooks2Plus,
        oppsCoins7Plus,
        remPowerActions: Math.max(0, POWER_ACTIONS.length - state.board.powerActionsUsed.length),
        remBookActions: Math.max(0, state.board.bookActions.length - state.board.bookActionsUsed.length),
        remInnovations: state.board.innovationDisplay.filter((x) => x.takenBy === null).length,
        level12CountMe,
        pendingLeechPower,
        pendingLeechCost,
    };
}

export const POLICY_FEATURE_DIM = 148;

export function extractPolicyFeatures(
    stateBefore: GameState,
    snap: PolicyStartSnapshot,
    actionMove: Move,
    endState: GameState,
    converts: boolean,
    anchorDeltaFromBest: number,
    out?: Float32Array,
): Float32Array {
    const buf = out && out.length === POLICY_FEATURE_DIM ? out : new Float32Array(POLICY_FEATURE_DIM);
    buf.fill(0);
    let idx = 0;
    const put = (v: number) => {
        buf[idx++] = clampFinite(v);
    };

    const seat = snap.seat;
    const pBefore = stateBefore.players[seat];
    const pEnd = endState.players[seat];
    const opt = stateBefore.options;

    const isDecide = actionMove.t === "decide";
    const isLeech = isDecide && actionMove.choice.kind === "leech";
    const isCompetency = isDecide && actionMove.choice.kind === "competency";
    const isCityTile = isDecide && actionMove.choice.kind === "cityTile";
    const isMainTurn = !isLeech && !isCompetency && !isCityTile;

    // ---------------- Section 1: 决策模式与动作语义编码 (42 维) ----------------
    put(isMainTurn ? 1 : 0);
    put(isLeech ? 1 : 0);
    put(isCompetency ? 1 : 0);
    put(isCityTile ? 1 : 0);
    put(converts ? 1 : 0);

    // 1.1 PowerAction (7)
    const isPa = actionMove.t === "powerAction";
    put(isPa ? 1 : 0);
    for (const pa of POWER_ACTIONS) {
        put(isPa && actionMove.id === pa ? 1 : 0);
    }

    // 1.2 BookAction (8: flag + 6 official masked + 1 unknown)
    const isBa = actionMove.t === "bookAction";
    put(isBa ? 1 : 0);
    const baId: BookActionId | null = isBa ? actionMove.id : null;
    const baOfficial = baId !== null && isOfficialUnmodifiedBookAction(baId, opt);
    for (const bid of BOOK_ACTION_IDS) {
        put(baOfficial && baId === bid ? 1 : 0);
    }
    put(baId !== null && !baOfficial ? 1 : 0);

    // 1.3 SpecialAction (5)
    const isSpec = actionMove.t === "specialAction";
    const specSrc = isSpec ? actionMove.source : "";
    put(isSpec ? 1 : 0);
    put(isSpec && specSrc.startsWith("palace:") ? 1 : 0);
    put(isSpec && specSrc.startsWith("bonus:") ? 1 : 0);
    put(isSpec && specSrc.startsWith("faction:") ? 1 : 0);
    put(isSpec && !specSrc.startsWith("palace:") && !specSrc.startsWith("bonus:") && !specSrc.startsWith("faction:") ? 1 : 0);

    // 1.4 TerraformAndBuild (4)
    const isTb = actionMove.t === "terraformAndBuild";
    put(isTb && actionMove.spades === 0 ? 1 : 0);
    put(isTb && actionMove.spades === 1 ? 1 : 0);
    put(isTb && actionMove.spades >= 2 ? 1 : 0);
    put(isTb && actionMove.build ? 1 : 0);

    // 1.5 Upgrade (4)
    const isUp = actionMove.t === "upgrade";
    put(isUp && actionMove.to === "guild" ? 1 : 0);
    put(isUp && actionMove.to === "school" ? 1 : 0);
    put(isUp && actionMove.to === "palace" ? 1 : 0);
    put(isUp && actionMove.to === "university" ? 1 : 0);

    // 1.6 Scholar / Track / Innovation / Pass (5)
    put(actionMove.t === "sendScholar" ? 1 : 0);
    put(actionMove.t === "advanceTrack" && actionMove.track === "sailing" ? 1 : 0);
    put(actionMove.t === "advanceTrack" && actionMove.track === "terraforming" ? 1 : 0);
    put(actionMove.t === "developInnovation" ? 1 : 0);
    put(actionMove.t === "pass" ? 1 : 0);

    // 1.7 Leech 专有收益与性价比 (4)
    const leechAccept = actionMove.t === "decide" && actionMove.choice.kind === "leech" && actionMove.choice.accept === true;
    put(leechAccept ? 1 : 0);
    put(isLeech ? snap.pendingLeechPower / 5 : 0);
    put(isLeech ? snap.pendingLeechCost / 4 : 0);
    put(isLeech ? (snap.pendingLeechPower - snap.pendingLeechCost) / 3 : 0);

    // ---------------- Section 2: 公共行动争抢紧迫度与轮次节奏 (12 维) ----------------
    put(snap.activeOpps / 4);
    put(snap.oppsPower3Plus / 3);
    put(snap.oppsBooks2Plus / 3);
    put(snap.oppsCoins7Plus / 3);

    const contested =
        (isPa && snap.oppsPower3Plus > 0) ||
        (isBa && snap.oppsBooks2Plus > 0) ||
        (actionMove.t === "developInnovation" && snap.oppsBooks2Plus > 0);
    put(contested ? 1 : 0);
    put(snap.remPowerActions / 6);
    put(snap.remBookActions / 3);
    put(snap.remInnovations / 8);

    put(snap.round / LAST_ROUND);
    put((LAST_ROUND - snap.round) / LAST_ROUND);
    put(snap.round <= 2 ? 1 : 0);
    put(snap.round >= 5 ? 1 : 0);

    // ---------------- Section 3: 候选终点净增量 Δ(endState - stateBefore) (26 维) ----------------
    const endNows = scoresNow(endState);
    const endNow = endNows[seat] ?? pEnd.vp;
    const endBooks = DISCIPLINES.reduce((s, d) => s + pEnd.books[d], 0);
    const endUsablePow = pEnd.power[2] + Math.floor(pEnd.power[1] / 2);
    const endInc = computeIncTotal(endState, seat);
    const endSciVals = DISCIPLINES.map((d) => pEnd.science[d]);
    const endSciSum = endSciVals.reduce((a, b) => a + b, 0);
    const endFreeKeys = pEnd.keys - endSciVals.filter((v) => v > SCIENCE_KEY_THRESHOLD).length;
    const endArea = largestArea(endState, seat);
    const endCityProg = cityProgress(endState, seat);
    const endExpCost = expansionCost(endState, seat);
    const endSp = countSpatialAndStructs(endState, seat);
    const roundsLeft = Math.max(0, LAST_ROUND - snap.round);

    let endLv12Me = 0;
    for (const d of DISCIPLINES) {
        if (endState.board.level12[d] === seat) endLv12Me++;
    }

    put(anchorDeltaFromBest / 15);
    put((pEnd.vp - snap.vp) / 10);
    put((endNow - snap.nowScore) / 12);

    put((pEnd.coins - snap.coins) / 10);
    put((pEnd.tools - snap.tools) / 6);
    put((pEnd.scholars - snap.scholars) / 3);
    put((endBooks - snap.booksTotal) / 3);
    put((pEnd.power[1] - snap.bowl2) / 8);
    put((pEnd.power[2] - snap.bowl3) / 8);
    put((endUsablePow - snap.usablePower) / 8);

    put((endInc - snap.incTotal) / 8);
    put(((endInc - snap.incTotal) * roundsLeft) / 25);
    put((endSciSum - snap.sciSum) / 4);
    put((endFreeKeys - snap.freeKeys) / 2);
    put(pEnd.sailing - snap.sailing);
    put(pEnd.terraforming - snap.terraforming);

    put((endArea - snap.area) / 6);
    put(endCityProg - snap.cityProg);
    put(pEnd.cityTiles.length - snap.citiesCount);
    put((snap.expCost - endExpCost) / 10); // 扩建成本下降为正收益
    put((endSp.adjOppStructs - snap.adjOppStructs) / 4);
    put((endSp.cheapGuildSites - snap.cheapGuildSites) / 2);

    // 是否触发当前回合计分板 / 终局回合计分板动作，是否抢下 12 级，pass 拿到的新奖励板金币与放弃的本轮计分潜力
    const rsId = stateBefore.board.roundScores[snap.round - 1];
    const rsDef = rsId !== undefined ? ROUND_SCORE_TILES[rsId] : undefined;
    const finDef = snap.round === LAST_ROUND ? FINAL_ROUND_SCORES[stateBefore.board.finalRoundScore] : undefined;
    const vpGain = pEnd.vp - snap.vp;
    const hitRoundTile =
        (rsDef !== undefined && vpGain >= rsDef.vp && !isLeech) ||
        (finDef !== undefined && vpGain >= finDef.vp && !isLeech);
    put(hitRoundTile ? 1 : 0);
    put(endLv12Me > snap.level12CountMe ? 1 : 0);

    const passBonusCoins =
        actionMove.t === "pass" && actionMove.bonusTile !== undefined
            ? (stateBefore.board.bonusTiles.find((b) => b.id === actionMove.bonusTile)?.coins ?? 0)
            : 0;
    put(passBonusCoins / 4);
    put(actionMove.t === "pass" ? snap.remThisRoundVp / 10 : 0);

    // ---------------- Section 4: 玩家盘面摘要 + 官方专属 ID 条件掩码 (68 维) ----------------
    put(snap.vp / 100);
    put((snap.nowScore - snap.oppMeanNow) / 30);
    put(snap.passed);
    put(snap.coins / 15);
    put(snap.tools / 10);
    put(snap.scholars / 4);
    put(snap.booksTotal / 6);
    put(snap.bowl1 / 12);
    put(snap.bowl2 / 12);
    put(snap.bowl3 / 12);
    put(snap.incTotal / 20);
    put(snap.sciSum / 48);
    put(snap.sciMin / 12);
    put(snap.freeKeys / 3);
    put(snap.sailing / 3);
    put(snap.terraforming / 2);
    put(snap.workshops / 9);
    put(snap.guilds / 4);
    put(snap.schools / 3);
    put(snap.hasPalace);
    put(snap.citiesCount / 4);
    put(snap.area / 16);
    put(snap.cityProg);
    put((snap.area - snap.oppMaxArea) / 10);

    // 4.1 候选选中的能力板块 (12 + 1 = 13)
    const chosenComp: CompetencyId | null =
        actionMove.t === "decide" && actionMove.choice.kind === "competency" ? actionMove.choice.tile : null;
    const compOfficial = chosenComp !== null && isOfficialUnmodifiedCompetency(chosenComp, opt);
    for (const cid of COMPETENCY_IDS) {
        put(compOfficial && chosenComp === cid ? 1 : 0);
    }
    put(chosenComp !== null && !compOfficial ? 1 : 0);

    // 4.2 候选选中的城市板块 (7 + 1 = 8)
    const chosenCity: CityTileId | null =
        actionMove.t === "decide" && actionMove.choice.kind === "cityTile" ? actionMove.choice.tile : null;
    const cityOfficial = chosenCity !== null && (CITY_TILE_IDS as readonly string[]).includes(chosenCity);
    for (const cid of CITY_TILE_IDS) {
        put(cityOfficial && chosenCity === cid ? 1 : 0);
    }
    put(chosenCity !== null && !cityOfficial ? 1 : 0);

    // 4.3 pass 选中的下轮奖励板块 (10 + 1 = 11)
    const chosenBonus: BonusTileId | null =
        actionMove.t === "pass" && actionMove.bonusTile !== undefined ? actionMove.bonusTile : null;
    const bonusOfficial = isOfficialUnmodifiedBonusTile(chosenBonus, opt);
    for (const bid of BONUS_TILE_IDS) {
        put(bonusOfficial && chosenBonus === bid ? 1 : 0);
    }
    put(chosenBonus !== null && !bonusOfficial ? 1 : 0);

    // 4.4 本方派系官方掩码 (12)
    const facOfficial = isOfficialUnmodifiedFaction(pBefore.faction, opt);
    for (const fid of FACTION_IDS) {
        put(facOfficial && pBefore.faction === fid ? 1 : 0);
    }

    if (idx !== POLICY_FEATURE_DIM) {
        throw new Error(`POLICY_FEATURE_DIM mismatch: expected ${POLICY_FEATURE_DIM}, wrote ${idx}`);
    }
    return buf;
}
