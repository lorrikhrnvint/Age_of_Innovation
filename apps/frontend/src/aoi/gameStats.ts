// 终局数据统计与每轮 pass 后分数曲线：完全从终局局面（state）与完整日志（log）纯函数算出，不改引擎、不改后端。
// 统计项参考 Board Game Arena (BGA)《大创造时代》对局结束后的玩家统计表：
//  1. 分数来源拆解（初始分、回合计分、回合奖励、城市、能力、宫殿、创新、轨、收入、书本/特殊、派系、吸能扣分、终局计分、合计）
//  2. 吸能与能量（吸能获能、接受/拒绝次数、吸能扣分、爆能次数、能量行动次数）
//  3. 建造与扩张（各类建筑建造/升级、终局建筑总数与最大区域、改造铲数、建桥数、城市数、航行/改造轨等级）
//  4. 学科与板块（学科总等级与四门明细、派学者次数、能力/创新板块数、书本行动次数）
//  5. 行动节奏（主行动次数、各轮 pass 顺位）
// 分数曲线按「开局 → 第 1 轮 → 第 2 轮 → 第 3 轮 → 第 4 轮 → 第 5 轮 → 第 6 轮 → 终局」记录每位玩家各轮全部 pass 结算后的累计分数。
import {
    DISCIPLINES, LAST_ROUND, PLANNING_DISPLAYS, STARTING_VP,
    factionDef, innovationDef, largestArea, structuresOn, terrainDistance,
    type BookActionId, type BuildingType, type CityTileId, type CompetencyId, type FinalScore, type GameState, type InnovationId, type PowerActionId, type Seat, type Terrain,
} from "@aoi/engine/aoi";
import type { LogEntry } from "./GameLog.tsx";
import { CITY_TILE_LABEL, SECOND_FINAL_LABEL, bookActionLabel, competencyLabel, innovationLabel } from "./labels.ts";

/** 统计表的一行 */
export interface StatRow {
    id: string;
    label: string;
    /** 鼠标悬停说明 */
    hint?: string;
    /** 每个座位的展示内容，顺序与 GameStats.seats 一致 */
    cells: { text: string; num?: number; sub?: string }[];
    /** 数值高者高亮（"max"）、或低者高亮（"min"，例如吸能扣分少、平均 pass 顺位靠前）、或不高亮 */
    highlight?: "max" | "min";
    /** 合计/强调行 */
    emphasis?: boolean;
    /** 负向指标（如吸能扣分、时间旅行扣分） */
    negative?: boolean;
    /** 子明细行（视觉缩进，归属于上一行汇总指标） */
    indent?: boolean;
}

/** 统计表的一个分组 */
export interface StatSection {
    id: string;
    title: string;
    rows: StatRow[];
}

/** 分数曲线里的一条线（对应一位玩家） */
export interface CurveSeries {
    seat: Seat;
    /** 深色底图上清晰可见的折线色 */
    color: string;
    /** 与 points 一一对应的累计分数 */
    scores: number[];
    /** 相对上一个节点的得分增量（开局节点为 null） */
    deltas: (number | null)[];
}

/** 建筑曲线可选的维度：全部建筑、5 种常规建筑、以及中立塔/纪念碑 */
export type BuildingCurveKind = "all" | BuildingType | "other";

export interface BuildingCurveGroup {
    kind: BuildingCurveKind;
    label: string;
    series: CurveSeries[];
}

export interface GameStats {
    /** 是否有完整日志（预览页等无日志场景为 false） */
    hasLog: boolean;
    /** 玩家座位顺序（按终局名次从高到低） */
    seats: Seat[];
    /** 数值统计分组 */
    sections: StatSection[];
    /** 分数曲线横轴节点 */
    curvePoints: string[];
    /** 分数曲线各玩家折线 */
    curveSeries: CurveSeries[];
    /** 建筑数量曲线横轴节点（开局、第 1~6 轮） */
    buildingPoints: string[];
    /** 建筑数量曲线（全部建筑 + 每种建筑各自一条按轮曲线） */
    buildingCurves: BuildingCurveGroup[];
    /** 每轮思考时间曲线横轴节点（开局、第 1~6 轮） */
    thinkingPoints: string[];
    /** 每轮思考时间曲线（单位：秒；日志不含时间戳时为 null） */
    thinkingSeries: CurveSeries[] | null;
}

/** 秒数格式化为易读中文时长（如 "42秒"、"3分05秒"、"1小时12分"） */
export function formatDurationSec(totalSec: number): string {
    const s = Math.max(0, Math.round(totalSec));
    if (s < 60) return `${s}秒`;
    const hours = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const remSec = s % 60;
    if (hours > 0) return mins > 0 ? `${hours}小时${mins}分` : `${hours}小时`;
    return remSec > 0 ? `${mins}分${String(remSec).padStart(2, "0")}秒` : `${mins}分`;
}

/** 带正负号的思考时间差值（如 "+32秒"、"-1分05秒"、"0秒"） */
export function formatDurationDelta(deltaSec: number): string {
    const s = Math.round(deltaSec);
    if (s === 0) return "0秒";
    return `${s > 0 ? "+" : "-"}${formatDurationSec(Math.abs(s))}`;
}

/** 坐标轴刻度用的紧凑时长（如 "0s"、"30s"、"2m"、"1.5h"） */
export function formatDurationTick(sec: number): string {
    const s = Math.max(0, Math.round(sec));
    if (s === 0) return "0";
    if (s < 60) return `${s}s`;
    if (s < 3600) {
        const m = s / 60;
        return Number.isInteger(m) ? `${m}m` : `${m.toFixed(1)}m`;
    }
    const h = s / 3600;
    return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
}

/** 在深色弹窗底色上清晰可见、且与 7 种家园地形对应的折线色 */
export const CURVE_TERRAIN_COLOR: Record<Terrain, string> = {
    desert: "#F4D05E",
    plains: "#D49B63",
    swamp: "#9E96B8",
    lake: "#5CB8F5",
    forest: "#5CD679",
    mountain: "#D2D7DC",
    wasteland: "#F06B5E",
};

const FINAL_REASONS = new Set(["finalArea", "finalSecondArea", "finalScience", "finalResources", "finalChrono"]);

const MAIN_MOVE_TYPES = new Set([
    "terraformAndBuild", "upgrade", "advanceTrack", "sendScholar",
    "developInnovation", "powerAction", "bookAction", "specialAction",
    "placeAnnex", "toolBridge", "pass", "shipMoveStart",
]);

const POWER_ACTIONS_ORDER: readonly { id: PowerActionId; label: string; ships?: true; rebuild?: true }[] = [
    { id: "bridge", label: "建桥" },
    { id: "scholar", label: "1 学者" },
    { id: "tools2", label: "2 工具" },
    { id: "coins7", label: "7 金币" },
    { id: "spade1", label: "1 铲改造" },
    { id: "spade2", label: "2 铲改造" },
    { id: "bridge4", label: "4 能建桥", ships: true },
    { id: "ship4", label: "4 能拿船", ships: true },
    { id: "shipMove4", label: "4 能移船", ships: true },
    { id: "rebuildBridge4", label: "4 能陆桥", rebuild: true },
    { id: "rebuildSailing6", label: "6 能航行 +1", rebuild: true },
    { id: "rebuildCompetency6", label: "6 能退学者拿能力板", rebuild: true },
];

const BOOK_ACTION_SHORT: Record<BookActionId, string> = {
    power5: "5 能量",
    levels2: "学科 +2",
    coins6: "6 金币",
    freeGuild: "免费升行会",
    guildVp: "行会得分",
    spade3: "3 铲改造",
    scholar1: "1 学者",
    workshopVp: "工坊得分",
    freeWorkshop: "免费建工坊",
    shipMove2: "船各走 2 步",
    tradeMarkVp: "贸易标记得分",
    shipPlusAnnex: "1 船 1 附楼",
    rebuildScholarVp: "学者得分",
    rebuildFreeWorkshop: "免费建工坊（可补铲）",
    rebuildTrackVp: "航海改造得分",
    rebuildBridgeSpade: "桥 + 铲",
    rebuildTravelPower: "时间旅行 + 4 能量",
    rebuildCoinAnnex: "1 金币 1 侧楼",
    rebuildCityCopy: "城市片分数 -2",
    rebuildToolThree: "1 工具 + 3 学科",
    rebuildSailingSpade: "航行 +1 + 铲",
};

function bookActionShort(id: BookActionId, options: GameState["options"]): string {
    if (options.diyTiles === true) {
        if (id === "coins6") return "7 金币";
        if (id === "guildVp") return "行会得分（+1）";
    }
    return BOOK_ACTION_SHORT[id] ?? bookActionLabel(id, options);
}

interface PerSeatAcc {
    startVp: number;
    vpRoundScore: number;
    vpBonusTile: number;
    vpCity: number;
    vpCompetency: number;
    vpPalace: number;
    vpInnovation: number;
    vpTrack: number;
    vpIncome: number;
    vpBookSpecial: number;
    vpFaction: number;
    vpTrade: number;
    vpLeech: number; // 负数或 0
    vpOther: number;

    vpByCity: Partial<Record<CityTileId, number>>;
    countByCity: Partial<Record<CityTileId, number>>;
    vpByCompetency: Partial<Record<CompetencyId, number>>;
    vpByInnovation: Partial<Record<InnovationId, number>>;

    leechPower: number;
    leechFreeCount: number;
    leechPaidCount: number;
    leechDeclinedCount: number;
    sacrifices: number;
    powerActions: number;
    powerActionsById: Partial<Record<PowerActionId, number>>;

    builtCount: Record<BuildingType, number>;
    neutralBuilt: number;
    annexPlaced: number;
    spades: number;
    bridges: number;
    citiesFounded: number;

    scholarsSent: number;
    bookActions: number;
    bookActionsById: Partial<Record<BookActionId, number>>;
    mainActions: number;
    passOrder: (number | null)[]; // 下标 0..5 对应第 1..6 轮（1 开始）
    thinkTotalSec: number;
    thinkByRound: number[]; // 下标 0 = 开局，1..6 = 第 1..6 轮（单位：秒）
    thinkTurns: number;
    maxTurnThinkSec: number;
    maxTurnThinkRound: number;
}

function emptyAcc(startVp: number): PerSeatAcc {
    return {
        startVp,
        vpRoundScore: 0,
        vpBonusTile: 0,
        vpCity: 0,
        vpCompetency: 0,
        vpPalace: 0,
        vpInnovation: 0,
        vpTrack: 0,
        vpIncome: 0,
        vpBookSpecial: 0,
        vpFaction: 0,
        vpTrade: 0,
        vpLeech: 0,
        vpOther: 0,

        vpByCity: {},
        countByCity: {},
        vpByCompetency: {},
        vpByInnovation: {},

        leechPower: 0,
        leechFreeCount: 0,
        leechPaidCount: 0,
        leechDeclinedCount: 0,
        sacrifices: 0,
        powerActions: 0,
        powerActionsById: {},

        builtCount: { workshop: 0, guild: 0, school: 0, university: 0, palace: 0, shipyard: 0 },
        neutralBuilt: 0,
        annexPlaced: 0,
        spades: 0,
        bridges: 0,
        citiesFounded: 0,

        scholarsSent: 0,
        bookActions: 0,
        bookActionsById: {},
        mainActions: 0,
        passOrder: Array.from({ length: LAST_ROUND }, () => null),
        thinkTotalSec: 0,
        thinkByRound: Array.from({ length: LAST_ROUND + 1 }, () => 0),
        thinkTurns: 0,
        maxTurnThinkSec: 0,
        maxTurnThinkRound: 0,
    };
}

/** 玩家开局初始分（20 分 + 规划板/派系开局分） */
function startVpOf(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    if (p === undefined) return STARTING_VP;
    const planVp = PLANNING_DISPLAYS[p.planning]?.start.vp ?? 0;
    const facVp = factionDef(p.faction, state.options)?.start.vp ?? 0;
    return STARTING_VP + planVp + facVp;
}

/** 把一条 resources 事件的 vp 归类到对应分数来源 */
function addVpByReason(acc: PerSeatAcc, reason: string, vp: number) {
    switch (reason) {
        case "roundScore":
        case "finalRoundScore":
            acc.vpRoundScore += vp;
            break;
        case "pass":
        case "bonusTileAction":
            acc.vpBonusTile += vp;
            break;
        case "cityTile":
            acc.vpCity += vp;
            break;
        case "competencyBonus":
        case "competencyAction":
        case "competencyPass":
        case "competencyCity":
            acc.vpCompetency += vp;
            break;
        case "palaceBonus":
        case "palaceAction":
        case "palacePass":
        case "palaceLevels":
        case "flight":
            acc.vpPalace += vp;
            break;
        case "innovationBonus":
        case "innovationPass":
        case "innovationCity":
            acc.vpInnovation += vp;
            break;
        case "trackReward":
            acc.vpTrack += vp;
            break;
        case "income":
        case "scienceIncome":
        case "scienceBonus":
        case "futuristIncome":
            acc.vpIncome += vp;
            break;
        case "bookAction":
        case "specialAction":
            acc.vpBookSpecial += vp;
            break;
        case "faction":
        case "tunnel":
        case "futuristProfit":
            acc.vpFaction += vp;
            break;
        default:
            acc.vpOther += vp;
            break;
    }
}

/** 终局版图上某位玩家各类建筑的数量（含中立建筑、改造家同格第二座） */
function finalBuildingCounts(state: GameState, seat: Seat): Record<BuildingCurveKind, number> {
    const counts: Record<BuildingCurveKind, number> = {
        all: 0, workshop: 0, guild: 0, school: 0, university: 0, palace: 0, shipyard: 0, other: 0,
    };
    for (const h of Object.values(state.hexes)) {
        for (const s of structuresOn(h)) {
            if (s.owner !== seat) continue;
            counts.all++;
            if (s.type === "tower" || s.type === "monument") counts.other++;
            else counts[s.type]++;
        }
    }
    return counts;
}

function finalBuildingCount(state: GameState, seat: Seat): number {
    return finalBuildingCounts(state, seat).all;
}

const BUILDING_CURVE_KINDS: readonly { kind: BuildingCurveKind; label: string }[] = [
    { kind: "all", label: "全部建筑" },
    { kind: "workshop", label: "工坊" },
    { kind: "guild", label: "行会" },
    { kind: "school", label: "学校" },
    { kind: "university", label: "大学" },
    { kind: "palace", label: "宫殿" },
    { kind: "shipyard", label: "船厂" },
    { kind: "other", label: "塔 / 纪念碑" },
];

function emptyBuildingCounts(): Record<BuildingCurveKind, number> {
    return { all: 0, workshop: 0, guild: 0, school: 0, university: 0, palace: 0, shipyard: 0, other: 0 };
}

/** 根据终局状态和完整日志算出 BGA 风格统计表与每轮 pass 后分数曲线 */
export function computeGameStats(
    state: GameState,
    orderedScores: readonly FinalScore[],
    log: readonly LogEntry[] = [],
): GameStats {
    const seats = orderedScores.map((s) => s.seat);
    const scoreBySeat = new Map(orderedScores.map((s) => [s.seat, s]));
    const hasLog = log.length > 0;

    const accBySeat = new Map<Seat, PerSeatAcc>();
    const liveVp = new Map<Seat, number>();
    const liveBuildings = new Map<Seat, Record<BuildingCurveKind, number>>();
    const liveCompetencies = new Map<Seat, Set<CompetencyId>>();
    const liveInnovations = new Map<Seat, Set<InnovationId>>();
    const liveCityCount = new Map<Seat, number>();
    for (const seat of seats) {
        const start = startVpOf(state, seat);
        accBySeat.set(seat, emptyAcc(start));
        liveVp.set(seat, start);
        liveBuildings.set(seat, emptyBuildingCounts());
        liveCompetencies.set(seat, new Set());
        liveInnovations.set(seat, new Set());
        liveCityCount.set(seat, 0);
    }

    // 记录局内出现过的具体板块顺序（按首次获取顺序），用于分数拆解明细行
    const seenCities: CityTileId[] = [];
    const seenCompetencies: CompetencyId[] = [];
    const seenInnovations: InnovationId[] = [];
    const noteSeen = <T,>(list: T[], id: T) => { if (!list.includes(id)) list.push(id); };
    const universityIncomeVp = innovationDef("university", state.options).income?.vp ?? 0;

    // 分数曲线：下标 0 = 开局，1..6 = 第 1..6 轮全部 pass 后（终局计分前），7 = 终局总分
    const snapshots = new Map<Seat, (number | null)[]>();
    // 每种建筑数量曲线：下标 0 = 开局摆放完（进入第 1 轮前），1..6 = 第 1..6 轮结束时的版图数量
    const bldSnapshots = new Map<Seat, (Record<BuildingCurveKind, number> | null)[]>();
    for (const seat of seats) {
        const arr: (number | null)[] = Array.from({ length: LAST_ROUND + 2 }, () => null);
        arr[0] = accBySeat.get(seat)!.startVp;
        snapshots.set(seat, arr);
        bldSnapshots.set(seat, Array.from({ length: LAST_ROUND + 1 }, () => null));
    }

    let currentRound = 0;
    const passedCountInRound = Array.from({ length: LAST_ROUND + 1 }, () => 0);

    // 思考时间统计：按连续日志时间戳差值归因到当前行动座位与轮次（自动吸能记 0 秒）
    let prevAtMs: number | null = null;
    let hasThinkTime = false;
    let openTurnSeat: Seat | null = null;
    let openTurnRound = 0;
    let openTurnSec = 0;
    const flushTurnThink = () => {
        if (openTurnSeat === null) return;
        const a = accBySeat.get(openTurnSeat);
        if (a !== undefined) {
            a.thinkTurns += 1;
            if (openTurnSec > a.maxTurnThinkSec) {
                a.maxTurnThinkSec = openTurnSec;
                a.maxTurnThinkRound = openTurnRound;
            }
        }
        openTurnSeat = null;
        openTurnSec = 0;
    };

    for (const entry of log) {
        const actorAcc = accBySeat.get(entry.seat);
        const m = entry.move;
        const curAtMs = entry.at ? Date.parse(entry.at) : Number.NaN;
        if (!Number.isNaN(curAtMs)) {
            if (prevAtMs !== null) {
                hasThinkTime = true;
                const deltaSec = entry.auto === true ? 0 : Math.max(0, (curAtMs - prevAtMs) / 1000);
                if (actorAcc !== undefined && entry.auto !== true) {
                    const roundIdx = Math.max(0, Math.min(LAST_ROUND, currentRound));
                    actorAcc.thinkTotalSec += deltaSec;
                    actorAcc.thinkByRound[roundIdx] += deltaSec;
                    if (openTurnSeat !== entry.seat || openTurnRound !== roundIdx) {
                        flushTurnThink();
                        openTurnSeat = entry.seat;
                        openTurnRound = roundIdx;
                        openTurnSec = deltaSec;
                    } else {
                        openTurnSec += deltaSec;
                    }
                    if (m.t === "endTurn" || m.t === "pass") flushTurnThink();
                }
            }
            prevAtMs = curAtMs;
        }
        if (actorAcc !== undefined) {
            if (m.t === "sacrificePower") actorAcc.sacrifices += m.times;
            if (m.t === "powerAction") {
                actorAcc.powerActions += 1;
                actorAcc.powerActionsById[m.id] = (actorAcc.powerActionsById[m.id] ?? 0) + 1;
            }
            if (m.t === "bookAction") {
                actorAcc.bookActions += 1;
                actorAcc.bookActionsById[m.id] = (actorAcc.bookActionsById[m.id] ?? 0) + 1;
            }
            if (currentRound >= 1 && MAIN_MOVE_TYPES.has(m.t)) actorAcc.mainActions += 1;
            if (currentRound >= 1 && (m.t === "factionAction" || m.t === "palaceAction")) actorAcc.mainActions += 1;
            if (currentRound >= 1 && m.t === "shipExchange" && m.option === 4) actorAcc.mainActions += 1;
        }

        // 本步里拿到的城市/能力/创新板块，用于把同一步的得分归到具体板块上
        let stepCityTile: CityTileId | null = null;
        let stepCompTile: CompetencyId | null = null;
        let stepInnovTile: InnovationId | null = null;
        const stepHasScholarSent = entry.events.some((ev) => ev.type === "scholarSent");
        const stepHasShipTraded = entry.events.some((ev) => ev.type === "shipTraded");
        const stepHasColonise = entry.events.some((ev) => ev.type === "shipReturned" && ev.forBuild === true);

        for (const e of entry.events) {
            switch (e.type) {
                case "tileTaken":
                    if (e.kind === "city") {
                        const tile = e.tile as CityTileId;
                        stepCityTile = tile;
                        noteSeen(seenCities, tile);
                        liveCityCount.set(e.seat, (liveCityCount.get(e.seat) ?? 0) + 1);
                        const acc = accBySeat.get(e.seat);
                        if (acc !== undefined) acc.countByCity[tile] = (acc.countByCity[tile] ?? 0) + 1;
                    } else if (e.kind === "competency") {
                        const tile = e.tile as CompetencyId;
                        stepCompTile = tile;
                        noteSeen(seenCompetencies, tile);
                        liveCompetencies.get(e.seat)?.add(tile);
                    } else if (e.kind === "innovation") {
                        const tile = e.tile as InnovationId;
                        stepInnovTile = tile;
                        noteSeen(seenInnovations, tile);
                        liveInnovations.get(e.seat)?.add(tile);
                    }
                    break;
                case "phase":
                    if (e.phase === "income") {
                        currentRound = e.round;
                        if (e.round === 1) {
                            for (const seat of seats) {
                                const b = bldSnapshots.get(seat)!;
                                if (b[0] === null) b[0] = { ...liveBuildings.get(seat)! };
                            }
                        }
                    } else if (e.phase === "scienceBonus" && e.round >= 1 && e.round < LAST_ROUND) {
                        for (const seat of seats) {
                            snapshots.get(seat)![e.round] = liveVp.get(seat)!;
                            bldSnapshots.get(seat)![e.round] = { ...liveBuildings.get(seat)! };
                        }
                    } else if (e.phase === "ended") {
                        for (const seat of seats) {
                            const snaps = snapshots.get(seat)!;
                            if (snaps[LAST_ROUND] === null) snaps[LAST_ROUND] = liveVp.get(seat)!;
                            const b = bldSnapshots.get(seat)!;
                            if (b[LAST_ROUND] === null) b[LAST_ROUND] = { ...liveBuildings.get(seat)! };
                        }
                    }
                    break;
                case "resources": {
                    const vp = e.delta.vp ?? 0;
                    if (vp !== 0 && !FINAL_REASONS.has(e.reason)) {
                        const acc = accBySeat.get(e.seat);
                        if (acc !== undefined) {
                            if (e.reason === "cityTile") {
                                acc.vpCity += vp;
                                const tile = stepCityTile ?? (m.t === "decide" && m.choice.kind === "cityTile" ? m.choice.tile : null);
                                if (tile !== null) acc.vpByCity[tile] = (acc.vpByCity[tile] ?? 0) + vp;
                            } else if (e.reason === "competencyBonus") {
                                acc.vpCompetency += vp;
                                const tile = stepCompTile ?? (m.t === "decide" && m.choice.kind === "competency" ? m.choice.tile : null);
                                if (tile !== null) acc.vpByCompetency[tile] = (acc.vpByCompetency[tile] ?? 0) + vp;
                            } else if (e.reason === "competency") {
                                acc.vpCompetency += vp;
                                const tile: CompetencyId | null = stepHasShipTraded ? "shipTradeScore" : stepHasColonise ? "shipColonise" : null;
                                if (tile !== null) {
                                    noteSeen(seenCompetencies, tile);
                                    acc.vpByCompetency[tile] = (acc.vpByCompetency[tile] ?? 0) + vp;
                                }
                            } else if (e.reason === "competencyAction") {
                                acc.vpCompetency += vp;
                                const tile: CompetencyId = stepHasScholarSent ? "scholarVp" : stepHasColonise ? "shipColonise" : "borderWorkshopVp";
                                noteSeen(seenCompetencies, tile);
                                acc.vpByCompetency[tile] = (acc.vpByCompetency[tile] ?? 0) + vp;
                            } else if (e.reason === "competencyCity") {
                                acc.vpCompetency += vp;
                                noteSeen(seenCompetencies, "cityVpBook");
                                acc.vpByCompetency.cityVpBook = (acc.vpByCompetency.cityVpBook ?? 0) + vp;
                            } else if (e.reason === "competencyPass") {
                                acc.vpCompetency += vp;
                                const owned = liveCompetencies.get(e.seat);
                                const isPostPassScience = m.t === "decide" && (m.choice.kind === "scienceLevels" || m.choice.kind === "scienceKey");
                                const passTiles = (["passCityVp", "passLowestScience", "shipPassBig", "shipPassTrade"] as CompetencyId[])
                                    .filter((t) => owned?.has(t));
                                if (isPostPassScience) {
                                    noteSeen(seenCompetencies, "passLowestScience");
                                    acc.vpByCompetency.passLowestScience = (acc.vpByCompetency.passLowestScience ?? 0) + vp;
                                } else if (passTiles.length === 1) {
                                    const only = passTiles[0];
                                    noteSeen(seenCompetencies, only);
                                    acc.vpByCompetency[only] = (acc.vpByCompetency[only] ?? 0) + vp;
                                } else if (owned?.has("passCityVp") && owned?.has("passLowestScience") && passTiles.length === 2) {
                                    // 同时拥有「城市得分」与「最低学科」：先按当前城市板块数 × 2 拆分
                                    const cityPart = Math.min(vp, 2 * (liveCityCount.get(e.seat) ?? 0));
                                    const sciPart = vp - cityPart;
                                    if (cityPart > 0) {
                                        noteSeen(seenCompetencies, "passCityVp");
                                        acc.vpByCompetency.passCityVp = (acc.vpByCompetency.passCityVp ?? 0) + cityPart;
                                    }
                                    if (sciPart > 0) {
                                        noteSeen(seenCompetencies, "passLowestScience");
                                        acc.vpByCompetency.passLowestScience = (acc.vpByCompetency.passLowestScience ?? 0) + sciPart;
                                    }
                                }
                            } else if (e.reason === "innovationBonus") {
                                acc.vpInnovation += vp;
                                const tile = stepInnovTile ?? (m.t === "developInnovation" ? m.tile : null);
                                if (tile !== null) acc.vpByInnovation[tile] = (acc.vpByInnovation[tile] ?? 0) + vp;
                            } else if (e.reason === "innovationPass") {
                                acc.vpInnovation += vp;
                                noteSeen(seenInnovations, "tradingRoutes");
                                acc.vpByInnovation.tradingRoutes = (acc.vpByInnovation.tradingRoutes ?? 0) + vp;
                            } else if (e.reason === "innovationCity") {
                                acc.vpInnovation += vp;
                                noteSeen(seenInnovations, "ponteVecchio");
                                acc.vpByInnovation.ponteVecchio = (acc.vpByInnovation.ponteVecchio ?? 0) + vp;
                            } else if (e.reason === "specialAction" && m.t === "specialAction") {
                                if (m.source.startsWith("competency:")) {
                                    const tile = m.source.slice("competency:".length) as CompetencyId;
                                    acc.vpCompetency += vp;
                                    noteSeen(seenCompetencies, tile);
                                    acc.vpByCompetency[tile] = (acc.vpByCompetency[tile] ?? 0) + vp;
                                } else if (m.source.startsWith("innovation:")) {
                                    const tile = m.source.slice("innovation:".length) as InnovationId;
                                    acc.vpInnovation += vp;
                                    noteSeen(seenInnovations, tile);
                                    acc.vpByInnovation[tile] = (acc.vpByInnovation[tile] ?? 0) + vp;
                                } else if (m.source.startsWith("palace:")) {
                                    acc.vpPalace += vp;
                                } else if (m.source.startsWith("bonus:")) {
                                    acc.vpBonusTile += vp;
                                } else {
                                    acc.vpBookSpecial += vp;
                                }
                            } else if (e.reason === "income") {
                                // 收入分拆分：能力板块「分和金币」（+3 分）、创新板块「大学」（+1/+2 分）归入各自板块，其余留给学科 9 级/派系收入
                                let rem = vp;
                                const comps = liveCompetencies.get(e.seat);
                                if (comps?.has("incomeVpCoins") && rem > 0) {
                                    const part = Math.min(rem, 3);
                                    acc.vpCompetency += part;
                                    acc.vpByCompetency.incomeVpCoins = (acc.vpByCompetency.incomeVpCoins ?? 0) + part;
                                    rem -= part;
                                }
                                const innovs = liveInnovations.get(e.seat);
                                if (innovs?.has("university") && universityIncomeVp > 0 && rem > 0) {
                                    const part = Math.min(rem, universityIncomeVp);
                                    acc.vpInnovation += part;
                                    acc.vpByInnovation.university = (acc.vpByInnovation.university ?? 0) + part;
                                    rem -= part;
                                }
                                if (rem !== 0) acc.vpIncome += rem;
                            } else {
                                addVpByReason(acc, e.reason, vp);
                            }
                        }
                        liveVp.set(e.seat, (liveVp.get(e.seat) ?? 0) + vp);
                    }
                    break;
                }
                case "leech": {
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) {
                        if (e.accepted) {
                            acc.leechPower += e.power;
                            if (e.vpCost > 0) {
                                acc.leechPaidCount += 1;
                                acc.vpLeech -= e.vpCost;
                                liveVp.set(e.seat, (liveVp.get(e.seat) ?? 0) - e.vpCost);
                            } else {
                                acc.leechFreeCount += 1;
                            }
                        } else {
                            acc.leechDeclinedCount += 1;
                        }
                    }
                    break;
                }
                case "built": {
                    const live = liveBuildings.get(e.seat);
                    if (live !== undefined) {
                        live.all += 1;
                        if (e.structure === "tower" || e.structure === "monument") live.other += 1;
                        else live[e.structure] += 1;
                    }
                    // 开局放初始建筑不算建造次数（只计正式对局轮次）
                    if (currentRound >= 1) {
                        const acc = accBySeat.get(e.seat);
                        if (acc !== undefined) {
                            if (e.structure === "tower" || e.structure === "monument") acc.neutralBuilt += 1;
                            else acc.builtCount[e.structure] += 1;
                        }
                    }
                    break;
                }
                case "upgraded": {
                    const live = liveBuildings.get(e.seat);
                    if (live !== undefined) {
                        live[e.from] = Math.max(0, live[e.from] - 1);
                        live[e.to] += 1;
                    }
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) acc.builtCount[e.to] += 1;
                    break;
                }
                case "downgraded": {
                    const live = liveBuildings.get(e.seat);
                    if (live !== undefined) {
                        live[e.from] = Math.max(0, live[e.from] - 1);
                        live[e.to] += 1;
                    }
                    break;
                }
                case "terraformed": {
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) acc.spades += terrainDistance(e.from, e.to);
                    break;
                }
                case "bridgeBuilt": {
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) acc.bridges += 1;
                    break;
                }
                case "annexPlaced": {
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) acc.annexPlaced += 1;
                    break;
                }
                case "cityFounded": {
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) acc.citiesFounded += 1;
                    break;
                }
                case "scholarSent": {
                    const acc = accBySeat.get(e.seat);
                    if (acc !== undefined) acc.scholarsSent += 1;
                    break;
                }
                case "passed": {
                    if (currentRound >= 1 && currentRound <= LAST_ROUND) {
                        passedCountInRound[currentRound] += 1;
                        const acc = accBySeat.get(e.seat);
                        if (acc !== undefined) acc.passOrder[currentRound - 1] = passedCountInRound[currentRound];
                    }
                    break;
                }
                case "tradeBonus": {
                    if (e.vp !== 0) {
                        const acc = accBySeat.get(e.seat);
                        if (acc !== undefined) acc.vpTrade += e.vp;
                        liveVp.set(e.seat, (liveVp.get(e.seat) ?? 0) + e.vp);
                    }
                    break;
                }
                case "tradeBox":
                case "shipPayBox": {
                    if (e.accepted) {
                        const acc = accBySeat.get(e.seat);
                        if (acc !== undefined) acc.vpTrade -= 1;
                        liveVp.set(e.seat, (liveVp.get(e.seat) ?? 0) - 1);
                    }
                    break;
                }
                default:
                    break;
            }
        }
    }
    flushTurnThink();

    // 兜底对齐：保证每条分数曲线的「第 6 轮」= 游戏中分数，「终局」= 终局总分；若有极少数未计入事件的差额归入「其他」
    for (const seat of seats) {
        const fs = scoreBySeat.get(seat)!;
        const acc = accBySeat.get(seat)!;
        const snaps = snapshots.get(seat)!;
        const inGameSum = acc.startVp + acc.vpRoundScore + acc.vpBonusTile + acc.vpCity
            + acc.vpCompetency + acc.vpPalace + acc.vpInnovation + acc.vpTrack
            + acc.vpIncome + acc.vpBookSpecial + acc.vpFaction + acc.vpTrade + acc.vpLeech + acc.vpOther;
        const gameVp = fs.breakdown.game ?? inGameSum;
        if (hasLog && inGameSum !== gameVp) acc.vpOther += gameVp - inGameSum;
        if (snaps[LAST_ROUND] === null) snaps[LAST_ROUND] = gameVp;
        snaps[LAST_ROUND + 1] = fs.total;
        // 若中间某轮缺失（极端测试局面），沿用前一轮的值避免断点
        for (let r = 1; r <= LAST_ROUND; r++) {
            if (snaps[r] === null) snaps[r] = snaps[r - 1] ?? acc.startVp;
        }
        const bSnaps = bldSnapshots.get(seat)!;
        const finalBld = finalBuildingCounts(state, seat);
        if (bSnaps[0] === null) bSnaps[0] = hasLog ? emptyBuildingCounts() : { ...finalBld };
        bSnaps[LAST_ROUND] = finalBld;
        for (let r = 1; r < LAST_ROUND; r++) {
            if (bSnaps[r] === null) bSnaps[r] = { ...(bSnaps[r - 1] ?? emptyBuildingCounts()) };
        }
    }

    const fmtVp = (n: number, signed = false) => (n === 0 ? "0" : signed && n > 0 ? `+${n}` : String(n));
    const numRow = (
        id: string, label: string, fn: (seat: Seat) => number,
        opts: { hint?: string; highlight?: "max" | "min"; emphasis?: boolean; negative?: boolean; indent?: boolean; signed?: boolean; keepZero?: boolean; sub?: (seat: Seat) => string | undefined } = {},
    ): StatRow | null => {
        const vals = seats.map(fn);
        if (!opts.keepZero && vals.every((v) => v === 0)) return null;
        return {
            id,
            label,
            hint: opts.hint,
            highlight: opts.highlight,
            emphasis: opts.emphasis,
            negative: opts.negative,
            indent: opts.indent,
            cells: seats.map((seat, i) => ({
                text: fmtVp(vals[i], opts.signed),
                num: vals[i],
                sub: opts.sub?.(seat),
            })),
        };
    };

    const chrono = state.options.expansion === true || state.options.ships === true;

    // 1. 分数来源拆解
    const vpRows: StatRow[] = [];
    if (hasLog) {
        const push = (r: StatRow | null) => { if (r !== null) vpRows.push(r); };
        push(numRow("vp-start", "初始分数", (s) => accBySeat.get(s)!.startVp, { keepZero: true }));
        push(numRow("vp-round", "回合计分板块", (s) => accBySeat.get(s)!.vpRoundScore, { highlight: "max", signed: true, keepZero: true, hint: "第 1~6 轮回合计分板块与第 6 轮终局回合计分板块得分" }));
        push(numRow("vp-bonus", "回合奖励板块", (s) => accBySeat.get(s)!.vpBonusTile, { highlight: "max", signed: true, hint: "回合奖励板块的行动得分与 pass 得分" }));
        push(numRow("vp-city", "城市板块", (s) => accBySeat.get(s)!.vpCity, { highlight: "max", signed: true, keepZero: true }));
        for (const tile of seenCities) {
            push(numRow(`vp-city-${tile}`, `· 城市：${CITY_TILE_LABEL[tile] ?? tile}`, (s) => accBySeat.get(s)!.vpByCity[tile] ?? 0, {
                indent: true, signed: true,
                sub: (s) => {
                    const c = accBySeat.get(s)!.countByCity[tile] ?? 0;
                    return c > 1 ? `×${c}` : undefined;
                },
            }));
        }
        push(numRow("vp-comp", "能力板块", (s) => accBySeat.get(s)!.vpCompetency, { highlight: "max", signed: true, hint: "能力板块的即时、收入、行动、组城与 pass 得分" }));
        for (const tile of seenCompetencies) {
            const info = competencyLabel(tile, state.options);
            push(numRow(`vp-comp-${tile}`, `· 能力：${info.short}`, (s) => accBySeat.get(s)!.vpByCompetency[tile] ?? 0, {
                indent: true, signed: true, hint: info.text,
            }));
        }
        push(numRow("vp-palace", "宫殿板块", (s) => accBySeat.get(s)!.vpPalace, { highlight: "max", signed: true, hint: "宫殿板块的即时、行动、飞行、学科推进与 pass 得分" }));
        push(numRow("vp-innov", "创新板块", (s) => accBySeat.get(s)!.vpInnovation, { highlight: "max", signed: true, hint: "创新板块的即时、收入、特殊行动、组城与 pass 得分" }));
        for (const tile of seenInnovations) {
            const info = innovationLabel(tile, state.options);
            push(numRow(`vp-innov-${tile}`, `· 创新：${info.name}`, (s) => accBySeat.get(s)!.vpByInnovation[tile] ?? 0, {
                indent: true, signed: true, hint: info.text,
            }));
        }
        push(numRow("vp-track", "航行 / 改造轨", (s) => accBySeat.get(s)!.vpTrack, { highlight: "max", signed: true }));
        push(numRow("vp-income", "收入与学科 9 级", (s) => accBySeat.get(s)!.vpIncome, { highlight: "max", signed: true, hint: "医学 9+ 级、派系收入等（能力板块「分和金币」与创新板块「大学」已归入各自板块）" }));
        push(numRow("vp-book", "书本 / 特殊行动", (s) => accBySeat.get(s)!.vpBookSpecial, { highlight: "max", signed: true }));
        push(numRow("vp-faction", "派系能力", (s) => accBySeat.get(s)!.vpFaction, { highlight: "max", signed: true }));
        push(numRow("vp-trade", "帆船贸易与换箱", (s) => accBySeat.get(s)!.vpTrade, { highlight: "max", signed: true, hint: "贸易别人建筑得分与被贸易/殖民后 -1 分换箱的净得分" }));
        push(numRow("vp-leech", "吸能扣分", (s) => accBySeat.get(s)!.vpLeech, { negative: true, keepZero: true, hint: "接受付费吸能所支付的总分" }));
        push(numRow("vp-other", "其他游戏中得分", (s) => accBySeat.get(s)!.vpOther, { signed: true }));
    } else {
        vpRows.push(numRow("vp-game", "游戏中得分", (s) => scoreBySeat.get(s)!.breakdown.game ?? 0, { highlight: "max", keepZero: true })!);
    }
    vpRows.push(numRow("vp-area", "终局：最大区域", (s) => scoreBySeat.get(s)!.breakdown.area ?? 0, { highlight: "max", signed: true, keepZero: true })!);
    if (state.board.secondFinalScore) {
        const info = SECOND_FINAL_LABEL[state.board.secondFinalScore];
        vpRows.push(numRow("vp-second-area", `终局：${info.name}`, (s) => scoreBySeat.get(s)!.breakdown.secondArea ?? 0, {
            highlight: "max", signed: true, keepZero: true, hint: info.text,
        })!);
    }
    vpRows.push(numRow("vp-science", "终局：学科排名", (s) => scoreBySeat.get(s)!.breakdown.science ?? 0, { highlight: "max", signed: true, keepZero: true })!);
    vpRows.push(numRow("vp-res", "终局：剩余资源", (s) => scoreBySeat.get(s)!.breakdown.resources ?? 0, { highlight: "max", signed: true, keepZero: true })!);
    if (chrono) {
        vpRows.push(numRow("vp-chrono", "终局：时间旅行扣分", (s) => scoreBySeat.get(s)!.breakdown.chrono ?? 0, { negative: true, keepZero: true })!);
    }
    vpRows.push(numRow("vp-total", "总分", (s) => scoreBySeat.get(s)!.total, { highlight: "max", emphasis: true, keepZero: true })!);

    // 2. 吸能与能量
    const powerRows: StatRow[] = [];
    if (hasLog) {
        powerRows.push(numRow("pow-leech", "吸能获得总能量", (s) => accBySeat.get(s)!.leechPower, {
            highlight: "max", keepZero: true,
            sub: (s) => {
                const a = accBySeat.get(s)!;
                return `免费 ${a.leechFreeCount} / 付费 ${a.leechPaidCount}`;
            },
        })!);
        powerRows.push({
            id: "pow-leech-cnt",
            label: "吸能次数（吸 / 拒）",
            hint: "接受吸能的总次数（含免费 1 点与付费） / 拒绝付费吸能的次数",
            cells: seats.map((s) => {
                const a = accBySeat.get(s)!;
                const accepted = a.leechFreeCount + a.leechPaidCount;
                return { text: `${accepted} / ${a.leechDeclinedCount}`, num: accepted };
            }),
        });
        powerRows.push(numRow("pow-sac", "牺牲能量（爆能）", (s) => accBySeat.get(s)!.sacrifices, { keepZero: true, hint: "手动牺牲能量的总次数（不含第 6 轮 pass 自动爆能）" })!);
        powerRows.push(numRow("pow-act", "能量行动次数", (s) => accBySeat.get(s)!.powerActions, { highlight: "max", keepZero: true })!);
        for (const pa of POWER_ACTIONS_ORDER) {
            if (pa.ships === true && state.options.ships !== true) continue;
            if (pa.rebuild === true && state.options.rebuild !== true) continue;
            const row = numRow(`pow-act-${pa.id}`, `· ${pa.label}`, (s) => accBySeat.get(s)!.powerActionsById[pa.id] ?? 0, {
                indent: true, highlight: "max", keepZero: pa.ships !== true && pa.rebuild !== true,
            });
            if (row !== null) powerRows.push(row);
        }
    }

    // 3. 建造与扩张
    const buildRows: StatRow[] = [];
    buildRows.push(numRow("bld-total", "最大区域 / 总建筑", (s) => largestArea(state, s), {
        highlight: "max", keepZero: true,
        sub: (s) => `共 ${finalBuildingCount(state, s)} 座`,
    })!);
    if (hasLog) {
        buildRows.push({
            id: "bld-breakdown",
            label: "建 / 升建筑明细",
            hint: "正式轮次中建造/升级：工坊 / 行会 / 学校 / 大学 / 宫殿 / 船厂（不含开局摆放）",
            cells: seats.map((s) => {
                const b = accBySeat.get(s)!.builtCount;
                const sum = b.workshop + b.guild + b.school + b.university + b.palace + b.shipyard + accBySeat.get(s)!.neutralBuilt;
                const shipText = state.options.ships === true || b.shipyard > 0 ? ` 船${b.shipyard}` : "";
                const extra = accBySeat.get(s)!.neutralBuilt > 0 ? ` +中立${accBySeat.get(s)!.neutralBuilt}` : "";
                return {
                    text: `${sum} 次`,
                    num: sum,
                    sub: `工${b.workshop} 行${b.guild} 学${b.school} 大${b.university} 宫${b.palace}${shipText}${extra}`,
                };
            }),
            highlight: "max",
        });
        buildRows.push(numRow("bld-spades", "地形改造总铲数", (s) => accBySeat.get(s)!.spades, { highlight: "max", keepZero: true })!);
        buildRows.push(numRow("bld-bridges", "建桥数量", (s) => accBySeat.get(s)!.bridges, { highlight: "max", keepZero: true })!);
    }
    buildRows.push(numRow("bld-cities", "组成城市数", (s) => state.players[s].cityTiles.length, { highlight: "max", keepZero: true })!);
    buildRows.push({
        id: "bld-tracks",
        label: "航行轨 / 改造轨",
        cells: seats.map((s) => {
            const p = state.players[s];
            return { text: `${p.sailing} / ${p.terraforming}`, num: p.sailing + p.terraforming };
        }),
        highlight: "max",
    });

    // 4. 学科与板块
    const sciRows: StatRow[] = [
        {
            id: "sci-total",
            label: "学科总等级",
            hint: "四门学科等级合计（银 / 法 / 工 / 医）",
            highlight: "max",
            cells: seats.map((s) => {
                const sc = state.players[s].science;
                const sum = DISCIPLINES.reduce((n, d) => n + sc[d], 0);
                return { text: String(sum), num: sum, sub: DISCIPLINES.map((d) => sc[d]).join(" / ") };
            }),
        },
    ];
    if (hasLog) {
        sciRows.push(numRow("sci-scholars", "派学者次数", (s) => accBySeat.get(s)!.scholarsSent, { highlight: "max", keepZero: true })!);
    }
    sciRows.push(numRow("sci-comp", "能力板块数", (s) => state.players[s].competencies.length, {
        highlight: "max", keepZero: true,
        sub: (s) => {
            const list = state.players[s].competencies;
            return list.length > 0 ? list.map((c) => competencyLabel(c, state.options).short).join("、") : undefined;
        },
    })!);
    sciRows.push(numRow("sci-innov", "创新板块数", (s) => state.players[s].innovations.length, {
        highlight: "max", keepZero: true,
        sub: (s) => {
            const list = state.players[s].innovations;
            return list.length > 0 ? list.map((t) => innovationLabel(t, state.options).name).join("、") : undefined;
        },
    })!);
    if (hasLog) {
        sciRows.push(numRow("sci-books", "书本行动次数", (s) => accBySeat.get(s)!.bookActions, { highlight: "max", keepZero: true })!);
        const bookActionsList = [...state.board.bookActions];
        for (const seat of seats) {
            for (const id of Object.keys(accBySeat.get(seat)!.bookActionsById) as BookActionId[]) {
                if (!bookActionsList.includes(id)) bookActionsList.push(id);
            }
        }
        for (const id of bookActionsList) {
            sciRows.push(numRow(`sci-book-${id}`, `· ${bookActionShort(id, state.options)}`, (s) => accBySeat.get(s)!.bookActionsById[id] ?? 0, {
                indent: true, highlight: "max", keepZero: true, hint: bookActionLabel(id, state.options),
            })!);
        }
    }

    // 5. 行动节奏
    const tempoRows: StatRow[] = [];
    if (hasLog) {
        tempoRows.push(numRow("tmp-actions", "行动次数", (s) => accBySeat.get(s)!.mainActions, { highlight: "max", keepZero: true, hint: "第 1~6 轮执行的主行动与特殊行动次数（含 pass，不含自由资源转换）" })!);
        tempoRows.push({
            id: "tmp-pass",
            label: "各轮 pass 顺位",
            hint: "第 1~6 轮各自第几个 pass（如 1 表示该轮第一个 pass，下轮先手）",
            cells: seats.map((s) => {
                const order = accBySeat.get(s)!.passOrder;
                return { text: order.map((n) => (n === null ? "—" : String(n))).join("-") };
            }),
        });
        if (hasThinkTime) {
            tempoRows.push({
                id: "tmp-think-total",
                label: "总思考时间",
                hint: "整局所有行动与决策的累计思考时间（自动吸能计 0 秒）",
                cells: seats.map((s) => {
                    const a = accBySeat.get(s)!;
                    const setupSec = a.thinkByRound[0];
                    return {
                        text: formatDurationSec(a.thinkTotalSec),
                        num: Math.round(a.thinkTotalSec),
                        sub: setupSec >= 1 ? `开局 ${formatDurationSec(setupSec)}` : undefined,
                    };
                }),
            });
            tempoRows.push({
                id: "tmp-think-avg",
                label: "平均每回合思考",
                hint: "总思考时间 ÷ 行动/决策回合数",
                cells: seats.map((s) => {
                    const a = accBySeat.get(s)!;
                    const avg = a.thinkTurns > 0 ? a.thinkTotalSec / a.thinkTurns : 0;
                    return {
                        text: a.thinkTurns > 0 ? formatDurationSec(avg) : "—",
                        num: Math.round(avg),
                        sub: a.thinkTurns > 0 ? `共 ${a.thinkTurns} 回合` : undefined,
                    };
                }),
            });
            tempoRows.push({
                id: "tmp-think-max",
                label: "单回合最长思考",
                hint: "单次连续行动/决策花费的最长思考时间",
                cells: seats.map((s) => {
                    const a = accBySeat.get(s)!;
                    const where = a.maxTurnThinkRound === 0 ? "开局" : `第 ${a.maxTurnThinkRound} 轮`;
                    return {
                        text: a.maxTurnThinkSec > 0 ? formatDurationSec(a.maxTurnThinkSec) : "—",
                        num: Math.round(a.maxTurnThinkSec),
                        sub: a.maxTurnThinkSec > 0 ? where : undefined,
                    };
                }),
            });
        }
    }

    const sections: StatSection[] = [
        { id: "vp", title: "分数来源拆解", rows: vpRows },
        ...(powerRows.length > 0 ? [{ id: "power", title: "吸能与能量", rows: powerRows }] : []),
        { id: "build", title: "建造与扩张", rows: buildRows },
        { id: "science", title: "学科与板块", rows: sciRows },
        ...(tempoRows.length > 0 ? [{ id: "tempo", title: "行动节奏", rows: tempoRows }] : []),
    ];

    const curvePoints = ["开局", "第 1 轮", "第 2 轮", "第 3 轮", "第 4 轮", "第 5 轮", "第 6 轮", "终局"];
    const curveSeries: CurveSeries[] = seats.map((seat) => {
        const p = state.players[seat];
        const scores = snapshots.get(seat)!.map((v) => v ?? 0);
        const deltas = scores.map((v, i) => (i === 0 ? null : v - scores[i - 1]));
        return {
            seat,
            color: CURVE_TERRAIN_COLOR[p.homeTerrain],
            scores,
            deltas,
        };
    });

    const buildingPoints = ["开局", "第 1 轮", "第 2 轮", "第 3 轮", "第 4 轮", "第 5 轮", "第 6 轮"];
    const buildingCurves: BuildingCurveGroup[] = BUILDING_CURVE_KINDS.flatMap(({ kind, label }) => {
        const series: CurveSeries[] = seats.map((seat) => {
            const p = state.players[seat];
            const scores = bldSnapshots.get(seat)!.map((snap) => snap?.[kind] ?? 0);
            const deltas = scores.map((v, i) => (i === 0 ? null : v - scores[i - 1]));
            return {
                seat,
                color: CURVE_TERRAIN_COLOR[p.homeTerrain],
                scores,
                deltas,
            };
        });
        // 塔 / 纪念碑只在整局出现过时展示，避免空页签
        if (kind === "other" && series.every((s) => s.scores.every((v) => v === 0))) return [];
        return [{ kind, label, series }];
    });

    const thinkingPoints = ["开局", "第 1 轮", "第 2 轮", "第 3 轮", "第 4 轮", "第 5 轮", "第 6 轮"];
    const thinkingSeries: CurveSeries[] | null = hasThinkTime
        ? seats.map((seat) => {
            const p = state.players[seat];
            const scores = accBySeat.get(seat)!.thinkByRound.map((sec) => Math.round(sec));
            const deltas = scores.map((v, i) => (i === 0 ? null : v - scores[i - 1]));
            return {
                seat,
                color: CURVE_TERRAIN_COLOR[p.homeTerrain],
                scores,
                deltas,
            };
        })
        : null;

    return { hasLog, seats, sections, curvePoints, curveSeries, buildingPoints, buildingCurves, thinkingPoints, thinkingSeries };
}
