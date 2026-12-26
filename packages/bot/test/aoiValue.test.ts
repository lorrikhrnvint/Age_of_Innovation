import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { applyMove, createGame, getLegalMoves, validateMove } from "@aoi/engine/aoi";
import { describe, expect, it } from "vitest";
import {
    MAX_AOI_VALUE_RERANK, PURE_AOI_VALUE_BLEND, SERVER_AI_NN_BASE, aoiValueBlendWeight, encodeAoiValue, encodeAoiValueAllSeats,
    evaluateAoiValueHybrid, evaluateAoiValueRelative, fastForwardToActionsPhase, isWastedShipMove, lastRoundCleanupAoiValue, nnBaseV1,
    nnV1, playGame, predictAoiValue, projectPassedToNextRound, randomFrom, randomPlayer, scoresNow,
    settlePendingOpponentLeeches, toAoiValueBoard, type AoiValueBoard,
} from "../src/index.js";

const BOARD_SAMPLE = fileURLToPath(new URL("../../../AoI-Value-main/board.json", import.meta.url));
const EXAMPLE_SAMPLE = fileURLToPath(new URL("../../../AoI-Value-main/example.json", import.meta.url));

describe("AoI-Value 三层适配与融合评估", () => {
    it("纯 TS 编码器与双网络 Float32 推理和原仓库 board.json / example.json 严格数值对齐", () => {
        if (existsSync(BOARD_SAMPLE) && existsSync(EXAMPLE_SAMPLE)) {
            const board = JSON.parse(readFileSync(BOARD_SAMPLE, "utf8")) as AoiValueBoard;
            const example = JSON.parse(readFileSync(EXAMPLE_SAMPLE, "utf8")) as { round: number; vp: number; features: number[] };
            const encoded = encodeAoiValue(board, 0);
            expect(encoded.round).toBe(example.round);
            expect(encoded.vp).toBe(example.vp);
            expect(encoded.features).toHaveLength(392);
            for (let i = 0; i < 392; i++) {
                expect(encoded.features[i]).toBeCloseTo(example.features[i], 9);
            }
            const pred = predictAoiValue(encoded);
            expect(pred.toFixed(4)).toBe("163.0531");
        } else {
            // 即使本地未放 AoI-Value-main 样例目录，也验证内置权重已正常编译为 2 套网络
            const fakeFeatures = new Float32Array(392);
            const pred = predictAoiValue({ round: 3, vp: 29, features: fakeFeatures });
            expect(Number.isFinite(pred)).toBe(true);
        }
    });

    it("标准 4 人轮抽局：NN 自主完成轮抽与初始工坊摆放，并跑通第 1~6 轮全流程融合决策", () => {
        expect(nnV1.placesOwnSetup).toBe(true);
        const result = playGame({
            options: {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "draft", order: "reverseSnake" },
                enhanced: true,
            },
            seed: 20261223,
            lineup: [nnV1, randomPlayer, randomPlayer, randomPlayer],
            sharedSetup: false,
            ownPlacement: true,
        });
        expect(result.error).toBeUndefined();
        expect(result.scores).not.toBeNull();
        expect(result.scores!).toHaveLength(4);
        // 跑通就算过：随机玩家现在不造船厂也能做"船只移动"（每轮会吃掉一个主行动），
        // 个别座位打完可能不到起始的 20 分，所以这里只要求分数正常、至少有人打出分
        expect(result.scores!.every((s) => Number.isFinite(s))).toBe(true);
        expect(result.scores!.some((s) => s > 20)).toBe(true);
    }, 45_000);

    it("扩展 + DIY 4 人局：条件掩码与降权融合安全生效，全流程无 NaN / 越界报错", () => {
        let state = createGame(
            {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "sets" },
                enhanced: true,
                expansion: true,
                diyBalance: true,
                diyTiles: true,
            },
            "aoi-value-4p-exp-diy",
        );
        const rng = randomFrom(20261223);
        let steps = 0;
        let checkedActionBlend = false;
        while (state.phase !== "ended" && steps < 2000) {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            const moves = getLegalMoves(state, seat);
            expect(moves.length).toBeGreaterThan(0);
            if (state.phase === "actions" && !checkedActionBlend) {
                const w = aoiValueBlendWeight(state);
                expect(w).toBeGreaterThan(0);
                expect(w).toBeLessThan(0.45);
                const board = toAoiValueBoard(state);
                expect(board).not.toBeNull();
                const encoded = encodeAoiValue(board!, seat);
                expect(Array.from(encoded.features).every(Number.isFinite)).toBe(true);
                expect(Number.isFinite(evaluateAoiValueHybrid(state, seat))).toBe(true);
                checkedActionBlend = true;
            }
            const actor = seat === 0 ? nnV1 : randomPlayer;
            const move = actor.pick(state, seat, moves, rng);
            expect(validateMove(state, seat, move)).toBeNull();
            state = applyMove(state, seat, move).state;
            steps++;
        }
        expect(state.phase).toBe("ended");
        expect(checkedActionBlend).toBe(true);
    }, 20_000);

    it("NN-Base（baseLambda = 1 纯原味基线）：不融合 AI+、不改特征，全流程自主轮抽落位并完成 4 人对局", () => {
        expect(nnBaseV1.placesOwnSetup).toBe(true);
        expect(PURE_AOI_VALUE_BLEND.pureRaw).toBe(true);
        expect(PURE_AOI_VALUE_BLEND.baseLambda).toBe(1);
        const result = playGame({
            options: {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "draft", order: "reverseSnake" },
                enhanced: true,
            },
            seed: 20261224,
            lineup: [nnBaseV1, randomPlayer, randomPlayer, randomPlayer],
            sharedSetup: false,
            ownPlacement: true,
        });
        expect(result.error).toBeUndefined();
        expect(result.scores).not.toBeNull();
        expect(result.scores!).toHaveLength(4);
        expect(result.scores!.every((s) => Number.isFinite(s) && s > 20)).toBe(true);
    }, 45_000);

    it("NN-Base 在 2 人小地图与 3 人大地图局中均正常启用 AoI-Value 编码并完整完赛", () => {
        for (const cfg of [
            { playerCount: 2 as const, mapId: "aoi-small" as const },
            { playerCount: 3 as const, mapId: "aoi-base" as const },
        ]) {
            const lineup = [nnBaseV1, ...Array.from({ length: cfg.playerCount - 1 }, () => randomPlayer)];
            const result = playGame({
                options: {
                    playerCount: cfg.playerCount,
                    mapId: cfg.mapId,
                    setupMode: { kind: "sets" },
                    enhanced: true,
                },
                seed: 20261225 + cfg.playerCount + (cfg.mapId === "aoi-small" ? 10 : 0),
                lineup,
                sharedSetup: false,
                ownPlacement: true,
            });
            expect(result.error).toBeUndefined();
            expect(result.scores).not.toBeNull();
            expect(result.scores!).toHaveLength(cfg.playerCount);
            expect(result.scores!.every((s) => Number.isFinite(s) && s > 20)).toBe(true);
        }
    }, 90_000);

    it("5 人局下原生支持 AoI-Value 编码与估值（392 维无 NaN，PURE 模式下融合权重为 1）", () => {
        let st = createGame(
            { playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true },
            "aoi-value-native-5p",
        );
        const rng = randomFrom(7);
        while (st.phase !== "actions") {
            const seat = st.pending[0]?.seat ?? st.turn?.seat ?? 0;
            const m = randomPlayer.pick(st, seat, getLegalMoves(st, seat), rng);
            st = applyMove(st, seat, m).state;
        }
        expect(st.phase).toBe("actions");
        expect(aoiValueBlendWeight(st)).toBeGreaterThan(0);
        expect(aoiValueBlendWeight(st, PURE_AOI_VALUE_BLEND)).toBe(1);
        const board = toAoiValueBoard(st);
        expect(board).not.toBeNull();
        expect(board!.ps).toHaveLength(5);
        const enc = encodeAoiValueAllSeats(board!);
        expect(enc).toHaveLength(5);
        for (const item of enc) {
            expect(item.features).toHaveLength(392);
            expect(Array.from(item.features).every(Number.isFinite)).toBe(true);
        }
        expect(Number.isFinite(evaluateAoiValueHybrid(st, 0, undefined, undefined, PURE_AOI_VALUE_BLEND))).toBe(true);
    });

    it("pass 估值分布对齐：第 1~5 轮满手资源不抢 pass、跨轮过渡快进到下轮起点、第 6 轮已 pass 精确对齐终局分", () => {
        let state = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true },
            "aoi-value-pass-alignment",
        );
        const rng = randomFrom(42);
        while (state.phase !== "actions") {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            const m = nnBaseV1.pick(state, seat, getLegalMoves(state, seat), rng);
            state = applyMove(state, seat, m).state;
        }

        // 1. 第 1 轮刚开局满手资源：NN 与 NN-Base 均不应因同轮 p.passed=true OOD 幻觉而直接抢 pass
        const firstSeat = state.turn!.seat;
        const firstMoves = getLegalMoves(state, firstSeat);
        expect(nnV1.pick(state, firstSeat, firstMoves, rng).t).not.toBe("pass");
        expect(nnBaseV1.pick(state, firstSeat, firstMoves, rng).t).not.toBe("pass");

        // 2. 第 1~5 轮某座位 pass 后：projectPassedToNextRound 投影到 round+1 的干净 actions 起点，且保留锁定的顺位
        const passMove = firstMoves.find((m) => m.t === "pass")!;
        let afterPass = applyMove(state, firstSeat, passMove).state;
        while (afterPass.pending.length > 0 && afterPass.pending[0].seat === firstSeat) {
            afterPass = applyMove(afterPass, firstSeat, getLegalMoves(afterPass, firstSeat)[0]).state;
        }
        afterPass = applyMove(afterPass, firstSeat, { t: "endTurn" }).state;
        expect(afterPass.players[firstSeat].passed).toBe(true);

        const projected = projectPassedToNextRound(afterPass);
        expect(projected.round).toBe(state.round + 1);
        expect(projected.phase).toBe("actions");
        expect(projected.turnOrder[0]).toBe(firstSeat);
        expect(projected.players.every((p) => !p.passed)).toBe(true);
        const projBoard = toAoiValueBoard(projected, { raw: true })!;
        expect(projBoard.passed).toHaveLength(0);

        // 3. 推进到跨轮过渡或第 6 轮首个 pass：验证 scienceBonus/income 快进与第 6 轮已 pass 精确终局分
        let cur = state;
        let checkedR6Passed = false;
        let guard = 0;
        while (cur.phase !== "ended" && guard++ < 2000) {
            if (cur.phase === "scienceBonus" || cur.phase === "income") {
                const ff = fastForwardToActionsPhase(cur);
                expect(ff.phase === "actions" || ff.phase === "ended").toBe(true);
                const b = toAoiValueBoard(cur);
                expect(b).not.toBeNull();
                expect(b!.passed.length).toBeLessThanOrEqual(3);
            }
            if (cur.phase === "actions" && cur.round === 6 && !checkedR6Passed) {
                const passedPlayer = cur.players.find((p) => p.passed);
                if (passedPlayer !== undefined) {
                    const exact = scoresNow(cur)[passedPlayer.seat];
                    expect(evaluateAoiValueRelative(cur, passedPlayer.seat, undefined, 0, false)).toBe(exact);
                    expect(evaluateAoiValueRelative(cur, passedPlayer.seat, undefined, 0, true)).toBe(exact);
                    checkedR6Passed = true;
                }
            }
            const seat = cur.pending[0]?.seat ?? cur.turn?.seat ?? 0;
            const m = randomPlayer.pick(cur, seat, getLegalMoves(cur, seat), rng);
            cur = applyMove(cur, seat, m).state;
        }
        expect(cur.phase).toBe("ended");
        expect(checkedR6Passed).toBe(true);
    });

    it("第 6 轮收官清理按精确 5:1 终局资源算分：只爆碗 II 能量，不触发 scholarToTool / power3ToTool 等零收益或倒赔转换", () => {
        expect(MAX_AOI_VALUE_RERANK).toBeGreaterThanOrEqual(64);
        let state = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true },
            "aoi-value-r6-cleanup",
        );
        const rng = randomFrom(99);
        while (state.phase !== "actions") {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            state = applyMove(state, seat, randomPlayer.pick(state, seat, getLegalMoves(state, seat), rng)).state;
        }
        const seat = state.turn!.seat;
        // 构造第 6 轮有学者、工具、碗 III 能量但碗 II 为 0 的局面：任何 convert 都不会增加终局 5:1 资源总值，应返回 null
        const r6NoBowl2 = {
            ...state,
            round: 6,
            players: state.players.map((p) => (p.seat === seat ? { ...p, scholars: 2, tools: 2, coins: 3, power: [0, 0, 5] as [number, number, number] } : p)),
        };
        const movesNoBowl2 = getLegalMoves(r6NoBowl2, seat);
        expect(lastRoundCleanupAoiValue(r6NoBowl2, seat, movesNoBowl2)).toBeNull();

        // 构造第 6 轮碗 II 有 4 能量的局面：应优先选择 sacrificePower 把碗 II 爆进碗 III 增加终局 5:1 价值
        const r6WithBowl2 = {
            ...r6NoBowl2,
            players: r6NoBowl2.players.map((p) => (p.seat === seat ? { ...p, power: [0, 4, 2] as [number, number, number] } : p)),
        };
        const movesWithBowl2 = getLegalMoves(r6WithBowl2, seat);
        const picked = lastRoundCleanupAoiValue(r6WithBowl2, seat, movesWithBowl2);
        expect(picked).not.toBeNull();
        expect(picked!.t).toBe("sacrificePower");
    });

    it("对手待回应吸能模拟结算：第 1~4 轮送能会真实更新对手能量碗并影响 oppWeight 相对分，第 6 轮已 pass 对手拒绝付费吸能", () => {
        let state = createGame(
            { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true },
            "aoi-value-opp-leech",
        );
        const rng = randomFrom(17);
        while (state.phase !== "actions") {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            state = applyMove(state, seat, randomPlayer.pick(state, seat, getLegalMoves(state, seat), rng)).state;
        }
        const me = state.turn!.seat;
        const opp = ((me + 1) % 4) as 0 | 1 | 2 | 3;

        // 第 1 轮挂一条对手 4 能量（付 3 分）的待回应吸能
        const withR1Leech = {
            ...state,
            players: state.players.map((p) => (p.seat === opp ? { ...p, vp: 25, power: [4, 4, 0] as [number, number, number] } : p)),
            pending: [{ id: "leech-test-r1", seat: opp, kind: "leech" as const, from: me, power: 4, vpCost: 3 }],
        };
        const settledR1 = settlePendingOpponentLeeches(withR1Leech, me);
        expect(settledR1.pending).toHaveLength(0);
        expect(settledR1.players[opp].vp).toBe(22);
        expect(settledR1.players[opp].power).toEqual([0, 8, 0]);

        // 相对评估应反映对手吸能后的变化（与无吸能局面不同）
        const noLeech = { ...withR1Leech, pending: [] };
        const relWithLeech = evaluateAoiValueRelative(withR1Leech, me, undefined, 0.32, false)!;
        const relNoLeech = evaluateAoiValueRelative(noLeech, me, undefined, 0.32, false)!;
        expect(Number.isFinite(relWithLeech)).toBe(true);
        expect(relWithLeech).not.toBeCloseTo(relNoLeech, 4);

        // 第 6 轮已 pass 对手遇到付费吸能时应拒绝，不扣分也不涨能量
        const withR6PassedLeech = {
            ...withR1Leech,
            round: 6,
            players: withR1Leech.players.map((p) => (p.seat === opp ? { ...p, passed: true } : p)),
        };
        const settledR6 = settlePendingOpponentLeeches(withR6PassedLeech, me);
        expect(settledR6.pending).toHaveLength(0);
        expect(settledR6.players[opp].vp).toBe(25);
        expect(settledR6.players[opp].power).toEqual([4, 4, 0]);
    });

    it("扩展 / DIY 局掩码完整性：改版创新板与书本行动正确掩码为 -1/隐藏，且被掩码宫殿不误触 one-hot 0 号位", () => {
        let state = createGame(
            {
                playerCount: 4,
                mapId: "aoi-base",
                setupMode: { kind: "sets" },
                enhanced: true,
                diyBalance: true,
                diyTiles: true,
            },
            "aoi-value-diy-mask",
        );
        const rng = randomFrom(31);
        while (state.phase !== "actions") {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            state = applyMove(state, seat, randomPlayer.pick(state, seat, getLegalMoves(state, seat), rng)).state;
        }
        const seat = state.turn!.seat;
        // 给该座位装上一块 DIY 改版创新板（guild）、一块未改版创新板（libraries）以及一块 DIY 改版宫殿板（1 号）
        const patched = {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? {
                ...p,
                innovations: ["guild" as const, "libraries" as const],
                palaceTile: 1 as const,
            } : p)),
            board: {
                ...state.board,
                // 把第 0 格创新展示位设成 DIY 改版块 guild，第 1 格设成未改版块 libraries
                innovationDisplay: state.board.innovationDisplay.map((sp, idx) => (
                    idx === 0 ? { ...sp, tile: "guild" as const, takenBy: null }
                        : idx === 1 ? { ...sp, tile: "libraries" as const, takenBy: null }
                        : sp
                )),
            },
        };
        const board = toAoiValueBoard(patched)!;
        expect(board.ps[seat].inv).toEqual([-1, 8]);
        expect(board.shelf[0].id).toBe(-1);
        expect(board.shelf[1].id).toBe(8);
        expect(board.ps[seat].palace).toBe(0);
        expect(board.ps[seat].plan).toBe(0);

        // 编码后宫殿 one-hot（索引 92..108）应全为 0，不能把 0 号位（索引 92）误点亮成 1
        const encoded = encodeAoiValue(board, seat);
        for (let j = 0; j < 17; j++) {
            expect(encoded.features[92 + j]).toBe(0);
        }
        // 扩展 / DIY 局仍由 AoI-Value 主导（variantScale = 0.95，第 1 轮权重 > 0.4 且低于标准局 0.45）
        const w = aoiValueBlendWeight(patched);
        expect(w).toBeGreaterThan(0.4);
        expect(w).toBeLessThan(0.45);
    });

    it("船扩补丁：自动拦截 0 船空开与无位拿船、停在对手建筑上结算不倒挂、SERVER_AI_NN_BASE 能完整完赛", () => {
        let state = createGame(
            { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true },
            "aoi-value-ships-patch",
        );
        const rng = randomFrom(123);
        while (state.phase !== "actions") {
            const seat = state.pending[0]?.seat ?? state.turn?.seat ?? 0;
            state = applyMove(state, seat, SERVER_AI_NN_BASE.pick(state, seat, getLegalMoves(state, seat), rng)).state;
        }
        const seat = state.turn!.seat;
        const opp = (seat + 1) % 3;
        // 0 船在版图：4 种启动船只移动的走法全部被判为白做
        const zeroShips = {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? { ...p, shipPos: {}, ships: 3 } : p)),
        };
        expect(isWastedShipMove(zeroShips, seat, { t: "shipMoveStart" })).toBe(true);
        expect(isWastedShipMove(zeroShips, seat, { t: "powerAction", id: "shipMove4" })).toBe(true);
        expect(isWastedShipMove(zeroShips, seat, { t: "bookAction", id: "shipMove2", books: { banking: 1 } })).toBe(true);
        expect(isWastedShipMove(zeroShips, seat, { t: "specialAction", source: "innovation:tradeFleet" })).toBe(true);

        // 供应堆 0 船（3 艘全在河上）：只拿 1 艘帆船的行动全部被判为白做
        const fullShips = {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? { ...p, shipPos: { 0: "D9", 1: "D10", 2: "C9" }, ships: 0 } : p)),
        };
        expect(isWastedShipMove(fullShips, seat, { t: "powerAction", id: "ship4" })).toBe(true);
        expect(isWastedShipMove(fullShips, seat, { t: "specialAction", source: "innovation:dockyard" })).toBe(true);

        // 船停在对手小建筑（E9 工坊）上时，点 shipMoveEnd 结算成贸易标记后的融合估值不倒挂（不会为了逃避结算来回烧碗 III 能量）
        const standing = {
            ...state,
            hexes: {
                ...state.hexes,
                E9: { ...state.hexes.E9, structure: { owner: opp, type: "workshop" as const, city: null, neutral: false, annex: false }, marks: [] },
            },
            players: state.players.map((p) => (p.seat === seat
                ? { ...p, sailing: 2, power: [0, 0, 5] as [number, number, number], shipPos: { 0: "E9", 1: "D9" }, ships: 1, marks: 10, boxes: 2 }
                : p)),
            turn: { ...state.turn!, mainActionDone: true, shipMoveActive: true, shipWalk: { 0: 1 }, shipDone: [0] },
        };
        const shipBlend = { ...PURE_AOI_VALUE_BLEND, shipPatch: true };
        const valBeforeEnd = evaluateAoiValueHybrid(standing, seat, undefined, undefined, shipBlend);
        const settled = applyMove(standing, seat, { t: "shipMoveEnd" }).state;
        const valAfterEnd = evaluateAoiValueHybrid(settled, seat, undefined, undefined, shipBlend);
        expect(valAfterEnd).toBeGreaterThanOrEqual(valBeforeEnd);
    });
});
