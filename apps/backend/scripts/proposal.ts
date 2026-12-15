// 投稿（提案箱）的命令行（M7-6）：在服务器上跑，平时用 Mac 上的 tools/deploy/proposals.sh 调它。
// 本地开发时也能直接跑（读的是本地的开发库）：npm run proposal -w apps/backend -- list
//
//   list           列出没处理完的投稿（收到、在做）
//   list --all     连处理完的一起列
//   ids            没处理完的投稿的编号，一行一个
//   get 编号       一份投稿，带代码：打出一行给 proposals.sh 接着处理，不是给人看的
//   doing 编号     还停在“收到”的改成“在做”
//   set-key        设 GitHub Actions 来取投稿用的钥匙：从标准输入读一行（不放在命令行里，别人用 ps 看不到）。存的是哈希
//
// 做事的是 src/proposalCli.ts。投稿的代码只当文字带出去，这里不加载、不运行它。
import { accounts } from "../src/accounts/accountStore.js";
import { proposalCommand, setProposalsKey } from "../src/proposalCli.js";
import { proposals } from "../src/proposalStore.js";

/** 从标准输入读一行 */
async function readLine(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0].trim();
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "set-key") {
    const problem = setProposalsKey(proposals, await readLine());
    if (problem !== null) console.error(problem);
    else console.log("钥匙设好了（服务器上只存了它的哈希）。以前的钥匙从现在起不认了");
    process.exitCode = problem === null ? 0 : 1;
} else {
    process.exitCode = proposalCommand(args, { proposals, accounts, print: (line) => console.log(line), warn: (line) => console.error(line) });
}
