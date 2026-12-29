// 游侠（DIY）：每获得一块城市奖励片，当场可以免费在任意一个空的原生地放 1 座工坊。
// 顺序自由只在这一刻：当场放＝先放工坊再结算片的资源；挑「先结算片的资源」就把放工坊排到片的效果后面。
// 没有「留着下次再放」：这次不放就没了。
// 开局也拿 1 块城市奖励片（那片同样触发）。开局少放 1 座工坊、所有人放完以后才放（lateWorkshop）。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionDef, getLegalMoves, isInReach, validateMove,
    type Decision, type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { answerAll, placeAll, scene, seatOf, setsGame, turnOf } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const RANGER: FactionRecord = {
    ...blank("游侠"),
    startScience: { medicine: 2 },
    // 少放 1 座工坊，所有人放完以后再放
    setup: "lateWorkshop",
    abilities: [{ item: "cityTileWorkshop", params: params("cityTileWorkshop", { startTile: true }) }],
};

const register = (): FactionId => registerRecord(RANGER);

/** 一格空着的、够不着的陆地，改成 seat 的家园地形 */
function farHome(state: GameState, seat: Seat): { state: GameState; hex: HexId } {
    const home = state.players[seat].homeTerrain;
    const hex = Object.keys(state.hexes).find((h) => state.hexes[h].structure === null && state.hexes[h].terrain !== home && !isInReach(state, seat, h))!;
    return { state: { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: home } } }, hex };
}

const workshops = (state: GameState, seat: Seat): number =>
    Object.values(state.hexes).filter((h) => h.structure !== null && h.structure.owner === seat && h.structure.type === "workshop").length;

/** 现在等着的游侠技能决定（拿片那一刻排出来的） */
const skillDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d): d is Extract<Decision, { kind: "faction" }> => d.kind === "faction" && d.key === "cityTileWorkshop" && d.seat === seat);

describe("游侠：开局 2 医学、少放 1 座工坊、开局拿 1 块城市奖励片", () => {
    it("开局只放 1 座工坊，所有人放完以后再放；开局排一次选城市奖励片", () => {
        const id = register();
        expect(factionDef(id).startScience).toEqual({ medicine: 2 });
        const { state, placed } = placeAll(setsGame([id, "goblins"]));
        const seat = seatOf(state, id);
        expect(placed.filter((p) => p.seat === seat)).toHaveLength(1);
        expect(state.phase).not.toBe("setup");
        const tile = state.pending.find((d) => d.kind === "cityTile" && d.seat === seat) as Extract<Decision, { kind: "cityTile" }>;
        expect(tile.cityId).toBe(-1);
        expect(tile.options.length).toBeGreaterThan(0);
    });

    it("挑了开局的城市奖励片：当场就能放，够不着的空家园地形也行，从规划板上拿、不花钱", () => {
        const id = register();
        const made = placeAll(setsGame([id, "goblins"]));
        const seat = seatOf(made.state, id);
        const tile = made.state.pending.find((d) => d.kind === "cityTile" && d.seat === seat) as Extract<Decision, { kind: "cityTile" }>;
        const took = applyMove(made.state, seat, { t: "decide", id: tile.id, choice: { kind: "cityTile", tile: tile.options[0] } }).state;
        // 拿片那一刻就排这一次（队首）
        const [decision] = skillDecisions(took, seat);
        expect(took.pending[0].id).toBe(decision.id);
        expect(decision.data).toEqual({ late: false });
        const before = took.players[seat];
        const { state, hex } = farHome(took, seat);
        const move = { t: "decide" as const, id: decision.id, choice: { kind: "faction" as const, value: { hex } } };
        expect(validateMove(state, seat, move)).toBeNull();
        const placed = applyMove(state, seat, move).state;
        expect(placed.hexes[hex].structure).toMatchObject({ owner: seat, type: "workshop", neutral: false });
        expect(placed.players[seat]).toMatchObject({ coins: before.coins, tools: before.tools, buildingsLeft: { workshop: before.buildingsLeft.workshop - 1 } });
    });
});

describe("游侠：拿片这一刻，先放工坊还是先结算片的资源", () => {
    /** 宫殿 + 学校 + 行会 + 新建工坊：4 座 8 点组成城市，选板块的决策排出来 */
    const found = (id: FactionId) => scene(id, ["palace", "school", "guild"], (_s, row) => ({ t: "terraformAndBuild", hex: row[3], spades: 0, build: true }));
    const pickTile = (state: GameState, seat: Seat, tile: string) => {
        const d = state.pending.find((x) => x.kind === "cityTile" && x.seat === seat) as Extract<Decision, { kind: "cityTile" }>;
        return applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "cityTile", tile: tile as never } }).state;
    };

    it("挑“先结算片的资源”：放工坊排到铲子后面，铲子回应完再放", () => {
        const id = register();
        const { after, seat } = found(id);
        const took = pickTile(after.state, seat, "spades");
        // 拿片那一刻：技能排在铲子前面
        const [decision] = skillDecisions(took, seat);
        expect(took.pending[0].id).toBe(decision.id);
        // 选“先结算片的资源”
        const later = applyMove(took, seat, { t: "decide", id: decision.id, choice: { kind: "faction", value: { later: true } } }).state;
        expect(later.pending[0].kind).toBe("spades");
        const tail = later.pending[later.pending.length - 1];
        expect(tail.kind === "faction" && tail.key === "cityTileWorkshop").toBe(true);
        expect(tail.kind === "faction" ? (tail.data as { late?: boolean }).late : undefined).toBe(true);
        // 铲子回应完，就轮到放工坊
        const afterSpades = applyMove(later, seat, { t: "decide", id: later.pending[0].id, choice: { kind: "spades", skip: true } }).state;
        const deferred = afterSpades.pending[0];
        expect(deferred.kind === "faction" && deferred.key === "cityTileWorkshop").toBe(true);
        const { state, hex } = farHome(afterSpades, seat);
        const before = workshops(state, seat);
        const placed = applyMove(state, seat, { t: "decide", id: deferred.id, choice: { kind: "faction", value: { hex } } }).state;
        expect(workshops(placed, seat)).toBe(before + 1);
    });

    it("只在拿片的这一刻能放：回合里没有补放的按钮，这次不放就没了", () => {
        const id = register();
        const { after, seat } = found(id);
        const took = pickTile(after.state, seat, "tools");
        const [decision] = skillDecisions(took, seat);
        const skipped = applyMove(took, seat, { t: "decide", id: decision.id, choice: { kind: "faction", value: { skip: true } } }).state;
        expect(skillDecisions(skipped, seat)).toEqual([]);
        // 轮到自己的回合，行动菜单上没有这一项，也没有能补放的走法
        const turn = turnOf(answerAll(skipped).state, seat);
        expect(factionActions(turn, seat).map((a) => a.action)).not.toContain("cityTileWorkshopPlace");
        expect(getLegalMoves(turn, seat).some((m) => m.t === "factionAction")).toBe(false);
    });
});
