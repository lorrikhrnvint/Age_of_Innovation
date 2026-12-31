// 探险家（DIY）：起始 1 经济学（banking）+ 1 工程学（engineering）。
//  技能：每建出 1 座工坊，可以再在自己建筑相邻、已有其他玩家一座建筑、没有自己工坊、不是一格两座的地形格上
//  放 1 个自己颜色的外派工坊（不付铲子，付 1 工具 2 金币）。外派工坊不能升级、不影响别人升级、不进城市，
//  但照常算 1 座建筑和能量值
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionChoices, geometryOf, invariantErrors, isRiverHex, neighbors, validateMove,
    type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const EXPLORER: FactionRecord = {
    ...blank("探险家"),
    startScience: { banking: 1, engineering: 1 },
    abilities: [{ item: "explorer", params: params("explorer", {}) }],
};

/** 引擎里每种建筑一共有几座（建筑守恒要求：规划板上的 + 地图上非白建筑的 + 藏起来的 = 总数） */
const TOTALS = { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 } as const;

/** 照地图上现有的建筑重新算两位玩家的规划板余量（测试里直接动地图以后要这样补一下，守恒才对得上） */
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

/**
 * 摆好的局面：4 格连着的地方都改成我的家园地形，
 *   row[0] = 我的工坊（用来到处"相邻"），row[1] = 别人的行会（外派工坊要放的格子），
 *   row[3] = 空着，等下一步在这建工坊（触发技能）
 */
function board(): { state: GameState; seat: Seat; other: Seat; row: HexId[] } {
    const id = registerRecord(EXPLORER);
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const other = made.players.find((p) => p.seat !== seat)!.seat;
    const row = rowOf(made);
    const home = made.players[seat].homeTerrain;
    let state = { ...made, cities: [] as GameState["cities"] };
    // 我自己的建筑先都收掉，只留 row[0] 那一座
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (h.structure !== null && h.structure.owner === seat) {
            state = { ...state, hexes: { ...state.hexes, [hex]: { ...h, structure: null, second: undefined } } };
        }
    }
    state = { ...state, hexes: { ...state.hexes, ...Object.fromEntries(row.map((hex) => [hex, { ...state.hexes[hex], terrain: home }])) } };
    state = withStructure(state, row[0], seat, "workshop");
    state = withStructure(state, row[1], other, "guild");
    state = refill(state);
    const p = state.players[seat];
    state = turnOf(withPlayer(state, seat, {
        coins: 40, tools: 20, power: [0, 0, 20],
        buildingsLeft: { ...p.buildingsLeft, workshop: Math.max(1, p.buildingsLeft.workshop) },
    }), seat);
    return { state, seat, other, row };
}

/** 在 row[3] 建一座工坊（家园地形、0 把铲子），返回这一步以后的局面 */
function buildOne(state: GameState, seat: Seat, row: HexId[]) {
    const move = { t: "terraformAndBuild" as const, hex: row[3], spades: 0, build: true };
    expect(validateMove(state, seat, move)).toBeNull();
    return applyMove(state, seat, move);
}

describe("探险家：起始学科", () => {
    it("起始：1 经济学（banking）+ 1 工程学（engineering）", () => {
        const { state, seat } = board();
        expect(state.players[seat].science.banking).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.engineering).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.law).toBe(0);
        expect(state.players[seat].science.medicine).toBe(0);
    });
});

describe("探险家：建工坊以后放外派工坊", () => {
    it("建出工坊就弹决策：别人建筑那一格能选，也有「这次不放」", () => {
        const { state, seat, row } = board();
        const built = buildOne(state, seat, row);
        const ask = built.state.pending[0];
        expect(ask).toMatchObject({ kind: "faction", key: "explorerOutpost", seat });
        const values = factionChoices(built.state, ask as never).map((c) => c.value as { hex: string });
        expect(values.some((v) => v.hex === row[1])).toBe(true);
        expect(values.some((v) => v.hex === "")).toBe(true);
    });

    it("放在别人行会那一格：不付铲子、付 1 工具 2 金币，地形不变，那一格变成「别人行会 + 我的外派工坊」", () => {
        const { state, seat, other, row } = board();
        const built = buildOne(state, seat, row);
        const ask = built.state.pending[0];
        const before = built.state.players[seat];
        const terrain = built.state.hexes[row[1]].terrain;
        const after = applyMove(built.state, seat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { hex: row[1] } } }).state;
        expect(after.hexes[row[1]].structure).toMatchObject({ owner: other, type: "guild" });
        expect(after.hexes[row[1]].second).toMatchObject({ owner: seat, type: "workshop", outpost: true, city: null, neutral: false, annex: false });
        expect(after.hexes[row[1]].terrain).toBe(terrain);
        expect(after.players[seat].buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
        expect(after.players[seat].tools).toBe(before.tools - 1);
        expect(after.players[seat].coins).toBe(before.coins - 2);
        // 不进城市：这座城没多成员、也没排"选城市奖励片"的决策
        expect(after.cities.every((c) => !c.hexes.includes(row[1]))).toBe(true);
        expect(after.pending.some((d) => d.kind === "cityTile")).toBe(false);
        // 引擎的检查项过得去（外派工坊和主建筑不同主人是允许的）
        expect(invariantErrors(after)).toEqual([]);
    });

    it("「这次不放」什么都不变", () => {
        const { state, seat, row } = board();
        const built = buildOne(state, seat, row);
        const ask = built.state.pending[0];
        const before = built.state.players[seat];
        const after = applyMove(built.state, seat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { hex: "" } } }).state;
        expect(after.hexes[row[1]].second).toBeUndefined();
        expect(after.players[seat].buildingsLeft.workshop).toBe(before.buildingsLeft.workshop);
        expect(after.players[seat].tools).toBe(before.tools);
        expect(after.players[seat].coins).toBe(before.coins);
    });

    it("候选格排除：一格已经两座、自己工坊的格子、白色中立建筑、离我建筑不相邻的别人建筑、河流格", () => {
        const base = board();
        const { seat, other, row } = base;
        const geo = geometryOf(base.state);
        const free = (st: GameState, hex: HexId) => st.hexes[hex] !== undefined && st.hexes[hex].structure === null
            && st.hexes[hex].second === undefined && !isRiverHex(st, hex);
        // 挨着我的建筑（row[0]、row[1]、row[2]、row[3] 建完以后都算我的网络）挑三格做反面例子
        const near = [...new Set([row[1], row[2], row[3]].flatMap((hex) => neighbors(geo, hex)))]
            .sort()
            .filter((hex) => !row.includes(hex) && free(base.state, hex));
        expect(near.length).toBeGreaterThanOrEqual(2);
        // 还要挨着我的工坊（row[0] 或者 row[3] 上新建的那座）才可能是候选：留一格反过来验证"相邻"这条
        const [stacked, white, mine] = near;
        let state = withStructure(base.state, stacked, other, "guild");
        state = { ...state, hexes: { ...state.hexes, [stacked]: { ...state.hexes[stacked], second: { owner: other, type: "guild", neutral: false, annex: false, city: null } } } };
        state = withStructure(state, white, other, "guild", { neutral: true });
        if (mine !== undefined) state = withStructure(state, mine, seat, "workshop");
        // 离我的建筑很远、但确实有别人建筑的格子
        const far = Object.keys(state.hexes).sort().find((hex) => free(state, hex) && !row.includes(hex)
            && !neighbors(geo, row[0]).includes(hex) && state.hexes[hex].structure === null);
        if (far !== undefined) state = withStructure(state, far, other, "guild");
        state = refill(state);
        state = turnOf(state, seat);

        const built = buildOne(state, seat, row);
        const ask = built.state.pending[0];
        const values = factionChoices(built.state, ask as never).map((c) => c.value as { hex: string });
        const listed = values.filter((v) => v.hex !== "").map((v) => v.hex);
        const has = (hex: HexId) => listed.includes(hex);
        expect(has(row[1])).toBe(true);
        expect(has(stacked)).toBe(false);
        expect(has(white)).toBe(false);
        if (mine !== undefined) expect(has(mine)).toBe(false);
        if (far !== undefined) expect(has(far)).toBe(false);
        // 列出来的格子都不是河流格、而且上面是别人的非白建筑
        for (const hex of listed) {
            expect(isRiverHex(built.state, hex)).toBe(false);
            expect(built.state.hexes[hex].structure).toMatchObject({ neutral: false });
            expect(built.state.hexes[hex].structure!.owner).not.toBe(seat);
        }
    });
});

describe("探险家：外派工坊之后", () => {
    it("外派工坊不能升级；这一格上别人那座行会照常能升级", () => {
        const { state, seat, other, row } = board();
        const built = buildOne(state, seat, row);
        const ask = built.state.pending[0];
        const after = applyMove(built.state, seat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { hex: row[1] } } }).state;
        // 别人升级他那一格的主建筑：照常能升
        let theirs = refill(after);
        theirs = turnOf(withPlayer(theirs, other, { coins: 40, tools: 20 }), other);
        expect(theirs.players[other].buildingsLeft.school).toBeGreaterThan(0);
        expect(validateMove(theirs, other, { t: "upgrade", hex: row[1], to: "school" })).toBeNull();
        // 别人那只行会真升上去以后，我的外派工坊还留在这一格
        const done = applyMove(theirs, other, { t: "upgrade", hex: row[1], to: "school" }).state;
        expect(done.hexes[row[1]].structure).toMatchObject({ owner: other, type: "school" });
        expect(done.hexes[row[1]].second).toMatchObject({ owner: seat, type: "workshop", outpost: true });
        expect(invariantErrors(done)).toEqual([]);
    });

    it("外派工坊顶到主建筑位置以后（别人那座被收走）自己也不能升级它", () => {
        const base = board();
        let state = turnOf(base.state, base.seat);
        const home = state.players[base.seat].homeTerrain;
        state = {
            ...state,
            hexes: {
                ...state.hexes,
                [base.row[1]]: {
                    ...state.hexes[base.row[1]],
                    terrain: home,
                    structure: { owner: base.seat, type: "workshop", neutral: false, annex: false, city: null, outpost: true },
                },
            },
        };
        expect(validateMove(state, base.seat, { t: "upgrade", hex: base.row[1], to: "guild" })).toBe("cannot-upgrade");
    });
});
