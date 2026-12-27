// 船扩：码头标记（锚）——开局放、建出临河建筑补放、临河船厂自动、码头能下水哪几格
import { describe, it, expect } from "vitest";
import {
    applyMove, canGetShip, dockOptions, dockRiverHexes, dockHex,
    type GameState, type HexId, type Move, type Seat,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

/** 沼泽开局（座位 0）的初始工坊是 C7、A10；C7 挨着 C8 那条河，刚好一座临河建筑 */
const swampSeat = (state: GameState): Seat => seatOf(state, "swamp");

/** 把某位玩家的建筑全清掉，当他在版图上还什么都没有 */
function clearAll(state: GameState, seat: Seat): GameState {
    const hexes = Object.fromEntries(Object.entries(state.hexes).map(([id, h]) => [id, h.structure?.owner === seat ? { ...h, structure: null } : h]));
    return { ...state, hexes };
}

/** 沼泽玩家（有建筑、有码头）的回合 */
function swampTurn(): GameState {
    const state = readyGame();
    return turnOf(state, swampSeat(state));
}

/** 沼泽玩家版图上清空、码头还没放的回合 */
function bare(): GameState {
    const state = swampTurn();
    return withPlayer(clearAll(state, state.turn!.seat), state.turn!.seat, { dock: undefined });
}

function play(state: GameState, move: Move): GameState {
    return applyMove(state, state.turn!.seat, move).state;
}

describe("码头标记：开局自动放", () => {
    it("初始建筑里正好有一座临河：开局结束就有码头了", () => {
        const state = readyGame();
        expect(state.players[swampSeat(state)].dock).toBe("C7");
    });
    it("一座临河建筑都没有的人开局没有码头", () => {
        const state = bare();
        expect(dockOptions(state, state.turn!.seat)).toEqual([]);
        expect(canGetShip(state, state.turn!.seat)).toBe(false);
    });
});

describe("码头标记：建出第一座临河建筑时补放", () => {
    it("建好一座临河建筑，这一步结束就有码头了", () => {
        const state = bare();
        const seat = state.turn!.seat;
        const before = withStructure(state, "E9", seat, "workshop"); // E9 挨着 D9 那条河
        const after = play(before, { t: "upgrade", hex: "E9", to: "guild" });
        expect(after.players[seat].dock).toBe("E9");
    });
    it("建的不是临河建筑就不会有码头", () => {
        const state = bare();
        const seat = state.turn!.seat;
        const before = withStructure(state, "C6", seat, "workshop"); // C6 四周没有河
        const after = play(before, { t: "upgrade", hex: "C6", to: "guild" });
        expect(after.players[seat].dock).toBeUndefined();
    });
    it("临河的船厂自动拿到码头（即使还没建别的临河建筑）", () => {
        const state = bare();
        const seat = state.turn!.seat;
        const before = withStructure(state, "E9", seat, "guild");
        const after = play(before, { t: "upgrade", hex: "E9", to: "shipyard" });
        expect(after.players[seat].dock).toBe("E9");
        expect(dockHex(after, after.players[seat])).toBe("E9");
        expect(canGetShip(after, seat)).toBe(true);
    });
});

describe("码头标记：下水能放哪几格", () => {
    it("码头相邻的河流格才能放船", () => {
        const state = bare();
        const seat = state.turn!.seat;
        const docked = withStructure(withPlayer(state, seat, { dock: "E9" }), "E9", seat, "guild");
        const rivers = dockRiverHexes(docked, seat);
        expect(rivers).toContain("D9");
        for (const hex of rivers) expect(docked.hexes[hex]?.structure ?? null).toBeNull();
    });
    it("没有码头也没有船坞：拿不到帆船", () => {
        const state = bare();
        const seat = state.turn!.seat;
        const none = withPlayer(state, seat, {
            dock: undefined,
            buildingsLeft: { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 },
        });
        expect(canGetShip(none, seat)).toBe(false);
        expect(dockRiverHexes(none, seat)).toEqual([]);
    });
});
