// DraftNet 候选特征提取器：接管开局轮抽 (draftPick)、固定组合选组 (pickSet) 与建宫殿选板块 (palaceTile)。
// 对每个合法候选试走一步（或投影选中的派系/地形/宫殿/奖励板），同时编码：
//  1. 公共版面上下文（6 轮计分板动作与科学奖励、终局额外计分、书本行动、场上创新板、能力板列分布）
//  2. 本方选后组合的官方专属 ID 条件掩码 + 通用连续属性（即使在扩展/DIY/民间派系下也能评估连续协同）
//  3. 地图地形质量（本方家园地形陆地格数、临河比例、1 铲邻格数）与对手相邻地形冲突度
import {
    BOOK_ACTION_IDS, BONUS_TILE_IDS, COMPETENCY_IDS, DISCIPLINES, DIY_PALACE_TILE_INCOME, FACTION_IDS,
    FINAL_ROUND_SCORE_IDS_BASE, INNOVATION_IDS, PALACE_TILE_IDS, PALACE_TILE_INCOME, PLANNING_DISPLAYS,
    PLANNING_IDS, ROUND_SCORE_TILES, applyMove, bonusTileDef, factionDef, geometryOf, isRiverside,
    palaceTileDef, terrainDistance,
    type BonusTileId, type FactionId, type GameState, type HexId, type Move, type PalaceTileId,
    type PlanningId, type ResourceBundle, type Seat,
} from "@aoi/engine/aoi";
import {
    isOfficialUnmodifiedBookAction, isOfficialUnmodifiedBonusTile, isOfficialUnmodifiedCompetency,
    isOfficialUnmodifiedFaction, isOfficialUnmodifiedInnovation, isOfficialUnmodifiedPalace,
} from "./commonFeatures.js";

function clampFinite(v: number, lo = -10, hi = 10): number {
    if (!Number.isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
}

function bundleValue(b?: ResourceBundle): number {
    if (!b) return 0;
    const books = (b.books?.gray ?? 0) + DISCIPLINES.reduce((s, d) => s + (b.books?.[d] ?? 0), 0);
    return (b.coins ?? 0) + (b.tools ?? 0) * 2 + (b.power ?? 0) * 0.5 + (b.scholars ?? 0) * 3.5 + books * 2.5 + (b.vp ?? 0) * 1.2;
}

interface ProjectedCombo {
    faction: FactionId | null;
    planning: PlanningId | null;
    palaceTile: PalaceTileId | null;
    bonusTile: BonusTileId | null;
    bonusCoins: number;
    pickedCategory: "faction" | "planning" | "palaceTile" | "bonusTile" | "set" | "shipSkill";
}

function projectComboAfterMove(state: GameState, seat: Seat, move: Move): ProjectedCombo {
    const p = state.players[seat];
    const draftPick = state.board.draft?.picks[seat];
    let faction: FactionId | null = draftPick?.faction ?? (p?.faction || null);
    let planning: PlanningId | null = draftPick?.planning ?? (p?.homeTerrain || null);
    let palaceTile: PalaceTileId | null = draftPick?.palaceTile ?? (p?.palaceTile ?? null);
    let bonusTile: BonusTileId | null = draftPick?.bonusTile ?? (p?.bonusTile ?? null);
    let bonusCoins = 0;
    let pickedCategory: ProjectedCombo["pickedCategory"] = "set";

    if (move.t === "decide") {
        if (move.choice.kind === "draftPick") {
            const it = move.choice.item;
            pickedCategory = it.category;
            if (it.category === "faction") faction = it.id;
            else if (it.category === "planning") planning = it.id;
            else if (it.category === "palaceTile") palaceTile = it.id;
            else if (it.category === "bonusTile") bonusTile = it.id;
        } else if (move.choice.kind === "pickSet") {
            pickedCategory = "set";
            const set = state.board.setupSets.find((s) => s.id === (move.choice as { kind: "pickSet"; set: number }).set);
            if (set) {
                faction = set.faction;
                planning = set.planning;
                bonusTile = set.bonusTile;
            }
        } else if (move.choice.kind === "palaceTile") {
            pickedCategory = "palaceTile";
            palaceTile = move.choice.tile;
        }
    }
    if (bonusTile !== null) {
        bonusCoins = state.board.bonusTiles.find((t) => t.id === bonusTile)?.coins ?? 0;
    }
    return { faction, planning, palaceTile, bonusTile, bonusCoins, pickedCategory };
}

/**
 * DraftNet 输入特征总维数：
 *  - 进度与顺位 & 本步挑选类别：16 维
 *  - 公共计分板（6 轮 × 7 + 终局 4）：46 维
 *  - 公共行动/创新/能力板（6 + 18 + 12）：36 维
 *  - 本方组合编码（派系 13+9 + 地形 7+5 + 宫殿 18+5 + 奖励板 11+5）：73 维
 *  - 剩余池规模与对手地形竞争：9 维
 *  合计 = 180 维
 */
export const DRAFT_FEATURE_DIM = 180;

export function extractDraftFeatures(state: GameState, seat: Seat, move: Move, out?: Float32Array): Float32Array {
    const buf = out && out.length === DRAFT_FEATURE_DIM ? out : new Float32Array(DRAFT_FEATURE_DIM);
    buf.fill(0);
    let idx = 0;
    const put = (v: number) => {
        buf[idx++] = clampFinite(v);
    };

    const nPlayers = state.players.length || state.board.draft?.picks.length || state.turnOrder.length || 4;
    const draft = state.board.draft;
    const myDraft = draft?.picks[seat];
    const combo = projectComboAfterMove(state, seat, move);

    // 1. 进度、顺位与挑选类别 (16 维)
    const totalPicked = draft
        ? draft.picks.reduce(
            (s, pk) => s + (pk.faction !== null ? 1 : 0) + (pk.planning !== null ? 1 : 0) + (pk.palaceTile !== null ? 1 : 0) + (pk.bonusTile !== null ? 1 : 0),
            0,
        )
        : 0;
    put(totalPicked / Math.max(1, nPlayers * 4));
    put(seat / Math.max(1, nPlayers - 1));
    put(nPlayers / 5);
    put(state.phase === "setup" ? 1 : 0);
    put(combo.pickedCategory === "faction" ? 1 : 0);
    put(combo.pickedCategory === "planning" ? 1 : 0);
    put(combo.pickedCategory === "palaceTile" ? 1 : 0);
    put(combo.pickedCategory === "bonusTile" ? 1 : 0);
    put(combo.pickedCategory === "set" ? 1 : 0);
    // 船厂技能板块（船扩）：DraftNet 的权重里没有这一类，四个"挑选类别"位全留 0，让它退回看组合本身
    put(combo.faction !== null ? 1 : 0);
    put(combo.planning !== null ? 1 : 0);
    put(combo.palaceTile !== null ? 1 : 0);
    put(combo.bonusTile !== null ? 1 : 0);
    put(myDraft?.faction !== null && myDraft?.faction !== undefined ? 1 : 0);
    put(myDraft?.planning !== null && myDraft?.planning !== undefined ? 1 : 0);
    put(myDraft?.palaceTile !== null && myDraft?.palaceTile !== undefined ? 1 : 0);

    // 2. 公共回合计分板 6 轮 × 7 = 42 维 + 终局额外计分 4 维 = 46 维
    for (let r = 0; r < 6; r++) {
        const rid = state.board.roundScores[r];
        const def = rid !== undefined ? ROUND_SCORE_TILES[rid] : undefined;
        put(def?.action === "workshop" ? def.vp / 5 : 0);
        put(def?.action === "guild" ? def.vp / 5 : 0);
        put(def?.action === "school" ? def.vp / 5 : 0);
        put(def?.action === "bigBuilding" ? def.vp / 5 : 0);
        put(def?.action === "spade" ? def.vp / 5 : 0);
        put(def?.action === "scholar" || def?.action === "track" ? def.vp / 5 : 0);
        const discIdx = def ? DISCIPLINES.indexOf(def.science.discipline) : -1;
        put(discIdx >= 0 ? (discIdx + 1) / 4 : 0);
    }
    // 终局板块 one-hot 同样只留基础 4 块（权重写死 180 维，船扩两块按"其他"全 0）
    for (const fid of FINAL_ROUND_SCORE_IDS_BASE) {
        put(state.board.finalRoundScore === fid ? 1 : 0);
    }

    // 3. 公共书本行动 (6) + 创新板 (18) + 能力板 (12) = 36 维
    const baSet = new Set(state.board.bookActions);
    for (const ba of BOOK_ACTION_IDS) {
        put(baSet.has(ba) && isOfficialUnmodifiedBookAction(ba, state.options) ? 1 : 0);
    }
    const innovSet = new Set(state.board.innovationDisplay.map((x) => x.tile));
    for (const iid of INNOVATION_IDS) {
        put(innovSet.has(iid) && isOfficialUnmodifiedInnovation(iid, state.options) ? 1 : 0);
    }
    const compSet = new Set<string>();
    for (const d of DISCIPLINES) {
        for (const cid of state.board.competencyGrid[d]) {
            if (cid !== null) compSet.add(cid);
        }
    }
    for (const cid of COMPETENCY_IDS) {
        put(compSet.has(cid) && isOfficialUnmodifiedCompetency(cid, state.options) ? 1 : 0);
    }

    // 4. 本方选后组合特征 (73 维)
    // 4.1 派系 ID (13) + 派系连续特征 (9) = 22
    const facOfficial = combo.faction !== null && isOfficialUnmodifiedFaction(combo.faction, state.options);
    for (const fid of FACTION_IDS) {
        put(facOfficial && combo.faction === fid ? 1 : 0);
    }
    put(combo.faction !== null && !facOfficial ? 1 : 0);

    const fDef = combo.faction !== null ? (() => { try { return factionDef(combo.faction!, state.options); } catch { return null; } })() : null;
    const fStartSci = fDef ? DISCIPLINES.reduce((s, d) => s + (fDef.startScience[d] ?? 0), 0) + fDef.scienceChoices : 0;
    put(fDef ? (fDef.start.coins ?? 15) / 20 : 0);
    put(fDef ? (fDef.start.tools ?? 3) / 6 : 0);
    put(fDef ? ((fDef.start.power ?? 7) + bundleValue(fDef.income) * 1.5) / 16 : 0);
    put(fStartSci / 4);
    put(fDef?.special !== undefined ? 1 : 0);
    put(fDef?.tunnel !== undefined ? 1 : 0);
    put(fDef?.riverWorkshop !== undefined || fDef?.riverWorkshopLevels !== undefined ? 1 : 0);
    put(fDef?.perSpade !== undefined || fDef?.perSpadeLevels !== undefined ? 1 : 0);
    put(fDef?.competencyBook === true || fDef?.setup === "competency" ? 1 : 0);

    // 4.2 规划板/地形 ID (7) + 地图地形几何统计 (5) = 12
    for (const pid of PLANNING_IDS) {
        put(combo.planning === pid ? 1 : 0);
    }
    const geo = geometryOf(state);
    let homeCount = 0;
    let homeRiverCount = 0;
    let dist1Count = 0;
    if (combo.planning !== null) {
        for (const hx of Object.keys(state.hexes) as HexId[]) {
            const d = terrainDistance(state.hexes[hx].terrain, combo.planning);
            if (d === 0) {
                homeCount++;
                if (isRiverside(geo, hx)) homeRiverCount++;
            } else if (d === 1) {
                dist1Count++;
            }
        }
        const disp = PLANNING_DISPLAYS[combo.planning];
        const dispSci = disp ? DISCIPLINES.reduce((s, d) => s + (disp.startScience[d] ?? 0), 0) : 0;
        const dispBonus = disp ? bundleValue(disp.start) - 21 + disp.startSpades * 2.5 + dispSci * 2.5 + disp.startSailing * 3 : 0;
        put(homeCount / 14);
        put(homeCount > 0 ? homeRiverCount / homeCount : 0);
        put(dist1Count / 24);
        put(dispBonus / 10);
        put((disp?.startSpades ?? 0) > 0 || (disp?.startSailing ?? 0) > 0 ? 1 : 0);
    } else {
        put(0); put(0); put(0); put(0); put(0);
    }

    // 4.3 宫殿板块 ID (17 + 1 unknown = 18) + 连续属性 (5) = 23
    const palOfficial = isOfficialUnmodifiedPalace(combo.palaceTile, state.options);
    for (const pid of PALACE_TILE_IDS) {
        put(palOfficial && combo.palaceTile === pid ? 1 : 0);
    }
    put(combo.palaceTile !== null && !palOfficial ? 1 : 0);
    const palDef = combo.palaceTile !== null ? palaceTileDef(combo.palaceTile, state.options) : null;
    const palInc = combo.palaceTile !== null
        ? ((state.options.diyTiles === true ? DIY_PALACE_TILE_INCOME[combo.palaceTile] : undefined) ?? PALACE_TILE_INCOME[combo.palaceTile])
        : undefined;
    put(palInc ? bundleValue(palInc) / 10 : 0);
    put(palDef ? bundleValue(palDef.bonus) / 12 : 0);
    put(palDef?.special !== undefined ? 1 : 0);
    put(palDef?.pass !== undefined ? 1 : 0);
    put(palDef?.flight !== undefined || palDef?.riverCity === true || palDef?.cityPower !== undefined ? 1 : 0);

    // 4.4 轮次奖励板 ID (10 + 1 unknown = 11) + 连续属性 (5) = 16
    const bonOfficial = isOfficialUnmodifiedBonusTile(combo.bonusTile, state.options);
    for (const bid of BONUS_TILE_IDS) {
        put(bonOfficial && combo.bonusTile === bid ? 1 : 0);
    }
    put(combo.bonusTile !== null && !bonOfficial ? 1 : 0);
    const bonDef = combo.bonusTile !== null ? bonusTileDef(combo.bonusTile, state.options) : null;
    put(bonDef ? bundleValue(bonDef.income) / 10 : 0);
    put(bonDef?.special !== undefined ? 1 : 0);
    put(bonDef?.pass !== undefined ? 1 : 0);
    put(bonDef?.action !== undefined ? 1 : 0);
    put(combo.bonusCoins / 4);

    // 5. 剩余池与对手地形邻接竞争度 (9 维)
    put(draft ? draft.faction.length / 6 : 0);
    put(draft ? draft.planning.length / 7 : 0);
    put(draft ? draft.palaceTile.length / 6 : 0);
    put(draft ? draft.bonusTile.length / 8 : 0);

    let oppDist1Terrains = 0;
    let oppDist2Terrains = 0;
    let oppPickedFactions = 0;
    let oppPickedPalaces = 0;
    let oppPickedBonus = 0;
    if (draft) {
        for (let sIdx = 0; sIdx < draft.picks.length; sIdx++) {
            if (sIdx === seat) continue;
            const pk = draft.picks[sIdx];
            if (pk.faction !== null) oppPickedFactions++;
            if (pk.palaceTile !== null) oppPickedPalaces++;
            if (pk.bonusTile !== null) oppPickedBonus++;
            if (combo.planning !== null && pk.planning !== null) {
                const td = terrainDistance(combo.planning, pk.planning);
                if (td === 1) oppDist1Terrains++;
                else if (td === 2) oppDist2Terrains++;
            }
        }
    } else {
        for (const op of state.players) {
            if (op.seat === seat) continue;
            if (combo.planning !== null && op.homeTerrain) {
                const td = terrainDistance(combo.planning, op.homeTerrain);
                if (td === 1) oppDist1Terrains++;
                else if (td === 2) oppDist2Terrains++;
            }
        }
    }
    put(oppDist1Terrains / 2);
    put(oppDist2Terrains / 2);
    put(oppPickedFactions / Math.max(1, nPlayers - 1));
    put(oppPickedPalaces / Math.max(1, nPlayers - 1));
    put(oppPickedBonus / Math.max(1, nPlayers - 1));

    if (idx !== DRAFT_FEATURE_DIM) {
        throw new Error(`DRAFT_FEATURE_DIM mismatch: expected ${DRAFT_FEATURE_DIM}, wrote ${idx}`);
    }
    return buf;
}

/** 从一局重放轨迹后验提取该座位最终选定的完整开局组合（用于计算真实样本或构造对比负例） */
export function tryApplyDraftCandidate(state: GameState, seat: Seat, move: Move): GameState | null {
    try {
        return applyMove(state, seat, move).state;
    } catch {
        return null;
    }
}
