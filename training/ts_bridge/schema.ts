// 统一特征编码与规范化编号契约（TS / C++20 / Python-JAX 三端 100% 逐位对齐基准）：
//  1. VALUE_FEATURE_DIM = 512：
//     - [0..391]  ：原版 AoI-Value 392 维特征（纯基础局与 encodeAoiValue 逐位误差 < 1e-6；
//                   开启《过去与未来》扩展时自动修正 chrono 终局连通桥接、对手 chrono 占格阻断与老桥组城能量）
//     - [392..511]：《过去与未来》120 维扩展专属特征（纯基础局恒为全 0）
//  2. ACTION_PRIOR_DIM = 96：坐标无关的候选宏回合增量先验特征（供 C++ L1 缓存内 ActionPriorMLP 使用）
//  3. DRAFT_EXP_DIM = 232：原版 180 维 DraftNet 特征 + 52 维扩展轮抽 & 未来人 24 种开局摆法特征
//  4. PLACE_EXP_DIM = 80 ：原版 68 维 PlacementNet 特征 + 12 维扩展落位 & 时间旅行 (chrono) 选格特征
import {
    BOOK_ACTION_IDS, BONUS_TILE_IDS, COMPETENCIES, COMPETENCY_IDS, DISCIPLINES,
    EXPANSION_BOOK_ACTION_IDS, EXPANSION_BONUS_TILE_IDS, EXPANSION_COMPETENCY_IDS,
    EXPANSION_FACTION_IDS, EXPANSION_INNOVATION_IDS, EXPANSION_PALACE_TILE_IDS,
    FACTION_IDS, FINAL_ROUND_SCORES, INNOVATION_IDS, LAST_ROUND, MAPS, PALACE_TILE_IDS,
    ROUND_SCORE_TILES, STRUCTURE_POWER, activePalace, areaComponents, bonusTileDef,
    chronoLeft, cityBridgePower, expansionOf, factionOf, futuristIncomeTile, geometryOf,
    hexesInReach, incomeOf, isAdjacent, isRiverside, largestArea, neighbors, palaceTileDef,
    reachOrigins, reachSet, resourceValue, sailingValue, scienceBonusOf, terrainDistance,
    toolsPerSpade, unlocksLeft,
    type BookActionId, type BonusTileId, type CompetencyId, type Discipline, type FactionId,
    type GameState, type HexId, type InnovationId, type LibellasTileId, type Move,
    type OfficialFactionId, type PalaceTileId, type PowerActionId, type Seat, type StructureType,
} from "@aoi/engine/aoi";
import {
    AOI_VALUE_BONUS_ID, AOI_VALUE_COMPETENCY_ID, AOI_VALUE_FACTION_ID,
    AOI_VALUE_FINAL_ROUND_EXTRA, AOI_VALUE_INNOVATION_ID, AOI_VALUE_ROUND_SCORE_ID,
    encodeAoiValue, fastForwardToActionsPhase, toAoiValueBoard,
    type AoiBuildingChar, type AoiTerrainChar, type AoiValueBoard,
} from "../../packages/bot/src/aoiValue/index.ts";
import { extractDraftFeatures, DRAFT_FEATURE_DIM } from "../../packages/bot/src/features/draftFeatures.ts";
import { extractPlaceFeatures, PLACE_FEATURE_DIM } from "../../packages/bot/src/features/placeFeatures.ts";
import { engineHexToBga } from "../../packages/bot/src/replay/coordMap.ts";
import { scoresNow } from "../../packages/bot/src/evaluate/evaluate.ts";
import { cityProgress } from "../../packages/bot/src/evaluate/potential.ts";

export const VALUE_BASE_DIM = 392;
export const VALUE_EXP_EXTRA_DIM = 120;
export const VALUE_FEATURE_DIM = 512;
export const ACTION_PRIOR_DIM = 96;
export const DRAFT_EXP_DIM = 232;
export const PLACE_EXP_DIM = 80;

export const ALL_18_FACTIONS: readonly OfficialFactionId[] = [...FACTION_IDS, ...EXPANSION_FACTION_IDS];
export const ALL_20_PALACES: readonly PalaceTileId[] = [...PALACE_TILE_IDS, ...EXPANSION_PALACE_TILE_IDS];
export const ALL_13_BONUSES: readonly BonusTileId[] = [...BONUS_TILE_IDS, ...EXPANSION_BONUS_TILE_IDS];
export const ALL_17_COMPETENCIES: readonly CompetencyId[] = [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS];
export const ALL_21_INNOVATIONS: readonly InnovationId[] = [...INNOVATION_IDS, ...EXPANSION_INNOVATION_IDS];
export const ALL_9_BOOK_ACTIONS: readonly BookActionId[] = [...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS];
export const BASE_6_POWER_ACTIONS: readonly PowerActionId[] = ["bridge", "scholar", "tools2", "coins7", "spade1", "spade2"];
export const LIBELLAS_4_TILES: readonly LibellasTileId[] = ["toolUnlock", "toolCoins", "scholar", "powerBridge"];

function clamp(v: number, lo = -10, hi = 10): number {
    if (!Number.isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
}

/** 按 aoi-base 行列顺序固定的 81 个陆地格引擎 HexId（下标 0..80，与 C++ hex 索引严格一致） */
export const LAND_HEXES_81: readonly HexId[] = (() => {
    const out: HexId[] = [];
    MAPS["aoi-base"].rows.forEach((line, r) => {
        [...line].forEach((ch, c) => {
            if (ch !== "." && ch !== "~") out.push(String.fromCharCode(65 + r) + (c + 1));
        });
    });
    if (out.length !== 81) throw new Error(`Expected 81 land hexes, got ${out.length}`);
    return out;
})();

export const HEX_TO_INDEX: ReadonlyMap<HexId, number> = new Map(LAND_HEXES_81.map((h, i) => [h, i]));

const TERRAIN_TO_CHAR: Record<string, AoiTerrainChar> = {
    desert: "D", plains: "P", swamp: "S", lake: "L", forest: "F", mountain: "M", wasteland: "W",
};
const STRUCT_TO_CHAR: Record<StructureType, AoiBuildingChar> = {
    workshop: "w", guild: "g", school: "s", palace: "p", university: "u", tower: "t", monument: "m", shipyard: "u",
};

/**
 * 提取 512 维局中价值特征：
 *  - 纯基础局（!expansionOf(state)）：前 392 维直接调用原版 raw toAoiValueBoard + encodeAoiValue，后 120 维恒为 0；
 *  - 过去与未来扩展局：前 392 维修正对手 chrono 占格阻断、本方 chrono 终局最大连通区域及老桥组城能量，后 120 维编码全部扩展状态。
 */
export function encodeValue512(rawState: GameState, seat: Seat, out?: Float32Array): { round: number; vp: number; features: Float32Array } {
    const state = (rawState.phase === "scienceBonus" || rawState.phase === "income")
        ? fastForwardToActionsPhase(rawState)
        : rawState;
    const buf = out && out.length === VALUE_FEATURE_DIM ? out : new Float32Array(VALUE_FEATURE_DIM);
    buf.fill(0);

    const isExp = expansionOf(state);
    const board = toAoiValueBoard(state, { raw: true });
    if (board === null) {
        throw new Error(`encodeValue512 requires 2..5p action-phase board on aoi-base/aoi-small (got phase=${state.phase}, round=${state.round})`);
    }

    if (!isExp) {
        const enc = encodeAoiValue(board, seat);
        for (let i = 0; i < VALUE_BASE_DIM; i++) buf[i] = enc.features[i];
        return { round: enc.round, vp: enc.vp, features: buf };
    }

    // 扩展局前 392 维真实语义修补：
    // 1) 对手放了 chrono 的空地在实际规则中禁止我方改造/建造：在临时编码盘面上标记为不可建虚拟占位（避免虚增 open/near 空地计数），
    //    随后将终局区域排名分 (idx 24) 与最大连片座数 (idx 25) 覆写为引擎含本方 chrono 中继连接后的精确值。
    const patchedB = { ...board.b };
    for (const [engHex, hs] of Object.entries(state.hexes)) {
        if (hs.structure === null && hs.chrono !== undefined && hs.chrono !== seat) {
            const bgaHex = engineHexToBga(engHex, state.options.mapId as "aoi-base" | "aoi-small");
            // 用对手虚拟中立 0 能量占位仅阻断 seat 视角的空地扩张统计，随后恢复精确区域分与建筑统计
            patchedB[bgaHex] = { i: hs.chrono, t: "w", neutral: true, annex: false, city: true };
        }
    }
    const patchedBoard: AoiValueBoard = { ...board, b: patchedB };
    const enc = encodeAoiValue(patchedBoard, seat);
    for (let i = 0; i < VALUE_BASE_DIM; i++) buf[i] = enc.features[i];

    // 用引擎真实 largestArea（自动包含本方 chrono 作为连接桥点但不计入座数）覆盖 idx 24 (area/18) 与 idx 25 (size/12)
    const areas = state.players.map((pl) => largestArea(state, pl.seat));
    const mySize = areas[seat];
    let myAreaPrize = 0;
    if (mySize > 0) {
        const higher = areas.filter((v) => v > mySize).length;
        const tied = areas.filter((v) => v === mySize).length;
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
    const nPlayers = state.players.length;
    const r = state.round;
    const roundsLeft = Math.max(0, LAST_ROUND - r);
    const geo = geometryOf(state);

    // A. 扩展开关 + 6 个扩展派系（本方 one-hot 6 + 对手在场标记 6）= 13 维 [392..404]
    put(1.0);
    for (const fid of EXPANSION_FACTION_IDS) put(p.faction === fid ? 1 : 0);
    for (const fid of EXPANSION_FACTION_IDS) {
        put(state.players.some((op) => op.seat !== seat && op.faction === fid) ? 1 : 0);
    }

    // B. 扩展宫殿 18/19/20（未建 plan 3 + 已建 active 3）+ 扩展奖励板 11/12/13（本方持有 3 + 公共池状态 3）= 12 维 [405..416]
    const builtPal = activePalace(p);
    for (const pid of EXPANSION_PALACE_TILE_IDS) {
        put(builtPal === null && p.palaceTile === pid ? 1 : 0);
    }
    for (const pid of EXPANSION_PALACE_TILE_IDS) {
        put(builtPal === pid ? 1 : 0);
    }
    for (const bid of EXPANSION_BONUS_TILE_IDS) {
        put(p.bonusTile === bid ? 1 : 0);
    }
    for (const bid of EXPANSION_BONUS_TILE_IDS) {
        const onBoard = state.board.bonusTiles.find((x) => x.id === bid);
        put(onBoard !== undefined ? (1 + onBoard.coins * 0.25) / 2.5 : 0);
    }

    // C. 扩展能力板 13~17（本方持有 5 + 展示区剩余 5 + 本局移除稀缺标记 5）+ 扩展创新板 19~21（持有 3 + 展示区可买 3）= 21 维 [417..437]
    for (const cid of EXPANSION_COMPETENCY_IDS) put(p.competencies.includes(cid) ? 1 : 0);
    for (const cid of EXPANSION_COMPETENCY_IDS) put(((state.board.competenciesLeft[cid] ?? 0) > 0 && !p.competencies.includes(cid)) ? 1 : 0);
    for (const cid of EXPANSION_COMPETENCY_IDS) put(state.board.competenciesOut.includes(cid) ? 1 : 0);
    for (const iid of EXPANSION_INNOVATION_IDS) put(p.innovations.includes(iid) ? 1 : 0);
    for (const iid of EXPANSION_INNOVATION_IDS) {
        put(state.board.innovationDisplay.some((s) => s.tile === iid && s.takenBy === null) ? 1 : 0);
    }

    // D. 扩展书本行动 7~9（本局在场 3 + 本轮可用 3）+ 城市板 unlock（已拿 1 + 剩余 1）+ 老桥白桥与组城桥能量 (2) = 10 维 [438..447]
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

    // E. 时间旅行 (chrono) 风险、解锁成本与桥接收益专项 = 20 维 [448..467]
    const myChronos: HexId[] = [];
    const oppChronos: HexId[] = [];
    const myStructHexes: HexId[] = [];
    for (const [hx, hs] of Object.entries(state.hexes)) {
        if (hs.structure?.owner === seat) myStructHexes.push(hx);
        if (hs.chrono === seat) myChronos.push(hx);
        else if (hs.chrono !== undefined) oppChronos.push(hx);
    }
    const spadeRate = toolsPerSpade(p);
    let minSpadesToResolve = 0;
    let totalSpadesToResolve = 0;
    let zeroSpadeChronos = 0;
    for (const chx of myChronos) {
        const d = terrainDistance(state.hexes[chx].terrain, p.homeTerrain);
        totalSpadesToResolve += d;
        if (d === 0) zeroSpadeChronos++;
        if (minSpadesToResolve === 0 || d < minSpadesToResolve) minSpadesToResolve = d;
    }
    // 计算如果去掉所有本方 chrono，最大区域会缩小多少（衡量 chrono 桥接战略价值）
    let areaWithoutChrono = 0;
    if (myChronos.length > 0 && myStructHexes.length > 0) {
        const stateNoChrono: GameState = {
            ...state,
            hexes: Object.fromEntries(
                Object.entries(state.hexes).map(([k, v]) => (v.chrono === seat ? [k, { ...v, chrono: undefined }] : [k, v])),
            ),
        };
        areaWithoutChrono = largestArea(stateNoChrono, seat);
    } else {
        areaWithoutChrono = mySize;
    }
    const chronoAreaGain = Math.max(0, mySize - areaWithoutChrono);

    // 对手 chrono 堵住我方相邻 0/1 铲扩张格数量
    let oppChronoBlockingNear = 0;
    let oppChronoBlockingHome = 0;
    const myReach = reachSet(state, seat);
    for (const ohx of oppChronos) {
        if (myReach.has(ohx)) {
            const d = terrainDistance(state.hexes[ohx].terrain, p.homeTerrain);
            if (d <= 1) oppChronoBlockingNear++;
            if (d === 0) oppChronoBlockingHome++;
        }
    }
    const hasChronoSource = p.bonusTile === "timeTravelAction" && !p.specialsUsed.includes("bonus:timeTravelAction");
    const canPlaceChronoNow = chronoLeft(state) > 0 && p.scholarsInSupply > 0;

    put(myChronos.length / 3);
    put(myChronos.length > 0 ? 1 : 0);
    put((myChronos.length * 5) / 15); // 潜在扣分敞口
    put(r === LAST_ROUND && p.passed ? (myChronos.length * 5) / 15 : 0); // 已锁定的终局扣分
    put(zeroSpadeChronos / 2);
    put(totalSpadesToResolve / 6);
    put((totalSpadesToResolve * spadeRate) / 15);
    put(myChronos.length > 0 ? Math.min(1, p.tools / Math.max(1, totalSpadesToResolve * spadeRate)) : 1);
    put((myChronos.length * (7 - r)) / 12); // 剩余消化时间充裕度
    put(chronoAreaGain / 6);
    put(oppChronos.length / 4);
    put(oppChronoBlockingNear / 3);
    put(oppChronoBlockingHome / 2);
    put(chronoLeft(state) / 9);
    put(p.scholarsInSupply / 7);
    put(hasChronoSource ? 1 : 0);
    put(hasChronoSource && canPlaceChronoNow ? 1 : 0);
    put(p.buildingsLeft.workshop / 9);
    put(myChronos.length > 0 && p.buildingsLeft.workshop === 0 ? 1 : 0); // 危险：没工坊库存却压着 chrono！
    put(areaComponents(state, seat).length / 4);

    // F. 解锁 (unlock) 经济与高价值重开目标 = 14 维 [468..481]
    const oppUnlocks = state.players.filter((op) => op.seat !== seat).map((op) => op.unlocks);
    const totalOppUnlocks = oppUnlocks.reduce((a, b) => a + b, 0);
    const maxOppUnlocks = oppUnlocks.length > 0 ? Math.max(...oppUnlocks) : 0;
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

    // G. 扩展派系专属状态（未来人 12 + 蜻蜓人 5 + 河流守卫/贵族/机械人/城市规划师 3）= 20 维 [482..501]
    const fut = p.futurist;
    for (const roundSlot of [2, 4, 6] as const) {
        const tile = futuristIncomeTile(p, roundSlot);
        put(tile === "tools" ? 1 : 0);
        put(tile === "books" ? 1 : 0);
        // 第 3 种 unlock 用两位的补集 + 有无标记联合表达，省维度：这里直接编码是否有未领板块与类别权重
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
    put((Math.min(libTiles.length, schoolsLeftToUpgrade)) / 4);

    put(p.faction === "riverguards" ? ownBridges.length / 3 : 0);
    put(p.faction === "aristocrats" ? (p.buildingsLeft.palace + p.buildingsLeft.university) / 2 : 0);
    put(p.faction === "mechas" ? Math.min(3, totalBooks) / 3 : 0);

    // H. 扩展实时计分与跨轮次协同增量 = 10 维 [502..511]
    // 1) 真实引擎总收入 vs 基础估算的扩展增量（河流守卫桥工具、宫殿 18~20、扩展奖励板）
    const trueInc = incomeOf(p, state.options, state.bridges, state.hexes);
    const trueIncVal = (trueInc.coins ?? 0) + (trueInc.tools ?? 0) * 2 + (trueInc.power ?? 0) * 0.5
        + (trueInc.scholars ?? 0) * 3.5 + ((trueInc.books?.gray ?? 0) * 2.5) + (trueInc.vp ?? 0) * 1.2;
    put((trueIncVal * roundsLeft) / 80);

    // 2) 扩展专属当轮 Pass 得分（宫殿 19: 3*城市、bridgePass: 3*桥、workshopPass: 1*工坊）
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

    // 3) 大都会 (最大直连建筑聚落) 与 宪法 (总建筑能量) 实时可得 VP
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

    // 4) 宫殿 18 剩余学科升级潜力 + 行动能力板 actionGuildVpCoins 价值
    const totalSci = DISCIPLINES.reduce((s, d) => s + p.science[d], 0);
    put(builtPal === 18 ? (48 - totalSci) / 36 : 0);
    put(p.competencies.includes("actionGuildVpCoins") && !p.specialsUsed.includes("competency:actionGuildVpCoins") ? myGuilds / 4 : 0);

    // 5) 跨轮展望信号：下一轮 (r+1) 与下两轮 (r+2) 回合计分板与当前基建匹配度 + 下轮科学奖励估值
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

    if (idx !== VALUE_FEATURE_DIM) {
        throw new Error(`VALUE_FEATURE_DIM mismatch: expected ${VALUE_FEATURE_DIM}, wrote ${idx}`);
    }
    return { round: enc.round, vp: enc.vp, features: buf };
}

/**
 * 提取 96 维坐标无关的候选宏回合增量特征（ActionPriorMLP 输入）：
 * 编码 (beforeState, initiatingAction, afterTurnState, usedUnlock, usedConvert)，
 * 既有目标格的精确局部几何（邻接吸能、临河、边缘、跨河连接），也有走完本回合的精确净增量。
 */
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

    // 1. 轮次与前置修饰 (8 维) [0..7]
    put(r / 6);
    put((LAST_ROUND - r) / 6);
    put(before.players.filter((x) => !x.passed).length / Math.max(1, before.players.length));
    put(usedUnlock ? 1 : 0);
    put(usedConvert ? 1 : 0);
    put(before.pending.length > 0 ? 1 : 0);
    put(expansionOf(before) ? 1 : 0);
    put(p0.unlocks / 3);

    // 2. 动作类型与细分语义 one-hot (28 维) [8..35]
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
    for (const pa of BASE_6_POWER_ACTIONS) put(t === "powerAction" && action.id === pa ? 1 : 0); // 6
    put(t === "bookAction" ? 1 : 0);
    put(t === "bookAction" && (action.id === "freeGuild" || action.id === "freeWorkshop" || action.id === "spade3") ? 1 : 0);
    put(t === "developInnovation" ? 1 : 0);
    put(t === "specialAction" ? 1 : 0);
    put(t === "specialAction" && action.source.startsWith("palace:") ? 1 : 0);
    put(t === "toolBridge" || t === "riverCity" ? 1 : 0);
    put(t === "placeAnnex" ? 1 : 0);
    put(t === "pass" ? 1 : 0);
    put(t === "decide" ? 1 : 0);

    // 3. 目标格局部几何特征（消除空间失明！对任何涉及具体 hex 的动作提取局部拓扑）(16 维) [36..51]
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
        put(adjOppPower / 8); // 给对手送吸能的潜在规模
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

    // 4. 走完本回合的精确状态净增量 Δ(after - before) (28 维) [52..79]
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
    // Pass 顺位价值与新拿奖励板金币
    const passOrderIdx = after.nextTurnOrder.indexOf(seat);
    put(p1.passed && passOrderIdx >= 0 ? (4 - passOrderIdx) / 4 : 0);
    const passTileCoins = t === "pass" && action.bonusTile !== null
        ? (before.board.bonusTiles.find((x) => x.id === action.bonusTile)?.coins ?? 0)
        : 0;
    put(passTileCoins / 4);
    // 学科跨过 9 级收入线 / 抢占 12 级封顶
    const sci9Before = DISCIPLINES.filter((d) => p0.science[d] >= 9).length;
    const sci9After = DISCIPLINES.filter((d) => p1.science[d] >= 9).length;
    const sci12Before = DISCIPLINES.filter((d) => p0.science[d] >= 12).length;
    const sci12After = DISCIPLINES.filter((d) => p1.science[d] >= 12).length;
    put(sci9After - sci9Before);
    put(sci12After - sci12Before);
    // 剩余手牌资源密度（惩罚带满手资源过早空 Pass）
    const activeResLeft = p0.coins * 0.4 + p0.tools * 1.2 + p0.scholars * 2.0 + b0Books * 1.5 + pow0 * 0.4;
    put(t === "pass" ? activeResLeft / 25 : 0);

    // 5. 公共竞争紧迫度（未 pass 对手能否抢走该公共行动/创新板/学者位）(16 维) [80..95]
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
    // 与当轮计分板匹配度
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

    if (idx !== ACTION_PRIOR_DIM) {
        throw new Error(`ACTION_PRIOR_DIM mismatch: expected ${ACTION_PRIOR_DIM}, wrote ${idx}`);
    }
    return buf;
}

/**
 * 提取 232 维扩展轮抽与未来人开局摆法特征（DraftNetExp 输入）：
 *  - [0..179] ：原版 180 维 extractDraftFeatures（纯基础候选 100% 兼容原版 DraftNet 权重）
 *  - [180..231]：52 维扩展专属轮抽特征（扩展 6 派系、宫殿 18~20、奖励板 11~13、展示区扩展板块，以及未来人 24 种 futuristSetup 编码）
 */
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

    // 1. 扩展标志 + 选后组合的扩展 ID one-hot (1 + 6 + 3 + 3 = 13 维) [180..192]
    put(expansionOf(state) ? 1 : 0);
    for (const fid of EXPANSION_FACTION_IDS) put(faction === fid ? 1 : 0);
    for (const pid of EXPANSION_PALACE_TILE_IDS) put(palace === pid ? 1 : 0);
    for (const bid of EXPANSION_BONUS_TILE_IDS) put(bonus === bid ? 1 : 0);

    // 2. 版面扩展展示区上下文（扩展书本行动 3 + 扩展创新板 3 + 扩展能力板在场 5 + 基础能力板被移除数 1）= 12 维 [193..204]
    for (const ba of EXPANSION_BOOK_ACTION_IDS) put(state.board.bookActions.includes(ba) ? 1 : 0);
    for (const iid of EXPANSION_INNOVATION_IDS) put(state.board.innovationDisplay.some((s) => s.tile === iid) ? 1 : 0);
    const compOnBoard = new Set<string>(DISCIPLINES.flatMap((d) => state.board.competencyGrid[d]));
    for (const cid of EXPANSION_COMPETENCY_IDS) put(compOnBoard.has(cid) ? 1 : 0);
    put(state.board.competenciesOut.length / 5);

    // 3. 对手已拿扩展派系/宫殿标记 (6 + 3 = 9 维) [205..213]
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

    // 4. 未来人 24 种开局摆法编码 (1 + 9 + 2 + 2 + 4 = 18 维) [214..231]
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
    // 协同项：R2 拿工具配早期工坊/行会计分、R2 拿书配早期创新、宫殿 18 配 40 分 4 级学科
    const r2Act = state.board.roundScores[1] ? ROUND_SCORE_TILES[state.board.roundScores[1]].action : null;
    put(isFuturistSetupMove && futIncome[0] === "tools" && (r2Act === "workshop" || r2Act === "guild" || r2Act === "spade") ? 1 : 0);
    put(isFuturistSetupMove && futIncome[0] === "books" && state.board.bookActions.includes("freeWorkshop") ? 1 : 0);
    put(isFuturistSetupMove && fut40 === "levels" && palace === 18 ? 1 : 0);
    put(faction === "riverguards" && bonus === "bridgePass" ? 1 : 0);

    if (idx !== DRAFT_EXP_DIM) {
        throw new Error(`DRAFT_EXP_DIM mismatch: expected ${DRAFT_EXP_DIM}, wrote ${idx}`);
    }
    return buf;
}

/**
 * 提取 80 维扩展建筑与时间旅行 (chrono) 选格特征（PlacementNetExp 输入）：
 *  - 若为 initialWorkshop / placeBuilding：前 68 维复用 extractPlaceFeatures，后 12 维补充扩展派系与桥接几何；
 *  - 若为 decide(chrono)：同样提取目标格的航行辐射、地形铲数、双工坊跨河桥接增益与卡对手家园度。
 */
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
        // 将 chrono 选格映射为虚拟 workshop 放置以完整复用前 68 维高质量空间几何特征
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

    // 后 12 维 [68..79]：chrono 标志、该格铲数负担、新增可达家园格 + 6 扩展派系 one-hot + 河流守卫架桥协同
    put(isChrono ? 1 : 0);
    put(dist / 3);
    put(dist === 0 ? 1 : 0);
    put(newlyReachedHome / 4);
    put(p.faction === "riverguards" && isRiv ? 1 : 0);
    put((LAST_ROUND - (state.round || 1)) / 6);
    for (const fid of EXPANSION_FACTION_IDS) put(p.faction === fid ? 1 : 0);

    if (idx !== PLACE_EXP_DIM) {
        throw new Error(`PLACE_EXP_DIM mismatch: expected ${PLACE_EXP_DIM}, wrote ${idx}`);
    }
    return buf;
}

/**
 * 规范化动作签名（消除 decision id 序号差异，供 TS 与 C++20 合法动作集合 100% 集合比对）
 */
export function canonicalMoveSignature(state: GameState, move: Move): string {
    const fmtBooks = (b?: Partial<Record<Discipline, number>>) =>
        DISCIPLINES.map((d) => `${d[0]}:${b?.[d] ?? 0}`).join(",");
    switch (move.t) {
        case "convert":
            return `conv:${move.conversion}:${move.times}:${move.color ?? "-"}`;
        case "sacrificePower":
            return `sac:${move.times}`;
        case "unlock":
            if (move.space.kind === "power") return `unl:p:${move.space.id}`;
            if (move.space.kind === "book") return `unl:b:${move.space.id}`;
            return `unl:s:${move.space.source}`;
        case "riverCity":
            return `rcity:${move.river}`;
        case "terraformAndBuild":
            return `tb:${move.hex}:${move.spades}:${move.build ? 1 : 0}:${move.flight ? 1 : 0}:${move.tunnel ? 1 : 0}`;
        case "upgrade":
            return `upg:${move.hex}:${move.to}`;
        case "advanceTrack":
            return `trk:${move.track}`;
        case "sendScholar":
            return `sch:${move.discipline}:${move.space}`;
        case "powerAction":
            return `pa:${move.id}:${move.occupied ? 1 : 0}`;
        case "bookAction":
            return `ba:${move.id}:${fmtBooks(move.books)}:${move.hex ?? "-"}:${move.occupied ? 1 : 0}`;
        case "developInnovation":
            return `inn:${move.tile}:${fmtBooks(move.books)}`;
        case "specialAction":
            return `sp:${move.source}:${move.hex ?? "-"}`;
        case "toolBridge": {
            const [a, b] = move.a < move.b ? [move.a, move.b] : [move.b, move.a];
            return `tbr:${a}-${b}`;
        }
        case "placeAnnex":
            return `anx:${move.hex}`;
        case "pass":
            return `pass:${move.bonusTile ?? "null"}`;
        case "endTurn":
            return "end";
        case "decide": {
            const c = move.choice;
            const pIdx = state.pending.findIndex((x) => x.id === move.id);
            const d = pIdx >= 0 ? state.pending[pIdx] : undefined;
            const packTag = d?.pack ? `@${d.pack.part}` : "";
            const idxSfx = pIdx > 0 ? `#${pIdx}` : "";
            const withIdx = (s: string) => `${s}${idxSfx}`;
            switch (c.kind) {
                case "pickSet": return withIdx(`d:set:${c.set}`);
                case "draftPick": return withIdx(`d:draft:${c.item.category}:${c.item.id}`);
                case "futuristSetup": return withIdx(`d:fut:${c.income.join(",")}:${c.profit30}:${c.profit40}`);
                case "initialWorkshop": return withIdx(`d:init:${c.hex}:${c.structure ?? (c.tower ? "tower" : "workshop")}`);
                case "leech": return withIdx(`d:leech:${c.accept ? 1 : 0}`);
                case "spades":
                    if ("skip" in c) return withIdx(`d:spades${packTag}:skip`);
                    return withIdx(`d:spades${packTag}:${c.hex}:${c.build ? 1 : 0}:${c.flight ? 1 : 0}:${c.tunnel ? 1 : 0}:${c.use ?? "all"}:${c.toHome ? 1 : 0}`);
                case "bridge": {
                    if ("skip" in c) return withIdx(`d:br${packTag}:skip`);
                    const [a, b] = c.a < c.b ? [c.a, c.b] : [c.b, c.a];
                    return withIdx(`d:br${packTag}:${a}-${b}`);
                }
                case "scienceLevels":
                    return withIdx("skip" in c ? `d:lvl:${d?.levels ?? 1}:skip` : `d:lvl:${d?.levels ?? 1}:${c.discipline}`);
                case "scienceKey":
                    return withIdx(`d:key:${d && d.kind === "scienceKey" ? d.discipline : "?"}:${c.useKey ? 1 : 0}`);
                case "bookColor":
                    return withIdx(`d:bcol${packTag}:${fmtBooks(c.books)}`);
                case "competency":
                    return withIdx(`d:comp:${c.tile}`);
                case "palaceTile":
                    return withIdx(`d:pal:${c.tile}`);
                case "cityTile":
                    return withIdx(`d:city:${c.tile}`);
                case "neutralBuilding":
                    if ("skip" in c) return withIdx("d:neut:skip");
                    return withIdx(`d:neut:${c.hex}:${c.flight ? 1 : 0}:${c.tunnel ? 1 : 0}`);
                case "placeBuilding":
                    return withIdx("skip" in c ? "d:place:skip" : `d:place:${c.hex}`);
                case "chrono":
                    return withIdx("skip" in c ? "d:chr:skip" : `d:chr:${c.hex}`);
                case "libellasTile":
                    return withIdx(`d:lib:${c.tile}`);
                case "upgradeWorkshop":
                    return withIdx("skip" in c ? "d:upgw:skip" : `d:upgw:${c.hex}`);
                default:
                    return withIdx(`d:other:${JSON.stringify(c)}`);
            }
        }
        default:
            return `other:${JSON.stringify(move)}`;
    }
}
