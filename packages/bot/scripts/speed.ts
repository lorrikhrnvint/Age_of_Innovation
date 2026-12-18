// 量一下线上用的 AI 电脑（SERVER_AI）一步要想多久。在服务器上跑：
//
//   cd /srv/aoi/current && node --import tsx packages/bot/scripts/speed.ts
//
// 在 Mac 上也能跑：npx tsx packages/bot/scripts/speed.ts
// 打几局 2 人局、几局 4 人局（AI 一个，别的是随机电脑），只量 AI 想的那一下（不含引擎列出能走的指令）。
// 参数：--games 每种人数打几局，默认 3；--ai 量哪个电脑（名字），默认线上用的那个
import { applyMove, createGame, getLegalMoves, pickRandomMove, toPublicState } from "@aoi/engine/aoi";
import { DEFAULT_CONFIG, SERVER_AI, optionsOf, playerByName, streamFor } from "../src/index.ts";

const argv = process.argv.slice(2);
const gamesArg = argv.indexOf("--games");
const GAMES = gamesArg >= 0 ? Number(argv[gamesArg + 1]) : 3;
const aiArg = argv.indexOf("--ai");
const AI = aiArg >= 0 ? playerByName(argv[aiArg + 1]) : SERVER_AI;
console.log(`量的是 ${AI.name}`);

for (const players of [2, 4]) {
    const times: number[] = [];
    for (let seed = 1; seed <= GAMES; seed++) {
        let state = createGame(optionsOf({ ...DEFAULT_CONFIG, a: AI.name, b: "random", players }), `speed-${seed}`);
        const random = streamFor(seed, "speed");
        while (state.phase !== "ended") {
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            const moves = getLegalMoves(state, seat);
            let move;
            if (seat === 0 && state.phase !== "setup") {
                const start = performance.now();
                move = AI.pick(toPublicState(state), seat, moves, random);
                times.push(performance.now() - start);
            } else {
                move = pickRandomMove(state, moves, random);
            }
            state = applyMove(state, seat, move).state;
        }
    }
    times.sort((a, b) => a - b);
    const q = (p: number) => times[Math.min(times.length - 1, Math.floor(times.length * p))].toFixed(1);
    const mean = (times.reduce((a, b) => a + b, 0) / times.length).toFixed(1);
    console.log(`${players} 人局：AI 想了 ${times.length} 步，每步平均 ${mean} 毫秒，一半的步在 ${q(0.5)} 毫秒以内，95% 在 ${q(0.95)} 毫秒以内，最慢 ${q(1)} 毫秒`);
}
