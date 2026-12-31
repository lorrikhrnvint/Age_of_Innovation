// 蝶精灵（DIY）：开局放两座行会（开局变体 guildStart）+ 特殊升级路线
//   工坊只能升学校、学校只能升行会、行会可以升大学（宫殿、船厂照旧）
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionDef, validateMove,
    type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const ELF: FactionRecord = {
    ...blank("蝶精灵"),
    startScience: { law: 1, medicine: 1 },
    setup: "guildStart",
    abilities: [{ item: "butterflyElf", params: params("butterflyElf", {}) }],
};
const register = (): FactionId => registerRecord(ELF);

/** 开一局、开局摆完，轮到自己，给足金币工具和五色书 */
function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    const rich = withPlayer(made, seat, { coins: 40, tools: 30, books: { banking: 5, law: 5, engineering: 5, medicine: 5 } });
    return { state: turnOf(rich, seat), seat, id };
}

/** 找一格空地，摆上自己的某一种建筑 */
function withMine(state: GameState, seat: Seat, type: "workshop" | "school" | "guild"): { state: GameState; hex: HexId } {
    const hex = Object.keys(state.hexes).sort().find((id) => state.hexes[id].structure === null)!;
    return { state: withStructure(state, hex, seat, type), hex };
}

const UP = (hex: HexId, to: "guild" | "school" | "university" | "palace" | "shipyard") => ({ t: "upgrade" as const, hex, to });

describe("蝶精灵：开局", () => {
    it("起始 1 法律 1 医学，两座放的都换成行会", () => {
        const id = register();
        expect(factionDef(id).startScience).toMatchObject({ law: 1, medicine: 1 });
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        const mine = Object.values(made.hexes).filter((h) => h.structure !== null && h.structure.owner === seat);
        expect(mine.map((h) => h.structure!.type).sort()).toEqual(["guild", "guild"]);
        // 规划板上的两座行会用掉了，工坊一座没动
        expect(made.players[seat].buildingsLeft.guild).toBe(2);
        expect(made.players[seat].buildingsLeft.workshop).toBe(9);
    });
});

describe("蝶精灵：升级路线", () => {
    it("工坊能升学校，升不了行会", () => {
        const { state, seat } = board();
        const made = withMine(state, seat, "workshop");
        expect(validateMove(made.state, seat, UP(made.hex, "school"))).toBeNull();
        expect(validateMove(made.state, seat, UP(made.hex, "guild"))).toBe("cannot-upgrade");
        // 真的升一次：工坊变成学校
        const after = applyMove(made.state, seat, UP(made.hex, "school")).state;
        expect(after.hexes[made.hex].structure).toMatchObject({ owner: seat, type: "school" });
    });

    it("学校能升行会，升不了大学", () => {
        const { state, seat } = board();
        const made = withMine(state, seat, "school");
        expect(validateMove(made.state, seat, UP(made.hex, "university"))).toBe("cannot-upgrade");
        expect(validateMove(made.state, seat, UP(made.hex, "guild"))).toBeNull();
        const after = applyMove(made.state, seat, UP(made.hex, "guild")).state;
        expect(after.hexes[made.hex].structure).toMatchObject({ owner: seat, type: "guild" });
    });

    it("行会能升大学、也能升宫殿", () => {
        const { state, seat } = board();
        const made = withMine(state, seat, "guild");
        expect(validateMove(made.state, seat, UP(made.hex, "university"))).toBeNull();
        expect(validateMove(made.state, seat, UP(made.hex, "palace"))).toBeNull();
        const after = applyMove(made.state, seat, UP(made.hex, "university")).state;
        expect(after.hexes[made.hex].structure).toMatchObject({ owner: seat, type: "university" });
    });

    it("行会升不了学校（只有工坊能升学校）", () => {
        const { state, seat } = board();
        const made = withMine(state, seat, "guild");
        expect(validateMove(made.state, seat, UP(made.hex, "school"))).toBe("cannot-upgrade");
    });

    it("中立建筑照旧不能升", () => {
        const { state, seat } = board();
        const hex = Object.keys(state.hexes).sort().find((id) => state.hexes[id].structure === null)!;
        const neutral = withStructure(state, hex, seat, "workshop", { neutral: true });
        expect(validateMove(neutral, seat, UP(hex, "school"))).toBe("cannot-upgrade");
    });
});
