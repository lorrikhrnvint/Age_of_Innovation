// 公开数据统计计算层：全量读取已完结（ended）对局，在浏览器端按任意开关组合、座位口径（仅真人 / 仅多人局 / 真人+AI / 全部座位）
// 实时聚合宫殿板块、派系（含民间版本链与官方/DIY跨版对比）、各开关环境对比及其他配件指标。
import {
    DIY_BONUS_TILES, DIY_COMPETENCIES, DIY_EXPANSION_FACTIONS, DIY_PALACE_TILES, DIY_PALACE_TILE_INCOME,
    EXPANSION_FACTION_IDS, FACTION_IDS, PALACE_TILE_IDS, PLANNING_DISPLAYS, PLANNING_IDS, PYC_FACTIONS,
    SHIP_SKILLS, SHIP_SKILL_IDS, diyFactionsOf, factionModule, palaceModule, palaceTileIncome, registerFaction, registeredPalaces,
    type BonusTileId, type CompetencyId, type FactionId, type FactionRules, type FactionVersion, type InnovationId,
    type OfficialFactionId, type PalaceTileId, type PlanningId, type ShipSkillId,
} from "@aoi/engine/aoi";
import { recordToModule, type FactionRecord } from "@aoi/community";
import { create } from "zustand";
import { assetUrl, bonusArt, competencyArt, innovationArt, palaceArt, setAssetUrl } from "../../aoi/assets.ts";
import { TERRAIN_COLOR } from "../../aoi/colors.ts";
import { placeholderBoard, registerCustom } from "../../aoi/customFactions.ts";
import { DIY_SET_NAME, describeBundle, factionAbilityLines } from "../../aoi/describe.ts";
import {
    DISCIPLINE_NAME, INNOVATION_LABEL_BASE, TERRAIN_NAME, bonusTileLabel, competencyLabel, factionName, innovationLabel,
    learnFactionName, palaceEffect, palaceShortName,
} from "../../aoi/labels.ts";
import { shipSkillUrl } from "../../aoi/shipSkillArt.tsx";
import {
    fetchPublicStats,
    type Fetched, type PublicEndedGame, type PublicEndedSeat, type PublicFactionChainItem,
    type PublicGameSwitches, type PublicStatsResponse, type SeatActorKind, type SetupModeKind,
} from "./api.ts";
import type { RuleSwitchKey } from "./data.ts";

export type SeatScope = "human" | "pvp" | "humanAi" | "all";
export type TimeRange = "all" | "30" | "90";
export type SwitchFilterState = "on" | "off";

export interface PublicStatsFilters {
    scope: SeatScope;
    range: TimeRange;
    players: 0 | 2 | 3 | 4 | 5;
    map: "all" | "aoi-base" | "aoi-small";
    mode: "all" | SetupModeKind;
    vanillaOnly: boolean;
    switches: Partial<Record<RuleSwitchKey, SwitchFilterState>>;
    minPlays: 0 | 3 | 5 | 10;
}

export const DEFAULT_PUBLIC_FILTERS: PublicStatsFilters = {
    scope: "human",
    range: "all",
    players: 0,
    map: "all",
    mode: "all",
    vanillaOnly: false,
    switches: {},
    minPlays: 0,
};

export const usePublicStatsFilters = create<{ filters: PublicStatsFilters }>(() => ({
    filters: DEFAULT_PUBLIC_FILTERS,
}));

export function updatePublicFilters(patch: Partial<PublicStatsFilters>): void {
    usePublicStatsFilters.setState((s) => ({ filters: { ...s.filters, ...patch } }));
}

export function resetPublicFilters(): void {
    usePublicStatsFilters.setState({ filters: DEFAULT_PUBLIC_FILTERS });
}

interface PublicStatsStore {
    res: Fetched<PublicStatsResponse> | null;
    loading: boolean;
}

export const usePublicStatsStore = create<PublicStatsStore>(() => ({ res: null, loading: false }));

export async function loadPublicStats(force = false): Promise<void> {
    if (!force && usePublicStatsStore.getState().loading) return;
    usePublicStatsStore.setState({ loading: true });
    const res = await fetchPublicStats();
    if (res.ok) {
        for (const f of res.data.factions) {
            learnFactionName(f.id as FactionId, f.name);
            if (f.record && typeof f.record === "object") {
                try {
                    const rec = f.record as FactionRecord;
                    if (rec.art !== null) {
                        registerCustom(rec);
                    } else {
                        const fid = f.id as FactionId;
                        registerFaction(fid, recordToModule(rec, fid));
                        setAssetUrl("factionCommunity", fid, placeholderBoard(f.name));
                    }
                } catch {
                    // 旧版不再兼容的工坊快照降级为占位图
                    setAssetUrl("factionCommunity", f.id, placeholderBoard(f.name));
                }
            }
        }
        for (const g of res.data.games) {
            for (const s of g.seats) {
                if (s.factionName) {
                    learnFactionName(s.faction, s.factionName);
                    if (s.faction.startsWith("u-") && factionModule(s.faction) === undefined) {
                        setAssetUrl("factionCommunity", s.faction, placeholderBoard(s.factionName));
                    }
                }
            }
        }
    }
    usePublicStatsStore.setState({ res, loading: false });
}

// ---------- 派系与配件图像、能力详情辅助 ----------

const FACTION_PORTRAIT_FOCUS: Record<string, [number, number]> = {
    aristocrats: [0.45, 0.4],
    mechas: [0.53, 0.45],
    urbaneers: [0.5, 0.45],
    riverguards: [0.42, 0.45],
    futurists: [0.58, 0.55],
};

const ENHANCED_ART_IDS: readonly string[] = ["moles", "navigators", "illusionists"];

export function factionFocusOf(id: FactionId): [number, number] {
    if (FACTION_PORTRAIT_FOCUS[id] !== undefined) return FACTION_PORTRAIT_FOCUS[id];
    const avatar = factionModule(id)?.text.avatar;
    return avatar !== undefined ? [avatar.x, avatar.y] : [0.52, 0.5];
}

export function factionBoardArtOf(id: FactionId, version: FactionVersion, displayName?: string): string {
    if (version === "community" || id.startsWith("c-") || id.startsWith("u-")) {
        if (factionModule(id) !== undefined) return assetUrl("factionCommunity", id);
        return placeholderBoard(displayName ?? factionName(id));
    }
    if (version === "pyc") return assetUrl(id === "mechas" ? "factionDiy" : "factionPyc", id);
    if (version === "luorui") return assetUrl("factionDiy", id);
    if (version === "enhanced" && ENHANCED_ART_IDS.includes(id)) return assetUrl("factionEnhanced", id);
    return assetUrl("faction", id);
}

const PYC_RULES_FOR_DESC: FactionRules = {
    enhanced: true,
    diyBalance: true,
    diyTiles: true,
    diyFactions: diyFactionsOf({ luorui: false, pyc: true }),
};

export function factionLinesForVersion(id: FactionId, version: FactionVersion): string[] {
    try {
        if (version === "community" || id.startsWith("c-") || id.startsWith("u-")) {
            if (factionModule(id) === undefined) return ["历史自制派系（原记录已从工坊移除）"];
            const lines = factionAbilityLines(id, { playerCount: 4 });
            return lines.length > 0 ? lines : ["无特殊额外能力"];
        }
        const rules: FactionRules = version === "pyc"
            ? PYC_RULES_FOR_DESC
            : version === "luorui"
                ? { enhanced: true, diyBalance: true, diyTiles: true }
                : version === "enhanced"
                    ? { enhanced: true, diyBalance: false }
                    : { enhanced: false, diyBalance: false };
        const lines = factionAbilityLines(id, { playerCount: 4, ...rules });
        return lines.length > 0 ? lines : ["基础数值派系"];
    } catch {
        return ["无法读取派系能力说明"];
    }
}

export function planningDetailLines(id: PlanningId): string[] {
    const d = PLANNING_DISPLAYS[id];
    const out: string[] = [];
    const sci = Object.entries(d.startScience).map(([k, v]) => `${DISCIPLINE_NAME[k as keyof typeof DISCIPLINE_NAME]} ${v}`);
    out.push(`开局：${describeBundle(d.start)}${sci.length > 0 ? `；学科 ${sci.join("、")}` : ""}`);
    if (d.startSailing > 0) out.push(`航行轨从 ${d.startSailing} 级开始`);
    if (d.startSpades > 0) out.push(`所有初始建筑放完后得 ${d.startSpades} 把免费铲子`);
    out.push(`基础收入：${describeBundle(d.baseIncome)}`);
    const guild0 = describeBundle(d.income.guild[0]);
    if (guild0 !== describeBundle({ power: 1, coins: 2 })) out.push(`第 1 座行会收入：${guild0}`);
    out.push(`推进航行轨：付 ${describeBundle(d.sailingCost)}；奖励 ${d.sailingRewards.slice(1).map((r) => describeBundle(r) || "无").join(" / ")}`);
    out.push(`推进改造轨：付 ${describeBundle(d.terraformingCost)}；奖励 ${d.terraformingRewards.slice(1).map((r) => describeBundle(r) || "无").join(" / ")}`);
    out.push(`研发第 1 / 2 / 3 块创新板块另付书：${d.innovationBooks.join(" / ")} 本`);
    return out;
}

// ---------- 开关匹配 ----------

export function isSwitchOn(sw: PublicGameSwitches, key: RuleSwitchKey): boolean {
    switch (key) {
        case "rebuild": return sw.rebuild === true;
        case "ships": return sw.ships;
        case "secondFinalScore": return sw.secondFinalScore;
        case "expansion": return sw.expansion;
        case "enhanced": return sw.enhanced;
        case "luorui": return sw.luorui;
        case "pyc": return sw.pyc;
        case "officialPick": return sw.officialPick;
        case "community": return sw.community;
        case "diyPalaces": return sw.diyPalaces;
    }
}

export function isPureVanilla(sw: PublicGameSwitches): boolean {
    // 官方默认带强化包（enhanced），只要未开任何扩展/DIY变体/民间/自选禁用即视为官方基础环境
    return !sw.rebuild && !sw.ships && !sw.secondFinalScore && !sw.expansion && !sw.luorui && !sw.pyc && !sw.community && !sw.diyPalaces;
}

export function seatEligible(game: PublicEndedGame, seat: PublicEndedSeat, scope: SeatScope): boolean {
    switch (scope) {
        case "human": return seat.kind === "human";
        case "pvp": return game.humanCount >= 2 && seat.kind === "human";
        case "humanAi": return seat.kind === "human" || seat.kind === "ai";
        case "all": return true;
    }
}

const DAY_MS = 24 * 3600 * 1000;

export function filterPublicGames(games: readonly PublicEndedGame[], f: PublicStatsFilters): PublicEndedGame[] {
    const since = f.range === "all"
        ? 0
        : (() => {
            const now = new Date();
            const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
            return today - (Number(f.range) - 1) * DAY_MS;
        })();

    return games.filter((g) => {
        if (f.scope === "pvp" && g.humanCount < 2) return false;
        if (since > 0 && new Date(g.createdAt).getTime() < since) return false;
        if (f.players !== 0 && g.playerCount !== f.players) return false;
        if (f.map !== "all" && g.mapId !== f.map) return false;
        if (f.mode !== "all" && g.mode !== f.mode) return false;
        if (f.vanillaOnly && !isPureVanilla(g.switches)) return false;
        for (const [k, state] of Object.entries(f.switches) as [RuleSwitchKey, SwitchFilterState | undefined][]) {
            if (state === undefined) continue;
            const on = isSwitchOn(g.switches, k);
            if (state === "on" && !on) return false;
            if (state === "off" && on) return false;
        }
        return g.seats.some((s) => seatEligible(g, s, f.scope));
    });
}

// ---------- 数学统计辅助 ----------

export function quantile(sorted: readonly number[], q: number): number | null {
    if (sorted.length === 0) return null;
    if (sorted.length === 1) return sorted[0];
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    const next = sorted[base + 1] ?? sorted[base];
    return sorted[base] + rest * (next - sorted[base]);
}

export function meanOf(xs: readonly number[]): number | null {
    return xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;
}

export function stdDevOf(xs: readonly number[]): number | null {
    if (xs.length < 2) return null;
    const m = xs.reduce((a, b) => a + b, 0) / xs.length;
    const v = xs.reduce((sum, x) => sum + (x - m) ** 2, 0) / xs.length;
    return Math.sqrt(v);
}

/** 桌内排名与归一化顺位得分（第 1 名 = 1，最后 1 名 = 0，并列取平均名次） */
function seatOutcomeInGame(game: PublicEndedGame, seat: PublicEndedSeat): { isWin: boolean; placement: number } {
    const maxScore = Math.max(...game.seats.map((s) => s.total));
    const better = game.seats.filter((s) => s.total > seat.total).length;
    const tied = game.seats.filter((s) => s.total === seat.total).length;
    const avgRank = 1 + better + (tied - 1) / 2;
    const placement = game.playerCount > 1 ? (game.playerCount - avgRank) / (game.playerCount - 1) : 1;
    return { isWin: seat.total === maxScore, placement };
}

export interface EnrichedSeat {
    game: PublicEndedGame;
    seat: PublicEndedSeat;
    isWin: boolean;
    placement: number;
    /** 较同口径同座位类型（human / ai / random）环境基准均分的差值 */
    delta: number;
}

export interface FilteredSampleSet {
    games: PublicEndedGame[];
    seats: EnrichedSeat[];
    /** 当前口径全部有效座位的总体平均分 */
    baselineMean: number | null;
    baselineMedian: number | null;
    baselineP25: number | null;
    baselineP75: number | null;
    baselineByKind: Partial<Record<SeatActorKind, number>>;
}

export function buildSampleSet(allGames: readonly PublicEndedGame[], f: PublicStatsFilters): FilteredSampleSet {
    const games = filterPublicGames(allGames, f);
    const raw: { game: PublicEndedGame; seat: PublicEndedSeat; isWin: boolean; placement: number }[] = [];
    const sumByKind: Record<SeatActorKind, { sum: number; n: number }> = {
        human: { sum: 0, n: 0 },
        ai: { sum: 0, n: 0 },
        random: { sum: 0, n: 0 },
    };

    for (const g of games) {
        for (const s of g.seats) {
            if (!seatEligible(g, s, f.scope)) continue;
            const out = seatOutcomeInGame(g, s);
            raw.push({ game: g, seat: s, ...out });
            sumByKind[s.kind].sum += s.total;
            sumByKind[s.kind].n += 1;
        }
    }

    const totalsSorted = raw.map((r) => r.seat.total).sort((a, b) => a - b);
    const baselineMean = meanOf(totalsSorted);
    const baselineByKind: Partial<Record<SeatActorKind, number>> = {};
    for (const k of ["human", "ai", "random"] as const) {
        if (sumByKind[k].n > 0) baselineByKind[k] = sumByKind[k].sum / sumByKind[k].n;
    }

    const seats: EnrichedSeat[] = raw.map((r) => {
        const ref = baselineByKind[r.seat.kind] ?? baselineMean ?? r.seat.total;
        return { ...r, delta: r.seat.total - ref };
    });

    return {
        games,
        seats,
        baselineMean,
        baselineMedian: quantile(totalsSorted, 0.5),
        baselineP25: quantile(totalsSorted, 0.25),
        baselineP75: quantile(totalsSorted, 0.75),
        baselineByKind,
    };
}

// ---------- 顶部环境概览 ----------

export interface ScoreBreakdownAvg {
    game: number;
    area: number;
    secondArea: number;
    science: number;
    resources: number;
    chrono: number;
}

export interface StartOrderStat {
    order: number;
    count: number;
    mean: number;
    delta: number;
    winRate: number;
}

export interface EnvironmentOverview {
    gameCount: number;
    seatCount: number;
    meanScore: number | null;
    medianScore: number | null;
    p25Score: number | null;
    p75Score: number | null;
    winnerMeanScore: number | null;
    top2GapMean: number | null;
    breakdown: ScoreBreakdownAvg | null;
    orders: StartOrderStat[];
}

export function computeOverview(sample: FilteredSampleSet): EnvironmentOverview {
    const { games, seats } = sample;
    const winnerScores: number[] = [];
    const top2Gaps: number[] = [];
    for (const g of games) {
        const sorted = g.seats.map((s) => s.total).sort((a, b) => b - a);
        if (sorted.length > 0) winnerScores.push(sorted[0]);
        if (sorted.length >= 2) top2Gaps.push(sorted[0] - sorted[1]);
    }

    let breakdown: ScoreBreakdownAvg | null = null;
    if (seats.length > 0) {
        const n = seats.length;
        const acc = { game: 0, area: 0, secondArea: 0, science: 0, resources: 0, chrono: 0 };
        for (const { seat } of seats) {
            acc.game += seat.breakdown.game;
            acc.area += seat.breakdown.area;
            acc.secondArea += seat.breakdown.secondArea;
            acc.science += seat.breakdown.science;
            acc.resources += seat.breakdown.resources;
            acc.chrono += seat.breakdown.chrono;
        }
        breakdown = {
            game: acc.game / n,
            area: acc.area / n,
            secondArea: acc.secondArea / n,
            science: acc.science / n,
            resources: acc.resources / n,
            chrono: acc.chrono / n,
        };
    }

    const orderMap = new Map<number, EnrichedSeat[]>();
    for (const item of seats) {
        const o = item.seat.startOrder;
        if (o >= 1 && o <= 5) {
            const list = orderMap.get(o) ?? [];
            list.push(item);
            orderMap.set(o, list);
        }
    }
    const orders: StartOrderStat[] = [...orderMap.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([order, list]) => ({
            order,
            count: list.length,
            mean: list.reduce((s, x) => s + x.seat.total, 0) / list.length,
            delta: list.reduce((s, x) => s + x.delta, 0) / list.length,
            winRate: list.filter((x) => x.isWin).length / list.length,
        }));

    return {
        gameCount: games.length,
        seatCount: seats.length,
        meanScore: sample.baselineMean,
        medianScore: sample.baselineMedian,
        p25Score: sample.baselineP25,
        p75Score: sample.baselineP75,
        winnerMeanScore: meanOf(winnerScores),
        top2GapMean: meanOf(top2Gaps),
        breakdown,
        orders,
    };
}

// ---------- 1. 宫殿板块统计 ----------

export type PalaceViewGroup = "diy" | "official" | "all";

export interface PalaceStatRow {
    key: string;
    id: PalaceTileId;
    isDiyCommunity: boolean;
    /** 官方改版宫殿在开启 diyTiles 时为 true */
    isDiyModifiedTile: boolean;
    versionTag: "DIY 宫殿" | "DIY 改版" | "官方扩展" | "官方基础";
    name: string;
    effectText: string;
    detailLines: string[];
    img: string;
    /** 候选池出现局数 */
    offered: number;
    /** 全桌所有玩家（含电脑）选走次数，用来计算全桌真实入池选用率 */
    tablePicks: number;
    /** 全桌选用率 = tablePicks / offered */
    tablePickRate: number | null;
    /** 当前统计口径下的选用次数 */
    picks: number;
    /** 轮抽平均抓位（全局第几手） */
    avgDraftStep: number | null;
    /** 实际建出宫殿次数与建出率 */
    builtCount: number;
    buildRate: number | null;
    /** 选用均分与中位数 */
    meanScore: number | null;
    medianScore: number | null;
    delta: number | null;
    /** 建出局均分与较基准分差 */
    builtMeanScore: number | null;
    builtDelta: number | null;
    /** 宫殿直接贡献 VP（仅统计建出局或全部选用局均值） */
    directVpMean: number | null;
    builtDirectVpMean: number | null;
    minScore: number | null;
    maxScore: number | null;
    bestCode: string | null;
    wins: number;
    winRate: number | null;
    placementMean: number | null;
}

const EXPANSION_PALACE_IDS = [18, 19, 20] as const;

function palaceHasDiyVariant(id: PalaceTileId): boolean {
    return id in DIY_PALACE_TILES || id in DIY_PALACE_TILE_INCOME;
}

function palaceRowKey(id: PalaceTileId, diyTiles: boolean, splitModified: boolean): { key: string; useDiy: boolean } {
    const useDiy = splitModified && diyTiles && palaceHasDiyVariant(id);
    return { key: useDiy ? `${id}@diy` : `${id}`, useDiy };
}

export function computePalaceStats(
    sample: FilteredSampleSet,
    group: PalaceViewGroup,
    splitModifiedOfficial = true,
): PalaceStatRow[] {
    const diyIds = registeredPalaces();
    const diyIdSet = new Set<number>(diyIds);

    interface Acc {
        id: PalaceTileId;
        useDiy: boolean;
        offered: number;
        tablePicks: number;
        items: EnrichedSeat[];
    }

    const map = new Map<string, Acc>();
    const ensure = (id: PalaceTileId, useDiy: boolean): Acc => {
        const key = useDiy ? `${id}@diy` : `${id}`;
        let cur = map.get(key);
        if (!cur) {
            cur = { id, useDiy, offered: 0, tablePicks: 0, items: [] };
            map.set(key, cur);
        }
        return cur;
    };

    // 预填所有应展示的宫殿，使得像 #34 TP宫殿（入池 9 次、0 次选用）也会完整列出
    if (group === "diy" || group === "all") {
        for (const id of diyIds) ensure(id, false);
    }
    if (group === "official" || group === "all") {
        for (const id of [...PALACE_TILE_IDS, ...EXPANSION_PALACE_IDS]) {
            ensure(id, false);
            if (splitModifiedOfficial && palaceHasDiyVariant(id)) ensure(id, true);
        }
    }

    for (const g of sample.games) {
        const seenInPool = new Set<string>();
        for (const pid of g.pool.palaces) {
            const { key, useDiy } = palaceRowKey(pid, g.switches.diyTiles, splitModifiedOfficial);
            if (seenInPool.has(key)) continue;
            seenInPool.add(key);
            ensure(pid, useDiy).offered += 1;
        }
        for (const s of g.seats) {
            if (s.palace === null) continue;
            const { useDiy } = palaceRowKey(s.palace, g.switches.diyTiles, splitModifiedOfficial);
            ensure(s.palace, useDiy).tablePicks += 1;
        }
    }

    for (const item of sample.seats) {
        const pid = item.seat.palace;
        if (pid === null) continue;
        const { useDiy } = palaceRowKey(pid, item.game.switches.diyTiles, splitModifiedOfficial);
        ensure(pid, useDiy).items.push(item);
    }

    const rows: PalaceStatRow[] = [];
    for (const [key, acc] of map.entries()) {
        const isDiyComm = diyIdSet.has(acc.id);
        if (group === "diy" && !isDiyComm) continue;
        if (group === "official" && isDiyComm) continue;
        // 官方组未入池且 0 选用的空白衍生行隐藏（DIY 宫殿全部 21 块即使 0 入池也保留方便对照）
        if (!isDiyComm && acc.offered === 0 && acc.items.length === 0) continue;

        const isExp = (EXPANSION_PALACE_IDS as readonly number[]).includes(acc.id);
        const versionTag: PalaceStatRow["versionTag"] = isDiyComm
            ? "DIY 宫殿"
            : acc.useDiy ? "DIY 改版"
            : isExp ? "官方扩展"
            : "官方基础";

        const mod = palaceModule(acc.id);
        const baseName = mod ? `#${acc.id} ${mod.text.name}` : palaceShortName(acc.id, { diyTiles: acc.useDiy });
        const name = acc.useDiy ? `${baseName}（DIY）` : baseName;
        const inc = describeBundle(palaceTileIncome(acc.id, { diyTiles: acc.useDiy }));
        const eff = palaceEffect(acc.id, { diyTiles: acc.useDiy });
        const effectText = `${eff}${inc && inc !== "无" ? `；收入：${inc}` : ""}`;
        const detailLines = [
            eff,
            `收入：${inc && inc !== "无" ? inc : "无"}`,
            "宫殿建好以后才生效",
        ];
        const img = assetUrl(palaceArt({ diyTiles: acc.useDiy }, acc.id), acc.id);

        const scores = acc.items.map((x) => x.seat.total).sort((a, b) => a - b);
        const builtItems = acc.items.filter((x) => x.seat.palaceBuilt);
        const draftSteps = acc.items
            .map((x) => x.seat.draftStep.palace)
            .filter((v): v is number => v !== undefined);

        let best: EnrichedSeat | null = null;
        for (const it of acc.items) {
            if (best === null || it.seat.total > best.seat.total) best = it;
        }

        rows.push({
            key,
            id: acc.id,
            isDiyCommunity: isDiyComm,
            isDiyModifiedTile: acc.useDiy,
            versionTag,
            name,
            effectText,
            detailLines,
            img,
            offered: acc.offered,
            tablePicks: acc.tablePicks,
            tablePickRate: acc.offered > 0 ? acc.tablePicks / acc.offered : null,
            picks: acc.items.length,
            avgDraftStep: meanOf(draftSteps),
            builtCount: builtItems.length,
            buildRate: acc.items.length > 0 ? builtItems.length / acc.items.length : null,
            meanScore: meanOf(scores),
            medianScore: quantile(scores, 0.5),
            delta: meanOf(acc.items.map((x) => x.delta)),
            builtMeanScore: meanOf(builtItems.map((x) => x.seat.total)),
            builtDelta: meanOf(builtItems.map((x) => x.delta)),
            directVpMean: meanOf(acc.items.map((x) => x.seat.directVp.palace)),
            builtDirectVpMean: meanOf(builtItems.map((x) => x.seat.directVp.palace)),
            minScore: scores.length > 0 ? scores[0] : null,
            maxScore: scores.length > 0 ? scores[scores.length - 1] : null,
            bestCode: best?.game.code ?? null,
            wins: acc.items.filter((x) => x.isWin).length,
            winRate: acc.items.length > 0 ? acc.items.filter((x) => x.isWin).length / acc.items.length : null,
            placementMean: meanOf(acc.items.map((x) => x.placement)),
        });
    }

    return rows;
}

// ---------- 2. 派系数据（民间版本链 + 全派系榜 + 官方跨版对比矩阵） ----------

export interface FactionSubVersionStat {
    id: string;
    label: string;
    createdAt: string | null;
    adopted: boolean;
    isLatest: boolean;
    plays: number;
    meanScore: number | null;
    delta: number | null;
    winRate: number | null;
}

export interface FactionStatRow {
    key: string;
    factionId: FactionId;
    name: string;
    version: FactionVersion;
    versionLabel: string;
    author: string | null;
    adopted: boolean;
    offered: number;
    tablePicks: number;
    tablePickRate: number | null;
    plays: number;
    avgDraftStep: number | null;
    meanScore: number | null;
    medianScore: number | null;
    stdDev: number | null;
    delta: number | null;
    maxScore: number | null;
    bestCode: string | null;
    wins: number;
    winRate: number | null;
    placementMean: number | null;
    breakdown: ScoreBreakdownAvg | null;
    directFactionVp: number | null;
    subVersions: FactionSubVersionStat[];
}

const BUILTIN_CODE_NAMES: Record<string, string> = {
    "c-bison": "野牛族",
    "c-lava": "熔岩族",
    "c-reformer": "改造家",
};

const VERSION_BADGE_LABEL: Record<FactionVersion, string> = {
    community: "民间",
    pyc: DIY_SET_NAME.pyc,
    luorui: DIY_SET_NAME.luorui,
    enhanced: "强化包",
    official: "官方",
};

interface FactionResolver {
    resolveCommunity(id: FactionId, fallbackName?: string): {
        groupKey: string;
        latestId: FactionId;
        name: string;
        author: string | null;
        adopted: boolean;
        isLatestVersion: boolean;
        versionCreatedAt: string | null;
    };
}

function createFactionResolver(chains: readonly PublicFactionChainItem[]): FactionResolver {
    const byId = new Map(chains.map((c) => [c.id, c]));
    // 为内置 c-bison / c-lava / c-reformer 查找工坊里最新同名已收录派系，以便合并历史版本
    const latestByName = new Map<string, PublicFactionChainItem>();
    for (const c of chains) {
        if (c.supersededBy === null) {
            const prev = latestByName.get(c.name);
            if (!prev || (c.adopted && !prev.adopted)) latestByName.set(c.name, c);
        }
    }

    return {
        resolveCommunity(id, fallbackName) {
            if (id in BUILTIN_CODE_NAMES) {
                const cn = BUILTIN_CODE_NAMES[id];
                const target = latestByName.get(cn);
                return {
                    groupKey: target ? target.id : id,
                    latestId: (target ? target.id : id) as FactionId,
                    name: cn,
                    author: target?.author || "内置",
                    adopted: true,
                    isLatestVersion: target === undefined,
                    versionCreatedAt: null,
                };
            }
            const meta = byId.get(id);
            if (meta) {
                const latest = byId.get(meta.latestId) ?? meta;
                return {
                    groupKey: latest.id,
                    latestId: latest.id as FactionId,
                    name: latest.name,
                    author: latest.author || null,
                    adopted: latest.adopted,
                    isLatestVersion: meta.id === latest.id && meta.supersededBy === null,
                    versionCreatedAt: meta.createdAt,
                };
            }
            const display = fallbackName || factionName(id);
            return {
                groupKey: id,
                latestId: id,
                name: display,
                author: null,
                adopted: false,
                isLatestVersion: true,
                versionCreatedAt: null,
            };
        },
    };
}

function effectivePoolFactionVersion(id: FactionId, sw: PublicGameSwitches): FactionVersion {
    if (id.startsWith("c-") || id.startsWith("u-")) return "community";
    // 在单开洛瑞或单开 pyc 的局，按对应集合是否修改该派系推断候选池版本；双开或官方局归入对应主版本
    if (sw.pyc && !sw.luorui && PYC_FACTIONS[id as OfficialFactionId] !== undefined) return "pyc";
    if (sw.luorui && !sw.pyc) {
        const isBaseMod = (FACTION_IDS as readonly string[]).includes(id) && id !== "inventors" && id !== "philosophers";
        const isExpMod = DIY_EXPANSION_FACTIONS[id] !== undefined;
        if (isBaseMod || isExpMod) return "luorui";
    }
    if (sw.pyc && sw.luorui) {
        if (PYC_FACTIONS[id as OfficialFactionId] !== undefined) return "pyc";
        const isBaseMod = (FACTION_IDS as readonly string[]).includes(id) && id !== "inventors" && id !== "philosophers";
        if (isBaseMod || DIY_EXPANSION_FACTIONS[id] !== undefined) return "luorui";
    }
    if (sw.enhanced && (id === "moles" || id === "navigators" || id === "illusionists")) return "enhanced";
    return "official";
}

export function computeFactionStats(
    sample: FilteredSampleSet,
    chains: readonly PublicFactionChainItem[],
    opts: {
        mode: "community" | "all";
        adoptedOnly: boolean;
        mergeCommunityVersions: boolean;
    },
): FactionStatRow[] {
    const resolver = createFactionResolver(chains);
    const chainById = new Map(chains.map((c) => [c.id, c]));

    interface SubAcc {
        id: string;
        createdAt: string | null;
        adopted: boolean;
        isLatest: boolean;
        items: EnrichedSeat[];
    }

    interface Acc {
        key: string;
        factionId: FactionId;
        name: string;
        version: FactionVersion;
        author: string | null;
        adopted: boolean;
        offered: number;
        tablePicks: number;
        items: EnrichedSeat[];
        subs: Map<string, SubAcc>;
    }

    const map = new Map<string, Acc>();

    const keyFor = (fid: FactionId, ver: FactionVersion, fallbackName?: string): {
        key: string;
        displayId: FactionId;
        name: string;
        author: string | null;
        adopted: boolean;
        skipLatestOnly: boolean;
        subMeta: { id: string; createdAt: string | null; adopted: boolean; isLatest: boolean };
    } => {
        if (ver === "community") {
            const info = resolver.resolveCommunity(fid, fallbackName);
            const useMerged = opts.mergeCommunityVersions;
            return {
                key: useMerged ? `comm:${info.groupKey}` : `comm:${fid}`,
                displayId: useMerged ? info.latestId : fid,
                name: useMerged ? info.name : (chainById.get(fid)?.name ?? fallbackName ?? info.name),
                author: info.author,
                adopted: useMerged ? info.adopted : (chainById.get(fid)?.adopted ?? info.adopted),
                skipLatestOnly: !useMerged && !info.isLatestVersion,
                subMeta: {
                    id: fid,
                    createdAt: info.versionCreatedAt,
                    adopted: chainById.get(fid)?.adopted ?? info.adopted,
                    isLatest: info.isLatestVersion,
                },
            };
        }
        // 官方与强化包在日常对比中按实际生效版本分开或保留标签
        return {
            key: `off:${fid}@${ver}`,
            displayId: fid,
            name: factionName(fid),
            author: null,
            adopted: true,
            skipLatestOnly: false,
            subMeta: { id: fid, createdAt: null, adopted: true, isLatest: true },
        };
    };

    const ensure = (info: ReturnType<typeof keyFor>, ver: FactionVersion): Acc => {
        let cur = map.get(info.key);
        if (!cur) {
            cur = {
                key: info.key,
                factionId: info.displayId,
                name: info.name,
                version: ver,
                author: info.author,
                adopted: info.adopted,
                offered: 0,
                tablePicks: 0,
                items: [],
                subs: new Map(),
            };
            map.set(info.key, cur);
        }
        return cur;
    };

    for (const g of sample.games) {
        const seenPoolKeys = new Set<string>();
        for (const fid of g.pool.factions) {
            const ver = effectivePoolFactionVersion(fid, g.switches);
            if (opts.mode === "community" && ver !== "community") continue;
            const info = keyFor(fid, ver);
            if (info.skipLatestOnly) continue;
            if (seenPoolKeys.has(info.key)) continue;
            seenPoolKeys.add(info.key);
            ensure(info, ver).offered += 1;
        }
        for (const s of g.seats) {
            if (opts.mode === "community" && s.factionVer !== "community") continue;
            const info = keyFor(s.faction, s.factionVer, s.factionName);
            if (info.skipLatestOnly) continue;
            ensure(info, s.factionVer).tablePicks += 1;
        }
    }

    for (const item of sample.seats) {
        const s = item.seat;
        if (opts.mode === "community" && s.factionVer !== "community") continue;
        const info = keyFor(s.faction, s.factionVer, s.factionName);
        if (info.skipLatestOnly) continue;
        const acc = ensure(info, s.factionVer);
        acc.items.push(item);

        if (s.factionVer === "community") {
            let sub = acc.subs.get(info.subMeta.id);
            if (!sub) {
                sub = { ...info.subMeta, items: [] };
                acc.subs.set(info.subMeta.id, sub);
            }
            sub.items.push(item);
        }
    }

    const rows: FactionStatRow[] = [];
    for (const acc of map.values()) {
        if (acc.version === "community" && opts.adoptedOnly && !acc.adopted) continue;
        if (acc.items.length === 0 && acc.offered === 0) continue;

        const scores = acc.items.map((x) => x.seat.total).sort((a, b) => a - b);
        const draftSteps = acc.items
            .map((x) => x.seat.draftStep.faction)
            .filter((v): v is number => v !== undefined);

        let best: EnrichedSeat | null = null;
        for (const it of acc.items) {
            if (best === null || it.seat.total > best.seat.total) best = it;
        }

        let bd: ScoreBreakdownAvg | null = null;
        if (acc.items.length > 0) {
            const n = acc.items.length;
            const sum = { game: 0, area: 0, secondArea: 0, science: 0, resources: 0, chrono: 0 };
            for (const { seat } of acc.items) {
                sum.game += seat.breakdown.game;
                sum.area += seat.breakdown.area;
                sum.secondArea += seat.breakdown.secondArea;
                sum.science += seat.breakdown.science;
                sum.resources += seat.breakdown.resources;
                sum.chrono += seat.breakdown.chrono;
            }
            bd = {
                game: sum.game / n,
                area: sum.area / n,
                secondArea: sum.secondArea / n,
                science: sum.science / n,
                resources: sum.resources / n,
                chrono: sum.chrono / n,
            };
        }

        const subList = [...acc.subs.values()]
            .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))
            .map((sub, idx): FactionSubVersionStat => ({
                id: sub.id,
                label: sub.id.startsWith("c-")
                    ? "早期内置版"
                    : sub.isLatest ? `当前最新版（v${idx + 1}）` : `历史版本 v${idx + 1}`,
                createdAt: sub.createdAt,
                adopted: sub.adopted,
                isLatest: sub.isLatest,
                plays: sub.items.length,
                meanScore: meanOf(sub.items.map((x) => x.seat.total)),
                delta: meanOf(sub.items.map((x) => x.delta)),
                winRate: sub.items.length > 0 ? sub.items.filter((x) => x.isWin).length / sub.items.length : null,
            }));

        rows.push({
            key: acc.key,
            factionId: acc.factionId,
            name: acc.name,
            version: acc.version,
            versionLabel: VERSION_BADGE_LABEL[acc.version],
            author: acc.author,
            adopted: acc.adopted,
            offered: acc.offered,
            tablePicks: acc.tablePicks,
            tablePickRate: acc.offered > 0 ? acc.tablePicks / acc.offered : null,
            plays: acc.items.length,
            avgDraftStep: meanOf(draftSteps),
            meanScore: meanOf(scores),
            medianScore: quantile(scores, 0.5),
            stdDev: stdDevOf(scores),
            delta: meanOf(acc.items.map((x) => x.delta)),
            maxScore: scores.length > 0 ? scores[scores.length - 1] : null,
            bestCode: best?.game.code ?? null,
            wins: acc.items.filter((x) => x.isWin).length,
            winRate: acc.items.length > 0 ? acc.items.filter((x) => x.isWin).length / acc.items.length : null,
            placementMean: meanOf(acc.items.map((x) => x.placement)),
            breakdown: bd,
            directFactionVp: meanOf(acc.items.map((x) => x.seat.directVp.faction)),
            subVersions: subList.length > 1 ? subList : [],
        });
    }

    return rows;
}

export interface OfficialMatrixCell {
    supported: boolean;
    plays: number;
    meanScore: number | null;
    delta: number | null;
    winRate: number | null;
}

export interface OfficialFactionMatrixRow {
    factionId: OfficialFactionId;
    name: string;
    isExpansion: boolean;
    totalPlays: number;
    official: OfficialMatrixCell; // official + enhanced
    luorui: OfficialMatrixCell;
    pyc: OfficialMatrixCell;
}

export function computeOfficialVersionMatrix(sample: FilteredSampleSet): OfficialFactionMatrixRow[] {
    const allIds: OfficialFactionId[] = [...FACTION_IDS, ...EXPANSION_FACTION_IDS];
    const expSet = new Set<string>(EXPANSION_FACTION_IDS);

    const buckets = new Map<string, EnrichedSeat[]>();
    for (const item of sample.seats) {
        const fid = item.seat.faction;
        const ver = item.seat.factionVer;
        if (ver === "community") continue;
        const col = ver === "luorui" ? "luorui" : ver === "pyc" ? "pyc" : "official";
        const key = `${fid}:${col}`;
        const list = buckets.get(key) ?? [];
        list.push(item);
        buckets.set(key, list);
    }

    const cellOf = (fid: OfficialFactionId, col: "official" | "luorui" | "pyc", supported: boolean): OfficialMatrixCell => {
        const list = buckets.get(`${fid}:${col}`) ?? [];
        return {
            supported,
            plays: list.length,
            meanScore: meanOf(list.map((x) => x.seat.total)),
            delta: meanOf(list.map((x) => x.delta)),
            winRate: list.length > 0 ? list.filter((x) => x.isWin).length / list.length : null,
        };
    };

    return allIds.map((fid) => {
        const isExp = expSet.has(fid);
        const hasLuorui = (!isExp && fid !== "inventors" && fid !== "philosophers") || DIY_EXPANSION_FACTIONS[fid] !== undefined;
        const hasPyc = PYC_FACTIONS[fid] !== undefined;
        const official = cellOf(fid, "official", true);
        const luorui = cellOf(fid, "luorui", hasLuorui);
        const pyc = cellOf(fid, "pyc", hasPyc);
        return {
            factionId: fid,
            name: factionName(fid),
            isExpansion: isExp,
            totalPlays: official.plays + luorui.plays + pyc.plays,
            official,
            luorui,
            pyc,
        };
    });
}

// ---------- 3. 各开关环境横向对比 ----------

export interface SwitchEnvironmentRow {
    key: string;
    label: string;
    group: "base" | "ext" | "diy" | "combo";
    games: number;
    seats: number;
    meanScore: number | null;
    medianScore: number | null;
    winnerMean: number | null;
    spreadMean: number | null; // 头名与末名平均分差
    breakdown: ScoreBreakdownAvg | null;
    avgCities: number | null;
    avgArea: number | null;
    avgScience: number | null;
    medianSteps: number | null;
    medianMinutes: number | null;
}

function summarizeEnvGroup(
    key: string,
    label: string,
    group: SwitchEnvironmentRow["group"],
    games: readonly PublicEndedGame[],
    scope: SeatScope,
): SwitchEnvironmentRow {
    const seats: PublicEndedSeat[] = [];
    const winnerScores: number[] = [];
    const spreads: number[] = [];
    for (const g of games) {
        const sorted = g.seats.map((s) => s.total).sort((a, b) => b - a);
        if (sorted.length > 0) {
            winnerScores.push(sorted[0]);
            spreads.push(sorted[0] - sorted[sorted.length - 1]);
        }
        for (const s of g.seats) {
            if (seatEligible(g, s, scope)) seats.push(s);
        }
    }

    const totals = seats.map((s) => s.total).sort((a, b) => a - b);
    const stepsSorted = games.map((g) => g.steps).sort((a, b) => a - b);
    const minsSorted = games.map((g) => g.minutes).filter((m): m is number => m !== null).sort((a, b) => a - b);

    let bd: ScoreBreakdownAvg | null = null;
    if (seats.length > 0) {
        const n = seats.length;
        const acc = { game: 0, area: 0, secondArea: 0, science: 0, resources: 0, chrono: 0 };
        for (const s of seats) {
            acc.game += s.breakdown.game;
            acc.area += s.breakdown.area;
            acc.secondArea += s.breakdown.secondArea;
            acc.science += s.breakdown.science;
            acc.resources += s.breakdown.resources;
            acc.chrono += s.breakdown.chrono;
        }
        bd = {
            game: acc.game / n,
            area: acc.area / n,
            secondArea: acc.secondArea / n,
            science: acc.science / n,
            resources: acc.resources / n,
            chrono: acc.chrono / n,
        };
    }

    return {
        key,
        label,
        group,
        games: games.length,
        seats: seats.length,
        meanScore: meanOf(totals),
        medianScore: quantile(totals, 0.5),
        winnerMean: meanOf(winnerScores),
        spreadMean: meanOf(spreads),
        breakdown: bd,
        avgCities: meanOf(seats.map((s) => s.dev.cities)),
        avgArea: meanOf(seats.map((s) => s.dev.area)),
        avgScience: meanOf(seats.map((s) => s.dev.science)),
        medianSteps: quantile(stepsSorted, 0.5),
        medianMinutes: quantile(minsSorted, 0.5),
    };
}

function comboLabelOf(sw: PublicGameSwitches): string {
    const parts: string[] = [];
    if (sw.rebuild) parts.push(sw.secondFinalScore ? "拆城与重建+第2终局" : "拆城与重建");
    else if (sw.ships) parts.push(sw.secondFinalScore ? "船扩+第2终局" : "船扩");
    else if (sw.expansion) parts.push("过去与未来");
    else parts.push("基础版图池");

    if (sw.luorui && sw.pyc) parts.push("洛瑞+pyc");
    else if (sw.pyc) parts.push(DIY_SET_NAME.pyc);
    else if (sw.luorui) parts.push(DIY_SET_NAME.luorui);
    else parts.push("官方派系");

    if (sw.community) parts.push("民间派系");
    if (sw.diyPalaces) parts.push("DIY 宫殿");
    return parts.join(" + ");
}

export function computeSwitchEnvironments(sample: FilteredSampleSet, scope: SeatScope): {
    bySwitch: SwitchEnvironmentRow[];
    byCombo: SwitchEnvironmentRow[];
} {
    const games = sample.games;
    const defs: { key: string; label: string; group: "base" | "ext" | "diy"; pred: (g: PublicEndedGame) => boolean }[] = [
        { key: "vanilla", label: "纯官方基础（未开扩展与 DIY）", group: "base", pred: (g) => isPureVanilla(g.switches) },
        { key: "expansion", label: "过去与未来扩展（含随船扩/拆城开启）", group: "ext", pred: (g) => g.switches.expansion },
        { key: "rebuild", label: "拆城与重建（自制扩展）", group: "ext", pred: (g) => g.switches.rebuild === true },
        { key: "ships", label: "船扩（帆船与贸易）", group: "ext", pred: (g) => g.switches.ships },
        { key: "secondFinalScore", label: "第 2 终局计分（第二大链）", group: "ext", pred: (g) => g.switches.secondFinalScore },
        { key: "luorui", label: DIY_SET_NAME.luorui, group: "diy", pred: (g) => g.switches.luorui },
        { key: "pyc", label: DIY_SET_NAME.pyc, group: "diy", pred: (g) => g.switches.pyc },
        { key: "community", label: "民间派系（开启局）", group: "diy", pred: (g) => g.switches.community },
        { key: "diyPalaces", label: "DIY 宫殿（开启局）", group: "diy", pred: (g) => g.switches.diyPalaces },
        { key: "officialPick", label: "自选官方派系（禁用部分官方）", group: "diy", pred: (g) => g.switches.officialPick },
    ];

    const bySwitch = defs.map((d) => summarizeEnvGroup(d.key, d.label, d.group, games.filter(d.pred), scope));

    const comboGroups = new Map<string, PublicEndedGame[]>();
    for (const g of games) {
        const label = comboLabelOf(g.switches);
        const list = comboGroups.get(label) ?? [];
        list.push(g);
        comboGroups.set(label, list);
    }
    const byCombo = [...comboGroups.entries()]
        .sort((a, b) => b[1].length - a[1].length)
        .map(([label, list]) => summarizeEnvGroup(`combo:${label}`, label, "combo", list, scope));

    return { bySwitch, byCombo };
}

// ---------- 4. 其他核心配件（规划板 / 开局奖励板 / 创新板块 / 能力板块 / 船厂技能） ----------

export type OtherComponentKind = "planning" | "bonus" | "innovation" | "competency" | "shipSkill";

export interface ComponentStatRow {
    key: string;
    name: string;
    note: string;
    detailLines: string[];
    versionTag: string | null;
    color?: string;
    img?: string;
    thumbShape: "tile" | "tall" | "square";
    offered: number;
    tablePicks: number;
    tablePickRate: number | null;
    picks: number;
    avgDraftStep: number | null;
    /** 船厂技能专属：船厂建出率 */
    buildRate: number | null;
    meanScore: number | null;
    medianScore: number | null;
    delta: number | null;
    /** 创新板块 / 能力板块专属：该板块场均直接贡献 VP */
    directVpMean: number | null;
    wins: number;
    winRate: number | null;
}

export function computeOtherComponentStats(
    sample: FilteredSampleSet,
    kind: OtherComponentKind,
): ComponentStatRow[] {
    interface Acc {
        key: string;
        name: string;
        note: string;
        detailLines: string[];
        versionTag: string | null;
        color?: string;
        img?: string;
        thumbShape: "tile" | "tall" | "square";
        offered: number;
        tablePicks: number;
        items: EnrichedSeat[];
        directVps: number[];
        builtCount: number;
        draftSteps: number[];
    }

    const map = new Map<string, Acc>();
    const ensure = (
        key: string,
        meta: Pick<Acc, "name" | "note" | "detailLines" | "versionTag" | "color" | "img" | "thumbShape">,
    ): Acc => {
        let cur = map.get(key);
        if (!cur) {
            cur = { ...meta, key, offered: 0, tablePicks: 0, items: [], directVps: [], builtCount: 0, draftSteps: [] };
            map.set(key, cur);
        }
        return cur;
    };

    if (kind === "planning") {
        for (const id of PLANNING_IDS) {
            const pLines = planningDetailLines(id);
            ensure(id, {
                name: `${TERRAIN_NAME[id]}规划板`,
                note: pLines[0],
                detailLines: pLines,
                versionTag: null,
                color: TERRAIN_COLOR[id],
                img: assetUrl("planning", id),
                thumbShape: "tile",
            });
        }
        for (const g of sample.games) {
            for (const pid of new Set(g.pool.plannings)) map.get(pid)!.offered += 1;
            for (const s of g.seats) map.get(s.planning)!.tablePicks += 1;
        }
        for (const item of sample.seats) {
            const acc = map.get(item.seat.planning)!;
            acc.items.push(item);
            if (item.seat.draftStep.planning !== undefined) acc.draftSteps.push(item.seat.draftStep.planning);
        }
    } else if (kind === "bonus") {
        const keyOf = (id: BonusTileId, sw: PublicGameSwitches) => {
            const isShipMod = sw.ships && id === "bigBuildingsPass";
            const isDiyMod = !isShipMod && sw.diyTiles && id in DIY_BONUS_TILES;
            const key = isShipMod ? `${id}@ship` : isDiyMod ? `${id}@diy` : id;
            const info = bonusTileLabel(id, { diyTiles: sw.diyTiles, ships: sw.ships });
            const versionTag = isShipMod ? "船扩版" : isDiyMod ? "DIY 改版" : null;
            return {
                key,
                name: versionTag ? `${info.short}（${versionTag}）` : info.short,
                note: info.text,
                detailLines: info.text.split("；"),
                versionTag,
                img: assetUrl(bonusArt({ diyTiles: sw.diyTiles, ships: sw.ships }, id), id),
                thumbShape: "tall" as const,
            };
        };
        for (const g of sample.games) {
            const seen = new Set<string>();
            for (const bid of g.pool.bonuses) {
                const m = keyOf(bid, g.switches);
                if (seen.has(m.key)) continue;
                seen.add(m.key);
                ensure(m.key, m).offered += 1;
            }
            for (const s of g.seats) {
                if (s.openBonus === null) continue;
                const m = keyOf(s.openBonus, g.switches);
                ensure(m.key, m).tablePicks += 1;
            }
        }
        for (const item of sample.seats) {
            if (item.seat.openBonus === null) continue;
            const m = keyOf(item.seat.openBonus, item.game.switches);
            const acc = ensure(m.key, m);
            acc.items.push(item);
            if (item.seat.draftStep.bonus !== undefined) acc.draftSteps.push(item.seat.draftStep.bonus);
        }
    } else if (kind === "shipSkill") {
        for (const id of SHIP_SKILL_IDS) {
            const def = SHIP_SKILLS[id];
            ensure(id, {
                name: `${id} ${def.name}`,
                note: def.text,
                detailLines: [...def.text.split("；"), "船厂建好后可触发 1x 奖励与持续/特殊行动效果"],
                versionTag: "船扩",
                img: shipSkillUrl(id),
                thumbShape: "tall",
            });
        }
        for (const g of sample.games) {
            for (const sid of new Set<ShipSkillId>(g.pool.shipSkills)) {
                const acc = map.get(sid);
                if (acc) acc.offered += 1;
            }
            for (const s of g.seats) {
                if (s.shipSkill && map.has(s.shipSkill)) map.get(s.shipSkill)!.tablePicks += 1;
            }
        }
        for (const item of sample.seats) {
            const sid = item.seat.shipSkill;
            if (!sid || !map.has(sid)) continue;
            const acc = map.get(sid)!;
            acc.items.push(item);
            if (item.seat.shipyardBuilt) acc.builtCount += 1;
            if (item.seat.draftStep.shipSkill !== undefined) acc.draftSteps.push(item.seat.draftStep.shipSkill);
        }
    } else if (kind === "innovation") {
        const keyOf = (id: InnovationId, sw: PublicGameSwitches) => {
            const hasDiyDiff = id in INNOVATION_LABEL_BASE;
            const useDiy = sw.diyBalance && hasDiyDiff;
            const info = innovationLabel(id, { diyBalance: useDiy });
            const versionTag = hasDiyDiff ? (useDiy ? "DIY 版" : "基础版") : null;
            return {
                key: useDiy ? `${id}@diy` : id,
                name: versionTag ? `${info.name}（${versionTag}）` : info.name,
                note: info.text,
                detailLines: info.text.split("；"),
                versionTag,
                img: assetUrl(innovationArt({ diyBalance: useDiy, rebuild: sw.rebuild, ships: sw.ships }, id), id),
                thumbShape: "tile" as const,
            };
        };
        for (const g of sample.games) {
            const seen = new Set<string>();
            for (const tid of g.pool.innovations) {
                const m = keyOf(tid, g.switches);
                if (seen.has(m.key)) continue;
                seen.add(m.key);
                ensure(m.key, m).offered += 1;
            }
            for (const s of g.seats) {
                for (const tid of new Set(s.innovations)) {
                    const m = keyOf(tid, g.switches);
                    ensure(m.key, m).tablePicks += 1;
                }
            }
        }
        for (const item of sample.seats) {
            for (const tid of new Set(item.seat.innovations)) {
                const m = keyOf(tid, item.game.switches);
                const acc = ensure(m.key, m);
                acc.items.push(item);
                acc.directVps.push(item.seat.directVp.innov[tid] ?? 0);
            }
        }
    } else if (kind === "competency") {
        const keyOf = (id: CompetencyId, diyTiles: boolean) => {
            const hasDiyDiff = id in DIY_COMPETENCIES;
            const useDiy = diyTiles && hasDiyDiff;
            const info = competencyLabel(id, { diyTiles: useDiy });
            const versionTag = hasDiyDiff ? (useDiy ? "DIY 改版" : "官方版") : null;
            return {
                key: useDiy ? `${id}@diy` : id,
                name: versionTag && info.short === competencyLabel(id, { diyTiles: false }).short
                    ? `${info.short}（${versionTag}）`
                    : info.short,
                note: info.text,
                detailLines: info.text.split("；"),
                versionTag,
                img: assetUrl(competencyArt({ diyTiles: useDiy }, id), id),
                thumbShape: "square" as const,
            };
        };
        for (const g of sample.games) {
            const seen = new Set<string>();
            for (const cid of g.pool.competencies) {
                const m = keyOf(cid, g.switches.diyTiles);
                if (seen.has(m.key)) continue;
                seen.add(m.key);
                ensure(m.key, m).offered += 1;
            }
            // 一局里是否有玩家拿过该能力板（按入池局获取次数或总张数：能力板一局最多多张，这里统计被获取的总人次）
            for (const s of g.seats) {
                for (const cid of new Set(s.competencies)) {
                    const m = keyOf(cid, g.switches.diyTiles);
                    ensure(m.key, m).tablePicks += 1;
                }
            }
        }
        for (const item of sample.seats) {
            for (const cid of new Set(item.seat.competencies)) {
                const m = keyOf(cid, item.game.switches.diyTiles);
                const acc = ensure(m.key, m);
                acc.items.push(item);
                acc.directVps.push(item.seat.directVp.comp[cid] ?? 0);
            }
        }
    }

    return [...map.values()]
        .filter((acc) => kind === "planning" || kind === "shipSkill" || acc.offered > 0 || acc.items.length > 0)
        .map((acc): ComponentStatRow => {
            const scores = acc.items.map((x) => x.seat.total).sort((a, b) => a - b);
            return {
                key: acc.key,
                name: acc.name,
                note: acc.note,
                detailLines: acc.detailLines,
                versionTag: acc.versionTag,
                color: acc.color,
                img: acc.img,
                thumbShape: acc.thumbShape,
                offered: acc.offered,
                tablePicks: acc.tablePicks,
                tablePickRate: acc.offered > 0 ? acc.tablePicks / acc.offered : null,
                picks: acc.items.length,
                avgDraftStep: meanOf(acc.draftSteps),
                buildRate: kind === "shipSkill" && acc.items.length > 0 ? acc.builtCount / acc.items.length : null,
                meanScore: meanOf(scores),
                medianScore: quantile(scores, 0.5),
                delta: meanOf(acc.items.map((x) => x.delta)),
                directVpMean: acc.directVps.length > 0 ? meanOf(acc.directVps) : null,
                wins: acc.items.filter((x) => x.isWin).length,
                winRate: acc.items.length > 0 ? acc.items.filter((x) => x.isWin).length / acc.items.length : null,
            };
        });
}
