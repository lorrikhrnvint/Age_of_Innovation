// 两种电脑对打，出一份报告。在你的 Mac 上跑：
//
//   npm run match -w packages/bot -- --a random --b random --players 2 --seeds 400
//
// 参数：
//   --a、--b        两种电脑的名字（--list 列出有哪些）
//   --players       人数，2~5
//   --seeds         一共打几个种子（每个种子 2 人局打 2 局、N 人局打 2N 局，换座位）
//   --from          种子从几号开始，默认 1
//   --setup         开局方式：sets（固定组合，默认）/ draft（轮抽）/ draftAll（全摆轮抽）
//   --no-enhanced   不开强化包（默认开）
//   --expansion     开过去与未来扩展（默认关）
//   --jobs          同时开几个进程，默认 CPU 核数 − 2（最少 1、最多 6）
//   --name          结果放在 runs/<name>/，默认 a-vs-b-2p 这样
//   --own-setup     选组合、轮抽由各自的电脑选（初始工坊还是随机放）；不写的话开局只看种子，两边一样（M9-4）
//
// onePlyBp（开局按 BP 选的 AI 电脑）要先跑 python3 tools/assets/make_bp_data.py 生成 BP 数据才有。
// turnAheadTuned（调出来的权重，M9-7）要在命令前写 AOI_TUNED_WEIGHTS=<权重文件>，见 scripts/weightsFile.ts。
//
// 中途停了（Ctrl+C、合上盖子）再跑一次同样的命令，跑过的种子不重跑。
// --seeds 改大了也接着跑；别的参数和上次不一样会拒绝，免得两次的结果混在一起。
import { fork, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import {
    DEFAULT_CONFIG, PLAYERS, playerByName, reportOf, summarizeMatch,
    type MatchConfig, type SeedRecord, type SetupKind,
} from "../src/index.ts";
import { registerBpPlayers } from "./bpFile.ts";
import { registerTunedPlayer } from "./weightsFile.ts";

registerBpPlayers();
registerTunedPlayer();

function parseArgs(argv: string[]): Record<string, string | true> {
    const out: Record<string, string | true> = {};
    for (let i = 0; i < argv.length; i++) {
        const key = argv[i];
        if (!key.startsWith("--")) throw new Error(`看不懂这个参数：${key}`);
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) out[key.slice(2)] = true;
        else { out[key.slice(2)] = next; i++; }
    }
    return out;
}

function intArg(args: Record<string, string | true>, key: string, fallback: number): number {
    const v = args[key];
    if (v === undefined) return fallback;
    const n = Number(v);
    if (!Number.isInteger(n)) throw new Error(`--${key} 要是整数，收到 ${String(v)}`);
    return n;
}

const args = parseArgs(process.argv.slice(2));
if (args.list === true) {
    for (const p of PLAYERS.values()) console.log(`${p.name}　${p.description}`);
    process.exit(0);
}
if (typeof args.a !== "string" || typeof args.b !== "string") {
    console.error("要写 --a 和 --b（两种电脑的名字）。--list 列出有哪些");
    process.exit(1);
}
playerByName(args.a);
playerByName(args.b);
const setup = (args.setup ?? DEFAULT_CONFIG.setup) as SetupKind;
if (!["sets", "draft", "draftAll"].includes(setup)) throw new Error(`--setup 只能是 sets / draft / draftAll，收到 ${setup}`);

const config: MatchConfig = {
    ...DEFAULT_CONFIG,
    a: args.a,
    b: args.b,
    players: intArg(args, "players", 2),
    setup,
    enhanced: args["no-enhanced"] !== true,
    expansion: args.expansion === true,
    from: intArg(args, "from", DEFAULT_CONFIG.from),
    seeds: intArg(args, "seeds", DEFAULT_CONFIG.seeds),
    ownSetup: args["own-setup"] === true,
};
if (config.players < 2 || config.players > 5) throw new Error("--players 要是 2~5");
const jobs = Math.max(1, intArg(args, "jobs", Math.min(6, Math.max(1, availableParallelism() - 2))));
const name = typeof args.name === "string" ? args.name : `${config.a}-vs-${config.b}-${config.players}p`;

// ---------- 结果放哪、上次跑到哪 ----------

const dir = fileURLToPath(new URL(`../runs/${name}/`, import.meta.url));
mkdirSync(dir, { recursive: true });
const configFile = `${dir}config.json`;
const recordsFile = `${dir}records.jsonl`;
/** 除了种子数，配置一样吗（按键名排好再比）。以前跑的没有后来加的项（ownSetup），当作默认值 */
const canonical = (x: MatchConfig) => JSON.stringify(Object.entries({ ...DEFAULT_CONFIG, ...x, seeds: 0 }).sort(([p], [q]) => p.localeCompare(q)));
const sameExceptSeeds = (x: MatchConfig, y: MatchConfig) => canonical(x) === canonical(y);
if (existsSync(configFile)) {
    const before = JSON.parse(readFileSync(configFile, "utf8")) as MatchConfig;
    if (!sameExceptSeeds(before, config)) {
        console.error(`runs/${name}/ 里是另一种配置跑的：\n  上次 ${JSON.stringify(before)}\n  这次 ${JSON.stringify(config)}\n换一个 --name，或者把这个目录挪走。`);
        process.exit(1);
    }
}
writeFileSync(configFile, JSON.stringify(config, null, 2));

const records = new Map<number, SeedRecord>();
if (existsSync(recordsFile)) {
    for (const line of readFileSync(recordsFile, "utf8").split("\n")) {
        if (line.trim() === "") continue;
        try {
            const r = JSON.parse(line) as SeedRecord;
            records.set(r.seed, r);
        } catch {
            // 上次写到一半被打断的最后一行：不要了，这个种子重跑
        }
    }
}
const wanted = Array.from({ length: config.seeds }, (_, i) => config.from + i);
const todo = wanted.filter((s) => !records.has(s));
console.log(`${config.a} 对 ${config.b}，${config.players} 人局，种子 ${config.from}～${config.from + config.seeds - 1}：跑过 ${wanted.length - todo.length} 个，还要跑 ${todo.length} 个，${jobs} 个进程`);

// Mac 上跑的时候不让电脑睡着（跑完自己失效）
if (process.platform === "darwin" && todo.length > 0) {
    spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore", detached: true }).unref();
}

function finish(): void {
    const mine = wanted.flatMap((s) => (records.has(s) ? [records.get(s)!] : []));
    const report = reportOf(config, mine);
    writeFileSync(`${dir}report.md`, report);
    writeFileSync(`${dir}summary.json`, JSON.stringify(summarizeMatch(config, mine).summary, null, 2));
    console.log("\n" + report);
    console.log(`报告：packages/bot/runs/${name}/report.md`);
}

// ---------- 分给几个进程去跑 ----------

if (todo.length === 0) {
    finish();
} else {
    const workerFile = fileURLToPath(new URL("./matchWorker.ts", import.meta.url));
    const start = Date.now();
    let next = 0;
    let finished = 0;
    let lastPrint = 0;
    let alive = Math.min(jobs, todo.length);
    const sendNext = (w: ReturnType<typeof fork>) => {
        if (next < todo.length) w.send({ config, seed: todo[next++] });
        else w.disconnect();
    };
    for (let i = 0; i < alive; i++) {
        const w = fork(workerFile);
        w.on("message", (r: SeedRecord) => {
            records.set(r.seed, r);
            appendFileSync(recordsFile, JSON.stringify(r) + "\n");
            finished++;
            const now = Date.now();
            if (now - lastPrint > 15000 || finished === todo.length) {
                lastPrint = now;
                const left = ((now - start) / finished) * (todo.length - finished) / 60000;
                console.log(`  ${finished}/${todo.length} 个种子，还要大约 ${left.toFixed(1)} 分钟`);
            }
            sendNext(w);
        });
        w.on("exit", (code) => {
            if (code !== 0) console.error(`有一个进程异常退出了（${code}）。再跑一次同样的命令会接着跑`);
            if (--alive === 0) finish();
        });
        sendNext(w);
    }
}
