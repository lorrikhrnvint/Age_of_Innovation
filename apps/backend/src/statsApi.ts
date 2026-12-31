// 公开数据统计接口（首页/顶部导航「数据统计」Tab）：仅聚合已打完（status === "ended"）的对局，
// 不含玩家昵称、账户编号、座位令牌及未完结房间信息；未开启旁观的对局隐去房间码。
//
// 已完结对局的局面与步数不会再变化，重放结果持久化缓存在 SQLite 的 game_stats_cache 表中：
// 服务器重启后无需把几千局重新重放一遍，仅对新增或步数发生变化的对局做增量计算。
import express, { type Application } from "express";
import {
    DISCIPLINES, activePalace, applyMove, createGame, expansionEnabled, factionVersion, innovationDef,
    largestArea, shipsEnabled, structuresOn, validateMove,
    type BonusTileId, type CompetencyId, type DiySet, type FactionId, type FactionVersion,
    type GameState, type InnovationId, type PalaceTileId, type PlanningId, type Seat,
    type SecondFinalScoreId, type SetupOptions, type ShipSkillId,
} from "@aoi/engine/aoi";
import { customFactionName, registerCustomFactions } from "./community.js";
import { accounts as defaultAccounts, type AccountStore } from "./accounts/accountStore.js";
import { SESSION_HEADER, siteGuard } from "./accounts/accountApi.js";
import { store as defaultStore, type GameStore } from "./rooms/store.js";

/** 统计快照结构版本；规则引擎版本或统计字段变化时自动重算 */
const STATS_SCHEMA_VERSION = 1;

export type SeatActorKind = "human" | "ai" | "random";
export type AiTier = "vnextV3" | "fastV14" | "nnExp" | "nnBase" | "nn" | "plus" | "ai";
export type SetupModeKind = "sets" | "draft" | "draftAll";

export interface PublicGameSwitches {
    ships: boolean;
    secondFinalScore: boolean;
    secondFinalTile: SecondFinalScoreId | null;
    rebuild?: boolean;
    expansion: boolean;
    enhanced: boolean;
    diyBalance: boolean;
    diyTiles: boolean;
    luorui: boolean;
    pyc: boolean;
    officialPick: boolean;
    community: boolean;
    diyPalaces: boolean;
}

export interface PublicGamePool {
    factions: FactionId[];
    palaces: PalaceTileId[];
    plannings: PlanningId[];
    bonuses: BonusTileId[];
    shipSkills: ShipSkillId[];
    innovations: InnovationId[];
    competencies: CompetencyId[];
}

export interface PublicSeatDraftStep {
    faction?: number;
    palace?: number;
    planning?: number;
    bonus?: number;
    shipSkill?: number;
}

export interface PublicEndedSeat {
    seat: Seat;
    /** 第 1 轮起始行动顺位（1..N） */
    startOrder: number;
    /** human：真人；ai：正规 AI（AI / AI+ / NN / NN-Base）；random：早期随机电脑（含无视资源/轨道开关） */
    kind: SeatActorKind;
    aiTier?: AiTier;
    faction: FactionId;
    factionVer: FactionVersion;
    /** 自制派系（u-…）在该局快照中的名字（即使后来被删也能显示中文名） */
    factionName?: string;
    planning: PlanningId;
    palace: PalaceTileId | null;
    /** 终局前是否实际建出宫殿使宫殿板块生效 */
    palaceBuilt: boolean;
    openBonus: BonusTileId | null;
    shipSkill: ShipSkillId | null;
    /** 终局前场上是否建有船厂（个人船厂或中立船坞） */
    shipyardBuilt: boolean;
    innovations: InnovationId[];
    competencies: CompetencyId[];
    /** 轮抽局中各类配件在第几手被该玩家拿走（从 1 开始计数） */
    draftStep: PublicSeatDraftStep;
    /** 终局总分 */
    total: number;
    /** 终局计分拆解 */
    breakdown: {
        game: number;
        area: number;
        secondArea: number;
        science: number;
        resources: number;
        chrono: number;
    };
    /** 局内事件归因的直接得分（宫殿、派系能力、各创新板块、各能力板块） */
    directVp: {
        palace: number;
        faction: number;
        innov: Partial<Record<InnovationId, number>>;
        comp: Partial<Record<CompetencyId, number>>;
    };
    /** 终局盘面发育指标 */
    dev: {
        cities: number;
        area: number;
        science: number;
    };
}

export interface PublicEndedGame {
    /** 允许旁观的对局带房间码（可点进回放），不允许旁观的置为 null */
    code: string | null;
    createdAt: string;
    minutes: number | null;
    steps: number;
    playerCount: number;
    humanCount: number;
    mapId: string;
    mode: SetupModeKind;
    reverse: boolean;
    switches: PublicGameSwitches;
    pool: PublicGamePool;
    seats: PublicEndedSeat[];
}

/** 派系工坊里的自制派系版本链元数据（供统计页聚合历代版本、过滤已收录/未收录、绘制缩略图与悬停能力详情） */
export interface PublicFactionChainItem {
    id: string;
    name: string;
    author: string;
    adopted: boolean;
    supersededBy: string | null;
    /** 沿 superseded_by 指向的最新版本编号（自身即为最新时等于 id） */
    latestId: string;
    createdAt: string;
    /** 派系记录数据：登录用户包含完整 art（可现画派系板缩略图）；未登录访客将 art 置为 null（仅用于前端生成能力文字与占位图） */
    record?: unknown;
}

export interface PublicStatsResponse {
    games: PublicEndedGame[];
    factions: PublicFactionChainItem[];
}

function iso(sqliteTime: string): string {
    return sqliteTime.includes("T") ? sqliteTime : `${sqliteTime.replace(" ", "T")}Z`;
}

function diySetsUsed(options: Pick<SetupOptions, "diyBalance" | "diyFactions">): DiySet[] {
    if (options.diyFactions === undefined) return options.diyBalance === true ? ["luorui"] : [];
    const used = Object.values(options.diyFactions);
    return (["luorui", "pyc"] as const).filter((s) => used.includes(s));
}

const FINAL_VP_REASONS = new Set(["finalArea", "finalSecondArea", "finalScience", "finalResources", "finalChrono"]);

/** 重放单局，若正常完结（finalScores !== null）则产出脱敏统计记录 */
function computeForGame(
    gameStore: GameStore,
    code: string,
    createdAtSql: string,
    lastMoveAtSql: string | null,
): { status: "ended"; stats: Omit<PublicEndedGame, "code"> } | { status: "playing" | "broken" } {
    const saved = gameStore.load(code);
    if (saved === null) return { status: "broken" };

    let initState: GameState;
    try {
        registerCustomFactions(saved.options.customFactions);
        initState = createGame(saved.options, saved.seed, saved.contractVersion);
    } catch {
        return { status: "broken" };
    }

    const isDraft = saved.options.setupMode.kind === "draft";
    const pool: PublicGamePool = {
        factions: isDraft ? [...initState.board.draft!.faction] : initState.board.setupSets.map((s) => s.faction),
        palaces: isDraft ? [...initState.board.draft!.palaceTile] : [...initState.board.palaceTilesAvailable],
        plannings: isDraft ? [...initState.board.draft!.planning] : initState.board.setupSets.map((s) => s.planning),
        bonuses: isDraft ? [...initState.board.draft!.bonusTile] : initState.board.setupSets.map((s) => s.bonusTile),
        shipSkills: [...(initState.board.shipSkills ?? [])],
        innovations: initState.board.innovationDisplay.map((s) => s.tile),
        competencies: (Object.entries(initState.board.competenciesLeft) as [CompetencyId, number | undefined][])
            .filter(([, n]) => (n ?? 0) > 0)
            .map(([id]) => id),
    };
    const startTurnOrder = [...initState.turnOrder];
    const universityIncomeVp = innovationDef("university", initState.options).income?.vp ?? 0;

    let state = initState;
    let draftPickSeq = 0;
    const draftStepBySeat = new Map<Seat, PublicSeatDraftStep>();
    const palaceVpBySeat = new Map<Seat, number>();
    const factionVpBySeat = new Map<Seat, number>();
    const innovVpBySeat = new Map<Seat, Partial<Record<InnovationId, number>>>();
    const compVpBySeat = new Map<Seat, Partial<Record<CompetencyId, number>>>();
    const liveComps = new Map<Seat, Set<CompetencyId>>();
    const liveInnovs = new Map<Seat, Set<InnovationId>>();
    const liveCities = new Map<Seat, number>();

    const addInnovVp = (seat: Seat, tile: InnovationId, vp: number) => {
        const cur = innovVpBySeat.get(seat) ?? {};
        cur[tile] = (cur[tile] ?? 0) + vp;
        innovVpBySeat.set(seat, cur);
    };
    const addCompVp = (seat: Seat, tile: CompetencyId, vp: number) => {
        const cur = compVpBySeat.get(seat) ?? {};
        cur[tile] = (cur[tile] ?? 0) + vp;
        compVpBySeat.set(seat, cur);
    };

    for (const { seat, move: m } of saved.moves) {
        if (m.t === "decide" && m.choice.kind === "draftPick") {
            draftPickSeq++;
            const rec = draftStepBySeat.get(seat) ?? {};
            const cat = m.choice.item.category;
            if (cat === "faction") rec.faction = draftPickSeq;
            else if (cat === "palaceTile") rec.palace = draftPickSeq;
            else if (cat === "planning") rec.planning = draftPickSeq;
            else if (cat === "bonusTile") rec.bonus = draftPickSeq;
            else if (cat === "shipSkill") rec.shipSkill = draftPickSeq;
            draftStepBySeat.set(seat, rec);
        }

        let applied;
        try {
            const problem = validateMove(state, seat, m);
            if (problem !== null) return { status: "broken" };
            applied = applyMove(state, seat, m);
        } catch {
            return { status: "broken" };
        }
        state = applied.state;

        let stepCompTile: CompetencyId | null = null;
        let stepInnovTile: InnovationId | null = null;
        const stepHasScholarSent = applied.events.some((ev) => ev.type === "scholarSent");
        const stepHasShipTraded = applied.events.some((ev) => ev.type === "shipTraded");
        const stepHasColonise = applied.events.some((ev) => ev.type === "shipReturned" && ev.forBuild === true);

        for (const e of applied.events) {
            if (e.type === "tileTaken") {
                if (e.kind === "city") {
                    liveCities.set(e.seat, (liveCities.get(e.seat) ?? 0) + 1);
                } else if (e.kind === "competency") {
                    const tile = e.tile as CompetencyId;
                    stepCompTile = tile;
                    const set = liveComps.get(e.seat) ?? new Set<CompetencyId>();
                    set.add(tile);
                    liveComps.set(e.seat, set);
                } else if (e.kind === "innovation") {
                    const tile = e.tile as InnovationId;
                    stepInnovTile = tile;
                    const set = liveInnovs.get(e.seat) ?? new Set<InnovationId>();
                    set.add(tile);
                    liveInnovs.set(e.seat, set);
                }
            } else if (e.type === "resources") {
                const vp = e.delta.vp ?? 0;
                if (vp === 0 || FINAL_VP_REASONS.has(e.reason)) continue;

                if (
                    e.reason === "palaceBonus" ||
                    e.reason === "palaceAction" ||
                    e.reason === "palacePass" ||
                    e.reason === "palaceLevels" ||
                    e.reason === "flight"
                ) {
                    palaceVpBySeat.set(e.seat, (palaceVpBySeat.get(e.seat) ?? 0) + vp);
                } else if (e.reason === "faction" || e.reason === "tunnel" || e.reason === "futuristProfit") {
                    factionVpBySeat.set(e.seat, (factionVpBySeat.get(e.seat) ?? 0) + vp);
                } else if (e.reason === "competencyBonus") {
                    const tile = stepCompTile ?? (m.t === "decide" && m.choice.kind === "competency" ? m.choice.tile : null);
                    if (tile !== null) addCompVp(e.seat, tile, vp);
                } else if (e.reason === "competency") {
                    const tile: CompetencyId | null = stepHasShipTraded ? "shipTradeScore" : stepHasColonise ? "shipColonise" : null;
                    if (tile !== null) addCompVp(e.seat, tile, vp);
                } else if (e.reason === "competencyAction") {
                    const tile: CompetencyId = stepHasScholarSent ? "scholarVp" : stepHasColonise ? "shipColonise" : "borderWorkshopVp";
                    addCompVp(e.seat, tile, vp);
                } else if (e.reason === "competencyCity") {
                    addCompVp(e.seat, "cityVpBook", vp);
                } else if (e.reason === "competencyPass") {
                    const owned = liveComps.get(e.seat);
                    const isPostPassScience = m.t === "decide" && (m.choice.kind === "scienceLevels" || m.choice.kind === "scienceKey");
                    const passTiles = (["passCityVp", "passLowestScience", "shipPassBig", "shipPassTrade"] as CompetencyId[])
                        .filter((t) => owned?.has(t));
                    if (isPostPassScience) {
                        addCompVp(e.seat, "passLowestScience", vp);
                    } else if (passTiles.length === 1) {
                        addCompVp(e.seat, passTiles[0], vp);
                    } else if (owned?.has("passCityVp") && owned?.has("passLowestScience") && passTiles.length === 2) {
                        const cityPart = Math.min(vp, 2 * (liveCities.get(e.seat) ?? 0));
                        const sciPart = vp - cityPart;
                        if (cityPart > 0) addCompVp(e.seat, "passCityVp", cityPart);
                        if (sciPart > 0) addCompVp(e.seat, "passLowestScience", sciPart);
                    }
                } else if (e.reason === "innovationBonus") {
                    const tile = stepInnovTile ?? (m.t === "developInnovation" ? m.tile : null);
                    if (tile !== null) addInnovVp(e.seat, tile, vp);
                } else if (e.reason === "innovationPass") {
                    addInnovVp(e.seat, "tradingRoutes", vp);
                } else if (e.reason === "innovationCity") {
                    addInnovVp(e.seat, "ponteVecchio", vp);
                } else if (e.reason === "specialAction" && m.t === "specialAction") {
                    if (m.source.startsWith("palace:")) {
                        palaceVpBySeat.set(e.seat, (palaceVpBySeat.get(e.seat) ?? 0) + vp);
                    } else if (m.source.startsWith("competency:")) {
                        addCompVp(e.seat, m.source.slice("competency:".length) as CompetencyId, vp);
                    } else if (m.source.startsWith("innovation:")) {
                        addInnovVp(e.seat, m.source.slice("innovation:".length) as InnovationId, vp);
                    }
                } else if (e.reason === "income") {
                    let rem = vp;
                    const comps = liveComps.get(e.seat);
                    if (comps?.has("incomeVpCoins") && rem > 0) {
                        const part = Math.min(rem, 3);
                        addCompVp(e.seat, "incomeVpCoins", part);
                        rem -= part;
                    }
                    const innovs = liveInnovs.get(e.seat);
                    if (innovs?.has("university") && universityIncomeVp > 0 && rem > 0) {
                        const part = Math.min(rem, universityIncomeVp);
                        addInnovVp(e.seat, "university", part);
                        rem -= part;
                    }
                }
            }
        }
    }

    if (state.finalScores === null) return { status: "playing" };

    const opts = saved.options;
    const ships = shipsEnabled(opts, saved.contractVersion);
    const exp = expansionEnabled(opts, saved.contractVersion);
    const diySets = diySetsUsed(opts);
    const mode: SetupModeKind = opts.setupMode.kind === "sets"
        ? "sets"
        : (opts.setupMode.all === true ? "draftAll" : "draft");
    const reverse = opts.setupMode.kind === "draft" && opts.setupMode.order === "reverseSnake";
    const createdIso = iso(createdAtSql);
    const lastIso = lastMoveAtSql !== null ? iso(lastMoveAtSql) : null;
    const minutes = lastIso !== null
        ? Math.max(0, Math.round((new Date(lastIso).getTime() - new Date(createdIso).getTime()) / 60000))
        : null;
    const humanCount = saved.seats.filter((s) => s.bot !== true).length;

    const seats: PublicEndedSeat[] = state.finalScores
        .slice()
        .sort((a, b) => a.seat - b.seat)
        .map((fs) => {
            const p = state.players[fs.seat];
            const savedSeat = saved.seats.find((s) => s.seat === fs.seat);
            const isBot = savedSeat?.bot === true;
            const hasFreeSwitch = p.free?.resources === true || p.free?.tracks === true;
            const isFormalAi = Boolean(
                isBot &&
                !hasFreeSwitch &&
                (savedSeat?.vnextV3 || savedSeat?.fastV14 || savedSeat?.nnExp || savedSeat?.nnBase || savedSeat?.nn || savedSeat?.plus || savedSeat?.ai),
            );
            const kind: SeatActorKind = !isBot ? "human" : isFormalAi ? "ai" : "random";
            const aiTier: AiTier | undefined = !isFormalAi
                ? undefined
                : savedSeat?.vnextV3 ? "vnextV3"
                : savedSeat?.fastV14 ? "fastV14"
                : savedSeat?.nnExp ? "nnExp"
                : savedSeat?.nnBase ? "nnBase"
                : savedSeat?.nn ? "nn"
                : savedSeat?.plus ? "plus"
                : "ai";
            const fVer = factionVersion(p.faction, opts);
            const fName = customFactionName(p.faction);
            const openBonus = isDraft
                ? (state.board.draft?.picks[p.seat]?.bonusTile ?? null)
                : (state.board.setupSets.find((s) => s.takenBy === p.seat)?.bonusTile ?? null);
            const shipyardBuilt = p.buildingsLeft.shipyard === 0 ||
                Object.values(state.hexes).some((h) => structuresOn(h).some((st) => st.owner === p.seat && st.type === "shipyard"));
            const sciTotal = DISCIPLINES.reduce((sum, d) => sum + p.science[d], 0);

            return {
                seat: fs.seat,
                startOrder: startTurnOrder.indexOf(fs.seat) + 1,
                kind,
                ...(aiTier !== undefined ? { aiTier } : {}),
                faction: p.faction,
                factionVer: fVer,
                ...(fName !== null ? { factionName: fName } : {}),
                planning: p.planning,
                palace: p.palaceTile,
                palaceBuilt: activePalace(p) !== null,
                openBonus,
                shipSkill: p.shipSkill ?? null,
                shipyardBuilt,
                innovations: [...p.innovations],
                competencies: [...new Set(p.competencies)],
                draftStep: draftStepBySeat.get(fs.seat) ?? {},
                total: fs.total,
                breakdown: {
                    game: fs.breakdown.game ?? 0,
                    area: fs.breakdown.area ?? 0,
                    secondArea: fs.breakdown.secondArea ?? 0,
                    science: fs.breakdown.science ?? 0,
                    resources: fs.breakdown.resources ?? 0,
                    chrono: fs.breakdown.chrono ?? 0,
                },
                directVp: {
                    palace: palaceVpBySeat.get(fs.seat) ?? 0,
                    faction: factionVpBySeat.get(fs.seat) ?? 0,
                    innov: innovVpBySeat.get(fs.seat) ?? {},
                    comp: compVpBySeat.get(fs.seat) ?? {},
                },
                dev: {
                    cities: p.cityTiles.length,
                    area: largestArea(state, fs.seat),
                    science: sciTotal,
                },
            };
        });

    return {
        status: "ended",
        stats: {
            createdAt: createdIso,
            minutes,
            steps: saved.moves.length,
            playerCount: opts.playerCount,
            humanCount,
            mapId: opts.mapId,
            mode,
            reverse,
            switches: {
                ships,
                secondFinalScore: (ships || opts.rebuild === true) && opts.secondFinalScore === true,
                secondFinalTile: state.board.secondFinalScore ?? null,
                rebuild: opts.rebuild === true,
                expansion: exp,
                enhanced: opts.enhanced === true,
                diyBalance: opts.diyBalance === true,
                diyTiles: opts.diyTiles === true,
                luorui: diySets.includes("luorui"),
                pyc: diySets.includes("pyc"),
                officialPick: (opts.excludedFactions?.length ?? 0) > 0,
                community: (opts.communityFactions?.length ?? 0) > 0,
                diyPalaces: (opts.communityPalaces?.length ?? 0) > 0,
            },
            pool,
            seats,
        },
    };
}

/** 读取派系工坊全量版本链元数据（未登录时抹除图片文件名哈希 art，登录时保留以便前端渲染派系板缩略图） */
function loadFactionChains(gameStore: GameStore, accountStore: AccountStore, includeArt: boolean): PublicFactionChainItem[] {
    const rows = gameStore.db.prepare(
        "SELECT id, record, author, owner, adopted, superseded_by, created_at FROM factions ORDER BY created_at ASC, rowid ASC",
    ).all() as {
        id: string;
        record: string;
        author: string;
        owner: string;
        adopted: number;
        superseded_by: string | null;
        created_at: string;
    }[];

    const byId = new Map(rows.map((r) => [r.id, r]));
    const olderOf = new Map<string, { id: string; author: string; created_at: string }>();
    for (const r of rows) {
        if (r.superseded_by !== null) {
            const prev = olderOf.get(r.superseded_by);
            if (prev === undefined || r.created_at < prev.created_at) olderOf.set(r.superseded_by, r);
        }
    }

    const ownerNick = new Map<string, string | null>();
    const nickOf = (ownerId: string) => {
        if (!ownerNick.has(ownerId)) ownerNick.set(ownerId, accountStore.byId(ownerId)?.nickname ?? null);
        return ownerNick.get(ownerId)!;
    };

    return rows.map((r) => {
        let name = r.id;
        let sanitizedRecord: unknown = undefined;
        try {
            const parsed = JSON.parse(r.record) as Record<string, unknown>;
            if (typeof parsed?.name === "string" && parsed.name.trim() !== "") name = parsed.name.trim();
            sanitizedRecord = includeArt ? parsed : { ...parsed, art: null };
        } catch {
            // ignore malformed record
        }

        // 沿 superseded_by 找最新一版
        let latestId = r.id;
        const seenForward = new Set<string>();
        while (true) {
            seenForward.add(latestId);
            const next = byId.get(latestId)?.superseded_by ?? null;
            if (next === null || seenForward.has(next) || !byId.has(next)) break;
            latestId = next;
        }

        // 沿逆向链找第一版作者
        let firstAuthor = r.author;
        let curId = r.id;
        const seenBack = new Set([curId]);
        for (let prev = olderOf.get(curId); prev !== undefined && !seenBack.has(prev.id); prev = olderOf.get(curId)) {
            seenBack.add(prev.id);
            curId = prev.id;
            firstAuthor = prev.author;
        }

        const latestRow = byId.get(latestId) ?? r;
        const ownerName = latestRow.owner !== "" ? nickOf(latestRow.owner) : null;
        const author = ownerName ?? (firstAuthor || r.author || "");

        return {
            id: r.id,
            name,
            author,
            adopted: r.adopted === 1,
            supersededBy: r.superseded_by,
            latestId,
            createdAt: iso(r.created_at),
            ...(sanitizedRecord !== undefined ? { record: sanitizedRecord } : {}),
        };
    });
}

const yieldToOthers = () => new Promise<void>((resolve) => setImmediate(resolve));

interface CacheEntry {
    steps: number;
    status: "ended" | "playing" | "broken";
    stats: Omit<PublicEndedGame, "code"> | null;
}

class PublicStatsCache {
    private readonly gameStore: GameStore;
    private readonly mem = new Map<string, CacheEntry>();
    private loadedFromSql = false;
    private running: Promise<void> | null = null;

    constructor(gameStore: GameStore) {
        this.gameStore = gameStore;
        this.gameStore.db.exec(`
            CREATE TABLE IF NOT EXISTS game_stats_cache (
                code TEXT PRIMARY KEY,
                steps INTEGER NOT NULL,
                schema_version INTEGER NOT NULL,
                status TEXT NOT NULL,
                stats_json TEXT
            );
        `);
    }

    private loadInitialSqlCache(): void {
        if (this.loadedFromSql) return;
        this.loadedFromSql = true;
        const rows = this.gameStore.db.prepare(
            "SELECT code, steps, schema_version, status, stats_json FROM game_stats_cache WHERE schema_version = ?",
        ).all(STATS_SCHEMA_VERSION) as {
            code: string;
            steps: number;
            schema_version: number;
            status: string;
            stats_json: string | null;
        }[];
        for (const r of rows) {
            let stats: Omit<PublicEndedGame, "code"> | null = null;
            if (r.status === "ended" && r.stats_json !== null) {
                try {
                    stats = JSON.parse(r.stats_json) as Omit<PublicEndedGame, "code">;
                } catch {
                    continue;
                }
            }
            this.mem.set(r.code, {
                steps: r.steps,
                status: r.status as CacheEntry["status"],
                stats,
            });
        }
    }

    private async sync(): Promise<void> {
        this.loadInitialSqlCache();
        const rows = this.gameStore.db.prepare(`
            SELECT code, created_at, steps, last_move_at, outcome_steps, outcome_status
            FROM games
        `).all() as {
            code: string;
            created_at: string;
            steps: number;
            last_move_at: string | null;
            outcome_steps: number;
            outcome_status: string | null;
        }[];

        const activeCodes = new Set(rows.map((r) => r.code));
        // 清理已被删除的对局缓存
        for (const cachedCode of [...this.mem.keys()]) {
            if (!activeCodes.has(cachedCode)) {
                this.mem.delete(cachedCode);
                this.gameStore.db.prepare("DELETE FROM game_stats_cache WHERE code = ?").run(cachedCode);
            }
        }

        const upsertStmt = this.gameStore.db.prepare(`
            INSERT INTO game_stats_cache (code, steps, schema_version, status, stats_json)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(code) DO UPDATE SET
                steps = excluded.steps,
                schema_version = excluded.schema_version,
                status = excluded.status,
                stats_json = excluded.stats_json
        `);

        let computedCount = 0;
        for (const row of rows) {
            const cur = this.mem.get(row.code);
            if (cur !== undefined && cur.steps === row.steps) continue;

            // 当前步数已由 GameRoom 写穿透或 admin 重放确认为未完结/已损坏：跳过重放，避免进行中的对局每走一步就被重放
            if (row.outcome_steps === row.steps && row.outcome_status !== null && row.outcome_status !== "ended") {
                const st: CacheEntry["status"] = row.outcome_status === "broken" ? "broken" : "playing";
                if (cur !== undefined) {
                    this.mem.set(row.code, { steps: row.steps, status: st, stats: null });
                    upsertStmt.run(row.code, row.steps, STATS_SCHEMA_VERSION, st, null);
                }
                continue;
            }

            if (row.steps === 0) {
                const entry: CacheEntry = { steps: 0, status: "playing", stats: null };
                this.mem.set(row.code, entry);
                upsertStmt.run(row.code, 0, STATS_SCHEMA_VERSION, "playing", null);
                continue;
            }

            const result = computeForGame(this.gameStore, row.code, row.created_at, row.last_move_at);
            const stats = result.status === "ended" ? result.stats : null;
            const jsonText = stats !== null ? JSON.stringify(stats) : null;
            this.mem.set(row.code, { steps: row.steps, status: result.status, stats });
            upsertStmt.run(row.code, row.steps, STATS_SCHEMA_VERSION, result.status, jsonText);

            computedCount++;
            if (computedCount % 5 === 0) await yieldToOthers();
        }
    }

    /** 对局刚打完时立刻计算并落盘该局统计，后续 /api/stats/public 与重启后直接零重放命中 */
    recordEndedGame(code: string): boolean {
        const row = this.gameStore.db.prepare(
            "SELECT created_at, steps, last_move_at FROM games WHERE code = ?",
        ).get(code) as { created_at: string; steps: number; last_move_at: string | null } | undefined;
        if (row === undefined) return false;
        const result = computeForGame(this.gameStore, code, row.created_at, row.last_move_at);
        if (result.status !== "ended") return false;
        const jsonText = JSON.stringify(result.stats);
        this.gameStore.db.prepare(`
            INSERT INTO game_stats_cache (code, steps, schema_version, status, stats_json)
            VALUES (?, ?, ?, 'ended', ?)
            ON CONFLICT(code) DO UPDATE SET
                steps = excluded.steps,
                schema_version = excluded.schema_version,
                status = excluded.status,
                stats_json = excluded.stats_json
        `).run(code, row.steps, STATS_SCHEMA_VERSION, jsonText);
        if (this.loadedFromSql) {
            this.mem.set(code, { steps: row.steps, status: "ended", stats: result.stats });
        }
        return true;
    }

    /** 清空内存缓存（测试模拟服务器重启时使用，不动 SQLite） */
    clearMemoryCache(): void {
        this.mem.clear();
        this.loadedFromSql = false;
    }

    async query(accountStore: AccountStore, includeArt = false): Promise<PublicStatsResponse> {
        this.running ??= this.sync().finally(() => { this.running = null; });
        await this.running;

        const spectateRows = this.gameStore.db.prepare(
            "SELECT code, allow_spectate FROM games",
        ).all() as { code: string; allow_spectate: number }[];
        const allowMap = new Map(spectateRows.map((r) => [r.code, r.allow_spectate !== 0]));

        const games: PublicEndedGame[] = [];
        for (const [code, entry] of this.mem.entries()) {
            if (entry.status !== "ended" || entry.stats === null) continue;
            if (!allowMap.has(code)) continue;
            const canSpectate = allowMap.get(code) === true;
            games.push({
                code: canSpectate ? code : null,
                ...entry.stats,
            });
        }
        games.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

        return {
            games,
            factions: loadFactionChains(this.gameStore, accountStore, includeArt),
        };
    }
}

const caches = new WeakMap<GameStore, PublicStatsCache>();

function cacheFor(gameStore: GameStore): PublicStatsCache {
    let c = caches.get(gameStore);
    if (c === undefined) {
        c = new PublicStatsCache(gameStore);
        caches.set(gameStore, c);
    }
    return c;
}

export function queryPublicStats(
    gameStore: GameStore = defaultStore,
    accountStore: AccountStore = defaultAccounts,
    includeArt = false,
): Promise<PublicStatsResponse> {
    return cacheFor(gameStore).query(accountStore, includeArt);
}

/** 对局完结时立即写穿透到 game_stats_cache，避免首次打开统计页或重启后重放 */
export function recordEndedGameStats(gameStore: GameStore = defaultStore, code: string): boolean {
    return cacheFor(gameStore).recordEndedGame(code);
}

/** 清空统计内存缓存（测试模拟服务器重启时使用，不动 SQLite） */
export function clearStatsMemoryCache(gameStore: GameStore = defaultStore): void {
    cacheFor(gameStore).clearMemoryCache();
}

export function statsRoutes(
    app: Application,
    gameStore: GameStore = defaultStore,
    accountStore: AccountStore = defaultAccounts,
    guard: boolean = process.env.NODE_ENV === "production",
): void {
    const api = express.Router();

    api.get("/api/stats/public", siteGuard(guard), async (req, res) => {
        try {
            const token = req.header(SESSION_HEADER) ?? "";
            const loggedIn = token !== "" && accountStore.sessionAccount(token) !== null;
            const body = await cacheFor(gameStore).query(accountStore, loggedIn);
            res.json(body);
        } catch (e) {
            console.error("公开数据统计出错", e);
            res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
        }
    });

    app.use(api);
}
