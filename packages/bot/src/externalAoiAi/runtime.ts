// 外置双权重运行时管理器：
//  - 启动时自动检查本地缓存目录（默认 <repo>/.cache/age-of-innovation-ai，或 AOI_EXTERNAL_AI_DIR）
//  - 若缺失则自动从公开仓库 Release 下载并校验 SHA-256，保证“启动即用”
//  - 单例 WASM 内核同时常驻 fast-v14（槽位 0）与 vnext-v3（槽位 1）
//  - 单元测试环境（VITEST）默认不触发公网下载，且支持测试注入替身引擎
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import {
    instantiateExternalAoiAiSync,
    type ExternalWasmAiEngine,
    type WasmResidentModel,
} from "./wasmSdk.js";

export type ExternalAoiAiVariant = "fastV14" | "vnextV3";

export interface ExternalAssetSpec {
    readonly key: "wasm" | ExternalAoiAiVariant;
    readonly fileName: string;
    readonly repoSubPath: string;
    readonly sha256: string;
}

export const EXTERNAL_AI_RELEASE_BASE =
    "https://github.com/vivi-shiki/age-of-innovation-ai/releases/download/v1.1.0";

export const EXTERNAL_AI_ASSETS: Readonly<Record<"wasm" | ExternalAoiAiVariant, ExternalAssetSpec>> = {
    wasm: {
        key: "wasm",
        fileName: "aoi_core.wasm",
        repoSubPath: "sdk/aoi_core.wasm",
        sha256: "967f69c1f69855b8d144e0bc77cbbd67728a33afd6c293bbddd560b028709d1e",
    },
    fastV14: {
        key: "fastV14",
        fileName: "fast-v14-iter0150-champion.json",
        repoSubPath: "models/legacy/fast-v14-iter0150-champion.json",
        sha256: "06aff0e867107e036bab371ba51c30f6d67791aa2292cf2d1372e30d64c1b458",
    },
    vnextV3: {
        key: "vnextV3",
        fileName: "vnext-v3-iter0005-champion.json",
        repoSubPath: "models/vnext/vnext-v3-iter0005-champion.json",
        sha256: "eb446c840d3aa99753b3617444abff634f337d934e631ef248cff53b760ab317",
    },
};

export interface LoadedExternalAoiAi {
    readonly engine: ExternalWasmAiEngine;
    readonly handles: Partial<Record<ExternalAoiAiVariant, WasmResidentModel>>;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const DEFAULT_CACHE_DIR = path.join(REPO_ROOT, ".cache/age-of-innovation-ai");
const DATA_CACHE_DIR = path.join(REPO_ROOT, "apps/backend/data/external-ai");
const SHARED_SERVER_CACHE_DIR = "/srv/aoi/shared/external-ai";

let loadedRuntime: LoadedExternalAoiAi | null = null;
let testOverride: LoadedExternalAoiAi | null = null;
let warmupPromise: Promise<void> | null = null;
const syncCheckedVariants = new Set<ExternalAoiAiVariant>();

export function getExternalAiSearchDirs(): string[] {
    const dirs: string[] = [];
    if (process.env.AOI_EXTERNAL_AI_DIR) {
        dirs.push(path.resolve(process.env.AOI_EXTERNAL_AI_DIR));
    }
    dirs.push(DEFAULT_CACHE_DIR, SHARED_SERVER_CACHE_DIR, DATA_CACHE_DIR);
    return [...new Set(dirs)];
}

function writableCacheDir(): string {
    if (process.env.AOI_EXTERNAL_AI_DIR) {
        return path.resolve(process.env.AOI_EXTERNAL_AI_DIR);
    }
    // 生产服务器 /srv/aoi/releases/<ver> 归 root 只读，普通用户 aoi 自动落到持久化可写的 apps/backend/data/external-ai
    try {
        fs.accessSync(REPO_ROOT, fs.constants.W_OK);
        return DEFAULT_CACHE_DIR;
    } catch {
        return DATA_CACHE_DIR;
    }
}

function sha256Hex(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex");
}

function envPathOverride(key: ExternalAssetSpec["key"]): string | undefined {
    if (key === "wasm") return process.env.AOI_CORE_WASM_PATH;
    if (key === "fastV14") return process.env.AOI_FAST_V14_PATH;
    return process.env.AOI_VNEXT_V3_PATH;
}

export function resolveExistingAssetPath(spec: ExternalAssetSpec): string | null {
    const explicit = envPathOverride(spec.key);
    const candidates: string[] = [...(explicit ? [path.resolve(explicit)] : [])];
    for (const dir of getExternalAiSearchDirs()) {
        candidates.push(path.join(dir, spec.fileName), path.join(dir, spec.repoSubPath));
    }
    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

function readVerifiedSync(filePath: string, expectedSha256: string): Uint8Array | null {
    try {
        const bytes = fs.readFileSync(filePath);
        if (sha256Hex(bytes) !== expectedSha256) {
            console.warn(`[external-aoi-ai] SHA-256 校验失败，跳过损坏文件：${filePath}`);
            return null;
        }
        return bytes;
    } catch {
        return null;
    }
}

async function ensureAssetDownloaded(spec: ExternalAssetSpec): Promise<string | null> {
    const existing = resolveExistingAssetPath(spec);
    if (existing && readVerifiedSync(existing, spec.sha256)) return existing;

    if (process.env.AOI_EXTERNAL_AI_DISABLE_DOWNLOAD === "1") return null;

    const dir = writableCacheDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, spec.fileName);
    const baseUrl = (process.env.AOI_EXTERNAL_AI_BASE_URL || EXTERNAL_AI_RELEASE_BASE).replace(/\/+$/, "");
    const url = `${baseUrl}/${spec.fileName}`;
    const tmp = `${target}.${process.pid}.tmp`;

    try {
        console.log(`[external-aoi-ai] 正在下载 ${spec.fileName} -> ${dir} ...`);
        const res = await fetch(url, { redirect: "follow" });
        if (!res.ok || !res.body) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        // 流式写盘 + 增量计算 SHA-256，主进程下载期内存占用 < 1 MB（避免 38MB arrayBuffer 冲击 500M 上限）
        const hash = createHash("sha256");
        let totalBytes = 0;
        const nodeStream = Readable.fromWeb(res.body as unknown as WebReadableStream);
        nodeStream.on("data", (chunk: Buffer) => {
            hash.update(chunk);
            totalBytes += chunk.byteLength;
        });
        await pipeline(nodeStream, fs.createWriteStream(tmp));
        const actual = hash.digest("hex");
        if (actual !== spec.sha256) {
            throw new Error(`SHA-256 mismatch: expected ${spec.sha256}, got ${actual}`);
        }
        fs.renameSync(tmp, target);
        console.log(`[external-aoi-ai] 已缓存并校验 ${spec.fileName} (${totalBytes} B)`);
        return target;
    } catch (err) {
        try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        } catch {
            // ignore cleanup failure
        }
        console.warn(
            `[external-aoi-ai] 下载 ${spec.fileName} 失败（将平滑回退到内置 AI）：`,
            err instanceof Error ? err.message : String(err),
        );
        return null;
    }
}

function tryMountFromDiskSync(variants: readonly ExternalAoiAiVariant[] = ["fastV14", "vnextV3"]): LoadedExternalAoiAi | null {
    const wasmPath = resolveExistingAssetPath(EXTERNAL_AI_ASSETS.wasm);
    if (!wasmPath) return null;
    const wasmBytes = readVerifiedSync(wasmPath, EXTERNAL_AI_ASSETS.wasm.sha256);
    if (!wasmBytes) return null;

    let engine = loadedRuntime?.engine;
    const handles: Partial<Record<ExternalAoiAiVariant, WasmResidentModel>> = {
        ...(loadedRuntime?.handles ?? {}),
    };

    if (!engine) {
        engine = instantiateExternalAoiAiSync(wasmBytes);
    }

    for (const variant of variants) {
        if (handles[variant]) continue;
        const spec = EXTERNAL_AI_ASSETS[variant];
        const modelPath = resolveExistingAssetPath(spec);
        if (!modelPath) continue;
        const modelBytes = readVerifiedSync(modelPath, spec.sha256);
        if (!modelBytes) continue;
        const reload = () => {
            const fresh = readVerifiedSync(modelPath, spec.sha256);
            if (!fresh) throw new Error(`External model missing or corrupted: ${modelPath}`);
            return fresh;
        };
        handles[variant] = engine.loadModel(modelBytes, reload);
        console.log(`[external-aoi-ai] 已装载 ${variant} (${handles[variant]!.arch} / ${handles[variant]!.version})`);
    }

    loadedRuntime = { engine, handles };
    return loadedRuntime;
}

/** 同步获取已就绪的外置 WASM 引擎与模型句柄；若本地已有缓存会立刻同步装载，否则返回 null（不阻塞事件循环） */
export function getLoadedExternalAoiAi(variant: ExternalAoiAiVariant): {
    engine: ExternalWasmAiEngine;
    handle: WasmResidentModel;
} | null {
    const active = testOverride ?? loadedRuntime;
    if (active?.handles[variant]) {
        return { engine: active.engine, handle: active.handles[variant]! };
    }
    if (testOverride !== null) return null;
    if (!syncCheckedVariants.has(variant)) {
        syncCheckedVariants.add(variant);
        try {
            tryMountFromDiskSync([variant]);
        } catch (err) {
            console.warn("[external-aoi-ai] 同步装载本地权重失败：", err instanceof Error ? err.message : String(err));
        }
        if (loadedRuntime?.handles[variant]) {
            return { engine: loadedRuntime.engine, handle: loadedRuntime.handles[variant]! };
        }
    }
    return null;
}

/** 启动预热：后台确保 WASM 与双权重文件均已下载并校验到本地磁盘缓存；仅在首次对局实际选用对应模型时按需挂载入 WASM 内存，零闲置内存占用 */
export function warmupExternalAoiAi(
    variants: readonly ExternalAoiAiVariant[] = ["fastV14"],
    mountImmediately = false,
): Promise<void> {
    if (testOverride !== null) return Promise.resolve();
    if (process.env.VITEST && process.env.AOI_EXTERNAL_AI_ENABLE_IN_TEST !== "1") {
        return Promise.resolve();
    }
    if (warmupPromise !== null) return warmupPromise;

    warmupPromise = (async () => {
        try {
            const wasmReady = await ensureAssetDownloaded(EXTERNAL_AI_ASSETS.wasm);
            if (!wasmReady) return;
            for (const variant of variants) {
                const ok = await ensureAssetDownloaded(EXTERNAL_AI_ASSETS[variant]);
                if (ok) syncCheckedVariants.delete(variant);
            }
            if (mountImmediately) {
                for (const v of variants) syncCheckedVariants.add(v);
                tryMountFromDiskSync(variants);
            }
        } catch (err) {
            console.warn("[external-aoi-ai] 预热失败（对局将自动回退内置 AI）：", err instanceof Error ? err.message : String(err));
        } finally {
            warmupPromise = null;
        }
    })();

    return warmupPromise;
}

/** 仅供单测注入替身引擎，或传 null 恢复真实运行时 */
export function setExternalAoiAiForTest(runtime: LoadedExternalAoiAi | null): void {
    testOverride = runtime;
}
