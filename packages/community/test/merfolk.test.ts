// 人鱼族（DIY）：开局 2 法律学 + 1 级航海科技；不按城市拿城市奖励片，
// 改成版图上建筑能量之和每满 7 点拿 1 片（建出宫殿板块 8 的宫殿后每满 6 点，缺少的补足）。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionModule, geometryOf, neighbors, updateCities,
    type Decision, type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 人鱼族：2 法律学学科写在记录里；航海科技由开局积木 startTrack 加，城市片按能量算由 merfolkCity 处理 */
const MERFOLK: FactionRecord = {
    ...blank("人鱼族"),
    startScience: { law: 2 },
    abilities: [
        { item: "startTrack", params: { track: "sailing", steps: 1 } },
        { item: "merfolkCity", params: {} },
    ],
};

/** 对照组：什么能力都没有 */
const PLAIN: FactionRecord = blank("对照组");

const registerMerfolk = (): FactionId => registerRecord(MERFOLK);

function gameWith(record: FactionRecord): { state: GameState; seat: Seat; id: FactionId } {
    const id = registerRecord(record);
    const made = placeAll(setsGame([id, "goblins"]));
    const seat = seatOf(made.state, id);
    const state = answerAll(made.state).state;
    return { state, seat, id };
}

const game = () => gameWith(MERFOLK);

/** 从 F8 开始一格挨一格走出来的 n 块连着的陆地（和 helpers 的 rowOf 一样起点，只是要几块给几块） */
function line(state: GameState, n: number): HexId[] {
    const geo = geometryOf(state);
    const row: HexId[] = ["F8"];
    while (row.length < n) {
        const next = neighbors(geo, row[row.length - 1]).find((id) => state.hexes[id] !== undefined && !row.includes(id));
        if (next === undefined) throw new Error(`走不出 ${n} 块连着的陆地`);
        row.push(next);
    }
    return row;
}

/** 在场上一排格子上摆自己的建筑（types 依次摆；annex 那里写了下标就带附楼） */
function buildings(state: GameState, seat: Seat, hexes: HexId[], types: ("workshop" | "guild" | "school" | "university" | "monument")[], annexAt: number[] = []): GameState {
    let next = state;
    types.forEach((type, i) => {
        next = withStructure(next, hexes[i], seat, type, { annex: annexAt.includes(i) });
    });
    return next;
}

/** 让能力看一眼现在的局面（真跑一次"自己动过以后"） */
function look(state: GameState, seat: Seat, id: FactionId): GameState {
    const module = factionModule(id);
    if (module?.afterMove === undefined) throw new Error("人鱼族没有 afterMove");
    return module.afterMove(state, seat, { actor: seat, move: { t: "pass", bonusTile: null } as never, events: [] }).state;
}

const cityTileDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d): d is Extract<Decision, { kind: "cityTile" }> => d.kind === "cityTile" && d.seat === seat);

describe("人鱼族：开局", () => {
    it("2 法律学学科，航行轨开局就前进 1 格（照常拿那一格的奖励）", () => {
        const { state, seat } = game();
        expect(state.players[seat].science.law).toBeGreaterThanOrEqual(2);
        expect(state.players[seat].sailing).toBe(1);
    });

    it("开局两座工坊 = 2 点建筑能量，还不够 7 点，手上没有城市奖励片", () => {
        const { state, seat, id } = game();
        const rows = factionModule(id)?.status?.(state.players[seat]) ?? [];
        // 卡片上还没有"算过"的数（没动过）：或者算出来的是 2
        expect(rows.length).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].cityTiles).toHaveLength(0);
    });
});

describe("人鱼族：不按城市拿城市奖励片", () => {
    it("同样的四座建筑组城：普通派系会排“选城市板块”，人鱼族不排", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        // 四座带附楼的工坊：能量 2+2+2+2 = 8，座数 8，够组城
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
        const after = updateCities(built, seat).state;
        expect(cityTileDecisions(after, seat)).toHaveLength(0);
        expect(after.cities.filter((c) => c.owner === seat && c.hexes.length >= 4)).toHaveLength(1);

        // 对照组（没有这项能力）：组城照常排
        const plain = gameWith(PLAIN);
        const plainRow = line(plain.state, 4);
        const plainBuilt = buildings(plain.state, plain.seat, plainRow, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
        const plainAfter = updateCities(plainBuilt, plain.seat).state;
        expect(cityTileDecisions(plainAfter, plain.seat)).toHaveLength(1);
        void id;
    });

    it("四座带附楼的工坊（8 点）：不够 14 点，按能量只给 1 片", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
        const looked = look(built, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(1);
    });

    it("能量到 14 点：一次给 2 片", () => {
        const { state, seat, id } = game();
        const row = line(state, 5);
        // 2 + 3 + 2 + 3 + 4 = 14
        const built = buildings(state, seat, row, ["workshop", "guild", "school", "university", "monument"], [0, 1]);
        const looked = look(built, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(2);
    });

    it("拿到的城市奖励片真的进手：1 片、1 把钥匙", () => {
        const { state, seat, id } = game();
        const row = line(state, 5);
        const built = buildings(state, seat, row, ["workshop", "guild", "school", "university", "monument"], [0, 1]);
        const looked = look(built, seat, id);
        const d = cityTileDecisions(looked, seat)[0];
        const before = looked.players[seat];
        const done = applyMove(looked, seat, { t: "decide", id: d.id, choice: { kind: "cityTile", tile: d.options[0] } }).state;
        expect(done.players[seat].cityTiles).toHaveLength(before.cityTiles.length + 1);
        expect(done.players[seat].keys).toBe(before.keys + 1);
        // 这一步应得 2 片，拿走 1 片以后队列里还剩 1 片
        expect(cityTileDecisions(look(done, seat, id), seat)).toHaveLength(1);
    });

    it("连着看两次（上一次的片还没选）不会重复排", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
        const once = look(built, seat, id);
        const twice = look(once, seat, id);
        expect(cityTileDecisions(twice, seat)).toHaveLength(1);
    });
});

describe("人鱼族：建出宫殿板块 8 的宫殿以后改成每 6 点", () => {
    const withPalace8 = (state: GameState, seat: Seat): GameState => {
        const p = state.players[seat];
        return withPlayer(state, seat, { palaceTile: 8, buildingsLeft: { ...p.buildingsLeft, palace: 0 } });
    };

    it("12 点：门槛 6，应得 2 片", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "guild", "school", "university"], [0, 1, 2, 3]);
        const looked = look(withPalace8(built, seat), seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(2);
    });

    it("已经拿了 1 片：按 6 点重算，补足差的 1 片", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "guild", "school", "university"], [0, 1, 2, 3]);
        const withTile = withPlayer(withPalace8(built, seat), seat, { cityTiles: ["coins"] });
        const looked = look(withTile, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(1);
    });

    it("还没建宫殿（手上只有宫殿板块）：还是按 7 点算", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "guild", "school", "university"], [0, 1, 2, 3]);
        // 能量：开局 2 座工坊 2 点 + 这四座 12 点（都带附楼）= 14 点；宫殿还没建出来（buildingsLeft.palace 还在）
        const p = built.players[seat];
        const notBuilt = withPlayer(built, seat, { palaceTile: 8, buildingsLeft: { ...p.buildingsLeft, palace: 1 } });
        const looked = look(notBuilt, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(2);
    });

    it("卡片上写清能量之和、门槛和应得片数", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "guild", "school", "university"], [0, 1, 2, 3]);
        const looked = look(withPalace8(built, seat), seat, id);
        const rows = factionModule(id)?.status?.(looked.players[seat]) ?? [];
        expect(rows).toHaveLength(2);
        expect(rows[0].value).toContain("14");
        expect(rows[0].value).toContain("6");
        expect(rows[1].value).toContain("应得 2 片");
    });
});
