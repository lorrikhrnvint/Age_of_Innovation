import { describe, it, expect } from "vitest";
import {
    applyDevelopInnovation, applyMove, buildingShapes, innovationBonus, innovationCount, innovationPoints,
    type Bridge, type GameState, type HexId, type InnovationId, type InnovationSpace,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withDiy, withPlayer, withStructure } from "./fixtures.ts";

// 平原玩家的工坊在 C6 和 E1。A1、A5、A12、C10 是互不相邻的空格，离谁都远
const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");
const game: GameState = withPlayer(turnOf(base, plains), plains, { tools: 10, coins: 20 });
/** 同一局，开了 DIY 平衡（11 块创新板块数值不一样） */
const diy = withDiy(game);

/** 在几格上都放平原玩家的建筑 */
function withBuildings(state: GameState, hexes: HexId[], type: "workshop" | "guild" | "school" = "workshop"): GameState {
    return hexes.reduce((s, hex) => withStructure(s, hex, plains, type), state);
}

/** 拿到 tile 时的效果（不用付钱） */
const bonus = (state: GameState, tile: InnovationId) => innovationBonus(state, plains, tile);
/** 拿到 tile 时得了几分 */
const vpFrom = (state: GameState, tile: InnovationId) => bonus(state, tile).state.players[plains].vp - state.players[plains].vp;

describe("数一数", () => {
    it("工坊、学校：中立的也算", () => {
        const s = withStructure(game, "A1", plains, "school");
        const neutral: GameState = {
            ...s,
            hexes: { ...s.hexes, A5: { ...s.hexes.A5, structure: { owner: plains, type: "school", neutral: true, annex: false, city: null } } },
        };
        expect(innovationCount(neutral, plains, "workshop")).toBe(2);
        expect(innovationCount(neutral, plains, "school")).toBe(2);
    });
    it("最高的两门学科加起来几级", () => {
        const s = withPlayer(game, plains, { science: { banking: 5, law: 3, engineering: 7, medicine: 0 } });
        expect(innovationCount(s, plains, "topTwoLevels")).toBe(12);
    });
    it("桥：自己的、一头连着自己建筑的才算", () => {
        const bridges: Bridge[] = [
            { owner: plains, a: "C6", b: "A5" },    // 算
            { owner: plains, a: "A12", b: "E1" },   // 算（另一头连着）
            { owner: plains, a: "A1", b: "A3" },    // 两头都没有建筑
            { owner: swamp, a: "C7", b: "C6" },     // 别人的桥
        ];
        expect(innovationCount({ ...game, bridges }, plains, "bridge")).toBe(2);
    });
    it("建筑分几组：相邻的、有桥连着的算一组", () => {
        expect(innovationCount(game, plains, "group")).toBe(2); // C6、E1
        const four = withBuildings(game, ["A1", "A5"]);
        expect(innovationCount(four, plains, "group")).toBe(4);
        const linked = { ...four, bridges: [{ owner: plains, a: "C6", b: "A5" }] };
        expect(innovationCount(linked, plains, "group")).toBe(3);
        expect(innovationCount(withBuildings(game, ["D5"]), plains, "group")).toBe(2); // D5 挨着 C6
    });
    it("一共几座建筑", () => {
        expect(innovationCount(withBuildings(game, ["A1", "A5", "A12"]), plains, "building")).toBe(5);
    });
    it("城市板块", () => {
        expect(innovationCount(withPlayer(game, plains, { cityTiles: ["coins", "tools"] }), plains, "cityTile")).toBe(2);
    });
    it("建筑有几种形状：中立塔楼也是一种", () => {
        expect(buildingShapes(game, plains)).toBe(1);
        const s = withStructure(withStructure(game, "A1", plains, "guild"), "A5", plains, "school");
        const tower: GameState = {
            ...s,
            hexes: { ...s.hexes, A12: { ...s.hexes.A12, structure: { owner: plains, type: "tower", neutral: true, annex: false, city: null } } },
        };
        expect(buildingShapes(tower, plains)).toBe(4);
    });
});

describe("按地图上的东西得分", () => {
    it("分档：够哪一档拿哪一档，一档都不够 0 分", () => {
        const tiers = { count: "building" as const, tiers: [[11, 18], [9, 12], [7, 8]] as [number, number][] };
        const hexes: HexId[] = ["A1", "A3", "A5", "A12", "B13", "C1", "C3", "C10", "D8"];
        expect(innovationPoints(withBuildings(game, hexes.slice(0, 4)), plains, tiers)).toBe(0);  // 6 座
        expect(innovationPoints(withBuildings(game, hexes.slice(0, 5)), plains, tiers)).toBe(8);  // 7 座
        expect(innovationPoints(withBuildings(game, hexes.slice(0, 8)), plains, tiers)).toBe(12); // 10 座
        expect(innovationPoints(withBuildings(game, hexes), plains, tiers)).toBe(18);             // 11 座
    });
    it("高等学院：每座学校 6 分（DIY 版）", () => {
        expect(vpFrom(withBuildings(diy, ["C6", "E1"], "school"), "colleges")).toBe(12);
    });
    it("高等学院（基础版「学院」）：每座学校 5 分", () => {
        expect(vpFrom(withBuildings(game, ["C6", "E1"], "school"), "colleges")).toBe(10);
    });
    it("只开 DIY@pyc（没开 DIY 平衡）：学院也按 6 分", () => {
        const pyc: GameState = { ...game, options: { ...game.options, diyFactions: { omar: "pyc" } } };
        expect(vpFrom(withBuildings(pyc, ["C6", "E1"], "school"), "colleges")).toBe(12);
    });
    it("排水系统：每座工坊 2 分", () => {
        expect(vpFrom(game, "sewerage")).toBe(4);
    });
    it("城市联盟（DIY）：每个城市板块 6 分", () => {
        expect(vpFrom(withPlayer(diy, plains, { cityTiles: ["coins", "tools"] }), "leagueOfCities")).toBe(12);
    });
    it("图书馆：最高的两门学科加起来几级就几分", () => {
        expect(vpFrom(withPlayer(game, plains, { science: { banking: 5, law: 3, engineering: 7, medicine: 0 } }), "libraries")).toBe(12);
    });
    it("炼钢厂（DIY）：每座桥 6 分", () => {
        const bridges = (n: number): Bridge[] => [
            { owner: plains, a: "C6", b: "A5" }, { owner: plains, a: "E1", b: "A1" }, { owner: plains, a: "C6", b: "A12" },
        ].slice(0, n);
        expect([0, 1, 2, 3].map((n) => vpFrom({ ...diy, bridges: bridges(n) }, "steel"))).toEqual([0, 6, 12, 18]);
    });
    it("通讯（DIY）：每组 3 分", () => {
        const more: HexId[] = ["A1", "A5", "A12", "C10"];
        expect([0, 2, 3, 4].map((n) => vpFrom(withBuildings(diy, more.slice(0, n)), "communications"))).toEqual([6, 12, 15, 18]);
    });
    it("人口普查（DIY）：9~10 / 11~12 / 13+ 座 12 / 18 / 24 分", () => {
        const more: HexId[] = ["A1", "A3", "A5", "A12", "B13", "C1", "C3", "C10", "D8", "G1", "I13"];
        // 本来就有 2 座，再放 6 / 7 / 9 / 11 座：一共 8 / 9 / 11 / 13 座
        expect([6, 7, 9, 11].map((n) => vpFrom(withBuildings(diy, more.slice(0, n)), "census"))).toEqual([0, 12, 18, 24]);
    });
    it("基础版：城市联盟每个城市板块 5 分，炼钢厂桥 1 / 2 / 3 座 8 / 12 / 18 分", () => {
        expect(vpFrom(withPlayer(game, plains, { cityTiles: ["coins", "tools"] }), "leagueOfCities")).toBe(10);
        const bridges = (n: number): Bridge[] => [
            { owner: plains, a: "C6", b: "A5" }, { owner: plains, a: "E1", b: "A1" }, { owner: plains, a: "C6", b: "A12" },
        ].slice(0, n);
        expect([0, 1, 2, 3].map((n) => vpFrom({ ...game, bridges: bridges(n) }, "steel"))).toEqual([0, 8, 12, 18]);
    });
    it("基础版：通讯 4 / 5 / 6 组 8 / 12 / 18 分", () => {
        const more: HexId[] = ["A1", "A5", "A12", "C10"];
        // 本来 2 组，再放 1 / 2 / 3 / 4 座互不相邻的：3 / 4 / 5 / 6 组
        expect([1, 2, 3, 4].map((n) => vpFrom(withBuildings(game, more.slice(0, n)), "communications"))).toEqual([0, 8, 12, 18]);
    });
    it("基础版：人口普查 7~8 / 9~10 / 11+ 座 8 / 12 / 18 分", () => {
        const more: HexId[] = ["A1", "A3", "A5", "A12", "B13", "C1", "C3", "C10", "D8"];
        // 本来就有 2 座，再放 4 / 5 / 7 / 9 座：一共 6 / 7 / 9 / 11 座
        expect([4, 5, 7, 9].map((n) => vpFrom(withBuildings(game, more.slice(0, n)), "census"))).toEqual([0, 8, 12, 18]);
    });
    it("事件：resources，原因 innovationBonus", () => {
        expect(bonus(game, "sewerage").events).toEqual([
            { type: "resources", seat: plains, delta: { vp: 4 }, reason: "innovationBonus" },
        ]);
    });
});

describe("别的立刻生效的效果", () => {
    it("纪念碑：7 分，放一座中立纪念碑", () => {
        const { state } = bonus(game, "monument");
        expect(state.players[plains].vp - game.players[plains].vp).toBe(7);
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "neutralBuilding", structure: "monument" });
    });
    it("工坊、公会、大学：放一座同样的中立建筑", () => {
        for (const tile of ["workshop", "guild", "university"] as const) {
            expect(bonus(game, tile).state.pending).toEqual([
                { id: `innovation-${game.version}-neutral`, seat: plains, kind: "neutralBuilding", structure: tile },
            ]);
        }
    });
    it("工坊 1 工具，公会 3 金币（DIY）；基础版不给", () => {
        const p = game.players[plains];
        expect(bonus(diy, "workshop").state.players[plains].tools - p.tools).toBe(1);
        expect(bonus(diy, "guild").state.players[plains].coins - p.coins).toBe(3);
        expect(bonus(game, "workshop").state.players[plains].tools).toBe(p.tools);
        expect(bonus(game, "guild").state.players[plains].coins).toBe(p.coins);
        expect(bonus(diy, "guild").events).toEqual([
            { type: "resources", seat: plains, delta: { coins: 3 }, reason: "innovationBonus" },
        ]);
    });
    it("学校：先放中立学校，再拿一块能力板块", () => {
        expect(bonus(game, "school").state.pending.map((d) => d.kind)).toEqual(["neutralBuilding", "competency"]);
    });
    it("宫殿：碗 III 加能量指示物（不是获得能量，DIY 3 个、基础版 2 个），放一座中立宫殿", () => {
        const s = withPlayer(game, plains, { power: [5, 7, 0] });
        expect(bonus(withDiy(s), "palace").state.players[plains].power).toEqual([5, 7, 3]);
        const { state } = bonus(s, "palace");
        expect(state.players[plains].power).toEqual([5, 7, 2]);
        expect(state.pending[0]).toMatchObject({ kind: "neutralBuilding", structure: "palace" });
    });
    it("建筑学：10 分；有几种形状的建筑，就任选学科前进几次", () => {
        const s = withStructure(game, "A1", plains, "guild");
        const { state } = bonus(s, "architecture");
        expect(state.players[plains].vp - s.players[plains].vp).toBe(10);
        expect(state.pending).toEqual([0, 1].map((i) => (
            { id: `innovation-${s.version}-level-${i}`, seat: plains, kind: "scienceLevels", levels: 1 }
        )));
    });
    it("机械神（DIY）：每门学科前进 2 级，不用选什么", () => {
        const { state, events } = bonus(diy, "deusExMachina");
        const before = game.players[plains].science;
        expect(state.players[plains].science).toEqual({
            banking: before.banking + 2, law: before.law + 2, engineering: before.engineering + 2, medicine: before.medicine + 2,
        });
        expect(events.filter((e) => e.type === "science")).toHaveLength(4);
        expect(state.pending).toEqual(game.pending);
    });
    it("基础版扭转乾坤：每门学科前进 1 级，再选 1 本书的颜色", () => {
        const { state } = bonus(game, "deusExMachina");
        const before = game.players[plains].science;
        expect(state.players[plains].science).toEqual({
            banking: before.banking + 1, law: before.law + 1, engineering: before.engineering + 1, medicine: before.medicine + 1,
        });
        expect(state.pending[0]).toMatchObject({ seat: plains, kind: "bookColor", count: 1 });
    });
    it("蒸汽动力：1 学者，航行轨、改造轨各前进 1 格并拿奖励", () => {
        const { state, events } = bonus(game, "steamPower");
        const p = state.players[plains];
        expect(p.scholars).toBe(game.players[plains].scholars + 1);
        expect(p.sailing).toBe(1);
        expect(p.terraforming).toBe(1);
        expect(p.vp - game.players[plains].vp).toBe(2);                     // 航行轨第 1 格 2 分
        expect(state.pending[0]).toMatchObject({ kind: "bookColor", count: 2 }); // 改造轨第 1 格 2 本书
        expect(events).toContainEqual({ type: "track", seat: plains, track: "terraforming", from: 0, to: 1 });
    });
    it("要选的东西插在队列最前面，原来排着的往后挪", () => {
        const queued: GameState = { ...game, pending: [{ id: "later", seat: plains, kind: "bookColor", count: 1 }] };
        expect(bonus(queued, "monument").state.pending.map((d) => d.id)).toEqual([`innovation-${game.version}-neutral`, "later"]);
    });
});

describe("从研发开始走一遍", () => {
    const space = (tile: InnovationId): InnovationSpace => ({ tile, books: { banking: 2, gray: 3 }, takenBy: null });
    const rich = withPlayer(game, plains, { books: { banking: 5, law: 0, engineering: 0, medicine: 0 } });
    const develop = (tile: InnovationId) => ({ t: "developInnovation", tile, books: { banking: 5 } }) as const;
    const withSpace = (tile: InnovationId): GameState => ({ ...rich, board: { ...rich.board, innovationDisplay: [space(tile)] } });

    it("applyDevelopInnovation 会接着拿效果", () => {
        const { state } = applyDevelopInnovation(withSpace("sewerage"), plains, "sewerage", { banking: 5 });
        expect(state.players[plains].vp - rich.players[plains].vp).toBe(4);
    });
    it("纪念碑放在 C6 旁边：纪念碑 4 + 宫殿 3，两座就组成城市", () => {
        const s = withStructure(withSpace("monument"), "C6", plains, "palace");
        const developed = applyMove(s, plains, develop("monument")).state;
        const id = developed.pending[0].id;
        const { state, events } = applyMove(developed, plains, { t: "decide", id, choice: { kind: "neutralBuilding", hex: "D5" } });
        expect(state.hexes.D5.structure).toMatchObject({ owner: plains, type: "monument", neutral: true });
        expect(events).toContainEqual(expect.objectContaining({ type: "cityFounded", seat: plains }));
        expect(state.pending[0]).toMatchObject({ kind: "cityTile" });
    });
    it("放中立行会算建了一座行会：回合计分板块\"建行会 3 分\"", () => {
        const roundScores = [...rich.board.roundScores];
        roundScores[rich.round - 1] = "guildLaw";
        const s = { ...withSpace("guild"), board: { ...withSpace("guild").board, roundScores } };
        const developed = applyMove(s, plains, develop("guild")).state;
        const before = developed.players[plains].vp;
        const id = developed.pending[0].id;
        const { state } = applyMove(developed, plains, { t: "decide", id, choice: { kind: "neutralBuilding", hex: "D5" } });
        expect(state.players[plains].vp - before).toBe(3);
    });
});