// 治安官（DIY）：起始 1 经济学（banking）+ 1 法律学（law）。
//  - 开局在个人面板上除家园地形外的 6 种地形上各放 1 颗魔力豆（只是标记）
//  - 每建出 1 座宫殿 / 学校 / 大学（升级成的也算），可移除 1 颗豆，拿那颗豆所在地形的东西
//  - 红（荒地）1 工具 1 书；黄（沙漠）1 铲并接着改造建造；棕（平原）升改造轨省 4 金币；
//    黑（沼泽）2 能量 1 学者；蓝（湖泊）航行轨升 1 级；绿（森林）1 能量 + 四学科各 1 级；
//    灰（山脉）每段收入多 2 金币，有行会再多 1 金币
//  - 豆不移除就没有效果，用光了就没有
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionChoices, factionDef, innovationCost, isCoastal, isInReach, powerCapacity, startRound, trackCost,
    type Decision, type FactionId, type GameState, type HexId, type Json, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { firstFreeHome, placeAll, scene, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const SHERIFF: FactionRecord = {
    ...blank("治安官"),
    startScience: { banking: 1, law: 1 },
    abilities: [{ item: "sheriff", params: params("sheriff", {}) }],
};

const register = (): FactionId => registerRecord(SHERIFF);

const extOf = (state: GameState, seat: Seat): Record<string, Json> => (state.players[seat].ext ?? {}) as Record<string, Json>;
const beansOf = (state: GameState, seat: Seat): Record<string, number> =>
    (extOf(state, seat).sheriffBeans ?? {}) as Record<string, number>;
const flagsOf = (state: GameState, seat: Seat): Record<string, boolean> =>
    (extOf(state, seat).sheriffFlags ?? {}) as Record<string, boolean>;
const beanCount = (state: GameState, seat: Seat): number => Object.values(beansOf(state, seat)).reduce((a, b) => a + b, 0);
const powerRoom = (state: GameState, seat: Seat): number => powerCapacity(state.players[seat].power);

/** 现在等着的治安官技能决策 */
const beanDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d): d is Extract<Decision, { kind: "faction" }> => d.kind === "faction" && d.key === "sheriffBean" && d.seat === seat);

/** 走一步升级，建出一座大建筑 */
const upgradeTo = (hex: HexId, to: "school" | "university" | "palace") => ({ t: "upgrade" as const, hex, to });

/** 建出一座大建筑，返回走完以后等着移除豆的局面 */
function built(id: FactionId, from: "guild" | "school", to: "school" | "university" | "palace") {
    return scene(id, [from], (_seat, row) => upgradeTo(row[0], to));
}

/** 建出一座大建筑，并且保证这个地形的豆还在（家园地形本来不放豆，就把一颗别的豆换过来） */
function builtWith(id: FactionId, from: "guild" | "school", to: "school" | "university" | "palace", where: string) {
    const made = built(id, from, to);
    const beans = beansOf(made.after.state, made.seat);
    if (beans[where] !== undefined) return made;
    const spare = Object.keys(beans)[0];
    const swapped = { ...beans, [where]: 1 };
    delete swapped[spare];
    return { ...made, after: { ...made.after, state: withExt(made.after.state, made.seat, { beans: swapped }) } };
}

/** 挑一颗豆移除（where = null 就是"这次不移除"） */
function removeBean(state: GameState, seat: Seat, where: string | null): GameState {
    const decision = beanDecisions(state, seat)[0];
    expect(decision).toBeDefined();
    return applyMove(state, seat, { t: "decide", id: decision.id, choice: { kind: "faction", value: { where } as Json } }).state;
}

/** 把豆和持续效果换成指定样子 */
const withExt = (state: GameState, seat: Seat, over: { beans?: Record<string, number>; flags?: Record<string, boolean> }): GameState =>
    withPlayer(state, seat, {
        ext: {
            ...extOf(state, seat),
            sheriffBeans: over.beans ?? beansOf(state, seat),
            sheriffFlags: over.flags ?? flagsOf(state, seat),
        } as Record<string, Json>,
    });

describe("治安官：起始学科与 6 颗魔力豆", () => {
    it("起始：1 经济学（banking）+ 1 法律学（law）；开局摆放不触发技能", () => {
        const id = register();
        expect(factionDef(id).startScience).toEqual({ banking: 1, law: 1 });
        const made = placeAll(setsGame([id, "goblins"]));
        const seat = seatOf(made.state, id);
        expect(made.state.players[seat].science).toMatchObject({ banking: 1, law: 1 });
        expect(beanDecisions(made.state, seat)).toHaveLength(0);
    });

    it("家园地形不放豆，另外 6 种地形各 1 颗", () => {
        const id = register();
        const state = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(state, id);
        const beans = beansOf(state, seat);
        const home = state.players[seat].homeTerrain;
        expect(Object.keys(beans)).toHaveLength(6);
        expect(beans[home]).toBeUndefined();
        expect(Object.values(beans).every((n) => n === 1)).toBe(true);
        expect(Object.values(beans).reduce((a, b) => a + b, 0)).toBe(6);
    });
});

describe("治安官：建出宫殿 / 学校 / 大学才问一次移除", () => {
    it("行会升学校：排一次移除豆的决策（队首）", () => {
        const id = register();
        const { after, seat } = built(id, "guild", "school");
        const [decision] = beanDecisions(after.state, seat);
        expect(decision).toBeDefined();
        expect(after.state.pending[0].id).toBe(decision.id);
        const labels = factionChoices(after.state, decision).map((c) => c.label);
        expect(labels).toHaveLength(7);
        expect(labels.some((l) => l.startsWith("荒地"))).toBe(true);
        expect(labels[labels.length - 1]).toBe("这次不移除");
    });

    it("学校升大学、行会升宫殿也都问", () => {
        const id = register();
        for (const [from, to] of [["school", "university"], ["guild", "palace"]] as const) {
            const { after, seat } = built(id, from, to);
            expect(beanDecisions(after.state, seat)).toHaveLength(1);
        }
    });

    it("选「这次不移除」：豆一颗不少，什么都不拿", () => {
        const id = register();
        const { after, seat } = built(id, "guild", "school");
        const before = after.state.players[seat];
        const later = removeBean(after.state, seat, null);
        expect(beansOf(later, seat)).toEqual(beansOf(after.state, seat));
        expect(later.players[seat]).toMatchObject({ coins: before.coins, tools: before.tools, power: before.power });
        expect(beanDecisions(later, seat)).toHaveLength(0);
    });

    it("豆还在就再建一次再问", () => {
        const id = register();
        const { after, seat, row } = scene(id, ["guild", "guild"], (_seat, r) => upgradeTo(r[0], "school"));
        // 第一次不拿，豆还是 6 颗：第二次升级照样问
        const skipped = removeBean(after.state, seat, null);
        expect(beanCount(skipped, seat)).toBe(6);
        const again = applyMove(turnOf(skipped, seat), seat, upgradeTo(row[1], "palace")).state;
        expect(beanDecisions(again, seat)).toHaveLength(1);
    });

    it("豆用光了就不问了", () => {
        const id = register();
        const { after, seat } = scene(id, ["guild"], (_seat, r) => upgradeTo(r[0], "school"), {
            edit: (state, s) => withExt(state, s, { beans: {} }),
        });
        expect(beanDecisions(after.state, seat)).toHaveLength(0);
    });
});

describe("治安官：七种颜色的效果", () => {
    it("红（荒地）：1 工具 + 1 本任选颜色的书（排选颜色）", () => {
        const id = register();
        const { after, seat } = builtWith(id, "guild", "school", "wasteland");
        const before = after.state.players[seat];
        const later = removeBean(after.state, seat, "wasteland");
        expect(later.players[seat].tools).toBe(before.tools + 1);
        expect(beansOf(later, seat).wasteland).toBeUndefined();
        expect(later.pending[0]).toMatchObject({ kind: "bookColor", count: 1 });
        // 红还留下"买第 2 块创新板块不用多付 1 本书"的持续效果
        expect(flagsOf(later, seat).wasteland).toBe(true);
    });

    it("黄（沙漠）：1 把铲子，接着可以改造并建造（自己回合里）", () => {
        const id = register();
        const { after, seat } = builtWith(id, "guild", "school", "desert");
        const later = removeBean(after.state, seat, "desert");
        expect(later.pending.some((d) => d.kind === "spades" && d.spades === 1 && d.canBuild)).toBe(true);
    });

    it("黑（沼泽）：2 能量 + 1 学者", () => {
        const id = register();
        const { after, seat } = builtWith(id, "guild", "school", "swamp");
        const before = after.state.players[seat];
        const later = removeBean(after.state, seat, "swamp");
        expect(powerRoom(later, seat)).toBe(powerRoom(after.state, seat) - 2);
        expect(later.players[seat].scholars).toBe(before.scholars + 1);
    });

    it("蓝（湖泊）：航行轨升 1 级，照常拿那一格的奖励", () => {
        const id = register();
        const { after, seat } = builtWith(id, "guild", "school", "lake");
        const before = after.state.players[seat].sailing;
        const later = removeBean(after.state, seat, "lake");
        expect(later.players[seat].sailing).toBe(before + 1);
    });

    it("绿（森林）：1 能量，四门学科各前进 1 级", () => {
        const id = register();
        const { after, seat } = builtWith(id, "guild", "school", "forest");
        const before = after.state.players[seat];
        const later = removeBean(after.state, seat, "forest");
        expect(powerRoom(later, seat)).toBe(powerRoom(after.state, seat) - 1);
        for (const discipline of ["banking", "law", "engineering", "medicine"] as const) {
            expect(later.players[seat].science[discipline]).toBe(before.science[discipline] + 1);
        }
    });

    it("棕（平原）：以后升改造轨少花 4 金币，航行轨不省", () => {
        const id = register();
        const { after, seat } = builtWith(id, "guild", "school", "plains");
        const costBefore = trackCost(after.state.players[seat], "terraforming");
        const sailingBefore = trackCost(after.state.players[seat], "sailing");
        const later = removeBean(after.state, seat, "plains");
        const costAfter = trackCost(later.players[seat], "terraforming");
        expect(flagsOf(later, seat).plains).toBe(true);
        expect(costAfter.coins).toBe(Math.max(0, (costBefore.coins ?? 0) - 4));
        expect(costAfter.tools).toBe(costBefore.tools);
        expect(trackCost(later.players[seat], "sailing")).toEqual(sailingBefore);
    });

    it("灰（山脉）：每段收入多 2 金币，有行会再多 1 金币", () => {
        const id = register();
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        const base = turnOf(made, seat);
        const income = (state: GameState) => {
            const before = state.players[seat].coins;
            const after = startRound({ ...state, round: 2, pending: [] }).state;
            return after.players[seat].coins - before;
        };
        // 没有行会：多 2
        expect(income(withExt(base, seat, { beans: {}, flags: { mountain: true } })))
            .toBe(income(withExt(base, seat, { beans: {}, flags: {} })) + 2);
        // 版图上有 1 座自己的行会：多 3
        const withGuild = withStructure(base, firstFreeHome(base, seat), seat, "guild");
        expect(income(withExt(withGuild, seat, { beans: {}, flags: { mountain: true } })))
            .toBe(income(withExt(withGuild, seat, { beans: {}, flags: {} })) + 3);
    });
    it("灰（山脉）：白色（中立）行会不算自己颜色的行会，还是只多 2 金币", () => {
        const id = register();
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        const base = turnOf(withPlayer(made, seat, { coins: 40, tools: 12 }), seat);
        const income = (state: GameState) => {
            const before = state.players[seat].coins;
            const after = startRound({ ...state, round: 2, pending: [] }).state;
            return after.players[seat].coins - before;
        };
        // 摆一座白色（中立）行会：它不算自己的行会
        const hex = firstFreeHome(base, seat);
        const ask: GameState = { ...base, pending: [{ id: "n", seat, kind: "neutralBuilding", structure: "guild" } as Decision] };
        const placed = applyMove(ask, seat, { t: "decide", id: "n", choice: { kind: "neutralBuilding", hex } }).state;
        expect(placed.hexes[hex].structure?.neutral).toBe(true);
        expect(income(withExt(placed, seat, { beans: {}, flags: { mountain: true } })))
            .toBe(income(withExt(placed, seat, { beans: {}, flags: {} })) + 2);
        // 同一格再变成自己颜色的行会（不是中立）：这才多 3
        const own = withStructure(placed, hex, seat, "guild");
        expect(income(withExt(own, seat, { beans: {}, flags: { mountain: true } })))
            .toBe(income(withExt(own, seat, { beans: {}, flags: {} })) + 3);
    });
});

describe("治安官：豆只是标记", () => {
    it("放豆不占资源：移除一颗豆只给那一样，分数不动", () => {
        const id = register();
        const { after } = built(id, "guild", "school");
        const seat = seatOf(after.state, id);
        const later = removeBean(after.state, seat, "wasteland");
        expect(later.players[seat].vp).toBe(after.state.players[seat].vp);
        expect(beanCount(later, seat)).toBe(beanCount(after.state, seat) - 1);
    });
});

describe("治安官：白色（中立）的宫殿 / 学校 / 大学也算，船厂和丰碑不算", () => {
    /** 摆一次中立建筑（白色），返回走完以后的局面 */
    function neutral(structure: "palace" | "school" | "university" | "shipyard" | "monument" | "tower") {
        const id = register();
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        const ready = turnOf(withPlayer(made, seat, { coins: 40, tools: 12 }), seat);
        const hex = structure === "shipyard"
            ? Object.keys(ready.hexes).find((h) => ready.hexes[h].structure === null && isCoastal(ready, h) && isInReach(ready, seat, h))
            : firstFreeHome(ready, seat);
        expect(hex).toBeDefined();
        /** @type {GameState} */
        const ask: GameState = { ...ready, pending: [{ id: "n", seat, kind: "neutralBuilding", structure } as Decision] };
        const after = applyMove(ask, seat, { t: "decide", id: "n", choice: { kind: "neutralBuilding", hex: hex! } });
        return { after, seat };
    }

    it("白色的宫殿 / 学校 / 大学算", () => {
        for (const structure of ["palace", "school", "university"] as const) {
            const { after, seat } = neutral(structure);
            expect(beanDecisions(after.state, seat)).toHaveLength(1);
        }
    });

    it("船厂、丰碑、塔不算", () => {
        for (const structure of ["shipyard", "monument", "tower"] as const) {
            const { after, seat } = neutral(structure);
            expect(beanDecisions(after.state, seat)).toHaveLength(0);
        }
    });
});

describe("治安官：红豆留下的持续效果——买第 2 块创新板块不用多付 1 本书", () => {
    /** 手里有 n 块创新板块时的费用（plain 没拿红豆，red 拿过红豆） */
    function cost(n: number) {
        const id = register();
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        const spaces = made.board.innovationDisplay.filter((s) => s.takenBy === null);
        const space = spaces[0];
        const mine = spaces.slice(1, 1 + Math.max(n, 2)).map((s) => s.tile);
        const base = { ...made.players[seat], innovations: mine.slice(0, n) };
        const red = { ...base, ext: { ...base.ext, sheriffFlags: { wasteland: true } } as Record<string, Json> };
        return { plain: innovationCost(base, space).books, red: innovationCost(red, space).books };
    }

    it("第 2 块：少付 1 本（第 1 块、第 3 块不变）", () => {
        const second = cost(1);
        expect(second.plain.gray ?? 0).toBeGreaterThan(0);
        expect(second.red.gray).toBe((second.plain.gray ?? 0) - 1);
        // 第 1 块本来就不用多付，第 3 块的多付照旧
        expect(cost(0).red).toEqual(cost(0).plain);
        expect(cost(2).red).toEqual(cost(2).plain);
    });
});