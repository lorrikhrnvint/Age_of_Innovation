// 双子精灵（DIY）：开局两座工坊各带 1 个侧楼、各放 1 颗豆；
// 收入叠加四项（2 能量 / 两格都到行会 +2 工具 / 都到学校同一门学科 +2 级 / 都拿到城市奖励片 +4 分）
import { afterAll, describe, expect, it } from "vitest";
import {
    CITY_TILES, applyMove, clearFactions, factionDef, factionModule, roundStartHooks, type CityTileId, type FactionId,
    type GameState, type HexId, type Seat, type Structure, type StructureType,
} from "@aoi/engine/aoi";
import { beansOfState, registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 双子精灵：2 级任选学科 + 开局工坊侧楼 + 通用收入 2 能量 + 双子标记格叠加收入 */
const TWIN: FactionRecord = {
    ...blank("双子精灵"),
    scienceChoices: 2,
    abilities: [
        { item: "income", params: { gain: { power: 2 } } },
        { item: "startWorkshopAnnex", params: {} },
        { item: "twinElfIncome", params: {} },
    ],
};

function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = registerRecord(TWIN);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    return { state: answerAll(placeAll(made).state).state, seat, id };
}

/** 记下来的两颗豆在哪两格 */
function beanHexes(state: GameState, seat: Seat): HexId[] {
    const raw = state.players[seat].ext?.twinElf as { hexes?: HexId[] } | undefined;
    return raw?.hexes ?? [];
}

/** 把这一格上的建筑换成 type（侧楼留着） */
function retype(state: GameState, hex: HexId, type: StructureType): GameState {
    const h = state.hexes[hex];
    const s = h.structure as Structure;
    return { ...state, hexes: { ...state.hexes, [hex]: { ...h, structure: { ...s, type } } } };
}

/** 让这两格的建筑都拿到城市奖励片 */
function giveCityTile(state: GameState, seat: Seat, hexes: HexId[]): GameState {
    const tile = Object.keys(CITY_TILES)[0] as CityTileId;
    const next = { ...state.hexes };
    for (const hex of hexes) {
        const h = state.hexes[hex];
        next[hex] = { ...h, structure: { ...(h.structure as Structure), city: 0 } };
    }
    return { ...state, hexes: next, cities: [{ id: 0, owner: seat, hexes: [...hexes], tile }] };
}

describe("双子精灵：开局", () => {
    it("两座工坊各带 1 个侧楼，两格各一颗自己的豆，格子记在 ext 里", () => {
        const { state, seat, id } = board();
        expect(factionModule(id)).toBeDefined();
        const own = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === "workshop");
        expect(own).toHaveLength(2);
        for (const h of own) expect(h.structure?.annex).toBe(true);
        const hexes = beanHexes(state, seat);
        expect(hexes).toHaveLength(2);
        for (const hex of hexes) {
            expect(state.hexes[hex].structure?.type).toBe("workshop");
            expect(beansOfState(state).some((b) => b.seat === seat && b.hex === hex)).toBe(true);
        }
    });
});

describe("双子精灵：收入叠加", () => {
    it("每轮 2 点能量（通用 income 积木；还没到行会时叠加收入不额外给工具或分）", () => {
        const { state, seat } = board();
        expect(factionDef(state.players[seat].faction).income).toEqual({ power: 2 });
        const before = state.players[seat];
        const after = roundStartHooks({ ...state, round: 3 }).state.players[seat];
        expect(after.tools).toBe(before.tools);
        expect(after.vp).toBe(before.vp);
    });

    it("两格都到了行会形态：另外 2 工具；都到学校形态：同一个学科前进 2 级", () => {
        const { state, seat } = board();
        const [a, b] = beanHexes(state, seat);
        const ready = roundStartHooks({ ...turnOf(retype(retype(state, a, "guild"), b, "guild"), seat), round: 3 });
        expect(ready.state.players[seat].tools).toBe(state.players[seat].tools + 2);
        // 还没到学校：不排学科决策
        expect(ready.state.pending.some((d) => d.kind === "scienceLevels")).toBe(false);
        const school = roundStartHooks({ ...turnOf(retype(retype(state, a, "school"), b, "school"), seat), round: 3 });
        const d = school.state.pending.find((x) => x.kind === "scienceLevels");
        expect(d).toBeDefined();
        // 是"同一门学科前进 2 级"的一条，不是两条 1 级
        expect((d as { levels?: number }).levels).toBe(2);
        const pick = applyMove(school.state, seat, {
            t: "decide", id: d!.id, choice: { kind: "scienceLevels", discipline: "banking" },
        }).state;
        expect(pick.players[seat].science.banking).toBe(state.players[seat].science.banking + 2);
    });

    it("两格的建筑都拿到城市奖励片：另外 4 分", () => {
        const { state, seat } = board();
        const hexes = beanHexes(state, seat);
        const ready = roundStartHooks({ ...turnOf(giveCityTile(state, seat, hexes), seat), round: 3 });
        expect(ready.state.players[seat].vp).toBe(state.players[seat].vp + 4);
    });

    it("四项同时满足：基础 2 能量 + 叠加 2 工具 + 2 级学科 + 4 分一起给", () => {
        const { state, seat } = board();
        const [a, b] = beanHexes(state, seat);
        let next = retype(retype(state, a, "university"), b, "university");
        next = giveCityTile(next, seat, beanHexes(state, seat));
        const before = next.players[seat];
        expect(factionDef(before.faction).income).toEqual({ power: 2 });
        const done = roundStartHooks({ ...turnOf(next, seat), round: 3 });
        const after = done.state.players[seat];
        expect(after.tools).toBe(before.tools + 2);
        expect(after.vp).toBe(before.vp + 4);
        const d = done.state.pending.find((x) => x.kind === "scienceLevels");
        expect((d as { levels?: number } | undefined)?.levels).toBe(2);
    });
});
