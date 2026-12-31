// 时空行者（DIY）：开局 2 经济学；八边形特殊行动一大轮 1 次、占主行动、做完盖叉：
// 把自己的一座建筑搬到任意一格空置的原生地形上（不算建造、别人不吸能量）；
// 从拿过城市奖励片的城里搬走建筑时——剩下的分成好几块可以挑一块移出城市，只剩一块则重新过一遍组城判定。
import { afterAll, describe, expect, it } from "vitest";
import {
    CITY_TILES, applyMove, clearFactions, factionModule, geometryOf, getLegalMoves, neighbors,
    type CityTileId, type FactionId, type GameState, type HexId, type Move, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 时空行者：2 经济学 + 搬建筑 */
const TW: FactionRecord = {
    ...blank("时空行者"),
    startScience: { banking: 2 },
    abilities: [{ item: "timeWalker", params: {} }],
};

function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = registerRecord(TW);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    return { state: answerAll(placeAll(made).state).state, seat, id };
}

/** 一格上放一座自己的建筑（地形改成自己的家园地形） */
function place(state: GameState, hex: HexId, seat: Seat, type: Structure["type"], city: number | null = null): GameState {
    const structure: Structure = { owner: seat, type, neutral: false, annex: false, city };
    return {
        ...state,
        hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: state.players[seat].homeTerrain, structure } },
    };
}

/** 连着 rowOf 往后接一格陆地，凑出 5 格连着的地 */
function five(state: GameState): HexId[] {
    const row = rowOf(state);
    const more = neighbors(geometryOf(state), row[row.length - 1]).find((id) => state.hexes[id] !== undefined && !row.includes(id));
    if (more === undefined) throw new Error("走不出 5 块连着的陆地");
    return [...row, more];
}

/** 现在能搬哪几座（引擎列出来的行动选项） */
function movableHexes(state: GameState, seat: Seat): HexId[] {
    return getLegalMoves(state, seat)
        .filter((m): m is Extract<Move, { t: "factionAction" }> => m.t === "factionAction" && m.action === "timeWalkerMove")
        .map((m) => (m.args as { from: HexId }).from);
}

/** 某条决策现在有哪些选项（引擎列出来的合法回应） */
function chooses<T>(state: GameState, seat: Seat, id: string): T[] {
    return getLegalMoves(state, seat)
        .filter((m): m is Extract<Move, { t: "decide" }> => m.t === "decide" && m.id === id)
        .map((m) => (m.choice as unknown as T));
}

/** 搬一座：挑 from，再挑 to */
function move(state: GameState, seat: Seat, from: HexId, to: HexId): GameState {
    const picked = applyMove(state, seat, { t: "factionAction", action: "timeWalkerMove", args: { from } }).state;
    const d = picked.pending[0];
    return applyMove(picked, seat, { t: "decide", id: d.id, choice: { kind: "faction", value: { to } } }).state;
}

describe("时空行者：开局、能搬什么", () => {
    it("开局 2 经济学", () => {
        const { state, seat, id } = board();
        expect(state.players[seat].science.banking).toBe(2);
        expect(factionModule(id)?.actions).toBeTypeOf("function");
    });

    it("只能搬自己的建筑（塔楼不算），目标只列空置的原生地形格", () => {
        const { state, seat } = board();
        const row = rowOf(state);
        const next = turnOf(place(state, row[0], seat, "guild"), seat);
        const rival = next.players.find((p) => p.seat !== seat)!;
        // 别人家的一格（在它的家园地形上）不能搬
        const theirs = Object.keys(next.hexes).find((id) => next.hexes[id].structure === null && next.hexes[id].terrain === rival.homeTerrain);
        expect(movableHexes(next, seat)).toContain(row[0]);
        if (theirs !== undefined) expect(movableHexes(next, seat)).not.toContain(theirs);
        // 开始搬：目标里只有自己原生地形、空着、又不是原来那一格
        const picked = applyMove(next, seat, { t: "factionAction", action: "timeWalkerMove", args: { from: row[0] } }).state;
        const d = picked.pending[0];
        const tos = chooses<{ value: { to: HexId } }>(picked, seat, d.id).map((c) => c.value.to);
        expect(tos.length).toBeGreaterThan(0);
        expect(tos).not.toContain(row[0]);
        for (const hex of tos) {
            expect(picked.hexes[hex].structure).toBeNull();
            expect(picked.hexes[hex].terrain).toBe(picked.players[seat].homeTerrain);
        }
    });
});

describe("时空行者：搬建筑", () => {
    it("搬过去：起点清空、终点是同一座建筑、不算建造、盖叉、占掉主行动", () => {
        const { state, seat } = board();
        const row = rowOf(state);
        const next = turnOf(place(state, row[0], seat, "guild"), seat);
        const to = Object.keys(next.hexes).find((id) => next.hexes[id].structure === null
            && next.hexes[id].terrain === next.players[seat].homeTerrain && id !== row[0])!;
        const picked = applyMove(next, seat, { t: "factionAction", action: "timeWalkerMove", args: { from: row[0] } });
        expect(picked.events).toEqual([]); // 挑哪座还没搬
        const done = applyMove(picked.state, seat, { t: "decide", id: picked.state.pending[0].id, choice: { kind: "faction", value: { to } } });
        const after = done.state;
        expect(after.hexes[row[0]].structure).toBeNull();
        expect(after.hexes[to].structure).toMatchObject({ owner: seat, type: "guild", city: null });
        // 不算建造：没有 built 事件、这一回合没有建造记录（别人不会吸到能量）
        expect(done.events.some((e) => e.type === "built")).toBe(false);
        expect(after.turn?.builtHexes).toEqual([]);
        expect(after.players[seat].specialsUsed).toContain("faction");
        expect(after.turn?.mainActionDone).toBe(true);
        expect(done.events.some((e) => e.type === "faction" && e.text.includes("搬到"))).toBe(true);
    });

    it("一大轮只能搬一次，换到新的一大轮又能搬", () => {
        const { state, seat } = board();
        const row = rowOf(state);
        const next = turnOf(place(state, row[0], seat, "guild"), seat);
        const to = Object.keys(next.hexes).find((id) => next.hexes[id].structure === null
            && next.hexes[id].terrain === next.players[seat].homeTerrain && id !== row[0])!;
        const done = move(next, seat, row[0], to);
        expect(movableHexes(done, seat)).toEqual([]);
        const again: GameState = {
            ...done,
            players: done.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [] } : p)),
            turn: { seat, mainActionDone: false, builtHexes: [] },
        };
        expect(movableHexes(again, seat)).toContain(to);
    });
});

describe("时空行者：搬走以后城市怎么算", () => {
    /** 从拿过城市奖励片的城里搬走一座：剩下的分成两块，排"挑一块移出" */
    it("剩下的分成 2 块以上：排决策挑一块移出城市，移出来的部分能重新组城", () => {
        const { state, seat } = board();
        const row = rowOf(state);
        // 让 row[0]、row[1] 先落上城市，再单独找一块离它们远的陆地当第二块聚落
        const far = Object.keys(state.hexes).find((id) => !row.includes(id)
            && state.hexes[id].structure === null && !neighbors(geometryOf(state), row[0]).includes(id)
            && !neighbors(geometryOf(state), row[1]).includes(id))!;
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        let next = turnOf(state, seat);
        next = place(next, row[0], seat, "guild", 0);
        next = place(next, row[1], seat, "guild", 0);
        next = place(next, far, seat, "guild", 0);
        next = { ...next, cities: [{ id: 0, owner: seat, hexes: [row[0], row[1], far], tile: cityTile }] };
        // 把 row[1] 那一座搬走：剩下的 row[0]、far 互不相邻
        const to = Object.keys(next.hexes).find((id) => next.hexes[id].structure === null
            && next.hexes[id].terrain === next.players[seat].homeTerrain
            && !neighbors(geometryOf(next), far).includes(id) && !row.includes(id) && id !== far)!;
        const picked = applyMove(next, seat, { t: "factionAction", action: "timeWalkerMove", args: { from: row[1] } }).state;
        const done = applyMove(picked, seat, { t: "decide", id: picked.pending[0].id, choice: { kind: "faction", value: { to } } }).state;
        const ask = done.pending[0];
        expect(ask?.kind).toBe("faction");
        expect((ask as unknown as { key: string }).key).toBe("timeWalkerSplit");
        const clusters = (ask as unknown as { data: { clusters: HexId[][] } }).data.clusters;
        expect(clusters.length).toBe(2);
        // 挑第一块移出城市
        const removed = applyMove(done, seat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: 0 } } }).state;
        for (const hex of clusters[0]) expect(removed.hexes[hex].structure?.city).toBeNull();
        const city = removed.cities.find((c) => c.id === 0)!;
        for (const hex of clusters[0]) expect(city.hexes).not.toContain(hex);
        expect(city.tile).toBe(cityTile);
    });

    it("只剩一块：这一块脱开原来那片城市奖励片，重新过一遍组城判定，够条件就当场再选一片", () => {
        const { state, seat } = board();
        const all = five(state);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        let next = turnOf(state, seat);
        // 4 座行会 + 1 座工坊，全在一座拿过片的城里（能量 2*4+1=9，够组城）
        next = place(next, all[0], seat, "guild", 0);
        next = place(next, all[1], seat, "guild", 0);
        next = place(next, all[2], seat, "guild", 0);
        next = place(next, all[3], seat, "guild", 0);
        next = place(next, all[4], seat, "workshop", 0);
        next = { ...next, cities: [{ id: 0, owner: seat, hexes: [...all], tile: cityTile }] };
        // 把工坊搬走：剩下 4 座行会还连在一起、能量 8 ≥ 7、4 座建筑，够组城
        const to = Object.keys(next.hexes).find((id) => next.hexes[id].structure === null
            && next.hexes[id].terrain === next.players[seat].homeTerrain && !all.includes(id))!;
        const picked = applyMove(next, seat, { t: "factionAction", action: "timeWalkerMove", args: { from: all[4] } }).state;
        const done = applyMove(picked, seat, { t: "decide", id: picked.pending[0].id, choice: { kind: "faction", value: { to } } });
        const tileAsk = done.state.pending[0];
        expect(tileAsk.kind).toBe("cityTile"); // 当场重新选一片城市奖励片
        expect(done.events.some((e) => e.type === "faction" && e.text.includes("只剩一块"))).toBe(true);
        // 选一片：玩家多拿一片城市奖励片
        const tiles = chooses<{ kind: "cityTile"; tile: CityTileId }>(done.state, seat, tileAsk.id);
        expect(tiles.length).toBeGreaterThan(0);
        const pick = tiles[0].tile;
        const before = done.state.players[seat].cityTiles.length;
        const after = applyMove(done.state, seat, { t: "decide", id: tileAsk.id, choice: { kind: "cityTile", tile: pick } }).state;
        expect(after.players[seat].cityTiles.length).toBe(before + 1);
        // 新组起来的那座城不再是 0 号（老城已经脱开了）
        const newCity = after.cities.find((c) => c.hexes.includes(all[0]))!;
        expect(newCity.tile).toBe(pick);
    });
});
