// 调权重（M9-7）：把一组 θ 写成权重文件，再写一张"每样东西乘了几倍"的表。tune.py 跑完会调它：
//
//   npx tsx scripts/tuneWeights.ts runs/tune/<名字>
//
// 读 <目录>/mean-theta.json（CMA-ES 最后的中心点），写 <目录>/weights.json 和 <目录>/factors.md
import { readFileSync, writeFileSync } from "node:fs";
import { OFFICIAL_ENHANCED, factorsOf, weightsFrom } from "../src/index.ts";

const dirArg = process.argv[2];
if (dirArg === undefined) {
    console.error("用法：npx tsx scripts/tuneWeights.ts <目录>");
    process.exit(2);
}
const dir = dirArg.endsWith("/") ? dirArg : `${dirArg}/`;
const { theta, note } = JSON.parse(readFileSync(`${dir}mean-theta.json`, "utf8")) as { theta: number[]; note: string };

writeFileSync(`${dir}weights.json`, JSON.stringify(weightsFrom(theta, OFFICIAL_ENHANCED, note), null, 2) + "\n");

const rows = factorsOf(theta)
    .map((f) => `| ${f.name} | ${f.label} | ${f.factor.toFixed(2)} |`)
    .join("\n");
writeFileSync(`${dir}factors.md`, `| 名字 | 是什么 | 乘了几倍（1 = 手写的） |\n|---|---|---|\n${rows}\n`);
console.log(`写好了 ${dir}weights.json、${dir}factors.md`);
