// 第一次达成时，一次性得到（M7-4 清单 v2 第 3 项；战略家）。一个派系可以选好几条（最多 8 条），每条一块积木：
//  - 每一步做完（任何人的）都查一遍自己的；开局摆放的时候不查，摆放结束时（setupDone）查一次
//  - 达成的那一条马上给（要选的东西排进自己的决定里），记在玩家数据 ext.reached 里，以后掉下去再上来也不再给
//  - 玩家卡片上几条合成一行：拿过的打 ✓，还没有的画 ○
//  - 建筑数版图上自己的，中立的也算；城市数地图上自己的城市；附楼数版图上的
import { DISCIPLINES, PLANNING_DISPLAYS, trackRewards, type GameState, type Json, type PlayerState, type Seat } from "@aoi/engine/aoi";
import { reachKey, reachLabel, reachShort, type Params } from "../catalog/index.js";
import { countOf, describeEffect2, effect2Of, giveEffect2 } from "./effects.js";
import type { Brick } from "./part.js";

/** 记在玩家的 ext 里：拿过哪几条（reachKey） */
const REACHED = "reached";

const reachedOf = (p: PlayerState): string[] => (Array.isArray(p.ext?.[REACHED]) ? (p.ext![REACHED] as string[]) : []);

/** seat 现在达没达到这一条 */
export function reaches(state: GameState, seat: Seat, what: string, n: number): boolean {
    const p = state.players[seat];
    const display = PLANNING_DISPLAYS[p.planning];
    switch (what) {
        case "workshop": case "guild": case "school": case "university": case "palace": case "city": case "annex":
            return countOf(state, seat, what) >= n;
        case "big": return countOf(state, seat, "palace") + countOf(state, seat, "university") + countOf(state, seat, "shipyard") >= n;
        case "anyScience": return DISCIPLINES.some((d) => p.science[d] >= n);
        case "allScience": return DISCIPLINES.every((d) => p.science[d] >= n);
        case "sailing": return p.sailing >= n;
        case "terraforming": return p.terraforming >= n;
        case "tracksTop": return p.sailing >= trackRewards(p, "sailing").length - 1
            && p.terraforming >= trackRewards(p, "terraforming").length - 1;
        default: return false;
    }
}

export const firstReach: Brick = (p: Params) => {
    const what = p.what as string;
    const n = p.n as number;
    const key = reachKey(what, n);
    const label = reachLabel(what, n);
    const effect = effect2Of(p, "get");

    /** 没拿过、达到了：记下来，给 */
    const check = (state: GameState, seat: Seat) => {
        const player = state.players[seat];
        if (reachedOf(player).includes(key) || !reaches(state, seat, what, n)) return { state, events: [] };
        const marked: GameState = {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? { ...q, ext: { ...q.ext, [REACHED]: [...reachedOf(q), key] as Json } } : q)),
        };
        const given = giveEffect2(marked, seat, effect, `brick-${state.version}-reach-${key}`);
        return { state: given.state, events: [{ type: "faction" as const, seat, text: `第一次达成：${label}` }, ...given.events] };
    };

    return {
        lines: [`第一次达成时（每条只给一次）：${label} → ${describeEffect2(effect)}`],
        afterMove: (state, seat) => (state.phase === "setup" ? { state, events: [] } : check(state, seat)),
        setupDone: (state, seat) => check(state, seat).state,
        // 玩家卡片：几条合成一行"第一次达成  工坊 5 座 ✓，行会 3 座 ○……"（assemble 把同名的行接起来）
        status: (player) => [{ label: "第一次达成", value: `${reachShort(what, n)} ${reachedOf(player).includes(key) ? "✓" : "○"}` }],
    };
};
