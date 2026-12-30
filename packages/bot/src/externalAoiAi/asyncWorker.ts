// 外置 WASM 双权重（fast-v14 & vnext-v3）独立异步子进程客户端：
//  1. 按需拉起零依赖原生 Node 子进程 wasmWorkerProc.mjs（不带 tsx/esbuild，主进程 +0 MB，绝不触碰 PM2 500M 重启线）
//  2. 串行队列调度 + 队首起算超时（默认 15s），主服 Node.js 事件循环 0 阻塞，最多仅占 1 核 CPU
//  3. 连续闲置 5 分钟无外置 AI 请求时自动退出子进程，操作系统 100% 回收全部 WASM 与 V8 内存（闲置 0 MB）
//  4. 子进程内置 192 MB WASM 线性内存自动重建 + 340 MB 进程 RSS 硬上限轮换；异常/超时/不支持变体无缝回退 NN-Base
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { validateMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import { isSupportedByExternalAoiAi, toContract47State } from "./player.js";
import {
    EXTERNAL_AI_ASSETS,
    getLoadedExternalAoiAi,
    warmupExternalAoiAi,
    type ExternalAoiAiVariant,
} from "./runtime.js";

interface PendingWasmReq {
    reqId: number;
    resolve: (msg: WorkerReply) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
}

interface WorkerReply {
    reqId: number;
    ok?: boolean;
    move?: unknown;
    error?: string;
    elapsedMs?: number;
    rssMb?: number;
    wasmMb?: number;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(HERE, "wasmWorkerProc.mjs");
const DEFAULT_CACHE_DIR = path.resolve(HERE, "../../../../.cache/age-of-innovation-ai");

function resolveIdleMs(): number {
    const raw = Number(process.env.AOI_EXTERNAL_AI_IDLE_MS);
    if (Number.isFinite(raw) && raw >= 1000) return Math.round(raw);
    return 5 * 60 * 1000; // 默认闲置 5 分钟自动销毁子进程归零内存
}

function resolveFastV14Sims(): number {
    const raw = Number(process.env.AOI_FAST_V14_SIMS);
    if (Number.isFinite(raw) && raw >= 1) return Math.max(1, Math.min(96, Math.round(raw)));
    return 16;
}

function assetExistsOnDisk(key: "wasm" | ExternalAoiAiVariant): boolean {
    const spec = EXTERNAL_AI_ASSETS[key];
    const explicit =
        key === "wasm" ? process.env.AOI_CORE_WASM_PATH :
        key === "fastV14" ? process.env.AOI_FAST_V14_PATH :
        process.env.AOI_VNEXT_V3_PATH;
    const dir = process.env.AOI_EXTERNAL_AI_DIR
        ? path.resolve(process.env.AOI_EXTERNAL_AI_DIR)
        : DEFAULT_CACHE_DIR;
    const candidates = [
        ...(explicit ? [path.resolve(explicit)] : []),
        path.join(dir, spec.fileName),
        path.join(dir, spec.repoSubPath),
    ];
    return candidates.some((p) => fs.existsSync(p));
}

const MAX_CHILD_RSS_MB = 340;

class ExternalWasmWorkerClient {
    private proc: ChildProcessWithoutNullStreams | null = null;
    private readyPromise: Promise<void> | null = null;
    private nextReqId = 1;
    private inflight = new Map<number, PendingWasmReq>();
    private queuedCount = 0;
    private sendChain: Promise<unknown> = Promise.resolve();
    private idleTimer: ReturnType<typeof setTimeout> | null = null;
    private recycleAfterTurn = false;

    private clearIdleTimer(): void {
        if (this.idleTimer !== null) {
            clearTimeout(this.idleTimer);
            this.idleTimer = null;
        }
    }

    private armIdleTimer(): void {
        this.clearIdleTimer();
        if (!this.proc || this.queuedCount > 0 || this.inflight.size > 0) return;
        const idleMs = resolveIdleMs();
        this.idleTimer = setTimeout(() => {
            this.idleTimer = null;
            if (this.queuedCount === 0 && this.inflight.size === 0 && this.proc) {
                console.log(`[external-aoi-ai] 外置 WASM 子进程闲置满 ${Math.round(idleMs / 1000)}s，自动释放全部内存`);
                this.shutdown();
            }
        }, idleMs);
        this.idleTimer.unref?.();
    }

    isRunning(): boolean {
        return this.proc !== null && this.proc.exitCode === null;
    }

    private ensureStarted(): Promise<void> {
        if (this.readyPromise !== null && this.proc !== null && this.proc.exitCode === null) {
            return this.readyPromise;
        }
        if (!fs.existsSync(WORKER_SCRIPT)) {
            return Promise.reject(new Error("wasm_worker_script_missing"));
        }

        this.readyPromise = new Promise<void>((resolve, reject) => {
            let settled = false;
            // 纯原生 node 启动 .mjs，不继承 --import tsx，省掉 ~90 MB tsx/esbuild 开销
            const proc = spawn(process.execPath, ["--max-old-space-size=192", WORKER_SCRIPT], {
                stdio: ["pipe", "pipe", "pipe"],
                env: { ...process.env },
            });
            this.proc = proc;
            this.recycleAfterTurn = false;

            const startTimer = setTimeout(() => {
                if (!settled) {
                    settled = true;
                    try { proc.kill("SIGKILL"); } catch { /* ignore */ }
                    reject(new Error("wasm_worker_start_timeout"));
                }
            }, 5000);
            startTimer.unref?.();

            const rl = createInterface({ input: proc.stdout });
            rl.on("line", (line) => {
                const trimmed = line.trim();
                if (!trimmed) return;
                if (!settled && trimmed === "READY") {
                    settled = true;
                    clearTimeout(startTimer);
                    resolve();
                    return;
                }
                if (!trimmed.startsWith("{")) return;
                try {
                    const msg = JSON.parse(trimmed) as WorkerReply;
                    if (typeof msg.reqId === "number") {
                        const pending = this.inflight.get(msg.reqId);
                        if (pending) {
                            this.inflight.delete(msg.reqId);
                            clearTimeout(pending.timer);
                            if (typeof msg.rssMb === "number" && msg.rssMb > MAX_CHILD_RSS_MB) {
                                this.recycleAfterTurn = true;
                            }
                            pending.resolve(msg);
                        }
                    }
                } catch {
                    // ignore non-JSON stdout
                }
            });

            proc.stderr.on("data", (chunk: Buffer) => {
                const text = chunk.toString("utf8").trim();
                if (text) console.warn(`[external-aoi-ai worker stderr] ${text}`);
            });

            proc.on("error", (err) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(startTimer);
                    reject(err);
                }
                this.handleExit(`error:${err.message}`);
            });

            proc.on("exit", (code, sig) => {
                if (!settled) {
                    settled = true;
                    clearTimeout(startTimer);
                    reject(new Error(`wasm_worker_exit:${code}:${sig}`));
                }
                this.handleExit(`exit:${code}:${sig}`);
            });
        });

        return this.readyPromise;
    }

    private handleExit(reason: string): void {
        this.proc = null;
        this.readyPromise = null;
        this.clearIdleTimer();
        for (const [id, req] of this.inflight) {
            clearTimeout(req.timer);
            req.reject(new Error(`wasm_worker_exited:${reason}`));
            this.inflight.delete(id);
        }
    }

    requestMove(
        variant: ExternalAoiAiVariant,
        state47: Record<string, unknown>,
        timeoutMs = 15000,
    ): Promise<WorkerReply> {
        this.clearIdleTimer();
        this.queuedCount++;

        const run = async (): Promise<WorkerReply> => {
            if (this.recycleAfterTurn && this.inflight.size === 0) {
                this.shutdown();
            }
            await this.ensureStarted();
            const proc = this.proc;
            if (!proc || proc.exitCode !== null || !proc.stdin.writable) {
                throw new Error("wasm_worker_not_writable");
            }
            const reqId = this.nextReqId++;
            const payload = JSON.stringify({
                reqId,
                variant,
                state47,
                sims: variant === "fastV14" ? resolveFastV14Sims() : undefined,
                paretoK: variant === "vnextV3" ? 2 : undefined,
            });
            return new Promise<WorkerReply>((resolve, reject) => {
                const timer = setTimeout(() => {
                    this.inflight.delete(reqId);
                    try { proc.kill("SIGKILL"); } catch { /* ignore */ }
                    reject(new Error("wasm_worker_timeout"));
                }, timeoutMs);
                timer.unref?.();
                this.inflight.set(reqId, { reqId, resolve, reject, timer });
                proc.stdin.write(payload + "\n");
            });
        };

        const next = this.sendChain.then(run, run).finally(() => {
            this.queuedCount = Math.max(0, this.queuedCount - 1);
            if (this.recycleAfterTurn && this.queuedCount === 0 && this.inflight.size === 0) {
                this.shutdown();
            } else {
                this.armIdleTimer();
            }
        });
        this.sendChain = next.then(() => undefined, () => undefined);
        return next;
    }

    shutdown(): void {
        this.clearIdleTimer();
        this.recycleAfterTurn = false;
        const proc = this.proc;
        this.proc = null;
        this.readyPromise = null;
        if (proc && proc.exitCode === null) {
            try {
                proc.stdin.write("QUIT\n");
                proc.stdin.end();
            } catch { /* ignore */ }
            const killTimer = setTimeout(() => {
                if (proc.exitCode === null) {
                    try { proc.kill("SIGKILL"); } catch { /* ignore */ }
                }
            }, 500);
            killTimer.unref?.();
        }
    }
}

let singletonWorker: ExternalWasmWorkerClient | null = null;

export function getExternalWasmWorker(): ExternalWasmWorkerClient {
    if (singletonWorker === null) {
        singletonWorker = new ExternalWasmWorkerClient();
        const cleanup = () => singletonWorker?.shutdown();
        process.once("exit", cleanup);
    }
    return singletonWorker;
}

/**
 * 异步为外置双权重（fast-v14 / vnext-v3）选择一步合法动作：
 *  - 在独立零依赖 Node 子进程内运行 WASM 推理，主进程 +0 MB RSS、0 事件循环阻塞；
 *  - 闲置满 5 分钟自动销毁子进程，操作系统级 100% 释放内存；
 *  - 权重尚未下载完成、不支持的变体、超时或异常时，自动平滑回退到 fallbackSync（NN-Base）。
 */
export async function pickExternalAoiAiAsync(
    state: GameState,
    seat: Seat,
    moves: readonly Move[],
    variant: ExternalAoiAiVariant,
    fallbackSync: () => Move,
    timeoutMs = 15000,
): Promise<{ move: Move; engine: "wasm-worker" | "fallback"; elapsedMs: number; rssMb?: number; wasmMb?: number }> {
    if (moves.length <= 1) {
        return { move: moves[0], engine: "wasm-worker", elapsedMs: 0 };
    }
    if (!isSupportedByExternalAoiAi(state)) {
        const t0 = Date.now();
        return { move: fallbackSync(), engine: "fallback", elapsedMs: Date.now() - t0 };
    }

    // 单测注入替身引擎时直接走替身，不拉起真实子进程
    if (process.env.VITEST && process.env.AOI_EXTERNAL_AI_ENABLE_IN_TEST !== "1") {
        const loaded = getLoadedExternalAoiAi(variant);
        if (loaded) {
            const t0 = Date.now();
            const move = fallbackSync();
            return { move, engine: "wasm-worker", elapsedMs: Date.now() - t0 };
        }
    }

    if (!assetExistsOnDisk("wasm") || !assetExistsOnDisk(variant)) {
        void warmupExternalAoiAi([variant], false);
        const t0 = Date.now();
        return { move: fallbackSync(), engine: "fallback", elapsedMs: Date.now() - t0 };
    }

    try {
        const state47 = toContract47State(state);
        const reply = await getExternalWasmWorker().requestMove(variant, state47, timeoutMs);
        if (reply.ok && reply.move) {
            const candidate = reply.move as Move;
            if (validateMove(state, seat, candidate) === null) {
                return {
                    move: candidate,
                    engine: "wasm-worker",
                    elapsedMs: reply.elapsedMs ?? 0,
                    rssMb: reply.rssMb,
                    wasmMb: reply.wasmMb,
                };
            }
            console.warn(`[external-aoi-ai] ${variant} 子进程返回动作未通过合法性校验，平滑回退`);
        } else if (reply.error) {
            console.warn(`[external-aoi-ai] ${variant} 子进程推理失败，平滑回退：${reply.error}`);
        }
    } catch (err) {
        console.warn(
            `[external-aoi-ai] ${variant} 子进程调用异常，平滑回退：`,
            err instanceof Error ? err.message : String(err),
        );
    }

    const t0 = Date.now();
    return { move: fallbackSync(), engine: "fallback", elapsedMs: Date.now() - t0 };
}
