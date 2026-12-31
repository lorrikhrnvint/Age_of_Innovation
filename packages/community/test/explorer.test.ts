// 探险家（DIY）：起始 1 经济学（banking）+ 1 工程学（engineering）。
//  技能（建工坊时选择，不是额外再建一个）：建工坊时可以不建在自己的地形上，改成挑一格"和自己建筑相邻、
//  已有其他玩家一座建筑、没有自己工坊、也不是一格两座"的地形格，把自己的工坊当成这一格的第二座建筑放上去
//  （不付铲子、不改地形，付 1 工具 2 金币）。这座外派工坊不能升级、不影响别人升级、不进城市，
//  但照常算 1 座建筑和能量值
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, geometryOf, getLegalMoves, invariantErrors, isRiverHex, neighbors, validateMove,
    type GameState, type HexId, type Move, type Seat,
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
 *   row[0] = 我的工坊（用来到处"相邻"），row[1] = 别人的行会（外派工坊可以建的格子），
 *   row[3] = 空着（正常建工坊的格子，用来对照）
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

/** 在 hex 上建外派工坊的那条指令 */
const outpost = (hex: HexId): Move => ({ t: "terraformAndBuild", hex, spades: 0, build: true, outpost: true });

/** 我在地图上一共有几座建筑（外派工坊也算一座） */
function buildings(state: GameState, seat: Seat): number {
    return Object.values(state.hexes).flatMap((h) => [h.structure, h.second])
        .filter((s) => s !== null && s !== undefined && s.owner === seat).length;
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

describe("探险家：建工坊时可以选择建在别人那一格", () => {
    it("引擎列得出这条指令：那一格是别人的行会、和我相邻、也没有自己工坊", () => {
        const { state, seat, row } = board();
        const legal = getLegalMoves(state, seat);
        const mine = legal.filter((m): m is Move => m.t === "terraformAndBuild" && m.outpost === true);
        expect(mine.map((m) => (m.t === "terraformAndBuild" ? m.hex : ""))).toContain(row[1]);
        // 正常建工坊那条照旧有（选哪一条由玩家挑，不是非得建在别人那一格）
        expect(legal.some((m) => m.t === "terraformAndBuild" && m.hex === row[3] && m.build === true && m.outpost !== true)).toBe(true);
    });

    it("建了就是这一格的第二座：不付铲子、地形不变、付 1 工具 2 金币、规划板少 1 座", () => {
        const { state, seat, other, row } = board();
        const before = state.players[seat];
        const terrain = state.hexes[row[1]].terrain;
        expect(validateMove(state, seat, outpost(row[1]))).toBeNull();
        const after = applyMove(state, seat, outpost(row[1])).state;
        expect(after.hexes[row[1]].structure).toMatchObject({ owner: other, type: "guild" });
        expect(after.hexes[row[1]].second).toMatchObject({ owner: seat, type: "workshop", outpost: true, city: null, neutral: false, annex: false });
        expect(after.hexes[row[1]].terrain).toBe(terrain);
        expect(after.players[seat].buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
        expect(after.players[seat].tools).toBe(before.tools - 1);
        expect(after.players[seat].coins).toBe(before.coins - 2);
        // 算一次建造、占掉这次主行动
        expect(after.turn?.mainActionDone).toBe(true);
        // 不进城市，也不排"选城市奖励片"的决策
        expect(after.cities.every((c) => !c.hexes.includes(row[1]))).toBe(true);
        expect(after.pending.some((d) => d.kind === "cityTile")).toBe(false);
        expect(invariantErrors(after)).toEqual([]);
    });

    it("是「选择建在这里」，不是额外再建一个：建完只多出这一座建筑，也不会再弹决策", () => {
        const { state, seat, row } = board();
        const before = buildings(state, seat);
        const done = applyMove(state, seat, outpost(row[1]));
        const after = done.state;
        expect(buildings(after, seat)).toBe(before + 1);
        expect(after.pending).toEqual([]);
        expect(done.events.filter((e) => e.type === "built")).toHaveLength(1);
        // 正常建工坊那条也一样只多一座
        const normal = applyMove(state, seat, { t: "terraformAndBuild", hex: row[3], spades: 0, build: true }).state;
        expect(buildings(normal, seat)).toBe(before + 1);
    });

    it("排除：一格已经两座、自己摆的白色建筑、不相邻的别人建筑；别人摆的白色建筑可以", () => {
        const base = board();
        const { seat, other, row } = base;
        const geo = geometryOf(base.state);
        // 先把整张图上别人的开局建筑都清掉，只留 row[0]（我的工坊）和 row[1]（别人的行会）：这样这一片空地够多
        let state: GameState = {
            ...base.state,
            hexes: Object.fromEntries(Object.entries(base.state.hexes).map(([id, h]) => [id, { ...h, structure: null, second: undefined }])),
        };
        state = withStructure(state, row[0], seat, "workshop");
        state = withStructure(state, row[1], other, "guild");
        // 这块地方四周多半是河（row = F8、F9、E9、E8）：在 E10、E11 再放两座我的工坊，腾出几格空地当例子
        const anchor = ["E10", "E11"];
        for (const hex of anchor) state = withStructure(state, hex, seat, "workshop");
        const free = (st: GameState, hex: HexId) => st.hexes[hex] !== undefined && st.hexes[hex].structure === null
            && st.hexes[hex].second === undefined && !isRiverHex(st, hex);
        // 挨着我这几座建筑的空地（都在可达范围内，只因格子的情况被排除）
        const near = [...new Set([row[0], row[2], row[3], ...anchor].flatMap((hex) => neighbors(geo, hex)))].sort()
            .filter((hex) => !row.includes(hex) && !anchor.includes(hex) && free(state, hex));
        expect(near.length).toBeGreaterThanOrEqual(3);
        const [stacked, ownWhite, othersWhite] = near;
        // 一格已经两座：主建筑是别人的，第二座也是别人的
        state = withStructure(state, stacked, other, "guild");
        state = { ...state, hexes: { ...state.hexes, [stacked]: { ...state.hexes[stacked], second: { owner: other, type: "guild", neutral: false, annex: false, city: null } } } };
        // 自己摆的白色建筑：不算"其他玩家的建筑"
        state = withStructure(state, ownWhite, seat, "guild", { neutral: true });
        // 别人摆的白色建筑：算，可以放（这是这一条要验的重点）
        state = withStructure(state, othersWhite, other, "guild", { neutral: true });
        // 别人的建筑离我很远
        const far = Object.keys(state.hexes).sort().find((hex) => free(state, hex) && !row.includes(hex)
            && !near.includes(hex) && !neighbors(geo, row[0]).includes(hex));
        if (far !== undefined) state = withStructure(state, far, other, "guild");
        state = refill(state);
        state = turnOf(state, seat);

        const listed = getLegalMoves(state, seat)
            .filter((m): m is Move => m.t === "terraformAndBuild" && m.outpost === true)
            .map((m) => (m.t === "terraformAndBuild" ? m.hex : ""));
        const has = (hex: HexId | undefined) => hex !== undefined && listed.includes(hex);
        expect(has(row[1])).toBe(true);
        expect(has(othersWhite)).toBe(true);
        expect(has(stacked)).toBe(false);
        expect(has(ownWhite)).toBe(false);
        expect(has(far)).toBe(false);
        // 河流格永远不是候选
        const rivers = Object.keys(state.hexes).filter((hex) => isRiverHex(state, hex));
        for (const hex of rivers) expect(has(hex)).toBe(false);
        // 真在别人那座白色建筑上建一座：付钱、算第二座、不进城市
        expect(validateMove(state, seat, outpost(othersWhite))).toBeNull();
        const done = applyMove(state, seat, outpost(othersWhite)).state;
        expect(done.hexes[othersWhite].structure).toMatchObject({ owner: other, neutral: true, type: "guild" });
        expect(done.hexes[othersWhite].second).toMatchObject({ owner: seat, type: "workshop", outpost: true, city: null });
        expect(invariantErrors(done)).toEqual([]);
    });

    it("别的派系没有这一项能力：同一条指令引擎不认", () => {
        const { state, seat, row } = board();
        const other = state.players.find((p) => p.seat !== seat)!.seat;
        // 换个座位（不是探险家）来建：引擎按"谁的派系模块"判断，这里的座位没这项能力
        const theirs = turnOf(withPlayer(state, other, { coins: 40, tools: 20 }), other);
        expect(validateMove(theirs, other, outpost(row[1]))).toBe("bad-move");
    });

    it("没地方能放（别人那一格都已经两座）也照常能正常建工坊", () => {
        const base = board();
        const { seat, other, row } = base;
        let state = withStructure(base.state, row[1], other, "guild");
        state = { ...state, hexes: { ...state.hexes, [row[1]]: { ...state.hexes[row[1]], second: { owner: other, type: "guild", neutral: false, annex: false, city: null } } } };
        state = refill(state);
        state = turnOf(state, seat);
        expect(getLegalMoves(state, seat).some((m) => m.t === "terraformAndBuild" && m.outpost === true)).toBe(false);
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: row[3], spades: 0, build: true })).toBeNull();
    });
});

describe("探险家：外派工坊之后", () => {
    it("外派工坊不能升级；这一格上别人那座行会照常能升级", () => {
        const { state, seat, other, row } = board();
        const after = applyMove(state, seat, outpost(row[1])).state;
        // 我这一座升不了（主座不是我，升级要求主座是自己的）
        expect(validateMove(turnOf(after, seat), seat, { t: "upgrade", hex: row[1], to: "guild" })).not.toBeNull();
        // 别人升级他那一格的主建筑：照常能升
        let theirs = refill(after);
        theirs = turnOf(withPlayer(theirs, other, { coins: 40, tools: 20 }), other);
        expect(theirs.players[other].buildingsLeft.school).toBeGreaterThan(0);
        expect(validateMove(theirs, other, { t: "upgrade", hex: row[1], to: "school" })).toBeNull();
        const done = applyMove(theirs, other, { t: "upgrade", hex: row[1], to: "school" }).state;
        expect(done.hexes[row[1]].structure).toMatchObject({ owner: other, type: "school" });
        expect(done.hexes[row[1]].second).toMatchObject({ owner: seat, type: "workshop", outpost: true });
        expect(invariantErrors(done)).toEqual([]);
    });

    it("外派工坊顶到主座后不能从它接力再建外派工坊；对手的桥也不算自己的外派相邻", () => {
        const base = board();
        const { seat, other, row } = base;
        // 把 row[0] 换成外派工坊顶上主座：它不算可达起点，也不能接力在相邻的 row[1] 建外派工坊
        let onlyOutpost: GameState = {
            ...base.state,
            hexes: {
                ...base.state.hexes,
                [row[0]]: {
                    ...base.state.hexes[row[0]],
                    structure: { owner: seat, type: "workshop", neutral: false, annex: false, city: null, outpost: true },
                },
            },
        };
        onlyOutpost = turnOf(onlyOutpost, seat);
        expect(validateMove(onlyOutpost, seat, outpost(row[1]))).toBe("bad-move");
        // 对手在 row[0] 与不相邻格 far 之间架桥：对手的桥不算自己的外派相邻
        const geo = geometryOf(base.state);
        const near0 = new Set([row[0], ...neighbors(geo, row[0])]);
        const far = Object.keys(base.state.hexes).find((h) => !near0.has(h) && base.state.hexes[h].structure === null)!;
        let withFoeBridge = withStructure(base.state, far, other, "guild");
        withFoeBridge = { ...withFoeBridge, bridges: [...withFoeBridge.bridges, { owner: other, a: row[0], b: far }] };
        withFoeBridge = turnOf(withFoeBridge, seat);
        expect(validateMove(withFoeBridge, seat, outpost(far))).toBe("bad-move");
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
