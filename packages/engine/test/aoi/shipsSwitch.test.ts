// 船扩的开关（79 版起写进 SetupOptions.ships）：船扩的全部内容都看这一项，而且开船扩一定同时开过去与未来扩展。
//  - 写了 ships: false：开局的池子里一处船扩内容都没有，玩家也不发帆船 / 贸易标记 / 箱子，船厂升不了，
//    主版图下面那 3 个 4 能量公共行动不存在
//  - 写了 ships: true：扩展一律跟着开（不然船扩的派系、创新板块会缺一半）
//  - 不写（老存档、老测试）：和以前一样当作开着
import { describe, it, expect } from "vitest";
import {
    BONUS_TILE_IDS, BOOK_ACTION_IDS, COMPETENCY_IDS, CITY_TILE_IDS, DISCIPLINES, EXPANSION_BONUS_TILE_IDS,
    EXPANSION_COMPETENCY_IDS, EXPANSION_FACTION_IDS, EXPANSION_INNOVATION_IDS, FACTION_IDS,
    FINAL_ROUND_SCORE_IDS_BASE, INNOVATION_IDS, ROUND_SCORE_IDS_SHIP, FINAL_ROUND_SCORE_IDS_SHIP,
    SHIP_BONUS_TILE_IDS, SHIP_BOOK_ACTION_IDS, SHIP_CITY_TILE_IDS, SHIP_COMPETENCY_IDS, SHIP_INNOVATION_IDS,
    SHIP_POWER_ACTIONS, applyMove, createGame, expansionOf, factionPoolOf, getLegalMoves, invariantErrors,
    shipsEnabled, shipsOf, validateMove, validatePowerAction, validateUpgrade,
    type GameState, type Move, type SetupMode,
} from "../../src/aoi/index.ts";

const draftAll: SetupMode = { kind: "draft", order: "snake", all: true };
const sets: SetupMode = { kind: "sets" };

/** 这局摆上桌的所有内容（开局的池子，不看后面被拿走的） */
function contentOf(state: GameState) {
    const grid = DISCIPLINES.flatMap((d) => state.board.competencyGrid[d]);
    return {
        shipSkills: state.board.shipSkills ?? [],
        innovations: state.board.innovationDisplay.map((s) => s.tile),
        bonuses: state.board.draft?.bonusTile ?? state.board.bonusTiles.map((t) => t.id),
        books: state.board.bookActions,
        roundScores: state.board.roundScores,
        finalRound: state.board.finalRoundScore,
        extraSlots: state.board.extraCompetencySlots ?? [],
        competencies: grid,
        competenciesLeft: state.board.competenciesLeft,
        cityTiles: state.board.cityTilesLeft,
    };
}

/** 船扩的 id 有没有出现在开局摆出来的东西里 */
function shipContentIn(state: GameState): string[] {
    const c = contentOf(state);
    const found: string[] = [];
    const has = (ids: readonly string[], pool: readonly string[], label: string) => {
        const hit = pool.filter((id) => ids.includes(id));
        if (hit.length > 0) found.push(`${label}：${[...new Set(hit)].join("、")}`);
    };
    if (c.shipSkills.length > 0) found.push(`船厂技能板块：${c.shipSkills.join("、")}`);
    has(SHIP_INNOVATION_IDS as readonly string[], c.innovations as readonly string[], "创新板块");
    has(SHIP_BONUS_TILE_IDS as readonly string[], c.bonuses as readonly string[], "回合奖励板块");
    has(SHIP_BOOK_ACTION_IDS as readonly string[], c.books as readonly string[], "书本行动");
    has(ROUND_SCORE_IDS_SHIP as readonly string[], c.roundScores as readonly string[], "回合计分板块");
    if ((FINAL_ROUND_SCORE_IDS_SHIP as readonly string[]).includes(c.finalRound)) found.push(`终局板块：${c.finalRound}`);
    if (c.extraSlots.length > 0) found.push(`额外能力底版：${c.extraSlots.length} 格`);
    has(SHIP_COMPETENCY_IDS as readonly string[], c.competencies as readonly string[], "能力板块");
    has(SHIP_CITY_TILE_IDS as readonly string[], Object.keys(c.cityTiles), "城市板块");
    return found;
}

describe("开关本身", () => {
    it("写了 false 就是关，写了 true 就是开，不写按开着算（51 版及更早的主干老存档恒关）", () => {
        expect(shipsEnabled({ ships: false })).toBe(false);
        expect(shipsEnabled({ ships: true })).toBe(true);
        expect(shipsEnabled({})).toBe(true);
        expect(shipsEnabled({}, 79)).toBe(true);
        expect(shipsEnabled({}, 51)).toBe(false);
        expect(shipsEnabled({ ships: true }, 51)).toBe(false);
    });
    it("船扩开了，扩展一律跟着开（哪怕写了 expansion: false）", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: sets, ships: true, expansion: false }, "ships-on");
        expect(expansionOf(g)).toBe(true);
        expect(shipsOf(g)).toBe(true);
    });
    it("只开扩展、不开船扩是允许的", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: sets, ships: false, expansion: true }, "no-ships-exp");
        expect(expansionOf(g)).toBe(true);
        expect(shipsOf(g)).toBe(false);
    });
    it("开船扩的局，派系池里有扩展的派系", () => {
        const pool = factionPoolOf({ ships: true });
        for (const id of EXPANSION_FACTION_IDS) expect(pool).toContain(id);
        // 不开船扩、不开扩展：只有基础派系
        expect(factionPoolOf({ ships: false })).toEqual(FACTION_IDS);
    });
});

describe("ships: false：一处船扩内容都不出现", () => {
    const cases: [number, SetupMode][] = [
        [2, sets], [3, sets], [4, sets], [5, sets],
        [3, draftAll], [5, draftAll], [2, draftAll], [4, { kind: "draft", order: "reverseSnake" }],
    ];
    for (const [playerCount, setupMode] of cases) {
        const mode = setupMode.kind === "sets" ? "固定组合" : setupMode.all === true ? "全摆轮抽" : "轮抽";
        it(`${playerCount} 人、${mode}：船扩的板块一块都没有`, () => {
            const g = createGame({
                playerCount, mapId: "aoi-base", setupMode, ships: false, expansion: true,
            }, `no-ships-${playerCount}`);
            expect(shipContentIn(g)).toEqual([]);
            expect(g.board.shipSkills).toEqual([]);
        });
    }
    it("回合奖励板块：只有基础的 10 块 + 扩展的 3 块", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: draftAll, ships: false, expansion: true }, "no-ships-bonus");
        expect(g.board.draft!.bonusTile).toHaveLength(BONUS_TILE_IDS.length + EXPANSION_BONUS_TILE_IDS.length);
        for (const id of SHIP_BONUS_TILE_IDS) expect(g.board.draft!.bonusTile).not.toContain(id);
    });
    it("能力板块：展示区只有基础的 12 种，没有额外底版，剩下的 5 种算“这局没有”", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: sets, ships: false, expansion: true }, "no-ships-comp");
        const grid = DISCIPLINES.flatMap((d) => g.board.competencyGrid[d]);
        expect(grid).toHaveLength(COMPETENCY_IDS.length + EXPANSION_COMPETENCY_IDS.length - 5);
        for (const id of SHIP_COMPETENCY_IDS) expect(grid).not.toContain(id);
        expect(g.board.extraCompetencySlots).toEqual([]);
        // 17 种（基础 12 + 扩展 5）里摆 12 种，剩下 5 种；船扩的 7 种一种都没有
        expect(g.board.competenciesOut).toHaveLength(5);
        for (const id of g.board.competenciesOut) {
            expect([...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS]).toContain(id);
        }
    });
    it("书本行动、回合计分板块、终局板块、创新板块、城市板块都是基础的", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: sets, ships: false, expansion: true }, "no-ships-tiles");
        expect(g.board.bookActions).toHaveLength(3);
        for (const id of SHIP_BOOK_ACTION_IDS) expect(g.board.bookActions).not.toContain(id);
        expect(g.board.roundScores).toHaveLength(6);
        for (const id of ROUND_SCORE_IDS_SHIP) expect(g.board.roundScores).not.toContain(id);
        expect(FINAL_ROUND_SCORE_IDS_BASE).toContain(g.board.finalRoundScore);
        expect(INNOVATION_IDS.length + EXPANSION_INNOVATION_IDS.length).toBeGreaterThan(0);
        for (const id of SHIP_INNOVATION_IDS) {
            expect(g.board.innovationDisplay.map((s) => s.tile)).not.toContain(id);
        }
        expect(Object.keys(g.board.cityTilesLeft)).not.toContain("ships");
        expect(Object.keys(g.board.cityTilesLeft)).not.toContain("sailing");
        // 城市板块的 8 种：基础 7 + 扩展 1
        expect(Object.keys(g.board.cityTilesLeft).sort()).toEqual(
            [...CITY_TILE_IDS.filter((id) => !(SHIP_CITY_TILE_IDS as readonly string[]).includes(id)), "unlock"].sort(),
        );
    });
});

describe("ships: false：玩家与行动上也没有船扩", () => {
    /** 开局设置全部走完、第 1 轮轮到某个人做行动的局面 */
    function inGame(): GameState {
        let g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: sets, ships: false, expansion: true }, "no-ships-play");
        for (let i = 0; i < 600; i++) {
            if (g.phase === "actions" && g.turn !== null && g.pending.length === 0) return g;
            const seat = g.pending[0]?.seat ?? g.turn?.seat;
            expect(seat, `第 ${i} 步既没有决策也没有当前回合`).not.toBeUndefined();
            const moves = getLegalMoves(g, seat!);
            expect(moves.length, `第 ${i} 步座位 ${seat} 没有能做的事`).toBeGreaterThan(0);
            g = applyMove(g, seat!, moves[0]).state;
        }
        throw new Error("开局设置走不完");
    }

    it("玩家手上没有帆船、贸易标记、箱子、船厂技能板块", () => {
        const g = inGame();
        for (const p of g.players) {
            expect(p.ships).toBe(0);
            expect(p.marks).toBe(0);
            expect(p.boxes).toBe(0);
            expect(p.shipSkill).toBeUndefined();
            expect(Object.keys(p.shipPos ?? {})).toEqual([]);
        }
    });
    it("主版图下面那 3 个 4 能量公共行动做不了", () => {
        const g = inGame();
        for (const id of SHIP_POWER_ACTIONS) expect(validatePowerAction(g, g.turn!.seat, id)).toBe("bad-move");
    });
    it("船厂升不出来、船只移动、船厂兑换都做不了", () => {
        const g = inGame();
        const seat = g.turn!.seat;
        const guild = Object.entries(g.hexes).find(([, h]) => h.structure?.owner === seat && h.structure.type === "guild");
        if (guild !== undefined) expect(validateUpgrade(g, seat, guild[0] as never, "shipyard")).not.toBeNull();
        for (const move of getLegalMoves(g, seat)) {
            expect(move.t).not.toBe("shipMoveStart");
            expect(move.t).not.toBe("shipExchange");
            if (move.t === "powerAction") expect(SHIP_POWER_ACTIONS).not.toContain(move.id);
            if (move.t === "upgrade") expect(move.to).not.toBe("shipyard");
        }
    });
    it("随机对局从头打到尾：每一步都不出现船扩内容（不变量）", () => {
        let g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: draftAll, ships: false, expansion: true }, "no-ships-random");
        let a = 0x9e3779b9;
        const random = () => {
            a = (a * 1664525 + 1013904223) >>> 0;
            return a / 4294967296;
        };
        let steps = 0;
        while (g.phase !== "ended") {
            const seat = g.pending[0]?.seat ?? g.turn!.seat;
            const moves = getLegalMoves(g, seat);
            expect(moves.length, `第 ${steps} 步座位 ${seat} 卡住了`).toBeGreaterThan(0);
            const move: Move = moves[Math.floor(random() * moves.length)];
            g = applyMove(g, seat, move).state;
            expect(invariantErrors(g), `第 ${steps} 步（${move.t}）之后`).toEqual([]);
            steps++;
            expect(steps).toBeLessThan(3000);
        }
        expect(g.round).toBe(6);
        expect(shipContentIn(g)).toEqual([]);
    });
});

describe("老存档：51 版及更早（主干无船扩）恒关，52~79 版船扩历史存档照旧开", () => {
    it("51 版（main 分支 DIY 宫殿存档）重放：一处船扩内容都不出现", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: draftAll, expansion: true }, "old-51", 51);
        expect(g.contractVersion).toBe(51);
        expect(shipsOf(g)).toBe(false);
        expect(shipContentIn(g)).toEqual([]);
    });
    it("79 版重放：船厂技能板块、船扩的板块都还在", () => {
        const g = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: draftAll }, "old-79", 79);
        expect(g.contractVersion).toBe(79);
        expect(shipsOf(g)).toBe(true);
        expect(g.board.shipSkills!.length).toBeGreaterThan(0);
        expect(g.board.innovationDisplay.some((s) => (SHIP_INNOVATION_IDS as readonly string[]).includes(s.tile))).toBe(true);
        // 老存档里没写 expansion 的，扩展不会因为船扩被带上
        expect(expansionOf(g)).toBe(false);
    });
});

describe("ships: true：船扩内容齐全", () => {
    it("船厂技能板块、船扩创新板块、额外底版、回合奖励板块都摆出来", () => {
        const g = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: draftAll, ships: true }, "ships-all");
        expect(g.board.shipSkills).toHaveLength(10);
        expect(g.board.extraCompetencySlots).toHaveLength(4);
        expect(g.board.draft!.bonusTile).toEqual(
            expect.arrayContaining([...BONUS_TILE_IDS, ...EXPANSION_BONUS_TILE_IDS, ...SHIP_BONUS_TILE_IDS]),
        );
        const tiles = g.board.innovationDisplay.map((s) => s.tile);
        expect(tiles.some((t) => (SHIP_INNOVATION_IDS as readonly string[]).includes(t))).toBe(true);
        // 24 种里用 16 种（12 展示区 + 4 底版），剩下 8 种
        expect(g.board.competenciesOut).toHaveLength(8);
    });
});
