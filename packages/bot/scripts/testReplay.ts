// 批量测试 BGA 日志重放器并输出成功率与失败原因分布。
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { replayBgaLog } from "../src/replay/replayLog.js";

const logsDir = process.argv[2] ?? "logs";
const limit = process.argv[3] ? Number(process.argv[3]) : Infinity;

const files = readdirSync(logsDir)
    .filter((f) => f.endsWith(".txt"))
    .sort()
    .slice(0, limit);

let ok = 0;
let fail = 0;
const reasons = new Map<string, { count: number; sample: string }>();
const roundHist = new Map<string, number>();

const t0 = Date.now();
for (const f of files) {
    const raw = readFileSync(join(logsDir, f), "utf-8");
    const res = replayBgaLog(raw);
    if (res.ok) {
        ok += 1;
        roundHist.set("ended-OK", (roundHist.get("ended-OK") ?? 0) + 1);
    } else {
        fail += 1;
        const rm = /r=(\d+)/.exec(res.reason ?? "");
        const rk = rm ? `r=${rm[1]}` : (res.reason?.startsWith("stripped") ? "stripped" : res.reason?.startsWith("init") ? "init" : res.reason?.startsWith("header") ? "header" : "other");
        roundHist.set(rk, (roundHist.get(rk) ?? 0) + 1);
        const key = (res.reason ?? "unknown")
            .split(":")[0]
            .replace(/\([^)]*\)/g, "")
            .replace(/\s+[A-I]\d+\b/g, "")
            .trim()
            .slice(0, 60);
        const prev = reasons.get(key);
        if (prev) prev.count += 1;
        else reasons.set(key, { count: 1, sample: `${f} @${res.lineNumber ?? "?"}: ${res.reason} | ${res.lineText ?? ""}` });
    }
}

const ms = Date.now() - t0;
console.log(`Scanned ${files.length} logs in ${(ms / 1000).toFixed(2)}s -> OK: ${ok}, FAIL: ${fail}`);
console.log("Progress histogram:", Object.fromEntries([...roundHist.entries()].sort()));
const sorted = [...reasons.entries()].sort((a, b) => b[1].count - a[1].count);
for (const [k, v] of sorted.slice(0, 20)) {
    console.log(`  ${String(v.count).padStart(4)}  ${k}`);
    console.log(`        ex: ${v.sample.slice(0, 140)}`);
}
