// 地质学家（DIY）：起始 2 工程学（engineering），地形环上自己的原生地形放 1 个 X 片。
//  技能 A：不能用工具换铲子。
//  技能 B：拿到的铲子改成在地形环上放 / 取 X 片（放只能挨着已有 X 片；环空时只能放原生地形）。
//  技能 C：环上满 7 个 X 片立刻全拿走。
//  技能 D：只能在与环上 X 片相邻种类的地形上建工坊，不用铲子；建完在那格原来的地形上放 1 个 X 片。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionChoices, invariantErrors, paidSpadesBreakdown, TERRAIN_WHEEL, validateMove,
    type GameState, type HexId, type Seat, type Terrain,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure, withoutStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const GEOLOGIST: FactionRecord = {
    ...blank("地质学家"),
    startScience: { engineering: 2 },
    abilities: [{ item: "geologist", params: params("geologist", {}) }],
};

/** 引擎里每种建筑一共有几座（建筑守恒要求） */
const TOTALS = { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 } as const;

/** 照地图上现有的建筑重新算规划板余量（测试里直接动地图以后要补一下） */
function refill(state: GameState): GameState {
    let next = state;
    for (const p of state.players) {
        const left = { ...p.buildingsLeft };
        for (const type of Object.keys(TOTALS) as (keyof typeof TOTALS)[]) {
            const on = Object.values(state.hexes)
                .flatMap((h) => [h.structure, h.second])
                .filter((s) => s !== null && s !== undefined && s.owner === p.seat && s.type === type && s.neutral !== true).length;
            left[type] = Math.max(0, TOTALS[type] - on - ((p.stashed as Record<string, number> | undefined)?.[type] ?? 0));
        }
        next = withPlayer(next, p.seat, { buildingsLeft: left });
    }
    return next;
}

/** 地形环上挨着 t 的两种地形 */
function near(t: Terrain): Terrain[] {
    const i = TERRAIN_WHEEL.indexOf(t);
    return [TERRAIN_WHEEL[(i + TERRAIN_WHEEL.length - 1) % TERRAIN_WHEEL.length], TERRAIN_WHEEL[(i + 1) % TERRAIN_WHEEL.length]];
}

/** 环上离 t 隔 2 格（和 t 不相邻）的地形 */
function far(t: Terrain): Terrain[] {
    const i = TERRAIN_WHEEL.indexOf(t);
    return [TERRAIN_WHEEL[(i + 2) % TERRAIN_WHEEL.length], TERRAIN_WHEEL[(i + TERRAIN_WHEEL.length - 2) % TERRAIN_WHEEL.length]];
}

/** 环上现在放着哪几种 X 片（读玩家身上的记录） */
function ring(state: GameState, seat: Seat): Terrain[] {
    const raw = (state.players[seat].ext as Record<string, unknown> | undefined)?.geologist as { ring?: unknown } | undefined;
    return Array.isArray(raw?.ring) ? (raw.ring as Terrain[]) : [];
}

/** 改某一格的地形 */
function withTerrain(state: GameState, hex: HexId, terrain: Terrain): GameState {
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain } } };
}

/** 改地形环上的 X 片 */
function withRing(state: GameState, seat: Seat, list: Terrain[]): GameState {
    const p = state.players[seat];
    return withPlayer(state, seat, { ext: { ...(p.ext ?? {}), geologist: { ring: list } } });
}

/**
 * 摆好的局面：row 的 4 格都改成我的家园地形，row[0] 是早就摆着的工坊。
 * 地形环上只有原生地形 1 个 X（开局放的那个）
 */
function board(): { state: GameState; seat: Seat; row: HexId[]; home: Terrain } {
    const id = registerRecord(GEOLOGIST);
    // 固定组合开局那块规划板可能送 1 把起始铲子（技能 B 会把它换成 X）：这里回到只有"原生地形 1 个 X"的干净起点
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const home = made.players[seat].homeTerrain;
    const row = rowOf(made);
    let state = withRing({ ...made, cities: [] as GameState["cities"] }, seat, [home]);
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (h.structure !== null && h.structure.owner === seat) state = withoutStructure(state, hex);
    }
    state = { ...state, hexes: { ...state.hexes, ...Object.fromEntries(row.map((hex) => [hex, { ...state.hexes[hex], terrain: home }])) } };
    state = withStructure(state, row[0], seat, "workshop");
    state = refill(state);
    state = turnOf(withPlayer(state, seat, { coins: 40, tools: 20, power: [0, 0, 20] }), seat);
    return { state, seat, row, home };
}

describe("地质学家：起始", () => {
    it("起始 2 工程学，地形环上自己的原生地形放 1 个 X 片", () => {
        const { state, seat, home } = board();
        expect(state.players[seat].science.engineering).toBeGreaterThanOrEqual(2);
        expect(state.players[seat].science.banking).toBe(0);
        expect(state.players[seat].science.law).toBe(0);
        expect(state.players[seat].science.medicine).toBe(0);
        expect(ring(state, seat)).toEqual([home]);
    });
});

describe("地质学家：技能 D（只能在和 X 片相邻的地形上建工坊、不用铲子）", () => {
    it("在和 X 相邻种类的地形上 0 把铲子就能建：地形照常改成原生地形，建完那一格原来的地形上多一个 X", () => {
        const base = board();
        const target = near(base.home)[0];
        const state = withTerrain(base.state, base.row[1], target);
        const move = { t: "terraformAndBuild" as const, hex: base.row[1], spades: 0, build: true };
        expect(validateMove(state, base.seat, move)).toBeNull();
        const after = applyMove(state, base.seat, move).state;
        expect(after.hexes[base.row[1]].structure).toMatchObject({ owner: base.seat, type: "workshop" });
        // 照常改成自己的原生地形（默认：改造照做，只是不用铲子）
        expect(after.hexes[base.row[1]].terrain).toBe(base.home);
        // X 记在"建工坊那一格原来的地形"上
        expect(ring(after, base.seat)).toEqual([base.home, target]);
        expect(invariantErrors(after)).toEqual([]);
    });

    it("自己的原生地形（X 片自己那种）上不能建工坊；环上不相邻种类的地形也不能建", () => {
        const base = board();
        const farTerrain = far(base.home)[0];
        let state = withTerrain(base.state, base.row[2], farTerrain);
        expect(validateMove(state, base.seat, { t: "terraformAndBuild", hex: base.row[2], spades: 0, build: true })).toBe("bad-move");
        // row[1] 还是原生地形：X 片就摆在这一种上，它自己不算"相邻"
        state = withTerrain(state, base.row[1], base.home);
        expect(validateMove(state, base.seat, { t: "terraformAndBuild", hex: base.row[1], spades: 0, build: true })).toBe("bad-move");
    });

    it("升级不受影响：建出来的工坊照常能升成行会", () => {
        const base = board();
        const state = withTerrain(base.state, base.row[1], near(base.home)[0]);
        const after = applyMove(state, base.seat, { t: "terraformAndBuild", hex: base.row[1], spades: 0, build: true }).state;
        const next = turnOf(withPlayer(after, base.seat, { coins: 40, tools: 20 }), base.seat);
        expect(validateMove(next, base.seat, { t: "upgrade", hex: base.row[1], to: "guild" })).toBeNull();
    });
});

describe("地质学家：技能 A（不能用工具换铲子）", () => {
    it("要付工具才够的铲子一把都买不到", () => {
        const base = board();
        const p = base.state.players[base.seat];
        expect(paidSpadesBreakdown(base.state, p, 1)).toBeNull();
        // 环上不相邻、离家园地形 2 格的那一格：只能自己掏工具买 1 把铲子改造，付不出就不让走
        const farTerrain = far(base.home)[0];
        const state = withTerrain(base.state, base.row[2], farTerrain);
        expect(validateMove(state, base.seat, { t: "terraformAndBuild", hex: base.row[2], spades: 1, build: false })).toBe("bad-move");
    });
});

describe("地质学家：技能 B（拿到的铲子换成放 / 取地形环上的 X 片）", () => {
    it("公共行动拿 1 把铲子：换成地质学家的决策，一个铲子问一次", () => {
        const base = board();
        const moved = applyMove(base.state, base.seat, { t: "powerAction", id: "spade1" }).state;
        const ask = moved.pending[0];
        expect(ask).toMatchObject({ kind: "faction", key: "geologistX", seat: base.seat, data: { left: 1 } });
        const values = factionChoices(moved, ask as never).map((c) => c.value as { op: string; terrain: Terrain });
        // 能放：环上只摆了原生地形，和它相邻的两种地形各一条
        expect(values.filter((v) => v.op === "place").map((v) => v.terrain).sort()).toEqual([...near(base.home)].sort());
        // 也能拿走开局那一个
        expect(values.filter((v) => v.op === "remove").map((v) => v.terrain)).toEqual([base.home]);
        const placed = applyMove(moved, base.seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { op: "place", terrain: near(base.home)[0] } },
        }).state;
        expect(ring(placed, base.seat)).toEqual([base.home, near(base.home)[0]]);
        // 铲子没有变多
        expect(placed.players[base.seat].buildingsLeft).toEqual(base.state.players[base.seat].buildingsLeft);
    });

    it("拿走一个 X 片：环上少一种地形", () => {
        const base = board();
        const moved = applyMove(withRing(base.state, base.seat, [base.home, ...near(base.home)]), base.seat, { t: "powerAction", id: "spade1" }).state;
        const ask = moved.pending[0];
        const done = applyMove(moved, base.seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { op: "remove", terrain: base.home } },
        }).state;
        expect(ring(done, base.seat)).toEqual([...near(base.home)]);
    });

    it("一次拿 2 把铲子：答完还有 1 把，接着再问一次", () => {
        const base = board();
        const moved = applyMove(base.state, base.seat, { t: "powerAction", id: "spade2" }).state;
        const first = moved.pending[0];
        expect(first).toMatchObject({ kind: "faction", key: "geologistX", data: { left: 2 } });
        const [a, b] = near(base.home);
        const once = applyMove(moved, base.seat, { t: "decide", id: first.id, choice: { kind: "faction", value: { op: "place", terrain: a } } }).state;
        expect(ring(once, base.seat)).toEqual([base.home, a]);
        expect(once.pending[0]).toMatchObject({ kind: "faction", key: "geologistX", data: { left: 1 } });
        const twice = applyMove(once, base.seat, {
            t: "decide", id: once.pending[0].id, choice: { kind: "faction", value: { op: "place", terrain: b } },
        }).state;
        expect(ring(twice, base.seat)).toEqual([base.home, a, b]);
        expect(twice.pending.some((d) => d.kind === "faction" && d.key === "geologistX")).toBe(false);
    });

    it("环上一个 X 片都没有时，只能放自己的原生地形", () => {
        const base = board();
        const moved = applyMove(withRing(base.state, base.seat, []), base.seat, { t: "powerAction", id: "spade1" }).state;
        const ask = moved.pending[0];
        const values = factionChoices(moved, ask as never).map((c) => c.value as { op: string; terrain: Terrain });
        expect(values).toEqual([{ op: "place", terrain: base.home }]);
    });
});

describe("地质学家：技能 C（满 7 个全拿走）", () => {
    it("放到第 7 个时整圈清空", () => {
        const base = board();
        const six = TERRAIN_WHEEL.slice(0, 6).filter((t) => t !== base.home);
        const five = six.slice(0, 5);
        const sixth = TERRAIN_WHEEL.find((t) => t !== base.home && !five.includes(t))!;
        const state = withRing(base.state, base.seat, [base.home, ...five]);
        const moved = applyMove(state, base.seat, { t: "powerAction", id: "spade1" }).state;
        const ask = moved.pending[0];
        const values = factionChoices(moved, ask as never).map((c) => c.value as { op: string; terrain: Terrain });
        expect(values.filter((v) => v.op === "place").map((v) => v.terrain)).toEqual([sixth]);
        const step = applyMove(moved, base.seat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { op: "place", terrain: sixth } } });
        expect(ring(step.state, base.seat)).toEqual([]);
        expect(step.events.some((e) => e.type === "faction" && e.text.includes("放满了 7 个"))).toBe(true);
    });
});
