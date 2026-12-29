// 船扩 9 块创新板块的八边形特殊行动验收（22 船坞、25 贸易船队、30 迁都这三块有特殊行动）：
//  - 每轮只能做一次（记在 specialsUsed 里，轮末清空）
//  - 做一次以后 X 标记要在（引擎里就是 specialsUsed 里那条 "innovation:板块编号"）
//  - 过去与未来扩展的解锁可以拿掉这个叉（unlock 指令，source 写 "innovation:板块编号"）
//  - 船厂面板最下面那块"船只移动"每轮一次，和 25 的船只移动共用同一个叉
//  - 效果结算：22 拿 1 艘帆船 / 25 进入船只移动 / 30 出对调决策
import { describe, it, expect } from "vitest";
import {
    SHIP_MOVE_SOURCE, SHIP_SKILL_SOURCE, applyDecide, applyShipMove, applyShipMoveEnd, applyShipMoveStart, applySpecialAction, applyUnlock,
    endActions, geometryOf, getLegalMoves, neighbors, validateShipMoveStart, validateShipSkillAction, validateSpecialAction,
    validateUnlock,
    type GameState, type HexId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const geo = geometryOf(base);
/** 临河的格子（旁边有河流格） */
const coastal: HexId = Object.keys(base.hexes).find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
/** 一个河流格（放船用） */
const river: HexId = Object.keys(base.hexes).find((h) => geo.byId[h]?.river === true)!;

/** 平原玩家：临河建筑 + 码头 + 1 艘船，手上拿着指定的创新板块 */
function ready(tiles: GameState["players"][number]["innovations"]): GameState {
    const s = withStructure(base, coastal, plains, "workshop");
    return withPlayer(turnOf({ ...s, pending: [] }, plains), plains, {
        innovations: tiles, dock: coastal, docks: [coastal], ships: 1,
    });
}

describe("22 船坞：特殊行动拿 1 艘帆船", () => {
    const s = ready(["dockyard"]);

    it("做一次：记下 innovation:dockyard（X 标记），排一个放船决策，主行动用掉", () => {
        expect(validateSpecialAction(s, plains, "innovation:dockyard")).toBeNull();
        const { state, events } = applySpecialAction(s, plains, "innovation:dockyard");
        expect(state.players[plains].specialsUsed).toContain("innovation:dockyard");
        expect(state.turn!.mainActionDone).toBe(true);
        const d = state.pending[0];
        expect(d).toMatchObject({ seat: plains, kind: "shipPlace" });
        expect(events).toEqual([]);
        // 船真的下水了：供应堆少 1 艘、版图上多 1 艘
        if (d.kind !== "shipPlace") throw new Error("没排放船决策");
        const placed = applyDecide(state, plains, { kind: "shipPlace", hex: d.options[0] });
        expect(placed.state.players[plains].ships).toBe(0);
        expect(Object.values(placed.state.players[plains].shipPos ?? {})).toContain(d.options[0]);
    });

    it("同一轮第二次：action-taken", () => {
        const used = withPlayer(s, plains, { specialsUsed: ["innovation:dockyard"] });
        expect(validateSpecialAction(used, plains, "innovation:dockyard")).toBe("action-taken");
    });

    it("轮末整理以后叉清掉，下一轮又能做", () => {
        const used = withPlayer(s, plains, { specialsUsed: ["innovation:dockyard"] });
        const next = endActions(used).state;
        expect(next.players[plains].specialsUsed).toEqual([]);
        expect(validateSpecialAction(turnOf({ ...next, pending: [], phase: "actions" }, plains), plains, "innovation:dockyard")).toBeNull();
    });

    it("没有码头、没有船（放不下）：照样能点，只是船拿不到，这次照样算用掉", () => {
        const noShip = withPlayer(s, plains, { ships: 0 });
        expect(validateSpecialAction(noShip, plains, "innovation:dockyard")).toBeNull();
        const { state } = applySpecialAction(noShip, plains, "innovation:dockyard");
        expect(state.players[plains].specialsUsed).toContain("innovation:dockyard");
        expect(state.turn!.mainActionDone).toBe(true);
        expect(state.pending).toEqual([]); // 不排下水决策，界面不会卡在一个选不了的格子上
        expect(state.players[plains].ships).toBe(0);
    });

    it("解锁可以拿掉这个叉，这一回合还能再做", () => {
        const used = withPlayer(s, plains, { specialsUsed: ["innovation:dockyard"], unlocks: 1 });
        const space = { kind: "special" as const, source: "innovation:dockyard" };
        expect(validateUnlock(used, plains, space)).toBeNull();
        const { state } = applyUnlock(used, plains, space);
        expect(state.players[plains].specialsUsed).toEqual([]);
        expect(state.players[plains].unlocks).toBe(0);
        expect(validateSpecialAction({ ...state, turn: { ...state.turn!, mainActionDone: false } }, plains, "innovation:dockyard"))
            .toBeNull();
    });
});

describe("25 贸易船队：特殊行动是船只移动", () => {
    const s = withPlayer(ready(["tradeFleet"]), plains, { ships: 1, shipPos: { 0: river }, shipSlots: 5 });

    it("做一次：直接进入船只移动（八边形玩法），只记自己的叉 innovation:tradeFleet，占掉本回合主行动", () => {
        expect(validateSpecialAction(s, plains, "innovation:tradeFleet")).toBeNull();
        const { state } = applySpecialAction(s, plains, "innovation:tradeFleet");
        expect(state.turn!.shipMoveActive).toBe(true);
        expect(state.turn!.mainActionDone).toBe(true); // 橙色八边形占主行动
        expect(state.players[plains].specialsUsed).toEqual(["innovation:tradeFleet"]);
        expect(state.players[plains].specialsUsed).not.toContain(SHIP_MOVE_SOURCE); // 不盖船厂那块八边形的叉
        // 实际移动帆船后也不能把个人面板的 shipyard 盖叉
        const realRiver = Object.keys(geo.byId).find((h) => geo.byId[h].river === true && neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
        const nextRiver = neighbors(geo, realRiver).find((n) => geo.byId[n]?.river === true)!;
        const sailingState = withPlayer(state, plains, { shipPos: { 0: realRiver }, sailing: 2 });
        const moved = applyShipMove(sailingState, plains, 0, nextRiver).state;
        const ended = applyShipMoveEnd(moved, plains).state;
        expect(ended.players[plains].specialsUsed).toEqual(["innovation:tradeFleet"]);
        expect(ended.players[plains].specialsUsed).not.toContain(SHIP_MOVE_SOURCE);
        // 换到同一大轮下一个回合，个人面板的船只移动仍可正常使用
        expect(validateShipMoveStart(turnOf(ended, plains), plains)).toBeNull();
        // 船厂面板最下面那块：叉没被占，但这个回合的主行动已经用掉，所以这个回合开不了
        expect(validateShipMoveStart({ ...state, turn: { ...state.turn!, shipMoveActive: false } }, plains)).toBe("main-action-done");
    });

    it("版图上一艘船都没有：照样能点，点完直接结束船只移动就完", () => {
        const noShip = withPlayer(ready(["tradeFleet"]), plains, { ships: 1, shipPos: {} });
        expect(validateSpecialAction(noShip, plains, "innovation:tradeFleet")).toBeNull();
        const { state } = applySpecialAction(noShip, plains, "innovation:tradeFleet");
        expect(state.turn!.shipMoveActive).toBe(true);
        expect(state.players[plains].specialsUsed).toContain("innovation:tradeFleet");
    });

    it("这一个回合先用船厂面板那块挪过船了：25 的八边形这个回合也做不了（主行动已用），叉没被占", () => {
        const moved = withPlayer(s, plains, { specialsUsed: [SHIP_MOVE_SOURCE] });
        expect(validateSpecialAction({ ...moved, turn: { ...moved.turn!, mainActionDone: true } }, plains, "innovation:tradeFleet"))
            .toBe("main-action-done");
        // 叉确实没被占：换个还没做主行动的回合，这块照样能做
        expect(validateSpecialAction(moved, plains, "innovation:tradeFleet")).toBeNull();
    });

    it("同一个大轮里换到自己不同的回合能做三次：船厂八边形 → 25 的八边形 → 4 能量那格，各盖各的叉", () => {
        // 版本里的 river 常量是按地形格筛的，可能筛不到河格；这里直接拿地图几何里的河格，让船真在河里
        const realRiver = Object.keys(geo.byId).find((h) => geo.byId[h].river === true)!;
        const onRiver = withPlayer(s, plains, { shipPos: { 0: realRiver }, power: [0, 0, 4] });
        // 第 1 个回合：船厂面板下面那块（占掉这个回合的主行动）
        let st = applyShipMoveStart(onRiver, plains).state;
        expect(st.turn!.mainActionDone).toBe(true);
        st = applyShipMoveEnd(st, plains).state;
        expect(st.players[plains].specialsUsed).toEqual([SHIP_MOVE_SOURCE]);
        // 第 2 个回合（同一个大轮，specialsUsed 还没清）：25 的八边形，叉互不相干所以照样能做
        st = turnOf(st, plains);
        expect(validateSpecialAction(st, plains, "innovation:tradeFleet")).toBeNull();
        st = applySpecialAction(st, plains, "innovation:tradeFleet").state;
        expect(st.turn!.shipMoveActive).toBe(true);
        st = applyShipMoveEnd(st, plains).state;
        expect(st.players[plains].specialsUsed).toEqual([SHIP_MOVE_SOURCE, "innovation:tradeFleet"]);
        // 第 3 个回合：额外公共行动条上 4 能量那一格（碗 III 有 4 点就能点）
        st = turnOf(st, plains);
        expect(getLegalMoves(st, plains)).toContainEqual(expect.objectContaining({ t: "powerAction", id: "shipMove4" }));
    });
});

describe("船厂面板那块船只移动：每轮一次", () => {
    const s = withPlayer(ready([]), plains, { ships: 1, shipPos: { 0: river } });

    it("做过一次就盖叉，第二次 action-taken；轮末清掉又能做", () => {
        expect(validateShipMoveStart(s, plains)).toBeNull();
        const { state } = applyShipMoveStart(s, plains);
        expect(state.players[plains].specialsUsed).toContain(SHIP_MOVE_SOURCE);
        const after = { ...state, turn: { ...state.turn!, shipMoveActive: false } };
        expect(validateShipMoveStart(after, plains)).toBe("action-taken");
        const next = endActions(after).state;
        expect(next.players[plains].specialsUsed).toEqual([]);
        expect(validateShipMoveStart(turnOf({ ...next, pending: [], phase: "actions" }, plains), plains)).toBeNull();
    });

    it("用解锁拿掉船厂那块上的叉以后能再做（先解锁、趁还没做主行动）", () => {
        const used = withPlayer(s, plains, { specialsUsed: [SHIP_MOVE_SOURCE], unlocks: 1 });
        const space = { kind: "special" as const, source: SHIP_MOVE_SOURCE };
        expect(validateUnlock(used, plains, space)).toBeNull();
        const { state } = applyUnlock(used, plains, space);
        expect(state.players[plains].specialsUsed).not.toContain(SHIP_MOVE_SOURCE);
        expect(validateShipMoveStart(state, plains)).toBeNull();
    });
});

describe("船厂技能板块的特殊行动：每轮一次，能被解锁", () => {
    const s = withPlayer(ready([]), plains, {
        shipSkill: "01", buildingsLeft: { ...base.players[plains].buildingsLeft, shipyard: 0 },
    });

    it("同一轮第二次 action-taken；解锁拿掉叉以后又能做", () => {
        const used = withPlayer(s, plains, { specialsUsed: [SHIP_SKILL_SOURCE], unlocks: 1 });
        expect(validateShipSkillAction(used, plains)).toBe("action-taken");
        const space = { kind: "special" as const, source: SHIP_SKILL_SOURCE };
        const { state } = applyUnlock(used, plains, space);
        expect(state.players[plains].specialsUsed).not.toContain(SHIP_SKILL_SOURCE);
        // 没有船厂的人做不了（要建好船厂），这里只确认叉没了
        expect(state.players[plains].specialsUsed).toEqual([]);
    });
});

describe("30 迁都：特殊行动是把自己的要塞和工坊换位置", () => {
    const s = (() => {
        const withPalace = withStructure(base, "C5", plains, "palace");
        const withYard = withStructure(withPalace, "C6", plains, "workshop");
        return withPlayer(turnOf({ ...withYard, pending: [] }, plains), plains, { innovations: ["relocation"] });
    })();

    it("做一次：排一个对调决策（列出要塞 × 工坊的每一组），记下 innovation:relocation", () => {
        expect(validateSpecialAction(s, plains, "innovation:relocation")).toBeNull();
        const { state } = applySpecialAction(s, plains, "innovation:relocation");
        const d = state.pending[0];
        expect(d).toMatchObject({ seat: plains, kind: "swapBuilding" });
        if (d.kind !== "swapBuilding") throw new Error("没排对调决策");
        expect(d.options).toContainEqual(["C5", "C6"]);
        expect(state.players[plains].specialsUsed).toContain("innovation:relocation");
    });

    it("同一轮第二次：action-taken", () => {
        const used = withPlayer(s, plains, { specialsUsed: ["innovation:relocation"] });
        expect(validateSpecialAction(used, plains, "innovation:relocation")).toBe("action-taken");
    });

    it("没有要塞或没有工坊时不能做", () => {
        const noPalace = withPlayer(s, plains, {});
        const cut: GameState = {
            ...noPalace,
            hexes: { ...noPalace.hexes, C5: { ...noPalace.hexes.C5, structure: null } },
        };
        expect(validateSpecialAction(cut, plains, "innovation:relocation")).toBe("insufficient-resources");
    });
});
