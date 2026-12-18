// 调权重（M9-7）的一代：train/tune.py 写好这一代的候选（gen-0007.json），调这个脚本打完、写回每组的分。
// 不用自己跑，tune.py 会调它：
//
//   npx tsx scripts/tuneEval.ts runs/tune/<名字> 7 [--jobs 6]
//
// 读：<目录>/config.json（每代几个种子、对随机电脑的占多少、从哪份权重调起、对手是谁）、<目录>/gen-0007.json（候选的 θ）
// 写：<目录>/gen-0007-games.jsonl（每打完一个种子写一行；中途停了再跑，打过的不重打）、<目录>/gen-0007-fitness.json（每组的分）
import { fork, spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { fileURLToPath } from "node:url";
import { fitnessOf, generationSeeds, type TuneGame } from "../src/index.ts";

const [dirArg, genArg, ...rest] = process.argv.slice(2);
if (dirArg === undefined || genArg === undefined) {
    console.error("用法：npx tsx scripts/tuneEval.ts <目录> <第几代> [--jobs N]");
    process.exit(2);
}
const dir = dirArg.endsWith("/") ? dirArg : `${dirArg}/`;
const g = Number(genArg);
const jobsArg = rest.indexOf("--jobs");
const jobs = jobsArg >= 0 ? Number(rest[jobsArg + 1]) : Math.max(1, Math.min(6, cpus().length - 2));
const tag = String(g).padStart(4, "0");

const config = JSON.parse(readFileSync(`${dir}config.json`, "utf8")) as { seeds: number; randomShare: number; base?: string; opponent?: string };
const { candidates } = JSON.parse(readFileSync(`${dir}gen-${tag}.json`, "utf8")) as { candidates: number[][] };
const plan = generationSeeds(g, config.seeds, config.randomShare, config.opponent ?? "turnAhead");
const gamesFile = `${dir}gen-${tag}-games.jsonl`;

const done = new Map<string, TuneGame>();
const keyOf = (c: number, seed: number) => `${c}|${seed}`;
if (existsSync(gamesFile)) {
    for (const line of readFileSync(gamesFile, "utf8").split("\n")) {
        if (line.trim() === "") continue;
        try {
            const game = JSON.parse(line) as TuneGame;
            done.set(keyOf(game.c, game.seed), game);
        } catch {
            // 写到一半被打断的最后一行
        }
    }
}

// 先排耗时长的（对 AI 电脑的），最后剩下的都是快的，几个进程一起收尾（下面的 sort）
// base：从哪份权重调起（相对 packages/bot 的路径；不写是手写的）。子进程自己读
const todo = candidates.flatMap((theta, c) => plan.map(({ seed, opponent }) => ({ c, theta, seed, opponent, base: config.base ?? null })))
    .filter((t) => !done.has(keyOf(t.c, t.seed)))
    .sort((a, b) => (a.opponent === b.opponent ? 0 : a.opponent === "random" ? 1 : -1));

if (process.platform === "darwin" && todo.length > 0) {
    spawn("caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore", detached: true }).unref();
}

function finish(): void {
    const fitness = candidates.map((_, c) => fitnessOf(plan.flatMap(({ seed }) => (done.has(keyOf(c, seed)) ? [done.get(keyOf(c, seed))!] : []))));
    const errors = [...done.values()].filter((x) => x.margin === null).length;
    writeFileSync(`${dir}gen-${tag}-fitness.json`, JSON.stringify({ fitness, errors }, null, 1));
}

if (todo.length === 0) {
    finish();
} else {
    const workerFile = fileURLToPath(new URL("./tuneWorker.ts", import.meta.url));
    const start = Date.now();
    const total = todo.length;
    let next = 0;
    let finished = 0;
    let lastPrint = Date.now();
    let alive = Math.min(jobs, todo.length);
    const sendNext = (w: ReturnType<typeof fork>) => {
        if (next < todo.length) w.send(todo[next++]);
        else w.disconnect();
    };
    for (let i = 0; i < alive; i++) {
        const w = fork(workerFile);
        w.on("message", (game: TuneGame) => {
            done.set(keyOf(game.c, game.seed), game);
            appendFileSync(gamesFile, JSON.stringify(game) + "\n");
            finished++;
            const now = Date.now();
            if (now - lastPrint > 30000) {
                lastPrint = now;
                const left = ((now - start) / finished) * (total - finished) / 60000;
                console.log(`    第 ${g} 代：${finished}/${total}，这一代还要大约 ${left.toFixed(1)} 分钟`);
            }
            sendNext(w);
        });
        w.on("exit", (code) => {
            if (code !== 0) console.error(`有一个进程异常退出了（${code}）`);
            if (--alive === 0) {
                if (done.size < candidates.length * plan.length) {
                    console.error("这一代没打完。再跑一次会接着打");
                    process.exit(1);
                }
                finish();
            }
        });
        sendNext(w);
    }
}
