// 熔岩族：照《实现计划-M7-1-地基》第 2.3 节的裁定表逐条测。
import { beforeAll, describe, expect, it } from "vitest";
import {
    ALL_PALACE_TILE_IDS, PALACE_TILE_ALWAYS, PLANNING_DISPLAYS, activePalace, applyMove, getLegalMoves, initialWorkshopOrder, innovationCost, invariantErrors,
    palaceTileDef, palaceTileIncome, pickRandomMove, validateMove,
    type GameEvent, type GameState, type Move, type PalaceTileId, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { registerCommunity } from "../src/index.ts";
import { answerAll, draftGame, firstFreeHome, placeAll, placeNext, randomFrom, seatOf, setsGame } from "./helpers.ts";

beforeAll(() => registerCommunity());

/** 放到只剩熔岩族的宫殿没放 */
function untilPalace(start: GameState): GameState {
    let state = start;
    while (!state.pending[0].id.startsWith("setup-late-")) state = placeNext(state).state;
    return state;
}

/** 固定组合开局：熔岩族、圣者、航海家；场上的宫殿板块换成 tiles */
const sets = (tiles?: PalaceTileId[], options: Partial<SetupOptions> = {}) => setsGame(["c-lava", "blessed", "navigators"], options, tiles);
/** 轮抽开局：熔岩族抽到宫殿板块 tile */
const draft = (tile: PalaceTileId, options: Partial<SetupOptions> = {}) =>
    draftGame([{ faction: "c-lava", palaceTile: tile }, { faction: "blessed" }, { faction: "navigators" }], options);

describe("熔岩族：开局", () => {
    it("银行 1 级、工程 1 级，手上多 1 个学者", () => {
        const state = draftGame([{ faction: "c-lava", planning: "plains" }, { faction: "blessed", planning: "swamp" }]);
        const lava = state.players[seatOf(state, "c-lava")];
        const display = PLANNING_DISPLAYS.plains;
        expect(lava.science).toEqual({
            banking: (display.startScience.banking ?? 0) + 1, law: display.startScience.law ?? 0,
            engineering: (display.startScience.engineering ?? 0) + 1, medicine: display.startScience.medicine ?? 0,
        });
        expect(lava.scholars).toBe((display.start.scholars ?? 0) + 1);
        expect(lava.scholars + lava.scholarsInSupply).toBe(7);
    });
    it("不放初始工坊：蛇形顺序里没有它", () => {
        const state = sets();
        const lava = seatOf(state, "c-lava");
        expect(initialWorkshopOrder(state)).not.toContain(lava);
        expect(initialWorkshopOrder(state)).toHaveLength(4);
    });
    it("别人都放完以后放宫殿：放在空的家园地形上，不能放弃，不能放在别的地形上", () => {
        const state = untilPalace(sets());
        const lava = seatOf(state, "c-lava");
        expect(state.pending).toEqual([{ id: `setup-late-${lava}-0`, seat: lava, kind: "placeBuilding", structure: "palace" }]);
        expect(Object.values(state.hexes).filter((h) => h.structure !== null)).toHaveLength(4); // 另外两人的 4 座工坊都放了
        const decide = (choice: Extract<Move, { t: "decide" }>["choice"]): Move => ({ t: "decide", id: state.pending[0].id, choice });
        expect(validateMove(state, lava, decide({ kind: "placeBuilding", skip: true }))).toBe("invalid-choice");
        const foreign = Object.keys(state.hexes).find((id) => state.hexes[id].terrain !== state.players[lava].homeTerrain && state.hexes[id].structure === null)!;
        expect(validateMove(state, lava, decide({ kind: "placeBuilding", hex: foreign }))).toBe("not-home-terrain");
        const home = getLegalMoves(state, lava);
        expect(home.length).toBeGreaterThan(3);
        expect(home.every((m) => m.t === "decide" && m.choice.kind === "placeBuilding" && "hex" in m.choice
            && state.hexes[m.choice.hex].terrain === state.players[lava].homeTerrain)).toBe(true);
    });
    it("放下以后：9 座工坊都还在规划板上，宫殿在地图上；不算建造（没人吸能，不得分）", () => {
        const before = untilPalace(sets());
        const lava = seatOf(before, "c-lava");
        const hex = firstFreeHome(before, lava);
        const { state, events } = placeNext(before);
        expect(events).toContainEqual({ type: "built", seat: lava, hex, structure: "palace" });
        expect(state.hexes[hex].structure).toEqual({ owner: lava, type: "palace", neutral: false, annex: false, city: null });
        expect(state.players[lava].buildingsLeft).toEqual({ workshop: 9, guild: 4, school: 3, university: 1, palace: 0, shipyard: 1 });
        expect(state.pending.some((d) => d.kind === "leech")).toBe(false);
        expect(state.players.map((p) => p.vp)).toEqual(before.players.map((p) => p.vp));
        expect(invariantErrors(state)).toEqual([]);
    });
    it("和奥马尔、僧侣同局：先官方的（塔、大学），再熔岩族的宫殿", () => {
        const start = setsGame(["omar", "monks", "c-lava"]);
        const omar = seatOf(start, "omar"), monks = seatOf(start, "monks"), lava = seatOf(start, "c-lava");
        const { placed } = placeAll(start);
        expect(placed.map((x) => [x.seat, x.structure])).toEqual([
            [omar, "workshop"], [omar, "workshop"], [omar, "tower"], [monks, "university"], [lava, "palace"],
        ]);
    });
    it("两个人都最后放东西时按行动顺序；整局只处理一次", () => {
        const start = setsGame(["blessed", "c-lava", "navigators"]);
        const lava = seatOf(start, "c-lava");
        const { state } = placeAll(start);
        expect(state.players[lava].ext).toEqual({ lavaPalace: true });
        expect(state.pending.filter((d) => d.kind === "palaceTile")).toHaveLength(1);
    });
});

describe("熔岩族：固定组合开局，宫殿一放下就选宫殿板块", () => {
    it("排在最前面的是选宫殿板块：场上有哪几块就能选哪几块；这时第 1 轮的收入还没发", () => {
        const before = untilPalace(sets([3, 9, 17]));
        const lava = seatOf(before, "c-lava");
        const { state, events } = placeNext(before);
        expect(state.pending[0]).toMatchObject({ seat: lava, kind: "palaceTile", options: [3, 9, 17] });
        expect(state.round).toBe(1);
        expect(state.phase).toBe("income");
        expect(events.some((e) => e.type === "resources" && e.reason === "income")).toBe(false);
        expect(state.players[lava].coins).toBe(before.players[lava].coins);
        const tiles = getLegalMoves(state, lava).flatMap((m) => (m.t === "decide" && m.choice.kind === "palaceTile" ? [m.choice.tile] : []));
        expect(tiles).toEqual([3, 9, 17]);
    });
    it("选了以后：板块归他、从场上拿走，建宫殿时的奖励马上给（17 号：10 分）", () => {
        const before = placeNext(untilPalace(sets([3, 9, 17]))).state;
        const lava = seatOf(before, "c-lava");
        const { state, events } = applyMove(before, lava, { t: "decide", id: before.pending[0].id, choice: { kind: "palaceTile", tile: 17 } });
        expect(state.players[lava].palaceTile).toBe(17);
        expect(activePalace(state.players[lava])).toBe(17);
        expect(state.board.palaceTilesAvailable).toEqual([3, 9]);
        expect(events).toContainEqual({ type: "tileTaken", seat: lava, tile: "17", kind: "palace" });
        expect(events).toContainEqual({ type: "resources", seat: lava, delta: { vp: 10 }, reason: "palaceBonus" });
        expect(state.players[lava].vp).toBe(before.players[lava].vp + 10);
    });
    it("板块的收入第 1 轮就有", () => {
        const before = placeNext(untilPalace(sets([3, 9, 17]))).state;
        const lava = seatOf(before, "c-lava");
        const taken = applyMove(before, lava, { t: "decide", id: before.pending[0].id, choice: { kind: "palaceTile", tile: 9 } });
        const { state, events } = answerAll(taken.state);
        const all = [...taken.events, ...events];
        const income = all.find((e) => e.type === "resources" && e.seat === lava && e.reason === "income") as Extract<GameEvent, { type: "resources" }>;
        const tileIncome = palaceTileIncome(9, state.options);
        expect(Object.keys(tileIncome).length).toBeGreaterThan(0);
        for (const [key, n] of Object.entries(tileIncome)) {
            if (typeof n === "number") expect((income.delta as Record<string, number>)[key]).toBeGreaterThanOrEqual(n);
        }
        expect(state.phase).toBe("actions");
    });
    it("研发创新板块：已经有宫殿，不用多付 5 金币", () => {
        const { state } = placeAll(sets());
        const lava = seatOf(state, "c-lava"), other = seatOf(state, "blessed");
        const space = state.board.innovationDisplay[0];
        expect(innovationCost(state.players[lava], space).coins).toBe(0);
        expect(innovationCost(state.players[other], space).coins).toBe(5);
    });
});

describe("熔岩族：轮抽开局，抽到的宫殿板块从开局就生效", () => {
    it("宫殿一放下，建宫殿时的奖励马上给（10 号：12 能量、2 本任选颜色的书），不用再选", () => {
        const before = untilPalace(draft(10));
        const lava = seatOf(before, "c-lava");
        expect(before.players[lava].palaceTile).toBe(10);
        expect(activePalace(before.players[lava])).toBeNull(); // 宫殿还没放
        const { state, events } = placeNext(before);
        expect(activePalace(state.players[lava])).toBe(10);
        expect(events).toContainEqual({ type: "resources", seat: lava, delta: { power: 12, books: { gray: 2 } }, reason: "palaceBonus" });
        expect(state.pending[0]).toMatchObject({ seat: lava, kind: "bookColor", count: 2 });
        expect(state.pending.some((d) => d.kind === "palaceTile")).toBe(false);
        expect(events.some((e) => e.type === "resources" && e.reason === "income")).toBe(false); // 书还没选，收入还没发
    });
    it("板块的收入第 1 轮就有", () => {
        const placed = placeNext(untilPalace(draft(9)));
        const lava = seatOf(placed.state, "c-lava");
        const { state, events } = answerAll(placed.state);
        const income = [...placed.events, ...events].find((e) => e.type === "resources" && e.seat === lava && e.reason === "income") as Extract<GameEvent, { type: "resources" }>;
        for (const [key, n] of Object.entries(palaceTileIncome(9, state.options))) {
            if (typeof n === "number") expect((income.delta as Record<string, number>)[key]).toBeGreaterThanOrEqual(n);
        }
    });
});

describe("熔岩族：每一块宫殿板块开局拿到都走得通", () => {
    /** 把开局拿到板块以后的决策都随机回应掉，再随机走 60 步，每一步检查不变量 */
    function runOn(start: GameState, label: string): GameState {
        const random = randomFrom(7);
        let state = start;
        for (let i = 0; i < 60 && state.phase !== "ended"; i++) {
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            const moves = getLegalMoves(state, seat);
            expect(moves.length, `${label} 第 ${i} 步：卡住了`).toBeGreaterThan(0);
            state = applyMove(state, seat, pickRandomMove(state, moves, random)).state;
            expect(invariantErrors(state), `${label} 第 ${i} 步`).toEqual([]);
        }
        return state;
    }
    const cases: [string, Partial<SetupOptions>][] = [
        ["官方", { expansion: true }],
        ["DIY 平衡", { expansion: true, diyBalance: true, diyTiles: true }],
    ];
    for (const [name, options] of cases) {
        it(`固定组合开局（${name}）：20 块各选一次`, () => {
            for (const tile of ALL_PALACE_TILE_IDS) {
                const others = ALL_PALACE_TILE_IDS.filter((t) => t !== tile).slice(0, 4); // 留几块给后面建宫殿的人
                const before = placeNext(untilPalace(sets([tile, ...others], options))).state;
                const lava: Seat = seatOf(before, "c-lava");
                const taken = applyMove(before, lava, { t: "decide", id: before.pending[0].id, choice: { kind: "palaceTile", tile } }).state;
                expect(taken.players[lava].palaceTile).toBe(tile);
                const after = runOn(taken, `${name} ${tile} 号`);
                expect(after.round).toBeGreaterThanOrEqual(1);
                expect(activePalace(after.players[lava])).toBe(tile);
            }
        });
        it(`轮抽开局（${name}）：19 块各抽一次（17 号轮抽时不摆出来）`, () => {
            for (const tile of ALL_PALACE_TILE_IDS.filter((t) => t !== PALACE_TILE_ALWAYS)) {
                const placed = placeNext(untilPalace(draft(tile, options))).state;
                const lava: Seat = seatOf(placed, "c-lava");
                expect(activePalace(placed.players[lava])).toBe(tile);
                const after = runOn(placed, `${name} ${tile} 号`);
                expect(activePalace(after.players[lava])).toBe(tile);
            }
        });
    }
    it("奖励里的铲子是开局的铲子：只能改造，不能顺带建工坊、不能另外买铲子（官方 15 号；DIY 的 4 号、15 号）", () => {
        // 只看宫殿板块给的（规划板开局送的铲子编号是 setup-spade 开头）
        const spades = (state: GameState, seat: Seat) => state.pending.filter((d) => d.seat === seat && d.kind === "spades" && d.id.startsWith("palace-"));
        // 固定组合、官方 15 号：2 把铲子
        const before = placeNext(untilPalace(sets([15, 1, 2, 3]))).state;
        const lava = seatOf(before, "c-lava");
        const taken = applyMove(before, lava, { t: "decide", id: before.pending[0].id, choice: { kind: "palaceTile", tile: 15 } }).state;
        expect(spades(taken, lava)).toMatchObject([{ spades: 2, canBuild: false }]);
        const builds = getLegalMoves(taken, lava).filter((m) => m.t === "decide" && m.choice.kind === "spades" && "build" in m.choice && m.choice.build);
        expect(builds).toEqual([]);
        expect(getLegalMoves(taken, lava).some((m) => m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice)).toBe(true); // 改造还是能做
        // 轮抽、DIY 4 号：1 把铲子；DIY 15 号：3 把
        const diy = { diyBalance: true, diyTiles: true };
        for (const [tile, n] of [[4, 1], [15, 3]] as const) {
            const placed = placeNext(untilPalace(draft(tile, diy))).state;
            expect(spades(placed, seatOf(placed, "c-lava"))).toMatchObject([{ spades: n, canBuild: false }]);
        }
    });
    it("到了行动阶段，宫殿板块特殊行动给的铲子照常能建工坊（2 号）", () => {
        const placed = placeNext(untilPalace(draft(2))).state;
        const lava = seatOf(placed, "c-lava");
        let state = answerAll(placed).state;
        expect(state.phase).toBe("actions");
        state = { ...state, turn: { seat: lava, mainActionDone: false, builtHexes: [] } };
        const special = getLegalMoves(state, lava).find((m) => m.t === "specialAction" && m.source.startsWith("palace"));
        expect(special).toBeDefined();
        const after = applyMove(state, lava, special!).state;
        expect(after.pending[0]).toMatchObject({ seat: lava, kind: "spades", spades: 2, canBuild: true });
    });
    it("建宫殿时要选东西的板块：选的决策排在熔岩族名下（官方 5 号拿能力板块）", () => {
        expect(palaceTileDef(5).bonusExtra).toBe("competency");
        const before = placeNext(untilPalace(sets([5, 1, 2, 3]))).state;
        const lava = seatOf(before, "c-lava");
        const { state } = applyMove(before, lava, { t: "decide", id: before.pending[0].id, choice: { kind: "palaceTile", tile: 5 } });
        expect(state.pending[0]).toMatchObject({ seat: lava, kind: "competency" });
    });
});
