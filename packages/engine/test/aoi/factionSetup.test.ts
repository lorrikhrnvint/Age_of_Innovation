// 开局特殊的派系：奥马尔（多放一座中立塔、收入）、发明家（选能力板块）、僧侣（只放大学）；
// 还有 DIY 版的僧侣（工坊都建出去时拿能力板块）、奥马尔（建大学时塔和行会对调）
import { describe, it, expect } from "vitest";
import {
    applyMove, applyPickSet, canPlaceSetupWorkshop, createGame, getLegalMoves, incomeOf, initialWorkshopOrder, setupPlacementOrder, validateMove,
    type FactionId, type GameState, type HexId, type Move, type Seat,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

/** 这位玩家家园地形的第一块空地 */
function firstFreeHome(state: GameState, seat: Seat): HexId {
    const home = state.players[seat].homeTerrain;
    return Object.keys(state.hexes).find((id) => state.hexes[id].terrain === home && state.hexes[id].structure === null)!;
}

/**
 * 开一局 3 人游戏：三人依次是平原、沼泽、森林（这三块规划板开局都没有要选的），派系是 factions。
 * 选完组合以后停下，还没放初始工坊
 */
function picked(factions: FactionId[], diy = false): GameState {
    const base = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, diyBalance: diy }, "m14");
    const plannings = ["plains", "swamp", "forest"] as const;
    const sets = base.board.setupSets.map((s, i) => (i < 3 ? { ...s, planning: plannings[i], faction: factions[i] } : s));
    let state: GameState = { ...base, board: { ...base.board, setupSets: sets } };
    for (const id of [0, 1, 2]) state = applyPickSet(state, state.pending[0].seat, id);
    return state;
}

/** 开局要放的建筑（工坊、奥马尔的塔、僧侣的大学）都放在第一块空地上，一直放到开局设置结束 */
function placeAll(state: GameState): GameState {
    let s = state;
    while (s.phase === "setup") {
        const d = s.pending[0];
        // 船扩：先各挑一块船厂技能板块（测试里一律挑第一个）
        if (d.kind === "shipSkill") {
            s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
            continue;
        }
        // 奥马尔的工坊放完了，最后一次只能放塔
        const choice = d.kind === "initialWorkshop"
            ? { kind: "initialWorkshop" as const, hex: firstFreeHome(s, d.seat), ...(canPlaceSetupWorkshop(s, d.seat) ? {} : { tower: true }) }
            : { kind: "placeBuilding" as const, hex: firstFreeHome(s, d.seat) };
        s = applyMove(s, d.seat, { t: "decide", id: d.id, choice }).state;
    }
    return s;
}

const factionSeat = (state: GameState, faction: FactionId) => state.players.findIndex((p) => p.faction === faction);

describe("开局摆放", () => {
    const start = picked(["omar", "monks", "inventors"]);
    const omar = factionSeat(start, "omar");
    const monks = factionSeat(start, "monks");
    const inventors = factionSeat(start, "inventors");

    it("僧侣不放初始工坊", () => {
        const order = initialWorkshopOrder(start);
        expect(order).toHaveLength(4);
        expect(order).not.toContain(monks);
    });
    it("放置顺序：工坊的顺序后面再给奥马尔一次（2 座工坊 + 1 座塔）", () => {
        expect(setupPlacementOrder(start)).toEqual([...initialWorkshopOrder(start), omar]);
    });
    it("奥马尔都放工坊的话：最后一次只能放塔；然后僧侣放大学，不能放弃", () => {
        let s = start;
        for (let i = 0; i < 4; i++) {
            const d = s.pending[0];
            s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, d.seat) } }).state;
        }
        const last = s.pending[0];
        expect(last).toMatchObject({ seat: omar, kind: "initialWorkshop" });
        const towerHex = firstFreeHome(s, omar);
        expect(validateMove(s, omar, { t: "decide", id: last.id, choice: { kind: "initialWorkshop", hex: towerHex } })).toBe("invalid-choice");
        expect(getLegalMoves(s, omar).every((m) => m.t === "decide" && m.choice.kind === "initialWorkshop" && m.choice.structure === "tower")).toBe(true); // M7-4：列出来的走法改用 structure 写

        s = applyMove(s, omar, { t: "decide", id: last.id, choice: { kind: "initialWorkshop", hex: towerHex, tower: true } }).state;
        expect(s.hexes[towerHex].structure).toEqual({ owner: omar, type: "tower", neutral: true, annex: false, city: null });
        // 塔不从规划板上拿：规划板上只少了 2 座初始工坊
        expect(s.players[omar].buildingsLeft).toEqual({ ...start.players[omar].buildingsLeft, workshop: start.players[omar].buildingsLeft.workshop - 2 });
        expect(s.pending).toEqual([{ id: `setup-university-${monks}`, seat: monks, kind: "placeBuilding", structure: "university" }]);
        const skip: Move = { t: "decide", id: s.pending[0].id, choice: { kind: "placeBuilding", skip: true } };
        expect(validateMove(s, monks, skip)).toBe("invalid-choice");

        const uniHex = firstFreeHome(s, monks);
        s = applyMove(s, monks, { t: "decide", id: s.pending[0].id, choice: { kind: "placeBuilding", hex: uniHex } }).state;
        expect(s.hexes[uniHex].structure).toMatchObject({ owner: monks, type: "university", neutral: false });
        expect(s.players[monks].buildingsLeft.university).toBe(0);
        expect(s.players[monks].buildingsLeft.workshop).toBe(9);
        expect(s.phase).toBe("income");
    });
    it("奥马尔第一次就放塔：占掉这一次，轮到下一个人；后面两次放工坊", () => {
        let s = start;
        const order = setupPlacementOrder(start);
        while (s.pending[0].seat !== omar) {
            const d = s.pending[0];
            s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, d.seat) } }).state;
        }
        const first = order.indexOf(omar);
        const d = s.pending[0];
        // 别的派系不能放塔
        const other = s.turnOrder.find((x) => x !== omar && x !== monks)!;
        expect(validateMove({ ...s, pending: [{ ...d, seat: other }] }, other,
            { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, other), tower: true } })).toBe("invalid-choice");

        s = applyMove(s, omar, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, omar), tower: true } }).state;
        expect(s.pending[0]).toMatchObject({ id: `initialWorkshop-${first + 1}`, seat: order[first + 1] });
        // 塔放过了：后面轮到奥马尔只能放工坊
        let omarWorkshops = 0;
        while (s.pending[0].kind === "initialWorkshop") {
            const x = s.pending[0];
            if (x.seat === omar) {
                expect(validateMove(s, omar, { t: "decide", id: x.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, omar), tower: true } })).toBe("invalid-choice");
                omarWorkshops++;
            }
            s = applyMove(s, x.seat, { t: "decide", id: x.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, x.seat) } }).state;
        }
        expect(omarWorkshops).toBe(2);
        expect(s.players[omar].buildingsLeft.workshop).toBe(start.players[omar].buildingsLeft.workshop - 2);
        expect(s.pending).toEqual([{ id: `setup-university-${monks}`, seat: monks, kind: "placeBuilding", structure: "university" }]);
    });
    it("塔提前放过以后，末尾那个塔位置直接跳过：不会排出没人能答的位置卡死", () => {
        let s = start;
        // 船扩：先各挑一块船厂技能板块（测试里一律挑第一个）
        while (s.phase === "setup" && s.pending[0].kind === "shipSkill") {
            const d = s.pending[0];
            s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
        }
        // 轮到奥马尔就放塔
        while (s.phase === "setup" && s.pending[0].kind === "initialWorkshop") {
            const d = s.pending[0];
            if (d.seat !== omar) {
                s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, d.seat) } }).state;
                continue;
            }
            expect(canPlaceSetupWorkshop(s, omar)).toBe(true);
            s = applyMove(s, omar, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, omar), tower: true } }).state;
            break;
        }
        // 后面的每一次问话都得有人能做
        while (s.phase === "setup" && s.pending[0].kind === "initialWorkshop") {
            const d = s.pending[0];
            const moves = getLegalMoves(s, d.seat);
            expect(moves.length).toBeGreaterThan(0);
            s = applyMove(s, d.seat, moves[0]).state;
        }
        // 奥马尔还是 2 座工坊 + 1 座塔，工坊放完以后接着走僧侣的大学
        expect(Object.values(s.hexes).filter((h) => h.structure?.owner === omar && h.structure.type === "tower")).toHaveLength(1);
        expect(start.players[omar].buildingsLeft.workshop - s.players[omar].buildingsLeft.workshop).toBe(2);
        expect(s.pending[0]).toMatchObject({ seat: monks, kind: "placeBuilding", structure: "university" });
    });

    it("老存档：工坊放完以后用 setup-tower 决策放塔的老指令，重放时照样能放", () => {
        let s = start;
        for (let i = 0; i < 4; i++) {
            const d = s.pending[0];
            s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, d.seat) } }).state;
        }
        const towerHex = firstFreeHome(s, omar);
        const legacy: Move = { t: "decide", id: `setup-tower-${omar}`, choice: { kind: "placeBuilding", hex: towerHex } };
        expect(validateMove(s, omar, legacy)).toBeNull();
        s = applyMove(s, omar, legacy).state;
        expect(s.hexes[towerHex].structure).toEqual({ owner: omar, type: "tower", neutral: true, annex: false, city: null });
        expect(s.pending).toEqual([{ id: `setup-university-${monks}`, seat: monks, kind: "placeBuilding", structure: "university" }]);
    });
    it("开局设置结束：发明家、僧侣各选一块能力板块（按行动顺序排）", () => {
        const s = placeAll(start);
        const competency = s.pending.filter((d) => d.kind === "competency");
        expect(competency.map((d) => d.seat)).toEqual(s.turnOrder.filter((seat) => seat !== omar));
        expect(competency.map((d) => d.seat).sort()).toEqual([inventors, monks].sort());
    });
    it("拿到的能力板块给铲子时，开局不能顺带建工坊", () => {
        const s = placeAll(start);
        const id = `setup-competency-${inventors}`;
        const only: GameState = { ...s, pending: [{ id, seat: inventors, kind: "competency", options: ["bonusSpades"] }] };
        const after = applyMove(only, inventors, { t: "decide", id, choice: { kind: "competency", tile: "bonusSpades" } }).state;
        expect(after.pending[0]).toMatchObject({ seat: inventors, kind: "spades", canBuild: false });
    });
});

describe("奥马尔：每轮收入 2 能量、2 金币", () => {
    it("比同一个玩家换成别的派系多 2 能量 2 金币", () => {
        const game = readyGame();
        const p = game.players[0];
        const omar = incomeOf({ ...p, faction: "omar" });
        const other = incomeOf({ ...p, faction: "inventors" });
        expect((omar.coins ?? 0) - (other.coins ?? 0)).toBe(2);
        expect((omar.power ?? 0) - (other.power ?? 0)).toBe(2);
    });
});

describe("僧侣（DIY）：版图上第一次有 9 座工坊时（中立工坊也算），拿一块能力板块", () => {
    const base = readyGame();
    const plains = seatOf(base, "plains");
    const diy = (s: GameState): GameState => ({ ...s, options: { ...s.options, diyBalance: true } });
    // 平原换成僧侣，只剩 1 座工坊，D5（沙漠）改 1 铲就能建
    const lastOne = withPlayer(turnOf(base, plains), plains, {
        faction: "monks", tools: 10, coins: 10, buildingsLeft: { ...base.players[plains].buildingsLeft, workshop: 1 },
    });
    const build: Move = { t: "terraformAndBuild", hex: "D5", spades: 1, build: true };

    it("建完最后一座工坊：排一个选能力板块的决策，记下拿过了", () => {
        const { state } = applyMove(diy(lastOne), plains, build);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "competency" });
        expect(state.players[plains].factionBonusUsed).toBe(true);
    });
    it("一局只拿一次", () => {
        const used = withPlayer(diy(lastOne), plains, { factionBonusUsed: true });
        expect(applyMove(used, plains, build).state.pending).toEqual([]);
    });
    it("官方版没有这个能力", () => {
        expect(applyMove(lastOne, plains, build).state.pending).toEqual([]);
    });
    it("中立工坊也算：规划板上还剩 2 座，版图上有 1 座中立工坊，再建 1 座就凑满 9 座", () => {
        let s = withPlayer(diy(lastOne), plains, { buildingsLeft: { ...base.players[plains].buildingsLeft, workshop: 2 } });
        s = { ...s, hexes: { ...s.hexes, E1: { ...s.hexes.E1, structure: { owner: plains, type: "workshop", neutral: true, annex: false, city: null } } } };
        const { state } = applyMove(s, plains, build);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "competency" });
        expect(state.players[plains].factionBonusUsed).toBe(true);
    });
    it("没有中立工坊、规划板上还剩 2 座时，建 1 座还不够", () => {
        const s = withPlayer(diy(lastOne), plains, { buildingsLeft: { ...base.players[plains].buildingsLeft, workshop: 2 } });
        expect(applyMove(s, plains, build).state.pending).toEqual([]);
    });
});

describe("奥马尔（DIY）：升级出大学时，可以把一座塔和一座行会对调", () => {
    const base = readyGame();
    const plains = seatOf(base, "plains");
    // 平原换成奥马尔：C6 是学校（要升大学），E1 是塔，A1 是行会
    const setUp = (diyBalance: boolean): GameState => {
        let s = withPlayer(turnOf(base, plains), plains, { faction: "omar", tools: 20, coins: 20 });
        s = withStructure(withStructure(s, "C6", plains, "school"), "A1", plains, "guild");
        s = { ...s, hexes: { ...s.hexes, E1: { ...s.hexes.E1, structure: { owner: plains, type: "tower", neutral: true, annex: false, city: null } } } };
        return { ...s, options: { ...s.options, diyBalance } };
    };
    const upgrade: Move = { t: "upgrade", hex: "C6", to: "university" };

    it("先选能力板块，再问要不要对调", () => {
        const { state } = applyMove(setUp(true), plains, upgrade);
        expect(state.pending.map((d) => d.kind)).toEqual(["competency", "swapTower"]);
    });
    it("对调：两格上的建筑种类互换，城市、附楼跟着格子走", () => {
        let s = applyMove(setUp(true), plains, upgrade).state;
        s = { ...s, pending: s.pending.slice(1) }; // 跳过选能力板块
        const id = s.pending[0].id;
        const moves = getLegalMoves(s, plains);
        expect(moves).toContainEqual({ t: "decide", id, choice: { kind: "swapTower", tower: "E1", guild: "A1" } });
        expect(moves).toContainEqual({ t: "decide", id, choice: { kind: "swapTower", skip: true } });
        const { state, events } = applyMove(s, plains, { t: "decide", id, choice: { kind: "swapTower", tower: "E1", guild: "A1" } });
        expect(state.hexes.E1.structure).toMatchObject({ type: "guild", neutral: false });
        expect(state.hexes.A1.structure).toMatchObject({ type: "tower", neutral: true });
        expect(events).toContainEqual({ type: "towerSwapped", seat: plains, tower: "E1", guild: "A1" });
    });
    it("不是塔和行会：invalid-choice", () => {
        let s = applyMove(setUp(true), plains, upgrade).state;
        s = { ...s, pending: s.pending.slice(1) };
        const id = s.pending[0].id;
        expect(validateMove(s, plains, { t: "decide", id, choice: { kind: "swapTower", tower: "A1", guild: "E1" } })).toBe("invalid-choice");
    });
    it("官方版、没有行会：不问", () => {
        expect(applyMove(setUp(false), plains, upgrade).state.pending.map((d) => d.kind)).toEqual(["competency"]);
        const noGuild = withStructure(setUp(true), "A1", plains, "workshop");
        expect(applyMove(noGuild, plains, upgrade).state.pending.map((d) => d.kind)).toEqual(["competency"]);
    });
});
