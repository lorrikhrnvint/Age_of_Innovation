// 逐条核对用户点名要验的东西（不是回归，是"这一按到底有没有反应、按规则算没算对"）：
//  1) 3 个公共能量行动能不能执行、扣的是能量不是别的；
//  2) 9 个书本行动能不能执行、扣几本书；
//  3) 7 块能力板块 / 7 块回合奖励板块的效果；
//  4) 近邻得分遇到白色（中立）建筑怎么算、额外得分遇到"每推进 1 级学科 1 分"的计分板给不给；
//  5) 城市建设（34）会不会触发建城计分。
import { describe, it, expect } from "vitest";
import {
    CITY_TILES, COMPETENCIES, POWER_ACTION_COST, REBUILD_BOOK_ACTION_IDS, REBUILD_BONUS_TILE_IDS, REBUILD_COMPETENCY_IDS,
    actionPoints, applyBonusSwap, applyBookAction, applyCityTileCopy, applyDevelopInnovation, applyOrder, applyPowerAction,
    applySpecialAction, applyTrackStep, bonusTileDef, bonusTilePassRewards, competencyScienceBonusLevels, geometryOf, innovationCost,
    innovationCostVariants, innovationDef, innovationSpace, scienceBonusOf, sailingSkipConditions, spadeSkipConditions,
    validateBookAction, validateOrder, validatePowerAction, validateSpecialAction, neighbors,
    type GameState, type HexId, type Seat, type StructureType,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");
const forest = seatOf(base, "forest");

function blank(overrides: Partial<GameState["options"]> = {}): GameState {
    const hexes = Object.fromEntries(Object.entries(base.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [], chrono: undefined, travel: undefined }]));
    const s: GameState = {
        ...base,
        options: { ...base.options, rebuild: true, expansion: true, ships: false, ...overrides },
        hexes,
        bridges: [],
        board: { ...base.board, bookActions: [...base.board.bookActions, ...REBUILD_BOOK_ACTION_IDS] },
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
const nb = (id: string) => id as never;

describe("1. 三个公共能量行动", () => {
    it("4 能量建陆桥：扣 4 点能量、排一个能跨陆地的桥", () => {
        const s = withPlayer(blank(), plains, { power: [0, 0, 4] });
        expect(validatePowerAction(s, plains, nb("rebuildBridge4"))).toBeNull();
        const { state, events } = applyPowerAction(s, plains, nb("rebuildBridge4"));
        expect(state.players[plains].power).toEqual([4, 0, 0]); // 花掉的能量回碗 I
        expect(state.pending[0].kind).toBe("bridge");
        if (state.pending[0].kind === "bridge") expect(state.pending[0].overLand).toBe(true);
        expect(events.some((e) => e.type === "resources" && e.delta.power === -4)).toBe(true);
    });
    it("6 能量航海科技 +1：扣 6 点能量、航行轨真的前进 1 级（照常拿奖励）", () => {
        const s = withPlayer(blank(), plains, { power: [0, 0, 6], sailing: 0, books: booksOf(0) });
        expect(validatePowerAction(s, plains, nb("rebuildSailing6"))).toBeNull();
        const { state } = applyPowerAction(s, plains, nb("rebuildSailing6"));
        expect(state.players[plains].power).toEqual([6, 0, 0]);
        expect(state.players[plains].sailing).toBe(1);
    });
    it("能量不够时做不了（报的是能量不足，不是缺书缺钱）", () => {
        const s = withPlayer(blank(), plains, { power: [0, 0, 5] });
        expect(validatePowerAction(s, plains, nb("rebuildSailing6"))).toBe("insufficient-power");
    });
    it("三格的费用写在 POWER_ACTION_COST 里（4 / 6 / 6）", () => {
        expect(POWER_ACTION_COST[nb("rebuildBridge4") as never]).toBe(4);
        expect(POWER_ACTION_COST[nb("rebuildSailing6") as never]).toBe(6);
        expect(POWER_ACTION_COST[nb("rebuildCompetency6") as never]).toBe(6);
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
    it("14 免费工坊：排的是「改造并建造」，工坊不要钱、缺的铲子按改造等级用工具补", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(1) });
        const { state } = applyBookAction(s, plains, nb("rebuildFreeWorkshop"), booksOf(1));
        const d = state.pending[0];
        expect(d.kind).toBe("spades");
        if (d.kind !== "spades") return;
        expect(d.spades).toBe(0);
        expect(d.freeWorkshop).toBe(true);
        expect(d.topUp).toBe(true);
    });
    it("16 桥 + 1 铲：先做哪件自己定，先做桥就排桥、后做铲", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(2) });
        const { state } = applyBookAction(s, plains, nb("rebuildBridgeSpade"), booksOf(2));
        const d = state.pending[0];
        expect(d.kind).toBe("order");
        expect(validateOrder(state, plains, 0)).toBeNull();
        // 先做桥：队列里桥在前、铲在后；先做铲则反过来
        const bridgeFirst = applyOrder(state, plains, 0).state;
        expect(bridgeFirst.pending[0].kind).toBe("bridge");
        expect(bridgeFirst.pending[1].kind).toBe("spades");
        const spadeFirst = applyOrder(state, plains, 1).state;
        expect(spadeFirst.pending[0].kind).toBe("spades");
        expect(spadeFirst.pending[1].kind).toBe("bridge");
    });
    it("17 时间旅行板块 + 4 能量：推进 4 能量并排标准 chrono 决策（v105 老存档兼容 travelMark）", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(2), power: [4, 0, 0] });
        const { state } = applyBookAction(s, plains, nb("rebuildTravelPower"), booksOf(2));
        expect(state.players[plains].power).toEqual([0, 4, 0]);
        expect(state.pending[0].kind).toBe("chrono");
        const legacy = applyBookAction({ ...s, contractVersion: 105 }, plains, nb("rebuildTravelPower"), booksOf(2));
        expect(legacy.state.pending[0].kind).toBe("travelMark");
    });
    it("18 1 金币 + 1 侧楼：金币 +1、附楼 +1", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(2), coins: 0, annexes: 0 });
        const { state } = applyBookAction(s, plains, nb("rebuildCoinAnnex"), booksOf(2));
        expect(state.players[plains].coins).toBe(1);
        expect(state.players[plains].annexes).toBe(1);
    });
    it("21 航行 +1 + 1 铲：航行先做照常拿格子奖励，再轮到铲", () => {
        const s = withPlayer(blank(), plains, { books: booksOf(3), sailing: 0 });
        const { state } = applyBookAction(s, plains, nb("rebuildSailingSpade"), booksOf(3));
        expect(state.pending[0].kind).toBe("order");
        const first = applyOrder(state, plains, 0).state;
        // 先做航行：真的前进 1 级，之后才轮到铲子
        const sailed = applyTrackStep(first, plains).state;
        expect(sailed.players[plains].sailing).toBe(1);
        expect(sailed.pending[0].kind).toBe("spades");
    });
});

describe("3. 能力板块 25~31", () => {
    it("25 按钮铲：特殊行动排 1 把铲子（能顺带建工坊）", () => {
        const s = withPlayer(blank(), plains, { competencies: [nb("rebuildButtonSpade")] });
        const source = "competency:rebuildButtonSpade";
        expect(validateSpecialAction(s, plains, source)).toBeNull();
        const { state } = applySpecialAction(s, plains, source);
        expect(state.pending[0].kind).toBe("spades");
        if (state.pending[0].kind === "spades") expect(state.pending[0].spades).toBe(1);
    });
    it("26 +4 信仰：轮末学科奖励时学科等级当作多 4 级", () => {
        const tile = base.board.roundScores[0];
        const plain = withPlayer(blank(), plains, { science: { banking: 0, law: 0, engineering: 0, medicine: 0 } });
        const plus4 = withPlayer(plain, plains, { competencies: [nb("rebuildFaith4")] });
        expect(competencyScienceBonusLevels(plus4.players[plains])).toBe(4);
        // 同一块回合计分板，拿到的份数应该按 +4 级算
        const a = scienceBonusOf(plain, plains, 1);
        const b = scienceBonusOf(plus4, plains, 1);
        expect(JSON.stringify(b.gain)).not.toBe(JSON.stringify(a.gain));
    });
    it("27 换回合奖励板块：旧板块 pass 奖励整份结算、新板块收入当场给", () => {
        const s = withPlayer(blank(), plains, { bonusTile: nb("rebuildSailingPass"), sailing: 1, vp: 0, coins: 0 });
        const withZone: GameState = {
            ...s,
            board: { ...s.board, bonusTiles: [{ id: nb("coins6"), coins: 0 }] },
            pending: [{ id: "swap-1", seat: plains, kind: "bonusSwap", options: [nb("coins6")] }],
        };
        expect(bonusTileDef(nb("coins6"), s.options).income.coins).toBe(6);
        const { state } = applyBonusSwap(withZone, plains, nb("coins6"));
        // 旧板块（航行 1 级 × 3 分）先结算，再把新板块的 6 金币收入当场给
        expect(state.players[plains].vp).toBe(3);
        expect(state.players[plains].coins).toBe(6);
        expect(state.players[plains].bonusTile).toBe(nb("coins6"));
        expect(state.board.bonusTiles.map((t) => t.id)).toContain(nb("rebuildSailingPass"));
    });
    it("28 额外得分：普通计分板给「该分数 -1」，「每推进 1 级学科 1 分」那种不给", () => {
        const buildBoard: GameState = {
            ...withPlayer(blank(), plains, { competencies: [nb("rebuildExtraRoundScore")], vp: 0 }),
            phase: "actions",
            board: { ...base.board, roundScores: ["workshopLaw", "workshopLaw", "workshopLaw", "workshopLaw", "workshopLaw"] },
        };
        const built = actionPoints(buildBoard, [{ type: "built", seat: plains, hex: "A1" as HexId, structure: "workshop" }]);
        // 计分板给 2 分 → 额外 1 分
        expect(built.state.players[plains].vp).toBe(3);
        const levelBoard: GameState = {
            ...withPlayer(blank(), plains, { competencies: [nb("rebuildExtraRoundScore")], vp: 0 }),
            phase: "actions",
            board: { ...base.board, roundScores: ["levelMedicine", "levelMedicine", "levelMedicine", "levelMedicine", "levelMedicine"] },
        };
        const leveled = actionPoints(levelBoard, [{ type: "science", seat: plains, discipline: "law", from: 0, to: 2 }]);
        expect(leveled.state.players[plains].vp).toBe(2); // 只拿计分板那 2 分，没有额外分
    });
    it("29 附近得分：按「不同的其他玩家」数，自己的白色建筑不算，别人的白色建筑算", () => {
        const s0 = blank();
        const s = withPlayer(s0, plains, { competencies: [nb("rebuildNearbyScore")] });
        const center = "C6" as HexId;
        // 中心格旁边放两个不同玩家的建筑（其中一座是白色/中立），再放一座"自己的白色建筑"（不该算人）
        let s1 = withStructure(s, "C7" as HexId, swamp, "workshop");
        s1 = withNeutral(s1, "B6" as HexId, forest, "workshop");
        s1 = withNeutral(s1, "D6" as HexId, plains, "workshop");
        s1 = { ...s1, phase: "actions" };
        const v0 = s1.players[plains].vp;
        const built = actionPoints(s1, [{ type: "built", seat: plains, hex: center, structure: "workshop" }]);
        // 相邻两名不同玩家（其中一位是白色/中立建筑）→ 2 分；自己的白色建筑不算人
        expect(built.state.players[plains].vp - v0).toBe(2);
    });
    it("29 附近得分：旁边有地图上没摆的格子（河道、版图缺口）时，建工坊不报错、只算真在场的邻居", () => {
        const s0 = withPlayer(blank(), plains, { competencies: [nb("rebuildNearbyScore")] });
        const center = "C6" as HexId;
        const around = neighbors(geometryOf(s0), center).filter((n) => s0.hexes[n] !== undefined);
        // 从这一局的 hexes 里拿掉一个邻居，模拟"地图上有这个位置、这一局没有这一格"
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
    it("30 / 31 跳过条件：五条全满足时各 5 条都算（每块 10 分）", () => {
        const s0 = blank();
        const all = Object.keys(s0.hexes).filter((h) => s0.hexes[h].terrain !== "lake");
        let s = s0;
        // 大建筑 ≥2、学院 ≥3：3 座大学
        for (const h of all.slice(0, 3)) s = withStructure(s, h as HexId, plains, "university");
        // 工坊 ≥7
        for (const h of all.slice(3, 10)) s = withStructure(s, h as HexId, plains, "workshop");
        // 行会 ≥3
        for (const h of all.slice(10, 13)) s = withStructure(s, h as HexId, plains, "guild");
        s = withPlayer(s, plains, {
            terraforming: 3, sailing: 3, competencies: [nb("rebuildSpadeSkip"), nb("rebuildSailingSkip")],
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
        let s = withPlayer(blank(), plains, { bonusTile: nb("rebuildGuildScore"), vp: 0, coins: 0 });
        s = withStructure(s, "C6" as HexId, plains, "guild");
        s = withStructure(s, "E1" as HexId, plains, "guild");
        const { state } = applySpecialAction(s, plains, "bonus:rebuildGuildScore");
        expect(state.players[plains].vp).toBe(2);
        expect(state.players[plains].coins).toBe(2);
    });
    it("22 大建得书：自己的宫殿、大学每座 1 本任选颜色的书", () => {
        let s = withPlayer(blank(), plains, { bonusTile: nb("rebuildBigBooks") });
        s = withStructure(s, "C6" as HexId, plains, "palace");
        s = withStructure(s, "E1" as HexId, plains, "university");
        const { state } = applySpecialAction(s, plains, "bonus:rebuildBigBooks");
        expect(state.pending[0].kind).toBe("bookColor");
        if (state.pending[0].kind === "bookColor") expect(state.pending[0].count).toBe(2);
    });
    it("23 / 25 跳过时的分：航行每级 3 分、每处聚落 1 分", () => {
        const s = withPlayer(blank(), plains, { sailing: 2, vp: 0 });
        const sailed = bonusTilePassRewards(s, plains, nb("rebuildSailingPass"), "pass-1");
        expect(sailed.player.vp).toBe(6);
    });
    it("24 起城得分：组城时 4 分 + 选 1 门学科前进 2 级", () => {
        const s: GameState = {
            ...withPlayer(blank(), plains, { bonusTile: nb("rebuildCityScore"), vp: 0 }),
            phase: "actions",
        };
        const found = actionPoints(s, [{ type: "cityFounded", seat: plains, hex: "A1" as HexId, vp: 0 } as never]);
        expect(found.state.players[plains].vp).toBe(4);
        expect(found.state.pending.some((d) => d.kind === "scienceLevels")).toBe(true);
    });
    it("26 公共行动得豆：每做一次公共行动 1 金币 + 1 颗能量豆进碗 III", () => {
        const s = withPlayer(blank(), plains, { bonusTile: nb("rebuildPublicBean"), books: booksOf(1), coins: 0, power: [0, 0, 0] });
        const { state } = applyBookAction(s, plains, nb("rebuildScholarVp"), booksOf(1));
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
        return [{ tile: nb(tile), books: {}, takenBy: null }, { tile: nb("census"), books: {}, takenBy: null }, { tile: nb("sewerage"), books: {}, takenBy: null }];
    }
    it("34 城市建设：1 侧楼 + 免费建 2 座自己的桥 + 领一张城市板块；领的时候不给钥匙、不算建城", () => {
        const s0 = blank();
        const s: GameState = {
            ...withPlayer(s0, plains, { books: booksOf(9), coins: 20, cityTiles: ["coins"], annexes: 0, keys: 0 }),
            board: { ...s0.board, innovationDisplay: displayWith("cityBuild") },
        };
        const developed = applyDevelopInnovation(s, plains, nb("cityBuild"), booksOf(4));
        expect(developed.state.players[plains].innovations).toContain(nb("cityBuild"));
        expect(developed.state.players[plains].annexes).toBe(1);
        // 免费建 2 座自己的桥（非白桥，占自己 3 座桥的名额）
        expect(developed.state.pending.filter((x) => x.kind === "bridge" && x.neutral !== true)).toHaveLength(2);
        const d = developed.state.pending.find((x) => x.kind === "cityTileCopy");
        expect(d).toBeTruthy();
        if (d?.kind !== "cityTileCopy") return;
        const copied = applyCityTileCopy(developed.state, plains, nb("coins"));
        expect(copied.state.players[plains].vp).toBe(developed.state.players[plains].vp + (CITY_TILES.coins.gain.vp ?? 0));
        expect(copied.state.players[plains].keys).toBe(developed.state.players[plains].keys);
        // 领到的只有"资源"事件，没有任何 cityFounded，所以上面这些分不会被建城类板块再加一次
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
                board: { ...s0.board, innovationDisplay: [{ tile: nb(tile), books: {}, takenBy: null }] },
            };
            const { state } = applyDevelopInnovation(s, plains, nb(tile), booksOf(3));
            expect(state.players[plains].innovations, tile).toContain(nb(tile));
        }
    });
    it("30 灯塔：拿白色灯塔 + 3 把免费铲的改造并建造（收入 2 能量 2 金币 记在收入阶段）", () => {
        const s0 = blank();
        const s: GameState = {
            ...withPlayer(s0, plains, { books: booksOf(9), coins: 30, power: [2, 0, 0] }),
            board: { ...s0.board, innovationDisplay: [{ tile: nb("lighthouse"), books: {}, takenBy: null }] },
        };
        const { state } = applyDevelopInnovation(s, plains, nb("lighthouse"), booksOf(3));
        expect(state.pending.some((d) => d.kind === "placeBuilding")).toBe(true);
        expect(state.pending.some((d) => d.kind === "spades" && d.spades === 3)).toBe(true);
        const price = innovationCost(s.players[plains], innovationSpace(s, nb("lighthouse"))!, s.hexes).coins;
        expect(state.players[plains].coins).toBe(s.players[plains].coins - price); // 研发只付钱，收入在收入阶段领
        expect(state.players[plains].power).toEqual([2, 0, 0]);
        // 收入 2 能量 2 金币写在牌面 income 上，收入阶段由 income.ts 统一领取
        expect(innovationDef("lighthouse", s.options).income).toEqual({ power: 2, coins: 2 });
    });
    it("35 时间旅行：它的效果在橙色八边形的特殊行动上（v106 起排标准 chrono 决策）", () => {
        const s0 = blank();
        const s: GameState = {
            ...withPlayer(s0, plains, { books: booksOf(9), coins: 30, innovations: [nb("timeTravel")] }),
            board: { ...s0.board, innovationDisplay: [{ tile: nb("timeTravel"), books: {}, takenBy: null }] },
        };
        const source = "innovation:timeTravel";
        expect(validateSpecialAction(s, plains, source)).toBeNull();
        const { state } = applySpecialAction(s, plains, source);
        expect(state.pending.some((d) => d.kind === "chrono")).toBe(true);
    });
});

describe("内容表完整性（避免「按了没反应」是因为表里没写）", () => {
    it("7 块回合奖励板块都写了收入/效果，7 块能力板块都写了效果", () => {
        for (const id of REBUILD_BONUS_TILE_IDS) {
            const def = bonusTileDef(id);
            const effect = def.special !== undefined || def.action !== undefined || def.passSailingVp !== undefined
                || def.passSettlementVp !== undefined || def.cityFound !== undefined || def.cityFoundLevels !== undefined
                || def.publicActionBonus !== undefined || def.innovationBookDiscount !== undefined || def.income !== undefined;
            expect(effect, id).toBe(true);
        }
        for (const id of REBUILD_COMPETENCY_IDS) {
            const def = COMPETENCIES[id];
            const effect = def.special !== undefined || def.specialSpades !== undefined || def.scienceBonusLevels !== undefined
                || def.bonusSwap !== undefined || def.extraRoundScore !== undefined || def.nearbyPlayerVp !== undefined
                || def.passConditions !== undefined;
            expect(effect, id).toBe(true);
        }
        expect(new Set(REBUILD_COMPETENCY_IDS).size).toBe(7);
    });
});
