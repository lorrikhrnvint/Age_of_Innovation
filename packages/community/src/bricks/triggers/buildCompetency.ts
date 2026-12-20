// 建出某种建筑时，另外拿一块能力板块（M7-4 清单 v2 第 4 项；混沌法师）。学校、宫殿、大学各选：不拿 / 拿一块 / 拿一块但不拿那一格的学科和书。
// "建出"（你 12-10 定的）：行动阶段里在自己的家园地形上放下这种建筑——建造、升级、研发创新板块放下的中立建筑都算；开局摆放也算。
// 行动阶段以外（收入、轮末）放下的不算。另拿的那一块和平常拿的一样：能力板块拿完了就不给，会触发"拿能力板块时，另外得到"。
// 开局摆放时建出来的先记在玩家数据里，开局摆放结束时（setupDone）再给，和引擎开局放大学给能力板块的时候一样
import type { Decision, GameEvent, GameState, Json, PlayerState, Seat } from "@aoi/engine/aoi";
import { BUILD_COMPETENCY_TYPES, type CompetencyTake, type Params } from "../../catalog/index.js";
import { describeCompetency, giveCompetency, isSetupPlacement, type Place } from "../effects.js";
import type { Brick } from "../part.js";

/** 记在玩家的 ext 里：开局摆放时建出来、还没给的那几块 */
const LATER = "competencyLater";
const laterOf = (p: PlayerState): CompetencyTake[] => (Array.isArray(p.ext?.[LATER]) ? (p.ext![LATER] as CompetencyTake[]) : []);
const withLater = (state: GameState, seat: Seat, later: CompetencyTake[]): GameState => ({
    ...state,
    players: state.players.map((q) => (q.seat === seat ? { ...q, ext: { ...q.ext, [LATER]: later as Json } } : q)),
});

/**
 * 行动阶段另拿的能力板块放哪：紧挨在自己正在等的决定里。
 * 升级学校 / 大学本身已经排了一张"选能力板块"，另拿的放在它后面（按钮并排时"选能力板块"在前、"这一块不拿那一格的学科和书"在后）
 */
const afterOwnCompetency = (seat: Seat): Place => (pending: Decision[], decisions: Decision[]) => {
    let runEnd = 0;
    while (runEnd < pending.length && pending[runEnd].seat === seat) runEnd++;
    if (runEnd === 0) return [...decisions, ...pending];
    for (let i = runEnd - 1; i >= 0; i--) {
        if (pending[i].kind === "competency") return [...pending.slice(0, i + 1), ...decisions, ...pending.slice(i + 1)];
    }
    return [...pending.slice(0, runEnd), ...decisions, ...pending.slice(runEnd)];
};

/**
 * 开局摆放结束时（setupDone）另拿的能力板块放哪：放在这位玩家自己的开局决定那一段里（不插到前顺位玩家前面）。
 * 如果这位玩家本来就有开局选能力板块（比如"只放一座大学"），紧挨在它后面，轮到 TA 时两张决定并列展示
 */
const inSetupOrder = (turnOrder: readonly Seat[], seat: Seat): Place => (pending: Decision[], decisions: Decision[]) => {
    let lastComp = -1;
    let spadeAt = -1;
    let lastOwn = -1;
    for (let i = 0; i < pending.length; i++) {
        if (pending[i].seat !== seat) continue;
        lastOwn = i;
        if (pending[i].kind === "competency") lastComp = i;
        else if (pending[i].kind === "spades" && spadeAt === -1) spadeAt = i;
    }
    if (lastComp !== -1) return [...pending.slice(0, lastComp + 1), ...decisions, ...pending.slice(lastComp + 1)];
    if (spadeAt !== -1) return [...pending.slice(0, spadeAt), ...decisions, ...pending.slice(spadeAt)];
    if (lastOwn !== -1) return [...pending.slice(0, lastOwn + 1), ...decisions, ...pending.slice(lastOwn + 1)];
    const myRank = turnOrder.indexOf(seat);
    const nextSeatAt = pending.findIndex((d) => turnOrder.indexOf(d.seat) > myRank);
    return nextSeatAt === -1 ? [...pending, ...decisions] : [...pending.slice(0, nextSeatAt), ...decisions, ...pending.slice(nextSeatAt)];
};

export const buildCompetency: Brick = (p: Params) => {
    const take = Object.fromEntries(BUILD_COMPETENCY_TYPES.map(([type]) => [type, p[type] as CompetencyTake])) as Record<string, CompetencyTake>;
    const lines = BUILD_COMPETENCY_TYPES.filter(([type]) => take[type] !== "none")
        .map(([type, name]) => `建出${name}时（行动阶段在自己的家园地形上放下的都算，包括研发创新板块放的中立${name}；开局摆放也算），另外${describeCompetency(take[type] as Exclude<CompetencyTake, "none">)}`);
    return {
        lines,
        afterMove: (state, seat, { move, events }) => {
            if (!isSetupPlacement(move) && state.phase !== "actions") return { state, events: [] };
            const home = state.players[seat].homeTerrain;
            let next: GameState = state;
            const out: GameEvent[] = [];
            for (const [i, e] of events.entries()) {
                if ((e.type !== "built" && e.type !== "upgraded") || e.seat !== seat) continue;
                const type = e.type === "built" ? e.structure : e.to;
                const t = take[type];
                if (t === undefined || t === "none" || next.hexes[e.hex]?.terrain !== home) continue;
                if (state.phase === "setup") {
                    next = withLater(next, seat, [...laterOf(next.players[seat]), t]);
                    continue;
                }
                const r = giveCompetency(next, seat, t, `brick-${state.version}-buildCompetency-${i}`, afterOwnCompetency(seat));
                next = r.state;
                out.push(...r.events);
            }
            return { state: next, events: out };
        },
        setupDone: (state, seat) => {
            const later = laterOf(state.players[seat]);
            if (later.length === 0) return state;
            const place = inSetupOrder(state.turnOrder, seat);
            return later.reduce((s, t, i) => giveCompetency(s, seat, t, `brick-setup-buildCompetency-${i}`, place).state, withLater(state, seat, []));
        },
    };
};
