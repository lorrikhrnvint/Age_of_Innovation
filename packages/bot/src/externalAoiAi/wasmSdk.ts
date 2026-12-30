// Zero-dependency Contract 47 WASM codec & inference kernel wrapper
// Source: https://github.com/vivi-shiki/age-of-innovation-ai (MIT License)

export const CONTRACT47_TABLES = {
    faction: [
        "blessed",
        "felines",
        "goblins",
        "illusionists",
        "inventors",
        "lizards",
        "moles",
        "monks",
        "navigators",
        "omar",
        "philosophers",
        "psychics",
        "aristocrats",
        "mechas",
        "urbaneers",
        "riverguards",
        "libellas",
        "futurists",
    ],
    palace: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    competency: [
        "incomeBookPower",
        "bonusToolVpCoins",
        "passLowestScience",
        "incomeToolLevel",
        "bonusSpades",
        "tower",
        "incomeVpCoins",
        "passCityVp",
        "borderWorkshopVp",
        "actionPower4",
        "scholarVp",
        "annexes",
        "bookUnlock",
        "timeTravelPowerTool",
        "cityVpBook",
        "sailingTool",
        "actionGuildVpCoins",
    ],
    innovation: [
        "palace",
        "colleges",
        "workshop",
        "libraries",
        "steel",
        "school",
        "university",
        "monument",
        "guild",
        "deusExMachina",
        "tradingRoutes",
        "professors",
        "communications",
        "architecture",
        "steamPower",
        "leagueOfCities",
        "sewerage",
        "census",
        "ponteVecchio",
        "metropolis",
        "constitution",
    ],
    map: ["aoi-base", "aoi-small"],
    bonus: [
        "riverWorkshop",
        "scholarSend",
        "guildBuild",
        "bigBuildingsPass",
        "spadeAction",
        "bridgeAction",
        "levelAction",
        "schoolsPass",
        "power4coins2",
        "coins6",
        "timeTravelAction",
        "bridgePass",
        "workshopPass",
    ],
    city: ["tools", "spades", "books", "coins", "levels", "power", "scholar", "unlock"],
    round: [
        "workshopLaw",
        "workshopBanking",
        "guildLaw",
        "guildMedicine",
        "schoolBanking",
        "bigMedicine",
        "bigBanking",
        "spadeEngineering",
        "levelMedicine",
        "cityEngineering",
        "trackEngineering",
        "innovationLaw",
    ],
    planning: ["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"],
} as const;

const VOCABULARY = [...new Set(Object.values(CONTRACT47_TABLES).flat().map(String))];
const INITIAL_VOCABULARY = new Map(VOCABULARY.map((v, i) => [v, i]));
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf8", { fatal: true, ignoreBOM: true });

export interface WasmResidentModel {
    readonly __aoiWasmModel: true;
    readonly slot: number;
    readonly kind: "net" | "vnext";
    readonly arch: string;
    readonly version: string;
    readonly stateDim: number;
    readonly actionDim: number;
    readonly hiddenDim: number;
    readonly attnDim: number;
    readonly policyBias: number;
    readonly isPure: boolean;
    readonly calibration?: number[];
}

export interface ExternalChooseMoveOptions {
    model?: WasmResidentModel;
    sims?: number;
    temperature?: number;
    paretoK?: number;
    rngSeed?: number;
    leechThreshold?: boolean;
    gamma?: number;
}

export interface ExternalChooseMoveResult {
    readonly kind: "net" | "vnext";
    readonly arch: string;
    readonly version: string;
    readonly seat: number;
    readonly move: unknown;
    readonly moves: unknown[];
    readonly vpPred: number;
}

export interface ExternalWasmAiEngine {
    readonly model: WasmResidentModel | null;
    loadModel(bytes: Uint8Array, reload?: () => Uint8Array): WasmResidentModel;
    chooseMove(state47: Record<string, unknown>, opts?: ExternalChooseMoveOptions): ExternalChooseMoveResult;
}

interface RawKernelAbi {
    memory: WebAssembly.Memory;
    reserve(n: number): number;
    execute(): number;
    output(): number;
    load_model(slot: number): number;
}

function pack(value: unknown): Uint8Array {
    const out = [47, 1];
    const seen = new Map(INITIAL_VOCABULARY);
    const put = (x: number) => {
        while (x >= 128) {
            out.push((x & 127) | 128);
            x >>>= 7;
        }
        out.push(x);
    };
    const buf = new DataView(new ArrayBuffer(8));
    function write(v: unknown, depth: number): void {
        if (depth > 96) throw new Error("kernel nesting");
        if (v === undefined) {
            out.push(0);
            return;
        }
        if (v === null) {
            out.push(1);
            return;
        }
        if (typeof v === "boolean") {
            out.push(v ? 3 : 2);
            return;
        }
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
            if (id !== undefined) {
                out.push(6);
                put(id);
                return;
            }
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
        const rec = v as Record<string, unknown>;
        const keys = Object.keys(rec);
        out.push(9);
        put(keys.length);
        for (const key of keys) {
            write(key, depth + 1);
            write(rec[key], depth + 1);
        }
    }
    write(value, 0);
    return Uint8Array.from(out);
}

function unpack(bytes: Uint8Array): unknown {
    const strings = VOCABULARY.slice();
    let pos = 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const byte = () => view.getUint8(pos++);
    function uint(): number {
        let x = 0;
        for (let i = 0; i < 35; i += 7) {
            const b = byte();
            x += (b & 127) * 2 ** i;
            if (b < 128 && x <= 0xffffffff) return x;
        }
        throw new Error("invalid length");
    }
    function read(depth: number): unknown {
        if (depth > 96) throw new Error("kernel nesting");
        switch (byte()) {
            case 0: return undefined;
            case 1: return null;
            case 2: return false;
            case 3: return true;
            case 4: {
                const u = uint();
                return u & 1 ? -(u + 1) / 2 : u / 2;
            }
            case 5: {
                pos += 8;
                return view.getFloat64(pos - 8, true);
            }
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
                const a: unknown[] = [];
                for (let n = uint(); n; n--) a.push(read(depth + 1));
                return a;
            }
            case 9: {
                const o: Record<string, unknown> = {};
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

const PUCT_ARCHES = new Set([
    "attn-v6",
    "attn-v7",
    "fast-v8",
    "fast-v9",
    "fast-v10",
    "fast-v11",
    "fast-v12",
    "fast-v13",
    "fast-v14",
]);

const DEFAULT_MAX_WASM_MEM_BYTES = (() => {
    const mb = Number(process.env.AOI_WASM_MAX_MEM_MB);
    const cappedMb = Number.isFinite(mb) && mb >= 96 ? mb : 256;
    return Math.round(cappedMb * 1024 * 1024);
})();

export function instantiateExternalAoiAiSync(wasmBytes: Uint8Array, maxMemoryBytes = DEFAULT_MAX_WASM_MEM_BYTES): ExternalWasmAiEngine {
    const module = new WebAssembly.Module(wasmBytes as unknown as BufferSource);
    if (WebAssembly.Module.imports(module).length > 0) {
        throw new Error("Unexpected WASM host imports in aoi_core.wasm");
    }
    const instantiate = () => new WebAssembly.Instance(module).exports as unknown as RawKernelAbi;
    let abi = instantiate();
    const slots: Array<{ ref: WasmResidentModel } | undefined> = [undefined, undefined];
    const reloaders = new WeakMap<WasmResidentModel, () => Uint8Array>();
    let nextSlot = 0;
    let activeModel: WasmResidentModel | null = null;

    function call<T>(name: string, ...args: unknown[]): T {
        const bytes = pack([name, args]);
        let result: unknown;
        try {
            const ptr = abi.reserve(bytes.length);
            new Uint8Array(abi.memory.buffer, ptr, bytes.length).set(bytes);
            const size = abi.execute();
            if (!size) throw new Error("Invalid kernel packet");
            result = unpack(new Uint8Array(abi.memory.buffer, abi.output(), size));
            if (name !== "modelMeta" && abi.memory.buffer.byteLength > maxMemoryBytes) {
                // WebAssembly 线性内存只增不减；超过阈值时在解包完成后立刻重建轻量实例（<1ms），防止长期运行撑爆小内存服务器
                slots[0] = undefined;
                slots[1] = undefined;
                nextSlot = 0;
                abi = instantiate();
            }
        } catch (error) {
            slots[0] = undefined;
            slots[1] = undefined;
            nextSlot = 0;
            abi = instantiate();
            throw error;
        }
        if (!Array.isArray(result) || result[0] !== null) {
            throw new Error(String(Array.isArray(result) ? result[0] : "invalid response"));
        }
        return result[1] as T;
    }

    function loadRawIntoSlot(slot: number, bytes: Uint8Array): boolean {
        const ptr = abi.reserve(bytes.length);
        new Uint8Array(abi.memory.buffer, ptr, bytes.length).set(bytes);
        return Boolean(abi.load_model(slot));
    }

    function loadModel(bytes: Uint8Array, reload?: () => Uint8Array): WasmResidentModel {
        const slot = nextSlot;
        nextSlot = (nextSlot + 1) % 2;
        if (!loadRawIntoSlot(slot, bytes)) {
            slots[slot] = undefined;
            throw new Error("Failed to load external neural weights into WASM slot");
        }
        const meta = call<Omit<WasmResidentModel, "__aoiWasmModel" | "slot"> | null>("modelMeta", slot);
        if (!meta) {
            slots[slot] = undefined;
            throw new Error("Failed to read loaded model metadata");
        }
        const handle: WasmResidentModel = { __aoiWasmModel: true, slot, ...meta };
        slots[slot] = { ref: handle };
        reloaders.set(handle, reload ?? (() => bytes));
        activeModel = handle;
        return handle;
    }

    function modelSlot(net: WasmResidentModel): number {
        if (slots[0]?.ref === net) return 0;
        if (slots[1]?.ref === net) return 1;
        const slot = nextSlot;
        nextSlot = (nextSlot + 1) % 2;
        const reload = reloaders.get(net);
        if (!reload || !loadRawIntoSlot(slot, reload())) {
            slots[slot] = undefined;
            throw new Error("Failed to reload external neural weights");
        }
        slots[slot] = { ref: net };
        return slot;
    }

    function chooseMove(
        state47: Record<string, unknown>,
        opts: ExternalChooseMoveOptions = {},
    ): ExternalChooseMoveResult {
        const target = opts.model ?? activeModel;
        if (!target) throw new Error("No external AI model loaded");
        const slot = modelSlot(target);
        if (target.kind === "vnext") {
            const raw = call<{
                seat: number;
                execSeq: unknown[];
                seatScores?: number[];
            }>("vnextSearch", slot, state47, {
                temperature: opts.temperature ?? 0,
                rngSeed: opts.rngSeed ?? 0,
                ...(opts.paretoK !== undefined ? { paretoK: opts.paretoK } : {}),
                ...(opts.leechThreshold !== undefined ? { leechThreshold: opts.leechThreshold } : {}),
                ...(opts.gamma !== undefined ? { gamma: opts.gamma } : {}),
            });
            return {
                kind: "vnext",
                arch: target.arch,
                version: target.version,
                seat: raw.seat,
                move: raw.execSeq[0],
                moves: raw.execSeq,
                vpPred: raw.seatScores?.[raw.seat] ?? 0,
            };
        }

        const sims = Math.max(1, Math.min(96, Math.round(opts.sims ?? 16)));
        const fn = PUCT_ARCHES.has(target.arch) ? "puctSearch" : "pureSearch";
        const raw = call<{
            seat: number;
            moves: unknown[];
            pick: number;
            vpPred: number;
        }>(fn, slot, state47, sims, 0, 0);
        const move = raw.moves[raw.pick];
        return {
            kind: "net",
            arch: target.arch,
            version: target.version,
            seat: raw.seat,
            move,
            moves: move ? [move] : [],
            vpPred: raw.vpPred,
        };
    }

    return {
        get model() {
            return activeModel;
        },
        loadModel,
        chooseMove,
    };
}
