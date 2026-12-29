// 重放：从开局设置、种子和每一步指令，用引擎把局面重新算出来。
// 引擎是纯函数，同样的开局、同样的种子、同样的指令，算出来的局面一模一样。
import {
    applyMove, createGame, validateMove,
    type FinalScore, type GameState, type Move, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { registerCustomFactions } from "../community.js"; // 带民间派系的存档，要先登记了才能重放
import type { LoggedStep } from "./GameRoom.js";
import type { SavedGame } from "./store.js";

/**
 * 把存档重放成现在的局面和每一步的日志。
 * 某一步引擎不认了（比如改了规则以后读旧存档），抛错，说明是第几步。
 * 传入 saved.contractVersion 让引擎按开局时的规则版本重放，保证老对局回放不受新规则影响
 */
export function replay(saved: SavedGame): { state: GameState; steps: LoggedStep[] } {
    // 这一局用到的自制派系：记录抄在开局设置里，先登记上
    registerCustomFactions(saved.options.customFactions);
    let state = createGame(saved.options, saved.seed, saved.contractVersion);
    const steps: LoggedStep[] = [];
    saved.moves.forEach(({ seat, move, at, auto, takeover, aiPlay }, i) => {
        const error = validateMove(state, seat, move);
        if (error !== null) throw new Error(`存档 ${saved.code} 第 ${i + 1} 步重放失败：${error}`);
        const { state: next, events } = applyMove(state, seat, move);
        steps.push({
            seat, move, events,
            ...(at ? { at } : {}),
            ...(auto ? { auto: true as const } : {}),
            ...(takeover ? { takeover: true as const } : {}),
            ...(aiPlay ? { aiPlay: true as const } : {}),
        });
        state = next;
    });
    return { state, steps };
}

/**
 * 一局打完的对局，导出来给整局回放测试用（test/games 里的 .json 文件，scripts/exportGame.ts 导出）。
 * 和存档差不多，只是不带座位令牌，多了打的时候算出来的终局分
 */
export interface RecordedGame {
    code: string;
    /** 打这局时的接口版本 */
    contractVersion: number;
    options: SetupOptions;
    seed: string;
    moves: { seat: Seat; move: Move }[];
    finalScores: FinalScore[];
}

/** 把一局存档变成导出的对局。这局还没打完时抛错 */
export function recordGame(saved: SavedGame): RecordedGame {
    const { state } = replay(saved);
    if (state.finalScores === null) throw new Error(`${saved.code} 这局还没打完（现在是第 ${state.round} 轮）`);
    return {
        code: saved.code,
        contractVersion: saved.contractVersion,
        options: saved.options,
        seed: saved.seed,
        // 导出的对局给整局回放测试用，不要每一步的时间（不然同一局每次导出都不一样）
        moves: saved.moves.map(({ seat, move }) => ({ seat, move })),
        finalScores: state.finalScores,
    };
}

/** 导出的对局写成 JSON 文本：别的都正常缩进，每一步占一行，几百步也不会太长，出错时好找 */
export function recordedGameJson(game: RecordedGame): string {
    const { moves, ...rest } = game;
    const head = JSON.stringify(rest, null, 2).slice(0, -2); // 去掉最后的 "\n}"
    const lines = moves.map((m) => `    ${JSON.stringify(m)}`).join(",\n");
    return `${head},\n  "moves": [\n${lines}\n  ]\n}\n`;
}