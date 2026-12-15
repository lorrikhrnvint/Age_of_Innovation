// 投稿同步成 GitHub 上的 PR（M7-6 第 2 步）：给工作流用的接口（src/proposalHookApi.ts）、同步脚本（tools/github/proposals-sync.mjs）、
// 启动时自动改成“已上线”。网站这一头是真的（和 proposals.test.ts 一样开一个小服务），GitHub 那一头是下面这个假的：
// 记着分支、文件、PR、评论，照 GitHub 接口的样子回。
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { SESSION_HEADER } from "../src/accounts/accountApi.js";
import { hashPassword } from "../src/accounts/passwords.js";
import { RateLimiter } from "../src/accounts/rateLimit.js";
import { ProposalStore } from "../src/proposalStore.js";
import { proposalRoutes, type ProposalList, type ProposalSubmitted } from "../src/proposalApi.js";
import { HOOK_BATCH, HOOK_KEY_HEADER, proposalHookRoutes, type HookWork } from "../src/proposalHookApi.js";
import { setProposalsKey } from "../src/proposalCli.js";
import { bodyOf, branchOf, fenced, pathOf, plain, sha256, syncProposals, titleOf } from "../../../tools/github/proposals-sync.mjs";

let server: Server | null = null;
afterEach(async () => {
    if (server !== null) await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
});

const SOURCE = readFileSync(new URL("../../../packages/community/src/abilities/scholarExtra.js", import.meta.url), "utf8");
const codeOf = (key: string, extra = "") => SOURCE.replace('key: "scholarExtra"', `key: "${key}"`) + extra;
const KEY = "k".repeat(43);
const REPO = "qiuyuan/aoi";
const API = "https://api.github.test";

interface FakePull { number: number; title: string; body: string; state: "open" | "closed"; merged: boolean; head: { ref: string; repo: { full_name: string } }; html_url: string }

/** 假的 GitHub：只有同步脚本用到的那几个接口 */
function fakeGithub() {
    let counter = 0;
    const sha = () => (++counter).toString(16).padStart(40, "0");
    const branches = new Map<string, { sha: string; files: Map<string, string> }>([["main", { sha: sha(), files: new Map([["README.md", "hi"]]) }]]);
    const pulls: FakePull[] = [];
    const comments: { number: number; body: string }[] = [];
    /** 改了东西的请求，一条一行 */
    const writes: string[] = [];
    const commits: { branch: string; message: string }[] = [];
    const state = { allowCreatePr: true };
    const json = (status: number, data: unknown) => new Response(status === 204 ? null : JSON.stringify(data), { status });
    const wrap = (b64: string) => b64.replace(/(.{60})/g, "$1\n");   // GitHub 回的 base64 是折了行的

    async function handle(url: string, init: RequestInit = {}): Promise<Response> {
        const u = new URL(url);
        const method = init.method ?? "GET";
        if ((init.headers as Record<string, string>).Authorization !== "Bearer gh-token") return json(401, { message: "Bad credentials" });
        const path = decodeURIComponent(u.pathname.slice(`/repos/${REPO}`.length));
        const body = typeof init.body === "string" ? JSON.parse(init.body) as Record<string, unknown> : {};
        if (method !== "GET") writes.push(`${method} ${path}`);
        if (method === "GET" && path === "") return json(200, { default_branch: "main", full_name: REPO });
        let m: RegExpExecArray | null;
        if (method === "GET" && (m = /^\/git\/ref\/heads\/(.+)$/.exec(path))) {
            const b = branches.get(m[1]);
            return b ? json(200, { object: { sha: b.sha } }) : json(404, { message: "Not Found" });
        }
        if (method === "POST" && path === "/git/refs") {
            const name = String(body.ref).replace("refs/heads/", "");
            if (branches.has(name)) return json(422, { message: "Reference already exists" });
            const from = [...branches.values()].find((b) => b.sha === body.sha);
            if (!from) return json(422, { message: "Object does not exist" });
            branches.set(name, { sha: from.sha, files: new Map(from.files) });
            return json(201, { ref: body.ref });
        }
        if (method === "DELETE" && (m = /^\/git\/refs\/heads\/(.+)$/.exec(path))) {
            if (m[1] === "main") throw new Error("同步脚本想删 main");
            return branches.delete(m[1]) ? json(204, null) : json(422, { message: "Reference does not exist" });
        }
        if ((m = /^\/contents\/(.+)$/.exec(path))) {
            const b = branches.get(method === "GET" ? String(u.searchParams.get("ref")) : String(body.branch));
            if (!b) return json(404, { message: "No commit found for the ref" });
            if (method === "GET") {
                const text = b.files.get(m[1]);
                return text === undefined ? json(404, { message: "Not Found" }) : json(200, { sha: sha256(text), content: wrap(Buffer.from(text, "utf8").toString("base64")) });
            }
            if (method === "PUT") {
                if (body.branch === "main") throw new Error("同步脚本想往 main 上提交");
                const old = b.files.get(m[1]);
                if (old !== undefined && body.sha !== sha256(old)) return json(409, { message: "sha does not match" });
                b.files.set(m[1], Buffer.from(String(body.content), "base64").toString("utf8"));
                b.sha = sha();
                commits.push({ branch: String(body.branch), message: String(body.message) });
                return json(old === undefined ? 201 : 200, { commit: { sha: b.sha } });
            }
        }
        if (method === "GET" && path === "/pulls") {
            const head = String(u.searchParams.get("head")).replace(`${REPO.split("/")[0]}:`, "");
            return json(200, pulls.filter((p) => p.state === "open" && p.head.ref === head));
        }
        if (method === "POST" && path === "/pulls") {
            if (!state.allowCreatePr) return json(403, { message: "GitHub Actions is not permitted to create or approve pull requests." });
            if (!branches.has(String(body.head))) return json(422, { message: "Validation Failed" });
            const number = pulls.length + 7;
            const pr: FakePull = {
                number, title: String(body.title), body: String(body.body), state: "open", merged: false,
                head: { ref: String(body.head), repo: { full_name: REPO } }, html_url: `https://github.com/${REPO}/pull/${number}`,
            };
            pulls.push(pr);
            return json(201, pr);
        }
        if ((m = /^\/pulls\/(\d+)$/.exec(path))) {
            const pr = pulls.find((p) => p.number === Number(m![1]));
            if (!pr) return json(404, { message: "Not Found" });
            if (method === "PATCH") {
                if (typeof body.title === "string") pr.title = body.title;
                if (typeof body.body === "string") pr.body = body.body;
                if (body.state === "closed") pr.state = "closed";
            }
            return json(200, pr);
        }
        if (method === "POST" && (m = /^\/issues\/(\d+)\/comments$/.exec(path))) {
            comments.push({ number: Number(m[1]), body: String(body.body) });
            return json(201, {});
        }
        throw new Error(`假的 GitHub 不认识这个请求：${method} ${path}`);
    }
    /** 在 GitHub 上点合并：文件进 main，PR 变成合并了 */
    const merge = (number: number) => {
        const pr = pulls.find((p) => p.number === number)!;
        for (const [file, text] of branches.get(pr.head.ref)!.files) branches.get("main")!.files.set(file, text);
        pr.state = "closed";
        pr.merged = true;
    };
    return { handle, branches, pulls, comments, writes, commits, state, merge };
}

async function setup() {
    const games = new GameStore(":memory:");
    const db = new AccountStore(games);
    const proposals = new ProposalStore(games);
    const boss = db.create("boss@x.com", "秋源", await hashPassword("password1"));
    db.setAdmin(boss.id, true);
    const amin = db.create("amin@x.com", "阿明", await hashPassword("password1"));
    const lan = db.create("lan@x.com", "小蓝", await hashPassword("password1"));
    const as = { boss: { [SESSION_HEADER]: db.startSession(boss.id) }, amin: { [SESSION_HEADER]: db.startSession(amin.id) }, lan: { [SESSION_HEADER]: db.startSession(lan.id) } };
    const app = express();
    proposalRoutes(app, { accounts: db, proposals, guard: false, limiter: new RateLimiter() });
    proposalHookRoutes(app, { accounts: db, proposals, guard: false });
    server = await new Promise<Server>((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = as.amin) => {
        const res = await fetch(base + path, {
            method, headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
        return { status: res.status, data: await res.json() as Record<string, unknown> };
    };
    const submit = async (key: string, note = "", headers = as.amin, code = codeOf(key)) => {
        const reply = await call("POST", "/api/proposals", { code, note }, headers);
        expect(reply.status, JSON.stringify(reply.data)).toBe(200);
        return (reply.data as unknown as ProposalSubmitted).proposal;
    };
    const review = (id: string, status: string, reply = "") => call("POST", `/api/admin/proposals/${id}`, { status, reply }, as.boss);
    const hook = { [HOOK_KEY_HEADER]: KEY };
    const gh = fakeGithub();
    const logs: string[] = [];
    /** 跑一趟同步。返回各有几份，和这一趟改了 GitHub 的请求 */
    const sync = async () => {
        const before = gh.writes.length;
        logs.length = 0;
        const counts = await syncProposals({
            siteUrl: base, hookKey: KEY, repo: REPO, token: "gh-token", apiUrl: API, log: (line: string) => logs.push(line),
            fetch: ((url: string, init?: RequestInit) => (url.startsWith(API) ? gh.handle(url, init) : fetch(url, init))) as typeof fetch,
        });
        return { counts, writes: gh.writes.slice(before) };
    };
    const mine = async (headers = as.amin) => ((await call("GET", "/api/proposals/mine", undefined, headers)).data as unknown as ProposalList).proposals;
    return { games, db, proposals, amin, lan, as, call, submit, review, hook, gh, logs, sync, mine, base };
}

describe("给工作流用的接口（M7-6）", () => {
    it("钥匙：没设的时候不通（503）；设了以后没带、带错的 401，带对的才给；用账户登录也进不来", async () => {
        const { proposals, call, submit, hook, as } = await setup();
        await submit("myExtra");
        for (const [method, path] of [["GET", "/api/hook/proposals"], ["POST", "/api/hook/proposals/a-xxxxxxxxxx"], ["POST", "/api/hook/closes/7"]]) {
            expect((await call(method, path, undefined, hook)).status, path).toBe(503);
        }
        expect(setProposalsKey(proposals, "太短")).toContain("写法不对");
        expect(setProposalsKey(proposals, KEY)).toBeNull();
        // 存的是哈希，不是钥匙本身
        expect(proposals.hookKeyHash()).toMatch(/^[0-9a-f]{64}$/);
        expect(proposals.hookKeyHash()).not.toContain(KEY);
        const wrong: Record<string, string>[] = [{}, { [HOOK_KEY_HEADER]: "x".repeat(43) }, { [HOOK_KEY_HEADER]: "" }, as.boss];
        for (const headers of wrong) {
            expect((await call("GET", "/api/hook/proposals", undefined, headers)).status).toBe(401);
            expect((await call("POST", "/api/hook/closes/7", undefined, headers)).status).toBe(401);
        }
        const work = (await call("GET", "/api/hook/proposals", undefined, hook)).data as unknown as HookWork;
        expect(work.proposals).toHaveLength(1);
        expect(work.proposals[0]).toMatchObject({ key: "myExtra", ownerName: "阿明", status: "received", rev: 1, code: codeOf("myExtra"), pr: null });
        // 换一把钥匙，旧的就不认了
        expect(setProposalsKey(proposals, "n".repeat(43))).toBeNull();
        expect((await call("GET", "/api/hook/proposals", undefined, hook)).status).toBe(401);
    });

    it("取：只给上一次同步以后又改过的；报了 rev 就不再给，再改一次又给。一次最多给一批", async () => {
        const { proposals, amin, call, submit, review, hook } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        const get = async () => (await call("GET", "/api/hook/proposals", undefined, hook)).data as unknown as HookWork;
        expect((await call("POST", `/api/hook/proposals/${one.id}`, { rev: 1 }, hook)).status).toBe(200);
        expect((await get()).proposals).toEqual([]);
        await review(one.id, "doing", "在看");
        expect((await get()).proposals.map((p) => [p.key, p.status, p.reply, p.rev])).toEqual([["myExtra", "doing", "在看", 2]]);
        // 报的 rev 比现在的小：这一次的改动还没同步，下一趟还给
        expect((await call("POST", `/api/hook/proposals/${one.id}`, { rev: 1 }, hook)).status).toBe(200);
        expect((await get()).proposals).toHaveLength(1);
        for (let i = 0; i < HOOK_BATCH + 2; i++) proposals.submit(amin.id, `batch${i}Extra`, "", "代码");
        const work = await get();
        expect(work.proposals).toHaveLength(HOOK_BATCH);
        expect(work.more).toBe(true);
    });

    it("报：编号和网址要对得上、是 github.com 上一条 PR 的网址；rev 比现在的大、没有的投稿不认；记下来的 PR 作者和管理员都看得到", async () => {
        const { proposals, call, submit, hook, mine, as } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        const good = { number: 12, url: "https://github.com/qiuyuan/aoi/pull/12", state: "open", codeHash: sha256("x") };
        const post = (body: unknown, id = one.id) => call("POST", `/api/hook/proposals/${id}`, body, hook);
        for (const pr of [
            { ...good, url: "https://evil.example/qiuyuan/aoi/pull/12" }, { ...good, url: "https://github.com/qiuyuan/aoi/pull/13" },
            { ...good, url: "javascript:alert(1)" }, { ...good, url: "https://github.com/qiuyuan/aoi/pull/12?x=<script>" },
            { ...good, number: 0 }, { ...good, state: "weird" }, { ...good, codeHash: "zz" },
        ]) {
            expect((await post({ rev: 1, pr })).status, JSON.stringify(pr)).toBe(400);
        }
        expect((await post({ rev: 0 })).status).toBe(400);
        expect((await post({ rev: 5, pr: good })).status).toBe(404);
        expect((await post({ rev: 1, pr: good }, "a-nobody0000")).status).toBe(404);
        expect((await mine())[0].pr).toBeNull();
        expect((await post({ rev: 1, pr: good })).status).toBe(200);
        const pr = { number: 12, url: good.url, state: "open" };
        expect((await mine())[0].pr).toEqual(pr);
        expect(((await call("GET", "/api/admin/proposals", undefined, as.boss)).data as unknown as ProposalList).proposals[0].pr).toEqual(pr);
        // 这几个接口改不了投稿的内容和状态
        expect(proposals.byId(one.id)).toMatchObject({ status: "received", note: "", reply: "" });
        expect(proposals.codeOf(one.id)).toBe(codeOf("myExtra"));
    });
});

describe("同步成 GitHub 上的 PR（M7-6）", () => {
    it("新投稿：开一条分支，里面只多一个能力文件（一字不差），开一条 PR；网站上记下编号和网址。再跑一趟什么都不动", async () => {
        const { proposals, submit, gh, sync, mine } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra", "给元素法师用的");
        const first = await sync();
        expect(first.counts).toMatchObject({ opened: 1, updated: 0, closed: 0, failed: 0 });
        const branch = branchOf("myExtra", one.id);
        expect(branch).toBe(`proposal/myExtra-${one.id}`);
        expect([...gh.branches.keys()].sort()).toEqual(["main", branch]);
        const files = gh.branches.get(branch)!.files;
        expect([...files.keys()].sort()).toEqual(["README.md", "packages/community/src/abilities/myExtra.js"]);
        expect(files.get(pathOf("myExtra"))).toBe(codeOf("myExtra"));
        // main 没动；登记表不在 PR 里
        expect([...gh.branches.get("main")!.files.keys()]).toEqual(["README.md"]);
        expect(gh.pulls).toHaveLength(1);
        expect(gh.pulls[0]).toMatchObject({ title: "投稿：myExtra（阿明）", state: "open", head: { ref: branch } });
        expect(gh.pulls[0].body).toContain(`\`${one.id}\``);
        expect(gh.pulls[0].body).toContain("给元素法师用的");
        expect(gh.pulls[0].body).toContain("Approve workflows to run");
        expect((await mine())[0].pr).toEqual({ number: gh.pulls[0].number, url: gh.pulls[0].html_url, state: "open" });
        const second = await sync();
        expect(second.writes).toEqual([]);
        expect(second.counts).toMatchObject({ opened: 0, updated: 0, closed: 0, failed: 0 });
    });

    it("作者又投一版：分支上多一次提交、文件换了、留一条评论。只改说明：换正文，不提交。改状态成“在做”：不动文件", async () => {
        const { proposals, submit, review, gh, sync } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra", "第一版");
        await sync();
        const branch = branchOf("myExtra", one.id);
        const number = gh.pulls[0].number;
        // 你在分支上直接改了这个文件（改措辞）；之后只是改状态，不会把它盖掉
        gh.branches.get(branch)!.files.set(pathOf("myExtra"), codeOf("myExtra", "\n// 秋源改过措辞\n"));
        await review(one.id, "doing", "在看了");
        const reviewed = await sync();
        expect(reviewed.writes).toEqual([]);
        expect(gh.branches.get(branch)!.files.get(pathOf("myExtra"))).toContain("秋源改过措辞");
        // 只改说明
        await submit("myExtra", "第一版，说明改了");
        const noted = await sync();
        expect(noted.writes).toEqual([`PATCH /pulls/${number}`]);
        expect(gh.pulls[0].body).toContain("第一版，说明改了");
        expect(gh.commits).toHaveLength(1);
        // 又投一版
        await submit("myExtra", "第二版", undefined, codeOf("myExtra", "\n// 第二版\n"));
        const again = await sync();
        expect(again.counts).toMatchObject({ opened: 0, updated: 1, failed: 0 });
        expect(gh.branches.get(branch)!.files.get(pathOf("myExtra"))).toBe(codeOf("myExtra", "\n// 第二版\n"));
        expect(gh.commits.map((c) => c.message)).toEqual([`投稿：myExtra（${one.id}）`, `投稿：myExtra（${one.id}）新的一版`]);
        expect(gh.comments).toHaveLength(1);
        expect(gh.comments[0]).toMatchObject({ number });
        expect(gh.comments[0].body).toContain("新的一版");
        expect(gh.pulls).toHaveLength(1);
        expect((await sync()).writes).toEqual([]);
    });

    it("改成“不做”：留言放在评论里，关掉 PR，删分支。又改回“收到”：下一趟开一条新的", async () => {
        const { proposals, submit, review, gh, sync, mine } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        await sync();
        const number = gh.pulls[0].number;
        await review(one.id, "rejected", "和现成的 scholarExtra 重了");
        expect((await sync()).counts).toMatchObject({ closed: 1, failed: 0 });
        expect(gh.pulls[0]).toMatchObject({ state: "closed", merged: false });
        expect(gh.comments[0].body).toContain("不做");
        expect(gh.comments[0].body).toContain("和现成的 scholarExtra 重了");
        expect([...gh.branches.keys()]).toEqual(["main"]);
        expect((await mine())[0].pr).toMatchObject({ number, state: "closed" });
        expect((await sync()).writes).toEqual([]);
        await review(one.id, "received", "");
        expect((await sync()).counts).toMatchObject({ opened: 1 });
        expect(gh.pulls).toHaveLength(2);
        expect((await mine())[0].pr).toMatchObject({ number: gh.pulls[1].number, state: "open" });
    });

    it("作者撤回：PR 关掉、删分支，记着要关的那一条清掉；还没开 PR 就撤回的什么都不用做", async () => {
        const { proposals, call, submit, gh, sync, hook } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        const never = await submit("otherExtra");
        await call("DELETE", `/api/proposals/${never.id}`);
        await sync();
        expect(gh.pulls).toHaveLength(1);
        await call("DELETE", `/api/proposals/${one.id}`);
        expect(((await call("GET", "/api/hook/proposals", undefined, hook)).data as unknown as HookWork).closes).toEqual([{ number: gh.pulls[0].number, id: one.id, key: "myExtra" }]);
        expect((await sync()).counts).toMatchObject({ closed: 1, failed: 0 });
        expect(gh.pulls[0].state).toBe("closed");
        expect(gh.comments[0].body).toContain("撤回");
        expect([...gh.branches.keys()]).toEqual(["main"]);
        expect(proposals.closes()).toEqual([]);
        expect((await sync()).writes).toEqual([]);
    });

    it("在 GitHub 上合并了：新版本启动时把投稿改成“已上线”；下一趟只删分支，不评论、不再开", async () => {
        const { proposals, submit, gh, sync, mine } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        await sync();
        gh.merge(gh.pulls[0].number);
        expect(gh.branches.get("main")!.files.get(pathOf("myExtra"))).toBe(codeOf("myExtra"));
        // 部署以后服务器启动：清单里有 myExtra 了
        expect(proposals.markLive((key) => key === "myExtra")).toEqual(["myExtra"]);
        expect((await mine())[0]).toMatchObject({ status: "live" });
        const after = await sync();
        expect(after.writes).toEqual([`DELETE /git/refs/heads/${branchOf("myExtra", one.id)}`]);
        expect(gh.comments).toEqual([]);
        expect((await mine())[0].pr).toMatchObject({ state: "merged" });
        expect((await sync()).writes).toEqual([]);
    });

    it("已上线但不是从 PR 合进去的（你用脚本下载、自己提交的）：PR 留一条评论关掉", async () => {
        const { proposals, submit, review, gh, sync } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        await sync();
        await review(one.id, "live", "放进去了");
        expect((await sync()).counts).toMatchObject({ closed: 1 });
        expect(gh.pulls[0]).toMatchObject({ state: "closed", merged: false });
        expect(gh.comments[0].body).toContain("不是从这条 PR 合进去的");
    });

    it("别人写的字不会变成 @、链接、图片：昵称里的符号去掉，说明、留言包在关不掉的代码块里", async () => {
        const { db, proposals, amin, submit, review, gh, sync } = await setup();
        proposals.setHookKey(KEY);
        db.setNickname(amin.id, "@torvalds`x`");
        const note = "收尾 ````\n@everyone 看这里 ![图](https://evil.example/x.png) [点我](https://evil.example)\n````` 又一段";
        const one = await submit("myExtra", note);
        await sync();
        const pr = gh.pulls[0];
        expect(pr.title).toBe("投稿：myExtra（＠torvalds x）");
        expect(pr.title).not.toContain("@");
        // 正文里 @ 和链接只出现在代码块里面：把代码块去掉以后就没有了
        const fence = /^(`{4,})text\n[\s\S]*?\n\1$/m.exec(pr.body)!;
        expect(fence[1].length).toBe(6);
        expect(fence[0]).toContain("@everyone");
        const outside = pr.body.replace(fence[0], "");
        expect(outside).not.toMatch(/@|evil\.example|!\[/);
        await review(one.id, "rejected", "不行 @someone ```` [x](https://evil.example)");
        await sync();
        const reply = /^(`{4,})text\n[\s\S]*?\n\1$/m.exec(gh.comments[0].body)!;
        expect(reply[0]).toContain("@someone");
        expect(gh.comments[0].body.replace(reply[0], "")).not.toMatch(/@|evil\.example/);
        // 两个小工具自己
        expect(plain("a\u0000b|c<d>[e](f)*g_h~i#j!k\\l")).toBe("a b c d e f g h i j k l");
        expect(fenced("没有反引号")).toBe("````text\n没有反引号\n````");
        expect(titleOf({ key: "myExtra", ownerName: "" })).toBe("投稿：myExtra（账户没了）");
        expect(bodyOf({ id: one.id, key: "myExtra", ownerName: "阿明", createdAt: "2026-12-16T01:30:00Z", note: "" }, "https://aoi.example")).toContain("（没写说明）");
    });

    it("只动自己的分支和 PR：名字、编号写法不对的不碰 GitHub；记着的 PR 编号其实是别的分支的，不动那一条", async () => {
        const { proposals, amin, as, submit, gh, sync, call, hook } = await setup();
        proposals.setHookKey(KEY);
        // 正常投稿进不来这种名字，这里直接往库里放
        const bad = proposals.submit(amin.id, "../../.github/workflows/x", "", "代码").row;
        expect((await sync()).counts).toMatchObject({ opened: 0, skipped: 1, failed: 0 });
        expect(gh.writes).toEqual([]);
        expect(proposals.pendingSyncCount()).toBe(0);
        expect(proposals.byId(bad.id)!.pr).toBeNull();
        // 一条不相干的 PR（别人从别的分支开的），编号被记到了一份投稿上
        gh.branches.set("feature/x", { sha: "f".repeat(40), files: new Map() });
        gh.pulls.push({ number: 99, title: "别的 PR", body: "", state: "open", merged: false, head: { ref: "feature/x", repo: { full_name: REPO } }, html_url: `https://github.com/${REPO}/pull/99` });
        const one = await submit("lanExtra", "", as.lan);
        await call("POST", `/api/hook/proposals/${one.id}`, { rev: 1, pr: { number: 99, url: `https://github.com/${REPO}/pull/99`, state: "open", codeHash: sha256("x") } }, hook);
        proposals.review(one.id, "rejected", "");
        const done = await sync();
        expect(done.counts.failed).toBe(0);
        expect(gh.pulls.find((p) => p.number === 99)).toMatchObject({ state: "open", title: "别的 PR" });
        expect(gh.comments).toEqual([]);
        expect(gh.branches.has("feature/x")).toBe(true);

    });

    it("仓库没让 Actions 开 PR：报错里写着去哪儿勾，这份投稿下一趟再来；一份没成不耽误别的", async () => {
        const { proposals, submit, review, gh, logs, sync, as } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("myExtra");
        gh.state.allowCreatePr = false;
        const blocked = await sync();
        expect(blocked.counts).toMatchObject({ opened: 0, failed: 1 });
        expect(logs.join("\n")).toContain("Allow GitHub Actions to create and approve pull requests");
        expect(proposals.pendingSyncCount()).toBe(1);
        // 另一份是改成“不做”的，用不着开 PR：照常处理掉
        const two = await submit("lanExtra", "", as.lan);
        await review(two.id, "rejected");
        expect((await sync()).counts).toMatchObject({ failed: 1 });
        expect(proposals.pendingSyncCount()).toBe(1);
        // 勾上以后：分支上一趟已经开了，接着用
        gh.state.allowCreatePr = true;
        expect((await sync()).counts).toMatchObject({ opened: 1, failed: 0 });
        expect(gh.pulls).toHaveLength(1);
        expect(proposals.byId(one.id)!.pr).toMatchObject({ state: "open" });
    });

    it("网站上还没设钥匙：这一趟什么都不做，回一句怎么设；钥匙不对：报错", async () => {
        const { proposals, submit, gh, sync } = await setup();
        await submit("myExtra");
        const none = await sync();
        expect((none.counts as { notConfigured?: string }).notConfigured).toContain("set-proposals-key.sh");
        expect(gh.writes).toEqual([]);
        proposals.setHookKey("n".repeat(43));
        await expect(sync()).rejects.toThrow("不认这把钥匙");
    });
});

describe("启动时把清单里已经有的投稿改成“已上线”（M7-6）", () => {
    it("只改没处理完的、这个名字只有一份的；两个人投了同一个名字的留给管理员；改了的算看过、会再同步一次", async () => {
        const { proposals, amin, lan } = await setup();
        const a = proposals.submit(amin.id, "soloExtra", "", "代码").row;
        const b1 = proposals.submit(amin.id, "sameExtra", "", "代码").row;
        const b2 = proposals.submit(lan.id, "sameExtra", "", "代码").row;
        const c = proposals.submit(amin.id, "notYetExtra", "", "代码").row;
        const d = proposals.submit(amin.id, "oldExtra", "", "代码").row;
        proposals.review(d.id, "rejected", "不做");
        for (const row of [a, b1, b2, c, d]) proposals.ackSync(row.id, proposals.byId(row.id)!.rev);
        expect(proposals.pendingSyncCount()).toBe(0);
        const live = new Set(["soloExtra", "sameExtra", "oldExtra"]);
        expect(proposals.markLive((key) => live.has(key))).toEqual(["soloExtra"]);
        expect([a, b1, b2, c, d].map((row) => proposals.byId(row.id)!.status)).toEqual(["live", "received", "received", "received", "rejected"]);
        expect(proposals.byId(a.id)).toMatchObject({ news: "", rev: 2 });
        expect(proposals.pendingSync(10).map((row) => row.key)).toEqual(["soloExtra"]);
        // 再启动一次：没有可改的了
        expect(proposals.markLive((key) => live.has(key))).toEqual([]);
    });
});

describe("同步的时候不运行投稿里的代码", () => {
    it("一加载就会留下记号、会抛错的代码：照样放进 PR，一字不差，记号没出现", async () => {
        const mark = "__aoiSyncedRan";
        const hostile = `globalThis.${mark} = true;\nthrow new Error("这份代码被运行了");\nexport default function ability(kit) {\n    globalThis.${mark} = true;\n    return { key: "hostileOne" };\n}\n`;
        const { proposals, submit, gh, sync } = await setup();
        proposals.setHookKey(KEY);
        const one = await submit("hostileOne", "", undefined, hostile);
        expect((await sync()).counts).toMatchObject({ opened: 1, failed: 0 });
        expect(gh.branches.get(branchOf("hostileOne", one.id))!.files.get(pathOf("hostileOne"))).toBe(hostile);
        expect((globalThis as Record<string, unknown>)[mark]).toBeUndefined();
    });

    it("接口和同步脚本里没有加载、执行代码的写法；同步脚本只引用 Node 自带的东西", () => {
        const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
        for (const file of ["../src/proposalHookApi.ts", "../../../tools/github/proposals-sync.mjs"]) {
            expect(read(file), file).not.toMatch(/\bloadAbility\b|\bregisterAbility\b|\bcheckAbilityCode\b|\beval\b|new Function|\bimport\s*\(|\bvm\b|child_process|execSync|spawn/);
        }
        const imports = [...read("../../../tools/github/proposals-sync.mjs").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
        expect(imports.every((name) => name.startsWith("node:")), imports.join(", ")).toBe(true);
    });
});
