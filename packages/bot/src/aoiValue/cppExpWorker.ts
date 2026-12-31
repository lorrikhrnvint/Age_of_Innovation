// C++20 常驻异步推理子进程客户端（双轨架构：NN-Exp HexGNN-V2 + Gumbel-64，0 事件循环阻塞）：
//  1. 启动时常驻拉起 packages/bot/native/aoi_exp_worker，一次性加载 aoiExpChampion.bin（AOIW-v2 ~7.2 MB）
//  2. 基础地图（aoi-base）2~4 人局全开关双轨路由（2~3 人自动启用 C++ 空壳占位编码）：
//     - exact：官方基础 / 强化包 / 《过去与未来》扩展 / 自选官方派系 → 原生 C++ Gumbel-64
//     - approx_g64（轨道一）：DIY@洛瑞 / DIY@pyc / DIY 宫殿 → 近似 C++ Gumbel-64（Top-K 合法匹配）+ DIY 专属动作 HexGNN-V2 PK
//     - hex_eval（轨道二）：拆城与重建 / 船扩 / 民间派系 / 第二终局 / 未知自定义决策 → TS 权威规则展开 + C++ HexGNN-V2 批量估值 + 船扩/拆城估值补丁
//  3. 5 人局 / 小地图（aoi-small）/ 二进制缺失 / 超时或异常时，自动无缝回退到纯 TS NN-Exp（零报错、永不卡房）
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
    BOOK_ACTION_IDS, BONUS_TILE_IDS, COMPETENCY_IDS, DISCIPLINES,
    EXPANSION_BOOK_ACTION_IDS, EXPANSION_BONUS_TILE_IDS, EXPANSION_COMPETENCY_IDS,
    EXPANSION_FACTION_IDS, EXPANSION_INNOVATION_IDS, EXPANSION_PALACE_TILE_IDS,
    FACTION_IDS, INNOVATION_IDS, LAST_ROUND, MAPS, PALACE_TILE_IDS,
    expansionOf, rebuildOf, shipsOf, validateMove,
    type BookActionId, type BonusTileId, type CityTileId, type CompetencyId, type Decision,
    type Discipline, type FinalRoundScoreId, type GameState, type HexId, type InnovationId,
    type LibellasTileId, type Move, type OfficialFactionId, type PalaceTileId, type PowerActionId,
    type RoundScoreId, type Seat, type StructureType, type Terrain,
} from "@aoi/engine/aoi";
import { evaluate, scoresNow } from "../evaluate/evaluate.js";
import { pickBestTurn, type TurnScored } from "../search/turnAhead.js";
import { OFFICIAL_ENHANCED_TUNED } from "../weights/index.js";
import { PLACE_EXP_DIM, encodePlaceExp80 } from "./expFeatures.js";
import {
    NN_EXP_OPP_WEIGHT, createExpSetupPicker, evaluateExpRelative, expandTurnCandidatesExp,
    getDefaultExpBundle, type RolledExpCandidate,
} from "./expPlayer.js";
import { lastRoundCleanupAoiValue } from "./hybrid.js";
import { getDefaultAoiValueModels } from "./predict.js";
import { shipAssetValue } from "./shipsValue.js";

// ---------------- 严格对齐 training/cpp_engine/include/aoi_types.hpp 的静态枚举表 ----------------

const TERRAIN_ID: Record<Terrain, number> = {
    desert: 0, plains: 1, swamp: 2, lake: 3, forest: 4, mountain: 5, wasteland: 6,
};

const DISC_ID: Record<Discipline, number> = {
    banking: 0, law: 1, engineering: 2, medicine: 3,
};

const STRUCT_ID: Record<StructureType, number> = {
    workshop: 1, guild: 2, school: 3, palace: 4, university: 5, tower: 6, monument: 7, shipyard: 0,
};

const FACTION_ID_MAP = new Map<string, number>(
    ([...FACTION_IDS, ...EXPANSION_FACTION_IDS] as readonly OfficialFactionId[]).map((id, i) => [id, i]),
);

const BONUS_ID_MAP = new Map<string, number>(
    ([...BONUS_TILE_IDS, ...EXPANSION_BONUS_TILE_IDS] as readonly BonusTileId[]).map((id, i) => [id, i]),
);

const COMP_ID_MAP = new Map<string, number>(
    ([...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS] as readonly CompetencyId[]).map((id, i) => [id, i]),
);

const INNOV_ID_MAP = new Map<string, number>(
    ([...INNOVATION_IDS, ...EXPANSION_INNOVATION_IDS] as readonly InnovationId[]).map((id, i) => [id, i]),
);

const BOOK_ACT_MAP = new Map<string, number>(
    ([...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS] as readonly BookActionId[]).map((id, i) => [id, i]),
);

const POWER_ACT_MAP = new Map<PowerActionId, number>([
    ["bridge", 0], ["scholar", 1], ["tools2", 2], ["coins7", 3], ["spade1", 4], ["spade2", 5],
]);

const ROUND_SCORE_MAP = new Map<RoundScoreId, number>([
    ["workshopLaw", 0], ["workshopBanking", 1], ["guildLaw", 2], ["guildMedicine", 3],
    ["schoolBanking", 4], ["bigMedicine", 5], ["bigBanking", 6], ["spadeEngineering", 7],
    ["levelMedicine", 8], ["cityEngineering", 9], ["trackEngineering", 10], ["innovationLaw", 11],
]);

const FINAL_SCORE_MAP = new Map<FinalRoundScoreId, number>([
    ["guild", 0], ["borderWorkshop", 1], ["school", 2], ["workshop", 3],
]);

const CITY_TILE_MAP = new Map<CityTileId, number>([
    ["tools", 0], ["spades", 1], ["books", 2], ["coins", 3],
    ["levels", 4], ["power", 5], ["scholar", 6], ["unlock", 7],
]);

const LIBELLAS_MAP = new Map<LibellasTileId, number>([
    ["toolUnlock", 0], ["toolCoins", 1], ["scholar", 2], ["powerBridge", 3],
]);

const PALACE_SET = new Set<number>([...PALACE_TILE_IDS, ...EXPANSION_PALACE_TILE_IDS] as readonly PalaceTileId[]);

const PHASE_ID: Record<GameState["phase"], number> = {
    setup: 0, income: 1, actions: 2, scienceBonus: 3, ended: 4,
};

// 按 topo_and_tables.cpp 行列顺序固定 81 陆地格 & 36 河流格下标
const LAND_HEXES_81: HexId[] = [];
const RIVER_HEXES_36: HexId[] = [];
const LAND_INDEX = new Map<HexId, number>();
const RIVER_INDEX = new Map<HexId, number>();
MAPS["aoi-base"].rows.forEach((line, r) => {
    [...line].forEach((ch, c) => {
        if (ch === ".") return;
        const id = String.fromCharCode(65 + r) + (c + 1);
        if (ch === "~") {
            RIVER_INDEX.set(id, RIVER_HEXES_36.length);
            RIVER_HEXES_36.push(id);
        } else {
            LAND_INDEX.set(id, LAND_HEXES_81.length);
            LAND_HEXES_81.push(id);
        }
    });
});

export type CppSearchModeName = "one_turn" | "gumbel16" | "gumbel32" | "gumbel64" | "gumbel128" | "gumbel256";
export type CppExpRoute = "exact" | "approx_g64" | "hex_eval" | "ts_fallback";

const SEARCH_MODE_INT: Record<CppSearchModeName, number> = {
    one_turn: 0,
    gumbel64: 1,
    gumbel128: 2,
    gumbel256: 3,
    gumbel16: 4,
    gumbel32: 5,
};

export function resolveCppSearchMode(): CppSearchModeName {
    const raw = (process.env.AOI_NN_EXP_MODE ?? "gumbel64").trim().toLowerCase();
    if (raw in SEARCH_MODE_INT) return raw as CppSearchModeName;
    return "gumbel64";
}

/**
 * 为当前对局分派 C++20 HexGNN-V2 双轨路由（基础地图 aoi-base 的 2~4 人局全覆盖）：
 *  - exact：官方基础 / 强化包 / 《过去与未来》扩展 / 自选官方派系（2~4 人）→ 原生 C++ Gumbel-64
 *  - approx_g64：仅开了 DIY@洛瑞 / DIY@pyc / DIY 宫殿（2~4 人）→ 近似 C++ Gumbel-64（Top-K 过滤）+ DIY 专属动作 HexGNN-V2 PK
 *  - hex_eval：船扩 / 拆城与重建 / 民间与自制派系 / 第二终局 / 未知待决策（2~4 人）→ TS 权威规则展开 + C++ HexGNN-V2 批量估值
 *  - ts_fallback：5 人局 / 小地图 aoi-small / 含外挂开关电脑 / 已终局
 */
export function classifyCppExpMode(state: GameState): CppExpRoute {
    if (state.phase === "ended") return "ts_fallback";
    const opts = state.options;
    if (opts.playerCount < 2 || opts.playerCount > 4) return "ts_fallback";
    if (state.players.length !== 0 && state.players.length !== opts.playerCount) return "ts_fallback";
    if (opts.mapId !== "aoi-base") return "ts_fallback";
    if (opts.bots && opts.bots.some((b) => b.freeResources || b.freeTracks)) return "ts_fallback";

    const sm = opts.setupMode;
    const unsupportedSetupMode = Boolean(
        sm && ((sm.kind !== "sets" && sm.kind !== "draft")
            || (sm.kind === "draft" && sm.order !== "snake" && sm.order !== "reverseSnake")),
    );
    const hasUnknownFaction = state.players.some((p) => p.faction && !FACTION_ID_MAP.has(p.faction));
    const hasUnsupportedPending = state.pending.some((d) => decisionKindInt(d.kind) === 0);

    // 船扩、拆城与重建、第二终局、民间/自制派系或当前存在 C++ 不认识的自定义待决策 → 轨道二（TS 真实规则展开 + C++ HexGNN-V2 批量打分）
    if (
        shipsOf(state)
        || rebuildOf(state)
        || opts.secondFinalScore === true
        || (opts.customFactions && opts.customFactions.length > 0)
        || (opts.communityFactions && opts.communityFactions.length > 0)
        || hasUnknownFaction
        || hasUnsupportedPending
        || unsupportedSetupMode
    ) {
        return "hex_eval";
    }

    // 仅开了 DIY@洛瑞 / DIY@pyc / DIY 宫殿（或池内出现非官方宫殿/奖励/计分）→ 轨道一（近似 C++ Gumbel-64 + 专属动作 PK）
    const hasDiyApprox =
        opts.diyBalance === true
        || opts.diyTiles === true
        || (opts.diyFactions !== undefined && Object.keys(opts.diyFactions).length > 0)
        || (opts.communityPalaces !== undefined && opts.communityPalaces.length > 0)
        || state.players.some((p) =>
            (p.palaceTile !== null && !PALACE_SET.has(p.palaceTile))
            || (p.bonusTile !== null && !BONUS_ID_MAP.has(p.bonusTile)),
        )
        || state.board.roundScores.some((rs) => !ROUND_SCORE_MAP.has(rs))
        || !FINAL_SCORE_MAP.has(state.board.finalRoundScore);

    return hasDiyApprox ? "approx_g64" : "exact";
}

/** 是否可由 C++20 HexGNN-V2 Worker 接管（含 2~4 人精确 G64、轨道一近似 G64 与轨道二 HexGNN-V2 批量估值） */
export function isCppExpWorkerSupported(state: GameState): boolean {
    return classifyCppExpMode(state) !== "ts_fallback";
}

/** 规范化动作签名（严格对齐 C++ canonical_move_signature） */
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
                    return withIdx("skip" in c ? `d:lvl:${d?.kind === "scienceLevels" ? d.levels : 1}:skip` : `d:lvl:${d?.kind === "scienceLevels" ? d.levels : 1}:${c.discipline}`);
                case "scienceKey":
                    return withIdx(`d:key:${d?.kind === "scienceKey" ? d.discipline : "?"}:${c.useKey ? 1 : 0}`);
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

function specialUsedMask(specialsUsed: readonly string[]): number {
    let mask = 0;
    for (const s of specialsUsed) {
        if (s === "faction") {
            mask |= 1 << 0;
        } else if (s.startsWith("bonus:")) {
            const bid = BONUS_ID_MAP.get(s.slice(6));
            if (bid !== undefined) mask |= 1 << (1 + bid);
        } else if (s.startsWith("palace:")) {
            mask |= 1 << 14;
        } else if (s === "competency:actionPower4") {
            mask |= 1 << 15;
        } else if (s === "competency:actionGuildVpCoins") {
            mask |= 1 << 16;
        } else if (s === "innovation:deusExMachina") {
            mask |= 1 << 17;
        } else if (s === "innovation:professors") {
            mask |= 1 << 18;
        }
    }
    return mask >>> 0;
}

function decisionKindInt(kind: Decision["kind"]): number {
    switch (kind) {
        case "pickSet": return 1;
        case "draftPick": return 2;
        case "futuristSetup": return 3;
        case "initialWorkshop": return 4;
        case "leech": return 5;
        case "spades": return 6;
        case "bridge": return 7;
        case "scienceLevels": return 8;
        case "scienceKey": return 9;
        case "bookColor": return 10;
        case "competency": return 11;
        case "palaceTile": return 12;
        case "cityTile": return 13;
        case "neutralBuilding": return 14;
        case "placeBuilding": return 15;
        case "chrono": return 16;
        case "libellasTile": return 17;
        case "upgradeWorkshop": return 18;
        default: return 0;
    }
}

/** 将权威 GameState 序列化为 C++20 worker_main.cpp 可直接消费的紧凑整数数组（支持 2~4 人空壳占位及 approx/forEval 安全容错） */
export function serializeFastStateInts(
    state: GameState,
    opts?: { approx?: boolean; forEval?: boolean },
): number[] | null {
    const approx = opts?.approx === true;
    const forEval = opts?.forEval === true;
    const nPlayers = state.options.playerCount;
    if (state.options.mapId !== "aoi-base" || nPlayers < 2 || nPlayers > 4) return null;
    if (state.players.length !== 0 && state.players.length !== nPlayers) return null;
    if (!approx && classifyCppExpMode(state) !== "exact") return null;

    const out: number[] = [];

    const sm = state.options.setupMode;
    const setupKind = sm?.kind === "draft"
        ? (sm.order === "snake" ? 1 : 2)
        : 0;
    const flags =
        (state.options.enhanced !== false ? 1 : 0) |
        (expansionOf(state) ? 2 : 0) |
        (sm?.kind === "draft" && sm.all === true ? 4 : 0);

    // 判断 players_ready：@aoi/engine 在轮抽/选组完成前 state.players 为空数组 []
    const playersReady = state.players.length === nPlayers ? 1 : 0;

    // Header
    out.push(
        1, // proto_ver
        state.version >>> 0,
        100, // next_group_id safe start
        state.round,
        PHASE_ID[state.phase],
        nPlayers,
        setupKind,
        flags,
        playersReady,
        Math.min(nPlayers, state.nextTurnOrder.length),
    );
    for (let i = 0; i < 4; i++) out.push(state.turnOrder[i] ?? i);
    for (let i = 0; i < 4; i++) out.push(state.nextTurnOrder[i] ?? 0);

    // 81 land hexes
    for (let h = 0; h < 81; h++) {
        const hx = LAND_HEXES_81[h];
        const hs = state.hexes[hx];
        if (!hs) return null;
        const st = hs.structure;
        // approx / EVAL_BATCH 模式下将船扩船厂（3 魔力大建筑）投影为大学(5)，让 HexGNN-V2 看见真实占位与建筑力
        const sType = st ? (approx && st.type === "shipyard" ? 5 : STRUCT_ID[st.type]) : 0;
        const sOwner = st ? st.owner : -1;
        const sFlags = st ? ((st.neutral ? 1 : 0) | (st.annex ? 2 : 0)) : 0;
        const cId = st && st.city !== null ? st.city : -1;
        const chr = hs.chrono !== undefined ? hs.chrono : -1;
        out.push(TERRAIN_ID[hs.terrain], sType, sOwner, sFlags, cId, chr);
    }

    // Bridges
    if (!approx && state.bridges.length > 20) return null;
    const bridgesToEmit: { owner: number; ia: number; ib: number; neutral: number }[] = [];
    for (const br of state.bridges) {
        const ia = LAND_INDEX.get(br.a);
        const ib = LAND_INDEX.get(br.b);
        if (ia === undefined || ib === undefined) {
            if (!approx) return null;
            continue;
        }
        bridgesToEmit.push({ owner: br.owner, ia, ib, neutral: br.neutral ? 1 : 0 });
        if (bridgesToEmit.length >= 20) break;
    }
    out.push(bridgesToEmit.length);
    for (const br of bridgesToEmit) out.push(br.owner, br.ia, br.ib, br.neutral);

    // Cities
    if (!approx && state.cities.length > 24) return null;
    const citiesCap = Math.min(24, state.cities.length);
    out.push(citiesCap);
    for (let ci = 0; ci < citiesCap; ci++) {
        const ct = state.cities[ci];
        const tileId = ct.tile !== null ? (CITY_TILE_MAP.get(ct.tile) ?? -1) : -1;
        const rivIdx = ct.river !== undefined ? (RIVER_INDEX.get(ct.river) ?? -1) : -1;
        const hxs: number[] = [];
        for (const hx of ct.hexes) {
            const hi = LAND_INDEX.get(hx);
            if (hi !== undefined) hxs.push(hi);
        }
        out.push(ct.owner, tileId, rivIdx, hxs.length, ...hxs);
    }

    // Board
    const setsRaw = state.board.setupSets ?? [];
    const setsCap = approx ? Math.min(7, setsRaw.length) : setsRaw.length;
    if (!approx && setsCap > 7) return null;
    out.push(setsCap);
    for (let si = 0; si < setsCap; si++) {
        const ss = setsRaw[si];
        const fid = FACTION_ID_MAP.get(ss.faction);
        const bid = BONUS_ID_MAP.get(ss.bonusTile);
        if ((fid === undefined || bid === undefined) && !approx) return null;
        out.push(TERRAIN_ID[ss.planning], fid ?? 0, bid ?? 0, ss.takenBy ?? -1);
    }

    const draft = state.board.draft;
    out.push(draft ? 1 : 0);
    if (draft) {
        const dplan = draft.planning.slice(0, 7).map((t) => TERRAIN_ID[t]);
        out.push(dplan.length, ...dplan);
        const dfacs: number[] = [];
        for (const f of draft.faction) {
            const id = FACTION_ID_MAP.get(f);
            if (id === undefined) {
                if (!approx) return null;
                continue;
            }
            dfacs.push(id);
            if (dfacs.length >= 18) break;
        }
        out.push(dfacs.length, ...dfacs);
        const dbon: number[] = [];
        for (const b of draft.bonusTile) {
            const id = BONUS_ID_MAP.get(b);
            if (id === undefined) {
                if (!approx) return null;
                continue;
            }
            dbon.push(id);
            if (dbon.length >= 13) break;
        }
        out.push(dbon.length, ...dbon);
        const dpal = approx
            ? draft.palaceTile.filter((pid) => pid >= 1 && pid <= 20).slice(0, 20)
            : draft.palaceTile;
        out.push(dpal.length, ...dpal);

        for (let s = 0; s < 4; s++) {
            const pk = draft.picks[s];
            const pkPal = pk?.palaceTile !== undefined && pk.palaceTile !== null && pk.palaceTile >= 1 && pk.palaceTile <= 20
                ? pk.palaceTile
                : 0;
            out.push(
                pk?.planning ? TERRAIN_ID[pk.planning] : -1,
                pk?.faction ? (FACTION_ID_MAP.get(pk.faction) ?? -1) : -1,
                pk?.bonusTile ? (BONUS_ID_MAP.get(pk.bonusTile) ?? -1) : -1,
                pkPal,
                0,
                0,
            );
        }
    }

    let powerUsedMask = 0;
    for (const pa of state.board.powerActionsUsed) {
        const idx = POWER_ACT_MAP.get(pa);
        if (idx !== undefined) powerUsedMask |= 1 << idx;
    }
    out.push(powerUsedMask);
    for (let i = 0; i < 3; i++) {
        const ba = state.board.bookActions[i];
        out.push(ba ? (BOOK_ACT_MAP.get(ba) ?? 0) : 0);
    }
    let bookUsedMask = 0;
    for (const ba of state.board.bookActionsUsed) {
        const idx = BOOK_ACT_MAP.get(ba);
        if (idx !== undefined) bookUsedMask |= 1 << idx;
    }
    out.push(bookUsedMask);

    for (const d of DISCIPLINES) {
        const sp = state.board.scholarSpaces[d];
        for (let i = 0; i < 4; i++) {
            const v = sp[i];
            out.push(v === null || v === undefined ? -1 : v === "neutral" ? 99 : v);
        }
    }
    for (const d of DISCIPLINES) out.push(state.board.level12[d] ?? -1);
    for (let r = 0; r < 6; r++) out.push(ROUND_SCORE_MAP.get(state.board.roundScores[r]) ?? 0);
    out.push(FINAL_SCORE_MAP.get(state.board.finalRoundScore) ?? 0);

    const btsToEmit: { bid: number; coins: number }[] = [];
    for (const bt of state.board.bonusTiles) {
        const bid = BONUS_ID_MAP.get(bt.id);
        if (bid === undefined) {
            if (!approx) return null;
            continue;
        }
        btsToEmit.push({ bid, coins: Math.max(0, Math.min(255, bt.coins)) });
        if (btsToEmit.length >= 13) break;
    }
    out.push(btsToEmit.length);
    for (const bt of btsToEmit) out.push(bt.bid, bt.coins);

    const innovsToEmit: number[][] = [];
    for (const sp of state.board.innovationDisplay) {
        const iid = INNOV_ID_MAP.get(sp.tile);
        if (iid === undefined) {
            if (!approx) return null;
            continue;
        }
        innovsToEmit.push([
            iid,
            sp.books.banking ?? 0,
            sp.books.law ?? 0,
            sp.books.engineering ?? 0,
            sp.books.medicine ?? 0,
            sp.books.gray ?? 0,
            sp.takenBy ?? -1,
        ]);
        if (innovsToEmit.length >= 12) break;
    }
    out.push(innovsToEmit.length);
    for (const row of innovsToEmit) out.push(...row);

    for (const d of DISCIPLINES) {
        const row = state.board.competencyGrid[d];
        for (let i = 0; i < 3; i++) {
            const cid = COMP_ID_MAP.get(row[i]);
            if (cid === undefined && !approx) return null;
            out.push(cid ?? 0);
        }
    }
    const allComps = [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS] as readonly CompetencyId[];
    for (const cid of allComps) out.push(state.board.competenciesLeft[cid] ?? 0);

    const compsOutEmit: number[] = [];
    for (const cid of state.board.competenciesOut) {
        const id = COMP_ID_MAP.get(cid);
        if (id === undefined) {
            if (!approx) return null;
            continue;
        }
        compsOutEmit.push(id);
        if (compsOutEmit.length >= 5) break;
    }
    out.push(compsOutEmit.length, ...compsOutEmit);

    const palsAvailEmit = approx
        ? state.board.palaceTilesAvailable.filter((pid) => pid >= 1 && pid <= 20).slice(0, 8)
        : state.board.palaceTilesAvailable;
    if (!approx && palsAvailEmit.length > 8) return null;
    out.push(palsAvailEmit.length, ...palsAvailEmit);
    const allCityTiles: readonly CityTileId[] = ["tools", "spades", "books", "coins", "levels", "power", "scholar", "unlock"];
    for (const ct of allCityTiles) out.push(state.board.cityTilesLeft[ct] ?? 0);

    // Players（playersReady === 0 时发 4 席零化占位；2~3 人局的空壳占位席 s >= nPlayers 设为静默已 pass 槽位）
    for (let s = 0; s < 4; s++) {
        const p = state.players[s];
        if (!p) {
            const isDummySeat = playersReady === 1 && s >= nPlayers;
            out.push(
                s, 0, 0, 0,
                isDummySeat ? 0 : 20, 0, 0, 0, isDummySeat ? 0 : 7,
                0, 0, 0, 0,
                isDummySeat ? 0 : 5, isDummySeat ? 0 : 7, 0,
                3, 0, 0,
                0, 0, 0, 0,
                0,
                9, 4, 3, 1, 1,
                0,
                0, 0, 0,
                -1, 0, 0, 0, 0,
                0, -1, -1, -1, -1, -1, isDummySeat ? 1 : 0,
            );
            continue;
        }
        const fid = p.faction ? (FACTION_ID_MAP.get(p.faction) ?? 0) : 0;
        const plan = p.planning ? TERRAIN_ID[p.planning] : 0;
        const home = p.homeTerrain ? TERRAIN_ID[p.homeTerrain] : 0;
        const palTile = p.palaceTile !== null && p.palaceTile >= 1 && p.palaceTile <= 20 ? p.palaceTile : 0;
        out.push(
            p.seat, fid, plan, home,
            p.vp, p.coins, p.tools, Math.max(0, p.scholars), Math.max(0, p.scholarsInSupply),
            Math.max(0, p.books.banking), Math.max(0, p.books.law), Math.max(0, p.books.engineering), Math.max(0, p.books.medicine),
            Math.max(0, p.power[0]), Math.max(0, p.power[1]), Math.max(0, p.power[2]),
            Math.max(0, p.bridges), Math.max(0, p.sailing), Math.max(0, p.terraforming),
            Math.max(0, p.science.banking), Math.max(0, p.science.law), Math.max(0, p.science.engineering), Math.max(0, p.science.medicine),
            Math.max(0, p.keys),
            Math.max(0, p.buildingsLeft.workshop), Math.max(0, p.buildingsLeft.guild), Math.max(0, p.buildingsLeft.school),
            Math.max(0, p.buildingsLeft.palace), Math.max(0, p.buildingsLeft.university),
            palTile,
        );
        const pInnovs: number[] = [];
        for (const iid of p.innovations) {
            const id = INNOV_ID_MAP.get(iid);
            if (id === undefined) {
                if (!approx) return null;
                continue;
            }
            pInnovs.push(id);
            if (pInnovs.length >= 3) break;
        }
        out.push(pInnovs.length, ...pInnovs);

        const pComps: number[] = [];
        for (const cid of p.competencies) {
            const id = COMP_ID_MAP.get(cid);
            if (id === undefined) {
                if (!approx) return null;
                continue;
            }
            pComps.push(id);
            if (pComps.length >= 12) break;
        }
        out.push(pComps.length, ...pComps);

        const pCities: number[] = [];
        for (const ct of p.cityTiles) {
            const id = CITY_TILE_MAP.get(ct);
            if (id === undefined) {
                if (!approx) return null;
                continue;
            }
            pCities.push(id);
            if (pCities.length >= 12) break;
        }
        out.push(pCities.length, ...pCities);
        const bonId = p.bonusTile !== null ? (BONUS_ID_MAP.get(p.bonusTile) ?? -1) : -1;
        let libMask = 0;
        for (const lt of p.libellasTiles ?? []) {
            const bit = LIBELLAS_MAP.get(lt);
            if (bit !== undefined) libMask |= 1 << bit;
        }
        const fut = p.futurist;
        const finc = (v: string | null | undefined) => (v === "tools" ? 0 : v === "books" ? 1 : v === "unlock" ? 2 : -1);
        const fp30 = fut?.profit30 === "coins" ? 0 : fut?.profit30 === "chrono" ? 1 : -1;
        const fp40 = fut?.profit40 === "tools" ? 0 : fut?.profit40 === "levels" ? 1 : -1;
        out.push(
            bonId,
            specialUsedMask(p.specialsUsed),
            Math.max(0, p.annexes),
            Math.max(0, p.unlocks),
            libMask,
            fut !== undefined ? 1 : 0,
            finc(fut?.income[0]), finc(fut?.income[1]), finc(fut?.income[2]),
            fp30, fp40,
            p.passed ? 1 : 0,
        );
    }

    // Turn
    const trn = state.turn;
    if (trn) {
        const builtHexes = trn.builtHexes ?? [];
        const builtBridges = trn.builtBridges ?? [];
        if (!approx && builtHexes.length > 12) return null;
        const builtEmit: [number, number][] = [];
        for (let i = 0; i < builtHexes.length && builtEmit.length < 12; i++) {
            const hi = LAND_INDEX.get(builtHexes[i]);
            if (hi === undefined) {
                if (!approx) return null;
                continue;
            }
            builtEmit.push([hi, builtBridges[i] !== undefined ? builtBridges[i] : 255]);
        }
        out.push(1, trn.seat, trn.mainActionDone ? 1 : 0, trn.unlockUsed ? 1 : 0, builtEmit.length);
        for (const [hi, bi] of builtEmit) out.push(hi, bi);
    } else {
        out.push(0, 0, 0, 0, 0);
    }

    // Pending decisions
    const pendingToEmit = forEval
        ? state.pending.filter((d) => decisionKindInt(d.kind) > 0).slice(0, 32)
        : state.pending;
    if (pendingToEmit.length > 32) return null;
    // 为共享前缀（sameBatch）或 pack.setId 分配一致的 group_id
    const prefixCounts = new Map<string, number>();
    const prefixOf = (id: string) => {
        const dash = id.lastIndexOf("-");
        return dash > 0 ? id.slice(0, dash) : id;
    };
    for (const d of pendingToEmit) {
        if (!d.pack) {
            const pfx = `${d.seat}:${prefixOf(d.id)}`;
            prefixCounts.set(pfx, (prefixCounts.get(pfx) ?? 0) + 1);
        }
    }
    const groupMap = new Map<string, number>();
    let nextGid = 1;
    const allocGroup = (key: string) => {
        let g = groupMap.get(key);
        if (g === undefined) {
            g = nextGid++;
            groupMap.set(key, g);
        }
        return g;
    };

    out.push(pendingToEmit.length);
    for (const d of pendingToEmit) {
        const dk = decisionKindInt(d.kind);
        if (dk === 0) return null;
        let count = 0;
        let aux = 0;
        let firstHex = -1;
        let dflags = d.begun ? (1 << 5) : 0;
        let packPart = 0;
        let groupId = 0;
        let optMask = 0;

        if (d.pack) {
            packPart = d.pack.part === "spades" ? 1 : d.pack.part === "bridges" ? 2 : 3;
            if (d.pack.started) dflags |= 1 << 6;
            groupId = allocGroup(`pack:${d.pack.set}`);
        } else if (d.id.startsWith("city-")) {
            groupId = 60000 + d.seat;
        } else {
            const key = `${d.seat}:${prefixOf(d.id)}`;
            if ((prefixCounts.get(key) ?? 0) >= 2) groupId = allocGroup(key);
        }

        switch (d.kind) {
            case "pickSet":
                for (const sIdx of d.options) optMask |= 1 << sIdx;
                break;
            case "leech":
                count = d.power;
                aux = d.vpCost;
                break;
            case "spades":
                count = d.spades;
                if (d.canBuild) dflags |= 1 << 0;
                if (d.flown) dflags |= 1 << 1;
                if (d.tunneled) dflags |= 1 << 2;
                if (d.freeWorkshop) dflags |= 1 << 3;
                if (d.firstHex !== undefined) firstHex = LAND_INDEX.get(d.firstHex) ?? -1;
                break;
            case "bridge":
                if (d.neutral) dflags |= 1 << 4;
                break;
            case "scienceLevels":
                count = d.levels;
                if (d.id.startsWith("pass")) dflags |= 1 << 7;
                break;
            case "scienceKey":
                count = d.levels;
                aux = DISC_ID[d.discipline];
                if (d.id.startsWith("pass")) dflags |= 1 << 7;
                break;
            case "bookColor":
                count = d.count;
                break;
            case "competency":
                for (const cid of d.options) {
                    const bit = COMP_ID_MAP.get(cid);
                    if (bit !== undefined) optMask |= 1 << bit;
                }
                break;
            case "palaceTile":
                for (const pid of d.options) {
                    if (pid >= 1 && pid <= 20) optMask |= 1 << (pid - 1);
                }
                break;
            case "cityTile":
                aux = d.cityId + 1;
                for (const ct of d.options) {
                    const bit = CITY_TILE_MAP.get(ct);
                    if (bit !== undefined) optMask |= 1 << bit;
                }
                break;
            case "neutralBuilding":
                aux = STRUCT_ID[d.structure];
                break;
            case "placeBuilding":
                aux = STRUCT_ID[d.structure];
                if (d.neutral) dflags |= 1 << 4;
                break;
            case "libellasTile":
                aux = DISC_ID[d.discipline];
                for (const lt of d.options) {
                    const bit = LIBELLAS_MAP.get(lt);
                    if (bit !== undefined) optMask |= 1 << bit;
                }
                break;
            default:
                break;
        }
        out.push(dk, d.seat, count, aux, firstHex, dflags, packPart, groupId, optMask >>> 0);
    }

    return out;
}

// ---------------- 常驻子进程管理（串行队列、自动重启、超时熔断） ----------------

interface PendingReq {
    reqId: number;
    resolve: (line: string) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BOT_ROOT = path.resolve(HERE, "../..");
const DEFAULT_WORKER_BIN = path.join(BOT_ROOT, "native/aoi_exp_worker");
const DEFAULT_MODEL_BIN = path.join(BOT_ROOT, "src/weights/aoiExpChampion.bin");

class CppExpWorkerClient {
    private proc: ChildProcessWithoutNullStreams | null = null;
    private readyPromise: Promise<void> | null = null;
    private nextReqId = 1;
    private inflight = new Map<number, PendingReq>();
    private sendChain: Promise<unknown> = Promise.resolve();
    private unavailableLogged = false;
    private consecutiveFailures = 0;

    private getWorkerBin(): string {
        return process.env.AOI_CPP_WORKER_BIN || DEFAULT_WORKER_BIN;
    }

    private getModelBin(): string {
        return process.env.AOI_CPP_MODEL_BIN || DEFAULT_MODEL_BIN;
    }

    isBinaryAvailable(): boolean {
        if (process.env.AOI_NN_EXP_DISABLE_CPP === "1") return false;
        return fs.existsSync(this.getWorkerBin()) && fs.existsSync(this.getModelBin());
    }

    private ensureStarted(): Promise<void> {
        if (this.readyPromise !== null && this.proc !== null && this.proc.exitCode === null) {
            return this.readyPromise;
        }
        if (!this.isBinaryAvailable()) {
            if (!this.unavailableLogged) {
                this.unavailableLogged = true;
                console.warn("[NN-Exp C++ Worker] 未找到本地二进制或权重，将自动使用纯 TS NN-Exp");
            }
            return Promise.reject(new Error("worker_binary_missing"));
        }

        const bin = this.getWorkerBin();
        const mdl = this.getModelBin();

        this.readyPromise = new Promise<void>((resolve, reject) => {
            let settled = false;
            const proc = spawn(bin, [mdl], { stdio: ["pipe", "pipe", "pipe"] });
            if (proc.pid) {
                try { os.setPriority(proc.pid, 10); } catch { /* ignore */ }
            }
            this.proc = proc;

            const startTimer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    proc.kill("SIGKILL");
                    reject(new Error("worker_start_timeout"));
                }
            }, 5000);
            startTimer.unref?.();

            const rl = createInterface({ input: proc.stdout });
            rl.on("line", (line) => {
                if (!settled) {
                    if (line.startsWith("READY")) {
                        settled = true;
                        clearTimeout(startTimer);
                        this.consecutiveFailures = 0;
                        resolve();
                        return;
                    }
                }
                const firstSp = line.indexOf(" ");
                const tag = firstSp >= 0 ? line.slice(0, firstSp) : line;
                if (tag === "OK" || tag === "OKK" || tag === "EOK" || tag === "ERR" || tag === "VOK") {
                    const rest = line.slice(firstSp + 1);
                    const idEnd = rest.search(/[ \t]/);
                    const id = Number(idEnd >= 0 ? rest.slice(0, idEnd) : rest);
                    const req = this.inflight.get(id);
                    if (req) {
                        this.inflight.delete(id);
                        clearTimeout(req.timer);
                        req.resolve(line);
                    }
                }
            });

            proc.stderr.on("data", (chunk: Buffer) => {
                const msg = chunk.toString("utf8").trim();
                if (msg) console.warn(`[NN-Exp C++ Worker stderr] ${msg}`);
            });

            proc.on("error", (err) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(startTimer);
                    reject(err);
                }
                this.handleExit(`error:${err.message}`);
            });

            proc.on("exit", (code, sig) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(startTimer);
                    reject(new Error(`worker_exit_during_start:${code}:${sig}`));
                }
                this.handleExit(`exit:${code}:${sig}`);
            });
        });

        return this.readyPromise;
    }

    private handleExit(reason: string): void {
        this.proc = null;
        this.readyPromise = null;
        this.consecutiveFailures++;
        for (const [id, req] of this.inflight) {
            clearTimeout(req.timer);
            req.reject(new Error(`worker_exited:${reason}`));
            this.inflight.delete(id);
        }
    }

    sendRaw(cmdLine: string, reqId: number, timeoutMs = 15000): Promise<string> {
        // 串行队列执行：单次请求的超时计时仅在排到队首真正写入 stdin 时起算，避免多房间并发 B 档深算排队误触发 SIGKILL
        const run = async (): Promise<string> => {
            if (this.consecutiveFailures >= 5) {
                throw new Error("worker_circuit_open");
            }
            await this.ensureStarted();
            const proc = this.proc;
            if (!proc || proc.exitCode !== null || !proc.stdin.writable) {
                throw new Error("worker_not_writable");
            }
            return new Promise<string>((resolve, reject) => {
                const timer = setTimeout(() => {
                    this.inflight.delete(reqId);
                    // 超时强杀重建，防止单次卡死拖累后续请求
                    try { proc.kill("SIGKILL"); } catch { /* ignore */ }
                    reject(new Error("worker_req_timeout"));
                }, timeoutMs);
                timer.unref?.();
                this.inflight.set(reqId, { reqId, resolve, reject, timer });
                proc.stdin.write(cmdLine + "\n");
            });
        };
        const next = this.sendChain.then(run, run);
        this.sendChain = next.then(() => undefined, () => undefined);
        return next;
    }

    async pickMove(
        state: GameState,
        seat: Seat,
        moves: readonly Move[],
        mode: CppSearchModeName = resolveCppSearchMode(),
        oppWeight = 0.28,
        timeoutMs = 15000,
    ): Promise<{ move: Move; elapsedMs: number; roundSpan: number; mode: CppSearchModeName } | null> {
        if (moves.length <= 1) return moves.length === 1 ? { move: moves[0], elapsedMs: 0, roundSpan: 0, mode } : null;
        const ints = serializeFastStateInts(state);
        if (ints === null) return null;

        const reqId = this.nextReqId++;
        const modeInt = SEARCH_MODE_INT[mode];
        const oppX1000 = Math.round(oppWeight * 1000);
        const seed = (Math.floor(Math.random() * 0x7fffffff) | 1) >>> 0;
        const cmd = `PICK ${reqId} ${modeInt} ${seat} ${oppX1000} ${seed} ${ints.join(" ")}`;

        const line = await this.sendRaw(cmd, reqId, timeoutMs);
        if (!line.startsWith("OK ")) return null;
        const firstSp = line.indexOf(" ");
        const secondSp = line.indexOf(" ", firstSp + 1);
        const thirdSp = line.indexOf(" ", secondSp + 1);
        const fourthSp = line.indexOf(" ", thirdSp + 1);
        if (fourthSp < 0) return null;

        const elapsedUs = Number(line.slice(secondSp + 1, thirdSp));
        const roundSpan = Number(line.slice(thirdSp + 1, fourthSp));
        const sig = line.slice(fourthSp + 1);

        for (const m of moves) {
            if (canonicalMoveSignature(state, m) === sig) {
                if (validateMove(state, seat, m) === null) {
                    return { move: m, elapsedMs: elapsedUs / 1000, roundSpan, mode };
                }
            }
        }
        console.warn(`[NN-Exp C++ Worker] 返回签名未匹配当前合法集合 (${sig})，平滑回退纯 TS`);
        return null;
    }

    async pickMoveTopK(
        state: GameState,
        seat: Seat,
        mode: CppSearchModeName = resolveCppSearchMode(),
        maxK = 8,
        oppWeight = NN_EXP_OPP_WEIGHT,
        timeoutMs = 15000,
        approx = true,
    ): Promise<{ candidates: { sig: string; q: number }[]; elapsedMs: number; roundSpan: number; mode: CppSearchModeName } | null> {
        const ints = serializeFastStateInts(state, { approx, forEval: false });
        if (ints === null) return null;

        const reqId = this.nextReqId++;
        const modeInt = SEARCH_MODE_INT[mode];
        const oppX1000 = Math.round(oppWeight * 1000);
        const seed = (Math.floor(Math.random() * 0x7fffffff) | 1) >>> 0;
        const clampedK = Math.max(1, Math.min(16, maxK));
        const cmd = `PICK_TOPK ${reqId} ${modeInt} ${seat} ${oppX1000} ${seed} ${clampedK} ${ints.join(" ")}`;

        const line = await this.sendRaw(cmd, reqId, timeoutMs);
        if (!line.startsWith("OKK ")) return null;
        const tabIdx = line.indexOf("\t");
        const head = (tabIdx >= 0 ? line.slice(0, tabIdx) : line).split(" ");
        if (head.length < 5) return null;

        const elapsedUs = Number(head[2]);
        const roundSpan = Number(head[3]);
        const candidates: { sig: string; q: number }[] = [];
        if (tabIdx >= 0) {
            for (const entry of line.slice(tabIdx + 1).split("\t")) {
                const pipe = entry.lastIndexOf("|");
                if (pipe <= 0) continue;
                const sig = entry.slice(0, pipe);
                const q = Number(entry.slice(pipe + 1)) / 1000;
                if (Number.isFinite(q)) candidates.push({ sig, q });
            }
        }
        return { candidates, elapsedMs: elapsedUs / 1000, roundSpan, mode };
    }

    async evalStatesBatch(
        states: readonly GameState[],
        seat: Seat,
        oppWeight = NN_EXP_OPP_WEIGHT,
        timeoutMs = 10000,
    ): Promise<{ values: (number | null)[]; elapsedMs: number } | null> {
        if (states.length === 0) return { values: [], elapsedMs: 0 };
        const serialized: (string | null)[] = states.map((st) => {
            const ints = serializeFastStateInts(st, { approx: true, forEval: true });
            return ints ? ints.join(" ") : null;
        });
        const validIndices: number[] = [];
        const segments: string[] = [];
        for (let i = 0; i < serialized.length; i++) {
            const seg = serialized[i];
            if (seg !== null) {
                validIndices.push(i);
                segments.push(seg);
            }
        }
        if (segments.length === 0) return { values: states.map(() => null), elapsedMs: 0 };

        const reqId = this.nextReqId++;
        const oppX1000 = Math.round(oppWeight * 1000);
        const cmd = `EVAL_BATCH ${reqId} ${seat} ${oppX1000} ${segments.length}\t${segments.join("\t")}`;
        const line = await this.sendRaw(cmd, reqId, timeoutMs);
        if (!line.startsWith("EOK ")) return null;
        const parts = line.split(" ");
        if (parts.length < 3 + segments.length) return null;

        const elapsedUs = Number(parts[2]);
        const values: (number | null)[] = states.map(() => null);
        for (let k = 0; k < validIndices.length; k++) {
            const raw = Number(parts[3 + k]);
            if (Number.isFinite(raw) && raw > -900_000_000) {
                values[validIndices[k]] = raw / 1000;
            }
        }
        return { values, elapsedMs: elapsedUs / 1000 };
    }

    async verifyState(state: GameState, seat: Seat): Promise<{ checksum: number; numLegals: number; valPred: number; legalSigs: string[] } | null> {
        const ints = serializeFastStateInts(state);
        if (ints === null) return null;
        const reqId = this.nextReqId++;
        const line = await this.sendRaw(`VERIFY ${reqId} ${seat} ${ints.join(" ")}`, reqId, 4000);
        if (!line.startsWith("VOK ")) return null;
        const tabIdx = line.indexOf("\t");
        const head = (tabIdx >= 0 ? line.slice(0, tabIdx) : line).split(" ");
        const sigs = tabIdx >= 0 ? line.slice(tabIdx + 1).split("\t") : [];
        return {
            checksum: Number(head[2]),
            numLegals: Number(head[3]),
            valPred: Number(head[4]) / 1000,
            legalSigs: sigs,
        };
    }

    shutdown(): void {
        if (this.proc && this.proc.exitCode === null) {
            try {
                this.proc.stdin.write("QUIT\n");
                this.proc.stdin.end();
            } catch { /* ignore */ }
        }
        this.proc = null;
        this.readyPromise = null;
    }
}

let singletonClient: CppExpWorkerClient | null = null;

export function getCppExpWorker(): CppExpWorkerClient {
    if (singletonClient === null) {
        singletonClient = new CppExpWorkerClient();
        const cleanup = () => singletonClient?.shutdown();
        process.once("exit", cleanup);
    }
    return singletonClient;
}

const scratchPlace80Worker = new Float32Array(PLACE_EXP_DIM);

function relativeFinalScoreLocal(state: GameState, seat: Seat, oppWeight: number): number | null {
    const scores = scoresNow(state);
    const n = scores.length;
    if (n < 2 || n > 5) return null;
    const my = scores[seat] ?? 0;
    if (oppWeight === 0) return my;
    let oppSum = 0;
    for (let i = 0; i < n; i++) if (i !== seat) oppSum += scores[i];
    return my - oppWeight * (oppSum / (n - 1));
}

/** 船扩估值增量 Δ（仅补 HexGNN-V2 看不见的帆船/箱/贸易标记/船厂/船技能，不重复叠加 unlocks） */
function shipAssetDelta(state: GameState, seat: Seat, oppWeight: number): number {
    if (!shipsOf(state)) return 0;
    const n = state.players.length;
    if (n < 2) return 0;
    const my = shipAssetValue(state, seat);
    if (oppWeight === 0) return my;
    let oppSum = 0;
    for (let i = 0; i < n; i++) {
        if (i !== seat) oppSum += shipAssetValue(state, i as Seat);
    }
    return my - oppWeight * (oppSum / (n - 1));
}

/** 拆城与重建 35 号「时间旅行标记」（落空地建工坊得 1 金 + 1 任意色书）估值增量 Δ */
function rebuildTravelMarkDelta(state: GameState, seat: Seat, oppWeight: number): number {
    if (!rebuildOf(state)) return 0;
    const n = state.players.length;
    if (n < 2) return 0;
    const counts = new Array<number>(n).fill(0);
    for (const h of Object.values(state.hexes)) {
        if (h.travel !== undefined && h.travel >= 0 && h.travel < n) {
            counts[h.travel]++;
        }
    }
    const perMark = 1.2;
    const my = counts[seat] * perMark;
    if (oppWeight === 0) return my;
    let oppSum = 0;
    for (let i = 0; i < n; i++) if (i !== seat) oppSum += counts[i] * perMark;
    return my - oppWeight * (oppSum / (n - 1));
}

function isPriorityVariantMove(m: Move): boolean {
    if (m.t === "pass" || m.t === "specialAction" || m.t === "shipMoveStart" || m.t === "factionAction" || m.t === "palaceAction") return true;
    if (m.t === "upgrade" && m.to === "shipyard") return true;
    if (m.t === "decide" && (
        m.choice.kind === "travelMark" || m.choice.kind === "cityTileCopy" || m.choice.kind === "dock"
        || m.choice.kind === "shipPlace" || m.choice.kind === "faction" || m.choice.kind === "palace"
    )) {
        return true;
    }
    return false;
}

/** 轨道二：TS 权威规则完整回合展开 + 一次性 C++ HexGNN-V2 批量估值（+ 船扩/拆城估值补丁） */
async function pickHexEvalTrack(
    worker: CppExpWorkerClient,
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    oppWeight = NN_EXP_OPP_WEIGHT,
): Promise<{ move: Move; elapsedMs: number } | null> {
    if (state.phase === "setup") return null;
    const t0 = Date.now();
    const aoiModels = getDefaultAoiValueModels();
    const expBundle = getDefaultExpBundle();
    const setupSub = createExpSetupPicker(() => expBundle, null);
    let rolled = expandTurnCandidatesExp(state, seat, moves, OFFICIAL_ENHANCED_TUNED, setupSub, aoiModels, expBundle);
    if (rolled.length === 0) return null;

    // 候选超过 48 条时先用极速 TS 粗排留 Top-48（保送最优 pass、船/拆城/民间专属行动），保证批量估值延迟 < 15ms
    const MAX_BATCH = 48;
    if (rolled.length > MAX_BATCH) {
        const preScored = rolled.map((item) => {
            let sc = evaluateExpRelative(item.endState, seat, aoiModels, expBundle, 0);
            if (sc === null || !Number.isFinite(sc)) sc = evaluate(item.endState, seat, OFFICIAL_ENHANCED_TUNED).total;
            sc += shipAssetDelta(item.endState, seat, 0) + rebuildTravelMarkDelta(item.endState, seat, 0);
            return { item, sc };
        });
        preScored.sort((a, b) => b.sc - a.sc);
        const kept = new Set<RolledExpCandidate>(preScored.slice(0, MAX_BATCH - 6).map((x) => x.item));
        // 保送最高分的几类特殊/新机制动作进入 HexGNN-V2 精排
        for (const x of preScored) {
            if (kept.size >= MAX_BATCH) break;
            if (!kept.has(x.item) && (isPriorityVariantMove(x.item.move) || isPriorityVariantMove(x.item.action))) {
                kept.add(x.item);
            }
        }
        for (const x of preScored) {
            if (kept.size >= MAX_BATCH) break;
            kept.add(x.item);
        }
        rolled = [...kept];
    }

    // 区分终局状态（直接用权威 scoresNow）与局中状态（批量送 C++ HexGNN-V2）
    const nonEndedIdx: number[] = [];
    const nonEndedStates: GameState[] = [];
    for (let i = 0; i < rolled.length; i++) {
        if (rolled[i].endState.phase !== "ended") {
            nonEndedIdx.push(i);
            nonEndedStates.push(rolled[i].endState);
        }
    }

    const batchVals: (number | null)[] = rolled.map(() => null);
    if (nonEndedStates.length > 0) {
        const res = await worker.evalStatesBatch(nonEndedStates, seat, oppWeight);
        if (res === null) return null;
        for (let k = 0; k < nonEndedIdx.length; k++) {
            batchVals[nonEndedIdx[k]] = res.values[k];
        }
    }

    let anyCppVal = nonEndedStates.length === 0;
    const scored: TurnScored[] = rolled.map((item, idx) => {
        let val: number | null;
        if (item.endState.phase === "ended") {
            val = relativeFinalScoreLocal(item.endState, seat, oppWeight);
        } else {
            val = batchVals[idx];
            if (val !== null) {
                anyCppVal = true;
                val += shipAssetDelta(item.endState, seat, oppWeight) + rebuildTravelMarkDelta(item.endState, seat, oppWeight);
            }
        }
        if (val === null || !Number.isFinite(val)) {
            val = evaluate(item.endState, seat, OFFICIAL_ENHANCED_TUNED).total
                + shipAssetDelta(item.endState, seat, oppWeight)
                + rebuildTravelMarkDelta(item.endState, seat, oppWeight);
        }
        if (item.move.t === "decide" && item.move.choice.kind === "chrono" && !("skip" in item.move.choice) && expBundle.placementNetExp) {
            val += 0.15 * expBundle.placementNetExp.forward(encodePlaceExp80(state, seat, item.move, scratchPlace80Worker))[0];
        }
        return {
            move: item.move,
            action: item.action,
            converts: item.converts,
            value: val,
        };
    });

    if (!anyCppVal) return null;
    const picked = pickBestTurn(scored, Math.random);
    let finalMove = picked.move;
    if (picked.action.t === "pass" && picked.move.t === "pass" && state.round >= LAST_ROUND) {
        finalMove = lastRoundCleanupAoiValue(state, seat, moves, OFFICIAL_ENHANCED_TUNED, aoiModels) ?? picked.move;
    }
    if (validateMove(state, seat, finalMove) !== null) return null;
    return { move: finalMove, elapsedMs: Date.now() - t0 };
}

/** 轨道一：DIY@洛瑞 / DIY@pyc / DIY 宫殿 → 近似 C++ Gumbel-64（Top-K 过滤）+ DIY 专属动作 HexGNN-V2 PK */
async function pickApproxG64Track(
    worker: CppExpWorkerClient,
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    mode: CppSearchModeName,
): Promise<{ move: Move; elapsedMs: number; roundSpan: number; mode: CppSearchModeName; usedHexEvalFallback: boolean } | null> {
    // 轮抽 / 选宫殿阶段若候选里出现 DIY 宫殿（编号 > 20），交回 TS 开局选择器避免完全忽略 DIY 宫殿
    if (state.phase === "setup" && moves.some((m) =>
        m.t === "decide" && (
            (m.choice.kind === "palaceTile" && m.choice.tile > 20)
            || (m.choice.kind === "draftPick" && m.choice.item.category === "palaceTile" && m.choice.item.id > 20)
        )
    )) {
        return null;
    }

    const t0 = Date.now();
    const res = await worker.pickMoveTopK(state, seat, mode, 8, NN_EXP_OPP_WEIGHT, 15000, true);
    if (res === null) return null;

    const sigToMove = new Map<string, Move>();
    for (const m of moves) {
        const s = canonicalMoveSignature(state, m);
        if (!sigToMove.has(s)) sigToMove.set(s, m);
    }

    const cppSigSet = new Set<string>(res.candidates.map((c) => c.sig));
    let bestCppMove: Move | null = null;
    let bestCppQ = -Infinity;
    for (const cand of res.candidates) {
        const m = sigToMove.get(cand.sig);
        if (m && validateMove(state, seat, m) === null) {
            bestCppMove = m;
            bestCppQ = cand.q;
            break;
        }
    }

    // 若 C++ Top-8 全部不匹配真实规则（如 DIY 改价导致合法集合偏移），自动无缝切轨道二（TS 真实展开 + HexGNN-V2 批量估值）
    if (bestCppMove === null) {
        const hexRes = await pickHexEvalTrack(worker, state, seat, moves, NN_EXP_OPP_WEIGHT);
        if (hexRes !== null) {
            return { move: hexRes.move, elapsedMs: Date.now() - t0, roundSpan: 0, mode, usedHexEvalFallback: true };
        }
        return null;
    }

    // DIY 专属动作 PK：检查是否存在 C++ Top-K 未覆盖的特殊行动（如 DIY 宫殿 / DIY 改版派系或能力专属动作），
    // 用 TS 按真实规则走完回合后直接调用 C++ HexGNN-V2 与 bestCppQ 同量纲对比
    if (state.phase === "actions" && state.pending.length === 0 && Number.isFinite(bestCppQ)) {
        const diySpecialMoves = moves.filter((m) =>
            m.t === "specialAction" && !cppSigSet.has(canonicalMoveSignature(state, m)),
        ).slice(0, 10);
        if (diySpecialMoves.length > 0) {
            const aoiModels = getDefaultAoiValueModels();
            const expBundle = getDefaultExpBundle();
            const setupSub = createExpSetupPicker(() => expBundle, null);
            const rolled = expandTurnCandidatesExp(state, seat, diySpecialMoves, OFFICIAL_ENHANCED_TUNED, setupSub, aoiModels, expBundle);
            if (rolled.length > 0) {
                const evalRes = await worker.evalStatesBatch(rolled.map((r) => r.endState), seat, NN_EXP_OPP_WEIGHT);
                if (evalRes) {
                    let bestDiyMove: Move | null = null;
                    let bestDiyQ = -Infinity;
                    for (let i = 0; i < rolled.length; i++) {
                        const q = rolled[i].endState.phase === "ended"
                            ? relativeFinalScoreLocal(rolled[i].endState, seat, NN_EXP_OPP_WEIGHT)
                            : evalRes.values[i];
                        if (q !== null && q > bestDiyQ && validateMove(state, seat, rolled[i].move) === null) {
                            bestDiyQ = q;
                            bestDiyMove = rolled[i].move;
                        }
                    }
                    // 保守滞回阈值 +1.0 VP：仅当 DIY 专属动作的 HexGNN-V2 估值明显优于 C++ G64 胜者时才覆盖
                    if (bestDiyMove !== null && bestDiyQ > bestCppQ + 1.0) {
                        return {
                            move: bestDiyMove,
                            elapsedMs: Date.now() - t0,
                            roundSpan: res.roundSpan,
                            mode,
                            usedHexEvalFallback: false,
                        };
                    }
                }
            }
        }
    }

    return {
        move: bestCppMove,
        elapsedMs: Date.now() - t0,
        roundSpan: res.roundSpan,
        mode,
        usedHexEvalFallback: false,
    };
}

/**
 * 异步为 NN-Exp 选择合法动作（基础地图 2~4 人双轨架构）：
 *  - exact（2~4 人基础/强化包/过去与未来/自选官方派系）：原生 C++20 HexGNN-V2 + Gumbel-64；
 *  - approx_g64（2~4 人 DIY@洛瑞/DIY@pyc/DIY 宫殿）：近似 C++ Gumbel-64（Top-K 过滤）+ DIY 专属动作 HexGNN-V2 PK；
 *  - hex_eval（2~4 人拆城与重建/船扩/民间派系/第二终局）：TS 权威规则展开 + C++ HexGNN-V2 批量估值 + 船扩/拆城估值补丁；
 *  - 5 人局 / 小地图 / 二进制缺失 / 超时或异常：无缝回退 fallbackSync（纯 TS NN-Exp），绝不抛错。
 */
export async function pickNnExpAsync(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    fallbackSync: () => Move,
    mode: CppSearchModeName = resolveCppSearchMode(),
): Promise<{ move: Move; engine: "cpp" | "ts"; route: CppExpRoute; elapsedMs: number; roundSpan: number; mode: CppSearchModeName }> {
    const worker = getCppExpWorker();
    const route = classifyCppExpMode(state);
    if (moves.length > 1 && route !== "ts_fallback" && worker.isBinaryAvailable()) {
        try {
            if (route === "exact") {
                const res = await worker.pickMove(state, seat, moves, mode);
                if (res !== null) {
                    return { move: res.move, engine: "cpp", route: "exact", elapsedMs: res.elapsedMs, roundSpan: res.roundSpan, mode: res.mode };
                }
            } else if (route === "approx_g64") {
                const res = await pickApproxG64Track(worker, state, seat, moves, mode);
                if (res !== null) {
                    return {
                        move: res.move,
                        engine: "cpp",
                        route: res.usedHexEvalFallback ? "hex_eval" : "approx_g64",
                        elapsedMs: res.elapsedMs,
                        roundSpan: res.roundSpan,
                        mode: res.mode,
                    };
                }
            } else if (route === "hex_eval") {
                const res = await pickHexEvalTrack(worker, state, seat, moves, NN_EXP_OPP_WEIGHT);
                if (res !== null) {
                    return { move: res.move, engine: "cpp", route: "hex_eval", elapsedMs: res.elapsedMs, roundSpan: 0, mode: "one_turn" };
                }
            }
        } catch (err) {
            console.warn(`[NN-Exp C++ Worker] (${route}) 推理回退纯 TS：${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const t0 = Date.now();
    const move = fallbackSync();
    return { move, engine: "ts", route: "ts_fallback", elapsedMs: Date.now() - t0, roundSpan: 0, mode: "one_turn" };
}
