import { describe, it, expect } from "vitest";
import { COMPETENCY_IDS, applyCompetency, type CompetencyId, type GameState } from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const game = turnOf(base, plains);

/**
 * 队列里放一个选能力板块的决策，后面还排着一个别的决策。
 * 顺手把要测的那块牌塞进展示区第一格（它是哪一种、摆在哪一行都不影响这里测的"拿到时立刻生效"）
 */
function choosing(state: GameState, tile: CompetencyId = COMPETENCY_IDS[0]): GameState {
    const grid = state.board.competencyGrid;
    return {
        ...state,
        board: {
            ...state.board,
            competencyGrid: { ...grid, banking: [tile, ...grid.banking.slice(1)] },
            competenciesLeft: { ...state.board.competenciesLeft, [tile]: 1 },
        },
        pending: [
            { id: "c", seat: plains, kind: "competency", options: [...COMPETENCY_IDS] },
            { id: "later", seat: plains, kind: "bookColor", count: 1 },
        ],
    };
}

describe("拿到时立刻生效", () => {
    const s = choosing(game);

    it("1 工具、5 分、2 金币马上加", () => {
        const tile = "bonusToolVpCoins";
        const { state, events } = applyCompetency(choosing(game, tile), plains, tile);
        const before = s.players[plains];
        const after = state.players[plains];
        expect(after.tools - before.tools).toBe(1);
        expect(after.vp - before.vp).toBe(5);
        expect(after.coins - before.coins).toBe(2);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: 1, vp: 5, coins: 2 }, reason: "competencyBonus" });
    });
    it("2 把免费铲子：排一个能顺带建工坊的决策，插在队列最前面", () => {
        const { state } = applyCompetency(choosing(game, "bonusSpades"), plains, "bonusSpades");
        expect(state.pending.map((d) => d.id)).toEqual([`bonusSpades-${s.version}`, "later"]);
        expect(state.pending[0]).toMatchObject({ kind: "spades", spades: 2, canBuild: true });
    });
    it("塔楼：排一个放中立塔楼的决策，插在最前面", () => {
        const { state } = applyCompetency(choosing(game, "tower"), plains, "tower");
        expect(state.pending[0]).toEqual({ id: `tower-${s.version}`, seat: plains, kind: "neutralBuilding", structure: "tower" });
        expect(state.pending[1].id).toBe("later");
    });
    it("附楼：手上多 2 个附楼，不排决策", () => {
        const { state } = applyCompetency(choosing(game, "annexes"), plains, "annexes");
        expect(state.players[plains].annexes).toBe(2);
        expect(state.pending.map((d) => d.id)).toEqual(["later"]);
    });
    it("别的板块拿到时只有学科奖励", () => {
        const { state } = applyCompetency(choosing(game, "passCityVp"), plains, "passCityVp");
        expect(state.players[plains].tools).toBe(s.players[plains].tools);
        expect(state.pending.map((d) => d.id)).toEqual(["later"]);
    });
});