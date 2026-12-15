// 能力的投稿和提案箱（M7-5 第 5 步，前端"能力代码"页的"我的投稿"、管理员的 #/admin/proposals）用的接口。
//
//   POST   /api/proposals              投一份：{ code, note, texts? }。要登录
//   GET    /api/proposals/mine         我投过的（不带代码）
//   GET    /api/proposals/:id          一份投稿，带代码和文案：只有作者自己和管理员能看
//   DELETE /api/proposals/:id          撤回：作者自己的、还没处理完的
//   GET    /api/admin/proposals        提案箱：所有投稿（不带代码），带作者的昵称、哪几份还没看过。只有管理员
//   GET    /api/admin/proposals/unseen 还没看过的有几份（右上角的红点问的是它）。只有管理员
//   POST   /api/admin/proposals/seen   标成看过（打开提案箱时调）：{ ids } 是列表里看到的那几份，不带就是全部；回还剩几份没看过。只有管理员
//   POST   /api/admin/proposals/:id    改状态、留言：{ status, reply }。只有管理员
//
// 服务器只把代码当文字存、当文字发回去，从不运行它。投稿时对这段文字只做三件不用运行的事：
// 量大小、从文字里找出能力的名字（abilityKeyOf）、看名字合不合规矩、和清单里已有的重不重（重名的上不了线，早点说）。
//
// texts 是文案：作者的浏览器检查这项能力时，那几局里出现过的按钮、决定、日志上的字（packages/community 的 AbilityTexts）。
// 是网页带上来的，服务器没法核对它是不是真的出现过，只把形状整理一下（tidyAbilityTexts）当文字存着，给管理员看措辞用；
// 上不上线看的还是代码。形状不对的当没带。
//
// 几条限制：一份最大 64 KB（和网页上传的上限一样）；说明最多 500 个字；同一个账户还没处理完的最多 10 份
// （同一个名字再投是换新版，不占新的名额）；同一个账户每小时最多投 20 次。
import express, { type Application, type Response } from "express";
import { ABILITY_SOURCE_MAX, abilityKeyOf, abilityNameProblems, catalogItem, tidyAbilityTexts, type AbilityTexts } from "@aoi/community";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { requireAccount, siteGuard } from "./accounts/accountApi.js";
import { RateLimiter } from "./accounts/rateLimit.js";
import {
    PROPOSAL_STATUSES, isOpenStatus, proposals as defaultProposals, type ProposalNews, type ProposalPr, type ProposalRow, type ProposalStatus, type ProposalStore,
} from "./proposalStore.js";

export type { ProposalNews, ProposalPr, ProposalStatus };

/** 同一个账户还没处理完的投稿最多几份 */
export const PROPOSAL_OPEN_MAX = 10;
/** 说明、管理员的留言最多几个字 */
export const PROPOSAL_NOTE_MAX = 500;
/** 同一个账户每小时最多投几次 */
export const PROPOSAL_PER_HOUR = 20;
/** 一份投稿带的文案最多多少字节（正常的只有几 KB） */
export const PROPOSAL_TEXTS_MAX = 48 * 1024;
/** 一次最多把几份标成看过 */
export const PROPOSAL_SEEN_MAX = 500;

/** 网页拿到的一份投稿。时间都是 ISO（"2026-12-16T01:30:00Z"） */
export interface ProposalView {
    id: string;
    /** 能力的名字 */
    key: string;
    note: string;
    status: ProposalStatus;
    /** 管理员的留言 */
    reply: string;
    /** 代码有多少字节 */
    bytes: number;
    /** 带没带文案 */
    hasTexts: boolean;
    /** 管理员还没看过的是什么：new 刚投的，version 又投了一版，空的是看过了。只有提案箱的列表带，别处都是空的 */
    news: ProposalNews;
    /** GitHub 上的那条 PR（M7-6：每周同步一次，开成 PR）；还没开是 null。作者和管理员都看得到 */
    pr: ProposalPr | null;
    createdAt: string;
    updatedAt: string;
    /** 作者的账户编号、现在的昵称（账户没了是空的） */
    owner: string;
    ownerName: string;
}

/** 带代码和文案的一份。texts：作者的浏览器检查时收的文案，没带是 null */
export interface ProposalDetail extends ProposalView {
    code: string;
    texts: AbilityTexts | null;
}

export interface ProposalList {
    proposals: ProposalView[];
}

/** 管理员还没看过的投稿有几份 */
export interface ProposalUnseen {
    count: number;
}

/** 投稿的结果：replaced 是换掉了自己原来那一份（同一个名字、还没处理完的） */
export interface ProposalSubmitted {
    proposal: ProposalView;
    replaced: boolean;
}

export interface ProposalApiOptions {
    accounts?: AccountStore;
    proposals?: ProposalStore;
    /** 部署以后守"本机来的"那一道（accountApi.ts 的 siteGuard） */
    guard?: boolean;
    limiter?: RateLimiter;
}

const HOUR = 60 * 60 * 1000;
/** 库里的时间（UTC，"2026-12-16 01:30:00"）换成 ISO */
const iso = (t: string) => t.replace(" ", "T") + "Z";
const bytesOf = (text: string) => Buffer.byteLength(text, "utf8");

function fail(res: Response, status: number, error: string, problems?: string[]) {
    res.status(status).json(problems === undefined ? { error } : { error, problems });
}

export function proposalRoutes(app: Application, opts: ProposalApiOptions = {}) {
    const accounts = opts.accounts ?? defaultAccounts;
    const proposals = opts.proposals ?? defaultProposals;
    const guard = opts.guard ?? process.env.NODE_ENV === "production";
    const limiter = opts.limiter ?? new RateLimiter();

    const me = (res: Response) => res.locals.account as Account;
    /** inbox：是不是给提案箱的列表用（只有它带"还没看过"的标记，作者那边看不到管理员看没看） */
    const view = (row: ProposalRow, inbox = false): ProposalView => ({
        id: row.id, key: row.key, note: row.note, status: row.status, reply: row.reply, bytes: row.bytes, hasTexts: row.hasTexts, news: inbox ? row.news : "", pr: row.pr,
        createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt), owner: row.owner, ownerName: accounts.byId(row.owner)?.nickname ?? "",
    });

    const api = express.Router();
    // 代码最多 64 KB；写成 JSON 以后换行、引号要多占一些，所以请求放宽到 256 KB，文字本身的大小在下面另外量
    api.use(["/api/proposals", "/api/admin/proposals"], siteGuard(guard), requireAccount(accounts), express.json({ limit: "256kb" }));
    api.use("/api/admin/proposals", (_req, res, next) => {
        if (!me(res).admin) return fail(res, 403, "只有管理员能看");
        next();
    });

    api.post("/api/proposals", (req, res) => {
        const account = me(res);
        const code: unknown = req.body?.code;
        const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
        if (typeof code !== "string" || code.trim() === "") return fail(res, 400, "没有代码");
        if (bytesOf(code) > ABILITY_SOURCE_MAX) return fail(res, 400, `代码太大了，最多 ${ABILITY_SOURCE_MAX / 1024} KB`);
        if (note.length > PROPOSAL_NOTE_MAX) return fail(res, 400, `说明太长了，最多 ${PROPOSAL_NOTE_MAX} 个字`);
        // 名字是从文字里找出来的（不运行代码）。清单里已经有的名字上不了线，这里就说
        const key = abilityKeyOf(code);
        const named = abilityNameProblems(key, (k) => catalogItem(k) !== undefined);
        if (key === null || named.length > 0) return fail(res, 400, `这份代码的名字不对：${named.join("；")}`, named);
        if (limiter.count(`proposal:${account.id}`, HOUR) >= PROPOSAL_PER_HOUR) return fail(res, 429, "投得太勤了，过一会儿再投");
        if (proposals.openCount(account.id, key) >= PROPOSAL_OPEN_MAX) {
            return fail(res, 400, `你有 ${PROPOSAL_OPEN_MAX} 份投稿还没处理完，等处理了、或者撤回几份再投`);
        }
        limiter.hit(`proposal:${account.id}`, HOUR);
        // 文案：形状整理过再存；没带、形状不对、整理完还是太大的存空的
        const tidied = tidyAbilityTexts(req.body?.texts);
        const texts = tidied === null ? "" : JSON.stringify(tidied);
        const { row, replaced } = proposals.submit(account.id, key, note, code, bytesOf(texts) > PROPOSAL_TEXTS_MAX ? "" : texts);
        const body: ProposalSubmitted = { proposal: view(row), replaced };
        res.json(body);
    });

    api.get("/api/proposals/mine", (_req, res) => {
        const body: ProposalList = { proposals: proposals.listOf(me(res).id).map((row) => view(row)) };
        res.json(body);
    });

    api.get("/api/proposals/:id", (req, res) => {
        const row = proposals.byId(String(req.params.id));
        // 别人的投稿和没有的投稿回一样的话：不让人试出哪些编号是有的
        if (row === null || (row.owner !== me(res).id && !me(res).admin)) return fail(res, 404, "没有这份投稿");
        const stored = proposals.textsOf(row.id);
        const body: ProposalDetail = { ...view(row), code: proposals.codeOf(row.id) ?? "", texts: stored === "" ? null : JSON.parse(stored) as AbilityTexts };
        res.json(body);
    });

    api.delete("/api/proposals/:id", (req, res) => {
        const row = proposals.byId(String(req.params.id));
        if (row === null || row.owner !== me(res).id) return fail(res, 404, "没有这份投稿");
        if (!isOpenStatus(row.status)) return fail(res, 400, "这份投稿已经处理完了，撤不回了");
        proposals.remove(row.id);
        res.json({ ok: true });
    });

    api.get("/api/admin/proposals", (_req, res) => {
        const body: ProposalList = { proposals: proposals.listAll().map((row) => view(row, true)) };
        res.json(body);
    });

    api.get("/api/admin/proposals/unseen", (_req, res) => {
        const body: ProposalUnseen = { count: proposals.unseenCount() };
        res.json(body);
    });

    // 要写在 /api/admin/proposals/:id 前面，不然 "seen" 会被当成一份投稿的编号。
    // 网页只标列表里看到的那几份：列表读出来以后才投上来的，下一次还算新的
    api.post("/api/admin/proposals/seen", (req, res) => {
        const ids: unknown = req.body?.ids;
        if (ids === undefined) proposals.markSeen();
        else if (Array.isArray(ids) && ids.length <= PROPOSAL_SEEN_MAX && ids.every((id) => typeof id === "string")) proposals.markSeen(ids as string[]);
        else return fail(res, 400, `ids 要是投稿编号的列表，最多 ${PROPOSAL_SEEN_MAX} 个`);
        const body: ProposalUnseen = { count: proposals.unseenCount() };
        res.json(body);
    });

    api.post("/api/admin/proposals/:id", (req, res) => {
        const row = proposals.byId(String(req.params.id));
        if (row === null) return fail(res, 404, "没有这份投稿");
        const status: unknown = req.body?.status;
        const reply = typeof req.body?.reply === "string" ? req.body.reply.trim() : "";
        if (typeof status !== "string" || !(PROPOSAL_STATUSES as readonly string[]).includes(status)) {
            return fail(res, 400, `状态要是这几个里的一个：${PROPOSAL_STATUSES.join("、")}`);
        }
        if (reply.length > PROPOSAL_NOTE_MAX) return fail(res, 400, `留言太长了，最多 ${PROPOSAL_NOTE_MAX} 个字`);
        proposals.review(row.id, status as ProposalStatus, reply);
        res.json(view(proposals.byId(row.id)!));
    });

    app.use(api);
}
