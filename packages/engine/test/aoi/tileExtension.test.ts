// 通用 5 类板块扩展注册表（tileExtension.ts）纯引擎测试：
// 使用测试专属的临时哑板块验证创新板块、能力板块、回合奖励板块、书本行动、能量行动的登记、池子隔离、钩子派发与清空，
// 不依赖 packages/community 里的任何具体扩展内容。
import { afterEach, describe, expect, it } from "vitest";
import {
    actionPoints, allBookActionIds, allBonusTileIds, allCompetencyIds, allInnovationIds, allPowerActionIds,
    applyBookAction, applyCompetency, applyMove, applyPass, applyPowerAction, applySpecialAction,
    bonusTileDef, bonusTilePassRewards, bookActionCost, bookActionDef, clearTileExtensions, competencyDef,
    competencyHasSpecial, createGame, geometryOf, getLegalMoves, innovationBonus, innovationDef, innovationPassVp,
    neighbors, powerActionBaseCost, registerBonusTile, registerBookAction, registerCompetency, registerInnovation,
    registerPowerAction, registeredBonusTiles, registeredBookActions, registeredCompetencies, registeredInnovations,
    registeredPowerActions, validateBookAction, validatePowerAction, validateSpecialAction,
    type GameState,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");

function blank(rebuild = true): GameState {
    const hexes = Object.fromEntries(
        Object.entries(base.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [], chrono: undefined, travel: undefined }]),
    );
    return turnOf({
        ...base,
        options: { ...base.options, rebuild, expansion: rebuild, ships: !rebuild },
        hexes,
        bridges: [],
        pending: [],
    }, plains);
}

afterEach(() => {
    clearTileExtensions();
});

describe("tileExtension：通用 5 类板块扩展注册表", () => {
    it("1. 创新板块：登记、池子隔离、bonusVp / onBonus / onSpecial / passVp / chronoWorkshopBonus", () => {
        registerInnovation("testInn", {
            id: "testInn",
            pool: "rebuild",
            def: {
                id: "testInn",
                income: { coins: 2 },
                chronoWorkshopBonus: { vp: 2 },
            },
            text: { name: "测试创新", text: "测试" },
            bonusVp: () => 5,
            onBonus: (state, seat) => ({
                state: withPlayer(state, seat, { tools: state.players[seat].tools + 1 }),
                events: [{ type: "resources", seat, delta: { tools: 1 }, reason: "innovationBonus" }],
            }),
            onSpecial: (state, seat) => ({
                state: withPlayer(state, seat, { coins: state.players[seat].coins + 3 }),
                events: [{ type: "resources", seat, delta: { coins: 3 }, reason: "specialAction" }],
            }),
            passVp: () => 4,
        });

        expect(registeredInnovations("rebuild")).toEqual(["testInn"]);
        expect(allInnovationIds()).toContain("testInn");
        expect(innovationDef("testInn").income).toEqual({ coins: 2 });

        const s0 = withPlayer(blank(), plains, { vp: 10, tools: 0, coins: 0, innovations: ["testInn"] });
        const afterBonus = innovationBonus(s0, plains, "testInn");
        expect(afterBonus.state.players[plains].vp).toBe(15);
        expect(afterBonus.state.players[plains].tools).toBe(1);

        expect(validateSpecialAction(s0, plains, "innovation:testInn")).toBeNull();
        const afterSpec = applySpecialAction(s0, plains, "innovation:testInn");
        expect(afterSpec.state.players[plains].coins).toBe(3);
        expect(afterSpec.state.players[plains].specialsUsed).toContain("innovation:testInn");
        expect(innovationPassVp(s0, plains)).toBe(4);

        // chronoWorkshopBonus 通用被动触发
        const geo = geometryOf(s0);
        const s1 = withPlayer(withStructure(s0, "C6", plains, "workshop"), plains, { tools: 5, coins: 10 });
        const near = neighbors(geo, "C6").find((h) => s1.hexes[h] !== undefined)!;
        const home = s1.players[plains].homeTerrain;
        const withChrono: GameState = {
            ...s1,
            hexes: { ...s1.hexes, [near]: { ...s1.hexes[near], terrain: home, chrono: plains } },
        };
        const control: GameState = {
            ...s1,
            hexes: { ...s1.hexes, [near]: { ...s1.hexes[near], terrain: home, chrono: undefined } },
        };
        const r1 = applyMove(withChrono, plains, { t: "terraformAndBuild", hex: near, spades: 0, build: true });
        const r0 = applyMove(control, plains, { t: "terraformAndBuild", hex: near, spades: 0, build: true });
        expect(r1.state.players[plains].vp - r0.state.players[plains].vp).toBe(2);
    });

    it("2. 能力板块：登记、onTaken / actionVp / passVp / onSpecial", () => {
        registerCompetency("testComp", {
            id: "testComp",
            pool: "rebuild",
            def: { id: "testComp", scienceBonusLevels: 2 },
            text: { short: "测试能力", text: "测试" },
            onTaken: (state, seat) => ({
                state: withPlayer(state, seat, { coins: state.players[seat].coins + 4 }),
                events: [{ type: "resources", seat, delta: { coins: 4 }, reason: "competencyBonus" }],
            }),
            actionVp: (_state, _seat, e) => (e.type === "built" ? 3 : 0),
            passVp: () => 5,
            onSpecial: (state, seat) => ({
                state: withPlayer(state, seat, { tools: state.players[seat].tools + 2 }),
                events: [{ type: "resources", seat, delta: { tools: 2 }, reason: "specialAction" }],
            }),
        });

        expect(registeredCompetencies("rebuild")).toEqual(["testComp"]);
        expect(allCompetencyIds()).toContain("testComp");
        expect(competencyDef("testComp").scienceBonusLevels).toBe(2);
        expect(competencyHasSpecial("testComp")).toBe(true);

        const s0 = blank();
        const sGrid: GameState = {
            ...withPlayer(s0, plains, { coins: 0, vp: 10, tools: 0, competencies: [] }),
            board: {
                ...s0.board,
                competencyGrid: { ...s0.board.competencyGrid, banking: ["testComp", "tower", "annexes"] },
                competenciesLeft: { ...s0.board.competenciesLeft, testComp: 2 },
            },
            pending: [{ id: "comp-1", seat: plains, kind: "competency", options: ["testComp"] }],
        };
        const taken = applyCompetency(sGrid, plains, "testComp");
        expect(taken.state.players[plains].coins).toBe(4);
        expect(taken.state.players[plains].competencies).toContain("testComp");

        const actState: GameState = { ...taken.state, phase: "actions", pending: [] };
        const scored = actionPoints(actState, [{ type: "built", seat: plains, hex: "C6", structure: "workshop" }]);
        expect(scored.state.players[plains].vp - actState.players[plains].vp).toBeGreaterThanOrEqual(3);

        expect(validateSpecialAction(actState, plains, "competency:testComp")).toBeNull();
        const spec = applySpecialAction(actState, plains, "competency:testComp");
        expect(spec.state.players[plains].tools).toBe(2);

        const passed = applyPass({ ...actState, round: 6 }, plains, null);
        expect(passed.state.players[plains].vp - actState.players[plains].vp).toBeGreaterThanOrEqual(5);
    });

    it("3. 回合奖励板块：登记、onSpecial / onPass 与开局池子隔离", () => {
        registerBonusTile("testBonus", {
            id: "testBonus",
            pool: "rebuild",
            def: { id: "testBonus", income: { coins: 3 } },
            text: { short: "测试奖励", text: "测试", specialLabel: "得 2 分" },
            onSpecial: (state, seat) => ({
                state: withPlayer(state, seat, { vp: state.players[seat].vp + 2 }),
                events: [{ type: "resources", seat, delta: { vp: 2 }, reason: "specialAction" }],
            }),
            onPass: (state, seat) => {
                const p = state.players[seat];
                return {
                    player: { ...p, vp: p.vp + 7 },
                    events: [{ type: "resources", seat, delta: { vp: 7 }, reason: "pass" }],
                    decisions: [],
                };
            },
        });

        expect(registeredBonusTiles("rebuild")).toEqual(["testBonus"]);
        expect(allBonusTileIds()).toContain("testBonus");
        expect(bonusTileDef("testBonus").income).toEqual({ coins: 3 });

        const s0 = withPlayer(blank(), plains, { bonusTile: "testBonus", vp: 10 });
        expect(validateSpecialAction(s0, plains, "bonus:testBonus")).toBeNull();
        const afterSpec = applySpecialAction(s0, plains, "bonus:testBonus");
        expect(afterSpec.state.players[plains].vp).toBe(12);

        const passed = bonusTilePassRewards(s0, plains, "testBonus", "p");
        expect(passed.player.vp).toBe(17);

        // 开局池子隔离：未开 rebuild 不进池，开了进池
        const off = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true } }, "tile-ext-off");
        const on = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, rebuild: true }, "tile-ext-on");
        expect(off.board.draft!.bonusTile).not.toContain("testBonus");
        expect(on.board.draft!.bonusTile).toContain("testBonus");
    });

    it("4. 书本行动：登记、费用查询、validate / apply 与合法动作枚举", () => {
        registerBookAction("testBook", {
            id: "testBook",
            pool: "rebuild",
            cost: 2,
            def: { gain: { coins: 3 } },
            text: { label: "测试书本行动" },
            validate: (state, seat) => (state.players[seat].tools < 1 ? "insufficient-resources" : null),
            apply: (state, seat) => ({
                state: withPlayer(state, seat, { vp: state.players[seat].vp + 4 }),
                events: [{ type: "resources", seat, delta: { vp: 4 }, reason: "bookAction" }],
            }),
        });

        expect(registeredBookActions("rebuild")).toEqual(["testBook"]);
        expect(allBookActionIds()).toContain("testBook");
        expect(bookActionCost("testBook")).toBe(2);
        expect(bookActionDef("testBook").gain).toEqual({ coins: 3 });

        const s0 = blank();
        const withBook: GameState = {
            ...withPlayer(s0, plains, { books: { banking: 2, law: 0, engineering: 0, medicine: 0 }, tools: 0, coins: 0, vp: 10 }),
            board: { ...s0.board, bookActions: ["testBook", "power5", "coins6"] },
        };
        expect(validateBookAction(withBook, plains, "testBook", { banking: 2 })).toBe("insufficient-resources");

        const readyState = withPlayer(withBook, plains, { tools: 1 });
        expect(validateBookAction(readyState, plains, "testBook", { banking: 2 })).toBeNull();
        expect(getLegalMoves(readyState, plains).some((m) => m.t === "bookAction" && m.id === "testBook")).toBe(true);

        const applied = applyBookAction(readyState, plains, "testBook", { banking: 2 });
        expect(applied.state.players[plains].coins).toBe(3);
        expect(applied.state.players[plains].vp).toBe(14);
        expect(applied.state.players[plains].books.banking).toBe(0);
    });

    it("5. 能量行动：登记、池子开关校验、validate / apply 与合法动作枚举", () => {
        registerPowerAction("testPower", {
            id: "testPower",
            pool: "rebuild",
            cost: 5,
            text: { label: "测试能量行动" },
            validate: (state, seat) => (state.players[seat].coins < 2 ? "insufficient-resources" : null),
            apply: (state, seat) => ({
                state: withPlayer(state, seat, { tools: state.players[seat].tools + 3 }),
                events: [{ type: "resources", seat, delta: { tools: 3 }, reason: "powerAction" }],
            }),
        });

        expect(registeredPowerActions("rebuild")).toEqual(["testPower"]);
        expect(allPowerActionIds()).toContain("testPower");
        expect(powerActionBaseCost("testPower")).toBe(5);

        // 未开 rebuild 时拒绝
        const off = withPlayer(blank(false), plains, { power: [0, 0, 5], coins: 5 });
        expect(validatePowerAction(off, plains, "testPower")).toBe("bad-move");

        // 开 rebuild 但未满足自定义 validate 时拒绝
        const poor = withPlayer(blank(true), plains, { power: [0, 0, 5], coins: 1, tools: 0 });
        expect(validatePowerAction(poor, plains, "testPower")).toBe("insufficient-resources");

        // 满足条件后可枚举且正常执行
        const ok = withPlayer(poor, plains, { coins: 2 });
        expect(validatePowerAction(ok, plains, "testPower")).toBeNull();
        expect(getLegalMoves(ok, plains).some((m) => m.t === "powerAction" && m.id === "testPower")).toBe(true);
        const applied = applyPowerAction(ok, plains, "testPower");
        expect(applied.state.players[plains].power).toEqual([5, 0, 0]);
        expect(applied.state.players[plains].tools).toBe(3);
    });

    it("6. clearTileExtensions 清空后恢复官方纯净状态", () => {
        registerInnovation("tmpInn", { id: "tmpInn", pool: "custom", def: { id: "tmpInn" } });
        registerCompetency("tmpComp", { id: "tmpComp", pool: "custom", def: { id: "tmpComp" } });
        registerBonusTile("tmpBonus", { id: "tmpBonus", pool: "custom", def: { id: "tmpBonus", income: {} } });
        registerBookAction("tmpBook", { id: "tmpBook", pool: "custom", cost: 1, def: {} });
        registerPowerAction("tmpPower", { id: "tmpPower", pool: "custom", cost: 3, apply: (state) => ({ state, events: [] }) });

        clearTileExtensions();
        expect(registeredInnovations()).toEqual([]);
        expect(registeredCompetencies()).toEqual([]);
        expect(registeredBonusTiles()).toEqual([]);
        expect(registeredBookActions()).toEqual([]);
        expect(registeredPowerActions()).toEqual([]);
    });
});
