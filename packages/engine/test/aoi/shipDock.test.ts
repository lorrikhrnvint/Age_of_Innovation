// 船扩核心规则：拿到的帆船只能摆在"自己码头标记相邻的河流格"上，船不留在供应堆等
// （船只有两个地方：版图的河流格上、自己的供应堆里；供应堆的数目 = 船位 − 版图上的船）
import { describe, it, expect } from "vitest";
import {
    applyDecide, applyMove, applyShipMoveEnd, createGame, dockHexes, geometryOf, isCoastal, neighbors, shipSlots,
    type GameState, type HexId,
} from "../../src/aoi/index.ts";
import { shipDecisions } from "../../src/aoi/shipSkills.ts";
import { applyShipPlace } from "../../src/aoi/ships.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const seat = seatOf(base, "plains");
const geo = geometryOf(base);
const rivers = geo.hexes.filter((h) => h.river).map((h) => h.id);
const river = rivers[0];
const nextRiver = neighbors(geo, river).find((n) => geo.byId[n]?.river === true)!;
const thirdRiver = rivers.find((r) => r !== river && r !== nextRiver && neighbors(geo, nextRiver).includes(r))
    ?? rivers.find((r) => r !== river && r !== nextRiver)!;
/** 临河的格子 */
const coastal: HexId = Object.keys(base.hexes).find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
const nearDock = neighbors(geo, coastal).filter((n) => geo.byId[n]?.river === true).sort();

/** 平原玩家：一座临河工坊 + 码头压在上面，手里几艘船 */
function docked(over: Parameters<typeof withPlayer>[2] = {}, coastalHex: HexId = coastal): GameState {
    const s = withStructure(turnOf({ ...base, pending: [] }, seat), coastalHex, seat, "workshop");
    return withPlayer(s, seat, { dock: coastalHex, docks: [coastalHex], ...over });
}

describe("拿到帆船：只能摆在码头旁边的河流格上", () => {
    it("码头旁边有河：决策给的选项就是那几格，不包含别的河格", () => {
        const s = docked({ ships: 3 });
        const d = shipDecisions(s, seat, 2, "test");
        expect(d).toHaveLength(2);
        for (const one of d) {
            if (one.kind !== "shipPlace") throw new Error("不是下水决策");
            expect([...one.options].sort()).toEqual(nearDock);
            expect(one.options).not.toContain(river === nearDock[0] ? nextRiver : river);
        }
    });

    it("没有码头：一艘也排不出来（拿不到船）", () => {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, { ships: 3, dock: undefined, docks: [] });
        expect(shipDecisions(s, seat, 2, "test")).toEqual([]);
    });

    it("供应堆里没船：排不出来（船都在版图上了）", () => {
        const s = docked({ ships: 0, shipPos: { 0: river, 1: nextRiver, 2: thirdRiver } });
        expect(shipDecisions(s, seat, 1, "test")).toEqual([]);
    });

    it("版图上没有空船位：就算供应堆里记着船也排不出来（不白丢船）", () => {
        const s = docked({ ships: 2, shipPos: { 0: river, 1: nextRiver, 2: thirdRiver } });
        expect(shipDecisions(s, seat, 2, "test")).toEqual([]);
    });
});

describe("下水这一步：只会从供应堆拿一艘出来", () => {
    it("放下去以后：供应堆 −1、版图上 +1", () => {
        const s = docked({ ships: 2 });
        const d = shipDecisions(s, seat, 1, "test")[0];
        if (d.kind !== "shipPlace") throw new Error("不是下水决策");
        const placed = applyDecide(s, seat, { kind: "shipPlace", hex: d.options[0] });
        expect(placed.state.players[seat].ships).toBe(1);
        expect(Object.keys(placed.state.players[seat].shipPos ?? {})).toHaveLength(1);
    });

    it("供应堆空、又硬要放：什么都不变（不会凭空多出一艘船）", () => {
        const s = docked({ ships: 0, shipPos: { 0: river, 1: nextRiver, 2: thirdRiver } });
        const forced: GameState = { ...s, pending: [{ id: "x", seat, kind: "shipPlace", options: nearDock }] };
        const after = applyShipPlace(forced, seat, nearDock[0]);
        expect(after.state.players[seat].ships).toBe(0);
        expect(Object.keys(after.state.players[seat].shipPos ?? {})).toHaveLength(3);
        expect(after.state.pending).toEqual([]);
    });
});

describe("船位上限", () => {
    it("平常 3 个船位；25 贸易船队（shipSlots 5）是 5 个", () => {
        expect(shipSlots(docked({}).players[seat])).toBe(3);
        expect(shipSlots(docked({ shipSlots: 5 }).players[seat])).toBe(5);
    });

    it("船因贸易退回供应堆：25 号的供应堆最多 5 艘，不会变成 6", () => {
        // 25 号玩家：5 艘船，其中 1 艘停在别人的建筑上（贸易结束要退回供应堆）
        const other = seatOf(base, "swamp");
        const s0 = withStructure(turnOf({ ...base, pending: [] }, seat), coastal, other, "workshop");
        const s = withPlayer(s0, seat, {
            shipSlots: 5, ships: 4, shipPos: { 0: coastal }, shipMoveActive: true,
        } as never);
        const st: GameState = { ...s, turn: { ...s.turn!, shipMoveActive: true, shipWalk: { 0: 1 }, shipDone: [0] } };
        const ended = applyShipMoveEnd(st, seat);
        expect(ended.state.players[seat].ships).toBe(5);
        expect(ended.state.hexes[coastal].marks).toContain(seat);
    });
});

describe("开局与老存档", () => {
    it("新开一局：每人 3 艘船都在供应堆、版图上一艘都没有", () => {
        const g = createGame({
            playerCount: 3, mapId: "aoi-base", terrain: ["plains", "swamp", "desert"],
            setupMode: { kind: "sets" },
        } as never, "dock-rule");
        for (const p of g.players) {
            expect(p.ships).toBe(3);
            expect(Object.keys(p.shipPos ?? {})).toHaveLength(0);
        }
    });

    it("开局放完 2 座临河初始工坊后，每人最多只能放置 1 个码头标记（不会因 syncDocks 抢跑变成 2 个）", () => {
        const g0 = createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true }, "dock-max-1");
        let state: GameState = {
            ...g0,
            board: {
                ...g0.board,
                setupSets: g0.board.setupSets.map((s, i) => (
                    i === 0 ? { ...s, planning: "plains", faction: "philosophers", bonusTile: "coins6" } :
                    i === 1 ? { ...s, planning: "swamp", faction: "navigators", bonusTile: "guildBuild" } : s
                )),
            },
        };
        while (state.pending[0]?.kind === "pickSet") {
            const d = state.pending[0];
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "pickSet", set: d.options[0] } }).state;
        }
        while (state.pending[0]?.kind === "shipSkill") {
            const d = state.pending[0];
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
        }
        // 座位 0 的两座初始工坊都挑临河格；座位 1 的两座初始工坊都挑内陆格
        while (state.phase === "setup") {
            const d = state.pending[0];
            if (d?.kind !== "initialWorkshop") throw new Error(`unexpected setup decision: ${d?.kind}`);
            const terrain = state.players[d.seat].homeTerrain;
            const candidates = Object.entries(state.hexes)
                .filter(([, h]) => h.terrain === terrain && h.structure === null)
                .map(([hex]) => hex);
            const coastalCandidates = candidates.filter((hex) => isCoastal(state, hex));
            const inlandCandidates = candidates.filter((hex) => !isCoastal(state, hex));
            const hex = d.seat === 0
                ? coastalCandidates[0]
                : (inlandCandidates[0] ?? candidates[0]);
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex } }).state;
        }
        // 座位 0 有 2 座临河初始工坊，回答 setup-dock 前身上必须是 0 个码头标记
        expect(dockOptionsCount(state, 0)).toBe(2);
        for (const p of state.players) {
            if (state.pending.some((d) => d.seat === p.seat && d.kind === "dock")) {
                expect(dockHexes(state, p)).toHaveLength(0);
            }
        }
        // 回答所有开局 dock 决策（故意选第 2 座临河建筑，验证第 1 座不会被自动压上码头标记）
        while (state.pending[0]?.kind === "dock") {
            const d = state.pending[0];
            const pick = d.options[d.options.length - 1];
            const res = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "dock", hex: pick } });
            state = res.state;
            expect(dockHexes(state, state.players[d.seat])).toEqual([pick]);
            expect(res.events.filter((e) => e.type === "dockPlaced")).toHaveLength(1);
        }
        expect(dockHexes(state, state.players[0])).toHaveLength(1);
        for (const p of state.players) {
            expect(dockHexes(state, p).length).toBeLessThanOrEqual(1);
        }
    });
});

function dockOptionsCount(state: GameState, seat: number): number {
    return Object.entries(state.hexes).filter(([hex, h]) => h.structure?.owner === seat && isCoastal(state, hex)).length;
}
