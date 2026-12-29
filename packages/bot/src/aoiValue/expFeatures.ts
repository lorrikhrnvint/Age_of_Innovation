// 《过去与未来》扩展神经网络纯 TS 特征编码器（与 training/ts_bridge/schema.ts 及 C++20 引擎逐位对齐）：
//  - VALUE_FEATURE_DIM = 512：前 392 维为 AoI-Value（扩展局修正 chrono 占格与桥接），后 120 维为扩展专属特征（纯基础局恒为 0）
//  - ACTION_PRIOR_DIM = 96：坐标无关的候选宏回合增量先验特征
//  - DRAFT_EXP_DIM = 232：180 维基础 DraftNet + 52 维扩展轮抽与未来人 24 种开局摆法特征
//  - PLACE_EXP_DIM = 80：68 维基础 PlacementNet + 12 维扩展落位与时间旅行选格特征
import {
    DISCIPLINES, EXPANSION_BOOK_ACTION_IDS, EXPANSION_BONUS_TILE_IDS, EXPANSION_COMPETENCY_IDS,
    EXPANSION_FACTION_IDS, EXPANSION_INNOVATION_IDS, EXPANSION_PALACE_TILE_IDS, FINAL_ROUND_SCORES,
    LAST_ROUND, ROUND_SCORE_TILES, STRUCTURE_POWER, activePalace, areaComponents, chronoLeft,
    cityBridgePower, expansionOf, futuristIncomeTile, geometryOf, hexesInReach, incomeOf, isAdjacent,
    isRiverside, largestArea, neighbors, reachOrigins, reachSet, sailingValue, scienceBonusOf,
    terrainDistance, toolsPerSpade, unlocksLeft,
    type BonusTileId, type FactionId, type GameState, type HexId, type LibellasTileId, type Move,
    type PalaceTileId, type PowerActionId, type Seat,
} from "@aoi/engine/aoi";
import { scoresNow } from "../evaluate/evaluate.js";
import { cityProgress } from "../evaluate/potential.js";
import { DRAFT_FEATURE_DIM, extractDraftFeatures } from "../features/draftFeatures.js";
import { PLACE_FEATURE_DIM, extractPlaceFeatures } from "../features/placeFeatures.js";
import { engineHexToBga } from "../replay/coordMap.js";
import { fastForwardToActionsPhase, toAoiValueBoard } from "./adapter.js";
import { encodeAoiValue, type AoiValueBoard } from "./encode.js";

export const VALUE_BASE_DIM = 392;
export const VALUE_FEATURE_DIM = 512;
export const ACTION_PRIOR_DIM = 96;
export const DRAFT_EXP_DIM = 232;
export const PLACE_EXP_DIM = 80;

const BASE_6_POWER_ACTIONS: readonly PowerActionId[] = ["bridge", "scholar", "tools2", "coins7", "spade1", "spade2"];
const LIBELLAS_4_TILES: readonly LibellasTileId[] = ["toolUnlock", "toolCoins", "scholar", "powerBridge"];

function clamp(v: number, lo = -10, hi = 10): number {
    if (!Number.isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 复用已预编码的 raw AoiValueBoard 与 areas 计算单座位 512 维特征（避免同盘面 4 座位重复构造 board）。
 */
export function encodeValue512WithBoard(
    state: GameState,
    seat: Seat,
    board: AoiValueBoard,
    areas: readonly number[],
    out?: Float32Array,
): { round: number; vp: number; features: Float32Array } {
    const buf = out && out.length === VALUE_FEATURE_DIM ? out : new Float32Array(VALUE_FEATURE_DIM);
    buf.fill(0);

    const isExp = expansionOf(state);
    if (!isExp) {
        const enc = encodeAoiValue(board, seat);
        for (let i = 0; i < VALUE_BASE_DIM; i++) buf[i] = enc.features[i];
        return { round: enc.round, vp: enc.vp, features: buf };
    }

    // 扩展局前 392 维真实语义修补：对手 chrono 占格阻断空地扩张统计，再用引擎精确 largestArea 覆写 idx 24/25
    let hasOppChrono = false;
    for (const hs of Object.values(state.hexes)) {
        if (hs.structure === null && hs.chrono !== undefined && hs.chrono !== seat) {
            hasOppChrono = true;
            break;
        }
    }
    let evalBoard = board;
    if (hasOppChrono) {
        const patchedB = { ...board.b };
        const mapId = state.options.mapId as "aoi-base" | "aoi-small";
        for (const [engHex, hs] of Object.entries(state.hexes)) {
            if (hs.structure === null && hs.chrono !== undefined && hs.chrono !== seat) {
                const bgaHex = engineHexToBga(engHex, mapId);
                patchedB[bgaHex] = { i: hs.chrono, t: "w", neutral: true, annex: false, city: true };
            }
        }
        evalBoard = { ...board, b: patchedB };
    }
    const enc = encodeAoiValue(evalBoard, seat);
    for (let i = 0; i < VALUE_BASE_DIM; i++) buf[i] = enc.features[i];

    const mySize = areas[seat] ?? 0;
    let myAreaPrize = 0;
    if (mySize > 0) {
        let higher = 0;
        let tied = 0;
        for (let i = 0; i < areas.length; i++) {
            if (areas[i] > mySize) higher++;
            else if (areas[i] === mySize) tied++;
        }
        const prizes = [18, 12, 6];
        let pSum = 0;
        for (let k = higher; k < Math.min(3, higher + tied); k++) pSum += prizes[k];
        myAreaPrize = Math.floor(pSum / tied);
    }
    buf[24] = myAreaPrize / 18;
    buf[25] = mySize / 12;

    // ---------------- 后 120 维 [392..511]：《过去与未来》扩展专属特征 ----------------
    let idx = VALUE_BASE_DIM;
    const put = (v: number) => {
        buf[idx++] = clamp(v);
    };

    const p = state.players[seat];
    const r = state.round;
    const roundsLeft = Math.max(0, LAST_ROUND - r);
    const geo = geometryOf(state);

    // A. 扩展开关 + 6 扩展派系 (13) [392..404]
    put(1.0);
    for (const fid of EXPANSION_FACTION_IDS) put(p.faction === fid ? 1 : 0);
    for (const fid of EXPANSION_FACTION_IDS) {
        put(state.players.some((op) => op.seat !== seat && op.faction === fid) ? 1 : 0);
    }

    // B. 扩展宫殿 18/19/20 + 扩展奖励板 11/12/13 (12) [405..416]
    const builtPal = activePalace(p);
    for (const pid of EXPANSION_PALACE_TILE_IDS) put(builtPal === null && p.palaceTile === pid ? 1 : 0);
    for (const pid of EXPANSION_PALACE_TILE_IDS) put(builtPal === pid ? 1 : 0);
    for (const bid of EXPANSION_BONUS_TILE_IDS) put(p.bonusTile === bid ? 1 : 0);
    for (const bid of EXPANSION_BONUS_TILE_IDS) {
        const onBoard = state.board.bonusTiles.find((x) => x.id === bid);
        put(onBoard !== undefined ? (1 + onBoard.coins * 0.25) / 2.5 : 0);
    }

    // C. 扩展能力板 13~17 + 扩展创新板 19~21 (21) [417..437]
    for (const cid of EXPANSION_COMPETENCY_IDS) put(p.competencies.includes(cid) ? 1 : 0);
    for (const cid of EXPANSION_COMPETENCY_IDS) {
        put(((state.board.competenciesLeft[cid] ?? 0) > 0 && !p.competencies.includes(cid)) ? 1 : 0);
    }
    for (const cid of EXPANSION_COMPETENCY_IDS) put(state.board.competenciesOut.includes(cid) ? 1 : 0);
    for (const iid of EXPANSION_INNOVATION_IDS) put(p.innovations.includes(iid) ? 1 : 0);
    for (const iid of EXPANSION_INNOVATION_IDS) {
        put(state.board.innovationDisplay.some((s) => s.tile === iid && s.takenBy === null) ? 1 : 0);
    }

    // D. 扩展书本行动 7~9 + 城市板 unlock + 老桥白桥与组城桥能量 (10) [438..447]
    for (const ba of EXPANSION_BOOK_ACTION_IDS) put(state.board.bookActions.includes(ba) ? 1 : 0);
    for (const ba of EXPANSION_BOOK_ACTION_IDS) {
        put(state.board.bookActions.includes(ba) && !state.board.bookActionsUsed.includes(ba) ? 1 : 0);
    }
    put(p.cityTiles.filter((c) => c === "unlock").length / 2);
    put((state.board.cityTilesLeft.unlock ?? 0) / 3);
    const ownBridges = state.bridges.filter((b) => b.owner === seat);
    const hasWhiteBridge = ownBridges.some((b) => b.neutral === true);
    const bridgeCityPwr = cityBridgePower(state, seat);
    put(hasWhiteBridge ? 1 : 0);
    put((bridgeCityPwr * ownBridges.length) / 4);

    // E. 时间旅行 (chrono) 风险、解锁成本与桥接收益专项 (20) [448..467]
    const myChronos: HexId[] = [];
    const oppChronos: HexId[] = [];
    const myStructHexes: HexId[] = [];
    for (const [hx, hs] of Object.entries(state.hexes)) {
        if (hs.structure?.owner === seat) myStructHexes.push(hx);
        if (hs.chrono === seat) myChronos.push(hx);
        else if (hs.chrono !== undefined) oppChronos.push(hx);
    }
    const spadeRate = toolsPerSpade(p);
    let totalSpadesToResolve = 0;
    let zeroSpadeChronos = 0;
    for (const chx of myChronos) {
        const d = terrainDistance(state.hexes[chx].terrain, p.homeTerrain);
        totalSpadesToResolve += d;
        if (d === 0) zeroSpadeChronos++;
    }
    let areaWithoutChrono = mySize;
    if (myChronos.length > 0 && myStructHexes.length > 0) {
        const stateNoChrono: GameState = {
            ...state,
            hexes: Object.fromEntries(
                Object.entries(state.hexes).map(([k, v]) => (v.chrono === seat ? [k, { ...v, chrono: undefined }] : [k, v])),
            ),
        };
        areaWithoutChrono = largestArea(stateNoChrono, seat);
    }
    const chronoAreaGain = Math.max(0, mySize - areaWithoutChrono);

    let oppChronoBlockingNear = 0;
    let oppChronoBlockingHome = 0;
    if (oppChronos.length > 0) {
        const myReach = reachSet(state, seat);
        for (const ohx of oppChronos) {
            if (myReach.has(ohx)) {
                const d = terrainDistance(state.hexes[ohx].terrain, p.homeTerrain);
                if (d <= 1) oppChronoBlockingNear++;
                if (d === 0) oppChronoBlockingHome++;
            }
        }
    }
    const hasChronoSource = p.bonusTile === "timeTravelAction" && !p.specialsUsed.includes("bonus:timeTravelAction");
    const canPlaceChronoNow = chronoLeft(state) > 0 && p.scholarsInSupply > 0;

    put(myChronos.length / 3);
    put(myChronos.length > 0 ? 1 : 0);
    put((myChronos.length * 5) / 15);
    put(r === LAST_ROUND && p.passed ? (myChronos.length * 5) / 15 : 0);
    put(zeroSpadeChronos / 2);
    put(totalSpadesToResolve / 6);
    put((totalSpadesToResolve * spadeRate) / 15);
    put(myChronos.length > 0 ? Math.min(1, p.tools / Math.max(1, totalSpadesToResolve * spadeRate)) : 1);
    put((myChronos.length * (7 - r)) / 12);
    put(chronoAreaGain / 6);
    put(oppChronos.length / 4);
    put(oppChronoBlockingNear / 3);
    put(oppChronoBlockingHome / 2);
    put(chronoLeft(state) / 9);
    put(p.scholarsInSupply / 7);
    put(hasChronoSource ? 1 : 0);
    put(hasChronoSource && canPlaceChronoNow ? 1 : 0);
    put(p.buildingsLeft.workshop / 9);
    put(myChronos.length > 0 && p.buildingsLeft.workshop === 0 ? 1 : 0);
    put(areaComponents(state, seat).length / 4);

    // F. 解锁 (unlock) 经济与高价值重开目标 (14) [468..481]
    let totalOppUnlocks = 0;
    let maxOppUnlocks = 0;
    for (const op of state.players) {
        if (op.seat === seat) continue;
        totalOppUnlocks += op.unlocks;
        if (op.unlocks > maxOppUnlocks) maxOppUnlocks = op.unlocks;
    }
    const liquidPower = p.power[2] + Math.floor(p.power[1] / 2);
    const totalBooks = DISCIPLINES.reduce((s, d) => s + p.books[d], 0);
    const usedPa = state.board.powerActionsUsed;
    const usedBa = state.board.bookActionsUsed;
    const canReopenPowerSpade = p.unlocks > 0 && ((usedPa.includes("spade2") && liquidPower >= 6) || (usedPa.includes("spade1") && liquidPower >= 4));
    const canReopenPowerCoinsTools = p.unlocks > 0 && ((usedPa.includes("coins7") || usedPa.includes("tools2")) && liquidPower >= 4);
    const canReopenBook = p.unlocks > 0 && usedBa.length > 0 && totalBooks >= 1;
    const canReopenOwnSpecial = p.unlocks > 0 && p.specialsUsed.length > 0;

    put(p.unlocks / 3);
    put(p.unlocks > 0 ? 1 : 0);
    put(p.unlocks >= 2 ? 1 : 0);
    put(totalOppUnlocks / 6);
    put(maxOppUnlocks / 3);
    put(unlocksLeft(state) / 9);
    put(state.turn?.seat === seat && state.turn.unlockUsed === true ? 1 : 0);
    put(usedPa.length / 6);
    put(usedBa.length / 3);
    put(p.specialsUsed.length / 3);
    put(canReopenPowerSpade ? 1 : 0);
    put(canReopenPowerCoinsTools ? 1 : 0);
    put(canReopenBook ? 1 : 0);
    put(canReopenOwnSpecial ? 1 : 0);

    // G. 扩展派系专属状态 (20) [482..501]
    const fut = p.futurist;
    for (const roundSlot of [2, 4, 6] as const) {
        const tile = futuristIncomeTile(p, roundSlot);
        put(tile === "tools" ? 1 : 0);
        put(tile === "books" ? 1 : 0);
    }
    put(fut !== undefined && futuristIncomeTile(p, 2) === "unlock" ? 1 : 0);
    put(fut !== undefined && futuristIncomeTile(p, 4) === "unlock" ? 1 : 0);
    put(fut !== undefined && futuristIncomeTile(p, 6) === "unlock" ? 1 : 0);
    put(fut?.profit30 === "coins" ? 1 : fut?.profit30 === "chrono" ? -1 : 0);
    put(fut?.profit30 !== null && fut?.profit30 !== undefined ? Math.max(0, 30 - p.vp) / 10 : 0);
    put(fut?.profit40 === "tools" ? 1 : fut?.profit40 === "levels" ? -1 : 0);

    const libTiles = p.libellasTiles ?? [];
    for (const lt of LIBELLAS_4_TILES) put(libTiles.includes(lt) ? 1 : 0);
    const schoolsLeftToUpgrade = p.buildingsLeft.school + p.buildingsLeft.university;
    put(Math.min(libTiles.length, schoolsLeftToUpgrade) / 4);

    put(p.faction === "riverguards" ? ownBridges.length / 3 : 0);
    put(p.faction === "aristocrats" ? (p.buildingsLeft.palace + p.buildingsLeft.university) / 2 : 0);
    put(p.faction === "mechas" ? Math.min(3, totalBooks) / 3 : 0);

    // H. 扩展实时计分与跨轮次协同增量 (10) [502..511]
    const trueInc = incomeOf(p, state.options, state.bridges, state.hexes);
    const trueIncVal = (trueInc.coins ?? 0) + (trueInc.tools ?? 0) * 2 + (trueInc.power ?? 0) * 0.5
        + (trueInc.scholars ?? 0) * 3.5 + ((trueInc.books?.gray ?? 0) * 2.5) + (trueInc.vp ?? 0) * 1.2;
    put((trueIncVal * roundsLeft) / 80);

    let myWorkshops = 0;
    let myGuilds = 0;
    let totalBuildingPower = 0;
    for (const hx of myStructHexes) {
        const st = state.hexes[hx].structure!;
        if (st.type === "workshop") myWorkshops++;
        else if (st.type === "guild") myGuilds++;
        totalBuildingPower += STRUCTURE_POWER[st.type] + (st.annex ? 1 : 0);
    }
    const expPassVp = (builtPal === 19 ? 3 * p.cityTiles.length : 0)
        + (p.bonusTile === "bridgePass" ? 3 * ownBridges.length : 0)
        + (p.bonusTile === "workshopPass" ? myWorkshops : 0);
    put(expPassVp / 15);

    let largestCluster = 0;
    if (myStructHexes.length > 0) {
        const visited = new Set<HexId>();
        for (const start of myStructHexes) {
            if (visited.has(start)) continue;
            let sz = 0;
            const q = [start];
            visited.add(start);
            while (q.length > 0) {
                const cur = q.pop()!;
                sz++;
                for (const other of myStructHexes) {
                    if (!visited.has(other) && isAdjacent(geo, ownBridges, cur, other)) {
                        visited.add(other);
                        q.push(other);
                    }
                }
            }
            if (sz > largestCluster) largestCluster = sz;
        }
    }
    const metropolisVp = largestCluster >= 8 ? 24 : largestCluster === 7 ? 18 : largestCluster === 6 ? 12 : 0;
    put(largestCluster / 10);
    put(metropolisVp / 24);
    put(totalBuildingPower / 24);

    const totalSci = DISCIPLINES.reduce((s, d) => s + p.science[d], 0);
    put(builtPal === 18 ? (48 - totalSci) / 36 : 0);
    put(p.competencies.includes("actionGuildVpCoins") && !p.specialsUsed.includes("competency:actionGuildVpCoins") ? myGuilds / 4 : 0);

    const evalFutureRoundFit = (targetRound: number): number => {
        if (targetRound > LAST_ROUND) return 0;
        const rsId = state.board.roundScores[targetRound - 1];
        if (!rsId) return 0;
        const def = ROUND_SCORE_TILES[rsId];
        let fit = 0;
        if (def.action === "workshop" || def.action === "spade") fit = p.buildingsLeft.workshop / 9;
        else if (def.action === "guild") fit = (myWorkshops > 0 && p.buildingsLeft.guild > 0) ? Math.min(1, myWorkshops / 3) : 0;
        else if (def.action === "school") fit = (myGuilds > 0 && p.buildingsLeft.school > 0) ? Math.min(1, myGuilds / 2) : 0;
        else if (def.action === "bigBuilding") fit = (p.buildingsLeft.palace + p.buildingsLeft.university) / 2;
        else if (def.action === "city") fit = cityProgress(state, seat);
        else if (def.action === "innovation") fit = Math.min(1, totalBooks / 5) * (p.innovations.length < 3 ? 1 : 0);
        else if (def.action === "scholar" || def.action === "level") fit = (p.scholars + (trueInc.scholars ?? 0)) / 3;
        else if (def.action === "track") fit = (5 - p.sailing - p.terraforming) / 5;
        if (targetRound === LAST_ROUND) {
            const fin = FINAL_ROUND_SCORES[state.board.finalRoundScore];
            if (fin.action === "guild" && myWorkshops > 0) fit += 0.3;
            else if (fin.action === "school" && myGuilds > 0) fit += 0.3;
            else if ((fin.action === "workshop" || fin.action === "borderWorkshop") && p.buildingsLeft.workshop > 0) fit += 0.3;
        }
        return fit * (def.vp / 5);
    };
    put(evalFutureRoundFit(r + 1));
    put(evalFutureRoundFit(r + 2));
    const nextSciBonus = r < LAST_ROUND
        ? (() => {
            const sb = scienceBonusOf(state, seat, r);
            return ((sb.gain.coins ?? 0) + (sb.gain.tools ?? 0) * 2 + (sb.gain.power ?? 0) * 0.5 + (sb.gain.scholars ?? 0) * 3.5 + sb.spades * 2.5) / 12;
        })()
        : 0;
    put(nextSciBonus);

    return { round: enc.round, vp: enc.vp, features: buf };
}

/** 提取单座位 512 维局中价值特征（无法编码时返回 null） */
export function encodeValue512(
    rawState: GameState,
    seat: Seat,
    out?: Float32Array,
): { round: number; vp: number; features: Float32Array } | null {
    const state = (rawState.phase === "scienceBonus" || rawState.phase === "income")
        ? fastForwardToActionsPhase(rawState)
        : rawState;
    const board = toAoiValueBoard(state, { raw: true });
    if (board === null) return null;
    const areas = expansionOf(state) ? state.players.map((pl) => largestArea(state, pl.seat)) : [];
    return encodeValue512WithBoard(state, seat, board, areas, out);
}

/** 提取 96 维坐标无关候选动作先验特征（供 ActionPriorMLP 粗筛高分支子决策） */
export function encodeActionPrior96(
    before: GameState,
    seat: Seat,
    action: Move,
    after: GameState,
    usedUnlock = false,
    usedConvert = false,
    out?: Float32Array,
): Float32Array {
    const buf = out && out.length === ACTION_PRIOR_DIM ? out : new Float32Array(ACTION_PRIOR_DIM);
    buf.fill(0);
    let idx = 0;
    const put = (v: number) => {
        buf[idx++] = clamp(v);
    };

    const p0 = before.players[seat];
    const p1 = after.players[seat] ?? p0;
    const r = Math.max(1, Math.min(LAST_ROUND, before.round || 1));
    const geo = geometryOf(before);

    put(r / 6);
    put((LAST_ROUND - r) / 6);
    put(before.players.filter((x) => !x.passed).length / Math.max(1, before.players.length));
    put(usedUnlock ? 1 : 0);
    put(usedConvert ? 1 : 0);
    put(before.pending.length > 0 ? 1 : 0);
    put(expansionOf(before) ? 1 : 0);
    put(p0.unlocks / 3);

    const t = action.t;
    put(t === "terraformAndBuild" && action.build ? 1 : 0);
    put(t === "terraformAndBuild" && !action.build ? 1 : 0);
    put(t === "terraformAndBuild" && action.flight === true ? 1 : 0);
    put(t === "terraformAndBuild" && action.tunnel === true ? 1 : 0);
    put(t === "upgrade" && action.to === "guild" ? 1 : 0);
    put(t === "upgrade" && action.to === "school" ? 1 : 0);
    put(t === "upgrade" && action.to === "palace" ? 1 : 0);
    put(t === "upgrade" && action.to === "university" ? 1 : 0);
    put(t === "advanceTrack" && action.track === "sailing" ? 1 : 0);
    put(t === "advanceTrack" && action.track === "terraforming" ? 1 : 0);
    put(t === "sendScholar" && action.space === 0 ? 1 : 0);
    put(t === "sendScholar" && typeof action.space === "number" && action.space > 0 ? 1 : 0);
    put(t === "sendScholar" && action.space === "return" ? 1 : 0);
    for (const pa of BASE_6_POWER_ACTIONS) put(t === "powerAction" && action.id === pa ? 1 : 0);
    put(t === "bookAction" ? 1 : 0);
    put(t === "bookAction" && (action.id === "freeGuild" || action.id === "freeWorkshop" || action.id === "spade3") ? 1 : 0);
    put(t === "developInnovation" ? 1 : 0);
    put(t === "specialAction" ? 1 : 0);
    put(t === "specialAction" && action.source.startsWith("palace:") ? 1 : 0);
    put(t === "toolBridge" || t === "riverCity" ? 1 : 0);
    put(t === "placeAnnex" ? 1 : 0);
    put(t === "pass" ? 1 : 0);
    put(t === "decide" ? 1 : 0);

    let targetHex: HexId | null = null;
    if ("hex" in action && typeof action.hex === "string") targetHex = action.hex;
    else if (action.t === "decide" && "hex" in action.choice && typeof action.choice.hex === "string") targetHex = action.choice.hex;
    else if (action.t === "toolBridge") targetHex = action.a;

    if (targetHex !== null && before.hexes[targetHex] !== undefined) {
        const adj = neighbors(geo, targetHex);
        const isRiv = isRiverside(geo, targetHex);
        const isBrd = adj.length < 6;
        let adjOwn = 0;
        let adjOpp = 0;
        let adjOppPower = 0;
        let adjEmptyHome = 0;
        let adjEmpty1Spade = 0;
        for (const nb of adj) {
            const hs = before.hexes[nb];
            if (!hs) continue;
            if (hs.structure !== null) {
                if (hs.structure.owner === seat) adjOwn++;
                else {
                    adjOpp++;
                    adjOppPower += STRUCTURE_POWER[hs.structure.type] + (hs.structure.annex ? 1 : 0);
                }
            } else if (hs.chrono === undefined || hs.chrono === seat) {
                const td = terrainDistance(hs.terrain, p0.homeTerrain);
                if (td === 0) adjEmptyHome++;
                else if (td === 1) adjEmpty1Spade++;
            }
        }
        const resolvesOwnChrono = before.hexes[targetHex].chrono === seat && after.hexes[targetHex]?.chrono === undefined;
        const distBefore = terrainDistance(before.hexes[targetHex].terrain, p0.homeTerrain);
        put(1);
        put(isRiv ? 1 : 0);
        put(isBrd ? 1 : 0);
        put(distBefore / 3);
        put(adjOwn / 4);
        put(adjOwn > 0 ? 1 : 0);
        put(adjOpp / 4);
        put(adjOpp > 0 ? 1 : 0);
        put(adjOppPower / 8);
        put(adjEmptyHome / 3);
        put(adjEmpty1Spade / 4);
        put(resolvesOwnChrono ? 1 : 0);
        put((isRiv && (p0.bonusTile === "riverWorkshop" || p0.faction === "navigators")) ? 1 : 0);
        put((isBrd && p0.competencies.includes("borderWorkshopVp")) ? 1 : 0);
        put(after.hexes[targetHex]?.structure?.city !== null && before.hexes[targetHex]?.structure?.city === null ? 1 : 0);
        put(after.hexes[targetHex]?.chrono === seat && before.hexes[targetHex]?.chrono !== seat ? 1 : 0);
    } else {
        for (let k = 0; k < 16; k++) put(0);
    }

    const b0Books = DISCIPLINES.reduce((s, d) => s + p0.books[d], 0);
    const b1Books = DISCIPLINES.reduce((s, d) => s + p1.books[d], 0);
    const pow0 = p0.power[2] + 0.5 * p0.power[1];
    const pow1 = p1.power[2] + 0.5 * p1.power[1];
    const sci0 = DISCIPLINES.reduce((s, d) => s + p0.science[d], 0);
    const sci1 = DISCIPLINES.reduce((s, d) => s + p1.science[d], 0);
    const inc0 = incomeOf(p0, before.options, before.bridges, before.hexes);
    const inc1 = incomeOf(p1, after.options, after.bridges, after.hexes);
    const incVal = (inc: ReturnType<typeof incomeOf>) =>
        (inc.coins ?? 0) + (inc.tools ?? 0) * 2 + (inc.power ?? 0) * 0.5 + (inc.scholars ?? 0) * 3.5 + ((inc.books?.gray ?? 0) * 2.5) + (inc.vp ?? 0) * 1.2;
    const dInc = incVal(inc1) - incVal(inc0);
    const area0 = largestArea(before, seat);
    const area1 = largestArea(after, seat);
    const cp0 = cityProgress(before, seat);
    const cp1 = cityProgress(after, seat);

    put((p1.vp - p0.vp) / 12);
    put((p1.coins - p0.coins) / 10);
    put((p1.tools - p0.tools) / 6);
    put((p1.scholars - p0.scholars) / 3);
    put((b1Books - b0Books) / 4);
    put((pow1 - pow0) / 8);
    put((p1.unlocks - p0.unlocks) / 2);
    put((sci1 - sci0) / 4);
    put((p1.keys - p0.keys) / 2);
    put(p1.sailing - p0.sailing);
    put(p1.terraforming - p0.terraforming);
    put(dInc / 8);
    put((dInc * (LAST_ROUND - r)) / 24);
    put((area1 - area0) / 4);
    put(cp1 - cp0);
    put(p1.cityTiles.length - p0.cityTiles.length);
    put(p1.innovations.length - p0.innovations.length);
    put(p1.competencies.length - p0.competencies.length);
    put((activePalace(p1) !== null ? 1 : 0) - (activePalace(p0) !== null ? 1 : 0));
    put((p0.buildingsLeft.workshop - p1.buildingsLeft.workshop) / 2);
    put((p0.buildingsLeft.guild - p1.buildingsLeft.guild) / 2);
    put((p0.buildingsLeft.school - p1.buildingsLeft.school) / 2);
    put(p1.passed && !p0.passed ? 1 : 0);
    const passOrderIdx = after.nextTurnOrder.indexOf(seat);
    put(p1.passed && passOrderIdx >= 0 ? (4 - passOrderIdx) / 4 : 0);
    const passTileCoins = t === "pass" && action.bonusTile !== null
        ? (before.board.bonusTiles.find((x) => x.id === action.bonusTile)?.coins ?? 0)
        : 0;
    put(passTileCoins / 4);
    const sci9Before = DISCIPLINES.filter((d) => p0.science[d] >= 9).length;
    const sci9After = DISCIPLINES.filter((d) => p1.science[d] >= 9).length;
    const sci12Before = DISCIPLINES.filter((d) => p0.science[d] >= 12).length;
    const sci12After = DISCIPLINES.filter((d) => p1.science[d] >= 12).length;
    put(sci9After - sci9Before);
    put(sci12After - sci12Before);
    const activeResLeft = p0.coins * 0.4 + p0.tools * 1.2 + p0.scholars * 2.0 + b0Books * 1.5 + pow0 * 0.4;
    put(t === "pass" ? activeResLeft / 25 : 0);

    const activeOpps = before.players.filter((op) => op.seat !== seat && !op.passed);
    const oppsWithPow4 = activeOpps.filter((op) => op.power[2] + Math.floor(op.power[1] / 2) >= 4).length;
    const oppsWithPow6 = activeOpps.filter((op) => op.power[2] + Math.floor(op.power[1] / 2) >= 6).length;
    const oppsWithBooks2 = activeOpps.filter((op) => DISCIPLINES.reduce((s, d) => s + op.books[d], 0) >= 2).length;
    const oppsWithBooks5 = activeOpps.filter((op) => DISCIPLINES.reduce((s, d) => s + op.books[d], 0) >= 5).length;
    const oppsWithSch = activeOpps.filter((op) => op.scholars >= 1).length;

    const isSharedAction = t === "powerAction" || t === "bookAction" || t === "developInnovation" || (t === "sendScholar" && action.space === 0);
    put(activeOpps.length / 3);
    put(isSharedAction ? 1 : 0);
    put(t === "powerAction" ? oppsWithPow4 / 3 : 0);
    put(t === "powerAction" && action.id === "spade2" ? oppsWithPow6 / 3 : 0);
    put(t === "bookAction" ? oppsWithBooks2 / 3 : 0);
    put(t === "developInnovation" ? oppsWithBooks5 / 3 : 0);
    put(t === "sendScholar" && action.space === 0 ? oppsWithSch / 3 : 0);
    const curRs = before.board.roundScores[r - 1] ? ROUND_SCORE_TILES[before.board.roundScores[r - 1]] : undefined;
    put(curRs ? curRs.vp / 5 : 0);
    put(scoresNow(before)[seat] / 120);
    put(p0.coins / 15);
    put(p0.tools / 8);
    put(p0.scholars / 4);
    put(b0Books / 6);
    put(pow0 / 12);
    put(area0 / 14);
    put(cp0);

    return buf;
}

/** 提取 232 维扩展轮抽与未来人开局摆法特征（DraftNetExp 输入） */
export function encodeDraftExp232(state: GameState, seat: Seat, move: Move, out?: Float32Array): Float32Array {
    const buf = out && out.length === DRAFT_EXP_DIM ? out : new Float32Array(DRAFT_EXP_DIM);
    buf.fill(0);
    const base = extractDraftFeatures(state, seat, move);
    for (let i = 0; i < DRAFT_FEATURE_DIM; i++) buf[i] = base[i];

    let idx = DRAFT_FEATURE_DIM;
    const put = (v: number) => {
        buf[idx++] = clamp(v);
    };

    const draft = state.board.draft;
    const myPick = draft?.picks[seat];
    let faction: FactionId | null = myPick?.faction ?? state.players[seat]?.faction ?? null;
    let palace: PalaceTileId | null = myPick?.palaceTile ?? state.players[seat]?.palaceTile ?? null;
    let bonus: BonusTileId | null = myPick?.bonusTile ?? state.players[seat]?.bonusTile ?? null;
    let isFuturistSetupMove = false;
    let futIncome: readonly string[] = [];
    let fut30: string | null = null;
    let fut40: string | null = null;

    if (move.t === "decide") {
        if (move.choice.kind === "draftPick") {
            const it = move.choice.item;
            if (it.category === "faction") faction = it.id;
            else if (it.category === "palaceTile") palace = it.id;
            else if (it.category === "bonusTile") bonus = it.id;
        } else if (move.choice.kind === "palaceTile") {
            palace = move.choice.tile;
        } else if (move.choice.kind === "futuristSetup") {
            isFuturistSetupMove = true;
            futIncome = move.choice.income;
            fut30 = move.choice.profit30;
            fut40 = move.choice.profit40;
        }
    }

    put(expansionOf(state) ? 1 : 0);
    for (const fid of EXPANSION_FACTION_IDS) put(faction === fid ? 1 : 0);
    for (const pid of EXPANSION_PALACE_TILE_IDS) put(palace === pid ? 1 : 0);
    for (const bid of EXPANSION_BONUS_TILE_IDS) put(bonus === bid ? 1 : 0);

    for (const ba of EXPANSION_BOOK_ACTION_IDS) put(state.board.bookActions.includes(ba) ? 1 : 0);
    for (const iid of EXPANSION_INNOVATION_IDS) put(state.board.innovationDisplay.some((s) => s.tile === iid) ? 1 : 0);
    const compOnBoard = new Set<string>(DISCIPLINES.flatMap((d) => state.board.competencyGrid[d]));
    for (const cid of EXPANSION_COMPETENCY_IDS) put(compOnBoard.has(cid) ? 1 : 0);
    put(state.board.competenciesOut.length / 5);

    const oppFacs = new Set<string>();
    const oppPals = new Set<number>();
    if (draft) {
        draft.picks.forEach((pk, s) => {
            if (s === seat) return;
            if (pk.faction) oppFacs.add(pk.faction);
            if (pk.palaceTile) oppPals.add(pk.palaceTile);
        });
    }
    for (const fid of EXPANSION_FACTION_IDS) put(oppFacs.has(fid) ? 1 : 0);
    for (const pid of EXPANSION_PALACE_TILE_IDS) put(oppPals.has(pid) ? 1 : 0);

    put(isFuturistSetupMove ? 1 : 0);
    for (let slot = 0; slot < 3; slot++) {
        const inc = futIncome[slot];
        put(inc === "tools" ? 1 : 0);
        put(inc === "books" ? 1 : 0);
        put(inc === "unlock" ? 1 : 0);
    }
    put(fut30 === "coins" ? 1 : 0);
    put(fut30 === "chrono" ? 1 : 0);
    put(fut40 === "tools" ? 1 : 0);
    put(fut40 === "levels" ? 1 : 0);
    const r2Act = state.board.roundScores[1] ? ROUND_SCORE_TILES[state.board.roundScores[1]].action : null;
    put(isFuturistSetupMove && futIncome[0] === "tools" && (r2Act === "workshop" || r2Act === "guild" || r2Act === "spade") ? 1 : 0);
    put(isFuturistSetupMove && futIncome[0] === "books" && state.board.bookActions.includes("freeWorkshop") ? 1 : 0);
    put(isFuturistSetupMove && fut40 === "levels" && palace === 18 ? 1 : 0);
    put(faction === "riverguards" && bonus === "bridgePass" ? 1 : 0);

    return buf;
}

/** 提取 80 维扩展建筑与时间旅行 (chrono) 选格特征（PlacementNetExp 输入） */
export function encodePlaceExp80(state: GameState, seat: Seat, move: Move, out?: Float32Array): Float32Array {
    const buf = out && out.length === PLACE_EXP_DIM ? out : new Float32Array(PLACE_EXP_DIM);
    buf.fill(0);

    const isChrono = move.t === "decide" && move.choice.kind === "chrono" && !("skip" in move.choice);
    const targetHex: HexId | null = isChrono
        ? (move.choice as { kind: "chrono"; hex: HexId }).hex
        : (move.t === "decide" && (move.choice.kind === "initialWorkshop" || move.choice.kind === "placeBuilding") && !("skip" in move.choice))
            ? move.choice.hex
            : null;

    if (targetHex === null || !state.hexes[targetHex]) return buf;

    if (!isChrono) {
        const base = extractPlaceFeatures(state, seat, move);
        for (let i = 0; i < PLACE_FEATURE_DIM; i++) buf[i] = base[i];
    } else {
        const proxyMove: Move = { t: "decide", id: move.id, choice: { kind: "placeBuilding", hex: targetHex } };
        const proxyState: GameState = {
            ...state,
            pending: [{ id: move.id, seat, kind: "placeBuilding", structure: "workshop" }],
        };
        const base = extractPlaceFeatures(proxyState, seat, proxyMove);
        for (let i = 0; i < PLACE_FEATURE_DIM; i++) buf[i] = base[i];
    }

    let idx = PLACE_FEATURE_DIM;
    const put = (v: number) => {
        buf[idx++] = clamp(v);
    };

    const p = state.players[seat];
    const geo = geometryOf(state);
    const dist = terrainDistance(state.hexes[targetHex].terrain, p.homeTerrain);
    const isRiv = isRiverside(geo, targetHex);
    const ownOrigins = reachOrigins(state, seat);
    const ownBridges = state.bridges.filter((b) => b.owner === seat);
    const reachBefore = new Set(hexesInReach(geo, ownOrigins, Math.max(1, sailingValue(p)), ownBridges));
    const reachAfter = new Set(hexesInReach(geo, [...ownOrigins, targetHex], Math.max(1, sailingValue(p)), ownBridges));
    let newlyReachedHome = 0;
    for (const hx of reachAfter) {
        if (!reachBefore.has(hx) && state.hexes[hx]?.structure === null && state.hexes[hx].terrain === p.homeTerrain) {
            newlyReachedHome++;
        }
    }

    put(isChrono ? 1 : 0);
    put(dist / 3);
    put(dist === 0 ? 1 : 0);
    put(newlyReachedHome / 4);
    put(p.faction === "riverguards" && isRiv ? 1 : 0);
    put((LAST_ROUND - (state.round || 1)) / 6);
    for (const fid of EXPANSION_FACTION_IDS) put(p.faction === fid ? 1 : 0);

    return buf;
}
