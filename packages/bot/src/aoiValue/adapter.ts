// 第一层适配：将 @aoi/engine 的权威 GameState 转换为 AoI-Value 的 AoiValueBoard 输入结构
// 包含：
//  1. 地图格号转换（河流格计列号的引擎 HexId → 只数陆地格的 81 格编号，复用 engineHexToBga）
//  2. 全量数字编号对照表（派系、能力板、创新板、回合计分板、奖励板、书本与能量行动）
//  3. 宫殿「已拿未建 (plan)」与「已建生效 (palace)」严格区分
//  4. 扩展 / DIY / 民间派系条件掩码（未知或被 DIY 改版的专属编号置 -1 / 0，防特征越界与误套原版数值）
//  5. 已 pass 座位修正：当轮特殊行动置为已用；第 6 轮已 pass 座位剩余可花资源按 5:1 折算入 VP 并清零活跃手牌
import {
    DISCIPLINES, LAST_ROUND, STRUCTURE_POWER, activePalace, resourceValue,
    type BookActionId, type BonusTileId, type CompetencyId, type FinalRoundScoreId, type GameState,
    type InnovationId, type OfficialFactionId, type PowerActionId, type RoundScoreId, type Structure,
    type StructureType, type Terrain,
} from "@aoi/engine/aoi";
import {
    isOfficialUnmodifiedBonusTile, isOfficialUnmodifiedCompetency, isOfficialUnmodifiedFaction,
    isOfficialUnmodifiedPalace,
} from "../features/commonFeatures.js";
import { engineHexToBga } from "../replay/coordMap.js";
import type {
    AoiBuildingChar, AoiEventKey, AoiTerrainChar, AoiValueBoard, AoiValueBuilding, AoiValuePlayer,
} from "./encode.js";

const TERRAIN_TO_CHAR: Record<Terrain, AoiTerrainChar> = {
    desert: "D",
    plains: "P",
    swamp: "S",
    lake: "L",
    forest: "F",
    mountain: "M",
    wasteland: "W",
};

const STRUCTURE_TO_CHAR: Record<StructureType, AoiBuildingChar> = {
    workshop: "w",
    guild: "g",
    school: "s",
    palace: "p",
    university: "u",
    tower: "t",
    monument: "m",
};

/** AoI-Value 内部 12 基础派系编号（经 sample.jsonl + encode.mjs 校验） */
export const AOI_VALUE_FACTION_ID: Partial<Record<OfficialFactionId, number>> = {
    felines: 0,
    inventors: 1,
    blessed: 2,
    goblins: 3,
    illusionists: 4,
    lizards: 5,
    monks: 6,
    moles: 7,
    navigators: 8,
    omar: 9,
    philosophers: 10,
    psychics: 11,
};

/** AoI-Value 内部 12 基础能力板块编号 */
export const AOI_VALUE_COMPETENCY_ID: Partial<Record<CompetencyId, number>> = {
    incomeToolLevel: 0,
    incomeVpCoins: 1,
    incomeBookPower: 2,
    bonusToolVpCoins: 3,
    bonusSpades: 4,
    annexes: 5,
    actionPower4: 6,
    scholarVp: 7,
    passCityVp: 8,
    borderWorkshopVp: 9,
    tower: 10,
    passLowestScience: 11,
};

/** AoI-Value 内部 18 基础创新板块编号 */
export const AOI_VALUE_INNOVATION_ID: Partial<Record<InnovationId, number>> = {
    deusExMachina: 0,
    tradingRoutes: 1,
    professors: 2,
    architecture: 3,
    census: 4,
    colleges: 5,
    sewerage: 6,
    leagueOfCities: 7,
    libraries: 8,
    communications: 9,
    steamPower: 10,
    steel: 11,
    workshop: 12,
    guild: 13,
    school: 14,
    university: 15,
    palace: 16,
    monument: 17,
};

export const AOI_VALUE_BONUS_ID: Partial<Record<BonusTileId, number>> = {
    riverWorkshop: 0,
    scholarSend: 1,
    guildBuild: 2,
    bigBuildingsPass: 3,
    spadeAction: 4,
    bridgeAction: 5,
    levelAction: 6,
    schoolsPass: 7,
    power4coins2: 8,
    coins6: 9,
};

export const AOI_VALUE_ROUND_SCORE_ID: Record<RoundScoreId, number> = {
    workshopLaw: 0,
    workshopBanking: 1,
    guildLaw: 2,
    guildMedicine: 3,
    schoolBanking: 4,
    bigMedicine: 5,
    bigBanking: 6,
    spadeEngineering: 7,
    levelMedicine: 8,
    cityEngineering: 9,
    trackEngineering: 10,
    innovationLaw: 11,
};

export const AOI_VALUE_FINAL_ROUND_EXTRA: Record<FinalRoundScoreId, [AoiEventKey, number]> = {
    guild: ["g", 3],
    borderWorkshop: ["edge", 3],
    school: ["s", 4],
    workshop: ["w", 2],
};

const POWER_ACTION_INDEX: Record<PowerActionId, number> = {
    bridge: 0,
    scholar: 1,
    tools2: 2,
    coins7: 3,
    spade1: 4,
    spade2: 5,
};

const BOOK_ACTION_INDEX: Partial<Record<BookActionId, number>> = {
    power5: 0,
    levels2: 1,
    coins6: 2,
    freeGuild: 3,
    guildVp: 4,
    spade3: 5,
};

const ALL_SPECIAL_KEYS = ["p", "b", "k", "f", "i0", "i2"] as const;

function mapPlayerSpecialsUsed(specialsUsed: readonly string[], passed: boolean): string[] {
    if (passed) return [...ALL_SPECIAL_KEYS];
    const out = new Set<string>();
    for (const src of specialsUsed) {
        if (src.startsWith("palace:")) out.add("p");
        else if (src.startsWith("bonus:")) out.add("b");
        else if (src === "competency:actionPower4") out.add("k");
        else if (src === "faction") out.add("f");
        else if (src === "innovation:deusExMachina") out.add("i0");
        else if (src === "innovation:professors") out.add("i2");
    }
    return [...out];
}

function pickPrimaryStructure(s1: Structure, s2?: Structure): AoiValueBuilding {
    if (s2 === undefined) {
        return {
            i: s1.owner,
            t: STRUCTURE_TO_CHAR[s1.type],
            neutral: s1.neutral,
            annex: s1.annex,
            city: s1.city !== null,
        };
    }
    const primary = STRUCTURE_POWER[s2.type] > STRUCTURE_POWER[s1.type] ? s2 : s1;
    return {
        i: primary.owner,
        t: STRUCTURE_TO_CHAR[primary.type],
        neutral: primary.neutral && (s1.neutral && s2.neutral),
        annex: s1.annex || s2.annex,
        city: s1.city !== null || s2.city !== null,
    };
}

/** 当前对局是否满足 AoI-Value 编码的硬性几何前提（4 人局 + aoi-base 81 格基础地图 + 第 1~6 轮） */
export function canEncodeAoiValue(state: GameState): boolean {
    return (
        state.players.length === 4 &&
        state.options.mapId === "aoi-base" &&
        state.round >= 1 &&
        state.round <= LAST_ROUND &&
        state.phase !== "setup" &&
        state.phase !== "ended"
    );
}

export interface ToAoiValueBoardOptions {
    /**
     * true 时完全原汁原味：不做任何已 pass 座位的特殊行动掩码或第 6 轮手牌 5:1 折算清零，
     * 100% 保持原始 AoI-Value encode.mjs 对盘面字段的直译。
     */
    readonly raw?: boolean;
}

/**
 * 将 @aoi/engine 的 GameState 转换为 AoI-Value 的 AoiValueBoard；
 * 若不满足 4 人 + aoi-base + 第 1~6 轮前提，返回 null。
 */
export function toAoiValueBoard(state: GameState, opts?: ToAoiValueBoardOptions): AoiValueBoard | null {
    if (!canEncodeAoiValue(state)) return null;
    const rawMode = opts?.raw === true;

    const terrain: Record<string, AoiTerrainChar> = {};
    const b: Record<string, AoiValueBuilding> = {};
    for (const [engHex, hexState] of Object.entries(state.hexes)) {
        const bgaHex = engineHexToBga(engHex);
        terrain[bgaHex] = TERRAIN_TO_CHAR[hexState.terrain];
        if (hexState.structure !== null) {
            b[bgaHex] = pickPrimaryStructure(hexState.structure, hexState.second);
        }
    }

    const bridges = state.bridges.map((br) => ({
        a: engineHexToBga(br.a),
        b: engineHexToBga(br.b),
        i: br.owner,
    }));

    const sharedUsed: string[] = [];
    for (const pa of state.board.powerActionsUsed) {
        const idx = POWER_ACTION_INDEX[pa];
        if (idx !== undefined) sharedUsed.push(`p${idx}`);
    }
    for (const ba of state.board.bookActionsUsed) {
        const idx = BOOK_ACTION_INDEX[ba];
        if (idx !== undefined) sharedUsed.push(`b${idx}`);
    }

    const bookActions: number[] = [];
    for (const ba of state.board.bookActions) {
        const idx = BOOK_ACTION_INDEX[ba];
        if (idx !== undefined) bookActions.push(idx);
    }

    const shelf: AoiValueBoard["shelf"] = [];
    for (const space of state.board.innovationDisplay) {
        if (space.takenBy !== null) continue;
        const disc: number[] = [];
        for (let d = 0; d < DISCIPLINES.length; d++) {
            if ((space.books[DISCIPLINES[d]] ?? 0) >= 2) disc.push(d);
        }
        shelf.push({
            id: AOI_VALUE_INNOVATION_ID[space.tile] ?? -1,
            disc,
        });
    }

    const pool = state.board.bonusTiles.map((bt) => ({
        id: isOfficialUnmodifiedBonusTile(bt.id, state.options) ? (AOI_VALUE_BONUS_ID[bt.id] ?? -1) : -1,
        coins: bt.coins,
    }));

    const deployed = state.players.map((p) => Math.max(0, Math.min(7, 7 - p.scholarsInSupply - p.scholars)));

    const ps: AoiValuePlayer[] = state.players.map((p) => {
        const factionId = isOfficialUnmodifiedFaction(p.faction, state.options)
            ? (AOI_VALUE_FACTION_ID[p.faction] ?? -1)
            : -1;
        const built = activePalace(p);
        const palaceBuilt = built !== null || p.buildingsLeft.palace === 0;
        const palace = built !== null && isOfficialUnmodifiedPalace(built, state.options) ? built : 0;
        const plan = built === null && p.palaceTile !== null && isOfficialUnmodifiedPalace(p.palaceTile, state.options)
            ? p.palaceTile
            : 0;
        const bonus = p.bonusTile !== null && isOfficialUnmodifiedBonusTile(p.bonusTile, state.options)
            ? (AOI_VALUE_BONUS_ID[p.bonusTile] ?? -1)
            : -1;

        const effectiveSail = p.sailing + (p.sailingBonus ?? 0) + (p.competencies.includes("sailingTool") ? 1 : 0);

        // rawMode=false（融合 NN）时：第 6 轮已 pass 玩家不再消耗手牌资源做行动，按 5:1 折入终局确定分并清零活跃手牌；
        // rawMode=true（纯原味 baseLambda=1）时：不改任何编码特征，原样送入 encodeAoiValue
        const finishedAllActions = !rawMode && state.round === LAST_ROUND && p.passed;
        const endResBonus = finishedAllActions && p.free?.resources !== true
            ? Math.floor((resourceValue(p) + Math.floor(p.power[1] / 2)) / 5)
            : 0;

        return {
            i: p.seat,
            f: factionId,
            vp: p.vp + endResBonus,
            tools: finishedAllActions ? 0 : p.tools,
            coins: finishedAllActions ? 0 : p.coins,
            sch: finishedAllActions ? 0 : p.scholars,
            magic: finishedAllActions ? [0, 0, 0] : [p.power[0], p.power[1], p.power[2]],
            science: [p.science.banking, p.science.law, p.science.engineering, p.science.medicine],
            books: finishedAllActions ? [0, 0, 0, 0] : [p.books.banking, p.books.law, p.books.engineering, p.books.medicine],
            sail: effectiveSail,
            terraform: p.terraforming,
            used: mapPlayerSpecialsUsed(p.specialsUsed, !rawMode && p.passed),
            keys: p.keys,
            cities: p.cityTiles.map((_, idx) => idx),
            inv: p.innovations.map((id) => AOI_VALUE_INNOVATION_ID[id] ?? -1),
            skills: p.competencies.map((id) =>
                isOfficialUnmodifiedCompetency(id, state.options) ? (AOI_VALUE_COMPETENCY_ID[id] ?? -1) : -1,
            ),
            palace,
            palaceBuilt,
            annex: finishedAllActions ? 0 : p.annexes,
            plan,
            home: TERRAIN_TO_CHAR[p.homeTerrain],
            bonus,
        };
    });

    const passed = state.nextTurnOrder.length > 0
        ? [...state.nextTurnOrder]
        : state.players.filter((p) => p.passed).map((p) => p.seat);
    const order = state.turnOrder.length === 4 ? [...state.turnOrder] : [0, 1, 2, 3];
    const rounds = state.board.roundScores.map((id) => AOI_VALUE_ROUND_SCORE_ID[id]);
    const extra = AOI_VALUE_FINAL_ROUND_EXTRA[state.board.finalRoundScore] ?? ["w", 2];

    return {
        round: state.round,
        phase: "action",
        ps,
        order,
        passed,
        rounds,
        extra,
        bridges,
        used: sharedUsed,
        b,
        terrain,
        pool,
        shelf,
        bookActions,
        deployed,
    };
}
