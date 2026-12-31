// 自制的「拆城与重建」扩展（编号 27~35，CONTRACT_VERSION 82 起，options.rebuild 打开才进局）。
// 9 块：27 前哨、28 水路运输、29 科学交流、30 灯塔（新版 3 把铲子）、31 迁都、
// 32 经贸合作、33 三线建设、34 城市建设、35 时间旅行。
// 前 5 块和船扩老版同一套机制（见 shipInnovations.test.ts 里的旧断言），这里测的是新版灯塔和新增的 4 块。
import { describe, it, expect } from "vitest";
import {
    CITY_TILES, INNOVATIONS, INNOVATION_IDS, REBUILD_INNOVATION_IDS,
    applyCityTileCopy, applyMove, applySpecialAction, applyTravelMark, createGame,
    innovationBonus, innovationDef, neighbors, geometryOf, rebuildEnabled, resolveTravelMarks,
    travelMarkOptions, validateCityTileCopy, validateTravelMark,
    type GameState, type HexId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const geo = geometryOf(base);

/** 清掉版图上的建筑和标记、清空决策队列，轮到平原那位 */
function blank(s: GameState = base): GameState {
    const hexes = Object.fromEntries(Object.entries(s.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [], chrono: undefined, travel: undefined }]));
    return turnOf({ ...s, hexes, pending: [] }, plains);
}

/** 邻居不足 6 格的格子（版图最外圈 = 岸） */
const edgeHexes: HexId[] = Object.keys(base.hexes).filter((h) => neighbors(geo, h).length < 6);
/** 邻居够 6 格的格子（版图内部 = 内陆） */
const innerHexes: HexId[] = Object.keys(base.hexes).filter((h) => neighbors(geo, h).length === 6);

const bonusVp = (s: GameState, id: (typeof REBUILD_INNOVATION_IDS)[number]): number =>
    innovationBonus(s, plains, id).state.players[plains].vp - s.players[plains].vp;

describe("9 块板块的数据与开关", () => {
    it("编号 27~35 连号，都在 INNOVATIONS 里，且不在基础 18 块里", () => {
        expect([...REBUILD_INNOVATION_IDS]).toEqual([
            "outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation",
            "tradeCooperation", "threeLine", "cityBuild", "timeTravel",
        ]);
        for (const id of REBUILD_INNOVATION_IDS) {
            expect(INNOVATIONS[id].id).toBe(id);
            expect(innovationDef(id, { diyBalance: true }).id).toBe(id);
            expect((INNOVATION_IDS as readonly string[])).not.toContain(id);
        }
    });

    it("不写 rebuild 时这 9 块洗不进展示区，写了才进；rebuildEnabled 只看这一项", () => {
        expect(rebuildEnabled({})).toBe(false);
        expect(rebuildEnabled({ rebuild: false })).toBe(false);
        expect(rebuildEnabled({ rebuild: true })).toBe(true);
        const off = createGame({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" } }, "rebuild-off");
        expect(off.board.innovationDisplay.some((x) => (REBUILD_INNOVATION_IDS as readonly string[]).includes(x.tile))).toBe(false);
        let seen = false;
        for (let k = 0; k < 12 && !seen; k++) {
            const on = createGame({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" }, rebuild: true }, `rebuild-on-${k}`);
            seen = on.board.innovationDisplay.some((x) => (REBUILD_INNOVATION_IDS as readonly string[]).includes(x.tile));
        }
        expect(seen).toBe(true);
    });
});

describe("32 经贸合作：宫殿、大学每座 6 分，行会每座 3 分", () => {
    it("按版图上自己的建筑算分（中立的宫殿也算，一格里两座都算）", () => {
        const empty = blank();
        expect(bonusVp(empty, "tradeCooperation")).toBe(0);
        let s = withStructure(empty, "C6", plains, "palace");
        s = withStructure(s, "C7", plains, "university");
        s = withStructure(s, "B6", plains, "guild");
        expect(bonusVp(s, "tradeCooperation")).toBe(15);
        // 工坊、学校、塔楼不算
        const t = withStructure(empty, "C6", plains, "workshop");
        expect(bonusVp(t, "tradeCooperation")).toBe(0);
    });
});

describe("33 三线建设：内陆（不沿海）建筑 4 个 12 分、5 个 18 分、6 个及以上 24 分", () => {
    const inland = (n: number): GameState => {
        let s = blank();
        for (let i = 0; i < n; i++) s = withStructure(s, innerHexes[i]!, plains, "workshop");
        return s;
    };

    it("按档次给分，不足 4 个不得分", () => {
        expect(bonusVp(inland(3), "threeLine")).toBe(0);
        expect(bonusVp(inland(4), "threeLine")).toBe(12);
        expect(bonusVp(inland(5), "threeLine")).toBe(18);
        expect(bonusVp(inland(6), "threeLine")).toBe(24);
        expect(bonusVp(inland(8), "threeLine")).toBe(24);
    });

    it("建在岸上（版图最外圈）的不算", () => {
        let s = blank();
        for (let i = 0; i < 4; i++) s = withStructure(s, edgeHexes[i]!, plains, "workshop");
        expect(bonusVp(s, "threeLine")).toBe(0);
    });
});

describe("34 城市建设：1 个侧楼 + 免费建 2 座桥（用自己的桥）+ 领一张自己城市板块的分数和资源", () => {
    it("拿到时侧楼 +1，排 2 座自己的桥（非白桥）和一个挑城市板块的决策；v90 老存档仍兼容白桥", () => {
        const s = withPlayer(blank(), plains, { cityTiles: ["tools"] });
        const bonus = innovationBonus(s, plains, "cityBuild");
        expect(bonus.state.players[plains].annexes - s.players[plains].annexes).toBe(1);
        const bridges = bonus.state.pending.filter((d) => d.kind === "bridge");
        expect(bridges).toHaveLength(2);
        for (const b of bridges) {
            expect(b.seat).toBe(plains);
            expect(b.neutral).toBeUndefined();
        }
        const copy = bonus.state.pending.find((d) => d.kind === "cityTileCopy");
        expect(copy).toMatchObject({ seat: plains, kind: "cityTileCopy", options: ["tools"] });

        // 90 版及更早老存档回放仍保持白桥
        const legacy = innovationBonus({ ...s, contractVersion: 90 }, plains, "cityBuild");
        const legacyBridges = legacy.state.pending.filter((d) => d.kind === "bridge");
        expect(legacyBridges).toHaveLength(2);
        for (const b of legacyBridges) expect(b).toMatchObject({ seat: plains, neutral: true });
    });

    it("一张城市板块都没有时不排这个决策（免得卡住）", () => {
        const bonus = innovationBonus(blank(), plains, "cityBuild");
        expect(bonus.state.pending.some((d) => d.kind === "cityTileCopy")).toBe(false);
    });

    it("领城市板块只给它的分数和资源，不给钥匙、不触发建城", () => {
        const s = withPlayer(blank(), plains, { cityTiles: ["tools"] });
        const withDecision = innovationBonus(s, plains, "cityBuild").state;
        const copy = withDecision.pending.find((d) => d.kind === "cityTileCopy")!;
        if (copy.kind !== "cityTileCopy") throw new Error("没有领城市板块的决策");
        expect(validateCityTileCopy({ ...withDecision, pending: [copy] }, plains, "tools")).toBeNull();
        expect(validateCityTileCopy({ ...withDecision, pending: [copy] }, plains, "coins")).toBe("invalid-choice");
        const before = withDecision.players[plains];
        const after = applyCityTileCopy({ ...withDecision, pending: [copy] }, plains, "tools").state.players[plains];
        expect(after.vp - before.vp).toBe(CITY_TILES.tools.gain.vp);
        expect(after.tools - before.tools).toBe(CITY_TILES.tools.gain.tools ?? 0);
        expect(after.keys).toBe(before.keys); // 不拿钥匙
        expect(after.cityTiles).toEqual(before.cityTiles); // 片不动，可以以后再用
    });
});

describe("35 时间旅行：特殊行动拿 1 个标记，在这格建工坊得 1 金币 + 1 本任选颜色的书", () => {
    const travelState = (): GameState => {
        const s = withPlayer(blank(), plains, { innovations: ["timeTravel"] });
        return s;
    };

    it("特殊行动排一个放标记的决策；能放的格子是空的陆地格", () => {
        const s = travelState();
        const applied = applySpecialAction(s, plains, "innovation:timeTravel");
        expect(applied.state.pending[0]).toMatchObject({ seat: plains, kind: "travelMark" });
        const options = travelMarkOptions(applied.state, plains);
        expect(options.length).toBeGreaterThan(0);
        const occupied = withStructure(blank(), "C6", plains, "workshop");
        expect(travelMarkOptions(occupied, plains)).not.toContain("C6");
    });

    it("有能放的格子时不能跳过；放好以后格子上记着是谁的标记", () => {
        const s = travelState();
        const withDecision = applySpecialAction(s, plains, "innovation:timeTravel").state;
        const hex = travelMarkOptions(withDecision, plains)[0]!;
        expect(validateTravelMark(withDecision, plains, null)).toBe("invalid-choice");
        expect(validateTravelMark(withDecision, plains, hex)).toBeNull();
        const placed = applyTravelMark(withDecision, plains, hex);
        expect(placed.state.hexes[hex].travel).toBe(plains);
        expect(placed.events).toEqual([{ type: "travelMarkPlaced", seat: plains, hex }]);
        expect(placed.state.pending).toHaveLength(0);
    });

    it("在这格建工坊：标记拿走，得 1 金币 + 1 本任选颜色的书（排选颜色的决策）", () => {
        // 找一格自己的工坊旁边的陆地格，把地形改成家园地形（建工坊不要钱），在上面放标记
        const s = withStructure(blank(), "C6", plains, "workshop");
        const near = neighbors(geo, "C6").find((h) => s.hexes[h] !== undefined)!;
        const home = s.players[plains].homeTerrain;
        const prepared: GameState = {
            ...s,
            hexes: { ...s.hexes, [near]: { ...s.hexes[near], terrain: home, travel: plains } },
        };
        const before = prepared.players[plains];
        // 对照：同一格、同样建一座工坊，但格子上没有时间旅行标记
        const control: GameState = { ...prepared, hexes: { ...prepared.hexes, [near]: { ...prepared.hexes[near], travel: undefined } } };
        const plain = applyMove(control, plains, { t: "terraformAndBuild", hex: near, spades: 0, build: true });
        const built = applyMove(prepared, plains, { t: "terraformAndBuild", hex: near, spades: 0, build: true });
        // 建造本身在家园地形上不用改造，花费是固定的 1 工具 2 金币；标记只多给那 1 枚金币和 1 本书
        expect(built.state.players[plains].coins - plain.state.players[plains].coins).toBe(1);
        expect(built.state.players[plains].coins).toBe(before.coins - 1);
        expect(built.state.hexes[near].travel).toBeUndefined();
        expect(built.state.pending.some((d) => d.kind === "bookColor")).toBe(true);
        expect(built.events.some((e) => e.type === "travelMarkResolved")).toBe(true);
        expect(plain.state.pending.some((d) => d.kind === "bookColor")).toBe(false);

        // 别的建筑不给奖励：直接在 after 上换一座行会，标记留在原地
        const guildBuilt: GameState = {
            ...prepared,
            hexes: { ...prepared.hexes, [near]: { ...prepared.hexes[near], structure: { owner: plains, type: "guild", neutral: false, annex: false, city: null } } },
        };
        const resolved = resolveTravelMarks(prepared, guildBuilt);
        expect(resolved.events).toHaveLength(0);
        expect(resolved.state.hexes[near].travel).toBe(plains);
    });

    it("建的是行会、学校之类不给奖励；建工坊才给", () => {
        const s = withStructure(blank(), "C6", plains, "workshop");
        const near = neighbors(geo, "C6").find((h) => s.hexes[h] !== undefined)!;
        const withMark: GameState = { ...s, hexes: { ...s.hexes, [near]: { ...s.hexes[near], travel: plains } } };
        const workshopAfter: GameState = {
            ...withMark,
            hexes: { ...withMark.hexes, [near]: { ...withMark.hexes[near], structure: { owner: plains, type: "workshop", neutral: false, annex: false, city: null } } },
        };
        const resolved = resolveTravelMarks(withMark, workshopAfter);
        expect(resolved.state.hexes[near].travel).toBeUndefined();
        expect(resolved.state.players[plains].coins - withMark.players[plains].coins).toBe(1);
        expect(resolved.state.pending[0]).toMatchObject({ seat: plains, kind: "bookColor", count: 1 });
        expect(resolved.events.map((e) => e.type)).toEqual(["travelMarkResolved", "resources"]);
    });
});
