// 过去与未来扩展 M6-4：三块创新板块（老桥、大都会、宪法）和白桥
import { describe, it, expect } from "vitest";
import {
    EXPANSION_INNOVATION_IDS, INNOVATION_IDS, SHIP_INNOVATION_IDS,
    applyMove, applyPass, bridgeSpots, createGame, factionCityRewards, findCityCandidate, geometryOf, getLegalMoves,
    innovationBonus, innovationCount, isAdjacent, neighbors, updateCities, validateMove,
    type Bridge, type GameState, type HexId, type Move,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1
const geo = geometryOf(base);
const ready = (overrides: Partial<GameState["players"][number]> = {}, s: GameState = base): GameState =>
    withPlayer(turnOf(s, plains), plains, { coins: 20, ...overrides });

/** 找一座能架的桥 a—b（两头都是空的陆地），再找 a 旁边两格空地 c、d（c、d 也相邻），用来摆 4 座建筑 */
function findBridgeGroup(): { a: HexId; b: HexId; c: HexId; d: HexId } {
    const empty = (h: HexId) => base.hexes[h] !== undefined && base.hexes[h].structure === null;
    for (const a of Object.keys(base.hexes).sort()) {
        if (!empty(a)) continue;
        for (const b of bridgeSpots(geo, a)) {
            if (!empty(b)) continue;
            const near = neighbors(geo, a).filter((h) => empty(h) && h !== b && !neighbors(geo, b).includes(h));
            for (const c of near) {
                const d = near.find((x) => x !== c && neighbors(geo, c).includes(x));
                if (d !== undefined) return { a, b, c, d };
            }
        }
    }
    throw new Error("找不到");
}
const { a: A, b: B, c: C, d: D } = findBridgeGroup();

describe("开局：扩展的创新板块进随机池", () => {
    const opts = (expansion: boolean) => ({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" as const }, ...(expansion ? { expansion } : {}) });
    it("没开扩展：基础的 18 种 + 船扩新增的 9 种", () => {
        for (let i = 0; i < 20; i++) {
            for (const s of createGame(opts(false), `m64-${i}`).board.innovationDisplay) {
                expect([...INNOVATION_IDS, ...SHIP_INNOVATION_IDS]).toContain(s.tile);
            }
        }
    });
    it("开了扩展：21 种一起洗，扩展的 3 种有时摆出来", () => {
        const seen = new Set<string>();
        for (let i = 0; i < 40; i++) for (const s of createGame(opts(true), `m64-${i}`).board.innovationDisplay) seen.add(s.tile);
        for (const id of EXPANSION_INNOVATION_IDS) expect(seen).toContain(id);
    });
});

describe("老桥：白桥", () => {
    // A 上放一座 plains 的工坊，A—B 能架桥
    const took = (s: GameState) => innovationBonus({ ...withStructure(s, A, plains, "workshop"), pending: [] }, plains, "ponteVecchio").state;
    it("拿到时排一个建白桥的决策；建出来的桥标着 neutral，不占手上 3 座桥的名额", () => {
        const s = took(ready({ innovations: ["ponteVecchio"] }));
        expect(s.pending[0]).toMatchObject({ seat: plains, kind: "bridge", neutral: true });
        const spot = getLegalMoves(s, plains).find((m) => m.t === "decide" && m.choice.kind === "bridge" && !("skip" in m.choice))!;
        expect(spot).toBeDefined();
        const { state } = applyMove(s, plains, spot);
        expect(state.bridges.at(-1)).toMatchObject({ owner: plains, neutral: true });
        expect(state.players[plains].bridges).toBe(s.players[plains].bridges);
    });
    it("手上的 3 座桥都用掉了也能建白桥；也可以放弃", () => {
        const s = took(ready({ innovations: ["ponteVecchio"], bridges: 0 }));
        const spot = getLegalMoves(s, plains).find((m) => m.t === "decide" && m.choice.kind === "bridge" && !("skip" in m.choice))!;
        expect(validateMove(s, plains, spot)).toBeNull();
        expect(validateMove(s, plains, { t: "decide", id: s.pending[0].id, choice: { kind: "bridge", skip: true } })).toBeNull();
    });
    it("白桥和木桥一样：连着的两格算相邻", () => {
        const white: Bridge = { owner: plains, a: A, b: B, neutral: true };
        expect(isAdjacent(geo, [white], A, B)).toBe(true);
    });
    it("回合奖励板块「桥」：白桥也算", () => {
        const s = { ...ready({ bonusTile: "bridgePass" }), bridges: [{ owner: plains, a: A, b: B, neutral: true as const }] };
        const { state } = applyPass(s, plains, s.board.bonusTiles[0].id);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 3);
    });
});

describe("老桥：组城", () => {
    // A、B 两座行会（各 2），C、D 两座工坊（各 1）：一共 6 点能量值，差 1 点；A—B 之间一座桥
    const group = (innovations: GameState["players"][number]["innovations"]): GameState => {
        let s = ready({ innovations });
        s = withStructure(withStructure(s, A, plains, "guild"), B, plains, "guild");
        s = withStructure(withStructure(s, C, plains, "workshop"), D, plains, "workshop");
        return { ...s, bridges: [{ owner: plains, a: A, b: B }] };
    };
    it("没有老桥：6 点能量值，组不成城市", () => {
        const s = group([]);
        expect(findCityCandidate(geo, s.hexes, s.bridges, plains)).toBeNull();
        expect(updateCities(s, plains).state.cities).toEqual(s.cities);
    });
    it("有老桥：城里的桥算 1 点能量值，凑够 7 点组成城市；桥不算座数", () => {
        const s = group(["ponteVecchio"]);
        expect(findCityCandidate(geo, s.hexes, s.bridges, plains, 7, 1)?.sort()).toEqual([A, B, C, D].sort());
        const { state, events } = updateCities(s, plains);
        expect(events).toContainEqual(expect.objectContaining({ type: "cityFounded", seat: plains }));
        expect(state.cities.at(-1)!.hexes.sort()).toEqual([A, B, C, D].sort());
        // 只有 3 座建筑时，有桥也不够座数
        const three = { ...s, hexes: { ...s.hexes, [D]: { ...s.hexes[D], structure: null } } };
        expect(findCityCandidate(geo, three.hexes, three.bridges, plains, 6, 1)).toBeNull();
    });
    it("只有一头连着这组建筑、另一头是空地的桥也算（能量值和组城奖励都算）", () => {
        // A 行会、C、D 工坊、E 行会：6 点能量值；A—B 的桥，B 是空地
        const e = [...neighbors(geo, C), ...neighbors(geo, D)].find((h) => base.hexes[h] !== undefined && base.hexes[h].structure === null
            && ![A, B, C, D].includes(h) && !neighbors(geo, B).includes(h))!;
        let s = ready({ innovations: ["ponteVecchio"] });
        s = withStructure(withStructure(s, A, plains, "guild"), e, plains, "guild");
        s = withStructure(withStructure(s, C, plains, "workshop"), D, plains, "workshop");
        s = { ...s, bridges: [{ owner: plains, a: A, b: B }] };
        expect(findCityCandidate(geo, s.hexes, s.bridges, plains, 7, 0)).toBeNull();
        expect(findCityCandidate(geo, s.hexes, s.bridges, plains, 7, 1)?.sort()).toEqual([A, C, D, e].sort());
        const founded = updateCities(s, plains).state;
        const { state } = factionCityRewards(founded, plains, founded.cities.at(-1)!.id, "city-test");
        expect(state.players[plains].coins).toBe(s.players[plains].coins + 2);
    });
    it("组城以后：城里每座桥 2 金币、任选一门学科前进 2 级", () => {
        const s = group(["ponteVecchio"]);
        const founded = updateCities(s, plains).state;
        const cityId = founded.cities.at(-1)!.id;
        const { state, events } = factionCityRewards(founded, plains, cityId, "city-test");
        expect(state.players[plains].coins).toBe(s.players[plains].coins + 2);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { coins: 2 }, reason: "innovationCity" });
        expect(state.pending.filter((d) => d.kind === "scienceLevels" && d.seat === plains && d.levels === 2)).toHaveLength(1);
    });
    it("整个流程走一遍：建出第 4 座建筑组成城市，选城市板块后拿到桥的奖励", () => {
        let s = group(["ponteVecchio"]);
        s = { ...s, hexes: { ...s.hexes, [D]: { ...s.hexes[D], structure: null, terrain: "plains" } } };
        s = withPlayer(s, plains, { tools: 10 });
        const move: Move = { t: "terraformAndBuild", hex: D, spades: 0, build: true };
        expect(validateMove(s, plains, move)).toBeNull();
        const { state } = applyMove(s, plains, move);
        expect(state.cities.some((c) => c.owner === plains && c.hexes.includes(D))).toBe(true);
        expect(state.pending[0]).toMatchObject({ kind: "cityTile", seat: plains });
        expect(state.pending.some((d) => d.kind === "scienceLevels" && d.levels === 2)).toBe(true);
    });
});

describe("大都会、宪法", () => {
    it("大都会：最大一组 6 / 7 / 8+ 座得 12 / 18 / 24 分，不到 6 座不得分", () => {
        // 版图上只留 plains 在 C6 的工坊，从 C6 往外一格一格摆工坊，连成一组
        const cleared = ready();
        const empty: GameState = {
            ...cleared,
            hexes: Object.fromEntries(Object.entries(cleared.hexes).map(([id, h]) => [id, id === "C6" ? h : { ...h, structure: null }])),
        };
        const chain: HexId[] = ["C6"];
        for (let i = 0; chain.length < 8 && i < chain.length; i++) {
            for (const h of neighbors(geo, chain[i])) if (chain.length < 8 && empty.hexes[h] !== undefined && !chain.includes(h)) chain.push(h);
        }
        const withChain = (n: number) => chain.slice(1, n).reduce((s, h) => withStructure(s, h, plains, "workshop"), empty);
        const points = (n: number) => innovationBonus({ ...withChain(n), pending: [] }, plains, "metropolis").state.players[plains].vp - empty.players[plains].vp;
        expect(innovationCount(withChain(5), plains, "largestGroup")).toBe(5);
        expect(points(5)).toBe(0);
        expect(points(6)).toBe(12);
        expect(points(7)).toBe(18);
        expect(points(8)).toBe(24);
    });
    it("宪法：自己所有建筑的能量值加起来（附楼 +1）", () => {
        let s = withStructure(ready(), "C6", plains, "guild"); // 行会 2 + E1 工坊 1
        s = { ...s, hexes: { ...s.hexes, C6: { ...s.hexes.C6, structure: { ...s.hexes.C6.structure!, annex: true } } } }; // 附楼 +1
        expect(innovationCount(s, plains, "power")).toBe(4);
        const { state } = innovationBonus({ ...s, pending: [] }, plains, "constitution");
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 4);
    });
});
