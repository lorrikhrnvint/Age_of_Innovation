// 船扩的 7 种能力板块：进抽取池、每种张数随人数，以及各自的效果
//  - shipColonise：用 1 艘船抵掉工坊的建造费用时 3 分
//  - shipPassBig：pass 时沿河的宫殿 / 大学 / 船厂 / 纪念碑（含白色的）每座 2 分
//  - shipSpecial：特殊行动免费拿 1 艘帆船（照常摆到码头旁边的河流格）
//  - shipGoodsPort：拿牌时 3 箱、1 艘帆船、1 个码头标记（没有临河建筑就先记着）
//  - shipPublicCoins：每做一次公共行动（书本行动、能量行动）2 金币
//  - shipTradeScore：放贸易标记时大建筑 2 分、小建筑 1 分
//  - shipPassTrade：pass 时 1 分，再每 3 个贸易标记 2 分
import { describe, it, expect } from "vitest";
import {
    applyBookAction, applyCompetency, applyDecide, applyDock, applyMove, applyPowerAction, applyShipPlace, applySpecialAction, applyTerraformAndBuild,
    competencyPassVp, createGame, decisionGroup, dockOptions, dockRiverHexes, geometryOf, getLegalMoves, isCoastal, neighbors, validateMove, validateSpecialAction, applyShipMoveEnd,
    type CompetencyId, type GameState, type HexId,
} from "../../src/aoi/index.ts";
import { SHIP_COMPETENCY_IDS } from "../../src/aoi/content/competencies.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const seat = seatOf(base, "plains");
const other = seatOf(base, "swamp");
const geo = geometryOf(base);
/** 临河的格子 */
const coastal: HexId = Object.keys(base.hexes)
    .find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
const riverNear = neighbors(geo, coastal).find((n) => geo.byId[n]?.river === true)!;
/** 不临河的空格 */
const inland: HexId = Object.keys(base.hexes)
    .find((h) => base.hexes[h].structure === null && !neighbors(geo, h).some((n) => geo.byId[n]?.river === true)
        && h !== coastal)!;

/** 把某块牌塞进展示区第一格，列和行都不影响效果；再排一个"选它"的决策 */
function offering(state: GameState, tile: CompetencyId): GameState {
    return {
        ...state,
        board: {
            ...state.board,
            competencyGrid: { ...state.board.competencyGrid, banking: [tile, ...state.board.competencyGrid.banking.slice(1)] },
            competenciesLeft: { ...state.board.competenciesLeft, [tile]: 1 },
        },
        pending: [{ id: "c", seat, kind: "competency", options: [tile] }],
    };
}

/** 平原玩家：一座临河工坊压着码头，手里几艘船 */
function docked(over: Parameters<typeof withPlayer>[2] = {}): GameState {
    const s = withStructure(turnOf({ ...base, pending: [] }, seat), coastal, seat, "workshop");
    return withPlayer(s, seat, { dock: coastal, docks: [coastal], ships: 3, ...over });
}

describe("抽取池与张数", () => {
    it("船扩的 7 种都进了洗牌池（多种子里都翻到过）", () => {
        const seen = new Set<CompetencyId>();
        for (let i = 0; i < 80; i++) {
            const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, `ship-c-${i}`);
            for (const id of [...Object.values(g.board.competencyGrid).flat(), ...g.board.competenciesOut]) seen.add(id);
        }
        for (const id of SHIP_COMPETENCY_IDS) expect(seen).toContain(id);
    });

    it("船扩全部 16 种能力板块张数：2~3 人 2 张、4 人 3 张、5 人 4 张", () => {
        for (const [players, copies] of [[2, 2], [3, 2], [4, 3], [5, 4]] as const) {
            const g = createGame({ playerCount: players, mapId: "aoi-base", setupMode: { kind: "sets" } }, "ship-copies");
            for (const id of Object.values(g.board.competencyGrid).flat()) {
                expect(g.board.competenciesLeft[id]).toBe(copies);
            }
            for (const slot of g.board.extraCompetencySlots ?? []) {
                expect(g.board.competenciesLeft[slot.tile]).toBe(copies);
            }
        }
    });
});

describe("殖民得分：用船抵掉工坊的建造费用", () => {
    /** 在临河格用一艘船抵掉工坊费用（地形先改成家园地形，省掉铲子） */
    function pay(state: GameState): GameState {
        const terrain = state.players[seat].homeTerrain;
        const ready: GameState = {
            ...state,
            hexes: { ...state.hexes, [coastal]: { ...state.hexes[coastal], terrain, structure: null } },
        };
        return applyTerraformAndBuild(ready, seat, coastal, 0, true, false, false, true).state;
    }

    it("有这块牌：建完得 3 分；船退回供应堆", () => {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, {
            shipPos: { 0: riverNear }, ships: 2, competencies: ["shipColonise"],
        });
        const after = pay(s);
        expect(after.players[seat].vp).toBe(s.players[seat].vp + 3);
        expect(after.players[seat].ships).toBe(3);
        expect(after.hexes[coastal].structure).toMatchObject({ owner: seat, type: "workshop" });
    });

    it("没有这块牌：不加分（照样能抵掉费用）", () => {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, { shipPos: { 0: riverNear }, ships: 2 });
        expect(pay(s).players[seat].vp).toBe(s.players[seat].vp);
    });

    it("免费铲子铲+造时，也可以立即退 1 艘相邻帆船支付工坊费用（0 工具 0 金币也能建，照常触发殖民得分与换箱）", () => {
        const home = base.players[seat].homeTerrain;
        const otherTerrain = home === "plains" ? "swamp" : "plains";
        const s: GameState = {
            ...withPlayer(turnOf({ ...base, pending: [] }, seat), seat, {
                tools: 0, coins: 0, vp: 10, shipPos: { 0: riverNear }, ships: 2, competencies: ["shipColonise"],
            }),
            hexes: { ...base.hexes, [coastal]: { ...base.hexes[coastal], terrain: otherTerrain, structure: null } },
            pending: [{ id: "sp-1", seat, kind: "spades", spades: 1, canBuild: true }],
        };
        const { state: after, events } = applyDecide(s, seat, { kind: "spades", hex: coastal, build: true, shipPay: true });
        expect(after.hexes[coastal].terrain).toBe(home);
        expect(after.hexes[coastal].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(after.players[seat].tools).toBe(0);
        expect(after.players[seat].coins).toBe(0);
        expect(after.players[seat].ships).toBe(3);
        expect(after.players[seat].shipPos).toEqual({});
        expect(after.players[seat].vp).toBe(13); // shipColonise +3 分
        expect(events.some((e) => e.type === "shipReturned" && e.forBuild === true)).toBe(true);
        expect(after.pending[0]).toMatchObject({ seat, kind: "shipPayBox", hex: coastal });
    });

    it("经由 applyMove 执行免费铲+造退船抵费：触发 -1 分换 1 箱、回合计分/奖励板殖民得分与工坊/河边工坊得分", () => {
        const home = base.players[seat].homeTerrain;
        const otherTerrain = home === "plains" ? "swamp" : "plains";
        const s: GameState = {
            ...withPlayer(turnOf({ ...base, pending: [] }, seat), seat, {
                tools: 0, coins: 0, vp: 10, shipPos: { 0: riverNear }, ships: 2,
                competencies: ["shipColonise"], bonusTile: "coloniseScore",
            }),
            board: { ...base.board, roundScores: ["coloniseMedicine", ...base.board.roundScores.slice(1)] },
            hexes: { ...base.hexes, [coastal]: { ...base.hexes[coastal], terrain: otherTerrain, structure: null } },
            pending: [{ id: "sp-1", seat, kind: "spades", spades: 1, canBuild: true }],
        };
        const move = { t: "decide" as const, id: "sp-1", choice: { kind: "spades" as const, hex: coastal, build: true, shipPay: true } };
        expect(validateMove(s, seat, move)).toBeNull();
        const { state: after, events } = applyMove(s, seat, move);
        // shipColonise (+3) + coloniseMedicine (+3) + coloniseScore (+3) = +9 分
        expect(after.players[seat].vp).toBe(19);
        expect(events.some((e) => e.type === "built" && e.hex === coastal && e.structure === "workshop")).toBe(true);
        expect(events.some((e) => e.type === "shipReturned" && e.forBuild === true)).toBe(true);
        expect(after.pending[0]).toMatchObject({ seat, kind: "shipPayBox", hex: coastal });
        // 再确认选"失 1 分，拿 1 箱"生效
        const payBoxMove = { t: "decide" as const, id: after.pending[0].id, choice: { kind: "shipPayBox" as const, accept: true } };
        expect(validateMove(after, seat, payBoxMove)).toBeNull();
        const boxed = applyMove(after, seat, payBoxMove).state;
        expect(boxed.players[seat].vp).toBe(18);
        expect(boxed.players[seat].boxes).toBe((after.players[seat].boxes ?? 0) + 1);
    });

    it("免费铲子多铲用完后在第一格建工坊（spades=0, firstHex）也支持退船抵费", () => {
        const home = base.players[seat].homeTerrain;
        const s: GameState = {
            ...withPlayer(turnOf({ ...base, pending: [] }, seat), seat, {
                tools: 0, coins: 0, vp: 10, shipPos: { 0: riverNear }, ships: 2,
            }),
            hexes: { ...base.hexes, [coastal]: { ...base.hexes[coastal], terrain: home, structure: null } },
            pending: [{ id: "sp-1-build", seat, kind: "spades", spades: 0, canBuild: true, firstHex: coastal }],
        };
        const { state: after, events } = applyDecide(s, seat, { kind: "spades", hex: coastal, build: true, shipPay: true });
        expect(after.hexes[coastal].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(after.players[seat].ships).toBe(3);
        expect(events.some((e) => e.type === "shipReturned" && e.forBuild === true)).toBe(true);
        expect(after.pending[0]).toMatchObject({ seat, kind: "shipPayBox", hex: coastal });
    });

    it("自带免费工坊的铲+造（如蜥蜴起城奖励 freeWorkshop）不能用船替代支付费用", () => {
        const home = base.players[seat].homeTerrain;
        const otherTerrain = home === "plains" ? "swamp" : "plains";
        const s: GameState = {
            ...withPlayer(turnOf({ ...base, pending: [] }, seat), seat, {
                tools: 0, coins: 0, vp: 10, shipPos: { 0: riverNear }, ships: 2, competencies: ["shipColonise"],
            }),
            hexes: { ...base.hexes, [coastal]: { ...base.hexes[coastal], terrain: otherTerrain, structure: null } },
            pending: [{ id: "lizard-city-spade", seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true }],
        };
        expect(validateMove(s, seat, { t: "decide", id: "lizard-city-spade", choice: { kind: "spades", hex: coastal, build: true, shipPay: true } })).toBe("bad-move");
        const legal = getLegalMoves(s, seat);
        expect(legal.some((m) => m.t === "decide" && m.choice.kind === "spades" && "shipPay" in m.choice && m.choice.shipPay === true)).toBe(false);
    });
});

// 船扩核心规则补完的那一句：退船抵掉工坊花费以后，可以 -1 分换 1 个交易点（1 箱），也可以不换
describe("用船抵费以后：-1 分换 1 个箱子（交易点）", () => {
    function built(over: Parameters<typeof withPlayer>[2] = {}): GameState {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, { shipPos: { 0: riverNear }, ships: 2, ...over });
        const terrain = s.players[seat].homeTerrain;
        const ready: GameState = { ...s, hexes: { ...s.hexes, [coastal]: { ...s.hexes[coastal], terrain, structure: null } } };
        return applyTerraformAndBuild(ready, seat, coastal, 0, true, false, false, true).state;
    }

    it("用船抵费建工坊以后，先问一句要不要 -1 分换 1 箱", () => {
        const s = built();
        expect(s.pending[0]).toMatchObject({ seat, kind: "shipPayBox", hex: coastal });
    });

    it("要：扣 1 分、箱子 +1", () => {
        const s = built({ boxes: 2, vp: 10 });
        const after = applyDecide(s, seat, { kind: "shipPayBox", accept: true }).state;
        expect(after.players[seat].vp).toBe(9);
        expect(after.players[seat].boxes).toBe(3);
        expect(after.pending).toEqual([]);
    });

    it("不要：分数、箱子都不动，决策照样消掉", () => {
        const s = built({ boxes: 2, vp: 10 });
        const after = applyDecide(s, seat, { kind: "shipPayBox", accept: false }).state;
        expect(after.players[seat].vp).toBe(10);
        expect(after.players[seat].boxes).toBe(2);
        expect(after.pending).toEqual([]);
    });

    it("箱子已经 15 个（到顶）：要了也只扣 1 分，箱子不再涨", () => {
        const s = built({ boxes: 15, vp: 4 });
        const after = applyDecide(s, seat, { kind: "shipPayBox", accept: true }).state;
        expect(after.players[seat].vp).toBe(3);
        expect(after.players[seat].boxes).toBe(15);
    });

    it("72 版以前的老存档：不排这个决策（保证老对局重放不串）", () => {
        const old: GameState = { ...turnOf({ ...base, pending: [] }, seat), contractVersion: 71 };
        const s = withPlayer(old, seat, { shipPos: { 0: riverNear }, ships: 2 });
        const terrain = s.players[seat].homeTerrain;
        const ready: GameState = { ...s, hexes: { ...s.hexes, [coastal]: { ...s.hexes[coastal], terrain, structure: null } } };
        expect(applyTerraformAndBuild(ready, seat, coastal, 0, true, false, false, true).state.pending).toEqual([]);
    });
});

describe("大建得分：pass 时数沿河的大建筑", () => {
    it("沿河的宫殿 2 分、大学在 inland 不算；白色的也算", () => {
        let s = withStructure(turnOf(base, seat), coastal, seat, "palace");
        s = withStructure(s, inland, seat, "university");
        s = withPlayer(s, seat, { competencies: ["shipPassBig"] });
        expect(competencyPassVp(s, seat)).toBe(2);

        const white: GameState = {
            ...s,
            hexes: { ...s.hexes, [coastal]: { ...s.hexes[coastal], structure: { ...s.hexes[coastal].structure!, neutral: true } } },
        };
        expect(competencyPassVp(white, seat)).toBe(2);
    });

    it("工坊、行会不算分", () => {
        const s = withPlayer(withStructure(turnOf(base, seat), coastal, seat, "workshop"), seat, { competencies: ["shipPassBig"] });
        expect(competencyPassVp(s, seat)).toBe(0);
    });
});

describe("帆船：特殊行动免费拿 1 艘", () => {
    it("有码头、供应堆里有船：排一个下水决策，选项是码头旁边的河流格", () => {
        const s = docked({ competencies: ["shipSpecial"] });
        expect(validateSpecialAction(s, seat, "competency:shipSpecial")).toBeNull();
        const after = applySpecialAction(s, seat, "competency:shipSpecial").state;
        expect(after.pending[0]).toMatchObject({ seat, kind: "shipPlace" });
        if (after.pending[0].kind !== "shipPlace") throw new Error("不是下水决策");
        expect([...after.pending[0].options].sort()).toEqual(neighbors(geo, coastal).filter((n) => geo.byId[n]?.river).sort());
    });

    it("没有码头：照样能做，但一艘船也拿不到（这一次特殊行动算用掉）", () => {
        const s = docked({ competencies: ["shipSpecial"], dock: undefined, docks: [] });
        expect(validateSpecialAction(s, seat, "competency:shipSpecial")).toBeNull();
        const after = applySpecialAction(s, seat, "competency:shipSpecial").state;
        expect(after.pending.filter((d) => d.kind === "shipPlace")).toEqual([]);
        expect(after.players[seat].specialsUsed).toContain("competency:shipSpecial");
        expect(after.players[seat].ships).toBe(s.players[seat].ships);
        expect(after.turn?.mainActionDone).toBe(true);
    });

    it("船位已经满了（3 艘都在版图）：照样能做，不排决策、船不会凭空多一艘", () => {
        const s = docked({ competencies: ["shipSpecial"], shipPos: { 0: coastal }, ships: 1 });
        // 船位 3 个：0 号占着，剩 2 个空位 → 还能放；把 3 个位子全占掉才算满
        const full = withPlayer(s, seat, { shipPos: { 0: coastal, 1: riverNear, 2: riverNear }, ships: 1 });
        expect(validateSpecialAction(full, seat, "competency:shipSpecial")).toBeNull();
        const after = applySpecialAction(full, seat, "competency:shipSpecial").state;
        expect(after.pending.filter((d) => d.kind === "shipPlace")).toEqual([]);
        expect(after.players[seat].ships).toBe(1);
    });
});

describe("箱子码头船：3 箱 + 1 船 + 1 码头标记", () => {
    it("还没有码头、但有临河建筑：箱子 +3，排一个压码头的决策（压好后接着下水）", () => {
        const s = offering(docked({ competencies: [], ships: 1, boxes: 5, dock: undefined, docks: [] }), "shipGoodsPort");
        const { state } = applyCompetency(s, seat, "shipGoodsPort");
        expect(state.players[seat].boxes).toBe((s.players[seat].boxes ?? 0) + 3);
        const dockDecision = state.pending.find((d) => d.kind === "dock");
        expect(dockDecision).toMatchObject({ seat, kind: "dock", thenShips: 1 });
    });

    it("已有码头且还有其他可压码头的临河建筑：同时排 dock 与 shipPlace，可自由选择先放码头或先放船，且新船可放在任意码头旁河格", () => {
        const baseState = docked({ competencies: [], ships: 2, boxes: 5 });
        const secondCoastal = Object.keys(baseState.hexes).find((hex) => hex !== coastal && baseState.hexes[hex].structure === null && isCoastal(baseState, hex))!;
        const withSecond: GameState = {
            ...baseState,
            hexes: {
                ...baseState.hexes,
                [secondCoastal]: { terrain: baseState.players[seat].homeTerrain, structure: { owner: seat, type: "workshop", neutral: false, annex: false, city: null } },
            },
        };
        const s = offering(withSecond, "shipGoodsPort");
        const { state } = applyCompetency(s, seat, "shipGoodsPort");

        // 两个决策并列在 decisionGroup 里，可自由选择先后顺序
        const group = decisionGroup(state);
        const dockD = group.find((d) => d.kind === "dock");
        const shipD = group.find((d) => d.kind === "shipPlace");
        expect(dockD).toBeDefined();
        expect(shipD).toBeDefined();
        expect(dockD!.kind === "dock" && dockD!.thenShips).toBeUndefined();
        expect(dockOptions(state, seat)).toContain(secondCoastal);

        // 路径 A：先放船（摆在旧码头旁河格），再放新码头
        const shipFirst = applyMove(state, seat, { t: "decide", id: shipD!.id, choice: { kind: "shipPlace", hex: riverNear } }).state;
        expect(shipFirst.players[seat].shipPos?.[0]).toBe(riverNear);
        expect(shipFirst.pending.some((d) => d.kind === "dock")).toBe(true);
        const dockSecond = applyMove(shipFirst, seat, { t: "decide", id: dockD!.id, choice: { kind: "dock", hex: secondCoastal } }).state;
        expect(dockSecond.players[seat].docks).toContain(secondCoastal);

        // 路径 B：先放新码头，放完后 shipPlace 选项刷新为包含新旧所有码头旁的河格，仍可摆在旧码头旁河格
        const dockFirst = applyDock(state, seat, secondCoastal).state;
        const refreshedShip = dockFirst.pending.find((d) => d.kind === "shipPlace");
        expect(refreshedShip).toBeDefined();
        const allRivers = dockRiverHexes(dockFirst, seat);
        expect(refreshedShip!.kind === "shipPlace" ? refreshedShip!.options : []).toEqual(allRivers);
        expect(allRivers).toContain(riverNear);
        expect(validateMove(dockFirst, seat, { t: "decide", id: refreshedShip!.id, choice: { kind: "shipPlace", hex: riverNear } })).toBeNull();
        const shipSecond = applyShipPlace(dockFirst, seat, riverNear).state;
        expect(shipSecond.players[seat].shipPos?.[0]).toBe(riverNear);
    });

    it("一座临河建筑都没有：先记下要补的码头标记，箱子照拿", () => {
        const emptied: GameState = {
            ...docked({ competencies: [], boxes: 5, dock: undefined, docks: [] }),
            hexes: Object.fromEntries(Object.entries(base.hexes).map(([id, h]) => [id, h.structure?.owner === seat ? { ...h, structure: null } : h])),
        };
        const s = offering(emptied, "shipGoodsPort");
        const { state } = applyCompetency(s, seat, "shipGoodsPort");
        expect(state.players[seat].boxes).toBe((s.players[seat].boxes ?? 0) + 3);
        expect(state.players[seat].pendingDocks).toBe(1);
        expect(state.pending.some((d) => d.kind === "dock")).toBe(false);
    });
});

describe("公共行动金币：每次公共行动 2 金币", () => {
    it("书本行动：付书以外多拿 2 金币", () => {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, {
            competencies: ["shipPublicCoins"], books: { banking: 0, law: 5, engineering: 0, medicine: 0 },
        });
        const after = applyBookAction(s, seat, "levels2", { law: 2 }).state;
        expect(after.players[seat].coins).toBe(s.players[seat].coins + 2);
    });

    it("能量行动（含 4 能量那三个）：也是 2 金币", () => {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, { competencies: ["shipPublicCoins"], power: [0, 5, 7] });
        const after = applyPowerAction(s, seat, "spade1").state;
        expect(after.players[seat].coins).toBe(s.players[seat].coins + 2);
    });

    it("没有这块牌：不加", () => {
        const s = withPlayer(turnOf({ ...base, pending: [] }, seat), seat, { power: [0, 5, 7] });
        expect(applyPowerAction(s, seat, "spade1").state.players[seat].coins).toBe(s.players[seat].coins);
    });
});

describe("贸易得分：放贸易标记时加分", () => {
    function trade(structure: "university" | "workshop", competencies: CompetencyId[]): GameState {
        const s = withStructure(turnOf({ ...base, pending: [] }, seat), coastal, other, structure);
        return withPlayer(s, seat, { shipPos: { 0: coastal }, ships: 2, competencies } as never);
    }

    it("大建筑（大学）：在有板块时 贸易奖励 2 分之外再 2 分", () => {
        const withTile = trade("university", ["shipTradeScore"]);
        const plain = trade("university", []);
        const bonus = applyShipMoveEnd(withTile, seat).state.players[seat].vp - withTile.players[seat].vp;
        const without = applyShipMoveEnd(plain, seat).state.players[seat].vp - plain.players[seat].vp;
        expect(bonus - without).toBe(2);
    });

    it("小建筑（工坊）：额外 1 分", () => {
        const withTile = trade("workshop", ["shipTradeScore"]);
        const plain = trade("workshop", []);
        const bonus = applyShipMoveEnd(withTile, seat).state.players[seat].vp - withTile.players[seat].vp;
        const without = applyShipMoveEnd(plain, seat).state.players[seat].vp - plain.players[seat].vp;
        expect(bonus - without).toBe(1);
    });
});

describe("贸易跳过分：pass 时 1 分，每 3 个标记再 2 分", () => {
    const marks = (n: number): GameState => {
        const ids = Object.keys(base.hexes).filter((h) => base.hexes[h].structure !== null || true).slice(0, n);
        const hexes = { ...base.hexes };
        for (const id of ids) hexes[id] = { ...hexes[id], marks: [...(hexes[id].marks ?? []), seat] };
        return withPlayer({ ...base, hexes }, seat, { competencies: ["shipPassTrade"] });
    };

    it("0 个标记：1 分", () => {
        expect(competencyPassVp(marks(0), seat)).toBe(1);
    });
    it("3 个标记：1 + 2 = 3 分", () => {
        expect(competencyPassVp(marks(3), seat)).toBe(3);
    });
    it("5 个标记：还是 3 分（每满 3 个才多 2 分）", () => {
        expect(competencyPassVp(marks(5), seat)).toBe(3);
    });
    it("6 个标记：1 + 4 = 5 分", () => {
        expect(competencyPassVp(marks(6), seat)).toBe(5);
    });
});
