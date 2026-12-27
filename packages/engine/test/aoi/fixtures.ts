// 测试用的小工具：快速开出一局固定的游戏，并且可以随手改状态。
// 文件名不以 .test.ts 结尾，vitest 不会把它当成测试来跑，只给别的测试文件导入。
import {
    advance, applyDock, applyInitialWorkshop, applyMove, applyPickSet, createGame,
    type BuildingType, type StructureType, type GameState, type HexId, type PlayerState, type Seat, type SetupSet, type Terrain,
} from "../../src/aoi/index.ts";

/** 7 组固定组合：前 3 组是平原、沼泽、森林，都没有开局要选的东西 */
const SETS: Omit<SetupSet, "id" | "takenBy">[] = [
    { planning: "plains", faction: "philosophers", bonusTile: "coins6" },
    { planning: "swamp", faction: "navigators", bonusTile: "guildBuild" },
    { planning: "forest", faction: "blessed", bonusTile: "levelAction" },
    { planning: "lake", faction: "lizards", bonusTile: "scholarSend" },
    { planning: "desert", faction: "moles", bonusTile: "spadeAction" },
    { planning: "wasteland", faction: "goblins", bonusTile: "schoolsPass" },
    { planning: "mountain", faction: "omar", bonusTile: "bridgeAction" },
];

/**
 * 初始工坊放在哪：C6（平原）、C7（沼泽）、B6（森林）三格两两相邻，方便测吸能；
 * 每人另一个工坊放在远处。
 */
const START: Partial<Record<Terrain, HexId[]>> = {
    plains: ["C6", "E1"],
    swamp: ["C7", "A10"],
    forest: ["B6", "I1"],
    desert: ["D5", "A12"],
    wasteland: ["A6", "C1"],
    lake: ["G1", "H10"],
};

/**
 * 回合计分板块钉死在"74 版以前那 12 块池子里、同一个种子洗出来的"那一组：
 * 老测试的期望分都是照着这一组写的。顺便也把终局板块钉成当时那 4 块里挑出来的那块。
 * （不钉的话，池子一涨、洗牌一变，测试里的分数就跟着漂）
 */
function legacyBoard(base: GameState, playerCount: number): Pick<GameState["board"], "roundScores" | "finalRoundScore"> {
    const old = createGame({ playerCount, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m14", 74);
    return { roundScores: old.board.roundScores, finalRoundScore: old.board.finalRoundScore };
}

/**
 * 开出一局游戏：选组合 → 放初始工坊 → 第 1 轮收入，停在行动阶段第一个人的回合。
 * picks 是依次选的组合编号，选几个就是几人局（不写是 3 人局）；选了荒地（5）、沙漠（4）的话，停在开局决策那里
 */
export function readyGame(picks: number[] = [0, 1, 2]): GameState {
    const base = createGame({ playerCount: picks.length, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m14");
    let state: GameState = {
        ...base,
        board: { ...base.board, ...legacyBoard(base, picks.length), setupSets: SETS.map((s, i) => ({ ...s, id: i, takenBy: null })) },
    };
    for (const id of picks) state = applyPickSet(state, state.pending[0].seat, id);
    const placed: Record<number, number> = {};
    while (state.phase === "setup") {
        // 船扩：开局先按行动顺序各挑一块船厂技能板块（测试里一律挑第一个）
        if (state.pending[0]?.kind === "shipSkill") {
            state = settleShipSkills(state);
            continue;
        }
        const seat = state.pending[0].seat;
        const k = placed[seat] ?? 0;
        placed[seat] = k + 1;
        state = applyInitialWorkshop(state, seat, START[state.players[seat].homeTerrain]![k]);
    }
    // 船扩：开局放完初始建筑，每人要自己挑一座临河建筑压码头标记（dock 决策）。测试里一律挑第一个
    // 船厂技能板块（船扩）也在开局挑：这里挑完就摘掉，让别的测试和以前一样不受它影响；
    // 要测板块效果的用例自己写 p.shipSkill
    const settled = settleDocks(state);
    // 船厂技能板块（船扩）也在开局挑：挑完就摘掉，让别的测试和以前一样不受它影响（收入阶段的船、书也不发）；
    // 要测板块效果的用例自己写 p.shipSkill
    const bare = { ...settled, players: settled.players.map((p) => ({ ...p, shipSkill: undefined })) };
    return advance(bare);
}

/**
 * 船扩：把"选船厂技能板块"的决策都按第一个选项回掉（测试里一律这么办）。
 * 没有这类决策时原样返回
 */
export function settleShipSkills(state: GameState): GameState {
    let next = state;
    while (next.pending[0]?.kind === "shipSkill") {
        const d = next.pending[0];
        next = applyMove(next, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: d.options[0] } }).state;
    }
    return next;
}

/**
 * 船扩：把开局"每人自己挑一座临河建筑压码头标记"的决策都按第一个选项回掉（测试里一律这么办）。
 * 没有这类决策时原样返回
 */
export function settleDocks(state: GameState): GameState {
    let next = settleShipSkills(state);
    while (next.pending[0]?.kind === "dock") {
        const dock = next.pending[0];
        next = applyDock(next, dock.seat, dock.options[0]).state;
    }
    return next;
}

/** 打开"DIY 平衡"开关（创新板块用 DIY 版的数值） */
export function withDiy(state: GameState): GameState {
    return { ...state, options: { ...state.options, diyBalance: true } };
}

/** 打开"DIY 平衡"开关，和新开的局一样两项都开（板块也用 DIY 版的数值） */
export function withDiyTiles(state: GameState): GameState {
    return { ...state, options: { ...state.options, diyBalance: true, diyTiles: true } };
}

/** 家园地形是 terrain 的那位玩家的座位号 */
export function seatOf(state: GameState, terrain: Terrain): Seat {
    return state.players.find((p) => p.homeTerrain === terrain)!.seat;
}

/** 改某位玩家的几个字段 */
export function withPlayer(state: GameState, seat: Seat, overrides: Partial<PlayerState>): GameState {
    return { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ...overrides } : p)) };
}

/** 直接轮到某位玩家（跳过前面的人） */
export function turnOf(state: GameState, seat: Seat): GameState {
    return { ...state, turn: { seat, mainActionDone: false, builtHexes: [] } };
}

/** 直接在一格上放（或换成）某位玩家的建筑 */
export function withStructure(state: GameState, hex: HexId, owner: Seat, type: StructureType): GameState {
    return {
        ...state,
        hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: { owner, type, neutral: false, annex: false, city: null } } },
    };
}