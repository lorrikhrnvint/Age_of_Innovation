// 投稿（提案箱）的命令行（M7-6 第 1 步）：scripts/proposal.ts 调的就是这里。
// 平时在服务器上跑，由你 Mac 上的 tools/deploy/proposals.sh 走 SSH 调；本地开发时读的是本地的开发库。
//
//   list           列出没处理完的投稿（收到、在做）
//   list --all     连处理完的一起列
//   ids            没处理完的投稿的编号，一行一个（proposals.sh pull --all 用）
//   get 编号       一份投稿，带代码：打出一行给 proposals.sh 接着处理（proposalFile.ts 的 encodeProposal），不是给人看的
//   doing 编号     下载了、要开始看了：还停在“收到”的改成“在做”（留言不变）；别的状态不动
//   set-key        设 GitHub Actions 来取投稿用的钥匙：从标准输入读一行（scripts/proposal.ts 读了交给 setProposalsKey）。只存哈希
//
// 代码只当文字：get 把它原样带出去，另外对这段文字做两件不用运行的检查（有没有能力文件用不着的字样、名字对不对得上），
// 结果一起带出去，帮看代码的人找该先看的地方。这里没有加载、执行投稿代码的地方。
import { abilityKeyOf, sourceProblems } from "@aoi/community";
import type { AccountStore } from "./accounts/accountStore.js";
import { encodeProposal, printable, type ProposalPayload } from "./proposalFile.js";
import { isOpenStatus, type ProposalRow, type ProposalStatus, type ProposalStore } from "./proposalStore.js";

export const PROPOSAL_CLI_USAGE = "用法：proposal list [--all] | ids | get 编号 | doing 编号 | set-key（钥匙从标准输入读）";

/** 钥匙的写法：tools/deploy/set-proposals-key.sh 生成的是 43 个字符（32 个随机字节写成 base64url） */
const HOOK_KEY = /^[A-Za-z0-9_-]{32,128}$/;

/** 设工作流的钥匙（只存哈希）。写法不对返回一句为什么，设好了返回 null */
export function setProposalsKey(proposals: ProposalStore, key: string): string | null {
    if (!HOOK_KEY.test(key)) return "钥匙的写法不对：要 32~128 个字符，只有字母、数字、- 和 _";
    proposals.setHookKey(key);
    return null;
}

/** 状态在网页上叫什么（和前端 pages/workshop/proposals.ts 的 STATUS_LABEL 一样） */
const STATUS_LABEL: Record<ProposalStatus, string> = { received: "收到", doing: "在做", live: "已上线", rejected: "不做" };
const NEWS_LABEL = { "": "", new: "  [新]", version: "  [新的一版]" } as const;

/** 投稿的编号：a- 加 10 位（proposalStore.ts 的 newProposalId） */
const ID = /^a-[a-z0-9]{10}$/;

export interface ProposalCliDeps {
    proposals: ProposalStore;
    accounts: AccountStore;
    /** 打一行字（平时是 console.log） */
    print: (line: string) => void;
    /** 打一行出错的话（平时是 console.error） */
    warn: (line: string) => void;
}

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

/** 跑一条命令，返回退出码（0 是成功） */
export function proposalCommand(args: string[], deps: ProposalCliDeps): number {
    const { proposals, accounts, print, warn } = deps;
    const [command, ...rest] = args;
    const nameOf = (row: ProposalRow) => accounts.byId(row.owner)?.nickname ?? "";

    if (command === "list") {
        if (rest.some((a) => a !== "--all")) return usage(warn);
        const all = rest.includes("--all");
        const rows = proposals.listAll().filter((row) => all || isOpenStatus(row.status));
        if (rows.length === 0) print(all ? "还没有投稿" : "没有还没处理完的投稿");
        for (const row of rows) {
            print(`${row.id}  ${row.key}  ${printable(nameOf(row), 40) || "（账户没了）"}  ${STATUS_LABEL[row.status]}  ${row.updatedAt} UTC  ${kb(row.bytes)}${row.pr === null ? "" : `  PR #${row.pr.number}`}${NEWS_LABEL[row.news]}`);
            if (row.note !== "") print(`    说明：${printable(row.note, 120)}`);
            if (row.reply !== "") print(`    留言：${printable(row.reply, 120)}`);
        }
        if (rows.length > 0) print(`一共 ${rows.length} 份`);
        return 0;
    }

    if (command === "ids") {
        if (rest.length > 0) return usage(warn);
        for (const row of proposals.listAll()) if (isOpenStatus(row.status)) print(row.id);
        return 0;
    }

    if (command !== "get" && command !== "doing") return usage(warn);
    const id = rest[0];
    if (rest.length !== 1 || !ID.test(id)) return usage(warn);
    const row = proposals.byId(id);
    if (row === null) {
        warn(`没有编号是 ${id} 的投稿。用 list 看看编号是不是写错了`);
        return 1;
    }

    if (command === "get") {
        const code = proposals.codeOf(id) ?? "";
        const found = abilityKeyOf(code);
        const payload: ProposalPayload = {
            id: row.id, key: row.key, ownerName: nameOf(row), note: row.note, status: row.status, updatedAt: row.updatedAt, code,
            problems: [
                ...(found === row.key ? [] : [`代码里写的名字（${found === null ? "没找到" : `“${found}”`}）和投稿记的名字“${row.key}”对不上`]),
                ...sourceProblems(code),
            ],
        };
        print(encodeProposal(payload));
        return 0;
    }

    // doing
    if (row.status === "received") {
        proposals.review(id, "doing", row.reply);
        print(`${row.key}（${id}）的状态改成“在做”了`);
    } else {
        print(`${row.key}（${id}）的状态是“${STATUS_LABEL[row.status]}”，没动`);
    }
    return 0;
}

function usage(warn: (line: string) => void): number {
    warn(PROPOSAL_CLI_USAGE);
    return 1;
}
