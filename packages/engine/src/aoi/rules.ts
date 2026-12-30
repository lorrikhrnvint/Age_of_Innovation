// 开局的两项大开关：船扩、过去与未来扩展。79 版起写在 SetupOptions 里（ships / expansion）。
//
// 规则（玩家 12-26 定）：
//  - 船扩的全部内容都看 ships：写了 false 就没有一处船扩内容，不写（老存档、老测试）当作开着
//  - 开船扩必须同时开过去与未来扩展：写了 ships: true 的局，extension 一律按 true 算
//  - 反过来没有强制：只开扩展、不开船扩是允许的（官方的"过去与未来"本来就不带船）
//
// 为什么按 contractVersion 判：79 版以前的存档里根本没有 ships 这一项，那时候船扩是恒开的。
// 重放这些老对局时必须照旧（不然同一个存档读出来会凭空少掉一堆板块），所以老版本一律算开着。
import { CONTRACT_VERSION, type GameState, type SetupOptions } from "./types.js";

/** 船扩最早进入本分支的版本（51 及以前是主干的老存档，当时完全没有船扩） */
export const SHIPS_FIRST_CONTRACT = 52;

/** 船扩开关从这一版开始生效（52~79 版没有 ships 这一项，那时候船扩在分支上恒开） */
export const SHIPS_CONTRACT = 80;

/** 这一局开不开船扩：51 及更早的老存档一律关；52~79 版恒开；80 版起看 options.ships（写了 false 才是关） */
export function shipsEnabled(
    options: Pick<SetupOptions, "ships" | "rebuild">,
    contractVersion = CONTRACT_VERSION,
): boolean {
    // 拆城与重建和船扩互斥（85 版起，玩家定的）：开了拆城扩的局一律没有船扩内容
    if (options.rebuild === true) return false;
    if (contractVersion < SHIPS_FIRST_CONTRACT) return false;
    return contractVersion >= SHIPS_CONTRACT ? options.ships !== false : true;
}

/** 这一局开不开过去与未来扩展：写了 expansion 就开了；另外开了船扩、拆城扩的局一定要开扩展 */
export function expansionEnabled(
    options: Pick<SetupOptions, "expansion" | "ships" | "rebuild">,
    contractVersion = CONTRACT_VERSION,
): boolean {
    if (options.expansion === true) return true;
    // 拆城与重建必须和过去与未来一起开（单向：只开过去与未来是允许的）
    if (options.rebuild === true) return true;
    // 老版本没有 ships 这一项，不能拿它把扩展带上
    return contractVersion >= SHIPS_CONTRACT && options.ships === true;
}

/** 局面上的船扩开没开（79 版以前的存档照旧算开着） */
export function shipsOf(state: Pick<GameState, "options" | "contractVersion">): boolean {
    return shipsEnabled(state.options, state.contractVersion ?? CONTRACT_VERSION);
}

/** 局面上的过去与未来扩展开没开 */
export function expansionOf(state: Pick<GameState, "options" | "contractVersion">): boolean {
    return expansionEnabled(state.options, state.contractVersion ?? CONTRACT_VERSION);
}

/**
 * 拆城与重建扩展（自制，82 版起）：只看 options.rebuild，写了 true 才开。
 * 85 版起和船扩互斥、并且强制带上过去与未来扩展（见上面的 shipsEnabled / expansionEnabled）；
 * 老存档里没有这一项，一律算关着，所以重放出来和当时一样
 */
export function rebuildEnabled(options: Pick<SetupOptions, "rebuild">): boolean {
    return options.rebuild === true;
}

/** 局面上的拆城与重建扩展开没开 */
export function rebuildOf(state: Pick<GameState, "options">): boolean {
    return rebuildEnabled(state.options);
}
