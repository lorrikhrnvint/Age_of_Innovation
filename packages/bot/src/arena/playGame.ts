// 打完一局：每个座位坐一个电脑，一直走到游戏结束。出了错不抛出去，记在结果里（冒烟测试要数有几局出错）。
import {
    applyMove, createGame, getLegalMoves, isSetupPlacement, pickRandomMove, toPublicState, validateMove,
    type GameState, type Move, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import type { Player } from "../player.js";
import { streamFor } from "../random.js";

/** 一局最多走这么多步。实测 4 人局 380 步左右，5 人局也不到 600 步；超过就当卡住了 */
export const MAX_STEPS = 3000;

export interface GameSpec {
    options: SetupOptions;
    /** 种子：开局（引擎的洗牌）、开局阶段的挑选、每个座位的随机数都由它定 */
    seed: number;
    /** lineup[座位] 是坐在这个座位上的电脑 */
    lineup: readonly Player[];
    /**
     * 同一个种子的几局里，这是第几局（配对时用）。每个座位的随机数由"种子 + 第几局 + 座位"定，
     * 所以同一个种子换座位打的几局，电脑的随机数各不一样
     */
    game?: number;
    /**
     * true（默认）：开局阶段（选组合、轮抽、放初始工坊……）不问座位上的电脑，统一用随机电脑、按种子定的随机数挑。
     * 这样同一个种子的几局开局完全一样，只有"谁来走"不一样。
     * false（M9-4，比开局怎么选用）：选组合、轮抽由座位上的电脑自己选；开局摆放（初始工坊等）还是随机放，
     * 和线上"房主替电脑放"一样不归电脑管。随机放用的是这一局自己的一串随机数
     */
    sharedSetup?: boolean;
    /** sharedSetup=false 时，是否允许 placesOwnSetup=true 的电脑自主摆初始工坊（默认 true） */
    ownPlacement?: boolean;
    maxSteps?: number;
}

export interface GameResult {
    /** 终局分，按座位。出错时是 null */
    scores: number[] | null;
    /** 每个座位的派系（开局阶段走完以后的） */
    factions: string[];
    steps: number;
    /** 出错的原因：哪一步、谁、怎么了 */
    error?: string;
}

export function playGame(spec: GameSpec): GameResult {
    const game = spec.game ?? 0;
    const shared = spec.sharedSetup ?? true;
    const max = spec.maxSteps ?? MAX_STEPS;
    const setupRandom = shared ? streamFor(spec.seed, "setup") : streamFor(spec.seed, "place", game);
    const seatRandom = spec.lineup.map((_, seat) => streamFor(spec.seed, "game", game, seat));
    let state: GameState | null = null;
    let steps = 0;
    const factionsOf = (s: GameState | null) => (s?.players ?? []).map((p) => p.faction);
    const fail = (why: string): GameResult => ({ scores: null, factions: factionsOf(state), steps, error: `第 ${steps} 步：${why}` });
    try {
        state = createGame(spec.options, `arena-${spec.seed}`);
        if (spec.lineup.length !== spec.options.playerCount) return fail(`座位上的电脑有 ${spec.lineup.length} 个，人数是 ${spec.options.playerCount}`);
        while (state.phase !== "ended") {
            if (steps >= max) return fail(`走了 ${max} 步还没结束`);
            const seat: Seat | undefined = state.pending[0]?.seat ?? state.turn?.seat;
            if (seat === undefined) return fail("没有人需要操作");
            const moves = getLegalMoves(state, seat);
            if (moves.length === 0) return fail(`座位 ${seat} 一条能走的指令都没有`);
            const canPlaceOwn: boolean = !shared && (spec.ownPlacement ?? true) && spec.lineup[seat].placesOwnSetup === true;
            const neutral: boolean = state.phase === "setup" && (shared || (isSetupPlacement(state) && !canPlaceOwn));
            const move: Move = neutral
                ? pickRandomMove(state, moves, setupRandom)
                : spec.lineup[seat].pick(toPublicState(state), seat, moves, seatRandom[seat]);
            const error = validateMove(state, seat, move);
            if (error !== null) return fail(`座位 ${seat}（${spec.lineup[seat].name}）走的 ${JSON.stringify(move)} 引擎不认：${error}`);
            state = applyMove(state, seat, move).state;
            steps++;
        }
        const scores = state.players.map((p) => state!.finalScores?.find((s) => s.seat === p.seat)?.total ?? p.vp);
        return { scores, factions: factionsOf(state), steps };
    } catch (e) {
        return fail(`出错了：${e instanceof Error ? e.message : String(e)}`);
    }
}
