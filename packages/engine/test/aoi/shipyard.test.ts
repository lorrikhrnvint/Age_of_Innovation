// 船扩：船厂面板上半部分的 6 项"箱子兑换"
import { describe, it, expect } from "vitest";
import {
    BOX_MAX, STRUCTURE_POWER, applyMove, getLegalMoves, validateMove,
    type GameState, type ShipOption,
} from "../../src/aoi/index.ts";
import { readyGame, turnOf, withPlayer, withStructure } from "./fixtures.ts";

/** 轮到座位 0，手上有 15 个箱子 */
function start(boxes = 15, overrides: Partial<GameState["players"][number]> = {}): { state: GameState; seat: number } {
    const state = withPlayer(readyGame(), 0, { boxes, ...overrides });
    return { state: { ...state, turn: { seat: 0, mainActionDone: false, builtHexes: [] } }, seat: 0 };
}

const exchange = (option: ShipOption, boxes = 15, overrides: Partial<GameState["players"][number]> = {}) => {
    const { state, seat } = start(boxes, overrides);
    return { state: applyMove(state, seat, { t: "shipExchange", option }).state, seat };
};

describe("船厂兑换：6 项都能列出来、能付箱子", () => {
    it("15 个箱子时能做的都列出来（81 版起第 3 项只拿叉：还没盖出叉就不列这一项）", () => {
        const { state, seat } = start();
        const options = getLegalMoves(state, seat).filter((m) => m.t === "shipExchange").map((m) => m.t === "shipExchange" && m.option);
        expect(options.sort()).toEqual([1, 2, 4, 5, 6]);
        // 这一轮还没做过船只移动：没有叉可拿
        expect(getLegalMoves(state, seat).filter((m) => m.t === "shipExchange" && m.option === 3)).toEqual([]);
    });
    it("船只移动这一轮已经做过：第 3 项列出来，而且不写 pick（拿到以后问拿哪一处）", () => {
        const { state, seat } = start(15, { specialsUsed: ["shipyard"] });
        const third = getLegalMoves(state, seat).filter((m) => m.t === "shipExchange" && m.option === 3);
        expect(third).toEqual([{ t: "shipExchange", option: 3 }]);
    });
    it("81 版及更早的老存档照旧写 pick（clearX 拿掉船厂那个叉），82 版不认 pick", () => {
        const { state, seat } = start(15, { specialsUsed: ["shipyard"] });
        const old = { ...state, contractVersion: 81 };
        expect(validateMove(old, seat, { t: "shipExchange", option: 3, pick: "clearX" })).toBeNull();
        const cleared = applyMove(old, seat, { t: "shipExchange", option: 3, pick: "clearX" }).state;
        expect(cleared.players[seat].specialsUsed).toEqual([]);
        // 82 版同一个写法不认：拿哪一处叉要另排决策
        expect(validateMove(state, seat, { t: "shipExchange", option: 3, pick: "clearX" })).toBe("bad-move");
    });
    it("箱子不够就不列出来（也不会多付）", () => {
        const { state, seat } = start(2);
        const options = getLegalMoves(state, seat).filter((m) => m.t === "shipExchange").map((m) => m.t === "shipExchange" && m.option);
        expect(options).toEqual([1]);
        expect(validateMove(state, seat, { t: "shipExchange", option: 5 })).toBe("insufficient-resources");
    });
    it("每回合只能兑换一次", () => {
        const { state, seat } = exchange(1);
        // 第一条兑换排了决策（选学科 / 选书）的话先不做它，这里测的是"已经用过了"
        const after = { ...state, pending: [] };
        expect(validateMove(after, seat, { t: "shipExchange", option: 1 })).toBe("limit-reached");
    });
    it("做过主行动以后就不能再兑换了（含第 3 项清叉，都只能在主行动前换）", () => {
        const { state, seat } = start(15, { specialsUsed: ["shipyard"] });
        const after = { ...state, turn: { seat, mainActionDone: true, builtHexes: [] } };
        expect(validateMove(after, seat, { t: "shipExchange", option: 1 })).toBe("main-action-done");
        expect(validateMove(after, seat, { t: "shipExchange", option: 3 })).toBe("main-action-done");
        expect(getLegalMoves(after, seat).filter((m) => m.t === "shipExchange")).toEqual([]);
    });
});

describe("船厂兑换：各项的效果", () => {
    it("2 箱 → 4 点能量；箱子扣掉", () => {
        const { state, seat } = exchange(1, 15, { power: [7, 0, 0] });
        expect(state.players[seat].boxes).toBe(13);
        // 能量只是从碗 I 流到碗 II、III：碗 I 少了 4 个，碗 II 多了 4 个
        expect(state.players[seat].power).toEqual([3, 4, 0]);
    });
    it("3 箱 → 1 工具，并且排一个选学科的决策", () => {
        const { state, seat } = exchange(2, 15, { tools: 0 });
        expect(state.players[seat].tools).toBe(1);
        expect(state.pending[0].kind).toBe("scienceLevels");
        expect(state.players[seat].boxes).toBe(12);
    });
    it("5 箱 → 1 本书（选颜色）+ 1 把可顺带建工坊的铲子，并直接耗掉本回合主行动", () => {
        const { state, seat } = exchange(4);
        const kinds = state.pending.map((d) => d.kind).sort();
        expect(kinds).toEqual(["bookColor", "spades"]);
        const spadeDecision = state.pending.find((d) => d.kind === "spades");
        expect(spadeDecision).toMatchObject({ kind: "spades", spades: 1, canBuild: true });
        expect(state.turn!.mainActionDone).toBe(true);
        expect(state.players[seat].boxes).toBe(10);
        // 本回合主行动已经用完：别的主行动都被挡掉，用完铲子即可直接结束回合
        const after = { ...state, pending: [] };
        expect(validateMove(after, seat, { t: "sendScholar", discipline: "law", space: 0 })).toBe("main-action-done");
        expect(validateMove(after, seat, { t: "endTurn" })).toBeNull();
    });
    it("6 箱 → 1 学者 + 6 金币", () => {
        const { state, seat } = exchange(5, 15, { scholars: 0, coins: 0 });
        expect(state.players[seat].scholars).toBe(1);
        expect(state.players[seat].coins).toBe(6);
        expect(state.players[seat].boxes).toBe(9);
    });
    it("4 箱 → 88 版起恢复允许选择其他板件提供的船只移动上的叉（clearShipMoveX 三选一）；84~87 版老存档仍仅重置航运面板", () => {
        // 88 版起：只有奖励板或创新板盖着叉，航运面板没盖叉，也能用 4 箱兑换第 3 项
        const onlyOther = start(15, {
            specialsUsed: ["bonus:shipMoveBonus", "innovation:tradeFleet"],
            bonusTile: "shipMoveBonus",
            innovations: ["tradeFleet"],
        });
        expect(validateMove(onlyOther.state, onlyOther.seat, { t: "shipExchange", option: 3 })).toBeNull();
        expect(getLegalMoves(onlyOther.state, onlyOther.seat).some((m) => m.t === "shipExchange" && m.option === 3)).toBe(true);
        const afterOther = applyMove(onlyOther.state, onlyOther.seat, { t: "shipExchange", option: 3 }).state;
        const dOther = afterOther.pending[0];
        expect(dOther.kind).toBe("clearShipMoveX");
        expect(dOther.kind === "clearShipMoveX" && dOther.options).toEqual(["bonus:shipMoveBonus", "innovation:tradeFleet"]);
        const clearedBonus = applyMove(afterOther, onlyOther.seat, {
            t: "decide", id: dOther.id, choice: { kind: "clearShipMoveX", source: "bonus:shipMoveBonus" },
        }).state;
        expect(clearedBonus.players[onlyOther.seat].specialsUsed).toEqual(["innovation:tradeFleet"]);
        expect(clearedBonus.players[onlyOther.seat].boxes).toBe(11);

        // 若场上仅有 1 处板件（如 25 号创新板）盖着叉，4 箱直接清掉该叉
        const onlyInnov = exchange(3, 15, {
            specialsUsed: ["innovation:tradeFleet"],
            innovations: ["tradeFleet"],
        });
        expect(onlyInnov.state.pending).toEqual([]);
        expect(onlyInnov.state.players[onlyInnov.seat].specialsUsed).toEqual([]);
        expect(onlyInnov.state.players[onlyInnov.seat].boxes).toBe(11);

        // 三处都盖着叉：三处全部进入 clearShipMoveX 选项
        const { state, seat } = exchange(3, 15, {
            specialsUsed: ["shipyard", "bonus:shipMoveBonus", "innovation:tradeFleet"],
            bonusTile: "shipMoveBonus",
            innovations: ["tradeFleet"],
        });
        expect(state.players[seat].boxes).toBe(11);
        const q = state.pending[0];
        expect(q.kind).toBe("clearShipMoveX");
        expect(q.kind === "clearShipMoveX" && q.options).toEqual(["shipyard", "bonus:shipMoveBonus", "innovation:tradeFleet"]);
        const clearedShipyard = applyMove(state, seat, {
            t: "decide", id: q.id, choice: { kind: "clearShipMoveX", source: "shipyard" },
        }).state;
        expect(clearedShipyard.players[seat].specialsUsed).toEqual(["bonus:shipMoveBonus", "innovation:tradeFleet"]);
        expect(clearedShipyard.turn!.mainActionDone).toBe(false);
        expect(validateMove(clearedShipyard, seat, { t: "shipMoveStart" })).toBeNull();

        // 84~87 版老存档兼容：仅重置航运面板的船只移动
        const v87OnlyOther = { ...onlyOther.state, contractVersion: 87 };
        expect(validateMove(v87OnlyOther, 0, { t: "shipExchange", option: 3 })).toBe("bad-move");
        const v87All = {
            ...start(15, {
                specialsUsed: ["shipyard", "bonus:shipMoveBonus", "innovation:tradeFleet"],
                bonusTile: "shipMoveBonus",
                innovations: ["tradeFleet"],
            }).state,
            contractVersion: 87,
        };
        const v87After = applyMove(v87All, 0, { t: "shipExchange", option: 3 }).state;
        expect(v87After.pending).toEqual([]);
        expect(v87After.players[0].specialsUsed).toEqual(["bonus:shipMoveBonus", "innovation:tradeFleet"]);
    });
    it("12 箱 → 一块能力板块（选板块的决策）", () => {
        const { state, seat } = exchange(6);
        expect(state.pending[0].kind).toBe("competency");
        expect(state.players[seat].boxes).toBe(3);
    });
    it("箱子最多 15 个", () => {
        const { state, seat } = start(BOX_MAX);
        expect(state.players[seat].boxes).toBe(15);
    });
});

/** 座位 0 在临河格 C7 放一座行会，轮到 0，手上有 4 工具 6 金币 */
function guildReady(overrides: Partial<GameState["players"][number]> = {}): GameState {
    const base = withStructure(readyGame(), "C7", 0, "guild");
    const p = base.players[0];
    const withMoney = withPlayer(base, 0, {
        tools: 4, coins: 6,
        buildingsLeft: { ...p.buildingsLeft, guild: p.buildingsLeft.guild - 1 },
        ...overrides,
    });
    return turnOf(withMoney, 0);
}

describe("船厂建筑（船扩）：临河行会 4 工具 6 金币升成船厂", () => {
    it("升好以后地图上是船厂、行会放回规划板、船厂这一格用完", () => {
        const state = guildReady();
        expect(validateMove(state, 0, { t: "upgrade", hex: "C7", to: "shipyard" })).toBeNull();
        const next = applyMove(state, 0, { t: "upgrade", hex: "C7", to: "shipyard" }).state;
        expect(next.hexes.C7.structure?.type).toBe("shipyard");
        expect(next.players[0].tools).toBe(0);
        expect(next.players[0].coins).toBe(0);
        expect(next.players[0].buildingsLeft.shipyard).toBe(0);
        expect(next.players[0].buildingsLeft.guild).toBe(4); // 行会放回规划板
    });
    it("非沿河（内陆）的行会不能升成船厂", () => {
        const inlandGuild = turnOf(withPlayer(withStructure(readyGame(), "C6", 0, "guild"), 0, { tools: 4, coins: 6 }), 0);
        expect(validateMove(inlandGuild, 0, { t: "upgrade", hex: "C6", to: "shipyard" })).toBe("cannot-upgrade");
    });
    it("船厂算 3 点能量值（组城、吸能用）", () => {
        expect(STRUCTURE_POWER.shipyard).toBe(3);
        expect(STRUCTURE_POWER.shipyard).toBe(STRUCTURE_POWER.palace);
    });
    it("每人只有 1 座：已经升过一座就不能再升", () => {
        const state = guildReady({ buildingsLeft: { ...guildReady().players[0].buildingsLeft, shipyard: 0 } });
        expect(validateMove(state, 0, { t: "upgrade", hex: "C7", to: "shipyard" })).toBe("limit-reached");
    });
    it("只有行会能升船厂（工坊不行），钱不够也不行", () => {
        const workshop = turnOf(withPlayer(withStructure(readyGame(), "C7", 0, "workshop"), 0, { tools: 4, coins: 6 }), 0);
        expect(validateMove(workshop, 0, { t: "upgrade", hex: "C7", to: "shipyard" })).toBe("cannot-upgrade");
        const poor = guildReady({ tools: 3 });
        expect(validateMove(poor, 0, { t: "upgrade", hex: "C7", to: "shipyard" })).toBe("insufficient-resources");
    });
    it("船厂不给收入，也不能再升成别的", () => {
        const state = guildReady();
        const built = applyMove(state, 0, { t: "upgrade", hex: "C7", to: "shipyard" }).state;
        const after = turnOf(built, 0);
        const targets = getLegalMoves(after, 0).filter((m) => m.t === "upgrade" && m.hex === "C7");
        expect(targets).toEqual([]);
    });
});
