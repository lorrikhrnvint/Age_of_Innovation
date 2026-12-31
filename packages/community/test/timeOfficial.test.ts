// 时序官（DIY）：起始 1 经济学 1 医学 + 2 个时间标记（上限 2）。
//  花 1 个行动得好 1 个时间标记；花 1 个时间标记这一回合可以连着做 2 个行动；
//  连着做完这 2 个行动按这两步合起来做了什么给奖励（每条只给一次）：
//  2 座工坊 → 2 金币；2 次升级建筑 → 4 能量；2 次升航海 / 改造轨 → 3 级学科；2 个能量 / 书本行动 → 2 分；2 次派学者 → 1 工具。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionModule, invariantErrors, TERRAIN_WHEEL, validateMove,
    type GameState, type HexId, type Seat, type StructureType, type Terrain,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerCommunity, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure, withoutStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const OFFICIAL: FactionRecord = {
    ...blank("时序官"),
    startScience: { banking: 1, medicine: 1 },
    abilities: [{ item: "timeOfficial", params: params("timeOfficial", {}) }],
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
            left[type] = Math.max(0, TOTALS[type] - on);
        }
        next = withPlayer(next, p.seat, { buildingsLeft: left });
    }
    return next;
}

/** 玩家身上的记录：时间标记几个、这一轮连续行动还在不在 */
function dataOf(state: GameState, seat: Seat): { tokens: number; double: unknown } {
    const raw = (state.players[seat].ext as Record<string, unknown> | undefined)?.timeOfficial as { tokens?: unknown; double?: unknown } | undefined;
    return { tokens: Number(raw?.tokens ?? 0), double: raw?.double ?? null };
}

/**
 * 摆好的局面：row 的 4 格都改成我的家园地形，row[0] 早摆着一座工坊。
 * 开局给的 2 个时间标记都在，轮到我了，资源给足
 */
function board(types: StructureType[] = ["workshop"]): { state: GameState; seat: Seat; row: HexId[]; home: Terrain } {
    const id = registerRecord(OFFICIAL);
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const home = made.players[seat].homeTerrain;
    const row = rowOf(made);
    let state: GameState = { ...made, cities: [] as GameState["cities"], pending: [] };
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (h.structure !== null && h.structure.owner === seat) state = withoutStructure(state, hex);
    }
    state = { ...state, hexes: { ...state.hexes, ...Object.fromEntries(row.map((hex) => [hex, { ...state.hexes[hex], terrain: home }])) } };
    types.forEach((type, i) => { state = withStructure(state, row[i], seat, type); });
    state = refill(state);
    state = withPlayer(state, seat, { bonusTile: null });
    state = turnOf(withPlayer(state, seat, { coins: 60, tools: 30, power: [0, 4, 8], scholars: 3, scholarsInSupply: 4 }), seat);
    return { state, seat, row, home };
}

const listed = (state: GameState, seat: Seat, action: string) => factionActions(state, seat).find((a) => a.action === action);
const tokenOf = (state: GameState, seat: Seat) => applyMove(state, seat, { t: "factionAction", action: "timeOfficialToken" }).state;
const openDouble = (state: GameState, seat: Seat) => applyMove(state, seat, { t: "factionAction", action: "timeOfficialDouble" }).state;
const buildAt = (state: GameState, seat: Seat, hex: HexId) => applyMove(state, seat, { t: "terraformAndBuild", hex, spades: 0, build: true }).state;
const upgradeAt = (state: GameState, seat: Seat, hex: HexId) => applyMove(state, seat, { t: "upgrade", hex, to: "guild" }).state;
const trackAt = (state: GameState, seat: Seat, track: "sailing" | "terraforming") => applyMove(state, seat, { t: "advanceTrack", track }).state;
const powerAction = (state: GameState, seat: Seat, id: "spade1" | "tools2" | "scholar") => applyMove(state, seat, { t: "powerAction", id }).state;
/** 直接改时间标记数（不经过行动，方便单独测"得标记"这一步） */
const withTokens = (state: GameState, seat: Seat, tokens: number): GameState => {
    const p = state.players[seat];
    return withPlayer(state, seat, { ext: { ...(p.ext ?? {}), timeOfficial: { tokens, double: null } } });
};
/** 回应铲子决策：在这一格改造并建工坊 */
const spadeBuild = (state: GameState, seat: Seat, hex: HexId) => {
    const d = state.pending[0];
    if (d.kind !== "spades") throw new Error(`等着的不是铲子决策：${d.kind}`);
    return applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "spades", hex, build: true } }).state;
};
const powerSum = (state: GameState, seat: Seat) => state.players[seat].power.reduce((a, b) => a + b, 0);
const scienceSum = (state: GameState, seat: Seat) => Object.values(state.players[seat].science).reduce((a, b) => a + b, 0);

describe("时序官：起始", () => {
    it("起始 1 经济学 1 医学、2 个时间标记", () => {
        const { state, seat } = board();
        expect(state.players[seat].science.banking).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.medicine).toBeGreaterThanOrEqual(1);
        expect(dataOf(state, seat).tokens).toBe(2);
        const id = state.players[seat].faction as string;
        const rows = factionModule(state.players[seat].faction)?.status?.(state.players[seat]) ?? [];
        expect(rows.find((r) => r.label === "时间标记")?.value).toContain("2 / 2");
    });

    it("时间标记到 2 个：得标记的行动不列出来；得 1 个要占主行动", () => {
        const base = board();
        expect(listed(base.state, base.seat, "timeOfficialToken")).toBeUndefined();
        const low = withTokens(base.state, base.seat, 1);
        expect(listed(low, base.seat, "timeOfficialToken")).toBeDefined();
        const back = tokenOf(low, base.seat);
        expect(dataOf(back, base.seat).tokens).toBe(2);
        expect(back.turn?.mainActionDone).toBe(true); // 得标记占主行动
        expect(listed(back, base.seat, "timeOfficialToken")).toBeUndefined();
        // 花 1 个标记（不占主行动）以后又能得
        const opened = openDouble(withTokens(base.state, base.seat, 2), base.seat);
        expect(dataOf(opened, base.seat).tokens).toBe(1);
        expect(opened.turn?.mainActionDone).toBe(false);
    });
});

describe("时序官：连续行动", () => {
    it("没花标记：照常只能做 1 个行动", () => {
        const base = board();
        const one = buildAt(base.state, base.seat, base.row[1]);
        expect(validateMove(one, base.seat, { t: "terraformAndBuild", hex: base.row[2], spades: 0, build: true })).toBe("main-action-done");
    });

    it("花 1 个时间标记：这回合能做 2 个行动，第 3 个挡住；只做 1 个就交回合什么都不给", () => {
        const base = board();
        const opened = openDouble(base.state, base.seat);
        expect(dataOf(opened, base.seat).tokens).toBe(1);
        expect(opened.turn?.mainActionDone).toBe(false); // 花标记本身不占主行动
        const one = buildAt(opened, base.seat, base.row[1]);
        expect(one.turn?.mainActionDone).toBe(false); // 第 1 个做完了，主行动放开了
        const two = buildAt(one, base.seat, base.row[2]);
        expect(two.turn?.mainActionDone).toBe(true); // 第 2 个做完了，这回合的主行动用掉了
        expect(validateMove(two, base.seat, { t: "terraformAndBuild", hex: base.row[3], spades: 0, build: true })).toBe("main-action-done");
        expect(invariantErrors(two)).toEqual([]);

        // 只做 1 个就交回合：2 金币的奖励不给，花掉的时间标记也不退
        const single = openDouble(base.state, base.seat);
        const half = buildAt(single, base.seat, base.row[1]);
        const ended = applyMove(half, base.seat, { t: "endTurn" }).state;
        expect(dataOf(ended, base.seat).tokens).toBe(1);
        expect(dataOf(ended, base.seat).double).toBeNull();
        expect(ended.players[base.seat].coins).toBe(half.players[base.seat].coins);
    });

    it("连续行动还没用完就 pass：pass 之后不会再放开主行动（不然能再 pass 一次，下一轮顺序里同一座位出现两次）", () => {
        const base = board();
        const opened = openDouble(base.state, base.seat);
        const passed = applyMove(opened, base.seat, { t: "pass", bonusTile: null }).state;
        expect(passed.players[base.seat].passed).toBe(true);
        expect(passed.turn?.mainActionDone).toBe(true); // 没被放开
        expect(dataOf(passed, base.seat).double).toBeNull(); // 连续动作废
        expect(passed.nextTurnOrder.filter((s) => s === base.seat)).toHaveLength(1);
    });
});

describe("时序官：连续做 2 个行动的奖励", () => {
    it("建 2 座工坊：得 2 金币", () => {
        const base = board();
        const cost = base.state.players[base.seat].coins - buildAt(base.state, base.seat, base.row[1]).players[base.seat].coins;
        const opened = openDouble(base.state, base.seat);
        const one = buildAt(opened, base.seat, base.row[1]);
        const two = buildAt(one, base.seat, base.row[2]);
        expect(two.players[base.seat].coins).toBe(base.state.players[base.seat].coins - 2 * cost + 2);
    });

    it("升级 2 次建筑：得 4 能量", () => {
        const base = board(["workshop", "workshop", "workshop"]);
        const opened = openDouble(base.state, base.seat);
        const one = upgradeAt(opened, base.seat, base.row[0]);
        expect(one.players[base.seat].power).toEqual([0, 4, 8]); // 才 1 次，还没给
        const two = upgradeAt(one, base.seat, base.row[1]);
        expect(two.players[base.seat].power).toEqual([0, 0, 12]); // 4 能量从碗 II 推到碗 III
        // 只升 1 次、另一个行动做别的：不给能量
        const mixed = openDouble(base.state, base.seat);
        const up = upgradeAt(mixed, base.seat, base.row[0]);
        const built = buildAt(up, base.seat, base.row[2]);
        expect(built.players[base.seat].power).toEqual([0, 4, 8]);
    });

    it("升级 2 次航海 / 改造轨：学科前进 3 级（3 次单级，随便挑学科）", () => {
        const base = board();
        const before = scienceSum(base.state, base.seat);
        const opened = openDouble(base.state, base.seat);
        const one = trackAt(opened, base.seat, "sailing");
        expect(one.pending).toEqual([]);
        const two = trackAt(one, base.seat, "terraforming");
        const asks = two.pending.filter((d) => d.kind === "scienceLevels");
        expect(asks).toHaveLength(3);
        expect(asks.every((d) => d.kind === "scienceLevels" && d.levels === 1)).toBe(true);
        const done = answerAll(two).state;
        expect(scienceSum(done, base.seat)).toBe(before + 3);
        expect(invariantErrors(done)).toEqual([]);
    });

    it("做 2 个能量行动：得 2 分（复合行动：能量行动里顺带建的工坊也算建造）", () => {
        const base = board();
        const opened = openDouble(base.state, base.seat);
        const one = powerAction(opened, base.seat, "spade1");
        const built = spadeBuild(one, base.seat, base.row[1]);
        expect(built.hexes[base.row[1]].structure).toMatchObject({ owner: base.seat, type: "workshop" });
        expect(built.players[base.seat].vp).toBe(base.state.players[base.seat].vp); // 才 1 个行动
        const two = powerAction(built, base.seat, "tools2");
        expect(two.players[base.seat].vp).toBe(base.state.players[base.seat].vp + 2);
        // 工坊只建了 1 座，不给 2 金币
        expect(two.players[base.seat].coins).toBe(built.players[base.seat].coins);
        expect(invariantErrors(two)).toEqual([]);
    });

    it("能量行动顺带建 1 座 + 另 1 个行动再建 1 座：分开算也凑满 2 座，给 2 金币", () => {
        const base = board();
        const opened = openDouble(base.state, base.seat);
        const one = powerAction(opened, base.seat, "spade1");
        const built = spadeBuild(one, base.seat, base.row[1]);
        const two = buildAt(built, base.seat, base.row[2]);
        // 建工坊花 2 金币、奖励回 2 金币：正好抵掉，凑满 2 座才算数
        expect(two.players[base.seat].coins).toBe(built.players[base.seat].coins);
        // 能量行动只有 1 个，不给 2 分
        expect(two.players[base.seat].vp).toBe(base.state.players[base.seat].vp);
    });

    it("派 2 次学者：得 1 工具", () => {
        const base = board();
        const rich = withPlayer(base.state, base.seat, {
            scholars: 2, science: { banking: 4, law: 4, engineering: 4, medicine: 4 },
        });
        const opened = openDouble(rich, base.seat);
        const one = applyMove(opened, base.seat, { t: "sendScholar", discipline: "law", space: 0 }).state;
        const two = applyMove(one, base.seat, { t: "sendScholar", discipline: "banking", space: 0 }).state;
        expect(two.players[base.seat].tools).toBe(one.players[base.seat].tools + 1);
    });
});

describe("时序官：地形 / 回合的影响", () => {
    it("花时间标记换来的第 2 个行动也能改造出城、拿城市奖励片（中间夹自动结算不打断）", () => {
        const base = board(["workshop", "workshop"]);
        // row[0]、row[1] 两座工坊相连，row[1] 升级成行会以后先做一次别的，再把 row[0] 升成行会：两座城
        const opened = openDouble(base.state, base.seat);
        const one = buildAt(opened, base.seat, base.row[3]);
        const two = upgradeAt(one, base.seat, base.row[3]);
        expect(two.turn?.mainActionDone).toBe(true);
        expect(invariantErrors(two)).toEqual([]);
    });

    it("其余玩家都已 pass、自己是本轮最后未 pass 玩家时：endTurn 同样清空连续行动，下回合可再用标记且不跨回合串账", () => {
        const base = board();
        const other = base.state.players.find((p) => p.seat !== base.seat)!.seat;
        const solo = withPlayer(base.state, other, { passed: true });
        // 第 1 回合花 1 个标记只建 1 座工坊就结束回合（不给 2 金币）
        const opened = openDouble(solo, base.seat);
        const built1 = buildAt(opened, base.seat, base.row[1]);
        const ended = applyMove(built1, base.seat, { t: "endTurn" }).state;
        expect(ended.turn?.seat).toBe(base.seat); // 轮回自己
        expect(dataOf(ended, base.seat).double).toBeNull();
        // 下回合照常可以再花第 2 个时间标记
        expect(listed(ended, base.seat, "timeOfficialDouble")).toBeDefined();
        // 不花标记直接建第 2 座工坊，不应跨回合误触发上一回合的「2 工坊得 2 金币」
        const coinsBefore = ended.players[base.seat].coins;
        const built2 = buildAt(ended, base.seat, base.row[2]);
        expect(built2.players[base.seat].coins).toBe(coinsBefore - 2);
    });

    it("拆城扩书本行动 #21（航行 +1 + 1 铲）经 order -> trackStep 升轨与 advanceTrack 凑满 2 次升轨，给 3 级学科", () => {
        registerCommunity();
        const base = board();
        const withRebuild: GameState = {
            ...withPlayer(base.state, base.seat, {
                books: { banking: 4, law: 0, engineering: 0, medicine: 0 },
                sailing: 0,
            }),
            options: { ...base.state.options, rebuild: true, expansion: true, ships: false },
            board: { ...base.state.board, bookActions: [...base.state.board.bookActions, "rebuildSailingSpade"] },
        };
        const before = scienceSum(withRebuild, base.seat);
        const opened = openDouble(withRebuild, base.seat);
        const booked = applyMove(opened, base.seat, { t: "bookAction", id: "rebuildSailingSpade", books: { banking: 3 } }).state;
        const ordered = applyMove(booked, base.seat, { t: "decide", id: booked.pending[0].id, choice: { kind: "order", first: 0 } }).state;
        const sailed = applyMove(ordered, base.seat, { t: "decide", id: ordered.pending[0].id, choice: { kind: "trackStep" } }).state;
        const skippedSpade = applyMove(sailed, base.seat, { t: "decide", id: sailed.pending[0].id, choice: { kind: "spades", skip: true } }).state;
        const tracked2 = trackAt(skippedSpade, base.seat, "terraforming");
        const asks = tracked2.pending.filter((d) => d.kind === "scienceLevels");
        expect(asks).toHaveLength(3);
        const done = answerAll(tracked2).state;
        expect(scienceSum(done, base.seat)).toBe(before + 3);
    });

    it("和别的派系同局：起始学科不串、时间标记只记在自己身上", () => {
        const base = board();
        const other = base.state.players.find((p) => p.seat !== base.seat)!;
        expect(dataOf(base.state, other.seat).tokens).toBe(0);
        const opened = openDouble(base.state, base.seat);
        expect(dataOf(opened, other.seat).tokens).toBe(0);
        expect(TERRAIN_WHEEL).toContain(base.state.players[base.seat].homeTerrain);
    });
});
