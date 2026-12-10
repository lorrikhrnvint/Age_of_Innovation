// 密码怎么存（M8-1）：不存原文，存 scrypt 算出来的哈希（hash）。
// 每个密码配一段随机的盐（salt），同样的密码存出来也不一样；库泄露了也很难倒推出密码。
// scrypt 是故意算得慢的（一次几十毫秒），用 Node 自带的异步版本：在后台线程里算，不卡住正在打的对局。
//
// 存下来的样子：scrypt$16384$8$1$<盐，base64>$<哈希，base64>。前面几个数是算法的参数，以后调了参数，旧密码照样认得。
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from "node:crypto";

const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;

function scrypt(password: string, salt: Buffer, keyLength: number, options: ScryptOptions): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        scryptCallback(password, salt, keyLength, options, (err, key) => (err ? reject(err) : resolve(key)));
    });
}

/** 把密码算成要存的那一串 */
export async function hashPassword(password: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await scrypt(password, salt, KEY_LENGTH, { N, r: R, p: P });
    return ["scrypt", N, R, P, salt.toString("base64"), key.toString("base64")].join("$");
}

/** 密码对不对。stored 格式不认得也算不对 */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
    const parts = stored.split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [n, r, p] = parts.slice(1, 4).map(Number);
    const salt = Buffer.from(parts[4], "base64");
    const expected = Buffer.from(parts[5], "base64");
    if (!n || !r || !p || expected.length === 0) return false;
    const key = await scrypt(password, salt, expected.length, { N: n, r, p, maxmem: 256 * n * r + 1024 * 1024 });
    // 逐字节比较但不提前返回：别人量不出"对了前几个字节"
    return timingSafeEqual(key, expected);
}

/** 没有这个邮箱时也算一次，让"邮箱不存在"和"密码错了"花的时间差不多，别人没法靠时间猜哪些邮箱注册过 */
let dummy: Promise<string> | null = null;
export async function burnPasswordCheck(password: string): Promise<void> {
    dummy ??= hashPassword("没有这个账户");
    await verifyPassword(password, await dummy);
}

/** 管理员重置密码时给的临时密码：12 个字符，去掉了容易看错的 0 O 1 l I */
export function temporaryPassword(): string {
    const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    return Array.from(randomBytes(12), (b) => chars[b % chars.length]).join("");
}
