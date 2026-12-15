// 把投稿下载到仓库里（M7-6 第 1 步）：服务器上的命令行（src/proposalCli.ts）和你电脑上写文件的那一段（src/proposalFile.ts）。
// tools/deploy/proposals.sh 把这两段串起来；这里不经过 SSH，直接把前一段打出来的字交给后一段。
import { describe, it, expect, afterEach } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";
import { hashPassword } from "../src/accounts/passwords.js";
import { ProposalStore } from "../src/proposalStore.js";
import { PROPOSAL_CLI_USAGE, proposalCommand } from "../src/proposalCli.js";
import { PROPOSAL_FILE_MAX, PROPOSAL_LINE, decodeProposal, encodeProposal, printable, saveProposalFile, type ProposalPayload } from "../src/proposalFile.js";

const SOURCE = readFileSync(new URL("../../../packages/community/src/abilities/scholarExtra.js", import.meta.url), "utf8");
const codeOf = (key: string) => SOURCE.replace('key: "scholarExtra"', `key: "${key}"`);

const dirs: string[] = [];
afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
/** 一个临时目录，当成仓库的 abilities 目录 */
function abilitiesDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "aoi-pull-"));
    dirs.push(dir);
    return dir;
}

async function setup() {
    const games = new GameStore(":memory:");
    const accounts = new AccountStore(games);
    const proposals = new ProposalStore(games);
    const amin = accounts.create("amin@x.com", "阿明", await hashPassword("password1"));
    const out: string[] = [];
    const err: string[] = [];
    /** 跑一条命令：返回退出码，打出来的字在 out、err 里（每次先清空） */
    const run = (...args: string[]) => {
        out.length = 0;
        err.length = 0;
        return proposalCommand(args, { proposals, accounts, print: (line) => out.push(line), warn: (line) => err.push(line) });
    };
    return { accounts, proposals, amin, out, err, run };
}

describe("投稿的命令行（服务器上跑的那一段）", () => {
    it("list：只列没处理完的，带编号、名字、作者、状态、说明；--all 连处理完的一起列；一份都没有时说一声", async () => {
        const { proposals, amin, out, run } = await setup();
        expect(run("list")).toBe(0);
        expect(out).toEqual(["没有还没处理完的投稿"]);
        expect(run("list", "--all")).toBe(0);
        expect(out).toEqual(["还没有投稿"]);
        const a = proposals.submit(amin.id, "myExtra", "给元素法师用的", codeOf("myExtra")).row;
        const b = proposals.submit(amin.id, "oldExtra", "", codeOf("oldExtra")).row;
        proposals.review(b.id, "live", "放进去了");
        expect(run("list")).toBe(0);
        expect(out).toHaveLength(3);
        expect(out[0]).toMatch(new RegExp(`^${a.id}  myExtra  阿明  收到  .* UTC  \\d+\\.\\d KB  \\[新\\]$`));
        expect(out[1]).toBe("    说明：给元素法师用的");
        expect(out[2]).toBe("一共 1 份");
        expect(run("list", "--all")).toBe(0);
        expect(out.join("\n")).toContain(`${b.id}  oldExtra  阿明  已上线`);
        expect(out.join("\n")).toContain("    留言：放进去了");
        expect(out.at(-1)).toBe("一共 2 份");
    });

    it("list：昵称、说明里的换行和终端控制码不原样打出来", async () => {
        const { accounts, proposals, amin, out, run } = await setup();
        accounts.setNickname(amin.id, "阿\u001b[31m明");
        proposals.submit(amin.id, "myExtra", "第一行\n第二行\u001b]0;改标题\u0007", codeOf("myExtra"));
        expect(run("list")).toBe(0);
        // 打出来的字里一个控制字符都没有（换行是各行之间自己加的，不算）
        expect(out.join("\n")).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/);
        expect(out[1]).toBe("    说明：第一行 第二行 ]0;改标题");
    });

    it("ids：没处理完的编号，一行一个", async () => {
        const { proposals, amin, out, run } = await setup();
        const a = proposals.submit(amin.id, "myExtra", "", codeOf("myExtra")).row;
        const b = proposals.submit(amin.id, "oldExtra", "", codeOf("oldExtra")).row;
        const c = proposals.submit(amin.id, "midExtra", "", codeOf("midExtra")).row;
        proposals.review(b.id, "rejected", "");
        proposals.review(c.id, "doing", "");
        expect(run("ids")).toBe(0);
        expect([...out].sort()).toEqual([a.id, c.id].sort());
    });

    it("get：打出一行，读回来代码一字不差，带作者现在的昵称；文字里查到的问题一起带着", async () => {
        const { proposals, amin, out, run } = await setup();
        const clean = proposals.submit(amin.id, "myExtra", "说明", codeOf("myExtra")).row;
        expect(run("get", clean.id)).toBe(0);
        expect(out).toHaveLength(1);
        expect(out[0].startsWith(PROPOSAL_LINE)).toBe(true);
        expect(decodeProposal(out[0])).toEqual({
            id: clean.id, key: "myExtra", ownerName: "阿明", note: "说明", status: "received", updatedAt: clean.updatedAt, code: codeOf("myExtra"), problems: [],
        });
        // 有网页上传时不让出现的字样的：照样带出去（代码是文字），问题列出来
        const odd = `${codeOf("oddExtra")}\nfetch("https://example.com");\n`;
        const row = proposals.submit(amin.id, "oddExtra", "", odd).row;
        expect(run("get", row.id)).toBe(0);
        const payload = decodeProposal(out[0]) as ProposalPayload;
        expect(payload.code).toBe(odd);
        expect(payload.problems.join("\n")).toContain("fetch");
        // 记的名字和代码里写的对不上（正常投稿不会这样，名字是服务器从代码里找的）
        const wrong = proposals.submit(amin.id, "otherName", "", codeOf("realName")).row;
        expect(run("get", wrong.id)).toBe(0);
        expect((decodeProposal(out[0]) as ProposalPayload).problems[0]).toContain("对不上");
    });

    it("doing：还停在“收到”的改成“在做”，留言不变，算看过了；别的状态不动", async () => {
        const { proposals, amin, out, run } = await setup();
        const a = proposals.submit(amin.id, "myExtra", "", codeOf("myExtra")).row;
        expect(proposals.unseenCount()).toBe(1);
        expect(run("doing", a.id)).toBe(0);
        expect(out[0]).toContain("改成“在做”了");
        expect(proposals.byId(a.id)).toMatchObject({ status: "doing", reply: "", news: "" });
        expect(proposals.unseenCount()).toBe(0);
        proposals.review(a.id, "doing", "在看了");
        expect(run("doing", a.id)).toBe(0);
        expect(out[0]).toContain("没动");
        expect(proposals.byId(a.id)).toMatchObject({ status: "doing", reply: "在看了" });
        proposals.review(a.id, "live", "上线了");
        expect(run("doing", a.id)).toBe(0);
        expect(proposals.byId(a.id)).toMatchObject({ status: "live", reply: "上线了" });
    });

    it("写错的：没有的命令、多出来的字、编号写法不对的回用法；编号没有的说没有", async () => {
        const { err, run } = await setup();
        for (const args of [[], ["pull"], ["list", "--force"], ["ids", "x"], ["get"], ["get", "a-1"], ["get", "a-xxxxxxxxxx; rm -rf /"], ["doing", "a-xxxxxxxxxx", "more"]]) {
            expect(run(...args), args.join(" ")).toBe(1);
            expect(err, args.join(" ")).toEqual([PROPOSAL_CLI_USAGE]);
        }
        expect(run("get", "a-nobody0000")).toBe(1);
        expect(err[0]).toContain("没有编号是 a-nobody0000 的投稿");
    });
});

describe("把投稿写成能力文件（你电脑上跑的那一段）", () => {
    const payload = (key: string, code = codeOf(key)): ProposalPayload => ({
        id: "a-xxxxxxxxxx", key, ownerName: "阿明", note: "", status: "received", updatedAt: "2026-12-16 01:30:00", code, problems: [],
    });

    it("新的写一个文件：名字是 <能力名>.js，内容一字不差；再来一次说已经是这一版", () => {
        const dir = abilitiesDir();
        const saved = saveProposalFile(payload("myExtra"), dir);
        expect(saved).toEqual({ outcome: "written", file: join(dir, "myExtra.js") });
        expect(readFileSync(join(dir, "myExtra.js"), "utf8")).toBe(codeOf("myExtra"));
        expect(saveProposalFile(payload("myExtra"), dir)).toEqual({ outcome: "same", file: join(dir, "myExtra.js") });
        expect(readdirSync(dir)).toEqual(["myExtra.js"]);
    });

    it("同名的文件已经在了、内容不一样：不动它；加 force 才盖掉", () => {
        const dir = abilitiesDir();
        writeFileSync(join(dir, "myExtra.js"), "// 你自己改过的\n");
        expect(saveProposalFile(payload("myExtra"), dir)).toEqual({ outcome: "exists", file: join(dir, "myExtra.js") });
        expect(readFileSync(join(dir, "myExtra.js"), "utf8")).toBe("// 你自己改过的\n");
        expect(saveProposalFile(payload("myExtra"), dir, { force: true })).toEqual({ outcome: "replaced", file: join(dir, "myExtra.js") });
        expect(readFileSync(join(dir, "myExtra.js"), "utf8")).toBe(codeOf("myExtra"));
    });

    it("不写的：名字不合规矩（带路径的、大写开头的、太短太长的）、代码是空的、太大、目录不在。目录里外都没有多出文件", () => {
        const dir = abilitiesDir();
        const inner = join(dir, "abilities");
        writeFileSync(join(dir, "keep.txt"), "原来就在");
        mkdirSync(inner);
        for (const key of ["../evil", "..", "a/b", "a\\b", "evil.js", "Abc", "a", "a".repeat(41), "my-extra", "", "我的能力", "index\u0000"]) {
            const saved = saveProposalFile(payload(key, codeOf("myExtra")), inner);
            expect(saved.outcome, JSON.stringify(key)).toBe("refused");
        }
        expect(saveProposalFile(payload("myExtra", "   \n"), inner)).toMatchObject({ outcome: "refused", why: "代码是空的" });
        expect(saveProposalFile(payload("myExtra", "x".repeat(PROPOSAL_FILE_MAX + 1)), inner).outcome).toBe("refused");
        expect(saveProposalFile(payload("myExtra"), join(dir, "nowhere")).outcome).toBe("refused");
        expect(readdirSync(inner)).toEqual([]);
        expect(readdirSync(dir).sort()).toEqual(["abilities", "keep.txt"]);
    });

    it("那一行：前后混着别的字也找得出来；没有、不是 JSON、缺栏的说得出为什么", () => {
        const line = encodeProposal(payload("myExtra"));
        expect(decodeProposal(`npm warn 什么什么\n${line}\n别的字\n`)).toEqual(payload("myExtra"));
        expect(decodeProposal("没有的投稿\n")).toBe("服务器回的东西里没有投稿");
        expect(decodeProposal(`${PROPOSAL_LINE}{不是 JSON`)).toContain("不是 JSON");
        expect(decodeProposal(`${PROPOSAL_LINE}{"id":"a-xxxxxxxxxx","key":"myExtra"}`)).toContain("缺");
        expect(decodeProposal(`${PROPOSAL_LINE}[]`)).toContain("缺");
    });

    it("要打在终端上的字：控制码、换行换成空格，太长的截掉", () => {
        expect(printable("第一行\r\n第二行\u001b[2J\u009b31m尾巴\u2028完")).toBe("第一行 第二行 [2J 31m尾巴 完");
        expect(printable("长".repeat(50), 10)).toBe("长".repeat(10) + "…");
    });
});

describe("下载的时候不运行投稿里的代码", () => {
    it("一加载就会留下记号、会抛错的代码：从服务器上读出来、写成文件，一字不差，记号没出现", async () => {
        const mark = "__aoiPulledRan";
        const hostile = `globalThis.${mark} = true;\nthrow new Error("这份代码被运行了");\nexport default function ability(kit) {\n    globalThis.${mark} = true;\n    return { key: "hostileOne" };\n}\n`;
        const { proposals, amin, out, run } = await setup();
        const row = proposals.submit(amin.id, "hostileOne", "", hostile).row;
        expect(run("list")).toBe(0);
        expect(run("get", row.id)).toBe(0);
        const payload = decodeProposal(out[0]) as ProposalPayload;
        const dir = abilitiesDir();
        expect(saveProposalFile(payload, dir).outcome).toBe("written");
        expect(run("doing", row.id)).toBe(0);
        expect(readFileSync(join(dir, "hostileOne.js"), "utf8")).toBe(hostile);
        expect((globalThis as Record<string, unknown>)[mark]).toBeUndefined();
        expect(existsSync(join(dir, "index.ts"))).toBe(false);
    });

    it("这四个文件里没有加载、执行代码的写法；你电脑上跑的那两个不引用存档和 @aoi/community", () => {
        const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
        for (const file of ["src/proposalCli.ts", "src/proposalFile.ts", "scripts/proposal.ts", "scripts/proposalSave.ts"]) {
            expect(read(file), file).not.toMatch(/\bloadAbility\b|\bregisterAbility\b|\bcheckAbilityCode\b|\beval\b|new Function|\bimport\s*\(|\bvm\b|child_process/);
        }
        for (const file of ["src/proposalFile.ts", "scripts/proposalSave.ts"]) {
            const imports = [...read(file).matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
            expect(imports.filter((name) => !name.startsWith("node:") && name !== "../src/proposalFile.js"), file).toEqual([]);
        }
    });
});
