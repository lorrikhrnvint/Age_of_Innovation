// 路由：网址 # 后面写的是哪一页。
// 用 # 而不是真的路径（/codex）：服务器（Caddy）不用做任何配置，刷新、分享链接都不会 404。
//
//   #/                         首页
//   #/room/88KBB               房间（还没开局是等人的房间，开局以后是整张桌面）
//   #/local                    本地试玩
//   #/codex                    组件图鉴（默认第一类）
//   #/codex/palace             组件图鉴：宫殿板块
//   #/codex/palace/7           组件图鉴：宫殿板块，打开 #7 的大图
//   #/rules                    规则速查（默认第一本：基础规则）
//   #/rules/future-past-zh/3   规则速查：扩展规则中文版，翻到第 3 页
//   #/workshop                 创意工坊首页：派系工坊 / 地图工坊入口
//   #/workshop/factions        派系工坊首页：服务器上的派系、这个浏览器里的草稿
//   #/workshop/factions/edit   派系工坊：改一个派系（兼容旧网址 #/workshop/edit）
//   #/workshop/factions/code   派系工坊：能力代码（兼容旧网址 #/workshop/code）
//   #/workshop/maps            地图工坊首页：服务器上的 DIY 地图、这个浏览器里的草稿
//   #/workshop/maps/edit       地图工坊：地图编辑器与随机生成器
//   #/bp                       BP 模拟器（来自 @月海，iframe 打开 game-assets/bp-simulator.html）
//   #/preview                  界面预览（假数据）
//   #/games                    历史对局（管理页，不在导航栏上；要管理密钥才能看到数据）
//   #/games/22TFE              回放 22TFE 这一局
//   #/stats                    数据统计（管理页，和历史对局一样要管理密钥）
//   #/account                  账户设置：改昵称、改密码、退出登录（M8-1）
//   #/feedback                 我的反馈（登录玩家）：查看自己提交的反馈状态与更新提醒
//   #/admin/users              管理账户（管理员，M8-5）：所有账户、重置密码、停用、设管理员
//   #/admin/proposals          提案箱（管理员，M7-5）：玩家投上来的能力文件，看代码、下载、改状态、留言
//   #/admin/feedback           反馈表（管理员）：玩家通过悬浮球提交的意见与问题反馈，看截图、改状态、写备注
//
// 以前的网址 #aoi-local、#aoi-preview 还认，自动换成新的。
// 加一个新页面：在 Route 里加一种，在 parseRoute 里认出来，在 App.tsx 里渲染，要出现在导航栏就在 nav.ts 里加一项
import { useEffect, useState } from "react";

export type Route =
    | { name: "home" }
    | { name: "hotGames" }
    | { name: "room"; code: string }
    | { name: "local" }
    | { name: "codex"; category: string | null; item: string | null }
    | { name: "rules"; book: string | null; page: number | null }
    | { name: "workshop"; section?: "factions" | "maps"; edit?: boolean; code?: boolean }
    | { name: "bp" }
    | { name: "preview" }
    | { name: "games" }
    | { name: "replay"; code: string; seat?: number; from?: "hot" }
    | { name: "stats" }
    | { name: "account" }
    | { name: "myFeedback" }
    | { name: "users" }
    | { name: "proposals" }
    | { name: "feedback" }
    | { name: "notFound" };

/** 把网址 # 后面的部分认成一页 */
export function parseRoute(hash: string): Route {
    const raw = hash.replace(/^#/, "");
    // 以前的网址
    if (raw === "aoi-local") return { name: "local" };
    if (raw === "aoi-preview") return { name: "preview" };
    const qIdx = raw.indexOf("?");
    const pathPart = qIdx === -1 ? raw : raw.slice(0, qIdx);
    const query = new URLSearchParams(qIdx === -1 ? "" : raw.slice(qIdx + 1));
    const parts = pathPart.split("/").filter((p) => p !== "").map(decodeURIComponent);
    const [page, a, b] = parts;
    switch (page) {
        case undefined: return { name: "home" };
        case "hot": return { name: "hotGames" };
        case "room": return a ? { name: "room", code: a.toUpperCase() } : { name: "home" };
        case "local": return { name: "local" };
        case "codex": return { name: "codex", category: a ?? null, item: b ?? null };
        case "rules": return { name: "rules", book: a ?? null, page: b && /^\d+$/.test(b) ? Number(b) : null };
        case "workshop": {
            if (a === "factions") {
                return b === "edit"
                    ? { name: "workshop", section: "factions", edit: true }
                    : b === "code"
                        ? { name: "workshop", section: "factions", code: true }
                        : { name: "workshop", section: "factions" };
            }
            if (a === "maps") {
                return b === "edit"
                    ? { name: "workshop", section: "maps", edit: true }
                    : { name: "workshop", section: "maps" };
            }
            // 兼容旧派系工坊子路由 #/workshop/edit、#/workshop/code
            if (a === "edit") return { name: "workshop", section: "factions", edit: true };
            if (a === "code") return { name: "workshop", section: "factions", code: true };
            return { name: "workshop" };
        }
        case "bp": return { name: "bp" };
        case "preview": return { name: "preview" };
        case "games": {
            if (!a) return { name: "games" };
            const seatRaw = query.get("seat");
            const seat = seatRaw !== null && /^\d+$/.test(seatRaw) ? Number(seatRaw) : undefined;
            const from = query.get("from") === "hot" ? ("hot" as const) : undefined;
            return {
                name: "replay",
                code: a.toUpperCase(),
                ...(seat !== undefined ? { seat } : {}),
                ...(from ? { from } : {}),
            };
        }
        case "stats": return { name: "stats" };
        case "account": return { name: "account" };
        case "feedback": return { name: "myFeedback" };
        case "admin": return a === "users" ? { name: "users" } : a === "proposals" ? { name: "proposals" } : a === "feedback" ? { name: "feedback" } : { name: "notFound" };
        default: return { name: "notFound" };
    }
}

/** 一页的网址（放在 <a href> 里，或者交给 navigate） */
export function href(route: Route): string {
    switch (route.name) {
        case "home": return "#/";
        case "hotGames": return "#/hot";
        case "room": return `#/room/${route.code}`;
        case "local": return "#/local";
        case "codex": return "#/codex" + (route.category ? `/${route.category}` + (route.item ? `/${encodeURIComponent(route.item)}` : "") : "");
        case "rules": return "#/rules" + (route.book ? `/${route.book}` + (route.page ? `/${route.page}` : "") : "");
        case "workshop": {
            if (route.section === "maps") return route.edit === true ? "#/workshop/maps/edit" : "#/workshop/maps";
            if (route.section === "factions") {
                return route.edit === true ? "#/workshop/factions/edit" : route.code === true ? "#/workshop/factions/code" : "#/workshop/factions";
            }
            return route.edit === true ? "#/workshop/factions/edit" : route.code === true ? "#/workshop/factions/code" : "#/workshop";
        }
        case "bp": return "#/bp";
        case "preview": return "#/preview";
        case "games": return "#/games";
        case "replay": {
            const params = new URLSearchParams();
            if (route.seat !== undefined) params.set("seat", String(route.seat));
            if (route.from) params.set("from", route.from);
            const qs = params.toString();
            return `#/games/${route.code}${qs ? `?${qs}` : ""}`;
        }
        case "stats": return "#/stats";
        case "account": return "#/account";
        case "myFeedback": return "#/feedback";
        case "users": return "#/admin/users";
        case "proposals": return "#/admin/proposals";
        case "feedback": return "#/admin/feedback";
        case "notFound": return "#/";
    }
}

/**
 * 换一页。replace：不在浏览器的"后退"记录里留下当前这一页
 * （比如进了房间以后自动换到房间的网址，后退时不用经过中间那一步）
 */
export function navigate(route: Route, replace = false) {
    const target = href(route);
    if (window.location.hash === target) return;
    if (replace) window.location.replace(target);
    else window.location.hash = target;
}

/** 现在在哪一页；网址变了组件就重新渲染 */
export function useRoute(): Route {
    const [hash, setHash] = useState(window.location.hash);
    useEffect(() => {
        const onChange = () => setHash(window.location.hash);
        window.addEventListener("hashchange", onChange);
        return () => window.removeEventListener("hashchange", onChange);
    }, []);
    return parseRoute(hash);
}
