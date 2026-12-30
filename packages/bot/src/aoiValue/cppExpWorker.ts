// C++20 常驻异步推理子进程客户端（Route A：NN-Exp HexGNN-V2 + Gumbel-64，0 事件循环阻塞）：
//  1. 启动时常驻拉起 packages/bot/native/aoi_exp_worker，一次性加载 aoiExpChampion.bin（AOIW-v2 ~7.2 MB）
//  2. 将公开 GameState 序列化为紧凑整数快照（< 0.05ms），异步通过 stdin/stdout 行协议请求 Gumbel-64 搜索
//  3. 收到规范化动作签名后精准匹配当前合法 moves 并二次校验 validateMove
//  4. 非 4 人 / 非基础主地图 / 船扩 / DIY / 民间派系 / 二进制缺失 / 超时或异常时，自动无缝回退到纯 TS NN-Exp（零报错、永不卡房）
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
    FACTION_IDS, INNOVATION_IDS, MAPS, PALACE_TILE_IDS,
    expansionOf, rebuildOf, shipsOf, validateMove,
    type BookActionId, type BonusTileId, type CityTileId, type CompetencyId, type Decision,
    type Discipline, type FinalRoundScoreId, type GameState, type HexId, type InnovationId,
    type LibellasTileId, type Move, type OfficialFactionId, type PalaceTileId, type PowerActionId,
    type RoundScoreId, type Seat, type StructureType, type Terrain,
} from "@aoi/engine/aoi";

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

/** 严格检查当前对局是否在 C++20 引擎 100% 规则对齐覆盖范围内（不满足时自动退回纯 TS NN-Exp） */
export function isCppExpWorkerSupported(state: GameState): boolean {
    if (state.phase === "ended") return false;
    const opts = state.options;
    if (opts.playerCount !== 4) return false;
    if (state.players.length !== 0 && state.players.length !== 4) return false;
    if (opts.mapId !== "aoi-base") return false;
    if (shipsOf(state) || rebuildOf(state)) return false;
    if (opts.diyBalance === true || opts.diyTiles === true || (opts.diyFactions !== undefined && Object.keys(opts.diyFactions).length > 0)) return false;
    if (opts.secondFinalScore === true) return false;
    if (opts.customFactions && opts.customFactions.length > 0) return false;
    if (opts.communityFactions && opts.communityFactions.length > 0) return false;
    if (opts.communityPalaces && opts.communityPalaces.length > 0) return false;
    if (opts.bots && opts.bots.some((b) => b.freeResources || b.freeTracks)) return false;

    const sm = opts.setupMode;
    if (sm && sm.kind !== "sets" && sm.kind !== "draft") return false;
    if (sm && sm.kind === "draft" && sm.order !== "snake" && sm.order !== "reverseSnake") return false;

    // 校验所有已出场派系、宫殿、奖励板、计分板都在官方 C++20 枚举范围内
    for (const p of state.players) {
        if (p.faction && !FACTION_ID_MAP.has(p.faction)) return false;
        if (p.palaceTile !== null && !PALACE_SET.has(p.palaceTile)) return false;
        if (p.bonusTile !== null && !BONUS_ID_MAP.has(p.bonusTile)) return false;
    }
    for (const rs of state.board.roundScores) {
        if (!ROUND_SCORE_MAP.has(rs)) return false;
    }
    if (!FINAL_SCORE_MAP.has(state.board.finalRoundScore)) return false;
    for (const d of state.pending) {
        if (d.kind === "customSetup" || d.kind === "customBonusTiles" || d.kind === "cityTileCopy"
            || d.kind === "dock" || d.kind === "swapBuilding" || d.kind === "shipPlace"
            || d.kind === "clearShipMoveX" || d.kind === "tradeBox" || d.kind === "shipPayBox"
            || d.kind === "bookPay" || d.kind === "scienceDrop" || d.kind === "scienceSwap" || d.kind === "shipSkill") {
            return false;
        }
    }
    return true;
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

/** 将权威 GameState 序列化为 C++20 worker_main.cpp 可直接消费的紧凑整数数组 */
export function serializeFastStateInts(state: GameState): number[] | null {
    if (!isCppExpWorkerSupported(state)) return null;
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
    const playersReady = state.players.length === 4 ? 1 : 0;

    // Header
    out.push(
        1, // proto_ver
        state.version >>> 0,
        100, // next_group_id safe start
        state.round,
        PHASE_ID[state.phase],
        state.options.playerCount,
        setupKind,
        flags,
        playersReady,
        state.nextTurnOrder.length,
    );
    for (let i = 0; i < 4; i++) out.push(state.turnOrder[i] ?? i);
    for (let i = 0; i < 4; i++) out.push(state.nextTurnOrder[i] ?? 0);

    // 81 land hexes
    for (let h = 0; h < 81; h++) {
        const hx = LAND_HEXES_81[h];
        const hs = state.hexes[hx];
        if (!hs) return null;
        const st = hs.structure;
        const sType = st ? STRUCT_ID[st.type] : 0;
        const sOwner = st ? st.owner : -1;
        const sFlags = st ? ((st.neutral ? 1 : 0) | (st.annex ? 2 : 0)) : 0;
        const cId = st && st.city !== null ? st.city : -1;
        const chr = hs.chrono !== undefined ? hs.chrono : -1;
        out.push(TERRAIN_ID[hs.terrain], sType, sOwner, sFlags, cId, chr);
    }

    // Bridges
    if (state.bridges.length > 20) return null;
    out.push(state.bridges.length);
    for (const br of state.bridges) {
        const ia = LAND_INDEX.get(br.a);
        const ib = LAND_INDEX.get(br.b);
        if (ia === undefined || ib === undefined) return null;
        out.push(br.owner, ia, ib, br.neutral ? 1 : 0);
    }

    // Cities
    if (state.cities.length > 24) return null;
    out.push(state.cities.length);
    for (const ct of state.cities) {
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
    const sets = state.board.setupSets ?? [];
    out.push(sets.length);
    for (const ss of sets) {
        const fid = FACTION_ID_MAP.get(ss.faction);
        const bid = BONUS_ID_MAP.get(ss.bonusTile);
        if (fid === undefined || bid === undefined) return null;
        out.push(TERRAIN_ID[ss.planning], fid, bid, ss.takenBy ?? -1);
    }

    const draft = state.board.draft;
    out.push(draft ? 1 : 0);
    if (draft) {
        out.push(draft.planning.length, ...draft.planning.map((t) => TERRAIN_ID[t]));
        const dfacs: number[] = [];
        for (const f of draft.faction) {
            const id = FACTION_ID_MAP.get(f);
            if (id === undefined) return null;
            dfacs.push(id);
        }
        out.push(dfacs.length, ...dfacs);
        const dbon: number[] = [];
        for (const b of draft.bonusTile) {
            const id = BONUS_ID_MAP.get(b);
            if (id === undefined) return null;
            dbon.push(id);
        }
        out.push(dbon.length, ...dbon);
        out.push(draft.palaceTile.length, ...draft.palaceTile);

        for (let s = 0; s < 4; s++) {
            const pk = draft.picks[s];
            out.push(
                pk?.planning ? TERRAIN_ID[pk.planning] : -1,
                pk?.faction ? (FACTION_ID_MAP.get(pk.faction) ?? -1) : -1,
                pk?.bonusTile ? (BONUS_ID_MAP.get(pk.bonusTile) ?? -1) : -1,
                pk?.palaceTile ?? 0,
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

    out.push(state.board.bonusTiles.length);
    for (const bt of state.board.bonusTiles) {
        const bid = BONUS_ID_MAP.get(bt.id);
        if (bid === undefined) return null;
        out.push(bid, bt.coins);
    }

    out.push(state.board.innovationDisplay.length);
    for (const sp of state.board.innovationDisplay) {
        const iid = INNOV_ID_MAP.get(sp.tile);
        if (iid === undefined) return null;
        out.push(
            iid,
            sp.books.banking ?? 0,
            sp.books.law ?? 0,
            sp.books.engineering ?? 0,
            sp.books.medicine ?? 0,
            sp.books.gray ?? 0,
            sp.takenBy ?? -1,
        );
    }

    for (const d of DISCIPLINES) {
        const row = state.board.competencyGrid[d];
        for (let i = 0; i < 3; i++) {
            const cid = COMP_ID_MAP.get(row[i]);
            if (cid === undefined) return null;
            out.push(cid);
        }
    }
    const allComps = [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS] as readonly CompetencyId[];
    for (const cid of allComps) out.push(state.board.competenciesLeft[cid] ?? 0);

    out.push(state.board.competenciesOut.length);
    for (const cid of state.board.competenciesOut) {
        const id = COMP_ID_MAP.get(cid);
        if (id === undefined) return null;
        out.push(id);
    }

    out.push(state.board.palaceTilesAvailable.length, ...state.board.palaceTilesAvailable);
    const allCityTiles: readonly CityTileId[] = ["tools", "spades", "books", "coins", "levels", "power", "scholar", "unlock"];
    for (const ct of allCityTiles) out.push(state.board.cityTilesLeft[ct] ?? 0);

    // Players (when playersReady === 0, emit 4 zeroed placeholder players)
    for (let s = 0; s < 4; s++) {
        const p = state.players[s];
        if (!p) {
            out.push(
                s, 0, 0, 0,
                20, 0, 0, 0, 7,
                0, 0, 0, 0,
                5, 7, 0,
                3, 0, 0,
                0, 0, 0, 0,
                0,
                9, 4, 3, 1, 1,
                0,
                0, 0, 0,
                -1, 0, 0, 0, 0,
                0, -1, -1, -1, -1, -1, 0,
            );
            continue;
        }
        const fid = p.faction ? (FACTION_ID_MAP.get(p.faction) ?? 0) : 0;
        const plan = p.planning ? TERRAIN_ID[p.planning] : 0;
        const home = p.homeTerrain ? TERRAIN_ID[p.homeTerrain] : 0;
        out.push(
            p.seat, fid, plan, home,
            p.vp, p.coins, p.tools, p.scholars, p.scholarsInSupply,
            p.books.banking, p.books.law, p.books.engineering, p.books.medicine,
            p.power[0], p.power[1], p.power[2],
            p.bridges, p.sailing, p.terraforming,
            p.science.banking, p.science.law, p.science.engineering, p.science.medicine,
            p.keys,
            p.buildingsLeft.workshop, p.buildingsLeft.guild, p.buildingsLeft.school,
            p.buildingsLeft.palace, p.buildingsLeft.university,
            p.palaceTile ?? 0,
        );
        out.push(p.innovations.length);
        for (const iid of p.innovations) {
            const id = INNOV_ID_MAP.get(iid);
            if (id === undefined) return null;
            out.push(id);
        }
        out.push(p.competencies.length);
        for (const cid of p.competencies) {
            const id = COMP_ID_MAP.get(cid);
            if (id === undefined) return null;
            out.push(id);
        }
        out.push(p.cityTiles.length);
        for (const ct of p.cityTiles) {
            const id = CITY_TILE_MAP.get(ct);
            if (id === undefined) return null;
            out.push(id);
        }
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
            p.annexes,
            p.unlocks,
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
        if (builtHexes.length > 12) return null;
        out.push(1, trn.seat, trn.mainActionDone ? 1 : 0, trn.unlockUsed ? 1 : 0, builtHexes.length);
        for (let i = 0; i < builtHexes.length; i++) {
            const hi = LAND_INDEX.get(builtHexes[i]);
            if (hi === undefined) return null;
            out.push(hi, builtBridges[i] !== undefined ? builtBridges[i] : 255);
        }
    } else {
        out.push(0, 0, 0, 0, 0);
    }

    // Pending decisions
    if (state.pending.length > 32) return null;
    // 为共享前缀（sameBatch）或 pack.setId 分配一致的 group_id
    const prefixCounts = new Map<string, number>();
    const prefixOf = (id: string) => {
        const dash = id.lastIndexOf("-");
        return dash > 0 ? id.slice(0, dash) : id;
    };
    for (const d of state.pending) {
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

    out.push(state.pending.length);
    for (const d of state.pending) {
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
                const parts = line.split(" ");
                const tag = parts[0];
                if ((tag === "OK" || tag === "ERR" || tag === "VOK") && parts.length >= 2) {
                    const id = Number(parts[1]);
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

/**
 * 异步为 NN-Exp 选择合法动作：
 *  - 若为标准 4 人基础地图局（含基础 / 强化包 / 《过去与未来》扩展，不含船扩/DIY/民间派系）且本地 C++20 Worker 就绪，
 *    通过独立子进程异步执行 Gumbel-64（默认，均 ~28ms，0 阻塞主线程）；
 *  - 否则或出现异常/超时时，自动无缝回退到 fallbackSync（纯 TS NN-Exp），绝不抛错。
 */
export async function pickNnExpAsync(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    fallbackSync: () => Move,
    mode: CppSearchModeName = resolveCppSearchMode(),
): Promise<{ move: Move; engine: "cpp" | "ts"; elapsedMs: number; roundSpan: number; mode: CppSearchModeName }> {
    const worker = getCppExpWorker();
    if (moves.length > 1 && isCppExpWorkerSupported(state) && worker.isBinaryAvailable()) {
        try {
            const res = await worker.pickMove(state, seat, moves, mode);
            if (res !== null) {
                return { move: res.move, engine: "cpp", elapsedMs: res.elapsedMs, roundSpan: res.roundSpan, mode: res.mode };
            }
        } catch (err) {
            console.warn(`[NN-Exp C++ Worker] 推理回退纯 TS：${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const t0 = Date.now();
    const move = fallbackSync();
    return { move, engine: "ts", elapsedMs: Date.now() - t0, roundSpan: 0, mode: "one_turn" };
}
