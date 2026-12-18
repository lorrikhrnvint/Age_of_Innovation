// 冒烟测试：主配置以外的内容各跑几局，看会不会卡住、报错。在你的 Mac 上跑：
//
//   npm run smoke -w packages/bot              每种配置 10 局
//   npm run smoke -w packages/bot -- --games 30
//   npm run smoke -w packages/bot -- --only DIY   只跑名字里带"DIY"的配置
//
// 每一局有一个座位坐 AI 电脑（--ai，默认线上用的那个 SERVER_AI），别的座位是随机电脑；AI 坐哪个座位按局轮换。
// 除了"有没有出错"，再看 AI 的平均分是不是不比随机电脑低（局数少，只是粗看；差得多才标 ⚠）。
// 民间派系只有仓库里的两个（野牛族、熔岩族）。派系工坊里录的派系在服务器的数据库里，这里拿不到。
import { COMMUNITY_FACTIONS, registerCommunity } from "@aoi/community";
import { FACTION_IDS, diyFactionsOf, type FactionId, type SetupOptions } from "@aoi/engine/aoi";
import { SERVER_AI, playGame, playerByName, randomPlayer, setupModeOf, type GameResult } from "../src/index.ts";

const argv = process.argv.slice(2);
const gamesArg = argv.indexOf("--games");
const GAMES = gamesArg >= 0 ? Number(argv[gamesArg + 1]) : 10;
if (!Number.isInteger(GAMES) || GAMES < 1) throw new Error("--games 要是正整数");
const onlyArg = argv.indexOf("--only");
const ONLY = onlyArg >= 0 ? argv[onlyArg + 1] : undefined;
const aiArg = argv.indexOf("--ai");
const AI = aiArg >= 0 ? playerByName(argv[aiArg + 1]) : SERVER_AI;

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

/** AI 的平均分比随机电脑低这么多分以上，标 ⚠（局数少，抖得厉害，差一点不算） */
const WARN_GAP = 5;

let failed = 0;
let warned = 0;
const seen = new Map<string, number>();
const aiSeen = new Map<string, number>();
const avg = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
console.log(`每种配置 ${GAMES} 局；每局一个座位坐 ${AI.name}（按局轮换），别的是随机电脑\n`);
console.log("| 配置 | 局数 | 出错 | 平均步数 | AI 平均分 | 随机电脑平均分 | AI 不比随机差 |");
console.log("|---|---|---|---|---|---|---|");
// --only 和某个配置的名字一字不差时只跑那一个；否则跑名字里带这几个字的
const exact = CONFIGS.filter((c) => c.name === ONLY);
const chosen = exact.length > 0 ? exact : CONFIGS.filter((c) => ONLY === undefined || c.name.includes(ONLY));
for (const { name, options } of chosen) {
    const results: (GameResult & { aiSeat: number })[] = [];
    for (let seed = 1; seed <= GAMES; seed++) {
        const aiSeat = seed % options.playerCount;
        const lineup = Array.from({ length: options.playerCount }, (_, s) => (s === aiSeat ? AI : randomPlayer));
        const r = playGame({ options, seed, lineup });
        results.push({ ...r, aiSeat });
        r.factions.forEach((f, s) => {
            if (!community.includes(f as FactionId)) return;
            seen.set(f, (seen.get(f) ?? 0) + 1);
            if (s === aiSeat) aiSeen.set(f, (aiSeen.get(f) ?? 0) + 1);
        });
    }
    const bad = results.filter((r) => r.error !== undefined);
    const ok = results.filter((r) => r.scores !== null);
    const ai = avg(ok.map((r) => r.scores![r.aiSeat]));
    const rnd = avg(ok.flatMap((r) => r.scores!.filter((_, s) => s !== r.aiSeat)));
    const fine = ok.length === 0 || ai >= rnd - WARN_GAP;
    if (!fine) warned++;
    console.log(`| ${name} | ${results.length} | ${bad.length} | ${Math.round(avg(ok.map((r) => r.steps)))} | ${ai.toFixed(1)} | ${rnd.toFixed(1)} | ${fine ? "是" : "⚠ 否"} |`);
    for (const r of bad.slice(0, 3)) console.log(`|   ↳ ${r.error} | | | | | | |`);
    failed += bad.length;
}
if (seen.size > 0) {
    console.log(`\n民间派系出场：${community.map((f) => `${f} ${seen.get(f) ?? 0} 次（其中 AI 拿到 ${aiSeen.get(f) ?? 0} 次）`).join("，")}`);
}
console.log(failed === 0 ? "\n都没有出错。" : `\n一共 ${failed} 局出错。`);
if (warned > 0) console.log(`有 ${warned} 种配置 AI 的平均分比随机电脑低 ${WARN_GAP} 分以上，多跑几局（--games 30）再看。`);
process.exit(failed === 0 ? 0 : 1);
