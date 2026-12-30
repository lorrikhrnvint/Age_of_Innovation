// 过去与未来扩展 M6-2：时间旅行（Chrono Projection）
import { describe, it, expect } from "vitest";
import {
    ALL_BONUS_TILE_IDS, BONUS_TILE_IDS, CHRONO_TOTAL, EXPANSION_BONUS_TILE_IDS, REBUILD_BONUS_TILE_IDS, SHIP_BONUS_TILE_IDS,
    applyCompetency, applyMove, bridgeOptions, chronoLeft, chronoOptions, createGame, finalScores, geometryOf,
    getLegalMoves, isInReach, largestArea, neighbors, terrainDistance, validateMove,
    type Decision, type GameState, type HexId, type Move, type Seat,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1
const swamp = seatOf(base, "swamp");   // 工坊在 C7（和 C6 相邻）、A10
const geo = geometryOf(base);
const land = (id: HexId) => base.hexes[id] !== undefined;
const landNeighbors = (s: GameState, id: HexId) => neighbors(geo, id).filter(land).filter((n) => s.hexes[n].structure === null);

/** 轮到 plains，资源给够；可以再改几个字段 */
function ready(overrides: Partial<GameState["players"][number]> = {}, s: GameState = base): GameState {
    return withPlayer(turnOf(s, plains), plains, { coins: 30, tools: 30, power: [0, 0, 12], ...overrides });
}

/** 队列最前面排一个放时间旅行板块的决策 */
function withChronoDecision(s: GameState, seat: Seat = plains): GameState {
    const d: Decision = { id: "chrono-test", seat, kind: "chrono" };
    return { ...s, pending: [d, ...s.pending] };
}
const place = (hex: HexId): Move => ({ t: "decide", id: "chrono-test", choice: { kind: "chrono", hex } });
const skip: Move = { t: "decide", id: "chrono-test", choice: { kind: "chrono", skip: true } };

/** 直接在 hex 上放一个时间旅行板块（学者从供应区拿） */
function withChrono(s: GameState, hex: HexId, seat: Seat = plains): GameState {
    const after = { ...s, hexes: { ...s.hexes, [hex]: { ...s.hexes[hex], chrono: seat } } };
    return withPlayer(after, seat, { scholarsInSupply: s.players[seat].scholarsInSupply - 1 });
}

/**
 * 找一组格子：X 在 plains 的可达范围内、是空的；Y 和 X 相邻、是空的，但不在 plains 的可达范围内；
 * Z 和 X 相邻、是空的、不挨着 Y、也不挨着 plains 的建筑（放 swamp 的建筑，测吸能）
 */
function findXYZ(s: GameState): { x: HexId; y: HexId; z: HexId } {
    for (const x of Object.keys(s.hexes).sort()) {
        if (s.hexes[x].structure !== null || !isInReach(s, plains, x)) continue;
        for (const y of landNeighbors(s, x)) {
            if (isInReach(s, plains, y)) continue;
            const z = landNeighbors(s, x).find((n) => n !== y && !neighbors(geo, n).includes(y) && !isInReach(s, plains, n));
            if (z !== undefined) return { x, y, z };
        }
    }
    throw new Error("找不到合适的格子");
}
const { x: X, y: Y, z: Z } = findXYZ(ready());

describe("开局：扩展的回合奖励板块", () => {
    const opts = (expansion: boolean, setupMode: Parameters<typeof createGame>[0]["setupMode"]) =>
        ({ playerCount: 3, mapId: "aoi-base", setupMode, ...(expansion ? { expansion } : {}) });
    it("没开扩展：回合奖励板块是基础的 10 种，加上船扩的 7 种（77 版起一起洗）", () => {
        const g = createGame(opts(false, { kind: "draft", order: "snake", all: true }), "m62");
        expect(g.board.draft!.bonusTile).toEqual([...BONUS_TILE_IDS, ...SHIP_BONUS_TILE_IDS]);
    });
    it("开了扩展、全摆轮抽：扩展的回合奖励板块也摆出来", () => {
        const g = createGame(opts(true, { kind: "draft", order: "snake", all: true }), "m62");
        // 拆城与重建那 7 块要另开"拆城与重建"开关才进来（和船扩互斥），这套只是开过去与未来
        expect(g.board.draft!.bonusTile).toEqual(ALL_BONUS_TILE_IDS.filter((id) => !REBUILD_BONUS_TILE_IDS.includes(id)));
        expect(g.board.draft!.bonusTile).toContain("timeTravelAction");
    });
    it("开了扩展、固定组合：7 组各 1 块，场上还是 3 块；有时能抽到时间旅行", () => {
        let seen = false;
        for (let i = 0; i < 30; i++) {
            const g = createGame(opts(true, { kind: "sets" }), `m62-${i}`);
            expect(g.board.bonusTiles).toHaveLength(3);
            const used = [...g.board.setupSets.map((s) => s.bonusTile), ...g.board.bonusTiles.map((b) => b.id)];
            expect(new Set(used).size).toBe(10);
            if (used.includes("timeTravelAction")) seen = true;
        }
        expect(seen).toBe(true);
        expect(EXPANSION_BONUS_TILE_IDS).toContain("timeTravelAction");
    });
});

describe("拿到时间旅行板块", () => {
    it("回合奖励板块的特殊行动：排一个放板块的决策", () => {
        const s = withPlayer(ready(), plains, { bonusTile: "timeTravelAction" });
        const move: Move = { t: "specialAction", source: "bonus:timeTravelAction" };
        expect(validateMove(s, plains, move)).toBeNull();
        const { state } = applyMove(s, plains, move);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "chrono" });
        expect(state.turn!.mainActionDone).toBe(true);
    });
    it("能力板块：6 能量、1 工具，再排一个放板块的决策", () => {
        const s = ready({ competencies: [] });
        const board = { ...s.board, competencyGrid: { ...s.board.competencyGrid, banking: ["timeTravelPowerTool" as const, ...s.board.competencyGrid.banking.slice(1)] }, competenciesLeft: { ...s.board.competenciesLeft, timeTravelPowerTool: 4 } };
        const withTile: GameState = { ...s, board, pending: [{ id: "c", seat: plains, kind: "competency", options: ["timeTravelPowerTool"] }] };
        const { state, events } = applyCompetency(withTile, plains, "timeTravelPowerTool");
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { power: 6, tools: 1 }, reason: "competencyBonus" });
        expect(state.players[plains].tools).toBe(s.players[plains].tools + 1);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "chrono" });
    });
});

describe("放时间旅行板块", () => {
    it("放在可达范围内的空格子上：供应区的学者放上去，不算建造", () => {
        const s = withChronoDecision(ready());
        const supply = s.players[plains].scholarsInSupply;
        expect(validateMove(s, plains, place(X))).toBeNull();
        const { state, events } = applyMove(s, plains, place(X));
        expect(state.hexes[X].chrono).toBe(plains);
        expect(state.hexes[X].structure).toBeNull();
        expect(state.players[plains].scholarsInSupply).toBe(supply - 1);
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars); // 手上的学者不变
        expect(events).toContainEqual({ type: "chronoPlaced", seat: plains, hex: X });
        expect(state.turn!.builtHexes).toEqual([]); // 不算建造：结束回合时没人吸能
        expect(chronoLeft(state)).toBe(CHRONO_TOTAL - 1);
    });
    it("不能放：够不着、有建筑、已经有时间旅行板块", () => {
        const s = withChronoDecision(ready());
        expect(validateMove(s, plains, place(Y))).toBe("not-in-reach");
        expect(validateMove(s, plains, place("C7"))).toBe("hex-occupied");
        expect(validateMove(withChrono(s, X, swamp), plains, place(X))).toBe("hex-occupied");
    });
    it("供应区没有学者、或者 9 个都放出去了：放不了，可以跳过", () => {
        const noScholar = withChronoDecision(ready({ scholarsInSupply: 0 }));
        expect(validateMove(noScholar, plains, place(X))).toBe("insufficient-resources");
        expect(validateMove(noScholar, plains, skip)).toBeNull();
        expect(chronoOptions(noScholar, plains)).toEqual([]);

        let full = ready();
        const far = Object.keys(full.hexes).filter((h) => full.hexes[h].structure === null && h !== X).slice(0, CHRONO_TOTAL);
        for (const h of far) full = { ...full, hexes: { ...full.hexes, [h]: { ...full.hexes[h], chrono: swamp } } };
        const s = withChronoDecision(full);
        expect(chronoLeft(s)).toBe(0);
        expect(validateMove(s, plains, place(X))).toBe("tile-unavailable");
        expect(validateMove(s, plains, skip)).toBeNull();
        const after = applyMove(s, plains, skip).state;
        expect(after.pending.some((d) => d.kind === "chrono")).toBe(false);
    });
    it("有能放的格子时不能跳过；合法指令里列出能放的格子", () => {
        const s = withChronoDecision(ready());
        expect(validateMove(s, plains, skip)).toBe("invalid-choice");
        const legal = getLegalMoves(s, plains);
        expect(legal).toContainEqual(place(X));
        expect(legal).not.toContainEqual(skip);
        expect(legal).not.toContainEqual(place(Y));
    });
    it("从自己的时间旅行板块往外也算可达范围：可以再放到更远的地方", () => {
        const s = withChronoDecision(withChrono(ready(), X));
        expect(validateMove(s, plains, place(Y))).toBeNull();
    });
});

describe("时间旅行板块占着格子", () => {
    const s = withChrono(ready(), X);
    const swampTurn = withPlayer(turnOf(withStructure(s, Z, swamp, "workshop"), swamp), swamp, { coins: 30, tools: 30 });
    it("别人不能改造、建造", () => {
        expect(isInReach(swampTurn, swamp, X)).toBe(true);
        expect(validateMove(swampTurn, swamp, { t: "terraformAndBuild", hex: X, spades: 1, build: false })).toBe("hex-occupied");
        expect(getLegalMoves(swampTurn, swamp).some((m) => m.t === "terraformAndBuild" && m.hex === X)).toBe(false);
    });
    it("别人不能用免费铲子、放中立建筑、放建筑", () => {
        const decisions: [Decision, Move][] = [
            [{ id: "d", seat: swamp, kind: "spades", spades: 3, canBuild: true }, { t: "decide", id: "d", choice: { kind: "spades", hex: X, build: false } }],
            [{ id: "d", seat: swamp, kind: "neutralBuilding", structure: "tower" }, { t: "decide", id: "d", choice: { kind: "neutralBuilding", hex: X } }],
            [{ id: "d", seat: swamp, kind: "placeBuilding", structure: "guild" }, { t: "decide", id: "d", choice: { kind: "placeBuilding", hex: X } }],
        ];
        for (const [d, move] of decisions) {
            const t = { ...swampTurn, hexes: { ...swampTurn.hexes, [X]: { ...swampTurn.hexes[X], terrain: "swamp" as const } }, pending: [d] };
            expect(validateMove(t, swamp, move), d.kind).toBe("hex-occupied");
        }
    });
    it("别人不能再在上面放时间旅行板块", () => {
        expect(validateMove(withChronoDecision(swampTurn, swamp), swamp, place(X))).toBe("hex-occupied");
    });
    it("它不是建筑：不让旁边的人吸能，不算座数", () => {
        expect(largestArea(s, plains)).toBe(largestArea(ready(), plains));
    });
});

describe("规则书的例子：借时间旅行板块建工坊，再在它上面建", () => {
    it("放板块 → 借它在旁边建工坊 → 在板块上建工坊，学者回到手上，旁边的人这时才吸能", () => {
        // 第 1 回合：用回合奖励的特殊行动放到 X
        let s = withPlayer(ready(), plains, { bonusTile: "timeTravelAction" });
        s = withStructure(s, Z, swamp, "workshop");
        s = applyMove(s, plains, { t: "specialAction", source: "bonus:timeTravelAction" }).state;
        s = applyMove(s, plains, { t: "decide", id: s.pending[0].id, choice: { kind: "chrono", hex: X } }).state;
        let ended = applyMove(s, plains, { t: "endTurn" });
        // 放板块不算建造：没人吸能（工坊只给 1 能量，吸能直接自动接受，所以看事件）
        expect(leeched(ended)).toBe(false);
        const scholars = s.players[plains].scholars;

        // 第 2 回合：Y 本来够不着，借 X 上的板块就够得着了
        s = ready({}, ended.state);
        const yMove: Move = { t: "terraformAndBuild", hex: Y, spades: spadesTo(s, Y), build: true };
        expect(validateMove(s, plains, yMove)).toBeNull();
        s = applyMove(s, plains, yMove).state;
        expect(s.hexes[Y].structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(s.hexes[X].chrono).toBe(plains); // 板块还在

        // 第 3 回合：1 把免费铲子 + 付工具，在 X 上改造并建工坊
        s = ready({}, { ...s, pending: [] });
        s = { ...s, pending: [{ id: "free", seat: plains, kind: "spades", spades: 1, canBuild: true }] };
        const onX: Move = { t: "decide", id: "free", choice: { kind: "spades", hex: X, build: true } };
        expect(validateMove(s, plains, onX)).toBeNull();
        const built = applyMove(s, plains, onX);
        s = built.state;
        expect(s.hexes[X].structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(s.hexes[X].chrono).toBeUndefined();
        expect(s.players[plains].scholars).toBe(scholars + 1); // 学者回到手上，不回供应区
        expect(built.events).toContainEqual({ type: "chronoResolved", seat: plains, hex: X });
        expect(chronoLeft(s)).toBe(CHRONO_TOTAL);
        s = { ...s, turn: { ...s.turn!, mainActionDone: true } };
        ended = applyMove(s, plains, { t: "endTurn" });
        expect(leeched(ended)).toBe(true); // 这时才吸能
    });
    it("主行动改造并建造在自己的板块上：同样拿回学者", () => {
        const s = withChrono(ready(), X);
        const move: Move = { t: "terraformAndBuild", hex: X, spades: spadesTo(s, X), build: true };
        expect(validateMove(s, plains, move)).toBeNull();
        const { state } = applyMove(s, plains, move);
        expect(state.hexes[X].chrono).toBeUndefined();
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars + 1);
    });
    it("只改造不建：板块还留着", () => {
        const s = withChrono(ready(), X);
        if (spadesTo(s, X) === 0) return; // X 已经是平原，没得改
        const { state } = applyMove(s, plains, { t: "terraformAndBuild", hex: X, spades: 1, build: false });
        expect(state.hexes[X].chrono).toBe(plains);
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars);
    });
    it("放中立建筑在自己的板块上：同样拿回学者", () => {
        const s = { ...withChrono(ready(), X), pending: [{ id: "n", seat: plains, kind: "neutralBuilding", structure: "tower" } as Decision] };
        const move: Move = { t: "decide", id: "n", choice: { kind: "neutralBuilding", hex: X } };
        expect(validateMove(s, plains, move)).toBeNull();
        const { state } = applyMove(s, plains, move);
        expect(state.hexes[X]).toEqual({ terrain: "plains", structure: { owner: plains, type: "tower", neutral: true, annex: false, city: null } });
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars + 1);
    });
});

describe("可达范围、桥、终局", () => {
    it("可以建连到自己的时间旅行板块的桥", () => {
        const s = withChrono(ready(), X);
        const fromX = bridgeOptions(s, plains).filter((b) => b.a === X || b.b === X);
        const before = bridgeOptions(ready(), plains).filter((b) => b.a === X || b.b === X);
        expect(fromX.length).toBeGreaterThanOrEqual(before.length);
    });
    it("终局区域：时间旅行板块能把两片建筑连起来，但自己不算一座", () => {
        // Y 上放一座 plains 的工坊：本来和别的建筑连不上；X 放上板块就连上了
        const withY = withStructure(ready(), Y, plains, "workshop");
        const apart = largestArea(withY, plains);
        const joined = largestArea(withChrono(withY, X), plains);
        expect(joined).toBe(apart + 1);
    });
    it("终局：每个还在版图上的时间旅行板块扣 5 分；没开扩展时没有这一项", () => {
        const s = withChrono(withChrono(ready(), X), Y);
        const off = finalScores(s)[plains];
        expect(off.breakdown.chrono).toBeUndefined();
        const on = finalScores({ ...s, options: { ...s.options, expansion: true } })[plains];
        expect(on.breakdown.chrono).toBe(-10);
        expect(on.total).toBe(off.total - 10);
    });
});

/** swamp 吸能了没有：排了吸能决策，或者只拿 1 能量直接自动接受了 */
function leeched(r: { state: GameState; events: { type: string; seat?: Seat }[] }): boolean {
    return r.state.pending.some((d) => d.kind === "leech" && d.seat === swamp) || r.events.some((e) => e.type === "leech" && e.seat === swamp);
}

/** 把 hex 改成 plains 的家园地形要几把铲子 */
function spadesTo(s: GameState, hex: HexId): number {
    return terrainDistance(s.hexes[hex].terrain, s.players[plains].homeTerrain);
}
