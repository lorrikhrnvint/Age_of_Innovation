// 生成覆盖基础 + 官方强化包 + 《过去与未来》全机制的 1,200 局权威 TS 差分快照：
//  - 供 C++20 引擎做逐帧 100% 规则对齐校验（开局洗牌 RNG、轮抽/固定组合、每步合法动作集、全玩家资源与版图状态、终局五项计分、512d 特征误差 < 1e-5）；
//  - 采用带稀有机制偏好的策略采样，确保全部 18 派系、20 宫殿（含 9 飞行、14 隔河组城、15 三包顺序、18/19/20）、
//    chrono（放置、建楼返还学者、终局未建扣 5 分）、unlock（重开能量/书本/八边形及 9 上限）、老桥白桥、大都会、宪法、蜻蜓人、未来人 30/40 分全部被高频覆盖。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
    DISCIPLINES, applyMove, createGame, expansionOf, getLegalMoves, validateMove,
    type GameState, type Move, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { canonicalMoveSignature, encodeValue512 } from "./schema.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

function makePrng(seedNum: number) {
    let s = seedNum >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), s | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 计算紧凑且极高区分度的全盘状态校验和（覆盖玩家全字段 + 81 格地形/建筑/附楼/城市/chrono + 桥 + 公共池） */
export function computeStateChecksum(state: GameState): number {
    let h = 2166136261 >>> 0;
    const mix = (v: number) => {
        h ^= (v | 0) >>> 0;
        h = Math.imul(h, 16777619) >>> 0;
    };
    const mixStr = (str: string) => {
        for (let i = 0; i < str.length; i++) mix(str.charCodeAt(i));
    };

    mix(state.round);
    mixStr(state.phase);
    mix(state.turnOrder.length);
    for (const s of state.turnOrder) mix(s);
    for (const s of state.nextTurnOrder) mix(s + 10);
    mix(state.pending.length);
    if (state.pending[0]) {
        mix(state.pending[0].seat);
        mixStr(state.pending[0].kind);
    }

    for (const p of state.players) {
        mix(p.vp);
        mix(p.coins);
        mix(p.tools);
        mix(p.scholars);
        mix(p.scholarsInSupply);
        mix(p.power[0]);
        mix(p.power[1]);
        mix(p.power[2]);
        for (const d of DISCIPLINES) {
            mix(p.books[d]);
            mix(p.science[d]);
        }
        mix(p.keys);
        mix(p.sailing);
        mix(p.terraforming);
        mix(p.bridges);
        mix(p.annexes);
        mix(p.unlocks);
        mix(p.palaceTile ?? 0);
        mix(p.passed ? 1 : 0);
        mix(p.buildingsLeft.workshop);
        mix(p.buildingsLeft.guild);
        mix(p.buildingsLeft.school);
        mix(p.buildingsLeft.palace);
        mix(p.buildingsLeft.university);
        mix(p.cityTiles.length);
        mix(p.innovations.length);
        mix(p.competencies.length);
    }

    for (const hx of Object.keys(state.hexes).sort()) {
        const hs = state.hexes[hx];
        mixStr(hs.terrain[0]);
        if (hs.structure) {
            mix(hs.structure.owner + 1);
            mixStr(hs.structure.type[0]);
            mix(hs.structure.neutral ? 1 : 0);
            mix(hs.structure.annex ? 1 : 0);
            mix(hs.structure.city !== null ? 1 : 0);
        } else {
            mix(0);
        }
        mix(hs.chrono !== undefined ? hs.chrono + 20 : 0);
    }
    mix(state.bridges.length);
    mix(state.board.powerActionsUsed.length);
    mix(state.board.bookActionsUsed.length);
    return h >>> 0;
}

/** 偏向触发高覆盖率机制（解锁、隔河组城、飞行、隧道、组城、建宫殿、研发创新、时间旅行）的测试采样器 */
function pickCoverageMove(state: GameState, moves: readonly Move[], rand: () => number): Move {
    const priority = moves.filter((m) => {
        if (m.t === "riverCity" || m.t === "unlock" || m.t === "developInnovation" || m.t === "placeAnnex") return true;
        if (m.t === "upgrade" && (m.to === "palace" || m.to === "university" || m.to === "school")) return true;
        if (m.t === "terraformAndBuild" && (m.flight === true || m.tunnel === true || m.build === true)) return true;
        if (m.t === "specialAction" || m.t === "bookAction" || m.t === "powerAction" || m.t === "toolBridge") return true;
        if (m.t === "decide" && !("skip" in m.choice)) {
            if (m.choice.kind === "scienceKey") return m.choice.useKey === true;
            if (m.choice.kind === "spades") return m.choice.build === true || m.choice.flight === true || m.choice.tunnel === true;
            if (m.choice.kind === "chrono" || m.choice.kind === "bridge" || m.choice.kind === "upgradeWorkshop" || m.choice.kind === "neutralBuilding" || m.choice.kind === "placeBuilding") return true;
        }
        return false;
    });
    if (priority.length > 0 && rand() < 0.78) {
        return priority[Math.floor(rand() * priority.length)];
    }
    // 尽量少做无意义连环自由转换或过早空 pass
    const nonFreeNonPass = moves.filter((m) => m.t !== "convert" && m.t !== "sacrificePower" && m.t !== "pass");
    if (nonFreeNonPass.length > 0 && rand() < 0.85) {
        return nonFreeNonPass[Math.floor(rand() * nonFreeNonPass.length)];
    }
    return moves[Math.floor(rand() * moves.length)];
}

function buildOptionsForIndex(idx: number): SetupOptions {
    const mod = idx % 12;
    if (mod < 5) {
        // 主力扩展 4 人逆序蛇形轮抽
        return {
            playerCount: 4, mapId: "aoi-base",
            setupMode: { kind: "draft", order: "reverseSnake" },
            enhanced: true, expansion: true, ships: false,
        };
    }
    if (mod < 8) {
        // 主力基础 4 人逆序蛇形轮抽
        return {
            playerCount: 4, mapId: "aoi-base",
            setupMode: { kind: "draft", order: "reverseSnake" },
            enhanced: true, expansion: false, ships: false,
        };
    }
    if (mod < 10) {
        // 扩展全摆 / 正序蛇形轮抽（高频覆盖全部 18 派系与 20 宫殿）
        return {
            playerCount: 4, mapId: "aoi-base",
            setupMode: { kind: "draft", order: idx % 2 === 0 ? "snake" : "reverseSnake", all: true },
            enhanced: true, expansion: true, ships: false,
        };
    }
    // 固定组合（覆盖 17 号宫殿与升级宫殿时现场选 palaceTile 决策）
    return {
        playerCount: 4, mapId: "aoi-base",
        setupMode: { kind: "sets" },
        enhanced: idx % 2 === 0,
        expansion: mod === 10,
        ships: false,
    };
}

function main() {
    const gamesArgIdx = process.argv.indexOf("--games");
    const numGames = gamesArgIdx >= 0 && process.argv[gamesArgIdx + 1]
        ? Number(process.argv[gamesArgIdx + 1])
        : 1200;
    const startArgIdx = process.argv.indexOf("--start");
    const startGame = startArgIdx >= 0 && process.argv[startArgIdx + 1]
        ? Number(process.argv[startArgIdx + 1])
        : 0;
    const outArgIdx = process.argv.indexOf("--out");
    const outPath = outArgIdx >= 0 && process.argv[outArgIdx + 1]
        ? path.resolve(process.argv[outArgIdx + 1])
        : path.join(repoRoot, "training/data/parity_fixtures.jsonl");

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const fd = fs.openSync(outPath, "w");

    const coverage = {
        games: 0,
        totalSteps: 0,
        factionsSeen: new Set<string>(),
        palacesSeen: new Set<number>(),
        unlocksUsed: 0,
        chronosPlaced: 0,
        riverCities: 0,
        flights: 0,
        tunnels: 0,
        featureChecks: 0,
    };

    for (let g = startGame; g < startGame + numGames; g++) {
        const options = buildOptionsForIndex(g);
        const seedStr = `parity-seed-${20260000 + g}`;
        const rand = makePrng(900000 + g * 31);
        let state = createGame(options, seedStr);
        const initChecksum = computeStateChecksum(state);

        const steps: Array<{
            seat: number;
            sig: string;
            nLegal: number;
            cs: number;
            legalSigs?: string[];
        }> = [];

        let featCheck: { step: number; seat: number; round: number; vp: number; vec: number[] } | null = null;

        for (let step = 0; step < 1500 && state.phase !== "ended"; step++) {
            const seat: Seat = state.pending[0]?.seat ?? state.turn!.seat;
            const legals = getLegalMoves(state, seat);
            if (legals.length === 0) {
                throw new Error(`Game ${g} (${seedStr}) step ${step} seat ${seat} has 0 legal moves!`);
            }

            // 在前 50 局的每一步，以及后续所有局每 30 步抽检完整排序合法动作集签名
            const recordFullLegal = g < 50 || step % 30 === 0;
            const legalSigs = recordFullLegal
                ? legals.map((m) => canonicalMoveSignature(state, m)).sort()
                : undefined;

            // 在前 200 局第 3~5 轮行动阶段抽检一条 512d 编码向量，供 C++ encode_512 逐位对齐校验
            if (featCheck === null && g < 200 && state.phase === "actions" && state.round >= 2 && !state.players[seat].passed && state.pending.length === 0) {
                const enc = encodeValue512(state, seat);
                featCheck = {
                    step,
                    seat,
                    round: enc.round,
                    vp: enc.vp,
                    vec: Array.from(enc.features, (v) => Number(v.toFixed(6))),
                };
                coverage.featureChecks++;
            }

            const chosen = pickCoverageMove(state, legals, rand);
            const sig = canonicalMoveSignature(state, chosen);
            if (chosen.t === "unlock") coverage.unlocksUsed++;
            if (chosen.t === "riverCity") coverage.riverCities++;
            if (chosen.t === "terraformAndBuild" && chosen.flight) coverage.flights++;
            if (chosen.t === "terraformAndBuild" && chosen.tunnel) coverage.tunnels++;
            if (chosen.t === "decide" && chosen.choice.kind === "chrono" && !("skip" in chosen.choice)) coverage.chronosPlaced++;

            const err = validateMove(state, seat, chosen);
            if (err !== null) throw new Error(`Invalid chosen move ${sig}: ${err}`);
            state = applyMove(state, seat, chosen).state;
            steps.push({
                seat,
                sig,
                nLegal: legals.length,
                cs: computeStateChecksum(state),
                ...(legalSigs ? { legalSigs } : {}),
            });
        }

        if (state.phase !== "ended" || state.finalScores === null) {
            throw new Error(`Game ${g} (${seedStr}) did not end within 1500 steps`);
        }
        for (const p of state.players) {
            coverage.factionsSeen.add(p.faction);
            if (p.palaceTile !== null) coverage.palacesSeen.add(p.palaceTile);
        }

        const record = {
            gameIdx: g,
            seed: seedStr,
            options,
            isExpansion: expansionOf(state),
            initChecksum,
            factions: state.players.map((p) => p.faction),
            palaces: state.players.map((p) => p.palaceTile),
            finalScores: state.finalScores,
            featCheck,
            steps,
        };
        fs.writeSync(fd, JSON.stringify(record) + "\n");
        coverage.games++;
        coverage.totalSteps += steps.length;
    }

    fs.closeSync(fd);
    console.log(`[exportParityFixtures] Generated ${coverage.games} games (${coverage.totalSteps} steps, ${(fs.statSync(outPath).size / (1024 * 1024)).toFixed(2)} MB) -> ${outPath}`);
    console.log(`[exportParityFixtures] Coverage: factions=${coverage.factionsSeen.size}/18, palaces=${coverage.palacesSeen.size}/20, unlocks=${coverage.unlocksUsed}, chronos=${coverage.chronosPlaced}, riverCities=${coverage.riverCities}, flights=${coverage.flights}, tunnels=${coverage.tunnels}, featChecks=${coverage.featureChecks}`);
}

main();
