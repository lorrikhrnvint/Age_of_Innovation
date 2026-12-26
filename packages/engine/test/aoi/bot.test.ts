// 电脑玩家：挑一条能走的指令；哪些决定是开局摆放（人机对战时由人替电脑做）
import { describe, it, expect } from "vitest";
import {
    applyMove, createGame, getLegalMoves, isSetupPlacement, pickRandomMove,
    type Decision, type GameState, type Move,
} from "../../src/aoi/index.ts";
import { neighbors } from "../../src/aoi/map.ts";
import { geometryOf } from "../../src/aoi/reach.ts";
import { terrainDistance } from "../../src/aoi/terrain.ts";
import type { HexId, Seat } from "../../src/aoi/types.ts";
import { readyGame, withPlayer, withStructure } from "./fixtures.ts";

/** 测试自己用的随机数：同一个种子每次挑的都一样 */
function randomFrom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 现在该谁操作 */
const actingSeat = (state: GameState) => state.pending[0]?.seat ?? state.turn!.seat;

describe("pickRandomMove：从能走的指令里挑一条", () => {
    it("挑出来的一定是 moves 里的一条", () => {
        const game = readyGame();
        const moves = getLegalMoves(game, game.turn!.seat);
        const random = randomFrom(1);
        for (let i = 0; i < 50; i++) expect(moves).toContain(pickRandomMove(game, moves, random));
    });
    it("主行动做完了：结束回合", () => {
        const game = readyGame();
        const seat = game.turn!.seat;
        const { state } = applyMove(game, seat, { t: "upgrade", hex: "B6", to: "guild" });
        let now = state;
        while (now.pending.length > 0) now = applyMove(now, seat, getLegalMoves(now, seat)[0]).state;
        expect(pickRandomMove(now, getLegalMoves(now, seat))).toEqual({ t: "endTurn" });
    });
    it("能升级时：多半去升级", () => {
        const game = readyGame();
        const moves = getLegalMoves(game, game.turn!.seat);
        expect(moves.some((m) => m.t === "upgrade")).toBe(true);
        const random = randomFrom(4);
        let upgrades = 0;
        for (let i = 0; i < 400; i++) if (pickRandomMove(game, moves, random).t === "upgrade") upgrades++;
        expect(upgrades / 400).toBeGreaterThan(0.5);
        expect(upgrades / 400).toBeLessThan(0.7);
    });
    it("做决定时不放弃好处：吸能一定吸，学科前进不选放弃", () => {
        const game: GameState = { ...readyGame(), pending: [{ id: "d-1", seat: 0, kind: "leech", from: 1, power: 2, vpCost: 1 }] };
        const random = randomFrom(5);
        const leech: Move[] = [
            { t: "decide", id: "d-1", choice: { kind: "leech", accept: false } },
            { t: "decide", id: "d-1", choice: { kind: "leech", accept: true } },
        ];
        for (let i = 0; i < 30; i++) expect(pickRandomMove(game, leech, random)).toEqual(leech[1]);
        const levels: Move[] = [
            { t: "decide", id: "d-1", choice: { kind: "scienceLevels", skip: true } },
            { t: "decide", id: "d-1", choice: { kind: "scienceLevels", discipline: "law" } },
            { t: "decide", id: "d-1", choice: { kind: "scienceLevels", discipline: "banking" } },
        ];
        for (let i = 0; i < 30; i++) {
            const m = pickRandomMove(game, levels, random);
            expect(m.t === "decide" && "skip" in m.choice).toBe(false);
        }
    });
    it("只有放弃可选时：就放弃", () => {
        const game: GameState = { ...readyGame(), pending: [{ id: "d-1", seat: 0, kind: "leech", from: 1, power: 2, vpCost: 1 }] };
        const skip: Move = { t: "decide", id: "d-1", choice: { kind: "bridge", skip: true } };
        expect(pickRandomMove(game, [skip])).toEqual(skip);
    });
    it("还有有意义的行动时：不主动 pass", () => {
        const game: GameState = { ...readyGame(), pending: [] };
        const moves: Move[] = [{ t: "pass", bonusTile: null }, { t: "advanceTrack", track: "sailing" }, { t: "sendScholar", discipline: "law", space: 0 }];
        const random = randomFrom(6);
        for (let i = 0; i < 100; i++) expect(pickRandomMove(game, moves, random).t).not.toBe("pass");
    });
    it("只剩小动作时：有时 pass，有时做", () => {
        const game: GameState = { ...readyGame(), pending: [] };
        const moves: Move[] = [{ t: "pass", bonusTile: null }, { t: "sendScholar", discipline: "law", space: 0 }];
        const random = randomFrom(7);
        const picks = Array.from({ length: 200 }, () => pickRandomMove(game, moves, random).t);
        const passes = picks.filter((t) => t === "pass").length / picks.length;
        expect(passes).toBeGreaterThan(0.15);
        expect(passes).toBeLessThan(0.45);
    });
    it("第 6 轮：还有主行动能做就不 pass", () => {
        const game: GameState = { ...readyGame(), round: 6, pending: [] };
        const moves: Move[] = [{ t: "pass", bonusTile: null }, { t: "sendScholar", discipline: "law", space: 0 }];
        const random = randomFrom(8);
        for (let i = 0; i < 100; i++) expect(pickRandomMove(game, moves, random).t).toBe("sendScholar");
    });
    it("不做自由行动（转换、牺牲能量）", () => {
        const game = readyGame();
        const moves = getLegalMoves(game, game.turn!.seat);
        const random = randomFrom(2);
        for (let i = 0; i < 50; i++) expect(["convert", "sacrificePower"]).not.toContain(pickRandomMove(game, moves, random).t);
    });
    it("所有人都让电脑走：一局能打完", () => {
        let state = createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" } }, "bot");
        const random = randomFrom(3);
        for (let steps = 0; state.phase !== "ended"; steps++) {
            expect(steps).toBeLessThan(3000);
            const seat = actingSeat(state);
            state = applyMove(state, seat, pickRandomMove(state, getLegalMoves(state, seat), random)).state;
        }
        expect(state.finalScores).toHaveLength(2);
    });
});

describe("电脑的两条偏好：铲地挑铲得少的、能建就建；升级挑挨着别人多的", () => {
    /** 资源给够，什么都做得起 */
    const rich = (): GameState => {
        const game = readyGame();
        const seat = game.turn!.seat;
        return withPlayer(game, seat, { coins: 40, tools: 40, scholars: 5 });
    };
    const need = (state: GameState, seat: Seat, hex: HexId) => terrainDistance(state.hexes[hex].terrain, state.players[seat].homeTerrain);
    /** 这一格挨着几座别人的建筑（测试里没有桥） */
    const nearby = (state: GameState, seat: Seat, hex: HexId) => neighbors(geometryOf(state), hex)
        .filter((n) => { const o = state.hexes[n]?.structure?.owner; return o !== undefined && o !== seat; }).length;

    it("改造并建造：只挑要铲得最少的格子；能建造时不只改造", () => {
        const game = rich();
        const seat = game.turn!.seat;
        const moves = getLegalMoves(game, seat);
        const builds = moves.filter((m) => m.t === "terraformAndBuild" && m.build);
        const needs = new Set(builds.map((m) => need(game, seat, (m as { hex: HexId }).hex)));
        expect(needs.size).toBeGreaterThan(1); // 真的有铲得多、铲得少的可比
        const fewest = Math.min(...needs);
        const random = randomFrom(21);
        let picked = 0;
        for (let i = 0; i < 400; i++) {
            const m = pickRandomMove(game, moves, random);
            if (m.t !== "terraformAndBuild") continue;
            picked++;
            expect(m.build).toBe(true);
            expect(need(game, seat, m.hex)).toBe(fewest);
        }
        expect(picked).toBeGreaterThan(20);
    });
    it("免费铲子：挑要铲得最少、还能顺手建工坊的格子；不只用一部分铲子", () => {
        const game = rich();
        const seat = game.turn!.seat;
        const state: GameState = { ...game, pending: [{ id: "d-1", seat, kind: "spades", spades: 2, canBuild: true }] };
        const moves = getLegalMoves(state, seat);
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "spades" && "use" in m.choice && m.choice.use !== undefined)).toBe(true);
        const random = randomFrom(22);
        for (let i = 0; i < 100; i++) {
            const m = pickRandomMove(state, moves, random);
            expect(m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice).toBe(true);
            if (m.t !== "decide" || m.choice.kind !== "spades" || !("hex" in m.choice)) continue;
            expect(m.choice.build).toBe(true);
            expect(m.choice.use).toBeUndefined();
        }
        // 只剩不能建的选项（比如只能改造）时：挑铲得最少的那些格子
        const digOnly = moves.filter((m) => m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice && !m.choice.build);
        const fewest = Math.min(...digOnly.map((m) => need(state, seat, (m as { choice: { hex: HexId } }).choice.hex)));
        for (let i = 0; i < 100; i++) {
            const m = pickRandomMove(state, digOnly, random) as { choice: { hex: HexId; use?: number } };
            expect(need(state, seat, m.choice.hex)).toBe(fewest);
            expect(m.choice.use).toBeUndefined();
        }
    });
    it("升级：只挑挨着别人建筑最多的那座", () => {
        let game = rich();
        const seat = game.turn!.seat;
        const other = ((seat + 1) % game.players.length) as Seat;
        const mine = Object.keys(game.hexes).filter((h) => game.hexes[h].structure?.owner === seat);
        expect(mine.length).toBeGreaterThan(1);
        // 第一座工坊旁边放 1 座别人的，第二座旁边放 2 座
        const emptyAround = (hex: HexId) => neighbors(geometryOf(game), hex).filter((n) => game.hexes[n] !== undefined && game.hexes[n].structure === null);
        game = withStructure(game, emptyAround(mine[0])[0], other, "workshop");
        for (const n of emptyAround(mine[1]).slice(0, 2)) game = withStructure(game, n, other, "workshop");
        const counts = mine.map((h) => nearby(game, seat, h));
        const most = Math.max(...counts);
        expect(most).toBeGreaterThanOrEqual(2);
        const moves = getLegalMoves(game, seat);
        const random = randomFrom(23);
        let upgrades = 0;
        for (let i = 0; i < 300; i++) {
            const m = pickRandomMove(game, moves, random);
            if (m.t !== "upgrade") continue;
            upgrades++;
            expect(nearby(game, seat, m.hex)).toBe(most);
        }
        expect(upgrades).toBeGreaterThan(100);
    });
    it("升级：都不挨着别人时，哪座都可能升", () => {
        const game = rich();
        const seat = game.turn!.seat;
        const moves = getLegalMoves(game, seat).filter((m) => m.t === "upgrade");
        const hexes = new Set(moves.map((m) => (m as { hex: HexId }).hex));
        if (![...hexes].every((h) => nearby(game, seat, h) === 0)) return; // 开局摆放挨着别人的话这条不适用
        const random = randomFrom(24);
        const picked = new Set(Array.from({ length: 200 }, () => (pickRandomMove(game, moves, random) as { hex: HexId }).hex));
        expect(picked.size).toBe(hexes.size);
    });
});

describe("isSetupPlacement：开局摆放（人机对战时由人替电脑做）", () => {
    const tower: Decision = { id: "setup-tower-0", seat: 0, kind: "placeBuilding", structure: "tower", neutral: true };

    it("选组合：不是", () => {
        const game = createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" } }, "bot");
        expect(game.pending[0].kind).toBe("pickSet");
        expect(isSetupPlacement(game)).toBe(false);
    });
    it("放初始工坊：是；开局结束以后（收入阶段的选择）：不是", () => {
        let state = createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" } }, "bot");
        const pick = (s: GameState): Move => getLegalMoves(s, actingSeat(s))[0];
        while (state.pending[0].kind === "pickSet") state = applyMove(state, actingSeat(state), pick(state)).state;
        // 船扩：选完组合先各挑一块船厂技能板块（不是"摆放"，电脑自己挑），挑完才轮到放初始工坊
        while (state.pending[0].kind === "shipSkill") state = applyMove(state, actingSeat(state), pick(state)).state;
        expect(state.pending[0].kind).toBe("initialWorkshop");
        while (state.phase === "setup") {
            expect(isSetupPlacement(state)).toBe(true);
            state = applyMove(state, actingSeat(state), pick(state)).state;
        }
        expect(isSetupPlacement(state)).toBe(false);
    });
    it("开局时放奥马尔的塔、僧侣的大学：是；行动阶段放建筑（比如宫殿板块任意放一座行会）：不是", () => {
        const game = readyGame();
        expect(isSetupPlacement({ ...game, phase: "setup", pending: [tower] })).toBe(true);
        expect(isSetupPlacement({ ...game, phase: "actions", pending: [tower] })).toBe(false);
    });
});