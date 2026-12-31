// 自制的「拆城与重建」扩展（编号 27~35，CONTRACT_VERSION 82 起，options.rebuild 打开才进局）。
// 9 块：27 前哨、28 水路运输、29 科学交流、30 灯塔（新版 3 把铲子）、31 迁都、
// 32 经贸合作、33 三线建设、34 城市建设、35 时间旅行。
import { beforeAll, describe, expect, it } from "vitest";
import {
    CITY_TILES, INNOVATION_IDS,
    applyCityTileCopy, applyEndTurn, applyMove, applySpecialAction, applyTravelMark, createGame,
    geometryOf, innovationBonus, innovationDef, innovationModule, isRiverside, neighbors, rebuildEnabled,
    resolveTravelMarks, travelMarkOptions, validateCityTileCopy, validateTravelMark,
    type GameState, type HexId,
} from "@aoi/engine/aoi";
import { REBUILD_INNOVATION_IDS, nearbyPlayerCount, registerCommunity, settlementsOf } from "../src/index.js";
import { answerAll, draftGame, placeAll, turnOf, withPlayer, withStructure } from "./helpers.js";

beforeAll(() => {
    registerCommunity();
});

function readyRebuildGame(): GameState {
    const started = draftGame(
        [
            { faction: "philosophers", planning: "plains" },
            { faction: "navigators", planning: "swamp" },
            { faction: "blessed", planning: "forest" },
        ],
        { rebuild: true },
        "rebuild-base",
    );
    return answerAll(placeAll(started).state).state;
}

const base = (() => {
    registerCommunity();
    return readyRebuildGame();
})();
const plains = 0;
const swamp = 1;
const geo = geometryOf(base);

/** 清掉版图上的建筑和标记、清空决策队列，轮到平原那位 */
function blank(s: GameState = base): GameState {
    const hexes = Object.fromEntries(Object.entries(s.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [], chrono: undefined, travel: undefined }]));
    return turnOf({ ...s, hexes, pending: [] }, plains);
}

/** 临河格子（与至少一格河相邻） */
const riverEdgeHexes: HexId[] = Object.keys(base.hexes).filter((h) => isRiverside(geo, h));
/** 不临河格子（周围全是陆地） */
const nonRiverHexes: HexId[] = Object.keys(base.hexes).filter((h) => !isRiverside(geo, h));

const bonusVp = (s: GameState, id: (typeof REBUILD_INNOVATION_IDS)[number]): number =>
    innovationBonus(s, plains, id).state.players[plains].vp - s.players[plains].vp;

describe("9 块板块的数据与开关", () => {
    it("编号 27~35 连号，都已登记进引擎，且不在基础 18 块里", () => {
        expect([...REBUILD_INNOVATION_IDS]).toEqual([
            "outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation",
            "tradeCooperation", "threeLine", "cityBuild", "timeTravel",
        ]);
        for (const id of REBUILD_INNOVATION_IDS) {
            expect(innovationModule(id)?.def.id).toBe(id);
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

describe("33 三线建设：不临河建筑 4 个 12 分、5 个 18 分、6 个及以上 24 分（v105 及更早老存档沿用内陆非边缘格）", () => {
    const inland = (n: number): GameState => {
        let s = blank();
        for (let i = 0; i < n; i++) s = withStructure(s, nonRiverHexes[i]!, plains, "workshop");
        return s;
    };

    it("按档次给分，不足 4 个不得分", () => {
        expect(bonusVp(inland(3), "threeLine")).toBe(0);
        expect(bonusVp(inland(4), "threeLine")).toBe(12);
        expect(bonusVp(inland(5), "threeLine")).toBe(18);
        expect(bonusVp(inland(6), "threeLine")).toBe(24);
        expect(bonusVp(inland(8), "threeLine")).toBe(24);
    });

    it("建在河边的建筑不算", () => {
        let s = blank();
        for (let i = 0; i < 4; i++) s = withStructure(s, riverEdgeHexes[i]!, plains, "workshop");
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

describe("35 时间旅行（v106 起统一走标准 chrono）：特殊行动拿 1 个时间旅行板块并放学者，在自己任意时间旅行板块上建工坊得 1 分 + 1 任选书", () => {
    const travelState = (): GameState => withPlayer(blank(), plains, { innovations: ["timeTravel"] });

    it("特殊行动排标准 chrono 决策；v105 老存档保持 travelMark 兼容回放", () => {
        const s = withStructure(travelState(), "C6", plains, "workshop");
        const applied = applySpecialAction(s, plains, "innovation:timeTravel");
        expect(applied.state.pending[0]).toMatchObject({ seat: plains, kind: "chrono" });
        // 放到可达空地上会扣 1 名个人供应区学者，且阻止对手改造建造
        const near = neighbors(geo, "C6").find((h) => s.hexes[h] !== undefined)!;
        const supplyBefore = applied.state.players[plains].scholarsInSupply;
        const placed = applyMove(applied.state, plains, { t: "decide", id: applied.state.pending[0].id, choice: { kind: "chrono", hex: near } });
        expect(placed.state.hexes[near].chrono).toBe(plains);
        expect(placed.state.players[plains].scholarsInSupply).toBe(supplyBefore - 1);
        expect(placed.events).toEqual([{ type: "chronoPlaced", seat: plains, hex: near }]);

        // 老存档（contractVersion <= 105）仍走 travelMark 兼容重放
        const legacy = applySpecialAction({ ...s, contractVersion: 105 }, plains, "innovation:timeTravel");
        expect(legacy.state.pending[0]).toMatchObject({ seat: plains, kind: "travelMark" });
        const hex = travelMarkOptions(legacy.state, plains)[0]!;
        expect(validateTravelMark(legacy.state, plains, null)).toBe("invalid-choice");
        expect(validateTravelMark(legacy.state, plains, hex)).toBeNull();
        const legacyPlaced = applyTravelMark(legacy.state, plains, hex);
        expect(legacyPlaced.state.hexes[hex].travel).toBe(plains);
        expect(legacyPlaced.events).toEqual([{ type: "travelMarkPlaced", seat: plains, hex }]);
    });

    it("持有 35 号时在自己任意 chrono 格建工坊：学者回手，额外得 1 分 + 1 本任选颜色的书；建非工坊不触发被动", () => {
        const s = withStructure(travelState(), "C6", plains, "workshop");
        const near = neighbors(geo, "C6").find((h) => s.hexes[h] !== undefined)!;
        const home = s.players[plains].homeTerrain;
        const prepared: GameState = {
            ...s,
            hexes: { ...s.hexes, [near]: { ...s.hexes[near], terrain: home, chrono: plains } },
        };
        const control: GameState = { ...prepared, hexes: { ...prepared.hexes, [near]: { ...prepared.hexes[near], chrono: undefined } } };
        const plain = applyMove(control, plains, { t: "terraformAndBuild", hex: near, spades: 0, build: true });
        const built = applyMove(prepared, plains, { t: "terraformAndBuild", hex: near, spades: 0, build: true });
        // 学者回手、标记拿走、额外得 1 分 + 1 本任选书（排 bookColor）
        expect(built.state.players[plains].scholars - plain.state.players[plains].scholars).toBe(1);
        expect(built.state.players[plains].vp - plain.state.players[plains].vp).toBe(1);
        expect(built.state.hexes[near].chrono).toBeUndefined();
        expect(built.state.pending.some((d) => d.kind === "bookColor")).toBe(true);
        expect(built.events.some((e) => e.type === "chronoResolved")).toBe(true);
        expect(plain.state.pending.some((d) => d.kind === "bookColor")).toBe(false);
    });

    it("v105 老存档兼容：travelMark 仅在建工坊时给 1 金币 + 1 任选书", () => {
        const s = withStructure({ ...blank(), contractVersion: 105 }, "C6", plains, "workshop");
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

describe("拆城与重建回归：城市板块复制特殊奖励、过桥聚落与近邻、桥快照吸能", () => {
    it("34/19 复制领城市板块（spades / levels）完整结算铲子决策与四门学科前进，不给钥匙", () => {
        const sSpades = withPlayer(blank(), plains, { cityTiles: ["spades"], keys: 1 });
        const withCopySpades: GameState = { ...sSpades, pending: [{ id: "copy-spades", seat: plains, kind: "cityTileCopy", options: ["spades"] }] };
        const afterSpades = applyCityTileCopy(withCopySpades, plains, "spades");
        expect(afterSpades.state.players[plains].vp - sSpades.players[plains].vp).toBe(CITY_TILES.spades.gain.vp);
        expect(afterSpades.state.players[plains].keys).toBe(1);
        expect(afterSpades.state.pending[0]).toMatchObject({ seat: plains, kind: "spades", spades: 2, canBuild: true });

        const sLevels = withPlayer(blank(), plains, { cityTiles: ["levels"], keys: 1, science: { banking: 0, law: 0, engineering: 0, medicine: 0 } });
        const withCopyLevels: GameState = { ...sLevels, pending: [{ id: "copy-levels", seat: plains, kind: "cityTileCopy", options: ["levels"], minus: 2 }] };
        const afterLevels = applyCityTileCopy(withCopyLevels, plains, "levels");
        expect(afterLevels.state.players[plains].vp - sLevels.players[plains].vp).toBe((CITY_TILES.levels.gain.vp ?? 0) - 2);
        expect(afterLevels.state.players[plains].science).toEqual({ banking: 1, law: 1, engineering: 1, medicine: 1 });
        expect(afterLevels.state.players[plains].keys).toBe(1);
    });

    it("settlementsOf 与 nearbyPlayerCount 正确计入跨桥连通与同格对手外派工坊", () => {
        const river = geo.hexes.find((h) => h.river && neighbors(geo, h.id).filter((n) => base.hexes[n] !== undefined).length >= 2)!;
        const lands = neighbors(geo, river.id).filter((n) => base.hexes[n] !== undefined);
        const [a, b] = lands;
        let s = withStructure(blank(), a, plains, "workshop");
        s = withStructure(s, b, plains, "workshop");
        expect(settlementsOf(s, plains)).toBe(2);
        // 建桥连接 a-b 后合为 1 处聚落
        const bridged: GameState = { ...s, bridges: [{ owner: plains, a, b }] };
        expect(settlementsOf(bridged, plains)).toBe(1);
        // 对手通过桥相邻时 nearbyPlayerCount 计为 1；同格挂有对手外派工坊也计入
        const crossOpp: GameState = { ...withStructure(withStructure(blank(), a, plains, "workshop"), b, swamp, "workshop"), bridges: [{ owner: swamp, a, b }] };
        expect(nearbyPlayerCount(crossOpp, plains, a)).toBe(1);
        const sameHexOutpost: GameState = {
            ...withStructure(blank(), a, plains, "workshop"),
            hexes: {
                ...withStructure(blank(), a, plains, "workshop").hexes,
                [a]: {
                    ...withStructure(blank(), a, plains, "workshop").hexes[a],
                    second: { owner: swamp, type: "workshop", neutral: false, annex: false, city: null, outpost: true },
                },
            },
        };
        expect(nearbyPlayerCount(sameHexOutpost, plains, a)).toBe(1);
    });

    it("builtBridgeSnapshots：建造瞬间过桥相邻的对手，即使桥在回合中途被移除，回合结束仍可吸能", () => {
        const river = geo.hexes.find((h) => h.river && neighbors(geo, h.id).filter((n) => base.hexes[n] !== undefined).length >= 2)!;
        const [a, b] = neighbors(geo, river.id).filter((n) => base.hexes[n] !== undefined);
        let s = withStructure(blank(), a, plains, "workshop");
        s = withStructure(s, b, swamp, "guild");
        s = withPlayer(s, swamp, { power: [6, 0, 0] });
        const bridge = { owner: plains, a, b };
        // 回合中 a 格建过建筑且建造瞬间快照里存在桥 bridge，但当前 state.bridges 已被清空
        const midTurn: GameState = {
            ...s,
            bridges: [],
            turn: { seat: plains, mainActionDone: true, builtHexes: [a], builtBridgeSnapshots: [[bridge]] },
        };
        const ended = applyEndTurn(midTurn, plains);
        expect(ended.state.pending.some((d) => d.kind === "leech" && d.seat === swamp)).toBe(true);
    });
});
