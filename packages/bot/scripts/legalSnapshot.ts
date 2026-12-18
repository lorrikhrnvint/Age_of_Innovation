// 引擎提速（M9-5）用：改引擎之前，把一批局面上"能走哪些指令"存下来；改完以后在同一批局面上再算一遍，逐条比。
//
//   npm run legal-snapshot -w packages/bot -- --write    改之前：存到 runs/legal-snapshot.json
//   npm run legal-snapshot -w packages/bot               改之后：一样的局面再走一遍，逐条比，报告快了多少
//
// 局面是这样来的：几种配置各打几局，座位 0、2、4 是 AI 电脑（onePly），1、3 是随机电脑，随机数按种子定。
// 每一步记下：轮到谁、getLegalMoves 给的全部指令（按顺序，算一个指纹）；每局打完记下终局的整个局面的指纹。
// 因为下一步走哪条取决于这一步能走哪些，只要有一步不一样，后面就全不一样，所以报告第一处不一样的地方。
// 另外记下 getLegalMoves 一共花了多少毫秒：两次在一模一样的局面上算，能直接比快了多少。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { COMMUNITY_FACTIONS, registerCommunity } from "@aoi/community";
import {
    FACTION_IDS, applyMove, createGame, diyFactionsOf, getLegalMoves, toPublicState,
    type FactionId, type SetupOptions,
} from "@aoi/engine/aoi";
import { onePlyV1, randomPlayer, setupModeOf, streamFor } from "../src/index.ts";

const FILE = fileURLToPath(new URL("../runs/legal-snapshot.json", import.meta.url));
const write = process.argv.includes("--write");

registerCommunity();
const community = COMMUNITY_FACTIONS.map((m) => m.def.id as FactionId);
const base = { mapId: "aoi-base", setupMode: setupModeOf("sets"), enhanced: true } as const;
const diy = { diyBalance: true, diyTiles: true } as const;

/** 配置、打几局 */
const CONFIGS: { name: string; games: number; options: SetupOptions }[] = [
    { name: "主配置 2 人", games: 14, options: { ...base, playerCount: 2 } },
    { name: "主配置 4 人", games: 8, options: { ...base, playerCount: 4 } },
    { name: "主配置 5 人", games: 2, options: { ...base, playerCount: 5 } },
    { name: "主配置 4 人 轮抽", games: 4, options: { ...base, playerCount: 4, setupMode: setupModeOf("draft") } },
    { name: "扩展 4 人 全摆轮抽", games: 4, options: { ...base, playerCount: 4, expansion: true, setupMode: setupModeOf("draftAll") } },
    { name: "DIY 两个都开 4 人", games: 4, options: { ...base, playerCount: 4, ...diy, diyFactions: diyFactionsOf({ luorui: true, pyc: true }) } },
    {
        name: "民间派系 4 人", games: 4,
        options: { ...base, playerCount: 4, communityFactions: community, excludedFactions: FACTION_IDS.slice(Math.max(0, 7 - community.length)) },
    },
];

const sha = (x: unknown) => createHash("sha1").update(JSON.stringify(x)).digest("hex").slice(0, 16);

interface GameSnap { steps: string[]; final: string }
interface Snapshot { games: Record<string, GameSnap>; states: number; legalMs: number }

function run(): Snapshot {
    const games: Record<string, GameSnap> = {};
    let states = 0;
    let legalMs = 0;
    for (const { name, games: n, options } of CONFIGS) {
        for (let seed = 1; seed <= n; seed++) {
            let state = createGame(options, `legal-${seed}`);
            const randoms = Array.from({ length: options.playerCount }, (_, s) => streamFor(seed, "legal", s));
            const steps: string[] = [];
            while (state.phase !== "ended") {
                const seat = state.pending[0]?.seat ?? state.turn!.seat;
                const start = performance.now();
                const moves = getLegalMoves(state, seat);
                legalMs += performance.now() - start;
                steps.push(`${seat}:${sha(moves)}`);
                states++;
                const player = seat % 2 === 0 ? onePlyV1 : randomPlayer;
                state = applyMove(state, seat, player.pick(toPublicState(state), seat, moves, randoms[seat])).state;
            }
            games[`${name} #${seed}`] = { steps, final: sha(state) };
        }
    }
    return { games, states, legalMs };
}

const now = run();
if (write) {
    mkdirSync(fileURLToPath(new URL("../runs/", import.meta.url)), { recursive: true });
    writeFileSync(FILE, JSON.stringify(now));
    console.log(`存好了：${Object.keys(now.games).length} 局、${now.states} 个局面，getLegalMoves 一共 ${Math.round(now.legalMs)} 毫秒 → runs/legal-snapshot.json`);
} else {
    if (!existsSync(FILE)) throw new Error("没有 runs/legal-snapshot.json：改引擎之前先跑一次 --write");
    const before = JSON.parse(readFileSync(FILE, "utf8")) as Snapshot;
    let bad = 0;
    for (const [key, g] of Object.entries(before.games)) {
        const mine = now.games[key];
        if (mine === undefined) { console.log(`${key}：这次没有这一局`); bad++; continue; }
        const i = g.steps.findIndex((s, k) => mine.steps[k] !== s);
        if (i >= 0) { console.log(`${key}：第 ${i} 步不一样（之前 ${g.steps[i]}，现在 ${mine.steps[i]}）`); bad++; }
        else if (g.steps.length !== mine.steps.length || g.final !== mine.final) { console.log(`${key}：每一步都一样，可终局不一样`); bad++; }
    }
    console.log(`${Object.keys(before.games).length} 局、${before.states} 个局面：${bad === 0 ? "每一步能走的指令都一模一样，终局也一样" : `${bad} 局不一样`}`);
    console.log(`getLegalMoves 一共：之前 ${Math.round(before.legalMs)} 毫秒，现在 ${Math.round(now.legalMs)} 毫秒（快了 ${(before.legalMs / now.legalMs).toFixed(2)} 倍）`);
    process.exit(bad === 0 ? 0 : 1);
}
