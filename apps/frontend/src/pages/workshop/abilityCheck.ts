// “能力代码”页的“检查”：开一个后台线程（abilityCheck.worker.ts）跑，进度和结果放在这里（和派系的自检 selfCheck.ts 一个做法）。
import { create } from "zustand";
import type { AbilityCheckReport } from "@aoi/community";
import type { AbilityCheckMessage, AbilityCheckRequest } from "./abilityCheck.worker.ts";

export interface AbilityCheckState {
    status: "idle" | "running" | "done" | "failed";
    /** 查的是哪一份文字（跑完以后页面上的文字又改过了，就说“这是改之前那一版的结果”） */
    code: string;
    /** 正在打第几个派系、一共几个；这个派系打完了几局、一共几局 */
    run: number;
    runs: number;
    done: number;
    total: number;
    report: AbilityCheckReport | null;
    /** 线程自己出错了时的原因 */
    message: string;
    /** 跑了多久（毫秒），跑完才有 */
    ms: number;
}

const IDLE: AbilityCheckState = { status: "idle", code: "", run: 0, runs: 0, done: 0, total: 0, report: null, message: "", ms: 0 };

export const useAbilityCheck = create<AbilityCheckState>(() => IDLE);

let worker: Worker | null = null;

/** 开始查一份文字。还在查别的就先停掉那一个。查完调 onDone（没被停掉、没出错才调） */
export function startAbilityCheck(request: AbilityCheckRequest, onDone: (report: AbilityCheckReport) => void): void {
    stopAbilityCheck();
    const started = performance.now();
    const w = new Worker(new URL("./abilityCheck.worker.ts", import.meta.url), { type: "module" });
    worker = w;
    useAbilityCheck.setState({ ...IDLE, status: "running", code: request.code });
    const finish = (patch: Partial<AbilityCheckState>) => {
        if (worker !== w) return false;
        w.terminate();
        worker = null;
        useAbilityCheck.setState({ ...patch, ms: performance.now() - started });
        return true;
    };
    w.onmessage = (event: MessageEvent<AbilityCheckMessage>) => {
        if (worker !== w) return;
        const m = event.data;
        if (m.kind === "progress") useAbilityCheck.setState({ run: m.run, runs: m.runs, done: m.done, total: m.total });
        else if (m.kind === "done") { if (finish({ status: "done", report: m.report })) onDone(m.report); }
        else finish({ status: "failed", message: m.message });
    };
    w.onerror = (event) => finish({ status: "failed", message: event.message || "后台线程出错了" });
    w.postMessage(request);
}

/** 停下正在跑的检查（结果清空） */
export function stopAbilityCheck(): void {
    if (worker !== null) {
        worker.terminate();
        worker = null;
    }
    if (useAbilityCheck.getState().status === "running") useAbilityCheck.setState(IDLE);
}

/** 收起结果 */
export function clearAbilityCheck(): void {
    stopAbilityCheck();
    useAbilityCheck.setState(IDLE);
}
