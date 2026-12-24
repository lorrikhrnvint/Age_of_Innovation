// 自动吸能的规矩（rooms/autoLeech.ts）和偏好的读写（accounts/prefs.ts、AccountStore.prefsOf / updatePrefs）。
// 在房间里替人回应、改了设置马上生效的测试在 GameRoom.test.ts 最后
import { describe, it, expect } from "vitest";
import type { GameState } from "@aoi/engine/aoi";
import { autoLeechChoice, autoLeechMove } from "../src/rooms/autoLeech.js";
import { ALWAYS, AUTO_LEECH_OFF, NEVER, readPrefs, type AutoLeech } from "../src/accounts/prefs.js";
import { GameStore } from "../src/rooms/store.js";
import { AccountStore } from "../src/accounts/accountStore.js";

/** 只填用得到的几项的局面：第 round 轮，seat 1 有没有 pass，队列里排着几个决定 */
function stateWith(round: number, passed: boolean, pending: GameState["pending"]): GameState {
    return {
        phase: "actions", round, pending,
        players: [{ seat: 0, passed: false }, { seat: 1, passed }],
    } as unknown as GameState;
}
const leech = (id: string, seat: number, power: number) => ({ id, seat, kind: "leech" as const, from: 0, power, vpCost: power - 1 });
const set = (upTo: number, over: AutoLeech["over"] = "ask", lastRound = true): AutoLeech => ({ upTo, over, lastRound });

describe("自动吸能：该怎么回应", () => {
    const s = stateWith(3, false, []);

    it("关着：平时留给自己点；自动完全不吸（NEVER）：一律自动拒绝", () => {
        expect(autoLeechChoice(AUTO_LEECH_OFF, { power: 2 }, s, 1)).toBeNull();
        expect(autoLeechChoice(set(0, "decline"), { power: 5 }, s, 1)).toBeNull();
        expect(autoLeechChoice(set(NEVER, "ask", false), { power: 2 }, s, 1)).toBe(false);
        expect(autoLeechChoice(set(NEVER, "ask", false), { power: 6 }, s, 1)).toBe(false);
    });

    it("不超过设的点数就吸；超过的看设置：问我，或者不吸", () => {
        expect(autoLeechChoice(set(3), { power: 2 }, s, 1)).toBe(true);
        expect(autoLeechChoice(set(3), { power: 3 }, s, 1)).toBe(true);
        expect(autoLeechChoice(set(3), { power: 4 }, s, 1)).toBeNull();
        expect(autoLeechChoice(set(3, "decline"), { power: 4 }, s, 1)).toBe(false);
        expect(autoLeechChoice(set(ALWAYS), { power: 9 }, s, 1)).toBe(true);
    });

    it("第 6 轮自己 pass 后：默认自动拒绝扣分吸能（即便开关关着或超过的选问我）；没 pass、别的轮、取消勾选时照常", () => {
        const passed6 = stateWith(6, true, []);
        expect(autoLeechChoice(AUTO_LEECH_OFF, { power: 2 }, passed6, 1)).toBe(false);
        expect(autoLeechChoice(set(3), { power: 2 }, passed6, 1)).toBe(false);
        expect(autoLeechChoice(set(3, "decline"), { power: 2 }, passed6, 1)).toBe(false);
        expect(autoLeechChoice(set(ALWAYS), { power: 5 }, passed6, 1)).toBe(false);
        expect(autoLeechChoice(set(0, "ask", false), { power: 2 }, passed6, 1)).toBeNull();
        expect(autoLeechChoice(set(3, "ask", false), { power: 2 }, passed6, 1)).toBe(true);
        expect(autoLeechChoice(set(3), { power: 2 }, stateWith(6, false, []), 1)).toBe(true);
        expect(autoLeechChoice(set(3), { power: 2 }, stateWith(5, true, []), 1)).toBe(true);
    });

    it("只看队列最前面那个：是要他自己点的吸能、或者不是吸能，就停下；电脑、没登录的不管", () => {
        const settings = (map: Record<number, AutoLeech | null>) => (seat: number) => map[seat] ?? null;
        // 最前面的能自动：替他吸
        expect(autoLeechMove(stateWith(3, false, [leech("a", 1, 2), leech("b", 1, 5)]), settings({ 1: set(3) })))
            .toEqual({ seat: 1, move: { t: "decide", id: "a", choice: { kind: "leech", accept: true } } });
        // 最前面的要问他：后面那个能自动的也先不动
        expect(autoLeechMove(stateWith(3, false, [leech("b", 1, 5), leech("a", 1, 2)]), settings({ 1: set(3) }))).toBeNull();
        // 不吸也是替他走的一步
        expect(autoLeechMove(stateWith(3, false, [leech("b", 1, 5)]), settings({ 1: set(3, "decline") }))?.move)
            .toEqual({ t: "decide", id: "b", choice: { kind: "leech", accept: false } });
        // 没设置（电脑、没登录）
        expect(autoLeechMove(stateWith(3, false, [leech("a", 1, 2)]), settings({}))).toBeNull();
        // 最前面不是吸能
        expect(autoLeechMove(stateWith(3, false, [{ id: "x", seat: 1, kind: "bookColor" } as never, leech("a", 1, 2)]), settings({ 1: set(3) }))).toBeNull();
        // 结束了
        expect(autoLeechMove({ ...stateWith(3, false, [leech("a", 1, 2)]), phase: "ended" }, settings({ 1: set(3) }))).toBeNull();
    });
});

describe("偏好的读写", () => {
    it("没存过、存坏了、少了哪项：用默认值（关着）", () => {
        expect(readPrefs(null).autoLeech).toEqual(AUTO_LEECH_OFF);
        expect(readPrefs("不是 JSON").autoLeech).toEqual(AUTO_LEECH_OFF);
        expect(readPrefs("[1,2]").autoLeech).toEqual(AUTO_LEECH_OFF);
        expect(readPrefs(JSON.stringify({ autoLeech: { upTo: "3" } })).autoLeech).toEqual(AUTO_LEECH_OFF);
        expect(readPrefs(JSON.stringify({ autoLeech: set(4, "decline", false) })).autoLeech).toEqual(set(4, "decline", false));
    });

    it("存到账户上；改的时候别的项（这版认不得的）原样留着", () => {
        const games = new GameStore(":memory:");
        const db = new AccountStore(games);
        const a = db.create("a@x.com", "小明", "h");
        expect(db.prefsOf(a.id)).toEqual({ autoLeech: AUTO_LEECH_OFF });
        games.db.prepare("UPDATE users SET prefs = ? WHERE id = ?").run(JSON.stringify({ later: { x: 1 } }), a.id);
        expect(db.updatePrefs(a.id, { autoLeech: set(3) })).toEqual({ autoLeech: set(3) });
        expect(db.prefsOf(a.id)).toEqual({ autoLeech: set(3) });
        const raw = (games.db.prepare("SELECT prefs FROM users WHERE id = ?").get(a.id) as { prefs: string }).prefs;
        expect(JSON.parse(raw)).toEqual({ later: { x: 1 }, autoLeech: set(3) });
        // 没有这个账户：默认值
        expect(db.prefsOf("p-nobody")).toEqual({ autoLeech: AUTO_LEECH_OFF });
    });
});
