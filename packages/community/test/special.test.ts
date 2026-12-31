// M7-4 第 1 步：两个派系特殊行动、宫殿从学校升、两个开局变体，和用它们拼的造物师、圣禽族、魔盗者
// （《DIY种族202612_1.pdf》第 2、6、8 页）。照《实现计划-M7-4-通用积木二》第 2.1~2.3 节的裁定表一条一条摆局面测，最后各过一遍准入测试。
// 这几份记录只在测试里（这一课不往游戏里加派系）：在派系工坊里照着录，编号就是一样的。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionModule, getLegalMoves, setupPieceChoices, validateMove,
    type Decision, type FactionId, type GameState, type Move, type Seat, type SetupMode,
} from "@aoi/engine/aoi";
import { CATALOG, acceptFaction, defaultParams, recordToModule, registerRecord, validateRecord, type FactionRecord, type Params } from "../src/index.ts";
import { MODES, OPPONENTS } from "./build.ts";
import { FULL, answerAll, draftGame, firstFreeHome, placeAll, scene, seatOf, setsGame, withPlayer } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

export const CRAFTER: FactionRecord = {
    ...blank("造物师"), startScience: { law: 1, engineering: 1 },
    abilities: [
        { item: "competencyExtra", params: params("competencyExtra", { gain: { power: 6, tools: 1 } }) },
        { item: "palaceFrom", params: { from: "school" } },
    ],
};
export const HOLY_BIRD: FactionRecord = {
    ...blank("圣禽族"), startScience: { banking: 2 }, setup: "guildSwap",
    abilities: [
        { item: "incomePer", params: params("incomePer", { what: "guild", gain: { coins: 2 } }) },
        { item: "specialPick", params: params("specialPick", { cost: { coins: 5 }, aGain: { tools: 2 }, bOneLevels: 3 }) },
    ],
};
export const THIEF: FactionRecord = {
    ...blank("魔盗者"), startScience: { banking: 1, law: 1 }, start: { scholars: 1 },
    abilities: [{ item: "specialRefill", params: params("specialRefill", { booksAt: 1, booksGain: 1, coinsAt: 3, coinsGain: 3, toolsAt: 1, toolsGain: 1 }) }],
};
const ALL = [CRAFTER, HOLY_BIRD, THIEF];

const decisionsOf = (state: GameState, seat: Seat, kind: Decision["kind"]) => state.pending.filter((d) => d.seat === seat && d.kind === kind);
const actionMoves = (state: GameState, seat: Seat) => getLegalMoves(state, seat).filter((m): m is Extract<Move, { t: "factionAction" }> => m.t === "factionAction");
/** 下一轮开始：叫派系模块的 roundStart */
const nextRound = (state: GameState, id: FactionId, seat: Seat) => factionModule(id)!.roundStart!(state, seat).state;

describe("3 份记录", () => {
    it("都合法，能力说明照填的数写出来", () => {
        for (const r of ALL) expect(validateRecord(r), r.name).toEqual([]);
        expect(recordToModule(CRAFTER).text.lines).toEqual([
            "拿能力板块时（不管从哪来），另外得到：1 工具、6 能量",
            "宫殿从学校升（行会不能再升宫殿；费用照旧）",
        ]);
        expect(recordToModule(HOLY_BIRD).text.lines).toEqual([
            "开局：放的两座里一座是工坊、一座是行会，先放哪座自己挑",
            "每轮收入：版图上自己的每个行会另外得到 2 金币（\"下一轮收入\"的预览里没算这一项）",
            "派系特殊行动（每轮一次）：付 5 金币，2 工具，或者 一门学科前进 3 级（挑一样）",
        ]);
        expect(recordToModule(THIEF).text.lines).toEqual([
            "派系特殊行动（每轮一次）：金币不多于 3 时得 3 金币；工具不多于 1 时得 1 工具；书（各色加起来）不多于 1 时得 1 本任选颜色的书（对得上几样给几样，一样都对不上也能做）",
        ]);
    });
    it("圣禽族、魔盗者的橙色八边形位置挂在派系层 FactionModule.text.spot（其他通用派系不被污染，显式 record.spot 可覆盖）", () => {
        // 老版 617×413 角色卡按派系板 900×610 换算量出来的位置
        expect(recordToModule(HOLY_BIRD).text.spot).toEqual({ x: 0.1225, y: 0.799, d: 0.219 });
        expect(recordToModule(THIEF).text.spot).toEqual({ x: 0.1225, y: 0.349, d: 0.217 });
        // 其他自定义派系使用同一通用积木时不会继承圣禽族/魔盗者的卡图坐标
        const customPick: FactionRecord = { ...HOLY_BIRD, name: "星辰学者" };
        const customRefill: FactionRecord = { ...THIEF, name: "补给工匠" };
        expect(recordToModule(customPick).text.spot).toBeUndefined();
        expect(recordToModule(customRefill).text.spot).toBeUndefined();
        // 派系记录显式声明 spot 时直接生效，且通过合法性校验
        const withSpot: FactionRecord = { ...customPick, spot: { x: 0.2, y: 0.7, d: 0.18 } };
        expect(validateRecord(withSpot)).toEqual([]);
        expect(recordToModule(withSpot).text.spot).toEqual({ x: 0.2, y: 0.7, d: 0.18 });
    });
    it("两项特殊行动和别的占八边形的项只能选一样", () => {
        const both = { ...HOLY_BIRD, abilities: [...HOLY_BIRD.abilities, THIEF.abilities[0]] };
        expect(validateRecord(both).join()).toContain("只有一个位置");
        const withOld = { ...THIEF, abilities: [...THIEF.abilities, { item: "special", params: params("special", { gain: { coins: 1 } }) }] };
        expect(validateRecord(withOld).join()).toContain("只有一个位置");
    });
    it("参数校验：从几样里挑一样一样都不填、手上少的补上一样都不补，都不合法；付书不在付出里", () => {
        const empty = { ...blank("空"), abilities: [{ item: "specialPick", params: params("specialPick", { cost: { coins: 1 } }) }] };
        expect(validateRecord(empty).join()).toContain("至少要填一样");
        const none = { ...blank("空"), abilities: [{ item: "specialRefill", params: params("specialRefill", { coinsAt: 3 }) }] };
        expect(validateRecord(none).join()).toContain("至少要补一样");
        const books = { ...blank("付书"), abilities: [{ item: "specialPick", params: params("specialPick", { cost: { books: 1 }, aGain: { coins: 1 } }) }] };
        expect(validateRecord(books)).not.toEqual([]);
    });
});

describe("造物师：宫殿从学校升", () => {
    it("学校能升宫殿，费用 4 工具 6 金币，学校回规划板", () => {
        const id = registerRecord(CRAFTER);
        const { before, after, seat, row } = scene(id, ["school"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "palace" }));
        const [b, a] = [before.players[seat], after.state.players[seat]];
        expect(after.state.hexes[row[0]].structure?.type).toBe("palace");
        expect(b.tools - a.tools).toBe(4);
        expect(b.coins - a.coins).toBe(6);
        expect(a.buildingsLeft.school).toBe(b.buildingsLeft.school + 1);
        expect(a.buildingsLeft.palace).toBe(b.buildingsLeft.palace - 1);
    });
    it("行会不能再升宫殿，还能升学校；学校照样能升大学", () => {
        const id = registerRecord(CRAFTER);
        const { before, seat, row } = scene(id, ["guild", "school"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "school" }));
        expect(validateMove(before, seat, { t: "upgrade", hex: row[0], to: "palace" })).toBe("cannot-upgrade");
        expect(validateMove(before, seat, { t: "upgrade", hex: row[1], to: "university" })).toBeNull();
        // 电脑会走这一步：列出来的走法里有学校升宫殿，没有行会升宫殿
        const ups = getLegalMoves(before, seat).filter((m) => m.t === "upgrade" && m.to === "palace");
        expect(ups).toEqual([{ t: "upgrade", hex: row[1], to: "palace" }]);
    });
    it("中立学校不能升宫殿，自己的学校照样能升（引擎 M7-4 起告诉是哪一格）", () => {
        const id = registerRecord(CRAFTER);
        const { before, seat, row } = scene(id, ["school"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "university" }), {
            edit: (s, seat, row) => ({ ...s, hexes: { ...s.hexes, [row[1]]: { ...s.hexes[row[1]], structure: { owner: seat, type: "school", neutral: true, annex: false, city: null } } } }),
        });
        expect(validateMove(before, seat, { t: "upgrade", hex: row[0], to: "palace" })).toBeNull();
        expect(validateMove(before, seat, { t: "upgrade", hex: row[1], to: "palace" })).toBe("cannot-upgrade");
    });
    it("官方派系不受影响：行会照样升宫殿，学校不能", () => {
        const { before, seat, row } = scene("goblins", ["guild", "school"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "palace" }));
        expect(validateMove(before, seat, { t: "upgrade", hex: row[1], to: "palace" })).toBe("cannot-upgrade");
    });
    it("拿能力板块时另外得到 6 能量 1 工具：行会升学校拿一块", () => {
        const id = registerRecord(CRAFTER);
        const { after, seat } = scene(id, ["guild"], (_s, row) => ({ t: "upgrade", hex: row[0], to: "school" }));
        const d = decisionsOf(after.state, seat, "competency")[0] as Extract<Decision, { kind: "competency" }>;
        const before = after.state.players[seat];
        const took = applyMove(after.state, seat, { t: "decide", id: d.id, choice: { kind: "competency", tile: d.options[0] } });
        const a = answerAll(took.state, undefined, (s) => !s.pending.some((x) => x.seat === seat)).state.players[seat];
        expect(a.tools).toBeGreaterThanOrEqual(before.tools + 1);
        expect(took.events.some((e) => e.type === "resources" && e.seat === seat && e.reason === "faction" && e.delta.power === 6 && e.delta.tools === 1)).toBe(true);
    });
});

describe("圣禽族：特殊行动付 5 金币，2 工具或一门学科 3 级", () => {
    it("列出两种选法，挑第一样：付 5 金币得 2 工具，算主行动", () => {
        const id = registerRecord(HOLY_BIRD);
        const { before, seat } = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 0 }));
        expect(actionMoves(before, seat).map((m) => m.args)).toEqual([0, 1]);
        const after = applyMove(before, seat, { t: "factionAction", action: "specialPick", args: 0 }).state;
        expect(before.players[seat].coins - after.players[seat].coins).toBe(5);
        expect(after.players[seat].tools - before.players[seat].tools).toBe(2);
        expect(after.turn?.mainActionDone).toBe(true);
    });
    it("挑第二样：排一个\"一门学科前进 3 级\"的决策", () => {
        const id = registerRecord(HOLY_BIRD);
        const { after, seat } = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 1 }));
        const d = decisionsOf(after.state, seat, "scienceLevels");
        expect(d).toHaveLength(1);
        expect((d[0] as Extract<Decision, { kind: "scienceLevels" }>).levels).toBe(3);
    });
    it("每轮一次：做过以后不再列出，玩家卡片写着用过了；下一轮开始清掉", () => {
        const id = registerRecord(HOLY_BIRD);
        const { after, seat } = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 0 }));
        const used = { ...after.state, turn: { seat, mainActionDone: false, builtHexes: [] } };
        expect(actionMoves(used, seat)).toEqual([]);
        expect(validateMove(used, seat, { t: "factionAction", action: "specialPick", args: 0 })).not.toBeNull();
        expect(factionModule(id)!.status!(used.players[seat])).toEqual([{ label: "派系特殊行动", value: "这一轮用过了" }]);
        const next = nextRound(used, id, seat);
        expect(factionModule(id)!.status!(next.players[seat])).toEqual([{ label: "派系特殊行动", value: "这一轮还能用" }]);
        expect(actionMoves(next, seat)).toHaveLength(2);
    });
    it("金币不够 5 不列出；已经做过主行动也不能做", () => {
        const id = registerRecord(HOLY_BIRD);
        const { before, seat } = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 0 }));
        expect(actionMoves(withPlayer(before, seat, { coins: 4 }), seat)).toEqual([]);
        const done = { ...before, turn: { ...before.turn!, mainActionDone: true } };
        expect(validateMove(done, seat, { t: "factionAction", action: "specialPick", args: 0 })).not.toBeNull();
    });
    it("只填了一样就直接给，不用挑；不算主行动的做完还能做主行动", () => {
        const id = registerRecord({ ...blank("一样"), abilities: [{ item: "specialPick", params: params("specialPick", { aGain: { coins: 2 }, free: true }) }] });
        const { before, after, seat } = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick" }));
        expect(actionMoves(before, seat)).toEqual([{ t: "factionAction", action: "specialPick" }]);
        expect(after.state.players[seat].coins - before.players[seat].coins).toBe(2);
        expect(after.state.turn?.mainActionDone).toBe(false);
    });
    it("免费铲子和能力板块：排决策", () => {
        const id = registerRecord({ ...blank("铲子"), abilities: [{ item: "specialPick", params: params("specialPick", { aSpades: 2, bCompetency: "take", cCompetency: "plain" }) }] });
        const spade = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 0 }));
        const s = decisionsOf(spade.after.state, spade.seat, "spades")[0] as Extract<Decision, { kind: "spades" }>;
        expect(s.spades).toBe(2);
        const comp = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 1 }));
        const c = decisionsOf(comp.after.state, comp.seat, "competency") as Extract<Decision, { kind: "competency" }>[];
        expect(c).toHaveLength(1);
        expect(c[0].plain).toBeUndefined();
        // 第三样：拿一块，不拿那一格的学科和书（决定上带着 plain）
        const plain = scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialPick", args: 2 }));
        const pc = decisionsOf(plain.after.state, plain.seat, "competency") as Extract<Decision, { kind: "competency" }>[];
        expect(pc[0].plain).toBe(true);
        expect(recordToModule({ ...blank("铲子"), abilities: [{ item: "specialPick", params: params("specialPick", { aSpades: 2, bCompetency: "take", cCompetency: "plain" }) }] }).text.lines[0])
            .toContain("拿一块能力板块（不拿那一格的学科和书）");
    });
});

describe("魔盗者：手上少的补上", () => {
    const go = (coins: number, tools: number, books: Partial<Record<"banking" | "law" | "engineering" | "medicine", number>>) => {
        const id = registerRecord(THIEF);
        return scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialRefill" }), {
            edit: (s, seat) => withPlayer(s, seat, { coins, tools, books: { banking: 0, law: 0, engineering: 0, medicine: 0, ...books } }),
        });
    };
    it("三样都对得上：3 金币、1 工具、1 本任选颜色的书（排选颜色的决策）", () => {
        const { before, after, seat } = go(3, 1, { law: 1 });
        expect(after.state.players[seat].coins - before.players[seat].coins).toBe(3);
        expect(after.state.players[seat].tools - before.players[seat].tools).toBe(1);
        expect(decisionsOf(after.state, seat, "bookColor")).toHaveLength(1);
        expect(after.state.turn?.mainActionDone).toBe(true);
    });
    it("书各色加起来算：两种颜色各 1 本就是 2 本，不补书", () => {
        const { after, seat } = go(3, 1, { law: 1, banking: 1 });
        expect(decisionsOf(after.state, seat, "bookColor")).toHaveLength(0);
    });
    it("一样都对不上也能做，什么都拿不到，算主行动、这一轮用掉了", () => {
        const { before, after, seat } = go(10, 5, { law: 3 });
        const [b, a] = [before.players[seat], after.state.players[seat]];
        expect([a.coins, a.tools]).toEqual([b.coins, b.tools]);
        expect(after.events.some((e) => e.type === "faction" && e.text.includes("什么都没拿到"))).toBe(true);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(actionMoves({ ...after.state, turn: { seat, mainActionDone: false, builtHexes: [] } }, seat)).toEqual([]);
    });
    it("能量看第 III 区", () => {
        const id = registerRecord({ ...blank("能量"), abilities: [{ item: "specialRefill", params: params("specialRefill", { powerAt: 2, powerGain: 3 }) }] });
        const at = (power: [number, number, number]) => scene(id, ["workshop"], () => ({ t: "factionAction", action: "specialRefill" }), { edit: (s, seat) => withPlayer(s, seat, { power }) });
        const low = at([5, 5, 2]);
        expect(low.after.events.some((e) => e.type === "resources" && e.seat === low.seat && e.delta.power === 3)).toBe(true);
        const high = at([0, 0, 3]);
        expect(high.after.events.some((e) => e.type === "faction" && e.text.includes("什么都没拿到"))).toBe(true);
    });
});

/** 开局摆放做完，seat 放了哪些建筑（按顺序） */
const placedBy = (start: GameState, seat: Seat) => placeAll(start).placed.filter((p) => p.seat === seat).map((p) => p.structure);
const COUNTS = [2, 3, 4, 5];
/** 开一局，停在放初始建筑之前。普通轮抽摆出来的派系是随机的几个：换种子，直到摆出来的里面有 ids[0] */
function startOf(mode: SetupMode, ids: FactionId[]): GameState {
    if (mode.kind === "sets") return setsGame(ids);
    for (let i = 0; i < 100; i++) {
        const state = draftGame(ids.map((faction) => ({ faction })), { setupMode: mode }, `m74-${i}`);
        if (seatOf(state, ids[0]) >= 0) return state;
    }
    throw new Error("换了 100 个种子都没摆出这个派系");
}
const others: FactionId[] = ["goblins", "navigators", "monks", "omar"];

describe("开局变体：一座工坊换成行会（圣禽族）", () => {
    it("固定组合、轮抽、全摆轮抽 × 2~5 人：放一座工坊一座行会", () => {
        const id = registerRecord(HOLY_BIRD);
        for (const mode of MODES) for (const n of COUNTS) {
            const start = startOf(mode, [id, ...others.slice(0, n - 1)]);
            expect([...placedBy(start, seatOf(start, id))].sort(), `${mode.kind} ${n}`).toEqual(["guild", "workshop"]);
        }
    });
    it("第一圈挑行会、第一圈挑工坊两种都行；挑过的第二圈不能再挑", () => {
        const id = registerRecord(HOLY_BIRD);
        for (const first of ["guild", "workshop"] as const) {
            let state = setsGame([id, "goblins"]);
            const seat = seatOf(state, id);
            while (state.pending[0].seat !== seat) state = placeAllOne(state);
            expect(setupPieceChoices(state, seat)).toEqual(["workshop", "guild"]);
            const d = state.pending[0];
            const hex = firstFreeHome(state, seat);
            state = applyMove(state, seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex, structure: first } }).state;
            expect(state.hexes[hex].structure?.type).toBe(first);
            while (state.pending[0].seat !== seat) state = placeAllOne(state);
            const second = first === "guild" ? "workshop" : "guild";
            const again = { t: "decide" as const, id: state.pending[0].id, choice: { kind: "initialWorkshop" as const, hex: firstFreeHome(state, seat), structure: first } };
            expect(validateMove(state, seat, again)).toBe("invalid-choice");
            state = applyMove(state, seat, { ...again, choice: { ...again.choice, structure: second } }).state;
            expect(Object.values(state.hexes).filter((h) => h.structure?.owner === seat).map((h) => h.structure!.type).sort()).toEqual(["guild", "workshop"]);
        }
    });
});

/** 开局摆放走一步 */
function placeAllOne(state: GameState): GameState {
    const d = state.pending[0];
    const hex = firstFreeHome(state, d.seat);
    return applyMove(state, d.seat, { t: "decide", id: d.id, choice: d.kind === "initialWorkshop" ? { kind: "initialWorkshop", hex } : { kind: "placeBuilding", hex } } as Move).state;
}

describe("开局变体：少放 1 座工坊，所有人放完以后再放（混沌法师）", () => {
    it("固定组合、轮抽、全摆轮抽 × 2~5 人：只放一座工坊，在所有人的初始建筑之后", () => {
        const id = registerRecord({ ...blank("晚放"), setup: "lateWorkshop" });
        for (const mode of MODES) for (const n of COUNTS) {
            const start = startOf(mode, [id, ...others.slice(0, n - 1)]);
            const seat = seatOf(start, id);
            const { placed } = placeAll(start);
            const mine = placed.filter((p) => p.seat === seat);
            expect(mine.map((p) => p.structure), `${mode.kind} ${n}`).toEqual(["workshop"]);
            // 别人的初始建筑（和奥马尔的塔、僧侣的大学）都放在它前面
            const last = placed.findIndex((p) => p.seat === seat);
            expect(placed.slice(last + 1).filter((p) => p.id.startsWith("initialWorkshop") || p.id.startsWith("setup-university")), `${mode.kind} ${n}`).toEqual([]);
        }
    });
});

describe("准入测试：3 个派系", () => {
    for (const [i, record] of ALL.entries()) {
        it(`${record.name}`, () => {
            const id = registerRecord(record);
            const report = FULL
                ? acceptFaction(id, { options: { expansion: true }, seed: `m74-${i}` })
                : acceptFaction(id, { playerCounts: [2 + (i % 4)], modes: [MODES[i % MODES.length]], options: { expansion: true }, seed: `m74-${i}` });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(FULL ? 12 : 1);
            expect(report.openings).toBe(OPPONENTS);
            // 电脑真的做过派系特殊行动
            for (const [key, n] of Object.entries(report.used)) if (key.startsWith("行动 special")) expect(n, key).toBeGreaterThan(0);
        }, 600_000);
    }
});

describe("派系工坊的表单（M7-4 第 3 步）", () => {
    it("“从几样里挑一样”的四组参数：表单一开始摆 2 组，每组就是效果 v2 的那几个参数", () => {
        const item = CATALOG.find((i) => i.key === "specialPick")!;
        expect(item.groups!.shown).toBe(2);
        expect(item.groups!.keys).toHaveLength(4);
        const keys = new Set(item.params.map((p) => p.key));
        for (const group of item.groups!.keys) for (const k of group) expect(keys.has(k), k).toBe(true);
        expect(item.groups!.keys[1]).toEqual(["bGain", "bAnnexes", "bLevels", "bOneLevels", "bSpades", "bCompetency"]);
    });
});
