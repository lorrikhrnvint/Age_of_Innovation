// 两套 DIY 派系："DIY@洛瑞"（以前的"DIY 平衡"）和"DIY@pyc"（《DIY官方种族修改202612》），可以同时开。
// 开了 DIY@pyc 的局在开局设置里写 diyFactions：每个派系用哪一套；没写这一项的局（老存档、只开 DIY@洛瑞）走老规矩。
//  1. diyFactionsOf：四种开法各写成什么
//  2. factionDef：照 diyFactions 逐个派系取；没写时和以前一模一样
//  3. 开局检查：写错的 diyFactions 开不了局
//  4. pyc 的魔术师、机械人（第 1 步做的两个，用的都是现成的规则）
//  5. 整局：只开 pyc、两个都开，打到结束；"全写成洛瑞"和老写法打出来一样
import { describe, it, expect } from "vitest";
import {
    ALL_FACTION_IDS, DIY_EXPANSION_FACTIONS, DIY_FACTIONS, ENHANCED_FACTIONS, FACTIONS, PYC_FACTIONS,
    applyMove, createGame, createPlayer, diyBothFactionIds, diyFactionIds, diyFactionsError, diyFactionsOf, factionDef, factionVersion,
    getLegalMoves, invariantErrors, pickRandomMove, powerActionCost, validateMove,
    type DiySet, type FactionId, type FactionRules, type GameState, type Move, type OfficialFactionId, type PlayerState, type SetupMode, type SetupOptions,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withDiyTiles, withPlayer } from "./fixtures.ts";

const LUORUI = diyFactionIds("luorui");
const PYC = diyFactionIds("pyc");
const BOTH = diyBothFactionIds();

/** 界面上两个开关的四种开法 → 开局设置里和 DIY 有关的三项（和服务器 GameRoom.ts、前端 rulesToOptions 的写法一样） */
function diyOptions(luorui: boolean, pyc: boolean, picks: Partial<Record<string, DiySet>> = {}): Pick<SetupOptions, "diyBalance" | "diyTiles" | "diyFactions"> {
    const on = luorui || pyc;
    const diyFactions = diyFactionsOf({ luorui, pyc, picks });
    return { diyBalance: on, diyTiles: on, ...(diyFactions === undefined ? {} : { diyFactions }) };
}

const PYC_ONLY = diyOptions(false, true);
const BOTH_ON = diyOptions(true, true);
const LUORUI_ONLY = diyOptions(true, false);

describe("两套各改了谁", () => {
    it("洛瑞：基础 10 个（发明家、哲学家没改）+ 机械人、城市规划师", () => {
        expect(LUORUI).toEqual(ALL_FACTION_IDS.filter((id) => DIY_FACTIONS[id] !== undefined || DIY_EXPANSION_FACTIONS[id] !== undefined));
        expect(LUORUI).toHaveLength(12);
        expect(LUORUI).toContain("moles");
        expect(LUORUI).not.toContain("riverguards");
    });
    it("pyc：做好的都在 PYC_FACTIONS 里，每一份的 id 和表里的名字对得上；鼹鼠不在里面", () => {
        expect(PYC).toEqual(ALL_FACTION_IDS.filter((id) => PYC_FACTIONS[id] !== undefined));
        for (const id of PYC) expect(PYC_FACTIONS[id]!.id).toBe(id);
        expect(Object.keys(PYC_FACTIONS).every((id) => ALL_FACTION_IDS.includes(id as OfficialFactionId))).toBe(true);
        expect(PYC).toContain("illusionists");
        expect(PYC).toContain("mechas");
        expect(PYC).not.toContain("moles");
    });
    it("两套都改了的 = 两边都有的", () => {
        expect(BOTH).toEqual(PYC.filter((id) => LUORUI.includes(id)));
        expect(BOTH).toContain("illusionists");
        expect(BOTH).toContain("mechas");
    });
});

describe("diyFactionsOf：四种开法", () => {
    it("都不开、只开洛瑞：不写这一项", () => {
        expect(diyFactionsOf({ luorui: false, pyc: false })).toBeUndefined();
        expect(diyFactionsOf({ luorui: true, pyc: false })).toBeUndefined();
        expect(diyFactionsOf({ luorui: true, pyc: false, picks: { illusionists: "pyc" } })).toBeUndefined();
        expect(LUORUI_ONLY).toEqual({ diyBalance: true, diyTiles: true });
    });
    it("只开 pyc：pyc 改过的都写 pyc，别的不写（鼹鼠是官方版）", () => {
        const map = diyFactionsOf({ luorui: false, pyc: true })!;
        expect(Object.keys(map)).toEqual(PYC);
        expect(Object.values(map).every((set) => set === "pyc")).toBe(true);
        expect(map.moles).toBeUndefined();
        // 没开洛瑞时，房主的选择不起作用
        expect(diyFactionsOf({ luorui: false, pyc: true, picks: { illusionists: "luorui" } })).toEqual(map);
    });
    it("两个都开：只有一套改了的用那一套；两套都改了的默认 pyc", () => {
        const map = diyFactionsOf({ luorui: true, pyc: true })!;
        for (const id of ALL_FACTION_IDS) {
            const expected = PYC.includes(id) ? "pyc" : LUORUI.includes(id) ? "luorui" : undefined;
            expect(map[id], id).toBe(expected);
        }
        expect(map.moles).toBe("luorui");
        expect(map.inventors).toBeUndefined();
        // 按官方派系的顺序写，同样的选择每次写出来一样
        expect(Object.keys(map)).toEqual(ALL_FACTION_IDS.filter((id) => PYC.includes(id) || LUORUI.includes(id)));
    });
    it("两个都开：两套都改了的照房主选的；别的派系选了也不算", () => {
        const map = diyFactionsOf({ luorui: true, pyc: true, picks: { illusionists: "luorui", mechas: "pyc", moles: "pyc", inventors: "pyc", "c-lava": "pyc" } })!;
        expect(map.illusionists).toBe("luorui");
        expect(map.mechas).toBe("pyc");
        expect(map.moles).toBe("luorui");
        expect(map.inventors).toBeUndefined();
        expect("c-lava" in map).toBe(false);
        expect(diyFactionsError(map)).toBeNull();
    });
});

describe("factionDef：没写 diyFactions 时和以前一模一样", () => {
    const flags = [false, true];
    it("18 个派系 × 强化包、diyBalance、diyTiles 的 8 种开法：官方 → 强化包 → DIY 一层层盖", () => {
        for (const id of ALL_FACTION_IDS) {
            for (const enhanced of flags) for (const diyBalance of flags) for (const diyTiles of flags) {
                const expected = {
                    ...FACTIONS[id],
                    ...(enhanced ? ENHANCED_FACTIONS[id] : {}),
                    ...(diyBalance ? DIY_FACTIONS[id] : {}),
                    ...(diyTiles ? DIY_EXPANSION_FACTIONS[id] : {}),
                };
                expect(factionDef(id, { enhanced, diyBalance, diyTiles }), `${id} ${enhanced} ${diyBalance} ${diyTiles}`).toEqual(expected);
            }
        }
    });
    it("只开洛瑞：魔术师的特殊行动同时管能量行动和书本行动（与 pyc 一致），机械人开局有解锁", () => {
        expect(factionDef("illusionists", LUORUI_ONLY).occupiedActions).toBe(true);
        expect(factionDef("illusionists", LUORUI_ONLY)).toEqual(PYC_FACTIONS.illusionists);
        expect(factionDef("mechas", LUORUI_ONLY).start).toEqual({ unlocks: 1 });
    });
});

describe("factionDef：写了 diyFactions 就照它逐个派系取", () => {
    it("写 pyc：用 PYC_FACTIONS 里完整的那一份", () => {
        for (const id of PYC) expect(factionDef(id, PYC_ONLY), id).toBe(PYC_FACTIONS[id]);
    });
    it("写 luorui：和老写法开 DIY@洛瑞 时一样", () => {
        const all = Object.fromEntries(LUORUI.map((id) => [id, "luorui"])) as SetupOptions["diyFactions"];
        for (const id of ALL_FACTION_IDS) {
            for (const enhanced of [false, true]) {
                const rules: FactionRules = { enhanced, diyBalance: true, diyTiles: true };
                expect(factionDef(id, { ...rules, diyFactions: all }), `${id} ${enhanced}`).toEqual(factionDef(id, rules));
            }
        }
    });
    it("没写到的派系：官方版，diyBalance、diyTiles 开着也不盖洛瑞的（只开 pyc 时的鼹鼠、圣者……）", () => {
        for (const id of ALL_FACTION_IDS.filter((f) => !PYC.includes(f))) {
            expect(factionDef(id, PYC_ONLY), id).toEqual(FACTIONS[id]);
        }
        expect(factionDef("moles", PYC_ONLY).tunnel!.levels).toBe(0);
        expect(factionDef("moles", BOTH_ON).tunnel!.levels).toBe(1);
    });
    it("空表 diyFactions: {}（如只开船扩默认启用 DIY 板块）：全部 18 个官方派系保持官方版或强化包版", () => {
        const shipsOnly: FactionRules = { diyBalance: true, diyTiles: true, diyFactions: {} };
        const shipsEnhanced: FactionRules = { enhanced: true, diyBalance: true, diyTiles: true, diyFactions: {} };
        for (const id of ALL_FACTION_IDS) {
            expect(factionDef(id, shipsOnly), id).toEqual(FACTIONS[id]);
            expect(factionVersion(id, shipsOnly), id).toBe("official");
            expect(factionDef(id, shipsEnhanced), `${id} enhanced`).toEqual(factionDef(id, { enhanced: true }));
            expect(factionVersion(id, shipsEnhanced), `${id} enhanced`).toBe(factionVersion(id, { enhanced: true }));
        }
    });
    it("和强化包一起开：用 pyc、洛瑞版的以 DIY 为准，用官方版的照强化包", () => {
        const rules = { ...PYC_ONLY, enhanced: true };
        expect(factionDef("illusionists", rules)).toBe(PYC_FACTIONS.illusionists);
        expect(factionDef("moles", rules)).toEqual({ ...FACTIONS.moles, ...ENHANCED_FACTIONS.moles });
        // 航海家第 2 步起两套都改了（默认 pyc），这里要看的是洛瑞版，所以写明选洛瑞
        const luorui = diyOptions(true, true, { navigators: "luorui" });
        expect(factionDef("navigators", { ...luorui, enhanced: true })).toEqual(factionDef("navigators", { enhanced: true, diyBalance: true, diyTiles: true }));
    });
    it("两个都开、房主把魔术师选成洛瑞：魔术师是洛瑞版，机械人还是 pyc 版", () => {
        const rules = diyOptions(true, true, { illusionists: "luorui" });
        expect(factionDef("illusionists", rules)).toEqual(factionDef("illusionists", LUORUI_ONLY));
        expect(factionDef("mechas", rules)).toBe(PYC_FACTIONS.mechas);
    });
});

describe("factionVersion：界面上写哪一版", () => {
    it("老写法", () => {
        expect(factionVersion("illusionists")).toBe("official");
        expect(factionVersion("illusionists", { enhanced: true })).toBe("enhanced");
        expect(factionVersion("blessed", { enhanced: true })).toBe("official");
        expect(factionVersion("illusionists", { enhanced: true, diyBalance: true, diyTiles: true })).toBe("luorui");
        expect(factionVersion("inventors", LUORUI_ONLY)).toBe("official");
        expect(factionVersion("mechas", { diyBalance: true })).toBe("official"); // 老的 DIY 局没有 diyTiles
        expect(factionVersion("mechas", LUORUI_ONLY)).toBe("luorui");
        expect(factionVersion("riverguards", LUORUI_ONLY)).toBe("official");
    });
    it("写了 diyFactions", () => {
        expect(factionVersion("illusionists", PYC_ONLY)).toBe("pyc");
        expect(factionVersion("moles", PYC_ONLY)).toBe("official");
        expect(factionVersion("moles", { ...PYC_ONLY, enhanced: true })).toBe("enhanced");
        expect(factionVersion("moles", BOTH_ON)).toBe("luorui");
        expect(factionVersion("illusionists", diyOptions(true, true, { illusionists: "luorui" }))).toBe("luorui");
        expect(factionVersion("philosophers", BOTH_ON)).toBe("official");
    });
});

describe("开局检查：写错的 diyFactions 开不了局", () => {
    const start = (diyFactions: unknown) =>
        createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, diyBalance: true, diyTiles: true, diyFactions: diyFactions as SetupOptions["diyFactions"] }, "x");
    it("对的能开", () => {
        expect(() => start(undefined)).not.toThrow();
        expect(() => start({})).not.toThrow();
        expect(() => start(PYC_ONLY.diyFactions)).not.toThrow();
        expect(() => start(BOTH_ON.diyFactions)).not.toThrow();
    });
    it("pyc 没改的派系写了 pyc", () => {
        expect(diyFactionsError({ moles: "pyc" })).toMatch(/moles/);
        expect(() => start({ moles: "pyc" })).toThrow(/moles/);
        expect(() => start({ inventors: "pyc" })).toThrow();
    });
    it("洛瑞没改的派系写了 luorui", () => {
        expect(() => start({ riverguards: "luorui" })).toThrow(/riverguards/);
        expect(() => start({ philosophers: "luorui" })).toThrow();
    });
    it("不是官方派系、不认识的那一套", () => {
        expect(() => start({ "c-lava": "pyc" })).toThrow(/c-lava/);
        expect(() => start({ illusionists: "2612" })).toThrow(/2612/);
    });
});

// ---------- pyc 的魔术师、机械人 ----------

const base = readyGame();
const plains = seatOf(base, "plains");
const withRules = (s: GameState, rules: Pick<SetupOptions, "diyBalance" | "diyTiles" | "diyFactions">): GameState => {
    const { diyFactions: _old, ...rest } = s.options;
    return { ...s, options: { ...rest, ...rules } };
};
const pycGame = withRules(base, PYC_ONLY);
/** 轮到 plains，换成 faction 这个派系，资源给够 */
const as = (faction: FactionId, s: GameState, overrides: Partial<PlayerState> = {}): GameState =>
    withPlayer(turnOf(s, plains), plains, {
        faction, coins: 30, tools: 20, power: [0, 0, 12], books: { banking: 3, law: 3, engineering: 3, medicine: 0 }, ...overrides,
    });
/** 这局翻开的书本行动换成这 3 个，used 是这轮已经有人做过的 */
const withBooks = (s: GameState, used: GameState["board"]["bookActionsUsed"] = []): GameState =>
    ({ ...s, board: { ...s.board, bookActions: ["levels2", "coins6", "spade3"], bookActionsUsed: used } });
const occupiedBook: Move = { t: "bookAction", id: "coins6", books: { banking: 2 }, occupied: true };
const occupiedPower: Move = { t: "powerAction", id: "coins7", occupied: true };

describe("pyc 魔术师", () => {
    const def = PYC_FACTIONS.illusionists!;
    it("数值：医学 2；能量行动少花 1 能量、得 2 分（几人局都是）；特殊行动管能量行动和书本行动", () => {
        expect(def.start).toEqual({});
        expect(def.startScience).toEqual({ medicine: 2 });
        expect(def.powerAction).toEqual({ discount: 1, vp: { 2: 2, 3: 2, 4: 2, 5: 2 } });
        expect(def.occupiedActions).toBe(true);
        expect(powerActionCost(as("illusionists", pycGame), plains, "coins7")).toEqual({ power: 3, vp: 2 });
    });
    it("有人做过的书本行动：平常做不了，派系特殊行动能做；书照付，记下这轮用过了", () => {
        const s = withBooks(as("illusionists", pycGame), ["coins6"]);
        expect(validateMove(s, plains, { t: "bookAction", id: "coins6", books: { banking: 2 } })).toBe("action-taken");
        expect(validateMove(s, plains, occupiedBook)).toBeNull();
        const { state } = applyMove(s, plains, occupiedBook);
        expect(state.players[plains].books.banking).toBe(1);
        expect(state.players[plains].specialsUsed).toContain("faction");
        expect(state.turn!.mainActionDone).toBe(true);
    });
    it("有人做过的能量行动：照样少花 1 能量、得 2 分", () => {
        const s = { ...as("illusionists", pycGame), board: { ...pycGame.board, powerActionsUsed: ["coins7" as const] } };
        expect(validateMove(s, plains, occupiedPower)).toBeNull();
        const before = s.players[plains];
        const { state } = applyMove(s, plains, occupiedPower);
        expect(state.players[plains].vp).toBe(before.vp + 2);
        expect(state.players[plains].power[2]).toBe(before.power[2] - 3);
    });
    it("一轮只有一次：书本行动、能量行动合起来算", () => {
        const s = withBooks({ ...as("illusionists", pycGame, { specialsUsed: ["faction"] }), board: { ...pycGame.board, powerActionsUsed: ["coins7"] } }, ["coins6"]);
        expect(validateMove(s, plains, occupiedBook)).toBe("action-taken");
        expect(validateMove(s, plains, occupiedPower)).toBe("action-taken");
    });
    it("官方版的魔术师做不了有人做过的书本行动；洛瑞版和 pyc 版能力一致，可以做", () => {
        expect(validateMove(withBooks(as("illusionists", base), ["coins6"]), plains, occupiedBook)).toBe("bad-move");
        expect(factionDef("illusionists", LUORUI_ONLY)).toEqual(def);
        expect(validateMove(withBooks(as("illusionists", withDiyTiles(base)), ["coins6"]), plains, occupiedBook)).toBeNull();
    });
    it("能走的走法里列出了派系特殊行动的两种", () => {
        const s = withBooks({ ...as("illusionists", pycGame), board: { ...pycGame.board, powerActionsUsed: ["coins7"] } }, ["coins6"]);
        const moves = getLegalMoves(s, plains);
        expect(moves.some((m) => m.t === "bookAction" && m.occupied === true && m.id === "coins6")).toBe(true);
        expect(moves.some((m) => m.t === "powerAction" && m.occupied === true && m.id === "coins7")).toBe(true);
    });
});

describe("pyc 机械人", () => {
    const def = PYC_FACTIONS.mechas!;
    it("能力和洛瑞版完全一致（含开局 1 解锁）", () => {
        const luorui = factionDef("mechas", LUORUI_ONLY);
        expect(def).toEqual(luorui);
        expect(def.occupiedActions).toBe(true);
        expect(def.start).toEqual({ unlocks: 1 });
    });
    it("建立玩家：pyc 版、洛瑞版、官方版均为 1 个解锁", () => {
        const choice = { planning: "plains", faction: "mechas", bonusTile: "coins6" } as const;
        expect(createPlayer(0, choice, { ...PYC_ONLY, expansion: true } as FactionRules).unlocks).toBe(1);
        expect(createPlayer(0, choice, LUORUI_ONLY).unlocks).toBe(1);
        expect(createPlayer(0, choice, {}).unlocks).toBe(1);
        expect(createPlayer(0, choice, diyOptions(true, true, { mechas: "luorui" })).unlocks).toBe(1);
    });
    it("付 X 本书的书本行动：X 分，一门学科前进 X 级", () => {
        const s = withBooks(as("mechas", pycGame));
        const { state, events } = applyMove(s, plains, { t: "bookAction", id: "spade3", books: { banking: 3 } });
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { vp: 3 }, reason: "faction" });
        expect(state.pending.filter((d) => d.id.startsWith("faction-"))).toMatchObject([{ kind: "scienceLevels", levels: 3 }]);
    });
});

// ---------- 整局 ----------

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

/** 照 seed 打一整局，每一步查不变量；返回最后的局面、走过的指令 */
function playOut(options: SetupOptions, seed: number): { state: GameState; moves: { seat: number; move: Move }[] } {
    let state = createGame(options, `diy-${seed}`);
    const random = randomFrom(seed);
    const moves: { seat: number; move: Move }[] = [];
    while (state.phase !== "ended") {
        if (moves.length > 6000) throw new Error("走了太多步");
        const seat = state.pending[0]?.seat ?? state.turn!.seat;
        const move = pickRandomMove(state, getLegalMoves(state, seat), random);
        state = applyMove(state, seat, move).state;
        moves.push({ seat, move });
        expect(invariantErrors(state), `第 ${moves.length} 步 ${JSON.stringify(move)}`).toEqual([]);
    }
    return { state, moves };
}

const MODES: SetupMode[] = [{ kind: "sets" }, { kind: "draft", order: "snake" }, { kind: "draft", order: "snake", all: true }];

describe("整局随机对局", () => {
    for (const playerCount of [2, 3, 4, 5]) {
        it(`${playerCount} 人，只开 pyc（开扩展）：打到结束`, () => {
            const options: SetupOptions = { playerCount, mapId: "aoi-base", setupMode: MODES[playerCount % 3], expansion: true, ...PYC_ONLY };
            const { state } = playOut(options, 100 + playerCount);
            expect(state.phase).toBe("ended");
            expect(state.options.diyFactions).toEqual(PYC_ONLY.diyFactions);
        }, 60_000);
        it(`${playerCount} 人，两个都开、一半选洛瑞（开扩展）：打到结束`, () => {
            const picks = Object.fromEntries(BOTH.filter((_, i) => i % 2 === playerCount % 2).map((id) => [id, "luorui" as const]));
            const options: SetupOptions = { playerCount, mapId: "aoi-base", setupMode: MODES[(playerCount + 1) % 3], expansion: true, ...diyOptions(true, true, picks) };
            const { state } = playOut(options, 200 + playerCount);
            expect(state.phase).toBe("ended");
        }, 60_000);
    }
    it("每个改过的派系都写成洛瑞的局，照同样的指令走，和老写法（只开 DIY@洛瑞）每一步都一样", () => {
        const all = Object.fromEntries(LUORUI.map((id) => [id, "luorui"])) as SetupOptions["diyFactions"];
        for (const [playerCount, seed] of [[3, 301], [4, 302]] as const) {
            const common: SetupOptions = { playerCount, mapId: "aoi-base", setupMode: MODES[seed % 3], expansion: true, enhanced: seed % 2 === 0, diyBalance: true, diyTiles: true };
            const old = playOut(common, seed);
            let state = createGame({ ...common, diyFactions: all }, `diy-${seed}`);
            /** 两边只有开局设置里多了 diyFactions 这一项不一样 */
            const same = (s: GameState) => JSON.stringify({ ...s, options: { ...s.options, diyFactions: undefined } });
            let other = createGame(common, `diy-${seed}`);
            expect(same(state)).toBe(same(other));
            for (const [i, { seat, move }] of old.moves.entries()) {
                expect(validateMove(state, seat, move), `第 ${i + 1} 步`).toBeNull();
                const a = applyMove(state, seat, move);
                const b = applyMove(other, seat, move);
                expect(JSON.stringify(a.events), `第 ${i + 1} 步的事件`).toBe(JSON.stringify(b.events));
                state = a.state;
                other = b.state;
                if (same(state) !== same(other)) throw new Error(`第 ${i + 1} 步 ${JSON.stringify(move)} 以后两边不一样`);
            }
            expect(state.phase).toBe("ended");
        }
    }, 120_000);
});
