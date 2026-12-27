// 全摆轮抽：所有能选的板块都摆出来，蛇形顺序轮流拿；逆序轮抽：后手玩家先拿
import { describe, it, expect } from "vitest";
import {
    BONUS_TILE_IDS, FACTION_IDS, PLANNING_IDS, SHIP_BONUS_TILE_IDS, applyDraftPick, applyMove, createGame, draftOrder, getLegalMoves,
    type GameState, type SetupOptions,
} from "../../src/aoi/index.ts";

/** 没开扩展时洗进去的回合奖励板块：基础的 10 种 + 船扩的 7 种 */
const BONUS_POOL = [...BONUS_TILE_IDS, ...SHIP_BONUS_TILE_IDS];

const ALL: SetupOptions = { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true } };

/** 按顺序帮每个人拿东西：每次拿可选项里的第 k 个（k 超出就拿最后一个） */
function draftAll(game: GameState, k = 0): GameState {
    let state = game;
    for (; ;) {
        const d = state.pending[0];
        if (d === undefined || d.kind !== "draftPick") return state;
        state = applyDraftPick(state, d.seat, d.options[Math.min(k, d.options.length - 1)]);
    }
}

describe("全摆轮抽：createGame", () => {
    const game = createGame(ALL, "seed-1");
    const pool = game.board.draft!;

    it("所有规划板、派系、回合奖励板块都摆出来，按编号排好", () => {
        expect(pool.planning).toEqual(PLANNING_IDS);
        expect(pool.faction).toEqual(FACTION_IDS);
        expect(pool.bonusTile).toEqual(BONUS_POOL);
    });
    it("宫殿板块：1~16 号都摆出来，不用 17 号", () => {
        expect(pool.palaceTile).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    });
    it("蛇形顺序：每人 5 次（船厂技能板块也算一类），1-2-3-3-2-1-1-2-3-3-2-1-1-2-3", () => {
        const [a, b, c] = game.turnOrder;
        expect(draftOrder(game)).toEqual([a, b, c, c, b, a, a, b, c, c, b, a, a, b, c]);
    });
    it("第一个决策：起始玩家先拿，所有东西都能拿", () => {
        const d = game.pending[0];
        expect(d.seat).toBe(game.turnOrder[0]);
        expect(d.kind === "draftPick" ? d.options.length : 0).toBe(7 + FACTION_IDS.length + BONUS_POOL.length + 16 + pool.shipSkill.length);
    });
    it("2 人局和 5 人局也是全部摆出来", () => {
        for (const playerCount of [2, 5]) {
            const p = createGame({ ...ALL, playerCount }, "seed-1").board.draft!;
            expect([p.planning.length, p.faction.length, p.bonusTile.length, p.palaceTile.length])
                .toEqual([7, FACTION_IDS.length, BONUS_POOL.length, 16]);
        }
    });
    it("普通轮抽：规划板摆 6 块，别的每类\"人数 + 几\"个", () => {
        const p = createGame({ ...ALL, setupMode: { kind: "draft", order: "snake" } }, "seed-1").board.draft!;
        expect([p.planning.length, p.faction.length, p.bonusTile.length, p.palaceTile.length]).toEqual([6, 4, 6, 4]);
    });
});

describe("全摆轮抽：拿完之后", () => {
    const done = draftAll(createGame(ALL, "seed-1"));
    const picks = done.board.draft!.picks;

    it("每人 5 类各拿到 1 个（含船厂技能板块），建立玩家", () => {
        for (const p of done.players) {
            expect(p.planning).toBe(picks[p.seat].planning);
            expect(p.faction).toBe(picks[p.seat].faction);
            expect(p.bonusTile).toBe(picks[p.seat].bonusTile);
            expect(p.palaceTile).toBe(picks[p.seat].palaceTile);
            // 船扩：轮抽里挑到的牌直接挂在玩家身上
            expect(p.shipSkill).toBe(picks[p.seat].shipSkill);
            expect(p.shipSkill).toBeDefined();
        }
    });
    it("剩下的回合奖励板块里随机抽 3 块放到场上，各 1 金币；没人拿过", () => {
        const taken = done.players.map((p) => p.bonusTile);
        expect(done.board.bonusTiles).toHaveLength(3);
        expect(new Set(done.board.bonusTiles.map((t) => t.id)).size).toBe(3);
        expect(done.board.bonusTiles.every((t) => t.coins === 1 && !taken.includes(t.id))).toBe(true);
        expect(done.board.draft!.bonusTile).toEqual([]);
    });
    it("场上的 3 块是随机抽的：同一个种子一样，换种子不一样（几个种子里总有不一样的）", () => {
        const onBoard = (seed: string) => draftAll(createGame(ALL, seed)).board.bonusTiles.map((t) => t.id).sort();
        expect(onBoard("seed-1")).toEqual(onBoard("seed-1"));
        const seeds = ["a", "b", "c", "d", "e", "f"].map(onBoard).map((ids) => ids.join());
        expect(new Set(seeds).size).toBeGreaterThan(1);
    });
    it("船厂技能板块在轮抽里就挑完了，所以下一步直接放初始工坊，接着能一直走到第 1 轮", () => {
        expect(done.pending[0].kind).toBe("initialWorkshop");
        // 3 个人各拿到 1 块，而且不是同一块
        expect(new Set(done.players.map((p) => p.shipSkill)).size).toBe(3);
        let state = done;
        while (state.phase === "setup") {
            const seat = state.pending[0].seat;
            state = applyMove(state, seat, getLegalMoves(state, seat)[0]).state;
        }
        expect(state.round).toBe(1);
    });
});

describe("逆序轮抽：后手玩家先拿", () => {
    const REVERSE: SetupOptions = { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "reverseSnake" } };
    const game = createGame(REVERSE, "seed-1");
    const [a, b, c] = game.turnOrder;

    it("顺序：每人 5 次，3-2-1-1-2-3-3-2-1-1-2-3-3-2-1（行动顺序最后的人先拿）", () => {
        expect(draftOrder(game)).toEqual([c, b, a, a, b, c, c, b, a, a, b, c, c, b, a]);
    });
    it("第一个决策：行动顺序最后的人先拿", () => {
        expect(game.pending[0]).toMatchObject({ kind: "draftPick", seat: c });
    });
    it("池子和普通轮抽一样（同一个种子摆出来的东西一样），只是拿的顺序不同", () => {
        const normal = createGame({ ...REVERSE, setupMode: { kind: "draft", order: "snake" } }, "seed-1");
        expect(game.board.draft).toEqual(normal.board.draft);
        expect(game.turnOrder).toEqual(normal.turnOrder);
    });
    it("拿完以后照常建立玩家；船厂技能板块已经在轮抽里拿到，直接放初始工坊，还是起始玩家先放", () => {
        const done = draftAll(game);
        expect(done.players).toHaveLength(3);
        expect(done.players.every((p) => p.shipSkill !== undefined)).toBe(true);
        expect(done.pending[0]).toMatchObject({ kind: "initialWorkshop", seat: a });
    });
    it("全摆轮抽也能逆序：7 块规划板都摆出来，后手先拿", () => {
        const all = createGame({ ...REVERSE, setupMode: { kind: "draft", order: "reverseSnake", all: true } }, "seed-1");
        expect(all.board.draft!.planning).toHaveLength(7);
        expect(all.pending[0].seat).toBe(all.turnOrder[2]);
    });
});
