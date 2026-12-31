// 拼派系的另一半（combos.test.ts 是随机拼的那一半）：
//  - 每一项都拉满的派系
//  - 什么都没有的白板派系
//  - 专门摆出来的局面：没有人要放初始工坊；开局放大学时拿到免费铲子
//  - 同一格先建后升的吸能（原来是已知的引擎问题，12-08 在 main 上修好合过来了）
// 平常（npm test）每种少打几局；彻底版（npm run test:full）打全。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionDef, geometryOf, getLegalMoves, invariantErrors, neighbors, type GameState, type SetupMode,
} from "@aoi/engine/aoi";
import { CATALOG, SETUP_VARIANTS, acceptFaction, defaultParams, registerRecord, validateRecord, type FactionRecord } from "../src/index.ts";
import { MODES, OPPONENTS, build } from "./build.ts";
import { FULL, draftGame, placeAll, placeNext, randomFrom, seatOf, turnOf, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

describe("每一项都拉满的派系", () => {
    // “派系特殊行动”只有一个位置，三种占法各来一个；开局变体四种各配一次。这种派系一局要走很多步（东西多、能做的事多），每个只打一局。
    // 平常只打没标 full 的两个（别的留给彻底版）
    const cases: { special: string; setup: FactionRecord["setup"]; players: number; mode: SetupMode; full?: true }[] = [
        { special: "special", setup: "tower", players: 2, mode: MODES[0], full: true },
        { special: "occupiedActions", setup: "university", players: 2, mode: MODES[2], full: true },
        { special: "powerAction", setup: "competency", players: 3, mode: MODES[1] },
        { special: "special", setup: null, players: 5, mode: MODES[2] },
        // M7-5 的两个特殊行动（能力文件）：它们在清单最后面，随机拼的时候位置多半被前面的项占了，这里专门各给一次。
        // 这种派系能做的事太多，随机走的电脑一局里不一定挑到这个行动；"轮到就先做它"的整局在 scienceDown.test.ts 最后
        { special: "scienceSwap", setup: "lateWorkshop", players: 4, mode: MODES[0], full: true },
        { special: "scienceShift", setup: "guildSwap", players: 2, mode: MODES[1], full: true },
    ];
    for (const [i, { special, setup, players, mode, full }] of cases.entries()) {
        if (full === true && !FULL) continue;
        const random = randomFrom(1000 + i);
        // 先放占位置的那一项，别的后放：后放的抢不到位置，会自动换成不占位置的参数，或者不要
        const record = build(`拉满${i + 1}`, setup, random, "max", (item) => item.key === special);
        const rest = build("x", setup, random, "max", (item) => item.key !== special);
        for (const ability of rest.abilities) {
            const next = { ...record, abilities: [...record.abilities, ability] };
            if (validateRecord(next).length === 0) record.abilities = next.abilities;
        }
        it(`特殊行动的位置给“${special}”，开局变体 ${setup ?? "没有"}：选了 ${record.abilities.length} 项，${players} 人打一局`, () => {
            expect(validateRecord(record)).toEqual([]);
            // 没选上的每一项都要说得出理由：占“派系特殊行动”的位置（位置已经给了 special），或者这个开局变体下单独选它也不合法（比如缺塔楼）。
            // 原来写死成“至少选上清单总数 − 8 项”，每多一项占八边形的能力（投稿的多半是）就挂一次（12-18 改）
            for (const item of CATALOG) {
                if (item.legacy === true || record.abilities.some((a) => a.item === item.key)) continue;
                const params = rest.abilities.find((a) => a.item === item.key)?.params ?? defaultParams(item);
                const slot = item.usesSpecial?.(params) === true;
                const alone = validateRecord({ ...record, abilities: [{ item: item.key, params }] });
                expect(slot || alone.length > 0, `“${item.key}”没选上，又不占特殊行动的位置、单独选也合法`).toBe(true);
            }
            const id = registerRecord(record);
            expect(factionDef(id).start).toMatchObject({ coins: 10, tools: 5 });
            const report = acceptFaction(id, { playerCounts: [players], modes: [mode], options: { expansion: true, diyBalance: true, diyTiles: true }, seed: `max-${i}` });
            expect(report.errors).toEqual([]);
            expect(report.games).toHaveLength(1);
        }, 240_000);
    }
});

describe("什么都没有的派系", () => {
    it(`一项能力都不选、开局什么都不多拿：四种开局变体各打${FULL ? "三局（三种开局方式）" : "一局（开局方式轮着换）"}`, () => {
        for (const [i, setup] of [null, ...SETUP_VARIANTS].entries()) {
            const record = build(`白板${setup ?? ""}`.slice(0, 12), setup, randomFrom(1), "min", () => false);
            expect(validateRecord(record)).toEqual([]);
            const modes = FULL ? MODES : [MODES[i % MODES.length]];
            const report = acceptFaction(registerRecord(record), { playerCounts: [3], modes, seed: `blank-${setup}` });
            expect(report.errors, String(setup)).toEqual([]);
            expect(report.games, String(setup)).toHaveLength(modes.length);
        }
    }, 240_000);
});

describe("一局里没有人要放初始工坊（12-08 修的引擎问题）", () => {
    it("2 人局，两边都是“只放一座大学”：选完派系就轮到放大学，照常进第 1 轮", () => {
        const a = registerRecord({ ...build("只放大学甲", "university", randomFrom(1), "min", () => false) });
        const b = registerRecord({ ...build("只放大学乙", "university", randomFrom(2), "min", () => false) });
        const start = draftGame([{ faction: a }, { faction: b }]);
        expect(invariantErrors(start)).toEqual([]);
        expect(start.pending[0]).toMatchObject({ kind: "placeBuilding", structure: "university" });
        const { state, placed } = placeAll(start);
        expect(placed.map((x) => x.structure)).toEqual(["university", "university"]);
        expect(state.round).toBe(1);
        expect(invariantErrors(state)).toEqual([]);
    });
    it(`2 人局，一边“只放一座大学”、一边僧侣；${FULL ? "三种开局方式各打一整局" : "打一整局"}`, () => {
        const id = registerRecord({ ...build("只放大学丙", "university", randomFrom(3), "min", () => false) });
        // 换种子直到对手抽到僧侣不现实，这里靠"开局配对"：对手里有僧侣，要全部顺利
        const modes = FULL ? MODES : [MODES[2]];
        const report = acceptFaction(id, { playerCounts: [2], modes, seed: "no-workshops" });
        expect(report.errors).toEqual([]);
        expect(report.games).toHaveLength(modes.length);
        expect(report.openings).toBe(OPPONENTS);
    }, 120_000);
});

describe("开局放大学时拿到的免费铲子（12-08 引擎统一改成只能改造）", () => {
    // “只放一座大学”的开局 + “每建成一座宫殿或大学，再来一次带免费铲子的改造并建造”：开局放的那座大学也算建成一座。
    // 那时不是任何人的回合，原来引擎建工坊会出错，清单里只好禁掉这种拼法。现在引擎统一只让改造，禁令去掉了
    const record: FactionRecord = {
        ...build("大学给铲子", "university", randomFrom(4), "min", () => false),
        abilities: [{ item: "bigBuilding", params: { gain: { coins: 2 }, spades: [2, 2, 2, 2] } }],
    };
    it("这样拼现在是合法的；开局放下大学，拿到 2 把铲子，只能改造，不能顺带建工坊、不能另外买铲子", () => {
        expect(validateRecord(record)).toEqual([]);
        const id = registerRecord(record);
        let state = draftGame([{ faction: id }, { faction: "goblins" }]);
        const seat = seatOf(state, id);
        // 放到自己的大学落下为止
        while (!Object.values(state.hexes).some((h) => h.structure?.owner === seat && h.structure.type === "university")) {
            const before = state;
            state = placeNext(state).state;
            if (before.pending[0].seat === seat) expect(state.players[seat].coins).toBe(before.players[seat].coins + 2); // 这一项给的 2 金币照给
        }
        expect(state.turn).toBeNull();
        // 铲子排进队列了（前面可能还有“只放一座大学”送的能力板块要先选；规划板开局送的铲子编号是 setup-spade 开头，不算）
        expect(state.pending.filter((d) => d.kind === "spades" && d.id.startsWith("faction-"))).toMatchObject([{ seat, spades: 2, canBuild: false }]);
        const moves = getLegalMoves(state, seat);
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice)).toBe(true);
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "spades" && "build" in m.choice && m.choice.build)).toBe(false);
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "spades" && "toHome" in m.choice && m.choice.toHome === true)).toBe(false);
        expect(invariantErrors(state)).toEqual([]);
    });
    it("整局照常打完，开局配对全部顺利", () => {
        const id = registerRecord(record);
        const modes = FULL ? MODES : [MODES[0]];
        const report = acceptFaction(id, { playerCounts: FULL ? [2, 4] : [2], modes, options: { expansion: true }, seed: "uni-spades" });
        expect(report.errors).toEqual([]);
        expect(report.games).toHaveLength(FULL ? 6 : 1);
        expect(report.openings).toBe(OPPONENTS);
    }, 240_000);
});

// 这条原来是 it.fails（引擎的问题还没修）。12-08 main 上照规则书改了吸能，合过来以后改回普通的测试
describe("同一格先建后升的吸能（12-08 main 上修的引擎问题）", () => {
    it("同一回合在同一格先建工坊、再免费升成行会，回合结束时邻居的吸能决策编号不重复", () => {
        // 官方的城市规划师也会这样；这里直接摆出"这一回合在 H7 建了又升了"的局面
        const game = placeAll(draftGame([{ faction: "urbaneers" }, { faction: "goblins" }], { expansion: true })).state;
        const me = seatOf(game, "urbaneers");
        const other = seatOf(game, "goblins");
        const mine = Object.keys(game.hexes).find((id) => game.hexes[id].structure?.owner === me)!;
        const beside = neighbors(geometryOf(game), mine).find((id) => game.hexes[id] !== undefined && game.hexes[id].structure === null)!;
        // 别人的一座工坊挨着它，这样回合结束时有人能吸能
        const withNeighbor = withStructure(game, beside, other, "workshop");
        const ready: GameState = { ...turnOf(withNeighbor, me), round: 1, turn: { seat: me, mainActionDone: true, builtHexes: [mine, mine] } };
        const ids = applyMove(ready, me, { t: "endTurn" }).state.pending.map((d) => d.id);
        expect(ids.length).toBeGreaterThan(0);
        expect(new Set(ids).size).toBe(ids.length); // 以前是两个一样的 leech-…，现在第 2 个后面加 -2
    });
});
