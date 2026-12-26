// 触发器和 6 个民间派系（M7-3 第 2 步）：《DIY种族202612_1.pdf》第 2~4 页的狸猫族、树精族、深海领主、河精灵、科学家、异教徒，
// 用清单拼出来的记录；照《实现计划-M7-3-通用积木一》第 2 节的裁定表一条一条摆局面测，最后各过一遍准入测试。
// 这 6 份记录只在测试里（和 M7-2 一样不进游戏）：在派系工坊里照着录，编号就是一样的。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, competencyDef, factionModule, getLegalMoves, isInReach, validateMove,
    type Decision, type FactionId, type GameEvent, type GameState, type Move, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, acceptFaction, defaultParams, recordToModule, registerRecord, validateRecord, type FactionRecord, type Params } from "../src/index.ts";
import { MODES, OPPONENTS } from "./build.ts";
import { FULL, answerAll, placeAll, scene, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

/** 清单里某一项的默认参数，再改几个 */
const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

export const RACCOON: FactionRecord = {
    ...blank("狸猫族"), startScience: { medicine: 2 }, start: { tools: 1 }, startAnnexes: 3,
    abilities: [
        { item: "income", params: { gain: { power: 2 } } },
        { item: "incomePer", params: params("incomePer", { what: "annex", gain: { power: 1 } }) },
        { item: "cityExtra", params: params("cityExtra", { annexes: 1 }) },
    ],
};
export const DRYAD: FactionRecord = {
    ...blank("树精族"), startScience: { engineering: 2 }, startAnnexes: 1,
    abilities: [
        { item: "competencyExtra", params: params("competencyExtra", { annexes: 1 }) },
        { item: "passPer", params: params("passPer", { what: "annex", first: { coins: 1 }, second: { vp: 1 } }) },
    ],
};
export const ABYSS: FactionRecord = {
    ...blank("深海领主"), startScience: { law: 3 },
    abilities: [
        { item: "cityMin", params: { n: 3 } },
        { item: "cityExtra", params: params("cityExtra", { competency: true, competencyVp: 4 }) },
    ],
};
export const RIVER_ELF: FactionRecord = {
    ...blank("河精灵"), startScience: { law: 1, medicine: 1 },
    abilities: [
        { item: "setupBridge", params: {} },
        { item: "cityBridges", params: { count: 1, power: 1 } },
        { item: "cityExtra", params: params("cityExtra", { bridgeGain: { coins: 5 }, bridgeLevels: 3 }) },
    ],
};
export const SCIENTIST: FactionRecord = {
    ...blank("科学家"), startScience: { engineering: 1, medicine: 1 }, start: { scholars: 1 },
    abilities: [{ item: "trackStep", params: params("trackStep", { track: "both", levels: 3 }) }],
};
export const HERETIC: FactionRecord = {
    ...blank("异教徒"), startScience: { banking: 1, engineering: 1 },
    abilities: [{ item: "buildExtra", params: params("buildExtra", { when: "both", type: "any", nearOthers: true, firstLevels: 1, second: { power: 2 } }) }],
};
const ALL = [RACCOON, DRYAD, ABYSS, RIVER_ELF, SCIENTIST, HERETIC];

const decisionsOf = (state: GameState, seat: Seat, kind: Decision["kind"]) => state.pending.filter((d) => d.seat === seat && d.kind === kind);
const factionDecision = (state: GameState, key: string) => state.pending.find((d) => d.kind === "faction" && d.key === key) as Extract<Decision, { kind: "faction" }> | undefined;
const fromFaction = (events: GameEvent[], seat: Seat) =>
    events.filter((e): e is Extract<GameEvent, { type: "resources" }> => e.type === "resources" && e.seat === seat && e.reason === "faction");
/** 回应 seat 的专属决策 */
const answer = (state: GameState, seat: Seat, key: string, value: unknown) => {
    const d = factionDecision(state, key)!;
    return applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "faction", value: value as never } });
};

describe("6 份记录", () => {
    it("都合法，能力说明照填的数写出来", () => {
        for (const r of ALL) expect(validateRecord(r), r.name).toEqual([]);
        expect(recordToModule(RACCOON).text.lines).toEqual([
            "每轮收入：版图上自己的每个附楼另外得到 1 能量（\"下一轮收入\"的预览里没算这一项）",
            "组成城市时，另外得到：手上多 1 个附楼",
        ]);
        expect(recordToModule(DRYAD).text.lines).toEqual([
            "拿能力板块时（不管从哪来），另外得到：手上多 1 个附楼",
            "pass 时：版图上自己的每个附楼得到 1 金币 或 1 分（可以一部分拿这样、一部分拿那样）",
        ]);
        expect(recordToModule(ABYSS).text.lines).toEqual([
            "3 座建筑就能组成城市（能量值的要求不变）",
            "组成城市时，可以花 4 分拿一块能力板块（分不够不能换，也可以不换）",
        ]);
        expect(recordToModule(RIVER_ELF).text.lines).toEqual([
            "组成城市时，连着这组建筑的每座自己的桥算 1 座建筑、算 1 点能量值",
            "组成城市时，城里每座自己的桥（一头连着这座城市就算）：5 金币、任选学科前进 3 次（每次 1 级）",
        ]);
        expect(recordToModule(SCIENTIST).text.lines).toEqual(["航行轨或改造轨每前进 1 格（不花钱的也算）：任选学科前进 3 次（每次 1 级）"]);
        expect(recordToModule(HERETIC).text.lines).toEqual([
            "建造或升级建筑时，直接相邻的格子上有别的玩家的建筑：任选学科前进 1 次（每次 1 级），或者 2 能量（二选一）（每次只给一次）",
        ]);
    });
});

describe("狸猫族", () => {
    it("开局：医学 2，多 1 工具，手上 3 个附楼", () => {
        const id = registerRecord(RACCOON);
        const state = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
        const p = state.players[seatOf(state, id)];
        expect(p.annexes).toBe(3);
        expect(p.science.medicine).toBeGreaterThanOrEqual(2);
    });
    it("每轮收入：版图上 2 个附楼，另外 2 能量；手上的不算；别人的不算", () => {
        const id = registerRecord(RACCOON);
        let state = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
        const seat = seatOf(state, id);
        const other = seatOf(state, "goblins");
        state = withStructure(state, "F8", seat, "workshop", { annex: true });
        state = withStructure(state, "F9", seat, "guild", { annex: true });
        state = withStructure(state, "A1", other, "workshop", { annex: true });
        const r = factionModule(id)!.roundStart!(state, seat);
        expect(fromFaction(r.events, seat)).toEqual([{ type: "resources", seat, delta: { power: 2 }, reason: "faction" }]);
        // 没放附楼：不给
        const none = answerAll(placeAll(setsGame([id, "goblins"])).state).state;
        expect(factionModule(id)!.roundStart!(none, seat).events).toEqual([]);
    });
    it("组成城市：手上多 1 个附楼", () => {
        const id = registerRecord(RACCOON);
        // 宫殿、学校、行会 + 新建工坊：4 座 8 点
        const { before, after, seat } = scene(id, ["palace", "school", "guild"], (_s, row) => ({ t: "terraformAndBuild", hex: row[3], spades: 0, build: true }));
        expect(after.state.cities.filter((c) => c.owner === seat)).toHaveLength(1);
        expect(after.state.players[seat].annexes).toBe(before.players[seat].annexes + 1);
    });
    it("宫殿板块 11（免费拿一个城市板块）也算组成城市（12-10）：固定组合开局升宫殿以后选到 11 号，手上多 1 个附楼；以后不再给", () => {
        const id = registerRecord(RACCOON);
        const { before, after, seat } = scene(id, ["guild"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "palace" }), {
            edit: (state) => ({ ...state, board: { ...state.board, palaceTilesAvailable: [11, 17] } }),
        });
        // 升宫殿这一步还没拿板块：不给
        expect(after.state.players[seat].annexes).toBe(before.players[seat].annexes);
        const d = after.state.pending.find((x) => x.seat === seat && x.kind === "palaceTile")!;
        const picked = applyMove(after.state, seat, { t: "decide", id: d.id, choice: { kind: "palaceTile", tile: 11 } });
        expect(picked.state.players[seat].annexes).toBe(before.players[seat].annexes + 1);
        // 城市板块照常选；选完再走一步也不会再给
        const city = picked.state.pending.find((x) => x.seat === seat && x.kind === "cityTile")!;
        expect(city).toMatchObject({ cityId: -1 });
        const chosen = applyMove(picked.state, seat, { t: "decide", id: city.id, choice: { kind: "cityTile", tile: (city as Extract<Decision, { kind: "cityTile" }>).options[0] } });
        expect(chosen.state.players[seat].annexes).toBe(before.players[seat].annexes + 1);
    });
    it("宫殿板块 11：轮抽开局带着这块升宫殿，升的这一步就给；别的宫殿板块不给", () => {
        const id = registerRecord(RACCOON);
        for (const [tile, more] of [[11, 1], [17, 0]] as const) {
            const { before, after, seat } = scene(id, ["guild"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "palace" }), {
                edit: (state, seat) => withPlayer(state, seat, { palaceTile: tile }),
            });
            expect(after.state.players[seat].annexes, `宫殿板块 ${tile}`).toBe(before.players[seat].annexes + more);
        }
    });
});

describe("树精族", () => {
    it("拿能力板块（这里用开局变体“选一块能力板块”拿）：手上多 1 个附楼", () => {
        const id = registerRecord({ ...DRYAD, name: "树精发明", setup: "competency" });
        const start = placeAll(setsGame([id, "goblins"])).state;
        // 展示区洗出来的顺序每局不一样，"第一块"本身可能就给附楼。这里挑一块自己的效果里不带附楼的，
        // 量出来的才是派系能力（拿能力板块时另外得到 1 个附楼）给的那 1 个：开局 1 个 + 这 1 个 = 2 个
        const state = answerAll(start, (_s, moves) => {
            const plain = moves.find((m) => m.t === "decide" && m.choice.kind === "competency" && (competencyDef(m.choice.tile).annexes ?? 0) === 0);
            return plain ?? moves[0];
        }).state;
        const p = state.players[seatOf(state, id)];
        expect(p.competencies).toHaveLength(1);
        expect(competencyDef(p.competencies[0]).annexes ?? 0, "挑的这块本身不带附楼").toBe(0);
        expect(p.annexes).toBe(2);
    });
    it("pass：版图上 2 个附楼（手上的不算），排一个“两样里拆着拿”；拿 1 份金币 1 份分", () => {
        const id = registerRecord(DRYAD);
        const { after, seat } = scene(id, ["workshop", "guild"], (_s, _row, state) => ({ t: "pass", bonusTile: state.board.bonusTiles[0].id }), {
            edit: (state, seat, row) => withStructure(withStructure(state, row[0], seat, "workshop", { annex: true }), row[1], seat, "guild", { annex: true }),
        });
        expect(after.state.players[seat].annexes).toBeGreaterThan(0); // 手上还有，不算
        const split = decisionsOf(after.state, seat, "split");
        expect(split).toMatchObject([{ count: 2, options: [{ coins: 1 }, { vp: 1 }] }]);
        const before = after.state.players[seat];
        const next = applyMove(after.state, seat, { t: "decide", id: split[0].id, choice: { kind: "split", first: 1 } }).state;
        expect(next.players[seat].coins).toBe(before.coins + 1);
        expect(next.players[seat].vp).toBe(before.vp + 1);
    });
    it("pass：版图上没有附楼，不排", () => {
        const id = registerRecord(DRYAD);
        const { after, seat } = scene(id, ["workshop"], (_s, _row, state) => ({ t: "pass", bonusTile: state.board.bonusTiles[0].id }));
        expect(decisionsOf(after.state, seat, "split")).toEqual([]);
    });
});

/** 宫殿 + 学校 + 工坊升行会：3 座 7 点 */
const threeCity = (faction: FactionId, edit?: (state: GameState, seat: Seat) => GameState) =>
    scene(faction, ["palace", "school", "workshop"], (_s, row) => ({ t: "upgrade", hex: row[2], to: "guild" }), edit === undefined ? {} : { edit: (s, seat) => edit(s, seat) });

describe("深海领主", () => {
    it("3 座组成城市；分够 4 分：问要不要换；换了扣 4 分，接着选能力板块", () => {
        const id = registerRecord(ABYSS);
        const { after, seat } = threeCity(id, (s, seat) => withPlayer(s, seat, { vp: 20 }));
        expect(after.state.cities.filter((c) => c.owner === seat)).toHaveLength(1);
        const d = factionDecision(after.state, "cityCompetency")!;
        expect(d).toBeDefined();
        // 先选城市板块（排在前面），再问换不换
        const order = after.state.pending.filter((x) => x.seat === seat).map((x) => x.kind);
        expect(order.indexOf("cityTile")).toBeLessThan(order.indexOf("faction"));
        expect(getLegalMoves(after.state, seat).filter((m) => m.t === "decide" && m.choice.kind === "faction")).toHaveLength(2);
        const vp = after.state.players[seat].vp;
        const bought = answer(after.state, seat, "cityCompetency", true);
        expect(bought.state.players[seat].vp).toBe(vp - 4);
        expect(decisionsOf(bought.state, seat, "competency")).toHaveLength(1);
        const kept = answer(after.state, seat, "cityCompetency", false);
        expect(kept.state.players[seat].vp).toBe(vp);
        expect(decisionsOf(kept.state, seat, "competency")).toHaveLength(0);
    });
    it("分不够 4 分：不问（问题 1）", () => {
        const id = registerRecord(ABYSS);
        const { after, seat } = threeCity(id, (s, seat) => withPlayer(s, seat, { vp: 3 }));
        expect(after.state.cities.filter((c) => c.owner === seat)).toHaveLength(1);
        expect(factionDecision(after.state, "cityCompetency")).toBeUndefined();
    });
});

describe("河精灵", () => {
    it("开局所有人放完以后免费建一座桥", () => {
        const id = registerRecord(RIVER_ELF);
        const state = placeAll(setsGame([id, "goblins"])).state;
        expect(decisionsOf(state, seatOf(state, id), "bridge")).toHaveLength(1);
    });
    it("宫殿 + 学校 + 新建工坊（3 座 6 点），连着 1 座桥：桥算 1 座 1 点，组成城市；这座桥另外 5 金币、学科 3 次", () => {
        const id = registerRecord(RIVER_ELF);
        const { before, after, seat } = scene(id, ["palace", "school"], (_s, row) => ({ t: "terraformAndBuild", hex: row[2], spades: 0, build: true }), {
            edit: (s, seat, row) => ({ ...s, bridges: [...s.bridges, { owner: seat, a: row[1], b: "A1" }] }),
        });
        expect(after.state.cities.filter((c) => c.owner === seat)).toHaveLength(1);
        expect(fromFaction(after.events, seat)).toContainEqual({ type: "resources", seat, delta: { coins: 5 }, reason: "faction" });
        expect(decisionsOf(after.state, seat, "scienceLevels").filter((d) => d.id.includes("cityExtra"))).toHaveLength(3);
        expect(after.state.players[seat].coins).toBe(before.players[seat].coins - 2 + 5); // 建工坊 2 金币
    });
    it("城里 2 座桥：10 金币、学科 6 次", () => {
        const id = registerRecord(RIVER_ELF);
        const { after, seat } = scene(id, ["palace", "school", "guild"], (_s, row) => ({ t: "terraformAndBuild", hex: row[3], spades: 0, build: true }), {
            edit: (s, seat, row) => ({ ...s, bridges: [...s.bridges, { owner: seat, a: row[0], b: "A1" }, { owner: seat, a: row[1], b: "A3" }] }),
        });
        expect(fromFaction(after.events, seat)).toContainEqual({ type: "resources", seat, delta: { coins: 10 }, reason: "faction" });
        expect(decisionsOf(after.state, seat, "scienceLevels").filter((d) => d.id.includes("cityExtra"))).toHaveLength(6);
    });
});

describe("科学家", () => {
    it("升一格航行轨：学科 3 次；升一格改造轨也是", () => {
        const id = registerRecord(SCIENTIST);
        for (const track of ["sailing", "terraforming"] as const) {
            const { after, seat } = scene(id, ["workshop"], () => ({ t: "advanceTrack", track }), {
                edit: (s, seat) => withPlayer(s, seat, { scholars: 3, power: [0, 0, 12] }),
            });
            expect(after.events.some((e) => e.type === "track" && e.seat === seat), track).toBe(true);
            expect(decisionsOf(after.state, seat, "scienceLevels").filter((d) => d.id.includes("trackStep")), track).toHaveLength(3);
        }
    });
    it("一次前进 2 格（问题 3）：6 次", () => {
        const id = registerRecord(SCIENTIST);
        const state = turnOf(answerAll(placeAll(setsGame([id, "goblins"])).state).state, 0);
        const seat = seatOf(state, id);
        const step = { actor: seat, move: { t: "pass" } as Move, events: [{ type: "track", seat, track: "sailing", from: 1, to: 3 }] as GameEvent[] };
        const r = factionModule(id)!.afterMove!(state, seat, step);
        expect(decisionsOf(r.state, seat, "scienceLevels")).toHaveLength(6 + decisionsOf(state, seat, "scienceLevels").length);
        // 别人的升轨不算
        const other = factionModule(id)!.afterMove!(state, seat, { ...step, events: [{ type: "track", seat: 1 - seat, track: "sailing", from: 1, to: 2 }] });
        expect(other.state).toBe(state);
    });
});

describe("异教徒", () => {
    /** 在 row[3] 建工坊（前面三格是自己的建筑，组不成城：只有 2+1 点）；near：row[3] 旁边放一座哥布林的建筑 */
    const buildNear = (id: FactionId, near: "workshop" | "neutral" | null) =>
        scene(id, ["workshop"], (_s, row) => ({ t: "terraformAndBuild", hex: row[2], spades: 0, build: true }), {
            edit: (s, seat, row) => (near === null ? s : withStructure(s, row[3], 1 - seat, near === "neutral" ? "tower" : "workshop", { neutral: near === "neutral" })),
        });
    it("挨着别人的建筑建工坊：问学科还是能量；选能量 +2，选学科排 1 次学科", () => {
        const id = registerRecord(HERETIC);
        const { after, seat, row } = buildNear(id, "workshop");
        const d = factionDecision(after.state, "buildChoice")!;
        expect(d).toBeDefined();
        // 两个选项都对着建的那一格（界面在地图上描亮框）
        expect(factionModule(id)!.choices!(after.state, seat, d).map((c) => c.hex)).toEqual([row[2], row[2]]);
        const power = answer(after.state, seat, "buildChoice", 1);
        expect(fromFaction(power.events, seat)).toEqual([{ type: "resources", seat, delta: { power: 2 }, reason: "faction" }]);
        const level = answer(after.state, seat, "buildChoice", 0);
        expect(decisionsOf(level.state, seat, "scienceLevels").length).toBe(decisionsOf(after.state, seat, "scienceLevels").length + 1);
    });
    it("挨着别人放的中立建筑也算（问题 4）", () => {
        const id = registerRecord(HERETIC);
        expect(factionDecision(buildNear(id, "neutral").after.state, "buildChoice")).toBeDefined();
    });
    it("不挨着别人的建筑：不问", () => {
        const id = registerRecord(HERETIC);
        expect(factionDecision(buildNear(id, null).after.state, "buildChoice")).toBeUndefined();
    });
    it("升级也算：挨着别人的建筑把工坊升成行会", () => {
        const id = registerRecord(HERETIC);
        const { after } = scene(id, ["workshop"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "guild" }), {
            edit: (s, seat, row) => withStructure(s, row[1], 1 - seat, "workshop"),
        });
        expect(factionDecision(after.state, "buildChoice")).toBeDefined();
    });
    it("开局摆放不算：放初始工坊、开局变体放的建筑挨着别人也不问；同样的事件换成平常的一步就问", () => {
        const id = registerRecord(HERETIC);
        const { before, seat, row } = buildNear(id, "workshop");
        const built: GameEvent[] = [{ type: "built", seat, hex: row[2], structure: "workshop" }];
        const hook = factionModule(id)!.afterMove!;
        const setupMove = (moveId: string): Move => ({ t: "decide", id: moveId, choice: { kind: "initialWorkshop", hex: row[2] } });
        for (const moveId of ["initialWorkshop-0", "setup-university-0", "setup-late-0-0"]) {
            expect(hook(before, seat, { actor: seat, move: setupMove(moveId), events: built }).state, moveId).toBe(before);
        }
        const normal = hook(before, seat, { actor: seat, move: { t: "terraformAndBuild", hex: row[2], spades: 0, build: true }, events: built });
        expect(factionDecision(normal.state, "buildChoice")).toBeDefined();
        // 整个开局走一遍，也没有问过
        expect(factionDecision(placeAll(setsGame([id, "goblins"])).state, "buildChoice")).toBeUndefined();
    });
});

// 12-10 彻底版的随机拼派系查出来的：同一个人同时等着两个"选能力板块"的决策（升学校给一块，同一步组城、"组成城市时另外得到"又给一块），
// 两个决策的选项都是排的那一刻算的，先选的那块拿走以后，另一个里还列着它，能拿到两块一样的。引擎的老问题（官方派系极少碰到），
// 12-10 你同意改引擎：每一步做完把等着的选板块决策重新筛一遍（competency.ts 的 refreshCompetencyDecisions，《改动说明-选能力板块的决策重新筛选项》）
describe("同时等着两个选能力板块的决策", () => {
    it("先选的那块，另一个决策里不能再选", () => {
        const id = registerRecord({ ...blank("两块板块"), abilities: [{ item: "cityMin", params: { n: 3 } }, { item: "cityExtra", params: params("cityExtra", { competency: true }) }] });
        // 宫殿 3 + 行会 2 + 行会升学校 2：3 座 7 点组成城市，升学校本身也给一块能力板块
        const { after, seat } = scene(id, ["palace", "guild", "guild"], (_s, row) => ({ t: "upgrade", hex: row[2], to: "school" }));
        const both = decisionsOf(after.state, seat, "competency") as Extract<Decision, { kind: "competency" }>[];
        expect(both).toHaveLength(2);
        const tile = both[0].options.find((t) => both[1].options.includes(t))!;
        const first = applyMove(after.state, seat, { t: "decide", id: both[0].id, choice: { kind: "competency", tile } }).state;
        const again = { t: "decide" as const, id: both[1].id, choice: { kind: "competency" as const, tile } };
        expect(validateMove(first, seat, again)).not.toBeNull();
    });
});

// 12-15：蜥蜴（DIY@洛瑞）组城的二选一进了清单（cityHomeWorkshop，引擎会处理的一项）
describe("组成城市时，把一座工坊放到任意一个空的家园地形格上", () => {
    const cityParams = (over: Params): Params => params("city", over);
    /** 够不着的一个空格，改成 seat 的家园地形 */
    const farHome = (state: GameState, seat: Seat): { state: GameState; hex: string } => {
        const home = state.players[seat].homeTerrain;
        const hex = Object.keys(state.hexes).find((h) => state.hexes[h].structure === null && state.hexes[h].terrain !== home && !isInReach(state, seat, h))!;
        return { state: { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: home } } }, hex };
    };
    // 宫殿、学校、行会 + 新建工坊：4 座 8 点组成城市
    const found = (id: FactionId) => scene(id, ["palace", "school", "guild"], (_s, row) => ({ t: "terraformAndBuild", hex: row[3], spades: 0, build: true }));

    it("只选这一项：选城市板块后面排一个放工坊的决策，哪块空的家园地形都行，不花钱，可以不放", () => {
        const id = registerRecord({ ...blank("游侠"), abilities: [{ item: "cityHomeWorkshop", params: {} }] });
        const { after, seat } = found(id);
        const place = decisionsOf(after.state, seat, "placeBuilding");
        expect(place).toEqual([{ id: expect.any(String), seat, kind: "placeBuilding", structure: "workshop" }]);
        expect(decisionsOf(after.state, seat, "spades")).toEqual([]);
        const { state, hex } = farHome(after.state, seat);
        const before = state.players[seat];
        const move = { t: "decide" as const, id: place[0].id, choice: { kind: "placeBuilding" as const, hex } };
        expect(validateMove(state, seat, move)).toBeNull();
        const placed = applyMove(state, seat, move).state;
        expect(placed.hexes[hex].structure).toMatchObject({ owner: seat, type: "workshop", neutral: false });
        expect(placed.players[seat]).toMatchObject({ coins: before.coins, tools: before.tools, buildingsLeft: { workshop: before.buildingsLeft.workshop - 1 } });
        expect(validateMove(state, seat, { t: "decide", id: place[0].id, choice: { kind: "placeBuilding", skip: true } })).toBeNull();
    });
    it("和“免费铲子并免费建工坊”一起选：二选一，一个铲子决策带 anyHome，够不着的家园地形格也能放", () => {
        const id = registerRecord({
            ...blank("洛瑞蜥蜴"),
            abilities: [{ item: "city", params: cityParams({ power: 3, spadeAndWorkshop: true }) }, { item: "cityHomeWorkshop", params: {} }],
        });
        const { after, seat } = found(id);
        expect(decisionsOf(after.state, seat, "placeBuilding")).toEqual([]);
        const spades = decisionsOf(after.state, seat, "spades");
        expect(spades).toEqual([{ id: expect.any(String), seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true, anyHome: true }]);
        const { state, hex } = farHome(after.state, seat);
        const move = { t: "decide" as const, id: spades[0].id, choice: { kind: "spades" as const, hex, build: true } };
        expect(validateMove(state, seat, move)).toBeNull();
        const placed = applyMove(state, seat, move).state;
        expect(placed.hexes[hex].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(decisionsOf(placed, seat, "spades")).toEqual([]);
    });
    it("只选“免费铲子并免费建工坊”（官方蜥蜴）：没有 anyHome，够不着的家园地形格放不了", () => {
        const id = registerRecord({ ...blank("官方蜥蜴"), abilities: [{ item: "city", params: cityParams({ spadeAndWorkshop: true }) }] });
        const { after, seat } = found(id);
        const spades = decisionsOf(after.state, seat, "spades");
        expect(spades).toEqual([{ id: expect.any(String), seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true }]);
        const { state, hex } = farHome(after.state, seat);
        expect(validateMove(state, seat, { t: "decide", id: spades[0].id, choice: { kind: "spades", hex, build: true } })).toBe("not-in-reach");
    });
});

describe("准入测试：6 个派系", () => {
    // 平常每个打一局（开局方式、人数轮着换）加开局配对；彻底版 12 局（2~5 人 × 三种开局）加开局配对
    for (const [i, record] of ALL.entries()) {
        it(`${record.name}`, () => {
            const id = registerRecord(record);
            const report = FULL
                ? acceptFaction(id, { options: { expansion: true }, seed: `diy-${i}` })
                : acceptFaction(id, { playerCounts: [2 + (i % 4)], modes: [MODES[i % MODES.length]], options: { expansion: true }, seed: `diy-${i}` });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(FULL ? 12 : 1);
            expect(report.openings).toBe(OPPONENTS);
        }, 600_000);
    }
});
