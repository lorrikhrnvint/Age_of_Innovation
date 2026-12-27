// 过去与未来扩展 M6-1：扩展开关、扩展的内容进随机池、解锁（Lock Breaker）
import { describe, it, expect } from "vitest";
import {
    ALL_COMPETENCY_IDS, COMPETENCY_IDS, EXPANSION_COMPETENCY_IDS, SHIP_COMPETENCY_IDS, UNLOCKS_TOTAL,
    applyCityTile, applyCompetency, applyMove, createGame, getLegalMoves, unlocksLeft, validateMove,
    type Decision, type GameState, type Move,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer } from "./fixtures.ts";

const options = (expansion?: boolean) => ({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" as const }, expansion });

describe("扩展开关：开局摆放", () => {
    it("没开扩展：基础 12 种 + 船扩 7 种一起洗，展示区摆 12 种、额外底版摆 4 种；没有扩展的城市板块", () => {
        const g = createGame(options(), "m61");
        const grid = Object.values(g.board.competencyGrid).flat();
        expect(grid).toHaveLength(12);
        expect(new Set(grid).size).toBe(12);
        const extra = (g.board.extraCompetencySlots ?? []).map((s) => s.tile);
        expect(extra).toHaveLength(4);
        expect([...grid, ...extra, ...g.board.competenciesOut].sort()).toEqual([...COMPETENCY_IDS, ...SHIP_COMPETENCY_IDS].sort());
        expect(g.board.competenciesOut).toHaveLength(COMPETENCY_IDS.length + SHIP_COMPETENCY_IDS.length - 16);
        expect(Object.keys(g.board.cityTilesLeft)).not.toContain("unlock");
    });
    it("没开扩展：同一个种子开出来的局，和不写这个开关完全一样", () => {
        const { options: _a, ...without } = createGame(options(), "m61");
        const { options: _b, ...off } = createGame(options(false), "m61");
        expect(off).toEqual(without);
    });
    it("开了扩展：基础 + 扩展 + 船扩的能力板块一起洗，展示区摆 12 种、额外底版摆 4 种，剩下的 8 种记进 competenciesOut", () => {
        const g = createGame(options(true), "m61");
        const grid = Object.values(g.board.competencyGrid).flat();
        expect(grid).toHaveLength(12);
        const extra = (g.board.extraCompetencySlots ?? []).map((s) => s.tile);
        expect(extra).toHaveLength(4);
        expect([...grid, ...extra, ...g.board.competenciesOut].sort())
            .toEqual([...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS, ...SHIP_COMPETENCY_IDS].sort());
        expect(g.board.competenciesOut).toHaveLength(8);
        for (const id of g.board.competenciesOut) expect(g.board.competenciesLeft[id]).toBe(0);
        for (const id of [...grid, ...extra]) expect(g.board.competenciesLeft[id]).toBe(3);
    });
    it("开了扩展：扩展的城市板块 3 张", () => {
        expect(createGame(options(true), "m61").board.cityTilesLeft.unlock).toBe(3);
    });
    it("不同种子会拿掉不同的能力板块（扩展的有时摆出来、有时不摆）", () => {
        const outs = new Set(Array.from({ length: 30 }, (_, i) => createGame(options(true), `s${i}`).board.competenciesOut.join()));
        expect(outs.size).toBeGreaterThan(1);
    });
    it("ALL_COMPETENCY_IDS 是基础 + 扩展", () => {
        expect(ALL_COMPETENCY_IDS).toEqual([...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS]);
    });
});

describe("解锁：拿掉行动格上的叉", () => {
    const base = readyGame();
    const plains = seatOf(base, "plains"); // 哲学家：派系特殊行动"1 本任选颜色的书"
    const ready = (overrides: Partial<GameState["board"]> = {}, unlocks = 1): GameState => {
        const s = withPlayer(turnOf(base, plains), plains, { unlocks, power: [0, 0, 12] });
        return { ...s, board: { ...s.board, ...overrides } };
    };
    const unlockPower: Move = { t: "unlock", space: { kind: "power", id: "coins7" } };

    it("拿掉能量行动格的叉，这回合就能做这个能量行动", () => {
        const s = ready({ powerActionsUsed: ["coins7"] });
        expect(validateMove(s, plains, { t: "powerAction", id: "coins7" })).toBe("action-taken");
        expect(validateMove(s, plains, unlockPower)).toBeNull();
        const { state, events } = applyMove(s, plains, unlockPower);
        expect(state.board.powerActionsUsed).toEqual([]);
        expect(state.players[plains].unlocks).toBe(0);
        expect(state.turn!.unlockUsed).toBe(true);
        expect(events[0]).toEqual({ type: "unlockUsed", seat: plains, space: { kind: "power", id: "coins7" } });
        expect(validateMove(state, plains, { t: "powerAction", id: "coins7" })).toBeNull();
        // 做完又盖上叉
        expect(applyMove(state, plains, { t: "powerAction", id: "coins7" }).state.board.powerActionsUsed).toEqual(["coins7"]);
    });
    it("书本行动格：这局翻开的、盖着叉的才行", () => {
        const id = base.board.bookActions[0];
        const s = ready({ bookActionsUsed: [id] });
        const move: Move = { t: "unlock", space: { kind: "book", id } };
        expect(validateMove(s, plains, move)).toBeNull();
        expect(applyMove(s, plains, move).state.board.bookActionsUsed).toEqual([]);
        const notOut = (["power5", "levels2", "coins6", "freeGuild", "guildVp", "spade3"] as const).find((b) => !base.board.bookActions.includes(b))!;
        expect(validateMove(ready({ bookActionsUsed: [notOut] }), plains, { t: "unlock", space: { kind: "book", id: notOut } })).toBe("invalid-choice");
    });
    it("自己的特殊行动八边形：用过了才能拿掉叉", () => {
        const s = withPlayer(ready(), plains, { specialsUsed: ["faction"] });
        const move: Move = { t: "unlock", space: { kind: "special", source: "faction" } };
        expect(validateMove(s, plains, move)).toBeNull();
        const after = applyMove(s, plains, move).state;
        expect(after.players[plains].specialsUsed).toEqual([]);
        expect(validateMove(after, plains, { t: "specialAction", source: "faction" })).toBeNull();
        // 别人的特殊行动不算：这里看的是自己的 specialsUsed
        expect(validateMove(ready(), plains, move)).toBe("invalid-choice");
    });
    it("没盖叉的格不能解锁", () => {
        expect(validateMove(ready(), plains, unlockPower)).toBe("invalid-choice");
    });
    it("手上没有解锁不行", () => {
        expect(validateMove(ready({ powerActionsUsed: ["coins7"] }, 0), plains, unlockPower)).toBe("insufficient-resources");
    });
    it("每回合最多 1 个", () => {
        const s = ready({ powerActionsUsed: ["coins7", "tools2"] }, 2);
        const once = applyMove(s, plains, unlockPower).state;
        expect(validateMove(once, plains, { t: "unlock", space: { kind: "power", id: "tools2" } })).toBe("limit-reached");
    });
    it("主行动以后不行", () => {
        const s = ready({ powerActionsUsed: ["coins7"] });
        const done = applyMove(s, plains, { t: "powerAction", id: "tools2" }).state;
        expect(validateMove(done, plains, unlockPower)).toBe("main-action-done");
    });
    it("不是自己的回合不行", () => {
        const other = base.turnOrder.find((seat) => seat !== plains)!;
        const s = withPlayer(turnOf(base, other), plains, { unlocks: 1 });
        expect(validateMove({ ...s, board: { ...s.board, powerActionsUsed: ["coins7"] } }, plains, unlockPower)).toBe("not-your-turn");
    });
    it("getLegalMoves 列出能解锁的格", () => {
        const s = withPlayer(ready({ powerActionsUsed: ["coins7"] }), plains, { specialsUsed: ["faction"] });
        const unlocks = getLegalMoves(s, plains).filter((m) => m.t === "unlock");
        expect(unlocks).toEqual([
            { t: "unlock", space: { kind: "power", id: "coins7" } },
            { t: "unlock", space: { kind: "special", source: "faction" } },
        ]);
    });
});

describe("解锁的来源和公共储备", () => {
    const base = readyGame();
    const plains = seatOf(base, "plains");
    const cityDecision = (s: GameState): GameState => ({
        ...s,
        board: { ...s.board, cityTilesLeft: { ...s.board.cityTilesLeft, unlock: 3 } },
        pending: [{ id: "city-0", seat: plains, kind: "cityTile", cityId: -1, options: ["unlock"] } satisfies Decision],
    });

    it("城市板块「6 分 + 1 解锁」", () => {
        const s = cityDecision(base);
        const { state } = applyCityTile(s, plains, "unlock");
        expect(state.players[plains].unlocks).toBe(1);
        expect(state.players[plains].vp).toBe(base.players[plains].vp + 6);
        expect(state.players[plains].keys).toBe(base.players[plains].keys + 1);
        expect(state.board.cityTilesLeft.unlock).toBe(2);
    });
    it("能力板块「书和解锁」：1 解锁，再选 1 本书的颜色", () => {
        const s: GameState = {
            ...base,
            board: {
                ...base.board,
                competencyGrid: { ...base.board.competencyGrid, banking: ["bookUnlock", ...base.board.competencyGrid.banking.slice(1)] },
                competenciesLeft: { ...base.board.competenciesLeft, bookUnlock: 4 },
            },
            pending: [{ id: "c", seat: plains, kind: "competency", options: ["bookUnlock"] }],
        };
        const { state } = applyCompetency(s, plains, "bookUnlock");
        expect(state.players[plains].unlocks).toBe(1);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "bookColor", count: 1 });
    });
    it("储备只有 9 个：都在别人手上时，拿城市板块得不到解锁（分照拿）", () => {
        const others = base.players.filter((p) => p.seat !== plains);
        let s = cityDecision(base);
        s = withPlayer(s, others[0].seat, { unlocks: 5 });
        s = withPlayer(s, others[1].seat, { unlocks: UNLOCKS_TOTAL - 5 });
        expect(unlocksLeft(s)).toBe(0);
        const { state, events } = applyMove(s, plains, { t: "decide", id: "city-0", choice: { kind: "cityTile", tile: "unlock" } });
        expect(state.players[plains].unlocks).toBe(0);
        expect(state.players[plains].vp).toBe(base.players[plains].vp + 6);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { unlocks: -1 }, reason: "unlockSupply" });
        expect(unlocksLeft(state)).toBe(0);
    });
    it("用掉的解锁回到储备", () => {
        let s = withPlayer(turnOf(base, plains), plains, { unlocks: 1 });
        s = { ...s, board: { ...s.board, powerActionsUsed: ["coins7"] } };
        expect(unlocksLeft(s)).toBe(UNLOCKS_TOTAL - 1);
        const after = applyMove(s, plains, { t: "unlock", space: { kind: "power", id: "coins7" } }).state;
        expect(unlocksLeft(after)).toBe(UNLOCKS_TOTAL);
    });
});
