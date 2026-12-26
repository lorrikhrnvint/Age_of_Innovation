// "DIY@pyc"（《DIY官方种族修改202612》）派系的规则：第 2~4 步做的 10 个派系、8 种新规则，一步一个外层 describe。
// 开关、diyFactions、pyc 魔术师和机械人（第 1 步）在 diyFactions.test.ts；组城奖励挪成共用函数的对照（第 3a 步）在 factionReward.test.ts。
// 每种新规则都另外查一遍：没有这一项的派系（官方、强化包、DIY@洛瑞）和以前一样。
// 几个 describe 里各自的小工具（as、oldRules、put……）写法不一样，留在各自的 describe 里；一字不差的几个提到最上面
import { describe, it, expect } from "vitest";
import {
    ALL_FACTION_IDS, FACTIONS, LAST_ROUND, PYC_FACTIONS, applyMove, applyPickSet, bridgeEndTypes, buildingPowerTotal, collectIncome, createGame,
    createPlayer, decisionGroup, diyFactionIds, diyFactionsOf, endActions, factionCityRewards, factionDef, factionTriggers, getLegalMoves, incomeOf,
    invariantErrors, isInReach, largestArea, milestones, pickRandomMove, powerActionCost, reachRange, sailingValue, scienceBonusOf, startRound,
    validateMove, type Bridge, type Decision, type FactionId, type FactionRules, type GameEvent, type GameState, type HexId, type Move,
    type OfficialFactionId, type PlayerState, type PowerActionId, type RoundScoreId, type SetupOptions, type StructureType,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withDiyTiles, withPlayer, withStructure } from "./fixtures.ts";

const PYC_ONLY: Pick<SetupOptions, "diyBalance" | "diyTiles" | "diyFactions"> =
    { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: false, pyc: true })! };

const BOTH_ON: Pick<SetupOptions, "diyBalance" | "diyTiles" | "diyFactions"> =
    { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: true, pyc: true })! };

/** 随机对局用的随机数：同一个种子每次挑的都一样 */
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

describe("第 2 步：通灵者、僧侣、航海家、哥布林（能量行动用金币付、航行值 +N、奖励里带任选学科）", () => {
    // "DIY@pyc"第 2 步的 4 个派系：通灵者、僧侣、航海家、哥布林，和它们用到的 3 种新规则：
    //  A. 做能量行动可以改用金币付（powerActionCoins，通灵者）
    //  B. 航行值一直 +N，航行轨上的标记不动（sailingBonus，僧侣）
    //  C. 派系奖励里带"任选学科前进 1 级"（perSpadeLevels 哥布林，riverWorkshopLevels 航海家）
    // 每一种都另外查一遍：没有这一项的派系（官方版、强化包、DIY@洛瑞）和以前一样

    // 3 人局：平原是哲学家（C6、E1）、沼泽是航海家（C7、A10）、森林是圣者（B6、I1）。别的派系用 as 换上去
    const base = readyGame();
    const plains = seatOf(base, "plains");
    const swamp = seatOf(base, "swamp");
    const withRules = (s: GameState, rules: Partial<SetupOptions>): GameState => {
        const { diyFactions: _old, ...rest } = s.options;
        return { ...s, options: { ...rest, ...rules } };
    };
    /** 官方版、强化包、DIY@洛瑞、两个都开但这个派系选洛瑞：这几种局里派系都没有新规则 */
    const oldRules = (id: OfficialFactionId): GameState[] => [
        base,
        withRules(base, { enhanced: true }),
        withDiyTiles(base),
        withRules(base, { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: true, pyc: true, picks: { [id]: "luorui" } })! }),
    ];
    const pycGame = withRules(base, PYC_ONLY);
    /** 轮到 seat，换成 faction 这个派系，资源给够 */
    const as = (faction: FactionId, s: GameState, overrides: Partial<PlayerState> = {}, seat = plains): GameState =>
        withPlayer(turnOf(s, seat), seat, { faction, coins: 30, tools: 20, power: [0, 0, 12], ...overrides });
    const levelIds = (s: GameState) => s.pending.filter((d) => d.kind === "scienceLevels").map((d) => d.id);

    describe("这一步做完，pyc 表里有 6 个", () => {
        it("通灵者、僧侣、航海家、哥布林、魔术师、机械人", () => {
            const done = ALL_FACTION_IDS.filter((id) => PYC_FACTIONS[id] !== undefined);
            for (const id of ["psychics", "monks", "navigators", "goblins", "illusionists", "mechas"] as const) expect(done).toContain(id);
        });
        it("只开 pyc 的局：这 4 个都用 pyc 版", () => {
            for (const id of ["psychics", "monks", "navigators", "goblins"] as const) {
                expect(PYC_ONLY.diyFactions![id]).toBe("pyc");
                expect(factionDef(id, PYC_ONLY)).toBe(PYC_FACTIONS[id]);
            }
        });
        it("两个都开：这 4 个两套都改了，默认 pyc，房主选洛瑞就是洛瑞版", () => {
            for (const id of ["psychics", "monks", "navigators", "goblins"] as const) {
                expect(BOTH_ON.diyFactions![id]).toBe("pyc");
                const picked = diyFactionsOf({ luorui: true, pyc: true, picks: { [id]: "luorui" } })!;
                expect(picked[id]).toBe("luorui");
                expect(factionDef(id, { diyBalance: true, diyTiles: true, diyFactions: picked }))
                    .toEqual(factionDef(id, { diyBalance: true, diyTiles: true }));
            }
        });
        it("上一步（v42）开的 pyc 局只写了魔术师、机械人：这 4 个没写到，重放时还是官方版", () => {
            const v42: FactionRules = { diyBalance: true, diyTiles: true, diyFactions: { illusionists: "pyc", mechas: "pyc" } };
            for (const id of ["psychics", "monks", "navigators", "goblins"] as const) expect(factionDef(id, v42)).toEqual(FACTIONS[id]);
        });
    });

    describe("收入改成带着这局的开关取派系数值（income.ts）：没开 DIY@pyc 的局取出来的和以前一样", () => {
        it("18 个派系 × 强化包、diyBalance、diyTiles 的 8 种开法：派系的收入、每座桥的收入都还是官方表里的", () => {
            for (const id of ALL_FACTION_IDS) {
                for (const enhanced of [false, true]) for (const diyBalance of [false, true]) for (const diyTiles of [false, true]) {
                    const def = factionDef(id, { enhanced, diyBalance, diyTiles });
                    expect(def.income, id).toEqual(FACTIONS[id].income);
                    expect(def.incomePerBridge, id).toEqual(FACTIONS[id].incomePerBridge);
                }
            }
        });
        it("同一位玩家：不传开关、传老规矩的开关，算出来的收入一样（奥马尔、河流守卫、通灵者）", () => {
            const bridges = [{ a: "C6", b: "D8", owner: plains }];
            for (const id of ["omar", "riverguards", "psychics"] as const) {
                const p = { ...base.players[plains], faction: id };
                const plain = incomeOf(p, {}, bridges);
                for (const rules of [{ enhanced: true }, { diyBalance: true }, { diyBalance: true, diyTiles: true }, { enhanced: true, diyBalance: true, diyTiles: true }]) {
                    expect({ ...incomeOf(p, rules, bridges), coins: 0, power: 0, tools: 0 }, id).toEqual({ ...plain, coins: 0, power: 0, tools: 0 });
                    // 板块（回合奖励板块"能量和金币"）的 DIY 数值会改金币；派系那一份不变：换成没有派系收入的发明家，差的还是一样多
                    const none = { ...p, faction: "inventors" as const };
                    for (const key of ["coins", "power", "tools"] as const) {
                        expect((incomeOf(p, rules, bridges)[key] ?? 0) - (incomeOf(none, rules, bridges)[key] ?? 0), `${id} ${key}`)
                            .toBe((plain[key] ?? 0) - (incomeOf(none, {}, bridges)[key] ?? 0));
                    }
                }
            }
        });
    });

    // ---------- 通灵者 ----------

    describe("pyc 通灵者", () => {
        const def = PYC_FACTIONS.psychics!;
        const s = as("psychics", pycGame, { coins: 10, power: [0, 5, 7] });
        const coins = (id: PowerActionId): Move => ({ t: "powerAction", id, pay: "coins" });

        it("数值：开局同官方（1 工具，银行 1、医学 1）；每轮收入 3 金币；能量行动能用金币付；没有特殊行动", () => {
            expect(def).toEqual({
                id: "psychics", start: { tools: 1 }, startScience: { banking: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0,
                income: { coins: 3 }, powerActionCoins: true,
            });
            expect(def.special).toBeUndefined();
        });
        it("收入：比官方的通灵者多 3 金币，别的一样", () => {
            const p = s.players[plains];
            const official = incomeOf(p, base.options);
            const pyc = incomeOf(p, pycGame.options);
            expect(pyc.coins).toBe((official.coins ?? 0) + 3);
            expect({ ...pyc, coins: 0 }).toEqual({ ...official, coins: 0 });
        });
        it("用金币付 7 金币行动：付 4 金币（和要花的能量一样多），能量碗不动，这一格盖上 X，算主行动", () => {
            expect(powerActionCost(s, plains, "coins7")).toEqual({ power: 4, vp: 0 });
            expect(validateMove(s, plains, coins("coins7"))).toBeNull();
            const { state, events } = applyMove(s, plains, coins("coins7"));
            expect(state.players[plains].coins).toBe(10 - 4 + 7);
            expect(state.players[plains].power).toEqual([0, 5, 7]);
            expect(state.board.powerActionsUsed).toEqual(["coins7"]);
            expect(state.turn!.mainActionDone).toBe(true);
            // 花的金币单独一条事件，不和得到的 7 金币并成 "+3"
            expect(events.filter((e) => e.type === "resources")).toEqual([
                { type: "resources", seat: plains, delta: { coins: -4 }, reason: "powerAction" },
                { type: "resources", seat: plains, delta: { coins: 7 }, reason: "powerAction" },
            ]);
        });
        it("用金币付 2 工具行动：金币 -4、工具 +2，没有能量", () => {
            const { state, events } = applyMove(s, plains, coins("tools2"));
            expect(state.players[plains].coins).toBe(6);
            expect(state.players[plains].tools).toBe(22);
            expect(events.filter((e) => e.type === "resources")).toEqual([
                { type: "resources", seat: plains, delta: { coins: -4 }, reason: "powerAction" },
                { type: "resources", seat: plains, delta: { tools: 2 }, reason: "powerAction" },
            ]);
        });
        it("开了\"无视资源\"的电脑用金币付：金币不扣，日志里也不写花了金币", () => {
            const bot = as("psychics", pycGame, { coins: 0, power: [12, 0, 0], free: { resources: true } });
            expect(validateMove(bot, plains, coins("coins7"))).toBeNull();
            const { state, events } = applyMove(bot, plains, coins("coins7"));
            expect(state.players[plains].coins).toBe(7);
            expect(events.filter((e) => e.type === "resources")).toEqual([{ type: "resources", seat: plains, delta: { coins: 7 }, reason: "powerAction" }]);
        });
        it("碗 III 一点能量都没有，也能用金币做", () => {
            const empty = as("psychics", pycGame, { coins: 10, power: [12, 0, 0] });
            expect(validateMove(empty, plains, { t: "powerAction", id: "coins7" })).toBe("insufficient-power");
            expect(validateMove(empty, plains, coins("coins7"))).toBeNull();
        });
        it("金币不够：不能做；不能一半能量一半金币（指令里只有两种付法）", () => {
            const poor = as("psychics", pycGame, { coins: 3, power: [0, 9, 3] });
            expect(validateMove(poor, plains, coins("coins7"))).toBe("insufficient-resources");
            expect(validateMove(poor, plains, { t: "powerAction", id: "coins7" })).toBe("insufficient-power");
            expect(validateMove(poor, plains, coins("scholar"))).toBeNull(); // 学者行动 3 能量：3 金币正好
        });
        it("用能量付：和以前一样", () => {
            const { state, events } = applyMove(s, plains, { t: "powerAction", id: "coins7" });
            expect(state.players[plains].coins).toBe(17);
            expect(state.players[plains].power).toEqual([4, 5, 3]);
            expect(events).toContainEqual({ type: "resources", seat: plains, delta: { coins: 7, power: -4 }, reason: "powerAction" });
        });
        it("用金币付的铲子行动：一样排一个能顺带建工坊的免费铲子决定", () => {
            const { state } = applyMove(s, plains, coins("spade1"));
            expect(state.players[plains].coins).toBe(6);
            expect(state.pending).toMatchObject([{ seat: plains, kind: "spades", spades: 1, canBuild: true }]);
        });
        it("这一格这轮有人做过了：用金币付也不行（通灵者没有\"做有人做过的行动\"的能力）", () => {
            const used = { ...s, board: { ...s.board, powerActionsUsed: ["coins7" as const] } };
            expect(validateMove(used, plains, coins("coins7"))).toBe("action-taken");
            expect(validateMove(used, plains, { t: "powerAction", id: "coins7", occupied: true, pay: "coins" })).toBe("bad-move");
        });
        it("主行动做过了、没轮到自己：不能做", () => {
            expect(validateMove({ ...s, turn: { ...s.turn!, mainActionDone: true } }, plains, coins("coins7"))).toBe("main-action-done");
            expect(validateMove(s, swamp, coins("coins7"))).toBe("not-your-turn");
        });
        it("没有特殊行动了（官方的 5 能量、洛瑞的 6 能量都没有）", () => {
            expect(validateMove(s, plains, { t: "specialAction", source: "faction" })).toBe("bad-move");
            expect(validateMove(as("psychics", base), plains, { t: "specialAction", source: "faction" })).toBeNull();
            expect(getLegalMoves(s, plains).some((m) => m.t === "specialAction" && m.source === "faction")).toBe(false);
        });
        it("能走的走法：每个付得起的能量行动多一条用金币付的", () => {
            const moves = getLegalMoves(s, plains).filter((m) => m.t === "powerAction");
            const paid = moves.filter((m) => m.t === "powerAction" && m.pay === "coins");
            expect(paid.length).toBeGreaterThan(0);
            expect(paid.every((m) => m.t === "powerAction" && m.occupied !== true)).toBe(true);
            for (const m of paid) expect(moves).toContainEqual({ t: "powerAction", id: (m as { id: string }).id });
        });
        it("别的派系、别的版本的通灵者：用金币付是不认识的指令，能走的走法里也没有", () => {
            for (const g of oldRules("psychics")) {
                const old = as("psychics", g, { coins: 10, power: [0, 5, 7] });
                expect(validateMove(old, plains, coins("coins7"))).toBe("bad-move");
                expect(getLegalMoves(old, plains).some((m) => m.t === "powerAction" && m.pay !== undefined)).toBe(false);
            }
            for (const id of ["goblins", "monks", "navigators", "illusionists", "mechas", "blessed"] as const) {
                const other = as(id, pycGame, { coins: 10, power: [0, 5, 7] });
                expect(validateMove(other, plains, coins("coins7")), id).toBe("bad-move");
                expect(getLegalMoves(other, plains).some((m) => m.t === "powerAction" && m.pay !== undefined), id).toBe(false);
            }
        });
    });

    // ---------- 僧侣 ----------

    describe("pyc 僧侣", () => {
        const def = PYC_FACTIONS.monks!;
        const choice = { planning: "plains", faction: "monks", bonusTile: "coins6" } as const;

        it("数值：开局同官方（法律 1，不放工坊放大学）；航行值 +1；9 座工坊拿能力板块", () => {
            expect(def).toEqual({
                id: "monks", start: {}, startScience: { law: 1 }, scienceChoices: 0, startAnnexes: 0,
                setup: "university", sailingBonus: 1, allWorkshopsCompetency: true,
            });
        });
        it("建立玩家：身上记着航行值 +1，航行轨的标记和官方版一样在原地", () => {
            const pyc = createPlayer(0, choice, PYC_ONLY);
            const official = createPlayer(0, choice, {});
            expect(pyc.sailingBonus).toBe(1);
            expect(pyc.sailing).toBe(official.sailing);
            expect(sailingValue(pyc)).toBe(sailingValue(official) + 1);
            expect(reachRange(pyc)).toBe(reachRange(official) + 1);
            const { sailingBonus: _bonus, ...rest } = pyc;
            expect(rest).toEqual(official); // 除了这一项，和官方版的僧侣一模一样
        });
        it("别的派系、别的版本的僧侣：身上没有这一项", () => {
            for (const rules of [{}, { enhanced: true }, { diyBalance: true, diyTiles: true }, BOTH_ON, PYC_ONLY] as FactionRules[]) {
                for (const id of ALL_FACTION_IDS) {
                    const pyc = id === "monks" && rules.diyFactions?.monks === "pyc";
                    const p = createPlayer(0, { ...choice, faction: id }, { ...rules, expansion: true } as FactionRules);
                    expect("sailingBonus" in p, `${id} ${JSON.stringify(rules)}`).toBe(pyc);
                }
            }
        });
        it("够不够得着：沼泽的 C7 和 D8 隔一格河，航行轨 0 级，有 +1 就够得着", () => {
            const monk = withPlayer(pycGame, swamp, { faction: "monks" });
            expect(isInReach(monk, swamp, "D8")).toBe(false);
            expect(isInReach(withPlayer(monk, swamp, { sailingBonus: 1 }), swamp, "D8")).toBe(true);
        });
        it("和\"河边工坊\"回合奖励板块、航行轨叠加", () => {
            const p: PlayerState = { ...pycGame.players[swamp], sailingBonus: 1, sailing: 2, bonusTile: "riverWorkshop" };
            expect(sailingValue(p)).toBe(3);
            expect(reachRange(p)).toBe(4);
        });
        it("升航行轨：还是从轨上的 0 级升到 1 级，花费、奖励和别人一样；升完航行值是 2", () => {
            const plain = as("monks", pycGame, {}, swamp);
            const monk = withPlayer(plain, swamp, { sailingBonus: 1 });
            const move: Move = { t: "advanceTrack", track: "sailing" };
            const a = applyMove(plain, swamp, move);
            const b = applyMove(monk, swamp, move);
            expect(b.events).toEqual(a.events);
            expect(b.state.players[swamp].sailing).toBe(1);
            expect(sailingValue(b.state.players[swamp])).toBe(2);
            expect({ ...b.state.players[swamp], sailingBonus: undefined }).toEqual({ ...a.state.players[swamp], sailingBonus: undefined });
        });
        it("终局最大区域：隔一格河的两座建筑，有 +1 就连成一片", () => {
            const s = withStructure(withPlayer(pycGame, swamp, { faction: "monks" }), "D8", swamp, "workshop");
            const linked = withPlayer(s, swamp, { sailingBonus: 1 });
            expect(largestArea(linked, swamp)).toBeGreaterThan(largestArea(s, swamp));
        });
        it("第一次有 9 座工坊：拿一块能力板块（和 DIY@洛瑞 的是同一项）", () => {
            const lastOne = as("monks", pycGame, { tools: 10, coins: 10, buildingsLeft: { ...base.players[plains].buildingsLeft, workshop: 1 } });
            const build: Move = { t: "terraformAndBuild", hex: "D5", spades: 1, build: true };
            const { state } = applyMove(lastOne, plains, build);
            expect(state.pending[0]).toMatchObject({ seat: plains, kind: "competency" });
            expect(state.players[plains].factionBonusUsed).toBe(true);
            expect(applyMove(withPlayer(lastOne, plains, { factionBonusUsed: true }), plains, build).state.pending).toEqual([]);
        });
    });

    // ---------- 航海家 ----------

    describe("pyc 航海家", () => {
        const def = PYC_FACTIONS.navigators!;
        // 沼泽本来就是航海家。D5 在河边，C6 的邻居；平原的人换成航海家去建
        const s = as("navigators", pycGame, { tools: 10, coins: 10 });
        const built = (hex: string, structure: "workshop" | "guild" = "workshop"): GameEvent => ({ type: "built", seat: plains, hex, structure });

        it("数值：开局同官方（法律 3）；在河边建工坊 1 分、1 金币、任选学科 1 级", () => {
            expect(def).toEqual({
                id: "navigators", start: {}, startScience: { law: 3 }, scienceChoices: 0, startAnnexes: 0,
                riverWorkshop: { vp: 1, coins: 1 }, riverWorkshopLevels: 1,
            });
        });
        it("河边的工坊：1 分、1 金币马上给，再排一个\"任选学科前进 1 级\"", () => {
            const { state, events } = factionTriggers(s, [built("D5")]);
            expect(events).toEqual([{ type: "resources", seat: plains, delta: { vp: 1, coins: 1 }, reason: "faction" }]);
            expect(state.players[plains].vp).toBe(s.players[plains].vp + 1);
            expect(state.players[plains].coins).toBe(s.players[plains].coins + 1);
            expect(state.pending).toEqual([{ id: `faction-${s.version}-0-river-level-0`, seat: plains, kind: "scienceLevels", levels: 1 }]);
        });
        it("不在河边、建的不是工坊、开局放的工坊：什么都没有", () => {
            expect(factionTriggers(s, [built("C6")]).state).toBe(s);
            expect(factionTriggers(s, [built("D5", "guild")]).state).toBe(s);
            expect(factionTriggers({ ...s, phase: "setup" }, [built("D5")]).state.pending).toEqual([]);
        });
        it("走一遍：在 D5 改 1 铲建工坊 → 选法律 → 法律 +1", () => {
            const { state } = applyMove(s, plains, { t: "terraformAndBuild", hex: "D5", spades: 1, build: true });
            const d = state.pending[0];
            expect(d).toMatchObject({ seat: plains, kind: "scienceLevels", levels: 1 });
            expect(d.id.startsWith("faction-")).toBe(true);
            expect(validateMove(state, plains, { t: "endTurn" })).not.toBeNull(); // 先选完才能结束回合
            const after = applyMove(state, plains, { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline: "law" } }).state;
            expect(after.players[plains].science.law).toBe(s.players[plains].science.law + 1);
            expect(after.pending).toEqual([]);
        });
        it("可以放弃这 1 级", () => {
            const { state } = applyMove(s, plains, { t: "terraformAndBuild", hex: "D5", spades: 1, build: true });
            const after = applyMove(state, plains, { t: "decide", id: state.pending[0].id, choice: { kind: "scienceLevels", skip: true } }).state;
            expect(after.players[plains].science).toEqual(s.players[plains].science);
            expect(after.pending).toEqual([]);
        });
        it("和自己手上别的决定并列：先选学科还是先做别的，自己挑", () => {
            const waiting: GameState = { ...s, pending: [{ id: "x-books", seat: plains, kind: "bookColor", count: 1 }, { id: "later", seat: swamp, kind: "leech", from: plains, power: 1, vpCost: 0 }] };
            const { state } = factionTriggers(waiting, [built("D5")]);
            expect(state.pending.map((d) => d.kind)).toEqual(["scienceLevels", "bookColor", "leech"]);
            expect(decisionGroup(state).map((d) => d.kind)).toEqual(["scienceLevels", "bookColor"]);
        });
        it("别的版本的航海家：只有分和金币，不排决定", () => {
            for (const g of oldRules("navigators")) {
                const { state } = factionTriggers(as("navigators", g), [built("D5")]);
                expect(state.pending).toEqual([]);
            }
        });
    });

    // ---------- 哥布林 ----------

    describe("pyc 哥布林", () => {
        const def = PYC_FACTIONS.goblins!;
        const s = as("goblins", pycGame, { tools: 10, coins: 10, power: [5, 5, 2] });
        const dug: GameEvent = { type: "terraformed", seat: plains, hex: "D5", from: "desert", to: "plains" }; // 沙漠 → 平原：1 铲
        const far: GameEvent = { type: "terraformed", seat: plains, hex: "A1", from: "forest", to: "plains" }; // 森林 → 平原：3 铲

        it("数值：开局同官方（1 工具，银行 1、工程 1）；每用一把铲子 1 能量、1 金币、任选学科 1 级", () => {
            expect(def).toEqual({
                id: "goblins", start: { tools: 1 }, startScience: { banking: 1, engineering: 1 }, scienceChoices: 0, startAnnexes: 0,
                perSpade: { power: 1, coins: 1 }, perSpadeLevels: 1,
            });
        });
        it("1 铲：1 能量、1 金币，排 1 个\"任选学科前进 1 级\"", () => {
            const { state, events } = factionTriggers(s, [dug]);
            expect(events).toEqual([{ type: "resources", seat: plains, delta: { power: 1, coins: 1 }, reason: "faction" }]);
            expect(state.players[plains].coins).toBe(11);
            expect(state.players[plains].power).toEqual([4, 6, 2]);
            expect(state.pending).toEqual([{ id: `faction-${s.version}-0-spade-level-0`, seat: plains, kind: "scienceLevels", levels: 1 }]);
        });
        it("3 铲：3 能量、3 金币，排 3 个，每个 1 级（可以选不同的学科）", () => {
            const { state, events } = factionTriggers(s, [far]);
            expect(events).toEqual([{ type: "resources", seat: plains, delta: { power: 3, coins: 3 }, reason: "faction" }]);
            expect(state.pending).toHaveLength(3);
            expect(state.pending.every((d) => d.kind === "scienceLevels" && d.levels === 1 && d.seat === plains)).toBe(true);
            expect(new Set(levelIds(state)).size).toBe(3);
        });
        it("同一步里改了两格（不该有，防万一）：编号不重", () => {
            const { state } = factionTriggers(s, [dug, far]);
            expect(new Set(levelIds(state)).size).toBe(4);
        });
        it("走一遍：改造并建造用 3 铲 → 3 个决定是一批，分别选银行、银行、医学", () => {
            // A1 是森林，离平原 3 铲；让它够得着：旁边放一座自己的工坊
            const hex = Object.keys(s.hexes).find((h) => s.hexes[h].terrain === "forest" && s.hexes[h].structure === null
                && validateMove(s, plains, { t: "terraformAndBuild", hex: h, spades: 3, build: false }) === null);
            if (hex === undefined) throw new Error("找不到够得着的森林格");
            let state = applyMove(s, plains, { t: "terraformAndBuild", hex, spades: 3, build: false }).state;
            expect(decisionGroup(state)).toHaveLength(3);
            const before = s.players[plains].science;
            for (const discipline of ["banking", "banking", "medicine"] as const) {
                state = applyMove(state, plains, { t: "decide", id: decisionGroup(state)[0].id, choice: { kind: "scienceLevels", discipline } }).state;
            }
            expect(state.pending).toEqual([]);
            expect(state.players[plains].science.banking).toBe(before.banking + 2);
            expect(state.players[plains].science.medicine).toBe(before.medicine + 1);
        });
        it("能量行动的铲子也算：用在 D5，再选学科", () => {
            const rich = as("goblins", pycGame, { tools: 10, coins: 10, power: [0, 0, 12] });
            let state = applyMove(rich, plains, { t: "powerAction", id: "spade1" }).state;
            state = applyMove(state, plains, { t: "decide", id: state.pending[0].id, choice: { kind: "spades", hex: "D5", build: false } }).state;
            expect(state.pending).toMatchObject([{ seat: plains, kind: "scienceLevels", levels: 1 }]);
            expect(state.pending[0].id).toMatch(/^faction-\d+-\d+-spade-level-0$/);
        });
        it("轮末科学奖励的铲子也算：先选完学科，才进下一轮", () => {
            // 所有人都 pass 了，科学奖励阶段，哥布林有 1 把只能改造的免费铲子
            const goblin = withPlayer(pycGame, plains, { faction: "goblins" });
            const passed: GameState = {
                ...goblin,
                phase: "scienceBonus", turn: null, nextTurnOrder: [plains, swamp, seatOf(base, "forest")],
                players: goblin.players.map((p) => ({ ...p, passed: true })),
                pending: [{ id: "science-1-x", seat: plains, kind: "spades", spades: 1, canBuild: false }],
            };
            const dugState = applyMove(passed, plains, { t: "decide", id: "science-1-x", choice: { kind: "spades", hex: "D5", build: false } }).state;
            expect(dugState.round).toBe(passed.round);
            expect(dugState.phase).toBe("scienceBonus");
            expect(dugState.pending).toMatchObject([{ seat: plains, kind: "scienceLevels", levels: 1 }]);
            const chosen = applyMove(dugState, plains, { t: "decide", id: dugState.pending[0].id, choice: { kind: "scienceLevels", discipline: "engineering" } }).state;
            expect(chosen.round).toBe(passed.round + 1);
            expect(chosen.players[plains].science.engineering).toBe(passed.players[plains].science.engineering + 1);
        });
        it("别的版本的哥布林：只有金币（洛瑞再加能量），不排决定", () => {
            for (const g of oldRules("goblins")) {
                const { state } = factionTriggers(as("goblins", g), [far]);
                expect(state.pending).toEqual([]);
            }
        });
        it("别的派系改造：什么都没有", () => {
            expect(factionTriggers(as("monks", pycGame), [far]).state.pending).toEqual([]);
            expect(factionTriggers(pycGame, [far]).events).toEqual([]);
        });
    });

    // ---------- 整局 ----------

    /**
     * 开一局选组合的 4 人局，前 4 组的派系换成 factions（原来在别的组里的换过去，7 组还是 7 个不一样的派系），
     * 4 个人依次选这 4 组，然后随机打到结束，每一步查不变量。返回最后的局面，和路上见过的事
     */
    function playOutWith(factions: OfficialFactionId[], rules: Partial<SetupOptions>, seed: number) {
        const options: SetupOptions = { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ...rules };
        let state = createGame(options, `pyc-${seed}`);
        const sets = state.board.setupSets!.map((x) => ({ ...x }));
        factions.forEach((f, i) => {
            const j = sets.findIndex((x) => x.faction === f);
            if (j >= 0) sets[j].faction = sets[i].faction;
            sets[i].faction = f;
        });
        state = { ...state, board: { ...state.board, setupSets: sets } };
        for (let i = 0; i < factions.length; i++) state = applyPickSet(state, state.pending[0].seat, sets[i].id);
        const random = randomFrom(seed);
        const seen = { coinPaid: 0, spadeLevels: 0, riverLevels: 0, steps: 0 };
        while (state.phase !== "ended") {
            if (seen.steps++ > 8000) throw new Error("走了太多步");
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            const move = pickRandomMove(state, getLegalMoves(state, seat), random);
            const before = new Set(state.pending.map((d) => d.id));
            state = applyMove(state, seat, move).state;
            expect(invariantErrors(state), `第 ${seen.steps} 步 ${JSON.stringify(move)}`).toEqual([]);
            if (move.t === "powerAction" && move.pay === "coins") seen.coinPaid++;
            for (const d of state.pending) {
                if (before.has(d.id)) continue;
                if (d.id.includes("-spade-level-")) seen.spadeLevels++;
                if (d.id.includes("-river-level-")) seen.riverLevels++;
            }
        }
        return { state, seen };
    }

    describe("整局随机对局：4 个人就用这 4 个派系", () => {
        const FOUR: OfficialFactionId[] = ["psychics", "monks", "navigators", "goblins"];
        for (const [name, rules] of [["只开 pyc", PYC_ONLY], ["两个都开", BOTH_ON], ["只开 pyc + 强化包 + 扩展", { ...PYC_ONLY, enhanced: true, expansion: true }]] as const) {
            it(`${name}：打到结束，三种新规则路上都碰到过`, () => {
                const total = { coinPaid: 0, spadeLevels: 0, riverLevels: 0 };
                for (const seed of [1, 2, 3]) {
                    const { state, seen } = playOutWith(FOUR, rules, seed);
                    expect(state.phase).toBe("ended");
                    expect(state.players.map((p) => p.faction).sort()).toEqual([...FOUR].sort());
                    expect(state.players.find((p) => p.faction === "monks")!.sailingBonus).toBe(1);
                    expect(state.players.filter((p) => p.sailingBonus !== undefined)).toHaveLength(1);
                    total.coinPaid += seen.coinPaid;
                    total.spadeLevels += seen.spadeLevels;
                    total.riverLevels += seen.riverLevels;
                }
                expect(total.coinPaid).toBeGreaterThan(0);
                expect(total.spadeLevels).toBeGreaterThan(0);
                expect(total.riverLevels).toBeGreaterThan(0);
            }, 120_000);
        }
        it("同样 4 个派系、不开 DIY@pyc：一条用金币付的都没有，也没有这两种决定", () => {
            for (const rules of [{}, { diyBalance: true, diyTiles: true }]) {
                const { state, seen } = playOutWith(FOUR, rules, 7);
                expect(state.phase).toBe("ended");
                expect(seen).toMatchObject({ coinPaid: 0, spadeLevels: 0, riverLevels: 0 });
                expect(state.players.every((p) => p.sailingBonus === undefined)).toBe(true);
            }
        }, 120_000);
    });
});

describe("第 3b 步：猫人族、蜥蜴、城市规划师（建筑能量值每到 N 的倍数、那一次范围 +N）", () => {
    // "DIY@pyc"第 3b 步：新规则 F（建筑能量值合计每到 N 的倍数，拿派系奖励）、G（那一次的铲子和免费工坊可达范围 +N），
    // 做完猫人族、蜥蜴、城市规划师。每一种都另外查一遍：没有这一项的派系（官方、强化包、DIY@洛瑞）和以前一样

    // 3 人局：沼泽（座位 0）C7、A10 两座工坊；平原（座位 1）C6、E1；森林（座位 2）B6、I1
    const base = readyGame();
    const plains = seatOf(base, "plains");
    const swamp = seatOf(base, "swamp");
    const withRules = (s: GameState, rules: Partial<SetupOptions>): GameState => {
        const { diyFactions: _old, ...rest } = s.options;
        return { ...s, options: { ...rest, ...rules } };
    };
    const pycGame = withRules(base, PYC_ONLY);
    /** 官方版、强化包、DIY@洛瑞、两个都开但这个派系选洛瑞 */
    const oldRules = (id: OfficialFactionId): GameState[] => [
        base,
        withRules(base, { enhanced: true }),
        withDiyTiles(base),
        withRules(base, { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: true, pyc: true, picks: { [id]: "luorui" } })! }),
    ];
    /** 轮到 seat，换成 faction，资源给够 */
    const as = (faction: FactionId, s: GameState, overrides: Partial<PlayerState> = {}, seat = plains): GameState =>
        withPlayer(turnOf(s, seat), seat, { faction, coins: 30, tools: 20, power: [2, 4, 2], ...overrides });
    /** 在 hex 上放 seat 的一座 type（neutral / annex 可选） */
    const put = (s: GameState, hex: HexId, seat: number, type: StructureType, more: { neutral?: boolean; annex?: boolean } = {}): GameState => ({
        ...s,
        hexes: { ...s.hexes, [hex]: { ...s.hexes[hex], structure: { owner: seat, type, neutral: more.neutral ?? false, annex: more.annex ?? false, city: null } } },
    });
    /** 空的格子（不在 skip 里），从版图上按顺序取 */
    const emptyHexes = (s: GameState, n: number, skip: HexId[] = []): HexId[] =>
        Object.keys(s.hexes).filter((h) => s.hexes[h].structure === null && !skip.includes(h)).slice(0, n);
    /** 平原玩家的建筑能量值合计凑到 total：在空格子上补工坊（已有 C6、E1 两座工坊 = 2） */
    const powered = (s: GameState, total: number): GameState => {
        let t = s;
        for (const h of emptyHexes(s, total - buildingPowerTotal(s, plains))) t = put(t, h, plains, "workshop");
        return t;
    };
    const kinds = (ds: Decision[]) => ds.map((d) => d.kind);

    describe("数值", () => {
        it("猫人族：开局同官方（银行 1、医学 1），2 个附楼；每到 7 的倍数学科 3 次、1 本书；组城没有奖励", () => {
            expect(PYC_FACTIONS.felines).toEqual({
                id: "felines", start: {}, startScience: { banking: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 2,
                milestone: { every: 7, reward: { levels: 3, books: 1 } },
            });
        });
        it("蜥蜴：开局自选学科 2 次，2 个附楼；每到 7 的倍数 1 把免费铲子和免费工坊，范围 +1；组城没有奖励", () => {
            expect(PYC_FACTIONS.lizards).toEqual({
                id: "lizards", start: {}, startScience: {}, scienceChoices: 2, startAnnexes: 2,
                milestone: { every: 7, reward: { spadeAndWorkshop: true, reach: 1 } },
            });
        });
        it("城市规划师：开局同官方（法律 1、银行 1），2 个附楼；每到 7 的倍数 3 能量，工坊升行会或学校降行会（不得分）；组城没有奖励", () => {
            expect(PYC_FACTIONS.urbaneers).toEqual({
                id: "urbaneers", start: {}, startScience: { law: 1, banking: 1 }, scienceChoices: 0, startAnnexes: 2,
                milestone: { every: 7, reward: { power: 3, freeGuild: true, schoolGuildVp: 0 } },
            });
        });
        it("建立玩家：手上 2 个附楼，身上没有 milestones（第一次拿到时才写）", () => {
            for (const faction of ["felines", "lizards", "urbaneers"] as const) {
                const p = createPlayer(0, { planning: "plains", faction, bonusTile: "coins6" }, { ...PYC_ONLY, expansion: true } as never);
                expect(p.annexes, faction).toBe(2);
                expect("milestones" in p).toBe(false);
            }
        });
        it("这一步做完，pyc 表里有前几步的 6 个和这 3 个；两个都开时这 3 个默认 pyc", () => {
            for (const id of ["felines", "goblins", "illusionists", "lizards", "mechas", "monks", "navigators", "psychics", "urbaneers"] as const) {
                expect(PYC_FACTIONS[id], id).toBeDefined();
            }
            for (const id of ["felines", "lizards", "urbaneers"] as const) expect(BOTH_ON.diyFactions![id]).toBe("pyc");
        });
        it("官方、强化包、DIY@洛瑞 的派系都没有 milestone；组城奖励没有 reach", () => {
            for (const id of Object.keys(FACTIONS) as OfficialFactionId[]) {
                for (const rules of [{}, { enhanced: true }, { diyBalance: true }, { diyBalance: true, diyTiles: true }]) {
                    const def = factionDef(id, rules);
                    expect(def.milestone, id).toBeUndefined();
                    expect(def.city?.reach, id).toBeUndefined();
                }
            }
        });
    });

    describe("建筑能量值合计", () => {
        it("工坊 1、行会 2、宫殿 3；附楼 +1；中立建筑也算；别人的不算", () => {
            expect(buildingPowerTotal(base, plains)).toBe(2); // C6、E1 两座工坊
            let s = put(base, "D5", plains, "guild");
            expect(buildingPowerTotal(s, plains)).toBe(4);
            s = put(s, "C6", plains, "palace", { annex: true });
            expect(buildingPowerTotal(s, plains)).toBe(4 - 1 + 4);
            s = put(s, "D6", plains, "tower", { neutral: true });
            expect(buildingPowerTotal(s, plains)).toBe(9);
            expect(buildingPowerTotal(s, swamp)).toBe(2);
        });
    });

    describe("milestones：每到 7 的倍数给一次", () => {
        const felines = as("felines", pycGame);
        it("6：没有", () => {
            const s = powered(felines, 6);
            expect(milestones(s)).toEqual({ state: s, events: [] });
        });
        it("7：事件、马上给的书、3 个学科前进 + 选书的颜色，记下拿到第 1 个", () => {
            const s = powered(felines, 7);
            const { state, events } = milestones(s);
            expect(events).toEqual([
                { type: "milestone", seat: plains, value: 7 },
                { type: "resources", seat: plains, delta: { books: { gray: 1 } }, reason: "faction" },
            ]);
            const id = `faction-${s.version}-milestone-1`;
            expect(state.pending).toEqual([
                { id: `${id}-level-0`, seat: plains, kind: "scienceLevels", levels: 1 },
                { id: `${id}-level-1`, seat: plains, kind: "scienceLevels", levels: 1 },
                { id: `${id}-level-2`, seat: plains, kind: "scienceLevels", levels: 1 },
                { id: `${id}-books`, seat: plains, kind: "bookColor", count: 1 },
            ]);
            expect(state.players[plains].milestones).toBe(1);
        });
        it("拿过的不再给：还是 7、到了 13 都没有；14 给第 2 个", () => {
            const once = milestones(powered(felines, 7)).state;
            const cleared = { ...once, pending: [] };
            expect(milestones(cleared).events).toEqual([]);
            expect(milestones(powered(cleared, 13)).events).toEqual([]);
            const { events, state } = milestones(powered(cleared, 14));
            expect(events[0]).toEqual({ type: "milestone", seat: plains, value: 14 });
            expect(state.players[plains].milestones).toBe(2);
            expect(state.pending[0].id).toBe(`faction-${cleared.version}-milestone-2-level-0`);
        });
        it("一步跨过两个（6 → 15）：7、14 各给一次，编号不重", () => {
            const { events, state } = milestones(powered(felines, 15));
            expect(events.filter((e) => e.type === "milestone")).toEqual([
                { type: "milestone", seat: plains, value: 7 }, { type: "milestone", seat: plains, value: 14 },
            ]);
            expect(state.pending).toHaveLength(8);
            expect(new Set(state.pending.map((d) => d.id)).size).toBe(8);
            expect(state.players[plains].milestones).toBe(2);
        });
        it("合计变少（降级）再升回来：不重复给", () => {
            const s = withPlayer(powered(felines, 6), plains, { milestones: 1 }); // 以前到过 7，现在掉到 6
            expect(milestones(powered(s, 7)).events).toEqual([]);
        });
        it("排在队列最前面，和这个人别的决定并列", () => {
            const s: GameState = {
                ...powered(felines, 7),
                pending: [
                    { id: "x-books", seat: plains, kind: "bookColor", count: 1 },
                    { id: "later", seat: swamp, kind: "leech", from: plains, power: 1, vpCost: 0 },
                ],
            };
            const { state } = milestones(s);
            expect(kinds(state.pending)).toEqual(["scienceLevels", "scienceLevels", "scienceLevels", "bookColor", "bookColor", "leech"]);
            expect(decisionGroup(state)).toHaveLength(5);
        });
        it("开局摆放时、游戏结束以后不查", () => {
            for (const phase of ["setup", "ended"] as const) {
                const s = { ...powered(felines, 7), phase };
                expect(milestones(s)).toEqual({ state: s, events: [] });
            }
        });
        it("没有这项能力的派系：合计多少都没有（官方、强化包、DIY@洛瑞 的猫人族、蜥蜴、城市规划师，pyc 的别的派系）", () => {
            for (const id of ["felines", "lizards", "urbaneers"] as const) {
                for (const g of oldRules(id)) {
                    const s = powered(as(id, g), 15);
                    expect(milestones(s), `${id}`).toEqual({ state: s, events: [] });
                }
            }
            for (const id of ["goblins", "monks", "illusionists", "blessed"] as const) {
                const s = powered(as(id, pycGame), 15);
                expect(milestones(s), id).toEqual({ state: s, events: [] });
            }
        });
    });

    describe("走一遍（applyMove）", () => {
        it("猫人族建第 7 点：先付钱建好，再排奖励；选完 3 次学科、书的颜色才能结束回合", () => {
            // 合计 6，C6 旁边 D5（沙漠）改 1 铲建工坊就是 7
            let s = powered(as("felines", pycGame), 6);
            s = applyMove(s, plains, { t: "terraformAndBuild", hex: "D5", spades: 1, build: true }).state;
            expect(s.players[plains].milestones).toBe(1);
            expect(kinds(decisionGroup(s))).toEqual(["scienceLevels", "scienceLevels", "scienceLevels", "bookColor"]);
            expect(validateMove(s, plains, { t: "endTurn" })).not.toBeNull();
            for (const discipline of ["law", "law", "engineering"] as const) {
                const d = decisionGroup(s).find((x) => x.kind === "scienceLevels")!;
                s = applyMove(s, plains, { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline } }).state;
            }
            const book = s.pending[0];
            s = applyMove(s, plains, { t: "decide", id: book.id, choice: { kind: "bookColor", books: { medicine: 1 } } }).state;
            expect(s.pending).toEqual([]);
            expect(validateMove(s, plains, { t: "endTurn" })).toBeNull();
        });
        it("放附楼也算：合计 6，放一个附楼到 7", () => {
            const s = powered(as("felines", pycGame), 6);
            const { state, events } = applyMove(s, plains, { t: "placeAnnex", hex: "C6" });
            expect(events).toContainEqual({ type: "milestone", seat: plains, value: 7 });
            expect(state.players[plains].annexes).toBe(s.players[plains].annexes - 1);
        });
        it("官方版的猫人族照样建第 7 点：什么都没有", () => {
            const s = powered(as("felines", base), 6);
            const { state, events } = applyMove(s, plains, { t: "terraformAndBuild", hex: "D5", spades: 1, build: true });
            expect(events.some((e) => e.type === "milestone")).toBe(false);
            expect(state.pending).toEqual([]);
            expect("milestones" in state.players[plains]).toBe(false);
        });
    });

    describe("pyc 蜥蜴：铲子和免费工坊范围 +1，可以不在同一格", () => {
        // 沼泽（座位 0）换成蜥蜴：C7、A10 两座工坊。航行 0 时 E8（森林，离沼泽 2 铲）、D8（沼泽）要隔一格河，够不着；范围 +1 就够得着
        const lizard = as("lizards", pycGame, {}, swamp);
        const reward = (s: GameState) => milestones(powered7(s)).state;
        const powered7 = (s: GameState): GameState => {
            let t = s;
            for (const h of emptyHexes(s, 5, ["D8", "E8", "D7", "E7", "D9", "E9"])) t = put(t, h, swamp, "workshop");
            return t;
        };
        it("拿到的铲子决定带 reach 1、能顺带建、免费工坊", () => {
            const s = reward(lizard);
            expect(buildingPowerTotal(powered7(lizard), swamp)).toBe(7);
            expect(s.pending).toEqual([
                { id: `faction-${lizard.version}-milestone-1-spade`, seat: swamp, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true, reach: 1 },
            ]);
        });
        it("够得着的范围 +1：E8 平常够不着，这一次够得着", () => {
            const s = reward(lizard);
            expect(isInReach(s, swamp, "E8")).toBe(false);
            expect(isInReach(s, swamp, "E8", 1)).toBe(true);
            const id = s.pending[0].id;
            expect(validateMove(s, swamp, { t: "decide", id, choice: { kind: "spades", hex: "E8", build: false, use: 1 } })).toBeNull();
            // 同样的决定去掉 reach（就是官方蜥蜴组城的那一次）：够不着
            const plain = { ...s, pending: [{ ...s.pending[0], reach: undefined }] as Decision[] };
            expect(validateMove(plain, swamp, { t: "decide", id, choice: { kind: "spades", hex: "E8", build: false, use: 1 } })).toBe("not-in-reach");
        });
        it("铲子用在 E8，免费工坊建在另一格 D8（也只有 +1 才够得着）", () => {
            let s = reward(lizard);
            s = applyMove(s, swamp, { t: "decide", id: s.pending[0].id, choice: { kind: "spades", hex: "E8", build: false, use: 1 } }).state;
            const rest = s.pending[0];
            expect(rest).toMatchObject({ kind: "spades", spades: 0, freeWorkshop: true, reach: 1, seat: swamp });
            const coins = s.players[swamp].coins;
            s = applyMove(s, swamp, { t: "decide", id: rest.id, choice: { kind: "spades", hex: "D8", build: true } }).state;
            expect(s.hexes.D8.structure).toMatchObject({ owner: swamp, type: "workshop" });
            expect(s.players[swamp].coins).toBe(coins); // 免费
            expect(s.hexes.E8.terrain).not.toBe(base.hexes.E8.terrain); // 改了 1 铲
        });
        it("放弃铲子，免费工坊还留着", () => {
            let s = reward(lizard);
            s = applyMove(s, swamp, { t: "decide", id: s.pending[0].id, choice: { kind: "spades", skip: true } }).state;
            expect(s.pending[0]).toMatchObject({ kind: "spades", spades: 0, freeWorkshop: true, reach: 1 });
        });
        it("官方、DIY@洛瑞 的蜥蜴组城那一次：决定还是原来的样子，没有 reach（12-15：洛瑞版多了二选一的 anyHome）", () => {
            for (const [g, more] of [[base, {}], [withDiyTiles(base), { anyHome: true }]] as const) {
                const s = withPlayer(g, swamp, { faction: "lizards" });
                const { state } = factionCityRewards({ ...s, pending: [] }, swamp, -1, "city-test");
                const spade = state.pending.find((d) => d.kind === "spades")!;
                expect(spade).toEqual({ id: "city-test-spade", seat: swamp, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true, ...more });
            }
        });
        it("pyc 蜥蜴组成城市：没有派系奖励了", () => {
            const s = withPlayer(pycGame, swamp, { faction: "lizards" });
            expect(factionCityRewards({ ...s, pending: [] }, swamp, -1, "city-test")).toEqual({ state: { ...s, pending: [] }, events: [] });
        });
    });

    describe("pyc 城市规划师：3 能量，工坊升行会或学校降行会（不得分）", () => {
        const urb = as("urbaneers", pycGame);
        it("马上 3 能量，排一个升行会的决定（学校也能选，得 0 分）", () => {
            const s = powered(urb, 7);
            const { state, events } = milestones(s);
            expect(events).toEqual([
                { type: "milestone", seat: plains, value: 7 },
                { type: "resources", seat: plains, delta: { power: 3 }, reason: "faction" },
            ]);
            expect(state.pending).toEqual([{ id: `faction-${s.version}-milestone-1-guild`, seat: plains, kind: "upgradeWorkshop", schoolVp: 0 }]);
        });
        it("把学校降成行会：不得分，不写得分的事件；学校回规划板、行会少一座", () => {
            let s = put(powered(urb, 5), "D5", plains, "school"); // 5 + 2 = 7
            s = milestones(s).state;
            const before = s.players[plains];
            const { state, events } = applyMove(s, plains, { t: "decide", id: s.pending[0].id, choice: { kind: "upgradeWorkshop", hex: "D5" } });
            expect(state.hexes.D5.structure!.type).toBe("guild");
            expect(state.players[plains].vp).toBe(before.vp);
            expect(events.some((e) => e.type === "resources" && e.reason === "faction")).toBe(false);
            expect(state.players[plains].buildingsLeft.school).toBe(before.buildingsLeft.school + 1);
            expect(state.players[plains].buildingsLeft.guild).toBe(before.buildingsLeft.guild - 1);
        });
        it("把工坊升成行会：合计 +1，可能又到下一个倍数", () => {
            let s = withPlayer(powered(urb, 13), plains, { milestones: 1 });
            s = { ...s, pending: [{ id: "u-guild", seat: plains, kind: "upgradeWorkshop", schoolVp: 0 }] };
            const { state, events } = applyMove(s, plains, { t: "decide", id: "u-guild", choice: { kind: "upgradeWorkshop", hex: "C6" } });
            expect(events).toContainEqual({ type: "milestone", seat: plains, value: 14 });
            expect(state.pending[0]).toMatchObject({ kind: "upgradeWorkshop", schoolVp: 0 });
        });
    });

    // ---------- 整局 ----------

    /** 4 人局选组合，前 4 组的派系换成 factions，随机打到结束，每一步查不变量；数路上碰到的 */
    function playOutWith(factions: OfficialFactionId[], rules: Partial<SetupOptions>, seed: number) {
        const options: SetupOptions = { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ...rules };
        let state = createGame(options, `pyc3-${seed}`);
        const sets = state.board.setupSets!.map((x) => ({ ...x }));
        factions.forEach((f, i) => {
            const j = sets.findIndex((x) => x.faction === f);
            if (j >= 0) sets[j].faction = sets[i].faction;
            sets[i].faction = f;
        });
        state = { ...state, board: { ...state.board, setupSets: sets } };
        for (let i = 0; i < factions.length; i++) state = applyPickSet(state, state.pending[0].seat, sets[i].id);
        const random = randomFrom(seed);
        const seen = { milestones: 0, steps: 0 };
        while (state.phase !== "ended") {
            if (seen.steps++ > 8000) throw new Error("走了太多步");
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            const move = pickRandomMove(state, getLegalMoves(state, seat), random);
            const result = applyMove(state, seat, move);
            state = result.state;
            expect(invariantErrors(state), `第 ${seen.steps} 步 ${JSON.stringify(move)}`).toEqual([]);
            seen.milestones += result.events.filter((e: GameEvent) => e.type === "milestone").length;
        }
        return { state, seen };
    }

    describe("整局随机对局：猫人族、蜥蜴、城市规划师 + 一个别的派系", () => {
        const FOUR: OfficialFactionId[] = ["felines", "lizards", "urbaneers", "goblins"];
        for (const [name, rules] of [["只开 pyc（开扩展）", { ...PYC_ONLY, expansion: true }], ["两个都开 + 强化包（开扩展）", { ...BOTH_ON, enhanced: true, expansion: true }]] as const) {
            it(`${name}：打到结束，路上到过 7 的倍数`, () => {
                let total = 0;
                for (const seed of [1, 2, 3]) {
                    const { state, seen } = playOutWith(FOUR, rules, seed);
                    expect(state.phase).toBe("ended");
                    total += seen.milestones;
                    for (const p of state.players) {
                        if (p.faction === "goblins") expect("milestones" in p).toBe(false);
                    }
                }
                expect(total).toBeGreaterThan(0);
            }, 120_000);
        }
        it("同样的派系、不开 DIY@pyc（官方、DIY@洛瑞）：一次都没有", () => {
            for (const rules of [{ expansion: true }, { diyBalance: true, diyTiles: true, expansion: true }]) {
                const { state, seen } = playOutWith(FOUR, rules, 7);
                expect(state.phase).toBe("ended");
                expect(seen.milestones).toBe(0);
                expect(state.players.every((p) => !("milestones" in p))).toBe(true);
            }
        }, 120_000);
    });
});

describe("第 4 步：圣者、奥马尔、河流守卫（特殊行动拿学科奖励、pass 时中立建筑二选一、收入看桥两头）", () => {
    // "DIY@pyc"第 4 步：新规则 D（派系特殊行动立刻拿学科奖励，轮末不拿）、E（pass 时每座中立建筑二选一）、
    // H（收入看自己的桥两头的建筑），做完圣者、奥马尔、河流守卫。12 个 pyc 派系齐了。
    // 每一种都另外查一遍：没有这一项的派系（官方、强化包、DIY@洛瑞）和以前一样

    // 3 人局：沼泽（座位 0）C7、A10；平原（座位 1）C6、E1；森林（座位 2，官方圣者）B6、I1
    const base = readyGame();
    const plains = seatOf(base, "plains");
    const swamp = seatOf(base, "swamp");
    const forest = seatOf(base, "forest");
    const withRules = (s: GameState, rules: Partial<SetupOptions>): GameState => {
        const { diyFactions: _old, ...rest } = s.options;
        return { ...s, options: { ...rest, ...rules } };
    };
    const pycGame = withRules(base, PYC_ONLY);
    /** 官方版、强化包、DIY@洛瑞，洛瑞也改了的派系再加"两个都开但这个派系选洛瑞"（河流守卫洛瑞没改，两个都开时一定是 pyc） */
    const oldRules = (id: OfficialFactionId): GameState[] => [
        base,
        withRules(base, { enhanced: true }),
        withDiyTiles(base),
        ...(diyFactionIds("luorui").includes(id)
            ? [withRules(base, { diyBalance: true, diyTiles: true, diyFactions: diyFactionsOf({ luorui: true, pyc: true, picks: { [id]: "luorui" } })! })]
            : []),
    ];
    /** 轮到 seat，换成 faction，资源给够 */
    const as = (faction: FactionId, s: GameState, overrides: Partial<PlayerState> = {}, seat = plains): GameState =>
        withPlayer(turnOf(s, seat), seat, { faction, coins: 30, tools: 20, power: [2, 4, 6], ...overrides });
    /** 这一轮（或第 round 轮）的回合计分板块换成 id */
    const withRoundTile = (s: GameState, id: RoundScoreId, round = s.round): GameState => {
        const roundScores = [...s.board.roundScores];
        roundScores[round - 1] = id;
        return { ...s, board: { ...s.board, roundScores } };
    };
    const put = (s: GameState, hex: HexId, seat: number, type: StructureType, neutral = false): GameState => ({
        ...s,
        hexes: { ...s.hexes, [hex]: { ...s.hexes[hex], structure: { owner: seat, type, neutral, annex: false, city: null } } },
    });
    const special = (round?: number): Move => (round === undefined ? { t: "specialAction", source: "faction" } : { t: "specialAction", source: "faction", round });

    describe("12 个 pyc 派系齐了", () => {
        it("PYC_FACTIONS 就是 PDF 里的 12 个，鼹鼠、发明家、哲学家、贵族、蜻蜓人、未来人不在里面", () => {
            expect(diyFactionIds("pyc").sort()).toEqual([
                "blessed", "felines", "goblins", "illusionists", "lizards", "mechas", "monks", "navigators", "omar", "psychics", "riverguards", "urbaneers",
            ]);
        });
        it("两个都开：这 3 个默认 pyc；河流守卫只有 pyc 改了，用 pyc", () => {
            expect(BOTH_ON.diyFactions!.blessed).toBe("pyc");
            expect(BOTH_ON.diyFactions!.omar).toBe("pyc");
            expect(BOTH_ON.diyFactions!.riverguards).toBe("pyc");
        });
        it("官方、强化包、DIY@洛瑞 的 18 个派系都没有这 3 项", () => {
            for (const id of ALL_FACTION_IDS) {
                for (const rules of [{}, { enhanced: true }, { diyBalance: true }, { diyBalance: true, diyTiles: true }]) {
                    const def = factionDef(id, rules);
                    expect(def.scienceBonusAction, id).toBeUndefined();
                    expect(def.passPerNeutral, id).toBeUndefined();
                    expect(def.bridgeEndIncome, id).toBeUndefined();
                }
            }
        });
    });

    // ---------- 圣者 ----------

    describe("pyc 圣者：派系特殊行动立刻拿学科奖励（当作高 4 级），轮末不拿", () => {
        const def = PYC_FACTIONS.blessed!;
        // 森林（座位 2）本来就是圣者，四门学科各 1 级
        const blessed = (s: GameState, overrides: Partial<PlayerState> = {}) => as("blessed", s, overrides, forest);

        it("数值：开局四门学科各 1 级；特殊行动按高 4 级算；没有轮末的 +3、没有官方那种特殊行动", () => {
            expect(def).toEqual({
                id: "blessed", start: {}, startScience: { banking: 1, law: 1, engineering: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0,
                scienceBonusAction: { levels: 4 },
            });
        });
        it("法律 2 级 + 4 = 6 级，回合计分板块\"工坊 / 法律每 3 级 1 学者\"：2 学者；算主行动，这轮用过了", () => {
            const s = withRoundTile(blessed(pycGame, { science: { banking: 1, law: 2, engineering: 1, medicine: 1 } }), "workshopLaw");
            expect(validateMove(s, forest, special())).toBeNull();
            const { state, events } = applyMove(s, forest, special());
            expect(state.players[forest].scholars).toBe(s.players[forest].scholars + 2);
            expect(events).toContainEqual({ type: "resources", seat: forest, delta: { scholars: 2 }, reason: "scienceBonus" });
            expect(state.turn!.mainActionDone).toBe(true);
            expect(state.players[forest].specialsUsed).toContain("faction");
            expect(validateMove(turnOf({ ...state, pending: [] }, forest), forest, special())).toBe("action-taken");
        });
        it("和 scienceBonusOf 一样算（同一轮、高 4 级）", () => {
            // 法律 1 + 4 = 5 级，"行会 / 法律每 3 级 1 本书"：1 本任选颜色的书
            const s = withRoundTile(blessed(pycGame, { science: { banking: 1, law: 1, engineering: 1, medicine: 1 } }), "guildLaw");
            expect(scienceBonusOf(s, forest, s.round, 4)).toEqual({ gain: { books: { gray: 1 } }, spades: 0 });
            const { state } = applyMove(s, forest, special());
            expect(state.pending).toMatchObject([{ seat: forest, kind: "bookColor", count: 1 }]); // 任选颜色的书照常排选颜色
        });
        it("铲子：行动阶段的铲子，能顺带建工坊、缺的能付工具补", () => {
            // 医学 4 + 4 = 8，"行会 / 医学每 4 级 1 铲"：2 把铲子
            const s = withRoundTile(blessed(pycGame, { science: { banking: 1, law: 1, engineering: 1, medicine: 4 } }), "guildMedicine");
            const { state } = applyMove(s, forest, special());
            expect(state.pending).toEqual([{ id: `special-${s.version}`, seat: forest, kind: "spades", spades: 2, canBuild: true }]);
        });
        it("第 1~5 轮不能写 round；第 6 轮一定要写 1~5，拿的是那一轮的", () => {
            const s = withRoundTile(blessed(pycGame), "workshopLaw");
            expect(validateMove(s, forest, special(1))).toBe("bad-move");
            const r6 = withRoundTile({ ...blessed(pycGame, { science: { banking: 1, law: 5, engineering: 1, medicine: 1 } }), round: LAST_ROUND }, "workshopLaw", 3);
            expect(validateMove(r6, forest, special())).toBe("bad-move");
            for (const bad of [0, 6, 7, 2.5, -1]) expect(validateMove(r6, forest, special(bad)), String(bad)).toBe("bad-move");
            expect(validateMove(r6, forest, special(3))).toBeNull();
            // 第 3 轮是"工坊 / 法律每 3 级 1 学者"：法律 5 + 4 = 9 级，3 学者
            const { state } = applyMove(r6, forest, special(3));
            expect(state.players[forest].scholars).toBe(r6.players[forest].scholars + 3);
        });
        it("能走的走法：第 6 轮列出 1~5 轮各一条", () => {
            const r6 = { ...blessed(pycGame), round: LAST_ROUND };
            const moves = getLegalMoves(r6, forest).filter((m) => m.t === "specialAction" && m.source === "faction");
            expect(moves).toEqual([1, 2, 3, 4, 5].map((round) => special(round)));
            expect(getLegalMoves(blessed(pycGame), forest).filter((m) => m.t === "specialAction" && m.source === "faction")).toEqual([special()]);
        });
        it("轮末学科奖励：pyc 圣者不拿，别人照常；官方圣者照常（高 3 级）", () => {
            const allPassed = (s: GameState): GameState => ({
                ...s, turn: null, nextTurnOrder: [forest, plains, swamp], players: s.players.map((p) => ({ ...p, passed: true })),
            });
            const s = allPassed(withRoundTile(withPlayer(pycGame, forest, { faction: "blessed" }), "schoolBanking")); // 银行每 1 级 1 金币
            const { events } = endActions(s);
            expect(events.some((e) => e.type === "resources" && e.seat === forest)).toBe(false);
            expect(events.some((e) => e.type === "resources" && e.seat !== forest && e.reason === "scienceBonus")).toBe(true);
            const official = endActions(allPassed(withRoundTile(base, "schoolBanking")));
            expect(official.events).toContainEqual({ type: "resources", seat: forest, delta: { coins: base.players[forest].science.banking + 3 }, reason: "scienceBonus" });
        });
        it("别的派系、别的版本的圣者：派系特殊行动做不了，写 round 也不认", () => {
            for (const g of oldRules("blessed")) {
                const s = blessed(g);
                expect(validateMove(s, forest, special())).toBe("bad-move");
                expect(validateMove({ ...s, round: LAST_ROUND }, forest, special(2))).toBe("bad-move");
            }
            // 有别的派系特殊行动的（哲学家）、宫殿、回合奖励板块的特殊行动带 round：不认
            const philo = as("philosophers", base);
            expect(validateMove(philo, plains, special())).toBeNull();
            expect(validateMove(philo, plains, special(1))).toBe("bad-move");
            expect(validateMove({ ...philo, round: LAST_ROUND }, plains, special(1))).toBe("bad-move");
            const bonus: Move = { t: "specialAction", source: `bonus:${philo.players[plains].bonusTile}`, round: 1 };
            expect(validateMove(philo, plains, bonus)).not.toBeNull();
        });
    });

    // ---------- 奥马尔 ----------

    describe("pyc 奥马尔：pass 时每座自己的中立建筑 1 分或 1 金币", () => {
        const def = PYC_FACTIONS.omar!;
        const tiles = base.board.bonusTiles.map((t) => t.id);
        const pass = (s: GameState): Move => ({ t: "pass", bonusTile: s.round === LAST_ROUND ? null : tiles[0] });
        /** 平原换成奥马尔，D5、D6 放两座自己的中立建筑 */
        const omar = (g: GameState) => put(put(as("omar", g), "D5", plains, "tower", true), "D6", plains, "monument", true);

        it("数值：开局同官方（银行 1、工程 1，多放一座中立塔，收入 2 能量 2 金币）；pass 时 1 分或 1 金币", () => {
            expect(def).toEqual({
                id: "omar", start: {}, startScience: { banking: 1, engineering: 1 }, scienceChoices: 0, startAnnexes: 0,
                setup: "tower", income: { power: 2, coins: 2 }, passPerNeutral: [{ vp: 1 }, { coins: 1 }],
            });
            expect(factionDef("omar", PYC_ONLY).swapTowerOnUniversity).toBeUndefined(); // 洛瑞版的对调没有
        });
        it("2 座中立建筑：pass 以后排一个决定，2 份各挑一样", () => {
            const s = omar(pycGame);
            const { state } = applyMove(s, plains, pass(s));
            expect(state.pending).toEqual([
                { id: `faction-${s.version}-pass-neutral`, seat: plains, kind: "split", count: 2, options: [{ vp: 1 }, { coins: 1 }] },
            ]);
            expect(getLegalMoves(state, plains)).toEqual([0, 1, 2].map((first) => ({ t: "decide", id: state.pending[0].id, choice: { kind: "split", first } })));
        });
        it("1 份拿分、1 份拿金币：1 分、1 金币，一条资源事件", () => {
            const s = applyMove(omar(pycGame), plains, pass(omar(pycGame))).state;
            const before = s.players[plains];
            const { state, events } = applyMove(s, plains, { t: "decide", id: s.pending[0].id, choice: { kind: "split", first: 1 } });
            expect(state.players[plains].vp).toBe(before.vp + 1);
            expect(state.players[plains].coins).toBe(before.coins + 1);
            expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 1, coins: 1 }, reason: "faction" });
            expect(state.pending.filter((d) => d.seat === plains)).toEqual([]);
        });
        it("全拿分、全拿金币都行；超出范围、不是整数不行", () => {
            const s = applyMove(omar(pycGame), plains, pass(omar(pycGame))).state;
            const id = s.pending[0].id;
            const at = (first: number) => applyMove(s, plains, { t: "decide", id, choice: { kind: "split", first } }).state.players[plains];
            expect(at(2).vp - s.players[plains].vp).toBe(2);
            expect(at(0).coins - s.players[plains].coins).toBe(2);
            for (const bad of [-1, 3, 1.5]) {
                expect(validateMove(s, plains, { t: "decide", id, choice: { kind: "split", first: bad } }), String(bad)).toBe("invalid-choice");
            }
            expect(validateMove(s, swamp, { t: "decide", id, choice: { kind: "split", first: 1 } })).not.toBeNull();
        });
        it("只算自己的中立建筑：自己的普通建筑、别人的中立建筑不算；一座都没有不排决定", () => {
            let s = put(as("omar", pycGame), "D5", swamp, "tower", true);
            expect(applyMove(s, plains, pass(s)).state.pending).toEqual([]);
            s = put(s, "D6", plains, "tower", true);
            expect(applyMove(s, plains, pass(s)).state.pending[0]).toMatchObject({ kind: "split", count: 1 });
        });
        it("第 6 轮 pass 也给", () => {
            const s = { ...omar(pycGame), round: LAST_ROUND };
            expect(applyMove(s, plains, pass(s)).state.pending[0]).toMatchObject({ kind: "split", count: 2 });
        });
        it("别的版本的奥马尔、别的派系：pass 时没有这个决定", () => {
            for (const g of oldRules("omar")) {
                const s = omar(g);
                expect(applyMove(s, plains, pass(s)).state.pending.some((d) => d.kind === "split")).toBe(false);
            }
            const s = put(as("goblins", pycGame), "D5", plains, "tower", true);
            expect(applyMove(s, plains, pass(s)).state.pending).toEqual([]);
        });
    });

    // ---------- 河流守卫 ----------

    describe("pyc 河流守卫：收入看自己的桥两头的建筑，每种一次", () => {
        const def = PYC_FACTIONS.riverguards!;
        /** 平原换成河流守卫 */
        const guard = (g: GameState, bridges: Bridge[] = []) => ({ ...as("riverguards", g), bridges });
        const p = (s: GameState) => s.players[plains];

        it("数值：开局同官方（法律 1、医学 1，免费建一座桥）；没有\"每座桥 1 工具\"", () => {
            expect(def).toMatchObject({ id: "riverguards", startScience: { law: 1, medicine: 1 }, setupBridge: true });
            expect(def.incomePerBridge).toBeUndefined();
            expect(def.bridgeEndIncome).toEqual({
                tower: { gain: { books: { gray: 1 } } }, workshop: { gain: { tools: 1 } }, guild: { gain: { coins: 3 } }, school: { levels: 1 },
                palace: { gain: { power: 4 } }, university: { gain: { scholars: 1 } }, monument: { gain: { vp: 3 } },
            });
        });
        it("桥两头的建筑种类：不管是谁的、中立的也算，每种一次；只看自己的桥（白桥也算）", () => {
            let s = put(put(guard(pycGame), "D5", swamp, "guild"), "D6", plains, "tower", true);
            const bridges: Bridge[] = [
                { owner: plains, a: "C6", b: "C7" },          // 自己的工坊、别人的工坊：工坊算一次
                { owner: plains, a: "D5", b: "E5" },          // 别人的行会、空地
                { owner: plains, a: "D6", b: "E1", neutral: true }, // 白桥：中立塔、自己的工坊
                { owner: swamp, a: "B6", b: "A10" },          // 别人的桥不算
            ];
            s = { ...s, bridges };
            expect(bridgeEndTypes(s.hexes, bridges, plains)).toEqual(["workshop", "guild", "tower"]);
            expect(bridgeEndTypes(s.hexes, bridges, swamp)).toEqual(["workshop"]);
        });
        it("收入：工坊 1 工具、行会 3 金币、塔 1 本任选颜色的书；不传格子就没有", () => {
            let s = put(guard(pycGame), "D5", swamp, "guild");
            s = put(s, "D6", plains, "tower", true);
            s = { ...s, bridges: [{ owner: plains, a: "C6", b: "D5" }, { owner: plains, a: "D6", b: "E5" }] };
            const without = incomeOf(p(s), s.options, s.bridges);
            const withHexes = incomeOf(p(s), s.options, s.bridges, s.hexes);
            expect((withHexes.tools ?? 0) - (without.tools ?? 0)).toBe(1);
            expect((withHexes.coins ?? 0) - (without.coins ?? 0)).toBe(3);
            expect((withHexes.books?.gray ?? 0) - (without.books?.gray ?? 0)).toBe(1);
        });
        it("宫殿 4 能量、大学 1 学者（学者拿完了就拿不到）、纪念碑 3 分", () => {
            let s = put(put(put(guard(pycGame), "D5", swamp, "palace"), "D6", swamp, "university"), "E5", swamp, "monument", true);
            s = { ...s, bridges: [{ owner: plains, a: "D5", b: "D6" }, { owner: plains, a: "E5", b: "E6" }] };
            const add = (q: GameState) => {
                const a = incomeOf(p(q), q.options, q.bridges, q.hexes), b = incomeOf(p(q), q.options, q.bridges);
                return { power: (a.power ?? 0) - (b.power ?? 0), scholars: (a.scholars ?? 0) - (b.scholars ?? 0), vp: (a.vp ?? 0) - (b.vp ?? 0) };
            };
            expect(add(s)).toEqual({ power: 4, scholars: 1, vp: 3 });
            const none = withPlayer(s, plains, { scholarsInSupply: 0 });
            const before = p(none).scholars;
            expect(p(collectIncome(none)).scholars).toBe(before);
        });
        it("学校：收入时排一个\"任选学科前进 1 级\"；学校有两座也只算一次", () => {
            let s = put(put(guard(pycGame), "D5", swamp, "school"), "D6", plains, "school");
            s = { ...s, bridges: [{ owner: plains, a: "C6", b: "D5" }, { owner: plains, a: "D6", b: "E5" }] };
            const levels = collectIncome(s).pending.filter((d) => d.seat === plains && d.kind === "scienceLevels");
            expect(levels).toEqual([{ id: `income-${s.round}-${plains}-bridge-0`, seat: plains, kind: "scienceLevels", levels: 1 }]);
        });
        it("收入阶段：收入事件里写的、实际拿到的，和 incomeOf 算的一样（界面预览用的是同一个函数）", () => {
            let s = put(guard(pycGame), "D5", swamp, "guild");
            s = { ...s, bridges: [{ owner: plains, a: "C6", b: "D5" }], phase: "income", turn: null, pending: [] };
            const income = incomeOf(p(s), s.options, s.bridges, s.hexes);
            const { state, events } = startRound(s);
            expect(events).toContainEqual({ type: "resources", seat: plains, delta: income, reason: "income" });
            expect(p(state).coins).toBe(p(s).coins + (income.coins ?? 0));
            expect(p(state).tools).toBe(p(s).tools + (income.tools ?? 0));
        });
        it("官方、洛瑞的河流守卫：每座桥 1 工具，传不传格子都一样", () => {
            for (const g of oldRules("riverguards")) {
                let s = put(guard(g), "D5", swamp, "guild");
                s = { ...s, bridges: [{ owner: plains, a: "C6", b: "D5" }, { owner: plains, a: "D6", b: "E5" }] };
                const withHexes = incomeOf(p(s), s.options, s.bridges, s.hexes);
                expect(withHexes).toEqual(incomeOf(p(s), s.options, s.bridges));
                expect((withHexes.tools ?? 0) - (incomeOf(p(s), s.options).tools ?? 0)).toBe(2);
                expect(collectIncome(s).pending.some((d) => d.id.includes("-bridge-"))).toBe(false);
            }
        });
        it("所有派系 × 官方、强化包、洛瑞：incomeOf 传不传格子都一样", () => {
            let s = put(put(base, "D5", swamp, "school"), "D6", plains, "palace");
            s = { ...s, bridges: [{ owner: plains, a: "C6", b: "D5" }, { owner: plains, a: "D6", b: "E5" }] };
            for (const id of ALL_FACTION_IDS) {
                for (const rules of [{}, { enhanced: true }, { diyBalance: true, diyTiles: true }]) {
                    const q = withRules(withPlayer(s, plains, { faction: id }), rules);
                    expect(incomeOf(p(q), q.options, q.bridges, q.hexes), id).toEqual(incomeOf(p(q), q.options, q.bridges));
                }
            }
        });
    });

    // ---------- 整局 ----------

    /** 4 人局选组合，前 4 组的派系换成 factions，随机打到结束，每一步查不变量；数路上碰到的 */
    function playOutWith(factions: OfficialFactionId[], rules: Partial<SetupOptions>, seed: number) {
        const options: SetupOptions = { playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ...rules };
        let state = createGame(options, `pyc4-${seed}`);
        const sets = state.board.setupSets!.map((x) => ({ ...x }));
        factions.forEach((f, i) => {
            const j = sets.findIndex((x) => x.faction === f);
            if (j >= 0) sets[j].faction = sets[i].faction;
            sets[i].faction = f;
        });
        state = { ...state, board: { ...state.board, setupSets: sets } };
        for (let i = 0; i < factions.length; i++) state = applyPickSet(state, state.pending[0].seat, sets[i].id);
        const random = randomFrom(seed);
        const seen = { bonusAction: 0, round6: 0, split: 0, bridgeLevels: 0, steps: 0 };
        while (state.phase !== "ended") {
            if (seen.steps++ > 8000) throw new Error("走了太多步");
            const seat = state.pending[0]?.seat ?? state.turn!.seat;
            const move = pickRandomMove(state, getLegalMoves(state, seat), random);
            const before = state;
            state = applyMove(state, seat, move).state;
            expect(invariantErrors(state), `第 ${seen.steps} 步 ${JSON.stringify(move)}`).toEqual([]);
            if (move.t === "specialAction" && move.source === "faction" && factionDef(before.players[seat].faction, before.options).scienceBonusAction) {
                seen.bonusAction++;
                if (move.round !== undefined) seen.round6++;
            }
            if (move.t === "decide" && move.choice.kind === "split") seen.split++;
            const fresh = new Set(before.pending.map((d) => d.id));
            seen.bridgeLevels += state.pending.filter((d) => !fresh.has(d.id) && d.id.includes("-bridge-") && d.kind === "scienceLevels").length;
        }
        return { state, seen };
    }

    describe("整局随机对局：圣者、奥马尔、河流守卫 + 哥布林", () => {
        const FOUR: OfficialFactionId[] = ["blessed", "omar", "riverguards", "goblins"];
        for (const [name, rules] of [["只开 pyc（开扩展）", { ...PYC_ONLY, expansion: true }], ["两个都开 + 强化包（开扩展）", { ...BOTH_ON, enhanced: true, expansion: true }]] as const) {
            it(`${name}：打到结束，圣者做过特殊行动（第 6 轮也选过），奥马尔 pass 时分过，河流守卫收入时选过学科`, () => {
                const total = { bonusAction: 0, round6: 0, split: 0, bridgeLevels: 0 };
                // 8 个种子：随机走法改过（船扩的码头、船只移动会多出几步），4 个种子不一定撞上"桥两头都有学校"的局面
                for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
                    const { state, seen } = playOutWith(FOUR, rules, seed);
                    expect(state.phase).toBe("ended");
                    total.bonusAction += seen.bonusAction;
                    total.split += seen.split;
                    total.round6 += seen.round6;
                    total.bridgeLevels += seen.bridgeLevels;
                }
                for (const [key, n] of Object.entries(total)) expect(n, key).toBeGreaterThan(0);
            }, 120_000);
        }
        it("同样的派系、不开 DIY@pyc（官方、DIY@洛瑞）：没有这几种", () => {
            for (const rules of [{ expansion: true }, { diyBalance: true, diyTiles: true, expansion: true }]) {
                const { state, seen } = playOutWith(FOUR, rules, 9);
                expect(state.phase).toBe("ended");
                expect(seen).toMatchObject({ bonusAction: 0, round6: 0, split: 0, bridgeLevels: 0 });
            }
        }, 120_000);
    });

    describe("官方派系表没动", () => {
        it("FACTIONS 里的圣者、奥马尔、河流守卫还是原来的", () => {
            expect(FACTIONS.blessed.scienceBonusLevels).toBe(3);
            expect(FACTIONS.omar.passPerNeutral).toBeUndefined();
            expect(FACTIONS.riverguards.incomePerBridge).toEqual({ tools: 1 });
        });
    });
});
