// 蜥蜴：组成城市以后，再来一次改造并建造：1 把免费铲子（不够再用工具买），建工坊不花钱（DIY 版先拿 3 能量）
import { describe, it, expect } from "vitest";
import {
    TOOLS_PER_SPADE, applyMove, factionTriggers, isInReach, terrainDistance, validateMove,
    type GameEvent, type GameState, type HexId, type Terrain,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");
// 平原换成蜥蜴；城市 0 刚组成，队列里排着它的选城市板块
const game: GameState = {
    ...withPlayer(turnOf(base, plains), plains, { faction: "lizards", power: [5, 7, 0] }),
    pending: [{ id: "city-0", seat: plains, kind: "cityTile", cityId: 0, options: ["coins"] }],
};
const founded: GameEvent = { type: "cityFounded", seat: plains, cityId: 0, hexes: ["C6"] };
const diy = (s: GameState): GameState => ({ ...s, options: { ...s.options, diyBalance: true } });

describe("蜥蜴组成城市以后", () => {
    it("选完城市板块：再来一次改造并建造（1 把免费铲子，建工坊不花钱）", () => {
        const { state } = factionTriggers(game, [founded]);
        expect(state.pending.slice(1)).toEqual([
            { id: expect.any(String), seat: plains, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true },
        ]);
    });
    it("官方版没有能量；DIY 版马上拿 3 能量", () => {
        expect(factionTriggers(game, [founded]).state.players[plains].power).toEqual([5, 7, 0]);
        const { state, events } = factionTriggers(diy(game), [founded]);
        expect(state.players[plains].power).toEqual([2, 10, 0]);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { power: 3 }, reason: "faction" });
    });
    it("别的派系组成城市不拿", () => {
        expect(factionTriggers(game, [{ ...founded, seat: swamp }]).state.pending).toEqual(game.pending);
    });
});

describe("这一次改造并建造", () => {
    /** 离平原差 n 铲的地形 */
    const away = (n: number): Terrain => (["plains", "swamp", "lake", "forest", "mountain", "wasteland", "desert"] as Terrain[])
        .find((t) => terrainDistance(t, "plains") === n)!;
    /** D5 挨着平原玩家的 C6：把它改成 terrain，队列里只有这一次的免费铲子 */
    const at = (terrain: Terrain): GameState => ({
        ...game,
        hexes: { ...game.hexes, D5: { ...game.hexes.D5, terrain } },
        pending: [{ id: "s", seat: plains, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true }],
    });
    const use = (hex: HexId, build: boolean) => ({ t: "decide", id: "s", choice: { kind: "spades", hex, build } }) as const;
    const p = game.players[plains];

    it("差 1 铲：用免费铲子改好，建工坊一个钱都不花；工坊从规划板上拿走", () => {
        const s = at(away(1));
        const { state, events } = applyMove(s, plains, use("D5", true));
        expect(state.hexes.D5).toMatchObject({ terrain: "plains", structure: { owner: plains, type: "workshop", neutral: false } });
        expect(state.players[plains]).toMatchObject({ coins: p.coins, tools: p.tools, buildingsLeft: { workshop: p.buildingsLeft.workshop - 1 } });
        expect(state.turn!.builtHexes).toContain("D5");
        expect(events).toContainEqual({ type: "built", seat: plains, hex: "D5", structure: "workshop" });
        expect(state.pending).toEqual([]);
    });
    it("差 2 铲：另 1 铲用工具买，工坊还是不花钱", () => {
        const { state } = applyMove(at(away(2)), plains, use("D5", true));
        expect(state.players[plains].tools).toBe(p.tools - TOOLS_PER_SPADE[p.terraforming]);
        expect(state.players[plains].coins).toBe(p.coins);
    });
    it("铲子还没用：可以直接在家园地形上建免费工坊，铲子就放弃了；只改造（不建）家园地形不行", () => {
        const s = at("plains");
        expect(validateMove(s, plains, use("D5", false))).toBe("invalid-choice");
        expect(validateMove(s, plains, use("D5", true))).toBeNull();
        const { state, events } = applyMove(s, plains, use("D5", true));
        expect(state.hexes.D5.structure).toMatchObject({ owner: plains, type: "workshop", neutral: false });
        expect(events.some((e) => e.type === "terraformed")).toBe(false);
        expect(state.players[plains]).toMatchObject({ coins: p.coins, tools: p.tools, buildingsLeft: { workshop: p.buildingsLeft.workshop - 1 } });
        expect(state.turn!.builtHexes).toContain("D5");
        expect(state.pending).toEqual([]); // 铲子放弃了
    });
    it("放弃铲子：免费工坊还在，接着建在家园地形上（不花钱）；再放弃就什么都不要了", () => {
        const s = at("plains");
        const { state } = applyMove(s, plains, { t: "decide", id: "s", choice: { kind: "spades", skip: true } });
        expect(state.pending).toEqual([{ id: "s-rest", seat: plains, kind: "spades", spades: 0, canBuild: true, freeWorkshop: true }]);
        const build = { t: "decide", id: "s-rest", choice: { kind: "spades", hex: "D5", build: true } } as const;
        const { state: after, events } = applyMove(state, plains, build);
        expect(after.hexes.D5.structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(events.some((e) => e.type === "terraformed")).toBe(false);
        expect(after.players[plains]).toMatchObject({ coins: p.coins, tools: p.tools });
        expect(after.pending).toEqual([]);
        const skipped = applyMove(state, plains, { t: "decide", id: "s-rest", choice: { kind: "spades", skip: true } }).state;
        expect(skipped.pending).toEqual([]);
    });
    it("先用铲子改造、不建：免费工坊留着，可以建在可达范围内任意一格家园地形上（不花钱）", () => {
        const s: GameState = { ...at(away(1)), hexes: { ...at(away(1)).hexes, D6: { ...game.hexes.D6, terrain: "plains" } } };
        const { state } = applyMove(s, plains, use("D5", false));
        expect(state.hexes.D5.terrain).toBe("plains");
        expect(state.pending).toEqual([{ id: "s-rest", seat: plains, kind: "spades", spades: 0, canBuild: true, freeWorkshop: true }]);
        const again = (hex: HexId, build: boolean) => ({ t: "decide", id: "s-rest", choice: { kind: "spades", hex, build } }) as const;
        expect(validateMove(state, plains, again("D6", true))).toBeNull();
        expect(validateMove(state, plains, again("D5", true))).toBeNull();
        expect(validateMove(state, plains, again("C5", true))).toBe("invalid-choice"); // 不是家园地形：铲子已经用掉了
        expect(validateMove(state, plains, again("D6", false))).toBe("invalid-choice");
        const { state: after } = applyMove(state, plains, again("D6", true));
        expect(after.hexes.D6.structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(after.players[plains]).toMatchObject({ coins: p.coins, tools: p.tools });
        expect(after.pending).toEqual([]);
        expect(validateMove(state, plains, { t: "decide", id: "s-rest", choice: { kind: "spades", skip: true } })).toBeNull();
    });
    it("只改造不建也行；够不着的格子：not-in-reach；也可以放弃", () => {
        expect(validateMove(at(away(1)), plains, use("D5", false))).toBeNull();
        const far = Object.keys(game.hexes).find((h) => game.hexes[h].structure === null && !isInReach(game, plains, h)
            && terrainDistance(game.hexes[h].terrain, "plains") > 0)!;
        expect(validateMove(at(away(1)), plains, use(far, true))).toBe("not-in-reach");
        expect(validateMove(at(away(1)), plains, { t: "decide", id: "s", choice: { kind: "spades", skip: true } })).toBeNull();
    });
    it("平常的免费铲子还是不能在家园地形上用", () => {
        const s: GameState = { ...at("plains"), pending: [{ id: "s", seat: plains, kind: "spades", spades: 1, canBuild: true }] };
        expect(validateMove(s, plains, use("D5", true))).toBe("invalid-choice");
    });
});
