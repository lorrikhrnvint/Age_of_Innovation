// 对局的几页（我的对局、所有对局、回放、统计）向服务器要数据。接口在后端 src/gamesApi.ts（自己的）和 src/admin.ts（管理员）。
// M8-3 起看登录的账户：请求带着登录令牌（app/account.ts 的 api），不再用管理密钥。
import { api, ApiError } from "../../app/account.ts";
import type { AdminGame, AdminGameList } from "@aoi/backend/admin";
import type { LobbyGame, LobbyList, LobbyWaitingRoom, MyGame, MyGameList, MyWaitingRoom, WaitingRoomSetup } from "@aoi/backend/gamesApi";
import type { HotGameItem, HotGameLineupSeat, HotGameListResponse, HotGameLogsResponse } from "@aoi/backend/hotGamesApi";
import type { RematchBotKind, RematchMode } from "@aoi/backend/rematch";
import type {
    PublicEndedGame, PublicEndedSeat, PublicFactionChainItem, PublicGamePool, PublicGameSwitches, PublicStatsResponse,
    SeatActorKind, SetupModeKind,
} from "@aoi/backend/statsApi";

export type { AdminGame, AdminGameList, AdminGameSummary, AdminSeat, GameOutcome } from "@aoi/backend/admin";
export type { LobbyGame, LobbyList, LobbyWaitingRoom, MyGame, MyGameList, MyWaitingRoom, WaitingRoomSetup };
export type { HotGameItem, HotGameLineupSeat, HotGameListResponse, HotGameLogsResponse, RematchBotKind, RematchMode };
export type {
    PublicEndedGame, PublicEndedSeat, PublicFactionChainItem, PublicGamePool, PublicGameSwitches, PublicStatsResponse,
    SeatActorKind, SetupModeKind,
};

export type Fetched<T> =
    | { ok: true; data: T }
    /** needLogin：没登录或者登录过期了（401）；别的错误是 false */
    | { ok: false; needLogin: boolean; message: string };

async function request<T>(method: string, path: string, body?: unknown): Promise<Fetched<T>> {
    try {
        return { ok: true, data: await api<T>(method, path, body) };
    } catch (e) {
        const err = e instanceof ApiError ? e : new ApiError(String(e), 0);
        return { ok: false, needLogin: err.status === 401, message: err.message };
    }
}

/** 所有对局（管理员） */
export const fetchGameList = () => request<AdminGameList>("GET", "/api/admin/games");
/** 公开完结局统计（所有访客可见） */
export const fetchPublicStats = () => request<PublicStatsResponse>("GET", "/api/stats/public");
/** 我坐过的对局 */
export const fetchMyGames = () => request<MyGameList>("GET", "/api/games/mine");
/** 现在开着、正在打的对局（M8-4，首页"正在进行的对局"） */
export const fetchLobby = () => request<LobbyList>("GET", "/api/lobby");
/** 一局的存档（回放用） */
export const fetchGame = (code: string) => request<AdminGame>("GET", `/api/games/${encodeURIComponent(code)}`);
/** 在自己的列表里隐藏、放出来 */
export const hideGame = (code: string, hidden: boolean) => request<{ ok: true }>("POST", `/api/games/${code}/hide`, { hidden });
/** 弃局 */
export const abandonGame = (code: string) => request<{ ok: true }>("POST", `/api/games/${code}/abandon`);
/** 一键弃局过去只有 AI（电脑）玩家的未结束对局 */
export const abandonSoloAiGames = () => request<{ ok: true; count: number; codes: string[] }>("POST", "/api/games/abandon-solo-ai");
/** 弃掉等待中的房间（房主主动关闭） */
export const abandonWaitingRoom = (code: string) => request<{ ok: true }>("POST", `/api/waiting/${encodeURIComponent(code)}/abandon`);
/** 真删 */
export const deleteGame = (code: string) => request<{ ok: true }>("DELETE", `/api/games/${code}`);
/** 一键重开（同轮抽池 / 同 BP 搭配） */
export const rematchGame = (code: string, mode: RematchMode) =>
    request<{ code: string; mode: RematchMode }>("POST", `/api/games/${encodeURIComponent(code)}/rematch`, { mode });

/** 热局重放公开列表 */
export const fetchHotGames = () => request<HotGameListResponse>("GET", "/api/hot-games");
/** 收录对局到热局重放 */
export const curateHotGame = (code: string) => request<{ ok: true; code: string }>("POST", `/api/hot-games/${encodeURIComponent(code)}/curate`);
/** 管理员取消收录热局 */
export const uncurateHotGame = (code: string) => request<{ ok: true }>("DELETE", `/api/hot-games/${encodeURIComponent(code)}`);
/** 玩家从热局重放立刻开一局（单人选顺位挑战 AI） */
export const startHotGame = (code: string, turnPosition: number, botKind: RematchBotKind) =>
    request<{ code: string; seat: number }>("POST", `/api/hot-games/${encodeURIComponent(code)}/start`, { turnPosition, botKind });
/** 管理员查看热局收录 / 取消收录日志 */
export const fetchHotGameLogs = () => request<HotGameLogsResponse>("GET", "/api/admin/hot-games/logs");
