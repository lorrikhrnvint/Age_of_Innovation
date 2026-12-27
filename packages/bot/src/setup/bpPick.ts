// AI 电脑开局怎么选（M9-4）：按 BP 数据里的胜率（往平均值拉过），挑胜率高的。
//  - 固定组合：一组三样（规划板、派系、回合奖励板块），三个胜率取平均，选最高的那组
//  - 轮抽、全摆轮抽：还没拿的几类里比，哪一类"现在最好的"比"等下次轮到我时大概还剩的"好得最多，就先拿那一类里最好的
//    （BP 模拟器自带的"最保守"策略的思路，这里自己写的）。普通轮抽拿掉了一块规划板，颜色按"缺这一色"那张表
//  - 固定组合里建宫殿时选宫殿板块：也按这张表
// 别的决定（初始工坊、开局时放的建筑……）不归这里管，返回 null
import { PLANNING_IDS, type DraftItem, type GameState, type Move, type PlanningId, type Seat } from "@aoi/engine/aoi";
import { rateOf, type BpTable } from "./bpRates.js";

/** 开局选东西：能选就返回一条指令，不归它管的返回 null */
export type SetupPicker = (state: GameState, seat: Seat, moves: readonly Move[], random: () => number) => Move | null;

type Decide = Extract<Move, { t: "decide" }>;
const decides = (moves: readonly Move[], kind: string): Decide[] =>
    moves.filter((m): m is Decide => m.t === "decide" && m.choice.kind === kind);

/** 分最高的几条里随机挑一条 */
function best<T>(items: readonly T[], score: (x: T) => number, random: () => number): T {
    const scores = items.map(score);
    const top = Math.max(...scores);
    const tied = items.filter((_, i) => scores[i] >= top - 1e-9);
    return tied[Math.floor(random() * tied.length)];
}

/** 普通轮抽拿掉的那块规划板：所有规划板里，既不在池子里、也没被人拿走的那一块。全摆轮抽、不是轮抽返回 null */
export function bannedPlanning(state: GameState): PlanningId | null {
    const draft = state.board.draft;
    if (draft === null) return null;
    const present = new Set<PlanningId>([...draft.planning, ...draft.picks.flatMap((p) => (p.planning === null ? [] : [p.planning]))]);
    const missing = PLANNING_IDS.filter((id) => !present.has(id));
    return missing.length === 1 ? missing[0] : null;
}

/** 轮抽：先拿哪一类的哪一样 */
export function pickDraft(table: BpTable, state: GameState, options: readonly Decide[], random: () => number): Decide {
    const banned = bannedPlanning(state);
    const itemOf = (m: Decide) => (m.choice as { item: DraftItem }).item;
    const rate = (m: Decide) => rateOf(table, itemOf(m), banned);
    // 下次轮到我之前，别人大概还要拿几样：每人一样
    const othersBefore = Math.max(0, (state.turnOrder.length || state.players.length) - 1);
    const byCategory = new Map<string, Decide[]>();
    for (const m of options) {
        const c = itemOf(m).category;
        byCategory.set(c, [...(byCategory.get(c) ?? []), m]);
    }
    let choice: { gap: number; top: number; list: Decide[] } | null = null;
    for (const list of byCategory.values()) {
        const rates = list.map(rate).sort((a, b) => b - a);
        const top = rates[0];
        // 等下次再拿：这一类里最好的几样可能被别人拿走，大概剩第 othersBefore + 1 好的那一样
        const wait = rates[Math.min(othersBefore, rates.length - 1)];
        const gap = top - wait;
        if (choice === null || gap > choice.gap + 1e-9 || (Math.abs(gap - choice.gap) <= 1e-9 && top > choice.top)) {
            choice = { gap, top, list };
        }
    }
    return best(choice!.list, rate, random);
}

export function bpPicker(table: BpTable): SetupPicker {
    return (state, _seat, moves, random) => {
        const sets = decides(moves, "pickSet");
        if (sets.length > 0) {
            return best(sets, (m) => {
                const choice = m.choice;
                const set = choice.kind === "pickSet" ? state.board.setupSets.find((s) => s.id === choice.set) : undefined;
                if (set === undefined) return 0;
                return (rateOf(table, { category: "planning", id: set.planning })
                    + rateOf(table, { category: "faction", id: set.faction })
                    + rateOf(table, { category: "bonusTile", id: set.bonusTile })) / 3;
            }, random);
        }
        const draft = decides(moves, "draftPick");
        if (draft.length > 0) return pickDraft(table, state, draft, random);
        const palace = decides(moves, "palaceTile");
        if (palace.length > 0) {
            return best(palace, (m) => rateOf(table, { category: "palaceTile", id: (m.choice as { tile: number }).tile }), random);
        }
        return null;
    };
}
