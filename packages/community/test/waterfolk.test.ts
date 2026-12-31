// 水行族（DIY）：起始 1 法律学（law）+ 1 医学（medicine）。
//  - 特殊行动（占主行动，一大轮内可多次）：付 1 学者建 1 座桥
//  - 八边形（每轮一次）：把自己的一座桥拆回供应堆；正撑着一座已拿片城市的桥，可以挑一个聚落移出城市
//  - 被动：铲并建造工坊时，连着这一格的每座自己的桥各少 1 把铲（最多减到 0 把）
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, bridgeOptions, bridgeSpots, clearFactions, factionActions, factionChoices, factionDef, geometryOf, isInReach,
    neighbors, terrainDistance, validateMove, type Decision, type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const WATERFOLK: FactionRecord = {
    ...blank("水行族"),
    startScience: { law: 1, medicine: 1 },
    abilities: [{ item: "waterfolk", params: params("waterfolk", {}) }],
};

const register = (): FactionId => registerRecord(WATERFOLK);

/** 开一局、开局摆完，回到自己的第一个回合，手上资源管够 */
function start(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const state = turnOf(withPlayer(made, seat, { scholars: 3, bridges: 3, tools: 30, coins: 30 }), seat);
    return { state, seat, id };
}

const MOVE = (action: string, args: unknown = null) => ({ t: "factionAction" as const, action, args: args as never });

/** 直接往版图上放一座自己的桥（测试里不管它跨的是不是河） */
const putBridge = (state: GameState, seat: Seat, a: HexId, b: HexId): GameState => ({
    ...state, bridges: [...state.bridges, { owner: seat, a, b }],
});

const hasBridge = (state: GameState, seat: Seat, a: HexId, b: HexId): boolean =>
    state.bridges.some((br) => br.owner === seat && ((br.a === a && br.b === b) || (br.a === b && br.b === a)));

/** 找一对"桥能连起来"的陆地格，各带一个陆地邻居（两簇建筑只靠桥算相邻） */
function bridgePair(state: GameState): { a: HexId; b: HexId; a2: HexId; b2: HexId } {
    const geo = geometryOf(state);
    const land = (id: HexId) => geo.byId[id] !== undefined && !geo.byId[id].river;
    for (const a of Object.keys(state.hexes)) {
        if (!land(a)) continue;
        const b = bridgeSpots(geo, a).find(land);
        if (b === undefined) continue;
        const a2 = neighbors(geo, a).find(land);
        const b2 = neighbors(geo, b).find(land);
        if (a2 === undefined || b2 === undefined) continue;
        return { a, b, a2, b2 };
    }
    throw new Error("地图上找不到能架桥的一对格子");
}

/** 把这几个格子上的建筑标成 0 号城市，城市已经拿过一块城市奖励片 */
function asCity(state: GameState, seat: Seat, ids: HexId[]): GameState {
    const hexes = { ...state.hexes };
    for (const id of ids) hexes[id] = { ...hexes[id], structure: { ...hexes[id].structure!, city: 0 } };
    return { ...state, hexes, cities: [{ id: 0, owner: seat, hexes: ids, tile: "tools" }] };
}

describe("水行族：起始学科、学者建桥", () => {
    it("起始：1 法律学（law）+ 1 医学（medicine）", () => {
        const { state, seat, id } = start();
        expect(factionDef(id).startScience).toEqual({ law: 1, medicine: 1 });
        expect(state.players[seat].science).toMatchObject({ law: 1, medicine: 1 });
    });

    it("付 1 学者建 1 座桥：建桥决策排出来、桥从自己那 3 座里拿、占掉主行动", () => {
        const base = start();
        const pick = bridgeOptions(base.state, base.seat)[0];
        expect(pick).toBeDefined();
        const scholars = base.state.players[base.seat].scholars;
        const supply = base.state.players[base.seat].bridges;
        const asked = applyMove(base.state, base.seat, MOVE("waterfolkBridge")).state;
        expect(asked.players[base.seat].scholars).toBe(scholars - 1);
        expect(asked.pending[0]).toMatchObject({ kind: "bridge", seat: base.seat });
        const placed = applyMove(asked, base.seat, {
            t: "decide", id: asked.pending[0].id, choice: { kind: "bridge", a: pick.a, b: pick.b },
        }).state;
        expect(hasBridge(placed, base.seat, pick.a, pick.b)).toBe(true);
        expect(placed.players[base.seat].bridges).toBe(supply - 1);
        expect(placed.turn?.mainActionDone).toBe(true);
        // 这一回合的主行动用掉了，同一回合不能再点一次
        expect(validateMove(placed, base.seat, MOVE("waterfolkBridge"))).not.toBeNull();
        // 下一回合（同一个大轮里）还能再做一次
        const next = turnOf(placed, base.seat);
        expect(factionActions(next, base.seat).map((a) => a.action)).toContain("waterfolkBridge");
    });

    it("没有学者、手上没有桥、哪里都架不上时都不给这一项", () => {
        const base = start();
        const noScholar = turnOf(withPlayer(base.state, base.seat, { scholars: 0 }), base.seat);
        expect(factionActions(noScholar, base.seat).map((a) => a.action)).not.toContain("waterfolkBridge");
        const noBridge = turnOf(withPlayer(base.state, base.seat, { bridges: 0 }), base.seat);
        expect(factionActions(noBridge, base.seat).map((a) => a.action)).not.toContain("waterfolkBridge");
    });
});

describe("水行族：被动——连着这一格的每座自己的桥各少 1 把铲", () => {
    /** 一个空的、在可达范围内的陆地格，离家园地形还有 1 铲 */
    function oneSpadeHex(state: GameState, seat: Seat): HexId {
        const home = state.players[seat].homeTerrain;
        const hex = Object.keys(state.hexes).find((id) => state.hexes[id].structure === null
            && terrainDistance(state.hexes[id].terrain, home) === 1 && isInReach(state, seat, id));
        expect(hex).toBeDefined();
        return hex!;
    }

    it("有 1 座自己的桥连着这一格：0 把铲就能建工坊（桥跟别的格子连着，也算连着这一格）", () => {
        const base = start();
        const hex = oneSpadeHex(base.state, base.seat);
        const far = String(Object.keys(base.state.hexes).find((id) => id !== hex));
        const plain = withPlayer(base.state, base.seat, { tools: 30 });
        // 没有桥：0 把铲建不成（还差 1 把铲）
        expect(validateMove(plain, base.seat, { t: "terraformAndBuild", hex, spades: 0, build: true })).toBe("not-home-terrain");
        // 加 1 座自己的桥（另一头随便连着）：减 1 铲，0 把铲就能建
        const bridged = withPlayer(putBridge(base.state, base.seat, hex, far), base.seat, { tools: 30 });
        expect(validateMove(bridged, base.seat, { t: "terraformAndBuild", hex, spades: 0, build: true })).toBeNull();
        const built = applyMove(bridged, base.seat, { t: "terraformAndBuild", hex, spades: 0, build: true }).state;
        expect(built.hexes[hex].structure).toMatchObject({ owner: base.seat, type: "workshop" });
        expect(built.players[base.seat].tools).toBe(29); // 铲子一把没花；少的 1 个工具是工坊本身的建造费
    });

    it("别人的桥不算：只减自己的", () => {
        const base = start();
        const hex = oneSpadeHex(base.state, base.seat);
        const goblin = String(Object.keys(base.state.hexes).find((id) => id !== hex));
        const other = withPlayer({ ...base.state, bridges: [...base.state.bridges, { owner: base.state.players.findIndex((p) => p.faction === "goblins") as Seat, a: hex, b: goblin }] }, base.seat, { tools: 30 });
        expect(validateMove(other, base.seat, { t: "terraformAndBuild", hex, spades: 0, build: true })).toBe("not-home-terrain");
    });

    it("白桥（老桥给的中立桥）也算连着：照减 1 铲（但它拆不了）", () => {
        const base = start();
        const hex = oneSpadeHex(base.state, base.seat);
        const far = String(Object.keys(base.state.hexes).find((id) => id !== hex));
        const white = withPlayer({ ...base.state, bridges: [...base.state.bridges, { owner: base.seat, a: hex, b: far, neutral: true as const }] }, base.seat, { tools: 30 });
        expect(validateMove(white, base.seat, { t: "terraformAndBuild", hex, spades: 0, build: true })).toBeNull();
        // 拆桥只列木头桥：白桥不在选项里
        const turn = turnOf(white, base.seat);
        const listed = factionActions(turn, base.seat).find((a) => a.action === "waterfolkReturnBridge");
        expect(listed).toBeUndefined();
    });
});

describe("水行族：八边形——拆回自己的一座桥", () => {
    it("拆掉以后版图上没这座桥、手上 +1、这一轮的八边形记上用过了", () => {
        const base = start();
        const pick = bridgeOptions(base.state, base.seat)[0];
        const withOne = turnOf(withPlayer(putBridge(base.state, base.seat, pick.a, pick.b), base.seat, { bridges: 2 }), base.seat);
        const listed = factionActions(withOne, base.seat).find((a) => a.action === "waterfolkReturnBridge");
        expect(listed?.options?.map((o) => o.args)).toEqual([{ a: pick.a, b: pick.b }]);
        const after = applyMove(withOne, base.seat, MOVE("waterfolkReturnBridge", { a: pick.a, b: pick.b })).state;
        expect(hasBridge(after, base.seat, pick.a, pick.b)).toBe(false);
        expect(after.players[base.seat].bridges).toBe(3);
        expect(after.players[base.seat].specialsUsed).toContain("faction");
        expect(after.pending).toHaveLength(0); // 这座桥不在已拿片的城里：不弹选聚落
        // 这一轮已经用过：下一回合也不再列出来（换一轮引擎会清空 specialsUsed）
        const next = turnOf(after, base.seat);
        expect(factionActions(next, base.seat).map((a) => a.action)).not.toContain("waterfolkReturnBridge");
    });

    it("拆的是撑着已拿片城市的那座桥：弹一个决定，挑一簇算在这座城的范围里，其余的脱开城市", () => {
        const base = start();
        const { a, b, a2, b2 } = bridgePair(base.state);
        // 两簇建筑，只靠这座桥算相邻：城市 0 号，已经拿过一块城市奖励片
        const hexes = [a, a2, b, b2].sort();
        let state = base.state;
        for (const hex of hexes) state = withStructure(state, hex, base.seat, "workshop");
        state = asCity(state, base.seat, hexes);
        state = turnOf(withPlayer(putBridge(state, base.seat, a, b), base.seat, { bridges: 2 }), base.seat);
        const tile = state.cities.find((c) => c.id === 0)!.tile;
        const after = applyMove(state, base.seat, MOVE("waterfolkReturnBridge", { a, b })).state;
        const ask = after.pending[0];
        expect(ask).toMatchObject({ kind: "faction", key: "waterfolkSettle", seat: base.seat });
        const clusters = (ask as Extract<Decision, { kind: "faction" }>).data as { clusters: HexId[][] };
        expect(clusters.clusters).toHaveLength(2);
        // 挑第一簇算在这座城的范围里，另一簇脱开
        const keep = clusters.clusters[0];
        const out = clusters.clusters[1];
        const settled = applyMove(after, base.seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: 0 } },
        }).state;
        const city = settled.cities.find((c) => c.id === 0);
        expect(city).toBeDefined();
        expect(city!.tile).toBe(tile);
        for (const hex of keep) expect(city!.hexes).toContain(hex);
        for (const hex of out) {
            expect(city!.hexes).not.toContain(hex);
            expect(settled.hexes[hex].structure?.city ?? null).toBeNull();
        }
    });

    it("拆的是城里那座单独的工坊的桥：挑那一大簇留下，这座城照旧留着片，单独的工坊脱开城市", () => {
        const base = start();
        const geo = geometryOf(base.state);
        const land = (id: HexId) => geo.byId[id] !== undefined && !geo.byId[id].river;
        // 找一个'能架桥、旁边还有 3 个陆地邻居'的格子 a：四座行会围在 a 这一簇，b 那一格单独一个工坊，只靠 a ↔ b 这座桥连到城里
        let a: HexId | undefined;
        let b: HexId | undefined;
        let near: HexId[] = [];
        for (const id of Object.keys(base.state.hexes).sort()) {
            if (!land(id)) continue;
            const spot = bridgeSpots(geo, id).find(land);
            const around = neighbors(geo, id).filter(land).slice(0, 3);
            if (spot !== undefined && around.length === 3) {
                a = id;
                b = spot;
                near = around;
                break;
            }
        }
        expect(a).toBeDefined();
        const keep = [a!, ...near];
        const hexes = [...keep, b!].sort();
        let next = withPlayer(base.state, base.seat, { tools: 20, coins: 20 });
        for (const hex of keep) next = withStructure(next, hex, base.seat, "guild");
        next = withStructure(next, b!, base.seat, "workshop");
        next = asCity(next, base.seat, hexes);
        next = turnOf(withPlayer(putBridge(next, base.seat, a!, b!), base.seat, { bridges: 2 }), base.seat);
        const tile = next.cities.find((c) => c.id === 0)!.tile;
        const after = applyMove(next, base.seat, MOVE("waterfolkReturnBridge", { a: a!, b: b! })).state;
        const ask = after.pending[0] as Extract<Decision, { kind: "faction" }>;
        expect(ask.key).toBe("waterfolkSettle");
        const clusters = (ask.data as { clusters: HexId[][] }).clusters;
        const big = clusters.findIndex((c) => c.length > 1);
        const lone = clusters.findIndex((c) => c.length === 1);
        expect(big).toBeGreaterThanOrEqual(0);
        expect(lone).toBeGreaterThanOrEqual(0);
        const settled = applyMove(after, base.seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: big } },
        }).state;
        // 四座行会那一簇照旧算在这座城里，片没动；单独的工坊脱开城市
        const city = settled.cities.find((c) => c.id === 0);
        expect(city).toBeDefined();
        expect(city!.tile).toBe(tile);
        for (const hex of clusters[big]) expect(city!.hexes).toContain(hex);
        expect(city!.hexes).not.toContain(b!);
        expect(settled.hexes[b!].structure?.city ?? null).toBeNull();
    });

    it("撑着已拿片城市时没有「不动城市结构」这一项：只能挑一簇算在这座城里", () => {
        const base = start();
        const { a, b, a2, b2 } = bridgePair(base.state);
        const hexes = [a, a2, b, b2].sort();
        let state = base.state;
        for (const hex of hexes) state = withStructure(state, hex, base.seat, "workshop");
        state = asCity(state, base.seat, hexes);
        state = turnOf(withPlayer(putBridge(state, base.seat, a, b), base.seat, { bridges: 2 }), base.seat);
        const after = applyMove(state, base.seat, MOVE("waterfolkReturnBridge", { a, b })).state;
        const ask = after.pending[0] as Extract<Decision, { kind: "faction" }>;
        const choices = factionChoices(after, ask).map((c) => c.value);
        expect(choices).toHaveLength(2);
        expect(choices.some((v) => (v as { cluster: number }).cluster < 0)).toBe(false);
        // 想"只拆桥、不动城市"会被拦：这个值根本没列出来
        expect(validateMove(after, base.seat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: -1 } } })).toBe("invalid-choice");
        // 挑一簇：城市结构跟着变
        const out = ((ask.data as { clusters: HexId[][] }).clusters)[1];
        const settled = applyMove(after, base.seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: 0 } },
        }).state;
        for (const hex of out) expect(settled.hexes[hex].structure?.city ?? null).toBeNull();
        expect(settled.cities.some((c) => c.id === 0)).toBe(true);
    });
});
