// 解析 BGA 日志头部的排名与 === 本局初始SET ===，直接构造匹配的 @aoi/engine 初始 GameState。
import {
    CITY_TILE_COPIES, CITY_TILE_IDS, COMPETENCY_COPIES, CONTRACT_VERSION, DISCIPLINES,
    initialHexes, layCompetencies, layInnovations, parseMap, MAPS, startingScholarSpaces,
    type BonusTileId, type BookActionId, type CityTileId, type CompetencyId, type Discipline,
    type FactionId, type FinalRoundScoreId, type GameState, type InnovationId, type PalaceTileId,
    type PlanningId, type RoundScoreId, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import {
    BOOK_ACTION_BY_TEXT, COMPETENCY_BY_TEXT, FINAL_ROUND_SCORE_BY_TEXT, ROUND6_ACTION_BY_LEFT_TEXT,
    ROUND_SCORE_BY_TEXT, lookupFaction, lookupInnovation, lookupTerrain, parseBonusClass, parsePalaceId,
} from "./nameDict.js";

export interface BgaPlayerRank {
    rank: number;
    name: string;
    playerId: string;
    finalScore: number;
}

export interface BgaLogHeader {
    tableId: string;
    ranks: BgaPlayerRank[];
    startingPlayerName: string;
    factions: FactionId[];
    plannings: PlanningId[];
    palaces: PalaceTileId[];
    bookActions: BookActionId[];
    roundScores: RoundScoreId[];
    finalRoundScore: FinalRoundScoreId;
    innovations: InnovationId[]; // length 10: [fire_water, earth_air, banking0, banking1, law0, law1, eng0, eng1, med0, med1]
    competencies: CompetencyId[]; // length 12: banking 0-2, law 0-2, eng 0-2, med 0-2
    bonusTiles: BonusTileId[]; // length 7
    body: string;
}

export function parseBgaHeader(rawText: string): BgaLogHeader {
    const text = rawText.replace(/\r\n/g, "\n");
    const tidMatch = /Table ID:\s*(\d+)/.exec(text);
    if (!tidMatch) throw new Error("缺少 Table ID");
    const tableId = tidMatch[1];

    const ranks: BgaPlayerRank[] = [];
    for (const m of text.matchAll(/第(\d+)名\s+(.+?)\s+\(ID\s+(\d+)\)\s*=\s*(\d+)\s*分/g)) {
        ranks.push({ rank: Number(m[1]), name: m[2].trim(), playerId: m[3], finalScore: Number(m[4]) });
    }
    if (ranks.length !== 4) throw new Error(`只支持 4 人局，解析到 ${ranks.length} 位玩家`);

    const setMatch = /=== 本局初始SET ===\n([\s\S]*?)={10,}/.exec(text);
    if (!setMatch) throw new Error("缺少 === 本局初始SET ===");
    const setText = setMatch[1];
    const body = text.slice(setMatch.index + setMatch[0].length);

    const startMatch = /^(.+?)已被随机选择为起始玩家。/m.exec(body);
    if (!startMatch) throw new Error("缺少起始玩家行");
    const startingPlayerName = startMatch[1].trim();

    let factions: FactionId[] = [];
    let plannings: PlanningId[] = [];
    let palaces: PalaceTileId[] = [];
    let bookActions: BookActionId[] = [];
    const roundScoreTexts: string[] = [];
    let finalRoundScore: FinalRoundScoreId | null = null;
    const innovBySlot: Record<string, InnovationId[]> = {};
    const compGrid: Record<Discipline, CompetencyId[]> = { banking: [], law: [], engineering: [], medicine: [] };
    let bonusTiles: BonusTileId[] = [];

    const discMap: Record<string, Discipline> = { "银行": "banking", "法律": "law", "工程": "engineering", "医学": "medicine" };

function afterColon(line: string): string {
    const idx = line.indexOf(":");
    return idx === -1 ? "" : line.slice(idx + 1).trim();
}

    for (const rawLine of setText.split("\n")) {
        const line = rawLine.trim();
        if (line.startsWith("种族(")) {
            factions = afterColon(line).split(",").map(lookupFaction);
        } else if (line.startsWith("地形颜色(")) {
            plannings = afterColon(line).split(",").map(lookupTerrain);
        } else if (line.startsWith("宫殿(")) {
            palaces = afterColon(line).split("|").map(parsePalaceId);
        } else if (line.startsWith("书行动(")) {
            bookActions = afterColon(line).split("|").map((s) => {
                const k = s.trim();
                const id = BOOK_ACTION_BY_TEXT[k];
                if (id === undefined) throw new Error(`未知书行动：${k}`);
                return id;
            });
        } else if (/^第[1-6]轮:/.test(line)) {
            const idx = Number(line[1]) - 1;
            roundScoreTexts[idx] = afterColon(line);
        } else if (line.startsWith("终局计分:")) {
            const k = afterColon(line);
            finalRoundScore = FINAL_ROUND_SCORE_BY_TEXT[k] ?? null;
            if (finalRoundScore === null) throw new Error(`未知终局计分：${k}`);
        } else if (/^(fire_water|earth_air|fire|water|earth|air):/.test(line)) {
            const idx = line.indexOf(":");
            const slot = line.slice(0, idx).trim();
            const rest = line.slice(idx + 1);
            innovBySlot[slot] = rest.split(",").map(lookupInnovation);
        } else if (/^(银行|法律|工程|医学)档[1-3]/.test(line)) {
            const disc = discMap[line.slice(0, 2)];
            // 引擎 row 0 = 3级0书（BGA 档3），row 1 = 2级1书（BGA 档2），row 2 = 1级2书（BGA 档1）
            const tier = 3 - Number(line[3]);
            const desc = afterColon(line);
            const cid = COMPETENCY_BY_TEXT[desc];
            if (cid === undefined) throw new Error(`未知能力板块：${desc}`);
            compGrid[disc][tier] = cid;
        } else if (line.startsWith("奖励板块(")) {
            bonusTiles = afterColon(line).split("|").map(parseBonusClass);
        }
    }

    if (factions.length !== 5 || plannings.length !== 6 || palaces.length !== 5 || bonusTiles.length !== 7) {
        throw new Error(`轮抽池数量异常：f=${factions.length}, p=${plannings.length}, pal=${palaces.length}, b=${bonusTiles.length}`);
    }
    if (bookActions.length !== 3) throw new Error(`书行动数量异常：${bookActions.length}`);

    const roundScores: RoundScoreId[] = [];
    for (let i = 0; i < 5; i++) {
        const id = ROUND_SCORE_BY_TEXT[roundScoreTexts[i]];
        if (id === undefined) throw new Error(`未知第${i + 1}轮计分：${roundScoreTexts[i]}`);
        roundScores.push(id);
    }
    const r6Left = roundScoreTexts[5].split(" / ")[0].trim();
    const r6Candidates = ROUND6_ACTION_BY_LEFT_TEXT[r6Left];
    if (!r6Candidates) throw new Error(`未知第6轮计分：${roundScoreTexts[5]}`);
    const r6Id = r6Candidates.find((c) => !roundScores.includes(c)) ?? r6Candidates[0];
    roundScores.push(r6Id);

    // 引擎 layInnovations(4 人局) 顺序：
    // [0] banking+law (fire_water), [1] eng+med (earth_air), [2..3] fire, [4..5] water, [6..7] earth, [8..9] air
    const innovations: InnovationId[] = [
        ...(innovBySlot["fire_water"] ?? []),
        ...(innovBySlot["earth_air"] ?? []),
        ...(innovBySlot["fire"] ?? []),
        ...(innovBySlot["water"] ?? []),
        ...(innovBySlot["earth"] ?? []),
        ...(innovBySlot["air"] ?? []),
    ];
    if (innovations.length !== 10) throw new Error(`创新板块数量异常：${innovations.length}`);

    const competencies: CompetencyId[] = DISCIPLINES.flatMap((d) => compGrid[d]);
    if (competencies.length !== 12 || competencies.some((c) => c === undefined)) {
        throw new Error("能力板块数量异常");
    }
    if (finalRoundScore === null) throw new Error("缺少终局计分");

    return {
        tableId, ranks, startingPlayerName, factions, plannings, palaces,
        bookActions, roundScores, finalRoundScore, innovations, competencies, bonusTiles, body,
    };
}

export interface InitializedGame {
    state: GameState;
    /** 玩家名 → 座位号 */
    seatByName: Map<string, Seat>;
    /** 座位号 → 最终得分（来自日志头部） */
    expectedScores: number[];
    /** 座位号 → 玩家名 */
    names: string[];
}

export function extractSeatingOrder(header: BgaLogHeader): string[] {
    const names = header.ranks.map((r) => r.name).sort((a, b) => b.length - a.length);
    const picked: string[] = [];
    for (const rawLine of header.body.split("\n")) {
        const line = rawLine.trim();
        if (!line.includes("选取")) continue;
        const who = names.find((n) => line.startsWith(n + "选取"));
        if (who && !picked.includes(who)) {
            picked.push(who);
            if (picked.length === 4) break;
        }
    }
    if (picked.length !== 4) {
        throw new Error(`无法从前 4 次轮抽推断座位顺序，仅找到：${picked.join(", ")}`);
    }
    // 逆蛇顺序：第 1 个拿的人是最后顺位（seat 3），第 4 个拿的人是起始玩家（seat 0）
    return [...picked].reverse();
}

export function initStateFromHeader(header: BgaLogHeader): InitializedGame {
    const seatedNames = extractSeatingOrder(header);
    const rankByName = new Map(header.ranks.map((r) => [r.name, r]));

    const seatByName = new Map<string, Seat>();
    const expectedScores: number[] = [];
    const names: string[] = [];
    seatedNames.forEach((name, s) => {
        const r = rankByName.get(name);
        if (!r) throw new Error(`座位玩家 ${name} 不在排名列表里`);
        seatByName.set(name, s);
        expectedScores.push(r.finalScore);
        names.push(name);
    });

    const options: SetupOptions = {
        playerCount: 4,
        mapId: "aoi-base",
        setupMode: { kind: "draft", order: "reverseSnake" },
        enhanced: true,
        diyBalance: false,
        diyTiles: false,
        expansion: false,
    };

    const draft = {
        planning: [...header.plannings],
        faction: [...header.factions],
        bonusTile: [...header.bonusTiles],
        palaceTile: [...header.palaces],
        picks: Array.from({ length: 4 }, () => ({
            planning: null, faction: null, bonusTile: null, palaceTile: null,
        })),
    };

    const turnOrder: Seat[] = [0, 1, 2, 3];
    // reverseSnake 第一个行动的是最后一个座位（seat 3）
    const firstSeat = 3;
    const firstPending = {
        id: `draft-0-${firstSeat}`,
        seat: firstSeat,
        kind: "draftPick" as const,
        options: [
            ...draft.planning.map((id) => ({ category: "planning" as const, id })),
            ...draft.faction.map((id) => ({ category: "faction" as const, id })),
            ...draft.bonusTile.map((id) => ({ category: "bonusTile" as const, id })),
            ...draft.palaceTile.map((id) => ({ category: "palaceTile" as const, id })),
        ],
    };

    const state: GameState = {
        contractVersion: CONTRACT_VERSION,
        version: 0,
        options,
        rng: 0,
        round: 0,
        phase: "setup",
        turnOrder,
        nextTurnOrder: [],
        turn: null,
        pending: [firstPending],
        hexes: initialHexes(parseMap(MAPS["aoi-base"])),
        bridges: [],
        cities: [],
        players: [],
        board: {
            setupSets: [],
            draft,
            powerActionsUsed: [],
            bookActions: [...header.bookActions],
            bookActionsUsed: [],
            scholarSpaces: startingScholarSpaces(false),
            level12: { banking: null, law: null, engineering: null, medicine: null },
            roundScores: [...header.roundScores],
            finalRoundScore: header.finalRoundScore,
            bonusTiles: [],
            innovationDisplay: layInnovations(header.innovations, 4),
            competencyGrid: layCompetencies(header.competencies),
            competenciesLeft: Object.fromEntries(header.competencies.map((id) => [id, COMPETENCY_COPIES])) as Partial<Record<CompetencyId, number>>,
            competenciesOut: [],
            palaceTilesAvailable: [],
            cityTilesLeft: Object.fromEntries(CITY_TILE_IDS.map((id) => [id, CITY_TILE_COPIES])) as Partial<Record<CityTileId, number>>,
            neutral: null,
        },
        finalScores: null,
    };

    return { state, seatByName, expectedScores, names };
}
