// 7 个简单的派系能力：圣者、猫人族、哥布林、魔术师、航海家、哲学家、通灵者
import { describe, it, expect } from "vitest";
import {
    applyMove, competencyPosition, factionTriggers, geometryOf, isRiverside, scienceBonusOf, validateMove,
    type FactionId, type GameEvent, type GameState, type RoundScoreId, type Seat,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer } from "./fixtures.ts";

// 3 人局：平原是哲学家、沼泽是航海家、森林是圣者。别的派系用 withFaction 换上去
const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");
const forest = seatOf(base, "forest");
const game = turnOf(base, plains);

/** 把 seat 换成 faction 这个派系 */
const withFaction = (state: GameState, seat: Seat, faction: FactionId) => withPlayer(state, seat, { faction });
/** 开 DIY 平衡 */
const diy = (state: GameState): GameState => ({ ...state, options: { ...state.options, diyBalance: true } });
/** 开派系强化包 */
const enhanced = (state: GameState): GameState => ({ ...state, options: { ...state.options, enhanced: true } });
/** 把本轮的回合计分板块换成 id */
function withRoundTile(state: GameState, id: RoundScoreId): GameState {
    const roundScores = [...state.board.roundScores];
    roundScores[state.round - 1] = id;
    return { ...state, board: { ...state.board, roundScores } };
}

describe("圣者：科学奖励时学科等级当作高 3 级（DIY 4 级）", () => {
    // 法律每 3 级 1 学者
    const tile = withRoundTile(base, "workshopLaw");
    const at = (state: GameState, law: number) => withPlayer(state, forest, { science: { ...state.players[forest].science, law } });
    it("法律 6 级当作 9 级：3 个学者", () => {
        expect(scienceBonusOf(at(tile, 6), forest).gain).toEqual({ scholars: 3 });
    });
    it("超过 12 级也照算：12 级当作 15 级，5 个学者", () => {
        expect(scienceBonusOf(at(tile, 12), forest).gain).toEqual({ scholars: 5 });
    });
    it("DIY：高 4 级，法律 5 级当作 9 级", () => {
        expect(scienceBonusOf(at(tile, 5), forest).gain).toEqual({ scholars: 2 });
        expect(scienceBonusOf(diy(at(tile, 5)), forest).gain).toEqual({ scholars: 3 });
    });
    it("别的派系不加", () => {
        expect(scienceBonusOf(at(withFaction(tile, forest, "goblins"), 6), forest).gain).toEqual({ scholars: 2 });
    });
});

describe("哥布林：每用一把铲子 2 金币（DIY 再加 1 能量）", () => {
    const s = withFaction(game, plains, "goblins");
    const dug: GameEvent = { type: "terraformed", seat: plains, hex: "D5", from: "desert", to: "plains" }; // 沙漠 → 平原：1 铲
    const far: GameEvent = { type: "terraformed", seat: plains, hex: "A1", from: "forest", to: "plains" }; // 森林 → 平原：3 铲
    it("1 铲 2 金币，3 铲 6 金币", () => {
        expect(factionTriggers(s, [dug]).state.players[plains].coins).toBe(s.players[plains].coins + 2);
        expect(factionTriggers(s, [far]).state.players[plains].coins).toBe(s.players[plains].coins + 6);
    });
    it("事件：resources，原因 faction", () => {
        expect(factionTriggers(s, [dug]).events).toEqual([{ type: "resources", seat: plains, delta: { coins: 2 }, reason: "faction" }]);
    });
    it("DIY：每铲再得 1 能量", () => {
        const { state } = factionTriggers(diy(s), [far]);
        expect(state.players[plains].coins).toBe(s.players[plains].coins + 6);
        expect(state.players[plains].power).not.toEqual(s.players[plains].power);
    });
    it("别的派系改造不拿", () => {
        expect(factionTriggers(game, [dug]).events).toEqual([]);
    });
    it("从改造并建造走一遍：哥布林在 D5 改 1 铲建工坊，付完钱再拿 2 金币", () => {
        const rich = withPlayer(s, plains, { tools: 10, coins: 10 });
        const { state, events } = applyMove(rich, plains, { t: "terraformAndBuild", hex: "D5", spades: 1, build: true });
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { coins: 2 }, reason: "faction" });
        expect(state.players[plains].coins).toBe(rich.players[plains].coins - 2 + 2); // 工坊 2 金币，又拿回 2 金币
    });
    it("0 金币也能建：铲子一用马上拿到 2 金币，正好付工坊；1 金币、1 工具（不够买铲子）不行", () => {
        const poor = withPlayer(s, plains, { tools: 4, coins: 0 }); // 改造轨 0 级：1 铲 3 工具，工坊 1 工具 2 金币
        const move = { t: "terraformAndBuild", hex: "D5", spades: 1, build: true } as const;
        expect(validateMove(poor, plains, move)).toBeNull();
        const { state } = applyMove(poor, plains, move);
        expect(state.hexes.D5.structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(state.players[plains]).toMatchObject({ coins: 0, tools: 0 });
        expect(validateMove(withPlayer(poor, plains, { tools: 3 }), plains, move)).toBe("insufficient-resources"); // 工坊的工具不够
        expect(validateMove(withFaction(poor, plains, "inventors"), plains, move)).toBe("insufficient-resources"); // 别的派系没有这 2 金币
    });
    it("免费铲子也一样：0 金币用 1 把免费铲子改 D5 并建工坊", () => {
        const poor: GameState = { ...withPlayer(s, plains, { tools: 1, coins: 0 }), pending: [{ id: "sp", seat: plains, kind: "spades", spades: 1, canBuild: true }] };
        const move = { t: "decide", id: "sp", choice: { kind: "spades", hex: "D5", build: true } } as const;
        expect(validateMove(poor, plains, move)).toBeNull();
        const { state } = applyMove(poor, plains, move);
        expect(state.hexes.D5.structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(state.players[plains]).toMatchObject({ coins: 0, tools: 0 });
    });
});

describe("航海家：在河边建工坊 2 分（强化包再加 1 金币）", () => {
    const geo = geometryOf(game);
    const river = Object.keys(game.hexes).find((h) => isRiverside(geo, h))!;
    const dry = Object.keys(game.hexes).find((h) => !isRiverside(geo, h))!;
    const built = (hex: string): GameEvent => ({ type: "built", seat: swamp, hex, structure: "workshop" });
    it("河边：2 分", () => {
        const { state, events } = factionTriggers(game, [built(river)]);
        expect(state.players[swamp].vp).toBe(game.players[swamp].vp + 2);
        expect(state.players[swamp].coins).toBe(game.players[swamp].coins);
        expect(events).toEqual([{ type: "resources", seat: swamp, delta: { vp: 2 }, reason: "faction" }]);
    });
    it("强化包：2 分、1 金币", () => {
        const { state, events } = factionTriggers(enhanced(game), [built(river)]);
        expect(state.players[swamp].coins).toBe(game.players[swamp].coins + 1);
        expect(events).toEqual([{ type: "resources", seat: swamp, delta: { vp: 2, coins: 1 }, reason: "faction" }]);
    });
    it("不在河边、建的不是工坊：没有", () => {
        expect(factionTriggers(game, [built(dry)]).events).toEqual([]);
        expect(factionTriggers(game, [{ type: "built", seat: swamp, hex: river, structure: "guild" }]).events).toEqual([]);
    });
    it("开局放的工坊不算", () => {
        expect(factionTriggers({ ...game, phase: "setup" }, [built(river)]).events).toEqual([]);
        // 第 8 个初始工坊放下时 phase 已先切到 income，但走子前是 setup，仍不能触发河畔奖励
        expect(factionTriggers({ ...game, phase: "income" }, [built(river)], "setup").events).toEqual([]);
    });
});

describe("猫人族：组成城市时任选学科前进 3 次、1 本任选颜色的书", () => {
    const s: GameState = {
        ...withFaction(game, plains, "felines"),
        pending: [
            { id: "city-0", seat: plains, kind: "cityTile", cityId: 0, options: ["coins"] },
            { id: "later", seat: swamp, kind: "leech", from: plains, power: 1, vpCost: 0 },
        ],
    };
    const founded: GameEvent = { type: "cityFounded", seat: plains, cityId: 0, hexes: ["C6"] };
    it("先选城市板块，再前进 3 次、选书的颜色，然后才轮到原来排着的", () => {
        const { state } = factionTriggers(s, [founded]);
        expect(state.pending.map((d) => d.kind)).toEqual(["cityTile", "scienceLevels", "scienceLevels", "scienceLevels", "bookColor", "leech"]);
        expect(state.pending[4]).toMatchObject({ seat: plains, count: 1 });
    });
    it("城市板块拿完了（没有选城市板块的决策）：放在最前面", () => {
        const { state } = factionTriggers({ ...s, pending: [] }, [founded]);
        expect(state.pending.map((d) => d.kind)).toEqual(["scienceLevels", "scienceLevels", "scienceLevels", "bookColor"]);
    });
});

describe("哲学家：拿能力板块时另外拿 1 本这一列学科的书；特殊行动 1 本任选颜色的书", () => {
    const tile = game.board.competencyGrid.law[0];
    it("能力板块在法律那一列：多 1 本法律书", () => {
        expect(competencyPosition(game, tile).discipline).toBe("law");
        const { state, events } = factionTriggers(game, [{ type: "tileTaken", seat: plains, tile, kind: "competency" }]);
        expect(state.players[plains].books.law).toBe(game.players[plains].books.law + 1);
        expect(events).toEqual([{ type: "resources", seat: plains, delta: { books: { law: 1 } }, reason: "faction" }]);
    });
    it("特殊行动：排一个选书颜色的决策，算主行动，每轮一次", () => {
        const { state } = applyMove(game, plains, { t: "specialAction", source: "faction" });
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "bookColor", count: 1 });
        expect(state.turn!.mainActionDone).toBe(true);
        expect(state.players[plains].specialsUsed).toEqual(["faction"]);
        const next = turnOf({ ...state, pending: [] }, plains);
        expect(validateMove(next, plains, { t: "specialAction", source: "faction" })).toBe("action-taken");
    });
    it("没有派系特殊行动的派系：bad-move", () => {
        expect(validateMove(turnOf(game, swamp), swamp, { t: "specialAction", source: "faction" })).toBe("bad-move");
    });
});

describe("通灵者：特殊行动 5 能量（DIY 6 能量），不算主行动", () => {
    const s = withPlayer(withFaction(game, plains, "psychics"), plains, { power: [10, 0, 0] });
    it("拿 5 能量，这回合还能做主行动", () => {
        const { state } = applyMove(s, plains, { t: "specialAction", source: "faction" });
        expect(state.players[plains].power).toEqual([5, 5, 0]);
        expect(state.turn!.mainActionDone).toBe(false);
        expect(validateMove(state, plains, { t: "powerAction", id: "coins7" })).not.toBe("main-action-done");
    });
    it("DIY：6 能量", () => {
        expect(applyMove(diy(s), plains, { t: "specialAction", source: "faction" }).state.players[plains].power).toEqual([4, 6, 0]);
    });
    it("做过主行动以后不能用", () => {
        const done: GameState = { ...s, turn: { ...s.turn!, mainActionDone: true } };
        expect(validateMove(done, plains, { t: "specialAction", source: "faction" })).toBe("main-action-done");
    });
});

describe("魔术师：能量行动少花 1 能量；2~4 人得 3 分、5 人 4 分（强化包 2、3 人 1 分，4、5 人 2 分；DIY 都是 2 分）", () => {
    const s = withPlayer(withFaction(game, plains, "illusionists"), plains, { power: [0, 0, 3] });
    const gained = (state: GameState) => applyMove(state, plains, { t: "powerAction", id: "coins7" }).state.players[plains].vp - s.players[plains].vp;
    const withCount = (state: GameState, playerCount: number) => ({ ...state, options: { ...state.options, playerCount } });
    it("7 金币本来要 4 能量，魔术师 3 能量就够；3 人局得 3 分", () => {
        expect(validateMove(s, plains, { t: "powerAction", id: "coins7" })).toBeNull();
        const { state, events } = applyMove(s, plains, { t: "powerAction", id: "coins7" });
        expect(state.players[plains].power).toEqual([3, 0, 0]);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 3);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 3 }, reason: "faction" });
    });
    it("5 人局得 4 分", () => {
        expect(gained(withCount(s, 5))).toBe(4);
    });
    it("强化包：3 人局得 1 分，4 人局得 2 分", () => {
        expect(gained(enhanced(s))).toBe(1);
        expect(gained(enhanced(withCount(s, 4)))).toBe(2);
    });
    it("DIY：3 人局也得 2 分", () => {
        expect(gained(diy(s))).toBe(2);
    });
    it("别的派系照原价：3 能量不够做 7 金币", () => {
        expect(validateMove(withPlayer(game, plains, { power: [0, 0, 3] }), plains, { t: "powerAction", id: "coins7" })).toBe("insufficient-power");
    });

    describe("DIY 的特殊行动：做一个这轮已经有人做过的能量行动或书本行动", () => {
        const taken = diy({ ...s, board: { ...s.board, powerActionsUsed: ["coins7"] } });
        const move = { t: "powerAction", id: "coins7", occupied: true } as const;
        it("能做；照样少花 1 能量、得分；记下特殊行动用过了", () => {
            expect(validateMove(taken, plains, { t: "powerAction", id: "coins7" })).toBe("action-taken");
            expect(validateMove(taken, plains, move)).toBeNull();
            const { state } = applyMove(taken, plains, move);
            expect(state.players[plains].coins).toBe(s.players[plains].coins + 7);
            expect(state.players[plains].specialsUsed).toEqual(["faction"]);
            expect(state.board.powerActionsUsed).toEqual(["coins7"]);
        });
        it("也能做有人做过的书本行动（和 DIY@pyc 一致）", () => {
            const bookTaken = withPlayer(
                diy({ ...s, board: { ...s.board, bookActions: ["coins6", "levels2", "power5"], bookActionsUsed: ["coins6"] } }),
                plains,
                { books: { banking: 2, law: 0, engineering: 0, medicine: 0 } },
            );
            const bookMove = { t: "bookAction", id: "coins6", books: { banking: 2 }, occupied: true } as const;
            expect(validateMove(bookTaken, plains, bookMove)).toBeNull();
            const { state } = applyMove(bookTaken, plains, bookMove);
            expect(state.players[plains].specialsUsed).toEqual(["faction"]);
            expect(state.board.bookActionsUsed).toEqual(["coins6"]);
        });
        it("每轮一次", () => {
            const used = withPlayer(taken, plains, { specialsUsed: ["faction"] });
            expect(validateMove(used, plains, move)).toBe("action-taken");
        });
        it("没人做过的格子、不开 DIY：bad-move", () => {
            expect(validateMove(diy(s), plains, move)).toBe("bad-move");
            expect(validateMove({ ...taken, options: { ...taken.options, diyBalance: false } }, plains, move)).toBe("bad-move");
        });
    });
});
