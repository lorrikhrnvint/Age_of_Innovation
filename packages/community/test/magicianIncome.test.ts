// 魔术师（DIY）：没有初始学科。收入时任选 1 门学科前进 1 级，这一大轮的行动阶段按选的学科拿一个持续效果：
//  经济学＝拿能力板块时多 1 本该板块那一列学科的书 + 该学科 1 级
//  法律学＝建临河工坊得 2 分 1 金币
//  工程学＝每用 1 把铲子得 1 能量 2 金币
//  医学＝做公共能量行动少花 1 能量、得 2 分
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionDef, factionModule, geometryOf, getLegalMoves, isRiverside, powerActionCost, terrainDistance,
    type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { CATALOG, defaultParams, registerRecord, type FactionRecord, type Params } from "../src/index.ts";
import { placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

const params = (item: string, over: Params): Params => ({ ...defaultParams(CATALOG.find((i) => i.key === item)!), ...over });
const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

const MAGE: FactionRecord = {
    ...blank("魔术师"),
    abilities: [{ item: "magicianIncome", params: params("magicianIncome", {}) }],
};

const register = (): FactionId => registerRecord(MAGE);
const PICK = "magicianIncomePick";
const EFFECT = "magicianIncomeEffect";

/** 开一局、开局摆完，轮到自己，给足金币工具 */
function board(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"])).state;
    const seat = seatOf(made, id);
    return { state: turnOf(withPlayer(made, seat, { coins: 30, tools: 20 }), seat), seat, id };
}

/** 直接记上这一大轮生效的效果（效果测试用；真的选那一步在"收入拿到几门学科"那些测试里走一遍） */
const withPick = (state: GameState, seat: Seat, discipline: string | null): GameState =>
    withPlayer(state, seat, { ext: { ...state.players[seat].ext, [EFFECT]: { round: state.round, discipline } } });

/** 一格能直接建工坊的空地（不够就把地形改成自己的家园地形，摆场面用） */
function ground(state: GameState, seat: Seat, want: (hex: HexId) => boolean): { state: GameState; hex: HexId } {
    const home = state.players[seat].homeTerrain;
    const hex = Object.keys(state.hexes).sort().find((id) => state.hexes[id].structure === null && want(id));
    if (hex === undefined) throw new Error("找不到合适的空地");
    return { state: { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: home } } }, hex };
}

const reachable = (state: GameState, seat: Seat) => (hex: HexId) => state.hexes[hex].structure === null
    && state.hexes[hex].terrain === state.players[seat].homeTerrain;

describe("魔术师：开局与收入选学科", () => {
    it("没有初始学科：四门都是 0 级", () => {
        const id = register();
        expect(factionDef(id).startScience ?? {}).toEqual({});
        const made = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(made, id);
        expect(made.players[seat].science).toEqual({ banking: 0, law: 0, engineering: 0, medicine: 0 });
    });

    it("每轮开始排一个选学科的决策：选了那门 +1 级", () => {
        const { state, seat, id } = board();
        const opened = factionModule(id)!.roundStart!(state, seat).state;
        const d = opened.pending[0];
        expect(d.kind).toBe("faction");
        const withDecision = opened.pending[0] as Extract<typeof d, { kind: "faction" }>;
        expect(withDecision.key).toBe("magicianIncome");
        const chosen = applyMove(opened, seat, {
            t: "decide", id: d.id, choice: { kind: "faction", value: { discipline: "law" } },
        }).state;
        expect(chosen.players[seat].science.law).toBe(1);
        expect(chosen.players[seat].ext?.[PICK]).toEqual({ round: chosen.round, discipline: "law" });
        const rows = factionModule(id)?.status?.(chosen.players[seat]) ?? [];
        expect(rows.find((r) => r.label === "本轮收入学科")?.value).toContain("法律学");
    });

    it("收入只拿到一门学科：轮到自己行动时自动生效，并写进对话", () => {
        const { state, seat, id } = board();
        const opened = factionModule(id)!.roundStart!(state, seat).state;
        // 收入阶段里选（这时还没进行动阶段，效果不会当场定）
        const chosen = applyMove({ ...opened, phase: "income" } as GameState, seat, {
            t: "decide", id: opened.pending[0].id, choice: { kind: "faction", value: { discipline: "engineering" } },
        }).state;
        expect(chosen.players[seat].ext?.[EFFECT] ?? null).toBeNull();
        const myTurn = turnOf(chosen, seat);
        const step = factionModule(id)!.afterMove!(myTurn, seat, { actor: seat, move: { t: "endTurn" } as never, events: [] });
        expect(step.state.pending).toHaveLength(0); // 一门就自动定，不再问
        expect(step.state.players[seat].ext?.[EFFECT]).toEqual({ round: step.state.round, discipline: "engineering" });
        expect(step.events.some((e) => e.type === "faction" && e.text.includes("工程学"))).toBe(true);
    });

    it("收入拿到好几门：轮到自己时挑一项，选项只列这轮涨过的学科", () => {
        const { state, seat, id } = board();
        const opened = factionModule(id)!.roundStart!(state, seat).state;
        const chosen = applyMove({ ...opened, phase: "income" } as GameState, seat, {
            t: "decide", id: opened.pending[0].id, choice: { kind: "faction", value: { discipline: "law" } },
        }).state;
        // 收入里还拿了医学（能力板块、回合奖励板块那种）
        const extra = withPlayer(chosen, seat, { science: { ...chosen.players[seat].science, medicine: chosen.players[seat].science.medicine + 1 } });
        const myTurn = turnOf(extra, seat);
        const asked = factionModule(id)!.afterMove!(myTurn, seat, { actor: seat, move: { t: "endTurn" } as never, events: [] }).state;
        const d = asked.pending[0];
        expect(d.kind).toBe("faction");
        expect((d as { key: string }).key).toBe("magicianIncomeEffect");
        const moves = getLegalMoves(asked, seat).filter((m) => m.t === "decide" && m.id === d.id);
        const picked = moves.map((m) => (m as { choice: { kind: string; value?: { discipline?: string } } }).choice.value?.discipline);
        expect(picked.sort()).toEqual(["law", "medicine"]); // 只有这轮涨过的两门
        // 挑医学：效果按医学生效（少花 1 能量、得 2 分）
        const done = applyMove(asked, seat, {
            t: "decide", id: d.id, choice: { kind: "faction", value: { discipline: "medicine" } },
        });
        expect(done.state.players[seat].ext?.[EFFECT]).toEqual({ round: done.state.round, discipline: "medicine" });
        expect(done.events.some((e) => e.type === "faction" && e.text.includes("持续效果"))).toBe(true);
        expect(powerActionCost({ ...done.state, pending: [] }, seat, "coins7")).toEqual({ power: 3, vp: 2 });
    });

    it("排决策时还升得动、回应时别人把 12 级占了：给一项“升不动”，不会一项都没有把局卡住", () => {
        const { state, seat, id } = board();
        const opened = factionModule(id)!.roundStart!(state, seat).state;
        const d = opened.pending[0];
        expect(d.kind).toBe("faction");
        // 别人在这期间把四门的 12 级都占了：四门都到了顶
        const capped = withPlayer(opened, seat, { science: { banking: 12, law: 12, engineering: 12, medicine: 12 } });
        const moves = getLegalMoves(capped, seat).filter((m) => m.t === "decide" && m.id === d.id);
        expect(moves).toHaveLength(1); // 只有“升不动”这一项
        const done = applyMove(capped, seat, moves[0]);
        expect(done.state.players[seat].ext?.[PICK]).toEqual({ round: done.state.round, discipline: null });
        expect(done.state.players[seat].science).toEqual({ banking: 12, law: 12, engineering: 12, medicine: 12 });
        expect(done.events.some((e) => e.type === "faction" && e.text.includes("升不动"))).toBe(true);
    });

    it("换到新一轮：上一轮的效果不再生效", () => {
        const { state, seat } = board();
        const picked = withPick(turnOf(state, seat), seat, "medicine");
        const costNow = powerActionCost(picked, seat, "coins7");
        const nextRound: GameState = { ...picked, round: picked.round + 1, pending: [], turn: { seat, mainActionDone: false, builtHexes: [] } };
        expect(costNow).toEqual({ power: 3, vp: 2 });
        expect(powerActionCost(nextRound, seat, "coins7")).toEqual({ power: 4, vp: 0 });
    });
});

describe("魔术师：经济学——拿能力板块多 1 本该学科书 + 1 级", () => {
    /** 升出学校、挑一块法律那一列第 1 行的板块 */
    function takeCompetency(state: GameState, seat: Seat, tile: string): GameState {
        const hex = Object.keys(state.hexes).sort().find((id) => state.hexes[id].structure === null)!;
        const withW = withStructure(state, hex, seat, "workshop");
        const upgraded = applyMove(withW, seat, { t: "upgrade", hex, to: "school" }).state;
        const d = upgraded.pending.find((x) => x.kind === "competency")!;
        const options = (d as { options: string[] }).options;
        const target = options.find((o) => o === tile) ?? options[0];
        return applyMove(upgraded, seat, { t: "decide", id: d.id, choice: { kind: "competency", tile: target } as never }).state;
    }

    it("选了经济学：多 1 本那块板块那一列的书，那门学科再 +1 级", () => {
        const { state, seat } = board();
        const tile = state.board.competencyGrid.law[0];
        const plain = takeCompetency(state, seat, tile);
        const picked = takeCompetency(withPick(state, seat, "banking"), seat, tile);
        const grid = state.board.competencyGrid;
        const discipline = (Object.keys(grid) as (keyof typeof grid)[]).find((key) => grid[key].includes(tile))!;
        expect(picked.players[seat].books[discipline] - plain.players[seat].books[discipline]).toBe(1);
        expect(picked.players[seat].science[discipline] - plain.players[seat].science[discipline]).toBe(1);
    });

    it("没选经济学时不会多给", () => {
        const { state, seat } = board();
        const tile = state.board.competencyGrid.law[0];
        const a = takeCompetency(state, seat, tile);
        const b = takeCompetency(withPick(state, seat, "law"), seat, tile);
        expect(b.players[seat].books.law).toBe(a.players[seat].books.law);
        expect(b.players[seat].science.law).toBe(a.players[seat].science.law);
    });
});

describe("魔术师：法律学——建临河工坊得 2 分 1 金币", () => {
    it("临河那一格的工坊多 2 分 1 金币", () => {
        const { state, seat } = board();
        const geo = geometryOf(state);
        const made = ground(state, seat, (hex) => reachable(state, seat)(hex) && isRiverside(geo, hex));
        const plain = applyMove(made.state, seat, { t: "terraformAndBuild", hex: made.hex, spades: 0, build: true }).state;
        const picked = applyMove(withPick(made.state, seat, "law"), seat, { t: "terraformAndBuild", hex: made.hex, spades: 0, build: true }).state;
        expect(picked.hexes[made.hex].structure).toMatchObject({ owner: seat, type: "workshop" });
        expect(picked.players[seat].vp - plain.players[seat].vp).toBe(2);
        expect(picked.players[seat].coins - plain.players[seat].coins).toBe(1);
    });

    it("不在河边的工坊不给这些", () => {
        const { state, seat } = board();
        const geo = geometryOf(state);
        const made = ground(state, seat, (hex) => reachable(state, seat)(hex) && !isRiverside(geo, hex));
        const plain = applyMove(made.state, seat, { t: "terraformAndBuild", hex: made.hex, spades: 0, build: true }).state;
        const picked = applyMove(withPick(made.state, seat, "law"), seat, { t: "terraformAndBuild", hex: made.hex, spades: 0, build: true }).state;
        expect(picked.players[seat].vp).toBe(plain.players[seat].vp);
        expect(picked.players[seat].coins).toBe(plain.players[seat].coins);
    });

    it("挑的是别的学科时，临河工坊不给这些（生效的只有挑的那一项）", () => {
        const { state, seat } = board();
        const geo = geometryOf(state);
        const made = ground(state, seat, (hex) => reachable(state, seat)(hex) && isRiverside(geo, hex));
        const plain = applyMove(made.state, seat, { t: "terraformAndBuild", hex: made.hex, spades: 0, build: true }).state;
        const picked = applyMove(withPick(made.state, seat, "medicine"), seat, { t: "terraformAndBuild", hex: made.hex, spades: 0, build: true }).state;
        expect(picked.players[seat].vp).toBe(plain.players[seat].vp);
        expect(picked.players[seat].coins).toBe(plain.players[seat].coins);
    });
});

describe("魔术师：工程学——每用 1 把铲子得 1 能量 2 金币", () => {
    it("改造 1 步：多 1 能量 2 金币", () => {
        const { state, seat } = board();
        const home = state.players[seat].homeTerrain;
        // 找一格可达的空地，地形离自己的家园地形正好 1 步（不改成家园地形，就改造 1 步）
        const hex = Object.keys(state.hexes).sort().find((id) => state.hexes[id].structure === null
            && state.hexes[id].terrain !== home && terrainDistance(state.hexes[id].terrain, home) === 1);
        if (hex === undefined) throw new Error("找不到离家园地形 1 步的空地");
        const move = { t: "terraformAndBuild" as const, hex, spades: 1, build: false };
        const plain = applyMove(state, seat, move).state;
        const picked = applyMove(withPick(state, seat, "engineering"), seat, move).state;
        const energy = (p: { power: number[] }) => p.power[1] + 2 * p.power[2];
        expect(energy(picked.players[seat]) - energy(plain.players[seat])).toBe(1);
        expect(picked.players[seat].coins - plain.players[seat].coins).toBe(2);
    });
});

describe("魔术师：医学——公共能量行动少花 1 能量、得 2 分", () => {
    it("花费从 4 变成 3，并得 2 分", () => {
        const { state, seat } = board();
        const rich = withPlayer(turnOf(state, seat), seat, { power: [5, 3, 5] });
        expect(powerActionCost(rich, seat, "coins7")).toEqual({ power: 4, vp: 0 });
        const picked = withPick(rich, seat, "medicine");
        expect(powerActionCost(picked, seat, "coins7")).toEqual({ power: 3, vp: 2 });
        const before = picked.players[seat];
        const after = applyMove(picked, seat, { t: "powerAction", id: "coins7" }).state;
        expect(after.players[seat].power[2]).toBe(before.power[2] - 3);
        expect(after.players[seat].coins).toBe(before.coins + 7);
        expect(after.players[seat].vp).toBe(before.vp + 2);
    });

    it("同一大轮里做两次都少花 1 能量、都给 2 分（效果一直在）", () => {
        const { state, seat } = board();
        const rich = withPick(withPlayer(turnOf(state, seat), seat, { power: [8, 3, 8] }), seat, "medicine");
        let now = rich;
        for (let i = 0; i < 2; i++) {
            const before = now.players[seat];
            now = applyMove(now, seat, { t: "powerAction", id: "coins7" }).state;
            now = { ...now, turn: { seat, mainActionDone: false, builtHexes: [] } };
            expect(now.players[seat].power[2]).toBe(before.power[2] - 3); // 每次都是 3，不是 4
            expect(now.players[seat].vp).toBe(before.vp + 2); // 每次都是 +2
        }
    });

    it("没选医学时照常花 4 能量、不给分", () => {
        const { state, seat } = board();
        const rich = withPlayer(turnOf(state, seat), seat, { power: [5, 3, 5] });
        const after = applyMove(withPick(rich, seat, null), seat, { t: "powerAction", id: "coins7" }).state;
        expect(after.players[seat].power[2]).toBe(1); // 碗 III 5 - 4
        expect(after.players[seat].vp).toBe(rich.players[seat].vp);
    });
});
