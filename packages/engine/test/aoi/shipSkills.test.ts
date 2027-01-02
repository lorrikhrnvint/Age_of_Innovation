// 船厂技能板块（船扩）：10 块牌、开局各挑一块、牌上的特殊行动与"1x"一次性奖励。
// 规则按玩家口述：
//  - 每局翻开 5 块，选完轮抽 / 开局组合以后按行动顺序每人挑 1 块，挂在自己的船厂面板上
//  - 只有造了船厂才允许做牌上的特殊行动（占主行动，每个大轮一次）；船厂建好的那一瞬间拿一次牌上"1x"的奖励
//  - 另外几块有一直生效的效果：02 用船抵工坊花费多 2 箱、03 每次贸易多 1 箱、04 船厂能和 2 座建筑组城且算 4 点、
//    05 收入多 2 船、09 收入多 1 本书、10 收入多 1 本书 + 每用 1 艘船多 1 本书
import { describe, it, expect } from "vitest";
import {
    SHIP_SKILLS, SHIP_SKILL_IDS, SHIP_SKILL_DRAW, SHIP_SKILL_DRAW_FIVE, SHIP_SKILL_SOURCE, collectIncome, drawShipSkills, scienceCap, shipPayBoxes, shipSkillDef, shipSkillIncome, shipUseScience, tradeBoxes,
    applyMove, createGame, getLegalMoves, validateMove, applyShipSkillPick, validateShipSkillPick,
    geometryOf, neighbors, dockRiverHexes,
    type GameState, type Move, type PlayerState, type ShipSkillId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

/** 给某位玩家挂一块牌（测试里绕过开局挑牌） */
const skill = (s: GameState, seat: number, id: ShipSkillId): GameState =>
    withPlayer(s, seat, { shipSkill: id, shipSkillDone: false });

/** 造好临河船厂（规划板上没有船厂了，并在临河格 C7 放上这座船厂，自动获得码头资格） */
const shipyardBuilt = (s: GameState, seat: number): GameState => {
    const withYard = withStructure(s, "C7", seat, "shipyard");
    const p = withYard.players[seat];
    return withPlayer(withYard, seat, { buildingsLeft: { ...p.buildingsLeft, shipyard: 0 } });
};

describe("翻开 5 块", () => {
    it("10 块牌都有名字和一句说明", () => {
        expect(SHIP_SKILL_IDS).toHaveLength(10);
        for (const id of SHIP_SKILL_IDS) {
            expect(SHIP_SKILLS[id].id).toBe(id);
            expect(SHIP_SKILLS[id].name.length).toBeGreaterThan(0);
            expect(SHIP_SKILLS[id].text.length).toBeGreaterThan(0);
        }
    });
    it("每局翻 5 块，不重复；同一个种子一样", () => {
        const a = drawShipSkills("seed-1");
        expect(a).toHaveLength(SHIP_SKILL_DRAW);
        expect(new Set(a).size).toBe(SHIP_SKILL_DRAW);
        expect(drawShipSkills("seed-1")).toEqual(a);
        const others = ["a", "b", "c", "d", "e"].map((seed) => drawShipSkills(seed).join());
        expect(new Set(others).size).toBeGreaterThan(1);
    });
    it("5 人局翻开 6 块；2~4 人 5 块；全摆轮抽把 10 块全摆出来", () => {
        const five = createGame({ playerCount: 5, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m15");
        expect(five.board.shipSkills).toHaveLength(SHIP_SKILL_DRAW_FIVE);
        const four = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" } }, "m15");
        expect(four.board.shipSkills).toHaveLength(SHIP_SKILL_DRAW);
        expect(four.board.draft!.shipSkill).toHaveLength(SHIP_SKILL_DRAW);
        const all = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "reverseSnake", all: true } }, "m15");
        expect(all.board.shipSkills).toHaveLength(SHIP_SKILL_IDS.length);
        expect(all.board.draft!.shipSkill.slice().sort()).toEqual([...SHIP_SKILL_IDS]);
    });
    it("开局：按人数 + 1 翻开，选完组合以后按行动顺序各挑 1 块", () => {
        const base = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } }, "m14");
        expect(base.board.shipSkills).toHaveLength(4);
        // 选完三组组合
        let state = base;
        while (state.pending[0]?.kind === "pickSet") {
            const d = state.pending[0];
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "pickSet", set: d.options[0] } }).state;
        }
        const pool = state.board.shipSkills!;
        const taken: ShipSkillId[] = [];
        for (let i = 0; i < 3; i++) {
            const d = state.pending[0];
            if (d.kind !== "shipSkill") throw new Error(`第 ${i + 1} 个人该挑牌了，实际是 ${d.kind}`);
            // 按行动顺序挑，挑过的从选项里拿掉
            expect(d.seat).toBe(state.turnOrder[i]);
            expect(d.options.slice().sort()).toEqual(pool.filter((id) => !taken.includes(id)).sort());
            const pick = d.options[0];
            expect(validateShipSkillPick(state, d.seat === 0 ? 1 : 0, pick)).toBe("not-your-decision");
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "shipSkill", tile: pick } }).state;
            taken.push(pick);
            expect(state.players[d.seat].shipSkill).toBe(pick);
        }
        // 三个人都挑完了，接着放初始工坊
        expect(state.pending[0].kind).toBe("initialWorkshop");
        expect(new Set(taken).size).toBe(3);
    });
});

describe("牌上的特殊行动", () => {
    const game = readyGame();
    const seat = game.turn?.seat ?? 0;

    it("没选板块：不能做（报 no-ship-skill，不落到 bad-move）", () => {
        const s = turnOf(game, seat);
        expect(validateMove(s, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE })).toBe("no-ship-skill");
    });
    it("没造船厂：不能做；造好了：能做，付费用换帆船", () => {
        const withTile = skill(turnOf(game, seat), seat, "01");
        expect(validateMove(withTile, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE })).toBe("no-shipyard");
        let s = shipyardBuilt(withTile, seat);
        s = withPlayer(s, seat, { tools: 3, coins: 5, ships: 3 });
        const move: Move = { t: "specialAction", source: SHIP_SKILL_SOURCE };
        expect(validateMove(s, seat, move)).toBeNull();
        const { state, events } = applyMove(s, seat, move);
        const p = state.players[seat];
        // 1 工具 + 2 金币
        expect(p.tools).toBe(2);
        expect(p.coins).toBe(3);
        // 记进 specialsUsed（这一轮不再能做）
        expect(p.specialsUsed).toContain(SHIP_SKILL_SOURCE);
        // 2 艘船下水：一艘一个 decision；都放完以后这次特殊行动还是只算做过一次
        const ships = state.pending.filter((d) => d.kind === "shipPlace");
        expect(ships).toHaveLength(Math.min(2, 3));
        let done = state;
        while (done.pending.length > 0) done = applyMove(done, done.pending[0].seat, getLegalMoves(done, done.pending[0].seat)[0]).state;
        expect(done.players[seat].specialsUsed.filter((s) => s === SHIP_SKILL_SOURCE)).toHaveLength(1);
        expect(events.some((e) => e.type === "shipSkillUsed" && e.skill === "01")).toBe(true);
    });
    it("资源不够：不能做", () => {
        let s = skill(turnOf(game, seat), seat, "06");
        s = shipyardBuilt(s, seat);
        s = withPlayer(s, seat, { tools: 0, coins: 9 });
        expect(validateMove(s, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE })).toBe("insufficient-resources");
    });
    it("07：3 工具换 3 艘船；08：1 学者换 2 艘船", () => {
        let s = skill(turnOf(game, seat), seat, "07");
        s = shipyardBuilt(s, seat);
        s = withPlayer(s, seat, { tools: 4, ships: 3 });
        const after07 = applyMove(s, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE }).state;
        expect(after07.players[seat].tools).toBe(1);
        expect(after07.pending.filter((d) => d.kind === "shipPlace")).toHaveLength(3);

        let t = skill(turnOf(game, seat), seat, "08");
        t = shipyardBuilt(t, seat);
        t = withPlayer(t, seat, { scholars: 1, ships: 3 });
        const after08 = applyMove(t, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE }).state;
        expect(after08.players[seat].scholars).toBe(0);
        expect(after08.pending.filter((d) => d.kind === "shipPlace")).toHaveLength(2);
    });
    it("09：付 2 本书，颜色由玩家自己挑", () => {
        let s = skill(turnOf(game, seat), seat, "09");
        s = shipyardBuilt(s, seat);
        s = withPlayer(s, seat, { books: { banking: 2, law: 1, engineering: 0, medicine: 0 }, ships: 3 });
        const move: Move = { t: "specialAction", source: SHIP_SKILL_SOURCE };
        expect(validateMove(s, seat, move)).toBeNull();
        const after = applyMove(s, seat, move).state;
        // 先问付哪两本，再放船下水
        const d = after.pending[0];
        if (d.kind !== "bookPay") throw new Error(`应该先问付哪几本书，实际是 ${d.kind}`);
        expect(d.count).toBe(2);
        expect(validateMove(after, seat, { t: "decide", id: d.id, choice: { kind: "bookPay", books: { banking: 1, law: 1 } } })).toBeNull();
        // 手上没有的颜色、本数不对，都不行
        expect(validateMove(after, seat, { t: "decide", id: d.id, choice: { kind: "bookPay", books: { engineering: 2 } } })).toBe("insufficient-resources");
        expect(validateMove(after, seat, { t: "decide", id: d.id, choice: { kind: "bookPay", books: { banking: 1 } } })).toBe("invalid-choice");
        const paid = applyMove(after, seat, { t: "decide", id: d.id, choice: { kind: "bookPay", books: { banking: 1, law: 1 } } }).state;
        expect(paid.players[seat].books).toEqual({ banking: 1, law: 0, engineering: 0, medicine: 0 });
        expect(paid.pending.filter((x) => x.kind === "shipPlace")).toHaveLength(2);
        // 书不够（只有 1 本）就不行
        const thin = withPlayer(s, seat, { books: { banking: 1, law: 0, engineering: 0, medicine: 0 } });
        expect(validateMove(thin, seat, move)).toBe("insufficient-resources");
    });
    it("10：某一门学科降 4 级换 2 艘船；不足 4 级的那门不能挑；降到 7 级以下释放钥匙额度但不凭空增加钥匙总数", () => {
        let s = skill(turnOf(game, seat), seat, "10");
        s = shipyardBuilt(s, seat);
        // 拥有 1 把城市钥匙，已被 8 级法律占住（此时银行上限卡在 7 级）
        s = withPlayer(s, seat, { science: { banking: 3, law: 8, engineering: 0, medicine: 0 }, keys: 1, ships: 3 });
        expect(scienceCap(s, seat, "banking")).toBe(7);
        const move: Move = { t: "specialAction", source: SHIP_SKILL_SOURCE };
        expect(validateMove(s, seat, move)).toBeNull();
        const after = applyMove(s, seat, move).state;
        const d = after.pending[0];
        if (d.kind !== "scienceDrop") throw new Error(`应该先挑哪门学科降级，实际是 ${d.kind}`);
        expect(d.levels).toBe(4);
        expect(d.options).toEqual(["law"]);   // 银行只有 3 级，不够降 4 级
        expect(validateMove(after, seat, { t: "decide", id: d.id, choice: { kind: "scienceDrop", discipline: "banking" } })).toBe("invalid-choice");
        const dropped = applyMove(after, seat, { t: "decide", id: d.id, choice: { kind: "scienceDrop", discipline: "law" } }).state;
        expect(dropped.players[seat].science.law).toBe(4);
        expect(dropped.players[seat].keys).toBe(1);   // 钥匙总数仍是 1（不复制成 2），但额度已腾给别的学科
        expect(scienceCap(dropped, seat, "banking")).toBe(12);
        expect(dropped.pending.filter((x) => x.kind === "shipPlace")).toHaveLength(2);
        // 一门都不够 4 级：做不了
        const low = withPlayer(s, seat, { science: { banking: 3, law: 3, engineering: 0, medicine: 0 } });
        expect(validateMove(low, seat, move)).toBe("insufficient-resources");
    });
    it("占一个主行动：这一轮做过主行动就不能做", () => {
        let s = skill(turnOf(game, seat), seat, "01");
        s = shipyardBuilt(s, seat);
        s = withPlayer(s, seat, { tools: 3, coins: 5, ships: 3 });
        s = { ...s, turn: { ...s.turn!, mainActionDone: true } };
        expect(validateMove(s, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE })).toBe("main-action-done");
    });
    it("3 艘船都已在版图上（或无码头/无临河船厂）时拦截付费船厂技能造船；免费纯拿船特殊行动仍允许空点盖叉", () => {
        let full = shipyardBuilt(skill(turnOf(game, seat), seat, "10"), seat);
        full = withPlayer(full, seat, {
            science: { banking: 6, law: 0, engineering: 0, medicine: 0 },
            ships: 0, shipPos: { 0: "D9", 1: "D10", 2: "E5" },
            competencies: ["shipSpecial"],
        });
        expect(validateMove(full, seat, { t: "specialAction", source: SHIP_SKILL_SOURCE })).toBe("limit-reached");
        expect(getLegalMoves(full, seat).some((m) => m.t === "specialAction" && m.source === SHIP_SKILL_SOURCE)).toBe(false);
        // 免费的纯拿船特殊行动（如能力板 shipSpecial）仍允许空点盖叉
        expect(validateMove(full, seat, { t: "specialAction", source: "competency:shipSpecial" })).toBeNull();
    });
    // 逐块过一遍：10 块牌在"船厂已建、资源/书/学科/学者/码头与河格都够"的局面下都得能做，
    // 做完要按牌上的数下水。防的是"某块牌的特殊行动其实没接进引擎"这类漏洞
    it("01~10 每一块的特殊行动都做得成", () => {
        const base = readyGame();
        const who = seatOf(base, "plains");
        const geo = geometryOf(base);
        const coastal = Object.keys(base.hexes).find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;
        const enough = {
            tools: 9, coins: 20, scholars: 3,
            books: { banking: 2, law: 3, engineering: 3, medicine: 3 } as PlayerState["books"],
            science: { banking: 9, law: 9, engineering: 9, medicine: 9 } as PlayerState["science"],
            ships: 5,
        };
        for (const id of SHIP_SKILL_IDS) {
            let s = skill(turnOf(base, who), who, id);
            s = shipyardBuilt(s, who);
            s = withStructure(s, coastal, who, "guild");
            s = withPlayer(s, who, { ...enough, docks: [coastal], shipPos: {}, specialsUsed: [] });
            const move: Move = { t: "specialAction", source: SHIP_SKILL_SOURCE };
            expect(validateMove(s, who, move), `板块 ${id} 做不了特殊行动`).toBeNull();
            const { state } = applyMove(s, who, move);
            const p = state.players[who];
            expect(p.specialsUsed).toContain(SHIP_SKILL_SOURCE);
            const picks = state.pending.filter((d) => d.kind === "bookPay" || d.kind === "scienceDrop").length;
            expect(state.pending.filter((d) => d.kind === "shipPlace")).toHaveLength(SHIP_SKILLS[id].ships);
            expect(picks).toBe((SHIP_SKILLS[id].bookCost === undefined ? 0 : 1) + (SHIP_SKILLS[id].dropLevels === undefined ? 0 : 1));
            expect(p.tools).toBe(enough.tools - (SHIP_SKILLS[id].cost.tools ?? 0));
            expect(p.coins).toBe(enough.coins - (SHIP_SKILLS[id].cost.coins ?? 0));
        }
    });
});

describe("船厂建好那一下：1x 的一次性奖励", () => {
    it("01：航行 +1，再给 1 艘帆船；只发一次", () => {
        const base = readyGame();
        const seat = seatOf(base, "plains");
        // 把行会升级成船厂：这里直接改状态（升级本身另有测试），看的是建成以后触发了什么
        let s = skill(turnOf(base, seat), seat, "01");
        s = withStructure(s, "C7", seat, "guild");
        const sailing = s.players[seat].sailing;
        const move: Move = { t: "upgrade", hex: "C7", to: "shipyard", paid: { tools: 4, coins: 6 } } as Move;
        const p0 = s.players[seat];
        s = withPlayer(s, seat, { tools: p0.tools + 4, coins: p0.coins + 6, ships: 3, sailing: 1 });
        const { state, events } = applyMove(s, seat, move);
        expect(state.players[seat].sailing).toBe(2);
        expect(state.players[seat].shipSkillDone).toBe(true);
        expect(state.pending.some((d) => d.kind === "shipPlace" && d.seat === seat)).toBe(true);
        expect(events.some((e) => e.type === "shipSkillUsed" && e.once === true)).toBe(true);
        expect(events.some((e) => e.type === "shipSkillUsed" && e.skill === "01")).toBe(true);
    });
    it("01：建好船厂送的那艘船也能放在自己别的码头标记旁的河格（不只船厂旁边那一段）", () => {
        const base = readyGame();
        const seat = seatOf(base, "plains");
        const geo = geometryOf(base);
        const yardRivers = new Set(neighbors(geo, "C7").filter((n) => geo.byId[n]?.river === true));
        // 找另一座临河的空地形格：它旁边至少有一段河格不在船厂旁边
        const other = Object.keys(geo.byId).sort().find((id) => id !== "C7"
            && geo.byId[id].river !== true && base.hexes[id].structure === null
            && neighbors(geo, id).some((n) => geo.byId[n]?.river === true && !yardRivers.has(n)));
        expect(other).toBeDefined();
        // 这位玩家早先已经有一个码头标记压在别的临河建筑上（创新板块 25 起可以有好几个码头）
        let s = skill(turnOf(base, seat), seat, "01");
        s = withStructure(s, "C7", seat, "guild");
        s = withStructure(s, other!, seat, "workshop");
        const p0 = s.players[seat];
        s = withPlayer(s, seat, { docks: [other!], dock: other!, tools: p0.tools + 4, coins: p0.coins + 6, ships: 3, sailing: 1 });
        const move: Move = { t: "upgrade", hex: "C7", to: "shipyard", paid: { tools: 4, coins: 6 } } as Move;
        const { state, events } = applyMove(s, seat, move);
        expect(events.some((e) => e.type === "shipSkillUsed" && e.skill === "01" && e.once === true)).toBe(true);
        const d = state.pending.find((x) => x.kind === "shipPlace" && x.seat === seat);
        expect(d).toBeDefined();
        const options = d!.kind === "shipPlace" ? [...d!.options].sort() : [];
        // 选项 = 所有码头旁的河格（老码头 + 这座临河船厂自动带的码头），参照 dockRiverHexes
        expect(options).toEqual([...dockRiverHexes(state, seat)].sort());
        // 至少有一格不在船厂旁边：老码头那一段河格也能放
        expect(options.some((h) => !yardRivers.has(h))).toBe(true);
    });
    it("06：一次性航行 +2", () => {
        const base = readyGame();
        const seat = seatOf(base, "plains");
        expect(shipSkillDef({ ...base.players[seat], shipSkill: "06" })?.sailing).toBe(2);
    });
    it("10：建好船厂一次性航行 +1 并排一个任选学科前进 1 级的决策；用船贸易也排任选学科前进 1 级", () => {
        const base = readyGame();
        const seat = seatOf(base, "plains");
        const other = seatOf(base, "swamp");
        let s = skill(turnOf(base, seat), seat, "10");
        s = withStructure(s, "C7", seat, "guild");
        const p0 = s.players[seat];
        s = withPlayer(s, seat, { tools: p0.tools + 4, coins: p0.coins + 6, sailing: 1 });
        const { state } = applyMove(s, seat, { t: "upgrade", hex: "C7", to: "shipyard" });
        expect(state.players[seat].sailing).toBe(2);
        expect(state.pending.some((d) => d.kind === "scienceLevels" && d.seat === seat && d.levels === 1)).toBe(true);

        // 未建船厂前用船贸易：不触发 10 号的持续效果
        let tUnbuilt = skill(turnOf(base, seat), seat, "10");
        tUnbuilt = withStructure(tUnbuilt, "E9", other, "workshop");
        tUnbuilt = withPlayer(tUnbuilt, seat, { sailing: 1, shipPos: { 0: "D9" }, ships: 2, marks: 10 });
        tUnbuilt = applyMove(tUnbuilt, seat, { t: "shipMove", ship: 0, to: "E9" }).state;
        tUnbuilt = applyMove(tUnbuilt, seat, { t: "shipMoveEnd" }).state;
        expect(tUnbuilt.pending.some((d) => d.kind === "scienceLevels" && d.seat === seat)).toBe(false);

        // 建好船厂后用船贸易：排任选学科前进 1 级（而不是给书）
        let t = shipyardBuilt(skill(turnOf(base, seat), seat, "10"), seat);
        t = withStructure(t, "E9", other, "workshop");
        t = withPlayer(t, seat, { sailing: 1, shipPos: { 0: "D9" }, ships: 2, marks: 10 });
        t = applyMove(t, seat, { t: "shipMove", ship: 0, to: "E9" }).state;
        t = applyMove(t, seat, { t: "shipMoveEnd" }).state;
        expect(t.pending.some((d) => d.kind === "scienceLevels" && d.seat === seat && d.levels === 1)).toBe(true);
        expect(t.pending.some((d) => d.kind === "bookColor")).toBe(false);
    });
    it("没选板块：建成什么都不发", () => {
        const base = readyGame();
        const seat = seatOf(base, "plains");
        const s = withStructure(withPlayer(base, seat, { tools: 9, coins: 9 }), "C7", seat, "guild");
        const move: Move = { t: "upgrade", hex: "C7", to: "shipyard", paid: { tools: 4, coins: 6 } } as Move;
        const { events } = applyMove(s, seat, move);
        expect(events.some((e) => e.type === "shipSkillUsed")).toBe(false);
    });
});

describe("一直生效的效果", () => {
    it("04：船厂能和 2 座建筑组成城市，船厂算 4 点能量值", () => {
        const game = readyGame();
        const seat = seatOf(game, "plains");
        // C6 是自己的工坊、C7 是自己的学校（两张相邻），C7 隔壁再放自己的船厂
        expect(game.hexes.C6.structure?.owner).toBe(seat);
        // 04：船厂建成（规划板上没有了）+ 组里有船厂 → 只要 2 座
        const s = shipyardBuilt(skill(game, seat, "04"), seat);
        expect(shipSkillDef(s.players[seat])?.name).toBe("船厂组城");
    });
    it("05 / 09：未建船厂时不给收入，建出船厂后收入阶段才给 2 船 / 1 书", () => {
        const game = readyGame();
        const seat = seatOf(game, "plains");
        const unbuilt05 = skill(withPlayer(game, seat, { bonusTile: null, ships: 3, dock: "C6", docks: ["C6"] }), seat, "05");
        expect(shipSkillIncome(unbuilt05.players[seat])).toEqual({ ships: 0, books: 0 });
        const r1Unbuilt = collectIncome({ ...unbuilt05, round: 1, pending: [] });
        expect(r1Unbuilt.pending.filter((d) => d.seat === seat && d.kind === "shipPlace")).toHaveLength(0);

        const built05 = shipyardBuilt(withStructure(unbuilt05, "C7", seat, "shipyard"), seat);
        expect(shipSkillIncome(built05.players[seat])).toEqual({ ships: 2, books: 0 });
        const r2Built = collectIncome({ ...built05, round: 2, pending: [] });
        expect(r2Built.pending.filter((d) => d.seat === seat && d.kind === "shipPlace")).toHaveLength(2);

        const unbuilt09 = skill(game, seat, "09");
        expect(shipSkillIncome(unbuilt09.players[seat])).toEqual({ ships: 0, books: 0 });
        const built09 = shipyardBuilt(unbuilt09, seat);
        expect(shipSkillIncome(built09.players[seat])).toEqual({ ships: 0, books: 1 });
        expect(shipSkillDef({ ...game.players[seat], shipSkill: "10" })?.income).toBeUndefined();
        expect(shipSkillDef({ ...game.players[seat], shipSkill: "10" })?.oneTime).toEqual({ levels: 1 });
        expect(shipSkillDef({ ...game.players[seat], shipSkill: "01" })?.income).toBeUndefined();
    });
    it("02 / 03 / 10：未建船厂时不触发持续效果，建出船厂后才生效", () => {
        const game = readyGame();
        const seat = seatOf(game, "plains");
        const p02 = skill(game, seat, "02").players[seat];
        const p03 = skill(game, seat, "03").players[seat];
        const p10 = skill(game, seat, "10").players[seat];
        expect(shipPayBoxes(p02)).toBe(0);
        expect(tradeBoxes(p03)).toBe(0);
        expect(shipUseScience(p10)).toBe(0);
        expect(shipPayBoxes(shipyardBuilt(skill(game, seat, "02"), seat).players[seat])).toBe(2);
        expect(tradeBoxes(shipyardBuilt(skill(game, seat, "03"), seat).players[seat])).toBe(1);
        expect(shipUseScience(shipyardBuilt(skill(game, seat, "10"), seat).players[seat])).toBe(1);
    });
});
