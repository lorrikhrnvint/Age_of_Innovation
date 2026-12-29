// 赏金猎人（DIY）：起始 2 经济学（banking）、1 枚赏金标记（X）。
//  - 持续效果：每拿到 1 块能力板块，得 1 枚赏金标记
//  - 快速行动（不占主行动）：花 1 枚标记，这一大轮里三选一：
//      ① 每建 1 座工坊得 2 金币；② 每建 1 座行会得 1 工具；③ 每次放学者升学科多升 1 级
//  - 每一项每大轮最多花 1 枚；三项可以同时开着；新的大轮开始时清空
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionDef, factionModule, isInReach, validateMove,
    type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const HUNTER: FactionRecord = {
    ...blank("赏金猎人"),
    startScience: { banking: 2 },
    abilities: [{ item: "bountyHunter", params: params("bountyHunter", {}) }],
};

const register = (): FactionId => registerRecord(HUNTER);
const MONEY = "bountyHunterMarkers";
const OPEN = "bountyHunterActive";

/** 开一局、开局摆完，轮到自己，给足金币工具 */
function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    return { state: turnOf(withPlayer(made, seat, { coins: 30, tools: 20 }), seat), seat, id };
}

const SPEND = (what: string) => ({ t: "factionAction" as const, action: "bountySpend", args: { what } as never });
const spend = (state: GameState, seat: Seat, what: string): GameState => applyMove(state, seat, SPEND(what)).state;

/** 一格能直接建工坊的空地：先找空的家园地形格，没有就把一格可达空地改成自己的家园地形（测试摆场面用） */
function homeGround(state: GameState, seat: Seat): { state: GameState; hex: HexId } {
    const home = state.players[seat].homeTerrain;
    const empty = Object.keys(state.hexes)
        .filter((id) => state.hexes[id].structure === null && isInReach(state, seat, id))
        .sort();
    if (empty.length === 0) throw new Error("可达范围里没有空地");
    const hex = empty.find((id) => state.hexes[id].terrain === home) ?? empty[0];
    return { state: { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: home } } }, hex };
}

/** 找一格空的、能放自己建筑的地方，直接摆一座自己的工坊上去 */
function withWorkshop(state: GameState, seat: Seat): { state: GameState; hex: HexId } {
    const hex = Object.keys(state.hexes).find((id) => state.hexes[id].structure === null);
    if (hex === undefined) throw new Error("版图上没有空格");
    return { state: withStructure(state, hex, seat, "workshop"), hex };
}

describe("赏金猎人：起始与标记", () => {
    it("起始 2 经济学，开局 1 枚赏金标记", () => {
        const id = register();
        expect(factionDef(id).startScience).toEqual({ banking: 2 });
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        expect(made.players[seat].science).toMatchObject({ banking: 2 });
        expect(made.players[seat].ext?.[MONEY]).toBe(1);
    });

    it("拿到一块能力板块，得 1 枚（升级出学校时选板块那一步）", () => {
        const { state, seat } = board();
        const { state: withSchool, hex } = withWorkshop(state, seat);
        const upgraded = applyMove(withSchool, seat, { t: "upgrade", hex, to: "school" }).state;
        const d = upgraded.pending.find((x) => x.kind === "competency");
        expect(d).toBeDefined();
        const tile = (d as { options: string[] }).options[0];
        const after = applyMove(upgraded, seat, { t: "decide", id: d!.id, choice: { kind: "competency", tile } as never }).state;
        expect(after.players[seat].ext?.[MONEY]).toBe(2);
    });

    it("玩家卡片上显示标记数与本轮开着哪几项", () => {
        const { state, seat, id } = board();
        const opened = spend(state, seat, "workshopCoins");
        const rows = factionModule(id)?.status?.(opened.players[seat]) ?? [];
        expect(rows.find((r) => r.label === "赏金标记")?.value).toContain("0 枚");
        expect(rows.find((r) => r.label === "本轮已开")?.value).toContain("工坊");
    });
});

describe("赏金猎人：快速行动本身", () => {
    it("花 1 枚标记开一项，不算主行动；同一大轮里三项都能开", () => {
        const { state, seat } = board();
        let now = withPlayer(state, seat, { ext: { ...state.players[seat].ext, [MONEY]: 3 } });
        for (const what of ["workshopCoins", "guildTools", "scholarLevel"]) now = spend(now, seat, what);
        expect(now.players[seat].ext?.[MONEY]).toBe(0);
        expect(now.players[seat].ext?.[OPEN]).toEqual({ workshopCoins: true, guildTools: true, scholarLevel: true });
        expect(now.turn?.mainActionDone).toBe(false);
    });

    it("同一项一大轮里只能开一次：开过的选项不再列，硬点引擎也不认", () => {
        const { state, seat } = board();
        const opened = spend(state, seat, "workshopCoins");
        const listed = factionActions(withPlayer(opened, seat, { ext: { ...opened.players[seat].ext, [MONEY]: 2 } }), seat)
            .find((a) => a.action === "bountySpend");
        expect(listed?.options?.some((o) => (o.args as { what: string }).what === "workshopCoins")).toBe(false);
        const rich = withPlayer(opened, seat, { ext: { ...opened.players[seat].ext, [MONEY]: 2 } });
        expect(validateMove(rich, seat, SPEND("workshopCoins"))).not.toBeNull();
    });

    it("没有标记就不列这一项", () => {
        const { state, seat } = board();
        const broke = withPlayer(state, seat, { ext: { ...state.players[seat].ext, [MONEY]: 0 } });
        expect(factionActions(broke, seat).map((a) => a.action)).not.toContain("bountySpend");
    });

    it("三项都开了、标记也花光了，就不再列", () => {
        const { state, seat, id } = board();
        let now = withPlayer(state, seat, { ext: { ...state.players[seat].ext, [MONEY]: 3 } });
        for (const what of ["workshopCoins", "guildTools", "scholarLevel"]) now = spend(now, seat, what);
        expect(factionActions(now, seat).map((a) => a.action)).not.toContain("bountySpend");
        expect(factionModule(id)?.status?.(now.players[seat]).find((r) => r.label === "本轮已开")?.value).toContain("学者");
    });

    it("新的一个大轮开始时清空：上一轮开的项不再有效", () => {
        const { state, seat, id } = board();
        const opened = spend(state, seat, "workshopCoins");
        const next = factionModule(id)!.roundStart!(opened, seat).state;
        expect(next.players[seat].ext?.[OPEN]).toEqual({});
        expect(next.players[seat].ext?.[MONEY]).toBe(0); // 标记花掉了不会因为换轮回来
    });
});

describe("赏金猎人：① 每建 1 座工坊得 2 金币", () => {
    it("开了①以后建工坊比平常多 2 金币", () => {
        const { state, seat } = board();
        const base = homeGround(state, seat);
        const plain = applyMove(base.state, seat, { t: "terraformAndBuild", hex: base.hex, spades: 0, build: true }).state;
        const opened = spend(base.state, seat, "workshopCoins");
        const paid = applyMove(opened, seat, { t: "terraformAndBuild", hex: base.hex, spades: 0, build: true }).state;
        expect(paid.hexes[base.hex].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(paid.players[seat].coins - plain.players[seat].coins).toBe(2);
    });

    it("没开①时建工坊不会有这 2 金币", () => {
        const { state, seat } = board();
        const base = homeGround(state, seat);
        const before = state.players[seat].coins;
        const after = applyMove(base.state, seat, { t: "terraformAndBuild", hex: base.hex, spades: 0, build: true }).state;
        expect(after.players[seat].coins).toBe(before - 2); // 工坊本身 2 金币 1 工具
    });
});

describe("赏金猎人：② 每建 1 座行会得 1 工具", () => {
    it("开了②以后升出 1 座行会多 1 工具", () => {
        const { state, seat } = board();
        const { state: withW, hex } = withWorkshop(state, seat);
        const plain = applyMove(withW, seat, { t: "upgrade", hex, to: "guild" }).state;
        const opened = spend(withW, seat, "guildTools");
        const paid = applyMove(opened, seat, { t: "upgrade", hex, to: "guild" }).state;
        expect(paid.hexes[hex].structure).toMatchObject({ owner: seat, type: "guild" });
        expect(paid.players[seat].tools - plain.players[seat].tools).toBe(1);
    });

    it("直接放下一座行会（不走升级）也算建了行会：建造就走同一条判断", () => {
        const { state, seat } = board();
        const { state: withW, hex } = withWorkshop(state, seat);
        const plain = applyMove(withW, seat, { t: "upgrade", hex, to: "guild" }).state;
        const opened = spend(withW, seat, "guildTools");
        const before = opened.players[seat].tools;
        const after = applyMove(opened, seat, { t: "upgrade", hex, to: "guild" }).state;
        expect(after.players[seat].tools).toBe(before - 2 + 1); // 行会本身 2 工具 6 金币
        expect(after.players[seat].tools).toBe(plain.players[seat].tools + 1);
    });

    it("升成学校不算建行会：不给工具", () => {
        const { state, seat } = board();
        const { state: withW, hex } = withWorkshop(state, seat);
        const plain = applyMove(withW, seat, { t: "upgrade", hex, to: "school" }).state;
        const opened = spend(withW, seat, "guildTools");
        const paid = applyMove(opened, seat, { t: "upgrade", hex, to: "school" }).state;
        expect(paid.players[seat].tools).toBe(plain.players[seat].tools);
    });
});

describe("赏金猎人：③ 放学者升学科多升 1 级", () => {
    it("放到学者格（3 级的格子）平时升 3 级，开了③升 4 级", () => {
        const { state, seat } = board();
        const rich = withPlayer(state, seat, { scholars: 2 });
        const plain = applyMove(rich, seat, { t: "sendScholar", discipline: "law", space: 0 }).state;
        const opened = spend(rich, seat, "scholarLevel");
        const boosted = applyMove(opened, seat, { t: "sendScholar", discipline: "law", space: 0 }).state;
        expect(plain.players[seat].science.law).toBe(3);
        expect(boosted.players[seat].science.law).toBe(4);
    });

    it("退回供应区任选学科（平时升 1 级）也一样多升 1 级", () => {
        const { state, seat } = board();
        const rich = withPlayer(state, seat, { scholars: 2 });
        const plain = applyMove(rich, seat, { t: "sendScholar", discipline: "engineering", space: "return" }).state;
        const opened = spend(rich, seat, "scholarLevel");
        const boosted = applyMove(opened, seat, { t: "sendScholar", discipline: "engineering", space: "return" }).state;
        expect(plain.players[seat].science.engineering).toBe(1);
        expect(boosted.players[seat].science.engineering).toBe(2);
    });
});
