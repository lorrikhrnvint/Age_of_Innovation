// 船扩的 7 块回合奖励板块（77 版起和基础的、扩展的一起洗）：
//  - tradeMarkScholar：pass 时版图上每 3 个贸易标记任选学科 1 级；收入 1 艘帆船
//  - competencyBook：拿到能力板块时（专属的也算）1 本任选颜色的书；收入 3 金币
//  - guildTools：特殊行动，每座行会 1 工具；收入 3 能量
//  - tradeMarkScore：放贸易标记 1 分；特殊行动拿 1 艘帆船
//  - coloniseScore：用船抵掉工坊费用 3 分；收入 4 能量
//  - cityShip：组城 2 分 + 1 艘帆船；收入 2 金币
//  - shipMoveBonus：特殊行动船只移动；收入 1 艘帆船
import { describe, it, expect } from "vitest";
import {
    BONUS_TILE_IDS, SHIP_BONUS_TILE_IDS, SHIP_MOVE_SOURCE, actionPoints, applyCompetency, applyPass, applyShipMove, applyShipMoveEnd,
    applyShipMoveStart, applySpecialAction, collectIncome, createGame, geometryOf, neighbors, validateShipMoveStart, validateSpecialAction,
    type BonusTileOnBoard, type CompetencyId, type GameState, type HexId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const seat = seatOf(base, "plains");
const other = seatOf(base, "swamp");
const geo = geometryOf(base);
/** 临河的格子；它旁边的一格河 */
const coastal: HexId = Object.keys(base.hexes)
    .find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
const riverNear = neighbors(geo, coastal).find((n) => geo.byId[n]?.river === true)!;

const TILES: BonusTileOnBoard[] = [
    { id: "riverWorkshop", coins: 0 },
    { id: "spadeAction", coins: 0 },
    { id: "bridgeAction", coins: 0 },
];

/** 平原玩家的回合、版图上有一块压着码头的临河工坊、手里几艘船；场上摆着 3 块板块 */
function mine(over: Parameters<typeof withPlayer>[2] = {}): GameState {
    const s = withStructure(turnOf({ ...base, pending: [] }, seat), coastal, seat, "workshop");
    const board: GameState = { ...s, board: { ...s.board, bonusTiles: TILES } };
    return withPlayer(board, seat, { dock: coastal, docks: [coastal], ships: 2, ...over });
}

describe("洗牌池：78 版起才洗这 7 块", () => {
    const draft = { kind: "draft", order: "snake", all: true } as const;
    it("78 版：基础的 10 块 + 船扩的 7 块", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: draft }, "ship-bonus");
        expect(g.board.draft!.bonusTile).toEqual([...BONUS_TILE_IDS, ...SHIP_BONUS_TILE_IDS]);
    });
    it("77 版的老存档重放：还是只有基础的 10 块", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: draft }, "ship-bonus", 77);
        expect(g.board.draft!.bonusTile).toEqual(BONUS_TILE_IDS);
    });
});

describe("跳过信仰+船：pass 时每 3 个贸易标记 1 级学科", () => {
    /** 版图上摆 n 个自己的贸易标记 */
    function marks(n: number): GameState {
        const s = mine({ bonusTile: "tradeMarkScholar" });
        const hexes = { ...s.hexes };
        for (const hex of Object.keys(hexes).slice(0, n)) hexes[hex] = { ...hexes[hex], marks: [...(hexes[hex].marks ?? []), seat] };
        return { ...s, hexes };
    }
    it("2 个标记：一个决策都没有", () => {
        expect(applyPass(marks(2), seat, "riverWorkshop").state.pending).toEqual([]);
    });
    it("6 个标记：两个「任选学科前进 1 级」的决策", () => {
        const s = marks(6);
        const { state } = applyPass(s, seat, "riverWorkshop");
        expect(state.pending).toEqual([
            { id: `pass-${s.version}-marks-0`, seat, kind: "scienceLevels", levels: 1 },
            { id: `pass-${s.version}-marks-1`, seat, kind: "scienceLevels", levels: 1 },
        ]);
    });
    it("收入阶段拿到 1 艘帆船（摆到码头旁边的河流格）", () => {
        const s = withPlayer({ ...mine({ bonusTile: "tradeMarkScholar" }), round: 2, phase: "income", turn: null, turnOrder: [seat, other, seatOf(base, "forest")] }, seat,
            { bonusTile: "tradeMarkScholar", ships: 1 });
        const next = collectIncome(s);
        const place = next.pending.filter((d) => d.kind === "shipPlace");
        expect(place).toHaveLength(1);
        expect(place[0]).toMatchObject({ seat, kind: "shipPlace" });
    });
});

describe("能力板块得书：拿板块时额外 1 本任选颜色的书", () => {
    /** 展示区第一格放这块牌，排一个"选它"的决策（plain：专属板块那种不给学科奖励的） */
    function offering(tile: CompetencyId, plain = false): GameState {
        return {
            ...mine(),
            board: {
                ...base.board,
                competencyGrid: { ...base.board.competencyGrid, banking: [tile, ...base.board.competencyGrid.banking.slice(1)] },
                competenciesLeft: { ...base.board.competenciesLeft, [tile]: 1 },
            },
            pending: [{ id: "c", seat, kind: "competency", options: [tile], ...(plain ? { plain } : {}) }],
        };
    }
    it("拿着这块板块：多一个选书决策，排在最前面", () => {
        const s = withPlayer(offering("bonusToolVpCoins"), seat, { bonusTile: "competencyBook" });
        const { state } = applyCompetency(s, seat, "bonusToolVpCoins");
        expect(state.pending[0]).toEqual({ id: `bonusToolVpCoins-${s.version}-bonusBook`, seat, kind: "bookColor", count: 1 });
    });
    it("蜻蜓人的专属能力板块（plain，不给学科奖励）：照样多 1 本书", () => {
        const s = withPlayer(offering("bonusToolVpCoins", true), seat, { bonusTile: "competencyBook" });
        const { state } = applyCompetency(s, seat, "bonusToolVpCoins");
        expect(state.pending[0]).toMatchObject({ seat, kind: "bookColor", count: 1 });
    });
    it("没拿这块板块：不多给", () => {
        const s = withPlayer(offering("bonusToolVpCoins"), seat, { bonusTile: "coins6" });
        expect(applyCompetency(s, seat, "bonusToolVpCoins").state.pending).toEqual([]);
    });
});

describe("行会得工人：特殊行动每座行会 1 工具", () => {
    it("版图上 2 座行会（含一座白色的）：3 工具；占掉本回合主行动", () => {
        let s = withStructure(mine({ bonusTile: "guildTools" }), coastal, seat, "guild");
        s = withStructure(s, "E1", seat, "guild");
        s = { ...s, hexes: { ...s.hexes, E1: { ...s.hexes.E1, structure: { ...s.hexes.E1.structure!, neutral: true } } } };
        expect(validateSpecialAction(s, seat, "bonus:guildTools")).toBeNull();
        const { state } = applySpecialAction(s, seat, "bonus:guildTools");
        expect(state.players[seat].tools).toBe(s.players[seat].tools + 2);
        expect(state.players[seat].specialsUsed).toEqual(["bonus:guildTools"]);
        expect(state.turn!.mainActionDone).toBe(true);
    });
    it("一座行会都没有：照样能做，什么都不给", () => {
        const s = mine({ bonusTile: "guildTools" });
        const { state } = applySpecialAction(s, seat, "bonus:guildTools");
        expect(state.players[seat].tools).toBe(s.players[seat].tools);
        expect(state.turn!.mainActionDone).toBe(true);
    });
});

describe("贸易标记得分、殖民得分：拿着板块时做这两个行动加分", () => {
    it("贸易标记得分：放 1 个贸易标记额外 1 分", () => {
        const s = mine({ bonusTile: "tradeMarkScore" });
        const { state, events } = actionPoints(s, [{ type: "shipTraded", seat, hex: coastal }]);
        expect(state.players[seat].vp).toBe(s.players[seat].vp + 1);
        expect(events).toContainEqual({ type: "resources", seat, delta: { vp: 1 }, reason: "bonusTileAction" });
    });
    it("贸易标记得分：换完第一个贸易标记就没了，第二个不再加", () => {
        const s = mine({ bonusTile: "tradeMarkScore" });
        const { state } = actionPoints(s, [
            { type: "shipTraded", seat, hex: coastal },
            { type: "shipTraded", seat, hex: "E1" },
        ]);
        expect(state.players[seat].vp).toBe(s.players[seat].vp + 2);
    });
    it("贸易标记得分：没拿这块板块、或者退船不是为了建工坊，都不加", () => {
        const plain = mine({ bonusTile: "coins6" });
        expect(actionPoints(plain, [{ type: "shipTraded", seat, hex: coastal }]).state.players[seat].vp).toBe(plain.players[seat].vp);
        const s = mine({ bonusTile: "tradeMarkScore" });
        expect(actionPoints(s, [{ type: "shipReturned", seat, ship: 0 }]).state.players[seat].vp).toBe(s.players[seat].vp);
    });
    it("殖民得分：用船抵掉工坊费用 3 分", () => {
        const s = mine({ bonusTile: "coloniseScore" });
        const { state } = actionPoints(s, [{ type: "shipReturned", seat, ship: 0, forBuild: true }]);
        expect(state.players[seat].vp).toBe(s.players[seat].vp + 3);
    });
});

describe("城市得船：组成城市 2 分 + 1 艘帆船", () => {
    it("有码头：2 分，并且排一个下水决策", () => {
        const s = mine({ bonusTile: "cityShip" });
        const { state } = actionPoints(s, [{ type: "cityFounded", seat, cityId: 0, hexes: [coastal] }]);
        expect(state.players[seat].vp).toBe(s.players[seat].vp + 2);
        const place = state.pending.filter((d) => d.kind === "shipPlace");
        expect(place).toHaveLength(1);
        expect(place[0]).toMatchObject({ seat, kind: "shipPlace" });
    });
    it("没有码头：2 分照拿，一艘船也不下水", () => {
        const s = mine({ bonusTile: "cityShip", dock: undefined, docks: [] });
        const { state } = actionPoints(s, [{ type: "cityFounded", seat, cityId: 0, hexes: [coastal] }]);
        expect(state.players[seat].vp).toBe(s.players[seat].vp + 2);
        expect(state.pending.filter((d) => d.kind === "shipPlace")).toEqual([]);
    });
    it("没拿这块板块：组城不加分", () => {
        const s = mine({ bonusTile: "coins6" });
        expect(actionPoints(s, [{ type: "cityFounded", seat, cityId: 0, hexes: [coastal] }]).state.players[seat].vp)
            .toBe(s.players[seat].vp);
    });
});

describe("船只+移动：特殊行动做一次船只移动", () => {
    it("直接进入船只移动，只记自己的叉，占掉本回合主行动", () => {
        const s = withPlayer(mine({ bonusTile: "shipMoveBonus" }), seat, { shipPos: { 0: riverNear }, ships: 1 });
        expect(validateSpecialAction(s, seat, "bonus:shipMoveBonus")).toBeNull();
        const { state } = applySpecialAction(s, seat, "bonus:shipMoveBonus");
        expect(state.turn!.shipMoveActive).toBe(true);
        expect(state.turn!.mainActionDone).toBe(true);
        expect(state.players[seat].specialsUsed).toEqual(["bonus:shipMoveBonus"]);
        // 实际移动帆船后也不能覆盖个人面板的船只移动
        const nextRiver = neighbors(geo, riverNear).find((n) => geo.byId[n]?.river === true)!;
        const moved = applyShipMove(withPlayer(state, seat, { sailing: 2 }), seat, 0, nextRiver).state;
        const ended = applyShipMoveEnd(moved, seat).state;
        expect(ended.players[seat].specialsUsed).toEqual(["bonus:shipMoveBonus"]);
        expect(ended.players[seat].specialsUsed).not.toContain(SHIP_MOVE_SOURCE);
        expect(validateShipMoveStart(turnOf(ended, seat), seat)).toBeNull();
    });
    it("反向亦互不冲突：先执行航运面板的船只移动，同一大轮下回合仍可执行 bonus:shipMoveBonus 且能正常挪船", () => {
        const nextRiver = neighbors(geo, riverNear).find((n) => geo.byId[n]?.river === true)!;
        const s = withPlayer(mine({ bonusTile: "shipMoveBonus" }), seat, { shipPos: { 0: riverNear }, ships: 1, sailing: 2 });
        let st = applyShipMoveStart(s, seat).state;
        st = applyShipMove(st, seat, 0, nextRiver).state;
        st = applyShipMoveEnd(st, seat).state;
        expect(st.players[seat].specialsUsed).toEqual([SHIP_MOVE_SOURCE]);
        st = turnOf(st, seat);
        expect(validateSpecialAction(st, seat, "bonus:shipMoveBonus")).toBeNull();
        st = applySpecialAction(st, seat, "bonus:shipMoveBonus").state;
        st = applyShipMove(st, seat, 0, riverNear).state;
        st = applyShipMoveEnd(st, seat).state;
        expect(st.players[seat].specialsUsed).toEqual([SHIP_MOVE_SOURCE, "bonus:shipMoveBonus"]);
    });
    it("版图上一艘船都没有：照样能点", () => {
        const s = withPlayer(mine({ bonusTile: "shipMoveBonus" }), seat, { shipPos: {}, ships: 1 });
        expect(validateSpecialAction(s, seat, "bonus:shipMoveBonus")).toBeNull();
        expect(applySpecialAction(s, seat, "bonus:shipMoveBonus").state.turn!.shipMoveActive).toBe(true);
    });
});
