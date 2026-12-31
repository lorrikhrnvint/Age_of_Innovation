// M7-1：引擎的口子（extension.ts）。用测试专用的假派系把每个口子都走一遍：
// 登记、进随机池、开局摆放单、专属行动、专属决策、每步之后、每轮开始、11 个能改的数。
// 最后让假派系打几整局随机对局。真正的民间派系在 packages/community 里，这里不引用。
import { afterEach, beforeEach, describe, it, expect } from "vitest";
import {
    DISCIPLINES, FACTION_IDS, POWER_ACTION_COST,
    advance, advanceScience, applyMove, applyPickSet, bonusTilesOf, bridgesFor, canPlaceSetupWorkshop, clearFactions, createGame, factionActions, factionDef, factionModule,
    gainResources, geometryOf, getLegalMoves, incomeOf, initialWorkshopOrder, innovationCost, invariantErrors, leechAmounts, neighbors,
    pickRandomMove, powerActionCost, reachRange, reachSet, registerFaction, registeredFactions, sailingValue, setupPlacementOrder, trackCost,
    updateCities, upgradeCost, validateMove, virtualCityView,
    type BuildingType, type Decision, type Discipline, type FactionDef, type FactionId, type FactionModule, type GameEvent,
    type GameState, type HexId, type Json, type Move, type PlayerState, type Seat, type SetupMode,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, settleDocks, turnOf, withPlayer, withStructure } from "./fixtures.ts";

// ---------- 小工具 ----------

const def = (id: FactionId, extra: Partial<FactionDef> = {}): FactionDef =>
    ({ id, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, ...extra });
const mod = (id: FactionId, extra: Partial<FactionModule> = {}, defExtra: Partial<FactionDef> = {}): FactionModule =>
    ({ def: def(id, defExtra), text: { name: id, lines: [] }, ...extra });

/** 改 seat 的 ext 里的一项 */
function withExt(state: GameState, seat: Seat, key: string, value: Json): GameState {
    return withPlayer(state, seat, { ext: { ...state.players[seat].ext, [key]: value } });
}
const extOf = (state: GameState, seat: Seat, key: string): Json | undefined => state.players[seat].ext?.[key];

/** 这位玩家家园地形的第一块空地 */
function firstFreeHome(state: GameState, seat: Seat): HexId {
    const home = state.players[seat].homeTerrain;
    return Object.keys(state.hexes).find((id) => state.hexes[id].terrain === home && state.hexes[id].structure === null)!;
}

/** 开一局 3 人游戏：三人依次是平原、沼泽、森林，派系是 factions。选完组合以后停下，还没放初始建筑 */
function picked(factions: FactionId[]): GameState {
    const base = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m71");
    const plannings = ["plains", "swamp", "forest"] as const;
    const sets = base.board.setupSets.map((s, i) => (i < 3 ? { ...s, planning: plannings[i], faction: factions[i] } : s));
    let state: GameState = { ...base, board: { ...base.board, setupSets: sets } };
    for (const id of [0, 1, 2]) state = applyPickSet(state, state.pending[0].seat, id);
    // 船扩：选完组合先各挑一块船厂技能板块（这里一律挑第 1 个），挑完才轮到摆建筑
    while (state.pending[0]?.kind === "shipSkill") {
        const d = state.pending[0];
        state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
    }
    return state;
}

/** 开局摆放的下一步：放在第一块空地上 */
function placeNext(state: GameState): { state: GameState; events: GameEvent[]; decision: Decision } {
    const d = state.pending[0];
    // 船扩：先各挑一块船厂技能板块（测试里一律挑第一个），再往下放建筑
    if (d.kind === "shipSkill") return { ...applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }), decision: d };
    const choice = d.kind === "initialWorkshop"
        ? { kind: "initialWorkshop" as const, hex: firstFreeHome(state, d.seat), ...(canPlaceSetupWorkshop(state, d.seat) ? {} : { tower: true }) }
        : { kind: "placeBuilding" as const, hex: firstFreeHome(state, d.seat) };
    return { ...applyMove(state, d.seat, { t: "decide", id: d.id, choice }), decision: d };
}

/** 一直放到开局设置结束；返回每一步是谁放的、放了什么 */
function placeAll(start: GameState): { state: GameState; placed: { seat: Seat; structure: string; id: string }[] } {
    let state = start;
    const placed: { seat: Seat; structure: string; id: string }[] = [];
    while (state.phase === "setup") {
        const step = placeNext(state);
        for (const e of step.events) if (e.type === "built") placed.push({ seat: e.seat, structure: e.structure, id: step.decision.id });
        state = step.state;
    }
    // 船扩：放完建筑以后还要各自挑一座临河建筑压码头（测试里都挑第一个），挑完才进第 1 轮
    return { state: advance(settleDocks(state)), placed };
}

const seatWith = (state: GameState, faction: FactionId): Seat => state.players.findIndex((p) => p.faction === faction);
/** seat 在地图上的建筑：种类 → 几座 */
function onMap(state: GameState, seat: Seat): Partial<Record<string, number>> {
    const count: Partial<Record<string, number>> = {};
    for (const h of Object.values(state.hexes)) if (h.structure?.owner === seat) count[h.structure.type] = (count[h.structure.type] ?? 0) + 1;
    return count;
}

/** 行动阶段、轮到平原的那位、他的派系换成 faction，资源给够 */
const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1
const swamp = seatOf(base, "swamp"); // 工坊在 C7（挨着 C6）、A10
const as = (faction: FactionId, overrides: Partial<PlayerState> = {}): GameState =>
    withPlayer(turnOf(base, plains), plains, { faction, coins: 30, tools: 20, scholars: 3, power: [0, 0, 12], ...overrides });

/** start 旁边连成一片的 n 块空的陆地格（都没有建筑） */
function freeCluster(state: GameState, start: HexId, n: number): HexId[] {
    const geo = geometryOf(state);
    const found: HexId[] = [];
    const queue = [start];
    const seen = new Set(queue);
    while (queue.length > 0 && found.length < n) {
        for (const next of neighbors(geo, queue.shift()!)) {
            if (seen.has(next) || state.hexes[next] === undefined || state.hexes[next].structure !== null) continue;
            seen.add(next);
            found.push(next);
            queue.push(next);
            if (found.length === n) break;
        }
    }
    expect(found).toHaveLength(n);
    return found;
}

/** 把 seat 在 C6 的工坊和旁边的几块空地，换成 types 这几种建筑（第一种放在 C6） */
function cluster(state: GameState, seat: Seat, types: BuildingType[]): GameState {
    const hexes = ["C6", ...freeCluster(state, "C6", types.length - 1)];
    return types.reduce((s, type, i) => withStructure(s, hexes[i], seat, type), state);
}
const cityCount = (state: GameState, seat: Seat): number => updateCities(state, seat).state.cities.filter((c) => c.owner === seat).length;

beforeEach(() => clearFactions());
afterEach(() => clearFactions());

// ---------- 登记 ----------

describe("登记派系", () => {
    it("编号只能以 c- 或 u- 开头，官方派系不能换掉；def.id 要和登记的编号一样；main 最多 2 件", () => {
        expect(() => registerFaction("goblins", mod("goblins"))).toThrow();
        expect(() => registerFaction("c-Bad_Id", mod("c-Bad_Id"))).toThrow();
        expect(() => registerFaction("c-", mod("c-"))).toThrow();
        expect(() => registerFaction("c-a", mod("c-b"))).toThrow();
        expect(() => registerFaction("c-a", mod("c-a", { setup: { main: ["workshop", "workshop", "workshop"] } }))).toThrow();
        registerFaction("c-a", mod("c-a"));
        registerFaction("u-b", mod("u-b"));
        expect(registeredFactions()).toEqual(["c-a", "u-b"]);
    });
    it("factionDef：登记过的用模块的 def（开关不影响它）；官方的和以前一样；没登记的编号报错", () => {
        const a = mod("c-a", {}, { income: { power: 4 } });
        registerFaction("c-a", a);
        expect(factionDef("c-a")).toBe(a.def);
        expect(factionDef("c-a", { enhanced: true, diyBalance: true, diyTiles: true })).toBe(a.def);
        expect(factionDef("goblins", { diyBalance: true }).perSpade).toEqual({ coins: 2, power: 1 });
        expect(() => factionDef("c-none")).toThrow();
        expect(factionModule("goblins")).toBeUndefined();
    });
    it("清空以后查不到", () => {
        registerFaction("c-a", mod("c-a"));
        clearFactions();
        expect(factionModule("c-a")).toBeUndefined();
        expect(registeredFactions()).toEqual([]);
    });
});

// ---------- 随机池 ----------

describe("开局：登记的派系进随机池", () => {
    const all: SetupMode = { kind: "draft", order: "snake", all: true };
    const options = (setupMode: SetupMode, communityFactions?: FactionId[]) =>
        ({ playerCount: 3, mapId: "aoi-base", setupMode, ...(communityFactions === undefined ? {} : { communityFactions }) });

    it("全摆轮抽：勾了的接在官方派系后面", () => {
        registerFaction("c-a", mod("c-a"));
        registerFaction("c-b", mod("c-b"));
        expect(createGame(options(all, ["c-b", "c-a", "c-b"]), "x").board.draft!.faction).toEqual([...FACTION_IDS, "c-b", "c-a"]);
    });
    it("固定组合：能被抽到；没勾的不会出现", () => {
        registerFaction("c-a", mod("c-a"));
        registerFaction("c-b", mod("c-b"));
        const seen = new Set<FactionId>();
        for (let i = 0; i < 40; i++) {
            for (const s of createGame(options({ kind: "sets" }, ["c-a"]), `pool-${i}`).board.setupSets) seen.add(s.faction);
        }
        expect(seen.has("c-a")).toBe(true);
        expect(seen.has("c-b")).toBe(false);
    });
    it("勾了没登记的编号、官方的编号：开不了局", () => {
        expect(() => createGame(options(all, ["c-none"]), "x")).toThrow();
        expect(() => createGame(options(all, ["goblins"]), "x")).toThrow();
    });
    it("登记了但这局没勾：开出来的局和没登记时一模一样", () => {
        for (const mode of [all, { kind: "sets" } as SetupMode, { kind: "draft", order: "snake" } as SetupMode]) {
            const before = createGame(options(mode), "same");
            registerFaction("c-a", mod("c-a", { setup: { main: [] } }));
            expect(createGame(options(mode), "same")).toEqual(before);
            expect(createGame(options(mode, []), "same")).toEqual({ ...before, options: { ...before.options, communityFactions: [] } });
            clearFactions();
        }
    });
});

// ---------- 开局摆放单 ----------

describe("开局摆放单", () => {
    it("官方派系：顺序和以前一样（每人两座工坊，蛇形）", () => {
        registerFaction("c-a", mod("c-a"));
        const s = picked(["goblins", "felines", "navigators"]);
        expect(initialWorkshopOrder(s)).toEqual([...s.turnOrder, ...[...s.turnOrder].reverse()]);
    });
    it("不写摆放单的登记派系：和官方派系一样放两座工坊", () => {
        registerFaction("c-a", mod("c-a"));
        const s = picked(["c-a", "felines", "navigators"]);
        expect(initialWorkshopOrder(s)).toEqual([...s.turnOrder, ...[...s.turnOrder].reverse()]);
        const done = placeAll(s);
        expect(onMap(done.state, seatWith(s, "c-a"))).toEqual({ workshop: 2 });
        expect(done.state.round).toBe(1);
    });
    it("main 是空的、late 是宫殿（熔岩族那样）：不放工坊，等所有人放完再放宫殿，不能放弃", () => {
        registerFaction("c-late", mod("c-late", { setup: { main: [], late: ["palace"] } }));
        let s = picked(["c-late", "felines", "navigators"]);
        const late = seatWith(s, "c-late");
        expect(initialWorkshopOrder(s)).not.toContain(late);
        expect(initialWorkshopOrder(s)).toHaveLength(4);
        for (let i = 0; i < 4; i++) s = placeNext(s).state;
        expect(s.phase).toBe("setup");
        expect(s.pending).toEqual([{ id: `setup-late-${late}-0`, seat: late, kind: "placeBuilding", structure: "palace" }]);
        expect(validateMove(s, late, { t: "decide", id: s.pending[0].id, choice: { kind: "placeBuilding", skip: true } })).toBe("invalid-choice");
        const step = placeNext(s);
        expect(step.events).toContainEqual({ type: "built", seat: late, hex: firstFreeHome(s, late), structure: "palace" });
        expect(step.events.some((e) => e.type === "leech")).toBe(false); // 开局放的不算建造：不吸能
        expect(onMap(step.state, late)).toEqual({ palace: 1 });
        expect(step.state.players[late].buildingsLeft).toMatchObject({ workshop: 9, palace: 0 });
        expect(step.state.round).toBe(1); // 开局设置结束，进了第 1 轮
        expect(step.state.phase).not.toBe("setup");
        expect(step.state.pending.some((d) => d.id.startsWith("setup-late-"))).toBe(false);
    });
    it("main 只有 1 件：只在第一圈放；late 里的工坊最后放（混沌法师、游侠那样）", () => {
        registerFaction("c-one", mod("c-one", { setup: { main: ["workshop"], late: ["workshop"] } }));
        const s = picked(["felines", "c-one", "navigators"]);
        const one = seatWith(s, "c-one");
        expect(initialWorkshopOrder(s).filter((x) => x === one)).toHaveLength(1);
        expect(initialWorkshopOrder(s).indexOf(one)).toBeLessThan(3); // 在第一圈
        const { state, placed } = placeAll(s);
        expect(placed).toHaveLength(6);
        expect(placed[5]).toEqual({ seat: one, structure: "workshop", id: `setup-late-${one}-0` });
        expect(onMap(state, one)).toEqual({ workshop: 2 });
    });
    it("main 里有别的建筑（圣禽族、蝶精灵那样）：放的是那种建筑，从规划板上拿的也是那种", () => {
        registerFaction("c-mix", mod("c-mix", { setup: { main: ["workshop", "guild"] } }));
        registerFaction("c-guilds", mod("c-guilds", { setup: { main: ["guild", "guild"], late: ["school", "workshop"] } }));
        const s = picked(["c-mix", "c-guilds", "navigators"]);
        const mix = seatWith(s, "c-mix"), guilds = seatWith(s, "c-guilds");
        const { state, placed } = placeAll(s);
        expect(placed.filter((x) => x.seat === mix).map((x) => x.structure)).toEqual(["workshop", "guild"]);
        expect(placed.filter((x) => x.seat === guilds).map((x) => x.structure)).toEqual(["guild", "guild", "school", "workshop"]);
        expect(placed.slice(6).map((x) => x.id)).toEqual([`setup-late-${guilds}-0`, `setup-late-${guilds}-1`]);
        expect(state.players[mix].buildingsLeft).toMatchObject({ workshop: 8, guild: 3 });
        expect(state.players[guilds].buildingsLeft).toMatchObject({ workshop: 8, guild: 2, school: 2 });
        expect(invariantErrors(state)).toEqual([]);
    });
    it("main 里有两种建筑（圣禽族，M7-4）：每一圈自己挑放哪种；挑过的那种第二圈不能再挑；别的派系不用挑", () => {
        registerFaction("c-mix", mod("c-mix", { setup: { main: ["workshop", "guild"] } }));
        let s = picked(["c-mix", "navigators", "goblins"]);
        const mix = seatWith(s, "c-mix"), nav = seatWith(s, "navigators");
        const placements = (state: GameState, seat: Seat) =>
            getLegalMoves(state, seat).flatMap((m) => (m.t === "decide" && m.choice.kind === "initialWorkshop" ? [m.choice.structure ?? "(不写)"] : []));
        // 第一圈：轮到 c-mix 之前别的派系只能放工坊，走法里不写 structure
        while (s.pending[0].seat !== mix) {
            expect(new Set(placements(s, s.pending[0].seat))).toEqual(new Set(["(不写)"]));
            s = placeNext(s).state;
        }
        // c-mix 能挑工坊或行会，挑行会
        expect(s.pending[0]).toMatchObject({ seat: mix, kind: "initialWorkshop" });
        expect(new Set(placements(s, mix))).toEqual(new Set(["workshop", "guild"]));
        const first = firstFreeHome(s, mix);
        expect(validateMove(s, mix, { t: "decide", id: s.pending[0].id, choice: { kind: "initialWorkshop", hex: first, structure: "school" } })).toBe("invalid-choice");
        expect(validateMove(s, mix, { t: "decide", id: s.pending[0].id, choice: { kind: "initialWorkshop", hex: first, structure: "tower" } })).toBe("invalid-choice");
        const r = applyMove(s, mix, { t: "decide", id: s.pending[0].id, choice: { kind: "initialWorkshop", hex: first, structure: "guild" } });
        expect(r.events).toContainEqual({ type: "built", seat: mix, hex: first, structure: "guild" });
        s = r.state;
        expect(s.hexes[first].structure).toMatchObject({ owner: mix, type: "guild", neutral: false });
        // 别的派系：只能放工坊，走法里不写 structure
        while (s.pending[0].seat !== mix) {
            expect(new Set(placements(s, s.pending[0].seat))).toEqual(new Set(["(不写)"]));
            s = placeNext(s).state;
        }
        // 第二圈：只剩工坊，不用挑；写了行会也不行
        expect(new Set(placements(s, mix))).toEqual(new Set(["(不写)"]));
        expect(validateMove(s, mix, { t: "decide", id: s.pending[0].id, choice: { kind: "initialWorkshop", hex: firstFreeHome(s, mix), structure: "guild" } })).toBe("invalid-choice");
        const { state } = placeAll(s);
        expect(onMap(state, mix)).toEqual({ guild: 1, workshop: 1 });
        expect(state.players[mix].buildingsLeft).toMatchObject({ workshop: 8, guild: 3 });
        expect(onMap(state, nav)).toEqual({ workshop: 2 });
        expect(invariantErrors(state)).toEqual([]);
    });
    it("奥马尔（M7-4）：放中立塔的走法写成 structure: \"tower\"；老写法 tower: true 照样能放", () => {
        let s = picked(["omar", "navigators", "goblins"]);
        const omar = seatWith(s, "omar");
        while (s.pending[0].seat !== omar) s = placeNext(s).state;
        const moves = getLegalMoves(s, omar).filter((m) => m.t === "decide" && m.choice.kind === "initialWorkshop");
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "initialWorkshop" && m.choice.structure === "tower")).toBe(true);
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "initialWorkshop" && m.choice.tower === true)).toBe(false);
        const hex = firstFreeHome(s, omar);
        const fresh = applyMove(s, omar, { t: "decide", id: s.pending[0].id, choice: { kind: "initialWorkshop", hex, structure: "tower" } });
        const legacy = applyMove(s, omar, { t: "decide", id: s.pending[0].id, choice: { kind: "initialWorkshop", hex, tower: true } });
        expect(fresh.state).toEqual(legacy.state);
        expect(fresh.state.hexes[hex].structure).toMatchObject({ owner: omar, type: "tower", neutral: true });
    });
    it("和奥马尔、僧侣同局：先官方的（塔、大学），再登记派系的 late", () => {
        registerFaction("c-late", mod("c-late", { setup: { main: [], late: ["palace"] } }));
        const s = picked(["omar", "monks", "c-late"]);
        const omar = seatWith(s, "omar"), monks = seatWith(s, "monks"), late = seatWith(s, "c-late");
        expect(setupPlacementOrder(s)).toEqual([omar, omar, omar]);
        const { state, placed } = placeAll(s);
        expect(placed.map((x) => [x.seat, x.structure])).toEqual([
            [omar, "workshop"], [omar, "workshop"], [omar, "tower"], [monks, "university"], [late, "palace"],
        ]);
        expect(state.round).toBe(1);
    });
    it("一局里没有人要放初始工坊（固定组合）：直接放后面的建筑，照常进第 1 轮", () => {
        registerFaction("c-late", mod("c-late", { setup: { main: [], late: ["palace"] } }));
        registerFaction("c-none", mod("c-none", { setup: { main: [] } })); // 什么都不放
        const s = picked(["c-late", "monks", "c-none"]);
        const late = seatWith(s, "c-late"), monks = seatWith(s, "monks"), none = seatWith(s, "c-none");
        expect(setupPlacementOrder(s)).toEqual([]);
        expect(invariantErrors(s)).toEqual([]);
        // 选完组合就轮到僧侣放大学，没有空的决策
        expect(s.pending).toEqual([{ id: `setup-university-${monks}`, seat: monks, kind: "placeBuilding", structure: "university" }]);
        const { state, placed } = placeAll(s);
        expect(placed.map((x) => [x.seat, x.structure])).toEqual([[monks, "university"], [late, "palace"]]);
        expect(onMap(state, none)).toEqual({});
        expect(state.round).toBe(1);
        expect(state.phase).not.toBe("setup");
        expect(invariantErrors(state)).toEqual([]);
    });
    it("一局里所有人什么都不放：选完组合直接进第 1 轮", () => {
        for (const id of ["c-a", "c-b", "c-c"] as FactionId[]) registerFaction(id, mod(id, { setup: { main: [] } }));
        const s = picked(["c-a", "c-b", "c-c"]);
        expect(s.round).toBe(1);
        expect(s.phase).not.toBe("setup");
        expect(s.pending.every((d) => d !== null && d !== undefined)).toBe(true);
        expect(invariantErrors(s)).toEqual([]);
    });
    it("一局里没有人要放初始工坊（全摆轮抽，同局还有未来人）：未来人摆完板块以后照常往下走", () => {
        registerFaction("c-late", mod("c-late", { setup: { main: [], late: ["palace"] } }));
        registerFaction("c-none", mod("c-none", { setup: { main: [] } }));
        // 2 人局：一边不放工坊，一边僧侣；再来一局：一边不放工坊，一边未来人（未来人要放工坊，这一局是对照）
        for (const [other, workshops] of [["monks", 0], ["futurists", 2]] as const) {
            let s = createGame({
                playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, expansion: true, communityFactions: ["c-late", "c-none"],
            }, "m71-none");
            const want: FactionId[] = ["c-late", other];
            while (s.pending[0]?.kind === "draftPick") {
                const d = s.pending[0];
                const taken = s.board.draft!.picks.map((p) => p.faction);
                const item = d.options.find((o) => o.category === "faction" && want.includes(o.id as FactionId) && !taken.includes(o.id as FactionId))
                    ?? d.options.find((o) => o.category !== "faction")!;
                s = applyMove(s, d.seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item } }).state;
            }
            expect(s.players.map((p) => p.faction).sort(), other).toEqual([...want].sort());
            expect(invariantErrors(s), other).toEqual([]);
            // 未来人先摆自己的板块
            if (s.pending[0].kind === "futuristSetup") {
                const d = s.pending[0];
                s = applyMove(s, d.seat, getLegalMoves(s, d.seat)[0]).state;
                expect(invariantErrors(s), other).toEqual([]);
            }
            const { state, placed } = placeAll(s);
            expect(placed.filter((x) => x.structure === "workshop"), other).toHaveLength(workshops);
            expect(placed.at(-1), other).toMatchObject({ seat: seatWith(state, "c-late"), structure: "palace" });
            expect(state.round, other).toBe(1);
            expect(invariantErrors(state), other).toEqual([]);
        }
    });
    it("setupDone：开局摆放结束时每个模块叫一次，这时已经是第 1 轮的收入阶段、收入还没发", () => {
        const calls: { seat: Seat; phase: string; round: number; coins: number }[] = [];
        registerFaction("c-a", mod("c-a", {
            setupDone(state, seat) {
                calls.push({ seat, phase: state.phase, round: state.round, coins: state.players[seat].coins });
                return withExt(state, seat, "marks", 2);
            },
        }, { income: { coins: 5 } }));
        const s = picked(["c-a", "felines", "navigators"]);
        const a = seatWith(s, "c-a");
        const before = s.players[a].coins;
        const { state } = placeAll(s);
        expect(calls).toEqual([{ seat: a, phase: "income", round: 1, coins: before }]);
        expect(extOf(state, a, "marks")).toBe(2);
        expect(state.players[a].coins).toBeGreaterThanOrEqual(before + 5); // 收入在 setupDone 之后发
    });
});

// ---------- 专属行动 ----------

describe("专属行动（指令 factionAction）", () => {
    /** 标记用完就不列了。cash 是自由行动；study 是主行动，要选学科 */
    const marks: FactionModule = mod("c-marks", {
        actions(state, seat) {
            if (((state.players[seat].ext?.marks as number | undefined) ?? 0) === 0) return [];
            return [
                { action: "cash", label: "花 1 个标记拿 2 金币", main: false },
                { action: "study", label: "花 1 个标记，一门学科前进 1 级", main: true, options: DISCIPLINES.map((d) => ({ args: { discipline: d }, label: d })) },
            ];
        },
        applyAction(state, seat, action, args) {
            const left = (state.players[seat].ext!.marks as number) - 1;
            const spent = withExt(state, seat, "marks", left);
            if (action === "cash") {
                const player = gainResources(spent.players[seat], { coins: 2 }).player;
                return { state: withPlayer(spent, seat, player), events: [{ type: "faction", seat, text: "花 1 个标记拿 2 金币" }] };
            }
            return advanceScience(spent, seat, (args as { discipline: Discipline }).discipline, 1);
        },
    });
    const cash: Move = { t: "factionAction", action: "cash" };
    const study = (discipline: string): Move => ({ t: "factionAction", action: "study", args: { discipline } });
    const start = () => {
        registerFaction("c-marks", marks);
        return as("c-marks", { ext: { marks: 2 } });
    };

    it("能做的走法里列着模块给的每一种选法；标记用完就没有了", () => {
        const s = start();
        const listed = getLegalMoves(s, plains).filter((m) => m.t === "factionAction");
        expect(listed).toEqual([cash, ...DISCIPLINES.map(study)]);
        expect(factionActions(s, plains).map((a) => a.action)).toEqual(["cash", "study"]);
        expect(getLegalMoves(withExt(s, plains, "marks", 0), plains).some((m) => m.t === "factionAction")).toBe(false);
    });
    it("自由行动：不占主行动，做完还能做别的", () => {
        const s = start();
        const { state, events } = applyMove(s, plains, cash);
        expect(state.players[plains].coins).toBe(s.players[plains].coins + 2);
        expect(extOf(state, plains, "marks")).toBe(1);
        expect(state.turn).toMatchObject({ seat: plains, mainActionDone: false });
        expect(events).toContainEqual({ type: "faction", seat: plains, text: "花 1 个标记拿 2 金币" });
        expect(validateMove(state, plains, study("law"))).toBeNull();
    });
    it("主行动：做完记上主行动已做，不能再做第二个主行动；自由的那个还能做", () => {
        const s = start();
        const { state, events } = applyMove(s, plains, study("law"));
        expect(state.players[plains].science.law).toBe(s.players[plains].science.law + 1);
        expect(events.some((e) => e.type === "science" && e.discipline === "law")).toBe(true);
        expect(state.turn).toMatchObject({ seat: plains, mainActionDone: true });
        expect(validateMove(state, plains, study("banking"))).toBe("main-action-done");
        expect(validateMove(state, plains, cash)).toBeNull();
    });
    it("只接受模块列出来的：没列的行动、没列的参数、缺参数、多带参数都不行", () => {
        const s = start();
        expect(validateMove(s, plains, { t: "factionAction", action: "nope" })).toBe("bad-move");
        expect(validateMove(s, plains, study("alchemy"))).toBe("invalid-choice");
        expect(validateMove(s, plains, { t: "factionAction", action: "study" })).toBe("invalid-choice");
        expect(validateMove(s, plains, { t: "factionAction", action: "cash", args: { n: 5 } })).toBe("invalid-choice");
    });
    it("没轮到的人、官方派系的人不能做", () => {
        const s = start();
        expect(validateMove(turnOf(s, swamp), plains, cash)).toBe("not-your-turn");
        expect(validateMove(turnOf(s, swamp), swamp, cash)).toBe("bad-move");
        expect(getLegalMoves(turnOf(s, swamp), swamp).some((m) => m.t === "factionAction")).toBe(false);
    });
});

// ---------- 专属决策 ----------

describe("专属决策（决策 faction）", () => {
    /** 决策 data 里写着最多拿几个金币；选几个拿几个 */
    const asker: FactionModule = mod("c-ask", {
        choices(_state, _seat, d) {
            const max = (d.data as { max: number }).max;
            return Array.from({ length: max + 1 }, (_, n) => ({ value: n, label: `${n} 金币` }));
        },
        applyChoice(state, seat, d, value) {
            expect(state.pending.some((x) => x.id === d.id)).toBe(false); // 传进来时这个决策已经拿掉了
            const player = gainResources(state.players[seat], { coins: value as number }).player;
            return { state: withPlayer(state, seat, player), events: [{ type: "faction", seat, text: `${d.key}：${String(value)}` }] };
        },
    });
    const decision: Decision = { id: "ask-1", seat: plains, kind: "faction", key: "gift", data: { max: 2 } };
    const answer = (value: Json, id = "ask-1"): Move => ({ t: "decide", id, choice: { kind: "faction", value } });
    const start = () => {
        registerFaction("c-ask", asker);
        return { ...as("c-ask"), pending: [decision] };
    };

    it("能选的就是模块列出来的那几项", () => {
        expect(getLegalMoves(start(), plains)).toEqual([answer(0), answer(1), answer(2)]);
    });
    it("选了以后：决策移出队列，模块给的东西到手，事件进日志", () => {
        const s = start();
        const { state, events } = applyMove(s, plains, answer(2));
        expect(state.pending).toEqual([]);
        expect(state.players[plains].coins).toBe(s.players[plains].coins + 2);
        expect(events).toContainEqual({ type: "faction", seat: plains, text: "gift：2" });
    });
    it("没列的选项、别人来选、别的种类的回应都不行", () => {
        const s = start();
        expect(validateMove(s, plains, answer(3))).toBe("invalid-choice");
        expect(validateMove(s, plains, answer("2"))).toBe("invalid-choice");
        expect(validateMove(s, swamp, answer(1))).toBe("not-your-decision");
        expect(validateMove(s, plains, { t: "decide", id: "ask-1", choice: { kind: "leech", accept: true } })).toBe("bad-move");
    });
    it("同一个人的两个专属决策并列：可以先做后面那个", () => {
        const s = { ...start(), pending: [decision, { ...decision, id: "ask-2", data: { max: 1 } }] };
        expect(getLegalMoves(s, plains)).toEqual([answer(0), answer(1), answer(2), answer(0, "ask-2"), answer(1, "ask-2")]);
        const { state } = applyMove(s, plains, answer(1, "ask-2"));
        expect(state.pending.map((d) => d.id)).toEqual(["ask-1"]);
    });
});

// ---------- 每一步之后、每轮开始 ----------

describe("afterMove：任何人走完一步都会叫到", () => {
    it("看得到是谁走的、什么指令、出了什么事件；返回的事件接在这一步的事件里", () => {
        const steps: { owner: Seat; actor: Seat; t: string; passed: boolean }[] = [];
        registerFaction("c-watch", mod("c-watch", {
            afterMove(state, seat, { actor, move, events }) {
                steps.push({ owner: seat, actor, t: move.t, passed: events.some((e) => e.type === "passed") });
                if (actor === seat || move.t !== "pass") return { state, events: [] };
                const player = gainResources(state.players[seat], { vp: 1 }).player;
                return { state: withPlayer(state, seat, player), events: [{ type: "faction", seat, text: "别人 pass，得 1 分" }] };
            },
        }));
        const s = turnOf(withPlayer(base, plains, { faction: "c-watch", coins: 30, tools: 20, scholars: 3 }), swamp);
        const bonus = s.board.bonusTiles[0].id;
        const { state, events } = applyMove(s, swamp, { t: "pass", bonusTile: bonus });
        expect(steps).toEqual([{ owner: plains, actor: swamp, t: "pass", passed: true }]);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 1);
        expect(events).toContainEqual({ type: "faction", seat: plains, text: "别人 pass，得 1 分" });
        // 自己走的也叫到，这个模块自己决定不给
        const mine = applyMove(turnOf(s, plains), plains, { t: "advanceTrack", track: "sailing" });
        expect(steps[1]).toEqual({ owner: plains, actor: plains, t: "advanceTrack", passed: false });
        expect(mine.events.some((e) => e.type === "faction")).toBe(false);
    });
    it("在这里排的决策：游戏停下来等它，回应完才接着走", () => {
        registerFaction("c-stop", mod("c-stop", {
            afterMove(state, seat, { move }) {
                if (move.t !== "endTurn") return { state, events: [] };
                return { state: { ...state, pending: [...state.pending, { id: `stop-${state.version}`, seat, kind: "faction", key: "stop" }] }, events: [] };
            },
            choices: () => [{ value: null, label: "好" }],
            applyChoice: (state) => ({ state, events: [] }),
        }));
        const s = turnOf(withPlayer(base, plains, { faction: "c-stop" }), swamp);
        const moved = applyMove(s, swamp, { t: "advanceTrack", track: "sailing" }).state;
        const ended = applyMove(moved, swamp, { t: "endTurn" }).state;
        expect(ended.pending).toHaveLength(1);
        expect(ended.pending[0]).toMatchObject({ seat: plains, kind: "faction", key: "stop" });
        const after = applyMove(ended, plains, { t: "decide", id: ended.pending[0].id, choice: { kind: "faction", value: null } }).state;
        expect(after.pending).toEqual([]);
        expect(after.turn!.seat).not.toBe(swamp);
    });
});

// ---------- 不在自己回合里拿到的免费铲子 ----------

describe("不在自己回合里的免费铲子只能改造（move.ts 统一关掉 canBuild）", () => {
    /** 每走完一步，when 说可以，就给这个派系的人排一个"能建"的免费铲子（只排一次） */
    const giver = (id: FactionId, when: (state: GameState, moveT: string) => boolean): FactionModule => mod(id, {
        afterMove(state, seat, { move }) {
            if (extOf(state, seat, "given") === true || !when(state, move.t)) return { state, events: [] };
            const d: Decision = { id: `gift-${state.version}`, seat, kind: "spades", spades: 1, canBuild: true };
            return { state: { ...withExt(state, seat, "given", true), pending: [...state.pending, d] }, events: [] };
        },
    });
    /** 现在这把免费铲子能用的一格 */
    function spadeHex(state: GameState, seat: Seat): HexId {
        const moves = getLegalMoves(state, seat).filter((m) => m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice);
        expect(moves.length).toBeGreaterThan(0);
        const m = moves[0];
        return (m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice ? m.choice.hex : "") as HexId;
    }

    it("开局刚放完、第 1 轮还没开始时拿到的：canBuild 关掉，建工坊、买铲子都不行，只改造可以，用完照常进第 1 轮", () => {
        registerFaction("c-gift", giver("c-gift", (state) => state.phase !== "setup"));
        const { state } = placeAll(picked(["c-gift", "blessed", "felines"]));
        const seat = seatWith(state, "c-gift");
        expect(state.turn).toBeNull();
        expect(state.pending).toMatchObject([{ seat, kind: "spades", spades: 1, canBuild: false }]);
        const id = state.pending[0].id;
        const hex = spadeHex(state, seat);
        expect(validateMove(state, seat, { t: "decide", id, choice: { kind: "spades", hex, build: true } })).toBe("invalid-choice");
        expect(validateMove(state, seat, { t: "decide", id, choice: { kind: "spades", hex, build: false, toHome: true } })).toBe("invalid-choice");
        // 能做的走法里也没有"建"的
        expect(getLegalMoves(state, seat).some((m) => m.t === "decide" && m.choice.kind === "spades" && "build" in m.choice && m.choice.build)).toBe(false);
        let after = applyMove(state, seat, { t: "decide", id, choice: { kind: "spades", hex, build: false } }).state;
        expect(after.hexes[hex].terrain).not.toBe(state.hexes[hex].terrain);
        expect(after.hexes[hex].structure).toBeNull();
        // 收入里别人要选的东西（比如选书的颜色）随便选掉
        while (after.pending.length > 0) after = applyMove(after, after.pending[0].seat, getLegalMoves(after, after.pending[0].seat)[0]).state;
        expect(after).toMatchObject({ phase: "actions", round: 1, pending: [] });
        expect(invariantErrors(after)).toEqual([]);
    });
    it("开局放的大学也算“建成大学”：这时给的免费铲子（贵族那种能力）只能改造，不会让引擎出错", () => {
        registerFaction("c-uni", mod("c-uni", {}, { setup: "university", bigBuilding: { gain: {}, spades: { 2: 2, 3: 2, 4: 2, 5: 2 } } }));
        let state = picked(["c-uni", "blessed", "felines"]);
        const seat = seatWith(state, "c-uni");
        let asked = 0;
        for (let i = 0; i < 40 && (state.phase === "setup" || state.pending.length > 0); i++) {
            const d = state.pending[0];
            if (d.kind === "initialWorkshop" || d.kind === "placeBuilding") { state = placeNext(state).state; continue; }
            if (d.kind !== "spades") { state = applyMove(state, d.seat, getLegalMoves(state, d.seat)[0]).state; continue; }
            asked++;
            expect(d).toMatchObject({ seat, canBuild: false });
            expect(state.turn?.seat).not.toBe(seat);
            const hex = spadeHex(state, seat);
            expect(validateMove(state, seat, { t: "decide", id: d.id, choice: { kind: "spades", hex, build: true } })).toBe("invalid-choice");
            state = applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "spades", hex, build: false } }).state;
        }
        expect(asked).toBeGreaterThan(0);
        expect(state).toMatchObject({ phase: "actions", round: 1, pending: [] });
        expect(invariantErrors(state)).toEqual([]);
    });
    it("别人的回合里拿到的：也只能改造（建了没法记进自己的回合）", () => {
        registerFaction("c-gift", giver("c-gift", (_state, t) => t === "advanceTrack"));
        const s = turnOf(withPlayer(base, plains, { faction: "c-gift", coins: 30, tools: 20 }), swamp);
        const { state } = applyMove(s, swamp, { t: "advanceTrack", track: "sailing" });
        expect(state.turn!.seat).toBe(swamp);
        expect(state.pending).toMatchObject([{ seat: plains, kind: "spades", canBuild: false }]);
        const id = state.pending[0].id;
        expect(validateMove(state, plains, { t: "decide", id, choice: { kind: "spades", hex: "D5", build: true } })).toBe("invalid-choice");
        const after = applyMove(state, plains, { t: "decide", id, choice: { kind: "spades", hex: "D5", build: false } }).state;
        expect(after.hexes.D5).toEqual({ terrain: "plains", structure: null });
        expect(after.turn).toEqual(state.turn);
    });
    it("自己回合里拿到的不受影响：照样能建，建了记进这个回合", () => {
        registerFaction("c-gift", giver("c-gift", (_state, t) => t === "advanceTrack"));
        const s = as("c-gift");
        const { state } = applyMove(s, plains, { t: "advanceTrack", track: "sailing" });
        expect(state.pending).toMatchObject([{ seat: plains, kind: "spades", canBuild: true }]);
        const built = applyMove(state, plains, { t: "decide", id: state.pending[0].id, choice: { kind: "spades", hex: "D5", build: true } }).state;
        expect(built.hexes.D5.structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(built.turn!.builtHexes).toEqual(["D5"]);
        // 官方的能量行动"1 铲"也一样
        const power = applyMove(as("blessed"), plains, { t: "powerAction", id: "spade1" }).state;
        expect(power.pending).toMatchObject([{ kind: "spades", canBuild: true }]);
    });
});

describe("roundStart：每轮开始、发收入之前", () => {
    it("每轮叫一次；这时这一轮的收入还没发；返回的事件排在收入的事件前面", () => {
        const calls: { round: number; coins: number }[] = [];
        registerFaction("c-round", mod("c-round", {
            roundStart(state, seat) {
                calls.push({ round: state.round, coins: state.players[seat].coins });
                return { state: withExt(state, seat, "rounds", state.round), events: [{ type: "faction", seat, text: `第 ${state.round} 轮` }] };
            },
        }, { income: { coins: 3 } }));
        const s = picked(["c-round", "felines", "navigators"]);
        const seat = seatWith(s, "c-round");
        const before = s.players[seat].coins;
        let state = s;
        let events: GameEvent[] = [];
        while (state.phase === "setup") ({ state, events } = placeNext(state));
        // 船扩：开局还要各自挑一座临河建筑压码头（测试里都挑第一个），挑完才发第 1 轮收入
        while (state.pending[0]?.kind === "dock") {
            const d = state.pending[0];
            const step = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "dock", hex: d.options[0] } });
            state = step.state;
            events = [...events, ...step.events];
        }
        expect(calls).toEqual([{ round: 1, coins: before }]);
        expect(extOf(state, seat, "rounds")).toBe(1);
        const mine = events.findIndex((e) => e.type === "faction");
        const income = events.findIndex((e) => e.type === "resources" && e.reason === "income");
        expect(mine).toBeGreaterThan(-1);
        expect(mine).toBeLessThan(income);
    });
});

// ---------- 能改的数 ----------

describe("能改的数（modify）", () => {
    it("structurePower：组城、吸能、创新板块「宪法」那种按能量值算的，都用改过的数；别人的建筑不受影响", () => {
        registerFaction("c-bull", mod("c-bull", { modify: { structurePower: (n, { structure }) => (structure.type === "workshop" ? 2 : n) } }));
        // 吸能：沼泽在 C7 建造，平原在 C6 的工坊吸 2（平常 1）；森林在 B6 的工坊还是 1
        const forest = seatOf(base, "forest");
        const power = (state: GameState, seat: Seat) => leechAmounts(state, swamp, "C7").find((x) => x.seat === seat)?.power;
        expect(power(base, plains)).toBe(1);
        expect(power(as("c-bull"), plains)).toBe(2);
        expect(power(as("c-bull"), forest)).toBe(1);
        // 组城：4 座工坊，平常能量值 4 不够 7；工坊算 2 以后是 8
        const four: BuildingType[] = ["workshop", "workshop", "workshop", "workshop"];
        expect(cityCount(cluster(base, plains, four), plains)).toBe(0);
        expect(cityCount(cluster(as("c-bull"), plains, four), plains)).toBe(1);
    });
    it("cityMinBuildings：3 座就能组城", () => {
        registerFaction("c-three", mod("c-three", { modify: { cityMinBuildings: (n) => Math.min(n, 3) } }));
        const three: BuildingType[] = ["guild", "school", "palace"]; // 能量值 2 + 2 + 3 = 7
        expect(cityCount(cluster(base, plains, three), plains)).toBe(0);
        expect(cityCount(cluster(as("c-three"), plains, three), plains)).toBe(1);
    });
    it("cityBridgePower、cityBridgeCount：连着这组建筑的桥算能量值、算座数", () => {
        registerFaction("c-bp", mod("c-bp", { modify: { cityBridgePower: (n) => n + 1 } }));
        registerFaction("c-bc", mod("c-bc", { modify: { cityBridgeCount: (n) => n + 1 } }));
        const bridged = (state: GameState, types: BuildingType[]): GameState => {
            const built = cluster(state, plains, types);
            const far = Object.keys(built.hexes).find((id) => built.hexes[id].structure === null && !neighbors(geometryOf(built), "C6").includes(id))!;
            return { ...built, bridges: [{ owner: plains, a: "C6", b: far }] };
        };
        const power6: BuildingType[] = ["workshop", "workshop", "guild", "guild"]; // 4 座，能量值 6
        expect(cityCount(bridged(base, power6), plains)).toBe(0);
        expect(cityCount(bridged(as("c-bp"), power6), plains)).toBe(1);
        expect(cityCount(bridged(as("c-bc"), power6), plains)).toBe(0);
        const count3: BuildingType[] = ["guild", "school", "palace"]; // 3 座，能量值 7
        expect(cityCount(bridged(base, count3), plains)).toBe(0);
        expect(cityCount(bridged(as("c-bc"), count3), plains)).toBe(1);
        expect(cityCount(bridged(as("c-bp"), count3), plains)).toBe(0);
    });
    it("sailingValue：航行值改了，可达范围跟着变", () => {
        registerFaction("c-sail", mod("c-sail", { modify: { sailingValue: (n) => n + 2 } }));
        const p = base.players[plains];
        const q = as("c-sail").players[plains];
        expect(sailingValue(q)).toBe(sailingValue(p) + 2);
        expect(reachRange(q)).toBe(reachRange(p) + 2);
    });
    it("canUpgrade：可以放开一条平常不能走的升级路线，也可以关掉一条", () => {
        registerFaction("c-up", mod("c-up", {
            modify: { canUpgrade: (ok, { from, to }) => (from === "workshop" && to === "school" ? true : from === "workshop" && to === "guild" ? false : ok) },
        }));
        const toSchool: Move = { t: "upgrade", hex: "C6", to: "school" };
        const toGuild: Move = { t: "upgrade", hex: "C6", to: "guild" };
        const official = as("philosophers");
        expect(validateMove(official, plains, toSchool)).toBe("cannot-upgrade");
        expect(validateMove(official, plains, toGuild)).toBeNull();
        const s = as("c-up");
        expect(validateMove(s, plains, toGuild)).toBe("cannot-upgrade");
        expect(validateMove(s, plains, toSchool)).toBeNull();
        const { state } = applyMove(s, plains, toSchool);
        expect(state.hexes["C6"].structure).toMatchObject({ owner: plains, type: "school" });
        expect(state.players[plains].buildingsLeft).toMatchObject({ workshop: s.players[plains].buildingsLeft.workshop + 1, school: 2 });
    });
    it("canUpgrade 拿到的格子就是要升的那一格（M7-4）", () => {
        const seen: string[] = [];
        registerFaction("c-hex", mod("c-hex", { modify: { canUpgrade: (ok, { hex }) => { seen.push(hex); return ok; } } }));
        const s = as("c-hex");
        expect(validateMove(s, plains, { t: "upgrade", hex: "C6", to: "guild" })).toBeNull();
        expect(seen).toEqual(["C6"]);
    });
    it("upgradeCost：升级付的是改过的费用", () => {
        registerFaction("c-cheap", mod("c-cheap", { modify: { upgradeCost: (cost, { to }) => (to === "guild" ? { coins: 1 } : cost) } }));
        const s = as("c-cheap");
        expect(upgradeCost(s, plains, "C6", "guild")).toEqual({ coins: 1 });
        expect(upgradeCost(s, plains, "C6", "school")).toEqual(upgradeCost(base, plains, "C6", "school"));
        expect(upgradeCost(s, swamp, "C7", "guild")).toEqual(upgradeCost(base, swamp, "C7", "guild"));
        const { state } = applyMove(s, plains, { t: "upgrade", hex: "C6", to: "guild" });
        expect(state.players[plains].coins).toBe(s.players[plains].coins - 1);
        expect(state.players[plains].tools).toBe(s.players[plains].tools);
    });
    it("trackCost：升航行轨、改造轨付的是改过的费用", () => {
        registerFaction("c-track", mod("c-track", { modify: { trackCost: (cost, { track }) => (track === "sailing" ? { coins: 1 } : cost) } }));
        const s = as("c-track");
        expect(trackCost(s.players[plains], "sailing")).toEqual({ coins: 1 });
        expect(trackCost(s.players[plains], "terraforming")).toEqual(trackCost(base.players[plains], "terraforming"));
        const { state } = applyMove(s, plains, { t: "advanceTrack", track: "sailing" });
        expect(state.players[plains].coins).toBe(s.players[plains].coins - 1);
        expect(state.players[plains].tools).toBe(s.players[plains].tools);
    });
    it("scholarLevels：派学者多前进 1 级", () => {
        registerFaction("c-sch", mod("c-sch", { modify: { scholarLevels: (n) => n + 1 } }));
        const send: Move = { t: "sendScholar", discipline: "banking", space: "return" };
        const official = applyMove(as("philosophers"), plains, send).state.players[plains].science.banking;
        const fake = applyMove(as("c-sch"), plains, send).state.players[plains].science.banking;
        expect(fake).toBe(official + 1);
    });
    it("powerActionCost：能量行动花的能量、得的分", () => {
        registerFaction("c-pow", mod("c-pow", { modify: { powerActionCost: ({ power }) => ({ power: power - 2, vp: 3 }) } }));
        const s = as("c-pow");
        expect(powerActionCost(s, plains, "coins7")).toEqual({ power: POWER_ACTION_COST.coins7 - 2, vp: 3 });
        expect(powerActionCost(s, swamp, "coins7")).toEqual({ power: POWER_ACTION_COST.coins7, vp: 0 });
        const { state } = applyMove(s, plains, { t: "powerAction", id: "coins7" });
        expect(state.players[plains].power).toEqual([POWER_ACTION_COST.coins7 - 2, 0, 12 - (POWER_ACTION_COST.coins7 - 2)]);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 3);
    });
    it("innovationCost：研发创新板块的费用", () => {
        registerFaction("c-inn", mod("c-inn", { modify: { innovationCost: (cost) => ({ ...cost, coins: 0 }) } }));
        const space = base.board.innovationDisplay[0];
        expect(innovationCost(base.players[plains], space).coins).toBe(5);
        expect(innovationCost(as("c-inn").players[plains], space)).toEqual({ ...innovationCost(base.players[plains], space), coins: 0 });
    });
});

// ---------- 整局 ----------

/** 什么口子都用上的假派系：1 座工坊 + 最后放 1 座行会；别人 pass 得标记；标记能换金币、换学科、换一个要选的奖励 */
const sink: FactionModule = mod("c-sink", {
    setup: { main: ["workshop"], late: ["guild"] },
    setupDone: (state, seat) => withExt(state, seat, "marks", 2),
    afterMove(state, seat, { actor, move }) {
        if (actor === seat || move.t !== "pass") return { state, events: [] };
        const marks = ((state.players[seat].ext?.marks as number | undefined) ?? 0) + 1;
        return { state: withExt(state, seat, "marks", marks), events: [{ type: "faction", seat, text: "得 1 个标记" }] };
    },
    roundStart(state, seat) {
        const player = gainResources(state.players[seat], { coins: 1 }).player;
        return { state: withPlayer(state, seat, player), events: [{ type: "resources", seat, delta: { coins: 1 }, reason: "faction" }] };
    },
    actions(state, seat) {
        if (((state.players[seat].ext?.marks as number | undefined) ?? 0) === 0) return [];
        return [
            { action: "cash", label: "花 1 个标记拿 2 金币", main: false },
            { action: "study", label: "花 1 个标记，一门学科前进 1 级", main: true, options: DISCIPLINES.map((d) => ({ args: { discipline: d }, label: d })) },
            { action: "gift", label: "花 1 个标记，选一样奖励", main: true },
        ];
    },
    applyAction(state, seat, action, args) {
        const spent = withExt(state, seat, "marks", (state.players[seat].ext!.marks as number) - 1);
        if (action === "cash") return { state: withPlayer(spent, seat, gainResources(spent.players[seat], { coins: 2 }).player), events: [] };
        if (action === "study") return advanceScience(spent, seat, (args as { discipline: Discipline }).discipline, 1);
        return { state: { ...spent, pending: [{ id: `gift-${state.version}`, seat, kind: "faction", key: "gift" }, ...spent.pending] }, events: [] };
    },
    choices: () => [{ value: "tools", label: "1 工具" }, { value: "power", label: "2 能量" }],
    applyChoice(state, seat, _d, value) {
        const gain = value === "tools" ? { tools: 1 } : { power: 2 };
        return { state: withPlayer(state, seat, gainResources(state.players[seat], gain).player), events: [{ type: "resources", seat, delta: gain, reason: "faction" }] };
    },
    modify: { structurePower: (n, { structure }) => (structure.type === "workshop" ? 2 : n), cityMinBuildings: (n) => Math.min(n, 3) },
}, { income: { power: 1 } });

/** 测试自己用的随机数：同一个种子每次挑的都一样 */
function randomFrom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 打一整局：第一个选组合的人一定拿到 c-sink。每一步检查不变量 */
function playOut(playerCount: number, seed: number, communityFactions: FactionId[] | undefined, force: boolean): { state: GameState; steps: number; used: Set<string> } {
    const made = createGame({ playerCount, mapId: "aoi-base", setupMode: { kind: "sets" }, ...(communityFactions === undefined ? {} : { communityFactions }) }, `ext-${seed}`);
    let state: GameState = force
        ? { ...made, board: { ...made.board, setupSets: made.board.setupSets.map((s, i) => (i === 0 ? { ...s, faction: "c-sink" as FactionId } : s)) } }
        : made;
    const random = randomFrom(seed);
    const used = new Set<string>();
    let steps = 0;
    while (state.phase !== "ended") {
        const label = `第 ${seed} 局（${playerCount} 人）第 ${steps} 步`;
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const moves = getLegalMoves(state, seat);
        expect(moves.length, `${label}：座位 ${seat} 没有能做的事，卡住了`).toBeGreaterThan(0);
        // 第一个选组合的人拿第 0 组（c-sink）；别的都交给电脑随机走
        const first = force && state.pending[0]?.kind === "pickSet" && state.board.setupSets.every((s) => s.takenBy === null);
        const move = first ? moves.find((m) => m.t === "decide" && m.choice.kind === "pickSet" && m.choice.set === 0)! : pickRandomMove(state, moves, random);
        if (move.t === "factionAction") used.add(move.action);
        if (move.t === "decide" && move.choice.kind === "faction") used.add("choice");
        state = applyMove(state, seat, move).state;
        expect(invariantErrors(state), label).toEqual([]);
        steps++;
        expect(steps, `${label}：走了太多步还没结束`).toBeLessThan(4000);
    }
    return { state, steps, used };
}

describe("整局：假派系打随机对局", () => {
    const used = new Set<string>();
    for (const [playerCount, seed] of [[2, 1], [3, 2], [4, 3], [5, 4], [3, 5], [4, 6]] as const) {
        it(`${playerCount} 人、种子 ${seed}：打到第 6 轮结束，每一步不变量都成立；重打一遍结果一样`, () => {
            registerFaction("c-sink", sink);
            const a = playOut(playerCount, seed, ["c-sink"], true);
            expect(a.state.round).toBe(6);
            expect(a.state.players.some((p) => p.faction === "c-sink")).toBe(true);
            for (const x of a.used) used.add(x);
            // 模块放在 ext 里的数据跟着存档走：整个局面存成 JSON 再读回来不变
            expect(a.state.players.some((p) => p.ext !== undefined)).toBe(true);
            expect(JSON.parse(JSON.stringify(a.state))).toEqual(a.state);
            const b = playOut(playerCount, seed, ["c-sink"], true);
            expect(b.steps).toBe(a.steps);
            expect(b.state).toEqual(a.state);
        });
    }
    it("这几局里，三种专属行动和专属决策都走到过", () => {
        expect([...used].sort()).toEqual(["cash", "choice", "gift", "study"]);
    });
    it("登记了但没勾：整局和没登记时一模一样", () => {
        const before = playOut(3, 7, undefined, false);
        registerFaction("c-sink", sink);
        const after = playOut(3, 7, undefined, false);
        expect(after.steps).toBe(before.steps);
        expect(after.state).toEqual(before.state);
    });
});

describe("通用引擎钩子：extraBonusTiles、virtualBridges、virtualCityHexes、extraBuildings、extraScholars", () => {
    it("extraBonusTiles 接入收入、航行范围与特殊行动", () => {
        registerFaction("c-dual-bonus", mod("c-dual-bonus", {
            modify: {
                extraBonusTiles: (base) => [...base, "riverWorkshop", "levelAction"],
            },
        }));
        const state = placeAll(picked(["c-dual-bonus", "goblins", "moles"])).state;
        const seat = seatWith(state, "c-dual-bonus");
        const p = withPlayer(state, seat, { bonusTile: "coins6" }).players[seat];
        expect(bonusTilesOf(p)).toEqual(["coins6", "riverWorkshop", "levelAction"]);
        expect(reachRange(p)).toBe(sailingValue(p) + 1);
        const withBonus = incomeOf(p, state.options, state.bridges, state.hexes, true);
        const withoutBonus = incomeOf(p, state.options, state.bridges, state.hexes, false);
        // coins6 (+6 金币) + riverWorkshop (+0 或 +1 工具) + levelAction (+2 工具? 以 bonusTileDef 为准汇总)
        expect((withBonus.coins ?? 0) - (withoutBonus.coins ?? 0)).toBe(6);
        expect((withBonus.tools ?? 0) - (withoutBonus.tools ?? 0)).toBe(2);
    });

    it("virtualBridges 接入 bridgesFor 与 reachSet 且跟随 player.ext 刷新缓存", () => {
        registerFaction("c-vbridge", mod("c-vbridge", {
            modify: {
                virtualBridges: (base, { state, seat }) => {
                    const pair = state.players[seat].ext?.link as [HexId, HexId] | undefined;
                    return pair === undefined ? base : [...base, { owner: seat, a: pair[0], b: pair[1], bean: true }];
                },
            },
        }));
        const state = placeAll(picked(["c-vbridge", "goblins", "moles"])).state;
        const seat = seatWith(state, "c-vbridge");
        const mine = Object.keys(state.hexes).find((id) => state.hexes[id].structure?.owner === seat)!;
        const far = Object.keys(state.hexes).find((id) => !reachSet(state, seat).has(id))!;
        expect(reachSet(state, seat).has(far)).toBe(false);
        const linked = withExt(state, seat, "link", [mine, far]);
        expect(bridgesFor(linked, seat, geometryOf(linked)).some((b) => b.a === mine && b.b === far)).toBe(true);
        expect(reachSet(linked, seat).has(far)).toBe(true);
    });

    it("virtualCityHexes 接入 virtualCityView，extraBuildings / extraScholars 接入不变量守恒检查", () => {
        registerFaction("c-vcity", mod("c-vcity", {
            modify: {
                virtualCityHexes: (base, { state, seat }) => {
                    const river = geometryOf(state).hexes.find((h) => h.river)?.id;
                    if (river === undefined || base[river] !== undefined) return base;
                    return {
                        ...base,
                        [river]: { terrain: state.players[seat].homeTerrain, structure: { owner: seat, type: "tower", neutral: false, annex: false, city: null } },
                    };
                },
                extraBuildings: (base, { player, type }) => (type === "workshop" ? base + Number(player.ext?.parkedWs ?? 0) : base),
                extraScholars: (base, { player }) => base + Number(player.ext?.parkedSch ?? 0),
            },
        }));
        const state = placeAll(picked(["c-vcity", "goblins", "moles"])).state;
        const seat = seatWith(state, "c-vcity");
        const river = geometryOf(state).hexes.find((h) => h.river)!.id;
        expect(virtualCityView(state, seat)[river]?.structure?.type).toBe("tower");
        // 暂存 1 座工坊与 1 名学者在 ext 里，不变量检查通过
        const p = state.players[seat];
        const parked = withPlayer(state, seat, {
            buildingsLeft: { ...p.buildingsLeft, workshop: p.buildingsLeft.workshop - 1 },
            scholarsInSupply: p.scholarsInSupply - 1,
            ext: { parkedWs: 1, parkedSch: 1 },
        });
        expect(invariantErrors(parked)).toEqual([]);
    });
});
