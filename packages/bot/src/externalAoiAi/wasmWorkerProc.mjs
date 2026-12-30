// 独立零依赖 Node.js ESM 外置 WASM 推理子进程：
//  - 不加载 tsx / esbuild / @aoi/engine，仅依赖 Node 原生模块与 WebAssembly，进程底噪仅 ~35 MB
//  - 与主服务进程完全隔离 RSS（绝不触发 PM2 max_memory_restart: "500M"），且 0 阻塞主服事件循环
//  - 按需挂载单个模型槽位，单次调用解包后若 WASM 线性内存超过阈值（默认 192 MB）自动 <1ms 重建实例
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const CONTRACT47_TABLES = {
    faction: [
        "blessed", "felines", "goblins", "illusionists", "inventors", "lizards",
        "moles", "monks", "navigators", "omar", "philosophers", "psychics",
        "aristocrats", "mechas", "urbaneers", "riverguards", "libellas", "futurists",
    ],
    palace: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    competency: [
        "incomeBookPower", "bonusToolVpCoins", "passLowestScience", "incomeToolLevel",
        "bonusSpades", "tower", "incomeVpCoins", "passCityVp", "borderWorkshopVp",
        "actionPower4", "scholarVp", "annexes", "bookUnlock", "timeTravelPowerTool",
        "cityVpBook", "sailingTool", "actionGuildVpCoins",
    ],
    innovation: [
        "palace", "colleges", "workshop", "libraries", "steel", "school", "university",
        "monument", "guild", "deusExMachina", "tradingRoutes", "professors",
        "communications", "architecture", "steamPower", "leagueOfCities", "sewerage",
        "census", "ponteVecchio", "metropolis", "constitution",
    ],
    map: ["aoi-base", "aoi-small"],
    bonus: [
        "riverWorkshop", "scholarSend", "guildBuild", "bigBuildingsPass", "spadeAction",
        "bridgeAction", "levelAction", "schoolsPass", "power4coins2", "coins6",
        "timeTravelAction", "bridgePass", "workshopPass",
    ],
    city: ["tools", "spades", "books", "coins", "levels", "power", "scholar", "unlock"],
    round: [
        "workshopLaw", "workshopBanking", "guildLaw", "guildMedicine", "schoolBanking",
        "bigMedicine", "bigBanking", "spadeEngineering", "levelMedicine",
        "cityEngineering", "trackEngineering", "innovationLaw",
    ],
    planning: ["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"],
};

const VOCABULARY = [...new Set(Object.values(CONTRACT47_TABLES).flat().map(String))];
const INITIAL_VOCABULARY = new Map(VOCABULARY.map((v, i) => [v, i]));
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf8", { fatal: true, ignoreBOM: true });

const PUCT_ARCHES = new Set([
    "attn-v6", "attn-v7", "fast-v8", "fast-v9", "fast-v10",
    "fast-v11", "fast-v12", "fast-v13", "fast-v14",
]);

const ASSETS = {
    wasm: {
        fileName: "aoi_core.wasm",
        repoSubPath: "sdk/aoi_core.wasm",
        sha256: "967f69c1f69855b8d144e0bc77cbbd67728a33afd6c293bbddd560b028709d1e",
    },
    fastV14: {
        fileName: "fast-v14-iter0150-champion.json",
        repoSubPath: "models/legacy/fast-v14-iter0150-champion.json",
        sha256: "06aff0e867107e036bab371ba51c30f6d67791aa2292cf2d1372e30d64c1b458",
    },
    vnextV3: {
        fileName: "vnext-v3-iter0005-champion.json",
        repoSubPath: "models/vnext/vnext-v3-iter0005-champion.json",
        sha256: "eb446c840d3aa99753b3617444abff634f337d934e631ef248cff53b760ab317",
    },
};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../../../..");
const DEFAULT_CACHE_DIR = path.join(REPO_ROOT, ".cache/age-of-innovation-ai");
const DATA_CACHE_DIR = path.join(REPO_ROOT, "apps/backend/data/external-ai");
const SHARED_SERVER_CACHE_DIR = "/srv/aoi/shared/external-ai";

function pack(value) {
    const out = [47, 1];
    const seen = new Map(INITIAL_VOCABULARY);
    const put = (x) => {
        while (x >= 128) {
            out.push((x & 127) | 128);
            x >>>= 7;
        }
        out.push(x);
    };
    const buf = new DataView(new ArrayBuffer(8));
    function write(v, depth) {
        if (depth > 96) throw new Error("kernel nesting");
        if (v === undefined) { out.push(0); return; }
        if (v === null) { out.push(1); return; }
        if (typeof v === "boolean") { out.push(v ? 3 : 2); return; }
        if (typeof v === "number") {
            if (Number.isInteger(v) && Math.abs(v) < 0x40000000 && !Object.is(v, -0)) {
                out.push(4);
                put(v < 0 ? -2 * v - 1 : v * 2);
            } else {
                buf.setFloat64(0, v, true);
                out.push(5);
                for (let i = 0; i < 8; i++) out.push(buf.getUint8(i));
            }
            return;
        }
        if (typeof v === "string") {
            const id = seen.get(v);
            if (id !== undefined) { out.push(6); put(id); return; }
            seen.set(v, seen.size);
            const bytes = textEncoder.encode(v);
            if (textDecoder.decode(bytes) !== v) throw new Error("invalid UTF-16");
            out.push(7);
            put(bytes.length);
            for (const b of bytes) out.push(b);
            return;
        }
        if (Array.isArray(v)) {
            out.push(8);
            put(v.length);
            for (const x of v) write(x, depth + 1);
            return;
        }
        if (typeof v !== "object") throw new Error("unsupported kernel value");
        const keys = Object.keys(v);
        out.push(9);
        put(keys.length);
        for (const key of keys) {
            write(key, depth + 1);
            write(v[key], depth + 1);
        }
    }
    write(value, 0);
    return Uint8Array.from(out);
}

function unpack(bytes) {
    const strings = VOCABULARY.slice();
    let pos = 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const byte = () => view.getUint8(pos++);
    function uint() {
        let x = 0;
        for (let i = 0; i < 35; i += 7) {
            const b = byte();
            x += (b & 127) * 2 ** i;
            if (b < 128 && x <= 0xffffffff) return x;
        }
        throw new Error("invalid length");
    }
    function read(depth) {
        if (depth > 96) throw new Error("kernel nesting");
        switch (byte()) {
            case 0: return undefined;
            case 1: return null;
            case 2: return false;
            case 3: return true;
            case 4: { const u = uint(); return u & 1 ? -(u + 1) / 2 : u / 2; }
            case 5: { pos += 8; return view.getFloat64(pos - 8, true); }
            case 6: {
                const word = strings[uint()];
                if (word === undefined) throw new Error("bad reference");
                return word;
            }
            case 7: {
                const n = uint();
                if (n > bytes.length - pos) throw new Error("truncated");
                const s = textDecoder.decode(bytes.subarray(pos, pos + n));
                pos += n;
                strings.push(s);
                return s;
            }
            case 8: {
                const a = [];
                for (let n = uint(); n; n--) a.push(read(depth + 1));
                return a;
            }
            case 9: {
                const o = {};
                for (let n = uint(); n; n--) {
                    const k = read(depth + 1);
                    if (typeof k !== "string" || Object.hasOwn(o, k)) throw new Error("bad key");
                    const v = read(depth + 1);
                    if (k === "__proto__") {
                        Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
                    } else {
                        o[k] = v;
                    }
                }
                return o;
            }
            default:
                throw new Error("invalid tag");
        }
    }
    if (byte() !== 47 || byte() !== 1) throw new Error("invalid kernel version");
    const value = read(0);
    if (pos !== bytes.length) throw new Error("trailing data");
    return value;
}

const maxWasmMemBytes = (() => {
    const mb = Number(process.env.AOI_WASM_MAX_MEM_MB);
    const capped = Number.isFinite(mb) && mb >= 96 ? mb : 192;
    return Math.round(capped * 1024 * 1024);
})();

function resolveAssetPath(key) {
    const spec = ASSETS[key];
    const explicit =
        key === "wasm" ? process.env.AOI_CORE_WASM_PATH :
        key === "fastV14" ? process.env.AOI_FAST_V14_PATH :
        process.env.AOI_VNEXT_V3_PATH;
    const searchDirs = [
        ...(process.env.AOI_EXTERNAL_AI_DIR ? [path.resolve(process.env.AOI_EXTERNAL_AI_DIR)] : []),
        DEFAULT_CACHE_DIR,
        SHARED_SERVER_CACHE_DIR,
        DATA_CACHE_DIR,
    ];
    const candidates = [...(explicit ? [path.resolve(explicit)] : [])];
    for (const dir of searchDirs) {
        candidates.push(path.join(dir, spec.fileName), path.join(dir, spec.repoSubPath));
    }
    for (const p of candidates) {
        if (fs.existsSync(p)) return p;
    }
    return null;
}

const verifiedPaths = new Set();
function readAssetBytes(key) {
    const filePath = resolveAssetPath(key);
    if (!filePath) throw new Error(`missing_asset:${key}`);
    const bytes = fs.readFileSync(filePath);
    if (!verifiedPaths.has(filePath)) {
        const actual = createHash("sha256").update(bytes).digest("hex");
        if (actual !== ASSETS[key].sha256) {
            throw new Error(`sha256_mismatch:${key}`);
        }
        verifiedPaths.add(filePath);
    }
    return bytes;
}

let wasmModule = null;
let abi = null;
let nextSlot = 0;
const slots = [undefined, undefined];
const handles = {};

function ensureAbi() {
    if (!wasmModule) {
        const wasmBytes = readAssetBytes("wasm");
        wasmModule = new WebAssembly.Module(wasmBytes);
        if (WebAssembly.Module.imports(wasmModule).length > 0) {
            throw new Error("Unexpected WASM host imports in aoi_core.wasm");
        }
    }
    if (!abi) {
        abi = new WebAssembly.Instance(wasmModule).exports;
        slots[0] = undefined;
        slots[1] = undefined;
        nextSlot = 0;
    }
    return abi;
}

function resetAbi() {
    slots[0] = undefined;
    slots[1] = undefined;
    nextSlot = 0;
    abi = wasmModule ? new WebAssembly.Instance(wasmModule).exports : null;
}

function callKernel(name, ...args) {
    const cur = ensureAbi();
    const bytes = pack([name, args]);
    let result;
    try {
        const ptr = cur.reserve(bytes.length);
        new Uint8Array(cur.memory.buffer, ptr, bytes.length).set(bytes);
        const size = cur.execute();
        if (!size) throw new Error("Invalid kernel packet");
        result = unpack(new Uint8Array(cur.memory.buffer, cur.output(), size));
        if (name !== "modelMeta" && cur.memory.buffer.byteLength > maxWasmMemBytes) {
            resetAbi();
        }
    } catch (err) {
        resetAbi();
        throw err;
    }
    if (!Array.isArray(result) || result[0] !== null) {
        throw new Error(String(Array.isArray(result) ? result[0] : "invalid response"));
    }
    return result[1];
}

function loadRawIntoSlot(slot, bytes) {
    const cur = ensureAbi();
    const ptr = cur.reserve(bytes.length);
    new Uint8Array(cur.memory.buffer, ptr, bytes.length).set(bytes);
    return Boolean(cur.load_model(slot));
}

function ensureModelSlot(variant) {
    let h = handles[variant];
    if (h) {
        if (slots[0] === variant) return { slot: 0, meta: h };
        if (slots[1] === variant) return { slot: 1, meta: h };
    }
    const bytes = readAssetBytes(variant);
    const slot = nextSlot;
    nextSlot = (nextSlot + 1) % 2;
    if (!loadRawIntoSlot(slot, bytes)) {
        slots[slot] = undefined;
        throw new Error(`load_failed:${variant}`);
    }
    if (!h) {
        const meta = callKernel("modelMeta", slot);
        if (!meta) {
            slots[slot] = undefined;
            throw new Error(`meta_failed:${variant}`);
        }
        h = meta;
        handles[variant] = h;
    }
    slots[slot] = variant;
    return { slot, meta: h };
}

function chooseMove(variant, state47, sims, paretoK) {
    const { slot, meta } = ensureModelSlot(variant);
    if (meta.kind === "vnext") {
        const raw = callKernel("vnextSearch", slot, state47, {
            temperature: 0,
            rngSeed: 0,
            paretoK: paretoK ?? 2,
        });
        return raw.execSeq?.[0];
    }
    const s = Math.max(1, Math.min(96, Math.round(sims ?? 16)));
    const fn = PUCT_ARCHES.has(meta.arch) ? "puctSearch" : "pureSearch";
    const raw = callKernel(fn, slot, state47, s, 0, 0);
    return raw.moves?.[raw.pick];
}

process.stdout.write("READY\n");

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed === "QUIT") {
        process.exit(0);
    }
    let msg;
    try {
        msg = JSON.parse(trimmed);
    } catch {
        process.stdout.write(JSON.stringify({ reqId: 0, error: "bad_json" }) + "\n");
        return;
    }
    if (msg.cmd === "quit") {
        process.exit(0);
    }
    const t0 = performance.now();
    try {
        const move = chooseMove(msg.variant, msg.state47, msg.sims, msg.paretoK);
        const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
        const rssMb = Math.round((process.memoryUsage().rss / 1048576) * 10) / 10;
        const wasmMb = abi ? Math.round((abi.memory.buffer.byteLength / 1048576) * 10) / 10 : 0;
        process.stdout.write(JSON.stringify({ reqId: msg.reqId, ok: true, move, elapsedMs, rssMb, wasmMb }) + "\n");
    } catch (err) {
        const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
        process.stdout.write(
            JSON.stringify({
                reqId: msg.reqId,
                ok: false,
                error: err instanceof Error ? err.message : String(err),
                elapsedMs,
            }) + "\n",
        );
    }
});
