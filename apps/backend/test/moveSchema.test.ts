import { beforeAll, describe, it, expect } from "vitest";
import { registerCommunity } from "@aoi/community";
import { applyMove, createGame, getLegalMoves, type GameState, type Move, type SetupMode } from "@aoi/engine/aoi";
import { MoveSchema } from "../src/rooms/moveSchema.js";

beforeAll(() => {
    registerCommunity();
});

/** 测试用的随机数：同一个种子每次挑的都一样 */
function randomFrom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 随便打一局，把每一步能走的所有指令都交给 check */
function playRandomGame(playerCount: number, setupMode: SetupMode, seed: number, check: (moves: Move[]) => void) {
    const random = randomFrom(seed);
    let state: GameState = createGame({ playerCount, mapId: "aoi-base", setupMode }, `schema-${seed}`);
    for (let step = 0; step < 3000 && state.phase !== "ended"; step++) {
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const moves = getLegalMoves(state, seat);
        check(moves);
        // 有结束回合就结束回合，免得一直做自由行动
        const move = moves.find((m) => m.t === "endTurn") ?? moves[Math.floor(random() * moves.length)];
        state = applyMove(state, seat, move).state;
    }
    expect(state.phase).toBe("ended");
}

describe("MoveSchema：指令的格式检查", () => {
    it("随机打两局：每一步能走的每一条指令都能通过检查，检查完和原来一模一样", () => {
        let count = 0;
        const check = (moves: Move[]) => {
            for (const move of moves) {
                const result = MoveSchema.safeParse(move);
                expect(result.success, JSON.stringify(move)).toBe(true);
                expect(result.data).toEqual(move);
                count++;
            }
        };
        playRandomGame(3, { kind: "sets" }, 1, check);
        playRandomGame(4, { kind: "draft", order: "snake" }, 2, check);
        expect(count).toBeGreaterThan(1000);
    });

    it("形状不对的通不过", () => {
        const bad: unknown[] = [
            null,
            "endTurn",
            {},
            { t: "fly" },
            { t: "convert", conversion: "power1ToCoin" },               // 少了 times
            { t: "convert", conversion: "magic", times: 1 },            // 没有这种转换
            { t: "convert", conversion: "power1ToCoin", times: 0 },     // 至少 1 次
            { t: "upgrade", hex: 7, to: "guild" },                      // 格子编号要是字符串
            { t: "upgrade", hex: "E7", to: "castle" },                  // 没有这种建筑
            { t: "terraformAndBuild", hex: "E7", spades: "2", build: true },
            { t: "sendScholar", discipline: "law", space: 9 },
            { t: "bookAction", id: "power5", books: { law: -1 } },
            { t: "pass" },                                              // 第 6 轮也要写 bonusTile: null
            { t: "decide", id: "d1", choice: { kind: "leech" } },
            { t: "decide", id: "d1", choice: { kind: "spades", skip: false } },
        ];
        for (const move of bad) {
            expect(MoveSchema.safeParse(move).success, JSON.stringify(move)).toBe(false);
        }
    });

    it("自主开局设置（customSetup 与 customBonusTiles）", () => {
        const state = createGame({
            playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" },
            expansion: true, ships: true, secondFinalScore: true, customSetup: true, customSetupSeat: 0,
        }, "schema-custom");
        const legal = getLegalMoves(state, 0);
        expect(legal).toHaveLength(1);
        expect(MoveSchema.parse(legal[0])).toEqual(legal[0]);
        const bonusMove: Move = {
            t: "decide",
            id: "customBonusTiles",
            choice: { kind: "customBonusTiles", bonusTiles: ["coins6", "spadeAction", "bridgeAction"] },
        };
        expect(MoveSchema.parse(bonusMove)).toEqual(bonusMove);
    });

    it("用解锁（过去与未来扩展）", () => {
        const good: Move[] = [
            { t: "unlock", space: { kind: "power", id: "coins7" } },
            { t: "unlock", space: { kind: "book", id: "power5" } },
            { t: "unlock", space: { kind: "special", source: "faction" } },
            { t: "decide", id: "c", choice: { kind: "competency", tile: "bookUnlock" } },
            { t: "decide", id: "c", choice: { kind: "cityTile", tile: "unlock" } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "unlock" },
            { t: "unlock", space: { kind: "power", id: "magic" } },
            { t: "unlock", space: { kind: "palace", source: "palace:1" } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move)).toBe(false);
    });

    it("时间旅行（过去与未来扩展）", () => {
        const good: Move[] = [
            { t: "decide", id: "special-9", choice: { kind: "chrono", hex: "E5" } },
            { t: "decide", id: "special-9", choice: { kind: "chrono", skip: true } },
            { t: "decide", id: "c", choice: { kind: "competency", tile: "timeTravelPowerTool" } },
            { t: "specialAction", source: "bonus:timeTravelAction" },
            { t: "pass", bonusTile: "timeTravelAction" },
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "bonusTile", id: "timeTravelAction" } } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "decide", id: "special-9", choice: { kind: "chrono" } },
            { t: "decide", id: "special-9", choice: { kind: "chrono", hex: "river" } },
            { t: "decide", id: "special-9", choice: { kind: "chrono", skip: false } },
            { t: "pass", bonusTile: "timeMachine" },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move)).toBe(false);
    });

    it("过去与未来扩展的新板块（M6-3）", () => {
        const good: Move[] = [
            { t: "bookAction", id: "scholar1", books: { banking: 1 } },
            { t: "bookAction", id: "workshopVp", books: { law: 2 } },
            { t: "bookAction", id: "freeWorkshop", books: { medicine: 1, law: 1 } },
            { t: "unlock", space: { kind: "book", id: "freeWorkshop" } },
            { t: "pass", bonusTile: "bridgePass" },
            { t: "pass", bonusTile: "workshopPass" },
            { t: "specialAction", source: "competency:actionGuildVpCoins" },
            { t: "decide", id: "c", choice: { kind: "competency", tile: "cityVpBook" } },
            { t: "decide", id: "c", choice: { kind: "competency", tile: "sailingTool" } },
            { t: "decide", id: "p", choice: { kind: "palaceTile", tile: 20 } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "bookAction", id: "scholar2", books: { banking: 1 } },
            { t: "pass", bonusTile: "bridges" },
            { t: "decide", id: "c", choice: { kind: "competency", tile: "sailing" } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move)).toBe(false);
    });

    it("过去与未来扩展的创新板块（M6-4）", () => {
        const good: Move[] = [
            { t: "developInnovation", tile: "ponteVecchio", books: { banking: 2, law: 3 } },
            { t: "developInnovation", tile: "metropolis", books: { law: 5 } },
            { t: "developInnovation", tile: "constitution", books: { medicine: 5 } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "developInnovation", tile: "oldBridge", books: { law: 5 } }).success).toBe(false);
    });

    it("过去与未来扩展的派系（M6-5）", () => {
        const good: Move[] = [
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "aristocrats" } } },
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "riverguards" } } },
            { t: "decide", id: "g", choice: { kind: "upgradeWorkshop", hex: "C6" } },
            { t: "decide", id: "g", choice: { kind: "upgradeWorkshop", skip: true } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "dragonflies" } } },
            { t: "decide", id: "g", choice: { kind: "upgradeWorkshop" } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move)).toBe(false);
    });

    it("蜻蜓人、未来人（M6-6）", () => {
        const good: Move[] = [
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "libellas" } } },
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "futurists" } } },
            { t: "decide", id: "l", choice: { kind: "libellasTile", tile: "powerBridge" } },
            { t: "decide", id: "f", choice: { kind: "futuristSetup", income: ["books", "unlock", "tools"], profit30: "chrono", profit40: "levels" } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "decide", id: "l", choice: { kind: "libellasTile", tile: "coins" } },
            { t: "decide", id: "f", choice: { kind: "futuristSetup", income: ["books", "unlock"], profit30: "chrono", profit40: "levels" } },
            { t: "decide", id: "f", choice: { kind: "futuristSetup", income: ["books", "unlock", "tools"], profit30: "tools", profit40: "levels" } },
            { t: "decide", id: "f", choice: { kind: "futuristSetup", income: ["books", "unlock", "gold"], profit30: "coins", profit40: "tools" } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move)).toBe(false);
    });

    it("放附楼、放中立建筑（或者不放）", () => {
        const good: Move[] = [
            { t: "placeAnnex", hex: "C6" },
            { t: "decide", id: "tower-12", choice: { kind: "neutralBuilding", hex: "D5" } },
            { t: "decide", id: "tower-12", choice: { kind: "neutralBuilding", hex: "D5", flight: true } },
            { t: "decide", id: "tower-12", choice: { kind: "neutralBuilding", hex: "D5", tunnel: true } },
            { t: "decide", id: "tower-12", choice: { kind: "neutralBuilding", skip: true } },
            { t: "specialAction", source: "competency:actionPower4" },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "placeAnnex" }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "decide", id: "x", choice: { kind: "neutralBuilding" } }).success).toBe(false);
    });

    it("宫殿特殊行动带 hex、放行会；选奖励顺序（宫殿板块 15 以前的写法）现在不认了", () => {
        const good: Move[] = [
            { t: "specialAction", source: "palace:3", hex: "C6" },
            { t: "specialAction", source: "palace:4" },
            { t: "decide", id: "palace-30", choice: { kind: "placeBuilding", hex: "E3" } },
            { t: "decide", id: "palace-30", choice: { kind: "placeBuilding", skip: true } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "decide", id: "palace-30", choice: { kind: "rewardOrder", next: "bridges" } }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "specialAction", source: "palace:3", hex: "河" }).success).toBe(false);
    });

    it("书本行动可以带 occupied（机械人 DIY 的派系特殊行动）", () => {
        expect(MoveSchema.safeParse({ t: "bookAction", id: "coins6", books: { banking: 2 }, occupied: true }).success).toBe(true);
        expect(MoveSchema.safeParse({ t: "bookAction", id: "coins6", books: { banking: 2 }, occupied: "yes" }).success).toBe(false);
    });
    it("能量行动可以带 pay: \"coins\"（通灵者 pyc 改用金币付）；别的付法不认", () => {
        const good: Move[] = [
            { t: "powerAction", id: "coins7", pay: "coins" },
            { t: "powerAction", id: "bridge", occupied: true, pay: "coins" },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "powerAction", id: "coins7", pay: "power" }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "powerAction", id: "coins7", pay: true }).success).toBe(false);
        expect(MoveSchema.parse({ t: "powerAction", id: "coins7" })).toEqual({ t: "powerAction", id: "coins7" });
    });
    it("圣者 pyc 第 6 轮的派系特殊行动带 round（1~5）；奥马尔 pyc 的\"几份拿第一样\"", () => {
        const good: Move[] = [
            { t: "specialAction", source: "faction", round: 1 },
            { t: "specialAction", source: "faction", round: 5 },
            { t: "decide", id: "faction-3-pass-neutral", choice: { kind: "split", first: 0 } },
            { t: "decide", id: "faction-3-pass-neutral", choice: { kind: "split", first: 2 } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        for (const round of [0, 6, 2.5, "3"]) expect(MoveSchema.safeParse({ t: "specialAction", source: "faction", round }).success).toBe(false);
        for (const first of [-1, 1.5, "1"]) expect(MoveSchema.safeParse({ t: "decide", id: "x", choice: { kind: "split", first } }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "decide", id: "x", choice: { kind: "split" } }).success).toBe(false);
    });
    it("二选一的宫殿特殊行动（宫殿板块 2 的 DIY 版）带 pick", () => {
        const good: Move[] = [
            { t: "specialAction", source: "palace:2", pick: "spades" },
            { t: "specialAction", source: "palace:2", pick: "sailing" },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "specialAction", source: "palace:2", pick: "terraforming" }).success).toBe(false);
    });

    it("飞过去改造并建造、隔一格河组城", () => {
        const good: Move[] = [
            { t: "terraformAndBuild", hex: "E3", spades: 0, build: true, flight: true },
            { t: "decide", id: "sp", choice: { kind: "spades", hex: "E4", build: false, flight: true } },
            { t: "riverCity", river: "G9" },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "terraformAndBuild", hex: "E3", spades: 0, build: true, flight: "yes" }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "riverCity" }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "decide", id: "x", choice: { kind: "riverCity", skip: true } }).success).toBe(false);
    });

    it("研发创新、创新板块的特殊行动", () => {
        const good: Move[] = [
            { t: "developInnovation", tile: "steamPower", books: { banking: 2, law: 3 } },
            { t: "specialAction", source: "innovation:professors" },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "developInnovation", tile: "rocket", books: {} }).success).toBe(false);
        expect(MoveSchema.safeParse({ t: "developInnovation", tile: "census", books: { gray: 5 } }).success).toBe(false);
    });

    it("派系：挖隧道、付工具建桥、魔术师做有人做过的能量行动、奥马尔对调塔和行会", () => {
        const good: Move[] = [
            { t: "terraformAndBuild", hex: "E7", spades: 1, build: true, tunnel: true },
            { t: "toolBridge", a: "C6", b: "E5" },
            { t: "powerAction", id: "coins7", occupied: true },
            { t: "specialAction", source: "faction" },
            { t: "decide", id: "s", choice: { kind: "spades", hex: "E7", build: false, tunnel: true } },
            { t: "decide", id: "w", choice: { kind: "swapTower", tower: "A1", guild: "C6" } },
            { t: "decide", id: "w", choice: { kind: "swapTower", skip: true } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        expect(MoveSchema.safeParse({ t: "toolBridge", a: "C6" }).success).toBe(false);
    });

    it("登记的派系（M7-1）：专属行动、专属决策、轮抽拿登记的派系", () => {
        const good: Move[] = [
            { t: "factionAction", action: "cash" },
            { t: "factionAction", action: "study", args: { discipline: "law", hexes: ["E7", "C6"], n: 2, free: true, none: null } },
            { t: "decide", id: "gift-12", choice: { kind: "faction", value: "tools" } },
            { t: "decide", id: "gift-12", choice: { kind: "faction", value: null } },
            { t: "decide", id: "gift-12", choice: { kind: "faction", value: { hex: "E7", n: 2 } } },
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "c-lava" } } },
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "u-3fa9c1" } } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "factionAction" },                                                         // 少了 action
            { t: "factionAction", action: 7 },
            { t: "factionAction", action: "x".repeat(41) },                                 // 名字太长
            { t: "factionAction", action: "cash", args: "x".repeat(3000) },                 // 数据太大
            { t: "decide", id: "g", choice: { kind: "faction" } },                          // 少了 value
            { t: "decide", id: "g", choice: { kind: "faction", value: ["x".repeat(3000)] } },
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "dragons" } } },   // 不是官方的，也不是 c- / u- 开头
            { t: "decide", id: "d", choice: { kind: "draftPick", item: { category: "faction", id: "c-Bad Id" } } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move).slice(0, 80)).toBe(false);
    });

    it("DIY 宫殿：palaceAction、kind: \"palace\" 决策、coinSpades、DIY 宫殿板块 ID", () => {
        const good: Move[] = [
            { t: "palaceAction", action: "scholarAnnex", args: { hex: "E7", discipline: "law" } },
            { t: "decide", id: "p-1", choice: { kind: "palace", value: { hex: "C6", coinSpades: 1 } } },
            { t: "decide", id: "p-2", choice: { kind: "palace", value: null } },
            { t: "decide", id: "p-3", choice: { kind: "palaceTile", tile: 21 } },
            { t: "decide", id: "p-4", choice: { kind: "palaceTile", tile: 41 } },
            { t: "specialAction", source: "palace:38" },
            { t: "specialAction", source: "palace:41" },
            { t: "terraformAndBuild", hex: "E7", spades: 2, build: true, coinSpades: 1 },
            { t: "decide", id: "sp", choice: { kind: "spades", hex: "E7", build: true, coinSpades: 2 } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "palaceAction" },
            { t: "palaceAction", action: 7 },
            { t: "palaceAction", action: "x".repeat(41) },
            { t: "decide", id: "p-1", choice: { kind: "palace" } },
            { t: "terraformAndBuild", hex: "E7", spades: 2, build: true, coinSpades: -1 },
            { t: "terraformAndBuild", hex: "E7", spades: 2, build: true, coinSpades: 8 },
            { t: "decide", id: "sp", choice: { kind: "spades", hex: "E7", build: true, coinSpades: -1 } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move).slice(0, 80)).toBe(false);
    });

    it("船扩（帆船与贸易 / 船员与船厂）：全部新指令、第 4/5 艘船移动与新决策", () => {
        const good: Move[] = [
            { t: "shipExchange", option: 1 },
            { t: "shipExchange", option: 3 },
            { t: "shipExchange", option: 3, pick: "clearX" },
            { t: "shipExchange", option: 6 },
            { t: "shipMoveStart" },
            { t: "shipMove", ship: 0, to: "D9" },
            { t: "shipMove", ship: 3, to: "D10", power: true },
            { t: "shipMove", ship: 4, to: "E9" },
            { t: "shipMoveEnd" },
            { t: "terraformAndBuild", hex: "C10", spades: 2, build: true, shipPay: true, coinSpades: 1 },
            { t: "upgrade", hex: "C7", to: "shipyard" },
            { t: "powerAction", id: "bridge4" },
            { t: "powerAction", id: "ship4" },
            { t: "powerAction", id: "shipMove4" },
            { t: "bookAction", id: "shipMove2", books: { banking: 1 } },
            { t: "bookAction", id: "tradeMarkVp", books: { law: 2 } },
            { t: "bookAction", id: "shipPlusAnnex", books: { engineering: 3 } },
            { t: "developInnovation", tile: "tradeFleet", books: { banking: 2, law: 3 } },
            { t: "developInnovation", tile: "smallExemption", books: { medicine: 5 } },
            { t: "pass", bonusTile: "shipMoveBonus" },
            { t: "decide", id: "d-1", choice: { kind: "dock", hex: "C7" } },
            { t: "decide", id: "d-2", choice: { kind: "shipPlace", hex: "C8" } },
            { t: "decide", id: "d-3", choice: { kind: "clearShipMoveX", source: "innovation:tradeFleet" } },
            { t: "decide", id: "d-4", choice: { kind: "shipSkill", tile: "10" } },
            { t: "decide", id: "d-5", choice: { kind: "bookPay", books: { banking: 1, law: 1 } } },
            { t: "decide", id: "d-6", choice: { kind: "scienceDrop", discipline: "law" } },
            { t: "decide", id: "d-7", choice: { kind: "tradeBox", accept: true } },
            { t: "decide", id: "d-8", choice: { kind: "shipPayBox", accept: false } },
            { t: "decide", id: "d-9", choice: { kind: "draftPick", item: { category: "shipSkill", id: "05" } } },
            { t: "decide", id: "d-10", choice: { kind: "spades", hex: "C10", build: true, shipPay: true } },
            { t: "decide", id: "d-11", choice: { kind: "spades", hex: "C10", build: true, shipPay: true, coinSpades: 1 } },
        ];
        for (const move of good) expect(MoveSchema.parse(move)).toEqual(move);
        const bad: unknown[] = [
            { t: "shipExchange", option: 7 },
            { t: "shipMove", ship: -1, to: "D9" },
            { t: "shipMove", ship: 10, to: "D9" },
            { t: "decide", id: "d-4", choice: { kind: "shipSkill", tile: "11" } },
        ];
        for (const move of bad) expect(MoveSchema.safeParse(move).success, JSON.stringify(move).slice(0, 80)).toBe(false);
    });

    it("探险家外派工坊（terraformAndBuild.outpost）原样保留且非法值被拒绝", () => {
        const good: Move = { t: "terraformAndBuild", hex: "E5", spades: 0, build: true, outpost: true };
        expect(MoveSchema.parse(good)).toEqual(good);
        expect(MoveSchema.safeParse({ t: "terraformAndBuild", hex: "E5", spades: 0, build: true, outpost: false }).success).toBe(false);
    });

    it("多出来的字段会被去掉", () => {

        expect(MoveSchema.parse({ t: "endTurn", cheat: 999 })).toEqual({ t: "endTurn" });
    });
});