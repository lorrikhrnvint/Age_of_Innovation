// 自己的对局（M8-3）：对局挂到账户下以后，每个人看、管自己坐过的局。
//
//   GET    /api/games/mine              我坐过的局（"我的对局"、首页"继续最近的房间"、"我的战绩"都用它）
//   GET    /api/games/:code             一局的存档（回放用）。座位上的人、管理员能看；允许旁观的局登录的人都能看
//   POST   /api/games/:code/hide        在自己的列表里隐藏、放出来：{ hidden }
//   POST   /api/games/:code/abandon     弃局：只有一个真人的局是这个人；多人局是房主
//   DELETE /api/games/:code             真删：只有一个真人的局，这个人能删；多人局只有管理员能删。房间开着时不能删
//   POST   /api/account/claim-seats     凭浏览器里记着的座位令牌认领老对局：{ seats: [{ code, seatToken }] }
//   GET    /api/lobby                   现在开着、正在打的对局（M8-4，首页"正在进行的对局"）。所有进行中的对局都会返回，不让旁观的通过 allowSpectate=false 标记
//
// 都要登录。管理员看所有对局走 admin.ts（/api/admin/…）。
import express, { type Application, type Response } from "express";
import type { Seat } from "@aoi/engine/aoi";
import { evictGameOutcome, gameDetail, gameSummary, listGamesByCodes, type AdminGameSummary } from "./admin.js";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { requireAccount, siteGuard } from "./accounts/accountApi.js";
import { abandonWaitingRoom, isLive, lobbyGames, lobbyWaitingRooms, myWaitingRooms, type LobbyGame, type LobbyWaitingRoom, type MyWaitingRoom, type WaitingRoomSetup } from "./rooms/GameRoom.js";
import { createRematchGame, type RematchMode } from "./rematch.js";
import { store } from "./rooms/store.js";

/** "我的对局"里的一局 */
export interface MyGame extends AdminGameSummary {
    /** 我坐哪个座位 */
    mySeat: Seat;
    /** 我在自己的列表里隐藏了它 */
    hidden: boolean;
    /** 房间现在开着 */
    live: boolean;
    /** 几个真人 */
    humans: number;
    /** 我能不能弃局、真删 */
    canAbandon: boolean;
    canDelete: boolean;
}

export interface MyGameList {
    games: MyGame[];
    waiting: MyWaitingRoom[];
}

export type { LobbyGame, LobbyWaitingRoom, MyWaitingRoom, WaitingRoomSetup };

export interface LobbyList {
    games: LobbyGame[];
    waiting: LobbyWaitingRoom[];
}

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

/** 我对这一局能做什么（列表和接口用同一套规矩） */
function rights(game: AdminGameSummary, me: Account) {
    const mine = game.seats.find((s) => s.accountId === me.id);
    const humans = game.seats.filter((s) => s.bot !== true);
    const finished = game.outcome.status === "ended" || game.abandonedAt !== null;
    // 多人局的房主：存档里记着房主的，是房主那个座位；以前的存档没记房主，座位上的人都算
    const hostSeat = humans.find((s) => s.host === true);
    const isHost = mine !== undefined && (hostSeat === undefined || hostSeat.seat === mine.seat);
    const live = isLive(game.code);
    return {
        mine, humans: humans.length, live,
        canAbandon: !finished && (humans.length === 1 ? mine !== undefined : isHost),
        canDelete: !live && (me.admin || (humans.length === 1 && mine !== undefined)),
    };
}

export function gamesRoutes(app: Application, accounts: AccountStore = defaultAccounts, guard: boolean = process.env.NODE_ENV === "production") {
    const api = express.Router();
    const json = express.json({ limit: "16kb" });
    const auth = [siteGuard(guard), requireAccount(accounts)];
    const me = (res: Response) => res.locals.account as Account;
    /** 找到这一局（单局精准读取，不扫描全服对局）；没有回 null */
    const find = (code: string) => gameSummary(code, accounts);

    api.get("/api/games/mine", ...auth, async (_req, res) => {
        const who = me(res);
        const hidden = new Map(store.gamesOf(who.id).map((p) => [p.code, p.hidden]));
        const games: MyGame[] = [];
        for (const g of await listGamesByCodes([...hidden.keys()], accounts)) {
            const r = rights(g, who);
            if (r.mine === undefined) continue;
            games.push({ ...g, mySeat: r.mine.seat, hidden: hidden.get(g.code)!, live: r.live, humans: r.humans, canAbandon: r.canAbandon, canDelete: r.canDelete });
        }
        const body: MyGameList = { games, waiting: myWaitingRooms(who.id) };
        res.json(body);
    });

    api.get("/api/games/:code", ...auth, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const game = gameDetail(code, accounts);
        if (game === null) return fail(res, 404, `没有 ${code} 这局`);
        const who = me(res);
        const seated = game.seats.some((s) => s.accountId === who.id);
        const isHot = store.getHotGame(code) !== null || store.hotSourceOf(code) !== null || store.isHotBestGame(code);
        if (!seated && !who.admin && !store.allowSpectate(code) && !isHot) return fail(res, 403, "这一局不让别人看");
        res.json(game);
    });

    api.post("/api/games/:code/rematch", ...auth, json, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const mode = req.body?.mode as RematchMode | undefined;
        if (mode !== "samePool" && mode !== "sameBp") {
            return fail(res, 400, "请选择重开方式：同轮抽池（samePool）或同 BP 搭配（sameBp）");
        }
        const result = createRematchGame(code, mode, me(res), accounts);
        if (!result.ok) return fail(res, result.status, result.error);
        res.json({ code: result.code, mode: result.mode });
    });

    api.post("/api/games/:code/hide", ...auth, json, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const hidden = req.body?.hidden;
        if (typeof hidden !== "boolean") return fail(res, 400, "要写明隐藏（true）还是放出来（false）");
        if (!store.setHidden(code, me(res).id, hidden)) return fail(res, 404, "你没坐过这一局");
        res.json({ ok: true });
    });

    api.post("/api/games/abandon-solo-ai", ...auth, async (_req, res) => {
        const who = me(res);
        const myCodes = store.gamesOf(who.id).map((p) => p.code);
        const codes: string[] = [];
        for (const g of await listGamesByCodes(myCodes, accounts)) {
            if (g.outcome.status !== "playing" || g.abandonedAt !== null) continue;
            const humanSeats = g.seats.filter((s) => s.bot !== true);
            const hasBot = g.seats.some((s) => s.bot === true);
            if (humanSeats.length === 1 && hasBot && humanSeats[0].accountId === who.id) {
                store.abandon(g.code, "manual");
                codes.push(g.code);
            }
        }
        res.json({ ok: true, count: codes.length, codes });
    });

    api.post("/api/games/:code/abandon", ...auth, async (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const game = await find(code);
        if (game === null) {
            if (store.getWaitingRoom(code) !== null) {
                const out = abandonWaitingRoom(code, me(res));
                if ("error" in out) return fail(res, out.status, out.error);
                return res.json({ ok: true });
            }
            return fail(res, 404, `没有 ${code} 这局`);
        }
        const r = rights(game, me(res));
        if (!r.canAbandon) {
            if (game.outcome.status === "ended" || game.abandonedAt !== null) return fail(res, 409, "这一局已经打完了（或者已经弃局了）");
            return fail(res, 403, r.humans > 1 ? "多人局只有房主能弃局" : "你不在这一局里");
        }
        store.abandon(code, "manual");
        res.json({ ok: true });
    });

    api.post("/api/waiting/:code/abandon", ...auth, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const out = abandonWaitingRoom(code, me(res));
        if ("error" in out) return fail(res, out.status, out.error);
        res.json({ ok: true });
    });

    api.delete("/api/games/:code", ...auth, async (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const game = await find(code);
        if (game === null) return fail(res, 404, `没有 ${code} 这局`);
        const r = rights(game, me(res));
        if (r.live) return fail(res, 409, "房间还开着：等大家都离开以后再删");
        if (!r.canDelete) return fail(res, 403, r.humans > 1 ? "多人局不能自己删：可以弃局、隐藏；真要删找管理员" : "你不在这一局里");
        store.deleteGame(code);
        evictGameOutcome(code);
        console.log(`${me(res).nickname} 删了对局 ${code}`);
        res.json({ ok: true });
    });

    api.get("/api/lobby", ...auth, (_req, res) => {
        const who = me(res);
        const body: LobbyList = { games: lobbyGames(who), waiting: lobbyWaitingRooms(who) };
        res.json(body);
    });

    api.post("/api/account/claim-seats", ...auth, json, (req, res) => {
        const seats = Array.isArray(req.body?.seats) ? (req.body.seats as unknown[]).slice(0, 20) : [];
        const claimed: string[] = [];
        for (const s of seats) {
            const { code, seatToken } = (s ?? {}) as { code?: unknown; seatToken?: unknown };
            if (typeof code !== "string" || typeof seatToken !== "string") continue;
            if (store.claimSeatByToken(code.toUpperCase(), seatToken, me(res).id)) claimed.push(code.toUpperCase());
        }
        res.json({ claimed });
    });

    app.use(api);
}
