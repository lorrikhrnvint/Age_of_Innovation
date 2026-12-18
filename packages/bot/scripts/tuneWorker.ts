// tuneEval.ts 开的子进程：收到一组权重和一个种子，打完送回结果。主进程断开以后自己退出
import { evalSeed, type TuneOpponent } from "../src/index.ts";

process.on("message", (msg: { c: number; theta: number[]; seed: number; opponent: TuneOpponent }) => {
    process.send!(evalSeed(msg.c, msg.theta, msg.seed, msg.opponent));
});
