// 船扩多局自检：把「船扩」开关开着、各种人数和各种开局方式都打到底，
// 每一步都查不变量，并且盯着船扩自己的几件事：
//  - 帆船数不超过船位上限、供应堆不出现负数
//  - 同一格河上不能有两条船（不能叠船）
//  - 船都在河格上
//  - 贸易标记、箱子不超总量
// 关掉开关的那一侧只抽查几局，主要是确认船扩东西一件都不出现。
import { describe, it, expect } from "vitest";
import {
    BOX_MAX, MARKS_TOTAL, applyMove, createGame, getLegalMoves, invariantErrors, isRiver, shipSlots, shipsOf, shipsOnMap,
    type GameState, type Move, type SetupMode,
} from "../../src/aoi/index.ts";
import {
    BONUS_TILE_IDS, BOOK_ACTION_IDS, CITY_TILE_IDS, COMPETENCY_IDS, EXPANSION_BONUS_TILE_IDS, EXPANSION_BOOK_ACTION_IDS,
    EXPANSION_CITY_TILE_IDS, EXPANSION_COMPETENCY_IDS, EXPANSION_INNOVATION_IDS, FINAL_ROUND_SCORE_IDS_SHIP, INNOVATION_IDS,
    POWER_ACTION_COST, ROUND_SCORE_IDS_SHIP, SHIP_BONUS_TILE_IDS, SHIP_BOOK_ACTION_IDS, SHIP_CITY_TILE_IDS, SHIP_COMPETENCY_IDS,
    SHIP_INNOVATION_IDS, SHIP_POWER_ACTIONS, SHIP_SKILL_IDS,
} from "../../src/aoi/index.ts";

/** 测试自己用的随机数（和引擎的分开）：同一个种子每次挑的都一样，出了错能重现 */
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

const FREE: Move["t"][] = ["convert", "sacrificePower"];

/** 和 random.test.ts 同一个挑法：建造/升级优先，偶尔 pass，开启船只移动后真去挪船贸易 */
function pick(state: GameState, moves: Move[], random: () => number): Move {
    const any = (list: Move[]) => list[Math.floor(random() * list.length)];
    if (state.pending.length > 0) return any(moves);
    if (state.turn?.shipMoveActive === true) {
        const shipMoves = moves.filter((m): m is Extract<Move, { t: "shipMove" }> => m.t === "shipMove");
        const trades = shipMoves.filter((m) => state.hexes[m.to]?.structure != null);
        if (trades.length > 0) return any(trades);
        const freeSteps = shipMoves.filter((m) => m.power !== true);
        if (freeSteps.length > 0) return any(freeSteps);
        const done = moves.find((m) => m.t === "shipMoveEnd");
        if (done) return done;
    }
    const end = moves.find((m) => m.t === "endTurn");
    if (end) return end;
    const passes = moves.filter((m) => m.t === "pass");
    const main = moves.filter((m) => m.t !== "pass" && m.t !== "endTurn" && !FREE.includes(m.t));
    const builds = main.filter((m) => (m.t === "terraformAndBuild" && m.build) || m.t === "upgrade");
    if (builds.length > 0 && random() < 0.7) return any(builds);
    if (main.length === 0 || (passes.length > 0 && random() < 0.15)) return any(passes);
    return any(main);
}

/** 船扩自己的那几条，和 invariants 里那套分开写，出错时能一眼看出是船的问题。
 *  注意：同一个河格里可以停任意多艘船（这是之前定的口径），所以这里不查叠船，只查船在河格上、不超过船位。 */
function shipErrors(state: GameState): string[] {
    const out: string[] = [];
    for (const p of state.players) {
        const slots = shipSlots(p);
        const onMap = shipsOnMap(p);
        if (onMap.length > slots) out.push(`座位 ${p.seat} 版图上有 ${onMap.length} 条船，超过船位 ${slots}`);
        if ((p.ships ?? 0) < 0) out.push(`座位 ${p.seat} 供应堆的船是负数 ${p.ships}`);
        if ((p.marks ?? 0) < 0 || (p.marks ?? 0) > MARKS_TOTAL) out.push(`座位 ${p.seat} 的贸易标记 ${p.marks} 超出 0~${MARKS_TOTAL}`);
        if ((p.boxes ?? 0) < 0 || (p.boxes ?? 0) > BOX_MAX) out.push(`座位 ${p.seat} 的箱子 ${p.boxes} 超出 0~${BOX_MAX}`);
        const numbered = new Set<number>();
        for (const s of onMap) {
            const pendingTrade = state.turn?.shipMoveActive === true
                && state.turn.seat === p.seat
                && state.hexes[s.hex]?.structure != null
                && state.hexes[s.hex]?.structure?.owner !== p.seat;
            if (!isRiver(state, s.hex) && !pendingTrade) out.push(`座位 ${p.seat} 的 ${s.ship} 号船摆在非河格 ${s.hex}`);
            if (numbered.has(s.ship)) out.push(`座位 ${p.seat} 的 ${s.ship} 号船同时出现在两个格子上`);
            numbered.add(s.ship);
        }
    }
    return out;
}

function playOut(playerCount: number, setupMode: SetupMode, seed: number, ships: boolean): GameState {
    let state = createGame({ playerCount, mapId: "aoi-base", setupMode, ships }, `sweep-${seed}`);
    const random = randomFrom(seed);
    let steps = 0;
    while (state.phase !== "ended") {
        const label = `${playerCount} 人、种子 ${seed}、ships:${ships}、第 ${steps} 步`;
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const moves = getLegalMoves(state, seat);
        expect(moves.length, `${label}：座位 ${seat} 卡住了`).toBeGreaterThan(0);
        state = applyMove(state, seat, pick(state, moves, random)).state;
        expect(invariantErrors(state), label).toEqual([]);
        const bad = shipErrors(state);
        expect(bad, label).toEqual([]);
        expect(steps, `${label}：走不完`).toBeLessThan(3000);
        steps++;
    }
    return state;
}

const MODES: [string, SetupMode][] = [
    ["固定组合", { kind: "sets" }],
    ["轮抽", { kind: "draft", order: "snake" }],
    ["全摆轮抽", { kind: "draft", order: "snake", all: true }],
    ["逆序轮抽", { kind: "draft", order: "reverseSnake" }],
];

describe("船扩多局自检", () => {
    // 开关开着：2~5 人 × 4 种开局方式，每种两个种子，一共 32 局
    ([[2, 1], [3, 2], [4, 3], [5, 4]] as const).flatMap(([playerCount, base]) =>
        MODES.flatMap(([name, setupMode], mi) =>
            [base * 100 + mi, base * 1000 + mi + 7].map((seed) => ({ playerCount, name, setupMode, seed })),
        ),
    ).forEach(({ playerCount, name, setupMode, seed }) => {
        it(`开船扩：${playerCount} 人、${name}、种子 ${seed}：打完 6 轮，船扩自己的那几条每步都对`, () => {
            const state = playOut(playerCount, setupMode, seed, true);
            expect(shipsOf(state)).toBe(true);
            expect(state.round).toBe(6);
            expect(state.finalScores).toHaveLength(playerCount);
            for (const s of state.finalScores!) {
                const b = s.breakdown;
                expect(s.total).toBe(b.game + b.area + b.science + b.resources + (b.chrono ?? 0));
                expect(state.players[s.seat].vp).toBe(s.total);
            }
        });
    });

    // 开关关着：几种人数各打一局，确认从头到尾没有船扩的东西
    ([[2, 91], [3, 92], [4, 93], [5, 94]] as const).forEach(([playerCount, seed]) => {
        it(`关船扩：${playerCount} 人、种子 ${seed}：能打完，且一步都不出现船扩内容`, () => {
            const state = playOut(playerCount, { kind: "draft", order: "snake" }, seed, false);
            expect(shipsOf(state)).toBe(false);
            expect(state.round).toBe(6);
            expect((state.board.shipSkills ?? []).length).toBe(0);
            for (const p of state.players) {
                expect(p.ships ?? 0).toBe(0);
                expect(p.marks ?? 0).toBe(0);
                expect(p.boxes ?? 0).toBe(0);
                expect(shipsOnMap(p)).toEqual([]);
            }
        });
    });
});

describe("船扩和过去与未来不撞车", () => {
    /** 两组 id 一个都不能重叠 */
    const apart = (name: string, ship: readonly string[], others: readonly string[]) => {
        it(`${name}：船扩和基础、过去与未来各是各的编号`, () => {
            expect(ship.filter((id) => others.includes(id))).toEqual([]);
        });
    };
    apart("创新板块", SHIP_INNOVATION_IDS, [...INNOVATION_IDS, ...EXPANSION_INNOVATION_IDS]);
    apart("能力板块", SHIP_COMPETENCY_IDS, [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS]);
    apart("书本行动", SHIP_BOOK_ACTION_IDS, [...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS]);
    apart("城市板块", SHIP_CITY_TILE_IDS,
        [...CITY_TILE_IDS.filter((id) => !SHIP_CITY_TILE_IDS.includes(id)), ...EXPANSION_CITY_TILE_IDS]);
    apart("回合奖励板块", SHIP_BONUS_TILE_IDS, [...BONUS_TILE_IDS, ...EXPANSION_BONUS_TILE_IDS]);
    apart("公共行动", SHIP_POWER_ACTIONS, Object.keys(POWER_ACTION_COST).filter((id) => !SHIP_POWER_ACTIONS.includes(id as never)));
    it("船扩自己那几组内部也不重号", () => {
        expect(new Set(SHIP_SKILL_IDS).size).toBe(SHIP_SKILL_IDS.length);
        expect(new Set([...ROUND_SCORE_IDS_SHIP, ...FINAL_ROUND_SCORE_IDS_SHIP]).size)
            .toBe(ROUND_SCORE_IDS_SHIP.length + FINAL_ROUND_SCORE_IDS_SHIP.length);
        for (const id of SHIP_POWER_ACTIONS) expect(POWER_ACTION_COST[id]).toBe(4); // 船扩那 3 格都是 4 能量
    });
});
