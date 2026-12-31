// 魔术师（DIY）：一大轮一次的技能——任选 1 门学科前进 1 级，不占主行动、不盖橙色八边形的叉
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionModule,
    type FactionId, type GameState, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const MAGE: FactionRecord = {
    ...blank("魔术师"),
    abilities: [
        { item: "magicianLevel", params: params("magicianLevel", {}) },
    ],
};

const register = (): FactionId => registerRecord(MAGE);
const USED = "magicianLevelUsed";

/** 开一局、开局摆完，轮到自己 */
function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    return { state: turnOf(made, seat), seat, id };
}

const LEVEL = (discipline: string) => ({ t: "factionAction" as const, action: "magicianLevel", args: { discipline } as never });
const level = (state: GameState, seat: Seat, discipline: string): GameState => applyMove(state, seat, LEVEL(discipline)).state;

const listed = (state: GameState, seat: Seat) => factionActions(state, seat).find((a) => a.action === "magicianLevel");

describe("魔术师：一大轮一次的技能", () => {
    it("轮到自己的时候列在自由行动里，四门学科都能选", () => {
        const { state, seat } = board();
        const a = listed(state, seat);
        expect(a).toBeDefined();
        expect(a!.main).toBe(false); // 不占主行动
        expect(a!.options?.map((o) => (o.args as { discipline: string }).discipline)).toEqual(["banking", "law", "engineering", "medicine"]);
    });

    it("点一门：那门 +1 级，不算主行动，这一大轮不能再点", () => {
        const { state, seat, id } = board();
        const before = state.players[seat].science.law;
        const now = level(state, seat, "law");
        expect(now.players[seat].science.law).toBe(before + 1);
        expect(now.turn?.mainActionDone).toBe(false);
        expect(now.players[seat].ext?.[USED]).toBe(true);
        expect(listed(now, seat)).toBeUndefined(); // 这一大轮已经用掉
        const rows = factionModule(id)?.status?.(now.players[seat]) ?? [];
        expect(rows.find((r) => r.label === "本轮技能")?.value).toContain("已用");
        // 再来一次点不到：行动已经不在列表里，引擎当场报"没有这个派系行动"
        expect(() => level(now, seat, "medicine")).toThrow();
    });

    it("新的一大轮：又可以用", () => {
        const { state, seat, id } = board();
        const used = level(state, seat, "banking");
        const nextRound = factionModule(id)!.roundStart!(used, seat).state;
        expect(nextRound.players[seat].ext?.[USED]).toBe(false);
        const again = level(nextRound, seat, "banking");
        expect(again.players[seat].science.banking).toBe(nextRound.players[seat].science.banking + 1);
    });

    it("学科已经到顶：不浪费这一次，还能换别的学科点", () => {
        const { state, seat } = board();
        const capped = withPlayer(state, seat, { science: { ...state.players[seat].science, medicine: 12 } });
        const tried = level(capped, seat, "medicine");
        expect(tried.players[seat].science.medicine).toBe(12);
        expect(tried.players[seat].ext?.[USED]).toBeUndefined();
        expect(listed(tried, seat)).toBeDefined();
        expect(level(tried, seat, "law").players[seat].science.law).toBe(capped.players[seat].science.law + 1);
    });

    it("四门都到顶：这一项不再出现在行动里（不会点出死循环）", () => {
        const { state, seat } = board();
        const all = withPlayer(state, seat, { science: { banking: 12, law: 12, engineering: 12, medicine: 12 } });
        expect(listed(all, seat)).toBeUndefined();
    });
});
