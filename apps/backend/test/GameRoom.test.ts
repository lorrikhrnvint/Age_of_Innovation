import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { ColyseusTestServer, boot } from "@colyseus/testing";
import { ALL_FACTION_IDS, DISCIPLINES, EXPANSION_COMPETENCY_IDS, SHIP_COMPETENCY_IDS, clearFactions, diyFactionsOf, factionModule, getLegalMoves, isSetupPlacement, type GameState, type Move, type OfficialFactionId, type Seat } from "@aoi/engine/aoi";
import { catalogItem, defaultParams, emptyRecord, normalizeRecord, recordId, registerCommunity, type FactionRecord } from "@aoi/community";
import { BP_BONUS_TILE, BP_FACTION, BP_PLANNING, buildBpTable, serverAi, type BpData } from "@aoi/bot";
import { matchMaker } from "colyseus";
import appConfig from "../src/app.config.js";
import { GameRoom, MAX_SPECTATORS, ROOM_CLOSED, ROOM_EMPTY, SEAT_TAKEN, SPECTATE_OFF, WAITING_TIMEOUT_MS, abandonWaitingRoom, lobbyGames, lobbyWaitingRooms, myWaitingRooms, sweepExpiredWaitingRooms, type Snapshot, type SyncReply, type Undone } from "../src/rooms/GameRoom.js";
import { replay } from "../src/rooms/replay.js";
import { store } from "../src/rooms/store.js";
import { accounts } from "../src/accounts/accountStore.js";

/** 每个人的座位令牌（真正的浏览器里是随机生成的） */
const token = (name: string) => `seat-token-of-${name}`;

/** M8-3 起新坐下要登录：每个名字一个账户（昵称就是这个名字），记下它的会话令牌 */
const sessions = new Map<string, string>();
function sessionOf(name: string): string {
    if (!sessions.has(name)) {
        const a = accounts.create(`${encodeURIComponent(name)}@room.test`, name, "h");
        sessions.set(name, accounts.startSession(a.id));
    }
    return sessions.get(name)!;
}
/** 进房间带的参数：名字、座位令牌、登录令牌 */
const join = (name: string) => ({ nickname: name, seatToken: token(name), session: sessionOf(name) });

/** 测试用的随机数：同一个种子每次挑的都一样 */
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

/** 和引擎 random.test.ts 里的机器人一样：做决定随便挑；主行动做完就结束回合；多半去建造、升级 */
function pick(state: GameState, moves: Move[], random: () => number): Move {
    const any = (list: Move[]) => list[Math.floor(random() * list.length)];
    if (state.pending.length > 0) return any(moves);
    const end = moves.find((m) => m.t === "endTurn");
    if (end) return end;
    const passes = moves.filter((m) => m.t === "pass");
    const main = moves.filter((m) => m.t !== "pass" && m.t !== "endTurn" && m.t !== "convert" && m.t !== "sacrificePower");
    const builds = main.filter((m) => (m.t === "terraformAndBuild" && m.build) || m.t === "upgrade");
    if (builds.length > 0 && random() < 0.7) return any(builds);
    if (main.length === 0 || random() < 0.15) return any(passes);
    return any(main);
}

/** 现在该谁操作 */
const actingSeat = (state: GameState): Seat => state.pending[0]?.seat ?? state.turn!.seat;

/** 等到这个房间被销毁（所有人都离开以后，房间会自己销毁） */
async function waitUntilGone(code: string) {
    for (let i = 0; i < 100; i++) {
        if ((await matchMaker.query({ roomId: code })).length === 0) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`房间 ${code} 一直没有销毁`);
}

describe("GameRoom", () => {
    let colyseus: ColyseusTestServer<typeof appConfig>;

    beforeAll(async () => {
        colyseus = await boot(appConfig);
        GameRoom.botDelayMs = 0;   // 测试里电脑不用等，马上走
    });
    afterAll(async () => { await colyseus.shutdown(); });
    beforeEach(async () => { await colyseus.cleanup(); });

    /** 建一个房间，按顺序加入几个人（第一个是房主） */
    async function roomWith(...names: string[]) {
        const room = await colyseus.createRoom("game", {});
        const clients = [];
        for (const name of names) clients.push(await colyseus.connectTo(room, join(name)));
        return { room, clients };
    }

    it("房间码是 5 位", async () => {
        const room = await colyseus.createRoom("game", {});
        expect(room.roomId).toMatch(/^[A-Z2-9]{5}$/);
    });

    it("加入要带昵称和座位令牌", async () => {
        const room = await colyseus.createRoom("game", {});
        await expect(colyseus.connectTo(room, {})).rejects.toThrow();
        await expect(colyseus.connectTo(room, { nickname: "Alice" })).rejects.toThrow();
        await expect(colyseus.connectTo(room, { nickname: "Alice", seatToken: "short" })).rejects.toThrow();
    });

    it("房主选开局方式开局，所有人收到开局的局面", async () => {
        const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
        expect(room.state.hostSessionId).toBe(alice.sessionId);

        await expect(bob.request("start", { setupMode: "sets" })).rejects.toMatchObject({ reason: "not-host" });
        // 格式不对（没有这种开局方式）：zod 直接拒绝
        await expect(alice.request("start", { setupMode: "chaos" } as never)).rejects.toThrow();

        const snapshot = bob.waitForMessage("snapshot");
        await alice.request("start", { setupMode: "sets" });
        const { state, step }: Snapshot = await snapshot;

        expect(room.state.phase).toBe("playing");
        expect(state.options.playerCount).toBe(2);
        expect(state.version).toBe(0);
        expect(step).toBeNull();
        expect(state.rng).toBe(0);   // toPublicState 去掉了随机数状态
        expect(room.state.activeSeat).toBe(actingSeat(state));
        await expect(alice.request("start", { setupMode: "sets" })).rejects.toMatchObject({ reason: "already-started" });
    });

    it("开局默认常开派系强化包；DIY 平衡一个开关管两项（派系和创新板块、别的板块）", async () => {
        const first = await roomWith("Alice", "Bob");
        await first.clients[0].request("start", { setupMode: "sets", enhanced: true, diyBalance: true });
        const on = (await first.clients[0].request("sync")).state!.options;
        expect([on.enhanced, on.diyBalance, on.diyTiles]).toEqual([true, true, true]);
        const second = await roomWith("Carol", "Dave");
        await second.clients[0].request("start", { setupMode: "sets", enhanced: false });
        const off = (await second.clients[0].request("sync")).state!.options;
        expect([off.enhanced, off.diyBalance, off.diyTiles]).toEqual([true, false, false]);
    });

    it("DIY@洛瑞、DIY@pyc 两个开关：板块共用；开了 pyc 才逐个派系写 diyFactions；两个都开时照房主选的", async () => {
        const start = async (a: string, b: string, message: Record<string, unknown>) => {
            const { clients } = await roomWith(a, b);
            await clients[0].request("start", { setupMode: "sets", ...message });
            return (await clients[0].request("sync")).state!.options;
        };
        // 只开洛瑞：和以前的局一样，不写 diyFactions（房主的选择也不算）
        const luorui = await start("A1", "B1", { diyBalance: true, diyPicks: { illusionists: "pyc" } });
        expect([luorui.diyBalance, luorui.diyTiles]).toEqual([true, true]);
        expect("diyFactions" in luorui).toBe(false);
        // 只开 pyc：板块照样是 DIY 版；pyc 改过的派系写 pyc，鼹鼠没写（官方版）
        const pyc = await start("A2", "B2", { diyPyc: true });
        expect([pyc.diyBalance, pyc.diyTiles]).toEqual([true, true]);
        expect(pyc.diyFactions).toEqual(diyFactionsOf({ luorui: false, pyc: true }));
        expect(pyc.diyFactions!.illusionists).toBe("pyc");
        expect(pyc.diyFactions!.moles).toBeUndefined();
        // 两个都开：鼹鼠用洛瑞版；两套都改了的默认 pyc，房主选了洛瑞的用洛瑞
        const both = await start("A3", "B3", { diyBalance: true, diyPyc: true, diyPicks: { illusionists: "luorui" } });
        expect(both.diyFactions).toEqual(diyFactionsOf({ luorui: true, pyc: true, picks: { illusionists: "luorui" } }));
        expect(both.diyFactions!.illusionists).toBe("luorui");
        expect(both.diyFactions!.mechas).toBe("pyc");
        expect(both.diyFactions!.moles).toBe("luorui");
        // 都不开
        const off = await start("A4", "B4", {});
        expect([off.diyBalance, off.diyTiles, "diyFactions" in off]).toEqual([false, false, false]);
        // 格式不对：不是官方派系、不认识的那一套
        const { clients } = await roomWith("A5", "B5");
        await expect(clients[0].request("start", { setupMode: "sets", diyPyc: true, diyPicks: { "c-lava": "pyc" } } as never)).rejects.toThrow();
        await expect(clients[0].request("start", { setupMode: "sets", diyPyc: true, diyPicks: { illusionists: "2612" } } as never)).rejects.toThrow();
        await clients[0].request("start", { setupMode: "sets", diyPyc: true }); // 被拒绝以后还能照常开局
    });

    it("开局可以选用过去与未来扩展；不选就是不用", async () => {
        const first = await roomWith("Alice", "Bob");
        await first.clients[0].request("start", { setupMode: "sets", expansion: true });
        const on = (await first.clients[0].request("sync")).state!;
        expect(on.options.expansion).toBe(true);
        expect(on.board.cityTilesLeft.unlock).toBe(3);
        // 只开扩展、不开船扩：池子是基础 12 种 + 扩展 5 种，展示区 12 格、不摆额外底版、剩下的 5 种这局不用
        const onPool = Object.keys(on.board.competenciesLeft);
        expect(onPool).toHaveLength(12 + EXPANSION_COMPETENCY_IDS.length);
        for (const id of SHIP_COMPETENCY_IDS) expect(onPool).not.toContain(id);
        expect(on.board.extraCompetencySlots).toHaveLength(0);
        expect(on.board.competenciesOut).toHaveLength(EXPANSION_COMPETENCY_IDS.length);
        const second = await roomWith("Carol", "Dave");
        await second.clients[0].request("start", { setupMode: "sets" });
        const off = (await second.clients[0].request("sync")).state!;
        expect(off.options.expansion).toBe(false);
        // 两个都不开：只有基础的 12 种，展示区 12 格正好摆满，额外底版、剩下的都没有
        const pool = Object.keys(off.board.competenciesLeft);
        expect(pool).toHaveLength(12);
        for (const id of EXPANSION_COMPETENCY_IDS) expect(pool).not.toContain(id);
        for (const id of SHIP_COMPETENCY_IDS) expect(pool).not.toContain(id);
        expect(off.board.extraCompetencySlots).toHaveLength(0);
        expect(off.board.competenciesOut).toHaveLength(0);
    });

    it("开船扩就自动带上过去与未来扩展，两个都不开时一件船扩内容都不出现", async () => {
        const ships = await roomWith("Eve", "Frank");
        // 只发 ships：后端要自己把扩展开上；同时验证可选的第 2 终局计分开关
        await ships.clients[0].request("start", { setupMode: "sets", ships: true, secondFinalScore: true });
        const on = (await ships.clients[0].request("sync")).state!;
        expect([on.options.ships, on.options.expansion, on.options.secondFinalScore]).toEqual([true, true, true]);
        // 开船扩默认启用 DIY 板块修改（diyBalance / diyTiles 为 true），但不改派系（diyFactions 为空表）
        expect([on.options.diyBalance, on.options.diyTiles]).toEqual([true, true]);
        expect(on.options.diyFactions).toEqual({});
        expect(on.board.shipSkills).toHaveLength(3); // 2 人：翻开人数 + 1 = 3 块
        expect(on.board.secondFinalScore).toBeDefined();
        expect(on.board.extraCompetencySlots).toHaveLength(4);
        const pool = Object.keys(on.board.competenciesLeft);
        // 基础 12 + 扩展 5 + 船扩 7，展示区 12 + 底版 4，剩下 8 种
        expect(pool).toHaveLength(24);
        expect(on.board.competenciesOut).toHaveLength(8);
        expect(on.options.ships).toBe(true);
    });

    it("民间派系：勾了的写进开局设置、进随机池；一个都没勾就不写；没登记的编号不开局", async () => {
        const first = await roomWith("Alice", "Bob");
        await first.clients[0].request("start", { setupMode: "draftAll", communityFactions: ["c-lava", "c-bison", "c-lava"] });
        const on = (await first.clients[0].request("sync")).state!;
        expect(on.options.communityFactions).toEqual(["c-lava", "c-bison"]);
        expect(on.board.draft!.faction.slice(-2)).toEqual(["c-lava", "c-bison"]);
        expect(store.load(first.room.roomId)!.options.communityFactions).toEqual(["c-lava", "c-bison"]);

        const second = await roomWith("Carol", "Dave");
        await second.clients[0].request("start", { setupMode: "draftAll", communityFactions: [] });
        const off = (await second.clients[0].request("sync")).state!;
        expect("communityFactions" in off.options).toBe(false);
        expect(off.board.draft!.faction.some((id) => id.startsWith("c-"))).toBe(false);

        const third = await roomWith("Erin", "Frank");
        await expect(third.clients[0].request("start", { setupMode: "sets", communityFactions: ["c-nobody"] })).rejects.toMatchObject({ reason: "unknown-faction" });
        await expect(third.clients[0].request("start", { setupMode: "sets", communityFactions: ["goblins"] })).rejects.toThrow();
        await third.clients[0].request("start", { setupMode: "sets" }); // 被拒绝以后还能照常开局
    });

    it("自选官方派系：去掉的写进开局设置、不进随机池；一个都没去掉就不写；去掉太多不开局", async () => {
        const first = await roomWith("Alice", "Bob");
        // 重复的、这局池子里本来就没有的（没开扩展时的贵族）都不记；顺序照官方的
        await first.clients[0].request("start", { setupMode: "draftAll", excludedFactions: ["omar", "goblins", "aristocrats", "omar"] });
        const on = (await first.clients[0].request("sync")).state!;
        expect(on.options.excludedFactions).toEqual(["goblins", "omar"]);
        expect(on.board.draft!.faction).toHaveLength(10);
        expect(on.board.draft!.faction.some((id) => id === "goblins" || id === "omar")).toBe(false);
        expect(store.load(first.room.roomId)!.options.excludedFactions).toEqual(["goblins", "omar"]);

        const second = await roomWith("Carol", "Dave");
        await second.clients[0].request("start", { setupMode: "draftAll", excludedFactions: [] });
        const off = (await second.clients[0].request("sync")).state!;
        expect("excludedFactions" in off.options).toBe(false);
        expect(off.board.draft!.faction).toHaveLength(12);

        // 2 人局：固定组合要 7 个派系，轮抽 3 个，全摆轮抽 2 个
        const keep = (n: number) => ALL_FACTION_IDS.slice(n);
        const third = await roomWith("Erin", "Frank");
        await expect(third.clients[0].request("start", { setupMode: "sets", excludedFactions: keep(6) })).rejects.toMatchObject({ reason: "too-few-factions" });
        await expect(third.clients[0].request("start", { setupMode: "draft", excludedFactions: keep(2) })).rejects.toMatchObject({ reason: "too-few-factions" });
        await expect(third.clients[0].request("start", { setupMode: "draftAll", excludedFactions: keep(1) })).rejects.toMatchObject({ reason: "too-few-factions" });
        // 不是官方派系的编号：格式检查就挡掉了
        await expect(third.clients[0].request("start", { setupMode: "sets", excludedFactions: ["c-lava"] as never })).rejects.toThrow();
        expect(third.room.state.phase).toBe("waiting");
        // 官方的去掉到只剩 1 个，勾上 2 个民间派系：2 人全摆轮抽够了
        await third.clients[0].request("start", { setupMode: "draftAll", excludedFactions: keep(1), communityFactions: ["c-lava", "c-bison"] });
        expect((await third.clients[0].request("sync")).state!.board.draft!.faction).toEqual(["blessed", "c-lava", "c-bison"]);
    });

    it("自选官方派系：去掉几个，三个人打完一整局，存档能重放出一样的结果", async () => {
        const { room, clients } = await roomWith("Alice", "Bob", "Carol");
        const code = room.roomId;
        const gone: OfficialFactionId[] = ["blessed", "felines", "goblins", "illusionists", "inventors"];
        await clients[0].request("start", { setupMode: "sets", excludedFactions: gone });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(23);
        let state = (await clients[0].request("sync")).state!;
        // 固定组合 7 组，剩下的正好 7 个派系
        expect(state.board.setupSets.map((s) => s.faction).sort()).toEqual(ALL_FACTION_IDS.slice(5, 12).slice().sort());
        for (let i = 0; state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            await bySeat.get(seat)!.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
            state = (await clients[0].request("sync")).state!;
            expect(i).toBeLessThan(5000);
        }
        expect(state.players.some((p) => (gone as string[]).includes(p.faction))).toBe(false);
        // 存档里记着去掉了哪几个；照着重放出来的局面和房间里的一样
        const saved = store.load(code)!;
        expect(saved.options.excludedFactions).toEqual(gone);
        expect(replay(saved).state.finalScores).toEqual(state.finalScores);
        expect(replay(saved).state.players.map((p) => p.faction)).toEqual(state.players.map((p) => p.faction));
    }, 120_000);

    it("民间派系：三个人打完一整局，存档能照着指令重放出一样的结果", async () => {
        const { room, clients } = await roomWith("Alice", "Bob", "Carol");
        const code = room.roomId;
        await clients[0].request("start", { setupMode: "draftAll", communityFactions: ["c-lava", "c-bison"] });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(11);
        let state = (await clients[0].request("sync")).state!;
        // 第一个轮到拿的人拿熔岩族，第二个拿野牛族；别的随机
        const take = (faction: string) => (m: Move) => m.t === "decide" && m.choice.kind === "draftPick" && m.choice.item.category === "faction" && m.choice.item.id === faction;
        for (let i = 0; state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            const moves = getLegalMoves(state, seat);
            const wanted = moves.find(take("c-lava")) ?? moves.find(take("c-bison"));
            await bySeat.get(seat)!.request("move", { move: wanted ?? pick(state, moves, random), version: state.version });
            state = (await clients[0].request("sync")).state!;
            expect(i).toBeLessThan(5000);
        }
        expect(state.players.map((p) => p.faction)).toEqual(expect.arrayContaining(["c-lava", "c-bison"]));
        // 存档重放出来的局面和房间里的一样
        expect(replay(store.load(code)!).state.finalScores).toEqual(state.finalScores);
        expect(replay(store.load(code)!).state.players.map((p) => p.faction)).toEqual(state.players.map((p) => p.faction));
    }, 120_000);

    it("DIY 宫殿：勾选名单进宫殿池，未知编号被拒；房间完整打完一局并可无损重放", async () => {
        const bad = await roomWith("Alice", "Bob");
        await expect(bad.clients[0].request("start", { setupMode: "draftAll", communityPalaces: [999] })).rejects.toMatchObject({ reason: "unknown-palace" });

        const { room, clients } = await roomWith("Alice", "Bob", "Carol");
        const code = room.roomId;
        await clients[0].request("start", { setupMode: "draftAll", communityPalaces: [21, 30, 38, 40, 41] });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(19);
        let state = (await clients[0].request("sync")).state!;
        expect(state.options.communityPalaces).toEqual([21, 30, 38, 40, 41]);
        const takeDiyPalace = (m: Move) => m.t === "decide" && m.choice.kind === "draftPick" && m.choice.item.category === "palaceTile" && m.choice.item.id >= 21;
        for (let i = 0; state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            const moves = getLegalMoves(state, seat);
            await bySeat.get(seat)!.request("move", { move: moves.find(takeDiyPalace) ?? pick(state, moves, random), version: state.version });
            state = (await clients[0].request("sync")).state!;
            expect(i).toBeLessThan(5000);
        }
        expect(state.players.some((p) => p.palaceTile !== null && p.palaceTile >= 21)).toBe(true);
        expect(replay(store.load(code)!).state.finalScores).toEqual(state.finalScores);
    }, 120_000);

    // ---------- 自制派系（M7-2）：记录存在服务器的数据库里，编号 u-… ----------

    /** 往服务器的数据库里存一个自制派系（相当于在派系工坊里点了保存），返回它的编号和规整过的记录 */
    function saveCustom(name: string, extra: Partial<FactionRecord> = {}) {
        const record = normalizeRecord({ ...emptyRecord(name), start: { coins: 2 }, abilities: [{ item: "perSpade", params: { gain: { coins: 1 } } }], ...extra });
        const id = recordId(record);
        store.saveFaction(id, record, "Alice");
        return { id, record };
    }

    it("自制派系：服务器上存着的能进随机池，记录抄进开局设置；没存过的、删掉的、记录坏了的不开局", async () => {
        const a = saveCustom("沙漠商队");
        const b = saveCustom("雪山矿工", { startScience: { engineering: 2 } });
        const first = await roomWith("Alice", "Bob");
        await first.clients[0].request("start", { setupMode: "draftAll", communityFactions: [a.id, "c-lava", b.id] });
        const on = (await first.clients[0].request("sync")).state!;
        expect(on.options.communityFactions).toEqual([a.id, "c-lava", b.id]);
        // 快照：只有自制派系的记录，顺序和名单一样；内置的民间派系（c-…）在代码里，不用抄
        expect(on.options.customFactions).toEqual([a.record, b.record]);
        expect(on.board.draft!.faction.slice(-3)).toEqual([a.id, "c-lava", b.id]);
        expect(store.load(first.room.roomId)!.options.customFactions).toEqual([a.record, b.record]);
        expect(factionModule(a.id as `u-${string}`)!.text.name).toBe("沙漠商队");

        // 没勾自制派系的局：不写这一项
        const second = await roomWith("Carol", "Dave");
        await second.clients[0].request("start", { setupMode: "draftAll", communityFactions: ["c-lava"] });
        expect("customFactions" in (await second.clients[0].request("sync")).state!.options).toBe(false);

        const third = await roomWith("Erin", "Frank");
        // 数据库里没有的编号
        await expect(third.clients[0].request("start", { setupMode: "sets", communityFactions: ["u-0000000000000000"] })).rejects.toMatchObject({ reason: "unknown-faction" });
        // 删掉了的：就算这台服务器以前登记过它，也不开局
        store.deleteFaction(b.id);
        await expect(third.clients[0].request("start", { setupMode: "sets", communityFactions: [b.id] })).rejects.toMatchObject({ reason: "unknown-faction" });
        // 数据库里的记录不合法（现在的清单不认）、编号和内容对不上
        store.saveFaction("u-1111111111111111", { ...a.record, abilities: [{ item: "nope", params: {} }] }, "Alice");
        store.saveFaction("u-2222222222222222", a.record, "Alice");
        for (const id of ["u-1111111111111111", "u-2222222222222222"]) {
            await expect(third.clients[0].request("start", { setupMode: "sets", communityFactions: [id] })).rejects.toMatchObject({ reason: "unknown-faction" });
        }
        expect(third.room.state.phase).toBe("waiting");
        await third.clients[0].request("start", { setupMode: "sets", communityFactions: [a.id] }); // 被拒绝以后还能照常开局
    });

    it("自制派系：三个人打完一整局；之后服务器上那份删掉、服务器重启过（登记表清空），存档照样能读、能重放", async () => {
        const custom = saveCustom("沙漠商队", { scienceChoices: 1, abilities: [
            { item: "perSpade", params: { gain: { coins: 1, power: 1 } } },
            { item: "city", params: { levels: 1, books: 0, power: 2, spadeAndWorkshop: false, freeGuild: true, schoolGuildVp: 0 } },
        ] });
        const { room, clients } = await roomWith("Alice", "Bob", "Carol");
        const code = room.roomId;
        await clients[0].request("start", { setupMode: "draftAll", communityFactions: [custom.id] });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(29);
        let state = (await clients[0].request("sync")).state!;
        // 第一个轮到拿的人拿这个自制派系；别的随机
        const take = (m: Move) => m.t === "decide" && m.choice.kind === "draftPick" && m.choice.item.category === "faction" && m.choice.item.id === custom.id;
        let lobbyChecked = false;
        for (let i = 0; state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            const moves = getLegalMoves(state, seat);
            await bySeat.get(seat)!.request("move", { move: moves.find(take) ?? pick(state, moves, random), version: state.version });
            state = (await clients[0].request("sync")).state!;
            expect(i).toBeLessThan(5000);
            // 派系都选好了：首页“正在进行的对局”那一行，自制派系带着名字（网页没登记过它也能显示），别的是 null
            if (!lobbyChecked && state.players.length === 3 && state.players.every((p) => p.faction !== null)) {
                const row = lobbyGames({ id: "nobody", admin: true }).find((g) => g.code === code)!;
                expect(row.players.map((p) => p.factionName)).toEqual(row.players.map((p) => (p.faction === custom.id ? "沙漠商队" : null)));
                expect(row.players.some((p) => p.factionName === "沙漠商队")).toBe(true);
                lobbyChecked = true;
            }
        }
        expect(lobbyChecked).toBe(true);
        expect(state.players.map((p) => p.faction)).toContain(custom.id);

        store.deleteFaction(custom.id);
        clearFactions();
        registerCommunity();
        expect(factionModule(custom.id as `u-${string}`)).toBeUndefined();
        const again = replay(store.load(code)!).state;
        expect(again.finalScores).toEqual(state.finalScores);
        expect(again.players.map((p) => p.faction)).toEqual(state.players.map((p) => p.faction));
        // 重放的时候照快照又登记上了
        expect(factionModule(custom.id as `u-${string}`)!.text.name).toBe("沙漠商队");
    }, 120_000);

    it("用了能力文件的自制派系（M7-5，元素祭司）：房间里能做它的派系行动；打完一整局，存档重放出一样的结果", async () => {
        // 能力文件（packages/community/src/abilities/*.js）是和服务器的代码一起装上的：这里用其中三项拼元素祭司
        const custom = saveCustom("元素祭司", { start: {}, startScience: { banking: 1, law: 1, engineering: 1, medicine: 1 }, abilities: [
            { item: "scholarExtra", params: { levels: 1 } },
            { item: "scienceDropPower", params: { power: 1 } },
            { item: "scienceTrade", params: { ...defaultParams(catalogItem("scienceTrade")!), how: "each", levels: 1, sailing: 1 } },
        ] });
        const { room, clients } = await roomWith("Alice", "Bob");
        const code = room.roomId;
        await clients[0].request("start", { setupMode: "draftAll", communityFactions: [custom.id] });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(75);
        let state = (await clients[0].request("sync")).state!;
        const take = (m: Move) => m.t === "decide" && m.choice.kind === "draftPick" && m.choice.item.category === "faction" && m.choice.item.id === custom.id;
        // 能做就做的派系行动：四门学科各降 1 级，换航行轨前进 1 格
        const trade = (m: Move) => m.t === "factionAction" && m.action === "scienceTradeEach1";
        let traded = 0;
        for (let i = 0; state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            const moves = getLegalMoves(state, seat);
            const move = moves.find(take) ?? moves.find(trade) ?? pick(state, moves, random);
            const before = state;
            await bySeat.get(seat)!.request("move", { move, version: state.version });
            state = (await clients[0].request("sync")).state!;
            if (trade(move)) {
                traded++;
                for (const d of DISCIPLINES) expect(state.players[seat].science[d]).toBe(before.players[seat].science[d] - 1);
                expect(state.players[seat].sailing).toBe(before.players[seat].sailing + 1);
            }
            expect(i).toBeLessThan(5000);
        }
        expect(state.players.map((p) => p.faction)).toContain(custom.id);
        expect(traded).toBeGreaterThan(0);
        const again = replay(store.load(code)!).state;
        expect(again.finalScores).toEqual(state.finalScores);
        expect(again.players.map((p) => p.science)).toEqual(state.players.map((p) => p.science));
    }, 120_000);

    it("只有一个人不能开局", async () => {
        const { clients: [alice] } = await roomWith("Alice");
        await expect(alice.request("start", { setupMode: "sets" })).rejects.toMatchObject({ reason: "need-2-players" });
    });

    it("指令：格式、轮到谁、版本号都要对；执行以后广播新局面和这一步", async () => {
        const { room, clients } = await roomWith("Alice", "Bob");
        await clients[0].request("start", { setupMode: "sets" });
        const { state } = await clients[0].request("sync");
        const seat = actingSeat(state!);
        const me = clients.find((c) => room.state.players.get(c.sessionId)!.seat === seat)!;
        const other = clients.find((c) => c !== me)!;
        const move = getLegalMoves(state!, seat)[0];

        // 格式不对：zod 拒绝
        await expect(me.request("move", { move: { t: "fly" }, version: 0 } as never)).rejects.toThrow();
        // 没轮到另一个人（开局第一件事是选组合，所以是"不是你的决定"）
        await expect(other.request("move", { move, version: 0 })).rejects.toMatchObject({ reason: "not-your-decision" });

        const snapshot = other.waitForMessage("snapshot");
        expect(await me.request("move", { move, version: 0 })).toEqual({ version: 1 });
        const sent: Snapshot = await snapshot;
        expect(sent.state.version).toBe(1);
        expect(sent.step).toMatchObject({ seat, move });
        // 每一步带着时间（日志里写出来）
        expect(Date.now() - Date.parse(sent.step!.at!)).toBeLessThan(5000);

        // 照着旧局面（版本 0）再发一次：拒绝
        await expect(me.request("move", { move, version: 0 })).rejects.toMatchObject({ reason: "stale-version" });

        // sync 拿到现在的局面和全部日志
        const reply: SyncReply = await other.request("sync");
        expect(reply.state!.version).toBe(1);
        expect(reply.steps).toEqual([sent.step]);
    });

    it("开局前走了就让出座位，房主交给下一个人", async () => {
        const { room, clients: [alice, bob, carol] } = await roomWith("Alice", "Bob", "Carol");
        await bob.leave();
        await room.waitForNextPatch();
        expect([...room.state.players.values()].map((p) => p.seat)).toEqual([0, 2]);

        await alice.leave();
        await room.waitForNextPatch();
        expect(room.state.hostSessionId).toBe(carol.sessionId);

        // 走了的人令牌作废，再来就是新座位
        const bob2 = await colyseus.connectTo(room, join("Bob"));
        expect(room.state.players.get(bob2.sessionId)!.seat).toBe(0);
    });

    it("开局时座位号重新排成 0、1、2……", async () => {
        const { room, clients: [alice, bob, carol] } = await roomWith("Alice", "Bob", "Carol");
        await bob.leave();
        await room.waitForNextPatch();
        await alice.request("start", { setupMode: "sets" });
        expect(room.state.players.get(alice.sessionId)!.seat).toBe(0);
        expect(room.state.players.get(carol.sessionId)!.seat).toBe(1);
    });

    it("开局后新的人坐不下（关了旁观就进不来）；带着令牌能回到原来的座位", async () => {
        const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
        await alice.request("start", { setupMode: "sets", allowSpectate: false });
        const bobSeat = room.state.players.get(bob.sessionId)!.seat;

        await expect(colyseus.connectTo(room, join("Carol"))).rejects.toThrow("no-spectate");
        expect(room.state.players.size).toBe(2);

        // Bob 走了：座位还在，标成离线
        await bob.leave();
        await room.waitForNextPatch();
        expect([...room.state.players.values()].find((p) => p.seat === bobSeat)!.connected).toBe(false);

        // 带着令牌回来：还是原来的座位
        const bob2 = await colyseus.connectTo(room, join("Bob"));
        const seat = room.state.players.get(bob2.sessionId)!;
        expect(seat.seat).toBe(bobSeat);
        expect(seat.connected).toBe(true);
        expect(room.state.players.size).toBe(2);
        const reply: SyncReply = await bob2.request("sync");
        expect(reply.state!.version).toBe(0);
    });

    it("同一个令牌又连进来一次：旧的连接被请出去，关闭代码是 SEAT_TAKEN", async () => {
        const { room, clients: [alice] } = await roomWith("Alice", "Bob");
        const left = new Promise<number>((resolve) => alice.onLeave((code) => resolve(code)));
        const alice2 = await colyseus.connectTo(room, join("Alice"));
        expect(await left).toBe(SEAT_TAKEN);
        expect(room.state.players.size).toBe(2);
        expect(room.state.hostSessionId).toBe(alice2.sessionId);
        expect(room.state.players.get(alice2.sessionId)!.seat).toBe(0);
    });

    it("三个人通过房间打完一整局", async () => {
        const { room, clients } = await roomWith("Alice", "Bob", "Carol");
        await clients[0].request("start", { setupMode: "draft" });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(7);

        let state = (await clients[0].request("sync")).state!;
        for (let i = 0; i < 3000 && state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            expect(room.state.activeSeat).toBe(seat);
            const move = pick(state, getLegalMoves(state, seat), random);
            await bySeat.get(seat)!.request("move", { move, version: state.version });
            state = (await bySeat.get(seat)!.request("sync")).state!;
        }

        expect(state.phase).toBe("ended");
        expect(state.finalScores).toHaveLength(3);
        expect(room.state.phase).toBe("ended");
        expect(room.state.activeSeat).toBe(-1);
        // 终局后立即写穿透 games.outcome_* 与 game_stats_cache，重启零重放
        const row = store.getGameRow(room.roomId)!;
        expect(row.steps).toBe(state.version);
        expect(row.outcomeSteps).toBe(state.version);
        expect(row.outcomeStatus).toBe("ended");
        expect(row.outcomeJson).not.toBeNull();
        const statsRow = store.db.prepare("SELECT steps, status, stats_json FROM game_stats_cache WHERE code = ?").get(room.roomId) as
            | { steps: number; status: string; stats_json: string | null }
            | undefined;
        expect(statsRow).toMatchObject({ steps: state.version, status: "ended" });
        expect(statsRow?.stats_json).not.toBeNull();
    }, 30000);

    it("开局和每一步都写进存档", async () => {
        const { room, clients } = await roomWith("Alice", "Bob");
        await clients[0].request("start", { setupMode: "sets" });
        const saved = store.load(room.roomId)!;
        expect(saved.seats).toHaveLength(2);
        expect(saved.seats).toEqual(expect.arrayContaining([
            { seat: room.state.players.get(clients[0].sessionId)!.seat, nickname: "Alice", seatToken: token("Alice"), host: true, accountId: expect.stringMatching(/^p-/) },
            { seat: room.state.players.get(clients[1].sessionId)!.seat, nickname: "Bob", seatToken: token("Bob"), accountId: expect.stringMatching(/^p-/) },
        ]));
        expect(saved.moves).toEqual([]);

        const { state } = await clients[0].request("sync");
        const seat = actingSeat(state!);
        const who = clients.find((c) => room.state.players.get(c.sessionId)!.seat === seat)!;
        const move = getLegalMoves(state!, seat)[0];
        await who.request("move", { move, version: 0 });
        expect(store.load(room.roomId)!.moves).toEqual([{ seat, move, at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/) }]);
    });

    it("所有人都离开以后，凭房间码和令牌把这一局建回来，接着打", async () => {
        const { room, clients } = await roomWith("Alice", "Bob");
        await clients[0].request("start", { setupMode: "draft" });
        const code = room.roomId;
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const bobSeat = room.state.players.get(clients[1].sessionId)!.seat;
        // 先走 20 步
        const random = randomFrom(11);
        let state = (await clients[0].request("sync")).state!;
        for (let i = 0; i < 20; i++) {
            const seat = actingSeat(state);
            await bySeat.get(seat)!.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
            state = (await bySeat.get(seat)!.request("sync")).state!;
        }

        // 所有人都离开，房间销毁（服务器重启也一样：房间没了，存档还在）
        for (const c of clients) await c.leave();
        await waitUntilGone(code);

        // Alice 带上 resume 把房间建回来：房间码、局面、日志都和原来一样
        const alice = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
        expect(alice.roomId).toBe(code);
        const reply: SyncReply = await alice.request("sync");
        expect(reply.state).toEqual(state);
        expect(reply.steps).toHaveLength(20);
        // 从存档重放出来的日志也带着每一步的时间（存档里记到秒）
        expect(reply.steps.every((s) => /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s.at ?? ""))).toBe(true);

        // Bob 照常用房间码加入，回到原来的座位
        const bob = await colyseus.sdk.joinById(code, join("Bob"));
        const resumed = colyseus.getRoomById<GameRoom>(code);
        expect(resumed.state.phase).toBe("playing");
        expect(resumed.state.players.get(bob.sessionId)!.seat).toBe(bobSeat);
        expect(resumed.state.players.get(alice.sessionId)!.connected).toBe(true);

        // 接着打，存档接着记
        const seat = actingSeat(state);
        const move = getLegalMoves(state, seat)[0];
        const reply21 = seat === bobSeat
            ? await bob.request("move", { move, version: 20 })
            : await alice.request("move", { move, version: 20 });
        expect(reply21).toEqual({ version: 21 });
        expect(store.load(code)!.moves).toHaveLength(21);
    });

    it("房间还开着就不能再建一次；没有存档的房间码建不回来", async () => {
        const { room, clients } = await roomWith("Alice", "Bob");
        await clients[0].request("start", { setupMode: "sets" });
        await expect(colyseus.sdk.create("game", { ...join("Alice"), resume: room.roomId })).rejects.toThrow("room-exists");
        await expect(colyseus.sdk.create("game", { ...join("Alice"), resume: "ZZZZZ" })).rejects.toThrow("not-found");
    });

    /**
     * 两个人开一局，随便走到行动阶段、轮到某人还没做主行动、也没有人在做决定的时候。
     * 返回现在的局面、轮到的人（me）和另一个人（other）
     */
    async function toActions() {
        const { room, clients } = await roomWith("Alice", "Bob");
        await clients[0].request("start", { setupMode: "sets" });
        const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
        const random = randomFrom(5);
        let state = (await clients[0].request("sync")).state!;
        while (!(state.phase === "actions" && state.pending.length === 0 && !state.turn!.mainActionDone)) {
            const seat = actingSeat(state);
            await bySeat.get(seat)!.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
            state = (await bySeat.get(seat)!.request("sync")).state!;
        }
        const me = bySeat.get(state.turn!.seat)!;
        const other = clients.find((c) => c !== me)!;
        return { room, state, me, other };
    }

    /** 一个主行动（不是 pass）：建造、升级、派学者……里随便一个 */
    const mainAction = (state: GameState) =>
        getLegalMoves(state, state.turn!.seat).find((m) => !["pass", "endTurn", "convert", "sacrificePower"].includes(m.t))!;

    it("撤销：自己回合里刚走的一步撤掉，所有人收到退回去的局面，存档里也删掉了", async () => {
        const { room, state: before, me, other } = await toActions();
        const v = before.version;
        const move = mainAction(before);
        await me.request("move", { move, version: v });

        const undone = other.waitForMessage("undone");
        expect(await me.request("undo", { version: v + 1 })).toEqual({ version: v });
        const sent: Undone = await undone;
        expect(sent.state).toEqual(before);   // 和走这一步之前一模一样
        expect(room.state.version).toBe(v);
        expect(store.load(room.roomId)!.moves).toHaveLength(v);
        expect(store.getGameRow(room.roomId)).toMatchObject({ steps: v, outcomeSteps: v, outcomeStatus: "playing" });
        const reply: SyncReply = await other.request("sync");
        expect(reply.state).toEqual(before);
        expect(reply.steps).toHaveLength(v);

        // 撤销以后接着走，存档接着记
        expect(await me.request("move", { move, version: v })).toEqual({ version: v + 1 });
        expect(store.load(room.roomId)!.moves).toHaveLength(v + 1);
    });

    it("撤销：版本号要对；别人不能撤；结束回合以后谁都不能撤", async () => {
        const { state, me, other } = await toActions();
        const v = state.version;
        // 还没走：没有能撤的
        await expect(me.request("undo", { version: v })).rejects.toMatchObject({ reason: "nothing-to-undo" });

        await me.request("move", { move: mainAction(state), version: v });
        await expect(me.request("undo", { version: v })).rejects.toMatchObject({ reason: "stale-version" });
        await expect(other.request("undo", { version: v + 1 })).rejects.toMatchObject({ reason: "not-your-turn" });

        // 主行动可能引出要自己做的决定（比如选能力板块）：随便选完，再结束回合
        let now = (await me.request("sync")).state!;
        while (now.pending.length > 0) {
            await me.request("move", { move: getLegalMoves(now, now.pending[0].seat)[0], version: now.version });
            now = (await me.request("sync")).state!;
        }
        await me.request("move", { move: { t: "endTurn" }, version: now.version });
        const after = (await me.request("sync")).state!;
        // 结束回合以后马上轮到别人了（就算别人还要先决定吸不吸能）：不能撤
        await expect(me.request("undo", { version: after.version })).rejects.toMatchObject({ reason: "not-your-turn" });
    });

    it("开局方式可以选全摆轮抽：所有板块都摆出来", async () => {
        const { clients: [alice] } = await roomWith("Alice", "Bob");
        await alice.request("start", { setupMode: "draftAll" });
        const state = (await alice.request("sync")).state!;
        expect(state.options.setupMode).toEqual({ kind: "draft", order: "snake", all: true });
        expect(state.board.draft!.planning).toHaveLength(7);
        expect(state.board.draft!.palaceTile).toHaveLength(16);
    });

    it("逆序选择：轮抽时后手玩家先拿；固定组合不看这一项", async () => {
        const first = await roomWith("Alice", "Bob");
        await first.clients[0].request("start", { setupMode: "draft", reverse: true });
        const drafted = (await first.clients[0].request("sync")).state!;
        expect(drafted.options.setupMode).toEqual({ kind: "draft", order: "reverseSnake" });
        expect(drafted.pending[0].seat).toBe(drafted.turnOrder[1]);
        const second = await roomWith("Carol", "Dave");
        await second.clients[0].request("start", { setupMode: "sets", reverse: true });
        expect((await second.clients[0].request("sync")).state!.options.setupMode).toEqual({ kind: "sets" });
    });

    // ---------- 电脑玩家 ----------

    /** 建一个人机对战的房间，Alice 进来 */
    async function botRoom() {
        const room = await colyseus.createRoom("game", { bot: true });
        const alice = await colyseus.connectTo(room, join("Alice"));
        return { room, alice };
    }

    /** 房间里的电脑（只有一个的时候） */
    const botOf = (room: { state: GameRoom["state"] }) => [...room.state.players.values()].find((p) => p.bot)!;
    /** 电脑坐在几号座位 */
    const botSeatOf = (room: { state: GameRoom["state"] }) => botOf(room).seat;

    /**
     * 等电脑走完：一直 sync，直到打完了或轮到人操作（当 stopOnBotSetupPlacement 为 true 时，也在轮到电脑开局摆放时停下）。
     * 测试里电脑不用等（botDelayMs = 0），可还是在 Alice 收到回复以后才走，所以要等一会儿。
     * sync 是"发一次 sync 请求"
     */
    async function untilHuman(sync: () => Promise<SyncReply>, botSeat: Seat | Seat[], stopOnBotSetupPlacement = false): Promise<GameState> {
        const bots = Array.isArray(botSeat) ? botSeat : [botSeat];
        for (let i = 0; i < 1000; i++) {
            const state = (await sync()).state!;
            if (state.phase === "ended" || !bots.includes(actingSeat(state)) || (stopOnBotSetupPlacement && isSetupPlacement(state))) return state;
            await new Promise((resolve) => setTimeout(resolve, 5));
        }
        throw new Error("电脑一直没走完");
    }

    it("和电脑打：创建房间时开启，房间里先坐一个电脑；别人也能进来", async () => {
        const { room, alice } = await botRoom();
        expect(room.state.players.size).toBe(2);
        const bot = botOf(room);
        expect([bot.nickname, bot.seat, bot.bot, bot.connected]).toEqual(["电脑 1", 1, true, true]);
        const me = room.state.players.get(alice.sessionId)!;
        expect([me.seat, me.bot]).toEqual([0, false]);
        expect(room.state.hostSessionId).toBe(alice.sessionId);
        const bob = await colyseus.connectTo(room, join("Bob"));
        expect(room.state.players.get(bob.sessionId)!.seat).toBe(2);
        // 不开人机对战的房间里没有电脑
        const { room: normal } = await roomWith("Carol");
        expect([...normal.state.players.values()].some((p) => p.bot)).toBe(false);
    });

    it("人机对战：电脑自己走并通过 PlacementNet 自主摆初始工坊；一直打到终局", async () => {
        const { room, alice } = await botRoom();
        await alice.request("start", { setupMode: "draftAll" });
        const botSeat = botSeatOf(room);
        expect(store.load(room.roomId)!.seats).toContainEqual({ seat: botSeat, nickname: "电脑 1", seatToken: "", bot: true });

        const random = randomFrom(21);
        let state = await untilHuman(() => alice.request("sync"), botSeat);
        for (let i = 0; i < 3000 && state.phase !== "ended"; i++) {
            const seat = actingSeat(state);   // 电脑的初始工坊已由 PlacementNet 自动摆放，全程只轮到 Alice 自己
            expect(seat).not.toBe(botSeat);
            await alice.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
            expect(store.load(room.roomId)!.moves[state.version].seat).toBe(seat);
            state = await untilHuman(() => alice.request("sync"), botSeat);
        }

        expect(state.phase).toBe("ended");
        expect(state.finalScores).toHaveLength(2);
        // 电脑自己走的（含初始工坊落位）也都存了档：重放出来和现在一样
        const saved = store.load(room.roomId)!;
        expect(saved.moves.filter((m) => m.seat === botSeat).length).toBeGreaterThan(20);
        expect(saved.moves.some((m) => m.seat === botSeat && m.move.t === "decide" && (m.move.choice.kind === "initialWorkshop" || m.move.choice.kind === "placeBuilding"))).toBe(true);
        expect(replay(saved).state.finalScores).toEqual(state.finalScores);
    }, 60000);

    it("人机对战：轮到电脑的时候人不能替它走（开局摆放以外）", async () => {
        GameRoom.botDelayMs = 60000;   // 这个测试里电脑先不走
        try {
            const { room, alice } = await botRoom();
            await alice.request("start", { setupMode: "sets" });
            const botSeat = botSeatOf(room);
            const state = (await alice.request("sync")).state!;
            // 选组合是行动顺序倒过来：第一个选的可能是电脑，也可能是 Alice
            if (actingSeat(state) === botSeat) {
                const move = getLegalMoves(state, botSeat)[0];
                await expect(alice.request("move", { move, version: 0 })).rejects.toMatchObject({ reason: "not-your-decision" });
            } else {
                await alice.request("move", { move: getLegalMoves(state, actingSeat(state))[0], version: 0 });
                const next = (await alice.request("sync")).state!;
                expect(actingSeat(next)).toBe(botSeat);
                const move = getLegalMoves(next, botSeat)[0];
                await expect(alice.request("move", { move, version: 1 })).rejects.toMatchObject({ reason: "not-your-decision" });
            }
        } finally {
            GameRoom.botDelayMs = 0;
        }
    });

    it("人机对战：离开以后凭存档建回来，电脑还在，接着走", async () => {
        const { room, alice } = await botRoom();
        await alice.request("start", { setupMode: "sets" });
        const code = room.roomId;
        const botSeat = botSeatOf(room);
        const random = randomFrom(31);
        let state = await untilHuman(() => alice.request("sync"), botSeat);
        while (state.phase !== "actions") {
            await alice.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
            state = await untilHuman(() => alice.request("sync"), botSeat);
        }

        await alice.leave();
        await waitUntilGone(code);

        const back = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
        const resumed = colyseus.getRoomById<GameRoom>(code);
        const bot = botOf(resumed);
        expect([bot.seat, bot.bot, bot.connected]).toEqual([botSeat, true, true]);
        expect(resumed.state.players.get(back.sessionId)!.seat).toBe(1 - botSeat);
        expect((await back.request("sync")).state).toEqual(state);

        // 接着打几个回合：电脑也接着走
        const before = store.load(code)!.moves.length;
        for (let i = 0; i < 10 && state.phase !== "ended"; i++) {
            await back.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
            state = await untilHuman(() => back.request("sync"), botSeat);
        }
        const after = store.load(code)!.moves.slice(before);
        expect(after.some((m) => m.seat === botSeat)).toBe(true);
    });

    it("开局时选地图：不选是基础地图，选了小地图就用小地图；不认识的地图拒绝", async () => {
        const first = await roomWith("Alice", "Bob");
        await first.clients[0].request("start", { setupMode: "sets" });
        expect((await first.clients[0].request("sync")).state!.options.mapId).toBe("aoi-base");
        const second = await roomWith("Carol", "Dave");
        await expect(second.clients[0].request("start", { setupMode: "sets", mapId: "nope" as "aoi-small" })).rejects.toThrow();
        await second.clients[0].request("start", { setupMode: "sets", mapId: "aoi-small" });
        const state = (await second.clients[0].request("sync")).state!;
        expect(state.options.mapId).toBe("aoi-small");
        expect(Object.keys(state.hexes)).toHaveLength(59);
        expect(store.load(second.room.roomId)!.options.mapId).toBe("aoi-small");
    });

    it("房主加电脑、移走电脑：电脑 1、电脑 2……坐在空座位上；不是房主、开局以后、坐满了都不行", async () => {
        const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
        await alice.request("addBot");
        await alice.request("addBot");
        const bots = () => [...room.state.players.values()].filter((p) => p.bot).map((p) => [p.nickname, p.seat]);
        expect(bots()).toEqual([["电脑 1", 2], ["电脑 2", 3]]);
        await expect(bob.request("addBot")).rejects.toMatchObject({ reason: "not-host" });
        await expect(bob.request("removeBot", { seat: 2 })).rejects.toMatchObject({ reason: "not-host" });
        await expect(alice.request("removeBot", { seat: 1 })).rejects.toMatchObject({ reason: "not-a-bot" }); // 1 号是 Bob
        await alice.request("removeBot", { seat: 2 });
        expect(bots()).toEqual([["电脑 2", 3]]);
        await alice.request("addBot");                       // 补到空出来的 2 号座位，名字用回"电脑 1"
        await alice.request("addBot");
        expect(bots()).toEqual([["电脑 2", 3], ["电脑 1", 2], ["电脑 3", 4]]);
        await expect(alice.request("addBot")).rejects.toMatchObject({ reason: "room-full" });
        // 坐满了再来人：坐不下，进去旁观（M8-4）；关了旁观就是"满了"
        const carol = await colyseus.connectTo(room, join("Carol"));
        expect(room.state.players.size).toBe(5);
        expect(room.state.spectators.get(carol.sessionId)!.nickname).toBe("Carol");
        await carol.leave();
        await alice.request("setSpectate", { allow: false });
        await expect(colyseus.connectTo(room, join("Carol"))).rejects.toThrow("room-full");
        await alice.request("start", { setupMode: "sets" });
        expect((await alice.request("sync")).state!.options.playerCount).toBe(5);
        await expect(alice.request("addBot")).rejects.toMatchObject({ reason: "already-started" });
        await expect(alice.request("removeBot", { seat: 2 })).rejects.toMatchObject({ reason: "already-started" });
    });

    it("房主改电脑的开关和强度：只有房主、只能在开局前、只能改电脑；开局时开了开关的电脑写进开局设置和存档", async () => {
        const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
        await alice.request("addBot");   // 2 号
        await alice.request("addBot");   // 3 号
        await alice.request("addBot");   // 4 号
        const botAt = (seat: number) => [...room.state.players.values()].find((p) => p.bot && p.seat === seat)!;
        expect([botAt(2).freeResources, botAt(2).freeTracks, botAt(2).strength]).toEqual([false, false, "mid"]);

        await expect(bob.request("setBot", { seat: 2, freeResources: true })).rejects.toMatchObject({ reason: "not-host" });
        await expect(alice.request("setBot", { seat: 1, freeResources: true })).rejects.toMatchObject({ reason: "not-a-bot" }); // 1 号是 Bob
        await expect(alice.request("setBot", { seat: 2, strength: "max" } as never)).rejects.toThrow();

        await alice.request("setBot", { seat: 2, freeResources: true, strength: "high" });
        await alice.request("setBot", { seat: 2, freeTracks: true });          // 没写的那几项不动
        expect([botAt(2).freeResources, botAt(2).freeTracks, botAt(2).strength]).toEqual([true, true, "high"]);
        await alice.request("setBot", { seat: 3, freeTracks: true, strength: "low" });
        await alice.request("setBot", { seat: 4, freeResources: true });
        await alice.request("setBot", { seat: 4, freeResources: false });      // 开了又关掉

        await alice.request("start", { setupMode: "sets" });
        const expected = [
            { seat: 2, freeResources: true, strength: "high", freeTracks: true },
            { seat: 3, freeTracks: true },          // 没开无视资源：强度不写
        ];
        const state = (await alice.request("sync")).state!;
        expect(state.options.bots).toEqual(expected);
        expect(store.load(room.roomId)!.options.bots).toEqual(expected);
        await expect(alice.request("setBot", { seat: 2, freeTracks: false })).rejects.toMatchObject({ reason: "already-started" });
    });

    it("电脑一个开关都没开：开局设置里没有 bots；移走前面的电脑以后，开关跟着电脑走（按开局时排好的座位号写）", async () => {
        const plain = await roomWith("Alice", "Bob");
        await plain.clients[0].request("addBot");
        await plain.clients[0].request("start", { setupMode: "sets" });
        expect("bots" in (await plain.clients[0].request("sync")).state!.options).toBe(false);

        const { clients: [carol] } = await roomWith("Carol");
        await carol.request("addBot");   // 1 号
        await carol.request("addBot");   // 2 号
        await carol.request("setBot", { seat: 2, freeResources: true });
        await carol.request("removeBot", { seat: 1 });     // 2 号的电脑开局时排成 1 号
        await carol.request("start", { setupMode: "sets" });
        expect((await carol.request("sync")).state!.options.bots).toEqual([{ seat: 1, freeResources: true, strength: "mid" }]);
    });

    it("开了开关的电脑：能打下去；离开以后凭存档建回来，开关还在", async () => {
        const { room, alice } = await botRoom();
        const botSeat = botSeatOf(room);
        await alice.request("setBot", { seat: botSeat, freeResources: true, freeTracks: true, strength: "low" });
        await alice.request("start", { setupMode: "sets" });
        const code = room.roomId;
        const random = randomFrom(47);
        let state = await untilHuman(() => alice.request("sync"), botSeat);
        // 打到第 2 轮：第 1 轮里电脑做满这一档的主行动数（低是 4 个）才 pass
        for (let i = 0; i < 300 && state.phase !== "ended" && state.round < 2; i++) {
            await alice.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
            state = await untilHuman(() => alice.request("sync"), botSeat);
        }
        expect(state.players[botSeat].free).toEqual({ resources: true, tracks: true });
        expect(state.round).toBe(2);
        const main = [
            "terraformAndBuild", "upgrade", "powerAction", "bookAction", "developInnovation",
            "sendScholar", "advanceTrack", "specialAction", "placeAnnex", "toolBridge",
            "factionAction", "palaceAction", "shipMoveStart",
        ];
        const botMain = store.load(code)!.moves.filter((m) => m.seat === botSeat && main.includes(m.move.t));
        expect(botMain.length).toBeGreaterThanOrEqual(4);

        await alice.leave();
        await waitUntilGone(code);
        const back = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
        const bot = botOf(colyseus.getRoomById<GameRoom>(code));
        expect([bot.freeResources, bot.freeTracks, bot.strength]).toEqual([true, true, "low"]);
        expect((await back.request("sync")).state).toEqual(state);
    });

    it("1 个人 + 1 个朋友 + 2 个电脑：电脑接连走并自主摆初始工坊；一直打到终局", async () => {
        const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
        await alice.request("addBot");
        await alice.request("addBot");
        await alice.request("start", { setupMode: "draft", botSpeed: "fast" });
        expect(room.state.botSpeed).toBe("fast");
        const botSeats = [...room.state.players.values()].filter((p) => p.bot).map((p) => p.seat);
        const humans = new Map([[room.state.players.get(alice.sessionId)!.seat, alice], [room.state.players.get(bob.sessionId)!.seat, bob]]);
        expect(store.load(room.roomId)!.seats.filter((s) => s.bot)).toHaveLength(2);

        const random = randomFrom(41);
        let state = await untilHuman(() => alice.request("sync"), botSeats);
        for (let i = 0; i < 4000 && state.phase !== "ended"; i++) {
            const seat = actingSeat(state);
            expect(botSeats.includes(seat)).toBe(false);
            await humans.get(seat)!.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
            state = await untilHuman(() => alice.request("sync"), botSeats);
        }
        expect(state.phase).toBe("ended");
        expect(state.finalScores).toHaveLength(4);
        const saved = store.load(room.roomId)!;
        for (const seat of botSeats) {
            expect(saved.moves.filter((m) => m.seat === seat).length).toBeGreaterThan(20);
            expect(saved.moves.some((m) => m.seat === seat && m.move.t === "decide" && (m.move.choice.kind === "initialWorkshop" || m.move.choice.kind === "placeBuilding"))).toBe(true);
        }
    }, 120000);

    it("房间从存档建回来以后，房主回来还是房主；若电脑未开启自主落位则房主不在时别人也能替电脑放", async () => {
        const prevRandom = GameRoom.aiRandom;
        GameRoom.aiRandom = { ...prevRandom, placesOwnSetup: false };
        try {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("addBot");
            await alice.request("start", { setupMode: "draftAll" });
            const code = room.roomId;
            expect(store.load(code)!.seats.find((s) => s.nickname === "Alice")).toMatchObject({ host: true });
            const botSeat = botSeatOf(room);
            const random = randomFrom(61);
            const humans = new Map([[room.state.players.get(alice.sessionId)!.seat, alice], [room.state.players.get(bob.sessionId)!.seat, bob]]);
            // 轮抽拿完，停在第一次轮到电脑放初始工坊
            let state = await untilHuman(() => alice.request("sync"), botSeat, true);
            while (!(isSetupPlacement(state) && actingSeat(state) === botSeat)) {
                const seat = actingSeat(state);
                await humans.get(seat)!.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
                state = await untilHuman(() => alice.request("sync"), botSeat, true);
            }
            // 房主在线时，只有房主能替电脑放，Bob 不能替放
            await expect(bob.request("move", { move: getLegalMoves(state, botSeat)[0], version: state.version })).rejects.toMatchObject({ reason: "not-your-decision" });

            await alice.leave();
            await bob.leave();
            await waitUntilGone(code);

            // Bob 先回来：房主 Alice 还没回来（不在线），Bob 可以替电脑放
            const bob2 = await colyseus.sdk.create("game", { ...join("Bob"), resume: code });
            const resumed = colyseus.getRoomById<GameRoom>(code);
            expect(resumed.state.hostSessionId).not.toBe(bob2.sessionId);
            await bob2.request("move", { move: getLegalMoves(state, botSeat)[0], version: state.version });
            expect(store.load(code)!.moves.at(-1)!.seat).toBe(botSeat);

            // Alice 回来：还是房主
            const alice2 = await colyseus.connectTo(resumed, join("Alice"));
            expect(resumed.state.hostSessionId).toBe(alice2.sessionId);
        } finally {
            GameRoom.aiRandom = prevRandom;
        }
    });

    it("以前的存档没记房主：第一个回来的人当房主", async () => {
        const { room, clients: [alice] } = await roomWith("Alice");
        await alice.request("addBot");
        await alice.request("start", { setupMode: "sets" });
        const code = room.roomId;
        const saved = store.load(code)!;
        expect(saved.seats.some((s) => s.host)).toBe(true);
        await alice.leave();
        await waitUntilGone(code);
        // 把存档里的房主标记去掉，当作以前的存档
        const db = (store as unknown as { db: { prepare(sql: string): { run(...args: unknown[]): unknown } } }).db;
        db.prepare("UPDATE games SET seats = ? WHERE code = ?").run(JSON.stringify(saved.seats.map(({ host: _host, ...s }) => s)), code);
        const back = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
        expect(colyseus.getRoomById<GameRoom>(code).state.hostSessionId).toBe(back.sessionId);
    });

    it("2 个电脑的房间：离开以后凭存档建回来，两个电脑都还在", async () => {
        const { room, clients: [alice] } = await roomWith("Alice");
        await alice.request("addBot");
        await alice.request("addBot");
        await alice.request("start", { setupMode: "sets" });
        const code = room.roomId;
        const names = [...room.state.players.values()].filter((p) => p.bot).map((p) => [p.nickname, p.seat]).sort();
        const botSeats = names.map(([, seat]) => seat as number);
        const random = randomFrom(51);
        let state = await untilHuman(() => alice.request("sync"), botSeats);
        while (state.phase !== "actions") {
            await alice.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
            state = await untilHuman(() => alice.request("sync"), botSeats);
        }
        await alice.leave();
        await waitUntilGone(code);

        const back = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
        const resumed = colyseus.getRoomById<GameRoom>(code);
        expect([...resumed.state.players.values()].filter((p) => p.bot).map((p) => [p.nickname, p.seat]).sort()).toEqual(names);
        expect((await back.request("sync")).state).toEqual(state);
    });

    // ---------- AI 电脑（M9-3） ----------

    it("AI 电脑：加的时候选 AI；随机电脑和 AI 电脑能来回换；AI 电脑不能开开关；开局时存档里记着是 AI", async () => {
        const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
        await alice.request("addBot", { ai: true });   // 2 号
        await alice.request("addBot");                 // 3 号：不写就是随机电脑
        const botAt = (seat: number) => [...room.state.players.values()].find((p) => p.bot && p.seat === seat)!;
        expect([botAt(2).ai, botAt(3).ai]).toEqual([true, false]);
        await expect(bob.request("setBot", { seat: 2, ai: false })).rejects.toMatchObject({ reason: "not-host" });

        // AI 电脑不能开开关；同一条消息里换成 AI 又开开关也不行
        await expect(alice.request("setBot", { seat: 2, freeResources: true })).rejects.toMatchObject({ reason: "ai-no-switches" });
        await expect(alice.request("setBot", { seat: 3, ai: true, freeTracks: true })).rejects.toMatchObject({ reason: "ai-no-switches" });
        expect([botAt(2).freeResources, botAt(3).ai, botAt(3).freeTracks]).toEqual([false, false, false]);

        // 名字：AI 电脑叫"AI N"，随机电脑叫"电脑 N"，各自从 1 数
        expect([botAt(2).nickname, botAt(3).nickname]).toEqual(["AI 1", "电脑 1"]);

        // 随机电脑开了开关、选了强度，再换成 AI：开关关掉，强度回到中；名字跟着换成"AI N"
        await alice.request("setBot", { seat: 3, freeResources: true, freeTracks: true, strength: "high" });
        await alice.request("setBot", { seat: 3, ai: true });
        expect([botAt(3).ai, botAt(3).freeResources, botAt(3).freeTracks, botAt(3).strength]).toEqual([true, false, false, "mid"]);
        expect(botAt(3).nickname).toBe("AI 2");
        // 只改开关、不换种类：名字不变
        await alice.request("setBot", { seat: 3, ai: true });
        expect(botAt(3).nickname).toBe("AI 2");
        // 换回随机电脑，开关能开了；名字换回"电脑 1"
        await alice.request("setBot", { seat: 3, ai: false, freeTracks: true });
        expect([botAt(3).ai, botAt(3).freeTracks, botAt(3).nickname]).toEqual([false, true, "电脑 1"]);

        await alice.request("start", { setupMode: "sets" });
        const seats = store.load(room.roomId)!.seats.filter((s) => s.bot);
        expect(seats).toContainEqual({ seat: 2, nickname: "AI 1", seatToken: "", bot: true, ai: true });
        expect(seats).toContainEqual({ seat: 3, nickname: "电脑 1", seatToken: "", bot: true });
        // AI 电脑不写进开局设置的 bots（规则和随机电脑一样，只是挑法不同）
        expect((await alice.request("sync")).state!.options.bots).toEqual([{ seat: 3, freeTracks: true }]);
        await expect(alice.request("setBot", { seat: 2, ai: false })).rejects.toMatchObject({ reason: "already-started" });
    });

    it("AI 电脑自己走并通过 PlacementNet 自主摆初始工坊；离开以后凭存档建回来还是 AI，接着打到终局", async () => {
        const room = await colyseus.createRoom("game", {});
        const alice = await colyseus.connectTo(room, join("Alice"));
        await alice.request("addBot", { ai: true });
        await alice.request("start", { setupMode: "sets" });
        const code = room.roomId;
        const botSeat = botSeatOf(room);
        const random = randomFrom(83);
        let state = await untilHuman(() => alice.request("sync"), botSeat);
        // 打到第 2 轮
        for (let i = 0; i < 1000 && state.phase !== "ended" && state.round < 2; i++) {
            await alice.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
            state = await untilHuman(() => alice.request("sync"), botSeat);
        }
        expect(state.round).toBe(2);
        await alice.leave();
        await waitUntilGone(code);

        const back = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
        const resumed = colyseus.getRoomById<GameRoom>(code);
        expect([botOf(resumed).ai, botOf(resumed).seat]).toEqual([true, botSeat]);
        for (let i = 0; i < 3000 && state.phase !== "ended"; i++) {
            await back.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
            state = await untilHuman(() => back.request("sync"), botSeat);
        }
        expect(state.phase).toBe("ended");
        const saved = store.load(code)!;
        expect(saved.moves.filter((m) => m.seat === botSeat).length).toBeGreaterThan(20);
        // AI 走的每一步都存了档：重放出来和现在一样（重放不会再让 AI 想一遍）
        expect(replay(saved).state.finalScores).toEqual(state.finalScores);
    }, 120000);

    it("AI 电脑开局按 BP 数据选组合（M9-4）：选的是没被别人拿走的组合里胜率最高的", async () => {
        // 假的 BP 数据：只有派系的胜率不一样（按 FACTION_IDS 的顺序越来越高），颜色、回合奖励板块都一样
        const base = ALL_FACTION_IDS.slice(0, 12);
        const names = Object.entries(BP_FACTION);
        const winOf = (id: string) => 0.1 + 0.05 * base.indexOf(id as OfficialFactionId);
        const data: BpData = {
            source: "测试", generated: "", games: 1000,
            cats: {
                palace: [],
                race: names.map(([key, id]) => ({ key, count: 1000, win: winOf(id) })),
                bon: Object.keys(BP_BONUS_TILE).map((key) => ({ key, count: 1000, win: 0.25 })),
                color: Object.keys(BP_PLANNING).map((key) => ({ key, count: 1000, win: 0.25 })),
            },
            colorWithout: {},
        };
        const before = GameRoom.ai;
        GameRoom.ai = serverAi(buildBpTable(data).table);
        try {
            const room = await colyseus.createRoom("game", {});
            const alice = await colyseus.connectTo(room, join("Alice"));
            await alice.request("addBot", { ai: true });
            await alice.request("start", { setupMode: "sets" });
            const botSeat = botSeatOf(room);
            const random = randomFrom(97);
            let state = await untilHuman(() => alice.request("sync"), botSeat);
            while (state.board.setupSets.filter((s) => s.takenBy !== null).length < 2) {
                await alice.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
                state = await untilHuman(() => alice.request("sync"), botSeat);
            }
            const mine = state.board.setupSets.find((s) => s.takenBy === botSeat)!;
            const others = state.board.setupSets.filter((s) => s.takenBy !== 1 - botSeat);
            expect(winOf(mine.faction)).toBe(Math.max(...others.map((s) => winOf(s.faction))));
        } finally {
            GameRoom.ai = before;
        }
    });

    it("AI+（M9-7）：加的时候选 AI+，叫\"AI+ N\"；三种来回换，名字跟着换；存档记着；AI+ 用 GameRoom.aiPlus 走，AI 用 GameRoom.ai 走", async () => {
        // 换成数着次数的：看两种 AI 各自用的是哪一个
        const [ai, aiPlus] = [GameRoom.ai, GameRoom.aiPlus];
        const used = { ai: 0, plus: 0 };
        GameRoom.ai = { ...ai, pick: (...args) => { used.ai++; return ai.pick(...args); } };
        GameRoom.aiPlus = { ...aiPlus, pick: (...args) => { used.plus++; return aiPlus.pick(...args); } };
        try {
            const room = await colyseus.createRoom("game", {});
            const alice = await colyseus.connectTo(room, join("Alice"));
            await alice.request("addBot", { ai: true, plus: true }); // 1 号
            await alice.request("addBot", { ai: true });             // 2 号
            const botAt = (seat: number) => [...room.state.players.values()].find((p) => p.bot && p.seat === seat)!;
            expect([botAt(1).nickname, botAt(1).ai, botAt(1).plus]).toEqual(["AI+ 1", true, true]);
            expect([botAt(2).nickname, botAt(2).ai, botAt(2).plus]).toEqual(["AI 1", true, false]);

            // AI → AI+ → 随机 → AI（写了 ai 没写 plus 是普通 AI）
            await alice.request("setBot", { seat: 2, ai: true, plus: true });
            expect([botAt(2).nickname, botAt(2).plus]).toEqual(["AI+ 2", true]);
            await alice.request("setBot", { seat: 2, ai: false });
            expect([botAt(2).nickname, botAt(2).ai, botAt(2).plus]).toEqual(["电脑 1", false, false]);
            await alice.request("setBot", { seat: 2, plus: true }); // 只写 plus：随机电脑直接变 AI+
            expect([botAt(2).nickname, botAt(2).ai, botAt(2).plus]).toEqual(["AI+ 2", true, true]);
            await alice.request("setBot", { seat: 2, ai: true });
            expect([botAt(2).nickname, botAt(2).ai, botAt(2).plus]).toEqual(["AI 1", true, false]);
            // AI+ 也不能开开关
            await expect(alice.request("setBot", { seat: 1, freeTracks: true })).rejects.toMatchObject({ reason: "ai-no-switches" });

            await alice.request("start", { setupMode: "sets" });
            const seats = store.load(room.roomId)!.seats.filter((x) => x.bot);
            expect(seats).toContainEqual({ seat: 1, nickname: "AI+ 1", seatToken: "", bot: true, ai: true, plus: true });
            expect(seats).toContainEqual({ seat: 2, nickname: "AI 1", seatToken: "", bot: true, ai: true });

            // 打到第 2 轮：两个电脑都走过
            const random = randomFrom(101);
            let state = await untilHuman(() => alice.request("sync"), [1, 2]);
            for (let i = 0; i < 1000 && state.phase !== "ended" && state.round < 2; i++) {
                await alice.request("move", { move: pick(state, getLegalMoves(state, actingSeat(state)), random), version: state.version });
                state = await untilHuman(() => alice.request("sync"), [1, 2]);
            }
            expect(used.plus).toBeGreaterThan(5);
            expect(used.ai).toBeGreaterThan(5);
        } finally {
            GameRoom.ai = ai;
            GameRoom.aiPlus = aiPlus;
        }
    }, 120000);

    // ---------- 账户（M8-1、M8-3） ----------
    describe("旁观（M8-4）", () => {
        /** 等到 check() 成立（服务器处理连接关上要一小会儿） */
        const until = async (check: () => boolean) => {
            for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10));
            expect(check()).toBe(true);
        };
        const leftWith = (client: { onLeave: (cb: (code: number) => void) => void }) => new Promise<number>((resolve) => client.onLeave((code) => resolve(code)));
        /** 管理员账户的进房间参数 */
        const adminJoin = () => {
            const options = join("管理员看看");
            accounts.setAdmin(accounts.sessionAccount(options.session)!.id, true);
            return { session: options.session };
        };
        const viewer = (name: string, admin = false) => ({ id: accounts.sessionAccount(sessionOf(name))!.id, admin });

        it("旁观的人不占座位、不算开局人数、看得到局面、发不了指令", async () => {
            const { room, clients: [alice] } = await roomWith("Alice");
            // 点"旁观"进来：有空座位也不坐
            const carol = await colyseus.connectTo(room, { ...join("Carol"), spectate: true });
            expect(room.state.players.size).toBe(1);
            expect([...room.state.spectators.values()].map((s) => s.nickname)).toEqual(["Carol"]);
            await expect(alice.request("start", { setupMode: "sets" })).rejects.toMatchObject({ reason: "need-2-players" });
            await expect(carol.request("start", { setupMode: "sets" })).rejects.toMatchObject({ reason: "not-host" });
            await expect(carol.request("addBot")).rejects.toMatchObject({ reason: "not-host" });
            await expect(carol.request("setSpectate", { allow: false })).rejects.toMatchObject({ reason: "not-host" });

            const bob = await colyseus.connectTo(room, join("Bob"));
            const snapshot = carol.waitForMessage("snapshot");
            await alice.request("start", { setupMode: "sets" });
            expect(((await snapshot) as Snapshot).state.options.playerCount).toBe(2);   // 旁观的人不算人数
            expect(store.load(room.roomId)!.seats.map((s) => s.nickname).sort()).toEqual(["Alice", "Bob"]);
            expect(store.allowSpectate(room.roomId)).toBe(true);

            // 开局以后新来的人：坐不了，进去旁观
            const dave = await colyseus.connectTo(room, join("Dave"));
            expect(room.state.players.size).toBe(2);
            expect(room.state.spectators.size).toBe(2);
            const reply: SyncReply = await dave.request("sync");
            expect(reply.state!.version).toBe(0);

            // 发不了指令：他不在座位上
            const state = reply.state!;
            const move = getLegalMoves(state, actingSeat(state))[0];
            await expect(dave.request("move", { move, version: 0 })).rejects.toMatchObject({ reason: "not-seated" });
            await expect(dave.request("undo", { version: 0 })).rejects.toMatchObject({ reason: "not-seated" });
            expect(room.state.version).toBe(0);

            // 玩家走一步，旁观的人也收到
            const next = dave.waitForMessage("snapshot");
            const acting = [alice, bob].find((c) => room.state.players.get(c.sessionId)!.seat === actingSeat(state))!;
            await acting.request("move", { move, version: 0 });
            expect(((await next) as Snapshot).state.version).toBe(1);

            // 走了就从名单里去掉；断线也一样（不留名额）
            await carol.leave();
            await until(() => room.state.spectators.size === 1);
            dave.connection.close();
            await until(() => room.state.spectators.size === 0);
            expect(room.state.players.size).toBe(2);
        });

        it("同一个账户再开一个窗口来看：旧的被请出去，只占一个名额", async () => {
            const { room, clients: [alice] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets" });
            const first = await colyseus.connectTo(room, join("Carol"));
            const left = leftWith(first);
            const second = await colyseus.connectTo(room, join("Carol"));
            expect(await left).toBe(SEAT_TAKEN);
            expect([...room.state.spectators.keys()]).toEqual([second.sessionId]);
        });

        it("座位上的人点了旁观：照样回到自己的座位", async () => {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets" });
            const seat = room.state.players.get(bob.sessionId)!.seat;
            await bob.leave();
            const back = await colyseus.connectTo(room, { ...join("Bob"), spectate: true });
            expect(room.state.players.get(back.sessionId)!.seat).toBe(seat);
            expect(room.state.spectators.size).toBe(0);
        });

        it("开局设置里关了旁观：别人进不来，管理员照样能看；存档记着，房间建回来以后还是关的", async () => {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            const code = room.roomId;
            await alice.request("start", { setupMode: "sets", allowSpectate: false });
            expect(room.state.allowSpectate).toBe(false);
            expect(store.allowSpectate(code)).toBe(false);
            await expect(colyseus.connectTo(room, join("Carol"))).rejects.toThrow("no-spectate");
            await expect(colyseus.connectTo(room, { ...join("Carol"), spectate: true })).rejects.toThrow("no-spectate");
            const admin = await colyseus.connectTo(room, adminJoin());
            expect([...room.state.spectators.values()].map((s) => s.nickname)).toEqual(["管理员看看"]);
            // 管理员也只能看
            await expect(admin.request("undo", { version: 0 })).rejects.toMatchObject({ reason: "not-seated" });

            // 首页的列表：所有玩家都能看到这一局（标记 allowSpectate: false），只是普通玩家进不来旁观
            expect(lobbyGames(viewer("Carol")).find((g) => g.code === code)).toMatchObject({ allowSpectate: false, mine: false, spectators: 1 });
            expect(lobbyGames(viewer("管理员看看", true)).find((g) => g.code === code)).toMatchObject({ allowSpectate: false, mine: false, spectators: 1 });
            expect(lobbyGames(viewer("Alice")).find((g) => g.code === code)).toMatchObject({ allowSpectate: false, mine: true });

            await admin.leave();
            await alice.leave();
            await bob.leave();
            await waitUntilGone(code);
            const back = await colyseus.sdk.create("game", { ...join("Alice"), resume: code });
            const resumed = colyseus.getRoomById<GameRoom>(code);
            expect(resumed.state.allowSpectate).toBe(false);
            await expect(colyseus.connectTo(resumed, join("Carol"))).rejects.toThrow("no-spectate");
            await back.leave();
        });

        it("房主开局以后改：关掉时正在看的人被请出去（管理员留着），再打开又能进；不是房主不能改", async () => {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            const code = room.roomId;
            await alice.request("start", { setupMode: "sets" });
            const carol = await colyseus.connectTo(room, join("Carol"));
            const admin = await colyseus.connectTo(room, adminJoin());
            expect(room.state.spectators.size).toBe(2);
            await expect(bob.request("setSpectate", { allow: false })).rejects.toMatchObject({ reason: "not-host" });

            const left = leftWith(carol);
            await alice.request("setSpectate", { allow: false });
            expect(await left).toBe(SPECTATE_OFF);
            expect([...room.state.spectators.keys()]).toEqual([admin.sessionId]);
            expect(store.allowSpectate(code)).toBe(false);
            await expect(colyseus.connectTo(room, join("Carol"))).rejects.toThrow("no-spectate");

            await alice.request("setSpectate", { allow: true });
            expect(store.allowSpectate(code)).toBe(true);
            await colyseus.connectTo(room, join("Carol"));
            expect(room.state.spectators.size).toBe(2);
        });

        it("等人的时候就关了旁观：开局时照房间里现在的存", async () => {
            const { room, clients: [alice] } = await roomWith("Alice", "Bob");
            const carol = await colyseus.connectTo(room, { ...join("Carol"), spectate: true });
            const left = leftWith(carol);
            await alice.request("setSpectate", { allow: false });
            expect(await left).toBe(SPECTATE_OFF);
            expect(room.state.spectators.size).toBe(0);
            await alice.request("start", { setupMode: "sets" });   // 开局消息里没写 allowSpectate
            expect(store.allowSpectate(room.roomId)).toBe(false);
        });

        it(`最多 ${MAX_SPECTATORS} 个人旁观；管理员不占这个数`, async () => {
            const { room, clients: [alice] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets" });
            for (let i = 0; i < MAX_SPECTATORS; i++) await colyseus.connectTo(room, join(`看客${i}`));
            expect(room.state.spectators.size).toBe(MAX_SPECTATORS);
            await expect(colyseus.connectTo(room, join("来晚了"))).rejects.toThrow("spectators-full");
            await colyseus.connectTo(room, adminJoin());
            expect(room.state.spectators.size).toBe(MAX_SPECTATORS + 1);
            // 座位上的人还回得来（房间没有因为人多锁上）
            await alice.leave();
            const back = await colyseus.connectTo(room, join("Alice"));
            expect(room.state.players.get(back.sessionId)!.connected).toBe(true);
        });

        it("座位上的人都走了：旁观的人被请出去，房间关掉（不会因为有人开着旁观的页面一直开着）", async () => {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            const code = room.roomId;
            await alice.request("start", { setupMode: "sets" });
            const carol = await colyseus.connectTo(room, join("Carol"));
            const left = leftWith(carol);
            await alice.leave();
            await until(() => [...room.state.players.values()].filter((p) => p.connected).length === 1);
            expect(room.state.spectators.size).toBe(1);   // Bob 还在：照常看
            expect(lobbyGames(viewer("Carol")).map((g) => g.code)).toContain(code);
            await bob.leave();
            expect(await left).toBe(ROOM_EMPTY);
            await waitUntilGone(code);

            // 等人的房间也一样：坐着的人都走了，旁观的人不会把房间撑着
            const waiting = await roomWith("Alice");
            const dave = await colyseus.connectTo(waiting.room, { ...join("Dave"), spectate: true });
            const daveLeft = leftWith(dave);
            await waiting.clients[0].leave();
            expect(await daveLeft).toBe(ROOM_EMPTY);
            await waitUntilGone(waiting.room.roomId);
        });

        it("没人在打的局（房间没开着）：没座位的人不能把房间建回来，管理员也不能；座位上的人能", async () => {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            const code = room.roomId;
            await alice.request("start", { setupMode: "sets" });
            await alice.leave();
            await bob.leave();
            await waitUntilGone(code);
            await expect(colyseus.sdk.create("game", { ...join("Carol"), resume: code })).rejects.toThrow("not-live");
            await expect(colyseus.sdk.create("game", { ...adminJoin(), resume: code })).rejects.toThrow("not-live");
            await expect(colyseus.sdk.create("game", { resume: code })).rejects.toThrow("not-live");
            expect(colyseus.getRoomById(code)).toBeUndefined();
            const back = await colyseus.sdk.create("game", { ...join("Bob"), resume: code });
            expect(colyseus.getRoomById<GameRoom>(code).state.players.get(back.sessionId)!.nickname).toBe("Bob");
        });

        it("首页的列表：只列开了局、没打完、没弃局的；带着谁在打、派系、第几轮、几个人在看；最近有人走的在前", async () => {
            const waiting = await roomWith("等人甲");
            const first = await roomWith("Alice", "Bob");
            const second = await roomWith("Carol", "Dave");
            await first.clients[0].request("start", { setupMode: "sets" });
            // 排序看的是毫秒：两局在同一毫秒里开局就分不出先后（快的机器上会碰到），隔开一点
            await new Promise((r) => setTimeout(r, 5));
            await second.clients[0].request("start", { setupMode: "sets" });
            await colyseus.connectTo(first.room, join("Erin"));

            const codes = () => lobbyGames(viewer("Erin")).map((g) => g.code);
            expect(codes()).not.toContain(waiting.room.roomId);
            expect(codes().filter((c) => c === first.room.roomId || c === second.room.roomId)).toEqual([second.room.roomId, first.room.roomId]);

            // first 走一步：排到前面
            const state = (await first.clients[0].request("sync")).state!;
            const acting = first.clients.find((c) => first.room.state.players.get(c.sessionId)!.seat === actingSeat(state))!;
            await new Promise((r) => setTimeout(r, 5));
            await acting.request("move", { move: getLegalMoves(state, actingSeat(state))[0], version: 0 });
            expect(codes().filter((c) => c === first.room.roomId || c === second.room.roomId)).toEqual([first.room.roomId, second.room.roomId]);

            const row = lobbyGames(viewer("Erin")).find((g) => g.code === first.room.roomId)!;
            expect(row).toMatchObject({ round: 0, steps: 1, spectators: 1, allowSpectate: true, mine: false });
            expect(row.options).toMatchObject({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" }, enhanced: true });
            expect(row.contractVersion).toBeGreaterThan(0);
            expect(row.players.map((p) => [p.seat, p.nickname, p.bot, p.connected])).toEqual([[0, "Alice", false, true], [1, "Bob", false, true]]);
            expect(row.active).toBe(first.room.state.activeSeat);
            expect(lobbyGames(viewer("Bob")).find((g) => g.code === first.room.roomId)!.mine).toBe(true);

            // 弃局了的不列
            store.abandon(second.room.roomId);
            expect(codes()).not.toContain(second.room.roomId);
        });

        it("等待中的对局：默认不开放房间，同步人数与开局开关给首页展示；开放后路人可见，关闭后仅房内与管理员可见；人数上限限制加入与加电脑", async () => {
            const { room, clients } = await roomWith("HostA", "GuestB");
            const code = room.roomId;

            // 默认不开放房间：路人在 lobbyWaitingRooms 看不到，房内人和管理员看得到
            expect(room.state.openRoom).toBe(false);
            expect(lobbyWaitingRooms(viewer("VisitorC")).some((w) => w.code === code)).toBe(false);
            const mineBefore = lobbyWaitingRooms(viewer("HostA")).find((w) => w.code === code);
            expect(mineBefore).toMatchObject({ code, openRoom: false, mine: true });
            expect(mineBefore!.players.map((p) => p.nickname)).toEqual(["HostA", "GuestB"]);

            // 非房主不能改等待设置
            await expect(clients[1].request("setWaitingSetup", { maxPlayers: 3 })).rejects.toMatchObject({ reason: "not-host" });

            // 房主设置目标人数 2、开启船扩与 DIY@pyc、全摆轮抽逆序
            await clients[0].request("setWaitingSetup", {
                openRoom: true,
                maxPlayers: 2,
                mapId: "aoi-small",
                setupMode: "draftAll",
                reverse: true,
                ships: true,
                secondFinalScore: true,
                diyPyc: true,
                communityCount: 3,
            });
            const synced = lobbyWaitingRooms(viewer("VisitorC")).find((w) => w.code === code)!;
            expect(synced.maxPlayers).toBe(2);
            expect(synced.setup).toMatchObject({
                maxPlayers: 2,
                mapId: "aoi-small",
                setupMode: "draftAll",
                reverse: true,
                ships: true,
                secondFinalScore: true,
                expansion: true,
                diyPyc: true,
                communityCount: 3,
            });
            expect(JSON.parse(room.state.setupSummary)).toEqual(synced.setup);

            // 目标人数 2 已坐满 2 人：加电脑被拒，新来的 VisitorC 不占座位（落入旁观）
            await expect(clients[0].request("addBot", { ai: true })).rejects.toMatchObject({ reason: "room-full" });
            const c = await colyseus.connectTo(room, join("VisitorC"));
            expect(room.state.players.size).toBe(2);
            expect(room.state.spectators.has(c.sessionId)).toBe(true);
            await c.leave();

            // 房主关闭开放房间：路人看不到，房内人和管理员看得到
            await clients[0].request("setWaitingSetup", { openRoom: false });
            expect(lobbyWaitingRooms(viewer("VisitorD")).some((w) => w.code === code)).toBe(false);
            expect(lobbyWaitingRooms(viewer("HostA")).find((w) => w.code === code)).toMatchObject({ openRoom: false, mine: true });
            expect(lobbyWaitingRooms(viewer("管理员", true)).find((w) => w.code === code)).toMatchObject({ openRoom: false, mine: false });

            // 开局后从等待列表移出，进入正在进行的对局
            await clients[0].request("start", { setupMode: "sets" });
            expect(lobbyWaitingRooms(viewer("HostA")).some((w) => w.code === code)).toBe(false);
            expect(lobbyGames(viewer("HostA")).some((g) => g.code === code)).toBe(true);
        });

        it("开放房间离开后保留并支持满员自动开局；房主最多同时创建 2 间、加入房间不限；支持主动关闭与 1 周超时自动弃局", async () => {
            const hostViewer = viewer("LimitHost");
            const joinerViewer = viewer("JoinerX");

            // 1. 房主建第 1 间房（3 人船扩），选择开放房间离开：房间销毁后仍持久化在等待列表和我的对局中
            const r1 = await colyseus.createRoom("game", { session: sessionOf("LimitHost") });
            const h1 = await colyseus.connectTo(r1, join("LimitHost"));
            const code1 = r1.roomId;
            await h1.request("setWaitingSetup", {
                openRoom: true,
                maxPlayers: 3,
                mapId: "aoi-base",
                setupMode: "draft",
                ships: true,
                secondFinalScore: true,
            });
            expect(await h1.request("leaveOpen")).toEqual({ ok: true, started: false });
            await h1.leave();
            await waitUntilGone(code1);

            const listed1 = lobbyWaitingRooms(joinerViewer).find((w) => w.code === code1)!;
            expect(listed1).toBeDefined();
            expect(listed1).toMatchObject({ code: code1, maxPlayers: 3, openRoom: true, mine: false, isHost: false });
            expect(Date.parse(listed1.expiresAt) - Date.parse(listed1.createdAt)).toBe(WAITING_TIMEOUT_MS);
            expect(myWaitingRooms(hostViewer.id).find((w) => w.code === code1)).toMatchObject({
                code: code1, status: "waiting", isHost: true, canAbandon: true,
            });

            // 2. 房主建第 2 间房并开放离开：允许
            const r2 = await colyseus.createRoom("game", { session: sessionOf("LimitHost") });
            const h2 = await colyseus.connectTo(r2, join("LimitHost"));
            const code2 = r2.roomId;
            await h2.request("setWaitingSetup", { openRoom: true, maxPlayers: 4 });
            await h2.request("leaveOpen");
            await h2.leave();
            await waitUntilGone(code2);

            // 3. 房主尝试建第 3 间房：被 host-room-limit 拒绝
            await expect(colyseus.createRoom("game", { session: sessionOf("LimitHost") })).rejects.toThrow("host-room-limit");

            // 4. 其他用户（以及另一个房主）可以无限加入多个开放房间（这里让 UnlimitedJoiner 连续加入 3 个不同房间并保留座位）
            const rOther = await colyseus.createRoom("game", { session: sessionOf("OtherHost") });
            const hOther = await colyseus.connectTo(rOther, join("OtherHost"));
            const code3 = rOther.roomId;
            await hOther.request("setWaitingSetup", { openRoom: true, maxPlayers: 4 });
            await hOther.request("leaveOpen");
            await hOther.leave();
            await waitUntilGone(code3);

            for (const c of [code1, code2, code3]) {
                const cli = await colyseus.sdk.create("game", { ...join("JoinerX"), resume: c });
                await cli.request("leaveOpen");
                await cli.leave();
                await waitUntilGone(c);
            }
            const joinedCodes = myWaitingRooms(joinerViewer.id).filter((w) => w.status === "waiting").map((w) => w.code);
            expect(joinedCodes).toEqual(expect.arrayContaining([code1, code2, code3]));

            // 5. 第 3 位玩家加入 code1（达到 maxPlayers=3）：即使房主离线也自动开局，并套用房主保存的船扩设置
            const third = await colyseus.sdk.create("game", { ...join("ThirdPlayer"), resume: code1 });
            const live1 = colyseus.getRoomById<GameRoom>(code1);
            expect(live1.state.phase).toBe("playing");
            const synced = await third.request("sync");
            expect(synced.state!.options).toMatchObject({ playerCount: 3, ships: true, expansion: true, secondFinalScore: true });
            expect(lobbyWaitingRooms(joinerViewer).some((w) => w.code === code1)).toBe(false);
            await third.leave();

            // 6. code1 开局后释放了一个房主名额，LimitHost 可以再建新房并测试主动关闭（closeRoom → manual）
            const r4 = await colyseus.createRoom("game", { session: sessionOf("LimitHost") });
            const h4 = await colyseus.connectTo(r4, join("LimitHost"));
            const code4 = r4.roomId;
            const closedCode = new Promise<number>((resolve) => h4.onLeave((code) => resolve(code)));
            await h4.request("closeRoom");
            expect(await closedCode).toBe(ROOM_CLOSED);
            expect(myWaitingRooms(hostViewer.id).find((w) => w.code === code4)).toMatchObject({
                code: code4, status: "abandoned", abandonReason: "manual", canAbandon: false,
            });

            // 7. 模拟超过 1 周未凑满：sweepExpiredWaitingRooms 自动把 code2 和 code3 标为 timeout 弃局
            const expired = sweepExpiredWaitingRooms(Date.now() + WAITING_TIMEOUT_MS + 1000);
            expect(expired).toEqual(expect.arrayContaining([code2, code3]));
            expect(myWaitingRooms(hostViewer.id).find((w) => w.code === code2)).toMatchObject({
                code: code2, status: "abandoned", abandonReason: "timeout", canAbandon: false,
            });
            expect(lobbyWaitingRooms(joinerViewer).some((w) => w.code === code2)).toBe(false);

            // 8. 主动通过 API 工具 abandonWaitingRoom 弃局权限校验（非房主 403，房主成功）
            const r5 = await colyseus.createRoom("game", { session: sessionOf("LimitHost") });
            const h5 = await colyseus.connectTo(r5, join("LimitHost"));
            const code5 = r5.roomId;
            expect(abandonWaitingRoom(code5, { id: joinerViewer.id, admin: false })).toMatchObject({ status: 403 });
            const kicked = new Promise<number>((resolve) => h5.onLeave((code) => resolve(code)));
            expect(abandonWaitingRoom(code5, { id: hostViewer.id, admin: false })).toEqual({ ok: true });
            expect(await kicked).toBe(ROOM_CLOSED);
            expect(myWaitingRooms(hostViewer.id).find((w) => w.code === code5)).toMatchObject({
                code: code5, status: "abandoned", abandonReason: "manual",
            });

            // 9. 对局进行中关闭房间：多人局仅房主可关，关闭后标为主动弃局并断开所有人
            const { room: liveRoom, clients: [pHost, pGuest] } = await roomWith("GameHost", "GameGuest");
            await pHost.request("start", { setupMode: "sets" });
            const liveCode = liveRoom.roomId;
            await expect(pGuest.request("closeRoom")).rejects.toMatchObject({ reason: "not-host" });
            const guestClosed = new Promise<number>((resolve) => pGuest.onLeave((code) => resolve(code)));
            await pHost.request("closeRoom");
            expect(await guestClosed).toBe(ROOM_CLOSED);
            expect(store.abandonedAt(liveCode)).not.toBeNull();
            expect(store.listGames().find((g) => g.code === liveCode)?.abandonReason).toBe("manual");
        });
    });

    describe("进房间时认账户", () => {
        let n = 0;
        /** 在服务器用的那份存档里建一个账户，返回令牌 */
        const newAccount = (nickname: string) => {
            const a = accounts.create(`room${++n}@x.com`, nickname, "h");
            return { account: a, session: accounts.startSession(a.id) };
        };
        const seatToken = (name: string) => `seat-token-of-account-test-${name}`;
        const waitGone = async (code: string) => {
            for (let i = 0; i < 100 && colyseus.getRoomById(code) !== undefined; i++) await new Promise((r) => setTimeout(r, 20));
        };

        it("登录着进房间：桌上用账户的昵称，座位归这个账户（存档、game_players 都记着）；房间建回来以后还在", async () => {
            const { account, session } = newAccount("账户甲");
            const other = newAccount("账户乙");
            const room = await colyseus.createRoom("game", {});
            const a = await colyseus.connectTo(room, { nickname: "随便写的", seatToken: seatToken("甲"), session });
            const b = await colyseus.connectTo(room, { session: other.session });   // 没带座位令牌也行：服务器生成一个
            expect(room.state.players.get(a.sessionId)!.nickname).toBe("账户甲");
            expect(room.state.players.get(b.sessionId)!.nickname).toBe("账户乙");
            await a.request("start", { setupMode: "sets" });
            const code = room.roomId;
            expect(store.load(code)!.seats.find((s) => s.seatToken === seatToken("甲"))).toMatchObject({ nickname: "账户甲", accountId: account.id });
            expect(store.gamePlayers(code).map((p) => [p.nickname, p.accountId, p.how])).toEqual(
                expect.arrayContaining([["账户甲", account.id, "live"], ["账户乙", other.account.id, "live"]]));

            await a.leave(); await b.leave();
            await waitGone(code);
            // 换一台设备（不带座位令牌），登录着建回来：回到原来的座位
            const back = await colyseus.sdk.create("game", { resume: code, session });
            const resumed = colyseus.getRoomById<GameRoom>(code);
            expect(resumed.state.players.get(back.sessionId)!.nickname).toBe("账户甲");
            expect(resumed.state.players.get(back.sessionId)!.seat).toBe(store.seatOf(code, account.id));
            await back.leave();
        });

        it("同一个账户再开一个设备：回到同一个座位（不会坐两个座位），原来那个被请出去", async () => {
            const { session } = newAccount("账户丙");
            const room = await colyseus.createRoom("game", {});
            const first = await colyseus.connectTo(room, { seatToken: seatToken("丙1"), session });
            const second = await colyseus.connectTo(room, { seatToken: seatToken("丙2"), session });
            expect(room.state.players.size).toBe(1);
            expect(room.state.players.get(second.sessionId)!.nickname).toBe("账户丙");
            expect(room.state.players.has(first.sessionId)).toBe(false);
        });

        it("没登录不能新坐下；登录过期、账户停用要重新登录", async () => {
            const { account, session } = newAccount("Dora");
            const room = await colyseus.createRoom("game", {});
            await colyseus.connectTo(room, join("房主"));   // 先坐一个人，房间才不会因为没人而关掉
            await expect(colyseus.connectTo(room, { nickname: "路人", seatToken: seatToken("路人") })).rejects.toThrow("login-required");
            await expect(colyseus.connectTo(room, { seatToken: seatToken("过期"), session: "乱写的令牌" })).rejects.toThrow("login-expired");
            accounts.setDisabled(account.id, true);
            await expect(colyseus.connectTo(room, { seatToken: seatToken("停用"), session })).rejects.toThrow("login-expired");
        });

        it("以前的浏览器凭座位令牌回到还没归人的座位：没登录照样回得去；登录着回来，座位归给他；别人的座位凭令牌也回不去", async () => {
            const { account, session } = newAccount("老玩家");
            const stranger = newAccount("路人丁");
            const room = await colyseus.createRoom("game", {});
            const host = await colyseus.connectTo(room, join("房主乙"));
            const old = await colyseus.connectTo(room, { session });
            await host.request("start", { setupMode: "sets" });
            const code = room.roomId;
            const seat = room.state.players.get(old.sessionId)!.seat;
            // 假装这是 M8-3 以前坐下的：座位没归人，令牌是浏览器里记着的那个
            const oldToken = store.load(code)!.seats.find((s) => s.seat === seat)!.seatToken;
            store.setSeatAccount(code, seat, null, null);
            await old.leave(); await host.leave();
            await waitGone(code);
            // 没登录，凭令牌回来
            const anon = await colyseus.sdk.create("game", { nickname: "老玩家", seatToken: oldToken, resume: code });
            const resumed = colyseus.getRoomById<GameRoom>(code);
            expect(resumed.state.players.get(anon.sessionId)!.seat).toBe(seat);
            // 登录着凭令牌回来：座位归给他，存档里也记上
            const logged = await colyseus.sdk.joinById(code, { seatToken: oldToken, session });
            expect(resumed.state.players.get(logged.sessionId)!.seat).toBe(seat);
            expect(store.seatOf(code, account.id)).toBe(seat);
            // 别的账户拿着这个令牌：不行
            await expect(colyseus.sdk.joinById(code, { seatToken: oldToken, session: stranger.session })).rejects.toThrow("not-your-seat");
            await logged.leave();
        });

        it("房间开着的时候在“我的对局”里认领了座位：登录着进来就回到那个座位", async () => {
            const { account, session } = newAccount("后来认领");
            const room = await colyseus.createRoom("game", {});
            const host = await colyseus.connectTo(room, join("房主丙"));
            const p = await colyseus.connectTo(room, { session: newAccount("先坐的").session });
            await host.request("start", { setupMode: "sets" });
            const seat = room.state.players.get(p.sessionId)!.seat;
            await p.leave();
            store.setSeatAccount(room.roomId, seat, account.id, "admin");   // 比如管理员指给了他
            const back = await colyseus.connectTo(room, { session });
            expect(room.state.players.get(back.sessionId)!.seat).toBe(seat);
        });
    });

    describe("自动吸能（账户偏好里设的，rooms/autoLeech.ts）", () => {
        const accountOf = (name: string) => accounts.sessionAccount(sessionOf(name))!.id;
        /** 队列最前面是不是 seat 要付分的吸能 */
        const paidLeechFor = (state: GameState, seat: Seat) => state.pending[0]?.kind === "leech" && state.pending[0].seat === seat;
        /** 等服务器替他走：局面版本号变了为止 */
        async function untilMoved(sync: () => Promise<SyncReply>, version: number): Promise<SyncReply> {
            for (let i = 0; i < 400; i++) {
                const reply = await sync();
                if (reply.state!.version !== version) return reply;
                await new Promise((resolve) => setTimeout(resolve, 5));
            }
            throw new Error("服务器一直没替他回应吸能");
        }

        it("Bob 一开始没设：吸能要自己点；第一次轮到他吸能时打开（≤2 点吸、超过的不吸）并发 recheckAuto，马上替他回应；之后每次都自动，打到终局，存档能重放", async () => {
            // 房间开局的种子是随机的，一局里 Bob 不一定碰得上要付分的吸能：3 人小地图（挨得更紧），最多多打几局，凑够了再停
            accounts.updatePrefs(accountOf("Alice"), { autoLeech: { upTo: 0, over: "ask", lastRound: false } });
            accounts.updatePrefs(accountOf("Bob"), { autoLeech: { upTo: 0, over: "ask", lastRound: false } });
            accounts.updatePrefs(accountOf("Carol"), { autoLeech: { upTo: 0, over: "ask", lastRound: false } });
            const random = randomFrom(97);
            let turnedOn = false;
            let checked = 0;
            for (let game = 0; game < 24 && checked < 2; game++) {
                const { room, clients } = await roomWith("Alice", "Bob", "Carol");
                await clients[0].request("start", { setupMode: "sets", mapId: "aoi-small" });
                const bySeat = new Map(clients.map((c) => [room.state.players.get(c.sessionId)!.seat, c]));
                const bobSeat = room.state.players.get(clients[1].sessionId)!.seat;
                const bob = clients[1];
                let reply = await clients[0].request("sync");
                let state = reply.state!;
                /** 从日志第几步起 Bob 的吸能都该是自动的（这一局开局前就打开了的话是 0） */
                let onFrom: number | null = turnedOn ? 0 : null;
                for (let i = 0; state.phase !== "ended"; i++) {
                    expect(i).toBeLessThan(5000);
                    if (paidLeechFor(state, bobSeat)) {
                        // 测试里从来不替 Bob 点：没打开的时候等一会儿，确认服务器不动，再打开
                        if (onFrom === null) {
                            await new Promise((resolve) => setTimeout(resolve, 30));
                            expect((await bob.request("sync")).state!.version).toBe(state.version);
                            accounts.updatePrefs(accountOf("Bob"), { autoLeech: { upTo: 2, over: "decline", lastRound: false } });
                            turnedOn = true;
                            onFrom = reply.steps.length;
                            await bob.request("recheckAuto");
                        }
                        reply = await untilMoved(() => bob.request("sync"), state.version);
                        state = reply.state!;
                        continue;
                    }
                    const seat = actingSeat(state);
                    await bySeat.get(seat)!.request("move", { move: pick(state, getLegalMoves(state, seat), random), version: state.version });
                    reply = await clients[0].request("sync");
                    state = reply.state!;
                }
                const bobLeeches = onFrom === null ? [] : reply.steps.slice(onFrom).filter((s) => s.seat === bobSeat && s.move.t === "decide" && s.move.choice.kind === "leech");
                for (const step of bobLeeches) {
                    // 打开以后 Bob 的吸能全是服务器替他回应的：≤2 点的吸，超过的不吸
                    expect(step.auto).toBe(true);
                    const ev = step.events.find((e) => e.type === "leech")! as Extract<typeof step.events[number], { type: "leech" }>;
                    expect(ev.accepted).toBe(ev.power <= 2);
                }
                checked += bobLeeches.length;
                // Alice 没设：自动的只有 Bob 的
                expect(reply.steps.filter((s) => s.auto === true).every((s) => s.seat === bobSeat)).toBe(true);
                // 替他走的就是普通的指令：存档照着重放，结果一样
                expect(replay(store.load(room.roomId)!).state.finalScores).toEqual(state.finalScores);
                for (const c of clients) await c.leave();
            }
            expect(turnedOn).toBe(true);
            expect(checked).toBeGreaterThan(1);
        }, 120_000);
    });

    describe("房间聊天与仅自己可见的私密笔记", () => {
        it("等候室与对局中都能聊天并实时广播（含旁观者），私密笔记只对本人可见并在重建房间后保留", async () => {
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            const code = room.roomId;

            // 等候室阶段聊天与记私密笔记
            const bobHeard = bob.waitForMessage("chat");
            await alice.request("chat", { text: "  大家好，这局开扩展吗？  " });
            expect(await bobHeard).toMatchObject({ seq: 1, seat: null, sender: "Alice", text: "大家好，这局开扩展吗？" });

            await alice.request("saveNote", { text: "Alice 的秘密规划：开局抢银行" });
            await bob.request("saveNote", { text: "Bob 的秘密规划：走航行" });

            // 双方 sync 都看得到聊天，但各自只能看到自己的笔记
            expect((await alice.request("sync")).note).toBe("Alice 的秘密规划：开局抢银行");
            expect((await bob.request("sync")).note).toBe("Bob 的秘密规划：走航行");

            // 开局后：等候室聊天与笔记都已转存入库，旁观者进来也能聊天，但看不到任何人的笔记
            await alice.request("start", { setupMode: "sets" });
            const carol = await colyseus.connectTo(room, { ...join("Carol"), spectate: true });
            const carolSync = await carol.request("sync");
            expect(carolSync.chat).toHaveLength(1);
            expect(carolSync.note).toBe("");

            const aliceHeardCarol = alice.waitForMessage("chat");
            await carol.request("chat", { text: "我来旁观学习！" });
            expect(await aliceHeardCarol).toMatchObject({ seq: 2, seat: null, spectator: true, sender: "Carol", text: "我来旁观学习！" });

            // 所有人离开、房间销毁后再重建：聊天记录和各自的私密笔记都还在，且依然严格隔离
            await carol.leave();
            await alice.leave();
            await bob.leave();
            await waitUntilGone(code);

            const resumed = await colyseus.createRoom("game", { resume: code, ...join("Alice") });
            const aliceBack = await colyseus.connectTo(resumed, join("Alice"));
            const bobBack = await colyseus.connectTo(resumed, join("Bob"));
            const afterAlice = await aliceBack.request("sync");
            const afterBob = await bobBack.request("sync");
            expect(afterAlice.chat?.map((c) => [c.sender, c.text, c.spectator ?? false])).toEqual([
                ["Alice", "大家好，这局开扩展吗？", false],
                ["Carol", "我来旁观学习！", true],
            ]);
            expect(afterAlice.note).toBe("Alice 的秘密规划：开局抢银行");
            expect(afterBob.note).toBe("Bob 的秘密规划：走航行");
        });
    });

    describe("NN 与 NN-Base 电脑（AoI-Value 融合版 / 原味基线版 + 自主摆初始工坊 + 2~5 人大/小地图）", () => {
        it("支持 2~5 人大/小地图下 NN / NN-Base 添加、互切、自主摆放初始工坊及存档重建", async () => {
            // 2 人小地图：NN-Base 可直接开局并完成开局阶段
            const { clients: [alice2p] } = await roomWith("Alice");
            await alice2p.request("addBot", { nnBase: true });
            await alice2p.request("start", { setupMode: "sets", mapId: "aoi-small", enhanced: true });
            let s2p = (await alice2p.request("sync")).state!;
            const rnd2 = randomFrom(2025);
            for (let guard = 0; guard < 1500 && (s2p.phase === "setup" || s2p.phase === "income"); guard++) {
                if (actingSeat(s2p) === 0) {
                    await alice2p.request("move", { move: pick(s2p, getLegalMoves(s2p, 0), rnd2), version: s2p.version });
                } else {
                    await new Promise((r) => setTimeout(r, 10));
                }
                s2p = (await alice2p.request("sync")).state!;
            }
            expect(s2p.phase).toBe("actions");
            expect(s2p.round).toBe(1);

            // 4 人基础地图：NN / NN-Base 不能开作弊开关、满 4 人后禁止加第 5 个；支持互切与存档重建
            const { room, clients: [alice] } = await roomWith("Alice");
            await alice.request("addBot", { nn: true });
            const botAt = (seat: number) => [...room.state.players.values()].find((p) => p.bot && p.seat === seat)!;
            expect([botAt(1).nickname, botAt(1).ai, botAt(1).plus, botAt(1).nn, botAt(1).nnBase]).toEqual(["NN 1", true, false, true, false]);

            await expect(alice.request("setBot", { seat: 1, freeResources: true })).rejects.toMatchObject({ reason: "ai-no-switches" });

            await alice.request("addBot", { nnBase: true });
            await alice.request("addBot", { nn: true });
            expect([botAt(2).nickname, botAt(2).nn, botAt(2).nnBase]).toEqual(["NN-Base 1", false, true]);
            expect([botAt(3).nickname, botAt(3).nn, botAt(3).nnBase]).toEqual(["NN 2", true, false]);
            await alice.request("setBot", { seat: 3, ai: true, plus: false, nn: false, nnBase: true });
            expect([botAt(3).nickname, botAt(3).nn, botAt(3).nnBase]).toEqual(["NN-Base 2", false, true]);

            // 支持加到 5 人，移走后再按 4 人开局验证存档重建
            await alice.request("addBot", { nnBase: true });
            expect([botAt(4).nickname, botAt(4).nn, botAt(4).nnBase]).toEqual(["NN-Base 3", false, true]);
            await alice.request("removeBot", { seat: 4 });

            // 4 人基础地图正常开局：NN 与 NN-Base 电脑均自主选组并自主摆放初始工坊，无需房主代摆
            await alice.request("start", { setupMode: "sets", mapId: "aoi-base", enhanced: true });
            const code = room.roomId;
            const saved = store.load(code)!;
            expect(saved.seats.filter((s) => s.bot).map((s) => [s.nickname, s.ai, Boolean(s.nn), Boolean(s.nnBase)])).toEqual([
                ["NN 1", true, true, false],
                ["NN-Base 1", true, false, true],
                ["NN-Base 2", true, false, true],
            ]);

            const random = randomFrom(2026);
            let state = (await alice.request("sync")).state!;
            for (let guard = 0; guard < 1500 && (state.phase === "setup" || state.phase === "income"); guard++) {
                const acting = actingSeat(state);
                if (acting === 0) {
                    const moves = getLegalMoves(state, 0);
                    await alice.request("move", { move: pick(state, moves, random), version: state.version });
                } else {
                    await new Promise((r) => setTimeout(r, 10));
                }
                state = (await alice.request("sync")).state!;
            }
            // 已顺利走完整个开局阶段进入第 1 轮行动阶段
            expect(state.phase).toBe("actions");
            expect(state.round).toBe(1);

            // 房间销毁并从存档重建后，NN 与 NN-Base 身份均准确还原
            await alice.leave();
            await waitUntilGone(code);
            const resumed = await colyseus.createRoom("game", { resume: code, ...join("Alice") });
            const resumedBots = [...resumed.state.players.values()].filter((p) => p.bot).sort((a, b) => a.seat - b.seat);
            expect(resumedBots.map((b) => [b.nickname, b.ai, b.nn, b.nnBase])).toEqual([
                ["NN 1", true, true, false],
                ["NN-Base 1", true, false, true],
                ["NN-Base 2", true, false, true],
            ]);
        }, 30_000);

        it("前端「自动替我走」(autoPlay) 支持按所选 AI（random / ai / plus / nn / nnBase）替当前座位走棋，2~5 人大/小地图均放行", async () => {
            // 1. 5 人局：nn / nnBase / plus 均可替玩家走
            const { clients: [alice5p, bob5p, carol5p, dave5p, eve5p] } = await roomWith("Alice", "Bob", "Carol", "Dave", "Eve");
            await alice5p.request("start", { setupMode: "sets", mapId: "aoi-base", enhanced: true });
            let s5 = (await alice5p.request("sync")).state!;
            const clients5p = [alice5p, bob5p, carol5p, dave5p, eve5p];
            const firstActor5p = clients5p[actingSeat(s5)];
            const other5p = clients5p[(actingSeat(s5) + 1) % 5];
            await expect(other5p.request("autoPlay", { kind: "plus", version: s5.version })).rejects.toMatchObject({ reason: "not-your-turn" });
            expect(await firstActor5p.request("autoPlay", { kind: "nnBase", version: s5.version })).toEqual({ version: s5.version + 1 });
            s5 = (await alice5p.request("sync")).state!;
            expect(await clients5p[actingSeat(s5)].request("autoPlay", { kind: "nn", version: s5.version })).toEqual({ version: s5.version + 1 });
            s5 = (await alice5p.request("sync")).state!;
            expect(await clients5p[actingSeat(s5)].request("autoPlay", { kind: "plus", version: s5.version })).toEqual({ version: s5.version + 1 });

            // 2. 2 人小地图局：nnBase 同样可替当前座位走棋
            const { clients: [alice2s, bob2s] } = await roomWith("Alice", "Bob");
            await alice2s.request("start", { setupMode: "sets", mapId: "aoi-small", enhanced: true });
            const s2s = (await alice2s.request("sync")).state!;
            const firstActor2s = actingSeat(s2s) === 0 ? alice2s : bob2s;
            expect(await firstActor2s.request("autoPlay", { kind: "nnBase", version: s2s.version })).toEqual({ version: s2s.version + 1 });

            // 3. 4 人基础地图局：真人座位可自由使用 nn / nnBase / plus / ai / random 替自己完成轮抽、初始工坊摆放与第 1 轮行动
            const { clients: [alice4p] } = await roomWith("Alice");
            await alice4p.request("addBot", { nn: true });
            await alice4p.request("addBot", { plus: true });
            await alice4p.request("addBot", {});
            await alice4p.request("start", { setupMode: "draft", mapId: "aoi-base", enhanced: true });

            const kinds = ["nn", "nnBase", "plus", "ai", "random"] as const;
            let kIdx = 0;
            let s4 = (await alice4p.request("sync")).state!;
            for (let guard = 0; guard < 1500 && (s4.phase === "setup" || s4.phase === "income" || (s4.phase === "actions" && actingSeat(s4) !== 0)); guard++) {
                const acting = actingSeat(s4);
                // Alice 自己是座位 0；现在所有电脑（NN / AI+ / 随机电脑）的初始工坊均由 PlacementNet 自主落位，只需在轮到 Alice 时调用 autoPlay
                if (acting === 0) {
                    const kind = kinds[kIdx++ % kinds.length];
                    const res = await alice4p.request("autoPlay", { kind, version: s4.version });
                    expect(res).toEqual({ version: s4.version + 1 });
                } else {
                    await new Promise((r) => setTimeout(r, 10));
                }
                s4 = (await alice4p.request("sync")).state!;
            }
            expect(s4.phase).toBe("actions");
            expect(actingSeat(s4)).toBe(0);
            // 在第 1 轮行动阶段分别让 NN 与 NN-Base 替 Alice 走一步
            const vBefore = s4.version;
            await alice4p.request("autoPlay", { kind: "nn", version: vBefore });
            s4 = (await alice4p.request("sync")).state!;
            expect(s4.version).toBeGreaterThan(vBefore);
        }, 30_000);

        it("持久化自动托管（setAutoPlay）：保存状态到数据库，玩家掉线与存档重建后仍自动替其行动，关闭后停止", async () => {
            const waitCond = async (cond: () => boolean, timeoutMs = 5000) => {
                const end = Date.now() + timeoutMs;
                while (Date.now() < end) {
                    if (cond()) return;
                    await new Promise((r) => setTimeout(r, 10));
                }
                throw new Error("等待条件超时");
            };
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            const code = room.roomId;
            await alice.request("start", { setupMode: "sets" });

            const s0 = (await alice.request("sync")).state!;
            const firstSeat = actingSeat(s0);
            const firstClient = firstSeat === 0 ? alice : bob;
            const secondClient = firstSeat === 0 ? bob : alice;

            // 先手玩家开启持久化自动托管，并立刻掉线离开房间
            expect(await firstClient.request("setAutoPlay", { kind: "plus" })).toEqual({ kind: "plus" });
            expect(store.getAutoPlays(code).get(firstSeat)).toBe("plus");
            expect([...room.state.players.values()].find((p) => p.seat === firstSeat)?.autoPlay).toBe("plus");
            await firstClient.leave();

            // 即使开启托管的玩家已掉线，服务器仍会自动替其完成行动
            await waitCond(() => room.state.version > s0.version && room.state.activeSeat !== firstSeat);
            expect(room.state.version).toBeGreaterThan(s0.version);

            // 另一位玩家走完连续轮到自己的步交回控制权后，离线托管玩家依然会自动继续走
            let cur = (await secondClient.request("sync")).state!;
            let lastSecondMoveVersion = cur.version;
            while (cur.phase !== "ended" && actingSeat(cur) !== firstSeat) {
                const seat = actingSeat(cur);
                const legal = getLegalMoves(cur, seat);
                lastSecondMoveVersion = cur.version + 1;
                await secondClient.request("move", { move: legal[0], version: cur.version });
                cur = (await secondClient.request("sync")).state!;
                if (cur.version > lastSecondMoveVersion) break;
            }
            await waitCond(() => room.state.version > lastSecondMoveVersion);

            // 所有人离开后从存档重建房间：托管状态从 SQLite 恢复并继续生效
            await secondClient.leave();
            await waitUntilGone(code);
            const bobBack = await colyseus.sdk.create("game", { ...join(firstSeat === 0 ? "Bob" : "Alice"), resume: code });
            const resumed = colyseus.getRoomById<GameRoom>(code);
            expect([...resumed.state.players.values()].find((p) => p.seat === firstSeat)?.autoPlay).toBe("plus");

            // 原托管玩家重新连回并关闭托管
            const firstBack = await colyseus.connectTo(resumed, join(firstSeat === 0 ? "Alice" : "Bob"));
            expect(resumed.state.players.get(firstBack.sessionId)?.autoPlay).toBe("plus");
            expect(await firstBack.request("setAutoPlay", { kind: null })).toEqual({ kind: null });
            expect(store.getAutoPlays(code).has(firstSeat)).toBe(false);
            expect(resumed.state.players.get(firstBack.sessionId)?.autoPlay).toBe("");
            await bobBack.leave();
            await firstBack.leave();
        }, 30_000);
    });

    describe("超时提醒与房主 AI 接替", () => {
        afterAll(() => {
            GameRoom.timeoutDelayMs = null;
        });

        async function waitFor(cond: () => boolean, timeoutMs = 2000) {
            const end = Date.now() + timeoutMs;
            while (Date.now() < end) {
                if (cond()) return;
                await new Promise((r) => setTimeout(r, 10));
            }
            throw new Error("等待条件超时");
        }

        it("默认开启超时提醒、默认 3 分钟；房主可自定义开关与分钟数，并随等待设置与存档重建保留", async () => {
            GameRoom.timeoutDelayMs = 60_000;
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            expect(room.state.timeoutReminder).toBe(true);
            expect(room.state.timeoutMinutes).toBe(3);

            await alice.request("setWaitingSetup", { timeoutReminder: true, timeoutMinutes: 5 });
            expect(room.state.timeoutReminder).toBe(true);
            expect(room.state.timeoutMinutes).toBe(5);
            const summary = JSON.parse(room.state.setupSummary) as { timeoutReminder: boolean; timeoutMinutes: number };
            expect(summary.timeoutReminder).toBe(true);
            expect(summary.timeoutMinutes).toBe(5);

            await alice.request("start", { setupMode: "sets", timeoutReminder: true, timeoutMinutes: 5 });
            expect(room.state.timeoutReminder).toBe(true);
            expect(room.state.timeoutMinutes).toBe(5);
            expect(room.state.turnStartedAt).toBeGreaterThan(0);
            expect(room.state.turnTimedOut).toBe(false);

            const reply: SyncReply = await alice.request("sync");
            expect(typeof reply.serverNow).toBe("number");

            // 销毁并从存档重建：超时提醒配置应原样恢复
            const code = room.roomId;
            await alice.leave();
            await bob.leave();
            await waitUntilGone(code);
            const resumed = await colyseus.createRoom("game", { resume: code, ...join("Alice") });
            expect(resumed.state.timeoutReminder).toBe(true);
            expect(resumed.state.timeoutMinutes).toBe(5);
            expect(resumed.state.turnStartedAt).toBeGreaterThan(0);
        });

        it("关闭超时提醒时不触发超时，且拒绝 aiTakeover", async () => {
            GameRoom.timeoutDelayMs = 30;
            const { room, clients: [alice] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets", timeoutReminder: false, timeoutMinutes: 3 });
            await new Promise((r) => setTimeout(r, 80));
            expect(room.state.timeoutReminder).toBe(false);
            expect(room.state.turnTimedOut).toBe(false);
            expect(room.state.timedOutSeat).toBe(-1);
            expect(room.state.turnStartedAt).toBe(0);
            await expect(alice.request("aiTakeover", { seat: room.state.activeSeat, kind: "plus" }))
                .rejects.toMatchObject({ reason: "timeout-disabled" });
        });

        it("玩家超时后仅房主可让 AI 接替本次行动；未超时或非房主均被拒绝，接替步标有 takeover 标记", async () => {
            GameRoom.timeoutDelayMs = 60;
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets", timeoutReminder: true, timeoutMinutes: 3 });
            const initial: SyncReply = await alice.request("sync");
            const seat = actingSeat(initial.state!);
            expect(room.state.turnTimedOut).toBe(false);

            // 未超时前不能接替
            await expect(alice.request("aiTakeover", { seat, kind: "plus" }))
                .rejects.toMatchObject({ reason: "not-timed-out" });

            // 等到超时触发
            await waitFor(() => room.state.turnTimedOut && room.state.timedOutSeat === seat);

            // 非房主不能接替
            await expect(bob.request("aiTakeover", { seat, kind: "plus" }))
                .rejects.toMatchObject({ reason: "not-host" });
            // 指定错误座位不能接替
            await expect(alice.request("aiTakeover", { seat: seat === 0 ? 1 : 0, kind: "plus" }))
                .rejects.toMatchObject({ reason: "not-timed-out" });

            // 房主点击 AI 接替本次行动（turn 模式）
            await alice.request("aiTakeover", { seat, kind: "plus", mode: "turn" });
            await waitFor(() => room.state.version > initial.state!.version);

            const after: SyncReply = await alice.request("sync");
            expect(after.steps[0].seat).toBe(seat);
            expect(after.steps[0].takeover).toBe(true);
            // 一次性决策完成后接替自动结束
            expect([...room.state.players.values()].every((p) => p.aiTakeover === "")).toBe(true);
        });

        it("持续接替模式会连续替超时玩家行动，直到房主取消或该玩家手动操作/恢复手动", async () => {
            GameRoom.timeoutDelayMs = 40;
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets", timeoutReminder: true, timeoutMinutes: 3 });
            const clients = [alice, bob];
            const targetSeat = room.state.activeSeat;
            const otherSeat = targetSeat === 0 ? 1 : 0;

            await waitFor(() => room.state.turnTimedOut && room.state.timedOutSeat === targetSeat);
            await alice.request("aiTakeover", { seat: targetSeat, kind: "plus", mode: "continuous" });

            // AI 替超时玩家走完第一步后，持续接替标记仍然保留在该座位上
            await waitFor(() => room.state.version >= 1);
            const targetMeta = [...room.state.players.values()].find((p) => p.seat === targetSeat)!;
            expect(targetMeta.aiTakeover).toBe("plus");
            expect(targetMeta.aiTakeoverMode).toBe("continuous");

            // 另一位玩家手动走完自己的步骤，再次轮到被接替玩家时 AI 会自动继续替他走（无需再次超时）
            let cur: SyncReply = await alice.request("sync");
            let guard = 0;
            while (actingSeat(cur.state!) === otherSeat && guard++ < 10) {
                const moves = getLegalMoves(cur.state!, otherSeat);
                await clients[otherSeat].request("move", { move: moves[0], version: cur.state!.version });
                cur = await alice.request("sync");
            }

            await waitFor(() => room.state.version > cur.state!.version || cur.steps.filter((s) => s.seat === targetSeat && s.takeover).length >= 2);
            const mid: SyncReply = await alice.request("sync");
            expect(mid.steps.filter((s) => s.seat === targetSeat && s.takeover).length).toBeGreaterThanOrEqual(2);

            // 被接替玩家本人可以取消接替恢复手动
            await clients[targetSeat].request("cancelTakeover", { seat: targetSeat });
            expect(targetMeta.aiTakeover).toBe("");
            expect(targetMeta.aiTakeoverMode).toBe("");
        });

        it("超时玩家亲自操作后立即清除超时状态并重新为下一位玩家计时", async () => {
            GameRoom.timeoutDelayMs = 40;
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets", timeoutReminder: true, timeoutMinutes: 3 });
            const firstSeat = room.state.activeSeat;
            await waitFor(() => room.state.turnTimedOut && room.state.timedOutSeat === firstSeat);

            // 超时玩家（Bob）自己回来走了一步
            const cur: SyncReply = await bob.request("sync");
            const moves = getLegalMoves(cur.state!, firstSeat);
            const actorClient = firstSeat === 0 ? alice : bob;
            await actorClient.request("move", { move: moves[0], version: cur.state!.version });

            expect(room.state.turnTimedOut).toBe(false);
            expect(room.state.timedOutSeat).toBe(-1);
            expect(room.state.activeSeat).not.toBe(firstSeat);
            expect(room.state.turnStartedAt).toBeGreaterThan(0);
        });

        it("行动阶段超时后选择「仅本次行动」接替：AI 完整走完本回合（含结束回合）并自动交还控制权", async () => {
            GameRoom.timeoutDelayMs = 60_000;
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets", timeoutReminder: true, timeoutMinutes: 3 });
            const clients = [alice, bob];
            const random = randomFrom(2026);
            // 快速走完开局及可能出现的第 1 轮收入阶段决策，进入第 1 轮行动阶段
            let st = (await alice.request("sync")).state!;
            while (st.phase === "setup" || st.phase === "income") {
                const seat = actingSeat(st);
                const moves = getLegalMoves(st, seat);
                await clients[seat].request("move", { move: pick(st, moves, random), version: st.version });
                st = (await alice.request("sync")).state!;
            }
            expect(st.phase).toBe("actions");
            expect(st.round).toBe(1);

            // 切短超时时间：先由当前玩家 pass（并处理可能附带的 pass 后决策），触发下一位超时计时
            GameRoom.timeoutDelayMs = 40;
            const firstTurnSeat = actingSeat(st);
            const passMove = getLegalMoves(st, firstTurnSeat).find((m) => m.t === "pass")!;
            await clients[firstTurnSeat].request("move", { move: passMove, version: st.version });
            st = (await alice.request("sync")).state!;
            while (st.phase === "actions" && actingSeat(st) === firstTurnSeat) {
                const moves = getLegalMoves(st, firstTurnSeat);
                const endMove = moves.find((m) => m.t === "endTurn");
                await clients[firstTurnSeat].request("move", { move: endMove ?? moves[0], version: st.version });
                st = (await alice.request("sync")).state!;
            }
            const timedOutTarget = actingSeat(st);
            expect(timedOutTarget).not.toBe(firstTurnSeat);
            const versionBefore = st.version;

            await waitFor(() => room.state.turnTimedOut && room.state.timedOutSeat === timedOutTarget);
            await alice.request("aiTakeover", { seat: timedOutTarget, kind: "plus", mode: "turn" });

            // 等 AI 完整完成该回合（若中途产生另一位玩家的吸能/决策则代为回应），直到接替标记清除
            const deadline = Date.now() + 5000;
            while (Date.now() < deadline) {
                const targetMeta = [...room.state.players.values()].find((p) => p.seat === timedOutTarget)!;
                if (room.state.version > versionBefore && targetMeta.aiTakeover === "") break;
                const cur = (await alice.request("sync")).state!;
                if (cur.phase !== "ended" && actingSeat(cur) === firstTurnSeat) {
                    const moves = getLegalMoves(cur, firstTurnSeat);
                    if (moves.length > 0) {
                        await clients[firstTurnSeat].request("move", { move: moves[0], version: cur.version });
                    }
                }
                await new Promise((r) => setTimeout(r, 15));
            }
            const targetMetaAfter = [...room.state.players.values()].find((p) => p.seat === timedOutTarget)!;
            expect(room.state.version).toBeGreaterThan(versionBefore);
            expect(targetMetaAfter.aiTakeover).toBe("");

            const after: SyncReply = await alice.request("sync");
            const takeoverSteps = after.steps.slice(versionBefore).filter((s) => s.seat === timedOutTarget && s.takeover);
            expect(takeoverSteps.length).toBeGreaterThanOrEqual(1);
            // 接替结束后不会停在 mainActionDone 等待 endTurn
            if (after.state!.turn?.seat === timedOutTarget) {
                expect(after.state!.turn.mainActionDone).toBe(false);
            }
        });

        it("行动阶段撤回行动不重置当前回合计时，且他人吸能期间不把吸能等待时间算给当前回合玩家", async () => {
            GameRoom.timeoutDelayMs = 60_000;
            const { room, clients: [alice, bob] } = await roomWith("Alice", "Bob");
            await alice.request("start", { setupMode: "sets", timeoutReminder: true, timeoutMinutes: 3 });
            const clients = [alice, bob];
            const random = randomFrom(777);

            // 走到第 1 轮行动阶段
            let st = (await alice.request("sync")).state!;
            while (st.phase === "setup" || st.phase === "income") {
                const seat = actingSeat(st);
                const moves = getLegalMoves(st, seat);
                await clients[seat].request("move", { move: pick(st, moves, random), version: st.version });
                st = (await alice.request("sync")).state!;
            }
            expect(st.phase).toBe("actions");

            const turnSeat = actingSeat(st);
            const startAt = room.state.turnStartedAt;
            expect(startAt).toBeGreaterThan(0);

            // 等待一小段时间后走一步非结束回合的行动，再撤回：turnStartedAt 应保持基本不变（不重置为当前时间）
            await new Promise((r) => setTimeout(r, 45));
            const legal = getLegalMoves(st, turnSeat);
            const undoable = legal.find((m) => m.t === "convert" || m.t === "sacrificePower" || m.t === "advanceTrack" || m.t === "sendScholar" || m.t === "powerAction")
                ?? legal.find((m) => m.t !== "endTurn" && m.t !== "pass")!;
            await clients[turnSeat].request("move", { move: undoable, version: st.version });
            st = (await alice.request("sync")).state!;
            await new Promise((r) => setTimeout(r, 35));
            await clients[turnSeat].request("undo", { version: st.version });

            // 撤回后 turnStartedAt 仍接近最初开始时间（绝不重置为 now）
            expect(Math.abs(room.state.turnStartedAt - startAt)).toBeLessThan(35);
            expect(Date.now() - room.state.turnStartedAt).toBeGreaterThanOrEqual(70);
        });
    });
});
