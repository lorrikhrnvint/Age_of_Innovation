// 特别版改造家（DIY 民间派系的可选能力，不替换原版改造家的 splitBuilding）：
//  只有一条路——派系特殊行动（八边形，一轮一次，算 1 次主行动，做完放 X 片）：
//  宫殿 → 2 行会；船厂 → 2 行会（保留码头标记）；大学 → 1 学校 1 行会；学校 → 1 行会 1 工坊；行会 → 2 工坊
//  配套规则照原版：两座同格、该格有两座就不能再拆、永久不能再升级降级、拆掉的回规划板、两座从规划板拿、
//  算 2 次建造（邻居吸 2 次）、拆出学校选能力板块；附楼不算建筑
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

/** 拆一次，返回拆完的局面 */
function rite(state: GameState, seat: Seat, hex: HexId): GameState {
    return applyMove(state, seat, { t: "factionAction", action: "splitBuildingRite", args: { hex } }).state;
}

describe("特别版改造家", () => {
    it("只有八边形这一条路，且算主行动、只在自己回合出现", () => {
        const { state, seat } = board("palace");
        const listed = item(state, seat, "splitBuildingRite");
        expect(listed).toBeDefined();
        expect(listed!.main).toBe(true);
        // 没有别的主行动拆分入口
        expect(factionActions(state, seat).filter((a) => (a.options?.length ?? 0) > 0 && a.action !== "splitBuildingRite"
            && a.action.toLowerCase().includes("split"))).toEqual([]);
    });

    it("宫殿 → 2 行会", () => {
        const { state, seat, hex } = board("palace");
        const after = rite(state, seat, hex);
        expect(after.hexes[hex].structure?.type).toBe("guild");
        expect(after.hexes[hex].second?.type).toBe("guild");
        expect(pl(after, seat).buildingsLeft.palace).toBe(2);
        expect(pl(after, seat).buildingsLeft.guild).toBe(2);
        expect(pl(after, seat).specialsUsed ?? []).toContain("faction");
    });

    it("船厂 → 2 行会，码头标记留在原地", () => {
        const base = board("shipyard");
        const state = withPlayer(base.state, base.seat, { dock: base.hex });
        const after = rite(state, base.seat, base.hex);
        expect(after.hexes[base.hex].structure?.type).toBe("guild");
        expect(after.hexes[base.hex].second?.type).toBe("guild");
        expect(pl(after, base.seat).dock).toBe(base.hex);
        expect(pl(after, base.seat).buildingsLeft.shipyard).toBe(2);
    });

    it("大学 → 1 学校 1 行会，并排选能力板块", () => {
        const { state, seat, hex } = board("university");
        const after = rite(state, seat, hex);
        expect(after.hexes[hex].structure?.type).toBe("school");
        expect(after.hexes[hex].second?.type).toBe("guild");
        expect(after.pending.some((d) => d.kind === "competency")).toBe(true);
    });

    it("学校 → 1 行会 1 工坊；行会 → 2 工坊", () => {
        const s = board("school");
        const afterSchool = rite(s.state, s.seat, s.hex);
        const types = [afterSchool.hexes[s.hex].structure?.type, afterSchool.hexes[s.hex].second?.type].sort();
        expect(types).toEqual(["guild", "workshop"]);

        const g = board("guild");
        const afterGuild = rite(g.state, g.seat, g.hex);
        expect(afterGuild.hexes[g.hex].structure?.type).toBe("workshop");
        expect(afterGuild.hexes[g.hex].second?.type).toBe("workshop");
    });

    it("一轮一次：用过以后不再列出来", () => {
        const { state, seat, hex } = board("palace");
        const once = rite(state, seat, hex);
        expect(item(once, seat, "splitBuildingRite")).toBeUndefined();
    });

    it("这一格已经有两座建筑时不能选", () => {
        const base = board("palace");
        const hex = base.hex;
        const state = {
            ...base.state,
            hexes: { ...base.state.hexes, [hex]: { ...base.state.hexes[hex], second: { owner: base.seat, type: "workshop" as const, neutral: false, annex: false, city: null } } },
        };
        expect(item(state, base.seat, "splitBuildingRite")?.options?.some((o) => o.hex === hex) ?? false).toBe(false);
    });

    it("附楼不算建筑，不能拿它拆", () => {
        const base = board("workshop");
        const hex = base.hex;
        const state = withPlayer(base.state, base.seat, {
            buildingsLeft: { ...base.state.players[base.seat].buildingsLeft, workshop: 9 },
        });
        const annex = { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: { owner: base.seat, type: "workshop" as const, neutral: false, annex: true, city: null } } } };
        expect(item(annex, base.seat, "splitBuildingRite")).toBeUndefined();
    });

    it("规划板上行会不够 2 张时宫殿拆不了", () => {
        const base = board("palace");
        const state = withPlayer(base.state, base.seat, {
            buildingsLeft: { ...base.state.players[base.seat].buildingsLeft, guild: 1 },
        });
        expect(item(state, base.seat, "splitBuildingRite")).toBeUndefined();
    });
});
