// 幽灵族（DIY）：起始 1 经济学（banking）+ 1 医学（medicine）。
//  - 技能 A：版图边缘地形格建自己颜色的工坊免铲子、不改地形；边缘地形格上的自家工坊不能升行会
//  - 技能 B（一次性）：建出第 3 个学校（白色学校也算）时，把边缘地形格上的自家工坊全部收回规划板，
//    每个 1 金币，然后失去技能 A
import { afterAll, describe, expect, it } from "vitest";
import {
    CITY_TILES, applyMove, clearFactions, geometryOf, isEdgeHex, isInReach, isRiverHex, neighbors, validateMove,
    type CityTileId, type GameState, type HexId, type Seat, type Terrain,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const GHOST: FactionRecord = {
    ...blank("幽灵族"),
    startScience: { banking: 1, medicine: 1 },
    abilities: [{ item: "ghost", params: params("ghost", {}) }],
};

/** 开一局、开局摆完，回到自己的第一个回合 */
function start(): { state: GameState; seat: Seat } {
    const id = registerRecord(GHOST);
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const p = made.players[seat];
    const state = turnOf(withPlayer(made, seat, {
        coins: 40, tools: 20, power: [0, 0, 20],
        buildingsLeft: { ...p.buildingsLeft, workshop: 6, school: 4, guild: 3, university: 2 },
    }), seat);
    return { state, seat };
}

/** 版图边缘、地形格（不是河流格）、空的、够得着的一格 */
function edgeSpot(state: GameState, seat: Seat): HexId {
    const geo = geometryOf(state);
    for (const id of Object.keys(state.hexes).sort()) {
        if (isRiverHex(state, id)) continue;
        if (!isEdgeHex(geo, id)) continue;
        const h = state.hexes[id];
        if (h.structure !== null || h.second !== undefined) continue;
        if (!isInReach(state, seat, id)) continue;
        return id;
    }
    throw new Error("找不到空的边缘地形格");
}

/** 把这一格的地形改成不是自己家园地形的地形（离家园至少 1 把铲子） */
function foreign(state: GameState, seat: Seat, hex: HexId): { state: GameState; terrain: Terrain } {
    const home = state.players[seat].homeTerrain;
    const pick = (["forest", "mountain", "desert", "swamp", "lake", "plains", "wasteland"] as Terrain[]).find((t) => t !== home)!;
    return { state: { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: pick } } }, terrain: pick };
}

/** 把一格改成自己家园地形、并放上自己的工坊（给升级测试用） */
function ownWorkshop(state: GameState, seat: Seat, hex: HexId): GameState {
    const home = state.players[seat].homeTerrain;
    return withStructure({ ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: home } } }, hex, seat, "workshop");
}

describe("幽灵族：起始学科", () => {
    it("起始：1 经济学（banking）+ 1 医学（medicine）", () => {
        const { state, seat } = start();
        expect(state.players[seat].science.banking).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.medicine).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.law).toBe(0);
        expect(state.players[seat].science.engineering).toBe(0);
    });
});

describe("幽灵族：技能 A——边缘地形格建自家工坊免铲子、不改地形", () => {
    it("边缘地形格 0 把铲子就能建工坊，地形不变、工坊照常扣 1 座", () => {
        const base = start();
        const hex = edgeSpot(base.state, base.seat);
        const made = foreign(base.state, base.seat, hex);
        const before = made.state.players[base.seat];
        const move = { t: "terraformAndBuild" as const, hex, spades: 0, build: true };
        expect(validateMove(made.state, base.seat, move)).toBeNull();
        const after = applyMove(made.state, base.seat, move).state;
        expect(after.hexes[hex].structure).toMatchObject({ owner: base.seat, type: "workshop" });
        expect(after.hexes[hex].terrain).toBe(made.terrain); // 没有改成自己的原生地形
        // 一把铲子都没花：只付了工坊的 1 工具 2 金币
        expect(after.players[base.seat].tools).toBe(before.tools - 1);
        expect(after.players[base.seat].coins).toBe(before.coins - 2);
        expect(after.players[base.seat].buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
    });

    it("不是边缘格就没有这条减免：0 把铲子建工坊被拦", () => {
        const base = start();
        const geo = geometryOf(base.state);
        const hex = Object.keys(base.state.hexes).sort().find((id) => !isRiverHex(base.state, id)
            && !isEdgeHex(geo, id) && base.state.hexes[id].structure === null && isInReach(base.state, base.seat, id));
        expect(hex).toBeDefined();
        const made = foreign(base.state, base.seat, hex!);
        expect(validateMove(made.state, base.seat, { t: "terraformAndBuild", hex: hex!, spades: 0, build: true })).toBe("not-home-terrain");
    });

    it("边缘地形格上的自家工坊不能升行会；别的升级照常（边缘格上的行会能升学校）", () => {
        const base = start();
        const hex = edgeSpot(base.state, base.seat);
        const state = turnOf(ownWorkshop(base.state, base.seat, hex), base.seat);
        expect(validateMove(state, base.seat, { t: "upgrade", hex, to: "guild" })).toBe("cannot-upgrade");
        // 同一格改成行会：升学校就不该被幽灵族拦
        const guild = withStructure({ ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: null } } }, hex, base.seat, "guild");
        expect(validateMove(turnOf(guild, base.seat), base.seat, { t: "upgrade", hex, to: "school" })).toBeNull();
    });

    it("不在边缘格上的自家工坊照常能升行会", () => {
        const base = start();
        const geo = geometryOf(base.state);
        const hex = Object.keys(base.state.hexes).sort().find((id) => !isRiverHex(base.state, id)
            && !isEdgeHex(geo, id) && base.state.hexes[id].structure === null);
        expect(hex).toBeDefined();
        const state = turnOf(ownWorkshop(base.state, base.seat, hex!), base.seat);
        expect(validateMove(state, base.seat, { t: "upgrade", hex: hex!, to: "guild" })).toBeNull();
    });
});

describe("幽灵族：技能 B——建出第 3 个学校时回收边缘工坊", () => {
    it("3 个学校（含 1 个白色学校）建完：边缘工坊收回、每个 1 金币、失去技能 A", () => {
        const base = start();
        const seat = base.seat;
        // 两座边缘地形格上的自家工坊（等着被收回）
        const first = edgeSpot(base.state, seat);
        let state = foreign(base.state, seat, first).state;
        state = ownWorkshop(state, seat, first);
        const second = Object.keys(state.hexes).sort().find((id) => id !== first
            && !isRiverHex(state, id) && isEdgeHex(geometryOf(state), id)
            && state.hexes[id].structure === null && state.hexes[id].second === undefined);
        expect(second).toBeDefined();
        state = ownWorkshop(state, seat, second!);
        // 三座别处的行会（拿两座升成学校，第三座留给白色学校那一步）
        const geo = geometryOf(state);
        const plain = Object.keys(state.hexes).sort().filter((id) => !isRiverHex(state, id) && !isEdgeHex(geo, id)
            && id !== first && id !== second && state.hexes[id].structure === null).slice(0, 3);
        expect(plain.length).toBe(3);
        for (const hex of plain) state = ownWorkshop(state, seat, hex);
        for (const hex of plain) state = withStructure({ ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: null } } }, hex, seat, "guild");

        // 第 1 个学校：自己颜色的（行会升学校）
        state = turnOf(state, seat);
        state = applyMove(state, seat, { t: "upgrade", hex: plain[0], to: "school" }).state;
        expect(state.players[seat].ext?.ghost).toMatchObject({ schools: 1, lost: false });
        // 第 2 个学校
        state = turnOf(state, seat);
        state = applyMove(state, seat, { t: "upgrade", hex: plain[1], to: "school" }).state;
        expect(state.players[seat].ext?.ghost).toMatchObject({ schools: 2, lost: false });
        expect(state.hexes[first].structure?.type).toBe("workshop"); // 还没触发，工坊还在
        const coins = state.players[seat].coins;
        const left = state.players[seat].buildingsLeft.workshop;
        // 这时版图边缘地形格上自己的工坊（开局摆的那两座可能就在边缘，所以按现场数）
        const edgeGeo = geometryOf(state);
        const gonna = Object.keys(state.hexes).sort().filter((id) => !isRiverHex(state, id) && isEdgeHex(edgeGeo, id)
            && state.hexes[id].structure !== null && state.hexes[id].structure!.owner === seat
            && state.hexes[id].structure!.neutral !== true && state.hexes[id].structure!.type === "workshop");
        // 一格两座的算两个
        const expected = gonna.reduce((n, id) => n + [state.hexes[id].structure, state.hexes[id].second]
            .filter((s) => s !== null && s !== undefined && s.owner === seat && s.neutral !== true && s.type === "workshop").length, 0);

        // 第 3 个学校：白色的（中立学校）
        state = turnOf(state, seat);
        const spot = Object.keys(state.hexes).sort().find((id) => !isRiverHex(state, id) && isInReach(state, seat, id)
            && state.hexes[id].structure === null && state.hexes[id].second === undefined && id !== first && id !== second);
        expect(spot).toBeDefined();
        state = { ...state, pending: [{ id: "ghost-test-neutral", seat, kind: "neutralBuilding", structure: "school" }, ...state.pending] };
        const done = applyMove(state, seat, { t: "decide", id: "ghost-test-neutral", choice: { kind: "neutralBuilding", hex: spot! } }).state;
        // 触发：边缘地形格上的自家工坊全部收回规划板，每个 1 金币
        expect(done.players[seat].ext?.ghost).toMatchObject({ schools: 3, lost: true });
        expect(gonna.length).toBeGreaterThanOrEqual(2);
        for (const hex of gonna) expect(done.hexes[hex].structure).toBeNull();
        expect(done.players[seat].buildingsLeft.workshop).toBe(left + expected);
        expect(done.players[seat].coins).toBe(coins + expected);
    });

    it("技能 B 用过后：边缘地形格建工坊又要付铲子、也能升行会了", () => {
        const base = start();
        const seat = base.seat;
        // 直接把进度写成"3 个学校、技能 A 已经失去"
        let state = kitSet(base.state, seat, { schools: 3, lost: true });
        const hex = edgeSpot(state, seat);
        state = foreign(state, seat, hex).state;
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex, spades: 0, build: true })).toBe("not-home-terrain");
        const up = turnOf(ownWorkshop(state, seat, hex), seat);
        expect(validateMove(up, seat, { t: "upgrade", hex, to: "guild" })).toBeNull();
    });
});

/** 直接改玩家身上那份进度（模拟"技能 B 已经用过了"） */
function kitSet(state: GameState, seat: Seat, value: { schools: number; lost: boolean }): GameState {
    return {
        ...state,
        players: state.players.map((p) => (p.seat === seat ? { ...p, ext: { ...p.ext, ghost: value } } : p)),
    };
}

/** 版图边缘一格空的边缘地形格，和它两个互不相邻的陆地邻居（拆掉这一格，城就分成两簇） */
function edgeSplit(state: GameState): { E: HexId; P: HexId; Q: HexId } {
    const geo = geometryOf(state);
    for (const id of Object.keys(state.hexes).sort()) {
        if (isRiverHex(state, id) || !isEdgeHex(geo, id) || state.hexes[id].structure !== null) continue;
        const land = neighbors(geo, id).filter((n) => state.hexes[n] !== undefined && !isRiverHex(state, n)
            && state.hexes[n].structure === null && state.hexes[n].second === undefined);
        if (land.length < 2) continue;
        const [P, Q] = land;
        if (neighbors(geo, P).includes(Q)) continue;
        return { E: id, P, Q };
    }
    throw new Error("找不到能把城打散的边缘格");
}

/** 把技能 B 推到最后一步：进度写成 2 个学校，再建 1 个白色学校触发 */
function triggerWithNeutralSchool(state: GameState, seat: Seat, used: HexId[]): GameState {
    const next = turnOf(kitSet(state, seat, { schools: 2, lost: false }), seat);
    const spot = Object.keys(next.hexes).sort().find((id) => !isRiverHex(next, id) && isInReach(next, seat, id)
        && next.hexes[id].structure === null && next.hexes[id].second === undefined && !used.includes(id));
    if (spot === undefined) throw new Error("找不到建白色学校的空位");
    return {
        ...next,
        pending: [{ id: "ghost-split-neutral", seat, kind: "neutralBuilding", structure: "school" }, ...next.pending],
    };
}

describe("幽灵族：技能 B 收走工坊以后，拿过片的城怎么算", () => {
    it("分成 2 簇：弹选项，挑一簇算在这座城的范围里，其余脱开城市", () => {
        const base = start();
        const seat = base.seat;
        const { E, P, Q } = edgeSplit(base.state);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        let state = ownWorkshop(base.state, seat, E);
        state = withStructure(state, P, seat, "guild");
        state = withStructure(state, Q, seat, "guild");
        state = { ...state, cities: [{ id: 0, owner: seat, hexes: [E, P, Q], tile: cityTile }] };
        state = triggerWithNeutralSchool(state, seat, [E, P, Q]);
        const done = applyMove(state, seat, { t: "decide", id: "ghost-split-neutral", choice: { kind: "neutralBuilding", hex: spotOf(state, [E, P, Q]) } }).state;
        expect(done.players[seat].ext?.ghost).toMatchObject({ schools: 3, lost: true });
        expect(done.hexes[E].structure).toBeNull();
        const ask = done.pending.find((d) => d.kind === "faction" && d.key === "ghostSettle");
        expect(ask).toBeDefined();
        const clusters = (ask as unknown as { data: { clusters: HexId[][] } }).data.clusters;
        expect(clusters).toHaveLength(2);
        // 挑 P 那一簇留在这座城里
        const keepIdx = clusters.findIndex((c) => c.includes(P));
        expect(keepIdx).toBeGreaterThanOrEqual(0);
        const after = applyMove(done, seat, { t: "decide", id: ask!.id, choice: { kind: "faction", value: { cluster: keepIdx } } }).state;
        const city = after.cities.find((c) => c.hexes.includes(P))!;
        expect(city.tile).toBe(cityTile);
        expect(city.hexes).toContain(P);
        expect(city.hexes).not.toContain(Q);
        expect(after.hexes[Q].structure?.city ?? null).toBeNull();
    });

    it("只剩一簇：不弹选项，这座城照旧留着那块城市奖励片", () => {
        const base = start();
        const seat = base.seat;
        const { E, P } = edgeSplit(base.state);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        let state = ownWorkshop(base.state, seat, E);
        state = withStructure(state, P, seat, "guild");
        state = { ...state, cities: [{ id: 0, owner: seat, hexes: [E, P], tile: cityTile }] };
        state = triggerWithNeutralSchool(state, seat, [E, P]);
        const done = applyMove(state, seat, { t: "decide", id: "ghost-split-neutral", choice: { kind: "neutralBuilding", hex: spotOf(state, [E, P]) } }).state;
        expect(done.pending.some((d) => d.kind === "faction" && d.key === "ghostSettle")).toBe(false);
        const city = done.cities.find((c) => c.hexes.includes(P))!;
        expect(city.tile).toBe(cityTile);
        expect(city.hexes).toContain(P);
        expect(city.hexes).not.toContain(E);
    });
});

/** 建白色学校那一格（和 triggerWithNeutralSchool 里挑的是同一格） */
function spotOf(state: GameState, used: HexId[]): HexId {
    const seat = state.pending.find((d) => d.id === "ghost-split-neutral")!.seat;
    const spot = Object.keys(state.hexes).sort().find((id) => !isRiverHex(state, id) && isInReach(state, seat, id)
        && state.hexes[id].structure === null && state.hexes[id].second === undefined && !used.includes(id));
    if (spot === undefined) throw new Error("找不到建白色学校的空位");
    return spot;
}
