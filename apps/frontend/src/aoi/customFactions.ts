// 自制派系（M7-2）：派系工坊做的、存在服务器上的派系（编号 u-…）。
// 这里管三件事：
//   1. 和服务器打交道（apps/backend/src/factionApi.ts）：名单、保存、传图、收录、删除、修改记录。
//      走 /factions…、/faction-art…：部署以后由 Caddy 转给游戏服务器；开发时由 Vite 转给本机的 2567。
//      名单要登录才拿得到（M8-3 第 2 步）：没登录时名单是空的（needLogin），登录、退出、换账户以后重新拿。
//   2. 把派系记录登记进引擎（registerCustom）：登记了，界面才认得它的名字、能力，引擎才能用它开局、重放。
//      派系板图：这个浏览器里刚选的（还没保存）用刚选的那张；别的用服务器上那张；没图、图取不到的现画一张占位图。
//   3. 一局用到的自制派系，记录抄在这局的开局设置里（customFactions，快照）。联机收到局面、本地读档、回放之前，
//      都先照快照登记（registerSnapshot）：服务器上那份后来被改、被删，这一局照样能看。
import { create } from "zustand";
import type { FactionId, Json, SetupOptions } from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "@aoi/community";
import type { FactionApiError, FactionEntry, FactionList, FactionLog, FactionLogItem } from "@aoi/backend/factionApi";
import { refreshAssets, reportMissing, setAssetUrl } from "./assets.ts";
import { setCommunitySpot } from "./specials.tsx";

export type { FactionEntry, FactionLogItem };
import { sessionToken, useAccount } from "../app/account.ts";

// ---------- 登记 ----------

const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * 自制派系的派系板，做成和官方派系板一样的版式（12-10）：
 *   1. 铺满派系板那块地方（宽 : 高 = 450 : 305）：长宽比对不上时，多出来的两边或上下从中间对称地裁掉；
 *   2. 最上面那一栏（高度的 16.2%）：左边 45.5% 画一条名字栏，写派系的名字（和官方、PDF 上的民间派系一样）；
 *      右边改成透明，玩家板上露出下面印的初始资源（3 工具、15 金币那一条）。
 * 传上来的图不改：浏览器里每次照"图 + 名字"现画一张（composeBoard），桌面、图鉴、派系工坊用的都是现画的这张。
 * 所以改了名字，名字栏跟着变；野牛族、熔岩族原来图上自带的名字栏，被画在同一个地方的新名字栏盖住
 */
export const CUSTOM_BOARD = { ratio: 450 / 305, topStrip: 0.162, nameWidth: 0.455 } as const;
/** 现画的派系板多大（像素）：和官方派系板图一样的比例 */
const BOARD_PX = { w: 900, h: 610 };
const SERIF = `"Songti SC", "STSong", "Noto Serif SC", "Noto Serif CJK SC", "Source Han Serif SC", serif`;

/** 名字栏：浅色的纸条、底下一道深色的边、右边两颗钉子，写名字（宽 w、高 h，左上角在 0,0） */
function drawNameStrip(ctx: CanvasRenderingContext2D, name: string, w: number, h: number): void {
    const paper = ctx.createLinearGradient(0, 0, 0, h);
    paper.addColorStop(0, "#efe2d4");
    paper.addColorStop(1, "#e2cdb9");
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#8a6a4c";
    ctx.fillRect(0, h - Math.max(3, h * 0.05), w, Math.max(3, h * 0.05));
    ctx.fillStyle = "rgba(90, 70, 50, .25)";
    ctx.fillRect(w - 2, 0, 2, h);
    ctx.fillStyle = "#2b2723";
    for (const y of [h * 0.13, h * 0.8]) {
        ctx.beginPath();
        ctx.arc(w - h * 0.12, y, Math.max(3, h * 0.045), 0, Math.PI * 2);
        ctx.fill();
    }
    // 名字：黑色粗宋体，字高约名字栏的六成；太长就缩小，排得下为止
    const pad = h * 0.36;
    let size = h * 0.6;
    ctx.font = `900 ${size}px ${SERIF}`;
    const room = w - pad - h * 0.3;
    const width = ctx.measureText(name).width;
    if (width > room) {
        size = size * room / width;
        ctx.font = `900 ${size}px ${SERIF}`;
    }
    ctx.fillStyle = "#16130f";
    ctx.textBaseline = "middle";
    ctx.fillText(name, pad, h * 0.5);
}

/** 现画好的派系板：图的地址 + 名字 → 浏览器里的临时地址（同一张图、同一个名字只画一次） */
const COMPOSED = new Map<string, Promise<string>>();

/**
 * 照一张图和派系的名字，现画一张派系板（第一段注释说的版式），返回浏览器里的临时地址（png，右上角透明）。
 * 图取不到时这个 Promise 失败
 */
export function composeBoard(src: string, name: string): Promise<string> {
    const key = `${src}\n${name}`;
    const known = COMPOSED.get(key);
    if (known !== undefined) return known;
    const job = (async () => {
        const { w: W, h: H } = BOARD_PX;
        const canvas = document.createElement("canvas");
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext("2d");
        if (ctx === null) throw new Error("浏览器画不了图");
        const img = new Image();
        img.decoding = "async";
        await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error(`取不到派系板图：${src}`));
            img.src = src;
        });
        // 铺满：长宽比对不上时从中间对称地裁
        const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
        const sw = W / scale, sh = H / scale;
        ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, H);
        // 最上面一栏：右边透明，左边名字栏
        const top = H * CUSTOM_BOARD.topStrip, left = W * CUSTOM_BOARD.nameWidth;
        ctx.clearRect(left, 0, W - left, top);
        // 字体要先加载好（第一次用宋体时），不然画出来是默认字体
        try {
            await document.fonts.load(`900 ${top * 0.6}px ${SERIF}`, name);
        } catch { /* 加载不了就用默认的 */ }
        drawNameStrip(ctx, name, left, top);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
        if (blob === null) throw new Error("浏览器画不了图");
        return URL.createObjectURL(blob);
    })();
    COMPOSED.set(key, job);
    // 失败的不留着：图后来又有了（比如刚传上去）可以再画
    job.catch(() => COMPOSED.delete(key));
    return job;
}

/**
 * 没有派系板图时的占位图（SVG，不用现画，马上就有）：版式和现画的一样，最上面一栏左边名字栏、右边透明；
 * 下面深色底，中间一个圆片写名字的第一个字（头像裁的就是这一块）
 */
export function placeholderBoard(name: string): string {
    const { w: W, h: H } = BOARD_PX;
    const top = H * CUSTOM_BOARD.topStrip, left = W * CUSTOM_BOARD.nameWidth;
    const size = Math.min(top * 0.6, (left - top * 0.66) / Math.max([...name].length, 1));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">
<defs><linearGradient id="p" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#efe2d4"/><stop offset="1" stop-color="#e2cdb9"/></linearGradient></defs>
<rect y="${top}" width="${W}" height="${H - top}" fill="#3f4d5c"/>
<rect width="${left}" height="${top}" fill="url(#p)"/><rect y="${top - 5}" width="${left}" height="5" fill="#8a6a4c"/>
<circle cx="${left - top * 0.12}" cy="${top * 0.13}" r="4.5" fill="#2b2723"/><circle cx="${left - top * 0.12}" cy="${top * 0.8}" r="4.5" fill="#2b2723"/>
<text x="${top * 0.36}" y="${top * 0.5}" dominant-baseline="central" font-size="${size}" font-weight="900" fill="#16130f" font-family='${SERIF}'>${escapeXml(name)}</text>
<circle cx="${W * 0.52}" cy="${H * 0.58}" r="${H * 0.28}" fill="#8fb3c9"/>
<text x="${W * 0.52}" y="${H * 0.6}" dominant-baseline="central" font-size="${H * 0.26}" font-weight="700" text-anchor="middle" fill="#1d2a35" font-family='${SERIF}'>${escapeXml([...name][0] ?? "?")}</text>
<text x="${W * 0.97}" y="${H * 0.95}" font-size="${H * 0.04}" text-anchor="end" fill="#aab8c5" font-family="sans-serif">自制派系 · 还没有派系板图</text>
</svg>`;
    return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** 测试、没有浏览器画布的环境（服务器上不会调这里，只是保险） */
const canCompose = () => typeof document !== "undefined" && typeof Image !== "undefined";

/**
 * 这个浏览器里刚选的图（派系工坊里选的，可能还没保存到服务器）：文件名 → 图和它在浏览器里的临时地址。
 * 文件名是图的内容算出来的，同名就是同一张图。只留在这一次打开的网页里，刷新就没了
 */
const LOCAL_ART = new Map<string, { blob: Blob; url: string; uploaded: boolean }>();

/** 记下一张刚选的图。之后预览、试玩里用到这张图的地方，都直接用浏览器里这一份 */
export function keepLocalArt(file: string, blob: Blob): void {
    if (!LOCAL_ART.has(file)) LOCAL_ART.set(file, { blob, url: URL.createObjectURL(blob), uploaded: false });
}

/** 这张图是刚选的、还没传到服务器：返回图本身（保存时传上去）；不是就返回 null */
export function artToUpload(file: string): Blob | null {
    const local = LOCAL_ART.get(file);
    return local === undefined || local.uploaded ? null : local.blob;
}

/** 一张派系板图的地址：这个浏览器里刚选的用浏览器里那一份，别的从服务器拿 */
export const artUrl = (file: string) => LOCAL_ART.get(file)?.url ?? `/faction-art/${file}`;

/** 试出来服务器上没有的图 */
const GONE = new Set<string>();

/**
 * 把一份派系记录登记进引擎，并告诉界面它的派系板图在哪。返回它的编号。记录不合法会抛错。
 * 派系板是现画的（composeBoard：图 + 名字栏）；画好之前先用原图。
 * 图在服务器上取不到时（没保存就试玩、之后刷新了页面；派系连图一起被删了），换成现画的占位图
 */
export function registerCustom(record: unknown): FactionId {
    const id = registerRecord(record);
    const { art, name } = record as FactionRecord;
    // 角色卡上橙色八边形的位置是按名字记的：登记时给这张卡（编号是内容哈希）配上位置，之后才画得出叉
    setCommunitySpot(id, name);
    const placeholder = placeholderBoard(name);
    if (art === null) {
        setAssetUrl("factionCommunity", id, placeholder);
        return id;
    }
    const url = artUrl(art.board);
    if (GONE.has(url) || !canCompose()) {
        setAssetUrl("factionCommunity", id, GONE.has(url) ? placeholder : url, placeholder);
        return id;
    }
    // 画好之前先用原图；原图取不到时（有的地方会来报）换成占位图，不弹"缺少素材图"
    setAssetUrl("factionCommunity", id, url, placeholder);
    composeBoard(url, name).then((composed) => {
        setAssetUrl("factionCommunity", id, composed, placeholder);
        refreshAssets();
    }, () => {
        // 取不到：这张图记成没有，换成占位图（有的地方画图时不管加载失败，所以不能只等它们来报）
        GONE.add(url);
        reportMissing(url);
    });
    return id;
}

/** 照一局开局设置里的快照，把这局用到的自制派系登记上。有一份登记不了（现在的清单不认了）就跳过它，后面开局会报出来 */
export function registerSnapshot(options: Pick<SetupOptions, "customFactions"> | null | undefined): void {
    for (const record of options?.customFactions ?? []) {
        try {
            registerCustom(record);
        } catch (e) {
            console.error("这一局里有一个自制派系登记不了", e);
        }
    }
}

// ---------- 和服务器打交道 ----------

export type Reply<T> = { ok: true; data: T } | { ok: false; message: string; problems?: string[]; status?: number };

async function call<T>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
    let res: Response;
    try {
        // 登录了就带上令牌（M8-2：存、传图、删、收录都要登录；服务器认的是这个账户）
        const token = sessionToken();
        const auth: Record<string, string> = token !== "" ? { "X-Aoi-Session": token } : {};
        res = await fetch(path, {
            method, cache: "no-store",
            ...(body instanceof Blob ? { body, headers: { "Content-Type": body.type || "application/octet-stream", ...auth } }
                : body !== undefined ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...auth } } : { headers: auth }),
        });
    } catch {
        return { ok: false, message: "连不上服务器" };
    }
    let data: unknown = null;
    try {
        data = await res.json();
    } catch { /* 回的不是 JSON：下面按出错处理 */ }
    if (!res.ok || data === null) {
        const err = (data ?? {}) as Partial<FactionApiError>;
        return { ok: false, message: err.error ?? `服务器出错了（${res.status}）`, status: res.status, ...(err.problems !== undefined ? { problems: err.problems } : {}) };
    }
    return { ok: true, data: data as T };
}

/** 保存一份记录。replaces：它是从服务器上哪一份改出来的（那一份会被换下来）。作者是登录的账户（M8-2） */
export const saveFaction = (record: FactionRecord, replaces?: string) =>
    call<FactionEntry>("POST", "/factions", { record, ...(replaces !== undefined ? { replaces } : {}) });
/** 上传一张派系板图，返回服务器给的文件名。传上去以后记一下，下次保存不用再传 */
export async function uploadArt(image: Blob): Promise<Reply<{ file: string }>> {
    const reply = await call<{ file: string }>("PUT", "/faction-art", image);
    const local = reply.ok ? LOCAL_ART.get(reply.data.file) : undefined;
    if (local !== undefined) local.uploaded = true;
    return reply;
}
/** 收录、取消收录（管理员） */
export const setAdopted = (id: string, adopted: boolean) => call<FactionEntry>("POST", `/factions/${id}/adopt`, { adopted });
/** 删除（主人、管理员） */
export const deleteFaction = (id: string) => call<{ records: number; art: number }>("DELETE", `/factions/${id}`);
/** 转给别的账户（管理员）：写他现在的昵称；空字符串是去掉主人 */
export const setOwner = (id: string, nickname: string) => call<FactionEntry>("POST", `/factions/${id}/owner`, { nickname });

/** 这个账户能不能改、删这个派系：主人和管理员（服务器也守着，见 apps/backend/src/factionApi.ts） */
export function canEditFaction(entry: FactionEntry, account: { id: string; admin: boolean } | null): boolean {
    return account !== null && (account.admin || (entry.owner !== "" && entry.owner === account.id));
}
/** 修改记录，新的在前（"改了"的带着改了哪些地方） */
export const fetchLog = (limit = 200) => call<FactionLog>("GET", `/factions/log?limit=${limit}`);

// ---------- 名单 ----------

interface CustomStore {
    /** 服务器上的自制派系（每个派系最新的那一份）。还没拿到、拿不到（比如只开了网页没开游戏服务器）都是空的 */
    entries: FactionEntry[];
    /** 拿过一次了没有（不管成没成） */
    loaded: boolean;
    loading: boolean;
    /** 上一次没拿到的原因；拿到了是 null */
    error: string | null;
    /** 服务器让不让保存、收录、删除（部署以后默认不让，派系工坊只能试玩）。还没问到、问不到时当作不让。谁能改哪个看账户（canEditFaction） */
    writable: boolean;
    /** 没登录，所以没有名单（M8-3 第 2 步：登录了才看得到大家自制的派系） */
    needLogin: boolean;
}

export const useCustomFactions = create<CustomStore>(() => ({ entries: [], loaded: false, loading: false, error: null, writable: false, needLogin: false }));

/**
 * 向服务器要一次名单，拿到的派系都登记上（开局设置里才看得到名字）。已经在要了就不再要。
 * 有哪一份登记不了（现在的清单不认了），名单里不列它
 */
export async function loadCustomFactions(): Promise<void> {
    if (useCustomFactions.getState().loading) return;
    // 没登录：不用问，名单是空的
    if (sessionToken() === "") {
        useCustomFactions.setState({ entries: [], loaded: true, loading: false, error: null, writable: false, needLogin: true });
        return;
    }
    useCustomFactions.setState({ loading: true });
    const reply = await call<FactionList>("GET", "/factions");
    if (!reply.ok) {
        const needLogin = reply.status === 401;   // 登录过期了
        useCustomFactions.setState({ entries: needLogin ? [] : useCustomFactions.getState().entries, loaded: true, loading: false, error: needLogin ? null : reply.message, writable: false, needLogin });
        return;
    }
    const entries = reply.data.factions.filter((f) => {
        try {
            return registerCustom(f.record) === f.id;
        } catch (e) {
            console.error(`自制派系 ${f.id} 登记不了`, e);
            return false;
        }
    });
    useCustomFactions.setState({
        entries, loaded: true, loading: false, error: null, writable: reply.data.writable === true, needLogin: false,
    });
}

// 登录、退出、换了账户：拿过名单的话重新拿一遍（没拿过的，等用到的页面自己去拿）
useAccount.subscribe((now, before) => {
    if ((now.account?.id ?? null) === (before.account?.id ?? null)) return;
    if (useCustomFactions.getState().loaded) void loadCustomFactions();
});

/** 这几个编号对应的记录（本地试玩开局时抄进开局设置当快照）。名单里没有的跳过 */
export function customRecords(ids: readonly string[]): Json[] {
    const { entries } = useCustomFactions.getState();
    return ids.flatMap((id) => {
        const found = entries.find((f) => f.id === id);
        return found === undefined ? [] : [found.record as unknown as Json];
    });
}
