// 船扩 3 个新书本行动的验收：
//  1 书 shipMove2：版图上自己的每艘帆船各走最多 2 步——固定 2 步（不看航行等级）、不能付能量多走、落地可以触发贸易
//  2 书 tradeMarkVp：版图上自己的每个贸易标记 1 分；开局不能和 guildVp / workshopVp 同时翻开
//  3 书 shipPlusAnnex：1 艘帆船 + 1 个附楼
import { describe, it, expect } from "vitest";
import {
    ALL_BOOK_ACTION_IDS, BOOK_ACTION_COST, BOOK_ACTION_IDS, EXPANSION_BOOK_ACTION_IDS, SHIP_BOOK_ACTION_IDS,
    SHIP_MOVE_SOURCE, applyBookAction, applyDecide, applyShipMove, applyShipMoveEnd, createGame, geometryOf, neighbors,
    shipReach, shipTargets, validateBookAction, validateShipMove, validateShipMoveStart,
    type BookActionId, type GameState, type HexId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const geo = geometryOf(base);
/** 临河的格子（旁边有河流格） */
const coastal: HexId = Object.keys(base.hexes).find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
/** 版图上的河流格（base.hexes 里只有陆地格，河流格要在 map 定义里找） */
const rivers = geo.hexes.filter((h) => h.river).map((h) => h.id);
const river = rivers[0];
/** 河 river 的邻居里也是河流格的（船能走一步） */
const nextRiver = neighbors(geo, river).find((n) => geo.byId[n]?.river === true)!;
/** 连着两格河的走法：river → mid → far（用来验"最多 2 步"） */
const mid = rivers.find((r) => neighbors(geo, r).some((n) => geo.byId[n]?.river === true && n !== r && n !== river)) ?? nextRiver;
const far = neighbors(geo, mid).find((n) => geo.byId[n]?.river === true && n !== mid && n !== river)!;
const BOOKS: BookActionId[] = ["shipMove2", "tradeMarkVp", "shipPlusAnnex"];

describe("船扩书本行动：内容与费用", () => {
    it("三个行动、费用 1 / 2 / 3 本书，都算在总表里", () => {
        expect([...SHIP_BOOK_ACTION_IDS]).toEqual(["shipMove2", "tradeMarkVp", "shipPlusAnnex"]);
        expect(BOOK_ACTION_COST.shipMove2).toBe(1);
        expect(BOOK_ACTION_COST.tradeMarkVp).toBe(2);
        expect(BOOK_ACTION_COST.shipPlusAnnex).toBe(3);
        for (const id of SHIP_BOOK_ACTION_IDS) expect(ALL_BOOK_ACTION_IDS).toContain(id);
    });
});

/** 平原玩家：地图上 1 艘船停在 river 上，手上 3 本银行书；桌上翻开这三个行动 */
function shipReady(over: Parameters<typeof withPlayer>[2] = {}): GameState {
    const s = withPlayer(turnOf({ ...base, pending: [] }, plains), plains, {
        books: { banking: 3, law: 0, engineering: 0, medicine: 0 },
        ships: 2, shipPos: { 0: river }, marks: 15,
        ...over,
    });
    return { ...s, board: { ...s.board, bookActions: [...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS, ...SHIP_BOOK_ACTION_IDS] as BookActionId[] } };
}

describe("1 书 shipMove2：每艘帆船固定走最多 2 步", () => {
    const s = shipReady();

    it("付 1 本书就能做：进船只移动，每艘船固定 2 格，不能付能量多走", () => {
        expect(validateBookAction(s, plains, "shipMove2", { banking: 1 })).toBeNull();
        const { state } = applyBookAction(s, plains, "shipMove2", { banking: 1 });
        expect(state.board.bookActionsUsed).toContain("shipMove2");
        expect(state.turn!.mainActionDone).toBe(true);
        expect(state.turn!.shipMoveActive).toBe(true);
        expect(state.turn!.shipMoveSteps).toBe(2);
        // 不是船厂那块八边形开的：不占它这一轮的叉
        expect(state.players[plains].specialsUsed).not.toContain(SHIP_MOVE_SOURCE);
        const reach = shipReach(state, plains, 0);
        expect(reach.total).toBe(2);
        expect(reach.free).toBe(2);
        expect(reach.power).toBe(0); // 界面就不会亮白格
        // 航行等级再高也不管用：把航行拉到 5 级，还是 2 格
        const fast = withPlayer(state, plains, { sailing: 5 });
        expect(shipReach(fast, plains, 0).total).toBe(2);
    });

    it("两步走满就动不了；付能量多走也不允许", () => {
        const { state } = applyBookAction(s, plains, "shipMove2", { banking: 1 });
        // 只留一条两格的路：先把船挪到 mid 旁边那份走法里挑出来的格子
        const two = shipTargets(state, plains, 0).find((t) => t.steps === 2 && !t.trade);
        expect(two).toBeDefined();
        const step1 = applyShipMove(state, plains, 0, nextRiver);
        expect(step1.state.turn!.shipWalk![0]).toBe(1);
        expect(shipReach(step1.state, plains, 0).free).toBe(1);
        // 第二步：走满 2 格
        const step2 = applyShipMove(step1.state, plains, 0, far);
        expect(shipReach(step2.state, plains, 0).finished).toBe(true);
        expect(validateShipMove(step2.state, plains, 0, river)).toBe("action-taken");
        // 想付能量多走一格：power 传了也不算数（引擎这边 reach.power 是 0，付能量的走法直接不合法）
        expect(validateShipMove(state, plains, 0, nextRiver, true)).toBe("bad-move");
    });

    it("结束船只移动：清掉这次的固定额度，书本行动照样占主行动", () => {
        const { state } = applyBookAction(s, plains, "shipMove2", { banking: 1 });
        const { state: done } = applyShipMoveEnd(state, plains);
        expect(done.turn!.shipMoveActive).toBe(false);
        expect(done.turn!.shipMoveSteps).toBeUndefined();
        expect(done.turn!.mainActionDone).toBe(true); // 书本行动占主行动
        // 这一本书没占船厂那块八边形的叉，但八边形也占主行动：这个回合开不了了
        expect(done.players[plains].specialsUsed).not.toContain(SHIP_MOVE_SOURCE);
        expect(validateShipMoveStart(done, plains)).toBe("main-action-done");
    });

    it("船走到别人的建筑上：结束时换成贸易标记", () => {
        // 找一格临河、放上别人的工坊
        const target = neighbors(geo, river).find((n) => geo.byId[n]?.river !== true && base.hexes[n] !== undefined)!;
        const other = seatOf(base, "swamp");
        const withOther = withStructure(s, target, other, "workshop");
        const { state } = applyBookAction(withOther, plains, "shipMove2", { banking: 1 });
        const moved = applyShipMove(state, plains, 0, target);
        expect(moved.state.turn!.shipDone).toContain(0);
        const { state: done } = applyShipMoveEnd(moved.state, plains);
        expect(done.hexes[target].marks).toContain(plains);
        expect(done.players[plains].marks).toBe(14);
        expect(done.players[plains].shipPos?.[0]).toBeUndefined();
    });

    it("版图上一艘船都没有：照样能做，1 本书白花，进船只移动直接结束就完", () => {
        const noShip = withPlayer(s, plains, { shipPos: {}, ships: 2 });
        expect(validateBookAction(noShip, plains, "shipMove2", { banking: 1 })).toBeNull();
        const { state } = applyBookAction(noShip, plains, "shipMove2", { banking: 1 });
        expect(state.turn!.shipMoveActive).toBe(true);
        expect(shipTargets(state, plains, 0)).toEqual([]); // 没有船可挪
        const { state: done } = applyShipMoveEnd(state, plains);
        expect(done.turn!.shipMoveActive).toBe(false);
        expect(done.turn!.mainActionDone).toBe(true);
    });

    it("书不够、这一格这轮已经有人做过：都拦得住", () => {
        expect(validateBookAction(s, plains, "shipMove2", { banking: 1, law: 1 })).toBe("bad-move");
        expect(validateBookAction(s, plains, "shipMove2", {})).toBe("bad-move");
        const noBook = withPlayer(s, plains, { books: { banking: 0, law: 0, engineering: 0, medicine: 0 } });
        expect(validateBookAction(noBook, plains, "shipMove2", { banking: 1 })).toBe("insufficient-resources");
        const used = { ...s, board: { ...s.board, bookActionsUsed: ["shipMove2"] as BookActionId[] } };
        expect(validateBookAction(used, plains, "shipMove2", { banking: 1 })).toBe("action-taken");
    });
});

describe("2 书 tradeMarkVp：每个贸易标记 1 分", () => {
    const s = shipReady();

    it("版图上自己有几个贸易标记就得几分（别人的标记不算）", () => {
        const swamp = seatOf(base, "swamp");
        const marked: GameState = {
            ...s,
            hexes: {
                ...s.hexes,
                C6: { ...s.hexes.C6, marks: [plains, plains] },
                E1: { ...s.hexes.E1, marks: [plains, swamp] },
            },
        };
        const before = marked.players[plains].vp;
        const { state } = applyBookAction(marked, plains, "tradeMarkVp", { banking: 2 });
        expect(state.players[plains].vp).toBe(before + 3);
        expect(state.players[plains].books.banking).toBe(1);
    });

    it("一个标记都没有：做了也还是 0 分（书照付）", () => {
        const before = s.players[plains].vp;
        const { state } = applyBookAction(s, plains, "tradeMarkVp", { banking: 2 });
        expect(state.players[plains].vp).toBe(before);
    });
});

describe("3 书 shipPlusAnnex：1 艘帆船 + 1 个附楼", () => {
    it("有码头：附楼 +1，接着挑一格码头旁边的河格下水（新船必须落到码头旁边，不留在供应堆等）", () => {
        const s = withStructure(shipReady(), coastal, plains, "workshop");
        const docked = withPlayer(s, plains, { dock: coastal, docks: [coastal] });
        const annexes = docked.players[plains].annexes;
        const ships = docked.players[plains].ships;
        const { state } = applyBookAction(docked, plains, "shipPlusAnnex", { banking: 3 });
        expect(state.players[plains].annexes).toBe(annexes + 1);
        // 船还没落下去：供应堆的数目先不动，等这一步的决策
        expect(state.players[plains].ships).toBe(ships);
        const d = state.pending[0];
        expect(d).toMatchObject({ seat: plains, kind: "shipPlace" });
        if (d.kind !== "shipPlace") throw new Error("没排放船决策");
        // 只能放到码头旁边的那几格河上
        const near = neighbors(geo, coastal).filter((n) => geo.byId[n]?.river === true);
        expect([...d.options].sort()).toEqual([...near].sort());
        const placed = applyDecide(state, plains, { kind: "shipPlace", hex: d.options[0] });
        expect(placed.state.players[plains].ships).toBe((ships ?? 0) - 1);
        expect(Object.keys(placed.state.players[plains].shipPos ?? {})).toHaveLength(2);
    });

    it("没有码头：附楼照拿，这艘船拿不到（行动照样能做）", () => {
        const s = shipReady();
        const ships = s.players[plains].ships;
        const { state } = applyBookAction(s, plains, "shipPlusAnnex", { banking: 3 });
        expect(state.players[plains].annexes).toBe(s.players[plains].annexes + 1);
        expect(state.players[plains].ships).toBe(ships);
        expect(state.pending).toEqual([]);
    });

    it("船位已经满了（3 艘都在版图上）：附楼照拿，船放不下就不排下水，供应堆也不凭空多一艘", () => {
        const s = withStructure(shipReady(), coastal, plains, "workshop");
        const docked = withPlayer(s, plains, {
            dock: coastal, docks: [coastal], ships: 0, shipPos: { 0: river, 1: nextRiver, 2: mid },
        });
        const { state } = applyBookAction(docked, plains, "shipPlusAnnex", { banking: 3 });
        expect(state.players[plains].annexes).toBe(docked.players[plains].annexes + 1);
        expect(state.players[plains].ships).toBe(0);
        expect(state.pending).toEqual([]);
        expect(Object.keys(state.players[plains].shipPos ?? {})).toHaveLength(3);
    });
});

describe("开局：三个新书本行动进池子，且互斥按规则生效", () => {
    const setup = (expansion: boolean) => ({
        playerCount: 3 as const, mapId: "aoi-base" as const, terrain: ["plains", "swamp", "desert"] as never,
        expansion, setupMode: { kind: "sets" as const },
    });

    it("70 版：开了扩展的池子 12 个（含这 3 个），每局照常翻开 3 个", () => {
        const g = createGame(setup(true), "book-70");
        expect(g.board.bookActions).toHaveLength(3);
        for (const id of g.board.bookActions) expect(ALL_BOOK_ACTION_IDS).toContain(id);
    });

    it("tradeMarkVp 不会和 guildVp / workshopVp 同时翻开（扫 400 个种子）", () => {
        for (let i = 0; i < 400; i++) {
            const picked = createGame(setup(true), `book-conflict-${i}`).board.bookActions;
            const hasMark = picked.includes("tradeMarkVp");
            if (!hasMark) continue;
            expect(picked).not.toContain("guildVp");
            expect(picked).not.toContain("workshopVp");
        }
    });

    it("69 版（老存档重放）：池子里没有这三个", () => {
        const g = createGame(setup(true), "book-69", 69);
        for (const id of SHIP_BOOK_ACTION_IDS) expect(g.board.bookActions).not.toContain(id);
    });

    it("开启船扩（即使未勾 DIY 板块）时，带锚修改的两个基础书本行动自动按 2 书 7 金币、2 书 1 分 + 每行会 2 分结算", () => {
        const s = withStructure(shipReady({ coins: 0, vp: 10 }), coastal, plains, "guild");
        expect(s.options.diyTiles).toBeFalsy();
        expect(s.options.ships).not.toBe(false);
        const afterCoins = applyBookAction({ ...s, options: { ...s.options, ships: true } }, plains, "coins6", { banking: 2 }).state;
        expect(afterCoins.players[plains].coins).toBe(7);
        const afterGuild = applyBookAction({ ...s, options: { ...s.options, ships: true } }, plains, "guildVp", { banking: 2 }).state;
        expect(afterGuild.players[plains].vp).toBe(10 + 1 + 2);
    });
});
