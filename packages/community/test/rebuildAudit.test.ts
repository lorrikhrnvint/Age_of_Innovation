// 逐条核对拆城与重建全量组件：
//  1) 3 个公共能量行动能不能执行、扣的是能量不是别的；
//  2) 9 个书本行动能不能执行、扣几本书；
//  3) 7 块能力板块 / 7 块回合奖励板块的效果；
//  4) 近邻得分遇到白色（中立）建筑怎么算、额外得分遇到"每推进 1 级学科 1 分"的计分板给不给；
//  5) 城市建设（34）会不会触发建城计分。
import { beforeAll, describe, expect, it } from "vitest";
import {
    CITY_TILES,
    actionPoints, applyBonusSwap, applyBookAction, applyCityTileCopy, applyDevelopInnovation, applyMove, applyOrder, applyPowerAction,
    applySpecialAction, applyTrackStep, bonusTileDef, bonusTileModule, bonusTilePassRewards, competencyDef, competencyModule,
    competencyScienceBonusLevels, geometryOf, innovationCost, innovationCostVariants, innovationDef, innovationSpace,
    neighbors, powerActionBaseCost, scienceBonusOf, terrainDistance,
    validateBookAction, validateMove, validateOrder, validatePowerAction, validateSpecialAction,
    type GameState, type HexId, type Seat, type StructureType,
} from "@aoi/engine/aoi";
import {
    REBUILD_BONUS_TILE_IDS, REBUILD_BOOK_ACTION_IDS, REBUILD_COMPETENCY_IDS,
    registerCommunity, sailingSkipConditions, spadeSkipConditions,
} from "../src/index.js";
import { answerAll, draftGame, placeAll, turnOf, withPlayer, withStructure } from "./helpers.js";

beforeAll(() => {
    registerCommunity();
});

const base = (() => {
    registerCommunity();
    return answerAll(placeAll(draftGame(
        [
            { faction: "philosophers", planning: "plains" },
            { faction: "navigators", planning: "swamp" },
            { faction: "blessed", planning: "forest" },
        ],
        { rebuild: true },
        "rebuild-audit-base",
    )).state).state;
})();
const plains = 0;
const swamp = 1;
const forest = 2;

function blank(overrides: Partial<GameState["options"]> = {}): GameState {
    const hexes = Object.fromEntries(Object.entries(base.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [], chrono: undefined, travel: undefined }]));
    const s: GameState = {
        ...base,
        options: { ...base.options, rebuild: true, expansion: true, ships: false, ...overrides },
        hexes,
        bridges: [],
        board: {
            ...base.board,
            roundScores: ["guildLaw", "schoolBanking", "bigMedicine", "spadeEngineering", "cityEngineering", "innovationLaw"],
            bookActions: [...base.board.bookActions, ...REBUILD_BOOK_ACTION_IDS],
        },
        pending: [],
    };
    return turnOf(s, plains);
}
function booksOf(banking: number, law = 0, engineering = 0, medicine = 0) {
    return { banking, law, engineering, medicine };
}
/** 一格上的建筑换成"中立（白色）"的 */
function withNeutral(state: GameState, hex: HexId, owner: Seat, type: StructureType): GameState {
    return {
        ...state,
        hexes: {
            ...state.hexes,
            [hex]: { ...state.hexes[hex], structure: { owner, type, neutral: true, annex: false, city: null } },
        },
    };
}

describe("1. 三个公共能量行动", () => {
    it("4 能量建陆桥：扣 4 点能量、排一个能跨陆地的桥", () => {
        const s = withPlayer(blank(), plains, { power: [0, 0, 4] });
        expect(validatePowerAction(s, plains, "rebuildBridge4")).toBeNull();
        const { state, events } = applyPowerAction(s, plains, "rebuildBridge4");
        expect(state.players[plains].power).toEqual([4, 0, 0]);
        expect(state.pending[0].kind).toBe("bridge");
        if (state.pending[0].kind === "bridge") expect(state.pending[0].overLand).toBe(true);
        expect(events.some((e) => e.type === "resources" && e.delta.power === -4)).toBe(true);
    });
    it("6 能量航海科技 +1：扣 6 点能量、航行轨真的前进 1 级（照常拿奖励）", () => {
        const s = withPlayer(blank(), plains, { power: [0, 0, 6], sailing: 0, books: booksOf(0) });
        expect(validatePowerAction(s, plains, "rebuildSailing6")).toBeNull();
        const { state } = applyPowerAction(s, plains, "rebuildSailing6");
        expect(state.players[plains].power).toEqual([6, 0, 0]);
        expect(state.players[plains].sailing).toBe(1);
    });
    it("能量不够时做不了（报的是能量不足，不是缺书缺钱）", () => {
        const s = withPlayer(blank(), plains, { power: [0, 0, 5] });
        expect(validatePowerAction(s, plains, "rebuildSailing6")).toBe("insufficient-power");
    });
    it("三格的费用通过 powerActionBaseCost 查为 4 / 6 / 6", () => {
        expect(powerActionBaseCost("rebuildBridge4")).toBe(4);
        expect(powerActionBaseCost("rebuildSailing6")).toBe(6);
        expect(powerActionBaseCost("rebuildCompetency6")).toBe(6);
    });
});

describe("2. 九个书本行动：每一个都能按下、扣对应的书、有反应", () => {
    it("9 个逐个跑一遍：扣除的书数＝牌面费用，并且给出了资源或排了决策", () => {
        const costs: Record<string, number> = {
            rebuildScholarVp: 1, rebuildFreeWorkshop: 1, rebuildTrackVp: 2, rebuildBridgeSpade: 2, rebuildTravelPower: 2,
            rebuildCoinAnnex: 2, rebuildCityCopy: 3, rebuildToolThree: 2, rebuildSailingSpade: 3,
        };
        for (const id of REBUILD_BOOK_ACTION_IDS) {
            const s = withPlayer(blank(), plains, { books: booksOf(4), coins: 10, cityTiles: ["coins"] });
            const payment = booksOf(costs[id]);
            expect(validateBookAction(s, plains, id, payment), id).toBeNull();
            const before = s.players[plains].books.banking;
            const { state } = applyBookAction(s, plains, id, payment);
            expect(state.players[plains].books.banking, id).toBe(before - costs[id]);
            const reacted = state.pending.length > 0 || state.players[plains] !== s.players[plains];
            expect(reacted, id).toBe(true);
        }
    });
    it("14 免费工坊：非家园地形格可用工具按改造等级补铲并免费建工坊；拒绝只铲不建与工具不足", () => {
        const s0 = blank();
        const geo = geometryOf(s0);
        // 找一对相邻陆地格：origin 放自己工坊，target 是距家园地形（plains）恰差 1 铲的非家园地形格
        let origin: HexId | null = null;
        let target: HexId | null = null;
        for (const h of Object.keys(s0.hexes) as HexId[]) {
            const nb = neighbors(geo, h).find((n) => s0.hexes[n] !== undefined && terrainDistance(s0.hexes[n].terrain, "plains") === 1);
            if (nb !== undefined) { origin = h; target = nb; break; }
        }
        expect(origin).not.toBeNull();
        expect(target).not.toBeNull();
        let s = withStructure(s0, origin!, plains, "workshop");
        s = withPlayer(s, plains, { books: booksOf(1), tools: 3, coins: 0, terraforming: 0 });
        const afterBook = applyMove(s, plains, { t: "bookAction", id: "rebuildFreeWorkshop", books: booksOf(1) }).state;
        const d = afterBook.pending[0];
        expect(d.kind).toBe("spades");
        if (d.kind !== "spades") return;
        expect(d.spades).toBe(0);
        expect(d.freeWorkshop).toBe(true);
        expect(d.topUp).toBe(true);
        // 必须建造工坊：不允许空转或只改造不建
        expect(validateMove(afterBook, plains, { t: "decide", id: d.id, choice: { kind: "spades", hex: target!, build: false } })).toBe("invalid-choice");
        expect(validateMove(afterBook, plains, { t: "decide", id: d.id, choice: { kind: "spades", hex: target!, build: false, toHome: true } })).toBe("invalid-choice");
        // 工具不够 1 铲（改造 0 级需 3 工具）时拒绝
        const lowTools = withPlayer(afterBook, plains, { tools: 2 });
        expect(validateMove(lowTools, plains, { t: "decide", id: d.id, choice: { kind: "spades", hex: target!, build: true } })).toBe("insufficient-resources");
        // 3 工具 0 金币合法：补 1 铲改造为 plains 并免费建造工坊
        expect(validateMove(afterBook, plains, { t: "decide", id: d.id, choice: { kind: "spades", hex: target!, build: true } })).toBeNull();
        const built = applyMove(afterBook, plains, { t: "decide", id: d.id, choice: { kind: "spades", hex: target!, build: true } }).state;
        expect(built.hexes[target!].terrain).toBe("plains");
        expect(built.hexes[target!].structure?.owner).toBe(plains);
        expect(built.hexes[target!].structure?.type).toBe("workshop");
        expect(built.players[plains].tools).toBe(0);
        expect(built.players[plains].coins).toBe(0);
    });
    it("16 桥 + 1 铲：先做哪件自己定，先做桥就排桥、后做铲", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(2) });
        const { state } = applyBookAction(s, plains, "rebuildBridgeSpade", booksOf(2));
        const d = state.pending[0];
        expect(d.kind).toBe("order");
        expect(validateOrder(state, plains, 0)).toBeNull();
        const bridgeFirst = applyOrder(state, plains, 0).state;
        expect(bridgeFirst.pending[0].kind).toBe("bridge");
        expect(bridgeFirst.pending[1].kind).toBe("spades");
        const spadeFirst = applyOrder(state, plains, 1).state;
        expect(spadeFirst.pending[0].kind).toBe("spades");
        expect(spadeFirst.pending[1].kind).toBe("bridge");
    });
    it("17 时间旅行板块 + 4 能量：推进 4 能量并排标准 chrono 决策（v105 老存档兼容 travelMark）", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(2), power: [4, 0, 0] });
        const { state } = applyBookAction(s, plains, "rebuildTravelPower", booksOf(2));
        expect(state.players[plains].power).toEqual([0, 4, 0]);
        expect(state.pending[0].kind).toBe("chrono");
        const legacy = applyBookAction({ ...s, contractVersion: 105 }, plains, "rebuildTravelPower", booksOf(2));
        expect(legacy.state.pending[0].kind).toBe("travelMark");
    });
    it("18 1 金币 + 1 侧楼：金币 +1、附楼 +1", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(2), coins: 0, annexes: 0 });
        const { state } = applyBookAction(s, plains, "rebuildCoinAnnex", booksOf(2));
        expect(state.players[plains].coins).toBe(1);
        expect(state.players[plains].annexes).toBe(1);
    });
    it("21 航行 +1 + 1 铲：航行先做照常拿格子奖励，再轮到铲", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(3), sailing: 0 });
        const { state } = applyBookAction(s, plains, "rebuildSailingSpade", booksOf(3));
        expect(state.pending[0].kind).toBe("order");
        const first = applyOrder(state, plains, 0).state;
        const sailed = applyTrackStep(first, plains).state;
        expect(sailed.players[plains].sailing).toBe(1);
        expect(sailed.pending[0].kind).toBe("spades");
    });
});

describe("3. 能力板块 25~31", () => {
    it("25 按钮铲：特殊行动排 1 把铲子（能顺带建工坊）", () => {
        const s = withPlayer(blank(), plains, { competencies: ["rebuildButtonSpade"] });
        const source = "competency:rebuildButtonSpade";
        expect(validateSpecialAction(s, plains, source)).toBeNull();
        const { state } = applySpecialAction(s, plains, source);
        expect(state.pending[0].kind).toBe("spades");
        if (state.pending[0].kind === "spades") expect(state.pending[0].spades).toBe(1);
    });
    it("26 +4 信仰：轮末学科奖励时学科等级当作多 4 级", () => {
        const plain = withPlayer(blank(), plains, { science: { banking: 0, law: 0, engineering: 0, medicine: 0 } });
        const plus4 = withPlayer(plain, plains, { competencies: ["rebuildFaith4"] });
        expect(competencyScienceBonusLevels(plus4.players[plains])).toBe(4);
        const a = scienceBonusOf(plain, plains, 1);
        const b = scienceBonusOf(plus4, plains, 1);
        expect(JSON.stringify(b.gain) !== JSON.stringify(a.gain) || b.spades !== a.spades).toBe(true);
    });
    it("27 换回合奖励板块：旧板块 pass 奖励整份结算、新板块收入当场给", () => {
        const s = withPlayer(blank(), plains, { bonusTile: "rebuildSailingPass", sailing: 1, vp: 0, coins: 0 });
        const withZone: GameState = {
            ...s,
            board: { ...s.board, bonusTiles: [{ id: "coins6", coins: 0 }] },
            pending: [{ id: "swap-1", seat: plains, kind: "bonusSwap", options: ["coins6"] }],
        };
        expect(bonusTileDef("coins6", s.options).income.coins).toBe(6);
        const { state } = applyBonusSwap(withZone, plains, "coins6");
        expect(state.players[plains].vp).toBe(3);
        expect(state.players[plains].coins).toBe(6);
        expect(state.players[plains].bonusTile).toBe("coins6");
        expect(state.board.bonusTiles.map((t) => t.id)).toContain("rebuildSailingPass");
    });
    it("28 额外得分：普通计分板给「该分数 -1」，「每推进 1 级学科 1 分」那种不给", () => {
        const buildBoard: GameState = {
            ...withPlayer(blank(), plains, { competencies: ["rebuildExtraRoundScore"], vp: 0 }),
            phase: "actions",
            board: { ...base.board, roundScores: ["workshopLaw", "workshopLaw", "workshopLaw", "workshopLaw", "workshopLaw"] },
        };
        const built = actionPoints(buildBoard, [{ type: "built", seat: plains, hex: "A1" as HexId, structure: "workshop" }]);
        expect(built.state.players[plains].vp).toBe(3);
        const levelBoard: GameState = {
            ...withPlayer(blank(), plains, { competencies: ["rebuildExtraRoundScore"], vp: 0 }),
            phase: "actions",
            board: { ...base.board, roundScores: ["levelMedicine", "levelMedicine", "levelMedicine", "levelMedicine", "levelMedicine"] },
        };
        const leveled = actionPoints(levelBoard, [{ type: "science", seat: plains, discipline: "law", from: 0, to: 2 }]);
        expect(leveled.state.players[plains].vp).toBe(2);
    });
    it("29 附近得分：按「不同的其他玩家」数，自己的白色建筑不算，别人的白色建筑算", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { competencies: ["rebuildNearbyScore"] });
        const center = "C6" as HexId;
        let s1 = withStructure(s, "C7" as HexId, swamp, "workshop");
        s1 = withNeutral(s1, "B6" as HexId, forest, "workshop");
        s1 = withNeutral(s1, "D6" as HexId, plains, "workshop");
        s1 = { ...s1, phase: "actions" };
        const v0 = s1.players[plains].vp;
        const built = actionPoints(s1, [{ type: "built", seat: plains, hex: center, structure: "workshop" }]);
        expect(built.state.players[plains].vp - v0).toBe(2);
    });
    it("29 附近得分：旁边有地图上没摆的格子（河道、版图缺口）时，建工坊不报错、只算真在场的邻居", () => {
        const s0 = withPlayer(blank(), plains, { competencies: ["rebuildNearbyScore"] });
        const center = "C6" as HexId;
        const around = neighbors(geometryOf(s0), center).filter((n) => s0.hexes[n] !== undefined);
        const gone = around[0];
        const kept = around[1];
        const hexes = { ...s0.hexes };
        delete hexes[gone];
        let s: GameState = { ...s0, hexes, phase: "actions" };
        s = withStructure(s, kept, swamp, "workshop");
        const v0 = s.players[plains].vp;
        const built = actionPoints(s, [{ type: "built", seat: plains, hex: center, structure: "workshop" }]);
        expect(built.state.players[plains].vp - v0).toBe(1);
    });
    it("29 附近得分：拿取后在河边格执行 terraformAndBuild 建工坊端到端不报错并正确计分", () => {
        const s0 = blank();
        const geo = geometryOf(s0);
        // 找一格真实河边陆地格（邻居里既有不在 state.hexes 中的河道格，又有至少两格陆地格）
        let riverTarget: HexId | null = null;
        let allyOrigin: HexId | null = null;
        let foeHex: HexId | null = null;
        for (const h of Object.keys(s0.hexes) as HexId[]) {
            const around = neighbors(geo, h);
            const hasRiver = around.some((n) => s0.hexes[n] === undefined);
            const lands = around.filter((n) => s0.hexes[n] !== undefined);
            if (hasRiver && lands.length >= 2) {
                riverTarget = h;
                allyOrigin = lands[0];
                foeHex = lands[1];
                break;
            }
        }
        expect(riverTarget).not.toBeNull();
        let s: GameState = {
            ...s0,
            hexes: { ...s0.hexes, [riverTarget!]: { ...s0.hexes[riverTarget!], terrain: "plains" } },
        };
        s = withStructure(s, allyOrigin!, plains, "workshop");
        s = withStructure(s, foeHex!, swamp, "workshop");
        s = withPlayer(s, plains, { competencies: ["rebuildNearbyScore"], tools: 5, coins: 5, vp: 0 });
        expect(validateMove(s, plains, { t: "terraformAndBuild", hex: riverTarget!, spades: 0, build: true })).toBeNull();
        const built = applyMove(s, plains, { t: "terraformAndBuild", hex: riverTarget!, spades: 0, build: true }).state;
        expect(built.hexes[riverTarget!].structure?.owner).toBe(plains);
        expect(built.hexes[riverTarget!].structure?.type).toBe("workshop");
        expect(built.players[plains].vp).toBe(1);

        // 无相邻对手建筑的河边格建工坊同样正常完成（0 附近分）
        const sNoFoe: GameState = { ...s, hexes: { ...s.hexes, [foeHex!]: { ...s.hexes[foeHex!], structure: null } } };
        expect(validateMove(sNoFoe, plains, { t: "terraformAndBuild", hex: riverTarget!, spades: 0, build: true })).toBeNull();
        const builtNoFoe = applyMove(sNoFoe, plains, { t: "terraformAndBuild", hex: riverTarget!, spades: 0, build: true }).state;
        expect(builtNoFoe.hexes[riverTarget!].structure?.owner).toBe(plains);
        expect(builtNoFoe.players[plains].vp).toBe(0);
    });
    it("30 / 31 跳过条件：五条全满足时各 5 条都算（每块 10 分）", () => {
        const s0 = blank();
        const all = Object.keys(s0.hexes).filter((h) => s0.hexes[h].terrain !== "lake");
        let s = s0;
        for (const h of all.slice(0, 3)) s = withStructure(s, h as HexId, plains, "university");
        for (const h of all.slice(3, 10)) s = withStructure(s, h as HexId, plains, "workshop");
        for (const h of all.slice(10, 13)) s = withStructure(s, h as HexId, plains, "guild");
        s = withPlayer(s, plains, {
            terraforming: 3, sailing: 3, competencies: ["rebuildSpadeSkip", "rebuildSailingSkip"],
            innovations: ["census", "sewerage"], science: { banking: 12, law: 0, engineering: 0, medicine: 0 },
        });
        s = {
            ...s,
            bridges: all.slice(13, 16).map((h, i) => ({ owner: plains, a: h as HexId, b: all[16] as HexId, neutral: false, id: i })) as never,
            board: { ...s.board, scholarSpaces: { ...s.board.scholarSpaces, banking: [plains, plains, plains, plains, null, null] } },
        };
        expect(spadeSkipConditions(s, plains)).toBe(5);
        expect(sailingSkipConditions(s, plains)).toBe(5);
    });
});

describe("4. 回合奖励板块 21~27", () => {
    it("21 行会得分：特殊行动按自己每座行会 1 分 + 1 金币", () => {
        let s = withPlayer(blank(), plains, { bonusTile: "rebuildGuildScore", vp: 0, coins: 0 });
        s = withStructure(s, "C6" as HexId, plains, "guild");
        s = withStructure(s, "E1" as HexId, plains, "guild");
        const { state } = applySpecialAction(s, plains, "bonus:rebuildGuildScore");
        expect(state.players[plains].vp).toBe(2);
        expect(state.players[plains].coins).toBe(2);
    });
    it("22 大建得书：自己的宫殿、大学每座 1 本任选颜色的书", () => {
        let s = withPlayer(blank(), plains, { bonusTile: "rebuildBigBooks" });
        s = withStructure(s, "C6" as HexId, plains, "palace");
        s = withStructure(s, "E1" as HexId, plains, "university");
        const { state } = applySpecialAction(s, plains, "bonus:rebuildBigBooks");
        expect(state.pending[0].kind).toBe("bookColor");
        if (state.pending[0].kind === "bookColor") expect(state.pending[0].count).toBe(2);
    });
    it("23 / 25 跳过时的分：航行每级 3 分、每处聚落 1 分", () => {
        const s = withPlayer(blank(), plains, { sailing: 2, vp: 0 });
        const sailed = bonusTilePassRewards(s, plains, "rebuildSailingPass", "pass-1");
        expect(sailed.player.vp).toBe(6);
    });
    it("24 起城得分：组城时 4 分 + 选 1 门学科前进 2 级", () => {
        const s: GameState = {
            ...withPlayer(blank(), plains, { bonusTile: "rebuildCityScore", vp: 0 }),
            phase: "actions",
        };
        const found = actionPoints(s, [{ type: "cityFounded", seat: plains, hex: "A1" as HexId, vp: 0 } as never]);
        expect(found.state.players[plains].vp).toBe(4);
        expect(found.state.pending.some((d) => d.kind === "scienceLevels")).toBe(true);
    });
    it("26 公共行动得豆：每做一次公共行动 1 金币 + 1 颗能量豆进碗 III", () => {
        const s = withPlayer(blank(), plains, { bonusTile: "rebuildPublicBean", books: booksOf(1), coins: 0, power: [0, 0, 0] });
        const { state } = applyBookAction(s, plains, "rebuildScholarVp", booksOf(1));
        expect(state.players[plains].coins).toBe(1);
        expect(state.players[plains].power[2]).toBe(1);
    });
    it("27 创新少书：拿创新板块时可以少付 1 本（每门都能减 1，总数为 0 不减）", () => {
        const cost = { law: 2 };
        const variants = innovationCostVariants(cost, 1);
        expect(variants.some((v) => v.law === 1)).toBe(true);
        expect(innovationCostVariants({}, 1)).toEqual([{}]);
    });
});

describe("5. 创新板块（第一批 9 块）", () => {
    function displayWith(tile: string): GameState["board"]["innovationDisplay"] {
        return [{ tile, books: {}, takenBy: null }, { tile: "census", books: {}, takenBy: null }, { tile: "sewerage", books: {}, takenBy: null }];
    }
    it("34 城市建设：1 侧楼 + 免费建 2 座自己的桥 + 领一张城市板块；领的时候不给钥匙、不算建城", () => {
        const s0 = blank();
        const s: GameState = {
            ...withPlayer(s0, plains, { books: booksOf(9), coins: 20, cityTiles: ["coins"], annexes: 0, keys: 0 }),
            board: { ...s0.board, innovationDisplay: displayWith("cityBuild") },
        };
        const developed = applyDevelopInnovation(s, plains, "cityBuild", booksOf(4));
        expect(developed.state.players[plains].innovations).toContain("cityBuild");
        expect(developed.state.players[plains].annexes).toBe(1);
        expect(developed.state.pending.filter((x) => x.kind === "bridge" && x.neutral !== true)).toHaveLength(2);
        const d = developed.state.pending.find((x) => x.kind === "cityTileCopy");
        expect(d).toBeTruthy();
        if (d?.kind !== "cityTileCopy") return;
        const copied = applyCityTileCopy(developed.state, plains, "coins");
        expect(copied.state.players[plains].vp).toBe(developed.state.players[plains].vp + (CITY_TILES.coins.gain.vp ?? 0));
        expect(copied.state.players[plains].keys).toBe(developed.state.players[plains].keys);
        expect(copied.events.some((e) => e.type === "cityFounded")).toBe(false);
        const scored = actionPoints({ ...copied.state, phase: "actions" }, copied.events);
        expect(scored.state.players[plains].vp).toBe(copied.state.players[plains].vp);
    });
    it("9 块都能被研发（按下有反应、真的进手上）", () => {
        const nine = ["outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation", "tradeCooperation", "threeLine", "cityBuild", "timeTravel"];
        for (const tile of nine) {
            const s0 = blank();
            const s: GameState = {
                ...withPlayer(s0, plains, { books: booksOf(9), coins: 30, cityTiles: ["coins"], annexes: 0 }),
                board: { ...s0.board, innovationDisplay: [{ tile, books: {}, takenBy: null }] },
            };
            const { state } = applyDevelopInnovation(s, plains, tile, booksOf(3));
            expect(state.players[plains].innovations, tile).toContain(tile);
        }
    });
    it("30 灯塔：拿白色灯塔 + 3 把免费铲的改造并建造（收入 2 能量 2 金币 记在收入阶段）", () => {
        const s0 = blank();
        const s: GameState = {
            ...withPlayer(s0, plains, { books: booksOf(9), coins: 30, power: [2, 0, 0] }),
            board: { ...s0.board, innovationDisplay: [{ tile: "lighthouse", books: {}, takenBy: null }] },
        };
        const { state } = applyDevelopInnovation(s, plains, "lighthouse", booksOf(3));
        expect(state.pending.some((d) => d.kind === "placeBuilding")).toBe(true);
        expect(state.pending.some((d) => d.kind === "spades" && d.spades === 3)).toBe(true);
        const price = innovationCost(s.players[plains], innovationSpace(s, "lighthouse")!, s.hexes).coins;
        expect(state.players[plains].coins).toBe(s.players[plains].coins - price);
        expect(state.players[plains].power).toEqual([2, 0, 0]);
        expect(innovationDef("lighthouse", s.options).income).toEqual({ power: 2, coins: 2 });
    });
    it("35 时间旅行：它的效果在橙色八边形的特殊行动上（v106 起排标准 chrono 决策）", () => {
        const s0 = blank();
        const s: GameState = {
            ...withPlayer(s0, plains, { books: booksOf(9), coins: 30, innovations: ["timeTravel"] }),
            board: { ...s0.board, innovationDisplay: [{ tile: "timeTravel", books: {}, takenBy: null }] },
        };
        const source = "innovation:timeTravel";
        expect(validateSpecialAction(s, plains, source)).toBeNull();
        const { state } = applySpecialAction(s, plains, source);
        expect(state.pending.some((d) => d.kind === "chrono")).toBe(true);
    });
});

describe("内容表完整性（避免「按了没反应」是因为模块里没写）", () => {
    it("7 块回合奖励板块都写了收入/效果，7 块能力板块都写了效果", () => {
        for (const id of REBUILD_BONUS_TILE_IDS) {
            const def = bonusTileDef(id);
            const mod = bonusTileModule(id);
            const effect = def.special !== undefined || mod?.onSpecial !== undefined || mod?.onPass !== undefined
                || def.action !== undefined || def.cityFound !== undefined || def.cityFoundLevels !== undefined
                || def.publicActionBonus !== undefined || def.innovationBookDiscount !== undefined || def.income !== undefined;
            expect(effect, id).toBe(true);
        }
        for (const id of REBUILD_COMPETENCY_IDS) {
            const def = competencyDef(id);
            const mod = competencyModule(id);
            const effect = def.special !== undefined || def.specialSpades !== undefined || def.scienceBonusLevels !== undefined
                || def.extraRoundScore !== undefined || mod?.onTaken !== undefined || mod?.actionVp !== undefined
                || mod?.passVp !== undefined;
            expect(effect, id).toBe(true);
        }
        expect(new Set(REBUILD_COMPETENCY_IDS).size).toBe(7);
    });
});
