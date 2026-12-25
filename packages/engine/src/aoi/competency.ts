// 能力板块：升级成学校、大学时，从展示区选一张自己还没有的。
// 拿到的学科奖励由它在展示区的位置决定：哪一列就是哪门学科，第几行决定几级、几本书。
// 板块本身的效果见 content/competencies.ts。这里处理"拿到时立刻生效"的那些（M3-1）；
// 收入、pass、行动得分、特殊行动分别在 income.ts、pass.ts、roundScore.ts、specialActions.ts。
import { chronoDecision } from "./chrono.js";
import { COMPETENCY_ROW_REWARD, DISCIPLINES } from "./constants.js";
import { COMPETENCIES } from "./content/competencies.js";
import { palaceModified } from "./palaceExtension.js";
import { gainResources } from "./resources.js";
import { advanceScience } from "./science.js";
import type { Applied } from "./turn.js";
import type { CompetencyId, Decision, Discipline, GameEvent, GameState, PlayerState, RuleError, Seat } from "./types.js";

/** 能力板块在展示区的位置：哪门学科那一列、第几行（0~2） */
export function competencyPosition(state: GameState, tile: CompetencyId): { discipline: Discipline; row: number } {
    for (const discipline of DISCIPLINES) {
        const row = state.board.competencyGrid[discipline].indexOf(tile);
        if (row >= 0) return { discipline, row };
    }
    throw new Error(`展示区里没有这种能力板块：${tile}`);
}

/** 这位玩家现在能拿的能力板块：还有剩的、自己还没有（含被覆盖过）的。按展示区一列一列的顺序排 */
export function competencyOptions(state: GameState, seat: Seat): CompetencyId[] {
    const p = state.players[seat];
    const owned = p.competencies;
    const blocked = palaceModified("blockedCompetencies", p, [], { player: p });
    return DISCIPLINES.flatMap((d) => state.board.competencyGrid[d])
        .filter((id) => (state.board.competenciesLeft[id] ?? 0) > 0 && !owned.includes(id) && !blocked.includes(id));
}

/**
 * 等着的"选能力板块"决策，能选哪几块是排决策那一刻算好、写在决策里的。同一个人同时等着两个时（比如升学校给一块，
 * 同一步组城、民间派系"组成城市时另外得到"又给一块），先选的那块拿走以后，另一个决策里还列着它，会拿到两块一样的（12-10 查出来）。
 * applyMove 每一步做完都调用这里：照现在的局面把选项重新筛一遍，自己已经有的、供应区拿完了的去掉；一块都不剩的决策直接去掉。
 * 没有要筛的时候原样返回
 */
export function refreshCompetencyDecisions(state: GameState): GameState {
    if (!state.pending.some((d) => d.kind === "competency")) return state;
    let changed = false;
    const pending = state.pending.flatMap((d): Decision[] => {
        if (d.kind !== "competency") return [d];
        const p = state.players[d.seat];
        const owned = p?.competencies ?? [];
        const blocked = palaceModified("blockedCompetencies", p, [], { player: p });
        const options = d.options.filter((id) => (state.board.competenciesLeft[id] ?? 0) > 0 && !owned.includes(id) && !blocked.includes(id));
        if (options.length === d.options.length) return [d];
        changed = true;
        return options.length === 0 ? [] : [{ ...d, options }];
    });
    return changed ? { ...state, pending } : state;
}

// ---------- 决策：选能力板块 ----------

export function validateCompetency(state: GameState, seat: Seat, tile: CompetencyId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "competency") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(tile)) return "invalid-choice";
    return null;
}

/** 拿能力板块，按位置拿书和学科等级。调用前先用 validateCompetency 检查 */
export function applyCompetency(state: GameState, seat: Seat, tile: CompetencyId): Applied {
    const { discipline, row } = competencyPosition(state, tile);
    // 宫殿板块 5 的 DIY 版：这一格的学科、书各多给一点（决策上写着 extra）；
    // 决策上写着 plain（M7-4，民间派系的积木写的）：这一格的学科、书都不给，extra 也不给
    const d = state.pending[0];
    const extra = d?.kind === "competency" ? d.extra : undefined;
    const plain = d?.kind === "competency" && d.plain === true;
    const base = COMPETENCY_ROW_REWARD[row];
    const reward = plain ? { levels: 0, books: 0 } : { levels: base.levels + (extra?.levels ?? 0), books: base.books + (extra?.books ?? 0) };
    const p = state.players[seat];
    const player: PlayerState = {
        ...p,
        competencies: [...p.competencies, tile],
        books: { ...p.books, [discipline]: p.books[discipline] + reward.books },
    };
    const taken: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat ? player : q)),
        board: {
            ...state.board,
            competenciesLeft: { ...state.board.competenciesLeft, [tile]: (state.board.competenciesLeft[tile] ?? 0) - 1 },
        },
        pending: state.pending.slice(1),
    };
    const result = advanceScience(taken, seat, discipline, reward.levels);
    const events: Applied["events"] = [{ type: "tileTaken", seat, tile, kind: "competency" }];
    if (reward.books > 0) {
        events.push({ type: "resources", seat, delta: { books: { [discipline]: reward.books } }, reason: "competency" });
    }
    const bonus = competencyBonus(result.state, seat, tile);
    const city = cityRewardForPendingCities(bonus.state, seat, tile);
    return { state: city.state, events: [...events, ...result.events, ...bonus.events, ...city.events] };
}

/**
 * 同一步里既组成了城市、又要拿能力板块（比如升级成学校，正好组城）：几件事先做哪件自己定。
 * 先拿了"每组成一座城市……"的能力板块（cityVpBook），这座城市还没做完（选城市板块的决定还在队列里），
 * 就当作拿了板块以后才组的城：这座城市也给这块板块的奖励。先选了城市板块再拿能力板块的，不给。
 * 宫殿板块 11 直接给的城市板块（cityId -1）也算组了一座城市，一样
 */
function cityRewardForPendingCities(state: GameState, seat: Seat, tile: CompetencyId): Applied {
    const reward = COMPETENCIES[tile].city;
    if (reward === undefined) return { state, events: [] };
    const cities = state.pending.filter((d) => d.kind === "cityTile" && d.seat === seat);
    if (cities.length === 0) return { state, events: [] };
    let player = state.players[seat];
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    for (const city of cities) {
        const gained = gainResources(player, reward);
        player = gained.player;
        events.push({ type: "resources", seat, delta: reward, reason: "competencyCity" });
        if (gained.bookChoices > 0) decisions.push({ id: `${city.id}-${tile}-books`, seat, kind: "bookColor", count: gained.bookChoices });
    }
    return {
        state: { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)), pending: [...decisions, ...state.pending] },
        events,
    };
}

/**
 * 拿到能力板块时立刻生效的效果：
 *  - 资源（工具、分数、金币……）马上加
 *  - 免费铲子、中立建筑排成决策，插在队列最前面，接着就做
 *  - 中立附楼放到手上，以后用主行动放
 */
function competencyBonus(state: GameState, seat: Seat, tile: CompetencyId): Applied {
    const def = COMPETENCIES[tile];
    const { spades, ...gain } = def.bonus ?? {};
    let player = state.players[seat];
    const events: GameEvent[] = [];
    let bookChoices = 0;
    if (Object.keys(gain).length > 0) {
        const gained = gainResources(player, gain);
        player = gained.player;
        bookChoices = gained.bookChoices; // 任选颜色的书（扩展的"书和解锁"）
        events.push({ type: "resources", seat, delta: gain, reason: "competencyBonus" });
    }
    if (def.annexes !== undefined) player = { ...player, annexes: player.annexes + def.annexes };

    const next: Decision[] = [];
    // 开局（发明家、僧侣）拿到的铲子马上用，不能顺带建工坊
    if (spades !== undefined) next.push({ id: `${tile}-${state.version}`, seat, kind: "spades", spades, canBuild: state.phase === "actions" });
    if (def.neutral !== undefined) next.push({ id: `${tile}-${state.version}`, seat, kind: "neutralBuilding", structure: def.neutral });
    if (def.chrono === true) next.push(chronoDecision(`${tile}-${state.version}-chrono`, seat));
    if (bookChoices > 0) next.push({ id: `${tile}-${state.version}-books`, seat, kind: "bookColor", count: bookChoices });
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending: [...next, ...state.pending],
        },
        events,
    };
}