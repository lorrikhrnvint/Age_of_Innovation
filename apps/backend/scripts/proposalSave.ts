// 在你自己的电脑上跑（tools/deploy/proposals.sh pull 调它）：从标准输入读 scripts/proposal.ts get 打出来的那一行，
// 把那份投稿的代码写成 packages/community/src/abilities/<能力名>.js。
//
//   node --import tsx scripts/proposalSave.ts [--force] [--dir 目录]
//     --force   同名的文件已经在了、内容不一样时盖掉它
//     --dir     写到哪个目录（不写就是仓库的 packages/community/src/abilities）
//
// 退出码：0 写好了，或者已经是这一版；3 同名的文件已经在了、内容不一样，没动；1 别的问题。
//
// 只把代码当文字写进文件，不加载、不运行它。所以这个文件只引用 src/proposalFile.ts（它什么都不引用）：
// 不能引用 @aoi/community，那会把登记表里的能力文件都加载一遍。
// 也不重新生成登记表（abilities/index.ts）：新文件没进登记表之前，开着的开发服务器、网页都不会加载它。
// 登记表到跑测试、类型检查的时候才重新生成（packages/community 的 pretest、pretypecheck），那之前你有机会先看代码。
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { decodeProposal, printable, saveProposalFile } from "../src/proposalFile.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const ABILITIES = fileURLToPath(new URL("../../../packages/community/src/abilities/", import.meta.url));
/** 这个名字的能力文件是不是已经在登记表里了（只看登记表的文字）：在的话，文件一换，开着的开发服务器、网页马上就重新加载它 */
function registered(dir: string, key: string): boolean {
    const index = join(dir, "index.ts");
    return existsSync(index) && readFileSync(index, "utf8").includes(`"./${key}.js"`);
}

/** 打出来的路径：在仓库里的写成从仓库根目录算起的（packages/community/src/abilities/xxx.js） */
function shown(file: string): string {
    const inRepo = relative(REPO, file);
    return inRepo.startsWith("..") || isAbsolute(inRepo) ? file : inRepo;
}

async function readAll(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8");
}

async function main(args: string[]): Promise<number> {
    let force = false;
    let dir = ABILITIES;
    for (let i = 0; i < args.length; i++) {
        if (args[i] === "--force") force = true;
        else if (args[i] === "--dir" && args[i + 1] !== undefined) dir = args[++i];
        else {
            console.error("用法：proposalSave [--force] [--dir 目录]（投稿从标准输入读）");
            return 1;
        }
    }
    const payload = decodeProposal(await readAll());
    if (typeof payload === "string") {
        console.error(payload);
        return 1;
    }
    const who = `${payload.key}（${payload.id}，${printable(payload.ownerName, 40) || "账户没了"} 投的）`;
    const saved = saveProposalFile(payload, dir, { force });
    switch (saved.outcome) {
        case "refused":
            console.error(`${printable(payload.id, 20)} 没写：${saved.why}`);
            return 1;
        case "exists":
            console.error(`${who} 没写：${shown(saved.file)} 已经在了，内容和这份投稿不一样。`);
            console.error("先看看那个文件是不是你改过的；确定要换成投稿的这一版，加 --force 再来一次");
            if (registered(dir, payload.key)) {
                console.error("注意：这个文件已经在登记表里了。盖掉以后，开着的开发服务器、网页会马上运行新的这一版——先把它们停掉，盖掉以后先看代码");
            }
            return 3;
        case "same":
            console.log(`${who}：${shown(saved.file)} 已经是这一版，没动`);
            break;
        case "written":
            console.log(`${who} 写好了：${shown(saved.file)}`);
            break;
        case "replaced":
            console.log(`${who} 写好了，盖掉了原来的：${shown(saved.file)}`);
            break;
    }
    if (payload.note !== "") console.log(`    作者的说明：${printable(payload.note, 300)}`);
    if (payload.problems.length > 0) {
        console.log("    这份代码的文字里有这几处要先看（网页上传时查的那一套）：");
        for (const problem of payload.problems) console.log(`      - ${printable(problem, 200)}`);
    }
    return 0;
}

process.exitCode = await main(process.argv.slice(2));
