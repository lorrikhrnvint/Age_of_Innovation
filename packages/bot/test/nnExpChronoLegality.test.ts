// 验证 nnExp 电脑（含民间派系与拆城扩 35 时间旅行）永远不会在对手的时间旅行板块（chrono）上改造或建造
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
    applyMove, applySpecialAction, clearFactions, createGame, getLegalMoves, isInReach, neighbors,
    pickRandomMove, validateMove,
    type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { registerRebuildTiles, registerRecord, type FactionRecord } from "@aoi/community";
import { nnExpV1, streamFor } from "../src/index.ts";

beforeAll(() => registerRebuildTiles());
afterAll(() => clearFactions());

const COMMUNITY_TEST: FactionRecord = {
    v: 1, name: "时间旅行合法性测试派系", art: null, start: { coins: 4 }, startScience: { banking: 1 },
    scienceChoices: 0, startAnnexes: 0, setup: null,
    abilities: [{ item: "myHomeWorkshop", params: {} }],
    template: null,
};

describe("nnExp 与民间派系：对手时间旅行板块（chrono）严格不可改造/建造", () => {
    it("拆城扩 35 时间旅行放下的 chrono 板块阻止 nnExp 改造或建造，chooseMove 仅产出合法走法", () => {
        const fid = registerRecord(COMMUNITY_TEST);
        let state = createGame({
            playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" },
            rebuild: true, communityFactions: [fid],
        }, "nnexp-chrono-legality");
        // 强行让座位 0 拿自制民间派系、座位 1 拿哥布林，走到行动阶段
        const sets = state.board.setupSets.map((s, i) => (
            i === 0 ? { ...s, faction: fid } : i === 1 ? { ...s, faction: "goblins" as const } : s
        ));
        state = { ...state, board: { ...state.board, setupSets: sets } };
        const rnd = streamFor(42, "nnexp-chrono");
        let guard = 0;
        while (guard++ < 500 && !(state.phase === "actions" && state.turn !== null)) {
            const seat: Seat = state.pending[0]?.seat ?? state.turn!.seat;
            state = applyMove(state, seat, pickRandomMove(state, getLegalMoves(state, seat), rnd)).state;
        }
        const actor = state.turn!.seat;
        const opp = (actor === 0 ? 1 : 0) as Seat;

        // 找一格在 actor 可达范围内、且同时也在 opp 可达范围内的空地，改成 actor 的家园地形
        const actorHome = state.players[actor].homeTerrain;
        const targetHex = Object.keys(state.hexes).sort().find((hex) =>
            state.hexes[hex].structure === null && isInReach(state, actor, hex) && isInReach(state, opp, hex))
            ?? Object.keys(state.hexes).sort().find((hex) =>
                state.hexes[hex].structure === null && isInReach(state, actor, hex))!;
        expect(targetHex).toBeDefined();

        // 对手通过拆城扩 35「时间旅行」在 targetHex 上放下标准 chrono 板块
        const oppReady: GameState = {
            ...state,
            hexes: {
                ...state.hexes,
                [targetHex]: { ...state.hexes[targetHex], terrain: actorHome },
            },
            players: state.players.map((p) => (p.seat === opp
                ? { ...p, innovations: [...p.innovations, "timeTravel" as const], sailing: 3 }
                : { ...p, coins: 30, tools: 20 })),
            turn: { seat: opp, mainActionDone: false, builtHexes: [] },
        };
        const asked = applySpecialAction(oppReady, opp, "innovation:timeTravel").state;
        expect(asked.pending[0]?.kind).toBe("chrono");
        const supplyBefore = asked.players[opp].scholarsInSupply;
        const placed = applyMove(asked, opp, { t: "decide", id: asked.pending[0]!.id, choice: { kind: "chrono", hex: targetHex } }).state;
        expect(placed.hexes[targetHex].chrono).toBe(opp);
        expect(placed.players[opp].scholarsInSupply).toBe(supplyBefore - 1);

        // 切回 actor（民间派系）回合：targetHex 在 getLegalMoves 与 validateMove 中完全被禁止
        const actorTurn: GameState = { ...placed, pending: [], turn: { seat: actor, mainActionDone: false, builtHexes: [] } };
        expect(validateMove(actorTurn, actor, { t: "terraformAndBuild", hex: targetHex, spades: 0, build: true })).toBe("hex-occupied");
        const legal = getLegalMoves(actorTurn, actor);
        for (const m of legal) {
            if (m.t === "terraformAndBuild") expect(m.hex).not.toBe(targetHex);
        }

        // 用 nnExp 电脑选一步：必须通过 validateMove === null，且绝不会在 targetHex 上改造/建造
        const chosen = nnExpV1.pick(actorTurn, actor, legal, streamFor(7, "nnexp-pick"));
        expect(validateMove(actorTurn, actor, chosen)).toBeNull();
        if (chosen.t === "terraformAndBuild") expect(chosen.hex).not.toBe(targetHex);
    });
});
