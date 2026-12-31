// 本地试玩：一台电脑上轮流操作，每一步由引擎 validateMove / applyMove 检查并执行。
// 「自动替我走」支持由玩家选择 AI+ 或 NN-Base，通过服务端 /api/local/auto-move 计算每一步。
import { registerSnapshot } from "./customFactions.ts";
import {
    applyMove, createGame, getLegalMoves, toPublicState, validateMove,
    type GameEvent, type GameState, type Move, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { create } from "zustand";
import { RULE_ERROR_TEXT } from "./labels.ts";
import { MOCK_NAMES, MOCK_STATE } from "./mock.ts";
import { actingSeat } from "./options.ts";

/** 这局是怎么开始的：用 createGame 新开，或者从示例局面（假数据）开始 */
export type LocalStart =
    | {
        kind: "new"; options: SetupOptions; seed: string;
        /** 从派系工坊点"试玩"开的局才有。base：试玩的派系是从服务器上哪一份改出来的（回工坊接着改时要用） */
        workshop?: { base: string | null };
        /** 从地图工坊点"试玩"开的局才有。base：试玩的地图是从服务器上哪一份改出来的 */
        mapWorkshop?: { base: string | null };
    }
    | { kind: "mock" };

/** 执行过的一步：谁、什么指令、引擎说发生了什么，以及执行之前的局面（撤销时退回去） */
export interface Step {
    seat: Seat;
    move: Move;
    events: GameEvent[];
    before: GameState;
    /** 什么时候走的（ISO），日志里写出来 */
    at?: string;
    /** 由 AI 替该座位执行的这一步（自动替我走） */
    aiPlay?: true;
}

/** 本地试玩「自动替我走」可选的 AI 玩家（与联机保持一致） */
export type LocalAiKind = "random" | "plus" | "nnBase" | "nnExp" | "fastV14" | "vnextV3";

export const LOCAL_AI_OPTIONS: { id: LocalAiKind; name: string; short: string; disabled?: boolean; title?: string }[] = [
    { id: "random", name: "随机电脑", short: "随机电脑" },
    { id: "plus", name: "AI+", short: "AI+" },
    { id: "nnBase", name: "NN-Base", short: "NN-Base" },
    { id: "nnExp", name: "NN-Exp", short: "NN-Exp" },
    { id: "fastV14", name: "fast-v14", short: "fast-v14" },
    { id: "vnextV3", name: "vnext-v3（正在优化中）", short: "vnext-v3", disabled: true, title: "vnext-v3 实验性架构正在优化中，暂未开放选择" },
];

/** 自动替我走到哪里停：走一步 / 走到下一轮 / 走到游戏结束 */
export type AutoGoal = "step" | "round" | "end";

/** 正在自动替我走：目标、使用的 AI、从第几轮开始的、已经走了几步 */
export interface AutoRun {
    goal: AutoGoal;
    kind: LocalAiKind;
    fromRound: number;
    done: number;
}

/** 自动走的速度：慢（看得清每一步）、中、快（用来快速跳到后面的局面） */
export type AutoSpeed = "slow" | "normal" | "fast";

/** 每种速度的目标每步间隔（毫秒） */
const AUTO_DELAY_MS: Record<AutoSpeed, number> = {
    slow: 900,
    normal: 400,
    fast: 30,
};

const SPEED_KEY = "aoi-auto-speed";
const AI_KEY = "aoi-local-auto-ai";

function savedSpeed(): AutoSpeed {
    try {
        const v = localStorage.getItem(SPEED_KEY);
        return v === "slow" || v === "normal" || v === "fast" ? v : "normal";
    } catch {
        return "normal";
    }
}

function savedAi(): LocalAiKind {
    try {
        const v = localStorage.getItem(AI_KEY);
        return v === "random" || v === "plus" || v === "nnBase" || v === "nnExp" || v === "fastV14" ? v : "plus";
    } catch {
        return "plus";
    }
}

interface LocalGame {
    start: LocalStart | null;
    names: string[];
    state: GameState | null;
    steps: Step[];
    /** 最近一次的提示（比如引擎拒绝了一条指令或 AI 请求失败），没有为 null */
    notice: string | null;
    /** 正在自动替我走时不是 null */
    auto: AutoRun | null;
    /** 自动走的速度，记在浏览器里；走的时候也能改，下一步就按新速度 */
    autoSpeed: AutoSpeed;
    /** 自动替我走默认选中的 AI 玩家，记在浏览器里 */
    autoAi: LocalAiKind;
}

export const useLocalGame = create<LocalGame>(() => ({
    start: null,
    names: [],
    state: null,
    steps: [],
    notice: null,
    auto: null,
    autoSpeed: savedSpeed(),
    autoAi: savedAi(),
}));

export function setAutoSpeed(speed: AutoSpeed) {
    useLocalGame.setState({ autoSpeed: speed });
    try {
        localStorage.setItem(SPEED_KEY, speed);
    } catch {
        // 存不了就算了
    }
}

export function setAutoAi(kind: LocalAiKind) {
    const { auto } = useLocalGame.getState();
    useLocalGame.setState({
        autoAi: kind,
        ...(auto !== null ? { auto: { ...auto, kind } } : {}),
    });
    try {
        localStorage.setItem(AI_KEY, kind);
    } catch {
        // 存不了就算了
    }
}

// ---------- 自动走循环控制（防竞态、支持随时取消进行中的请求） ----------

let autoRunId = 0;
let autoTimer: ReturnType<typeof setTimeout> | null = null;
let autoAbort: AbortController | null = null;

function cancelAutoLoop() {
    autoRunId += 1;
    if (autoTimer !== null) {
        clearTimeout(autoTimer);
        autoTimer = null;
    }
    if (autoAbort !== null) {
        autoAbort.abort();
        autoAbort = null;
    }
}

// ---------- 开局 ----------

function initialState(start: LocalStart, contractVersion?: number): GameState {
    if (start.kind !== "new") return MOCK_STATE;
    // 这局用到的自制派系：记录抄在开局设置里，先登记上（新开局、读档都走这里）
    registerSnapshot(start.options);
    return createGame(start.options, start.seed, contractVersion);
}

export function startLocalGame(start: LocalStart, names: string[]) {
    cancelAutoLoop();
    try {
        useLocalGame.setState({ start, names, state: initialState(start), steps: [], notice: null, auto: null });
        save();
    } catch (e) {
        // createGame 在人数、地图不对时会抛错
        useLocalGame.setState({ notice: `开局失败：${e instanceof Error ? e.message : String(e)}` });
    }
}

/** 从示例局面（预览页的假数据）开始 */
export function startFromMock() {
    startLocalGame({ kind: "mock" }, MOCK_NAMES);
}

export function quitLocalGame() {
    cancelAutoLoop();
    useLocalGame.setState({ start: null, state: null, steps: [], notice: null, auto: null });
}

// ---------- 执行一条指令 ----------

/**
 * 以"现在该操作的人"的身份执行一条指令。
 * 先问引擎能不能做：不能做就把原因显示出来，局面不变；能做就执行，并记下这一步。
 */
export function sendLocal(move: Move) {
    if (useLocalGame.getState().auto !== null) return; // 自动走的时候不接受手动操作
    const problem = execute(move, true);
    useLocalGame.setState({ notice: problem });
    if (problem === null) save();
}

/** 执行一条指令并记下这一步。成功返回 null，否则返回要显示给人看的原因（局面不变） */
function execute(move: Move, aiPlay = false): string | null {
    const { state, steps } = useLocalGame.getState();
    if (state === null) return null;
    const seat = actingSeat(state);
    if (seat === null) return "现在没有人需要操作";
    const error = validateMove(state, seat, move);
    if (error !== null) return `引擎拒绝了这一步：${RULE_ERROR_TEXT[error]}（${error}）`;
    try {
        const { state: next, events } = applyMove(state, seat, move);
        useLocalGame.setState({
            state: next,
            steps: [...steps, { seat, move, events, before: state, at: new Date().toISOString(), ...(aiPlay ? { aiPlay: true as const } : {}) }],
        });
        return null;
    } catch (e) {
        // validateMove 说可以、applyMove 却出错了：这是引擎的 bug，把错误显示出来方便查
        return `引擎执行出错：${e instanceof Error ? e.message : String(e)}`;
    }
}

// ---------- 自动替我走：按所选 AI（AI+ / NN-Base）替当前该操作的人走棋，一直走到目标 ----------

/** 保险：万一一直走不到目标（比如引擎出了 bug 原地打转），走这么多步就停 */
const AUTO_LIMIT = 3000;

export function startAuto(goal: AutoGoal, kind?: LocalAiKind) {
    const { state, auto, autoAi } = useLocalGame.getState();
    if (state === null || auto !== null || state.phase === "ended") return;
    const effectiveKind: LocalAiKind = kind ?? autoAi;
    cancelAutoLoop();
    const runId = autoRunId;
    useLocalGame.setState({
        autoAi: effectiveKind,
        auto: { goal, kind: effectiveKind, fromRound: state.round, done: 0 },
        notice: null,
    });
    try {
        localStorage.setItem(AI_KEY, effectiveKind);
    } catch {
        // 存不了就算了
    }
    void autoStep(runId);
}

export function stopAuto() {
    cancelAutoLoop();
    if (useLocalGame.getState().auto === null) return;
    useLocalGame.setState({ auto: null });
    save();
}

/** 到目标了没有 */
function reached(state: GameState, auto: AutoRun): boolean {
    if (state.phase === "ended") return true;
    if (auto.goal === "step") return auto.done >= 1;
    if (auto.goal === "round") return state.round > auto.fromRound;
    return false;
}

/** 请求服务端按选定 AI 为本地试玩当前局面计算一步合法指令 */
async function requestAiMove(state: GameState, seat: Seat, kind: LocalAiKind, signal: AbortSignal): Promise<Move> {
    const res = await fetch("/api/local/auto-move", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: toPublicState(state), seat, kind }),
        signal,
    });
    let data: { move?: Move; error?: string } | null = null;
    try {
        data = await res.json();
    } catch {
        data = null;
    }
    if (!res.ok || !data?.move) {
        throw new Error(data?.error || `AI 算步失败（HTTP ${res.status}）`);
    }
    return data.move;
}

/** 串行执行一步自动走；没到目标就按当前速度排下一步；到了、出错了、被停下了就结束 */
async function autoStep(runId: number) {
    if (runId !== autoRunId) return;
    const { state, auto } = useLocalGame.getState();
    if (state === null || auto === null) return;
    if (reached(state, auto)) return stopAuto();
    if (auto.done >= AUTO_LIMIT) {
        useLocalGame.setState({ notice: `自动走了 ${AUTO_LIMIT} 步还没到目标，先停下了` });
        return stopAuto();
    }

    const seat = actingSeat(state);
    const moves = seat === null ? [] : getLegalMoves(state, seat);
    if (seat === null || moves.length === 0) {
        const who = seat === null ? "没有人需要操作" : `座位 ${seat} 一条能走的指令都没有（getLegalMoves 是空的）`;
        useLocalGame.setState({ notice: `自动替我走停下了：${who}` });
        return stopAuto();
    }

    const startedAt = Date.now();
    const reqVersion = state.version;
    let move: Move;

    // 只有唯一合法操作时直接走，省去一次网络请求
    if (moves.length === 1) {
        move = moves[0];
    } else {
        const controller = new AbortController();
        autoAbort = controller;
        try {
            move = await requestAiMove(state, seat, auto.kind, controller.signal);
        } catch (e) {
            if (autoAbort === controller) autoAbort = null;
            if (runId !== autoRunId || (e instanceof DOMException && e.name === "AbortError")) return;
            const msg = e instanceof Error && e.message && e.message !== "Failed to fetch"
                ? e.message
                : "无法连接服务器计算 AI 走法，请检查网络或后端服务";
            useLocalGame.setState({ notice: `自动替我走停下了：${msg}` });
            return stopAuto();
        }
        if (autoAbort === controller) autoAbort = null;
    }

    // 异步返回后再次确认未被停下、切换局面或重开
    const cur = useLocalGame.getState();
    if (runId !== autoRunId || cur.auto === null || cur.state === null || cur.state.version !== reqVersion) return;

    const problem = execute(move, true);
    if (problem !== null) {
        useLocalGame.setState({ notice: `自动替我走停下了：${problem}` });
        return stopAuto();
    }

    const nextAuto: AutoRun = { ...cur.auto, done: cur.auto.done + 1 };
    useLocalGame.setState({ auto: nextAuto });

    const after = useLocalGame.getState();
    if (after.state === null || reached(after.state, nextAuto)) {
        return stopAuto();
    }

    const elapsed = Date.now() - startedAt;
    const wait = Math.max(0, AUTO_DELAY_MS[after.autoSpeed] - elapsed);
    autoTimer = setTimeout(() => {
        autoTimer = null;
        void autoStep(runId);
    }, wait);
}

/** 撤销上一步：退回到上一步执行之前的局面 */
export function undoLocal() {
    const { steps, auto } = useLocalGame.getState();
    if (auto !== null) return;
    const last = steps[steps.length - 1];
    if (last === undefined) return;
    useLocalGame.setState({ state: last.before, steps: steps.slice(0, -1), notice: null });
    save();
}

export function clearNotice() {
    useLocalGame.setState({ notice: null });
}

// ---------- 存档：只存"怎么开的局 + 每一步指令"，读档时从头重放 ----------
// 这就是计划书 2.1 节说的"事件溯源"：局面 = 开局 + 指令日志。存的东西很小，
// 而且你改了引擎以后读旧档，看到的是新引擎算出来的结果。

const SAVE_KEY = "aoi-local-game";

interface Saved {
    start: LocalStart;
    names: string[];
    /** 开局时的接口版本；旧浏览器存档没记这一项时按 49 兼容重放 */
    contractVersion?: number;
    /** at：这一步的时间（以前的存档没有） */
    moves: { seat: Seat; move: Move; at?: string; aiPlay?: true }[];
}

function save() {
    const { start, names, state, steps } = useLocalGame.getState();
    if (start === null) return;
    const saved: Saved = {
        start, names,
        ...(state !== null ? { contractVersion: state.contractVersion } : {}),
        moves: steps.map((s) => ({ seat: s.seat, move: s.move, ...(s.at ? { at: s.at } : {}), ...(s.aiPlay ? { aiPlay: true as const } : {}) })),
    };
    try {
        localStorage.setItem(SAVE_KEY, JSON.stringify(saved));
    } catch {
        // 存不了（浏览器不允许、或者空间满了）就算了，不影响继续玩
    }
}

/** 浏览器里有没有上次的存档 */
export function hasSavedGame(): boolean {
    try {
        return localStorage.getItem(SAVE_KEY) !== null;
    } catch {
        return false;
    }
}

/**
 * 读档：从开局开始，把存下来的指令一条条重放。
 * 某一步引擎不认了（比如你改了规则），就停在那一步之前，并且说明停在哪里
 */
export function resumeSavedGame() {
    cancelAutoLoop();
    let saved: Saved | null;
    try {
        saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? "null");
    } catch {
        saved = null;
    }
    if (saved === null) return;
    try {
        let state = initialState(saved.start, saved.contractVersion ?? 49);
        const steps: Step[] = [];
        let notice: string | null = null;
        for (const [i, { seat, move, at, aiPlay }] of saved.moves.entries()) {
            const error = validateMove(state, seat, move);
            if (error !== null) {
                notice = `存档重放到第 ${i + 1} 步时引擎不认了（${RULE_ERROR_TEXT[error]}），停在这一步之前`;
                break;
            }
            const { state: next, events } = applyMove(state, seat, move);
            steps.push({ seat, move, events, before: state, ...(at ? { at } : {}), ...(aiPlay ? { aiPlay: true as const } : {}) });
            state = next;
        }
        useLocalGame.setState({ start: saved.start, names: saved.names, state, steps, notice, auto: null });
    } catch (e) {
        useLocalGame.setState({ notice: `读档失败：${e instanceof Error ? e.message : String(e)}` });
    }
}
