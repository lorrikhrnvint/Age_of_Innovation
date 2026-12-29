// 五条悟（自制角色 & 6 项能力清单）：无下限、六眼、术式顺转-苍、术式逆转-赫、虚式：茈、领域展开：无量空处
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
    applyMove, bridgeOptions, clearFactions, geometryOf, getLegalMoves, invariantErrors, isHexLocked, leechAmounts,
    neighbors, pickRandomMove, validateMove,
    type FactionId, type GameState, type HexId, type Seat, type Terrain,
} from "@aoi/engine/aoi";
import { BUILTIN_RECORDS, registerCommunity, registerRecord, validateRecord } from "../src/index.ts";
import { answerAll, placeAll, randomFrom, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

let gojoId: FactionId;

beforeAll(() => {
    registerCommunity();
    const entry = BUILTIN_RECORDS.find((b) => b.from === "c-gojo")!;
    expect(entry).toBeDefined();
    expect(validateRecord(entry.record)).toEqual([]);
    gojoId = registerRecord(entry.record);
});

afterAll(() => clearFactions());

function startGame(extra: FactionId[] = ["goblins"]): GameState {
    return answerAll(placeAll(setsGame([gojoId, ...extra], { expansion: true })).state).state;
}

function cleanBoard(state: GameState): { state: GameState; gojo: Seat; other: Seat; row: HexId[] } {
    const row = rowOf(state);
    const gojo = seatOf(state, gojoId);
    const other = state.players.find((p) => p.seat !== gojo)!.seat;
    let next = state;
    for (const id of Object.keys(next.hexes)) {
        const h = next.hexes[id];
        if (h.structure !== null) {
            next = { ...next, hexes: { ...next.hexes, [id]: { ...h, structure: null, second: undefined } } };
        }
    }
    next = withPlayer(next, gojo, { coins: 40, tools: 20, vp: 20, annexes: 2 });
    next = withPlayer(next, other, { coins: 40, tools: 20, vp: 20, annexes: 2 });
    next = turnOf(next, gojo);
    return { state: next, gojo, other, row };
}

describe("五条悟", () => {
    it("开局：1 商业（banking）1 医学（medicine），第 1 轮收入「六眼」在三级魔力池置入 3 颗魔力豆", () => {
        const state = startGame();
        const seat = seatOf(state, gojoId);
        const p = state.players[seat];
        expect(p.science.banking).toBe(1);
        expect(p.science.medicine).toBe(1);
        // 开局默认共 12 颗魔力豆，第 1 轮收入六眼直接往三级池置入 3 颗，总数变为 15 颗且三级池至少 3 颗
        const totalTokens = p.power[0] + p.power[1] + p.power[2];
        expect(totalTokens).toBe(15);
        expect(p.power[2]).toBeGreaterThanOrEqual(3);
    });

    it("被动能力·无下限：五条悟建造/升级不给邻居吸魔，邻居建造/升级五条悟也无法吸魔", () => {
        const { state: base, gojo, other, row } = cleanBoard(startGame());
        let state = withStructure(base, row[0], gojo, "palace");
        state = withStructure(state, row[1], other, "palace");
        // 五条悟在 row[0] 建造，邻居 other 无法吸魔
        expect(leechAmounts(state, gojo, row[0])).toEqual([]);
        // other 在 row[1] 建造，五条悟也无法吸魔
        expect(leechAmounts(state, other, row[1])).toEqual([]);

        // 三人局：第三方建造时，非五条悟玩家仍正常吸魔，但五条悟不吸魔
        const three = startGame(["goblins", "felines"]);
        const sGojo = seatOf(three, gojoId);
        const sGoblin = seatOf(three, "goblins");
        const sFeline = seatOf(three, "felines");
        const r = rowOf(three);
        let s3 = three;
        for (const id of Object.keys(s3.hexes)) {
            if (s3.hexes[id].structure !== null) {
                s3 = { ...s3, hexes: { ...s3.hexes, [id]: { ...s3.hexes[id], structure: null } } };
            }
        }
        s3 = withStructure(s3, r[0], sGojo, "guild");
        s3 = withStructure(s3, r[1], sGoblin, "workshop");
        s3 = withStructure(s3, r[2], sFeline, "guild");
        // Goblin 在 r[1] 建造：Feline 在 r[2] 正常吸 2 点，Gojo 在 r[0] 被无下限过滤
        expect(leechAmounts(s3, sGoblin, r[1])).toEqual([{ seat: sFeline, power: 2 }]);
        // Gojo 在 r[0] 建造：Goblin 在 r[1] 也被无下限过滤
        expect(leechAmounts(s3, sGojo, r[0])).toEqual([]);
    });

    it("主行动 1·术式顺转-苍：指定自己的建筑或中立建筑，吸取周围其他玩家建筑等级魔力值总和，且每轮限一次", () => {
        const { state: base, gojo, other, row } = cleanBoard(startGame());
        const geo = geometryOf(base);
        // 在 row[1] 放五条悟的中立塔楼，周围 row[0] 放敌人行会（2 点），row[2] 放敌人宫殿带附楼（3+1=4 点）
        let state = withStructure(base, row[1], gojo, "tower", { neutral: true });
        state = withStructure(state, row[0], other, "guild");
        state = withStructure(state, row[2], other, "palace", { annex: true });
        // 给五条悟 [4, 2, 0]（容量 10），吸取 2 + 4 = 6 点后应为 [0, 4, 2]
        state = withPlayer(state, gojo, { power: [4, 2, 0] });
        expect(neighbors(geo, row[1])).toContain(row[0]);
        expect(neighbors(geo, row[1])).toContain(row[2]);

        const act = { t: "factionAction" as const, action: "gojoBlue" };
        expect(validateMove(state, gojo, act)).toBeNull();
        const step1 = applyMove(state, gojo, act).state;
        expect(step1.turn?.mainActionDone).toBe(true);
        expect(step1.pending[0]?.kind).toBe("faction");

        const pick = { t: "decide" as const, id: step1.pending[0].id, choice: { kind: "faction" as const, value: row[1] } };
        expect(validateMove(step1, gojo, pick)).toBeNull();
        const step2 = applyMove(step1, gojo, pick).state;
        expect(step2.players[gojo].power).toEqual([0, 4, 2]);

        // 同轮下一回合不能再用术式顺转-苍
        const nextTurn = turnOf(step2, gojo);
        expect(validateMove(nextTurn, gojo, act)).toBe("bad-move");
    });

    it("主行动 2·术式逆转-赫：顺时针与逆时针旋转魔力池并正确增减分数，分数不足时不可选加三级池的方向", () => {
        const { state: base, gojo } = cleanBoard(startGame());
        // 顺时针：[2, 5, 1] -> [1, 2, 5]，三级池 +4，扣 4 分（20 -> 16）
        let sCw = withPlayer(base, gojo, { power: [2, 5, 1], vp: 20 });
        const act = { t: "factionAction" as const, action: "gojoRed" };
        const sCw1 = applyMove(sCw, gojo, act).state;
        const sCw2 = applyMove(sCw1, gojo, { t: "decide", id: sCw1.pending[0].id, choice: { kind: "faction", value: "cw" } }).state;
        expect(sCw2.players[gojo].power).toEqual([1, 2, 5]);
        expect(sCw2.players[gojo].vp).toBe(16);
        // 每轮限一次
        expect(validateMove(turnOf(sCw2, gojo), gojo, act)).toBe("bad-move");

        // 逆时针：[2, 5, 6] -> [5, 6, 2]，三级池 -4，加 4 分（20 -> 24）
        let sCcw = withPlayer(base, gojo, { power: [2, 5, 6], vp: 20 });
        const sCcw1 = applyMove(sCcw, gojo, act).state;
        const sCcw2 = applyMove(sCcw1, gojo, { t: "decide", id: sCcw1.pending[0].id, choice: { kind: "faction", value: "ccw" } }).state;
        expect(sCcw2.players[gojo].power).toEqual([5, 6, 2]);
        expect(sCcw2.players[gojo].vp).toBe(24);

        // 分数不足保护：魔力池 [1, 6, 1]，vp = 2；顺时针需扣 5 分（不够，不可选），逆时针三级池不变（0 分，可选）
        let sLow = withPlayer(base, gojo, { power: [1, 6, 1], vp: 2 });
        const sLow1 = applyMove(sLow, gojo, act).state;
        const dId = sLow1.pending[0].id;
        expect(validateMove(sLow1, gojo, { t: "decide", id: dId, choice: { kind: "faction", value: "cw" } })).toBe("invalid-choice");
        expect(validateMove(sLow1, gojo, { t: "decide", id: dId, choice: { kind: "faction", value: "ccw" } })).toBeNull();
    });

    it("主行动 3·虚式：茈：牺牲任意颗三级魔力豆，其余玩家扣等量分且最低扣到 0 不可为负", () => {
        const three = startGame(["goblins", "felines"]);
        const gojo = seatOf(three, gojoId);
        const goblin = seatOf(three, "goblins");
        const feline = seatOf(three, "felines");
        let state = withPlayer(three, gojo, { power: [2, 3, 5], vp: 20 });
        state = withPlayer(state, goblin, { vp: 10 });
        state = withPlayer(state, feline, { vp: 2 });
        state = turnOf(state, gojo);

        const act = { t: "factionAction" as const, action: "gojoPurple" };
        const step1 = applyMove(state, gojo, act).state;
        const step2 = applyMove(step1, gojo, { t: "decide", id: step1.pending[0].id, choice: { kind: "faction", value: 4 } }).state;

        expect(step2.players[gojo].power).toEqual([2, 3, 1]); // 牺牲 4 颗（永久移出，不回一池）
        expect(step2.players[gojo].vp).toBe(20); // 自己不扣分
        expect(step2.players[goblin].vp).toBe(6); // 10 - 4 = 6
        expect(step2.players[feline].vp).toBe(0); // 2 - 4 -> 最低到 0
        // 每轮限一次
        expect(validateMove(turnOf(step2, gojo), gojo, act)).toBe("bad-move");
    });

    it("主行动 4·领域展开：无量空处：封锁周围一格改造/新建/中立建筑/附楼，不影响升级和建桥，并禁用本轮其他主动技能", () => {
        const { state: base, gojo, other, row } = cleanBoard(startGame());
        // row[1] 放五条悟的工坊；row[0] 放敌人已有工坊；row[2] 留空地且改成敌人家园地形
        let state = withStructure(base, row[1], gojo, "workshop");
        state = withStructure(state, row[0], other, "workshop");
        state = { ...state, hexes: { ...state.hexes, [row[2]]: { terrain: state.players[other].homeTerrain, structure: null } } };
        // 给五条悟足够魔力池让苍/赫/茈本来都可用
        state = withPlayer(state, gojo, { power: [3, 3, 4], vp: 20 });

        // 展开领域前，苍/赫/茈都可以用
        expect(validateMove(state, gojo, { t: "factionAction", action: "gojoBlue" })).toBeNull();
        expect(validateMove(state, gojo, { t: "factionAction", action: "gojoRed" })).toBeNull();
        expect(validateMove(state, gojo, { t: "factionAction", action: "gojoPurple" })).toBeNull();

        // 展开领域：以 row[1] 为中心
        const act = { t: "factionAction" as const, action: "gojoInfiniteVoid" };
        const step1 = applyMove(state, gojo, act).state;
        const locked = applyMove(step1, gojo, { t: "decide", id: step1.pending[0].id, choice: { kind: "faction", value: row[1] } }).state;

        expect(isHexLocked(locked, row[0])).toBe(true);
        expect(isHexLocked(locked, row[2])).toBe(true);
        expect(isHexLocked(locked, row[1])).toBe(false); // 中心建筑格本身不是“周围一格”

        // 本轮内，五条悟其他主动技能全部变为无法使用
        const gojoNext = turnOf(locked, gojo);
        expect(validateMove(gojoNext, gojo, { t: "factionAction", action: "gojoBlue" })).toBe("bad-move");
        expect(validateMove(gojoNext, gojo, { t: "factionAction", action: "gojoRed" })).toBe("bad-move");
        expect(validateMove(gojoNext, gojo, { t: "factionAction", action: "gojoPurple" })).toBe("bad-move");
        expect(validateMove(gojoNext, gojo, act)).toBe("bad-move");

        // 轮到其他玩家：
        const otherTurn = turnOf(locked, other);
        // 1) 空地 row[2] 无法建造工坊，也无法改造
        const otherDiffHex = neighbors(geometryOf(otherTurn), row[1]).find((id) => id in otherTurn.hexes && otherTurn.hexes[id].structure === null && id !== row[2]);
        expect(validateMove(otherTurn, other, { t: "terraformAndBuild", hex: row[2], spades: 0, build: true })).toBe("hex-occupied");
        if (otherDiffHex !== undefined) {
            const diffTerrain: Terrain = otherTurn.players[other].homeTerrain === "plains" ? "desert" : "plains";
            const nonHome: GameState = { ...otherTurn, hexes: { ...otherTurn.hexes, [otherDiffHex]: { terrain: diffTerrain, structure: null } } };
            expect(validateMove(nonHome, other, { t: "terraformAndBuild", hex: otherDiffHex, spades: 1, build: false })).toBe("hex-occupied");
        }
        // 2) 空地 row[2] 无法放置中立建筑
        const withNeutralDecision: GameState = {
            ...otherTurn,
            pending: [{ id: "test-neutral", seat: other, kind: "neutralBuilding", structure: "tower" }],
        };
        expect(validateMove(withNeutralDecision, other, { t: "decide", id: "test-neutral", choice: { kind: "neutralBuilding", hex: row[2] } })).toBe("hex-occupied");
        // 3) 周围已有建筑 row[0] 无法放置附楼
        expect(validateMove(otherTurn, other, { t: "placeAnnex", hex: row[0] })).toBe("hex-occupied");
        // 4) 周围已有建筑 row[0] 仍然可以升级！
        expect(validateMove(otherTurn, other, { t: "upgrade", hex: row[0], to: "guild" })).toBeNull();
        // 5) 放置桥梁不受影响：如果存在涉及封锁格的合法桥位，应允许建桥
        const allBridges = bridgeOptions(otherTurn, other, true);
        const touchLocked = allBridges.find((b) => isHexLocked(otherTurn, b.a) || isHexLocked(otherTurn, b.b));
        expect(touchLocked).toBeDefined();
        const withBridgeDecision: GameState = {
            ...otherTurn,
            pending: [{ id: "test-bridge", seat: other, kind: "bridge", overLand: true }],
        };
        expect(validateMove(withBridgeDecision, other, { t: "decide", id: "test-bridge", choice: { kind: "bridge", a: touchLocked!.a, b: touchLocked!.b } })).toBeNull();

        // 双方 pass 进入第 2 轮：无量空处封锁解除、六眼再置入 3 颗三级魔力豆、主动技能恢复可用
        let nextRoundState = turnOf(locked, gojo);
        const totalBeforeR2 = nextRoundState.players[gojo].power[0] + nextRoundState.players[gojo].power[1] + nextRoundState.players[gojo].power[2];
        for (const pSeat of [gojo, other]) {
            nextRoundState = turnOf(nextRoundState, pSeat);
            nextRoundState = applyMove(nextRoundState, pSeat, { t: "pass", bonusTile: nextRoundState.board.bonusTiles[0].id }).state;
            nextRoundState = answerAll(nextRoundState).state;
            if (nextRoundState.phase === "actions" && nextRoundState.turn?.seat === pSeat) {
                nextRoundState = applyMove(nextRoundState, pSeat, { t: "endTurn" }).state;
                nextRoundState = answerAll(nextRoundState).state;
            }
        }
        expect(nextRoundState.round).toBe(2);
        expect(isHexLocked(nextRoundState, row[0])).toBe(false);
        expect(isHexLocked(nextRoundState, row[2])).toBe(false);
        const pR2 = nextRoundState.players[gojo];
        expect(pR2.power[0] + pR2.power[1] + pR2.power[2]).toBe(totalBeforeR2 + 3);
        const r2Gojo = turnOf(nextRoundState, gojo);
        expect(validateMove(r2Gojo, gojo, { t: "factionAction", action: "gojoRed" })).toBeNull();
        expect(validateMove(r2Gojo, gojo, { t: "factionAction", action: "gojoPurple" })).toBeNull();
        expect(validateMove(r2Gojo, gojo, act)).toBeNull();
    });

    it("随机完整对局（含扩展）：五条悟打满 6 轮无报错且每一步满足全部不变量", () => {
        let state = startGame(["goblins", "felines"]);
        const random = randomFrom(20261228);
        let steps = 0;
        for (; state.phase !== "ended"; steps++) {
            expect(steps, "走了太多步").toBeLessThan(6000);
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            const legal = getLegalMoves(state, seat);
            expect(legal.length).toBeGreaterThan(0);
            const move = pickRandomMove(state, legal, random);
            expect(validateMove(state, seat, move)).toBeNull();
            state = applyMove(state, seat, move).state;
            expect(invariantErrors(state), `第 ${steps + 1} 步 ${JSON.stringify(move)}`).toEqual([]);
        }
        expect(state.phase).toBe("ended");
    }, 60_000);
});
