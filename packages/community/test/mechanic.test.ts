// 机械师（DIY）：开局少放 1 座工坊、在河流格上放 1 座塔；收入 2 金币 2 能量；
// 特殊行动：把塔沿河流移动至多 3 格；塔算河流格上的 1 座 2 点能量建筑参与组城，
// 从已拿城市奖励片的城把塔移走时可以挑一个聚落移出城市。
import { afterAll, describe, expect, it } from "vitest";
import {
    CITY_TILES, applyMove, clearFactions, factionChoices, factionModule, gainPower, geometryOf, getLegalMoves, isRiverHex, neighbors,
    roundStartHooks, riverHexes, riverNeighbors, towerHexOf, towerMoveSpots, updateCities, validateMove,
    type CityTileId, type HexId, type Move, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 机械师：1 经济学 1 工程学、1 工具、少放 1 座工坊（lateWorkshop）、河流塔 + 收入 2 金币 2 能量 + 移塔 */
const ME: FactionRecord = {
    ...blank("机械师"),
    start: { tools: 1 },
    startScience: { banking: 1, engineering: 1 },
    setup: "lateWorkshop",
    abilities: [{ item: "mechanic", params: {} }],
};

function make(record: FactionRecord): { state: ReturnType<typeof setsGame>; seat: Seat } {
    const id = registerRecord(record);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    const state = answerAll(placeAll(made).state).state;
    return { state, seat };
}

/** 一格上放一座自己的建筑（地形改成自己的家园地形） */
function place(state: ReturnType<typeof make>["state"], hex: HexId, seat: Seat, type: Structure["type"], city: number | null = null): typeof state {
    const structure: Structure = { owner: seat, type, neutral: false, annex: false, city };
    return {
        ...state,
        hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: state.players[seat].homeTerrain, structure } },
    };
}

/** 找到一格河流：有河上的邻居（走得动）、至少 3 个陆地邻居（好摆建筑） */
function goodRiver(state: ReturnType<typeof make>["state"]): HexId {
    const geo = geometryOf(state);
    const found = riverHexes(state).find((id) => {
        const around = neighbors(geo, id);
        const land = around.filter((n) => state.hexes[n] !== undefined);
        const river = around.filter((n) => geo.byId[n]?.river === true);
        return land.length >= 3 && river.length >= 1;
    });
    if (found === undefined) throw new Error("这张图上没有合适的河流格");
    return found;
}

describe("机械师：开局、收入", () => {
    it("能力文件登记好（城市这一类）", () => {
        const id = registerRecord(ME);
        const module = factionModule(id);
        expect(module?.actions).toBeTypeOf("function");
    });

    it("开局只放 1 座工坊（少放 1 座），所有人放完以后放；再在河流格上放 1 座塔", () => {
        const { state, seat } = make(ME);
        const own = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === "workshop");
        expect(own).toHaveLength(1);
        expect(state.towers).toHaveLength(1);
        expect(state.towers?.[0].seat).toBe(seat);
        expect(isRiverHex(state, state.towers![0].hex)).toBe(true);
        expect(towerHexOf(state, seat)).toBe(state.towers![0].hex);
        // 1 工具、1 经济学 1 工程学
        expect(state.players[seat].tools).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.banking).toBe(1);
        expect(state.players[seat].science.engineering).toBe(1);
    });

    it("收入每轮另外给 2 金币、2 点能量", () => {
        const { state, seat } = make(ME);
        const before = state.players[seat];
        const after = roundStartHooks({ ...state, round: 3 }).state.players[seat];
        expect(after.coins).toBe(before.coins + 2);
        // 能量是"往上走 2 格"（不新增指示物）
        expect(after.power).toEqual(gainPower(before.power, 2).bowls);
        expect(after.power).not.toEqual(before.power);
    });
});

describe("机械师：塔参与城市建设", () => {
    it("塔算河流格上的 1 座建筑、2 点能量值：2 行会 + 1 工坊 + 塔 = 7 点，组成城市（河流格算进城里）", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined).slice(0, 3);
        let next = turnOf(state, seat);
        next = place(next, land[0], seat, "guild");
        next = place(next, land[1], seat, "guild");
        next = place(next, land[2], seat, "workshop");
        next = { ...next, towers: [{ seat, hex: river }] };
        const settled = updateCities(next, seat).state;
        expect(settled.cities).toHaveLength(1);
        const city = settled.cities[0];
        expect(city.owner).toBe(seat);
        expect(city.hexes).toContain(river);
        for (const hex of land) expect(city.hexes).toContain(hex);
    });

    it("只有塔 + 两座工坊（4 点能量、3 座）不组成城市", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined).slice(0, 2);
        let next = turnOf(state, seat);
        next = place(next, land[0], seat, "workshop");
        next = place(next, land[1], seat, "workshop");
        next = { ...next, towers: [{ seat, hex: river }] };
        const settled = updateCities(next, seat).state;
        expect(settled.cities).toHaveLength(0);
    });
});

describe("机械师：特殊行动（移动河流塔）", () => {
    it("能移动到的只有 3 步以内、空置的河流格；移塔不算建造、没有建造记录", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = turnOf({ ...state, towers: [{ seat, hex: river }] }, seat);
        const spots = towerMoveSpots(next, seat, 3);
        expect(spots.length).toBeGreaterThan(0);
        expect(spots).not.toContain(river);
        for (const hex of spots) expect(isRiverHex(next, hex)).toBe(true);
        // 走得动的那几格都列出来了
        const moves = getLegalMoves(next, seat).filter((m): m is Extract<Move, { t: "factionAction" }> => m.t === "factionAction");
        expect(moves).toHaveLength(spots.length);
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: spots[0] } });
        expect(done.state.towers?.[0].hex).toBe(spots[0]);
        expect(done.events.some((e) => e.type === "built")).toBe(false);
        expect(done.state.turn?.builtHexes).toEqual([]);
    });

    it("橙色八边形：一大轮只能移动一次，做完盖叉、同时占掉这次主行动", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = turnOf({ ...state, towers: [{ seat, hex: river }] }, seat);
        const to = towerMoveSpots(next, seat, 3)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } }).state;
        // 盖叉：specialsUsed 记上派系特殊行动（前端照这个在橙色八边形上盖 x）
        expect(done.players[seat].specialsUsed).toContain("faction");
        // 占主行动：这回合做过主行动了
        expect(done.turn?.mainActionDone).toBe(true);
        const movesThisRound = getLegalMoves(done, seat).filter((m) => m.t === "factionAction");
        expect(movesThisRound).toEqual([]);
        expect(validateMove(done, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: river } })).not.toBeNull();
        // 引擎每轮结束会清空 specialsUsed、主行动标记（这里手动清空，等于新的一大轮）
        const again = {
            ...done,
            players: done.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [] } : p)),
            turn: done.turn === null ? null : { ...done.turn, mainActionDone: false },
        };
        expect(getLegalMoves(again, seat).some((m) => m.t === "factionAction" && m.action === "mechanicTowerMove")).toBe(true);
    });

    it("塔过不了船扩的运河：运河两头（D10、F10）互为运河，但不算河流上相邻", () => {
        const { state, seat } = make(ME);
        const geo = geometryOf(state);
        expect(geo.canals).toEqual([["D10", "F10"]]);
        // 两头都是河流格，而且地图上并不挨着（所以才要用运河）
        expect(isRiverHex(state, "D10")).toBe(true);
        expect(isRiverHex(state, "F10")).toBe(true);
        expect(neighbors(geo, "D10")).not.toContain("F10");
        // 塔沿河走：运河那一对不算相邻，只能顺河流绕过去
        expect(riverNeighbors(state, "D10")).not.toContain("F10");
        expect(riverNeighbors(state, "F10")).not.toContain("D10");
        const next = turnOf({ ...state, towers: [{ seat, hex: "D10" }] }, seat);
        expect(towerMoveSpots(next, seat, 1)).toEqual(riverNeighbors(state, "D10").filter((hex) => hex !== "D10"));
        expect(towerMoveSpots(next, seat, 3)).not.toContain("F10");
    });

    it("不能移到陆地格，也不能移到 3 步以外的河流格", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = turnOf({ ...state, towers: [{ seat, hex: river }] }, seat);
        const land = Object.keys(next.hexes)[0];
        expect(validateMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: land } })).not.toBeNull();
        const far = riverHexes(next).find((id) => !towerMoveSpots(next, seat, 3).includes(id) && id !== river);
        if (far !== undefined) {
            expect(validateMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: far } })).not.toBeNull();
        }
    });

    it("塔不走时，从已经拿过城市奖励片的城把塔移走：挑一个聚落移出城市，移出来的建筑能重新参与组城", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined);
        const row = rowOf(state);
        // 城的两个聚落：land[0]、land[1]（离得远的两块）
        let next = turnOf(state, seat);
        next = place(next, row[0], seat, "guild", 0);
        next = place(next, row[1], seat, "guild", 0);
        next = place(next, land[0], seat, "guild", 0);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        next = {
            ...next,
            towers: [{ seat, hex: river }],
            cities: [{ id: 0, owner: seat, hexes: [row[0], row[1], land[0], river], tile: cityTile }],
        };
        const to = towerMoveSpots(next, seat, 3)[0];
        expect(to).toBeDefined();
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } });
        const ask = done.state.pending[0];
        expect(ask.kind).toBe("faction");
        const clusters = (ask as Extract<typeof ask, { kind: "faction" }>).data as { clusters: HexId[][] };
        expect(clusters.clusters.length).toBeGreaterThanOrEqual(2);
        // 挑第一块移出城市
        const choices = factionChoices(done.state, ask as never);
        expect(choices.length).toBeGreaterThanOrEqual(3);
        const gone = clusters.clusters[0];
        const removed = applyMove(done.state, seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: 0 } },
        }).state;
        for (const hex of gone) expect(removed.hexes[hex].structure?.city).toBeNull();
        const city = removed.cities.find((c) => c.id === 0);
        expect(city).toBeDefined();
        for (const hex of gone) expect(city!.hexes).not.toContain(hex);
        expect(city!.hexes).not.toContain(river);
    });

    it("只剩一块：这座城脱开原来那片城市奖励片，重新过一遍组城判定，够条件就当场再选一片", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const row = rowOf(state);
        let next = turnOf(state, seat);
        for (const hex of row) next = place(next, hex, seat, "guild", 0);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        next = { ...next, towers: [{ seat, hex: river }], cities: [{ id: 0, owner: seat, hexes: [...row, river], tile: cityTile }] };
        const to = towerMoveSpots(next, seat, 3)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } });
        // 剩下 4 座行会还连着、能量 8 ≥ 7、建筑 4 座：够组城，当场排一次选片
        const ask = done.state.pending[0];
        expect(ask.kind).toBe("cityTile");
        const tiles = getLegalMoves(done.state, seat)
            .filter((m): m is Extract<Move, { t: "decide" }> => m.t === "decide" && m.id === ask.id)
            .map((m) => m.choice).filter((c): c is { kind: "cityTile"; tile: CityTileId } => c.kind === "cityTile");
        expect(tiles.length).toBeGreaterThan(0);
        const pick = tiles[0].tile;
        const before = done.state.players[seat].cityTiles.length;
        const after = applyMove(done.state, seat, { t: "decide", id: ask.id, choice: { kind: "cityTile", tile: pick } }).state;
        expect(after.players[seat].cityTiles.length).toBe(before + 1);
        const city = after.cities.find((c) => c.hexes.includes(row[0]))!;
        expect(city.tile).toBe(pick);
        expect(city.hexes).not.toContain(river);
    });

    it("塔那座城还没拿城市奖励片：移塔不排“移出聚落”的决策", () => {        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const row = rowOf(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined);
        let next = turnOf(state, seat);
        next = place(next, row[0], seat, "guild", 0);
        next = place(next, row[1], seat, "guild", 0);
        next = place(next, land[0], seat, "guild", 0);
        next = {
            ...next,
            towers: [{ seat, hex: river }],
            cities: [{ id: 0, owner: seat, hexes: [row[0], row[1], land[0], river], tile: null }],
        };
        const to = towerMoveSpots(next, seat, 3)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } });
        expect(done.state.pending.some((d) => d.kind === "faction" && d.key === "mechanicSettle")).toBe(false);
        expect(done.state.cities[0].hexes).not.toContain(river);
    });
});

