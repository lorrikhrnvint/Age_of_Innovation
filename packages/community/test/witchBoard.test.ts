// 女巫（DIY）：起始 2 医学（medicine）。
// 升级建筑时（可以选择不发动）把换下来的建筑放到角色板上，不回规划板的建槽位；
// 角色板上攒够 4 座时，立刻全部放回规划板，并按这 4 座的能量等级之和拿 1 个奖励：
// 4 -> 1 本书；5 -> 某 1 门学科 +3 级；6 -> 空降 1 座工坊到任意 1 格原生地形；7 以上 -> 1 张城市奖励片
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionDef, factionModule, invariantErrors,
    type BuildingType, type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { registerRecord, seerOfHex, stashedBuildingsOf, type FactionRecord } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const WITCH: FactionRecord = {
    ...blank("女巫"),
    startScience: { medicine: 2 },
    abilities: [{ item: "witchBoard", params: {} }],
};

const register = (): FactionId => registerRecord(WITCH);

/** 开一局、开局摆完（两人局：女巫 + 哥布林） */
function game(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    return { state: made, seat: seatOf(made, id), id };
}

/** 直接在一格上放自己的建筑，并把规划板上那座拿掉（账要平） */
function own(state: GameState, seat: Seat, hex: HexId, type: BuildingType): GameState {
    const p = state.players[seat];
    return withPlayer(withStructure(state, hex, seat, type), seat, {
        buildingsLeft: { ...p.buildingsLeft, [type]: p.buildingsLeft[type] - 1 },
    });
}

/** 空的格子（没有建筑、也没有时间旅行板块 / 学者标记 / 第二座建筑） */
function empties(state: GameState, count: number): HexId[] {
    return Object.keys(state.hexes).sort()
        .filter((hex) => state.hexes[hex].structure === null
            && state.hexes[hex].chrono === undefined && seerOfHex(state, hex) === undefined
            && state.hexes[hex].second === undefined)
        .slice(0, count);
}

/** 钱和工具管够，轮到自己 */
function rich(state: GameState, seat: Seat): GameState {
    return turnOf(withPlayer(state, seat, { coins: 60, tools: 30 }), seat);
}

/** 走一次升级（回到自己的回合、清掉别的待决策），返回升级以后的局面 */
function upgradeStep(state: GameState, seat: Seat, hex: HexId, to: "guild" | "school"): GameState {
    return applyMove(rich(state, seat), seat, { t: "upgrade", hex, to }).state;
}

/** 回"要不要放到角色板上"这个决策 */
function answerStash(state: GameState, seat: Seat, stash: boolean): GameState {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "faction" || d.key !== "witchBoardChoose") throw new Error("没有问要不要放到角色板上");
    return applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "faction", value: { stash } } }).state;
}

/** 回奖励决策 */
function answerReward(state: GameState, seat: Seat, value: import("@aoi/engine/aoi").Json): GameState {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "faction" || d.key !== "witchBoardReward") throw new Error("没有问奖励");
    return applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "faction", value } }).state;
}

describe("女巫：起始", () => {
    it("起始 2 医学（medicine）", () => {
        const id = register();
        expect(factionDef(id).startScience).toEqual({ medicine: 2 });
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        expect(made.players[seat].science).toMatchObject({ medicine: 2 });
    });
});

describe("女巫：升级时把换下来的建筑放到角色板上", () => {
    it("选放：换下来的工坊不回规划板，记在角色板上，账还是平的", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hex = empties(s, 1)[0];
        s = own(s, seat, hex, "workshop");
        const before = s.players[seat];
        const after = upgradeStep(s, seat, hex, "guild");
        // 先问要不要放，规划板还什么都没动
        expect(after.pending[0]).toMatchObject({ kind: "faction", key: "witchBoardChoose" });
        const kept = answerStash(after, seat, true);
        const p = kept.players[seat];
        expect(p.buildingsLeft.workshop).toBe(before.buildingsLeft.workshop); // 换下来的工坊没回规划板
        expect(p.buildingsLeft.guild).toBe(before.buildingsLeft.guild - 1);  // 行会照常从规划板上拿
        expect(stashedBuildingsOf(p)).toEqual({ workshop: 1 });
        expect(invariantErrors(kept)).toEqual([]);
    });

    it("选不发动：换下来的工坊照常回规划板", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hex = empties(s, 1)[0];
        s = own(s, seat, hex, "workshop");
        const before = s.players[seat];
        const after = answerStash(upgradeStep(s, seat, hex, "guild"), seat, false);
        const p = after.players[seat];
        expect(p.buildingsLeft.workshop).toBe(before.buildingsLeft.workshop + 1);
        expect(stashedBuildingsOf(p)).toEqual({});
        expect(invariantErrors(after)).toEqual([]);
    });

    it("角色板上的建筑不能再建出去：规划板上那座槽位一直是空的", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hex = empties(s, 1)[0];
        const base = s.players[seat].buildingsLeft.workshop;
        s = own(s, seat, hex, "workshop"); // 规划板上就少这一座
        const after = answerStash(upgradeStep(s, seat, hex, "guild"), seat, true);
        expect(after.players[seat].buildingsLeft.workshop).toBe(base - 1);
        expect(stashedBuildingsOf(after.players[seat])).toEqual({ workshop: 1 });
    });
});

describe("女巫：攒够 4 座立刻结算，按能量等级之和选奖励", () => {
    it("4 座工坊（4 点）：只能选 1 本书，选完书多 1 本、角色板清空", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const base = s.players[seat].buildingsLeft.workshop;
        const hexes = empties(s, 4);
        for (const hex of hexes) s = own(s, seat, hex, "workshop");
        for (let i = 0; i < 3; i += 1) s = answerStash(upgradeStep(s, seat, hexes[i], "guild"), seat, true);
        expect(stashedBuildingsOf(s.players[seat])).toEqual({ workshop: 3 });
        // 第 4 座：一放上去就立刻全部回规划板，并问奖励
        s = answerStash(upgradeStep(s, seat, hexes[3], "guild"), seat, true);
        const p = s.players[seat];
        expect(stashedBuildingsOf(p)).toEqual({});
        expect(p.buildingsLeft.workshop).toBe(base); // 4 座工坊全回来了
        expect(p.buildingsLeft.guild).toBe(0);
        expect(s.pending[0]).toMatchObject({ kind: "faction", key: "witchBoardReward", data: { sum: 4 } });
        const booksBefore = { ...s.players[seat].books };
        s = answerReward(s, seat, { tier: "book" });
        const d = s.pending[0];
        expect(d).toMatchObject({ kind: "bookColor" });
        s = applyMove(s, seat, { t: "decide", id: d.id, choice: { kind: "bookColor", books: { law: 1 } } }).state;
        expect(s.players[seat].books.law).toBe((booksBefore.law ?? 0) + 1);
        expect(invariantErrors(s)).toEqual([]);
    });

    it("3 座工坊 + 1 座行会（5 点）：可以选某 1 门学科 +3 级", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hexes = empties(s, 4);
        for (let i = 0; i < 3; i += 1) s = own(s, seat, hexes[i], "workshop");
        s = own(s, seat, hexes[3], "guild");
        for (let i = 0; i < 3; i += 1) s = answerStash(upgradeStep(s, seat, hexes[i], "guild"), seat, true);
        // 第 4 座是行会升学校：换下来的是行会（2 点），一共 5 点
        s = answerStash(upgradeStep(s, seat, hexes[3], "school"), seat, true);
        expect(s.pending[0]).toMatchObject({ kind: "faction", key: "witchBoardReward", data: { sum: 5 } });
        const before = s.players[seat].science.banking;
        s = answerReward(s, seat, { tier: "discipline", discipline: "banking" });
        expect(s.players[seat].science.banking).toBe(before + 3);
        expect(invariantErrors(s)).toEqual([]);
    });

    it("2 座工坊 + 2 座行会（6 点）：可以空降 1 座工坊到任意 1 格原生地形", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hexes = empties(s, 4);
        for (let i = 0; i < 2; i += 1) s = own(s, seat, hexes[i], "workshop");
        for (let i = 2; i < 4; i += 1) s = own(s, seat, hexes[i], "guild");
        for (let i = 0; i < 2; i += 1) s = answerStash(upgradeStep(s, seat, hexes[i], "guild"), seat, true);
        s = answerStash(upgradeStep(s, seat, hexes[2], "school"), seat, true);
        s = answerStash(upgradeStep(s, seat, hexes[3], "school"), seat, true);
        expect(s.pending[0]).toMatchObject({ kind: "faction", key: "witchBoardReward", data: { sum: 6 } });
        s = answerReward(s, seat, { tier: "workshop" });
        const d = s.pending[0];
        expect(d).toMatchObject({ kind: "placeBuilding", structure: "workshop" });
        const home = s.players[seat].homeTerrain;
        const spot = Object.keys(s.hexes).sort().find((hex) => s.hexes[hex].structure === null
            && s.hexes[hex].terrain === home && s.hexes[hex].chrono === undefined && seerOfHex(s, hex) === undefined);
        expect(spot).toBeDefined();
        s = applyMove(s, seat, { t: "decide", id: d.id, choice: { kind: "placeBuilding", hex: spot! } }).state;
        expect(s.hexes[spot!].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(invariantErrors(s)).toEqual([]);
    });

    it("1 座工坊 + 3 座行会（7 点）：可以拿 1 张城市奖励片", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hexes = empties(s, 4);
        s = own(s, seat, hexes[0], "workshop");
        for (let i = 1; i < 4; i += 1) s = own(s, seat, hexes[i], "guild");
        s = answerStash(upgradeStep(s, seat, hexes[0], "guild"), seat, true);
        for (let i = 1; i < 4; i += 1) s = answerStash(upgradeStep(s, seat, hexes[i], "school"), seat, true);
        expect(s.pending[0]).toMatchObject({ kind: "faction", key: "witchBoardReward", data: { sum: 7 } });
        s = answerReward(s, seat, { tier: "cityTile" });
        const d = s.pending[0];
        expect(d).toMatchObject({ kind: "cityTile", cityId: -1 });
        const tilesBefore = s.players[seat].cityTiles.length;
        const keysBefore = s.players[seat].keys;
        const tile = (d as { options: string[] }).options[0];
        s = applyMove(s, seat, { t: "decide", id: d.id, choice: { kind: "cityTile", tile: tile as never } }).state;
        expect(s.players[seat].cityTiles.length).toBe(tilesBefore + 1);
        expect(s.players[seat].keys).toBe(keysBefore + 1);
        expect(invariantErrors(s)).toEqual([]);
    });
});

describe("女巫：玩家卡片上看得见角色板", () => {
    it("状态行写出角色板上有哪几座、占了几格", () => {
        const { state, seat } = game();
        let s = rich(state, seat);
        const hex = empties(s, 1)[0];
        s = own(s, seat, hex, "workshop");
        s = answerStash(upgradeStep(s, seat, hex, "guild"), seat, true);
        const rows = factionModule(s.players[seat].faction)?.status?.(s.players[seat]) ?? [];
        expect(rows.find((r) => r.label === "角色板上的建筑")?.value).toBe("工坊（1/4）");
    });
});
