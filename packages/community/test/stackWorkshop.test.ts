// 小人族（DIY）：起始 1 经济学（banking）+ 1 工程学（engineering）。
// 改造并建造时的一个选项：在自己只有 1 座建筑的那一格再盖 1 座工坊（工坊的钱照付，旁边有船也可以退 1 艘抵费），
// 得 1 本任选颜色的书；这一格从此不能升级（engine 的 isStacked 已经挡住）。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionDef, geometryOf, getLegalMoves, neighbors, validateMove,
    type FactionId, type GameState, type HexId, type Move, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 小人族：改造并建造时可以在自己一座建筑的格子再盖一座工坊（secondWorkshop）+ 得 1 本书 */
const SMALLFOLK: FactionRecord = {
    ...blank("小人族"),
    startScience: { banking: 1, engineering: 1 },
    abilities: [{ item: "stackWorkshop", params: params("stackWorkshop", {}) }],
};

/** 对照：同一条改造并建造指令，别的派系不能选 */
const PLAIN: FactionRecord = blank("对照组");

const register = (): FactionId => registerRecord(SMALLFOLK);

/** 一格已经两座（拆过 / 盖过），其余照旧 */
const twoOnHex = (state: GameState, hex: HexId, owner: Seat, a: Structure["type"], b: Structure["type"]): GameState => {
    const first: Structure = { owner, type: a, neutral: false, annex: false, city: null };
    const second: Structure = { owner, type: b, neutral: false, annex: false, city: null };
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], structure: first, second } } };
};

const STACK = (hex: HexId): Move => ({ t: "terraformAndBuild", hex, spades: 0, build: true, stack: true });

const start = (record: FactionRecord = SMALLFOLK): { state: GameState; seat: Seat; row: HexId[]; goblin: Seat; id: FactionId } => {
    const id = registerRecord(record);
    const made = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
    const seat = seatOf(made, id);
    const row = rowOf(made);
    let state = made;
    for (const at of Object.keys(state.hexes)) {
        const h = state.hexes[at];
        if (h.structure !== null && (h.structure.owner === seat || row.includes(at))) {
            state = { ...state, hexes: { ...state.hexes, [at]: { ...h, structure: null, second: undefined } } };
        }
    }
    state = turnOf(withPlayer(state, seat, { coins: 40, tools: 20 }), seat);
    return { state, seat, row, goblin: seatOf(made, "goblins"), id };
};

describe("小人族：起始学科与「再盖一座工坊」", () => {
    it("起始：1 经济学（banking）+ 1 工程学（engineering）", () => {
        const { state, id } = start();
        expect(factionDef(id).startScience).toEqual({ banking: 1, engineering: 1 });
        expect(state.players[seatOf(state, id)].science).toMatchObject({ banking: 1, engineering: 1 });
    });

    it("不再是单独的派系行动：走「改造（并建造）」这一条主行动", () => {
        const base = start();
        const state = withStructure(base.state, base.row[0], base.seat, "guild");
        expect(factionActions(state, base.seat).map((a) => a.action)).not.toContain("stackWorkshop");
        expect(getLegalMoves(state, base.seat)).toContainEqual(STACK(base.row[0]));
    });

    it("在自己只有 1 座建筑的那一格再盖 1 座：规划板 -1、付工坊的钱、得 1 本任选颜色的书、算 1 次建造、占掉主行动", () => {
        const base = start();
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "guild");
        expect(validateMove(state, base.seat, STACK(hex))).toBeNull();
        const before = state.players[base.seat];
        const applied = applyMove(state, base.seat, STACK(hex));
        const after = applied.state;
        expect(after.hexes[hex].structure).toMatchObject({ owner: base.seat, type: "guild" });
        expect(after.hexes[hex].second).toMatchObject({ owner: base.seat, type: "workshop", neutral: false, annex: false });
        expect(after.players[base.seat].buildingsLeft.workshop).toBe(before.buildingsLeft.workshop - 1);
        // 工坊的钱（1 工具、2 金币）照付
        expect(after.players[base.seat].tools).toBe(before.tools - 1);
        expect(after.players[base.seat].coins).toBe(before.coins - 2);
        // 1 本任选颜色的书：排一个 bookColor 决策
        expect(after.pending.find((d) => d.kind === "bookColor")).toMatchObject({ seat: base.seat, count: 1 });
        // 算一次建造（邻居吸能、组城都靠它），事件带 second 标记
        expect(applied.events.find((e) => e.type === "built")).toMatchObject({ seat: base.seat, hex, structure: "workshop", second: true });
        expect(applied.events.filter((e) => e.type === "built" && "hex" in e && e.hex === hex)).toHaveLength(1);
        expect(after.turn?.mainActionDone).toBe(true);
        expect(after.turn?.builtHexes ?? []).toContain(hex);
    });

    it("船只殖民：旁边有自己的帆船时可以退 1 艘抵掉这一座工坊的花费，书照拿", () => {
        const base = start();
        const hex = base.row[0];
        let state = withStructure(base.state, hex, base.seat, "school");
        // 在这一格旁边放一艘自己的帆船（船号 0）：船停在挨着这一格的那一格上
        const near = neighbors(geometryOf(state), hex)[0];
        expect(near).toBeDefined();
        state = {
            ...state,
            players: state.players.map((p) => (p.seat === base.seat ? { ...p, shipPos: { 0: near }, ships: 0 } : p)),
        };
        const move: Move = { t: "terraformAndBuild", hex, spades: 0, build: true, stack: true, shipPay: true };
        const before = state.players[base.seat];
        expect(validateMove(state, base.seat, move)).toBeNull();
        const applied = applyMove(state, base.seat, move);
        const after = applied.state;
        expect(after.hexes[hex].second).toMatchObject({ owner: base.seat, type: "workshop" });
        // 没有付工坊的钱，船回了供应堆
        expect(after.players[base.seat].tools).toBe(before.tools);
        expect(after.players[base.seat].coins).toBe(before.coins);
        expect(after.players[base.seat].ships).toBe(1);
        expect(applied.events.some((e) => e.type === "shipReturned" && e.forBuild === true)).toBe(true);
        expect(after.pending.find((d) => d.kind === "bookColor")).toMatchObject({ seat: base.seat, count: 1 });
    });

    it("主行动已经做过了就不能再盖（和改造并建造一样占主行动）", () => {
        const base = start();
        let state = withStructure(withStructure(base.state, base.row[0], base.seat, "school"), base.row[1], base.seat, "school");
        const first = answerAll(applyMove(state, base.seat, STACK(base.row[0])).state).state;
        expect(validateMove(first, base.seat, STACK(base.row[1]))).not.toBeNull();
        // 下个回合换一格照做
        const next = turnOf(first, base.seat);
        expect(validateMove(next, base.seat, STACK(base.row[1]))).toBeNull();
        const second = answerAll(applyMove(next, base.seat, STACK(base.row[1])).state).state;
        expect(second.hexes[base.row[0]].second?.type).toBe("workshop");
        expect(second.hexes[base.row[1]].second?.type).toBe("workshop");
    });

    it("盖过的这一格以后不能升级，也不能再盖第三座", () => {
        const base = start();
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "guild");
        const after = answerAll(applyMove(state, base.seat, STACK(hex)).state).state;
        const next = turnOf(after, base.seat);
        expect(validateMove(next, base.seat, { t: "upgrade", hex, to: "school" })).toBe("cannot-upgrade");
        expect(validateMove(next, base.seat, STACK(hex))).not.toBeNull();
        expect(getLegalMoves(next, base.seat).some((m) => m.t === "terraformAndBuild" && "stack" in m && m.hex === hex)).toBe(false);
    });

    it("不能选的格子：别人的、中立的、自己的外派工坊、已经两座的、规划板上没有工坊", () => {
        const base = start();
        // 别人的
        expect(validateMove(withStructure(base.state, base.row[0], base.goblin, "workshop"), base.seat, STACK(base.row[0]))).not.toBeNull();
        // 中立的（含自己摆的白色建筑）
        expect(validateMove(withStructure(base.state, base.row[0], base.seat, "workshop", { neutral: true }), base.seat, STACK(base.row[0]))).not.toBeNull();
        // 已经两座
        expect(validateMove(twoOnHex(base.state, base.row[0], base.seat, "workshop", "workshop"), base.seat, STACK(base.row[0]))).not.toBeNull();
        // 规划板上没有工坊了
        const empty = withPlayer(withStructure(base.state, base.row[0], base.seat, "workshop"), base.seat, {
            buildingsLeft: { ...base.state.players[base.seat].buildingsLeft, workshop: 0 },
        });
        expect(validateMove(empty, base.seat, STACK(base.row[0]))).not.toBeNull();
        expect(getLegalMoves(empty, base.seat).some((m) => m.t === "terraformAndBuild" && "stack" in m)).toBe(false);
    });

    it("没有这一项能力的派系选不了：同一条指令直接判非法", () => {
        const base = start(PLAIN);
        const state = withStructure(base.state, base.row[0], base.seat, "guild");
        expect(validateMove(state, base.seat, STACK(base.row[0]))).toBe("bad-move");
        expect(getLegalMoves(state, base.seat).some((m) => m.t === "terraformAndBuild" && "stack" in m)).toBe(false);
    });

    it("盖出来的第二座和改造家拆出来的一样算建筑：组城时两座各算 1 座", () => {
        const base = start();
        let state = base.state;
        state = withStructure(state, base.row[0], base.seat, "guild");
        state = withStructure(state, base.row[1], base.seat, "workshop");
        state = withStructure(state, base.row[2], base.seat, "workshop");
        const after = answerAll(applyMove(state, base.seat, STACK(base.row[0])).state).state;
        expect(after.hexes[base.row[0]].second).toBeDefined();
        const stacked = after.hexes[base.row[0]];
        expect([stacked.structure?.type, stacked.second?.type]).toEqual(["guild", "workshop"]);
    });
});
