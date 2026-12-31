// 邮箱、昵称、密码的规矩（M8-1）。网页那头也照这些先查一遍，但以这里为准。

export const NICKNAME_MAX = 12;
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 200;
export const EMAIL_MAX = 254;

/**
 * 比较昵称用的样子：全角换成半角（NFKC）、大写换成小写、前后空格去掉、中间连着的空格算一个。
 * "Ａｌｉｃｅ"、"alice"、" ALICE " 都是同一个名字
 */
export function nameKey(name: string): string {
    return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** 不让起的名字（比较时用 nameKey 以后的样子） */
const RESERVED = new Set(["管理员", "内置", "admin", "administrator", "系统", "电脑", "ai", "ai+", "nn", "nn-base", "nnbase", "nn-exp", "nnexp", "fast-v14", "fastv14", "vnext-v3", "vnextv3"]);
/** 电脑玩家叫"电脑 1""电脑 2"……，AI 电脑叫"AI 1"……，AI+ 叫"AI+ 1"……，NN 叫"NN 1"……，NN-Base 叫"NN-Base 1"……，NN-Exp 叫"NN-Exp 1"……，fast-v14 叫"fast-v14 1"……，vnext-v3 叫"vnext-v3 1"……，真人不能叫这个 */
const BOT_LIKE = /^(电脑|ai\s*\+?|nn(?:\s*-?\s*(?:base|exp))?|fast\s*-?\s*v14|vnext\s*-?\s*v3)\s*\d*$/;

/** 昵称合不合规矩；合规返回 null，不合返回一句说明。name 是去掉前后空格以后的 */
export function nicknameProblem(name: string): string | null {
    if (name === "") return "昵称不能是空的";
    if ([...name].length > NICKNAME_MAX) return `昵称最多 ${NICKNAME_MAX} 个字`;
    if (/[\p{Cc}\p{Cf}]/u.test(name)) return "昵称里不能有看不见的字符";
    const key = nameKey(name);
    if (RESERVED.has(key) || BOT_LIKE.test(key)) return "这个名字不能用";
    return null;
}

/** 邮箱的样子：去掉前后空格、换成小写。不发邮件，只当登录名用 */
export function normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
}

export function emailProblem(email: string): string | null {
    if (email === "") return "邮箱不能是空的";
    if (email.length > EMAIL_MAX) return "邮箱太长了";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return "邮箱的格式不对";
    return null;
}

export function passwordProblem(password: string): string | null {
    if ([...password].length < PASSWORD_MIN) return `密码至少 ${PASSWORD_MIN} 位`;
    if (password.length > PASSWORD_MAX) return "密码太长了";
    return null;
}
