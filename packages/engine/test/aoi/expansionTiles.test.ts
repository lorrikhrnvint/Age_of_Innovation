// 过去与未来扩展 M6-3：简单的新板块（回合奖励、书本行动、能力、宫殿）
import { describe, it, expect } from "vitest";
import {
    ALL_PALACE_TILE_IDS, BOOK_ACTION_IDS, BONUS_TILE_IDS, COMPETENCY_IDS, EXPANSION_BOOK_ACTION_IDS, EXPANSION_COMPETENCY_IDS,
    EXPANSION_PALACE_TILE_IDS, PALACE_TILE_IDS, SHIP_BOOK_ACTION_IDS, SHIP_COMPETENCY_IDS,
    advanceScience, applyBookAction, applyCompetency, applyMove, applyPass, collectIncome, createGame,
    factionCityRewards, getLegalMoves, incomeOf, largestArea, palaceBonus, palacePassVp, reachRange, sailingValue,
    validateMove,
    type BookActionId, type Decision, type GameState, type Move, type SetupMode,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1；E3 是空的平原
const swamp = seatOf(base, "swamp");
const ready = (overrides: Partial<GameState["players"][number]> = {}, s: GameState = base): GameState =>
    withPlayer(turnOf(s, plains), plains, { coins: 20, tools: 10, books: { banking: 3, law: 3, engineering: 0, medicine: 0 }, ...overrides });

describe("开局：扩展的板块进随机池", () => {
    const opts = (expansion: boolean, setupMode: SetupMode) => ({ playerCount: 3, mapId: "aoi-base", setupMode, ...(expansion ? { expansion } : {}) });
    it("没开扩展：书本行动、宫殿板块都不含过去与未来扩展的（船扩那 3 个书本行动照常在池子里）", () => {
        for (let i = 0; i < 20; i++) {
            const g = createGame(opts(false, { kind: "sets" }), `m63-${i}`);
            for (const id of g.board.bookActions) expect([...BOOK_ACTION_IDS, ...SHIP_BOOK_ACTION_IDS]).toContain(id);
            for (const id of g.board.palaceTilesAvailable) expect(PALACE_TILE_IDS).toContain(id);
        }
    });
    it("开了扩展、全摆轮抽：宫殿 18~20、回合奖励「桥」「工坊」都摆出来", () => {
        const g = createGame(opts(true, { kind: "draft", order: "snake", all: true }), "m63");
        expect(g.board.draft!.palaceTile).toEqual(expect.arrayContaining([...EXPANSION_PALACE_TILE_IDS]));
        expect(g.board.draft!.bonusTile).toEqual(expect.arrayContaining(["bridgePass", "workshopPass"]));
    });
    it("开了扩展、固定组合：扩展的书本行动、宫殿板块有时能翻到；每局还是 3 个书本行动", () => {
        const books = new Set<BookActionId>();
        const palaces = new Set<number>();
        for (let i = 0; i < 40; i++) {
            const g = createGame(opts(true, { kind: "sets" }), `m63-${i}`);
            expect(g.board.bookActions).toHaveLength(3);
            g.board.bookActions.forEach((b) => books.add(b));
            g.board.palaceTilesAvailable.forEach((p) => palaces.add(p));
        }
        for (const id of EXPANSION_BOOK_ACTION_IDS) expect(books).toContain(id);
        for (const id of EXPANSION_PALACE_TILE_IDS) expect(palaces).toContain(id);
        expect(ALL_PALACE_TILE_IDS).toHaveLength(20);
    });
    it("能力板块：扩展的 5 种都做好了；开了扩展是 12 + 5 + 船扩 7 种里用 16 种（展示区 12 + 额外底版 4），剩下 8 种不用", () => {
        expect(EXPANSION_COMPETENCY_IDS).toHaveLength(5);
        const g = createGame(opts(true, { kind: "sets" }), "m63");
        expect(g.board.extraCompetencySlots).toHaveLength(4);
        expect(g.board.competenciesOut).toHaveLength(COMPETENCY_IDS.length + EXPANSION_COMPETENCY_IDS.length + SHIP_COMPETENCY_IDS.length - 16);
    });
    it("没开扩展：BONUS_TILE_IDS 还是 10 种", () => {
        expect(BONUS_TILE_IDS).toHaveLength(10);
    });
});

describe("回合奖励板块", () => {
    const passing = (tile: "bridgePass" | "workshopPass", s: GameState) => {
        const t = s.board.bonusTiles[0].id;
        return applyPass(withPlayer(s, plains, { bonusTile: tile }), plains, t);
    };
    it("桥：pass 时自己每座桥 3 分；收入 3 金币", () => {
        const s = { ...ready(), bridges: [{ owner: plains, a: "C6", b: "D6" }, { owner: plains, a: "E1", b: "F1" }, { owner: swamp, a: "C7", b: "D7" }] };
        const { state, events } = passing("bridgePass", s);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 6);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 6 }, reason: "pass" });
        const coins = (bonusTile: "bridgePass" | null) => incomeOf({ ...s.players[plains], bonusTile }).coins ?? 0;
        expect(coins("bridgePass")).toBe(coins(null) + 3);
    });
    it("工坊：pass 时自己每座工坊 1 分；收入任选学科前进 1 级", () => {
        const s = ready();
        const { state } = passing("workshopPass", s);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 2); // C6、E1
        const income = collectIncome({ ...withPlayer(s, plains, { bonusTile: "workshopPass" }), pending: [] });
        expect(income.pending.filter((d) => d.seat === plains && d.kind === "scienceLevels")).toHaveLength(1);
    });
});

describe("书本行动", () => {
    const withBooks = (s: GameState): GameState => ({ ...s, board: { ...s.board, bookActions: ["scholar1", "workshopVp", "freeWorkshop"] } });
    it("1 学者：付 1 本书；供应区没有学者时照做、拿不到", () => {
        const s = withBooks(ready());
        const move: Move = { t: "bookAction", id: "scholar1", books: { banking: 1 } };
        expect(validateMove(s, plains, move)).toBeNull();
        const { state } = applyMove(s, plains, move);
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars + 1);
        expect(state.players[plains].books.banking).toBe(2);
        const none = withPlayer(s, plains, { scholarsInSupply: 0 });
        expect(applyMove(none, plains, move).state.players[plains].scholars).toBe(none.players[plains].scholars);
    });
    it("每座工坊 1 分：付 2 本书", () => {
        const s = withBooks(ready());
        const { state } = applyBookAction(s, plains, "workshopVp", { banking: 1, law: 1 });
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 2);
        expect(validateMove(s, plains, { t: "bookAction", id: "workshopVp", books: { banking: 1 } })).toBe("bad-move"); // 书不够数
    });
    it("免费工坊：排一个放工坊的决策；任意空的家园地形格，不用够得着、不能改造；可以不放", () => {
        const s = withBooks(ready());
        let state = applyMove(s, plains, { t: "bookAction", id: "freeWorkshop", books: { law: 2 } }).state;
        const d = state.pending[0];
        expect(d).toMatchObject({ seat: plains, kind: "placeBuilding", structure: "workshop" });
        const at = (hex: string): Move => ({ t: "decide", id: d.id, choice: { kind: "placeBuilding", hex } });
        expect(validateMove(state, plains, at("D5"))).toBe("not-home-terrain");
        expect(validateMove(state, plains, at("C6"))).toBe("hex-occupied");
        expect(validateMove(state, plains, { t: "decide", id: d.id, choice: { kind: "placeBuilding", skip: true } })).toBeNull();
        state = applyMove(state, plains, at("E3")).state;
        expect(state.hexes.E3.structure).toMatchObject({ owner: plains, type: "workshop", neutral: false });
        expect(state.players[plains].buildingsLeft.workshop).toBe(s.players[plains].buildingsLeft.workshop - 1);
        expect(state.players[plains].coins).toBe(s.players[plains].coins); // 不花钱
        expect(state.turn!.builtHexes).toContain("E3"); // 算建造：结束回合时邻居吸能
    });
    it("免费工坊放在自己的时间旅行板块上（已经是家园地形）：板块拿走、学者回到手上", () => {
        let s = withBooks(ready());
        s = withPlayer({ ...s, hexes: { ...s.hexes, E3: { ...s.hexes.E3, chrono: plains } } }, plains, { scholarsInSupply: s.players[plains].scholarsInSupply - 1 });
        s = applyMove(s, plains, { t: "bookAction", id: "freeWorkshop", books: { law: 2 } }).state;
        const { state, events } = applyMove(s, plains, { t: "decide", id: s.pending[0].id, choice: { kind: "placeBuilding", hex: "E3" } });
        expect(state.hexes.E3.chrono).toBeUndefined();
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars + 1);
        expect(events).toContainEqual({ type: "chronoResolved", seat: plains, hex: "E3" });
    });
});

describe("能力板块", () => {
    it("建城：每组成一座城市 4 分、1 本任选颜色的书（排一个选颜色的决策）", () => {
        const s = withPlayer(ready(), plains, { competencies: ["cityVpBook"] });
        const { state, events } = factionCityRewards(s, plains, -1, "city-test");
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 4);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 4, books: { gray: 1 } }, reason: "competencyCity" });
        expect(state.pending.some((d) => d.kind === "bookColor" && d.seat === plains && d.count === 1)).toBe(true);
    });
    it("同一步里组城、拿能力板块：先拿建城板块，还没选城市板块的这座城市也给 4 分、1 本书；先选城市板块的不给", () => {
        const s = ready({ competencies: [] });
        const board = { ...s.board, competencyGrid: { ...s.board.competencyGrid, banking: ["cityVpBook" as const, ...s.board.competencyGrid.banking.slice(1)] }, competenciesLeft: { ...s.board.competenciesLeft, cityVpBook: 4 } };
        const both: GameState = {
            ...s, board, phase: "actions",
            pending: [
                { id: "city-0", seat: plains, kind: "cityTile", cityId: 0, options: ["tools", "coins"] } as Decision,
                { id: "c", seat: plains, kind: "competency", options: ["cityVpBook"] } as Decision,
            ],
        };
        const first = applyMove(both, plains, { t: "decide", id: "c", choice: { kind: "competency", tile: "cityVpBook" } });
        expect(first.events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 4, books: { gray: 1 } }, reason: "competencyCity" });
        expect(first.state.pending.some((d) => d.kind === "bookColor" && d.id === "city-0-cityVpBook-books")).toBe(true);
        expect(first.state.pending.some((d) => d.kind === "cityTile")).toBe(true); // 城市板块照样还要选
        const later = applyMove(applyMove(both, plains, { t: "decide", id: "city-0", choice: { kind: "cityTile", tile: "tools" } }).state, plains,
            { t: "decide", id: "c", choice: { kind: "competency", tile: "cityVpBook" } });
        expect(later.events.some((e) => e.type === "resources" && e.reason === "competencyCity")).toBe(false);
    });
    it("没有这块板块、派系也没有组城能力：什么都不给", () => {
        const s = ready({ competencies: [] });
        expect(factionCityRewards(s, plains, -1, "city-test")).toEqual({ state: s, events: [] });
    });
    it("航运：拿到时 1 工具；航行范围一直 +1，不动航行轨；终局区域也按 +1 算", () => {
        const s = ready({ competencies: [] });
        const board = { ...s.board, competencyGrid: { ...s.board.competencyGrid, banking: ["sailingTool" as const, ...s.board.competencyGrid.banking.slice(1)] }, competenciesLeft: { ...s.board.competenciesLeft, sailingTool: 4 } };
        const withTile: GameState = { ...s, board, pending: [{ id: "c", seat: plains, kind: "competency", options: ["sailingTool"] } as Decision] };
        const p = applyCompetency(withTile, plains, "sailingTool").state.players[plains];
        expect(p.tools).toBe(s.players[plains].tools + 1);
        expect(p.sailing).toBe(s.players[plains].sailing);
        expect(sailingValue(p)).toBe(p.sailing + 1);
        expect(reachRange(p)).toBe(reachRange(s.players[plains]) + 1);
        expect(reachRange({ ...p, bonusTile: "riverWorkshop" })).toBe(p.sailing + 2);
        const after = withPlayer(s, plains, { competencies: ["sailingTool"] });
        expect(largestArea(after, plains)).toBeGreaterThanOrEqual(largestArea(s, plains));
    });
    it("行会收入：特殊行动，自己每座行会 1 分、1 金币；每轮一次", () => {
        let s = withPlayer(ready(), plains, { competencies: ["actionGuildVpCoins"] });
        s = withStructure(withStructure(s, "C6", plains, "guild"), "E1", plains, "guild");
        const move: Move = { t: "specialAction", source: "competency:actionGuildVpCoins" };
        expect(getLegalMoves(s, plains)).toContainEqual(move);
        const { state } = applyMove(s, plains, move);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 2);
        expect(state.players[plains].coins).toBe(s.players[plains].coins + 2);
        expect(validateMove(turnOf(state, plains), plains, move)).toBe("action-taken");
    });
});

describe("宫殿板块 18~20", () => {
    const built = (tile: number, s: GameState = ready()) =>
        withPlayer(s, plains, { palaceTile: tile, buildingsLeft: { ...s.players[plains].buildingsLeft, palace: 0 } });
    it("18：收入 4 能量、1 学者；宫殿建好以后每前进 1 级学科得 1 分", () => {
        const s = built(18);
        expect(incomeOf(s.players[plains])).toMatchObject({ scholars: 1 });
        const { state, events } = advanceScience(s, plains, "law", 2);
        expect(state.players[plains].vp).toBe(s.players[plains].vp + 2);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 2 }, reason: "palaceLevels" });
        // 宫殿还没建：不得分
        const notYet = withPlayer(ready(), plains, { palaceTile: 18 });
        expect(advanceScience(notYet, plains, "law", 2).state.players[plains].vp).toBe(notYet.players[plains].vp);
    });
    it("19：收入 2 能量、1 本任选颜色的书；pass 时每个城市板块 3 分", () => {
        const s = built(19, ready({ cityTiles: ["coins", "power"] }));
        expect(incomeOf(s.players[plains]).books).toEqual({ gray: 1 });
        expect(palacePassVp(s, plains)).toBe(6);
    });
    it("20：收入 4 能量、4 金币；建宫殿时 1 学者，再任选学科前进 4 次（每次 1 级）", () => {
        const s = built(20);
        const { state } = palaceBonus({ ...s, pending: [] }, plains);
        expect(state.players[plains].scholars).toBe(s.players[plains].scholars + 1);
        const levels = state.pending.filter((d) => d.kind === "scienceLevels" && d.seat === plains);
        expect(levels).toHaveLength(4);
        expect(levels.every((d) => d.kind === "scienceLevels" && d.levels === 1)).toBe(true);
        const without = incomeOf({ ...s.players[plains], buildingsLeft: { ...s.players[plains].buildingsLeft, palace: 1 } });
        expect((incomeOf(s.players[plains]).coins ?? 0) - (without.coins ?? 0)).toBe(4);
    });
});
