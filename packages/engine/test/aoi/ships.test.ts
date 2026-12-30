// 船扩：船厂面板最下面的"船只移动"特殊行动
import { describe, it, expect } from "vitest";
import {
    MAPS, MARKS_TOTAL, applyMove, around, canalAcross, geometryOf, getLegalMoves, isAdjacent, parseMap, shipNextTo, shipReach, shipReachSet, shipTargets, terrainDistance, validateMove,
    type GameState, type Move, type PlayerState,
} from "../../src/aoi/index.ts";
import { readyGame, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const seat = 0;

/**
 * 座位 0 已经建好船厂、航行 1 级；两艘船停在 D9、E5 两条河上，第三艘在供应堆。
 * 座位 1 在 E9 有一座行会：D9 的那艘船一步就能上岸交易
 */
function start(overrides: Partial<PlayerState> = {}): GameState {
    const base = turnOf(readyGame(), seat);
    const p = base.players[seat];
    const state = withPlayer(base, seat, {
        buildingsLeft: { ...p.buildingsLeft, shipyard: 0 },
        sailing: 1,
        ships: 1,
        shipPos: { 0: "D9", 1: "E5" },
        marks: MARKS_TOTAL,
        specialsUsed: [],
        ...overrides,
    });
    return withStructure(state, "E9", 1, "guild");
}

const move = (state: GameState, m: Move): GameState => applyMove(state, seat, m).state;

describe("船只移动：什么时候能开", () => {
    it("没建船厂也能开（船只移动不要求船厂）", () => {
        const state = start({ buildingsLeft: { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 } });
        expect(validateMove(state, seat, { t: "shipMoveStart" })).toBeNull();
    });
    it("这个回合已经做过主行动就不能再开了（橙色八边形占主行动）", () => {
        const state = start();
        expect(validateMove({ ...state, turn: { ...state.turn!, mainActionDone: true } }, seat, { t: "shipMoveStart" })).toBe("main-action-done");
    });
    it("开过以后这一轮不能再开第二次（同一个八边形一轮只能开一次，开了还能接着挪别的船）", () => {
        const opened = move(start(), { t: "shipMoveStart" });
        expect(opened.players[seat].specialsUsed).toContain("shipyard");
        expect(opened.turn!.mainActionDone).toBe(true); // 橙色八边形占掉这个回合的主行动
        expect(opened.turn!.shipMoveActive).toBe(true);
        expect(validateMove(opened, seat, { t: "shipMoveStart" })).toBe("action-taken");
        const target = shipTargets(opened, seat, 1)[0];
        expect(validateMove(opened, seat, { t: "shipMove", ship: 1, to: target.hex })).toBeNull();
    });
    it("一艘船能分几步走：免费额度走完以后，每艘船至多额外付 1 点能量多走 1 格", () => {
        const opened = move(start({ power: [0, 0, 3] }), { t: "shipMoveStart" });
        // 航行 1 级 + 最多 1 点能量：一次最远只能走到 2 步，不能一次花 2 点能量走 3 步
        expect(shipTargets(opened, seat, 0).every((t) => t.steps <= 2)).toBe(true);
        const first = shipTargets(opened, seat, 0).find((t) => t.steps === 1 && !t.trade)!;
        const once = move(opened, { t: "shipMove", ship: 0, to: first.hex });
        expect(once.players[seat].shipPos![0]).toBe(first.hex);
        expect(once.turn!.shipWalk).toEqual({ 0: 1 });
        // 航行 1 级：免费的 1 格走完了，再走一格要付 1 点能量
        const next = shipTargets(once, seat, 0).find((t) => t.steps === 1 && !t.trade)!;
        expect(validateMove(once, seat, { t: "shipMove", ship: 0, to: next.hex })).toBe("bad-move");
        expect(validateMove(once, seat, { t: "shipMove", ship: 0, to: next.hex, power: true })).toBeNull();
        const twice = move(once, { t: "shipMove", ship: 0, to: next.hex, power: true });
        expect(twice.turn!.shipWalk).toEqual({ 0: 2 });
        expect(twice.turn!.shipPower).toEqual([0]);
        expect(twice.players[seat].power[2]).toBe(2);
        // 碗 III 还有 2 点能量，但这艘船已经付过 1 点能量，不能再继续付能量多走
        expect(shipReach(twice, seat, 0).power).toBe(0);
        expect(shipReach(twice, seat, 0).finished).toBe(true);
        expect(validateMove(twice, seat, { t: "shipMove", ship: 0, to: "D9", power: true })).toBe("action-taken");
        // 另一艘船（1 号船）还没付过能量，仍可各自付 1 点能量多走 1 格
        expect(shipReach(twice, seat, 1).power).toBe(1);
    });
    it("航行 0 级时每艘船至多付 1 点能量走 1 格；84 版老存档重放保留旧无限付能量规则", () => {
        let state = move(start({ sailing: 0, power: [0, 0, 2] }), { t: "shipMoveStart" });
        const step0 = shipTargets(state, seat, 0).find((t) => t.steps === 1 && !t.trade)!;
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: step0.hex })).toBe("bad-move");
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: step0.hex, power: true })).toBeNull();
        state = move(state, { t: "shipMove", ship: 0, to: step0.hex, power: true });
        expect(state.players[seat].power[2]).toBe(1);
        expect(shipReach(state, seat, 0).finished).toBe(true);
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: "D9", power: true })).toBe("action-taken");
        // 1 号船仍可用剩余的 1 点能量走 1 格
        const step1 = shipTargets(state, seat, 1).find((t) => t.steps === 1 && !t.trade)!;
        expect(validateMove(state, seat, { t: "shipMove", ship: 1, to: step1.hex, power: true })).toBeNull();

        // 84 版老存档重放兼容：同一艘船可付 2 点能量走 2 格
        let legacy = move({ ...start({ sailing: 0, power: [0, 0, 2] }), contractVersion: 84 }, { t: "shipMoveStart" });
        for (const left of [1, 0]) {
            const s = shipTargets(legacy, seat, 0).find((t) => t.steps === 1 && !t.trade)!;
            legacy = move(legacy, { t: "shipMove", ship: 0, to: s.hex, power: true });
            expect(legacy.players[seat].power[2]).toBe(left);
        }
        expect(shipReach(legacy, seat, 0).finished).toBe(true);
    });
    it("4 箱只能在主行动前拿掉叉：当前回合做完主行动不能换，同一大轮下一回合主行动前清叉后能再开船", () => {
        const opened = move(start({ boxes: 12 }), { t: "shipMoveStart" });
        expect(validateMove(opened, seat, { t: "shipMoveStart" })).toBe("action-taken");
        // 本回合主行动已做完，不能在主行动后再做箱子兑换
        expect(validateMove(opened, seat, { t: "shipExchange", option: 3 })).toBe("main-action-done");
        // 轮到自己的下一个回合（同一大轮，叉还在，但主行动尚未执行）：4 箱清掉叉即可再开船
        const nextTurn = turnOf({ ...opened, turn: { ...opened.turn!, shipMoveActive: false } }, seat);
        expect(validateMove(nextTurn, seat, { t: "shipMoveStart" })).toBe("action-taken");
        const exchanged = move(nextTurn, { t: "shipExchange", option: 3 });
        expect(exchanged.players[seat].boxes).toBe(8);
        expect(exchanged.pending).toEqual([]);
        expect(exchanged.players[seat].specialsUsed).not.toContain("shipyard");
        expect(validateMove(exchanged, seat, { t: "shipMoveStart" })).toBeNull();
    });
    it("移动帆船期间仅允许挪船、结束结算及自由转换/牺牲魔力，屏蔽结束回合与隔河组城等无关行动", () => {
        let ready = start({ power: [0, 4, 0], palaceTile: 14, buildingsLeft: { workshop: 8, guild: 1, school: 3, university: 1, palace: 0, shipyard: 0 } });
        ready = withStructure(withStructure(withStructure(withStructure(ready, "F8", seat, "guild"), "F9", seat, "guild"), "H8", seat, "guild"), "H9", seat, "workshop");
        expect(validateMove(ready, seat, { t: "riverCity", river: "G9" })).toBeNull();
        const opened = move(ready, { t: "shipMoveStart" });
        const legal = getLegalMoves(opened, seat);
        expect(legal.every((m) => m.t === "shipMove" || m.t === "shipMoveEnd" || m.t === "convert" || m.t === "sacrificePower")).toBe(true);
        expect(validateMove(opened, seat, { t: "endTurn" })).toBe("wrong-phase");
        expect(validateMove(opened, seat, { t: "riverCity", river: "G9" })).toBe("wrong-phase");
        // 允许中途牺牲魔力凑碗 III 能量继续走船
        expect(validateMove(opened, seat, { t: "sacrificePower", times: 1 })).toBeNull();
        const burned = move(opened, { t: "sacrificePower", times: 1 });
        expect(burned.players[seat].power[2]).toBe(1);
    });
    it("没建船厂的人也列得出这个行动（八边形玩法：先列一条「开始」）", () => {
        const ok = getLegalMoves(start(), seat).filter((m) => m.t === "shipMoveStart");
        expect(ok).toHaveLength(1);
        const noYard = getLegalMoves(start({ buildingsLeft: { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 } }), seat)
            .filter((m) => m.t === "shipMoveStart");
        expect(noYard).toHaveLength(1);
    });
});

describe("船只移动：能落到哪几格", () => {
    it("相邻的河流格，加上旁边别人建筑的上岸格", () => {
        const targets = shipTargets(start(), seat, 0);
        const hexes = targets.map((t) => t.hex);
        expect(hexes).toContain("D10");   // 相邻河流
        expect(hexes).toContain("C9");    // 相邻河流
        const trade = targets.find((t) => t.hex === "E9");
        expect(trade).toMatchObject({ steps: 1, trade: true });
    });
    it("自己的建筑不算交易对象；自己的标记不再重复放，别人的标记不挡", () => {
        const mine = withStructure(start(), "E9", seat, "guild");
        expect(shipTargets(mine, seat, 0).some((t) => t.hex === "E9")).toBe(false);
        const marked = start();
        // E9 上已经有自己放的一个标记：这栋楼不再列出来
        const ownMark = { ...marked, hexes: { ...marked.hexes, E9: { ...marked.hexes.E9, marks: [seat] } } };
        expect(shipTargets(ownMark, seat, 0).some((t) => t.hex === "E9")).toBe(false);
        // 别的玩家在上面放过了，自己还能去（一栋楼每家一个）
        const otherMark = { ...marked, hexes: { ...marked.hexes, E9: { ...marked.hexes.E9, marks: [2 as const] } } };
        expect(shipTargets(otherMark, seat, 0).some((t) => t.hex === "E9")).toBe(true);
    });
    it("航行 1 级时，两步的河要付 1 点能量才列得出来", () => {
        const far = shipTargets(start(), seat, 0).filter((t) => t.steps === 2 && !t.trade);
        expect(far.length).toBeGreaterThan(0);
        const state = start();
        const two = far[0].hex;
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: two })).toBe("bad-move");
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: two, power: true })).toBeNull();
    });
    it("航行 0 级时只能靠付能量走，1 点能量 1 格", () => {
        const targets = shipTargets(start({ sailing: 0, power: [0, 0, 1] }), seat, 0);
        expect(targets.length).toBeGreaterThan(0);
        expect(targets.every((t) => t.steps === 1)).toBe(true);
        const state = start({ sailing: 0, power: [0, 0, 2] });
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: "D10" })).toBe("bad-move");
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: "D10", power: true })).toBeNull();
    });
    it("临时 +1 航海的跳过奖励板（riverWorkshop）与过去与未来扩展 +1 航海能力板（sailingTool）均增加走船步数且可叠加", () => {
        // 航行轨 0 级，只靠 riverWorkshop 回合奖励板：免费走 1 格
        const withBonus = move(start({ sailing: 0, power: [0, 0, 0], bonusTile: "riverWorkshop" }), { t: "shipMoveStart" });
        expect(shipReach(withBonus, seat, 0).free).toBe(1);
        expect(validateMove(withBonus, seat, { t: "shipMove", ship: 0, to: "D10" })).toBeNull();

        // 航行轨 0 级，只靠过去与未来扩展 sailingTool 能力板：免费走 1 格
        const withComp = move(start({ sailing: 0, power: [0, 0, 0], competencies: ["sailingTool"] }), { t: "shipMoveStart" });
        expect(shipReach(withComp, seat, 0).free).toBe(1);
        expect(validateMove(withComp, seat, { t: "shipMove", ship: 0, to: "D10" })).toBeNull();

        // 航行轨 1 级 + riverWorkshop (+1) + sailingTool (+1) = 每艘船免费走 3 格
        const both = move(start({ sailing: 1, power: [0, 0, 0], bonusTile: "riverWorkshop", competencies: ["sailingTool"] }), { t: "shipMoveStart" });
        expect(shipReach(both, seat, 0).free).toBe(3);
        const threeStep = shipTargets(both, seat, 0).find((t) => t.steps === 3 && !t.trade);
        expect(threeStep).toBeDefined();
        expect(validateMove(both, seat, { t: "shipMove", ship: 0, to: threeStep!.hex })).toBeNull();
    });
});

describe("船只移动：挪完以后", () => {
    it("船到新格、主行动用掉；付能量时少 1 点", () => {
        const state = start({ power: [0, 0, 3] });
        const far = shipTargets(state, seat, 0).find((t) => t.steps === 2 && !t.trade)!;
        const after = move(state, { t: "shipMove", ship: 0, to: far.hex, power: true });
        expect(after.players[seat].shipPos![0]).toBe(far.hex);
        expect(after.players[seat].power[2]).toBe(2);
    });
    it("一艘船走完自己的额度不影响另一艘", () => {
        let state = move(start(), { t: "shipMove", ship: 0, to: "D10" });
        // 0 号船还剩付能量那一步，1 号船一格都没走
        expect(state.turn!.shipWalk).toEqual({ 0: 1 });
        state = move(state, { t: "shipMove", ship: 1, to: "F4" });
        expect(state.players[seat].shipPos![1]).toBe("F4");
        expect(state.turn!.shipWalk).toEqual({ 0: 1, 1: 1 });
    });
    it("上岸交易：结束时换成贸易标记、船回供应堆、贸易标记少 1", () => {
        let state = move(start(), { t: "shipMove", ship: 0, to: "E9" });
        expect(state.hexes.E9.marks).toBeUndefined();   // 还没结束，先只是一艘船停在上面
        state = move(state, { t: "shipMoveEnd" });
        expect(state.hexes.E9.marks).toEqual([seat]);
        expect(state.players[seat].marks).toBe(MARKS_TOTAL - 1);
        expect(state.players[seat].ships).toBe(2);      // 原来供应堆里 1 艘，回来 1 艘
        expect(state.players[seat].shipPos![0]).toBeUndefined();
        expect(state.turn!.shipMoveActive).toBe(false);
    });
    it("贸易标记不够就上不了岸", () => {
        const state = start({ marks: 0 });
        expect(validateMove(state, seat, { t: "shipMove", ship: 0, to: "E9" })).toBe("insufficient-resources");
    });
    it("两艘船不能挤在同一栋建筑上", () => {
        // 已经有一艘船停在 E9 了：别的船就不再往 E9 列
        const crowded = start({ shipPos: { 0: "D9", 1: "E9" } });
        expect(shipTargets(crowded, seat, 0).some((t) => t.hex === "E9")).toBe(false);
    });
    it("一格两座建筑：按最高的那座结算贸易（学校 + 宫殿 → 宫殿：3 箱 2 分）", () => {
        const base = start();
        const h = base.hexes.E9;
        const stacked: GameState = {
            ...base,
            hexes: {
                ...base.hexes,
                E9: { ...h, second: { owner: 1, type: "palace", neutral: false, annex: false, city: h.structure!.city } },
            },
        };
        let state = move(stacked, { t: "shipMove", ship: 0, to: "E9" });
        const before = state.players[seat];
        state = move(state, { t: "shipMoveEnd" });
        // 最高级的是宫殿（大建筑）：3 箱 2 分，不是学校那档的 2 箱 1 分
        expect(state.players[seat].boxes).toBe((before.boxes ?? 0) + 3);
        expect(state.players[seat].vp).toBe(before.vp + 2);
        // 一格只放一个贸易标记：这一格上还是只有自己那一个
        expect(state.hexes.E9.marks).toEqual([seat]);
    });
    it("一格两座建筑：高的那座写在哪一座都按它算（宫殿 + 工坊 → 还是宫殿）", () => {
        const base = start();
        const h = base.hexes.E9;
        const stacked: GameState = {
            ...base,
            hexes: {
                ...base.hexes,
                E9: {
                    ...h,
                    structure: { owner: 1, type: "palace", neutral: false, annex: false, city: h.structure!.city },
                    second: { owner: 1, type: "workshop", neutral: false, annex: false, city: h.structure!.city },
                },
            },
        };
        let state = move(stacked, { t: "shipMove", ship: 0, to: "E9" });
        const before = state.players[seat];
        state = move(state, { t: "shipMoveEnd" });
        expect(state.players[seat].boxes).toBe((before.boxes ?? 0) + 3);
        expect(state.players[seat].vp).toBe(before.vp + 2);
    });
    it("一格两座同档建筑（两个行会）：按行会那档 2 箱 1 分，不额外多给", () => {
        const base = start();
        const h = base.hexes.E9;
        const stacked: GameState = {
            ...base,
            hexes: {
                ...base.hexes,
                E9: { ...h, second: { owner: 1, type: "guild", neutral: false, annex: false, city: h.structure!.city } },
            },
        };
        let state = move(stacked, { t: "shipMove", ship: 0, to: "E9" });
        const before = state.players[seat];
        state = move(state, { t: "shipMoveEnd" });
        expect(state.players[seat].boxes).toBe((before.boxes ?? 0) + 2);
        expect(state.players[seat].vp).toBe(before.vp + 1);
    });
});

// 船扩的另一半：帆船自己也当"起点"用——紧挨着船的地形格能改造，建工坊时可以退一艘船抵掉工坊的花费。
// 只认相邻这一层，不按航行等级往远处伸：地图上座位 0 的建筑在 C7（家园地形沼泽），航行 1 级够得着 B7、C6、D6 一带；
// 河格 C9 旁边的 C10（荒地）离得远，本来改不了，船一停在 C9 就够得着了
describe("帆船当起点：旁边的地形格能改造", () => {
    const spades = (state: GameState) => terrainDistance(state.hexes["C10"].terrain, state.players[seat].homeTerrain);
    const withShip = (shipPos: Record<number, string>, extra: Partial<PlayerState> = {}) => withPlayer(turnOf(readyGame(), seat), seat, {
        sailing: 1, terraforming: 2, tools: 10, shipPos, ...extra,
    });

    it("没有船的时候，河对面的荒地改不了", () => {
        const state = withShip({ 1: "E5" });
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: false })).toBe("not-in-reach");
    });
    it("船停在 C9：旁边的 C10 就能改造了", () => {
        const state = withShip({ 0: "C9", 1: "E5" });
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: false })).toBeNull();
        expect(getLegalMoves(state, seat).some((m) => m.t === "terraformAndBuild" && m.hex === "C10")).toBe(true);
    });
    it("只认船紧挨着的那几格：船离得远就够不着", () => {
        const state = withShip({ 0: "A2", 1: "E5" });
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: false })).toBe("not-in-reach");
    });
    it("只认船紧挨着的那几格，不按航行等级往外延伸", () => {
        // 船在 C9（河）：能改造的只能是它 6 个邻居里的陆地格；走一格河再上岸的格子（以前航行 1 级就够得着）不算
        const state = withShip({ 0: "C9" });
        const near = around(parseMap(MAPS["aoi-base"]), "C9");
        const reach = [...shipReachSet(state, seat)];
        expect(reach.length).toBeGreaterThan(0);
        for (const h of reach) expect(near).toContain(h);
        for (const h of reach) expect(state.hexes[h].terrain).toBeDefined(); // 河流格不进这个集合
        expect(reach).toContain("C10");
    });
    it("已上岸停在他人建筑上的帆船不在河流格上，不提供相邻可达性也不能退船抵费", () => {
        const landed = withStructure(withShip({ 0: "E9" }), "E9", 1, "guild");
        expect([...shipReachSet(landed, seat)]).toEqual([]);
        expect(shipNextTo(landed, seat, "E10")).toBeNull();
    });
});

describe("帆船当起点：建工坊时退一艘船免掉工坊的花费", () => {
    // 改造轨推到每铲 1 个工具，手上工具够、金币为 0：正常建工坊付不起（要 2 金币），退船付就不用金币
    const setup = (shipPos: Record<number, string>, extra: Partial<PlayerState> = {}) => withPlayer(turnOf(readyGame(), seat), seat, {
        sailing: 1, terraforming: 2, tools: 10, coins: 0, ships: 1, shipPos, ...extra,
    });
    const spades = (state: GameState) => terrainDistance(state.hexes["C10"].terrain, state.players[seat].homeTerrain);

    it("金币不够的时候，正常建工坊付不起；退一艘船就可以", () => {
        const state = setup({ 0: "C9", 1: "E5" });
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: true })).toBe("insufficient-resources");
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: true, shipPay: true })).toBeNull();
        expect(getLegalMoves(state, seat).some((m) => m.t === "terraformAndBuild" && m.hex === "C10" && m.shipPay === true)).toBe(true);
    });
    it("旁边没有自己的帆船就用不了（这一格根本够不着）", () => {
        const state = setup({ 0: "A2", 1: "E5" });
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: true, shipPay: true })).toBe("not-in-reach");
    });
    it("只能拿来建工坊，单纯改造不能退船", () => {
        const state = setup({ 0: "C9", 1: "E5" });
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: "C10", spades: spades(state), build: false, shipPay: true })).toBe("bad-move");
    });
    it("退掉的船回供应堆、工坊金币一分不扣，指令里不再有这艘船", () => {
        const state = setup({ 0: "C9", 1: "E5" });
        const s = spades(state);
        const after = move(state, { t: "terraformAndBuild", hex: "C10", spades: s, build: true, shipPay: true });
        const p = after.players[seat];
        expect(after.hexes["C10"].structure?.type).toBe("workshop");
        expect(p.shipPos![0]).toBeUndefined();
        expect(p.ships).toBe(2);          // 退回供应堆
        expect(p.coins).toBe(0);          // 工坊的 2 金币没扣
        expect(p.tools).toBe(10 - s);     // 只有铲子的工具
    });
});

// 船扩：船在别人的建筑上换成贸易标记以后，船的主人按那座建筑的类型拿箱子与分；
// 被贸易的建筑所有者可以选"-1 分换 1 箱"（一格问一次）
describe("贸易标记：船的主人拿箱子与分，被贸易的人可以 -1 分换 1 箱", () => {
    /** 0 号船从 D9 上岸到 E9（1 号玩家的建筑），再结束船只移动，这时才换成贸易标记 */
    const trade = (state: GameState) => move(move(state, { t: "shipMove", ship: 0, to: "E9" }), { t: "shipMoveEnd" });

    it("行会（能量值 2）：2 个箱子、1 分，并且去问被贸易的人", () => {
        const state = trade(start({ boxes: 5, vp: 10 }));
        expect(state.players[seat].boxes).toBe(7);
        expect(state.players[seat].vp).toBe(11);
        expect(state.hexes.E9.marks).toEqual([seat]);
        expect(state.pending[0]).toMatchObject({ kind: "tradeBox", seat: 1, hex: "E9", boxes: 1, vp: 1 });
    });
    it("大学（能量值 3）：3 个箱子、2 分", () => {
        const state = trade(withStructure(start({ boxes: 5, vp: 10 }), "E9", 1, "university"));
        expect(state.players[seat].boxes).toBe(8);
        expect(state.players[seat].vp).toBe(12);
    });
    it("工坊（能量值 1）：还是 2 个箱子、1 分", () => {
        const state = trade(withStructure(start({ boxes: 5, vp: 10 }), "E9", 1, "workshop"));
        expect(state.players[seat].boxes).toBe(7);
        expect(state.players[seat].vp).toBe(11);
    });
    it("被贸易的人要这个箱子：-1 分、+1 箱", () => {
        const state = trade(withPlayer(start({ boxes: 5, vp: 10 }), 1, { boxes: 3 }));
        const decided = applyMove(state, 1, { t: "decide", id: state.pending[0].id, choice: { kind: "tradeBox", accept: true } }).state;
        expect(decided.players[1].boxes).toBe(4);
        expect(decided.players[1].vp).toBe(19);
        expect(decided.pending).toHaveLength(0);
    });
    it("不要就什么都不变", () => {
        const state = trade(withPlayer(start({ boxes: 5, vp: 10 }), 1, { boxes: 3 }));
        const decided = applyMove(state, 1, { t: "decide", id: state.pending[0].id, choice: { kind: "tradeBox", accept: false } }).state;
        expect(decided.players[1].boxes).toBe(3);
        expect(decided.players[1].vp).toBe(20);
        expect(decided.pending).toHaveLength(0);
    });
    it("被贸易的人一分都没有，就不问（问出来也没分可扣）", () => {
        const state = trade(withPlayer(start({ boxes: 5, vp: 10 }), 1, { vp: 0 }));
        expect(state.hexes.E9.marks).toEqual([seat]);
        expect(state.pending).toHaveLength(0);
    });
    it("箱子满了就停在 15：3 箱的分照样给", () => {
        const state = trade(withStructure(start({ boxes: 14, vp: 10 }), "E9", 1, "monument"));
        expect(state.players[seat].boxes).toBe(15);
        expect(state.players[seat].vp).toBe(12);
    });
});

// 运河（82 版）：主版图 E7、E8 之间那条紫色的桥。船从 E7/E8 上方那条河（引擎 D10）
// 到下面那条河（引擎 F10）走 1 格就到，反过来也一样；不算桥，也不挡 E7 与 E8 相邻
describe("运河：E7、E8 之间那条紫色的桥", () => {
    it("版图数据里记着一条运河，两头是 D10 与 F10", () => {
        const geo = parseMap(MAPS["aoi-base"]);
        expect(geo.canals).toEqual([["D10", "F10"]]);
        expect(canalAcross(geo, "D10")).toBe("F10");
        expect(canalAcross(geo, "F10")).toBe("D10");
        expect(canalAcross(geo, "E5")).toBeNull();
        // 小地图没有运河
        expect(parseMap(MAPS["aoi-small"]).canals).toEqual([]);
    });
    it("船从 E7/E8 上方那条河出发，1 格就能到下面那条河", () => {
        const state = start({ shipPos: { 0: "D10" } });
        // 航行 1 级：运河这一下正好花掉那一格免费额度
        const target = shipTargets(state, seat, 0).find((t) => t.hex === "F10");
        expect(target?.steps).toBe(1);
        expect(target?.trade).toBe(false);
        const moved = move(state, { t: "shipMove", ship: 0, to: "F10" });
        expect(moved.players[seat].shipPos![0]).toBe("F10");
        expect(moved.turn!.shipWalk).toEqual({ 0: 1 });
    });
    it("反过来也一样：从下面那条河出发，1 格回到上面那条河", () => {
        const state = start({ shipPos: { 0: "F10" } });
        const target = shipTargets(state, seat, 0).find((t) => t.hex === "D10");
        expect(target?.steps).toBe(1);
        const after = move(state, { t: "shipMove", ship: 0, to: "D10" });
        expect(after.players[seat].shipPos![0]).toBe("D10");
    });
    it("不算任何人的桥：版图上不会多出一座桥，E7 与 E8 照样直接相邻", () => {
        const state = start();
        const geo = geometryOf(state);
        expect(state.bridges).toEqual([]);
        // 引擎 E10 = 版图 E7，引擎 E11 = 版图 E8：本来就共用一条边，运河不改这件事
        expect(isAdjacent(geo, state.bridges, "E10", "E11")).toBe(true);
        // 运河两头的两格河并不相邻（不然就用不着运河了）
        expect(around(geo, "D10")).not.toContain("F10");
    });
});
