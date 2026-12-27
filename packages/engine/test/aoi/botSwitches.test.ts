// 人机对战里电脑的两个开关（SetupOptions.bots）：无视资源、无视航行轨 / 改造轨；以及开了开关的电脑怎么挑
import { describe, it, expect } from "vitest";
import {
    BOT_ACTIONS_PER_ROUND, applyMove, chargedPart, createGame, finalScores, geometryOf, getLegalMoves, largestArea, neighbors, pickRandomMove,
    sailingValue, terrainDistance, toolsPerSpade, validateMove,
    type Decision, type GameState, type HexId, type Move, type PlayerState, type SetupOptions,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

/** 测试自己用的随机数：同一个种子每次挑的都一样 */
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

const base = readyGame();
const plains = seatOf(base, "plains"); // 工坊在 C6、E1
const swamp = seatOf(base, "swamp");
/** 轮到 plains，它是一个什么资源都没有的电脑，开了 free 里的开关 */
const broke = (free: PlayerState["free"], overrides: Partial<PlayerState> = {}): GameState =>
    withPlayer(turnOf(base, plains), plains, {
        coins: 0, tools: 0, scholars: 0, power: [12, 0, 0], books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        ...(free === undefined ? {} : { free }), ...overrides,
    });
const legal = (s: GameState) => getLegalMoves(s, plains);
/** 一格空的、plains 现在够不着的家园地形格（平原） */
const farPlains: HexId = Object.keys(base.hexes).find((hex) =>
    base.hexes[hex].terrain === "plains" && base.hexes[hex].structure === null
    && validateMove(broke(undefined, { coins: 9, tools: 9 }), plains, { t: "terraformAndBuild", hex, spades: 0, build: true }) === "not-in-reach")!;

/** plains 有钱时能做的一条"改造并建造工坊"（走过去的，不飞不挖） */
const nearBuild = getLegalMoves(broke(undefined, { coins: 20, tools: 20 }), plains)
    .find((m) => m.t === "terraformAndBuild" && m.build && m.flight !== true && m.tunnel !== true) as Extract<Move, { t: "terraformAndBuild" }>;
const nearPlains: HexId = nearBuild.hex;

describe("开局设置里的 bots：建立玩家时把开关抄到 PlayerState.free", () => {
    const options: SetupOptions = { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } };
    const pickAll = (o: SetupOptions) => {
        let s = createGame(o, "bots");
        while (s.pending[0]?.kind === "pickSet") {
            const seat = s.pending[0].seat;
            s = applyMove(s, seat, getLegalMoves(s, seat)[0]).state;
        }
        return s;
    };
    it("开了哪个抄哪个；没写的座位、没开开关的电脑没有 free", () => {
        const s = pickAll({ ...options, bots: [{ seat: 0, freeResources: true, strength: "high" }, { seat: 2, freeResources: true, freeTracks: true }] });
        expect(s.players[0].free).toEqual({ resources: true });
        expect(s.players[1].free).toBeUndefined();
        expect(s.players[2].free).toEqual({ resources: true, tracks: true });
        expect(pickAll({ ...options, bots: [{ seat: 1, strength: "low" }] }).players[1].free).toBeUndefined();
    });
    it("不写 bots：和以前开出来的局一模一样", () => {
        expect(pickAll({ ...options, bots: [] }).players).toEqual(pickAll(options).players);
        expect("free" in pickAll(options).players[0]).toBe(false);
    });
});

describe("无视资源：金币、工具、能量、书不用付", () => {
    const build: Move = nearBuild;
    it("没开的玩家没钱不能建；开了的能建，资源一点不少，日志里也没有花费", () => {
        expect(validateMove(broke(undefined), plains, build)).toBe("insufficient-resources");
        const s = broke({ resources: true });
        expect(validateMove(s, plains, build)).toBeNull();
        const { state, events } = applyMove(s, plains, build);
        expect(state.hexes[nearPlains].structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(state.players[plains]).toMatchObject({ coins: 0, tools: 0, power: [12, 0, 0] });
        expect(events.some((e) => e.type === "resources" && e.seat === plains && e.reason === "build")).toBe(false);
    });
    it("能量行动：碗 III 里没有能量也能做，拿到的照样拿", () => {
        const move: Move = { t: "powerAction", id: "coins7" };
        expect(validateMove(broke(undefined), plains, move)).toBe("insufficient-power");
        const { state, events } = applyMove(broke({ resources: true }), plains, move);
        expect(state.players[plains]).toMatchObject({ coins: 7, power: [12, 0, 0] });
        expect(state.board.powerActionsUsed).toContain("coins7");
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { coins: 7 }, reason: "powerAction" });
    });
    it("书本行动、研发创新：手上一本书都没有也列得出来，每个只列一种付法", () => {
        // 船扩的书本行动 1（每艘帆船走 2 步）要求版图上有自己的船：给这局摆一艘在河上，三个都列得出来
        const riverHex = geometryOf(base).hexes.find((h) => h.river)!.id;
        const moves = legal(broke({ resources: true }, { shipPos: { 0: riverHex }, ships: 2 }));
        const bookActions = moves.filter((m) => m.t === "bookAction" && m.hex === undefined);
        expect(bookActions.map((m) => (m as Extract<Move, { t: "bookAction" }>).id).sort()).toEqual([...base.board.bookActions].sort());
        const innovations = moves.filter((m) => m.t === "developInnovation");
        expect(innovations).toHaveLength(base.board.innovationDisplay.filter((x) => x.takenBy === null).length);
        expect(legal(broke(undefined)).some((m) => m.t === "bookAction" || m.t === "developInnovation")).toBe(false);
        const { state } = applyMove(broke({ resources: true }), plains, innovations[0]);
        expect(state.players[plains].innovations).toHaveLength(1);
        expect(state.players[plains].books).toEqual({ banking: 0, law: 0, engineering: 0, medicine: 0 });
    });
    it("升级不用付；推轨道要付的学者照付（有学者才能推），金币不用付", () => {
        const s = broke({ resources: true });
        expect(validateMove(s, plains, { t: "upgrade", hex: "C6", to: "guild" })).toBeNull();
        expect(validateMove(s, plains, { t: "advanceTrack", track: "sailing" })).toBe("insufficient-resources");
        const withScholar = broke({ resources: true }, { scholars: 1, scholarsInSupply: 6 });
        expect(validateMove(withScholar, plains, { t: "advanceTrack", track: "sailing" })).toBeNull();
        const after = applyMove(withScholar, plains, { t: "advanceTrack", track: "sailing" }).state.players[plains];
        expect([after.scholars, after.coins]).toEqual([0, 0]);
    });
    it("学者、分数照常付：没有学者就派不了学者", () => {
        const s = broke({ resources: true });
        expect(legal(s).some((m) => m.t === "sendScholar")).toBe(false);
        expect(chargedPart(s.players[plains], { coins: 3, tools: 1, power: 4, books: { law: 2 }, scholars: 1, vp: 2 })).toEqual({ scholars: 1, vp: 2 });
        expect(chargedPart(broke(undefined).players[plains], { coins: 3 })).toEqual({ coins: 3 });
    });
    it("可达范围、铲子的工具照常算（没开另一个开关）", () => {
        const s = broke({ resources: true });
        expect(validateMove(s, plains, { t: "terraformAndBuild", hex: farPlains, spades: 0, build: true })).toBe("not-in-reach");
    });
    it("终局：剩余资源不算分；别人照常算", () => {
        const rich = { coins: 50, tools: 10 };
        const s = withPlayer(withPlayer(base, plains, { ...rich, free: { resources: true } }), swamp, rich);
        const scores = finalScores(s);
        expect(scores[plains].breakdown.resources).toBe(0);
        expect(scores[swamp].breakdown.resources).toBeGreaterThanOrEqual(12);
    });
});

describe("无视航行轨 / 改造轨：两条轨按推到头算（航行 3 级、每铲 1 工具），不是哪里都能建", () => {
    const rich = { coins: 20, tools: 20 };
    /** plains 能不能在 hex 上改造并建工坊（只看够不够得着：钱给够） */
    const reach = (s: GameState) => Object.keys(s.hexes).filter((hex) => s.hexes[hex].structure === null)
        .filter((hex) => validateMove(s, plains, { t: "terraformAndBuild", hex, spades: 1, build: false }) !== "not-in-reach"
            && validateMove(s, plains, { t: "terraformAndBuild", hex, spades: 0, build: true }) !== "not-in-reach");
    // 夹具里 plains 的两座工坊都不靠河，航行几级够得着的格子都一样。这里再给它一座靠河的工坊
    const shoreHex: HexId = Object.keys(base.hexes).find((hex) =>
        base.hexes[hex].structure === null && neighbors(geometryOf(base), hex).some((n) => geometryOf(base).byId[n].river))!;
    const onShore = (s: GameState) => withStructure(s, shoreHex, plains, "workshop");
    const shore = (free: PlayerState["free"], overrides: Partial<PlayerState> = {}) => onShore(broke(free, overrides));
    const level0 = reach(shore(undefined, { ...rich, sailing: 0 }));
    const level3 = reach(shore(undefined, { ...rich, sailing: 3 }));
    const switched = reach(shore({ tracks: true }, { ...rich, sailing: 0 }));

    it("够得着哪些格子：和航行 3 级的玩家一模一样；比 0 级多，但不是全图", () => {
        expect(switched).toEqual(level3);
        expect(switched.length).toBeGreaterThan(level0.length);
        const empty = Object.keys(base.hexes).filter((hex) => base.hexes[hex].structure === null && hex !== shoreHex).length;
        expect(switched.length).toBeLessThan(empty);
    });
    it("3 级也够不着的格子：还是 not-in-reach", () => {
        const tooFar = Object.keys(base.hexes).find((hex) => base.hexes[hex].structure === null && hex !== shoreHex && !level3.includes(hex))!;
        const move: Move = { t: "terraformAndBuild", hex: tooFar, spades: terrainDistance(base.hexes[tooFar].terrain, "plains"), build: true };
        expect(validateMove(shore({ tracks: true }, rich), plains, move)).toBe("not-in-reach");
        expect(validateMove(shore({ tracks: true, resources: true }), plains, move)).toBe("not-in-reach");
    });
    it("0 级够不着、3 级够得着的格子：开了就能建，建工坊和铲子的钱照付", () => {
        const hex = level3.find((h) => !level0.includes(h))!;
        const spades = terrainDistance(base.hexes[hex].terrain, "plains");
        const move: Move = { t: "terraformAndBuild", hex, spades, build: true };
        expect(validateMove(shore(undefined, { ...rich, sailing: 0 }), plains, move)).toBe("not-in-reach");
        const s = shore({ tracks: true }, { ...rich, sailing: 0 });
        expect(validateMove(s, plains, move)).toBeNull();
        const after = applyMove(s, plains, move).state;
        expect(after.hexes[hex].structure).toMatchObject({ owner: plains, type: "workshop" });
        expect(after.players[plains].coins).toBe(18);
        expect(after.players[plains].tools).toBe(20 - 1 - spades);   // 工坊 1 工具，每把铲子 1 工具
        expect(after.players[plains].sailing).toBe(0);                // 轨道上的标记不动
        // 没钱还是不行（没开"无视资源"）
        expect(validateMove(shore({ tracks: true }, { sailing: 0 }), plains, move)).toBe("insufficient-resources");
    });
    it("铲子：每把 1 个工具（改造轨 0 级的玩家是 3 个）", () => {
        const hex = level0.find((h) => terrainDistance(base.hexes[h].terrain, "plains") >= 2)!;
        const dig: Move = { t: "terraformAndBuild", hex, spades: 2, build: false };
        expect(applyMove(broke(undefined, rich), plains, dig).state.players[plains].tools).toBe(14);
        const { state, events } = applyMove(broke({ tracks: true }, rich), plains, dig);
        expect(state.players[plains].tools).toBe(18);
        expect(state.players[plains].terraforming).toBe(0);
        expect(events).toContainEqual({ type: "resources", seat: plains, delta: { tools: -2 }, reason: "terraform" });
        expect(toolsPerSpade(state.players[plains])).toBe(1);
        expect(toolsPerSpade(broke(undefined).players[plains])).toBe(3);
    });
    it("两个开关都开：铲子的工具也不用付，日志里没有一条空的花费", () => {
        const hex = level0.find((h) => terrainDistance(base.hexes[h].terrain, "plains") >= 1)!;
        const { state, events } = applyMove(broke({ tracks: true, resources: true }), plains, { t: "terraformAndBuild", hex, spades: 1, build: false });
        expect(state.hexes[hex].terrain).not.toBe(base.hexes[hex].terrain);
        expect(events.some((e) => e.type === "resources" && e.reason === "terraform")).toBe(false);
        expect(events.some((e) => e.type === "terraformed")).toBe(true);
    });
    it("终局区域计分也按航行 3 级算；能力板块的航行 +1 照样再加", () => {
        const far = level3.find((h) => !level0.includes(h))!;
        // 只留靠河的那座和河对面的一座：0 级不连着（各算 1 座），3 级连着（2 座）
        const two = (s: GameState): GameState => {
            const only = withStructure(onShore(s), far, plains, "workshop");
            return { ...only, hexes: Object.fromEntries(Object.entries(only.hexes).map(([id, h]) =>
                [id, h.structure?.owner === plains && id !== shoreHex && id !== far ? { ...h, structure: null } : h])) };
        };
        expect(largestArea(two(broke(undefined, { sailing: 0, bonusTile: null })), plains)).toBe(1);
        expect(largestArea(two(broke(undefined, { sailing: 3, bonusTile: null })), plains)).toBe(2);
        expect(largestArea(two(broke({ tracks: true }, { sailing: 0, bonusTile: null })), plains)).toBe(2);
        expect(sailingValue(broke({ tracks: true }, { sailing: 0 }).players[plains])).toBe(3);
        expect(sailingValue(broke({ tracks: true }, { sailing: 0, competencies: ["sailingTool"] }).players[plains])).toBe(4);
        expect(sailingValue(broke(undefined, { sailing: 1 }).players[plains])).toBe(1);
    });
});

describe("开了无视资源的电脑：数这一轮做了几个主行动", () => {
    it("做一个主行动加 1，结束回合不加，pass 清零；没开的不记", () => {
        let s = broke({ resources: true });
        s = applyMove(s, plains, nearBuild).state;
        expect(s.players[plains].botActions).toBe(1);
        s = applyMove(s, plains, { t: "endTurn" }).state;
        expect(s.players[plains].botActions).toBe(1);
        const again = withPlayer(turnOf(s, plains), plains, {});
        const pass = getLegalMoves(again, plains).find((m) => m.t === "pass")!;
        expect(applyMove(again, plains, pass).state.players[plains].botActions).toBe(0);
        const normal = applyMove(broke(undefined, { coins: 20, tools: 20 }), plains, nearBuild).state;
        expect("botActions" in normal.players[plains]).toBe(false);
    });
});

describe("开了开关的电脑怎么挑", () => {
    const withBots = (s: GameState, strength?: "low" | "mid" | "high"): GameState =>
        ({ ...s, options: { ...s.options, bots: [{ seat: plains, freeResources: true, ...(strength ? { strength } : {}) }] } });
    it("无视资源：做满这一档的行动数就 pass，没做满不 pass", () => {
        for (const strength of ["low", "mid", "high"] as const) {
            const limit = BOT_ACTIONS_PER_ROUND[strength];
            const full = withBots(broke({ resources: true }, { botActions: limit }), strength);
            const notYet = withBots(broke({ resources: true }, { botActions: limit - 1 }), strength);
            const random = randomFrom(3);
            for (let i = 0; i < 30; i++) {
                expect(pickRandomMove(full, legal(full), random).t).toBe("pass");
                expect(pickRandomMove(notYet, legal(notYet), random).t).not.toBe("pass");
            }
        }
        expect(BOT_ACTIONS_PER_ROUND.low).toBeLessThan(BOT_ACTIONS_PER_ROUND.mid);
        expect(BOT_ACTIONS_PER_ROUND.mid).toBeLessThan(BOT_ACTIONS_PER_ROUND.high);
    });
    it("无视资源：会去占能量行动格、书本行动格（包括只拿资源的），也会建造、升级", () => {
        const s = withBots(broke({ resources: true }));
        const random = randomFrom(5);
        const kinds = new Map<string, number>();
        for (let i = 0; i < 400; i++) {
            const m = pickRandomMove(s, legal(s), random);
            kinds.set(m.t, (kinds.get(m.t) ?? 0) + 1);
        }
        const spaces = (kinds.get("powerAction") ?? 0) + (kinds.get("bookAction") ?? 0);
        expect(spaces).toBeGreaterThan(400 * 0.2);
        expect(spaces).toBeLessThan(400 * 0.5);
        expect(kinds.get("terraformAndBuild") ?? 0).toBeGreaterThan(400 * 0.2);
        expect(kinds.get("upgrade") ?? 0).toBeGreaterThan(400 * 0.1);
    });
    it("无视资源：要扣分的吸能不吸；没开的照吸", () => {
        const leech: Decision = { id: "l", seat: plains, kind: "leech", from: swamp, power: 2, vpCost: 1 };
        const s = { ...broke({ resources: true }), pending: [leech] };
        const normal = { ...broke(undefined), pending: [leech] };
        for (let i = 0; i < 10; i++) {
            expect(pickRandomMove(s, legal(s))).toEqual({ t: "decide", id: "l", choice: { kind: "leech", accept: false } });
            expect(pickRandomMove(normal, legal(normal))).toEqual({ t: "decide", id: "l", choice: { kind: "leech", accept: true } });
        }
    });
    it("无视航行轨 / 改造轨：不推这两条轨；只改造不建造的不做；建造多半挑挨着别人建筑的格子", () => {
        const s = broke({ tracks: true }, { coins: 30, tools: 30, scholars: 2, scholarsInSupply: 5, power: [0, 0, 12] });
        const moves = legal(s);
        expect(moves.some((m) => m.t === "advanceTrack")).toBe(true); // 规则上能推，是电脑自己不推
        const random = randomFrom(7);
        let builds = 0, near = 0;
        const nearOthers = (hex: HexId) => neighbors(geometryOf(s), hex).some((n) => {
            const owner = s.hexes[n]?.structure?.owner;
            return owner !== undefined && owner !== plains;
        });
        for (let i = 0; i < 600; i++) {
            const m = pickRandomMove(s, moves, random);
            expect(m.t).not.toBe("advanceTrack");
            if (m.t === "terraformAndBuild") {
                expect(m.build).toBe(true);
                builds++;
                if (nearOthers(m.hex)) near++;
            }
        }
        expect(builds).toBeGreaterThan(100);
        expect(near / builds).toBeGreaterThan(0.5);
    });
    it("无视航行轨 / 改造轨、没钱建造也没别的可做：不去白挖地，直接 pass", () => {
        const s = broke({ tracks: true }, { tools: 6 });   // 有工具挖地（每铲 1 个），没有金币建工坊
        const moves = legal(s);
        expect(moves.some((m) => m.t === "terraformAndBuild" && !m.build)).toBe(true);
        const random = randomFrom(9);
        for (let i = 0; i < 30; i++) expect(pickRandomMove(s, moves, random).t).not.toBe("terraformAndBuild");
    });
    it("没开开关的电脑：挑法和以前一样（同一个种子挑出来的一模一样）", () => {
        const s = broke(undefined, { coins: 30, tools: 30 });
        const a = randomFrom(11), b = randomFrom(11);
        const moves = legal(s);
        for (let i = 0; i < 50; i++) expect(pickRandomMove(s, moves, a)).toEqual(pickRandomMove({ ...s, options: { ...s.options, bots: [] } }, moves, b));
    });
});

describe("开了开关的电脑：随机整局能打完", () => {
    it.each([
        [{ freeResources: true, freeTracks: true }, false],
        [{ freeResources: true }, true],
        [{ freeTracks: true }, true],
    ] as const)("%j，扩展 %s", (switches, expansion) => {
        for (let g = 0; g < 3; g++) {
            const options: SetupOptions = { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" }, ...(expansion ? { expansion: true } : {}), bots: [{ seat: 1, ...switches }] };
            let state = createGame(options, `switch-${g}`);
            const random = randomFrom(g + 100);
            let steps = 0;
            while (state.phase !== "ended") {
                const seat = state.pending[0]?.seat ?? state.turn!.seat;
                const moves = getLegalMoves(state, seat);
                expect(moves.length, `第 ${g} 局第 ${steps} 步：座位 ${seat} 没有能做的事`).toBeGreaterThan(0);
                const move = pickRandomMove(state, moves, random);
                expect(validateMove(state, seat, move)).toBeNull();
                state = applyMove(state, seat, move).state;
                expect(++steps).toBeLessThan(4000);
            }
            expect(state.finalScores).toHaveLength(3);
        }
    }, 60_000);
});
