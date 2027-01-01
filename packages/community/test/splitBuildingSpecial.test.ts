// 特别版改造家（DIY 民间派系的可选能力，不替换原版改造家的 splitBuilding）：
//  主行动：宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊；另外船厂 → 2 行会（保留码头标记）
//  派系特殊行动（每轮一次，占八边形）：只把大学拆成 1 学校 1 行会
//  其余照原版：两座同格、这一格永久不能再拆/升级/降级、算 2 次建造（邻居吸 2 次）、拆出学校选能力板块
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions,
    type GameState, type HexId, type Seat, type StructureType,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const RECORD: FactionRecord = {
    v: 1, name: "特别版改造家", art: null, start: {}, startScience: { engineering: 2 }, scienceChoices: 0,
    startAnnexes: 0, setup: null, template: null,
    abilities: [{ item: "splitBuildingSpecial", params: {} }],
};

/** 摆一局，把 row 的第 1 格放成 type（自己的建筑），规划板给足 */
function board(type: StructureType): { state: GameState; seat: Seat; hex: HexId } {
    const id = registerRecord(RECORD);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    let state = answerAll(placeAll(made).state).state;
    const row = rowOf(state);
    const hex = row[1];
    state = { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: null, second: undefined } } };
    state = withStructure(state, hex, seat, type);
    state = withPlayer(state, seat, {
        buildingsLeft: { ...state.players[seat].buildingsLeft, workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 },
    });
    return { state: turnOf(state, seat), seat, hex };
}

const item = (state: GameState, seat: Seat, action: string) => factionActions(state, seat).find((a) => a.action === action);
const pl = (state: GameState, seat: Seat) => state.players[seat];

describe("特别版改造家", () => {
    it("主行动：大学 → 1 学校 1 工坊（和原版一样）", () => {
        const { state, seat, hex } = board("university");
        const listed = item(state, seat, "splitBuilding");
        expect(listed?.options?.some((o) => o.hex === hex)).toBe(true);
        const after = applyMove(state, seat, { t: "factionAction", action: "splitBuilding", args: { hex } }).state;
        expect(after.hexes[hex].structure?.type).toBe("school");
        expect(after.hexes[hex].second?.type).toBe("workshop");
    });

    it("主行动：船厂 → 2 行会，码头标记留在原地", () => {
        const base = board("shipyard");
        const state = withPlayer(base.state, base.seat, { dock: base.hex });
        expect(item(state, base.seat, "splitBuilding")?.options?.some((o) => o.hex === base.hex)).toBe(true);
        const after = applyMove(state, base.seat, { t: "factionAction", action: "splitBuilding", args: { hex: base.hex } }).state;
        expect(after.hexes[base.hex].structure?.type).toBe("guild");
        expect(after.hexes[base.hex].second?.type).toBe("guild");
        expect(pl(after, base.seat).dock).toBe(base.hex); // 码头标记还在
        expect(pl(after, base.seat).buildingsLeft.shipyard).toBe(2); // 船厂回规划板
        expect(pl(after, base.seat).buildingsLeft.guild).toBe(2);    // 两座行会从规划板拿
    });

    it("八边形特殊行动：只拆大学 → 1 学校 1 行会（不是工坊），并排选能力板块", () => {
        const { state, seat, hex } = board("university");
        const listed = item(state, seat, "splitBuildingRite");
        expect(listed?.options?.every((o) => o.hex === hex)).toBe(true);
        const after = applyMove(state, seat, { t: "factionAction", action: "splitBuildingRite", args: { hex } }).state;
        expect(after.hexes[hex].structure?.type).toBe("school");
        expect(after.hexes[hex].second?.type).toBe("guild");
        expect(after.pending.some((d) => d.kind === "competency")).toBe(true);
        expect(pl(after, seat).specialsUsed ?? []).toContain("faction");
    });

    it("八边形特殊行动不能拆船厂（船厂只在主行动里拆）", () => {
        const base = board("shipyard");
        const state = withPlayer(base.state, base.seat, { dock: base.hex });
        expect(item(state, base.seat, "splitBuildingRite")).toBeUndefined();
    });

    it("八边形一轮一次：用过以后不再列出来", () => {
        const { state, seat, hex } = board("university");
        const once = applyMove(state, seat, { t: "factionAction", action: "splitBuildingRite", args: { hex } }).state;
        expect(item(once, seat, "splitBuildingRite")).toBeUndefined();
    });

    it("行会不够 2 张时船厂不能拆", () => {
        const base = board("shipyard");
        const state = withPlayer(base.state, base.seat, {
            dock: base.hex,
            buildingsLeft: { ...base.state.players[base.seat].buildingsLeft, guild: 1 },
        });
        expect(item(state, base.seat, "splitBuilding")?.options?.some((o) => o.hex === base.hex) ?? false).toBe(false);
    });
});
