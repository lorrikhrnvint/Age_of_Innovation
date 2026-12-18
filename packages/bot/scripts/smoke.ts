// 冒烟测试：主配置以外的内容各跑几局，看会不会卡住、报错。在你的 Mac 上跑：
//
//   npm run smoke -w packages/bot              每种配置 10 局
//   npm run smoke -w packages/bot -- --games 30
//   npm run smoke -w packages/bot -- --only DIY   只跑名字里带"DIY"的配置
//
// 现在只有随机电脑；M9-2 起再加"AI 电脑不比随机电脑差"那一项。
// 民间派系只有仓库里的两个（野牛族、熔岩族）。派系工坊里录的派系在服务器的数据库里，这里拿不到。
import { COMMUNITY_FACTIONS, registerCommunity } from "@aoi/community";
import { FACTION_IDS, diyFactionsOf, type FactionId, type SetupOptions } from "@aoi/engine/aoi";
import { playGame, randomPlayer, setupModeOf, type GameResult } from "../src/index.ts";

const argv = process.argv.slice(2);
const gamesArg = argv.indexOf("--games");
const GAMES = gamesArg >= 0 ? Number(argv[gamesArg + 1]) : 10;
if (!Number.isInteger(GAMES) || GAMES < 1) throw new Error("--games 要是正整数");
const onlyArg = argv.indexOf("--only");
const ONLY = onlyArg >= 0 ? argv[onlyArg + 1] : undefined;

registerCommunity();
const community = COMMUNITY_FACTIONS.map((m) => m.def.id as FactionId);
// 固定组合要 7 个派系：民间派系不够 7 个，用官方派系补齐，别的官方派系拿掉，好让民间派系常出场
const keepOfficial = Math.max(0, 7 - community.length);

const base = { mapId: "aoi-base", setupMode: setupModeOf("sets"), enhanced: true } as const;
const diy = { diyBalance: true, diyTiles: true } as const;
const pyc = diyFactionsOf({ luorui: false, pyc: true });
const both = diyFactionsOf({ luorui: true, pyc: true });

const CONFIGS: { name: string; options: SetupOptions }[] = [
    { name: "主配置 3 人", options: { ...base, playerCount: 3 } },
    { name: "主配置 5 人", options: { ...base, playerCount: 5 } },
    { name: "主配置 4 人 轮抽", options: { ...base, playerCount: 4, setupMode: setupModeOf("draft") } },
    { name: "主配置 4 人 全摆轮抽", options: { ...base, playerCount: 4, setupMode: setupModeOf("draftAll") } },
    { name: "主配置 4 人 逆序轮抽", options: { ...base, playerCount: 4, setupMode: { kind: "draft", order: "reverseSnake" } } },
    { name: "不开强化包 4 人", options: { mapId: "aoi-base", setupMode: setupModeOf("sets"), playerCount: 4 } },
    { name: "扩展 2 人", options: { ...base, playerCount: 2, expansion: true } },
    { name: "扩展 4 人", options: { ...base, playerCount: 4, expansion: true } },
    { name: "扩展 4 人 全摆轮抽", options: { ...base, playerCount: 4, expansion: true, setupMode: setupModeOf("draftAll") } },
    { name: "DIY@洛瑞 4 人", options: { ...base, playerCount: 4, ...diy } },
    { name: "DIY@pyc 4 人", options: { ...base, playerCount: 4, ...diy, ...(pyc ? { diyFactions: pyc } : {}) } },
    { name: "DIY 两个都开 4 人", options: { ...base, playerCount: 4, ...diy, ...(both ? { diyFactions: both } : {}) } },
    { name: "DIY@洛瑞 + 扩展 4 人", options: { ...base, playerCount: 4, ...diy, expansion: true } },
    {
        name: "民间派系 4 人",
        options: {
            ...base, playerCount: 4, communityFactions: community,
            excludedFactions: FACTION_IDS.slice(keepOfficial),
        },
    },
];

let failed = 0;
const seen = new Map<string, number>();
console.log(`每种配置 ${GAMES} 局，所有座位都是随机电脑\n`);
console.log("| 配置 | 局数 | 出错 | 平均步数 | 平均分 |");
console.log("|---|---|---|---|---|");
for (const { name, options } of CONFIGS.filter((c) => ONLY === undefined || c.name.includes(ONLY))) {
    const results: GameResult[] = [];
    for (let seed = 1; seed <= GAMES; seed++) {
        const r = playGame({ options, seed, lineup: Array.from({ length: options.playerCount }, () => randomPlayer) });
        results.push(r);
        for (const f of r.factions) if (community.includes(f as FactionId)) seen.set(f, (seen.get(f) ?? 0) + 1);
    }
    const bad = results.filter((r) => r.error !== undefined);
    const ok = results.filter((r) => r.scores !== null);
    const avg = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
    console.log(`| ${name} | ${results.length} | ${bad.length} | ${Math.round(avg(ok.map((r) => r.steps)))} | ${avg(ok.flatMap((r) => r.scores!)).toFixed(1)} |`);
    for (const r of bad.slice(0, 3)) console.log(`|   ↳ ${r.error} | | | | |`);
    failed += bad.length;
}
if (seen.size > 0) console.log(`\n民间派系出场：${community.map((f) => `${f} ${seen.get(f) ?? 0} 次`).join("，")}`);
console.log(failed === 0 ? "\n都没有出错。" : `\n一共 ${failed} 局出错。`);
process.exit(failed === 0 ? 0 : 1);
