// 学科：在 4 门学科上前进。规则印在学科展示板上：
//  - 升到 3、5、7、12 级时获得能量
//  - 升到 8 级以上要有城市钥匙，而且每门学科各要一把
//  - 12 级每门学科只能有一个人
//  - 9 级及以上每轮收入阶段有额外收入（income.ts）；收入阶段里才前进到 9 级的，当场补上这一笔
// 超过上限的等级作废。
import { DISCIPLINES, SCIENCE_INCOME, SCIENCE_INCOME_LEVEL, SCIENCE_KEY_THRESHOLD, SCIENCE_MAX, SCIENCE_POWER } from "./constants.js";
import { competencyDef } from "./content/competencies.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { palaceTilesOf } from "./palace.js";
import { gainPower } from "./power.js";
import { gainResources } from "./resources.js";
import type { Applied } from "./turn.js";
import { CONTRACT_VERSION, type Discipline, type GameEvent, type GameState, type PlayerState, type RuleError, type Seat } from "./types.js";

/** 这位玩家在这门学科上最多能升到几级 */
export function scienceCap(state: GameState, seat: Seat, discipline: Discipline): number {
    const p = state.players[seat];
    if (p.science[discipline] <= SCIENCE_KEY_THRESHOLD) {
        // 已经越过 7 级的其他学科，各用掉一把钥匙
        const keysUsed = DISCIPLINES.filter((d) => d !== discipline && p.science[d] > SCIENCE_KEY_THRESHOLD).length;
        if (keysUsed >= p.keys) return SCIENCE_KEY_THRESHOLD;
    }
    const owner = state.board.level12[discipline];
    if (owner !== null && owner !== seat) return SCIENCE_MAX - 1;
    if (state.board.neutral?.science[discipline] === SCIENCE_MAX) return SCIENCE_MAX - 1;
    return SCIENCE_MAX;
}

/**
 * 在一门学科上前进 levels 级，超过上限的部分作废。
 * 经过 3、5、7、12 级时拿能量；升到 12 级时占住这门学科的 12 级。
 * 收入阶段、这一轮的收入已经发过了（turn 已经填好）以后才前进到 9 级的：当场拿这门学科 9 级的收入。
 * 规则书附录 VIII（能力板块"1 工具 + 任选学科前进 1 级"）：前进到 9 级的话，紧接着拿对应的收入。
 *
 * 当该学科当前在 7 级或以下、有空余城市钥匙且本次前进会越过 7 级时（未显式确认 useKey）：
 * 先推进到 7 级（若尚未到 7 级），再排一个 scienceKey 决策让玩家选择是否使用钥匙继续前进。
 */
export function advanceScience(
    state: GameState, seat: Seat, discipline: Discipline, levels: number,
    options: { useKey?: boolean; pass?: boolean } = {},
): Applied {
    const p = state.players[seat];
    const from = p.science[discipline];
    const cap = scienceCap(state, seat, discipline);
    const target = Math.min(from + levels, cap);
    if (target <= from) return { state, events: [] };

    // 兼容老对局（contractVersion < 50）：以前学科越过 7 级有空余钥匙时直接前进，不排 scienceKey 决策
    const supportsScienceKey = (state.contractVersion ?? CONTRACT_VERSION) >= 50;
    const needsKeyChoice = supportsScienceKey
        && options.useKey !== true
        && from <= SCIENCE_KEY_THRESHOLD
        && target > SCIENCE_KEY_THRESHOLD;
    const to = needsKeyChoice ? SCIENCE_KEY_THRESHOLD : target;
    const remaining = needsKeyChoice ? from + levels - SCIENCE_KEY_THRESHOLD : 0;

    let gained = 0; // 经过的能量格加起来
    for (let level = from + 1; level <= to; level++) gained += SCIENCE_POWER[level] ?? 0;
    // 宫殿板块 18（过去与未来扩展）：宫殿建好以后，每前进 1 级得分（女帝两块宫殿板块的加成加起来）
    const levelVp = palaceTilesOf(p).reduce((sum, tile) => sum + (palaceTileDef(tile, state.options).levelVp ?? 0), 0);
    const vp = levelVp * (to - from);
    let player: PlayerState = to > from
        ? {
            ...p,
            science: { ...p.science, [discipline]: to },
            power: gainPower(p.power, gained).bowls,
            vp: p.vp + vp,
        }
        : p;
    // 这一轮发收入时还不到 9 级，没拿到这门学科的收入；现在到了，补上
    const lateIncome = state.phase === "income" && state.turn !== null && from < SCIENCE_INCOME_LEVEL && to >= SCIENCE_INCOME_LEVEL;
    if (lateIncome) player = gainResources(player, SCIENCE_INCOME[discipline]).player;
    const level12 = to === SCIENCE_MAX ? { ...state.board.level12, [discipline]: seat } : state.board.level12;

    const events: GameEvent[] = [];
    if (to > from) {
        events.push({ type: "science", seat, discipline, from, to });
        if (gained > 0) events.push({ type: "resources", seat, delta: { power: gained }, reason: "science" });
        if (vp > 0) events.push({ type: "resources", seat, delta: { vp }, reason: "palaceLevels" });
        if (lateIncome) events.push({ type: "resources", seat, delta: SCIENCE_INCOME[discipline], reason: "scienceIncome" });
    }

    let pending = state.pending;
    if (needsKeyChoice) {
        const baseId = `${options.pass === true ? "pass-" : ""}scienceKey-${state.version}-${seat}-${discipline}`;
        let id = baseId;
        for (let n = 2; pending.some((d) => d.id === id); n++) id = `${baseId}-${n}`;
        const keyDecision = { id, seat, kind: "scienceKey" as const, discipline, levels: remaining };
        // 插在队列最前面、排在同一步已经排好的其他 scienceKey 后面（比如 4 门学科一起前进时按学科顺序排）
        let insertAt = 0;
        while (insertAt < pending.length && pending[insertAt].kind === "scienceKey" && pending[insertAt].seat === seat) insertAt++;
        pending = [...pending.slice(0, insertAt), keyDecision, ...pending.slice(insertAt)];
    }

    return {
        state: {
            ...state,
            players: to > from ? state.players.map((q) => (q.seat === seat ? player : q)) : state.players,
            board: level12 !== state.board.level12 ? { ...state.board, level12 } : state.board,
            pending,
        },
        events,
    };
}

// ---------- 决策：选一门学科前进 ----------

export function validateScienceLevels(state: GameState, seat: Seat, discipline: Discipline): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "scienceLevels") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!DISCIPLINES.includes(discipline)) return "invalid-choice";
    return null;
}

/** 最低的那门学科是几级 */
function lowestScience(p: PlayerState): number {
    return Math.min(...DISCIPLINES.map((d) => p.science[d]));
}

/** pass 时拿到的学科前进（决策编号 pass-…）抬高了最低学科时，补发能力板块"最低的学科有几级得几分" */
function withPassLowestScienceBonus(beforeState: GameState, seat: Seat, advanced: Applied): Applied {
    const before = beforeState.players[seat];
    const after = advanced.state.players[seat];
    const tiles = after.competencies.filter((c) => competencyDef(c)?.pass === "lowestScience").length;
    const vp = tiles * (lowestScience(after) - lowestScience(before));
    if (vp <= 0) return advanced;
    return {
        state: { ...advanced.state, players: advanced.state.players.map((q) => (q.seat === seat ? { ...after, vp: after.vp + vp } : q)) },
        events: [...advanced.events, { type: "resources", seat, delta: { vp }, reason: "competencyPass" }],
    };
}

/**
 * 在选的学科上前进，决策移出队列。调用前先用 validateScienceLevels 检查。
 * pass 时拿到的学科前进（决策编号 pass-…，回合奖励板块"学校"等）：pass 的几样奖励先拿哪样自己定，
 * 所以能力板块"最低的学科有几级得几分"要按这些前进做完以后的等级算。pass 那一刻先按当时的最低等级给了分，
 * 这里最低等级每抬高 1 级，再补 1 分
 */
export function applyScienceLevels(state: GameState, seat: Seat, discipline: Discipline): Applied {
    const d = state.pending[0];
    if (d.kind !== "scienceLevels") throw new Error("队列第一个不是选学科");
    const isPass = d.id.startsWith("pass-");
    const advanced = advanceScience({ ...state, pending: state.pending.slice(1) }, seat, discipline, d.levels, { pass: isPass });
    if (!isPass) return advanced;
    return withPassLowestScienceBonus(state, seat, advanced);
}

// ---------- 决策：学科到 7 级时是否使用城市钥匙继续前进 ----------

export function validateScienceKey(state: GameState, seat: Seat): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "scienceKey") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return null;
}

/** 回应是否使用城市钥匙越过 7 级。useKey 为假时停在 7 级并在事件里标识。调用前先用 validateScienceKey 检查 */
export function applyScienceKey(state: GameState, seat: Seat, useKey: boolean): Applied {
    const d = state.pending[0];
    if (d.kind !== "scienceKey") throw new Error("队列第一个不是学科钥匙决定");
    const rest: GameState = { ...state, pending: state.pending.slice(1) };
    if (!useKey) {
        return {
            state: rest,
            events: [{ type: "scienceKeySkipped", seat, discipline: d.discipline }],
        };
    }
    const advanced = advanceScience(rest, seat, d.discipline, d.levels, { useKey: true });
    if (!d.id.startsWith("pass-")) return advanced;
    return withPassLowestScienceBonus(state, seat, advanced);
}

/**
 * 清理队列里已经失效的 scienceKey 决策：比如多门学科同时到 7 级但只有 1 把钥匙，
 * 玩家在其中一门用掉钥匙后，其他门已无空余钥匙（scienceCap <= 7），自动移出队列
 */
export function refreshScienceKeyDecisions(state: GameState): GameState {
    if (!state.pending.some((d) => d.kind === "scienceKey")) return state;
    let changed = false;
    const pending = state.pending.filter((d) => {
        if (d.kind !== "scienceKey") return true;
        const p = state.players[d.seat];
        const keep = p !== undefined
            && p.science[d.discipline] <= SCIENCE_KEY_THRESHOLD
            && scienceCap(state, d.seat, d.discipline) > SCIENCE_KEY_THRESHOLD;
        if (!keep) changed = true;
        return keep;
    });
    return changed ? { ...state, pending } : state;
}