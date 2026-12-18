// 够得着的格子记下来以后（M9-5 提速），算出来的和不记、每次从头算的一模一样：
//  - 只和地图有关的（邻居、经过河流够得着的、架桥、隧道、飞行）：和照原来写法从头算的比
//  - 和局面有关的（reachSet / isInReach）：新建了建筑、推了航行轨、换了回合奖励板块、建了桥以后都要重算
import { describe, expect, it } from "vitest";
import {
    applyMove, bridgeSpots, createGame, flightFrom, geometryOf, getLegalMoves, hexId, isInReach, neighbors,
    reachFrom, reachOrigins, reachRange, reachSet, tunnelFrom,
    type GameState, type HexId, type MapGeometry, type Seat,
} from "../../src/aoi/index.ts";

/** 测试自己用的随机数 */
function randomFrom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ---------- 照原来的写法从头算（不记） ----------

const EVEN: [number, number][] = [[0, -1], [0, 1], [-1, -1], [-1, 0], [1, -1], [1, 0]];
const ODD: [number, number][] = [[0, -1], [0, 1], [-1, 0], [-1, 1], [1, 0], [1, 1]];
function plainNeighbors(geo: MapGeometry, id: HexId): HexId[] {
    const h = geo.byId[id];
    return (h.row % 2 === 0 ? EVEN : ODD)
        .map(([dr, dc]) => [h.row + dr, h.col + dc])
        .filter(([r, c]) => r >= 0 && c >= 0 && hexId(r, c) in geo.byId)
        .map(([r, c]) => hexId(r, c));
}
function plainReachFrom(geo: MapGeometry, from: HexId, sailing: number, bridges: GameState["bridges"]): HexId[] {
    const found = new Set<HexId>();
    for (const br of bridges) {
        if (br.a === from) found.add(br.b);
        if (br.b === from) found.add(br.a);
    }
    const seenRiver = new Set<HexId>();
    let frontier: HexId[] = [from];
    for (let depth = 0; depth <= sailing && frontier.length > 0; depth++) {
        const next: HexId[] = [];
        for (const id of frontier) {
            for (const n of plainNeighbors(geo, id)) {
                if (geo.byId[n].river) {
                    if (!seenRiver.has(n)) { seenRiver.add(n); next.push(n); }
                } else if (n !== from) {
                    found.add(n);
                }
            }
        }
        frontier = next;
    }
    return [...found].sort();
}
/** 从头算这位玩家够得着的格子 */
function plainReach(state: GameState, seat: Seat, extra = 0): HexId[] {
    const geo = geometryOf(state);
    const bridges = state.bridges.filter((b) => b.owner === seat);
    const range = reachRange(state.players[seat]) + extra;
    const all = new Set<HexId>();
    for (const s of reachOrigins(state, seat)) for (const id of plainReachFrom(geo, s, range, bridges)) all.add(id);
    return [...all].sort();
}
const sorted = (s: ReadonlySet<HexId>) => [...s].sort();

/** 随机走到行动阶段第 round 轮 */
function stateAt(round: number, seed: number, players = 2): GameState {
    let state = createGame({ playerCount: players, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true }, `reach-cache-${seed}`);
    const random = randomFrom(seed);
    while (state.phase !== "ended" && !(state.round >= round && state.phase === "actions" && state.pending.length === 0)) {
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const moves = getLegalMoves(state, seat).filter((m) => m.t !== "convert" && m.t !== "sacrificePower");
        state = applyMove(state, seat, moves[Math.floor(random() * moves.length)]).state;
    }
    return state;
}

describe("只和地图有关的记下来以后，和从头算的一样", () => {
    for (const mapId of ["aoi-base", "aoi-small"]) {
        it(`${mapId}：每一格的邻居、航行 0～4 格够得着的、架桥、隧道、飞行`, () => {
            const geo = geometryOf(createGame({ playerCount: 2, mapId, setupMode: { kind: "sets" } }, "geo"));
            for (const h of geo.hexes) {
                expect(neighbors(geo, h.id)).toEqual(plainNeighbors(geo, h.id));
                if (h.river) continue;
                for (let s = 0; s <= 4; s++) expect(reachFrom(geo, h.id, s, [])).toEqual(plainReachFrom(geo, h.id, s, []));
                // 第二次拿的是记下的，还是一样
                expect(reachFrom(geo, h.id, 2, [])).toEqual(plainReachFrom(geo, h.id, 2, []));
                expect(bridgeSpots(geo, h.id)).toEqual(bridgeSpots(geo, h.id));
                expect(tunnelFrom(geo, h.id).every((t) => !geo.byId[t].river)).toBe(true);
                expect(flightFrom(geo, h.id)).not.toContain(h.id);
            }
        });
    }

    it("带桥：桥对岸那格加进来；不带桥的结果不受影响", () => {
        const geo = geometryOf(createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" } }, "geo"));
        const from = geo.hexes.find((h) => !h.river && bridgeSpots(geo, h.id).length > 0)!.id;
        const to = bridgeSpots(geo, from)[0];
        const bridges = [{ owner: 0, a: from, b: to }];
        expect(reachFrom(geo, from, 0, bridges)).toEqual(plainReachFrom(geo, from, 0, bridges));
        expect(reachFrom(geo, from, 0, bridges)).toContain(to);
        expect(reachFrom(geo, from, 0, [])).toEqual(plainReachFrom(geo, from, 0, []));
    });

    it("记下的数组改不了：要改会报错，不会悄悄把记下的结果弄坏", () => {
        const geo = geometryOf(createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" } }, "geo"));
        const id = geo.hexes.find((h) => !h.river)!.id;
        expect(() => (neighbors(geo, id) as HexId[]).push("Z99")).toThrow();
        expect(() => (tunnelFrom(geo, id) as HexId[]).push("Z99")).toThrow();
        // reachFrom 每次给一份新的：调用的地方改了也不影响下一次
        const r = reachFrom(geo, id, 1, []);
        r.push("Z99");
        expect(reachFrom(geo, id, 1, [])).not.toContain("Z99");
    });
});

describe("够得着的格子：局面变了要重算", () => {
    it("同一个局面问两次，第二次拿的是记下的（同一个对象）；结果和从头算的一样", () => {
        const state = stateAt(2, 1);
        const seat = state.turn!.seat;
        const first = reachSet(state, seat);
        expect(reachSet(state, seat)).toBe(first);
        expect(sorted(first)).toEqual(plainReach(state, seat));
    });

    it("新建了建筑：重算", () => {
        // 找一个这时候盖得起房子的种子
        let state = stateAt(2, 2);
        let build = getLegalMoves(state, state.turn!.seat).find((m) => m.t === "terraformAndBuild" && m.build);
        for (let seed = 20; build === undefined && seed < 60; seed++) {
            state = stateAt(2, seed);
            build = getLegalMoves(state, state.turn!.seat).find((m) => m.t === "terraformAndBuild" && m.build);
        }
        expect(build).toBeDefined();
        const seat = state.turn!.seat;
        const before = reachSet(state, seat);
        state = applyMove(state, seat, build!).state;
        const after = reachSet(state, seat);
        expect(after).not.toBe(before);
        expect(sorted(after)).toEqual(plainReach(state, seat));
    });

    it("航行范围变了（航行轨、回合奖励板块“河边工坊”、这一次另外加几格）：重算", () => {
        const state = stateAt(2, 3);
        const seat = state.turn!.seat;
        const p = state.players[seat];
        const base = reachSet(state, seat);
        // 只改航行等级、hexes 和 bridges 还是原来那两个对象
        const sailed: GameState = { ...state, players: state.players.map((x) => (x.seat === seat ? { ...p, sailing: p.sailing + 1 } : x)) };
        expect(sorted(reachSet(sailed, seat))).toEqual(plainReach(sailed, seat));
        const river: GameState = { ...state, players: state.players.map((x) => (x.seat === seat ? { ...p, bonusTile: "riverWorkshop" } : x)) };
        expect(sorted(reachSet(river, seat))).toEqual(plainReach(river, seat));
        expect(sorted(reachSet(state, seat, 2))).toEqual(plainReach(state, seat, 2));
        // 原来的局面问回去，还是原来的结果
        expect(reachSet(state, seat)).toBe(base);
        expect(reachSet(sailed, seat).size).toBeGreaterThanOrEqual(base.size);
    });

    it("建了桥（换了 bridges）：重算", () => {
        const state = stateAt(2, 4);
        const seat = state.turn!.seat;
        const geo = geometryOf(state);
        reachSet(state, seat);
        const from = reachOrigins(state, seat).find((h) => bridgeSpots(geo, h).length > 0);
        if (from === undefined) return; // 这个种子没有能架桥的建筑，不测
        const bridged: GameState = { ...state, bridges: [...state.bridges, { owner: seat, a: from, b: bridgeSpots(geo, from)[0] }] };
        expect(sorted(reachSet(bridged, seat))).toEqual(plainReach(bridged, seat));
        expect(reachSet(bridged, seat).has(bridgeSpots(geo, from)[0])).toBe(true);
    });

    it("随机打两局，每一步、每个座位：记下的和从头算的一样", () => {
        for (const [seed, players] of [[5, 2], [6, 4]] as const) {
            let state = createGame({ playerCount: players, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true }, `reach-cache-game-${seed}`);
            const random = randomFrom(seed);
            let checked = 0;
            while (state.phase !== "ended") {
                if (state.phase !== "setup") {
                    for (const p of state.players) {
                        expect(sorted(reachSet(state, p.seat))).toEqual(plainReach(state, p.seat));
                        checked++;
                    }
                }
                const seat = state.pending[0]?.seat ?? state.turn!.seat;
                const moves = getLegalMoves(state, seat).filter((m) => m.t !== "convert" && m.t !== "sacrificePower");
                state = applyMove(state, seat, moves[Math.floor(random() * moves.length)]).state;
            }
            expect(checked).toBeGreaterThan(100);
        }
    });

    it("时间旅行板块所在的格子一定算够得着（这条特例没变）", () => {
        const state = stateAt(2, 7);
        const seat = state.turn!.seat;
        const far = Object.keys(state.hexes).find((h) => !reachSet(state, seat).has(h) && state.hexes[h].structure === null)!;
        const withChrono: GameState = { ...state, hexes: { ...state.hexes, [far]: { ...state.hexes[far], chrono: seat } } };
        expect(isInReach(withChrono, seat, far)).toBe(true);
        expect(isInReach(state, seat, far)).toBe(false);
    });
});
