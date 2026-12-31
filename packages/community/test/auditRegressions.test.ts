// 审计修复回归测试：覆盖占卜师+时空行者、幽灵族学者附楼/第二座建筑、双筑人开局、myFlexSwap、DIY 宫殿 #21/#30/#40
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, clearPalaces, createGame, factionActions, factionModule, geometryOf, getLegalMoves,
    invariantErrors, isEdgeHex, isInReach, neighbors, palaceModule, registerPalace, validateMove,
    type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import {
    COMMUNITY_PALACES, registerCommunity, registerRecord, seerOfHex, type FactionRecord,
} from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => {
    clearFactions();
    clearPalaces();
});

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

describe("审计回归：民间派系能力与标准引擎管道", () => {
    it("占卜师 + 时空行者：搬建筑落到占卜师学者格时，学者自动退回供应区且不变量通过", () => {
        const divinerId = registerRecord({ ...blank("占卜师回归"), abilities: [{ item: "divinerSeer", params: {} }] });
        const walkerId = registerRecord({ ...blank("时空行者回归"), abilities: [{ item: "timeWalker", params: {} }] });
        let state = answerAll(placeAll(setsGame([divinerId, walkerId])).state).state;
        const divSeat = seatOf(state, divinerId);
        const walkSeat = seatOf(state, walkerId);
        const walkHome = state.players[walkSeat].homeTerrain;
        const divHome = state.players[divSeat].homeTerrain;
        // 找一格在占卜师可达范围内且非占卜师家园地形的空地，将其地形设为时空行者家园地形
        const targetHex = Object.keys(state.hexes).sort().find((hex) =>
            state.hexes[hex].structure === null
            && state.hexes[hex].terrain !== divHome
            && isInReach(state, divSeat, hex))!;
        expect(targetHex).toBeDefined();
        state = {
            ...state,
            hexes: { ...state.hexes, [targetHex]: { ...state.hexes[targetHex], terrain: walkHome } },
        };
        state = turnOf(withPlayer(state, divSeat, { power: [2, 2, 10] }), divSeat);
        state = applyMove(state, divSeat, { t: "factionAction", action: "divinerSeer", args: { hex: targetHex! } }).state;
        expect(seerOfHex(state, targetHex!)).toBe(divSeat);
        const supplyBefore = state.players[divSeat].scholarsInSupply;

        // 时空行者把自己的一座工坊搬到占卜师学者所在格
        const walkHex = Object.keys(state.hexes).find((hex) => state.hexes[hex].structure?.owner === walkSeat && state.hexes[hex].second === undefined)!;
        state = turnOf(state, walkSeat);
        const picked = applyMove(state, walkSeat, { t: "factionAction", action: "timeWalkerMove", args: { from: walkHex } }).state;
        const ask = picked.pending[0]!;
        const moved = applyMove(picked, walkSeat, { t: "decide", id: ask.id, choice: { kind: "faction", value: { to: targetHex! } } }).state;
        expect(moved.hexes[targetHex!].structure?.owner).toBe(walkSeat);
        expect(seerOfHex(moved, targetHex!)).toBeUndefined();
        expect(moved.players[divSeat].scholarsInSupply).toBe(supplyBefore + 1);
        expect(invariantErrors(moved)).toEqual([]);
    });

    it("幽灵族回收边缘工坊：保留非外派第二座建筑并将学者附楼学者退回供应区", () => {
        const ghostId = registerRecord({ ...blank("幽灵回归"), abilities: [{ item: "ghost", params: {} }] });
        let state = answerAll(placeAll(setsGame([ghostId, "goblins"])).state).state;
        const seat = seatOf(state, ghostId);
        const geo = geometryOf(state);
        const edgeHex = Object.keys(state.hexes).sort().find((hex) => state.hexes[hex].structure === null && isEdgeHex(geo, hex))!;
        const schoolHex = Object.keys(state.hexes).sort().find((hex) => state.hexes[hex].structure === null && hex !== edgeHex)!;
        const p0 = state.players[seat];
        // 在边缘格放 1 座带永久学者附楼的工坊 + 1 座非外派行会（模拟改造家拆出），并设置已建 2 座学校
        state = {
            ...withPlayer(state, seat, {
                coins: 30, tools: 20,
                scholarsInSupply: p0.scholarsInSupply - 1,
                buildingsLeft: { ...p0.buildingsLeft, workshop: p0.buildingsLeft.workshop - 1, guild: p0.buildingsLeft.guild - 2 },
                ext: { ...(p0.ext ?? {}), ghost: { schools: 2, lost: false } },
            }),
            hexes: {
                ...state.hexes,
                [edgeHex]: {
                    ...state.hexes[edgeHex],
                    structure: { owner: seat, type: "workshop", neutral: false, annex: true, scholarAnnex: true, city: null },
                    second: { owner: seat, type: "guild", neutral: false, annex: false, city: null },
                },
                [schoolHex]: {
                    ...state.hexes[schoolHex],
                    structure: { owner: seat, type: "guild", neutral: false, annex: false, city: null },
                },
            },
        };
        expect(invariantErrors(state)).toEqual([]);
        const supplyBefore = state.players[seat].scholarsInSupply;
        const after = applyMove(turnOf(state, seat), seat, { t: "upgrade", hex: schoolHex, to: "school" }).state;
        // 边缘工坊收回，原本在 second 的行会顶到 structure，学者附楼的 1 名学者退回个人供应区
        expect(after.hexes[edgeHex].structure).toMatchObject({ owner: seat, type: "guild" });
        expect(after.hexes[edgeHex].second).toBeUndefined();
        expect(after.players[seat].scholarsInSupply).toBe(supplyBefore + 1);
        expect(invariantErrors(after)).toEqual([]);
    });

    it("双筑人开局变体（stackedWorkshop）：尾轮同格双工坊在 setup 阶段内执行且不可跳过", () => {
        const dbId = registerRecord({
            ...blank("双筑开局回归"),
            setup: "stackedWorkshop",
            abilities: [{ item: "doubleBuilder", params: {} }],
        });
        const made = setsGame([dbId, "goblins"]);
        const seat = seatOf(made, dbId);
        let state = made;
        let sawDoubleSetup = false;
        while (state.phase === "setup") {
            const d = state.pending[0]!;
            if (d.kind === "placeBuilding" && d.id.startsWith("setup-late-") && d.seat === seat && d.double === true) {
                sawDoubleSetup = true;
                expect(validateMove(state, seat, { t: "decide", id: d.id, choice: { kind: "placeBuilding", skip: true } })).not.toBeNull();
            }
            const legal = getLegalMoves(state, d.seat);
            state = applyMove(state, d.seat, legal[0]).state;
        }
        expect(sawDoubleSetup).toBe(true);
        const stackedHex = Object.values(state.hexes).find((h) => h.structure?.owner === seat && h.second?.owner === seat);
        expect(stackedHex).toBeDefined();
        expect(invariantErrors(state)).toEqual([]);
    });

    it("myFlexSwap：只列出余额 >= 1 的置换项（防 0 余额空转死循环），无视资源模式下自动隐藏", () => {
        const id = registerRecord({ ...blank("置换回归"), abilities: [{ item: "myFlexSwap", params: {} }] });
        const state0 = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
        const seat = seatOf(state0, id);
        // 仅有金币、没有分数/书/工具：只列出 coinToVp
        const coinsOnly = turnOf(withPlayer(state0, seat, {
            vp: 0, coins: 5, tools: 0, books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        }), seat);
        const action = factionActions(coinsOnly, seat).find((a) => a.action === "myFlexSwap");
        expect(action?.options?.map((o) => o.args)).toEqual(["coinToVp"]);
        // 无视资源电脑下不列出自由刷分行动
        const freeBot = withPlayer(coinsOnly, seat, { free: { resources: true } });
        expect(factionActions(freeBot, seat).find((a) => a.action === "myFlexSwap")).toBeUndefined();
    });
});

describe("审计回归：DIY 宫殿 #21 / #30 / #40 接入标准引擎规则", () => {
    it("#30 点豆宫殿：放置时间旅行板块扣除供应区学者时，不误触发「学者改书」", () => {
        registerCommunity();
        const base = answerAll(placeAll(setsGame(["goblins", "moles"], { expansion: true })).state).state;
        const seat = 0 as Seat;
        const hex = Object.keys(base.hexes).sort().find((id) => base.hexes[id].structure === null && isInReach(base, seat, id))!;
        const s = turnOf(withPlayer(base, seat, {
            palaceTile: 30,
            buildingsLeft: { ...base.players[seat].buildingsLeft, palace: 0 },
            scholars: 2,
            scholarsInSupply: 5,
            bonusTile: "timeTravelAction",
        }), seat);
        const asked = applyMove(s, seat, { t: "specialAction", source: "bonus:timeTravelAction" }).state;
        const d = asked.pending[0]!;
        expect(d.kind).toBe("chrono");
        const placed = applyMove(asked, seat, { t: "decide", id: d.id, choice: { kind: "chrono", hex } }).state;
        expect(placed.players[seat].scholarsInSupply).toBe(4);
        expect(placed.pending.some((x) => x.kind === "palace" && x.key === "scholarToBook")).toBe(false);
        expect(palaceModule(30)).toBe(COMMUNITY_PALACES.find((m) => m.id === 30));
    });

    it("#40 奖励板宫殿：复用标准 bonusTilePassRewards 与 grantBonusTileIncome（覆盖拆城与船扩板块）", () => {
        registerCommunity();
        const base = answerAll(placeAll(setsGame(["goblins", "moles"], { rebuild: true })).state).state;
        const seat = 0 as Seat;
        const s: GameState = {
            ...turnOf(withPlayer(base, seat, {
                palaceTile: 40,
                buildingsLeft: { ...base.players[seat].buildingsLeft, palace: 0 },
                bonusTile: "rebuildSailingPass",
                sailing: 2,
                vp: 10,
                coins: 0,
            }), seat),
            board: { ...base.board, bonusTiles: [{ id: "coins6", coins: 1 }] },
        };
        const asked = applyMove(s, seat, { t: "specialAction", source: "palace:40" }).state;
        const d = asked.pending[0]!;
        const after = applyMove(asked, seat, { t: "decide", id: d.id, choice: { kind: "palace", value: { tile: "coins6" } } }).state;
        // 旧板块 rebuildSailingPass：航行 2 级 × 3 分 = 6 分；板上 1 金币 + 新板块 coins6 收入 6 金币 = 7 金币
        expect(after.players[seat].vp).toBe(16);
        expect(after.players[seat].coins).toBe(7);
        expect(after.players[seat].bonusTile).toBe("coins6");
    });

    it("#21 SA 宫殿：遵循 toolSpadesAllowed（地质学家不能用工具买铲在非家园地形建大学）", () => {
        registerCommunity();
        const geoId = registerRecord({ ...blank("地质回归"), abilities: [{ item: "geologist", params: {} }] });
        const base = answerAll(placeAll(setsGame([geoId, "goblins"])).state).state;
        const seat = seatOf(base, geoId);
        const home = base.players[seat].homeTerrain;
        const s = turnOf(withPlayer(base, seat, { palaceTile: 21, tools: 20, coins: 20 }), seat);
        const choices = palaceModule(21)!.choices!(s, seat, { id: "sa-test", seat, kind: "palace", key: "saUniversity" });
        const hexes = choices.map((c) => (c.value as { hex?: HexId }).hex).filter((h): h is HexId => h !== undefined);
        // 地质学家禁止工具买铲，所以候选里绝不能出现非家园地形
        for (const hex of hexes) expect(s.hexes[hex].terrain).toBe(home);
    });
});
