// 联机：所有和服务器打交道的代码都在这里。React 组件只读 store、调用这里的函数。
//
// 局面怎么到前端：
//  - 加入、重连以后，发一个 "sync" 请求，拿到现在的局面和从开局到现在的每一步（日志）
//  - 之后每有人走一步，服务器广播一次 "snapshot"：新局面 + 刚走的那一步
//  - 如果中间漏了（比如断线的时候别人走了几步），版本号对不上，就再 sync 一次
//  - 有人撤销了一步，服务器广播一次 "undone"：退回去以后的局面，日志去掉最后一步
//
// 座位令牌（seatToken）：加入房间时浏览器自己生成一串随机字符，相当于这个座位的密码。
// 刷新页面、关掉再打开，带着同一个令牌加入，服务器就把原来的座位还给你。
//
// 房间没了也能回来：开了局的房间服务器都有存档。服务器重启过、所有人都离开过，
// 房间码就找不到房间了，这时带上 resume 让服务器凭存档把房间建回来（joinOrResume）。
// 被意外断开（服务器重启、断线太久）以后，前端自己隔一会儿试一次，直到回到房间（autoRejoin）。
//
// 旁观（M8-4）：不占座位，只收局面、不能发指令。首页"正在进行的对局"点"旁观"（spectateRoom）；
// 或者打开一个坐不下的房间（开局了、满了），服务器直接让你旁观。是不是在旁观看 meta.spectators 里有没有自己（isSpectating）。
// 旁观的人不能把没开着的房间建回来；断线了不等重连，直接重新进。
import { ColyseusSDK, type Room } from "@colyseus/sdk";
import { create } from "zustand";
import { diyBothFactionIds, type DiySet, type GameState, type Move, type OfficialFactionId } from "@aoi/engine/aoi";
import { registerSnapshot } from "./aoi/customFactions.ts";
import type { default as server } from "@aoi/backend/app.config";
import type { ChatEntry, GameRoom as ServerGameRoom, LoggedStep, Snapshot, SyncReply, Undone } from "@aoi/backend/rooms/GameRoom";
import { RULE_ERROR_TEXT } from "./aoi/labels.ts";
import { api, loginExpired, openAccountDialog, sessionToken, useAccount } from "./app/account.ts";

export type { ChatEntry } from "@aoi/backend/rooms/GameRoom";
/** 单条聊天最多多少字（和服务器 GameRoom.ts 的 CHAT_TEXT_MAX 一致，前端只引类型不引后端运行时模块） */
export const CHAT_TEXT_MAX = 300;
/** 房间私密笔记最多多少字（和服务器 GameRoom.ts 的 NOTE_TEXT_MAX 一致） */
export const NOTE_TEXT_MAX = 4000;

/**
 * 游戏服务器的地址：
 *  - 开发时（npm run dev:client）：网页在 3000 端口，服务器在同一台电脑（或同一个局域网地址）的 2567 端口
 *  - 部署以后（npm run build 打包出来的）：网页和服务器是同一个网址，服务器挂在 /colyseus 下面，
 *    由服务器上的 Caddy 转给 2567 端口（见 tools/deploy/Caddyfile.template）
 *  - 开发时也可以和部署以后一样走 /colyseus（由 Vite 转给 2567，见 vite.config.ts）：
 *    有的浏览器不让网页连别的端口（比如 Claude 的内置浏览器），这时在控制台执行
 *    localStorage.setItem("aoi-dev-proxy", "1") 再刷新；平时不用管
 */
const WS = location.protocol === "https:" ? "wss" : "ws";
function devProxy(): boolean {
    try {
        return localStorage.getItem("aoi-dev-proxy") === "1";
    } catch {
        return false;
    }
}
const SERVER_URL = import.meta.env.DEV && !devProxy()
    ? `${WS}://${location.hostname}:2567`
    : `${WS}://${location.host}/colyseus`;
const sdk = new ColyseusSDK<typeof server>(SERVER_URL);

type GameRoom = Room<ServerGameRoom>;
type Meta = ReturnType<GameRoom["state"]["toJSON"]>;

/**
 * 服务器请这个连接离开时的关闭代码：同一个座位在别的窗口（标签页、电脑）打开了。
 * 和服务器 GameRoom.ts 里的 SEAT_TAKEN 是同一个数。看到它不要自动重连，不然两个窗口会来回抢
 */
const SEAT_TAKEN = 4100;
/** 房主关了旁观，正在看的人被请出去。和服务器 GameRoom.ts 里的 SPECTATE_OFF 是同一个数 */
const SPECTATE_OFF = 4101;
/** 座位上的人都离开了，旁观的人被请出去（房间跟着就关了）。和服务器 GameRoom.ts 里的 ROOM_EMPTY 是同一个数 */
const ROOM_EMPTY = 4102;
/** 房主关闭了等待中的房间（或 1 周超时自动弃局）。和服务器 GameRoom.ts 里的 ROOM_CLOSED 是同一个数 */
const ROOM_CLOSED = 4103;
/** 被意外断开以后，最多自动重试多久 */
const REJOIN_FOR_MS = 2 * 60 * 1000;

interface Online {
    room: GameRoom | null;
    /** 房间元数据：座位、谁在线、谁是房主、现在该谁（Schema 同步过来的，转成普通对象） */
    meta: Meta | null;
    /** 现在的局面；还没开局是 null */
    state: GameState | null;
    /** 从开局到现在的每一步，日志用 */
    steps: LoggedStep[];
    /** 房间里的聊天消息（开局前、开局后共用） */
    chat: ChatEntry[];
    /** 当前账户在这个房间里仅自己可见的私密笔记 */
    note: string;
    /** 私密笔记是否正在同步到服务器 */
    noteSaving: boolean;
    /** 正在加入房间 */
    joining: boolean;
    /** 断线了，正在自动重连。这时 room 还是断开前的那个（页面照旧显示），但发不了指令 */
    reconnecting: boolean;
    /** 最近一次的提示（服务器拒绝了指令、加入失败……） */
    error: string | null;
    /** 服务器时间与本机时间的偏移（serverNow - Date.now()），用于对齐超时倒计时 */
    clockOffset: number;
}

export const useOnline = create<Online>(() => ({
    room: null, meta: null, state: null, steps: [], chat: [], note: "", noteSaving: false, joining: false, reconnecting: false, error: null, clockOffset: 0,
}));

const set = useOnline.setState;
const get = useOnline.getState;

// ---------- 座位令牌和"最近的房间" ----------

/** 记下来的一个座位：哪个房间、叫什么、令牌 */
export interface SavedSeat {
    code: string;
    nickname: string;
    seatToken: string;
    /** 不是座位，是在旁观（M8-4）。令牌没用；只记在这个标签页里（刷新以后接着看），不进"最近的房间" */
    spectate?: boolean;
}

/** 这个标签页现在在哪个房间（刷新页面时自动回去）。每个标签页各存各的 */
const CURRENT_KEY = "aoi-current-room";
/** 这个浏览器最近进过的房间（大厅里显示"回到房间"） */
const RECENT_KEY = "aoi-recent-rooms";

/** 生成座位令牌：32 个十六进制字符 */
function newSeatToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function readJSON<T>(storage: Storage, key: string): T | null {
    try {
        return JSON.parse(storage.getItem(key) ?? "null");
    } catch {
        return null;
    }
}

function writeJSON(storage: Storage, key: string, value: unknown) {
    try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, JSON.stringify(value));
    } catch {
        // 浏览器不让存就算了：只是刷新以后要手动回到房间
    }
}

/** 这个标签页现在记着的那个房间（刷新以前在的；旁观的也记在这里）。没有是 null */
export function tabSeat(): SavedSeat | null {
    return readJSON<SavedSeat>(sessionStorage, CURRENT_KEY);
}

/** 最近进过的房间，最新的在前面 */
export function recentSeats(): SavedSeat[] {
    return readJSON<SavedSeat[]>(localStorage, RECENT_KEY) ?? [];
}

function remember(seat: SavedSeat) {
    writeJSON(sessionStorage, CURRENT_KEY, seat);
    if (seat.spectate) return;
    writeJSON(localStorage, RECENT_KEY, [seat, ...recentSeats().filter((s) => s.code !== seat.code)].slice(0, 5));
}

function forget(code: string) {
    if (readJSON<SavedSeat>(sessionStorage, CURRENT_KEY)?.code === code) writeJSON(sessionStorage, CURRENT_KEY, null);
    writeJSON(localStorage, RECENT_KEY, recentSeats().filter((s) => s.code !== code));
}

// ---------- 加入、离开 ----------

/** 开一个房间。bot：首页"和电脑打"，房间里先坐一个随机走的电脑（进去以后房主还能加、能移走，朋友也能进来） */
export async function createRoom(nickname: string, bot = false) {
    const seat = { code: "", nickname, seatToken: newSeatToken() };
    await connect(seat, () => withSession((session) => sdk.create("game", { nickname, seatToken: seat.seatToken, ...session, ...(bot ? { bot: true } : {}) })));
}

/** 从热局重放开一间多人等待房间：开局设置、轮抽池与先后手锁定为该热局 */
export async function createHotRoom(hotCode: string, nickname: string) {
    if (get().room !== null) leaveRoom();
    const seat = { code: "", nickname, seatToken: newSeatToken() };
    await connect(seat, () => withSession((session) => sdk.create("game", { nickname, seatToken: seat.seatToken, ...session, hotCode: hotCode.toUpperCase() })));
}

/**
 * 用房间码加入（M8-3 起要登录）。这个账户在这一局有座位，服务器让他回到那个座位（换了设备也行）；
 * 房间没开着（大家都离开了），就凭存档把房间建回来。都不是：开局前坐下一个新座位
 */
export async function joinRoom(code: string, nickname: string) {
    const upper = code.trim().toUpperCase();
    const seat = { code: upper, nickname, seatToken: recentSeats().find((s) => s.code === upper)?.seatToken ?? newSeatToken() };
    await connect(seat, () => joinOrResume(seat));
}

/** "我的对局"、首页点"继续"：回到这一局自己的座位（登录着，服务器认账户） */
export async function continueGame(code: string) {
    const account = useAccount.getState().account;
    if (account === null) return openAccountDialog("login", "联机要先登录");
    if (get().room?.roomId === code) return;
    if (get().room !== null) leaveRoom();
    await joinRoom(code, account.nickname);
}

/** 现在是不是在旁观：房间的旁观名单里有自己 */
export function isSpectating(room: GameRoom | null, meta: Meta | null): boolean {
    return room !== null && meta?.spectators?.[room.sessionId] !== undefined;
}

/**
 * 旁观一局（M8-4，首页"正在进行的对局"）：不占座位。要登录。
 * 这个账户在这一局有座位的话，服务器照样让他回到座位
 */
export async function spectateRoom(code: string) {
    const account = useAccount.getState().account;
    if (account === null) return openAccountDialog("login", "登录以后才能旁观");
    if (get().room?.roomId === code) return;
    if (get().room !== null) leaveRoom();
    const seat: SavedSeat = { code, nickname: account.nickname, seatToken: "", spectate: true };
    await connect(seat, () => joinOrResume(seat));
}

/** 房主开、关旁观（M8-4）：开局前、开局后都能改。关掉时正在看的人被请出去（管理员除外） */
export async function setSpectate(allow: boolean) {
    await request((room) => room.request("setSpectate", { allow }));
}

/** 房主在等待开局时同步开放房间、人数与完整开局设置（首页「等待中的对局」实时展示 + 满员自动开局） */
export async function setWaitingSetup(patch: {
    openRoom?: boolean;
    maxPlayers?: number;
    mapId?: string;
    mapName?: string;
    randomRiverMode?: "official" | "preset" | "random";
    randomPresetId?: string;
    randomSeed?: string;
    setupMode?: StartMode;
    reverse?: boolean;
    ships?: boolean;
    secondFinalScore?: boolean;
    rebuild?: boolean;
    customSetup?: boolean;
    expansion?: boolean;
    diyBalance?: boolean;
    diyPyc?: boolean;
    diyPicks?: Partial<Record<OfficialFactionId, "luorui" | "pyc">>;
    botSpeed?: BotSpeed;
    communityFactions?: string[];
    communityPalaces?: number[];
    excludedFactions?: OfficialFactionId[];
    allowSpectate?: boolean;
    excludedCount?: number;
    communityCount?: number;
    diyPalacesCount?: number;
    timeoutReminder?: boolean;
    timeoutMinutes?: number;
}) {
    const { room, reconnecting } = get();
    if (!room || reconnecting) return;
    try {
        await room.request("setWaitingSetup", patch);
    } catch { /* 同步预览失败不打断界面操作 */ }
}

/** 主动关闭当前房间（等待中或进行中均可）：标记为主动弃局并关闭房间 */
export async function closeWaitingRoom(): Promise<boolean> {
    const { room, reconnecting } = get();
    if (!room) return true;
    if (reconnecting) {
        set({ error: RECONNECTING_TEXT });
        return false;
    }
    try {
        await room.request("closeRoom");
    } catch (e) {
        set({ error: requestErrorText(e) });
        return false;
    }
    forget(room.roomId);
    stopRejoin();
    currentSeat = null;
    outOfRoom(null);
    void room.leave();
    return true;
}

/** 对局中关闭房间（标记为主动弃局并关闭房间） */
export const closeGameRoom = closeWaitingRoom;

/** 离开等待房间但保留座位：房主选"开放房间等待玩家加入"或非房主选"保留座位等待开局" */
export async function leaveRoomKeepOpen(): Promise<boolean> {
    const { room, reconnecting } = get();
    if (!room) return true;
    if (reconnecting) {
        set({ error: RECONNECTING_TEXT });
        return false;
    }
    try {
        await room.request("leaveOpen");
    } catch (e) {
        set({ error: requestErrorText(e) });
        return false;
    }
    // 座位保留在服务器上，但当前标签页不再自动重连回这间房
    writeJSON(sessionStorage, CURRENT_KEY, null);
    stopRejoin();
    currentSeat = null;
    outOfRoom(null);
    void room.leave();
    return true;
}

/**
 * 登录了就带上会话令牌（M8-1）：服务器用账户的昵称，座位上记下账户。
 * 服务器说登录过期了（login-expired）：本地退出、弹登录框，这一次先不带令牌再试一次
 * （回到原来的座位只凭座位令牌就够；新坐下的用的是这个浏览器里的名字）
 */
async function withSession<T>(join: (session: { session?: string }) => Promise<T>): Promise<T> {
    const token = sessionToken();
    if (token === "") return join({});
    try {
        return await join({ session: token });
    } catch (e) {
        if (!errorMessage(e).includes("login-expired")) throw e;
        loginExpired();
        return join({});
    }
}

/** 带着记下来的令牌回到原来的座位 */
export async function rejoinRoom(seat: SavedSeat) {
    await connect(seat, () => joinOrResume(seat));
}

/**
 * 回到一个座位：房间还开着就加入；房间没了（服务器重启过、所有人都离开过），
 * 就让服务器凭存档把房间建回来，房间码不变
 */
async function joinOrResume(seat: SavedSeat): Promise<GameRoom> {
    // 旁观：只进开着的房间，不把没开着的建回来（服务器也不让）
    if (seat.spectate) {
        try {
            return await withSession((session) => sdk.joinById<ServerGameRoom>(seat.code, { spectate: true, ...session }));
        } catch (e) {
            throw errorMessage(e).includes("not found") ? new Error("not-live") : e;
        }
    }
    const options = { nickname: seat.nickname, seatToken: seat.seatToken };
    try {
        return await withSession((session) => sdk.joinById<ServerGameRoom>(seat.code, { ...options, ...session }));
    } catch (e) {
        if (!errorMessage(e).includes("not found")) throw e;
    }
    try {
        return await withSession((session) => sdk.create("game", { ...options, ...session, resume: seat.code }));
    } catch (e) {
        // 就在刚才，同一局的别人先把房间建回来了：加入他建的那个
        if (errorMessage(e).includes("room-exists")) return await withSession((session) => sdk.joinById<ServerGameRoom>(seat.code, { ...options, ...session }));
        throw e;
    }
}

/** 页面刚打开时：这个标签页刚才在一个房间里（刷新了页面），自动回去 */
export function resumeAfterReload() {
    const seat = readJSON<SavedSeat>(sessionStorage, CURRENT_KEY);
    if (seat !== null && get().room === null && !get().joining) void rejoinRoom(seat);
}

/** 现在坐的座位（自动重连要用） */
let currentSeat: SavedSeat | null = null;
/** 私密笔记防抖保存计时器 */
let noteSaveTimer: ReturnType<typeof setTimeout> | null = null;

function clearNoteTimer() {
    if (noteSaveTimer !== null) {
        clearTimeout(noteSaveTimer);
        noteSaveTimer = null;
    }
}

/** 本地笔记缓存键：按登录账户 + 房间码隔离，同一浏览器换账户也互不可见 */
function localNoteKey(code: string): string {
    const who = useAccount.getState().account?.id ?? "guest";
    return `aoi-room-note:${who}:${code}`;
}

function readLocalNote(code: string): string {
    try {
        return localStorage.getItem(localNoteKey(code)) ?? "";
    } catch {
        return "";
    }
}

function writeLocalNote(code: string, text: string) {
    try {
        if (text === "") localStorage.removeItem(localNoteKey(code));
        else localStorage.setItem(localNoteKey(code), text);
    } catch { /* 浏览器不让存就算了：登录状态下服务器照样存着 */ }
}

/** 离开房间：store 回到不在房间里的样子，error 是要给玩家看的提示 */
function outOfRoom(error: string | null) {
    clearNoteTimer();
    set({ room: null, meta: null, state: null, steps: [], chat: [], note: "", noteSaving: false, reconnecting: false, error, clockOffset: 0 });
}

export function leaveRoom() {
    const { room, meta } = get();
    if (!room) return;
    // 开局前离开就让出了座位，令牌作废；开局后座位还留着，以后还能"回到房间"。旁观的本来就没有座位
    if (meta?.phase === "waiting" && !currentSeat?.spectate) forget(room.roomId);
    else writeJSON(sessionStorage, CURRENT_KEY, null);
    stopRejoin();
    currentSeat = null;
    // 先把 store 清掉，这个房间之后的 onLeave 就会被忽略（见 attach）
    outOfRoom(null);
    void room.leave();
}

async function connect(seat: SavedSeat, join: () => Promise<GameRoom>) {
    stopRejoin();
    set({ joining: true, error: null });
    try {
        const room = await join();
        attach(room, seat);
    } catch (e) {
        const message = errorMessage(e);
        // 房间已经没了，也没有存档（还没开局的房间，所有人离开以后就没了）：从"最近的房间"里去掉
        if (message.includes("not found") || message.includes("not-found")) forget(seat.code);
        if (message.includes("login-required")) openAccountDialog("login", seat.spectate ? "登录以后才能旁观" : "联机要先登录（12-11 起）");
        set({ error: joinErrorText(message) });
    } finally {
        set({ joining: false });
    }
}

// 加入成功后立刻注册所有监听，不要等 React 组件挂载，否则可能漏掉第一条消息
function attach(room: GameRoom, seat: SavedSeat) {
    clearNoteTimer();
    currentSeat = { ...seat, code: room.roomId };
    remember(currentSeat);
    set({ room, meta: null, state: null, steps: [], chat: [], note: readLocalNote(room.roomId), noteSaving: false, reconnecting: false });

    if (seat.spectate) room.reconnection.enabled = false;   // 旁观的断线不留名额：不等重连，直接重新进（autoRejoin）
    room.onStateChange((meta) => {
        const json = meta.toJSON();
        set({ meta: json });
        // 本来想坐下，服务器让我旁观了（开局了、满了）：记成旁观，"最近的房间"里不留
        if (get().room === room && currentSeat !== null && !currentSeat.spectate && json.spectators?.[room.sessionId] !== undefined) {
            currentSeat = { ...currentSeat, seatToken: "", spectate: true };
            writeJSON(localStorage, RECENT_KEY, recentSeats().filter((s) => s.code !== room.roomId));
            writeJSON(sessionStorage, CURRENT_KEY, currentSeat);
            room.reconnection.enabled = false;
        }
    });
    room.onMessage("snapshot", onSnapshot);
    room.onMessage("undone", onUndone);
    room.onMessage("chat", onChat);
    room.onDrop(() => set({ reconnecting: true }));   // SDK 自己会先试着重连
    room.onReconnect(() => {
        set({ reconnecting: false });
        void sync();   // 断线期间可能错过了几步
    });
    room.onLeave((code) => {
        // 自己点了"离开房间"，或者已经换到别的房间了：不用管
        if (get().room !== room) return;
        if (code === SEAT_TAKEN) {
            // 这个座位在别的窗口打开了。这个标签页不再自动回去，免得刷新一下又把座位抢回来
            const watching = currentSeat?.spectate === true;
            writeJSON(sessionStorage, CURRENT_KEY, null);
            currentSeat = null;
            outOfRoom(watching
                ? "你在别的窗口也打开了这一局，这里就断开了"
                : "这个座位在别的窗口打开了，这里就断开了。要在这个窗口继续，点下面的\"回到房间\"");
            return;
        }
        if (code === SPECTATE_OFF || code === ROOM_EMPTY || code === ROOM_CLOSED) {
            if (code === ROOM_CLOSED) forget(room.roomId);
            else writeJSON(sessionStorage, CURRENT_KEY, null);
            currentSeat = null;
            outOfRoom(
                code === SPECTATE_OFF
                    ? SPECTATE_OFF_TEXT
                    : code === ROOM_CLOSED
                        ? "房间已关闭（房主主动弃局或等待超时）"
                        : "座位上的人都离开了，这一局现在没有人在打。等他们回来再来看；打到哪了可以看回放",
            );
            return;
        }
        // 意外断开（服务器重启了、断线太久……）：页面先照旧显示，自己隔一会儿试一次
        if (currentSeat !== null) void autoRejoin(currentSeat);
        else outOfRoom("和房间断开了");
    });
    void sync();
}

// ---------- 意外断开以后自动回去 ----------

/** 第几轮自动重连。点了"离开房间"、或者手动加入了别的房间，旧的那一轮就作废 */
let rejoinRun = 0;

function stopRejoin() {
    rejoinRun++;
}

async function autoRejoin(seat: SavedSeat) {
    const run = ++rejoinRun;
    set({ reconnecting: true });
    const giveUpAt = Date.now() + REJOIN_FOR_MS;
    for (let attempt = 0; Date.now() < giveUpAt; attempt++) {
        // 等 0.5、1、2、4、5、5、5……秒再试
        await new Promise((resolve) => setTimeout(resolve, Math.min(500 * 2 ** attempt, 5000)));
        if (run !== rejoinRun) return;
        try {
            const room = await joinOrResume(seat);
            if (run !== rejoinRun) {
                void room.leave();   // 等的这会儿已经点了"离开房间"
                return;
            }
            attach(room, seat);
            return;
        } catch (e) {
            if (run !== rejoinRun) return;
            const message = errorMessage(e);
            // 这几种再试也没用。旁观的"房间没开着"除外：可能是服务器刚重启，等座位上的人把房间建回来
            // （他们的网页要先自己试着重连一阵，大约一分钟以后才会把房间建回来）
            const final = ["not-found", "game-started", "room-full", "name-registered", "login-required", "not-your-seat", "no-spectate", "spectators-full", "room-closed", "room-expired", "host-room-limit"];
            if (!seat.spectate) final.push("not-live");
            if (final.some((reason) => message.includes(reason))) {
                if (message.includes("not-found")) forget(seat.code);
                currentSeat = null;
                outOfRoom(joinErrorText(message));
                return;
            }
            // 其他的（服务器还没起来、房间正在关……）：等一会儿再试
        }
    }
    currentSeat = null;
    if (seat.spectate) writeJSON(sessionStorage, CURRENT_KEY, null);
    outOfRoom(seat.spectate ? joinErrorText("not-live") : "一直连不上服务器。服务器开着的话，可以在下面点\"回到房间\"");
}

// ---------- 局面 ----------

/**
 * 收到过几次撤销。sync 发出去以后、回复回来之前有人撤销了，回复里的局面就是撤销前的，不能用
 * （撤销以后版本号变小，光比版本号看不出来）
 */
let undoCount = 0;

/** 拿到现在的局面和全部日志 */
async function sync() {
    const room = get().room;
    if (!room) return;
    const undosBefore = undoCount;
    try {
        const reply: SyncReply = await room.request("sync");
        if (get().room !== room) return;
        // 聊天与私密笔记不受撤销步数影响，先把它们合进来
        const bySeq = new Map<number, ChatEntry>();
        for (const c of reply.chat ?? []) bySeq.set(c.seq, c);
        for (const c of get().chat) bySeq.set(c.seq, c);
        const mergedChat = [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-500);
        let nextNote = get().note;
        if (noteSaveTimer === null) {
            const serverNote = reply.note ?? "";
            const localNote = readLocalNote(room.roomId);
            if (serverNote !== "") {
                nextNote = serverNote;
                writeLocalNote(room.roomId, serverNote);
            } else if (localNote !== "") {
                nextNote = localNote;
                if (useAccount.getState().account !== null) void room.request("saveNote", { text: localNote }).catch(() => {});
            } else {
                nextNote = "";
            }
        }
        // 等回复的时候有人撤销了：这份局面过时了，先更新聊天和笔记，再拿一次局面
        if (undoCount !== undosBefore) {
            set({ chat: mergedChat, note: nextNote });
            return void sync();
        }
        // 等回复的时候又收到了更新的 snapshot：不要用旧的盖掉新的
        const current = get().state;
        if (current !== null && reply.state !== null && reply.state.version < current.version) {
            set({ chat: mergedChat, note: nextNote });
            return;
        }
        // 这局用到的自制派系：照局面里带的快照先登记上，界面才认得它们
        registerSnapshot(reply.state?.options);
        const clockOffset = typeof reply.serverNow === "number" ? reply.serverNow - Date.now() : get().clockOffset;
        set({ state: reply.state, steps: reply.steps, chat: mergedChat, note: nextNote, clockOffset });
    } catch {
        // 正好断线了：重连以后会再 sync
    }
}

function onSnapshot({ state, step }: Snapshot) {
    if (step === null) {
        registerSnapshot(state.options);   // 刚开局：这局用到的自制派系先登记上
        set({ state, steps: [] });   // 刚开局
        return;
    }
    const { steps } = get();
    // 版本号 = 一共走了几步。正好是下一步就接上；对不上说明中间漏了，整份重新拿
    if (state.version === steps.length + 1) set({ state, steps: [...steps, step] });
    else void sync();
}

function onUndone({ state }: Undone) {
    undoCount++;
    const { steps, meta, room } = get();
    // 撤销以后少了一步。正好比现在少一步就去掉最后一步；对不上说明中间漏了，整份重新拿
    if (state.version !== steps.length - 1) return void sync();
    const removed = steps[steps.length - 1];
    set({ state, steps: steps.slice(0, -1) });
    // 别人撤销的：提示一下，免得以为日志自己少了一条
    const mine = room !== null && meta?.players[room.sessionId]?.seat === removed.seat;
    if (!mine) {
        const who = Object.values(meta?.players ?? {}).find((p) => p.seat === removed.seat)?.nickname ?? `座位 ${removed.seat + 1}`;
        set({ error: `${who}撤销了一步` });
    }
}

function onChat(entry: ChatEntry) {
    const { chat } = get();
    if (chat.some((c) => c.seq === entry.seq)) return;
    set({ chat: [...chat, entry].slice(-500) });
}

// ---------- 发指令 ----------

/** 开局方式：固定组合 / 轮抽 / 全摆轮抽（和服务器 GameRoom.ts 的 StartMessage 一样） */
export type StartMode = "sets" | "draft" | "draftAll";

/** 电脑走得多快（和服务器 GameRoom.ts 的 StartMessage 一样） */
export type BotSpeed = "slow" | "normal" | "fast";

/**
 * 房主开局：开局方式，规则开关（船扩、派系强化包、DIY@洛瑞、DIY@pyc、过去与未来扩展），逆序选择（轮抽时后手先拿），电脑走得多快，地图，
 * 两个 DIY 开关都开时两套都改了的派系各用哪一套（diyPicks，只把选成洛瑞的发过去，没写的服务器按 pyc 版算），
 * 民间派系（这局进随机池的派系编号，一个都没有就是不用），自选官方派系（这局不进随机池的官方派系，一个都没有就是都进），
 * 允许旁观（M8-4，开局设置里的开关）
 */
export async function startGame(
    setupMode: StartMode, rules: { enhanced: boolean; diyBalance: boolean; diyPyc: boolean; diyPicks: Record<string, DiySet>; expansion: boolean; ships: boolean; secondFinalScore?: boolean; rebuild?: boolean },
    reverse = false, botSpeed: BotSpeed = "normal",
    mapId: string = "aoi-base", communityFactions: string[] = [], excludedFactions: OfficialFactionId[] = [],
    allowSpectate = true, communityPalaces: number[] = [],
    timeoutReminder = true, timeoutMinutes = 3, customSetup = false,
    randomMap?: { riverMode?: "official" | "preset" | "random"; presetId?: string; seed?: string },
) {
    const { diyBalance, diyPyc } = rules;
    const rebuild = rules.rebuild === true;
    const ships = !rebuild && rules.ships;
    const expansion = rules.expansion || ships || rebuild;
    const enhanced = true;
    const secondFinalScore = (ships || rebuild) && rules.secondFinalScore === true;
    // 只在两个 DIY 开关都开时才有得选；记在浏览器里的选择可能有别的派系、旧的编号，只发两套都改了的那几个
    const diyPicks = diyBalance && diyPyc
        ? Object.fromEntries(diyBothFactionIds().filter((id) => rules.diyPicks[id] === "luorui").map((id) => [id, "luorui" as const]))
        : {};
    await request((room) => room.request("start", {
        setupMode, reverse, enhanced, diyBalance, diyPyc, diyPicks, expansion, ships, secondFinalScore, rebuild, customSetup, botSpeed, mapId,
        ...(randomMap?.riverMode ? { randomRiverMode: randomMap.riverMode } : {}),
        ...(randomMap?.presetId ? { randomPresetId: randomMap.presetId } : {}),
        ...(randomMap?.seed ? { randomSeed: randomMap.seed } : {}),
        communityFactions, excludedFactions, allowSpectate, communityPalaces, timeoutReminder, timeoutMinutes,
    }));
}

/** 联机支持的电脑 / AI 玩家类型 */
export type BotKind = "random" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14" | "vnextV3";

/** 房主加一个电脑（坐到第一个空座位上）：随机电脑、AI 电脑、AI+、NN / NN-Base / NN-Exp、fast-v14、vnext-v3 */
export async function addBot(kind: BotKind = "random") {
    const payload =
        kind === "vnextV3" ? { ai: true, vnextV3: true } :
        kind === "fastV14" ? { ai: true, fastV14: true } :
        kind === "nnExp" ? { ai: true, nnExp: true } :
        kind === "nnBase" ? { ai: true, nnBase: true } :
        kind === "nn" ? { ai: true, nn: true } :
        kind === "plus" ? { ai: true, plus: true } :
        kind === "ai" ? { ai: true } :
        {};
    await request((room) => room.request("addBot", payload));
}

/** 房主移走坐在 seat 号座位上的电脑 */
export async function removeBot(seat: number) {
    await request((room) => room.request("removeBot", { seat }));
}

/** 电脑的强度：开了"无视资源"才有用，决定它每轮做几个主行动（引擎 bot.ts 的 BOT_ACTIONS_PER_ROUND） */
export type BotStrength = "low" | "mid" | "high";

/** 房主改坐在 seat 号座位上的电脑：随机 / AI / AI+ / NN / NN-Base / NN-Exp / fast-v14 / vnext-v3、开关、强度（只写要改的那几项）。换成 AI 时服务器把开关关掉 */
export async function setBot(seat: number, patch: { ai?: boolean; plus?: boolean; nn?: boolean; nnBase?: boolean; nnExp?: boolean; fastV14?: boolean; vnextV3?: boolean; freeResources?: boolean; freeTracks?: boolean; strength?: BotStrength }) {
    await request((room) => room.request("setBot", { seat, ...patch }));
}

/** 开局前房主发的请求：出错了把原因写进 error */
async function request(send: (room: NonNullable<Online["room"]>) => Promise<unknown>) {
    const { room, reconnecting } = get();
    if (!room) return;
    if (reconnecting) return set({ error: RECONNECTING_TEXT });
    set({ error: null });
    try {
        await send(room);
    } catch (e) {
        set({ error: requestErrorText(e) });
    }
}

/** 发一条指令。带上"我是照着第几版局面点的"，服务器发现局面已经变了会拒绝 */
export async function sendMove(move: Move) {
    const { room, state, reconnecting } = get();
    if (!room || !state) return;
    if (reconnecting) return set({ error: RECONNECTING_TEXT });
    set({ error: null });
    try {
        await room.request("move", { move, version: state.version });
    } catch (e) {
        set({ error: requestErrorText(e) });
    }
}

/**
 * 连着发几条指令（比如先牺牲能量、再做能量行动）：一条成功了再发下一条。
 * 版本号按"每走一步加 1"往后数，不等新局面传回来；中间有一条被拒绝就停下
 */
export async function sendMoves(moves: Move[]) {
    const { room, state, reconnecting } = get();
    if (!room || !state) return;
    if (reconnecting) return set({ error: RECONNECTING_TEXT });
    set({ error: null });
    for (let i = 0; i < moves.length; i++) {
        try {
            await room.request("move", { move: moves[i], version: state.version + i });
        } catch (e) {
            set({ error: requestErrorText(e) });
            return;
        }
    }
}

/** 开启、切换或关闭本局持久化"自动替我走"托管状态（由服务器保存并代打，网页掉线或刷新后仍继续生效） */
export async function setAutoPlay(kind: BotKind | null): Promise<boolean> {
    const { room, reconnecting } = get();
    if (!room) return false;
    if (reconnecting) {
        set({ error: RECONNECTING_TEXT });
        return false;
    }
    set({ error: null });
    try {
        await room.request("setAutoPlay", { kind });
        return true;
    } catch (e) {
        set({ error: requestErrorText(e) });
        return false;
    }
}

/** "自动替我走"（单步）：让服务器用指定的 AI（随机 / AI / AI+ / NN / NN-Base）替你当前可操作的座位走一步 */
export async function sendAutoMove(kind: BotKind, version: number): Promise<boolean> {
    const { room, state, reconnecting } = get();
    if (!room || !state || state.version !== version) return false;
    if (reconnecting) {
        set({ error: RECONNECTING_TEXT });
        return false;
    }
    set({ error: null });
    try {
        await room.request("autoPlay", { kind, version });
        return true;
    } catch (e) {
        // 刚刚局面已经变了（比如手快自己点了一步）：不算报错，安静跳过等下一版
        if ((e as { reason?: string } | null)?.reason === "stale-version") return false;
        set({ error: requestErrorText(e) });
        return false;
    }
}

/** 房主选择让 AI 接替当前超时玩家的行动（turn = 仅本次行动；continuous = 持续接替直到取消） */
export async function takeoverTimedOutPlayer(seat: number, kind: BotKind = "plus", mode: "turn" | "continuous" = "turn") {
    await request((room) => room.request("aiTakeover", { seat, kind, mode }));
}

/** 取消某个座位的 AI 接替（房主可取消任意座位，被接替的玩家本人也可恢复手动操作） */
export async function cancelAiTakeover(seat: number) {
    await request((room) => room.request("cancelTakeover", { seat }));
}

/** 撤销自己这一回合里走的最后一步。能不能撤由引擎的 validateUndo 判断，服务器会再查一遍 */
export async function undoMove() {
    const { room, state, reconnecting } = get();
    if (!room || !state) return;
    if (reconnecting) return set({ error: RECONNECTING_TEXT });
    set({ error: null });
    try {
        await room.request("undo", { version: state.version });
    } catch (e) {
        set({ error: requestErrorText(e) });
    }
}

/**
 * 改了自动吸能的设置以后（app/prefs.ts）告诉房间：正等着我回应吸能的话，按新设置马上再看一遍。
 * 不在房间里、断线了就不用（下次有人能吸能时房间自己会读新设置）；出错也不提示
 */
export async function recheckAuto() {
    const { room, reconnecting } = get();
    if (!room || reconnecting) return;
    try {
        await room.request("recheckAuto");
    } catch {
        // 不要紧
    }
}

export function clearError() {
    set({ error: null });
}

/** 在房间里发一条聊天消息（所有人可见）。发送成功返回 true */
export async function sendChat(text: string): Promise<boolean> {
    const trimmed = text.trim();
    if (trimmed === "") return false;
    const { room, reconnecting } = get();
    if (!room) return false;
    if (reconnecting) {
        set({ error: RECONNECTING_TEXT });
        return false;
    }
    try {
        await room.request("chat", { text: trimmed });
        return true;
    } catch (e) {
        set({ error: requestErrorText(e) });
        return false;
    }
}

/** 更新当前房间仅自己可见的私密笔记：本地立即生效并防抖同步到服务器账户名下 */
export function setRoomNote(text: string) {
    const { room } = get();
    if (!room) return;
    const clipped = text.slice(0, NOTE_TEXT_MAX);
    const code = room.roomId;
    writeLocalNote(code, clipped);
    const loggedIn = useAccount.getState().account !== null;
    set({ note: clipped, noteSaving: loggedIn });
    clearNoteTimer();
    if (!loggedIn) return;
    noteSaveTimer = setTimeout(() => {
        noteSaveTimer = null;
        const active = get().room;
        if (!active || active.roomId !== code || get().reconnecting) {
            set({ noteSaving: false });
            return;
        }
        void active.request("saveNote", { text: clipped })
            .catch(() => {})
            .finally(() => {
                if (noteSaveTimer === null) set({ noteSaving: false });
            });
    }, 350);
}

// ---------- 中文提示 ----------

/** 房间自己的拒绝原因（引擎的拒绝原因在 labels.ts 的 RULE_ERROR_TEXT 里） */
const ROOM_ERROR_TEXT: Record<string, string> = {
    "not-host": "只有房主可以做",
    "not-a-bot": "这个座位上不是电脑",
    "ai-no-switches": "AI 电脑按正常规则打，不能开「无视资源」「无视航行轨 / 改造轨」",
    "nn-4p-base-only": "NN-Base 电脑仅支持 2～4 人局：请保持 2～4 个座位（或换成 AI+）",
    "room-full": "房间满了（最多 5 人）",
    "already-started": "游戏已经开始了",
    "already-ended": "这局游戏已经结束了",
    "need-2-players": "至少要 2 个人才能开始",
    "not-started": "游戏还没开始",
    "not-seated": "你不在座位上（旁观的人只能看）",
    "not-in-room": "你不在这个房间里",
    "stale-version": "局面刚刚变了，请再点一次",
    "save-failed": "服务器存档失败，刚才这一下没有算数。请再点一次；一直这样的话，看看服务器窗口里的报错",
    "unknown-faction": "勾的民间派系里有服务器不认识的。刷新一下页面再试；还不行的话，服务器和网页不是同一个版本",
    "too-few-factions": "去掉的官方派系太多，剩下的不够这种开局方式摆。多勾几个，或者换一种开局方式",
    "timeout-disabled": "本局未开启超时提醒",
    "not-timed-out": "该玩家当前未超时",
    "already-bot": "该座位已经是电脑玩家",
    "not-taken-over": "该玩家当前未被 AI 接替",
    "hot-player-count": "热局重放需要凑齐与原对局相同的人数才能开始（可添加 AI 补位）",
    "hot-replay-failed": "原热局规则无法重放，暂不能开局",
};

const RECONNECTING_TEXT = "连接断了，正在重连。连上以后再点";

function errorMessage(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

function requestErrorText(e: unknown): string {
    const reason = (e as { reason?: string } | null)?.reason;
    if (reason) return ROOM_ERROR_TEXT[reason] ?? RULE_ERROR_TEXT[reason as keyof typeof RULE_ERROR_TEXT] ?? `服务器拒绝了：${reason}`;
    const message = errorMessage(e);
    // 发出去以后、回复之前连接断了：服务器可能执行了，也可能没有。重连以后看局面就知道
    if (message.includes("connection closed")) return "发出去以后连接断了，不知道这一下算没算。重连以后看看局面，没变的话再点一次";
    // 没有 reason：格式检查没通过（前端发的指令格式不对，一般是前端的 bug）
    return `服务器没有接受这条指令：${message.slice(0, 120)}`;
}

/** 房主没开旁观、关了旁观时的提示（房间页看到它们就不给"看回放"的按钮：这样的局别人也看不了回放） */
export const NO_SPECTATE_TEXT = "这一局房主没开旁观，不在座位上的人进不来。你原来就在这一局里的话，换成那个账户登录再进来";
export const SPECTATE_OFF_TEXT = "房主关了旁观，这里就断开了";

function joinErrorText(message: string): string {
    if (message.includes("host-room-limit")) return "最多作为房主同时创建 2 个房间，需要在「我的对局」中弃掉需要关闭的对局";
    if (message.includes("room-expired")) return "这间等待中的房间超过 1 周未凑满人数，已自动超时弃局";
    if (message.includes("room-closed")) return "这间等待中的房间已被房主关闭";
    if (message.includes("game-started")) return "这一局已经开始了，新的人进不来。如果你原来就在这一局里，点下面的\"回到房间\"";
    if (message.includes("no-spectate")) return NO_SPECTATE_TEXT;
    if (message.includes("spectators-full")) return "这一局旁观的人满了（最多 20 人），过一会儿再来";
    if (message.includes("not-live")) return "这一局现在没有人在打（房间没开着），旁观不了。打到哪了可以看回放";
    if (message.includes("room-full")) return "房间满了（最多 5 人），房主也没开旁观";
    if (message.includes("name-registered")) return "你的名字已经被注册成账户了：是你的话先登录（右上角）；不是的话点右上角换个名字";
    if (message.includes("login-required")) return "联机要先登录：点右上角“登录”，还没有账户就注册一个（昵称填你以前用的名字，老对局会归过来）";
    if (message.includes("not-your-seat")) return "这个座位已经归别的账户了：换成那个账户登录再进来";
    if (message.includes("not found")) return "没有这个房间：房间码输错了，或者大家都离开以后房间已经关了";
    if (message.includes("not-found")) return "这个房间已经关了：还没开局的房间，所有人离开以后就没有了";
    if (message.includes("ECONNREFUSED") || message.includes("Failed to fetch") || message.includes("NetworkError")) {
        return "连不上服务器：服务器开了吗？（npm run dev:server）";
    }
    return `加入失败：${message}`;
}

// ---------- 登录以后：凭这个浏览器里记着的座位令牌认领老对局（M8-3） ----------

/**
 * 以前（M8-3 以前）进过的房间，浏览器里记着座位令牌（最近 5 个）。登录以后交给服务器：
 * 令牌对得上的座位归到这个账户下（令牌优先，按名字归给别人的也挪过来）
 */
if (typeof localStorage !== "undefined") {
    let last: string | null = null;
    useAccount.subscribe((s) => {
        const id = s.account?.id ?? null;
        if (id === last) return;
        last = id;
        const seats = recentSeats().map(({ code, seatToken }) => ({ code, seatToken }));
        if (id === null || seats.length === 0) return;
        api<{ claimed: string[] }>("POST", "/api/account/claim-seats", { seats }).then(
            (r) => { if (r.claimed.length > 0) console.log(`凭座位令牌认领了：${r.claimed.join("、")}`); },
            () => { /* 认领不了就算了：还能凭令牌直接回到座位 */ },
        );
    });
}
