// 管理员看的对局（前端 #/games 的"所有对局"、#/stats）。M8-3 起看管理员账户，不再用管理密钥：
//
//   GET  /api/admin/games              所有对局的概要：开局设置、座位上是谁（归哪个账户）、走了几步、打完了没有、派系和分数
//   GET  /api/admin/games/:code        一局的存档：开局设置、种子、座位、每一步。前端拿去用引擎从头重放，做回放
//   POST /api/admin/games/:code/seat   把一个座位指给一个账户：{ seat, nickname }（nickname 空着是不归任何人）
//   POST /api/admin/claim-name         把一个名字下还没归人的老对局整批指给一个账户：{ name, nickname }
//
// 一般人看自己的对局走 gamesApi.ts（/api/games/…）。"重放一局得出结果"的那一套两边共用，在这里。
//
// 座位令牌不往外发：它相当于座位的密码，拿到了就能冒充那个人回到房间。
import {
    applyMove, createGame, validateMove,
    type FactionId, type GameState, type Move, type Phase, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { customFactionName, registerCustomFactions } from "./community.js"; // 带民间派系的存档，要先登记了才能重放
import express, { type Application, type Response } from "express";
import { store, type AbandonReason, type GamePlayer, type GameRow } from "./rooms/store.js";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { requireAccount, siteGuard } from "./accounts/accountApi.js";

/** 一个座位（不带令牌） */
export interface AdminSeat {
    seat: Seat;
    nickname: string;
    bot?: boolean;
    host?: boolean;
    /** 归哪个账户（M8-3）；还没归人的没有这一项 */
    accountId?: string;
    /** 那个账户现在的昵称 */
    account?: string;
}

/**
 * 用现在的引擎把一局重放到最后得出来的结果。
 *  - ended：打完了；playing：还没打完（可能还在打，也可能没人管了）
 *  - broken：重放到第 brokenAt 步时现在的引擎不认了（规则改过），后面的步数回放不出来
 */
export interface GameOutcome {
    status: "ended" | "playing" | "broken";
    /** 重放到的那一刻是第几轮（0 是开局设置）、什么阶段 */
    round: number;
    phase: Phase;
    /** broken 时：从 1 数，第几步不认了（0 是连局都开不出来）；error 是引擎给的原因 */
    brokenAt?: number;
    error?: string;
    /** 按座位：派系（还在选派系的时候是 null） */
    factions: (FactionId | null)[];
    /**
     * 按座位：自制派系（编号 u-…）的名字，照这一局存档里抄的那一份。官方、内置的派系，和还没选派系的是 null（网页自己认得）。
     * 网页没登记过这些自制派系，列表里靠它显示名字
     */
    names: (string | null)[];
    /** 按座位：打完了是终局总分，没打完是现在的分数；还没开始算分（选派系阶段）是 null */
    scores: (number | null)[];
    /** 没打完的：现在该哪个座位做决定（"是不是轮到我"用）；打完了、坏了是 null */
    active: Seat | null;
}

/** 列表里的一局 */
export interface AdminGameSummary {
    code: string;
    /** 开局时间、最后一步的时间，ISO 格式（UTC，带 Z），前端按本地时区显示 */
    createdAt: string;
    lastMoveAt: string | null;
    steps: number;
    contractVersion: number;
    options: Pick<SetupOptions, "playerCount" | "mapId" | "setupMode" | "enhanced" | "diyBalance" | "diyTiles" | "diyFactions" | "expansion" | "ships" | "secondFinalScore" | "excludedFactions" | "communityFactions" | "communityPalaces">;
    seats: AdminSeat[];
    outcome: GameOutcome;
    /** 弃局的时间（ISO）；没弃是 null（M8-3） */
    abandonedAt: string | null;
    /** 弃局原因：manual（主动弃局）/ timeout（超时）；没弃是 null */
    abandonReason: AbandonReason | null;
}

export interface AdminGameList {
    games: AdminGameSummary[];
}

/** 一局的存档（回放用） */
export interface AdminGame {
    code: string;
    createdAt: string;
    contractVersion: number;
    options: SetupOptions;
    seed: string;
    seats: AdminSeat[];
    /** at：这一步的时间（ISO，UTC），回放页的日志里写出来 */
    moves: { seat: Seat; move: Move; at?: string }[];
}

/** SQLite 的 "2026-12-08 03:23:25"（UTC）写成 "2026-12-08T03:23:25Z" */
function iso(sqliteTime: string): string {
    return sqliteTime.replace(" ", "T") + "Z";
}

/** 座位去掉令牌，带上归哪个账户（players：这一局的 game_players；name：账户编号 → 现在的昵称） */
export function stripSeats(seats: GameRow["seats"], players: GamePlayer[] = [], name: (id: string) => string | null = () => null): AdminSeat[] {
    return seats
        .map(({ seat, nickname, bot, host }) => {
            const accountId = bot ? null : players.find((p) => p.seat === seat)?.accountId ?? null;
            const account = accountId === null ? null : name(accountId);
            return { seat, nickname, ...(bot ? { bot } : {}), ...(host ? { host } : {}), ...(accountId !== null ? { accountId } : {}), ...(account !== null ? { account } : {}) };
        })
        .sort((a, b) => a.seat - b.seat);
}

/** 重放一局，得出结果。不认的那一步停下，不抛错 */
function outcomeOf(code: string): GameOutcome {
    const saved = store.load(code);
    if (saved === null) throw new Error(`没有 ${code} 这局`);
    let state: GameState;
    try {
        // 这一局用到的自制派系：记录抄在开局设置里，先登记上；传入 contractVersion 保持老对局按旧规则重放
        registerCustomFactions(saved.options.customFactions);
        state = createGame(saved.options, saved.seed, saved.contractVersion);
    } catch (e) {
        // 连局都开不出来（比如抄在存档里的派系记录现在的清单不认了）：算作第 1 步之前就坏了，不让整个列表跟着出错
        const seats = Math.max(saved.options.playerCount, ...saved.seats.map((s) => s.seat + 1));
        return {
            status: "broken", round: 0, phase: "setup", brokenAt: 0, error: e instanceof Error ? e.message : String(e),
            factions: Array.from({ length: seats }, () => null), names: Array.from({ length: seats }, () => null),
            scores: Array.from({ length: seats }, () => null), active: null,
        };
    }
    let brokenAt: number | undefined;
    let error: string | undefined;
    for (const [i, { seat, move }] of saved.moves.entries()) {
        try {
            const problem = validateMove(state, seat, move);
            if (problem !== null) throw new Error(problem);
            state = applyMove(state, seat, move).state;
        } catch (e) {
            brokenAt = i + 1;
            error = e instanceof Error ? e.message : String(e);
            break;
        }
    }
    const seats = saved.seats.map((s) => s.seat);
    const count = Math.max(saved.options.playerCount, ...seats.map((s) => s + 1));
    const bySeat = <T>(f: (seat: Seat) => T): T[] => Array.from({ length: count }, (_, seat) => f(seat));
    const final = state.finalScores;
    return {
        status: brokenAt !== undefined ? "broken" : final !== null ? "ended" : "playing",
        round: state.round,
        phase: state.phase,
        ...(brokenAt !== undefined ? { brokenAt, error } : {}),
        factions: bySeat((seat) => state.players[seat]?.faction ?? null),
        // 上面开局前登记过这一局的快照，这里问到的就是这一局用的那一份
        names: bySeat((seat) => customFactionName(state.players[seat]?.faction)),
        scores: bySeat((seat) => final?.find((f) => f.seat === seat)?.total ?? state.players[seat]?.vp ?? null),
        active: brokenAt !== undefined || final !== null ? null : state.pending[0]?.seat ?? state.turn?.seat ?? null,
    };
}

/**
 * 重放的结果记在内存里：同一局步数没变就不用再算。服务器重启以后第一次打开列表要把所有局重放一遍
 * （500 多局、8 万多步，大约几秒）。每算完一局让出一下，不耽误正在打的人
 */
const outcomes = new Map<string, { steps: number; outcome: GameOutcome }>();
let running: Promise<AdminGameList> | null = null;

const yieldToOthers = () => new Promise<void>((resolve) => setImmediate(resolve));

async function buildList(): Promise<AdminGameList> {
    const rows = store.listGames();
    const players = store.allGamePlayers();
    const names = new Map<string, string | null>();
    const name = (id: string) => {
        if (!names.has(id)) names.set(id, defaultAccounts.byId(id)?.nickname ?? null);
        return names.get(id)!;
    };
    const games: AdminGameSummary[] = [];
    for (const row of rows) {
        let cached = outcomes.get(row.code);
        if (cached === undefined || cached.steps !== row.steps) {
            cached = { steps: row.steps, outcome: outcomeOf(row.code) };
            outcomes.set(row.code, cached);
            await yieldToOthers();
        }
        const { playerCount, mapId, setupMode, enhanced, diyBalance, diyTiles, diyFactions, expansion, ships, secondFinalScore, excludedFactions, communityFactions, communityPalaces } = row.options;
        games.push({
            code: row.code,
            createdAt: iso(row.createdAt),
            lastMoveAt: row.lastMoveAt === null ? null : iso(row.lastMoveAt),
            steps: row.steps,
            contractVersion: row.contractVersion,
            options: { playerCount, mapId, setupMode, enhanced, diyBalance, diyTiles, diyFactions, expansion, ships, secondFinalScore, excludedFactions, communityFactions, communityPalaces },
            seats: stripSeats(row.seats, players.get(row.code), name),
            outcome: cached.outcome,
            abandonedAt: row.abandonedAt === null ? null : iso(row.abandonedAt),
            abandonReason: row.abandonReason,
        });
    }
    games.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { games };
}

/** 所有对局的概要。同时来了好几个请求（比如连点刷新）：共用一次 */
export function listGames(): Promise<AdminGameList> {
    running ??= buildList().finally(() => { running = null; });
    return running;
}

/** 一局的存档（回放用）；没有是 null */
export function gameDetail(code: string, accounts: AccountStore = defaultAccounts): AdminGame | null {
    const saved = store.load(code);
    const createdAt = store.createdAt(code);
    if (saved === null || createdAt === null) return null;
    return {
        code,
        createdAt: iso(createdAt),
        contractVersion: saved.contractVersion,
        options: saved.options,
        seed: saved.seed,
        seats: stripSeats(saved.seats, store.gamePlayers(code), (id) => accounts.byId(id)?.nickname ?? null),
        moves: saved.moves,
    };
}

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

/** guard：部署以后守"本机来的"那一道（accounts/accountApi.ts 的 siteGuard） */
export function adminRoutes(app: Application, accounts: AccountStore = defaultAccounts, guard: boolean = process.env.NODE_ENV === "production") {
    const api = express.Router();
    api.use("/api/admin", siteGuard(guard), requireAccount(accounts), (_req, res, next) => {
        if (!(res.locals.account as Account).admin) return fail(res, 403, "只有管理员能看");
        next();
    });
    api.use("/api/admin", express.json({ limit: "8kb" }));

    api.get("/api/admin/games", async (_req, res) => {
        try {
            res.json(await listGames());
        } catch (e) {
            console.error("对局列表出错", e);
            fail(res, 500, e instanceof Error ? e.message : String(e));
        }
    });

    api.get("/api/admin/games/:code", (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const game = gameDetail(code, accounts);
        if (game === null) return fail(res, 404, `没有 ${code} 这局`);
        res.json(game);
    });

    // 把一个座位指给一个账户（写他现在的昵称；空着是不归任何人）
    api.post("/api/admin/games/:code/seat", (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const seat = Number(req.body?.seat);
        const nickname = typeof req.body?.nickname === "string" ? req.body.nickname.trim() : "";
        if (!store.gamePlayers(code).some((p) => p.seat === seat)) return fail(res, 404, `${code} 这局没有座位 ${seat + 1}（或者那是电脑）`);
        const target = nickname === "" ? null : accounts.byNickname(nickname);
        if (nickname !== "" && target === null) return fail(res, 404, `没有叫“${nickname}”的账户`);
        if (!store.setSeatAccount(code, seat as Seat, target?.id ?? null, "admin")) return fail(res, 409, `${target?.nickname} 在这一局已经有别的座位了`);
        res.json(gameDetail(code, accounts));
    });

    // 把一个名字下还没归人的老对局整批指给一个账户（一个人用过好几个名字时用）
    api.post("/api/admin/claim-name", (req, res) => {
        const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
        const nickname = typeof req.body?.nickname === "string" ? req.body.nickname.trim() : "";
        const target = accounts.byNickname(nickname);
        if (name === "") return fail(res, 400, "要写明老对局里的名字");
        if (target === null) return fail(res, 404, `没有叫“${nickname}”的账户`);
        res.json({ claimed: store.claimSeatsByName(name, target.id, "admin") });
    });

    app.use(api);
}
