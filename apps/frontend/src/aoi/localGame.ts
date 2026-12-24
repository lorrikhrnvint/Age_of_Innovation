// 本地试玩：不连服务器，在浏览器里直接调用你写的引擎。几个人坐在一台电脑前轮流操作。
// 流程和服务端处理一条指令完全一样：validateMove 通过了才 applyMove，只是少了网络这一段。
// M2 接上服务器以后，界面不用改，只要把下面的 sendLocal 换成"发给服务器"。
import { registerSnapshot } from "./customFactions.ts";
import {
    applyMove, createGame, getLegalMoves, pickRandomMove, validateMove,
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
}

/** 随机走到哪里停：走一步 / 走到下一轮 / 走到游戏结束 */
export type AutoGoal = "step" | "round" | "end";

/** 正在随机走：目标、从第几轮开始的、已经走了几步 */
export interface AutoRun {
    goal: AutoGoal;
    fromRound: number;
    done: number;
}

/** 随机走的速度：慢（看得清每一步）、中、快（原来的速度，用来快速跳到后面的局面） */
export type AutoSpeed = "slow" | "normal" | "fast";

/** 每种速度：一批走几步、两批之间停多久（毫秒） */
const AUTO_SPEEDS: Record<AutoSpeed, { batch: number; delay: number }> = {
    slow: { batch: 1, delay: 900 },
    normal: { batch: 1, delay: 400 },
    fast: { batch: 3, delay: 30 },
};

const SPEED_KEY = "aoi-auto-speed";

function savedSpeed(): AutoSpeed {
    try {
        const v = localStorage.getItem(SPEED_KEY);
        return v === "slow" || v === "normal" || v === "fast" ? v : "normal";
    } catch {
        return "normal";
    }
}

interface LocalGame {
    start: LocalStart | null;
    names: string[];
    state: GameState | null;
    steps: Step[];
    /** 最近一次的提示（比如引擎拒绝了一条指令），没有为 null */
    notice: string | null;
    /** 正在随机走时不是 null */
    auto: AutoRun | null;
    /** 随机走的速度，记在浏览器里；走的时候也能改，下一批就按新速度 */
    autoSpeed: AutoSpeed;
}

export const useLocalGame = create<LocalGame>(() => ({
    start: null, names: [], state: null, steps: [], notice: null, auto: null, autoSpeed: savedSpeed(),
}));

export function setAutoSpeed(speed: AutoSpeed) {
    useLocalGame.setState({ autoSpeed: speed });
    try {
        localStorage.setItem(SPEED_KEY, speed);
    } catch {
        // 存不了就算了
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
    useLocalGame.setState({ start: null, state: null, steps: [], notice: null, auto: null });
}

// ---------- 执行一条指令 ----------

/**
 * 以"现在该操作的人"的身份执行一条指令。
 * 先问引擎能不能做：不能做就把原因显示出来，局面不变；能做就执行，并记下这一步。
 */
export function sendLocal(move: Move) {
    if (useLocalGame.getState().auto !== null) return; // 随机走的时候不接受手动操作
    const problem = execute(move);
    useLocalGame.setState({ notice: problem });
    if (problem === null) save();
}

/** 执行一条指令并记下这一步。成功返回 null，否则返回要显示给人看的原因（局面不变） */
function execute(move: Move): string | null {
    const { state, steps } = useLocalGame.getState();
    if (state === null) return null;
    const seat = actingSeat(state);
    if (seat === null) return "现在没有人需要操作";
    const error = validateMove(state, seat, move);
    if (error !== null) return `引擎拒绝了这一步：${RULE_ERROR_TEXT[error]}（${error}）`;
    try {
        const { state: next, events } = applyMove(state, seat, move);
        useLocalGame.setState({ state: next, steps: [...steps, { seat, move, events, before: state, at: new Date().toISOString() }] });
        return null;
    } catch (e) {
        // validateMove 说可以、applyMove 却出错了：这是引擎的 bug，把错误显示出来方便查
        return `引擎执行出错：${e instanceof Error ? e.message : String(e)}`;
    }
}

// ---------- 随机走：电脑替该操作的人从 getLegalMoves 里挑一条，一直走到目标 ----------

// 每一批走几步、两批之间停多久按速度来（AUTO_SPEEDS）。走完一批让浏览器画一下，地图上能看到棋子一个个落下，也能随时点"停下"
/** 保险：万一一直走不到目标（比如引擎出了 bug 原地打转），走这么多步就停 */
const AUTO_LIMIT = 3000;

export function startAuto(goal: AutoGoal) {
    const { state, auto } = useLocalGame.getState();
    if (state === null || auto !== null || state.phase === "ended") return;
    useLocalGame.setState({ auto: { goal, fromRound: state.round, done: 0 }, notice: null });
    setTimeout(autoBatch, 0);
}

export function stopAuto() {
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

/** 走一批。没到目标就排下一批；到了、出错了、被停下了就结束 */
function autoBatch() {
    const speed = AUTO_SPEEDS[useLocalGame.getState().autoSpeed];
    for (let i = 0; i < speed.batch; i++) {
        const { state, auto } = useLocalGame.getState();
        if (state === null || auto === null) return; // 被停下了、或者试玩结束了
        if (reached(state, auto)) return stopAuto();
        if (auto.done >= AUTO_LIMIT) {
            useLocalGame.setState({ notice: `随机走了 ${AUTO_LIMIT} 步还没到目标，先停下了` });
            return stopAuto();
        }
        const seat = actingSeat(state);
        const moves = seat === null ? [] : getLegalMoves(state, seat);
        if (moves.length === 0) {
            // 游戏没结束，却没有人能做任何事：一般是引擎的 bug，停下来让人看
            const who = seat === null ? "没有人需要操作" : `座位 ${seat} 一条能走的指令都没有（getLegalMoves 是空的）`;
            useLocalGame.setState({ notice: `随机走停下了：${who}` });
            return stopAuto();
        }
        const problem = execute(pickRandomMove(state, moves));
        if (problem !== null) {
            // getLegalMoves 列出来的指令 validateMove 却不认、或者 applyMove 出错：也是引擎的 bug
            useLocalGame.setState({ notice: `随机走停下了：${problem}` });
            return stopAuto();
        }
        useLocalGame.setState({ auto: { ...auto, done: auto.done + 1 } });
    }
    setTimeout(autoBatch, AUTO_SPEEDS[useLocalGame.getState().autoSpeed].delay);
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
    moves: { seat: Seat; move: Move; at?: string }[];
}

function save() {
    const { start, names, state, steps } = useLocalGame.getState();
    if (start === null) return;
    const saved: Saved = {
        start, names,
        ...(state !== null ? { contractVersion: state.contractVersion } : {}),
        moves: steps.map((s) => ({ seat: s.seat, move: s.move, ...(s.at ? { at: s.at } : {}) })),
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
        for (const [i, { seat, move, at }] of saved.moves.entries()) {
            const error = validateMove(state, seat, move);
            if (error !== null) {
                notice = `存档重放到第 ${i + 1} 步时引擎不认了（${RULE_ERROR_TEXT[error]}），停在这一步之前`;
                break;
            }
            const { state: next, events } = applyMove(state, seat, move);
            steps.push({ seat, move, events, before: state, ...(at ? { at } : {}) });
            state = next;
        }
        useLocalGame.setState({ start: saved.start, names: saved.names, state, steps, notice, auto: null });
    } catch (e) {
        useLocalGame.setState({ notice: `读档失败：${e instanceof Error ? e.message : String(e)}` });
    }
}
