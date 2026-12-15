// 给 GitHub Actions 的工作流用的接口（M7-6 第 2 步）：它每周来取一趟投稿，在 GitHub 上开成 PR，再把开到哪儿了报回来。
// 工作流和脚本在仓库的 .github/workflows/proposals.yml、tools/github/proposals-sync.mjs。
//
//   GET  /api/hook/proposals          上一次同步以后又改过的投稿（带代码），和作者撤回了、要关掉的 PR
//   POST /api/hook/proposals/:id      报：这份投稿的第 rev 次改动同步好了：{ rev, pr?: { number, url, state, codeHash } }
//   POST /api/hook/closes/:number     报：这条 PR 关掉了
//
// 怎么认：请求头 X-Aoi-Hook-Key 带一把钥匙。钥匙是 tools/deploy/set-proposals-key.sh 生成的随机字符串，
// 服务器只存它的哈希（存档的 meta 表）；同一把钥匙贴在 GitHub 仓库的 Secrets 里。没设钥匙时这几个接口都不通。
// 这里不认账户：工作流没有账户。
//
// 这几个接口只读投稿、记 PR 的编号，改不了投稿的内容和状态。代码照旧只当文字：这里没有加载、执行它的地方。
import { timingSafeEqual } from "node:crypto";
import express, { type Application, type Request, type Response } from "express";
import { accounts as defaultAccounts, type AccountStore } from "./accounts/accountStore.js";
import { siteGuard } from "./accounts/accountApi.js";
import { hookKeyHashOf, proposals as defaultProposals, type ProposalPrState, type ProposalStatus, type ProposalStore } from "./proposalStore.js";

export const HOOK_KEY_HEADER = "x-aoi-hook-key";
/** 一次最多给几份（一份最大 64 KB）。没给完的 more 是 true，工作流处理完再来取 */
export const HOOK_BATCH = 20;

/** 工作流拿到的一份投稿 */
export interface HookProposal {
    id: string;
    key: string;
    /** 作者现在的昵称（账户没了是空的） */
    ownerName: string;
    note: string;
    code: string;
    status: ProposalStatus;
    /** 管理员的留言 */
    reply: string;
    /** 改过几次；同步好了把它报回来 */
    rev: number;
    /** ISO 时间 */
    createdAt: string;
    updatedAt: string;
    /** 已经开过的 PR，和上一次推上去的那一版代码的哈希；没开过是 null */
    pr: { number: number; state: ProposalPrState; codeHash: string } | null;
}

export interface HookWork {
    proposals: HookProposal[];
    /** 作者撤回了、要关掉的 PR */
    closes: { number: number; id: string; key: string }[];
    /** 还有没给完的投稿 */
    more: boolean;
}

export interface ProposalHookOptions {
    accounts?: AccountStore;
    proposals?: ProposalStore;
    /** 部署以后守"本机来的"那一道（accountApi.ts 的 siteGuard） */
    guard?: boolean;
}

const iso = (t: string) => t.replace(" ", "T") + "Z";
const PR_URL = /^https:\/\/github\.com\/[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}\/pull\/([1-9][0-9]{0,9})$/;
const PR_STATES: readonly string[] = ["open", "merged", "closed"];
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1_000_000_000;

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

export function proposalHookRoutes(app: Application, opts: ProposalHookOptions = {}) {
    const accounts = opts.accounts ?? defaultAccounts;
    const proposals = opts.proposals ?? defaultProposals;
    const guard = opts.guard ?? process.env.NODE_ENV === "production";

    /** 带的钥匙对不对。两边都先算成哈希再比，比的时间和钥匙的内容无关 */
    const keyOk = (req: Request): boolean | null => {
        const stored = proposals.hookKeyHash();
        if (stored === null) return null;
        const given = req.headers[HOOK_KEY_HEADER];
        if (typeof given !== "string" || given === "") return false;
        const a = Buffer.from(hookKeyHashOf(given), "hex");
        const b = Buffer.from(stored, "hex");
        return a.length === b.length && timingSafeEqual(a, b);
    };

    const api = express.Router();
    api.use("/api/hook", siteGuard(guard), (req, res, next) => {
        const ok = keyOk(req);
        if (ok === null) return fail(res, 503, "还没设工作流的钥匙（tools/deploy/set-proposals-key.sh）");
        if (!ok) return fail(res, 401, "钥匙不对");
        next();
    }, express.json({ limit: "16kb" }));

    api.get("/api/hook/proposals", (_req, res) => {
        const rows = proposals.pendingSync(HOOK_BATCH);
        const body: HookWork = {
            proposals: rows.map((row) => ({
                id: row.id, key: row.key, ownerName: accounts.byId(row.owner)?.nickname ?? "", note: row.note, code: row.code, status: row.status, reply: row.reply,
                rev: row.rev, createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
                pr: row.pr === null ? null : { number: row.pr.number, state: row.pr.state, codeHash: row.prCodeHash },
            })),
            closes: proposals.closes().map((c) => ({ number: c.prNumber, id: c.proposalId, key: c.key })),
            more: proposals.pendingSyncCount() > rows.length,
        };
        res.json(body);
    });

    api.post("/api/hook/proposals/:id", (req, res) => {
        const id = String(req.params.id);
        const rev: unknown = req.body?.rev;
        const pr: unknown = req.body?.pr;
        if (!isCount(rev)) return fail(res, 400, "rev 要是正整数");
        let report: { number: number; url: string; state: ProposalPrState; codeHash: string } | undefined;
        if (pr !== undefined && pr !== null) {
            const p = pr as Record<string, unknown>;
            const url = typeof p.url === "string" ? PR_URL.exec(p.url) : null;
            // 网址要是 github.com 上一条 PR 的网址，而且和报的编号对得上：这个网址会显示成网页上的链接
            if (!isCount(p.number) || url === null || Number(url[1]) !== p.number) return fail(res, 400, "PR 的编号、网址不对");
            if (typeof p.state !== "string" || !PR_STATES.includes(p.state)) return fail(res, 400, "PR 的状态要是 open、merged、closed 里的一个");
            if (typeof p.codeHash !== "string" || !/^[0-9a-f]{64}$/.test(p.codeHash)) return fail(res, 400, "codeHash 要是 64 位十六进制");
            report = { number: p.number, url: p.url as string, state: p.state as ProposalPrState, codeHash: p.codeHash };
        }
        // 没有这份投稿（同步的时候被撤回了）、rev 比现在的还大：都回 404，工作流不用管
        if (!proposals.ackSync(id, rev, report)) return fail(res, 404, "没有这份投稿，或者 rev 不对");
        res.json({ ok: true });
    });

    api.post("/api/hook/closes/:number", (req, res) => {
        const number = Number(req.params.number);
        if (!isCount(number)) return fail(res, 400, "PR 的编号不对");
        proposals.ackClose(number);
        res.json({ ok: true });
    });

    app.use(api);
}
