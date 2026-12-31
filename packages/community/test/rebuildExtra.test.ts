// 「拆城与重建」第二批：7 块回合奖励板块（21~27）、7 块能力板块（25~31）、9 个书本行动（13~21）、
// 3 个公共行动，以及 85 版起的两条开关规则（和船扩互斥、强制带上过去与未来）。
// 第一批（创新板块 27~35）见 rebuild.test.ts。
import { beforeAll, describe, expect, it } from "vitest";
import {
    SHIP_BONUS_TILE_IDS, SHIP_COMPETENCY_IDS, allBonusTileIds, allCompetencyIds,
    applyBookAction, applyBonusSwap, applyCityTileCopy, applyPowerAction, bonusTileDef, bonusTilePassRewards,
    competencyDef, createGame, expansionEnabled, geometryOf, neighbors, powerActionBaseCost, shipsEnabled,
    validateBonusSwap, validateBookAction, validateMove,
    type GameState,
} from "@aoi/engine/aoi";
import {
    REBUILD_BONUS_TILE_IDS, REBUILD_BOOK_ACTION_IDS, REBUILD_COMPETENCY_IDS, REBUILD_POWER_ACTIONS,
    registerCommunity, sailingSkipConditions, spadeSkipConditions,
} from "../src/index.js";
import { answerAll, draftGame, placeAll, turnOf, withPlayer, withStructure } from "./helpers.js";

beforeAll(() => {
    registerCommunity();
});

const base = (() => {
    registerCommunity();
    return answerAll(placeAll(draftGame(
        [
            { faction: "philosophers", planning: "plains" },
            { faction: "navigators", planning: "swamp" },
            { faction: "blessed", planning: "forest" },
        ],
        { rebuild: true },
        "rebuild-extra-base",
    )).state).state;
})();
const plains = 0;

/** 清空版图、清空决策队列，轮到平原那位，并且把扩展开关写成拆城 */
function blank(overrides: Partial<GameState["options"]> = {}): GameState {
    const hexes = Object.fromEntries(Object.entries(base.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [], chrono: undefined, travel: undefined }]));
    const s: GameState = {
        ...base,
        options: { ...base.options, rebuild: true, expansion: true, ships: false, ...overrides },
        hexes,
        bridges: [],
        // 拆城扩的书本行动都翻开（测试里不洗牌）
        board: { ...base.board, bookActions: [...base.board.bookActions, ...REBUILD_BOOK_ACTION_IDS] },
        pending: [],
    };
    return turnOf(s, plains);
}
/** 四门学科的书，只有一门非零（withPlayer 要求整份记录） */
function booksOf(banking: number, law = 0, engineering = 0, medicine = 0) {
    return { banking, law, engineering, medicine };
}

describe("85 版的两条开关规则", () => {
    it("拆城与船扩互斥：开了拆城，船扩一律不算开", () => {
        expect(shipsEnabled({ rebuild: true, ships: true })).toBe(false);
        expect(shipsEnabled({ rebuild: true, ships: false })).toBe(false);
        expect(shipsEnabled({ ships: true })).toBe(true);
    });
    it("拆城强制带上过去与未来；只开过去与未来是允许的", () => {
        expect(expansionEnabled({ rebuild: true })).toBe(true);
        expect(expansionEnabled({ expansion: true })).toBe(true);
        expect(expansionEnabled({})).toBe(false);
    });
});

describe("内容池：只有开了拆城才进来", () => {
    it("7 块回合奖励板块连号 21~27，且不撞船扩那 7 块", () => {
        expect([...REBUILD_BONUS_TILE_IDS]).toEqual([
            "rebuildGuildScore", "rebuildBigBooks", "rebuildSailingPass", "rebuildCityScore",
            "rebuildSettlementPass", "rebuildPublicBean", "rebuildInnovationDiscount",
        ]);
        for (const id of REBUILD_BONUS_TILE_IDS) expect((SHIP_BONUS_TILE_IDS as readonly string[])).not.toContain(id);
        const all = allBonusTileIds();
        expect(new Set(all).size).toBe(all.length);
    });
    it("7 块能力板块连号 25~31，都已登记进引擎，也不撞船扩那 7 块", () => {
        expect([...REBUILD_COMPETENCY_IDS]).toEqual([
            "rebuildButtonSpade", "rebuildFaith4", "rebuildBonusSwap", "rebuildExtraRoundScore",
            "rebuildNearbyScore", "rebuildSpadeSkip", "rebuildSailingSkip",
        ]);
        const all = allCompetencyIds();
        for (const id of REBUILD_COMPETENCY_IDS) {
            expect(competencyDef(id).id).toBe(id);
            expect((SHIP_COMPETENCY_IDS as readonly string[])).not.toContain(id);
            expect(all.filter((x) => x === id)).toHaveLength(1);
        }
    });
    it("9 个书本行动、3 个公共行动都在，费用照牌面", () => {
        expect([...REBUILD_BOOK_ACTION_IDS]).toHaveLength(9);
        expect([...REBUILD_POWER_ACTIONS]).toEqual(["rebuildBridge4", "rebuildSailing6", "rebuildCompetency6"]);
        expect(powerActionBaseCost("rebuildBridge4")).toBe(4);
        expect(powerActionBaseCost("rebuildSailing6")).toBe(6);
        expect(powerActionBaseCost("rebuildCompetency6")).toBe(6);
    });
    it("不写 rebuild 时这 7 块回合奖励板块洗不进这一局，写了才进", () => {
        const off = createGame({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true } }, "rb2-off");
        expect(off.board.draft!.bonusTile.some((id) => (REBUILD_BONUS_TILE_IDS as readonly string[]).includes(id))).toBe(false);
        const on = createGame({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, rebuild: true }, "rb2-on");
        expect(on.board.draft!.bonusTile.filter((id) => (REBUILD_BONUS_TILE_IDS as readonly string[]).includes(id))).toHaveLength(7);
    });
});

describe("书本行动", () => {
    it("13 号：科学版图上的常驻学者每名 1 分", () => {
        const s0 = blank();
        const s1 = withPlayer(s0, plains, { books: booksOf(1), vp: 20 });
        const bonus = {
            ...s1,
            board: { ...s1.board, scholarSpaces: { ...s1.board.scholarSpaces, banking: [plains, plains, null, null, null, null] } },
        };
        const { state } = applyBookAction(bonus, plains, "rebuildScholarVp", { banking: 1 });
        expect(state.players[plains].vp).toBe(22);
        expect(state.players[plains].books.banking).toBe(0);
    });
    it("15 号：航海轨每级、改造轨每级各 1 分 1 金币（临时航海、能力板块 +1 不算）", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { books: booksOf(2), sailing: 2, terraforming: 1, coins: 3, vp: 10 });
        const { state } = applyBookAction(s, plains, "rebuildTrackVp", { banking: 2 });
        expect(state.players[plains].vp).toBe(13);
        expect(state.players[plains].coins).toBe(6);
    });
    it("19 号：领「牌面分数 -2」和它的资源，不拿钥匙", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { books: booksOf(3), cityTiles: ["coins"] });
        const err = validateBookAction(s, plains, "rebuildCityCopy", { banking: 3 });
        expect(err).toBeNull();
        const { state } = applyBookAction(s, plains, "rebuildCityCopy", { banking: 3 });
        const d = state.pending[0];
        expect(d.kind).toBe("cityTileCopy");
        if (d.kind !== "cityTileCopy") return;
        expect(d.minus).toBe(2);
        const { state: after } = applyCityTileCopy(state, plains, "coins");
        expect(after.players[plains].cityTiles).toEqual(["coins"]);
        expect(after.players[plains].keys ?? 0).toBe(s.players[plains].keys ?? 0);
    });
    it("20 号：1 工具 + 三门各不相同的学科各前进 1 级（同一门不能重复点）", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { books: booksOf(2), tools: 1 });
        const { state } = applyBookAction(s, plains, "rebuildToolThree", { banking: 2 });
        expect(state.players[plains].tools).toBe(2);
        expect(state.pending[0].kind).toBe("scienceThree");
        const d = state.pending[0];
        expect(d.kind).toBe("scienceThree");
        const dup = validateMove(state, plains, { t: "decide", id: d.id, choice: { kind: "scienceThree", disciplines: ["banking", "banking", "law"] as never } });
        expect(dup).toBe("invalid-choice");
        const ok = validateMove(state, plains, { t: "decide", id: d.id, choice: { kind: "scienceThree", disciplines: ["banking", "law", "medicine"] } });
        expect(ok).toBeNull();
    });
});

describe("回合奖励板块与能力板块", () => {
    it("23 号：pass 时每 1 级航行 3 分（船扩的内容不在这局，能力板块的 +1 不算）", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { sailing: 2, vp: 0 });
        const r = bonusTilePassRewards(s, plains, "rebuildSailingPass", "t");
        expect(r.player.vp).toBe(6);
        expect(bonusTileDef("rebuildSailingPass").income).toEqual({ coins: 2 });
    });
    it("25 号：每个聚落 1 分（自己的建筑连成的群，中立也算）", () => {
        const s0 = blank();
        const hexes = Object.keys(s0.hexes).filter((h) => s0.hexes[h].terrain !== "lake");
        const a = hexes[0];
        const far = hexes.find((h) => h !== a && !isNeighbor(s0, a, h))!;
        const s = withStructure(withPlayer(s0, plains, { vp: 0 }), a, plains, "workshop");
        const s2 = withStructure(s, far, plains, "workshop");
        const r = bonusTilePassRewards(s2, plains, "rebuildSettlementPass", "t");
        expect(r.player.vp).toBe(2);
    });
    it("27 号：拿到时手上的板块与公共区交换，旧板块的 pass 奖励照结算、新板块收入当场领", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { bonusTile: "rebuildSailingPass", sailing: 1, vp: 0, coins: 0 });
        const board = {
            ...s.board,
            bonusTiles: [{ id: "coins6" as const, coins: 0 }],
        };
        const s1: GameState = {
            ...s, board,
            pending: [{ id: "swap-1", seat: plains, kind: "bonusSwap", options: ["coins6"] }],
        };
        expect(validateBonusSwap(s1, plains, "coins6")).toBeNull();
        const { state } = applyBonusSwap(s1, plains, "coins6");
        expect(state.players[plains].vp).toBe(3);
        expect(state.players[plains].coins).toBe(6);
        expect(state.players[plains].bonusTile).toBe("coins6");
        expect(state.board.bonusTiles[0].id).toBe("rebuildSailingPass");
    });
    it("30 / 31 号：跳过时每条条件 2 分", () => {
        const s0 = blank();
        const hexes = Object.keys(s0.hexes).filter((h) => s0.hexes[h].terrain !== "lake").slice(0, 3);
        let s = withStructure(withStructure(s0, hexes[0], plains, "university"), hexes[1], plains, "university");
        s = withStructure(s, hexes[2], plains, "school");
        s = withPlayer(s, plains, { terraforming: 2, innovations: ["colleges", "census"] });
        s = { ...s, board: { ...s.board, scholarSpaces: { ...s.board.scholarSpaces, banking: [plains, plains, plains, plains, null, null] } } };
        expect(spadeSkipConditions(s, plains)).toBe(4);
        expect(sailingSkipConditions(s, plains)).toBe(1);
    });
});

describe("公共行动", () => {
    it("6 能量：退还 1 个学者，拿一块能力板块（不领那格的学科和书）", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { scholars: 2, power: [0, 0, 6], competencies: [] });
        const { state } = applyPowerAction(s, plains, "rebuildCompetency6");
        expect(state.players[plains].scholars).toBe(1);
        expect(state.players[plains].scholarsInSupply).toBe(s.players[plains].scholarsInSupply + 1);
        const d = state.pending[0];
        expect(d.kind).toBe("competency");
        if (d.kind !== "competency") return;
        expect(d.plain).toBe(true);
    });
    it("学者一个都没有时不能做", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { scholars: 0, power: [0, 0, 6] });
        expect(validateMove(s, plains, { t: "powerAction", id: "rebuildCompetency6" })).toBe("insufficient-resources");
    });
});

function isNeighbor(s: GameState, a: string, b: string): boolean {
    return neighbors(geometryOf(s), a as never).includes(b as never);
}
