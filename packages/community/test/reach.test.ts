// M7-4 第 2 步：第一次达成时、建出某种建筑时另拿能力板块、规划板上的工坊位，和用它们拼的战略家、魔骑士、混沌法师
// （《DIY种族202612_1.pdf》第 6、8、2 页）。照《实现计划-M7-4-通用积木二》v7 第 2.4~2.6 节的裁定表一条一条摆局面测，最后各过一遍准入测试。
// 这几份记录只在测试里（这一课不往游戏里加派系）：在派系工坊里照着录，编号就是一样的。
import { afterAll, describe, expect, it } from "vitest";
import {
    BUILDINGS_TOTAL, applyMove, clearFactions, decisionGroup, decisionRun, factionModule, getLegalMoves, sailingValue, upgradeCost,
    type Decision, type FactionId, type GameEvent, type GameState, type HexId, type Move, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, acceptFaction, defaultParams, normalizeRecord, recordId, recordToModule, registerRecord, validateRecord, type FactionRecord, type Params } from "../src/index.ts";
import { MODES, OPPONENTS } from "./build.ts";
import { FULL, answerAll, draftGame, placeAll, placeNext, scene, seatOf, setsGame, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});
const reach = (what: string, n: number, get: Params) => ({ item: "firstReach", params: params("firstReach", { what, n, ...get }) });

export const STRATEGIST: FactionRecord = {
    ...blank("战略家"), startScience: { law: 1, medicine: 1 }, start: { tools: 1 },
    abilities: [
        reach("workshop", 5, { getGain: { power: 8 } }),
        reach("guild", 3, { getOneLevels: 4 }),
        reach("school", 2, { getGain: { tools: 2 } }),
        reach("big", 2, { getGain: { books: 2 } }),
        reach("anyScience", 12, { getSpades: 2 }),
        reach("tracksTop", 1, { getGain: { coins: 6 } }),
    ],
};
export const MAGIC_KNIGHT: FactionRecord = {
    ...blank("魔骑士"), startScience: { banking: 1, engineering: 1 }, start: { power: 4 },
    abilities: [{ item: "workshopSlots", params: params("workshopSlots", { slots: [3, 5, 7], outGain: { books: 1 }, backGain: { power: 2, vp: 2 } }) }],
};
export const CHAOS: FactionRecord = {
    ...blank("混沌法师"), start: { tools: 1 }, setup: "lateWorkshop",
    abilities: [
        { item: "sailingBonus", params: { n: 1 } },
        { item: "buildCompetency", params: params("buildCompetency", { school: "plain", palace: "take", university: "take" }) },
    ],
};
const ALL = [STRATEGIST, MAGIC_KNIGHT, CHAOS];

const decisionsOf = (state: GameState, seat: Seat, kind: Decision["kind"]) => state.pending.filter((d) => d.seat === seat && d.kind === kind);
const competencies = (state: GameState, seat: Seat) => decisionsOf(state, seat, "competency") as Extract<Decision, { kind: "competency" }>[];
const said = (events: GameEvent[], text: string) => events.some((e) => e.type === "faction" && e.text.includes(text));
/** 不在 row 里的几块空地（摆别的建筑用） */
const spare = (state: GameState, row: HexId[], n: number): HexId[] =>
    Object.keys(state.hexes).filter((id) => state.hexes[id].structure === null && !row.includes(id)).slice(0, n);
/** 在不在 row 里的空地上摆几座 seat 的建筑 */
const place = (state: GameState, seat: Seat, row: HexId[], types: Parameters<typeof withStructure>[3][], extra: { neutral?: boolean } = {}): GameState =>
    spare(state, row, types.length).reduce((s, hex, i) => withStructure(s, hex, seat, types[i], extra), state);
/** 在 row 的第 k 格建一座工坊（前面摆着自己的建筑，够得着） */
const buildAt = (k: number) => (_seat: Seat, row: HexId[]): Move => ({ t: "terraformAndBuild", hex: row[k], spades: 0, build: true });
const build = buildAt(1);
/** 规划板上剩几座照版图上自己的（不算中立的）摆回来：scene 直接摆建筑，规划板没跟着动 */
function syncLeft(state: GameState, seat: Seat): GameState {
    const on = (type: string) => Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === type && !h.structure.neutral).length;
    const left = Object.fromEntries(Object.entries(BUILDINGS_TOTAL).map(([type, n]) => [type, n - on(type)])) as typeof BUILDINGS_TOTAL;
    return withPlayer(state, seat, { buildingsLeft: left });
}

describe("3 份记录", () => {
    it("都合法，能力说明照填的数写出来", () => {
        for (const r of ALL) expect(validateRecord(r), r.name).toEqual([]);
        expect(recordToModule(STRATEGIST).text.lines).toEqual([
            "第一次达成时（每条只给一次）：版图上自己的工坊有 5 座 → 8 能量",
            "第一次达成时（每条只给一次）：行会有 3 座 → 一门学科前进 4 级",
            "第一次达成时（每条只给一次）：学校有 2 座 → 2 工具",
            "第一次达成时（每条只给一次）：宫殿、大学加起来有 2 座 → 2 本任选颜色的书",
            "第一次达成时（每条只给一次）：有一门学科到 12 级 → 2 把免费铲子（在自己的回合里拿到的可以接着建工坊）",
            "第一次达成时（每条只给一次）：航行轨、改造轨都到顶 → 6 金币",
        ]);
        expect(recordToModule(MAGIC_KNIGHT).text.lines).toEqual([
            "工坊从规划板上第 3、5、7 个工坊位建出去时（开局摆放也算）：1 本任选颜色的书",
            "工坊放回规划板上第 3、5、7 个工坊位时（升级成行会）：2 能量、2 分",
        ]);
        expect(recordToModule(CHAOS).text.lines).toEqual([
            "开局：蛇形顺序里不放工坊，所有人放完以后再放一座工坊",
            "建出学校时（行动阶段在自己的家园地形上放下的都算，包括研发创新板块放的中立学校；开局摆放也算），另外拿一块能力板块（不拿那一格的学科和书）",
            "建出宫殿时（行动阶段在自己的家园地形上放下的都算，包括研发创新板块放的中立宫殿；开局摆放也算），另外拿一块能力板块",
            "建出大学时（行动阶段在自己的家园地形上放下的都算，包括研发创新板块放的中立大学；开局摆放也算），另外拿一块能力板块",
        ]);
    });
    it("第一次达成时：可以选好几条，最多 8 条；同一个条件不能写两条；N 照条件查范围；填的先后不同编号一样", () => {
        expect(validateRecord({ ...blank("九条"), abilities: Array.from({ length: 9 }, (_, i) => reach("anyScience", 3 + i, { getGain: { coins: 1 } })) }).join())
            .toContain("最多选 8 条");
        expect(validateRecord({ ...blank("两遍"), abilities: [reach("guild", 3, { getGain: { coins: 1 } }), reach("guild", 3, { getGain: { tools: 1 } })] }).join())
            .toContain("同一个条件写了两条");
        expect(validateRecord({ ...blank("两档"), abilities: [reach("guild", 2, { getGain: { coins: 1 } }), reach("guild", 3, { getGain: { tools: 1 } })] })).toEqual([]);
        expect(validateRecord({ ...blank("越界"), abilities: [reach("university", 2, { getGain: { coins: 1 } })] }).join()).toContain("要填 1~1");
        expect(validateRecord({ ...blank("空"), abilities: [reach("guild", 2, {})] }).join()).toContain("至少要得到一样东西");
        // "两轨都到顶"不看 N：N 填几都是同一份记录
        const n9 = { ...STRATEGIST, abilities: STRATEGIST.abilities.map((a) => (a.params.what === "tracksTop" ? { ...a, params: { ...a.params, n: 9 } } : a)) };
        expect(validateRecord(n9)).toEqual([]);
        expect(recordId(n9)).toBe(recordId(STRATEGIST));
        const reversed = { ...STRATEGIST, abilities: [...STRATEGIST.abilities].reverse() };
        expect(recordId(reversed)).toBe(recordId(STRATEGIST));
        expect(normalizeRecord(reversed).abilities).toEqual(normalizeRecord(STRATEGIST).abilities);
    });
    it("工坊位：至少选一个位置、两样至少一样；位置 1~9 不重复，存的时候排好", () => {
        const slot = (over: Params) => ({ ...blank("位"), abilities: [{ item: "workshopSlots", params: params("workshopSlots", over) }] });
        expect(validateRecord(slot({ outGain: { coins: 1 } })).join()).toContain("至少要选一个位置");
        expect(validateRecord(slot({ slots: [3] })).join()).toContain("至少要有一样得到东西");
        expect(validateRecord(slot({ slots: [3, 3], outGain: { coins: 1 } })).join()).toContain("不能重复");
        expect(validateRecord(slot({ slots: [10], outGain: { coins: 1 } })).join()).toContain("1~9");
        expect(normalizeRecord(slot({ slots: [7, 3, 5], outGain: { coins: 1 } })).abilities[0].params.slots).toEqual([3, 5, 7]);
    });
    it("建出某种建筑时另拿一块：至少一种不是“不拿”", () => {
        expect(validateRecord({ ...blank("空"), abilities: [{ item: "buildCompetency", params: params("buildCompetency", {}) }] }).join()).toContain("至少要有一种建筑");
    });
});

describe("战略家：第一次达成时", () => {
    it("第 5 座工坊：8 能量；只给一次，玩家卡片写着拿过了", () => {
        const id = registerRecord(STRATEGIST);
        const { before, after, seat, row } = scene(id, ["workshop"], build, { edit: (s, seat, row) => place(s, seat, row, ["workshop", "workshop", "workshop"]) });
        expect(said(after.events, "第一次达成：版图上自己的工坊有 5 座")).toBe(true);
        expect(after.events.some((e) => e.type === "resources" && e.seat === seat && e.reason === "faction" && e.delta.power === 8)).toBe(true);
        // 玩家卡片：6 条合成一行，拿过的打 ✓
        const line = (s: GameState) => factionModule(id)!.status!(s.players[seat]);
        expect(line(after.state)).toEqual([{ label: "第一次达成", value: "工坊 5 座 ✓，行会 3 座 ○，学校 2 座 ○，宫殿大学 2 座 ○，学科 12 级 ○，两轨到顶 ○" }]);
        expect(line(before)[0].value.startsWith("工坊 5 座 ○")).toBe(true);
        // 掉下去（升掉一座）再上来（再建一座）：不再给
        const again = { ...after.state, pending: [], turn: { seat, mainActionDone: false, builtHexes: [] } };
        const up = applyMove(again, seat, { t: "upgrade", hex: row[1], to: "guild" });
        const rebuilt = applyMove({ ...up.state, pending: [], turn: { seat, mainActionDone: false, builtHexes: [] } }, seat, { t: "terraformAndBuild", hex: row[2], spades: 0, build: true });
        expect(said([...up.events, ...rebuilt.events], "第一次达成")).toBe(false);
    });
    it("中立的工坊也算", () => {
        const id = registerRecord(STRATEGIST);
        const { after } = scene(id, ["workshop"], build, {
            edit: (s, seat, row) => place(place(s, seat, row, ["workshop", "workshop"]), seat, [...row, ...spare(s, row, 2)], ["workshop"], { neutral: true }),
        });
        expect(said(after.events, "工坊有 5 座")).toBe(true);
    });
    it("同一步达成两条，两条都给", () => {
        const id = registerRecord({ ...blank("两条"), abilities: [reach("workshop", 3, { getGain: { coins: 1 } }), reach("anyScience", 3, { getGain: { tools: 1 } })] });
        // 开局摆了 2 座工坊（开局结束时没达成）；摆好的局面里 2 座、学科 3 级，再建第 3 座：两条一起达成
        const { after, seat } = scene(id, ["workshop", "workshop"], (_s, row) => ({ t: "terraformAndBuild", hex: row[2], spades: 0, build: true }), {
            edit: (s, seat) => withPlayer(s, seat, { science: { ...s.players[seat].science, law: 3 } }),
        });
        expect(said(after.events, "工坊有 3 座")).toBe(true);
        expect(said(after.events, "有一门学科到 3 级")).toBe(true);
        expect(factionModule(id)!.status!(after.state.players[seat])).toEqual([{ label: "第一次达成", value: "工坊 3 座 ✓，学科 3 级 ✓" }]);
    });
    it("别人走的一步也查（达成了马上给）", () => {
        const id = registerRecord({ ...blank("别人"), abilities: [reach("anyScience", 3, { getGain: { coins: 2 } })] });
        const { before, seat } = scene(id, ["workshop"], build);
        const other = 1 - seat;
        const lifted = withPlayer({ ...before, turn: { seat: other, mainActionDone: false, builtHexes: [] } }, seat, { science: { ...before.players[seat].science, law: 3 } });
        const step = applyMove(lifted, other, getLegalMoves(lifted, other)[0]);
        expect(said(step.events, "有一门学科到 3 级")).toBe(true);
        expect(step.state.players[seat].coins).toBe(lifted.players[seat].coins + 2);
    });
    it("行会第 3 座：一门学科前进 4 级的决定；学校第 2 座：2 工具；宫殿、大学加起来 2 座：2 本书", () => {
        const id = registerRecord(STRATEGIST);
        const g = scene(id, ["guild", "guild", "workshop"], (_s, row) => ({ t: "upgrade", hex: row[2], to: "guild" }));
        expect((decisionsOf(g.after.state, g.seat, "scienceLevels") as Extract<Decision, { kind: "scienceLevels" }>[]).some((d) => d.levels === 4)).toBe(true);
        const s = scene(id, ["school", "guild"], (_s, row) => ({ t: "upgrade", hex: row[1], to: "school" }));
        const cost = upgradeCost(s.before, s.seat, s.row[1], "school").tools ?? 0;
        expect(s.after.state.players[s.seat].tools).toBe(s.before.players[s.seat].tools - cost + 2);
        expect(said(s.after.events, "学校有 2 座")).toBe(true);
        const b = scene(id, ["palace", "school"], (_s, row) => ({ t: "upgrade", hex: row[1], to: "university" }));
        expect(said(b.after.events, "宫殿、大学加起来有 2 座")).toBe(true);
        expect(decisionsOf(b.after.state, b.seat, "bookColor").length).toBeGreaterThan(0);
    });
    it("一门学科到 12 级：2 把免费铲子（决定写着可以接着建）；航行轨、改造轨都到顶：6 金币", () => {
        const id = registerRecord(STRATEGIST);
        const top = scene(id, ["workshop"], build, { edit: (s, seat) => withPlayer(s, seat, { science: { ...s.players[seat].science, banking: 12 }, sailing: 3, terraforming: 2 }) });
        const spades = decisionsOf(top.after.state, top.seat, "spades") as Extract<Decision, { kind: "spades" }>[];
        expect(spades.map((d) => [d.spades, d.canBuild])).toContainEqual([2, true]);
        expect(said(top.after.events, "航行轨、改造轨都到顶")).toBe(true);
    });
    it("开局就达成的，开局摆放结束时给（四门学科 1 级）", () => {
        const id = registerRecord({ ...blank("开局"), startScience: { banking: 1, law: 1, engineering: 1, medicine: 1 }, abilities: [reach("allScience", 1, { getGain: { coins: 7 } })] });
        const control = registerRecord({ ...blank("对照"), startScience: { banking: 1, law: 1, engineering: 1, medicine: 1 } });
        const done = placeAll(setsGame([id, "goblins"])).state;
        const ref = placeAll(setsGame([control, "goblins"])).state;
        const seat = seatOf(done, id);
        expect(factionModule(id)!.status!(done.players[seat])[0].value).toBe("四门 1 级 ✓");
        expect(done.players[seat].coins - ref.players[seatOf(ref, control)].coins).toBe(7);
    });
});

describe("魔骑士：规划板上的工坊位", () => {
    it("版图上 2 座、再建一座：拿走第 3 个位置 → 1 本任选颜色的书", () => {
        const id = registerRecord(MAGIC_KNIGHT);
        const { after, seat } = scene(id, ["workshop", "workshop"], buildAt(2), { edit: syncLeft });
        expect(said(after.events, "规划板第 3 个工坊位：建出去")).toBe(true);
        expect(decisionsOf(after.state, seat, "bookColor")).toHaveLength(1);
    });
    it("版图上 3 座、再建一座：第 4 个位置，不给", () => {
        const id = registerRecord(MAGIC_KNIGHT);
        const { after } = scene(id, ["workshop", "workshop", "workshop"], buildAt(3), { edit: syncLeft });
        expect(said(after.events, "工坊位")).toBe(false);
    });
    it("版图上 5 座、升掉一座：放回第 5 个位置 → 2 能量、2 分", () => {
        const id = registerRecord(MAGIC_KNIGHT);
        const { before, after, seat } = scene(id, ["workshop", "workshop", "workshop", "workshop"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "guild" }), {
            edit: (s, seat, row) => syncLeft(place(s, seat, row, ["workshop"]), seat),
        });
        expect(said(after.events, "规划板第 5 个工坊位：放回来")).toBe(true);
        expect(after.events.some((e) => e.type === "resources" && e.seat === seat && e.reason === "faction" && e.delta.power === 2 && e.delta.vp === 2)).toBe(true);
        expect(before.players[seat].buildingsLeft.workshop).toBe(4);
    });
    it("中立工坊不算；一步里同一格先建后升，拿走、放回两边都算", () => {
        const id = registerRecord({ ...blank("位"), abilities: [{ item: "workshopSlots", params: params("workshopSlots", { slots: [3], outGain: { coins: 1 }, backGain: { vp: 1 } }) }] });
        const { before, seat, row } = scene(id, ["workshop", "workshop"], buildAt(2), { edit: syncLeft });
        // 走之前版图上 2 座（row[0]、row[1]），规划板上剩 7 座；下面在 row[3] 上摆
        const hook = factionModule(id)!.afterMove!;
        const move: Move = { t: "terraformAndBuild", hex: row[3], spades: 0, build: true };
        // 中立工坊：版图上多了一座中立的，规划板上没少
        const neutral = withStructure(before, row[3], seat, "workshop", { neutral: true });
        expect(said(hook(neutral, seat, { actor: seat, move, events: [{ type: "built", seat, hex: row[3], structure: "workshop" }] }).events, "工坊位")).toBe(false);
        // 同一格先建后升：规划板上的数前后一样，拿走第 3 个、又放回第 3 个
        const both = withStructure(before, row[3], seat, "guild");
        const events: GameEvent[] = [
            { type: "built", seat, hex: row[3], structure: "workshop" },
            { type: "upgraded", seat, hex: row[3], from: "workshop", to: "guild" },
        ];
        const r = hook(both, seat, { actor: seat, move, events });
        expect(said(r.events, "第 3 个工坊位：建出去")).toBe(true);
        expect(said(r.events, "第 3 个工坊位：放回来")).toBe(true);
    });
    it("开局摆放的工坊也算", () => {
        const id = registerRecord({ ...blank("开局位"), abilities: [{ item: "workshopSlots", params: params("workshopSlots", { slots: [2], outGain: { coins: 3 } }) }] });
        const control = registerRecord(blank("对照二"));
        const done = placeAll(setsGame([id, "goblins"])).state;
        const ref = placeAll(setsGame([control, "goblins"])).state;
        expect(done.players[seatOf(done, id)].coins - ref.players[seatOf(ref, control)].coins).toBe(3);
    });
});

describe("开局摆放算，但开局摆放结束时才给", () => {
    // 彻底版的随机拼派系查出来的：开局摆放时排了免费铲子，铲子改掉别人的家园地形，别人放不下初始建筑
    it("工坊位：开局摆放时不排决定，摆放结束时才排", () => {
        const id = registerRecord({ ...blank("开局铲"), abilities: [{ item: "workshopSlots", params: params("workshopSlots", { slots: [1, 2], outSpades: 2 }) }] });
        let state = setsGame([id, "goblins"]);
        const seat = seatOf(state, id);
        // （引擎自己开局给的铲子 setup-spade-… 不算）
        const mine = (s: GameState) => decisionsOf(s, seat, "spades").filter((d) => d.id.startsWith("brick-"));
        while (state.phase === "setup") {
            expect(mine(state)).toEqual([]);
            state = placeNext(state).state;
        }
        expect(mine(state)).toHaveLength(2);
    });
    it("建出某种建筑时另拿一块：开局摆放时不排，摆放结束时才排；排在自己的开局决定那一段里，两块并列可选", () => {
        const id = registerRecord({ ...blank("开局板块"), setup: "university", abilities: [{ item: "buildCompetency", params: params("buildCompetency", { university: "plain" }) }] });
        // 让前顺位的对手带沙漠规划板（开局有免费铲子决定），确认后顺位的另拿能力板块不会插到对手前面，轮到自己时两张能力板块并列在一起
        let state = draftGame([{ faction: "goblins", planning: "desert" }, { faction: id, planning: "swamp" }]);
        const seat = seatOf(state, id);
        const other = 1 - seat;
        while (state.phase === "setup") {
            expect(competencies(state, seat).filter((d) => d.plain === true)).toEqual([]);
            state = placeNext(state).state;
        }
        expect(competencies(state, seat).map((d) => d.plain)).toEqual([undefined, true]);
        if (state.turnOrder[0] === other) {
            expect(state.pending[0].seat).toBe(other);
            state = answerAll(state, undefined, (s) => s.pending[0]?.seat === seat).state;
        }
        const run = decisionRun(state);
        expect(run.filter((d) => d.kind === "competency").map((d) => (d as Extract<Decision, { kind: "competency" }>).plain)).toEqual([undefined, true]);
        expect(decisionGroup(state)).toHaveLength(run.length);
    });
});

describe("混沌法师：建出某种建筑时另拿能力板块", () => {
    it("航行值 +1", () => {
        const id = registerRecord(CHAOS);
        const s = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(s, id);
        expect(sailingValue(s.players[seat])).toBe(s.players[seat].sailing + 1);
    });
    it("行会升学校：一共两块，普通“选能力板块”在前、“不拿学科和书”在后并列可选，另拿的那块不拿学科和书", () => {
        const id = registerRecord(CHAOS);
        const { before, after, seat } = scene(id, ["guild"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "school" }));
        const both = competencies(after.state, seat);
        expect(both).toHaveLength(2);
        expect(both.map((d) => d.plain)).toEqual([undefined, true]);
        expect(decisionGroup(after.state)).toEqual(both);
        // 先选不拿学科和书的那块：学科、书都不动；再选平常那块：照常
        const plain = both.find((d) => d.plain === true)!;
        const tile = plain.options[0];
        const took = applyMove(after.state, seat, { t: "decide", id: plain.id, choice: { kind: "competency", tile } }).state;
        expect(took.players[seat].science).toEqual(after.state.players[seat].science);
        expect(took.players[seat].books).toEqual(after.state.players[seat].books);
        expect(took.players[seat].competencies).toContain(tile);
        const rest = answerAll(took, undefined, (s) => !s.pending.some((d) => d.seat === seat)).state;
        expect(rest.players[seat].competencies).toHaveLength(before.players[seat].competencies.length + 2);
    });
    it("学校升大学：两块都照常；行会升宫殿：另拿一块（照常）", () => {
        const id = registerRecord(CHAOS);
        const u = scene(id, ["school"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "university" }));
        expect(competencies(u.after.state, u.seat).map((d) => d.plain)).toEqual([undefined, undefined]);
        const p = scene(id, ["guild"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "palace" }));
        expect(competencies(p.after.state, p.seat).map((d) => d.plain)).toEqual([undefined]);
    });
    it("研发创新板块放下的中立学校也算；行动阶段以外、不在家园地形上的不算", () => {
        const id = registerRecord(CHAOS);
        const { before, seat, row } = scene(id, ["workshop"], build);
        const hook = factionModule(id)!.afterMove!;
        const move: Move = { t: "decide", id: "neutral-1", choice: { kind: "neutralBuilding", hex: row[1] } } as Move;
        const placed = withStructure(before, row[1], seat, "school", { neutral: true });
        const events: GameEvent[] = [{ type: "built", seat, hex: row[1], structure: "school" }];
        expect(competencies(hook(placed, seat, { actor: seat, move, events }).state, seat).map((d) => d.plain)).toEqual([true]);
        expect(competencies(hook({ ...placed, phase: "income" }, seat, { actor: seat, move, events }).state, seat)).toEqual([]);
        const elsewhere = { ...placed, hexes: { ...placed.hexes, [row[1]]: { ...placed.hexes[row[1]], terrain: placed.players[1 - seat].homeTerrain } } };
        expect(competencies(hook(elsewhere, seat, { actor: seat, move, events }).state, seat)).toEqual([]);
    });
    it("开局摆放出来的也算：开局放大学的派系，开局结束时一共两块", () => {
        const id = registerRecord({ ...blank("开局大学"), setup: "university", abilities: [{ item: "buildCompetency", params: params("buildCompetency", { university: "take" }) }] });
        const control = registerRecord({ ...blank("开局大学对照"), setup: "university" });
        const mine = answerAll(placeAll(setsGame([id, "goblins"])).state, undefined, (s) => s.phase === "actions").state;
        const ref = answerAll(placeAll(setsGame([control, "goblins"])).state, undefined, (s) => s.phase === "actions").state;
        expect(mine.players[seatOf(mine, id)].competencies.length - ref.players[seatOf(ref, control)].competencies.length).toBe(1);
    });
});

describe("准入测试：3 个派系", () => {
    for (const [i, record] of ALL.entries()) {
        it(`${record.name}`, () => {
            const id: FactionId = registerRecord(record);
            const report = FULL
                ? acceptFaction(id, { options: { expansion: true }, seed: `m742-${i}` })
                : acceptFaction(id, { playerCounts: [2 + (i % 4)], modes: [MODES[i % MODES.length]], options: { expansion: true }, seed: `m742-${i}` });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(FULL ? 12 : 1);
            expect(report.openings).toBe(OPPONENTS);
        }, 600_000);
    }
});
