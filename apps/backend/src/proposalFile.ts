// 把一份投稿存成仓库里的能力文件（M7-6 第 1 步，tools/deploy/proposals.sh pull 用）。
//
// 一份投稿从服务器到你电脑上走两段：
//   服务器上：scripts/proposal.ts get 编号   → 打出一行 PROPOSAL_LINE + JSON（encodeProposal）
//   你电脑上：scripts/proposalSave.ts        → 读这一行（decodeProposal），写成文件（saveProposalFile）
//
// 这个文件两头都用，所以什么都不引用：不碰存档，也不引用 @aoi/community
// （引用它会把仓库里已有的能力文件都加载一遍，里面可能有上一次下载下来、还没人看过的）。
// 代码从头到尾只当文字：不加载、不运行。
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/** 那一行的开头：服务器上的脚本万一还打了别的字，靠它把这一行找出来 */
export const PROPOSAL_LINE = "AOI-PROPOSAL ";

/** 一份能力文件最大多少字节（和 @aoi/community 的 ABILITY_SOURCE_MAX 一样；这里不引用它，原因见上面） */
export const PROPOSAL_FILE_MAX = 64 * 1024;

/** 能力的名字也是文件名：小写字母开头，只用字母和数字，2~40 个字符（和 @aoi/community 的 load.ts、gen-index.mjs 里是同一条规矩） */
const KEY = /^[a-z][A-Za-z0-9]{1,39}$/;

/** 从服务器带过来的一份投稿 */
export interface ProposalPayload {
    id: string;
    /** 能力的名字，也是文件名 */
    key: string;
    /** 作者现在的昵称 */
    ownerName: string;
    /** 作者写的说明 */
    note: string;
    status: string;
    /** 最后一次变动，UTC */
    updatedAt: string;
    code: string;
    /** 服务器上对这段文字查出来的问题（不运行代码）：出现了能力文件用不着的字样、名字对不上。只帮看代码的人找该先看的地方 */
    problems: string[];
}

/**
 * 要打在终端上的字：换行、控制字符换成空格（昵称、说明是别人写的，不让它带着终端的控制码打出来），太长的截掉
 */
export function printable(text: string, max = 200): string {
    const clean = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim();
    return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

export function encodeProposal(payload: ProposalPayload): string {
    return PROPOSAL_LINE + JSON.stringify(payload);
}

/** 从服务器打出来的字里找出那一行、读成一份投稿。读不出来返回一句为什么 */
export function decodeProposal(text: string): ProposalPayload | string {
    const line = text.split(/\r?\n/).find((l) => l.startsWith(PROPOSAL_LINE));
    if (line === undefined) return "服务器回的东西里没有投稿";
    let data: unknown;
    try {
        data = JSON.parse(line.slice(PROPOSAL_LINE.length));
    } catch {
        return "服务器回的投稿读不出来（不是 JSON）";
    }
    if (typeof data !== "object" || data === null) return "服务器回的投稿形状不对";
    const d = data as Record<string, unknown>;
    for (const field of ["id", "key", "ownerName", "note", "status", "updatedAt", "code"]) {
        if (typeof d[field] !== "string") return `服务器回的投稿形状不对：缺 ${field}`;
    }
    const problems = Array.isArray(d.problems) ? d.problems.filter((p): p is string => typeof p === "string") : [];
    return {
        id: d.id as string, key: d.key as string, ownerName: d.ownerName as string, note: d.note as string, status: d.status as string,
        updatedAt: d.updatedAt as string, code: d.code as string, problems,
    };
}

/**
 * 存的结果：
 *   written  写了一个新文件
 *   replaced 同名的文件原来就在、内容不一样，盖掉了（force）
 *   same     同名的文件原来就在、内容一模一样，没动
 *   exists   同名的文件原来就在、内容不一样，没动（没有 force）
 *   refused  不写：名字不合规矩、代码是空的或者太大、目录不在
 */
export type SaveOutcome =
    | { outcome: "written" | "replaced" | "same" | "exists"; file: string }
    | { outcome: "refused"; why: string };

/**
 * 把这份投稿的代码写成 dir 里的 <能力名>.js。只写文字，不加载、不运行。
 * dir 是仓库的 packages/community/src/abilities；文件只会落在这一个目录里（名字里不可能有斜杠、点）
 */
export function saveProposalFile(payload: Pick<ProposalPayload, "key" | "code">, dir: string, opts: { force?: boolean } = {}): SaveOutcome {
    const { key, code } = payload;
    if (!KEY.test(key)) return { outcome: "refused", why: `能力的名字“${printable(key, 60)}”不合规矩（小写字母开头，只用字母和数字，2~40 个字符），不能当文件名` };
    if (code.trim() === "") return { outcome: "refused", why: "代码是空的" };
    if (Buffer.byteLength(code, "utf8") > PROPOSAL_FILE_MAX) return { outcome: "refused", why: `代码太大了，最多 ${PROPOSAL_FILE_MAX / 1024} KB` };
    const home = resolve(dir);
    if (!existsSync(home) || !statSync(home).isDirectory()) return { outcome: "refused", why: `找不到放能力文件的目录：${home}` };
    const file = join(home, `${key}.js`);
    // 上面的规矩已经保证了名字里没有斜杠和点，这里再核一遍文件确实落在这个目录里
    if (dirname(resolve(file)) !== home) return { outcome: "refused", why: "文件落不到放能力文件的目录里" };
    if (existsSync(file)) {
        if (readFileSync(file, "utf8") === code) return { outcome: "same", file };
        if (opts.force !== true) return { outcome: "exists", file };
        writeFileSync(file, code);
        return { outcome: "replaced", file };
    }
    writeFileSync(file, code);
    return { outcome: "written", file };
}
