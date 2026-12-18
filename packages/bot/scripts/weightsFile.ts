// 评测脚本读调出来的权重（M9-7）：环境变量 AOI_TUNED_WEIGHTS 写着一个权重文件的路径时，
// 登记一个叫 turnAheadTuned 的电脑（看完整个回合，用这份权重，开局随机选），拿去和手写的比：
//
//   AOI_TUNED_WEIGHTS=runs/tune/t1/weights.json npm run match -w packages/bot -- --a turnAheadTuned --b turnAhead --players 2 --seeds 200 --from 900001 --name t1-check-2p
//
// 换了权重文件要换一个 --name，不然会和上次的结果混在一起
import { existsSync, readFileSync } from "node:fs";
import { registerPlayer, turnAheadPlayer, type Weights } from "../src/index.ts";

export function registerTunedPlayer(): boolean {
    const file = process.env.AOI_TUNED_WEIGHTS;
    if (file === undefined || file === "") return false;
    if (!existsSync(file)) throw new Error(`AOI_TUNED_WEIGHTS 写的文件不存在：${file}`);
    const weights = JSON.parse(readFileSync(file, "utf8")) as Weights;
    registerPlayer(turnAheadPlayer("turnAheadTuned", `看完整个回合的 AI 电脑，权重：${weights.note}`, weights));
    return true;
}
