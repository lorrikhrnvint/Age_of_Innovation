// 过去与未来扩展 M6-5：贵族、机械人、城市规划师、河流守卫
import { describe, it, expect } from "vitest";
import {
    ALL_FACTION_IDS, EXPANSION_FACTION_IDS, FACTION_IDS,
    applyInitialWorkshop, applyMove, applyPickSet, collectIncome, createGame, createPlayer, factionCityRewards,
    getLegalMoves, incomeOf, unlocksLeft, upgradeWorkshopOptions, validateMove,
    type Bridge, type Decision, type FactionId, type GameState, type HexId, type Move, type SetupMode, type SetupSet, type Terrain,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, settleDocks, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1
const swamp = seatOf(base, "swamp");   // 工坊在 C7、A10
/** 轮到 plains，换成 faction 这个派系，资源给够 */
const as = (faction: FactionId, overrides: Partial<GameState["players"][number]> = {}, s: GameState = base): GameState =>
    withPlayer(turnOf(s, plains), plains, { faction, coins: 30, tools: 20, books: { banking: 3, law: 3, engineering: 0, medicine: 0 }, ...overrides });

describe("开局：扩展的派系进随机池", () => {
    const opts = (expansion: boolean, setupMode: SetupMode) => ({ playerCount: 3, mapId: "aoi-base", setupMode, ...(expansion ? { expansion } : {}) });
    it("没开扩展：只有基础的 12 个派系", () => {
        for (let i = 0; i < 20; i++) {
            for (const s of createGame(opts(false, { kind: "sets" }), `m65-${i}`).board.setupSets) expect(FACTION_IDS).toContain(s.faction);
        }
        expect(FACTION_IDS).toHaveLength(12);
    });
    it("开了扩展：全摆轮抽把扩展的派系也摆出来；固定组合有时能抽到", () => {
        const g = createGame(opts(true, { kind: "draft", order: "snake", all: true }), "m65");
        expect(g.board.draft!.faction).toEqual(ALL_FACTION_IDS);
        const seen = new Set<FactionId>();
        for (let i = 0; i < 40; i++) for (const s of createGame(opts(true, { kind: "sets" }), `m65-${i}`).board.setupSets) seen.add(s.faction);
        for (const id of EXPANSION_FACTION_IDS) expect(seen).toContain(id);
    });
});

describe("开局资源", () => {
    const make = (faction: FactionId) => createPlayer(0, { planning: "plains", faction, bonusTile: "coins6" });
    const plain = make("inventors"); // 发明家没有开局资源、学科
    it("贵族：法律、工程各 1 级，4 能量", () => {
        const p = make("aristocrats");
        expect(p.science).toEqual({ ...plain.science, law: plain.science.law + 1, engineering: plain.science.engineering + 1 });
        expect(p.power).toEqual([plain.power[0] - 4, plain.power[1] + 4, 0]);
    });
    it("机械人：工程 2 级，1 解锁", () => {
        const p = make("mechas");
        expect(p.science.engineering).toBe(plain.science.engineering + 2);
        expect(p.unlocks).toBe(1);
    });
    it("城市规划师：法律、银行各 1 级；河流守卫：法律、医学各 1 级", () => {
        expect(make("urbaneers").science).toEqual({ ...plain.science, law: plain.science.law + 1, banking: plain.science.banking + 1 });
        expect(make("riverguards").science).toEqual({ ...plain.science, law: plain.science.law + 1, medicine: plain.science.medicine + 1 });
    });
});

describe("贵族：每升级出宫殿或大学", () => {
    const toPalace: Move = { t: "upgrade", hex: "C6", to: "palace" };
    it("宫殿：1 工具，再排一次带 3 把免费铲子的改造并建造（3 人局），排在选宫殿板块后面", () => {
        const s = withStructure(as("aristocrats"), "C6", plains, "guild");
        expect(validateMove(s, plains, toPalace)).toBeNull();
        const { state, events } = applyMove(s, plains, toPalace);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 1 }, reason: "faction" });
        expect(state.pending.map((d) => d.kind)).toEqual(["palaceTile", "spades"]);
        expect(state.pending[1]).toMatchObject({ seat: plains, kind: "spades", spades: 3, canBuild: true });
    });
    it("2 人局只有 2 把", () => {
        const two = readyGame([0, 1]);
        const seat = seatOf(two, "plains");
        const s = withStructure(withPlayer(turnOf(two, seat), seat, { faction: "aristocrats", coins: 30, tools: 20 }), "C6", seat, "guild");
        const { state } = applyMove(s, seat, toPalace);
        expect(state.pending.at(-1)).toMatchObject({ kind: "spades", spades: 2 });
    });
    it("大学：也给；排在选能力板块后面", () => {
        const s = withStructure(as("aristocrats"), "C6", plains, "school");
        const { state, events } = applyMove(s, plains, { t: "upgrade", hex: "C6", to: "university" });
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 1 }, reason: "faction" });
        expect(state.pending.map((d) => d.kind)).toEqual(["competency", "spades"]);
    });
    it("升级成行会、学校不给；别的派系升宫殿不给", () => {
        const guild = applyMove(as("aristocrats"), plains, { t: "upgrade", hex: "C6", to: "guild" });
        expect(guild.state.pending.some((d) => d.kind === "spades")).toBe(false);
        const other = applyMove(withStructure(as("philosophers"), "C6", plains, "guild"), plains, toPalace);
        expect(other.state.pending.some((d) => d.kind === "spades")).toBe(false);
    });
    it("中立宫殿、中立大学（创新板块放的）也算；别的中立建筑、别的派系不算", () => {
        const place = (faction: FactionId, structure: "palace" | "university" | "guild") => {
            const s: GameState = { ...as(faction), pending: [{ id: "n", seat: plains, kind: "neutralBuilding", structure } as Decision] };
            return applyMove(s, plains, { t: "decide", id: "n", choice: { kind: "neutralBuilding", hex: "E3" } });
        };
        for (const structure of ["palace", "university"] as const) {
            const { state, events } = place("aristocrats", structure);
            expect(state.hexes.E3.structure).toMatchObject({ type: structure, neutral: true });
            expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 1 }, reason: "faction" });
            expect(state.pending).toHaveLength(1);
            expect(state.pending[0]).toMatchObject({ seat: plains, kind: "spades", spades: 3, canBuild: true });
        }
        expect(place("aristocrats", "guild").state.pending).toEqual([]);
        expect(place("philosophers", "palace").state.pending).toEqual([]);
    });
    it("船扩：升级成船厂也算（船厂技能板块的 1x 奖励照发，之后才是免费铲子）", () => {
        const s = withStructure(as("aristocrats"), "C6", plains, "guild");
        expect(validateMove(s, plains, { t: "upgrade", hex: "C6", to: "shipyard" })).toBeNull();
        const { state, events } = applyMove(s, plains, { t: "upgrade", hex: "C6", to: "shipyard" });
        expect(state.hexes.C6.structure).toMatchObject({ type: "shipyard" });
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 1 }, reason: "faction" });
        expect(state.pending.at(-1)).toMatchObject({ seat: plains, kind: "spades", spades: 3, canBuild: true });
    });
    it("船扩：2 人局建船厂只有 2 把铲子", () => {
        const two = readyGame([0, 1]);
        const seat = seatOf(two, "plains");
        const s = withStructure(withPlayer(turnOf(two, seat), seat, { faction: "aristocrats", coins: 30, tools: 20 }), "C6", seat, "guild");
        const { state, events } = applyMove(s, seat, { t: "upgrade", hex: "C6", to: "shipyard" });
        expect(events).toContainEqual({ type: "resources", seat, delta: { tools: 1 }, reason: "faction" });
        expect(state.pending.at(-1)).toMatchObject({ kind: "spades", spades: 2 });
    });
    it("船扩：中立船厂（22 号船坞给的白色船厂）也算", () => {
        const s: GameState = { ...as("aristocrats"), pending: [{ id: "n", seat: plains, kind: "neutralBuilding", structure: "shipyard" } as Decision] };
        const { state, events } = applyMove(s, plains, { t: "decide", id: "n", choice: { kind: "neutralBuilding", hex: "E3" } });
        expect(state.hexes.E3.structure).toMatchObject({ type: "shipyard", neutral: true });
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 1 }, reason: "faction" });
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "spades", spades: 3, canBuild: true });
    });
});

describe("机械人：每做一次书本行动", () => {
    it("3 分，任选学科前进 1 级", () => {
        // 桌上翻开的是哪 3 个书本行动随种子变（船扩加了 3 个以后更不固定）：这里自己摆上 coins6
        const mechas = as("mechas");
        const s: GameState = { ...mechas, board: { ...mechas.board, bookActions: ["coins6", "levels2", "power5"] } };
        const id = s.board.bookActions.find((b) => b === "coins6")!;
        const { state, events } = applyMove(s, plains, { t: "bookAction", id, books: { banking: 2 } });
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 3);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 3 }, reason: "faction" });
        expect(state.pending).toHaveLength(1);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "scienceLevels", levels: 1 });
    });
    it("书本行动自己的决策排在前面", () => {
        const s = { ...as("mechas"), board: { ...as("mechas").board, bookActions: ["levels2", "spade3", "power5"] as const } } as GameState;
        const { state } = applyMove(s, plains, { t: "bookAction", id: "levels2", books: { law: 1 } });
        expect(state.pending.map((d) => (d.kind === "scienceLevels" ? d.levels : d.kind))).toEqual([2, 1]);
    });
    it("别的派系没有；能量行动不算", () => {
        const other = applyMove(as("philosophers"), plains, { t: "bookAction", id: "coins6", books: { banking: 2 } });
        expect(other.state.players[plains].vp).toBe(base.players[plains].vp);
        const power = applyMove(as("mechas", { power: [0, 0, 12] }), plains, { t: "powerAction", id: "coins7" });
        expect(power.state.players[plains].vp).toBe(base.players[plains].vp);
    });
    it("开局的 1 个解锁算在公共储备的 9 个里", () => {
        expect(unlocksLeft(as("mechas", { unlocks: 1 }))).toBe(8);
    });
});

describe("城市规划师：每组成一座城市", () => {
    const rewarded = (s: GameState) => factionCityRewards({ ...s, pending: [] }, plains, -1, "city-test");
    const decision = (s: GameState): GameState => ({ ...s, pending: [{ id: "g", seat: plains, kind: "upgradeWorkshop" }] });
    const at = (hex: HexId): Move => ({ t: "decide", id: "g", choice: { kind: "upgradeWorkshop", hex } });
    it("3 能量，再排一个「免费把一座工坊升成行会」的决策", () => {
        const s = as("urbaneers", { power: [5, 7, 0] });
        const { state, events } = rewarded(s);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { power: 3 }, reason: "faction" });
        expect(state.players[plains].power).toEqual([2, 10, 0]);
        expect(state.pending).toEqual([{ id: "city-test-guild", seat: plains, kind: "upgradeWorkshop" }]);
    });
    it("升自己的工坊：行会从规划板上拿走、工坊放回去，不花钱，算建造", () => {
        const s = decision(as("urbaneers"));
        expect(upgradeWorkshopOptions(s, plains)).toEqual(["C6", "E1"]);
        expect(validateMove(s, plains, at("C6"))).toBeNull();
        const { state, events } = applyMove(s, plains, at("C6"));
        const p = state.players[plains];
        expect(state.hexes.C6.structure).toMatchObject({ owner: plains, type: "guild" });
        expect(p.buildingsLeft.guild).toBe(s.players[plains].buildingsLeft.guild - 1);
        expect(p.buildingsLeft.workshop).toBe(s.players[plains].buildingsLeft.workshop + 1);
        expect(p.coins).toBe(s.players[plains].coins);
        expect(p.tools).toBe(s.players[plains].tools);
        expect(state.turn!.builtHexes).toContain("C6");
        expect(events).toContainEqual({ type: "upgraded", seat: plains, hex: "C6", from: "workshop", to: "guild" });
        expect(state.pending).toEqual([]);
    });
    it("不能升：别人的建筑、不是工坊、中立工坊、规划板上没有行会；可以不升", () => {
        const s = decision(as("urbaneers"));
        expect(validateMove(s, plains, at("C7"))).toBe("no-own-building");
        expect(validateMove(s, plains, at("E3"))).toBe("no-own-building");
        expect(validateMove(decision(withStructure(as("urbaneers"), "C6", plains, "guild")), plains, at("C6"))).toBe("cannot-upgrade");
        const neutral = decision(as("urbaneers"));
        const withNeutral = { ...neutral, hexes: { ...neutral.hexes, C6: { ...neutral.hexes.C6, structure: { ...neutral.hexes.C6.structure!, neutral: true } } } };
        expect(validateMove(withNeutral, plains, at("C6"))).toBe("cannot-upgrade");
        const noGuild = withPlayer(s, plains, { buildingsLeft: { ...s.players[plains].buildingsLeft, guild: 0 } });
        expect(validateMove(noGuild, plains, at("C6"))).toBe("limit-reached");
        expect(upgradeWorkshopOptions(noGuild, plains)).toEqual([]);
        const skip: Move = { t: "decide", id: "g", choice: { kind: "upgradeWorkshop", skip: true } };
        expect(getLegalMoves(noGuild, plains)).toEqual([skip]);
        expect(applyMove(s, plains, skip).state.pending).toEqual([]);
    });
    it("别的派系组成城市没有这个决策", () => {
        expect(rewarded(as("philosophers")).state.pending).toEqual([]);
    });
});

describe("河流守卫", () => {
    /** 开一局 3 人局，三组依次是 sets；放完初始工坊，停在开局要选的东西那里 */
    function setup(sets: Omit<SetupSet, "id" | "takenBy">[], start: Partial<Record<Terrain, HexId[]>>): GameState {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m14");
        let state: GameState = { ...g, board: { ...g.board, setupSets: sets.map((s, i) => ({ ...s, id: i, takenBy: null })) } };
        for (const id of [0, 1, 2]) state = applyPickSet(state, state.pending[0].seat, id);
        const placed: Record<number, number> = {};
        while (state.phase === "setup") {
            // 船扩：先各挑一块船厂技能板块，测试里一律挑第一个
            if (state.pending[0].kind === "shipSkill") {
                const d = state.pending[0];
                state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
                continue;
            }
            const seat = state.pending[0].seat;
            const k = placed[seat] ?? 0;
            placed[seat] = k + 1;
            state = applyInitialWorkshop(state, seat, start[state.players[seat].homeTerrain]![k]);
        }
        return state;
    }
    const START = { plains: ["C6", "E1"], swamp: ["C7", "A10"], forest: ["B6", "I1"], desert: ["D5", "A12"] };
    const others = [
        { planning: "plains" as const, faction: "philosophers" as const, bonusTile: "coins6" as const },
        { planning: "forest" as const, faction: "blessed" as const, bonusTile: "levelAction" as const },
    ];

    it("开局：所有人放完工坊以后，免费建一座桥（用自己的桥），也可以不建", () => {
        const s = setup([{ planning: "swamp", faction: "riverguards", bonusTile: "guildBuild" }, ...others], START);
        const seat = seatOf(s, "swamp");
        expect(s.round).toBe(1);
        // 船扩：最前面还有各自挑一座临河建筑压码头的决策（这里只看开局要建的桥）
        const bridge = s.pending.find((d) => d.kind === "bridge")!;
        expect(bridge).toEqual({ id: `setup-bridge-${seat}`, seat, kind: "bridge" });
        // 先把码头挑掉（测试里都挑第一个），再建桥
        const docked = settleDocks(s);
        const build: Move = { t: "decide", id: bridge.id, choice: { kind: "bridge", a: "C7", b: "D8" } };
        expect(validateMove(docked, seat, build)).toBeNull();
        expect(validateMove(docked, seat, { t: "decide", id: bridge.id, choice: { kind: "bridge", skip: true } })).toBeNull();
        const { state } = applyMove(docked, seat, build);
        expect(state.bridges).toEqual([{ owner: seat, a: "C7", b: "D8" }]);
        expect(state.players[seat].bridges).toBe(2);
        // 船扩：有人选的板块是"收入阶段拿船"的话，第 1 轮收入里还有放船的决策，回掉再看阶段
        let after = state;
        while (after.pending.length > 0) after = applyMove(after, after.pending[0].seat, getLegalMoves(after, after.pending[0].seat)[0]).state;
        expect(after.phase).toBe("actions"); // 开局的事都做完了，第 1 轮开始
    });
    it("沙漠的河流守卫：桥排在开局铲子前面", () => {
        const s = setup([{ planning: "desert", faction: "riverguards", bonusTile: "guildBuild" }, ...others], START);
        const seat = seatOf(s, "desert");
        // 船扩的码头决策排在最前面，这里只看桥和铲子的先后
        expect(s.pending.filter((d) => d.seat === seat && d.kind !== "dock").map((d) => d.kind)).toEqual(["bridge", "spades"]);
    });
    it("收入：版图上自己的每座桥 1 工具，白桥也算；别人的桥不算", () => {
        const s = as("riverguards");
        const bridges: Bridge[] = [
            { owner: plains, a: "C7", b: "D8" }, { owner: plains, a: "D5", b: "E4", neutral: true }, { owner: swamp, a: "A12", b: "B13" },
        ];
        const p = s.players[plains];
        const tools = (b: Bridge[]) => incomeOf(p, {}, b).tools ?? 0;
        expect(tools(bridges)).toBe(tools([]) + 2);
        expect(incomeOf({ ...p, faction: "philosophers" }, {}, bridges).tools ?? 0).toBe(tools([]));
        const collected = collectIncome({ ...s, bridges, pending: [] });
        expect(collected.players[plains].tools).toBe(p.tools + tools([]) + 2);
    });
});
