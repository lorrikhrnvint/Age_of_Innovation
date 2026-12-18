// tuneEval.ts 开的子进程：收到一组权重和一个种子，打完送回结果。主进程断开以后自己退出
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { OFFICIAL_ENHANCED, evalSeed, type TuneOpponent, type Weights } from "../src/index.ts";

/** packages/bot 目录：base 的路径相对它 */
const BOT = fileURLToPath(new URL("../", import.meta.url));
const bases = new Map<string, Weights>();
function baseOf(path: string | null): Weights {
    if (path === null) return OFFICIAL_ENHANCED;
    let w = bases.get(path);
    if (w === undefined) {
        w = JSON.parse(readFileSync(path.startsWith("/") ? path : BOT + path, "utf8")) as Weights;
        bases.set(path, w);
    }
    return w;
}

process.on("message", (msg: { c: number; theta: number[]; seed: number; opponent: TuneOpponent; base: string | null }) => {
    process.send!(evalSeed(msg.c, msg.theta, msg.seed, msg.opponent, baseOf(msg.base)));
});
