// 一轮的流程：I 收入 → II 行动（轮流，直到所有人 pass）→ III 科学奖励和整理 → 下一轮。
// 第 6 轮没有第 III 步，所有人 pass 以后游戏结束（终局计分在 M1-8）。
// 每执行完一条指令，applyMove 都调用 autoAdvance：没有人需要做决定的时候，游戏自己往下走。
import { LAST_ROUND } from "./constants.js";
import { ROUND_SCORE_TILES } from "./content/roundScores.js";
import { competencyScienceBonusLevels } from "./content/competencies.js";
import { roundStartHooks, modified } from "./extension.js";
import { palaceAfterScienceBonusHooks, palaceRoundStartHooks } from "./palaceExtension.js";
import { factionOf } from "./faction.js";
import { endGame } from "./final.js";
import { futuristIncome } from "./futurist.js";
import { collectIncome, incomeOf } from "./income.js";
import { gainResources, scaleBundle } from "./resources.js";
import { shipDecisions } from "./shipSkills.js";
import { advanceTrackFree } from "./tracks.js";
import type { Applied } from "./turn.js";
import { CONTRACT_VERSION, type Decision, type GameEvent, type GameState, type PlayerState, type ResourceBundle, type Seat } from "./types.js";

/**
 * 收入阶段：所有人拿收入，然后开始行动阶段，轮到行动顺序第一个人。
 * 收入里有要选的东西（任选颜色的书、任选学科前进）时，先停在收入阶段，等大家选完再开始行动阶段：
 * 这些选择属于第 I 阶段，学科前进不算回合计分板块的行动分。
 * 停下来的时候 turn 已经填好了，autoAdvance 靠这个知道"收入已经拿过了"。
 */
export function startRound(original: GameState): Applied {
    // 登记的派系（M7-1）、登记的宫殿：每轮开始、发收入之前先叫模块；没登记时原样返回
    const hooked = roundStartHooks(original);
    const palaceHooked = palaceRoundStartHooks(hooked.state);
    const state = palaceHooked.state;
    const events: GameEvent[] = [{ type: "phase", round: state.round, phase: "income" }, ...hooked.events, ...palaceHooked.events];
    // 双人局：第 6 轮开始时翻开区域计分板块
    const neutral = state.board.neutral;
    if (neutral !== null && state.round === LAST_ROUND) events.push({ type: "areaTileRevealed", area: neutral.area! });
    // 兼容老对局（contractVersion < 50）：以前按座位号顺序发收入事件，50 起按本轮行动顺序（turnOrder）结算
    const byTurnOrder = (state.contractVersion ?? CONTRACT_VERSION) >= 50;
    const order = byTurnOrder && state.turnOrder !== undefined
        ? state.turnOrder
        : state.players.map((p) => p.seat);
    for (const seat of order) {
        const p = state.players[seat];
        const income = incomeOf(p, state.options, state.bridges, state.hexes);
        if (Object.keys(income).length > 0) events.push({ type: "resources", seat: p.seat, delta: income, reason: "income" });
        const special = futuristIncome(p, state.round); // 未来人第 2、4、6 轮的收入板块
        if (Object.keys(special).length > 0) events.push({ type: "resources", seat: p.seat, delta: special, reason: "futuristIncome" });
    }
    const collected: GameState = {
        ...collectIncome(state),
        turn: { seat: state.turnOrder[0], mainActionDone: false, builtHexes: [] },
    };
    if (collected.pending.length > 0) return { state: collected, events };
    const begun = beginActions(collected);
    return { state: begun.state, events: [...events, ...begun.events] };
}

/** 收入拿完了、收入阶段的选择也做完了：进入行动阶段 */
export function beginActions(state: GameState): Applied {
    return {
        state: { ...state, phase: "actions" },
        events: [{ type: "phase", round: state.round, phase: "actions" }, { type: "turn", seat: state.turn!.seat }],
    };
}

/**
 * seat 这一轮的科学奖励：回合计分板块右半边的奖励，乘上学科等级里有几个 per。铲子单独拿出来。
 * 船扩的 4 块还给帆船（ships）、免费航海等级（sailing），这两种不是资源，单独返回（0 就不写这一项）。
 * 圣者算的时候学科等级当作高几级（超过 12 级也照算）。
 * round、extraLevels 不传就是这一轮、派系的 scienceBonusLevels（和以前一样）；
 * 圣者 pyc 的特殊行动传它要拿的那一轮、高几级
 */
export function scienceBonusOf(
    state: GameState, seat: Seat, round = state.round,
    givenLevels?: number,
): { gain: ResourceBundle; spades: number; ships?: number; sailing?: number } {
    const { discipline, per, reward, ships, sailing } = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
    const p = state.players[seat];
    // 登记的派系可以改这一轮这门学科的等级（博物学家：视为降 2 级）。等级不会低于 0。
    // 只在走默认算法（轮末科学奖励）时改；调用方自己定了 extraLevels 的（圣者特殊行动）照它给的算
    const bonus = givenLevels !== undefined
        ? givenLevels
        : modified("scienceBonusLevels", p, (factionOf(state, seat).scienceBonusLevels ?? 0) + competencyScienceBonusLevels(p),
            { state, player: p, discipline, round });
    const level = Math.max(0, p.science[discipline] + bonus);
    const times = Math.max(0, Math.floor(level / per));
    const { spades, ...gain } = scaleBundle(reward, times);
    return {
        gain, spades: spades ?? 0,
        ...(ships !== undefined ? { ships: ships * times } : {}),
        ...(sailing !== undefined ? { sailing: sailing * times } : {}),
    };
}

/**
 * 所有人都 pass 了、队列也空了：这一轮的行动阶段结束。第 6 轮直接结束游戏。第 1~5 轮：
 *  1. 科学奖励：按下一轮的行动顺序，每人拿回合计分板块右半边的奖励。
 *     铲子排成"免费铲子"决策（不能建工坊），任选颜色的书排成选颜色的决策
 *  2. 能量行动、书本行动、特殊行动的"本轮已用"清掉
 *  3. 场上每块回合奖励板块上放 1 金币
 */
export function endActions(state: GameState): Applied {
    if (state.round === LAST_ROUND) return endGame(state);
    const events: GameEvent[] = [{ type: "phase", round: state.round, phase: "scienceBonus" }];
    const pending: Decision[] = [...state.pending];
    let players: PlayerState[] = state.players;
    for (const seat of state.nextTurnOrder) {
        // 圣者 pyc：学科奖励用特殊行动拿，轮末不再发（别的派系没有这一项，照常发）
        if (factionOf(state, seat).scienceBonusAction !== undefined) continue;
        const { gain, spades, ships, sailing } = scienceBonusOf(state, seat);
        const { player, bookChoices } = gainResources(players[seat], gain);
        players = players.map((q) => (q.seat === seat ? player : q));
        if (Object.keys(gain).length > 0) events.push({ type: "resources", seat, delta: gain, reason: "scienceBonus" });
        if (bookChoices > 0) {
            pending.push({ id: `science-${state.round}-${seat}-books`, seat, kind: "bookColor", count: bookChoices });
        }
        if (spades > 0) {
            pending.push({ id: `science-${state.round}-${seat}`, seat, kind: "spades", spades, canBuild: false });
        }
        // 船扩：免费航海等级（银行每 6 级 1 级）。照常拿航行轨新格子的奖励，到顶就停
        if (sailing !== undefined && sailing > 0) {
            const id = `science-${state.round}-${seat}-sailing`;
            const stepped = advanceTrackFree({ ...state, players, pending }, seat, "sailing", sailing, id);
            const books = stepped.state.pending.find((d) => d.id === id);
            players = stepped.state.players;
            events.push(...stepped.events);
            // 轨上的书是在行动里拿的，会插到队首；这里是轮末按顺位一个个结算，所以挪到队尾，不抢前面玩家排好的决策
            if (books !== undefined) pending.push(books);
        }
        // 船扩：科学奖励给的帆船（医学 / 法律每 4 级 1 艘）。一艘一个"放哪个河格"的决策，
        // 按 state.nextTurnOrder（跳过以后的顺位）一个个排，摆不出来就一艘也没有
        if (ships !== undefined && ships > 0) {
            pending.push(...shipDecisions({ ...state, players, pending }, seat, ships, `science-${state.round}-${seat}-ship`));
        }
    }
    const ended: GameState = {
        ...state,
        phase: "scienceBonus",
        players: players.map((p): PlayerState => ({ ...p, specialsUsed: [] })),
        pending,
        board: {
            ...state.board,
            powerActionsUsed: [],
            bookActionsUsed: [],
            bonusTiles: state.board.bonusTiles.map((t) => ({ ...t, coins: t.coins + 1 })),
        },
    };
    const afterBonus = palaceAfterScienceBonusHooks(state, ended);
    return {
        state: afterBonus.state,
        events: [...events, ...afterBonus.events],
    };
}

/** 科学奖励的决策都处理完了：进入下一轮的收入阶段。行动顺序按上一轮 pass 的先后 */
export function nextRound(state: GameState): GameState {
    return {
        ...state,
        round: state.round + 1,
        phase: "income",
        turnOrder: state.nextTurnOrder,
        nextTurnOrder: [],
        players: state.players.map((p) => ({ ...p, passed: false })),
    };
}

/**
 * 自动推进：队列空了的时候，游戏自己往下走，直到需要有人做决定或者行动：
 *  - 收入阶段，还没拿收入（turn 是 null）→ 拿收入，开始行动阶段
 *  - 收入阶段，收入拿过了（turn 已经填好）→ 开始行动阶段
 *  - 行动阶段，所有人都 pass 了（turn 是 null）→ 科学奖励和整理；第 6 轮游戏结束
 *  - 科学奖励阶段 → 下一轮的收入阶段
 * 什么都不用做时，原样返回传进来的 state
 */
export function autoAdvance(state: GameState): Applied {
    let current = state;
    const events: GameEvent[] = [];
    while (current.pending.length === 0) {
        let step: Applied;
        if (current.phase === "income") step = current.turn === null ? startRound(current) : beginActions(current);
        else if (current.phase === "actions" && current.turn === null) step = endActions(current);
        else if (current.phase === "scienceBonus") step = { state: nextRound(current), events: [] };
        else break;
        current = step.state;
        events.push(...step.events);
    }
    return { state: current, events };
}

/** 只要推进以后的局面、不要事件时用 */
export function advance(state: GameState): GameState {
    return autoAdvance(state).state;
}