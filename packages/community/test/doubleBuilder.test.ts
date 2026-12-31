// 双筑人（DIY）：开局少放 1 座工坊、所有人放完以后一格放 2 座；建工坊可以一格放两座；
// 一格两座自己的同类建筑只能两座一起升（一次付两座的钱），每次算 2 次建造/升级（邻居吸 2 次能量）。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionModule, getLegalMoves, updateCities, validateMove,
    type GameEvent, type GameState, type HexId, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 双筑人：2 工程学、1 工具、少放 1 座工坊（开局变体 stackedWorkshop） */
const DB: FactionRecord = {
    ...blank("双筑人"),
    start: { tools: 1 },
    startScience: { engineering: 2 },
    setup: "stackedWorkshop",
    abilities: [{ item: "doubleBuilder", params: {} }],
};

/** 对照组：什么能力都没有（用来确认双筑人的开关只作用在自己身上） */
const PLAIN: FactionRecord = blank("对照组");

/** 双筑人和哥布林开一局（固定组合），开局摆完、决策回应完 */
function make(record: FactionRecord): { state: GameState; seat: Seat } {
    const id = registerRecord(record);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    const state = answerAll(placeAll(made).state).state;
    return { state, seat };
}

const start = () => make(DB);

/** 这一格上放两座（第一座 + second） */
function stacked(state: GameState, hex: HexId, owner: Seat, a: Structure["type"], b: Structure["type"]): GameState {
    const city = state.hexes[hex].structure?.city ?? null;
    const first: Structure = { owner, type: a, neutral: false, annex: false, city };
    const second: Structure = { owner, type: b, neutral: false, annex: false, city };
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: state.players[owner].homeTerrain, structure: first, second } } };
}

/** 把自己原有的建筑清掉（rowOf 的 4 格也清空），换成干净的局面 */
function clean(state: GameState, seat: Seat): { state: GameState; row: HexId[] } {
    const row = rowOf(state);
    let next = state;
    for (const id of Object.keys(next.hexes)) {
        const h = next.hexes[id];
        if (h.structure !== null && (h.structure.owner === seat || row.includes(id))) {
            next = { ...next, hexes: { ...next.hexes, [id]: { ...h, structure: null, second: undefined } } };
        }
    }
    return { state: next, row };
}

describe("双筑人", () => {
    it("能力文件登记了两个开关", () => {
        const id = registerRecord(DB);
        expect(factionModule(id)?.stackedBuild).toBe(true);
        expect(factionModule(id)?.stackedUpgrade).toBe(true);
    });

    it("开局：蛇形顺序少放 1 座，所有人放完以后同一格放 2 座", () => {
        const id = registerRecord(DB);
        const made = placeAll(setsGame([id, "goblins"]));
        const state = answerAll(made.state).state;
        const seat = seatOf(state, id);
        const own = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === "workshop");
        // 蛇形顺序 2 座 + 开局放的 2 座（同一格）
        expect(own).toHaveLength(3);
        const both = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.second?.owner === seat);
        expect(both).toHaveLength(1);
        expect(both[0].structure?.type).toBe("workshop");
        expect(both[0].second?.type).toBe("workshop");
        // 规划板上少了 4 座工坊
        expect(state.players[seat].buildingsLeft.workshop).toBe(9 - 4);
    });

    it("建工坊时可以一格放两座：两座都算一次建造，规划板上少 2 座", () => {
        const { state: base, seat } = start();
        const cleared = clean(base, seat);
        const row = cleared.row;
        // 这一格改成自己的家园地形（不用改造），旁边先有一座自己的工坊才有可达范围
        let state = withStructure(cleared.state, row[1], seat, "workshop");
        state = { ...state, hexes: { ...state.hexes, [row[0]]: { ...state.hexes[row[0]], terrain: state.players[seat].homeTerrain } } };
        state = turnOf(withPlayer(state, seat, { coins: 40, tools: 20 }), seat);
        const hex = row[0];
        const move = { t: "terraformAndBuild" as const, hex, spades: 0, build: true, double: true };
        expect(validateMove(state, seat, move)).toBeNull();
        const after = applyMove(state, seat, move);
        expect(after.state.hexes[hex].structure?.type).toBe("workshop");
        expect(after.state.hexes[hex].second?.type).toBe("workshop");
        expect(after.state.players[seat].buildingsLeft.workshop).toBe(state.players[seat].buildingsLeft.workshop - 2);
        // 付两份钱：2 工具 4 金币
        expect(after.state.players[seat].tools).toBe(20 - 2);
        expect(after.state.players[seat].coins).toBe(40 - 4);
        // 算 2 次建造：两条建成事件、建造记录记两次（邻居能吸 2 次）
        expect(after.events.filter((e: GameEvent) => e.type === "built")).toHaveLength(2);
        expect(after.state.turn?.builtHexes).toEqual([hex, hex]);
    });

    it("组城时一格两座各算 1 座（3 格 + 一格两座 = 4 座，组成城市）", () => {
        const { state: base, seat } = start();
        const { state: cleaned, row } = clean(base, seat);
        let state = withStructure(cleaned, row[0], seat, "guild");
        state = withStructure(state, row[1], seat, "guild");
        state = stacked(state, row[2], seat, "guild", "guild");
        expect(state.hexes[row[2]].terrain).toBe(state.players[seat].homeTerrain);
        const after = updateCities(state, seat).state;
        expect(after.cities).toHaveLength(1);
        expect(after.hexes[row[2]].structure?.city).toBe(0);
        expect(after.hexes[row[2]].second?.city).toBe(0);
    });

    it("一格两座工坊只能两座一起升成 2 个行会，一次付两座的钱（4 工具 12 金币）", () => {
        const { state: base, seat } = start();
        const hex = rowOf(base)[0];
        const state = turnOf(withPlayer(stacked(base, hex, seat, "workshop", "workshop"), seat, { coins: 40, tools: 20 }), seat);
        // 单升一座不行
        expect(validateMove(state, seat, { t: "upgrade", hex, to: "guild" })).toBe("cannot-upgrade");
        const move = { t: "upgrade" as const, hex, to: "guild" as const, second: "guild" as const };
        expect(validateMove(state, seat, move)).toBeNull();
        const after = applyMove(state, seat, move).state;
        expect(after.hexes[hex].structure?.type).toBe("guild");
        expect(after.hexes[hex].second?.type).toBe("guild");
        expect(after.players[seat].tools).toBe(20 - 4);
        expect(after.players[seat].coins).toBe(40 - 12);
        expect(after.players[seat].buildingsLeft.guild).toBe(state.players[seat].buildingsLeft.guild - 2);
        expect(after.players[seat].buildingsLeft.workshop).toBe(state.players[seat].buildingsLeft.workshop + 2);
        expect(after.turn?.builtHexes).toEqual([hex, hex]);
    });

    it("2 个行会 → 学校 + 宫殿（7 工具 11 金币），两座都能升；两所学校以后不能再升", () => {
        const { state: base, seat } = start();
        const hex = rowOf(base)[0];
        let state = turnOf(withPlayer(stacked(base, hex, seat, "guild", "guild"), seat, { coins: 40, tools: 20 }), seat);
        const toPalace = { t: "upgrade" as const, hex, to: "school" as const, second: "palace" as const };
        expect(validateMove(state, seat, toPalace)).toBeNull();
        const after = applyMove(state, seat, toPalace).state;
        expect(after.hexes[hex].structure?.type).toBe("school");
        expect(after.hexes[hex].second?.type).toBe("palace");
        expect(after.players[seat].tools).toBe(20 - 7);
        expect(after.players[seat].coins).toBe(40 - 11);

        // 两所学校：这一格不能再升
        state = turnOf(withPlayer(stacked(base, hex, seat, "school", "school"), seat, { coins: 40, tools: 20 }), seat);
        expect(getLegalMoves(state, seat).some((m) => m.t === "upgrade" && m.hex === hex)).toBe(false);
        expect(validateMove(state, seat, { t: "upgrade", hex, to: "guild", second: "guild" })).toBe("cannot-upgrade");
    });

    it("免费工坊这条路上也能放两座：第一座免费，第二座付 1 工具 2 金币", () => {
        const { state: base, seat } = start();
        const { state: cleaned, row } = clean(base, seat);
        const hex = row[0];
        let state = { ...cleaned, hexes: { ...cleaned.hexes, [hex]: { ...cleaned.hexes[hex], terrain: cleaned.players[seat].homeTerrain } } };
        state = turnOf(withPlayer(state, seat, { coins: 20, tools: 10 }), seat);
        // 摆一个"免费工坊"的免费铲子决定（书本行动免费工坊、拆城扩 14 都是这一个）
        state = { ...state, pending: [{ id: "free-ws", seat, kind: "spades", spades: 0, canBuild: true, freeWorkshop: true, anyHome: true }] };
        const move = { t: "decide" as const, id: "free-ws", choice: { kind: "spades" as const, hex, build: true, double: true } };
        const applied = applyMove(state, seat, move);
        expect(applied.state.hexes[hex].structure?.type).toBe("workshop");
        expect(applied.state.hexes[hex].second?.type).toBe("workshop");
        // 第一座免费，第二座付 1 工具 2 金币
        expect(applied.state.players[seat].tools).toBe(10 - 1);
        expect(applied.state.players[seat].coins).toBe(20 - 2);
        expect(applied.state.players[seat].buildingsLeft.workshop).toBe(state.players[seat].buildingsLeft.workshop - 2);
    });

    it("书本行动「免费工坊」在双筑人手里也走这条两座的路", () => {
        const { state: base, seat } = start();
        const { state: cleaned } = clean(base, seat);
        let state = turnOf(withPlayer(cleaned, seat, { coins: 20, tools: 10, books: { banking: 0, law: 3, engineering: 0, medicine: 0 } }), seat);
        state = { ...state, board: { ...state.board, bookActions: ["freeWorkshop" as const], bookActionsUsed: [] } };
        const booked = applyMove(state, seat, { t: "bookAction", id: "freeWorkshop", books: { law: 1 } });
        const d = booked.state.pending[0];
        expect(d.kind).toBe("spades");
        expect(d.kind === "spades" && d.freeWorkshop).toBe(true);
        expect(d.kind === "spades" && d.anyHome).toBe(true);
    });

    it("用 2 本书免费升行会：第一座免费，第二座照付（2 工具 6 金币）", () => {
        const { state: base, seat } = start();
        const hex = rowOf(base)[0];
        let state = turnOf(withPlayer(stacked(base, hex, seat, "workshop", "workshop"), seat, { coins: 40, tools: 20 }), seat);
        state = { ...state, board: { ...state.board, bookActions: ["freeGuild" as const], bookActionsUsed: [] } };
        state = withPlayer(state, seat, { books: { banking: 0, law: 2, engineering: 0, medicine: 0 } });
        const move = { t: "bookAction" as const, id: "freeGuild" as const, books: { law: 2 }, hex };
        expect(validateMove(state, seat, move)).toBeNull();
        const after = applyMove(state, seat, move).state;
        expect(after.hexes[hex].structure?.type).toBe("guild");
        expect(after.hexes[hex].second?.type).toBe("guild");
        expect(after.players[seat].coins).toBe(40 - 6);
        expect(after.players[seat].tools).toBe(20 - 2);
    });
});

describe("改造家拆分算 2 次建造（和小人族一样）", () => {
    it("拆分：两条建成事件、建造记录两次", () => {
        const id = registerRecord({
            ...blank("改造家（测试）"), startScience: { engineering: 2 }, abilities: [{ item: "splitBuilding", params: {} }],
        });
        const state = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
        const seat = seatOf(state, id);
        const hex = rowOf(state)[0];
        let next = turnOf(withPlayer(withStructure(state, hex, seat, "palace"), seat, { coins: 40, tools: 20 }), seat);
        next = { ...next, hexes: { ...next.hexes, [hex]: { ...next.hexes[hex], terrain: next.players[seat].homeTerrain } } };
        const after = applyMove(next, seat, { t: "factionAction", action: "split", args: { hex } });
        expect(after.events.filter((e) => e.type === "built")).toHaveLength(2);
        expect(after.state.turn?.builtHexes).toEqual([hex, hex]);
        expect(after.state.hexes[hex].structure?.type).toBe("guild");
        expect(after.state.hexes[hex].second?.type).toBe("guild");
    });
});

void PLAIN;
