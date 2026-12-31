// 野牛族、熔岩族、改造家（M7-3 起）：用清单拼出来的记录（src/builtin.ts）和写成代码的版本（src/factions/）一模一样。
//  1. 记录合法；翻成模块以后数值表、能力说明和代码版一样（编号除外）
//  2. 对照测试（differential testing）：代码版打一局随机对局，记录版照同样的指令走，每一步两边的局面、事件都一样（编号换掉再比）。
//     三种开局方式都打（熔岩族的宫殿在固定组合开局和轮抽开局走的是两条路），2~5 人轮着换
// 过了这一份，服务器才能把这些记录当成内置民间派系搬进存档。
import { afterAll, describe, expect, it } from "vitest";
import {
    ALL_FACTION_IDS, applyMove, clearFactions, createGame, factionModule, getLegalMoves, invariantErrors, pickRandomMove, validateMove,
    type FactionId, type GameState, type SetupMode, type SetupOptions,
} from "@aoi/engine/aoi";
import {
    BUILTIN_RECORDS, CATALOG, canonicalJson, catalogItem, categoryOf, recordToModule, registerCommunity, registerRecord, validateRecord,
} from "../src/index.ts";
import { FULL, answerAll, draftGame, placeAll, randomFrom, seatOf, setsGame, turnOf, withStructure } from "./helpers.ts";

afterAll(() => clearFactions());

describe("记录本身", () => {
    for (const { from, record } of BUILTIN_RECORDS) {
        it(`${record.name}：记录合法，翻成模块正常（有代码版时与代码版一致）`, () => {
            registerCommunity();
            expect(validateRecord(record)).toEqual([]);
            for (const a of record.abilities) {
                expect(catalogItem(a.item)?.legacy, `${record.name} 不应继续使用旧复合积木 ${a.item}`).not.toBe(true);
            }
            const made = recordToModule(record);
            const code = factionModule(from);
            if (code !== undefined) {
                expect(made.def).toEqual({ ...code.def, id: made.def.id });
                expect(made.setup).toEqual(code.setup);
            }
        });
    }
    it("开局清单与能力清单 group/category 完全对齐", () => {
        for (const item of CATALOG) {
            const isOpening = categoryOf(item) === "opening";
            expect(item.group, `${item.key} 的 group 与 category 不一致`).toBe(isOpening ? "opening" : "ability");
        }
    });
    it("原子化拆分后的 11 个 DIY 派系均可正常跑完整局且零不变量错误", () => {
        registerCommunity();
        const splitFroms = [
            "c-ranger", "c-waterfolk", "c-theologian", "c-naturalist", "c-merfolk",
            "c-monk", "c-empress", "c-mechanic", "c-panda", "c-shapeshifter", "c-twin-elf",
        ];
        for (const [idx, from] of splitFroms.entries()) {
            const entry = BUILTIN_RECORDS.find((b) => b.from === from)!;
            const id = registerRecord(entry.record);
            const options: SetupOptions = {
                playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true },
                expansion: true, communityFactions: [id],
            };
            let state = start(options, `atomic-${from}`, id);
            const random = randomFrom((idx + 1) * 4099);
            let steps = 0;
            while (state.phase !== "ended" && steps < 4000) {
                const seat = state.pending[0]?.seat ?? state.turn!.seat;
                const move = pickRandomMove(state, getLegalMoves(state, seat), random);
                state = applyMove(state, seat, move).state;
                steps += 1;
            }
            expect(state.phase, `${entry.record.name} 未正常结束`).toBe("ended");
            expect(invariantErrors(state), `${entry.record.name} 出现不变量错误`).toEqual([]);
        }
    }, 60_000);
});

/** 第一处不一样的地方（给报错看） */
function firstDiff(a: unknown, b: unknown, path = ""): string | null {
    if (JSON.stringify(a) === JSON.stringify(b)) return null;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return `${path}：${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        const d = firstDiff((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key], `${path}.${key}`);
        if (d !== null) return d;
    }
    return `${path}：不一样`;
}

const MODES: { name: string; mode: SetupMode }[] = [
    { name: "固定组合", mode: { kind: "sets" } },
    { name: "轮抽", mode: { kind: "draft", order: "snake" } },
    { name: "全摆轮抽", mode: { kind: "draft", order: "snake", all: true } },
];
/** 别的座位拿的官方派系 */
const OTHERS = ALL_FACTION_IDS.slice(0, 4);

/** 开一局，faction 坐第一个选的位置；停在放初始建筑之前 */
function start(options: SetupOptions, seed: string, faction: FactionId): GameState {
    if (options.setupMode.kind === "draft") {
        return draftGame([{ faction }, ...OTHERS.slice(0, options.playerCount - 1).map((f) => ({ faction: f }))], options, seed);
    }
    // 固定组合：把第 1 组的派系换成 faction，第一个选的人拿第 1 组
    const made = createGame(options, seed);
    let state: GameState = { ...made, board: { ...made.board, setupSets: made.board.setupSets.map((s, i) => (i === 0 ? { ...s, faction } : s)) } };
    for (let i = 0; i < options.playerCount; i++) {
        const d = state.pending[0];
        state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "pickSet", set: i } }).state;
    }
    return state;
}

describe("对照测试：记录版和代码版照同样的指令打一局，每一步都一样", () => {
    registerCommunity();
    const withLegacyCode = BUILTIN_RECORDS.filter(({ from }) => factionModule(from) !== undefined);
    let n = 0;
    for (const [index, { from, record }] of withLegacyCode.entries()) {
        for (const [m, { name, mode }] of MODES.entries()) {
            for (let playerCount = 2; playerCount <= 5; playerCount++) {
                n++;
                // 平常每种开局方式打一局（人数轮着换），彻底版 2~5 人都打
                const run = FULL || playerCount === 2 + ((m + index) % 4);
                it.skipIf(!run)(`${record.name}，${name}，${playerCount} 人`, () => {
                    registerCommunity();
                    const copyId = registerRecord(record);
                    const options: SetupOptions = {
                        playerCount, mapId: "aoi-base", setupMode: mode, expansion: true, communityFactions: [from],
                    };
                    // 轮抽（不全摆）时摆出来的派系里不一定有它：换种子直到有（种子是固定的几个，每次跑都一样）
                    let seed = `builtin-${from}-${m}-${playerCount}`;
                    let a = start(options, seed, from);
                    for (let k = 1; !a.players.some((p) => p.faction === from); k++) {
                        expect(k, "换了 50 个种子都摆不出它").toBeLessThan(50);
                        seed = `builtin-${from}-${m}-${playerCount}-${k}`;
                        a = start(options, seed, from);
                    }
                    let b = start({ ...options, communityFactions: [copyId] }, seed, copyId);
                    const same = (x: unknown): string => JSON.stringify(x).replaceAll(copyId, from);
                    const random = randomFrom(n * 7919);
                    expect(same(b), "开局摆放之前就不一样了").toBe(JSON.stringify(a));
                    let steps = 0;
                    for (; a.phase !== "ended"; steps++) {
                        expect(steps, "走了太多步").toBeLessThan(6000);
                        const seat = a.pending[0]?.seat ?? a.turn!.seat;
                        const move = pickRandomMove(a, getLegalMoves(a, seat), random);
                        expect(validateMove(b, seat, move), `第 ${steps + 1} 步 ${JSON.stringify(move)}`).toBeNull();
                        const ra = applyMove(a, seat, move);
                        const rb = applyMove(b, seat, move);
                        if (same(rb.state) !== JSON.stringify(ra.state) || canonicalJson(JSON.parse(same(rb.events))) !== canonicalJson(ra.events)) {
                            const where = firstDiff(JSON.parse(JSON.stringify(ra)), JSON.parse(same(rb)));
                            throw new Error(`第 ${steps + 1} 步 ${JSON.stringify(move)} 以后两边不一样：${where}`);
                        }
                        a = ra.state;
                        b = rb.state;
                    }
                    expect(b.phase).toBe("ended");
                    expect(b.players.some((p) => p.faction === copyId)).toBe(true);
                    if (from === "c-lava") {
                        // 熔岩族的宫殿真的放下了，也接上了宫殿板块
                        const seat = b.players.findIndex((p) => p.faction === copyId);
                        expect(b.players[seat].palaceTile).not.toBeNull();
                    }
                }, 120_000);
            }
        }
    }
});

describe("对照测试：改造家的四种拆分在记录版和代码版完全一致", () => {
    it("宫殿、大学（含选能力板块）、学校、行会依次拆开，每一步局面和事件都一字不差", () => {
        registerCommunity();
        const entry = BUILTIN_RECORDS.find((b) => b.from === "c-reformer")!;
        const copyId = registerRecord(entry.record);
        expect(recordToModule(entry.record).text.lines).toEqual(factionModule("c-reformer")!.text.lines);

        const hexes = ["F8", "F9", "F10", "F11"] as const;
        const types = ["palace", "university", "school", "guild"] as const;
        const prepare = (faction: FactionId): GameState => {
            let s = answerAll(placeAll(setsGame([faction, "goblins"], { expansion: true })).state).state;
            const seat = seatOf(s, faction);
            types.forEach((t, i) => { s = withStructure(s, hexes[i], seat, t); });
            return turnOf(s, seat);
        };

        let a = prepare("c-reformer");
        let b = prepare(copyId);
        const seat = seatOf(a, "c-reformer");
        const same = (x: unknown): string => JSON.stringify(x).replaceAll(copyId, "c-reformer");
        expect(same(b)).toBe(JSON.stringify(a));

        for (const hex of hexes) {
            a = turnOf(a, seat);
            b = turnOf(b, seat);
            const move = { t: "factionAction" as const, action: "split", args: { hex } };
            expect(validateMove(a, seat, move)).toBeNull();
            expect(validateMove(b, seat, move)).toBeNull();
            const ra = applyMove(a, seat, move);
            const rb = applyMove(b, seat, move);
            expect(same(rb.state)).toBe(JSON.stringify(ra.state));
            expect(canonicalJson(JSON.parse(same(rb.events)))).toBe(canonicalJson(ra.events));
            a = ra.state;
            b = rb.state;
            // 大学拆出学校会排一张选能力板块的决定，两边选同一块以后仍然一致
            while (a.pending.length > 0) {
                const pendingSeat = a.pending[0].seat;
                const pick = getLegalMoves(a, pendingSeat)[0];
                expect(validateMove(b, pendingSeat, pick)).toBeNull();
                const da = applyMove(a, pendingSeat, pick);
                const db = applyMove(b, pendingSeat, pick);
                expect(same(db.state)).toBe(JSON.stringify(da.state));
                expect(canonicalJson(JSON.parse(same(db.events)))).toBe(canonicalJson(da.events));
                a = da.state;
                b = db.state;
            }
        }
        expect(hexes.every((h) => b.hexes[h].second !== undefined)).toBe(true);
    });
});
