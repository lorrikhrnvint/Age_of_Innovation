// 管理账户（M8-1）：在服务器上跑，平时用 Mac 上的 tools/deploy/account.sh 调它。
// 本地开发时也能直接跑：npm run account -w apps/backend -- list
//
//   list               列出所有账户
//   admin 邮箱         设成管理员
//   unadmin 邮箱       取消管理员
//   reset 邮箱         重置密码：打出一个临时密码，他用它登录以后必须先改密码；他已经登着的设备都退出
//   disable 邮箱       停用：登不了，已经登着的马上退出。他的东西都留着
//   enable 邮箱        恢复
//   set-invite         设注册用的邀请码：从标准输入读一行（不放在命令行里，别人用 ps 看不到）。存的是算过的哈希
import { accounts } from "../src/accounts/accountStore.js";
import { normalizeEmail } from "../src/accounts/names.js";
import { hashPassword, temporaryPassword } from "../src/accounts/passwords.js";

const USAGE = "用法：account list | admin 邮箱 | unadmin 邮箱 | reset 邮箱 | disable 邮箱 | enable 邮箱 | set-invite（邀请码从标准输入读）";

/** 从标准输入读一行 */
async function readLine(): Promise<string> {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0];
}

async function main(args: string[]): Promise<number> {
    const [command, rawEmail] = args;
    if (command === "set-invite") {
        const code = (await readLine()).trim();
        if (code === "") {
            console.error("邀请码不能是空的");
            return 1;
        }
        accounts.setInviteHash(await hashPassword(code));
        console.log("邀请码设好了。新朋友注册时填它；已经注册的人不受影响");
        return 0;
    }
    if (command === "list") {
        const all = accounts.list();
        if (all.length === 0) console.log("还没有账户");
        for (const a of all) {
            const tags = [a.admin ? "管理员" : "", a.disabled ? "停用" : "", a.mustChangePassword ? "要改密码" : ""].filter(Boolean).join("、");
            const renamed = a.registeredNickname !== a.nickname ? `（注册时叫 ${a.registeredNickname}）` : "";
            console.log(`${a.id}  ${a.email}  ${a.nickname}${renamed}  注册于 ${a.createdAt} UTC${tags ? `  [${tags}]` : ""}`);
        }
        console.log(`一共 ${all.length} 个`);
        return 0;
    }
    if (!["admin", "unadmin", "reset", "disable", "enable"].includes(command ?? "") || rawEmail === undefined) {
        console.error(USAGE);
        return 1;
    }
    const email = normalizeEmail(rawEmail);
    const account = accounts.byEmail(email);
    if (account === null) {
        console.error(`没有用 ${email} 注册的账户。先让他注册，或者用 list 看看邮箱是不是写错了`);
        return 1;
    }
    const who = `${account.nickname}（${account.email}）`;
    switch (command) {
        case "admin":
            accounts.setAdmin(account.id, true);
            console.log(`${who} 现在是管理员了`);
            break;
        case "unadmin":
            accounts.setAdmin(account.id, false);
            console.log(`${who} 不再是管理员`);
            break;
        case "reset": {
            const password = temporaryPassword();
            accounts.setPassword(account.id, await hashPassword(password), true);
            accounts.endSessionsOf(account.id);
            console.log(`${who} 的密码重置好了。临时密码（只显示这一次）：`);
            console.log(`    ${password}`);
            console.log("发给他。他用临时密码登录以后，必须先改密码才能做别的；他已经登着的设备都退出了");
            break;
        }
        case "disable":
            accounts.setDisabled(account.id, true);
            console.log(`${who} 停用了：登不了，已经登着的都退出了。他的东西都留着，enable 能恢复`);
            break;
        case "enable":
            accounts.setDisabled(account.id, false);
            console.log(`${who} 恢复了，能登录了`);
            break;
    }
    return 0;
}

process.exitCode = await main(process.argv.slice(2));
