// 准入测试（acceptFaction）：包里的每个派系都要过；故意写坏的派系要被查出来。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
    ALL_FACTION_IDS, applyMove, clearFactions, getLegalMoves, invariantErrors, pickRandomMove, registerFaction,
    type FactionId, type FactionModule, type GameState, type Seat,
} from "@aoi/engine/aoi";
import { COMMUNITY_FACTIONS, acceptFaction, registerCommunity } from "../src/index.ts";
import { FULL, draftGame, randomFrom } from "./helpers.ts";

beforeAll(() => registerCommunity());

// 平常（npm test）每个派系打 12 局：2 人、5 人 × 三种开局方式（什么开关都不开），3 人、4 人 × 三种开局方式（开关全开）。
// 彻底版（npm run test:full）每个派系打 36 局：2~5 人 × 三种开局方式打两遍（不开、全开），再换一批种子打 12 局。
// 开局配对（和每个别的派系各打一个 2 人局的开局）两种都做，它很快。
describe("包里的每个派系都通过准入测试", () => {
    const allOn = { expansion: true, diyBalance: true, diyTiles: true, enhanced: true };
    const kinds = (counts: number[]): string[] => counts.flatMap((n) => [`${n} 固定组合`, `${n} 轮抽`, `${n} 全摆轮抽`]);
    for (const module of COMMUNITY_FACTIONS) {
        const id = module.def.id;
        const plain = FULL ? [2, 3, 4, 5] : [2, 5];
        const loaded = FULL ? [2, 3, 4, 5] : [3, 4];
        it(`${module.text.name}：${plain.join("、")} 人 × 三种开局方式，${plain.length * 3} 局都打到终局；开局配对`, () => {
            const report = acceptFaction(id, { playerCounts: plain });
            expect(report.errors).toEqual([]);
            expect(report.ok).toBe(true);
            expect(report.games.map((g) => `${g.playerCount} ${g.mode}`)).toEqual(kinds(plain));
            // 开局配对：官方 18 个派系，加上包里别的民间派系，每个对手一局
            expect(report.openings).toBe(ALL_FACTION_IDS.length + COMMUNITY_FACTIONS.length - 1);
        }, 120_000);
        it(`${module.text.name}：和过去与未来扩展、DIY 平衡、派系强化包一起开，${loaded.join("、")} 人 × 三种开局方式`, () => {
            const report = acceptFaction(id, { playerCounts: loaded, options: allOn, seed: "all-on", openings: false });
            expect(report.errors).toEqual([]);
            expect(report.games.map((g) => `${g.playerCount} ${g.mode}`)).toEqual(kinds(loaded));
        }, 120_000);
        it.runIf(FULL)(`${module.text.name}：换一批种子再打 12 局`, () => {
            const report = acceptFaction(id, { playerCounts: [3, 4], rounds: 2, options: { expansion: true }, seed: "more", openings: false });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(12);
        }, 120_000);
    }
});

describe("包里的派系同局", () => {
    it("全部民间派系坐在一桌（不够 3 人用官方派系补），打到终局，每一步不变量都成立", () => {
        const ids: FactionId[] = [...COMMUNITY_FACTIONS.map((m) => m.def.id), "goblins", "felines", "moles"];
        for (const [seed, options] of [[1, {}], [2, { expansion: true, diyBalance: true, diyTiles: true }]] as const) {
            const count = Math.min(5, Math.max(3, COMMUNITY_FACTIONS.length));
            let state = draftGame(ids.slice(0, count).map((faction) => ({ faction })), options, `table-${seed}`);
            const random = randomFrom(seed);
            let steps = 0;
            while (state.phase !== "ended") {
                const seat = state.pending[0]?.seat ?? state.turn!.seat;
                const moves = getLegalMoves(state, seat);
                expect(moves.length, `第 ${steps} 步卡住了`).toBeGreaterThan(0);
                state = applyMove(state, seat, pickRandomMove(state, moves, random)).state;
                expect(invariantErrors(state), `第 ${steps} 步`).toEqual([]);
                expect(++steps).toBeLessThan(6000);
            }
            expect(state.round).toBe(6);
        }
    }, 120_000);
});

describe("写坏的派系会被查出来", () => {
    const def = (id: FactionId) => ({ id, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0 });
    const bad = (id: FactionId, extra: Partial<FactionModule>): FactionId => {
        registerFaction(id, { def: def(id), text: { name: id, lines: ["测试用"] }, ...extra });
        return id;
    };
    const withCoins = (state: GameState, seat: Seat, coins: number): GameState =>
        ({ ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, coins } : p)) });
    const quick = { playerCounts: [3], modes: [{ kind: "sets" as const }] };
    afterAll(() => {
        clearFactions();
        registerCommunity();
    });

    it("进度：每打完一局、一个开局配对报一次，最后一次正好是总数；不做开局配对时总数只算对局", () => {
        const id = COMMUNITY_FACTIONS[0].def.id;
        const calls: [number, number][] = [];
        const sets = [{ kind: "sets" as const }];
        const report = acceptFaction(id, { playerCounts: [2], modes: sets, onProgress: (done, total) => calls.push([done, total]) });
        expect(report.ok).toBe(true);
        const total = 1 + report.openings;
        expect(report.openings).toBeGreaterThan(10);
        expect(calls).toEqual(Array.from({ length: total }, (_, i) => [i + 1, total]));
        const quiet: [number, number][] = [];
        acceptFaction(id, { playerCounts: [2, 3], modes: sets, rounds: 2, openings: false, onProgress: (done, t) => quiet.push([done, t]) });
        expect(quiet).toEqual([1, 2, 3, 4].map((n) => [n, 4]));
    }, 60_000);
    it("没登记的编号", () => {
        const report = acceptFaction("c-zz-nobody");
        expect(report.ok).toBe(false);
        expect(report.errors).toEqual(["派系 c-zz-nobody 没有登记"]);
    });
    it("专属行动里报错", () => {
        const id = bad("c-zz-throws", {
            actions: () => [{ action: "boom", label: "炸", main: true }],
            applyAction: () => { throw new Error("模块写错了"); },
        });
        const report = acceptFaction(id, { ...quick, rounds: 3 });
        expect(report.ok).toBe(false);
        expect(report.errors.some((e) => e.includes("报错") && e.includes("模块写错了") && e.includes("boom"))).toBe(true);
        expect(report.used["行动 boom"]).toBeGreaterThan(0);
    });
    it("把资源弄成负数（不变量不成立）", () => {
        const id = bad("c-zz-negative", {
            afterMove: (state, seat) => ({ state: state.phase === "actions" ? withCoins(state, seat, -1) : state, events: [] }),
        });
        const report = acceptFaction(id, quick);
        expect(report.ok).toBe(false);
        expect(report.errors[0]).toContain("coins 是负数");
    });
    it("排了一个没有选项的决策（卡住）", () => {
        const id = bad("c-zz-stuck", {
            setupDone: (state, seat) => ({ ...state, pending: [{ id: "stuck", seat, kind: "faction", key: "nothing" }, ...state.pending] }),
            choices: () => [],
        });
        const report = acceptFaction(id, quick);
        expect(report.ok).toBe(false);
        expect(report.errors[0]).toContain("卡住了");
    });
    it("同一局重放结果不一样（模块用了局面以外的东西）", () => {
        // 模块里记着"这一步的版本号见过没有"。第一遍都是新的，重放时每个版本号都见过 → 每次都多给 1 金币。
        // （不用"第几次调用"来写：那种写法碰巧和这一局走了几步对齐时就查不出来）
        const seen = new Set<number>();
        const id = bad("c-zz-random", {
            afterMove(state, seat) {
                const twice = seen.has(state.version);
                seen.add(state.version);
                return { state: twice ? withCoins(state, seat, state.players[seat].coins + 1) : state, events: [] };
            },
        });
        const report = acceptFaction(id, quick);
        expect(report.ok).toBe(false);
        expect(report.errors.some((e) => e.includes("重放"))).toBe(true);
    });
    it("往 ext 里放了存不进 JSON 的东西（存档读回来就变了）", () => {
        const id = bad("c-zz-not-json", {
            setupDone: (state, seat) => ({
                ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ext: { big: Infinity } } : p)),
            }),
            // 每轮开始：ext 里的数还是无穷大就拿 1 金币。存成 JSON 再读回来它变成了 null，就不拿了
            roundStart: (state, seat) => ({
                state: state.players[seat].ext?.big === Infinity ? withCoins(state, seat, state.players[seat].coins + 1) : state, events: [],
            }),
        });
        const report = acceptFaction(id, quick);
        expect(report.ok).toBe(false);
        expect(report.errors.some((e) => e.includes("重放"))).toBe(true);
    });
    it("开局配对：只在碰到某个对手时才出的问题也查得出来，报告里写着是哪个对手", () => {
        // 对手是僧侣时，开局摆放结束那一下报错（整局的随机对局不一定抽得到僧侣当对手）
        const id = bad("c-zz-vs-monks", {
            setupDone: (state) => {
                if (state.players.some((p) => p.faction === "monks")) throw new Error("碰到僧侣就坏");
                return state;
            },
        });
        const report = acceptFaction(id, { playerCounts: [] }); // 不打整局，只做开局配对
        expect(report.ok).toBe(false);
        expect(report.errors).toHaveLength(1);
        expect(report.errors[0]).toContain("开局配对（2 人局，对手 monks）");
        expect(report.errors[0]).toContain("碰到僧侣就坏");
        expect(report.openings).toBe(ALL_FACTION_IDS.length + COMMUNITY_FACTIONS.length - 1);
        // 关掉开局配对就查不出来了
        expect(acceptFaction(id, { playerCounts: [], openings: false })).toMatchObject({ ok: true, openings: 0, errors: [] });
    });
    it("开局配对：不放工坊的派系碰到僧侣、熔岩族（12-08 修的引擎问题）", () => {
        const id = bad("c-zz-no-workshops", { setup: { main: [], late: ["guild"] } });
        const report = acceptFaction(id, { playerCounts: [] });
        expect(report.errors).toEqual([]);
        expect(report.openings).toBe(ALL_FACTION_IDS.length + COMMUNITY_FACTIONS.length);
    });
    it("没完没了：超过步数上限", () => {
        const report = acceptFaction("c-bison", { ...quick, maxSteps: 40 });
        expect(report.ok).toBe(false);
        expect(report.errors[0]).toContain("走了 40 步还没结束");
    });
    it("专属行动、专属决策用了几次都记在报告里；列出来过但没做的记 0", () => {
        const id = bad("c-zz-counts", {
            actions: (state, seat) => (state.players[seat].ext?.done === true ? [] : [
                { action: "once", label: "拿 1 金币（整局一次）", main: false },
                { action: "never", label: "参数一个都没有，做不了", main: true, options: [] },
            ]),
            applyAction: (state, seat) => ({
                state: {
                    ...withCoins(state, seat, state.players[seat].coins + 1),
                    players: state.players.map((p) => (p.seat === seat ? { ...p, coins: p.coins + 1, ext: { done: true } } : p)),
                    pending: [{ id: `ask-${state.version}`, seat, kind: "faction", key: "ask" }, ...state.pending],
                },
                events: [],
            }),
            choices: () => [{ value: 1, label: "好" }],
            applyChoice: (state) => ({ state, events: [] }),
        });
        const report = acceptFaction(id, quick);
        expect(report.errors).toEqual([]);
        expect(report.used).toEqual({ "行动 once": 1, "行动 never": 0, "决策 ask": 1 });
    });
});
