// 账户的偏好（存在 users.prefs 里，一个 JSON）。现在只有一项"自动吸能"；以后开局设置的偏好也放这里（M8 计划里的 /api/account/prefs）。
// 前端用这里的类型（pages 和 aoi 里 import type），格式改了两边一起改。
import z from "zod";

/**
 * 自动吸能：别人建造、升级，我能吸能量的时候，服务器按这里替我回应（rooms/autoLeech.ts）。
 *  - upTo：能拿的能量不超过这么多点就自动吸（拿 N 点付 N-1 分）。0 是关掉；ALWAYS（99）是不管多少都吸。
 *    只拿 1 点（不用付分）的本来就自动给，不用设
 *  - over：超过 upTo 的：ask 留给我自己点；decline 自动不吸
 *  - lastRound：第 6 轮我自己 pass 了以后，当作超过 upTo（这时吸来的能量基本没用，白付分）
 */
export interface AutoLeech {
    upTo: number;
    over: "ask" | "decline";
    lastRound: boolean;
}

/** upTo 写这个表示"都吸" */
export const ALWAYS = 99;

export const AutoLeechSchema = z.object({
    upTo: z.number().int().min(0).max(ALWAYS),
    over: z.enum(["ask", "decline"]),
    lastRound: z.boolean(),
});

/** 没设过：关着；超过的问我；第 6 轮 pass 以后不自动吸 */
export const AUTO_LEECH_OFF: AutoLeech = { upTo: 0, over: "ask", lastRound: true };

export interface AccountPrefs {
    autoLeech: AutoLeech;
}

export const DEFAULT_PREFS: AccountPrefs = { autoLeech: AUTO_LEECH_OFF };

/** PUT /api/account/prefs 的内容：只写要改的那几项 */
export const PrefsPatchSchema = z.object({
    autoLeech: AutoLeechSchema.optional(),
}).strict();

/**
 * 库里存的 JSON → 偏好。没存过、坏了、少了哪一项都用默认值补上；
 * 认不得的项原样留着（以后加的项，老代码读了再存回去不会丢）
 */
export function readPrefs(raw: string | null): AccountPrefs & Record<string, unknown> {
    let parsed: Record<string, unknown> = {};
    try {
        const v = raw === null ? null : JSON.parse(raw);
        if (v !== null && typeof v === "object" && !Array.isArray(v)) parsed = v as Record<string, unknown>;
    } catch {
        // 坏了就当没存过
    }
    const autoLeech = AutoLeechSchema.safeParse(parsed.autoLeech);
    return { ...parsed, autoLeech: autoLeech.success ? autoLeech.data : AUTO_LEECH_OFF };
}
