// 开局按 BP 数据选（M9-4）
import { describe, expect, it } from "vitest";
import {
    BONUS_TILES, FACTION_IDS, PLANNING_IDS, createGame, getLegalMoves,
    type BonusTileId, type DraftItem, type Move, type SetupMode, type SetupSetId,
} from "@aoi/engine/aoi";
import {
    BP_BONUS_TILE, BP_FACTION, BP_PLANNING, DEFAULT_CONFIG, PRIOR_RATE, bannedPlanning, bpPalaceTile, bpPicker, buildBpTable,
    onePlyBp, onePlyV1, optionsOf, playGame, rateOf, shrunkRate, streamFor, type BpData,
} from "../src/index.ts";

const BASE_BONUS = (Object.keys(BONUS_TILES) as BonusTileId[]).slice(0, 10);

/** 假的 BP 数据：派系按 FACTION_IDS 的顺序胜率越来越高；回合奖励板块、颜色、宫殿板块各有高低 */
function fakeData(): BpData {
    const win = (i: number) => 0.1 + 0.03 * i;
    const factionKeys = Object.entries(BP_FACTION);
    return {
        source: "测试", generated: "", games: 1000,
        cats: {
            palace: Array.from({ length: 16 }, (_, i) => ({ key: `SH${i + 1}.测试`, count: 400, win: win(i) / 2 })),
            race: factionKeys.map(([key, id]) => ({ key, count: 500, win: win(FACTION_IDS.indexOf(id as never)) })),
            bon: Object.entries(BP_BONUS_TILE).map(([key, id]) => ({ key, count: 500, win: win(BASE_BONUS.indexOf(id)) })),
            color: Object.entries(BP_PLANNING).map(([key, id]) => ({ key, count: 500, win: win(PLANNING_IDS.indexOf(id)) })),
        },
        colorWithout: { "绿": { "红": { count: 100, win: 0.9 } } },
    };
}

describe("BP 数据", () => {
    it("胜率往平均值拉：出场 0 次就是平均，出场很多几乎不变，出场 17 次、41% 拉到 29%", () => {
        expect(shrunkRate(0.9, 0)).toBe(PRIOR_RATE);
        expect(shrunkRate(0.36, 100000)).toBeCloseTo(0.36, 3);
        expect(shrunkRate(7 / 17, 17)).toBeCloseTo(0.291, 3);
    });

    it("名字对照覆盖了全部 12 个基础派系、10 块基础回合奖励板块、7 块规划板", () => {
        expect(new Set(Object.values(BP_FACTION))).toEqual(new Set(FACTION_IDS));
        expect(new Set(Object.values(BP_BONUS_TILE))).toEqual(new Set(BASE_BONUS));
        expect(new Set(Object.values(BP_PLANNING))).toEqual(new Set(PLANNING_IDS));
        expect(bpPalaceTile("SH16.飞TP")).toBe(16);
        expect(bpPalaceTile("宫殿")).toBeNull();
    });

    it("对不上的名字跳过、列出来；数据里没有的当平均水平；拿掉了某种颜色时用那张表", () => {
        const data = fakeData();
        data.cats.race.push({ key: "新派系", count: 10, win: 1 });
        const { table, unknown } = buildBpTable(data);
        expect(unknown).toEqual(["新派系"]);
        expect(rateOf(table, { category: "faction", id: "aristocrats" })).toBe(PRIOR_RATE);
        expect(rateOf(table, { category: "palaceTile", id: 17 })).toBe(PRIOR_RATE);
        const red: DraftItem = { category: "planning", id: "wasteland" };
        expect(rateOf(table, red, "forest")).toBeCloseTo(shrunkRate(0.9, 100), 10);
        expect(rateOf(table, red)).toBeCloseTo(shrunkRate(0.1 + 0.03 * PLANNING_IDS.indexOf("wasteland"), 500), 10);
    });
});

describe("开局怎么选", () => {
    const table = buildBpTable(fakeData()).table;
    const picker = bpPicker(table);
    const random = streamFor(1, "bp");
    const stateOf = (setupMode: SetupMode, seed = "bp-1") => createGame({ ...optionsOf({ ...DEFAULT_CONFIG, a: "x", b: "y", players: 4 }), setupMode }, seed);
    const seatOf = (s: ReturnType<typeof stateOf>) => s.pending[0]?.seat ?? s.turn!.seat;

    it("普通轮抽拿掉了一块规划板，认得出是哪块；全摆轮抽、固定组合没有", () => {
        const draft = stateOf({ kind: "draft", order: "snake" });
        const banned = bannedPlanning(draft);
        expect(banned).not.toBeNull();
        expect(draft.board.draft!.planning).not.toContain(banned);
        expect(bannedPlanning(stateOf({ kind: "draft", order: "snake", all: true }))).toBeNull();
        expect(bannedPlanning(stateOf({ kind: "sets" }))).toBeNull();
    });

    it("固定组合：选三样平均胜率最高的那组", () => {
        const state = stateOf({ kind: "sets" });
        const seat = seatOf(state);
        const moves = getLegalMoves(state, seat);
        const move = picker(state, seat, moves, random)!;
        expect(moves).toContain(move);
        const avg = (id: SetupSetId) => {
            const s = state.board.setupSets.find((x) => x.id === id)!;
            return (rateOf(table, { category: "planning", id: s.planning }) + rateOf(table, { category: "faction", id: s.faction })
                + rateOf(table, { category: "bonusTile", id: s.bonusTile })) / 3;
        };
        const chosen = (move as Extract<Move, { t: "decide" }>).choice as { set: SetupSetId };
        expect(avg(chosen.set)).toBe(Math.max(...state.board.setupSets.map((s) => avg(s.id))));
    });

    it("轮抽：拿的是某一类里胜率最高的那一样", () => {
        for (const all of [false, true]) {
            const state = stateOf({ kind: "draft", order: "snake", all });
            const seat = seatOf(state);
            const moves = getLegalMoves(state, seat);
            const move = picker(state, seat, moves, random) as Extract<Move, { t: "decide" }>;
            expect(moves).toContain(move);
            const item = (move.choice as { item: DraftItem }).item;
            const banned = bannedPlanning(state);
            const sameCategory = moves
                .filter((m): m is Extract<Move, { t: "decide" }> => m.t === "decide" && m.choice.kind === "draftPick")
                .map((m) => (m.choice as { item: DraftItem }).item)
                .filter((x) => x.category === item.category);
            expect(rateOf(table, item, banned)).toBe(Math.max(...sameCategory.map((x) => rateOf(table, x, banned))));
        }
    });

    it("别的决定不归它管：返回 null", () => {
        const state = stateOf({ kind: "sets" });
        expect(picker(state, 0, [{ t: "pass", bonusTile: null }], random)).toBeNull();
    });

    it("各自选开局：按 BP 选的电脑和随机选的电脑打得完", () => {
        const options = optionsOf({ ...DEFAULT_CONFIG, a: "x", b: "y", players: 2 });
        const r = playGame({ options, seed: 4, lineup: [onePlyBp(table), onePlyV1], sharedSetup: false });
        expect(r.error).toBeUndefined();
        expect(r.scores).toHaveLength(2);
    });
});
