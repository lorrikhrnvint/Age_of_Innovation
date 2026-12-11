// 限流（rate limiting，M8-1）：同一个人（同一个 IP、同一个邮箱）短时间里试太多次就先挡住。
// 记在内存里，服务器重启就清零（够用了：重启不常有，重启以后也就是多给几次机会）。

export class RateLimiter {
    /** 每个键最近几次的时间（毫秒） */
    private hits = new Map<string, number[]>();

    /** now：测试时传一个假的时钟 */
    constructor(private now: () => number = Date.now) { }

    /** windowMs 毫秒里记了几次 */
    count(key: string, windowMs: number): number {
        return this.recent(key, windowMs).length;
    }

    /** 记一次 */
    hit(key: string, windowMs: number): void {
        const list = this.recent(key, windowMs);
        list.push(this.now());
        this.hits.set(key, list);
        if (this.hits.size > 20000) this.sweep(windowMs);
    }

    /** 清掉这个键（比如登录成功以后，输错的次数不再算） */
    clear(key: string): void {
        this.hits.delete(key);
    }

    /** 最早的那一次还要多久才过期（毫秒）；没记过是 0 */
    retryAfter(key: string, windowMs: number): number {
        const list = this.recent(key, windowMs);
        return list.length === 0 ? 0 : Math.max(0, list[0] + windowMs - this.now());
    }

    private recent(key: string, windowMs: number): number[] {
        const since = this.now() - windowMs;
        const list = (this.hits.get(key) ?? []).filter((t) => t > since);
        if (list.length === 0) this.hits.delete(key);
        else this.hits.set(key, list);
        return list;
    }

    /** 键太多时把过期的都扫掉，内存不会一直涨 */
    private sweep(windowMs: number) {
        for (const key of [...this.hits.keys()]) this.recent(key, windowMs);
    }
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** 几条限制（计划书 3.3 节的表） */
export const LIMITS = {
    /** 同一个邮箱连续输错密码：10 分钟内 5 次，锁 10 分钟 */
    loginFailures: { max: 5, windowMs: 10 * MINUTE },
    /** 同一个 IP 试登录：每小时 30 次 */
    loginPerIp: { max: 30, windowMs: HOUR },
    /** 同一个 IP 注册：每天 5 个 */
    registerPerIp: { max: 5, windowMs: 24 * HOUR },
    /** 同一个 IP 查昵称能不能用（注册框里边打字边查）：每小时 300 次 */
    nameCheckPerIp: { max: 300, windowMs: HOUR },
    /** 同一个 IP 输错邀请码：每小时 10 次 */
    inviteFailures: { max: 10, windowMs: HOUR },
    /** 改密码时旧密码输错：同一个账户 10 分钟内 5 次 */
    passwordFailures: { max: 5, windowMs: 10 * MINUTE },
};
