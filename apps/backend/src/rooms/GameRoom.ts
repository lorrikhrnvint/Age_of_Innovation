import { randomBytes } from "node:crypto";
// 大创造时代的房间：一局游戏一个房间。
// 服务器说了算：客户端只发"我想做什么"，服务器用引擎检查、执行，再把新局面发给所有人。
import { randomUUID } from "node:crypto";
import {
    ALL_FACTION_IDS, COMMUNITY_FACTION_ID, CONTRACT_VERSION, applyMove, createGame, diyFactionsOf, factionModule, factionPoolOf, factionsNeeded, getLegalMoves, isSetupPlacement, palaceModule, pickRandomMove,
    toPublicState, validateMove, validateUndo,
    type BotOption, type BotStrength, type FactionId, type GameEvent, type GameState, type Json, type MapDef, type Move, type OfficialFactionId, type RuleError, type Seat,
    type SetupMode,
    type SetupOptions,
} from "@aoi/engine/aoi";
import {
    MAP_ID_RE, generateRandomMap, isCustomMapId, isRandomMapId, mapRecordToDef, validateMapRecord,
    type MapRecord, type RiverMode,
} from "@aoi/community";
import { SERVER_RANDOM, pickExternalAoiAiAsync, pickNnExpAsync, serverAi, serverAiFastV14, serverAiNn, serverAiNnBase, serverAiNnExp, serverAiPlus, serverAiVnextV3, type Player } from "@aoi/bot";
import { loadBpTable } from "../bpData.js";
import { Client, CloseCode, Room, validate, type Delayed } from "colyseus";
import z from "zod";
import { customFactionName, registerCustomFactions } from "../community.js"; // 登记民间派系
import { outcomeFromState, recordGameOutcome } from "../admin.js";
import { updateHotGameScoreFromEnded } from "../hotGamesApi.js";
import { extractPrefixMoves } from "../rematch.js";
import { recordEndedGameStats } from "../statsApi.js";
import { MoveSchema } from "./moveSchema.js";
import { replay } from "./replay.js";
import { PlayerMeta, RoomMeta, SpectatorMeta } from "./schema/RoomMeta.js";
import { ROOM_CHAT_KEEP, store, type AbandonReason, type RoomChatEntry, type SavedSeat, type SavedWaitingRoom, type SavedWaitingSeat } from "./store.js";
import { accounts } from "../accounts/accountStore.js";

export type { RoomChatEntry as ChatEntry } from "./store.js";
/** 单条聊天最多多少个字符 */
export const CHAT_TEXT_MAX = 300;
/** 房间里仅自己可见的笔记最多多少个字符 */
export const NOTE_TEXT_MAX = 4000;
import { autoLeechMove } from "./autoLeech.js";

/** 现在只有一张地图 */
const MAP_ID = "aoi-base";
/** 一局最多几个人 */
const MAX_PLAYERS = 5;
/** 断线以后保留多少秒让 SDK 自动重连。超过了也没关系，还能凭座位令牌回来 */
const RECONNECT_SECONDS = 60;
/**
 * 同一个令牌的新连接接走了座位，旧连接被请出去时收到的关闭代码。
 * 前端看到它就知道"不是断线，是座位在别的窗口打开了"，不要自动重连（不然两个窗口会来回抢）
 */
export const SEAT_TAKEN = 4100;
/** 一个房间最多几个人旁观（M8-4）。管理员不占这个数 */
export const MAX_SPECTATORS = 20;
/** 房主关了旁观，正在看的人被请出去时收到的关闭代码。前端看到它不要自动回来 */
export const SPECTATE_OFF = 4101;
/** 座位上的真人都离开了，旁观的人被请出去时收到的关闭代码（没人在打的局不能旁观；房间跟着就关了） */
export const ROOM_EMPTY = 4102;
/** 房主关闭了等待中的房间（或 1 周超时自动弃局），房内的人被请出去时收到的关闭代码 */
export const ROOM_CLOSED = 4103;
/** 每人最多同时作为房主开启几个等待中的房间 */
export const MAX_HOST_WAITING_ROOMS = 2;
/** 等待中的房间多久没凑满开局就自动超时弃局（7 天） */
export const WAITING_TIMEOUT_MS = 7 * 24 * 60 * 60 * 1000;
/** 开局设置：超时提醒默认时间（分钟）与允许范围 */
export const DEFAULT_TIMEOUT_MINUTES = 3;
export const MIN_TIMEOUT_MINUTES = 1;
export const MAX_TIMEOUT_MINUTES = 120;
/**
 * 电脑玩家在 RoomMeta.players 里的键：bot-编号（人的键是 sessionId，不会和它重复）。
 * 以前一个房间只有一个电脑，键是 "bot"，以前的存档重建时照样认（resume 里按座位重新起键）
 */
const BOT_KEY = "bot-";
/** 电脑玩家的名字：电脑 1、电脑 2…… */
const BOT_NAME = "电脑";
/** AI 电脑叫"AI 1""AI 2"……，AI+ 叫"AI+ 1"……，NN 叫"NN 1"……，NN-Base 叫"NN-Base 1"……，fast-v14 叫"fast-v14 1"……，vnext-v3 叫"vnext-v3 1"……，和随机电脑（"电脑 1"……）分得开 */
const AI_NAME = "AI";
const AI_PLUS_NAME = "AI+";
const AI_NN_NAME = "NN";
const AI_NN_BASE_NAME = "NN-Base";
const AI_NN_EXP_NAME = "NN-Exp";
const AI_FAST_V14_NAME = "fast-v14";
const AI_VNEXT_V3_NAME = "vnext-v3";
/** 电脑自己起的名字（"电脑 N""AI N""AI+ N""NN N""NN-Base N""NN-Exp N""fast-v14 N""vnext-v3 N"）：换种类时跟着换名字 */
const DEFAULT_BOT_NAME = /^(电脑|AI\+|AI|NN-Base|NN-Exp|NN|fast-v14|vnext-v3) \d+$/;

/** 电脑的种类：随机电脑、AI 电脑（M9-3）、AI+（M9-7）、NN（AoI-Value 融合）、NN-Base（λ=1 纯 AoI-Value）、NN-Exp（全图 Hex-GNN）、fast-v14、vnext-v3（实验） */
type BotKind = "random" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14" | "vnextV3";
const kindOf = (p: { ai: boolean; plus: boolean; nn: boolean; nnBase?: boolean; nnExp?: boolean; fastV14?: boolean; vnextV3?: boolean }): BotKind =>
    (!p.ai ? "random" : p.vnextV3 ? "vnextV3" : p.fastV14 ? "fastV14" : p.nnExp ? "nnExp" : p.nnBase ? "nnBase" : p.nn ? "nn" : p.plus ? "plus" : "ai");

/** BP 数据（M9-4）：服务器启动时读一次，AI、AI+ 开局都按它选 */
const BP_TABLE = loadBpTable();
/** 电脑每一步之前等多少毫秒：慢 / 中 / 快 */
const BOT_DELAY: Record<BotSpeed, number> = { slow: 1500, normal: 800, fast: 200 };
/** 按玩家的设置替他回应吸能（autoLeech.ts）之前等多久：大家能看到一眼"谁在决定吸能"，又不耽误 */
const AUTO_LEECH_DELAY = 500;
type BotSpeed = "slow" | "normal" | "fast";
/**
 * AI 电脑一步想了超过这么多毫秒就打一条日志（M9-3）。游戏服务器只有一个进程，AI 想的时候别的房间都在等。
 * 看 1 步的 AI 在 Mac 上一步十来毫秒；以后做回合内前瞻（M9-6）要再看
 */
const AI_SLOW_MS = 200;

/** 这个服务器上现在开着的房间：房间码 → 房间。同一时间、同一个房间码只能有一个房间 */
const liveRooms = new Map<string, GameRoom>();

/** 这一局的房间现在开着吗（M8-3：开着的局不能删） */
export function isLive(code: string): boolean {
    return liveRooms.has(code);
}

/** 首页"正在进行的对局"里携带的开局设置摘要 */
export type LobbyGameOptions = Pick<SetupOptions, "playerCount" | "mapId" | "customMap" | "setupMode" | "enhanced" | "diyBalance" | "diyTiles" | "diyFactions" | "expansion" | "ships" | "secondFinalScore" | "rebuild" | "customSetup" | "excludedFactions" | "communityFactions" | "communityPalaces">;

/** 首页"正在进行的对局"里的一局（M8-4） */
export interface LobbyGame {
    code: string;
    /** 第几轮（0 是开局设置：选派系、放初始工坊） */
    round: number;
    /** 走了几步 */
    steps: number;
    /** 开局设置信息（地图、开局方式、扩展与 DIY 开关等） */
    options: LobbyGameOptions;
    /** 规则版本 */
    contractVersion: number;
    /**
     * 座位上的人，按座位号排。faction：还没选是 null；vp：现在的分数。
     * factionName：自制派系（u-…）的名字，网页没登记过它时靠这个显示；官方、内置的派系是 null
     */
    players: { seat: Seat; nickname: string; bot: boolean; connected: boolean; faction: FactionId | null; factionName: string | null; vp: number | null }[];
    /** 现在该哪个座位；没有是 null */
    active: Seat | null;
    /** 几个人在看 */
    spectators: number;
    /** 允许旁观吗。不允许的也会在列表里展示，但非座位上的人（除管理员外）不能进房间旁观 */
    allowSpectate: boolean;
    /** 看的这个人在这一局有座位（按钮是"回到房间"） */
    mine: boolean;
}

/** 首页"等待中的对局"和等候室里展示的开局设置摘要 */
export interface WaitingRoomSetup {
    maxPlayers: number;
    mapId: string;
    /** 地图显示名（自制地图或随机地图的可读名字；官方大/小地图可省略） */
    mapName?: string;
    /** 随机地图河道模式（official / preset / random） */
    randomRiverMode?: RiverMode;
    /** 随机地图精选模板 ID（riverMode === "preset" 时可选） */
    randomPresetId?: string;
    /** 随机地图手动指定种子（留空则开局自动随机） */
    randomSeed?: string;
    setupMode: "sets" | "draft" | "draftAll";
    reverse: boolean;
    ships: boolean;
    secondFinalScore: boolean;
    rebuild?: boolean;
    customSetup: boolean;
    expansion: boolean;
    diyBalance: boolean;
    diyPyc: boolean;
    excludedCount: number;
    communityCount: number;
    diyPalacesCount: number;
    timeoutReminder: boolean;
    timeoutMinutes: number;
}

const DEFAULT_WAITING_SETUP: WaitingRoomSetup = {
    maxPlayers: MAX_PLAYERS,
    mapId: "aoi-base",
    setupMode: "sets",
    reverse: false,
    ships: false,
    secondFinalScore: false,
    rebuild: false,
    customSetup: false,
    expansion: false,
    diyBalance: false,
    diyPyc: false,
    excludedCount: 0,
    communityCount: 0,
    diyPalacesCount: 0,
    timeoutReminder: true,
    timeoutMinutes: DEFAULT_TIMEOUT_MINUTES,
};

/** 首页"等待中的对局"里的一间等待中房间 */
export interface LobbyWaitingRoom {
    code: string;
    hostNickname: string;
    players: { seat: Seat; nickname: string; bot: boolean; connected: boolean }[];
    maxPlayers: number;
    openRoom: boolean;
    allowSpectate: boolean;
    setup: WaitingRoomSetup;
    /** 创建时间与 1 周超时弃局截止时间（ISO UTC） */
    createdAt: string;
    expiresAt: string;
    /** 看的这个人已经在房间座位上 */
    mine: boolean;
    /** 看的这个人是房主 */
    isHost: boolean;
}

/** "我的对局"里的一间等待中/已弃局等待房间 */
export interface MyWaitingRoom extends LobbyWaitingRoom {
    status: "waiting" | "abandoned";
    abandonedAt: string | null;
    abandonReason: AbandonReason | null;
    canAbandon: boolean;
}

function waitingSetupFromSaved(row: SavedWaitingRoom): WaitingRoomSetup {
    const raw = row.setup as Partial<WaitingRoomSetup>;
    return {
        ...DEFAULT_WAITING_SETUP,
        ...raw,
        maxPlayers: row.maxPlayers,
    };
}

function savedWaitingToLobby(row: SavedWaitingRoom, accountId: string): LobbyWaitingRoom {
    const players = [...row.seats]
        .sort((a, b) => a.seat - b.seat)
        .map((s) => ({ seat: s.seat, nickname: s.nickname, bot: s.bot === true, connected: s.bot === true }));
    const isHost = row.hostAccountId === accountId;
    const mine = isHost || row.seats.some((s) => s.bot !== true && s.accountId === accountId);
    return {
        code: row.code,
        hostNickname: row.hostNickname || players.find((p) => !p.bot)?.nickname || players[0]?.nickname || "",
        players,
        maxPlayers: row.maxPlayers,
        openRoom: row.openRoom,
        allowSpectate: row.allowSpectate,
        setup: waitingSetupFromSaved(row),
        createdAt: row.createdAt,
        expiresAt: row.expiresAt,
        mine,
        isHost,
    };
}

/** 扫描并自动弃掉超过 1 周未凑满开局的等待中房间；如果该房间还开着，断开所有人并销毁房间 */
export function sweepExpiredWaitingRooms(nowMs = Date.now()): string[] {
    const expired = store.expireStaleWaitingRooms(nowMs);
    for (const code of expired) {
        const room = liveRooms.get(code);
        if (room && room.state.phase === "waiting") {
            room.forceCloseWaiting();
        }
    }
    return expired;
}

// 后台定期清理 1 周超时的等待房间（unref 避免阻塞进程退出或测试）
setInterval(() => {
    try {
        sweepExpiredWaitingRooms();
    } catch (e) {
        console.error("扫描超时等待房间出错", e);
    }
}, 60_000).unref();

/** 主动弃掉一间等待中的房间（房主在「我的对局」点关闭/弃局时调用） */
export function abandonWaitingRoom(code: string, actor: { id: string; admin: boolean }): { ok: true } | { status: number; error: string } {
    sweepExpiredWaitingRooms();
    const row = store.getWaitingRoom(code);
    if (row === null) return { status: 404, error: `没有 ${code} 这间等待中的房间` };
    if (row.status === "started") return { status: 409, error: "这间房间已经开局了" };
    if (row.status === "abandoned") return { status: 409, error: "这间房间已经弃局了" };
    if (row.hostAccountId !== actor.id && !actor.admin) return { status: 403, error: "只有房主能关闭等待中的房间" };
    store.abandonWaitingRoom(code, "manual");
    const live = liveRooms.get(code);
    if (live && live.state.phase === "waiting") live.forceCloseWaiting();
    return { ok: true };
}

/**
 * 现在开着、正在打的对局（M8-4，首页"正在进行的对局"）：最近有人走的排前面。
 * 只列开了局、没打完、没弃局、座位上至少有一个真人在线的。所有登录玩家都能看到全部进行中的对局（不让旁观的在前端标记"不让旁观"）
 */
export function lobbyGames(viewer: { id: string; admin: boolean }): LobbyGame[] {
    return [...liveRooms.values()]
        .map((room) => ({ room, game: room.lobbyInfo(viewer.id) }))
        .filter((x): x is { room: GameRoom; game: LobbyGame } => x.game !== null)
        .sort((a, b) => b.room.lastActivity - a.room.lastActivity)
        .map((x) => x.game);
}

/**
 * 现在开着或已开放等待的房间（首页"等待中的对局"）：最近有动静的排前面。
 * 合并内存里正在等待的房间 + 数据库里房主选择"开放房间离开"后持久化的等待房间。
 * 关了"开放房间"的只有管理员和座位上的人自己看得到
 */
export function lobbyWaitingRooms(viewer: { id: string; admin: boolean }): LobbyWaitingRoom[] {
    sweepExpiredWaitingRooms();
    const entries: { ts: number; waiting: LobbyWaitingRoom }[] = [];
    const seen = new Set<string>();
    for (const room of liveRooms.values()) {
        const waiting = room.waitingInfo(viewer.id);
        if (waiting === null) continue;
        seen.add(waiting.code);
        if (waiting.openRoom || waiting.mine || viewer.admin) {
            entries.push({ ts: room.lastActivity, waiting });
        }
    }
    for (const row of store.listWaitingRooms("waiting")) {
        if (seen.has(row.code)) continue;
        const waiting = savedWaitingToLobby(row, viewer.id);
        if (waiting.openRoom || waiting.mine || viewer.admin) {
            entries.push({ ts: Date.parse(row.updatedAt) || 0, waiting });
        }
    }
    return entries.sort((a, b) => b.ts - a.ts).map((x) => x.waiting);
}

/** 某账户作为房主创建或已入座加入的等待房间（含进行等待中与已弃局的记录，用于「我的对局」和首页「我的对局」） */
export function myWaitingRooms(accountId: string): MyWaitingRoom[] {
    sweepExpiredWaitingRooms();
    const out: { sortKey: number; active: boolean; item: MyWaitingRoom }[] = [];
    const seen = new Set<string>();
    for (const row of store.listWaitingRoomsByAccount(accountId)) {
        seen.add(row.code);
        const live = liveRooms.get(row.code);
        const base = live && live.state.phase === "waiting" ? live.waitingInfo(accountId) : null;
        const lobby = base ?? savedWaitingToLobby(row, accountId);
        const active = row.status === "waiting";
        out.push({
            active,
            sortKey: live ? live.lastActivity : (Date.parse(row.updatedAt) || 0),
            item: {
                ...lobby,
                status: row.status === "abandoned" ? "abandoned" : "waiting",
                abandonedAt: row.abandonedAt,
                abandonReason: row.abandonReason,
                canAbandon: active && lobby.isHost,
            },
        });
    }
    // 兜底：如果某个正在等待的 live 房间还没写进表（极少数测试场景）
    for (const room of liveRooms.values()) {
        if (seen.has(room.roomId)) continue;
        const w = room.waitingInfo(accountId);
        if (w !== null && (w.mine || w.isHost)) {
            out.push({
                active: true,
                sortKey: room.lastActivity,
                item: { ...w, status: "waiting", abandonedAt: null, abandonReason: null, canAbandon: w.isHost },
            });
        }
    }
    out.sort((a, b) => (a.active !== b.active ? (a.active ? -1 : 1) : b.sortKey - a.sortKey));
    return out.map((x) => x.item);
}

/**
 * 创建房间时的参数：
 * resume 是要重建的房间码（服务器重启、所有人都离开以后，凭存档把这一局建回来）；
 * bot 是首页"和电脑打"：建好房间先坐一个电脑（以后房主还能加、能移走，别人也能进来）
 */
const CreateOptions = z.object({
    resume: z.string().regex(/^[A-Z2-9]{5}$/).optional(),
    hotCode: z.string().regex(/^[A-Z2-9]{5}$/).optional(),
    bot: z.boolean().optional(),
    // 重建房间时看是谁要建：这一局座位上的人才能把房间建回来（M8-4，见 resume）。和加入时带的是同一份参数
    seatToken: z.string().max(64).optional(),
    session: z.string().max(200).optional(),
});

/**
 * 加入时带的参数。
 * session：登录的会话令牌（M8-1）。放在加入的参数里（走请求体），不放在连接地址里。
 *   M8-3 起**新坐下要登录**：桌上用账户的昵称，座位归这个账户。这个账户在这一局有座位，哪台设备都回到那个座位。
 * seatToken：浏览器自己生成的一串随机字符，以前（M8-3 以前）相当于"这个座位的密码"。
 *   现在只用来让以前的浏览器回到以前的座位；新坐下的照样记一个（没带就服务器生成），存档里座位靠它对上号。
 * nickname：没登录的人回到以前的座位时用（不会改桌上的名字）
 * spectate：旁观（M8-4），有空座位也不坐。不写的话：能坐就坐，坐不了（开局了、满了）就旁观。
 *   这个账户在这一局有座位时不看这一项，照样回到座位
 */
const JoinOptions = z.object({
    nickname: z.string().trim().min(1).max(12).optional(),
    seatToken: z.string().min(16).max(64).optional(),
    session: z.string().max(200).optional(),
    spectate: z.boolean().optional(),
});

/** 房主开局时选：开局方式（固定组合 / 轮抽 / 全摆轮抽）；用不用派系强化包、DIY@洛瑞、DIY@pyc（不写就是不用） */
const StartMessage = z.object({
    setupMode: z.enum(["sets", "draft", "draftAll"]),
    /** 逆序选择：轮抽时后手玩家先拿（固定组合本来就是后手先选，不看这一项） */
    reverse: z.boolean().optional(),
    enhanced: z.boolean().optional(),
    /** "DIY@洛瑞"开关（以前叫"DIY 平衡"，消息里的名字没改） */
    diyBalance: z.boolean().optional(),
    /** "DIY@pyc"开关。和 DIY@洛瑞 可以同时开 */
    diyPyc: z.boolean().optional(),
    /** 两个 DIY 开关都开时，两套都改了的派系各用哪一套（房主选的）。没写到的用 pyc 版；别的派系写了也不算 */
    diyPicks: z.partialRecord(z.enum(ALL_FACTION_IDS), z.enum(["luorui", "pyc"])).optional(),
    /** 过去与未来扩展，不写就是不用 */
    expansion: z.boolean().optional(),
    /** 船扩，不写就是不用。开了船扩，服务器一律把扩展也打开（船扩绑在过去与未来扩展上） */
    ships: z.boolean().optional(),
    /** 船扩可选子开关：开启第 2 终局计分（第二大链，6 选 1）；仅在 ships 开启时生效 */
    secondFinalScore: z.boolean().optional(),
    /** 自制扩展《拆城与重建》（与船扩互斥，开启时自动带上过去与未来扩展） */
    rebuild: z.boolean().optional(),
    /** 地图：基础地图 aoi-base / 小地图 aoi-small / 随机地图 random-base | random-small / 地图工坊 m-<16hex> */
    mapId: z.union([z.enum(["aoi-base", "aoi-small", "random-base", "random-small"]), z.string().regex(MAP_ID_RE)]).optional(),
    /** 地图显示名（等候室摘要展示用） */
    mapName: z.string().max(40).optional(),
    /** 随机地图河道模式（默认 official） */
    randomRiverMode: z.enum(["official", "preset", "random"]).optional(),
    /** 随机地图精选河道模板 ID */
    randomPresetId: z.string().max(40).optional(),
    /** 随机地图可选种子（不填则使用本局随机种子） */
    randomSeed: z.string().max(64).optional(),
    /** 电脑走得多快，不写是中速 */
    botSpeed: z.enum(["slow", "normal", "fast"]).optional(),
    /** 民间派系：这局和官方派系一起洗进随机池的派系编号（都要是服务器上登记过的）。不写或空的就是不用 */
    communityFactions: z.array(z.string().regex(COMMUNITY_FACTION_ID)).max(100).optional(),
    /** DIY 宫殿：这局和官方宫殿一起洗进随机池的宫殿编号（都要是服务器上登记过的）。不写或空的就是不用 */
    communityPalaces: z.array(z.number().int().min(21).max(999)).max(100).optional(),
    /** 自选官方派系：这局不进随机池的官方派系。不写或空的就是都进 */
    excludedFactions: z.array(z.enum(ALL_FACTION_IDS)).max(ALL_FACTION_IDS.length).optional(),
    /** 允许旁观（M8-4）。不写就照房间里现在的（默认允许） */
    allowSpectate: z.boolean().optional(),
    /** 自主设置：开局后在轮抽 / 选组合前由房主亲自设置回合计分板、创新板、能力板、书本行动 */
    customSetup: z.boolean().optional(),
    /** 超时提醒开关（默认开启） */
    timeoutReminder: z.boolean().optional(),
    /** 超时提醒时间（分钟，默认 3 分钟） */
    timeoutMinutes: z.number().int().min(MIN_TIMEOUT_MINUTES).max(MAX_TIMEOUT_MINUTES).optional(),
});

/** 房主开、关旁观（M8-4）：开局前、开局后都能改 */
const SetSpectateMessage = z.object({
    allow: z.boolean(),
});

/** 房主在等待开局时同步开放房间、人数与完整开局设置（供首页"等待中的对局"展示及满员自动开局使用） */
const SetWaitingSetupMessage = z.object({
    openRoom: z.boolean().optional(),
    maxPlayers: z.number().int().min(2).max(MAX_PLAYERS).optional(),
    mapId: z.union([z.enum(["aoi-base", "aoi-small", "random-base", "random-small"]), z.string().regex(MAP_ID_RE)]).optional(),
    mapName: z.string().max(40).optional(),
    randomRiverMode: z.enum(["official", "preset", "random"]).optional(),
    randomPresetId: z.string().max(40).optional(),
    randomSeed: z.string().max(64).optional(),
    setupMode: z.enum(["sets", "draft", "draftAll"]).optional(),
    reverse: z.boolean().optional(),
    ships: z.boolean().optional(),
    secondFinalScore: z.boolean().optional(),
    rebuild: z.boolean().optional(),
    customSetup: z.boolean().optional(),
    expansion: z.boolean().optional(),
    diyBalance: z.boolean().optional(),
    diyPyc: z.boolean().optional(),
    diyPicks: z.partialRecord(z.enum(ALL_FACTION_IDS), z.enum(["luorui", "pyc"])).optional(),
    botSpeed: z.enum(["slow", "normal", "fast"]).optional(),
    communityFactions: z.array(z.string().regex(COMMUNITY_FACTION_ID)).max(100).optional(),
    communityPalaces: z.array(z.number().int().min(21).max(999)).max(100).optional(),
    excludedFactions: z.array(z.enum(ALL_FACTION_IDS)).max(ALL_FACTION_IDS.length).optional(),
    allowSpectate: z.boolean().optional(),
    excludedCount: z.number().int().min(0).max(ALL_FACTION_IDS.length).optional(),
    communityCount: z.number().int().min(0).max(100).optional(),
    diyPalacesCount: z.number().int().min(0).max(100).optional(),
    timeoutReminder: z.boolean().optional(),
    timeoutMinutes: z.number().int().min(MIN_TIMEOUT_MINUTES).max(MAX_TIMEOUT_MINUTES).optional(),
});

/** 房主加一个电脑。ai：加 AI 电脑；plus：加 AI+；nn：加 NN（融合）；nnBase：加 NN-Base（λ=1 纯原味）；nnExp：加 NN-Exp；fastV14：加 fast-v14；vnextV3：加 vnext-v3（实验）；都不写是随机电脑 */
const AddBotMessage = z.object({
    ai: z.boolean().optional(),
    plus: z.boolean().optional(),
    nn: z.boolean().optional(),
    nnBase: z.boolean().optional(),
    nnExp: z.boolean().optional(),
    fastV14: z.boolean().optional(),
    vnextV3: z.boolean().optional(),
}).optional();

/** 房主移走一个电脑：它坐的座位号 */
const RemoveBotMessage = z.object({
    seat: z.number().int().min(0),
});

/** 开局消息里的开局方式 → 引擎的 SetupMode */
const SETUP_MODES: Record<z.infer<typeof StartMessage>["setupMode"], SetupMode> = {
    sets: { kind: "sets" },
    draft: { kind: "draft", order: "snake" },
    draftAll: { kind: "draft", order: "snake", all: true },
};

/**
 * 房主改一个电脑的开关：它坐的座位号，加上要改的那几项（没写的不动）。
 * ai 随机电脑 / AI 电脑（M9-3；改成 AI 时两个开关关掉、强度回到中），plus AI+（M9-7；写了 plus: true 就是 AI+，
 * 写了 ai 没写 plus 是普通的 AI），
 * freeResources 无视资源、freeTracks 无视航行轨 / 改造轨、strength 强度（开了无视资源才有用）。AI 电脑不能开那两个开关
 */
const SetBotMessage = z.object({
    seat: z.number().int().min(0),
    ai: z.boolean().optional(),
    plus: z.boolean().optional(),
    nn: z.boolean().optional(),
    nnBase: z.boolean().optional(),
    nnExp: z.boolean().optional(),
    fastV14: z.boolean().optional(),
    vnextV3: z.boolean().optional(),
    freeResources: z.boolean().optional(),
    freeTracks: z.boolean().optional(),
    strength: z.enum(["low", "mid", "high"]).optional(),
});

/** "move" 的消息格式：指令 + 客户端看到的局面版本号 */
const MoveMessage = z.object({
    move: MoveSchema,
    version: z.number().int().min(0),
});

/** "undo" 的消息格式：客户端看到的局面版本号。撤销的是这个版本的最后一步 */
const UndoMessage = z.object({
    version: z.number().int().min(0),
});

/** 前端"自动替我走"（单步兼容旧调用）：让指定的 AI 玩家替当前客户端可操作的座位走一步 */
const AutoPlayMessage = z.object({
    kind: z.enum(["random", "ai", "plus", "nn", "nnBase", "nnExp", "fastV14", "vnextV3"]),
    version: z.number().int().min(0),
});

/** 玩家开启、切换或关闭本局持久化"自动替我走"托管状态（掉线后服务器继续替该座位行动，直到本人更改） */
const SetAutoPlayMessage = z.object({
    kind: z.enum(["random", "ai", "plus", "nn", "nnBase", "nnExp", "fastV14", "vnextV3"]).nullable(),
});

/** 房主让 AI 接替当前超时玩家的行动（仅本次行动 / 持续接替） */
const AiTakeoverMessage = z.object({
    seat: z.number().int().min(0),
    kind: z.enum(["random", "ai", "plus", "nn", "nnBase", "nnExp", "fastV14", "vnextV3"]).optional(),
    mode: z.enum(["turn", "continuous"]).optional(),
});

/** 房主或被接替玩家本人取消 AI 接替 */
const CancelTakeoverMessage = z.object({
    seat: z.number().int().min(0),
});

/** 房间聊天：所有在房间里的人（座位上的人、旁观的人）都能发，广播给房间里的所有人 */
const ChatMessage = z.object({
    text: z.string().trim().min(1).max(CHAT_TEXT_MAX),
});

/** 仅自己可见的房间笔记：只存到当前连接的登录账户名下，绝不广播给任何人 */
const SaveNoteMessage = z.object({
    text: z.string().max(NOTE_TEXT_MAX),
});

/** 执行过的一步：谁、什么指令、引擎说发生了什么。前端拿来写日志 */
export interface LoggedStep {
    seat: Seat;
    move: Move;
    events: GameEvent[];
    /** 房间按他的设置替他走的（自动吸能） */
    auto?: true;
    /** 超时后房主指派 AI 接替执行的这一步 */
    takeover?: true;
    /** 由 AI 替该玩家执行的这一步（自动替我走 / 托管） */
    aiPlay?: true;
    /** 这一步什么时候走的（ISO，UTC）。日志里每一步旁边写的时间。从存档重放出来的精确到秒 */
    at?: string;
}

/** 每执行一步广播一次：新的局面和刚执行的那一步。开局那一次 step 是 null */
export interface Snapshot {
    state: GameState;
    step: LoggedStep | null;
}

/** 撤销以后广播一次：退回去以后的局面。前端把日志的最后一步去掉 */
export interface Undone {
    state: GameState;
}

/** "sync" 的回复：现在的局面（还没开局是 null）、从开局到现在的每一步、房间聊天、当前账户仅自己可见的笔记 */
export interface SyncReply {
    state: GameState | null;
    steps: LoggedStep[];
    chat?: RoomChatEntry[];
    /** 仅当前连接登录的这个账户自己可见的房间笔记 */
    note?: string;
    /** 服务器当前时间戳（ms），供前端对齐超时倒计时 */
    serverNow?: number;
}

// 生成 5 位房间码（去掉了容易看错的 I、O、0、1）。不能和开着的房间、存档里或等待中的房间重复
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export function makeRoomCode(): string {
    let code: string;
    do {
        code = "";
        for (let i = 0; i < 5; i++) code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    } while (liveRooms.has(code) || store.hasAny(code));
    return code;
}

export class GameRoom extends Room<{ state: RoomMeta }> {
    /** 测试用：不是 null 时电脑每一步都等这么多毫秒，不看房主选的速度。测试里改成 0 */
    static botDelayMs: number | null = null;
    /** 测试用：不是 null 时超时提醒按这么多毫秒触发，不看房主选的分钟数 */
    static timeoutDelayMs: number | null = null;
    /** 房间里的随机电脑：开局初始工坊由 PlacementNet 自主落位，其余决策沿用 pickRandomMove */
    static aiRandom: Player = SERVER_RANDOM;
    /**
     * 房间里的 AI 电脑（@aoi/bot）。服务器启动时读一次 BP 数据：读到了开局按它选，读不到开局随机选（M9-4）；初始工坊由 PlacementNet 自主落位。
     * 测试里可以换掉
     */
    static ai: Player = serverAi(BP_TABLE);
    /** 房间里的 AI+（M9-7）：和 AI 电脑一样，权重是调出来的，初始工坊由 PlacementNet 自主落位 */
    static aiPlus: Player = serverAiPlus(BP_TABLE);
    /** 房间里的 NN：AoI-Value 价值网络 + AI+ 融合搜索，开局与初始建筑落位由 DraftNet + PlacementNet 自主接管 */
    static aiNn: Player = serverAiNn(BP_TABLE);
    /** 房间里的 NN-Base：baseLambda=1 纯原味 AoI-Value 直接搜回合，开局与初始建筑落位由 DraftNet + PlacementNet 自主接管 */
    static aiNnBase: Player = serverAiNnBase(BP_TABLE);
    /** 房间里的 NN-Exp：全图 HexGNN-V2 + Gumbel-64（C++20 异步子进程）+ DraftNetExp/PlacementNetExp */
    static aiNnExp: Player = serverAiNnExp(BP_TABLE);
    /** 房间里的 fast-v14：外置纯神经宏动作策略+价值网络 + MaxN-PUCT 搜索（未支持变体平滑回退 NN-Base） */
    static aiFastV14: Player = serverAiFastV14(BP_TABLE);
    /** 房间里的 vnext-v3（实验）：外置语义张量 Afterstate TD(λ) 价值集成架构（未支持变体平滑回退 NN-Base） */
    static aiVnextV3: Player = serverAiVnextV3(BP_TABLE);
    // 5 个座位，再给断线的人留 5 个名额：断线的人在等重连的时候也占一个名额，
    // 房间满了会被自动锁上，锁上以后谁都加不进来，带令牌的人也不行。
    // 旁观的人（M8-4）另算：最多 20 个，再给管理员留 2 个。座位和旁观各有几个人由房间自己数（onJoin）
    maxClients = MAX_PLAYERS * 2 + MAX_SPECTATORS + 2;
    state = new RoomMeta();
    /** 最近一次有人走棋（或者开局、重建）是什么时候。首页"正在进行的对局"按它排 */
    lastActivity = Date.now();

    private game: GameState | null = null;
    /** 从开局到现在执行过的每一步 */
    private steps: LoggedStep[] = [];
    /** 座位令牌 → 现在坐在这个座位上的 sessionId。只存在服务器上，不同步给客户端 */
    private tokens = new Map<string, string>();
    /** 座位令牌 → 坐下时登录着的账户编号（M8-1）。没登录的座位没有 */
    private seatAccounts = new Map<string, string>();
    /** 等着让电脑走下一步的计时器；没有在等是 null */
    private botTimer: Delayed | null = null;
    /** 等着触发当前行动玩家超时提醒的计时器；没有在等是 null */
    private timeoutTimer: Delayed | null = null;
    /** 当前回合的序号：每次进入新回合或新阶段自增；同回合内多步操作、撤销或他人吸能中断后返回均不变 */
    private turnSeq = 0;
    /** 当前行动回合或同座位连续决策的累计计时（用于撤销/切换并列决策不重置计时、以及他人吸能期间暂停而不计入行动玩家时长） */
    private activeTurnClock: { seq: number; seat: Seat; phase: GameState["phase"]; round: number; elapsedMs: number; runningSince: number | null } | null = null;
    /** 被房主指派由 AI 接替的真人座位：seat → AI 类型、接替模式与生效范围 */
    private takeovers = new Map<Seat, { kind: BotKind; mode: "turn" | "continuous"; scope: "decision" | "turn"; round: number }>();
    /** 玩家自己开启的本局持久化自动托管：seat → AI 类型（同步保存到 SQLite，掉线/重启恢复后继续生效） */
    private autoPlays = new Map<Seat, BotKind>();
    /** 旁观的人（M8-4）：sessionId → 是哪个账户、是不是管理员。名字在 state.spectators 里（同步给大家看） */
    private watchers = new Map<string, { accountId: string; admin: boolean }>();
    /** 刚被请出去、连接还没关完的旁观的人（onDrop、onLeave 里认出来，不当成玩家掉线） */
    private leaving = new Set<string>();
    /** 房间里的聊天记录（最多保留最近 ROOM_CHAT_KEEP 条；开局后同步写进 SQLite） */
    private chat: RoomChatEntry[] = [];
    private chatSeq = 0;
    /** 开局前等候室阶段暂存的个人私密笔记：accountId → 内容（开局存档时一起写进 room_notes） */
    private waitingNotes = new Map<string, string>();
    /** 开局前房主同步过来的开局设置摘要（用于首页"等待中的对局"展示） */
    private waitingSetup: WaitingRoomSetup = { ...DEFAULT_WAITING_SETUP };
    /** 开局前房主同步的完整开局配置（用于人数凑满时自动开局） */
    private startConfig: z.infer<typeof StartMessage> = { setupMode: "sets" };
    /** 房主账户 ID（用于 2 间上限统计与「我的对局」归属） */
    private hostAccountId: string | null = null;
    /** 是否被房主明确标记为"开放房间等待玩家加入"（所有人都离线后仍在 SQLite 持久化保留） */
    private keptOpen = false;
    /** 等待房间的创建与超时截止时间（ISO UTC） */
    private waitingCreatedAt = new Date().toISOString();
    private waitingExpiresAt = new Date(Date.now() + WAITING_TIMEOUT_MS).toISOString();
    /** 主动选择了"保留座位 / 开放房间离开"的连接，onLeave 时保留其座位不删除 */
    private detachedWaiting = new Set<string>();
    /** 是否已通过开局设置同步或开放离开启用"满员自动开局" */
    private autoStartArmed = false;
    /** 开局时的契约版本（用于首页「正在进行中的对局」展示规则标签） */
    private gameContractVersion = CONTRACT_VERSION;
    /** 若本房间是由热局重放创建的联机房，记下对应的热局原房间码 */
    private hotSourceCode: string | null = null;

    messages = {
        // 房主开始游戏
        start: validate(StartMessage, (client, msg, ctx) => {
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            const err = this.startGameInternal(msg);
            if (err !== null) return ctx.reject(err);
            return { ok: true };
        }),

        // 关闭房间：等待阶段仅房主可关（标记等待房为主动弃局并释放名额）；对局进行中房主或单真人局玩家可关（标记对局为主动弃局并关闭房间）
        closeRoom: (client: Client, _msg: unknown, ctx: { reject: (reason: string) => unknown }) => {
            if (this.state.phase === "ended") return ctx.reject("already-ended");
            if (this.state.phase === "waiting") {
                if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
                this.keptOpen = false;
                store.abandonWaitingRoom(this.roomId, "manual");
                // 先把请求响应发回给房主，下一个事件循环再关闭连接并销毁房间
                setImmediate(() => this.forceCloseWaiting());
                return { ok: true };
            }
            const player = this.state.players.get(client.sessionId);
            if (!player || player.bot) return ctx.reject("not-seated");
            const humans = [...this.state.players.values()].filter((p) => !p.bot).length;
            if (humans > 1 && client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            store.abandon(this.roomId, "manual");
            setImmediate(() => this.forceCloseWaiting());
            return { ok: true };
        },

        // 离开但保留座位：房主选择"开放房间等待玩家加入"，或非房主选择"保留座位等待开局"
        leaveOpen: (client: Client, _msg: unknown, ctx: { reject: (reason: string) => unknown }) => {
            if (this.state.phase !== "waiting") return ctx.reject("already-started");
            const player = this.state.players.get(client.sessionId);
            if (!player || player.bot) return ctx.reject("not-seated");
            if (client.sessionId === this.state.hostSessionId) {
                this.state.openRoom = true;
            }
            this.keptOpen = true;
            this.autoStartArmed = true;
            this.detachedWaiting.add(client.sessionId);
            this.persistWaitingRoom();
            // 如果此时房间人数已经达到目标人数，立刻自动开局
            const started = this.tryAutoStart();
            return { ok: true, started };
        },

        // 房主开、关旁观（M8-4）。开局前只记在房间里（开局时存档）；开局后马上写进存档
        setSpectate: validate(SetSpectateMessage, (client, msg, ctx) => {
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            if (msg.allow !== this.state.allowSpectate && this.state.phase !== "waiting") {
                try {
                    store.setAllowSpectate(this.roomId, msg.allow);
                } catch (e) {
                    console.error(e);
                    return ctx.reject("save-failed");
                }
            }
            this.setAllowSpectate(msg.allow);
            if (this.state.phase === "waiting") {
                this.startConfig = { ...this.startConfig, allowSpectate: msg.allow };
                this.persistWaitingRoom();
            }
            return { ok: true };
        }),

        // 房主在等待开局时同步开放房间、人数设置与开局设置开关（首页「等待中的对局」实时展示 + 满员自动开局）
        setWaitingSetup: validate(SetWaitingSetupMessage, (client, msg, ctx) => {
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            if (this.state.phase !== "waiting") return ctx.reject("already-started");
            if (msg.openRoom !== undefined) this.state.openRoom = msg.openRoom;
            const nextMax = msg.maxPlayers !== undefined
                ? Math.min(MAX_PLAYERS, Math.max(2, this.state.players.size, msg.maxPlayers))
                : this.seatLimit();
            this.state.maxPlayers = nextMax;
            const rebuild = msg.rebuild ?? (this.waitingSetup.rebuild === true);
            const ships = !rebuild && (msg.ships ?? this.waitingSetup.ships);
            const expansion = ships || rebuild || (msg.expansion ?? this.waitingSetup.expansion);
            const secondFinalScore = (ships || rebuild) && (msg.secondFinalScore ?? this.waitingSetup.secondFinalScore);
            const customSetup = msg.customSetup ?? this.waitingSetup.customSetup;
            const excludedCount = msg.excludedFactions !== undefined ? msg.excludedFactions.length : (msg.excludedCount ?? this.waitingSetup.excludedCount);
            const communityCount = msg.communityFactions !== undefined ? msg.communityFactions.length : (msg.communityCount ?? this.waitingSetup.communityCount);
            const diyPalacesCount = msg.communityPalaces !== undefined ? msg.communityPalaces.length : (msg.diyPalacesCount ?? this.waitingSetup.diyPalacesCount);
            const timeoutReminder = msg.timeoutReminder ?? this.waitingSetup.timeoutReminder;
            const timeoutMinutes = msg.timeoutMinutes ?? this.waitingSetup.timeoutMinutes;
            const nextMapId = msg.mapId ?? this.waitingSetup.mapId;
            const nextMapName = msg.mapName !== undefined ? msg.mapName : (msg.mapId !== undefined && msg.mapId !== this.waitingSetup.mapId ? undefined : this.waitingSetup.mapName);
            const nextRiverMode = msg.randomRiverMode ?? this.waitingSetup.randomRiverMode;
            const nextPresetId = msg.randomPresetId !== undefined ? msg.randomPresetId : this.waitingSetup.randomPresetId;
            const nextRandomSeed = msg.randomSeed !== undefined ? msg.randomSeed : this.waitingSetup.randomSeed;
            this.waitingSetup = {
                maxPlayers: nextMax,
                mapId: nextMapId,
                ...(nextMapName ? { mapName: nextMapName } : {}),
                ...(nextRiverMode ? { randomRiverMode: nextRiverMode } : {}),
                ...(nextPresetId ? { randomPresetId: nextPresetId } : {}),
                ...(nextRandomSeed ? { randomSeed: nextRandomSeed } : {}),
                setupMode: msg.setupMode ?? this.waitingSetup.setupMode,
                reverse: msg.reverse ?? this.waitingSetup.reverse,
                ships,
                secondFinalScore,
                rebuild,
                customSetup,
                expansion,
                diyBalance: msg.diyBalance ?? this.waitingSetup.diyBalance,
                diyPyc: msg.diyPyc ?? this.waitingSetup.diyPyc,
                excludedCount,
                communityCount,
                diyPalacesCount,
                timeoutReminder,
                timeoutMinutes,
            };
            this.startConfig = {
                ...this.startConfig,
                setupMode: this.waitingSetup.setupMode,
                reverse: this.waitingSetup.reverse,
                mapId: this.waitingSetup.mapId,
                ...(nextMapName ? { mapName: nextMapName } : { mapName: undefined }),
                ...(nextRiverMode ? { randomRiverMode: nextRiverMode } : {}),
                ...(nextPresetId ? { randomPresetId: nextPresetId } : { randomPresetId: undefined }),
                ...(nextRandomSeed ? { randomSeed: nextRandomSeed } : { randomSeed: undefined }),
                ships,
                rebuild,
                expansion,
                secondFinalScore,
                customSetup,
                diyBalance: this.waitingSetup.diyBalance,
                diyPyc: this.waitingSetup.diyPyc,
                timeoutReminder,
                timeoutMinutes,
                ...(msg.diyPicks !== undefined ? { diyPicks: msg.diyPicks } : {}),
                ...(msg.botSpeed !== undefined ? { botSpeed: msg.botSpeed } : {}),
                ...(msg.communityFactions !== undefined ? { communityFactions: msg.communityFactions } : {}),
                ...(msg.communityPalaces !== undefined ? { communityPalaces: msg.communityPalaces } : {}),
                ...(msg.excludedFactions !== undefined ? { excludedFactions: msg.excludedFactions } : {}),
                ...(msg.allowSpectate !== undefined ? { allowSpectate: msg.allowSpectate } : {}),
            };
            if (msg.allowSpectate !== undefined) this.setAllowSpectate(msg.allowSpectate);
            this.state.timeoutReminder = timeoutReminder;
            this.state.timeoutMinutes = timeoutMinutes;
            this.autoStartArmed = this.state.openRoom;
            this.state.setupSummary = JSON.stringify(this.waitingSetup);
            this.lastActivity = Date.now();
            this.persistWaitingRoom();
            return { ok: true };
        }),

        // 房主加一个电脑（随机电脑 / AI / AI+ / NN / NN-Base / fast-v14 / vnext-v3）：坐在第一个空座位上。只能在开局前
        addBot: validate(AddBotMessage, (client, msg, ctx) => {
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            if (this.state.phase !== "waiting") return ctx.reject("already-started");
            if (this.state.players.size >= this.seatLimit()) return ctx.reject("room-full");
            const vnextV3 = msg?.vnextV3 === true;
            const fastV14 = !vnextV3 && msg?.fastV14 === true;
            const nnExp = !vnextV3 && !fastV14 && msg?.nnExp === true;
            const nnBase = !vnextV3 && !fastV14 && !nnExp && msg?.nnBase === true;
            const nn = !vnextV3 && !fastV14 && !nnExp && !nnBase && msg?.nn === true;
            const plus = !vnextV3 && !fastV14 && !nnExp && !nn && !nnBase && msg?.plus === true;
            this.addBot(
                this.nextFreeSeat(),
                undefined,
                undefined,
                vnextV3 || fastV14 || nnExp || nnBase || nn || plus || msg?.ai === true,
                plus,
                nn,
                nnBase,
                nnExp,
                fastV14,
                vnextV3,
            );
            this.persistWaitingRoom();
            return { ok: true };
        }),

        // 房主移走一个电脑。只能在开局前
        removeBot: validate(RemoveBotMessage, (client, msg, ctx) => {
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            if (this.state.phase !== "waiting") return ctx.reject("already-started");
            const key = this.botKeyAt(msg.seat);
            if (key === undefined) return ctx.reject("not-a-bot");
            this.state.players.delete(key);
            this.persistWaitingRoom();
            return { ok: true };
        }),

        // 房主改一个电脑的开关、强度。只能在开局前
        setBot: validate(SetBotMessage, (client, msg, ctx) => {
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            if (this.state.phase !== "waiting") return ctx.reject("already-started");
            const key = this.botKeyAt(msg.seat);
            if (key === undefined) return ctx.reject("not-a-bot");
            const bot = this.state.players.get(key)!;
            // 种类：按显式标志决定，没写种类标志时保持原有种类
            const hasKindChange =
                msg.vnextV3 !== undefined || msg.fastV14 !== undefined || msg.nnExp !== undefined || msg.nnBase !== undefined
                || msg.nn !== undefined || msg.plus !== undefined || msg.ai !== undefined;
            const ai =
                msg.vnextV3 === true || msg.fastV14 === true || msg.nnExp === true || msg.nnBase === true || msg.nn === true || msg.plus === true
                    ? true
                    : msg.ai ?? bot.ai;
            const vnextV3 = ai && (msg.vnextV3 === true ? true : hasKindChange ? false : bot.vnextV3);
            const fastV14 = ai && !vnextV3 && (msg.fastV14 === true ? true : hasKindChange ? false : bot.fastV14);
            const nnExp = ai && !vnextV3 && !fastV14 && (msg.nnExp === true ? true : hasKindChange ? false : bot.nnExp);
            const nnBase = ai && !vnextV3 && !fastV14 && !nnExp && (msg.nnBase === true ? true : hasKindChange ? false : bot.nnBase);
            const nn = ai && !vnextV3 && !fastV14 && !nnExp && !nnBase && (msg.nn === true ? true : hasKindChange ? false : bot.nn);
            const plus = ai && !vnextV3 && !fastV14 && !nnExp && !nn && !nnBase && (msg.plus === true ? true : hasKindChange ? false : bot.plus);
            if (ai && (msg.freeResources === true || msg.freeTracks === true)) return ctx.reject("ai-no-switches");
            const kind = kindOf({ ai, plus, nn, nnBase, nnExp, fastV14, vnextV3 });
            if (kind !== kindOf(bot)) {
                // 换了种类：名字是自己起的就跟着换
                if (DEFAULT_BOT_NAME.test(bot.nickname)) bot.nickname = this.freeBotName(kind);
                bot.ai = ai;
                bot.plus = plus;
                bot.nn = nn;
                bot.nnBase = nnBase;
                bot.nnExp = nnExp;
                bot.fastV14 = fastV14;
                bot.vnextV3 = vnextV3;
            }
            if (ai) {
                // 改成 AI 电脑：开关关掉、强度回到中（AI 电脑按正常规则打）
                bot.freeResources = false;
                bot.freeTracks = false;
                bot.strength = "mid";
            }
            if (msg.freeResources !== undefined) bot.freeResources = msg.freeResources;
            if (msg.freeTracks !== undefined) bot.freeTracks = msg.freeTracks;
            if (msg.strength !== undefined) bot.strength = msg.strength;
            this.persistWaitingRoom();
            return { ok: true };
        }),

        // 玩家的指令。validate() 先用 zod 检查格式，格式不对直接拒绝，不会进到这里
        move: validate(MoveMessage, (client, msg, ctx) => {
            if (!this.game) return ctx.reject("not-started");

            const player = this.state.players.get(client.sessionId);
            if (!player) return ctx.reject("not-seated");

            // 版本号对不上：客户端是照着旧局面点的（比如手快点了两下）
            if (msg.version !== this.game.version) return ctx.reject("stale-version");

            const seat = this.seatFor(client.sessionId, player.seat);
            // 真人自己回来走棋了：如果这个座位之前在 AI 接替中，先取消接替再执行他的操作
            const prevTakeover = this.takeovers.get(seat);
            if (prevTakeover) this.clearTakeover(seat);
            const error = this.play(seat, msg.move);
            if (error) {
                if (prevTakeover) {
                    this.takeovers.set(seat, prevTakeover);
                    this.syncTakeoverMeta(seat);
                }
                return ctx.reject(error);
            }
            return { version: this.game.version };
        }),

        // 房主让 AI 接替超时玩家的行动（仅本次行动 / 持续接替）
        aiTakeover: validate(AiTakeoverMessage, (client, msg, ctx) => {
            if (!this.game) return ctx.reject("not-started");
            if (this.game.phase === "ended") return ctx.reject("already-ended");
            if (client.sessionId !== this.state.hostSessionId) return ctx.reject("not-host");
            if (!this.state.timeoutReminder) return ctx.reject("timeout-disabled");
            if (!this.state.turnTimedOut || this.state.timedOutSeat !== msg.seat) return ctx.reject("not-timed-out");
            if (this.isBotSeat(msg.seat)) return ctx.reject("already-bot");

            const kind: BotKind = msg.kind ?? "plus";
            const mode: "turn" | "continuous" = msg.mode ?? "turn";
            const scope: "decision" | "turn" = this.game.turn?.seat === msg.seat ? "turn" : "decision";
            this.takeovers.set(msg.seat, { kind, mode, scope, round: this.game.round });
            this.syncTakeoverMeta(msg.seat);
            this.pauseTurnClock();
            this.clearTimeoutState();
            this.scheduleBot(true);
            return { ok: true };
        }),

        // 取消某个座位的 AI 接替（房主可取消任意座位，被接替的玩家本人也可恢复手动操作）
        cancelTakeover: validate(CancelTakeoverMessage, (client, msg, ctx) => {
            if (!this.game) return ctx.reject("not-started");
            const player = this.state.players.get(client.sessionId);
            const allowed = client.sessionId === this.state.hostSessionId
                || (player !== undefined && !player.bot && player.seat === msg.seat);
            if (!allowed) return ctx.reject("not-host");
            if (!this.takeovers.has(msg.seat)) return ctx.reject("not-taken-over");
            this.clearTakeover(msg.seat);
            this.scheduleBot();
            this.scheduleTimeout();
            return { ok: true };
        }),

        // 玩家开启/切换/关闭本局持久化的“自动替我走”（托管）：保存在服务器与 SQLite 中，掉线或刷新后依然自动替该座位走棋
        setAutoPlay: validate(SetAutoPlayMessage, (client, msg, ctx) => {
            if (!this.game) return ctx.reject("not-started");
            const player = this.state.players.get(client.sessionId);
            if (!player || player.bot) return ctx.reject("not-seated");
            const seat = player.seat;
            if (msg.kind === null) {
                this.autoPlays.delete(seat);
            } else {
                this.autoPlays.set(seat, msg.kind);
                // 自己开启托管后，清掉可能存在的超时接替与超时标记
                if (this.takeovers.has(seat)) this.clearTakeover(seat);
                if (this.state.timedOutSeat === seat) this.clearTimeoutState();
            }
            try {
                store.setAutoPlay(this.roomId, seat, msg.kind);
            } catch (e) {
                console.error(e);
            }
            this.syncAutoPlayMeta(seat);
            this.scheduleBot(msg.kind !== null);
            this.scheduleTimeout();
            return { kind: msg.kind };
        }),

        // 前端"自动替我走"（单步）：按玩家选择的 AI（随机 / AI / AI+ / NN / NN-Base / NN-Exp）替当前座位算一步并执行
        autoPlay: validate(AutoPlayMessage, async (client, msg, ctx) => {
            if (!this.game) return ctx.reject("not-started");

            const player = this.state.players.get(client.sessionId);
            if (!player || player.bot) return ctx.reject("not-seated");
            if (msg.version !== this.game.version) return ctx.reject("stale-version");

            const seat = this.seatFor(client.sessionId, player.seat);
            const moves = getLegalMoves(this.game, seat);
            if (moves.length === 0) return ctx.reject("not-your-turn");

            const expectedVersion = this.game.version;
            const move = await this.aiMoveAsync(this.game, seat, moves, msg.kind);
            if (!this.game || this.game.version !== expectedVersion) return ctx.reject("stale-version");

            let error = this.play(seat, move, false, false, true);
            if (error !== null && error !== "save-failed") {
                error = this.play(seat, pickRandomMove(this.game, moves), false, false, true);
            }
            if (error) return ctx.reject(error);
            return { version: this.game.version };
        }),

        // 撤销自己这一回合里走的最后一步（规则见引擎的 undo.ts）
        undo: validate(UndoMessage, (client, msg, ctx) => {
            if (!this.game) return ctx.reject("not-started");

            const player = this.state.players.get(client.sessionId);
            if (!player) return ctx.reject("not-seated");
            if (msg.version !== this.game.version) return ctx.reject("stale-version");

            const error = validateUndo(this.game, player.seat, this.steps.at(-1));
            if (error) return ctx.reject(error);

            // 先从存档里删掉最后一步，删成功了再用存档重放出撤销以后的局面
            try {
                store.removeLastMove(this.roomId, this.game.version);
            } catch (e) {
                console.error(e);
                return ctx.reject("save-failed");
            }
            const { state, steps } = replay(store.load(this.roomId)!);
            this.game = state;
            this.steps = steps;
            // 撤销后把一次性"仅本次行动"接替停掉，避免 AI 立刻把刚撤销的一步又走回去
            for (const [seat, entry] of [...this.takeovers]) {
                if (entry.mode === "turn") this.clearTakeover(seat);
            }
            this.syncMeta();
            this.persistOutcome();
            const undone: Undone = { state: toPublicState(state) };
            this.broadcast("undone", undone);
            this.scheduleBot();
            this.scheduleTimeout();
            return { version: state.version };
        }),

        // 玩家刚改了自动吸能的设置（存在账户里，/api/account/prefs）：正等着谁回应吸能的话，马上按新设置再看一遍。
        // 已经排着下一步（电脑、自动吸能）的时候不动它：谁都能发这条消息，不能让人一直发、把电脑的计时器一直往后推
        recheckAuto: () => {
            if (this.game && this.botTimer === null) {
                if (this.autoMove() !== null) {
                    this.pauseTurnClock();
                    this.clearTimeoutState();
                }
                this.scheduleBot();
            }
            return { ok: true };
        },

        // 房间聊天：座位上的玩家和旁观者都能发，广播给房间里的所有人
        chat: validate(ChatMessage, (client, msg, ctx) => {
            const player = this.state.players.get(client.sessionId);
            const spectator = this.state.spectators.get(client.sessionId);
            if ((!player || player.bot) && !spectator) return ctx.reject("not-in-room");
            const entry: RoomChatEntry = {
                seq: ++this.chatSeq,
                seat: player && this.state.phase !== "waiting" ? player.seat : null,
                ...(spectator && !player ? { spectator: true as const } : {}),
                sender: player ? player.nickname : spectator!.nickname,
                text: msg.text,
                at: new Date().toISOString(),
            };
            try {
                store.appendChat(this.roomId, entry, this.clientAccountId(client.sessionId));
            } catch (e) {
                console.error(e);
            }
            this.chat = [...this.chat, entry].slice(-ROOM_CHAT_KEEP);
            this.broadcast("chat", entry);
            return { seq: entry.seq };
        }),

        // 仅自己可见的私密笔记：只存到当前连接的登录账户名下，不广播给任何人
        saveNote: validate(SaveNoteMessage, (client, msg, ctx) => {
            if (!this.state.players.has(client.sessionId) && !this.watchers.has(client.sessionId)) return ctx.reject("not-in-room");
            const accountId = this.clientAccountId(client.sessionId);
            if (accountId === null) return ctx.reject("login-required");
            if (this.state.phase === "waiting") {
                if (msg.text === "") this.waitingNotes.delete(accountId);
                else this.waitingNotes.set(accountId, msg.text);
            } else {
                try {
                    store.setRoomNote(this.roomId, accountId, msg.text);
                } catch (e) {
                    console.error(e);
                    return ctx.reject("save-failed");
                }
            }
            return { ok: true };
        }),

        // 客户端加入、重连以后用它拿到现在的局面、全部日志、房间聊天以及只属于自己的私密笔记
        sync: (client: Client): SyncReply => ({
            state: this.game ? toPublicState(this.game) : null,
            steps: this.steps,
            chat: this.chat,
            note: this.noteOfClient(client.sessionId),
            serverNow: Date.now(),
        }),
    };

    onCreate(options: unknown) {
        sweepExpiredWaitingRooms();
        const { resume, hotCode, bot, seatToken, session } = CreateOptions.parse(options ?? {});
        if (resume !== undefined) {
            if (store.has(resume)) {
                this.resume(resume, { seatToken, session });
            } else {
                this.resumeWaiting(resume, { seatToken, session });
            }
        } else {
            const creator = session === undefined ? null : accounts.sessionAccount(session);
            if (creator !== null && store.countHostActiveWaiting(creator.id) >= MAX_HOST_WAITING_ROOMS) {
                throw new Error("host-room-limit");
            }
            if (hotCode !== undefined) {
                if (store.getHotGame(hotCode) === null) throw new Error("not-found");
                const hotSaved = store.load(hotCode);
                if (hotSaved === null) throw new Error("not-found");
                this.hotSourceCode = hotCode;
                this.state.hotSourceCode = hotCode;
                const opts = hotSaved.options;
                const m = opts.setupMode;
                const setupMode: WaitingRoomSetup["setupMode"] = m.kind === "sets" ? "sets" : ("all" in m && m.all ? "draftAll" : "draft");
                const reverse = m.kind === "draft" && m.order === "reverseSnake";
                this.state.maxPlayers = opts.playerCount;
                this.waitingSetup = {
                    ...DEFAULT_WAITING_SETUP,
                    maxPlayers: opts.playerCount,
                    mapId: opts.mapId,
                    ...(opts.customMap ? { mapName: opts.customMap.name } : {}),
                    setupMode,
                    reverse,
                    ships: opts.rebuild !== true && opts.ships === true,
                    secondFinalScore: (opts.ships === true || opts.rebuild === true) && opts.secondFinalScore === true,
                    rebuild: opts.rebuild === true,
                    customSetup: opts.customSetup === true,
                    expansion: opts.expansion === true || opts.ships === true || opts.rebuild === true,
                    diyBalance: opts.diyBalance === true,
                    diyPyc: opts.diyFactions !== undefined && Object.values(opts.diyFactions).includes("pyc"),
                    excludedCount: opts.excludedFactions?.length ?? 0,
                    communityCount: opts.communityFactions?.length ?? 0,
                    diyPalacesCount: opts.communityPalaces?.length ?? 0,
                };
            }
            this.roomId = makeRoomCode();
            const now = Date.now();
            this.waitingCreatedAt = new Date(now).toISOString();
            this.waitingExpiresAt = new Date(now + WAITING_TIMEOUT_MS).toISOString();
            this.state.createdAt = this.waitingCreatedAt;
            this.state.expiresAt = this.waitingExpiresAt;
            this.state.setupSummary = JSON.stringify(this.waitingSetup);
            // 和电脑打：电脑先坐在 1 号座位，创建的人进来坐 0 号
            if (bot === true && hotCode === undefined) this.addBot(1);
        }
        liveRooms.set(this.roomId, this);
    }

    onDispose() {
        this.botTimer?.clear();
        this.botTimer = null;
        this.timeoutTimer?.clear();
        this.timeoutTimer = null;
        this.resetTurnClock();
        if (liveRooms.get(this.roomId) === this) liveRooms.delete(this.roomId);
        if (this.state.phase === "waiting") {
            if (this.keptOpen) {
                this.persistWaitingRoom();
            } else if (store.getWaitingRoom(this.roomId)?.status === "waiting") {
                store.deleteWaitingRoom(this.roomId);
            }
        }
    }

    /** 房主关闭等待房间或 1 周超时时：踢出所有在线客户端并销毁房间 */
    forceCloseWaiting() {
        this.keptOpen = false;
        for (const client of [...this.clients]) {
            this.leaving.add(client.sessionId);
            client.leave(ROOM_CLOSED);
        }
        this.disconnect().catch(() => { });
    }

    /** 开局核心逻辑（房主手动点击开始 或 玩家人数达到目标人数时自动开局都走这里） */
    private startGameInternal(msg: z.infer<typeof StartMessage>): string | null {
        if (this.state.phase !== "waiting") return "already-started";
        if (this.hotSourceCode !== null) return this.startHotGameInternal(msg);
        if (this.state.players.size < 2) return "need-2-players";
        // 民间派系：只认服务器上登记过的。有一个不认识就不开局（一般是服务器和网页的版本不一样）
        const community = [...new Set(msg.communityFactions ?? [])] as FactionId[];
        // 自制派系（编号 u-…）：记录从数据库里读，登记进引擎；记录本身抄进这局的开局设置（快照），
        // 以后这个派系被改、被删，这一局照样能读、能重放。数据库里没有、或者记录现在不合法：不开局
        const custom: Json[] = [];
        for (const id of community.filter((x) => x.startsWith("u-"))) {
            const saved = store.getFaction(id);
            if (saved === null) return "unknown-faction";
            try {
                if (registerCustomFactions([saved.record as Json])[0] !== id) return "unknown-faction";
            } catch (e) {
                console.error(`自制派系 ${id} 的记录不合法，开不了局`, e);
                return "unknown-faction";
            }
            custom.push(saved.record as Json);
        }
        if (community.some((id) => factionModule(id) === undefined)) return "unknown-faction";
        const communityPalaces = [...new Set(msg.communityPalaces ?? [])];
        if (communityPalaces.some((id) => palaceModule(id) === undefined)) return "unknown-palace";
        const base = SETUP_MODES[msg.setupMode];
        const setupMode: SetupMode = base.kind === "draft" && msg.reverse === true ? { ...base, order: "reverseSnake" } : base;
        // 不要的官方派系：只记这局池子里本来有的（没开扩展时，扩展的派系不用记），按官方的顺序排、不重复
        // 船扩与拆城与重建互斥，且两者都绑在过去与未来扩展上：开了其一，扩展一律跟着开
        const rebuild = msg.rebuild === true;
        const ships = !rebuild && msg.ships === true;
        const expansion = msg.expansion === true || ships || rebuild;
        const off = new Set<string>(msg.excludedFactions ?? []);
        const excluded = factionPoolOf({ expansion, ships }).filter((id): id is OfficialFactionId => off.has(id));
        // 去掉太多、剩下的不够这种开局方式摆：不开局
        const pool = factionPoolOf({ expansion, ships, excludedFactions: excluded, communityFactions: community });
        if (pool.length < factionsNeeded({ playerCount: this.state.players.size, setupMode })) return "too-few-factions";
        // AI 电脑不能开那两个开关（setBot 已经拦着，这里再查一次）
        if (this.bots().some((b) => b.ai && (b.freeResources || b.freeTracks))) return "ai-no-switches";
        this.state.botSpeed = msg.botSpeed ?? "normal";
        // 允许旁观：开局设置里选的。关掉的话，已经进来看的人请出去
        if (msg.allowSpectate !== undefined) this.setAllowSpectate(msg.allowSpectate);
        const timeoutReminder = msg.timeoutReminder ?? this.waitingSetup.timeoutReminder ?? true;
        const timeoutMinutes = msg.timeoutMinutes ?? this.waitingSetup.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES;
        this.state.timeoutReminder = timeoutReminder;
        this.state.timeoutMinutes = timeoutMinutes;

        // 等人的时候有人走了，座位号会有空当（比如 0、2）。引擎要求座位号是 0、1、2……，重新排一遍
        [...this.state.players.values()]
            .sort((a, b) => a.seat - b.seat)
            .forEach((player, i) => (player.seat = i));

        // 两个 DIY 开关（DIY@洛瑞、DIY@pyc）开了任何一个，或者开了船扩：创新板块（diyBalance）和别的板块（diyTiles）都用 DIY 版，共用同一份板块。
        // 派系用哪一套：开了 DIY@pyc 才写 diyFactions（逐个派系写明）；只开船扩、没开 DIY 派系时写空表 {}（仅改板块、不改派系）；只开 DIY@洛瑞 不写，和以前的局一样
        const diy = msg.diyBalance === true || msg.diyPyc === true || ships;
        const diyFactions = diyFactionsOf({ luorui: msg.diyBalance === true, pyc: msg.diyPyc === true, picks: msg.diyPicks })
            ?? (ships && msg.diyBalance !== true ? {} : undefined);
        // 开了开关的电脑写进开局设置（规则和电脑的挑法都看它）；一个都没开就不写
        const bots = this.botOptions();
        const hostSeat = this.state.players.get(this.state.hostSessionId)?.seat
            ?? [...this.state.players.values()].find((p) => !p.bot)?.seat
            ?? 0;
        const customSetup = msg.customSetup === true;
        const seed = randomUUID();   // 种子随机生成，存进存档，重放时用同一个
        // 地图解析：官方大/小地图直接用内置编号；地图工坊（m-…）读库写入快照；随机地图当场按种子生成并写入快照
        const reqMapId = msg.mapId ?? MAP_ID;
        let finalMapId = reqMapId;
        let customMap: MapDef | undefined;
        if (isCustomMapId(reqMapId)) {
            const savedMap = store.getMap(reqMapId);
            if (savedMap === null) return "unknown-map";
            const check = validateMapRecord(savedMap.record);
            if (!check.ok) return "unknown-map";
            customMap = mapRecordToDef(savedMap.record as MapRecord, savedMap.id);
        } else if (isRandomMapId(reqMapId)) {
            const size = reqMapId === "random-small" ? "small" : "base";
            const riverMode: RiverMode = msg.randomRiverMode ?? "official";
            const genSeed = msg.randomSeed?.trim() || seed.slice(0, 8);
            const generated = generateRandomMap({
                size,
                variant: ships ? "ships" : "base",
                riverMode,
                ...(msg.randomPresetId ? { presetId: msg.randomPresetId } : {}),
                seed: genSeed,
            });
            finalMapId = generated.def.id;
            customMap = generated.def;
        }

        const options: SetupOptions = {
            playerCount: this.state.players.size, mapId: finalMapId,
            ...(customMap !== undefined ? { customMap } : {}),
            setupMode,
            enhanced: true, diyBalance: diy, diyTiles: diy, expansion, ships,
            ...(rebuild ? { rebuild: true } : {}),
            ...((ships || rebuild) && msg.secondFinalScore === true ? { secondFinalScore: true } : {}),
            ...(customSetup ? { customSetup: true, customSetupSeat: hostSeat } : {}),
            ...(diyFactions !== undefined ? { diyFactions } : {}),
            ...(bots.length > 0 ? { bots } : {}),
            // 不要的官方派系：一个都没去掉就不写
            ...(excluded.length > 0 ? { excludedFactions: excluded } : {}),
            // 民间派系：一个都没勾就不写，这样的局和以前的一模一样
            ...(community.length > 0 ? { communityFactions: community } : {}),
            // DIY 宫殿：一个都没勾就不写，这样的局和以前的一模一样
            ...(communityPalaces.length > 0 ? { communityPalaces } : {}),
            // 这局用到的自制派系的记录（快照）：一个都没有就不写
            ...(custom.length > 0 ? { customFactions: custom } : {}),
        };
        const game = createGame(options, seed);
        // 先存档，存成功了才算开局
        try {
            store.createGame(this.roomId, options, seed, this.savedSeats(), this.state.allowSpectate, timeoutReminder, timeoutMinutes);
            store.markWaitingStarted(this.roomId);
            if (this.chat.length > 0) store.saveChats(this.roomId, this.chat);
            for (const [acc, content] of this.waitingNotes) {
                if (content !== "") store.setRoomNote(this.roomId, acc, content);
            }
        } catch (e) {
            console.error(e);
            return "save-failed";
        }
        this.keptOpen = false;
        this.detachedWaiting.clear();
        this.waitingNotes.clear();
        this.takeovers.clear();
        this.autoPlays.clear();
        this.resetTurnClock();
        this.game = game;
        this.gameContractVersion = CONTRACT_VERSION;
        this.state.phase = "playing";
        this.lastActivity = Date.now();
        this.syncMeta();
        this.persistOutcome();
        this.broadcastSnapshot(null);
        this.scheduleBot();
        this.scheduleTimeout();
        return null;
    }

    /** 热局重放多人联机房开局：锁定原热局的开局设置、先后手与相同 BP 搭配（直接进入放初始工坊） */
    private startHotGameInternal(msg: z.infer<typeof StartMessage>): string | null {
        const hotCode = this.hotSourceCode!;
        const hotSaved = store.load(hotCode);
        if (hotSaved === null) return "not-found";
        if (this.state.players.size !== hotSaved.options.playerCount) return "hot-player-count";
        if (this.bots().some((b) => b.ai && (b.freeResources || b.freeTracks))) return "ai-no-switches";

        const extracted = extractPrefixMoves(hotSaved, "sameBp");
        if (!extracted.ok) return "hot-replay-failed";

        this.state.botSpeed = msg.botSpeed ?? "normal";
        if (msg.allowSpectate !== undefined) this.setAllowSpectate(msg.allowSpectate);
        const timeoutReminder = msg.timeoutReminder ?? this.waitingSetup.timeoutReminder ?? true;
        const timeoutMinutes = msg.timeoutMinutes ?? this.waitingSetup.timeoutMinutes ?? DEFAULT_TIMEOUT_MINUTES;
        this.state.timeoutReminder = timeoutReminder;
        this.state.timeoutMinutes = timeoutMinutes;

        [...this.state.players.values()]
            .sort((a, b) => a.seat - b.seat)
            .forEach((player, i) => (player.seat = i));

        const { bots: _oldBots, ...baseOptions } = hotSaved.options;
        const bots = this.botOptions();
        const options: SetupOptions = { ...baseOptions, ...(bots.length > 0 ? { bots } : {}) };

        try {
            store.createGame(
                this.roomId, options, hotSaved.seed, this.savedSeats(),
                this.state.allowSpectate, timeoutReminder, timeoutMinutes,
                hotSaved.contractVersion, hotCode,
            );
            extracted.prefixMoves.forEach((step, idx) => {
                store.appendMove(this.roomId, idx + 1, step.seat, step.move);
            });
            store.incrementHotPlayCount(hotCode);
            store.markWaitingStarted(this.roomId);
            if (this.chat.length > 0) store.saveChats(this.roomId, this.chat);
            for (const [acc, content] of this.waitingNotes) {
                if (content !== "") store.setRoomNote(this.roomId, acc, content);
            }
        } catch (e) {
            console.error(e);
            return "save-failed";
        }
        const replayed = replay(store.load(this.roomId)!);
        this.keptOpen = false;
        this.detachedWaiting.clear();
        this.waitingNotes.clear();
        this.takeovers.clear();
        this.autoPlays.clear();
        this.resetTurnClock();
        this.game = replayed.state;
        this.steps = replayed.steps;
        this.gameContractVersion = hotSaved.contractVersion;
        this.state.phase = "playing";
        this.lastActivity = Date.now();
        this.syncMeta();
        this.persistOutcome();
        this.broadcastSnapshot(null);
        this.scheduleBot();
        this.scheduleTimeout();
        return null;
    }

    /** 玩家人数达到目标人数时自动开局（仅在已同步开放房间设置或房主选择开放等待时生效） */
    private tryAutoStart(): boolean {
        if (this.state.phase !== "waiting" || !this.autoStartArmed || !this.state.openRoom) return false;
        const limit = this.seatLimit();
        if (this.state.players.size < 2 || this.state.players.size < limit) return false;
        const err = this.startGameInternal(this.startConfig);
        if (err !== null) {
            console.warn(`房间 ${this.roomId} 达到目标人数 (${limit}) 自动开局失败：${err}`);
            return false;
        }
        console.log(`房间 ${this.roomId} 人数达到目标 (${limit})，自动开局`);
        return true;
    }

    /** 把当前等待中的房间状态持久化到 SQLite（支持开放离开、重启恢复、房主 2 间上限与 7 天超时弃局） */
    private persistWaitingRoom() {
        if (this.state.phase !== "waiting" || this.hostAccountId === null) return;
        const hostPlayer = this.state.players.get(this.state.hostSessionId);
        const seats = this.savedWaitingSeats();
        if (!seats.some((s) => !s.bot)) return;
        const maxPlayers = this.seatLimit();
        try {
            store.upsertWaitingRoom({
                code: this.roomId,
                hostAccountId: this.hostAccountId,
                hostNickname: hostPlayer?.nickname ?? seats.find((s) => s.host)?.nickname ?? seats.find((s) => !s.bot)?.nickname ?? "",
                openRoom: this.state.openRoom,
                allowSpectate: this.state.allowSpectate,
                keptOpen: this.keptOpen,
                maxPlayers,
                seats,
                setup: { ...this.waitingSetup, maxPlayers } as unknown as Record<string, unknown>,
                startConfig: this.startConfig as unknown as Record<string, unknown>,
                createdAt: this.waitingCreatedAt,
                expiresAt: this.waitingExpiresAt,
                updatedAt: new Date(this.lastActivity).toISOString(),
                hotSourceCode: this.hotSourceCode,
            });
        } catch (e) {
            console.error(`持久化等待房间 ${this.roomId} 失败`, e);
        }
    }

    /** 从 waiting_rooms 恢复一间已开放/保留的等待中房间 */
    private resumeWaiting(code: string, by: { seatToken?: string; session?: string }) {
        if (liveRooms.has(code)) throw new Error("room-exists");
        const saved = store.getWaitingRoom(code);
        if (saved === null) throw new Error("not-found");
        if (saved.status === "abandoned") throw new Error(saved.abandonReason === "timeout" ? "room-expired" : "room-closed");
        if (saved.status !== "waiting") throw new Error("not-found");
        const account = by.session === undefined ? null : accounts.sessionAccount(by.session);
        if (by.session !== undefined && account === null) throw new Error("login-expired");
        const isSeated = (account !== null && (saved.hostAccountId === account.id || saved.seats.some((s) => s.bot !== true && s.accountId === account.id)))
            || (by.seatToken !== undefined && by.seatToken !== "" && saved.seats.some((s) => s.bot !== true && s.seatToken === by.seatToken));
        const canEnter = isSeated || (account !== null && (saved.openRoom || account.admin));
        if (!canEnter) throw new Error(account === null ? "login-required" : "not-live");

        this.roomId = code;
        this.hostAccountId = saved.hostAccountId;
        this.hotSourceCode = saved.hotSourceCode ?? null;
        this.state.hotSourceCode = this.hotSourceCode ?? "";
        this.keptOpen = saved.keptOpen;
        this.autoStartArmed = saved.openRoom || saved.keptOpen;
        this.waitingCreatedAt = saved.createdAt;
        this.waitingExpiresAt = saved.expiresAt;
        this.state.createdAt = saved.createdAt;
        this.state.expiresAt = saved.expiresAt;
        this.state.openRoom = saved.openRoom;
        this.state.allowSpectate = saved.allowSpectate;
        this.state.maxPlayers = saved.maxPlayers;
        this.waitingSetup = waitingSetupFromSaved(saved);
        this.state.timeoutReminder = this.waitingSetup.timeoutReminder;
        this.state.timeoutMinutes = this.waitingSetup.timeoutMinutes;
        this.state.setupSummary = JSON.stringify(this.waitingSetup);
        this.startConfig = { setupMode: "sets", ...(saved.startConfig as Partial<z.infer<typeof StartMessage>>) };
        this.chat = store.loadChat(code);
        this.chatSeq = this.chat.at(-1)?.seq ?? 0;
        this.lastActivity = Date.parse(saved.updatedAt) || Date.now();

        for (const seat of saved.seats) {
            if (seat.bot === true) {
                const switches: BotOption | undefined = (seat.freeResources || seat.freeTracks)
                    ? {
                        seat: seat.seat,
                        ...(seat.freeResources ? { freeResources: true as const, strength: (seat.strength as BotStrength) ?? "mid" } : {}),
                        ...(seat.freeTracks ? { freeTracks: true as const } : {}),
                    }
                    : undefined;
                this.addBot(
                    seat.seat,
                    seat.nickname,
                    switches,
                    seat.ai === true || seat.nn === true || seat.nnBase === true || seat.nnExp === true || seat.fastV14 === true || seat.vnextV3 === true,
                    seat.plus === true,
                    seat.nn === true,
                    seat.nnBase === true,
                    seat.nnExp === true,
                    seat.fastV14 === true,
                    seat.vnextV3 === true,
                );
                continue;
            }
            const player = new PlayerMeta();
            player.nickname = seat.nickname;
            player.seat = seat.seat;
            player.connected = false;
            const placeholder = `saved-seat-${seat.seat}`;
            this.state.players.set(placeholder, player);
            this.tokens.set(seat.seatToken, placeholder);
            if (seat.accountId !== undefined) this.seatAccounts.set(seat.seatToken, seat.accountId);
            if (seat.host === true || seat.accountId === saved.hostAccountId) this.state.hostSessionId = placeholder;
        }
        this.state.phase = "waiting";
        console.log(`等待房间 ${code} 从存档恢复：${saved.seats.length}/${saved.maxPlayers} 人`);
    }

    /**
     * 用存档把这一局建回来：局面用种子和指令重放；座位都在，所有人先算离线，
     * 每个座位先用一个假的 sessionId 占着，等这个人带着令牌回来（onJoin → takeOverSeat）
     */
    private resume(code: string, by: { seatToken?: string; session?: string }) {
        if (liveRooms.has(code)) throw new Error("room-exists");   // 别人已经建回来了，直接加入就行
        const saved = store.load(code);
        if (saved === null) throw new Error("not-found");
        // 只有这一局座位上的人能把房间建回来（M8-4）：凭账户，或者凭以前的座位令牌。
        // 不然谁都能把一局没人在打的对局建回来旁观（电脑还会接着走）。没人在打的局看回放
        const account = by.session === undefined ? null : accounts.sessionAccount(by.session);
        const seated = (account !== null && store.seatOf(code, account.id) !== null)
            || (by.seatToken !== undefined && by.seatToken !== "" && saved.seats.some((s) => s.bot !== true && s.seatToken === by.seatToken));
        if (!seated) throw new Error("not-live");
        const { state, steps } = replay(saved);
        const owners = new Map(store.gamePlayers(code).map((p) => [p.seat, p.accountId]));
        this.roomId = code;
        this.game = state;
        this.gameContractVersion = saved.contractVersion;
        this.steps = steps;
        this.resetTurnClock();
        this.chat = store.loadChat(code);
        this.chatSeq = this.chat.at(-1)?.seq ?? 0;
        this.autoPlays.clear();
        for (const [seat, kind] of store.getAutoPlays(code)) {
            if (kind === "random" || kind === "ai" || kind === "plus" || kind === "nn" || kind === "nnBase" || kind === "nnExp" || kind === "fastV14" || kind === "vnextV3") {
                this.autoPlays.set(seat, kind);
            }
        }
        for (const seat of saved.seats) {
            if (seat.bot === true) {
                // 开关在开局设置里存着，抄回来（对局中只是给人看的，规则看的是开局设置）
                this.addBot(
                    seat.seat,
                    seat.nickname,
                    saved.options.bots?.find((b) => b.seat === seat.seat),
                    seat.ai === true || seat.nn === true || seat.nnBase === true || seat.nnExp === true || seat.fastV14 === true || seat.vnextV3 === true,
                    seat.plus === true,
                    seat.nn === true,
                    seat.nnBase === true,
                    seat.nnExp === true,
                    seat.fastV14 === true,
                    seat.vnextV3 === true,
                );
                continue;
            }
            const player = new PlayerMeta();
            player.nickname = seat.nickname;
            player.seat = seat.seat;
            player.connected = false;
            player.autoPlay = this.autoPlays.get(seat.seat) ?? "";
            const placeholder = `saved-seat-${seat.seat}`;
            this.state.players.set(placeholder, player);
            this.tokens.set(seat.seatToken, placeholder);
            // 座位归谁看 game_players（开局以后认领的、管理员指的都在那里），存档的座位里记的是开局那一刻的
            const accountId = owners.get(seat.seat) ?? null;
            if (accountId !== null) this.seatAccounts.set(seat.seatToken, accountId);
            if (seat.host === true) this.state.hostSessionId = placeholder;
        }
        this.state.phase = "playing";
        this.state.allowSpectate = store.allowSpectate(code);
        const timeout = store.timeoutConfig(code);
        this.state.timeoutReminder = timeout.enabled;
        this.state.timeoutMinutes = timeout.minutes;
        this.syncMeta();
        this.persistOutcome();
        this.scheduleBot();   // 轮到电脑的时候存的档：建回来以后电脑接着走
        this.scheduleTimeout();
        console.log(`房间 ${code} 从存档重建：${saved.moves.length} 步`);
    }

    onJoin(client: Client, options: unknown) {
        const { seatToken: given, session, spectate } = JoinOptions.parse(options);  // 不合法会抛错，加入失败
        // 带了令牌却认不出来（过期了、退出了、账户停用了）：不当成没登录的人放进来，让网页重新登录
        const account = session === undefined ? null : accounts.sessionAccount(session);
        if (session !== undefined && account === null) throw new Error("login-expired");

        // 1. 登录着，这个账户在这一局有座位：回到那个座位（哪台设备都行；别的设备上开着的那个被请出去）
        if (account !== null) {
            const token = this.tokenOfAccount(account.id);
            if (token !== undefined) {
                this.takeOverSeat(client, token, this.tokens.get(token)!);
                return;
            }
        }

        // 2. 带着认识的座位令牌（以前的浏览器）：回到原来的座位
        const oldSessionId = given === undefined ? undefined : this.tokens.get(given);
        if (given !== undefined && oldSessionId !== undefined) {
            const owner = this.seatAccounts.get(given);
            if (owner !== undefined && account !== null && owner !== account.id) throw new Error("not-your-seat");
            // 还没归人的座位，登录着凭令牌回来：归给他（令牌说了算）
            if (owner === undefined && account !== null) this.attachAccount(given, account.id);
            this.takeOverSeat(client, given, oldSessionId);
            return;
        }

        // 3. 新来的：M8-3 起要登录。抛出的错误信息前端会收到
        if (account === null) throw new Error("login-required");
        // 旁观（M8-4）：点了"旁观"进来的；或者坐不了（开局了、满了）。不占座位
        if (spectate === true || this.state.phase !== "waiting" || this.state.players.size >= this.seatLimit()) {
            // 不让旁观时告诉他为什么进不来：本来想坐下、房间满了的，还是说"满了"
            this.addSpectator(client, account, spectate !== true && this.state.phase === "waiting" ? "room-full" : "no-spectate");
            return;
        }
        // 新坐下：只能在开局前
        if (!this.state.hostSessionId && this.hostAccountId === null) {
            if (store.countHostActiveWaiting(account.id) >= MAX_HOST_WAITING_ROOMS) {
                throw new Error("host-room-limit");
            }
        }
        const nickname = account.nickname;
        let seatToken = given ?? randomBytes(24).toString("hex");
        while (this.tokens.has(seatToken)) seatToken = randomBytes(24).toString("hex");

        const player = new PlayerMeta();
        player.nickname = nickname;
        player.seat = this.nextFreeSeat();
        this.state.players.set(client.sessionId, player);
        this.tokens.set(seatToken, client.sessionId);
        this.seatAccounts.set(seatToken, account.id);
        if (!this.state.hostSessionId) {
            this.state.hostSessionId = client.sessionId;
            this.hostAccountId = account.id;
        }
        this.lastActivity = Date.now();
        this.persistWaitingRoom();
        console.log(`${nickname} 加入房间 ${this.roomId}，座位 ${player.seat}`);
        // 玩家数达到房主设定的人数上限时自动开始游戏
        this.tryAutoStart();
    }

    // 非主动断线（网络抖动、合上笔记本、刷新页面……）
    onDrop(client: Client, code: CloseCode) {
        // 旁观的人断线不留名额（接着就会走到 onLeave），回来重新进
        if (this.watchers.has(client.sessionId) || this.leaving.has(client.sessionId)) return;
        const player = this.state.players.get(client.sessionId);
        if (player) player.connected = false;
        this.allowReconnection(client, RECONNECT_SECONDS).catch(() => { });
    }

    onReconnect(client: Client) {
        const player = this.state.players.get(client.sessionId);
        // 断线的这段时间里，座位已经被同一个令牌的新连接接走了：这个旧连接不要了
        if (!player) {
            client.leave(SEAT_TAKEN);
            return;
        }
        player.connected = true;
    }

    // 真正离开（主动离开，或者重连超时）
    onLeave(client: Client, code: CloseCode) {
        if (this.leaving.delete(client.sessionId)) return;
        if (this.watchers.delete(client.sessionId)) {
            this.state.spectators.delete(client.sessionId);
            return;
        }
        const player = this.state.players.get(client.sessionId);
        if (!player) return;   // 座位已经被同一个令牌的新连接接走了

        if (this.state.phase === "waiting") {
            // 房主/玩家明确选择"开放房间等待玩家加入 / 保留座位"，或开放房间里非主动断线：保留座位，标记离线
            if (this.detachedWaiting.delete(client.sessionId) || (this.keptOpen && code !== CloseCode.CONSENTED)) {
                player.connected = false;
                this.persistWaitingRoom();
                this.dismissIfNobodySeated();
                return;
            }
            // 开局前主动离开：让出座位，令牌作废
            this.state.players.delete(client.sessionId);
            for (const [token, sessionId] of this.tokens) {
                if (sessionId === client.sessionId) {
                    this.tokens.delete(token);
                    this.seatAccounts.delete(token);
                }
            }
            if (this.state.hostSessionId === client.sessionId) {
                // 房主走了，把房主交给剩下的第一个人（电脑不能当房主）
                const first = [...this.state.players.keys()].find((id) => !id.startsWith(BOT_KEY));
                this.state.hostSessionId = first ?? "";
                this.hostAccountId = first ? this.clientAccountId(first) : null;
            }
            const hasHuman = [...this.state.players.values()].some((p) => !p.bot);
            if (hasHuman) {
                this.persistWaitingRoom();
            } else if (!this.keptOpen && store.getWaitingRoom(this.roomId)?.status === "waiting") {
                store.deleteWaitingRoom(this.roomId);
            }
        } else {
            // 开局后：保留座位，等这个人凭令牌回来
            player.connected = false;
        }
        this.dismissIfNobodySeated();
    }

    // ---------- 旁观（M8-4） ----------

    /**
     * 进来旁观：不占座位，只能看（发指令会被拒绝：他不在座位上）。
     * 房主关了旁观就进不来，管理员除外；最多 MAX_SPECTATORS 个，管理员不占这个数。
     * 同一个账户再开一个窗口来看：旧的那个请出去（一个账户只占一个名额）
     */
    private addSpectator(client: Client, account: { id: string; nickname: string; admin: boolean }, refused: "room-full" | "no-spectate") {
        if (!this.state.allowSpectate && !account.admin) throw new Error(refused);
        for (const [sessionId, w] of this.watchers) {
            if (w.accountId === account.id) this.dismiss(sessionId, SEAT_TAKEN);
        }
        const others = [...this.watchers.values()].filter((w) => !w.admin).length;
        if (!account.admin && others >= MAX_SPECTATORS) throw new Error("spectators-full");
        const spectator = new SpectatorMeta();
        spectator.nickname = account.nickname;
        this.watchers.set(client.sessionId, { accountId: account.id, admin: account.admin });
        this.state.spectators.set(client.sessionId, spectator);
        console.log(`${account.nickname} 进房间 ${this.roomId} 旁观`);
    }

    /** 开、关旁观。关掉时正在看的人请出去（管理员留着） */
    private setAllowSpectate(allow: boolean) {
        this.state.allowSpectate = allow;
        if (allow) return;
        for (const [sessionId, w] of this.watchers) {
            if (!w.admin) this.dismiss(sessionId, SPECTATE_OFF);
        }
    }

    /** 座位上有没有真人在线 */
    private anyoneSeated(): boolean {
        return [...this.state.players.values()].some((p) => !p.bot && p.connected);
    }

    /**
     * 座位上的真人都走了（离开了、掉线太久）：旁观的人也请出去，房间跟着就关了。
     * 不然只要有一个人开着旁观的页面，这个没人在打的房间就一直关不掉
     */
    private dismissIfNobodySeated() {
        if (this.anyoneSeated()) return;
        for (const sessionId of [...this.watchers.keys()]) this.dismiss(sessionId, ROOM_EMPTY);
    }

    /** 把一个旁观的人请出去：名单里马上去掉，连接带着 code 关上（前端看 code 知道为什么） */
    private dismiss(sessionId: string, code: number) {
        this.watchers.delete(sessionId);
        this.state.spectators.delete(sessionId);
        const client = this.clients.getById(sessionId);
        if (client === undefined) return;
        this.leaving.add(sessionId);
        client.leave(code);
    }

    /** 当前房间允许的最大座位数：等待开局时看房主设的 maxPlayers（至少不小于已坐人数），开局后为 MAX_PLAYERS */
    private seatLimit(): number {
        if (this.state.phase !== "waiting") return MAX_PLAYERS;
        return Math.min(MAX_PLAYERS, Math.max(2, this.state.players.size, this.state.maxPlayers || MAX_PLAYERS));
    }

    /** 首页"等待中的对局"里这一间房的那一行；已开局，或既没有真人在线也没标记开放保留时返回 null */
    waitingInfo(accountId: string): LobbyWaitingRoom | null {
        if (this.state.phase !== "waiting" || (!this.anyoneSeated() && !this.keptOpen)) return null;
        const players = [...this.state.players.values()]
            .sort((a, b) => a.seat - b.seat)
            .map((p) => ({ seat: p.seat, nickname: p.nickname, bot: p.bot, connected: p.connected }));
        const host = this.state.players.get(this.state.hostSessionId);
        const maxPlayers = this.seatLimit();
        const isHost = this.hostAccountId !== null && this.hostAccountId === accountId;
        const mine = isHost || [...this.seatAccounts.values()].includes(accountId);
        return {
            code: this.roomId,
            hostNickname: host?.nickname ?? players.find((p) => !p.bot)?.nickname ?? players[0]?.nickname ?? "",
            players,
            maxPlayers,
            openRoom: this.state.openRoom,
            allowSpectate: this.state.allowSpectate,
            setup: { ...this.waitingSetup, maxPlayers },
            createdAt: this.waitingCreatedAt,
            expiresAt: this.waitingExpiresAt,
            mine,
            isHost,
        };
    }

    /**
     * 首页"正在进行的对局"里这一局的那一行（M8-4）；没开局、打完了、弃局了、座位上没有真人在线的不列，返回 null。
     * accountId：看的这个人，用来算 mine（他在这一局有没有座位）
     */
    lobbyInfo(accountId: string): LobbyGame | null {
        const game = this.game;
        if (game === null || this.state.phase !== "playing" || store.abandonedAt(this.roomId) !== null) return null;
        if (!this.anyoneSeated()) return null;   // 座位上的人都掉线了（还在等他们重连）：不算正在打
        const players = [...this.state.players.values()]
            .sort((a, b) => a.seat - b.seat)
            .map((p) => ({
                seat: p.seat, nickname: p.nickname, bot: p.bot, connected: p.connected,
                faction: game.players[p.seat]?.faction ?? null, factionName: customFactionName(game.players[p.seat]?.faction),
                vp: game.players[p.seat]?.vp ?? null,
            }));
        const { playerCount, mapId, customMap, setupMode, enhanced, diyBalance, diyTiles, diyFactions, expansion, ships, secondFinalScore, rebuild, customSetup, excludedFactions, communityFactions, communityPalaces } = game.options;
        return {
            code: this.roomId, round: game.round, steps: game.version,
            options: { playerCount, mapId, ...(customMap ? { customMap } : {}), setupMode, enhanced, diyBalance, diyTiles, diyFactions, expansion, ships, secondFinalScore, rebuild, customSetup, excludedFactions, communityFactions, communityPalaces },
            contractVersion: this.gameContractVersion,
            players,
            active: this.state.activeSeat >= 0 ? this.state.activeSeat : null,
            spectators: this.state.spectators.size, allowSpectate: this.state.allowSpectate,
            mine: [...this.seatAccounts.values()].includes(accountId) || store.seatOf(this.roomId, accountId) !== null,
        };
    }

    /**
     * 这个账户在这一局坐的座位的令牌；没坐是 undefined。
     * 房间里记着的找不到，再看存档（开局以后在"我的对局"里认领的、管理员指的，房间里还不知道）
     */
    private tokenOfAccount(accountId: string): string | undefined {
        for (const [token, id] of this.seatAccounts) if (id === accountId && this.tokens.has(token)) return token;
        if (this.state.phase === "waiting") return undefined;
        const seat = store.seatOf(this.roomId, accountId);
        if (seat === null) return undefined;
        for (const [token, sessionId] of this.tokens) {
            if (this.state.players.get(sessionId)?.seat === seat) {
                this.seatAccounts.set(token, accountId);
                return token;
            }
        }
        return undefined;
    }

    /** 座位归给一个账户：房间里记上；开了局的也写进存档 */
    private attachAccount(token: string, accountId: string) {
        this.seatAccounts.set(token, accountId);
        const seat = this.state.players.get(this.tokens.get(token) ?? "")?.seat;
        if (this.state.phase !== "waiting" && seat !== undefined) store.setSeatAccount(this.roomId, seat, accountId, "token");
    }

    /** 凭令牌回到座位：座位从旧的 sessionId 挪到新的 sessionId 名下 */
    private takeOverSeat(client: Client, seatToken: string, oldSessionId: string) {
        const old = this.state.players.get(oldSessionId)!;
        const player = new PlayerMeta();
        player.nickname = old.nickname;
        player.seat = old.seat;
        player.connected = true;
        player.aiTakeover = old.aiTakeover;
        player.aiTakeoverMode = old.aiTakeoverMode;
        player.autoPlay = this.autoPlays.get(old.seat) ?? old.autoPlay;
        this.state.players.delete(oldSessionId);
        this.state.players.set(client.sessionId, player);
        this.tokens.set(seatToken, client.sessionId);
        // 房主回来了；或者房间是从以前的存档（没记房主是谁）重建的，还没有房主：第一个回来的人当房主
        if (this.state.hostSessionId === oldSessionId || !this.state.players.has(this.state.hostSessionId)) {
            this.state.hostSessionId = client.sessionId;
        }
        // 旧的连接还开着（比如另一个标签页开着同一个座位）：请它离开
        this.clients.getById(oldSessionId)?.leave(SEAT_TAKEN);
        console.log(`${player.nickname} 凭令牌回到房间 ${this.roomId}，座位 ${player.seat}`);
    }

    /** 等待房间持久化用：保留电脑的开关和强度 */
    private savedWaitingSeats(): SavedWaitingSeat[] {
        const seats: SavedWaitingSeat[] = [...this.tokens].map(([seatToken, sessionId]) => {
            const player = this.state.players.get(sessionId)!;
            const accountId = this.seatAccounts.get(seatToken);
            return {
                seat: player.seat, nickname: player.nickname, seatToken,
                ...(sessionId === this.state.hostSessionId ? { host: true } : {}),
                ...(accountId !== undefined ? { accountId } : {}),
            };
        });
        for (const bot of this.bots()) {
            seats.push({
                seat: bot.seat, nickname: bot.nickname, seatToken: "", bot: true,
                ...(bot.ai ? { ai: true } : {}),
                ...(bot.plus ? { plus: true } : {}),
                ...(bot.nn ? { nn: true } : {}),
                ...(bot.nnBase ? { nnBase: true } : {}),
                ...(bot.nnExp ? { nnExp: true } : {}),
                ...(bot.fastV14 ? { fastV14: true } : {}),
                ...(bot.vnextV3 ? { vnextV3: true } : {}),
                ...(bot.freeResources ? { freeResources: true, strength: bot.strength } : {}),
                ...(bot.freeTracks ? { freeTracks: true } : {}),
            });
        }
        return seats;
    }

    /** 存档用：每个座位上是谁、令牌是什么。电脑没有令牌，记一个 bot */
    private savedSeats(): SavedSeat[] {
        const seats: SavedSeat[] = [...this.tokens].map(([seatToken, sessionId]) => {
            const player = this.state.players.get(sessionId)!;
            const accountId = this.seatAccounts.get(seatToken);
            return {
                seat: player.seat, nickname: player.nickname, seatToken,
                ...(sessionId === this.state.hostSessionId ? { host: true } : {}),
                ...(accountId !== undefined ? { accountId } : {}),
            };
        });
        for (const bot of this.bots()) seats.push({
            seat: bot.seat, nickname: bot.nickname, seatToken: "", bot: true,
            ...(bot.ai ? { ai: true } : {}),
            ...(bot.plus ? { plus: true } : {}),
            ...(bot.nn ? { nn: true } : {}),
            ...(bot.nnBase ? { nnBase: true } : {}),
            ...(bot.nnExp ? { nnExp: true } : {}),
            ...(bot.fastV14 ? { fastV14: true } : {}),
            ...(bot.vnextV3 ? { vnextV3: true } : {}),
        });
        return seats;
    }

    private nextFreeSeat(): number {
        const taken = new Set([...this.state.players.values()].map((p) => p.seat));
        let seat = 0;
        while (taken.has(seat)) seat++;
        return seat;
    }

    /** 把局面里大家都要看的几样同步到 RoomMeta */
    private syncMeta() {
        if (!this.game) return;
        this.state.version = this.game.version;
        // 现在该谁操作：有人在做决定就是他，否则是正在行动的人；都没有是 -1
        this.state.activeSeat = this.game.pending[0]?.seat ?? this.game.turn?.seat ?? -1;
        if (this.game.phase === "ended") this.state.phase = "ended";
    }

    /** 把当前局面概要写穿透到 SQLite 与 admin 缓存，重启或拉列表时免重放 */
    private persistOutcome() {
        if (!this.game) return;
        try {
            const seats = [...this.state.players.values()].map((p) => ({ seat: p.seat }));
            const outcome = outcomeFromState(this.game, seats, this.game.options.playerCount);
            recordGameOutcome(this.roomId, this.game.version, outcome);
        } catch (e) {
            console.error(`持久化对局概要失败 (${this.roomId})`, e);
        }
    }

    // ---------- 走一步（人和电脑都从这里走） ----------

    /**
     * seat 走一步 move：引擎检查、执行，存档，广播。走不了返回拒绝原因，什么都不变。
     * 走完如果轮到电脑了，排上电脑的下一步
     */
    private play(seat: Seat, move: Move, auto = false, takeover = false, aiPlay = false): RuleError | "save-failed" | null {
        const game = this.game!;
        const error = validateMove(game, seat, move);
        if (error) return error;

        const { state, events } = applyMove(game, seat, move);
        const meta = (auto || takeover || aiPlay)
            ? {
                ...(auto ? { auto: true as const } : {}),
                ...(takeover ? { takeover: true as const } : {}),
                ...(aiPlay ? { aiPlay: true as const } : {}),
            }
            : undefined;
        // 先存档，存成功了这一步才算数；存不了就当没发生过
        try {
            store.appendMove(this.roomId, state.version, seat, move, meta);
        } catch (e) {
            console.error(e);
            return "save-failed";
        }
        const step: LoggedStep = {
            seat, move, events, at: new Date().toISOString(),
            ...meta,
        };
        this.game = state;
        this.lastActivity = Date.now();
        this.steps.push(step);
        const prevActiveSeat = game.phase === "ended" ? null : (game.pending[0]?.seat ?? game.turn?.seat ?? null);
        const nextActiveSeat = state.phase === "ended" ? null : (state.pending[0]?.seat ?? state.turn?.seat ?? null);
        const turnOrPhaseChanged = events.some((e) => e.type === "turn" || e.type === "phase");
        const nonActionActorChanged = (state.phase !== "actions" || state.turn === null)
            && (nextActiveSeat !== prevActiveSeat || state.phase !== game.phase || state.round !== game.round);
        if (turnOrPhaseChanged || nonActionActorChanged) {
            this.resetTurnClock();
        }
        this.cleanupCompletedTakeovers(seat, move);
        this.syncMeta();
        this.persistOutcome();
        this.broadcastSnapshot(step);
        this.scheduleBot();
        this.scheduleTimeout();
        if (state.phase === "ended") {
            try {
                recordEndedGameStats(store, this.roomId);
            } catch (e) {
                console.error(`写入终局统计缓存失败 (${this.roomId})`, e);
            }
            try {
                updateHotGameScoreFromEnded(this.roomId, state);
            } catch (e) {
                console.error(`更新热局最高分失败 (${this.roomId})`, e);
            }
        }
        return null;
    }

    // ---------- 电脑玩家（房主加的：随机电脑、AI 电脑） ----------

    /**
     * 电脑坐到 seat 号座位上。电脑一直算在线，没有令牌。
     * 名字不给的话起"电脑 N"（AI 电脑起"AI N"，AI+ 起"AI+ N"），N 是还没被别的电脑用掉的最小编号。
     * ai：AI 电脑（M9-3），不能带开关；plus：AI+（M9-7，只在 ai 时算）
     */
    private addBot(seat: Seat, nickname?: string, switches?: BotOption, ai = false, plus = false, nn = false, nnBase = false, nnExp = false, fastV14 = false, vnextV3 = false) {
        let k = 0;
        while (this.state.players.has(`${BOT_KEY}${k}`)) k++;
        const bot = new PlayerMeta();
        const normVnext = ai && vnextV3;
        const normFast = ai && !normVnext && fastV14;
        const normNnExp = ai && !normVnext && !normFast && nnExp;
        const normNnBase = ai && !normVnext && !normFast && !normNnExp && nnBase;
        const normNn = ai && !normVnext && !normFast && !normNnExp && !normNnBase && nn;
        const normPlus = ai && !normVnext && !normFast && !normNnExp && !normNnBase && !normNn && plus;
        bot.nickname = nickname ?? this.freeBotName(kindOf({ ai, plus: normPlus, nn: normNn, nnBase: normNnBase, nnExp: normNnExp, fastV14: normFast, vnextV3: normVnext }));
        bot.seat = seat;
        bot.bot = true;
        bot.ai = ai;
        bot.plus = normPlus;
        bot.nn = normNn;
        bot.nnBase = normNnBase;
        bot.nnExp = normNnExp;
        bot.fastV14 = normFast;
        bot.vnextV3 = normVnext;
        bot.freeResources = !ai && switches?.freeResources === true;
        bot.freeTracks = !ai && switches?.freeTracks === true;
        bot.strength = switches?.strength ?? "mid";
        this.state.players.set(`${BOT_KEY}${k}`, bot);
    }

    /** 新电脑的名字："电脑 N""AI N""AI+ N""NN N""NN-Base N""fast-v14 N""vnext-v3 N"，N 是还没被别的电脑用掉的最小编号 */
    private freeBotName(kind: BotKind): string {
        const prefix =
            kind === "vnextV3" ? AI_VNEXT_V3_NAME :
            kind === "fastV14" ? AI_FAST_V14_NAME :
            kind === "nnExp" ? AI_NN_EXP_NAME :
            kind === "nnBase" ? AI_NN_BASE_NAME :
            kind === "nn" ? AI_NN_NAME :
            kind === "plus" ? AI_PLUS_NAME :
            kind === "ai" ? AI_NAME :
            BOT_NAME;
        const names = new Set(this.bots().map((b) => b.nickname));
        let n = 1;
        while (names.has(`${prefix} ${n}`)) n++;
        return `${prefix} ${n}`;
    }

    /** 开局设置里的 bots：开了开关的电脑各一条（强度只在开了无视资源时写）。座位号要先排好再调 */
    private botOptions(): BotOption[] {
        return this.bots()
            .filter((b) => b.freeResources || b.freeTracks)
            .sort((a, b) => a.seat - b.seat)
            .map((b) => ({
                seat: b.seat,
                ...(b.freeResources ? { freeResources: true as const, strength: b.strength as BotStrength } : {}),
                ...(b.freeTracks ? { freeTracks: true as const } : {}),
            }));
    }

    /** 房间里所有的电脑 */
    private bots(): PlayerMeta[] {
        return [...this.state.players.values()].filter((p) => p.bot);
    }

    /** 这个人能不能替电脑摆放：他是房主，或者房主不在线 */
    private canPlaceForBots(sessionId: string): boolean {
        if (sessionId === this.state.hostSessionId) return true;
        return this.state.players.get(this.state.hostSessionId)?.connected !== true;
    }

    /** 坐在 seat 号座位上的电脑的键；那里不是电脑返回 undefined */
    private botKeyAt(seat: Seat): string | undefined {
        return [...this.state.players.entries()].find(([, p]) => p.bot && p.seat === seat)?.[0];
    }

    /** seat 号座位上是不是电脑 */
    private isBotSeat(seat: Seat): boolean {
        return this.botKeyAt(seat) !== undefined;
    }

    /** seat 号座位上的电脑是否由自己接管开局初始建筑落位（PlacementNet） */
    private botPlacesOwnSetup(seat: Seat): boolean {
        const key = this.botKeyAt(seat);
        if (key === undefined) return false;
        const bot = this.state.players.get(key)!;
        if (bot.vnextV3) return GameRoom.aiVnextV3.placesOwnSetup === true;
        if (bot.fastV14) return GameRoom.aiFastV14.placesOwnSetup === true;
        if (bot.nnExp) return GameRoom.aiNnExp.placesOwnSetup === true;
        if (bot.nnBase) return GameRoom.aiNnBase.placesOwnSetup === true;
        if (bot.nn) return GameRoom.aiNn.placesOwnSetup === true;
        if (bot.plus) return GameRoom.aiPlus.placesOwnSetup === true;
        if (bot.ai) return GameRoom.ai.placesOwnSetup === true;
        return GameRoom.aiRandom.placesOwnSetup === true;
    }

    /**
     * 人发来的指令替哪个座位走：
     * 开局摆放（初始工坊、奥马尔的塔、僧侣的大学）轮到需要代摆的电脑时，由房主替电脑放；自主落位的 NN 电脑不代摆。
     * 房主不在线（断线、离开了）的时候，别的真人也能替电脑放，免得卡住
     */
    private seatFor(sessionId: string, seat: Seat): Seat {
        if (!this.canPlaceForBots(sessionId) || !this.game || !isSetupPlacement(this.game)) return seat;
        const placing = this.game.pending[0].seat;
        return this.isBotSeat(placing) && !this.botPlacesOwnSetup(placing) ? placing : seat;
    }

    /**
     * 局面变了以后调用：现在轮到电脑（而且不是要房主替它摆放的决定），就过一会儿让电脑走一步。
     * 几个电脑连着轮到时，一个走完 play 里又调用这里，下一个接着走。
     * 先取消还没走的那一步：撤销以后局面变了，要重新看轮到谁
     */
    private scheduleBot(immediateTakeover = false) {
        this.botTimer?.clear();
        this.botTimer = null;
        if (!this.game || this.game.phase === "ended") return;
        // 轮到的人设了自动吸能、这一个按设置能自动回应：过一会儿替他回应（autoMove）
        if (this.autoMove() !== null) {
            this.botTimer = this.clock.setTimeout(() => this.playAuto(), GameRoom.botDelayMs ?? AUTO_LEECH_DELAY);
            return;
        }
        const seat = this.state.activeSeat;
        if (seat < 0) return;
        if (this.isBotSeat(seat)) {
            if (isSetupPlacement(this.game) && !this.botPlacesOwnSetup(seat)) return;
            const delay = GameRoom.botDelayMs ?? BOT_DELAY[this.state.botSpeed as BotSpeed] ?? BOT_DELAY.normal;
            this.botTimer = this.clock.setTimeout(() => this.botMove(seat), delay);
            return;
        }
        // 超时后被房主指派 AI 接替的真人座位：按 AI 接替规则自动走棋
        if (this.takeovers.has(seat)) {
            const delay = GameRoom.botDelayMs ?? (immediateTakeover ? 150 : (BOT_DELAY[this.state.botSpeed as BotSpeed] ?? BOT_DELAY.normal));
            this.botTimer = this.clock.setTimeout(() => this.takeoverMove(seat), delay);
            return;
        }
        // 玩家自己开启的本局持久化自动托管：即使掉线也继续由所选 AI 代打，直到本人更改
        if (this.autoPlays.has(seat)) {
            const delay = GameRoom.botDelayMs ?? (immediateTakeover ? 150 : (BOT_DELAY[this.state.botSpeed as BotSpeed] ?? BOT_DELAY.normal));
            this.botTimer = this.clock.setTimeout(() => this.autoPlayMove(seat), delay);
        }
    }

    /** 把某个座位的持久化自动托管状态同步到 RoomMeta.players */
    private syncAutoPlayMeta(seat: Seat) {
        const kind = this.autoPlays.get(seat) ?? "";
        for (const p of this.state.players.values()) {
            if (!p.bot && p.seat === seat) p.autoPlay = kind;
        }
    }

    // ---------- 超时提醒与 AI 接替 ----------

    /** 把某个座位的 AI 接替状态同步到 RoomMeta.players */
    private syncTakeoverMeta(seat: Seat) {
        const entry = this.takeovers.get(seat);
        for (const p of this.state.players.values()) {
            if (!p.bot && p.seat === seat) {
                p.aiTakeover = entry?.kind ?? "";
                p.aiTakeoverMode = entry?.mode ?? "";
            }
        }
    }

    /** 取消某个座位的 AI 接替状态 */
    private clearTakeover(seat: Seat) {
        if (!this.takeovers.delete(seat)) return;
        this.syncTakeoverMeta(seat);
    }

    /** 每走完一步后检查一次性"仅本次行动"的 AI 接替是否已完成；对局结束时清掉所有接替 */
    private cleanupCompletedTakeovers(actedSeat?: Seat, actedMove?: Move) {
        if (!this.game) return;
        for (const [seat, entry] of [...this.takeovers]) {
            if (this.game.phase === "ended") {
                this.clearTakeover(seat);
                continue;
            }
            if (entry.mode !== "turn") continue;
            if (entry.scope === "turn") {
                // 回合级接替：一直持续到本回合结束（即使中途插入了其他玩家的吸能决策也不中断）；
                // 若其他玩家均已 pass，endTurn 后下一回合仍轮到自己，也应立即结束本次接替。
                const endedOwnTurn = actedSeat === seat && actedMove?.t === "endTurn" && this.game.pending[0]?.seat !== seat;
                if (endedOwnTurn || this.game.round !== entry.round || (this.game.turn?.seat !== seat && this.game.pending[0]?.seat !== seat)) {
                    this.clearTakeover(seat);
                }
            } else {
                // 独立决策级接替（开局选秀/放初始工坊/吸能等）：该座位的连续待决策完成后即停止
                if (this.game.pending[0]?.seat !== seat) {
                    this.clearTakeover(seat);
                }
            }
        }
    }

    /** 重置当前行动回合计时器（进入新回合、新阶段或开局/重建时调用） */
    private resetTurnClock() {
        this.turnSeq++;
        this.activeTurnClock = null;
    }

    /** 暂停当前行动回合计时器，将截至 now 的时长累加进 elapsedMs */
    private pauseTurnClock(now = Date.now()) {
        if (this.activeTurnClock !== null && this.activeTurnClock.runningSince !== null) {
            this.activeTurnClock.elapsedMs += Math.max(0, now - this.activeTurnClock.runningSince);
            this.activeTurnClock.runningSince = null;
        }
    }

    /** 清空当前超时状态与计时器 */
    private clearTimeoutState() {
        this.timeoutTimer?.clear();
        this.timeoutTimer = null;
        this.state.turnStartedAt = 0;
        this.state.turnTimedOut = false;
        this.state.timedOutSeat = -1;
    }

    /** 局面或接替状态变化后重新计算是否需要对当前人类行动玩家启动超时计时 */
    private scheduleTimeout() {
        const now = Date.now();
        this.pauseTurnClock(now);
        this.clearTimeoutState();
        if (!this.game || this.game.phase === "ended" || !this.state.timeoutReminder) return;
        // 正等着自动吸能自动回应的 0.5 秒间隙不算人类超时等待（也不计入当前回合玩家的计时）
        if (this.autoMove() !== null) return;
        const seat = this.state.activeSeat;
        if (seat < 0 || this.isBotSeat(seat) || this.takeovers.has(seat) || this.autoPlays.has(seat)) return;

        // 行动阶段轮到当前回合玩家自己操作，或非行动阶段同一玩家连续结算多个待决策时，沿用累计耗时
        // （撤回不重置，并列决策间切换/连续结算不重置，他人吸能期间暂停不累加且不覆盖回合玩家时钟）
        const isOwnActionTurn = this.game.phase === "actions" && this.game.turn !== null && this.game.turn.seat === seat;
        const isNonActionDecision = this.game.phase !== "actions" || this.game.turn === null;
        let elapsedMs = 0;
        if (isOwnActionTurn || isNonActionDecision) {
            if (
                this.activeTurnClock === null
                || this.activeTurnClock.seq !== this.turnSeq
                || this.activeTurnClock.seat !== seat
                || this.activeTurnClock.phase !== this.game.phase
                || this.activeTurnClock.round !== this.game.round
            ) {
                this.activeTurnClock = { seq: this.turnSeq, seat, phase: this.game.phase, round: this.game.round, elapsedMs: 0, runningSince: now };
            } else {
                this.activeTurnClock.runningSince = now;
                elapsedMs = this.activeTurnClock.elapsedMs;
            }
        }

        const totalDelayMs = GameRoom.timeoutDelayMs ?? this.state.timeoutMinutes * 60_000;
        this.state.turnStartedAt = now - elapsedMs;
        const remainingMs = totalDelayMs - elapsedMs;
        if (remainingMs <= 0) {
            this.state.turnTimedOut = true;
            this.state.timedOutSeat = seat;
            return;
        }
        this.timeoutTimer = this.clock.setTimeout(() => {
            this.timeoutTimer = null;
            if (!this.game || this.game.phase === "ended" || !this.state.timeoutReminder) return;
            if (this.state.activeSeat !== seat || this.isBotSeat(seat) || this.takeovers.has(seat) || this.autoPlays.has(seat)) return;
            this.state.turnTimedOut = true;
            this.state.timedOutSeat = seat;
        }, remainingMs);
    }

    /** 持久化自动托管：替开启了“自动替我走”的真人座位走一步（即使该玩家掉线） */
    private async autoPlayMove(seat: Seat) {
        this.botTimer = null;
        const game = this.game;
        const kind = this.autoPlays.get(seat);
        if (!game || game.phase === "ended" || !kind || this.state.activeSeat !== seat) return;
        const moves = getLegalMoves(game, seat);
        if (moves.length === 0) return;
        const expectedVersion = game.version;
        const move = await this.aiMoveAsync(game, seat, moves, kind);
        if (!this.game || this.game.version !== expectedVersion || this.game.phase === "ended" || this.autoPlays.get(seat) !== kind || this.state.activeSeat !== seat) return;
        let error = this.play(seat, move, false, false, true);
        if (error !== null && error !== "save-failed") {
            console.error(`房间 ${this.roomId}：自动托管（座位 ${seat}）走的一步被拒绝了：${error}。改成随机挑一条`);
            error = this.play(seat, pickRandomMove(this.game, moves), false, false, true);
        }
        if (error === "save-failed") this.scheduleBot();
        else if (error) console.error(`房间 ${this.roomId}：自动托管走的一步被拒绝了：${error}`);
    }

    /** AI 接替超时真人玩家走一步 */
    private async takeoverMove(seat: Seat) {
        this.botTimer = null;
        const game = this.game;
        const entry = this.takeovers.get(seat);
        if (!game || game.phase === "ended" || !entry || this.state.activeSeat !== seat) return;
        const moves = getLegalMoves(game, seat);
        if (moves.length === 0) return;
        const expectedVersion = game.version;
        const move = await this.aiMoveAsync(game, seat, moves, entry.kind);
        if (!this.game || this.game.version !== expectedVersion || this.game.phase === "ended" || !this.takeovers.has(seat) || this.state.activeSeat !== seat) return;
        let error = this.play(seat, move, false, true);
        if (error !== null && error !== "save-failed") {
            console.error(`房间 ${this.roomId}：AI 接替（座位 ${seat}）走的一步被拒绝了：${error}。改成随机挑一条`);
            error = this.play(seat, pickRandomMove(this.game, moves), false, true);
        }
        if (error === "save-failed") this.scheduleBot();
        else if (error) console.error(`房间 ${this.roomId}：AI 接替走的一步被拒绝了：${error}`);
    }

    // ---------- 自动吸能（玩家在账户里设的，autoLeech.ts） ----------

    /** 现在要替谁回应吸能：替他走的那一步；不用是 null。设置每次现读（改了马上生效） */
    private autoMove(): { seat: Seat; move: Move } | null {
        if (!this.game) return null;
        return autoLeechMove(this.game, (seat) => {
            if (this.isBotSeat(seat)) return null;
            const accountId = this.accountAtSeat(seat);
            return accountId === null ? null : accounts.prefsOf(accountId).autoLeech;
        });
    }

    /** 这个连接对应的登录账户编号（座位上的玩家或旁观者）；没登录是 null */
    private clientAccountId(sessionId: string): string | null {
        const watcher = this.watchers.get(sessionId);
        if (watcher !== undefined) return watcher.accountId;
        for (const [token, sid] of this.tokens) {
            if (sid === sessionId) return this.seatAccounts.get(token) ?? null;
        }
        return null;
    }

    /** 读这个连接自己的私密笔记（别人绝拿不到） */
    private noteOfClient(sessionId: string): string {
        const accountId = this.clientAccountId(sessionId);
        if (accountId === null) return "";
        return this.state.phase === "waiting"
            ? (this.waitingNotes.get(accountId) ?? "")
            : store.getRoomNote(this.roomId, accountId);
    }

    /** 坐在 seat 号座位上的人的账户；没登录、电脑是 null */
    private accountAtSeat(seat: Seat): string | null {
        for (const [token, sessionId] of this.tokens) {
            if (this.state.players.get(sessionId)?.seat !== seat) continue;
            const accountId = this.seatAccounts.get(token);
            if (accountId !== undefined) return accountId;
        }
        // 他还没回到房间（服务器重启后、断线了）：存档里这个座位归谁
        return store.gamePlayers(this.roomId).find((p) => p.seat === seat)?.accountId ?? null;
    }

    /** 替他回应吸能。等的这一会儿局面可能变了（他自己点了、改了设置）：重新算，不用了就看看是不是轮到电脑 */
    private playAuto() {
        this.botTimer = null;
        const auto = this.autoMove();
        if (auto === null) {
            this.scheduleBot();
            this.scheduleTimeout();
            return;
        }
        const error = this.play(auto.seat, auto.move, true);
        if (error === "save-failed") this.scheduleBot();
        else if (error) console.error(`房间 ${this.roomId}：替座位 ${auto.seat} 自动回应吸能被拒绝了：${error}`);
    }

    /**
     * 电脑走一步：所有电脑在开局初始建筑落位阶段均由 PlacementNet 自主落位；
     * 其余阶段：随机电脑用引擎 pickRandomMove，AI / AI+ 用 BP + 回合搜索，NN / NN-Base 用 AoI-Value。
     * AI 想不出来（出错了）、挑的那一步引擎不认：退回随机挑，打一条日志，对局不卡住
     */
    private async botMove(seat: Seat) {
        this.botTimer = null;
        const game = this.game;
        if (!game || game.phase === "ended" || this.state.activeSeat !== seat) return;
        const moves = getLegalMoves(game, seat);
        if (moves.length === 0) {
            console.error(`房间 ${this.roomId}：轮到电脑，可是没有能走的指令`);
            return;
        }
        const botKey = this.botKeyAt(seat);
        if (!botKey) return;
        const bot = this.state.players.get(botKey)!;
        const kind = kindOf(bot);
        const label =
            kind === "vnextV3" ? "vnext-v3" :
            kind === "fastV14" ? "fast-v14" :
            kind === "nnExp" ? "NN-Exp" :
            kind === "nnBase" ? "NN-Base" :
            kind === "nn" ? "NN" :
            kind === "plus" ? "AI+" :
            kind === "ai" ? "AI 电脑" : "随机电脑";
        const expectedVersion = game.version;
        const chosen = await this.aiMoveAsync(game, seat, moves, kind);
        if (!this.game || this.game.version !== expectedVersion || this.game.phase === "ended" || this.state.activeSeat !== seat) return;
        let error = this.play(seat, chosen);
        if (error !== null && error !== "save-failed") {
            console.error(`房间 ${this.roomId}：${label}（座位 ${seat}）走的一步被拒绝了：${error}。改成随机挑一条`);
            error = this.play(seat, pickRandomMove(this.game, moves));
        }
        // 存档失败：过一会儿再试一次；引擎不认（不应该发生）：打出来，不再试
        if (error === "save-failed") this.scheduleBot();
        else if (error) console.error(`房间 ${this.roomId}：电脑走的一步被拒绝了：${error}`);
    }

    /** 异步算步：NN-Exp 走独立 C++20 子进程（Gumbel-64），fast-v14 / vnext-v3 走独立零依赖 WASM 子进程（闲置 5 分钟自动释放内存），均 0 阻塞主线程 */
    private async aiMoveAsync(game: GameState, seat: Seat, moves: Move[], kind: BotKind = "ai"): Promise<Move> {
        if (kind === "nnExp") {
            try {
                const pub = toPublicState(game);
                const res = await pickNnExpAsync(pub, seat, moves, () => this.aiMove(game, seat, moves, "nnExp"));
                const ms = Math.round(res.elapsedMs);
                if (res.engine === "cpp" && ms > AI_SLOW_MS) {
                    const tag = res.route === "approx_g64"
                        ? `C++ 近似${res.mode}`
                        : res.route === "hex_eval"
                            ? "C++ HexGNN-V2"
                            : `C++ ${res.mode}`;
                    console.warn(`房间 ${this.roomId}：NN-Exp（${tag}，座位 ${seat}）这一步想了 ${ms} 毫秒`);
                }
                return res.move;
            } catch (e) {
                console.error(`房间 ${this.roomId}：NN-Exp（座位 ${seat}）异步计算出错，改成随机挑一条`, e);
                return pickRandomMove(game, moves);
            }
        }
        if (kind === "fastV14" || kind === "vnextV3") {
            const label = kind === "fastV14" ? "fast-v14" : "vnext-v3";
            try {
                const pub = toPublicState(game);
                // 回退直接走主进程已常驻的轻量 NN-Base，确保主进程自身永远不会挂载 70MB 外置 WASM 权重
                const res = await pickExternalAoiAiAsync(pub, seat, moves, kind, () => this.aiMove(game, seat, moves, "nnBase"));
                const ms = Math.round(res.elapsedMs);
                if (res.engine === "wasm-worker" && ms > AI_SLOW_MS) {
                    console.warn(`房间 ${this.roomId}：${label}（WASM 子进程，座位 ${seat}）这一步想了 ${ms} 毫秒`);
                }
                return res.move;
            } catch (e) {
                console.error(`房间 ${this.roomId}：${label}（座位 ${seat}）异步计算出错，改成随机挑一条`, e);
                return pickRandomMove(game, moves);
            }
        }
        return this.aiMove(game, seat, moves, kind);
    }

    /** 电脑 / 自动替我走（随机 / AI / AI+ / NN / NN-Base / NN-Exp / fast-v14 / vnext-v3）挑一步。看到的是公开局面，和真人一样。想得太久打一条日志；出错了退回随机挑 */
    private aiMove(game: GameState, seat: Seat, moves: Move[], kind: BotKind = "ai"): Move {
        const start = Date.now();
        const label =
            kind === "vnextV3" ? "vnext-v3" :
            kind === "fastV14" ? "fast-v14" :
            kind === "nnExp" ? "NN-Exp" :
            kind === "nnBase" ? "NN-Base" :
            kind === "nn" ? "NN" :
            kind === "plus" ? "AI+" :
            kind === "ai" ? "AI 电脑" : "随机电脑";
        const agent =
            kind === "vnextV3" ? GameRoom.aiVnextV3 :
            kind === "fastV14" ? GameRoom.aiFastV14 :
            kind === "nnExp" ? GameRoom.aiNnExp :
            kind === "nnBase" ? GameRoom.aiNnBase :
            kind === "nn" ? GameRoom.aiNn :
            kind === "plus" ? GameRoom.aiPlus :
            kind === "ai" ? GameRoom.ai :
            GameRoom.aiRandom;
        try {
            const move = agent.pick(toPublicState(game), seat, moves, Math.random);
            const ms = Date.now() - start;
            if (ms > AI_SLOW_MS) console.warn(`房间 ${this.roomId}：${label}（座位 ${seat}）这一步想了 ${ms} 毫秒`);
            return move;
        } catch (e) {
            console.error(`房间 ${this.roomId}：${label}（座位 ${seat}）出错了，改成随机挑一条`, e);
            return pickRandomMove(game, moves);
        }
    }

    private broadcastSnapshot(step: LoggedStep | null) {
        if (!this.game) return;
        // toPublicState：去掉不该让客户端知道的（随机数状态）
        const snapshot: Snapshot = { state: toPublicState(this.game), step };
        this.broadcast("snapshot", snapshot);
    }
}