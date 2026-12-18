// 调权重（M9-7）：把一组 θ 写成权重文件，再写一张"每样东西乘了几倍"的表。tune.py 跑完会调它：
//
//   npx tsx scripts/tuneWeights.ts runs/tune/<名字>
//
// 读 <目录>/mean-theta.json（CMA-ES 最后的中心点）和 config.json（从哪份权重调起），写 <目录>/weights.json 和 <目录>/factors.md
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { OFFICIAL_ENHANCED, factorsOf, weightsFrom, type Weights } from "../src/index.ts";

const dirArg = process.argv[2];
if (dirArg === undefined) {
    console.error("用法：npx tsx scripts/tuneWeights.ts <目录>");
    process.exit(2);
}
const dir = dirArg.endsWith("/") ? dirArg : `${dirArg}/`;
const { theta, note } = JSON.parse(readFileSync(`${dir}mean-theta.json`, "utf8")) as { theta: number[]; note: string };
// 从哪份权重调起（config.json 的 base，相对 packages/bot；不写是手写的）
const { base } = JSON.parse(readFileSync(`${dir}config.json`, "utf8")) as { base?: string };
const BOT = fileURLToPath(new URL("../", import.meta.url));
const baseWeights: Weights = base === undefined ? OFFICIAL_ENHANCED : JSON.parse(readFileSync(base.startsWith("/") ? base : BOT + base, "utf8")) as Weights;

writeFileSync(`${dir}weights.json`, JSON.stringify(weightsFrom(theta, baseWeights, note), null, 2) + "\n");

const rows = factorsOf(theta)
    .map((f) => `| ${f.name} | ${f.label} | ${f.factor.toFixed(2)} |`)
    .join("\n");
writeFileSync(`${dir}factors.md`, `| 名字 | 是什么 | 乘了几倍（1 = 调之前的） |\n|---|---|---|\n${rows}\n`);
console.log(`写好了 ${dir}weights.json、${dir}factors.md`);
