// 把网站上的能力投稿同步成 GitHub 上的 PR（M7-6 第 2 步）。
// .github/workflows/proposals.yml 每周跑一次，也可以在 Actions 页面手动跑。
//
// 做的事：到网站取“上一次同步以后又改过的投稿”，照网站上的状态动 GitHub 上的 PR，再把同步到哪儿了报回网站。
//   没处理完的投稿（收到、在做）   没有 PR 就开一条：新分支 proposal/<能力名>-<编号>，里面只多一个文件
//                                  packages/community/src/abilities/<能力名>.js
//   作者又投了一版                 往那条分支上加一次提交，换掉那个文件，留一条评论
//   只改了说明                     换掉 PR 的正文
//   不做 / 作者撤回                留一条评论，关掉 PR，删分支
//   已上线、PR 还开着              这份不是从这条 PR 合进去的：留一条评论，关掉，删分支
//   PR 已经合并了                  只删掉分支
// 只有网站到 GitHub 一个方向：在 GitHub 上关 PR、写评论，不会改网站上的状态。
//
// 几条规矩：
//  - 只用 Node 自带的东西（fetch、crypto），不装依赖，不引用仓库里别的代码。
//  - 网站回的东西当成不可信的数据：代码只当文字放进 GitHub 的一个文件里，不拼进命令行，不加载、不运行。
//  - 只动两样：proposal/<能力名>-<编号> 这样的分支；abilities/<能力名>.js 这一个路径。能力名、编号先核对写法。
//  - 动一条已有的 PR 之前，先看它的分支是不是这份投稿的那一个，不是就不动它。
//  - 作者写的东西（说明、昵称、管理员的留言）放进 PR 的正文、评论时都包在代码块里当纯文字：不会 @ 到别人，不会变成链接和图片。
//  - 登记表（abilities/index.ts）不放进 PR：好几条 PR 同时开着时都改它会互相冲突。它在部署时重新生成（tools/deploy/deploy.sh）。
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

/** 能力的名字、投稿的编号的写法（和 packages/community 的 load.ts、apps/backend 的 proposalStore.ts 里是同一条规矩） */
const KEY = /^[a-z][A-Za-z0-9]{1,39}$/;
const ID = /^a-[a-z0-9]{10}$/;
/** 一份能力文件最大多少字节（和网站上传的上限一样） */
const CODE_MAX = 64 * 1024;

export const branchOf = (key, id) => `proposal/${key}-${id}`;
export const pathOf = (key) => `packages/community/src/abilities/${key}.js`;
export const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");

/** 别人写的字要放进标题、表格里时：去掉控制字符和在 Markdown、@ 提醒里有意思的符号，太长的截掉 */
export function plain(text, max = 40) {
    const clean = String(text)
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
        .replace(/@/g, "＠")
        .replace(/[`|<>[\](){}*_~#!\\]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

/** 把别人写的一段字包成代码块：围栏比里面最长的一串反引号还长，里面的字关不掉它 */
export function fenced(text) {
    const body = String(text).replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, " ");
    const longest = Math.max(0, ...(body.match(/`+/g) ?? []).map((run) => run.length));
    const fence = "`".repeat(Math.max(4, longest + 1));
    return `${fence}text\n${body}\n${fence}`;
}

/** PR 的标题 */
export const titleOf = (p) => `投稿：${p.key}（${plain(p.ownerName) || "账户没了"}）`;

/** PR 的正文 */
export function bodyOf(p, siteUrl) {
    return [
        "这是网站上的一份能力投稿，工作流自动开的 PR。",
        "",
        "| | |",
        "|---|---|",
        `| 投稿编号 | \`${p.id}\` |`,
        `| 能力名 | \`${p.key}\` |`,
        `| 作者 | ${plain(p.ownerName) || "（账户没了）"} |`,
        `| 投稿时间 | ${plain(p.createdAt, 30)} |`,
        "",
        "作者写的说明（原样，只当文字看）：",
        "",
        fenced(p.note === "" ? "（没写说明）" : p.note),
        "",
        "合并之前：",
        "",
        "1. 在 Files changed 里把代码看一遍。它还没人看过。",
        "2. 看完以后点下面的 “Approve workflows to run”，测试才会跑。",
        "3. 测试过了再合并。合并以后和平时一样：CI → 批准 → 部署。部署好了，网站上这份投稿会自己变成“已上线”。",
        "",
        "登记表（`abilities/index.ts`）不在这条 PR 里，部署时会重新生成。",
        "",
        `提案箱：${siteUrl}/#/admin/proposals`,
    ].join("\n");
}

class SyncError extends Error {}

/**
 * 同步一趟。返回 { opened, updated, closed, skipped, failed }：各有几份。
 *  siteUrl   网站的网址（https://aoi.ayuana.top）
 *  hookKey   取投稿的钥匙（仓库 Secrets 里的 PROPOSALS_KEY）
 *  repo      owner/name
 *  token     GitHub 的令牌（工作流自带的 GITHUB_TOKEN）
 *  fetch、log 测试时换成假的
 */
export async function syncProposals({ siteUrl, hookKey, repo, token, apiUrl = "https://api.github.com", fetch = globalThis.fetch, log = console.log, maxRounds = 10 }) {
    const site = siteUrl.replace(/\/+$/, "");
    const counts = { opened: 0, updated: 0, closed: 0, skipped: 0, failed: 0 };

    async function call(url, method, headers, body) {
        let res;
        try {
            res = await fetch(url, {
                method, headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(30_000),
            });
        } catch (e) {
            throw new SyncError(`连不上 ${new URL(url).host}：${e instanceof Error ? e.message : String(e)}`);
        }
        const data = await res.json().catch(() => null);
        return { status: res.status, data };
    }
    const siteCall = (method, path, body) => call(site + path, method, { "X-Aoi-Hook-Key": hookKey }, body);
    /** GitHub 的接口。ok 里没列的状态码当成出错 */
    async function gh(method, path, body, ok = [200, 201]) {
        const res = await call(`${apiUrl}/repos/${repo}${path}`, method, {
            Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "aoi-proposals-sync",
        }, body);
        if (!ok.includes(res.status)) {
            const message = typeof res.data?.message === "string" ? res.data.message.slice(0, 300) : "";
            throw new SyncError(`GitHub 回了 ${res.status}（${method} ${path.split("?")[0]}）：${message}`);
        }
        return res;
    }

    let base = null;
    /** 仓库的默认分支（main） */
    const baseBranch = async () => (base ??= (await gh("GET", "")).data.default_branch);
    const refPath = (branch) => branch.split("/").map(encodeURIComponent).join("/");
    const filePath = (key) => pathOf(key).split("/").map(encodeURIComponent).join("/");

    /** 这条 PR 是不是这份投稿的：分支名对、是这个仓库自己的分支。返回 PR；不是、没有这条 PR 返回 null */
    async function ownPr(number, branch) {
        const res = await gh("GET", `/pulls/${number}`, undefined, [200, 404]);
        if (res.status === 404) return null;
        const pr = res.data;
        if (pr?.head?.ref !== branch || pr?.head?.repo?.full_name !== repo) {
            log(`  PR #${number} 的分支不是 ${branch}，不动它`);
            return null;
        }
        return pr;
    }
    const stateOf = (pr) => (pr.merged === true ? "merged" : pr.state === "closed" ? "closed" : "open");

    /** 分支没有就从默认分支开一个 */
    async function ensureBranch(branch) {
        const head = (await gh("GET", `/git/ref/heads/${refPath(await baseBranch())}`)).data.object.sha;
        // 422：这个分支已经在了（上一趟开到一半）
        await gh("POST", "/git/refs", { ref: `refs/heads/${branch}`, sha: head }, [201, 422]);
    }
    /** 把代码放进分支上的那个文件。内容没变就不提交。返回提交了没有 */
    async function putFile(branch, key, code, message) {
        const at = `/contents/${filePath(key)}`;
        const now = await gh("GET", `${at}?ref=${encodeURIComponent(branch)}`, undefined, [200, 404]);
        const content = Buffer.from(code, "utf8").toString("base64");
        if (now.status === 200 && typeof now.data?.content === "string" && now.data.content.replace(/\s/g, "") === content) return false;
        await gh("PUT", at, { message, content, branch, ...(now.status === 200 ? { sha: now.data.sha } : {}) });
        return true;
    }
    async function deleteBranch(branch) {
        // 404、422：已经没有这个分支了
        await gh("DELETE", `/git/refs/heads/${refPath(branch)}`, undefined, [204, 404, 422]);
    }
    const comment = (number, text) => gh("POST", `/issues/${number}/comments`, { body: text });
    async function closePr(number, branch, text) {
        await comment(number, text);
        await gh("PATCH", `/pulls/${number}`, { state: "closed" });
        await deleteBranch(branch);
    }
    /** 这个分支上开着的 PR；没有就开一条 */
    async function openPr(p, branch) {
        const owner = repo.split("/")[0];
        const found = (await gh("GET", `/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`)).data;
        if (Array.isArray(found) && found.length > 0) return found[0];
        const made = await gh("POST", "/pulls", { title: titleOf(p), head: branch, base: await baseBranch(), body: bodyOf(p, site) }, [201, 403, 422]);
        if (made.status !== 201) {
            const message = typeof made.data?.message === "string" ? made.data.message.slice(0, 300) : "";
            const hint = /not permitted to create/i.test(message)
                ? "。到仓库 Settings → Actions → General → Workflow permissions，勾上 “Allow GitHub Actions to create and approve pull requests”"
                : "";
            throw new SyncError(`PR 没开成（${made.status}）：${message}${hint}`);
        }
        return made.data;
    }
    const ack = async (p, pr) => {
        const res = await siteCall("POST", `/api/hook/proposals/${p.id}`, { rev: p.rev, ...(pr === undefined ? {} : { pr }) });
        // 404：同步的时候这份投稿被撤回了，不用管
        if (res.status !== 200 && res.status !== 404) throw new SyncError(`报给网站没成（${res.status}）：${res.data?.error ?? ""}`);
    };

    async function handle(p) {
        if (typeof p?.id !== "string" || !ID.test(p.id) || typeof p.key !== "string" || !KEY.test(p.key) || typeof p.code !== "string"
            || !Number.isInteger(p.rev) || typeof p.status !== "string") {
            log("  有一份投稿的编号或者能力名的写法不对，跳过");
            counts.skipped++;
            if (typeof p?.id === "string" && ID.test(p.id) && Number.isInteger(p.rev)) await ack(p);
            return;
        }
        const branch = branchOf(p.key, p.id);
        const open = p.status === "received" || p.status === "doing";
        const known = p.pr !== null && typeof p.pr === "object" && Number.isInteger(p.pr.number) ? p.pr : null;
        const pr = known === null ? null : await ownPr(known.number, branch);
        const state = pr === null ? null : stateOf(pr);
        const report = (s, codeHash) => ({ number: pr.number, url: pr.html_url, state: s, codeHash });

        if (open && state !== "open" && state !== "merged") {
            // 没有 PR，或者原来那条关掉了：开一条
            if (p.code.trim() === "" || Buffer.byteLength(p.code, "utf8") > CODE_MAX) {
                log(`  ${p.key}（${p.id}）：代码是空的或者太大，跳过`);
                counts.skipped++;
                return ack(p);
            }
            await ensureBranch(branch);
            await putFile(branch, p.key, p.code, `投稿：${p.key}（${p.id}）`);
            const made = await openPr(p, branch);
            log(`  ${p.key}（${p.id}）：开了 PR #${made.number}`);
            counts.opened++;
            return ack(p, { number: made.number, url: made.html_url, state: "open", codeHash: sha256(p.code) });
        }
        if (open && state === "open") {
            const hash = sha256(p.code);
            let changed = false;
            // 只有网站上的代码换了才往分支上提交：你在分支上直接改过这个文件的话，别的改动（状态、留言）不会把它盖掉
            if (hash !== known.codeHash && await putFile(branch, p.key, p.code, `投稿：${p.key}（${p.id}）新的一版`)) {
                await comment(pr.number, "作者在网站上投了新的一版，这个文件换成了新的内容。在这条分支上直接改过它的话，改动被盖掉了，从提交记录里能找回来。请重新看一遍。");
                changed = true;
            }
            const title = titleOf(p);
            const body = bodyOf(p, site);
            if (pr.title !== title || pr.body !== body) {
                await gh("PATCH", `/pulls/${pr.number}`, { title, body });
                changed = true;
            }
            if (changed) {
                log(`  ${p.key}（${p.id}）：PR #${pr.number} 更新了`);
                counts.updated++;
            }
            return ack(p, report("open", hash));
        }
        if (state === "merged") {
            // 合并了：分支用不着了。状态由服务器自己改（新版本启动时清单里有这项能力了，就改成“已上线”）
            await deleteBranch(branch);
            return ack(p, report("merged", known.codeHash));
        }
        if (state === "open") {
            // 网站上不是“没处理完”了，PR 还开着
            const why = p.status === "rejected"
                ? ["网站上这份投稿改成了“不做”，这条 PR 关掉了。", ...(p.reply === "" ? [] : ["", "管理员的留言：", "", fenced(p.reply)])].join("\n")
                : "网站上这份投稿已经是“已上线”了，不是从这条 PR 合进去的。这条 PR 用不着了，关掉。";
            await closePr(pr.number, branch, why);
            log(`  ${p.key}（${p.id}）：PR #${pr.number} 关掉了`);
            counts.closed++;
            return ack(p, report("closed", known.codeHash));
        }
        // 用不着 PR（不做、已上线），也没有开着的 PR
        return ack(p, pr === null ? undefined : report(state, known.codeHash));
    }

    async function handleClose(c) {
        if (!Number.isInteger(c?.number) || c.number < 1) return;
        if (typeof c.id === "string" && ID.test(c.id) && typeof c.key === "string" && KEY.test(c.key)) {
            const branch = branchOf(c.key, c.id);
            const pr = await ownPr(c.number, branch);
            if (pr !== null && stateOf(pr) === "open") {
                await closePr(pr.number, branch, "作者在网站上撤回了这份投稿，这条 PR 关掉了。");
                log(`  ${c.key}（${c.id}）：作者撤回了，PR #${pr.number} 关掉了`);
                counts.closed++;
            }
        }
        const res = await siteCall("POST", `/api/hook/closes/${c.number}`);
        if (res.status !== 200) throw new SyncError(`报给网站没成（${res.status}）`);
    }

    const tried = new Set();
    for (let round = 0; round < maxRounds; round++) {
        const work = await siteCall("GET", "/api/hook/proposals");
        if (work.status === 503) return { ...counts, notConfigured: "网站上还没设钥匙：在自己电脑上跑一次 ./tools/deploy/set-proposals-key.sh" };
        if (work.status === 401) throw new SyncError("网站不认这把钥匙：仓库 Secrets 里的 PROPOSALS_KEY 和网站上设的不是同一把，重新跑 ./tools/deploy/set-proposals-key.sh 再贴一次");
        if (work.status !== 200 || !Array.isArray(work.data?.proposals)) throw new SyncError(`网站回的不对（${work.status}）`);
        for (const c of Array.isArray(work.data.closes) ? work.data.closes : []) {
            const mark = `close:${c?.number}`;
            if (tried.has(mark)) continue;
            tried.add(mark);
            try {
                await handleClose(c);
            } catch (e) {
                counts.failed++;
                log(`  关 PR #${c?.number} 没成：${e instanceof Error ? e.message : String(e)}`);
            }
        }
        let fresh = 0;
        for (const p of work.data.proposals) {
            const mark = `${p?.id}:${p?.rev}`;
            if (tried.has(mark)) continue;
            tried.add(mark);
            fresh++;
            try {
                await handle(p);
            } catch (e) {
                counts.failed++;
                log(`  ${KEY.test(String(p?.key)) ? p.key : "（名字不对）"}（${ID.test(String(p?.id)) ? p.id : "编号不对"}）没同步成：${e instanceof Error ? e.message : String(e)}`);
            }
        }
        // 没给完的再取一趟；这一趟一份新的都没有（剩下的都是刚才没成的）就停
        if (work.data.more !== true || fresh === 0) break;
    }
    return counts;
}

// 直接运行（工作流里）：从环境变量拿网址、钥匙、仓库、令牌
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { SITE_URL, PROPOSALS_KEY, GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_API_URL } = process.env;
    if (!PROPOSALS_KEY) {
        console.log("::warning::仓库 Secrets 里还没有 PROPOSALS_KEY，这一趟什么都没做。怎么配见 docs/改动说明-M7-6-2");
    } else if (!SITE_URL || !GITHUB_TOKEN || !GITHUB_REPOSITORY) {
        console.log("::error::缺环境变量 SITE_URL、GITHUB_TOKEN 或者 GITHUB_REPOSITORY");
        process.exitCode = 1;
    } else {
        try {
            const result = await syncProposals({ siteUrl: SITE_URL, hookKey: PROPOSALS_KEY, repo: GITHUB_REPOSITORY, token: GITHUB_TOKEN, ...(GITHUB_API_URL ? { apiUrl: GITHUB_API_URL } : {}) });
            if (result.notConfigured) console.log(`::warning::${result.notConfigured}`);
            else console.log(`同步完了：开了 ${result.opened} 条 PR，更新 ${result.updated} 条，关掉 ${result.closed} 条，跳过 ${result.skipped} 份，没成 ${result.failed} 份`);
            if (result.failed > 0) process.exitCode = 1;
        } catch (e) {
            console.log(`::error::${e instanceof Error ? e.message : String(e)}`);
            process.exitCode = 1;
        }
    }
}
