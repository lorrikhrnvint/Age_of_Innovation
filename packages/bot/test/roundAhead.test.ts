// 以后几轮的回合计分（M9-7）：留着的机会值几分
import { describe, expect, it } from "vitest";
import { applyMove, createGame, getLegalMoves, pickRandomMove, type GameState, type PlayerState, type RoundScoreId } from "@aoi/engine/aoi";
import {
    CAP, DECAY, DEFAULT_CONFIG, OFFICIAL_ENHANCED, chances, evaluate, futureRoundVp, optionsOf, roundNotStarted, streamFor,
} from "../src/index.ts";

const options = optionsOf({ ...DEFAULT_CONFIG, a: "turnAhead", b: "random", players: 2 });

/** 随机走到第 round 轮、轮到某人做主行动；skip 是这一轮里再随机走几个回合 */
function stateAt(round: number, seed = 1, skip = 0): GameState {
    let state = createGame(options, `ahead-${seed}`);
    const random = streamFor(seed, "ahead");
    let ends = 0;
    while (state.phase !== "ended") {
        const ready = state.round >= round && state.phase === "actions" && state.pending.length === 0;
        if (ready && ends >= skip) break;
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const move = pickRandomMove(state, getLegalMoves(state, seat), random);
        if (state.round >= round && move.t === "endTurn") ends++;
        state = applyMove(state, seat, move).state;
    }
    return state;
}

function withPlayer(state: GameState, seat: number, patch: Partial<PlayerState>): GameState {
    return { ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ...patch } : p)) };
}

/** 把第 1～6 轮的回合计分板块换成指定的 */
function withRounds(state: GameState, rounds: RoundScoreId[]): GameState {
    return { ...state, board: { ...state.board, roundScores: rounds } };
}

const ROUNDS: RoundScoreId[] = ["workshopLaw", "guildLaw", "schoolBanking", "bigMedicine", "trackEngineering", "levelMedicine"];

describe("还有几次机会", () => {
    const state = stateAt(2, 1, 1);
    const seat = state.turn!.seat;
    const own = (type: string) => Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === type && h.structure.neutral !== true).length;

    it("工坊看规划板上还剩几座；行会看地图上的工坊；学校看行会；都不超过 CAP", () => {
        const p = state.players[seat];
        expect(chances(state, seat, "workshop")).toBe(Math.min(CAP, p.buildingsLeft.workshop));
        expect(chances(state, seat, "guild")).toBe(Math.min(CAP, own("workshop"), p.buildingsLeft.guild));
        expect(chances(state, seat, "school")).toBe(Math.min(CAP, own("guild"), p.buildingsLeft.school));
    });

    it("学者、学科等级看手上的学者；铲子、城市、创新不算", () => {
        const s = withPlayer(state, seat, { scholars: 1 });
        expect(chances(s, seat, "scholar")).toBe(1);
        expect(chances(s, seat, "level")).toBe(1);
        expect(chances(withPlayer(state, seat, { scholars: 7 }), seat, "scholar")).toBe(CAP);
        expect(chances(state, seat, "spade")).toBe(0);
        expect(chances(state, seat, "city")).toBe(0);
        expect(chances(state, seat, "innovation")).toBe(0);
    });

    it("规划板上没有工坊了：建工坊的机会是 0", () => {
        const p = state.players[seat];
        expect(chances(withPlayer(state, seat, { buildingsLeft: { ...p.buildingsLeft, workshop: 0 } }), seat, "workshop")).toBe(0);
    });
});

describe("以后几轮能拿的分", () => {
    it("只算这一轮以后的，每远一轮打一次折", () => {
        const state = withRounds(stateAt(2, 2, 1), ROUNDS);
        const seat = state.turn!.seat;
        expect(state.round).toBe(2);
        expect(roundNotStarted(state)).toBe(false);
        const want = 4 * chances(state, seat, "school")
            + DECAY * 5 * chances(state, seat, "bigBuilding")
            + DECAY ** 2 * 3 * chances(state, seat, "track")
            + DECAY ** 3 * (1 * chances(state, seat, "level") + 0); // 第 6 轮还要加终局回合计分板块，下面单独算
        const final = {
            guild: ["guild", 3], borderWorkshop: ["borderWorkshop", 3], school: ["school", 4], workshop: ["workshop", 2],
            tradeMark: ["tradeMark", 2], bigBuilding: ["bigBuilding", 5],
        } as const;
        const [action, vp] = final[state.board.finalRoundScore as keyof typeof final];
        expect(futureRoundVp(state, seat)).toBeCloseTo(want + DECAY ** 3 * vp * chances(state, seat, action), 10);
    });

    it("一轮刚开始、还没人行动：这一轮也算", () => {
        const state = withRounds(stateAt(3, 3), ROUNDS);
        const seat = state.turn!.seat;
        expect(roundNotStarted(state)).toBe(true);
        expect(futureRoundVp(state, seat)).toBeGreaterThanOrEqual(4 * chances(state, seat, "school"));
    });

    it("下一轮升学校得分：手上的行会升成学校，这份分就少了", () => {
        // 这一条要看的是"能升的行会少一座、以后几轮里学校那份分就少了"，
        // 所以学校计分板块要落在算进"以后几轮"的那几轮里（第 2 轮正在打，从第 3 轮起才算）。
        // 学校板块放在第 2 轮的话那是正在打的这一轮，升不升学校都不进这份分，比不出来
        const GUILD_ROUNDS: RoundScoreId[] = ["workshopLaw", "guildLaw", "schoolBanking", "bigMedicine", "trackEngineering", "levelMedicine"];
        let state: GameState | null = null;
        let seat = 0;
        let upgrade = null;
        for (let seed = 1; seed < 40 && upgrade === null; seed++) {
            const s = withRounds(stateAt(2, seed, 2), GUILD_ROUNDS);
            const st = s.turn!.seat;
            const rich = withPlayer(s, st, { coins: 30, tools: 30 });
            const m = getLegalMoves(rich, st).find((x) => x.t === "upgrade" && x.to === "school");
            if (m !== undefined && chances(rich, st, "school") === 1) {
                state = rich;
                seat = st;
                upgrade = m;
            }
        }
        expect(upgrade).not.toBeNull();
        const after = applyMove(state!, seat, upgrade!).state;
        expect(futureRoundVp(after, seat)).toBeLessThan(futureRoundVp(state!, seat));
    });

    it("最后一轮里：没有以后了，是 0；权重是 0 时评估里这一项也是 0", () => {
        const late = stateAt(6, 4, 1);
        expect(futureRoundVp(late, late.turn!.seat)).toBe(0);
        const off = { ...OFFICIAL_ENHANCED, mid: { ...OFFICIAL_ENHANCED.mid, futureRounds: 0 } };
        const mid = stateAt(3, 5, 1);
        expect(evaluate(mid, mid.turn!.seat, off).potential.rounds).toBe(0);
        expect(evaluate(mid, mid.turn!.seat, OFFICIAL_ENHANCED).potential.rounds).toBeGreaterThanOrEqual(0);
    });
});
