import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Move, SetupOptions } from "@aoi/engine/aoi";
import { GameStore, type SavedSeat } from "../src/rooms/store.js";

const options: SetupOptions = { playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" } };
const seats: SavedSeat[] = [
    { seat: 0, nickname: "Alice", seatToken: "token-of-alice-0000" },
    { seat: 1, nickname: "Bob", seatToken: "token-of-bob-00000" },
];
const pick: Move = { t: "decide", id: "pick-0", choice: { kind: "pickSet", set: 2 } };
const pass: Move = { t: "pass", bonusTile: "coins6" };

/** 每一步的时间：ISO、UTC、到秒 */
const SECONDS = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);

describe("GameStore：存档", () => {
    it("存一局、读回来，和存进去的一样", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        store.appendMove("ABCDE", 1, 1, pick);
        store.appendMove("ABCDE", 2, 0, pass);

        expect(store.load("ABCDE")).toEqual({
            code: "ABCDE",
            options,
            seed: "seed-1",
            seats,
            contractVersion: expect.any(Number),
            // 每一步带着存进来的时间（SQLite 记的 UTC，到秒）
            moves: [{ seat: 1, move: pick, at: SECONDS }, { seat: 0, move: pass, at: SECONDS }],
        });
    });

    it("每一步按 seq 的顺序读出来，不管写进去的先后", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        store.appendMove("ABCDE", 2, 0, pass);
        store.appendMove("ABCDE", 1, 1, pick);
        expect(store.load("ABCDE")!.moves.map((m) => m.move)).toEqual([pick, pass]);
    });

    it("同一局同一个 seq 只能写一次", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        store.appendMove("ABCDE", 1, 1, pick);
        expect(() => store.appendMove("ABCDE", 1, 0, pass)).toThrow();
    });

    it("同一个房间码不能开两局", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        expect(() => store.createGame("ABCDE", options, "seed-2", seats)).toThrow();
    });

    it("没有存档的房间码：has 是 false，load 是 null", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        expect(store.has("ABCDE")).toBe(true);
        expect(store.has("ZZZZZ")).toBe(false);
        expect(store.load("ZZZZZ")).toBeNull();
    });

    it("几局互不影响", () => {
        const store = new GameStore(":memory:");
        store.createGame("AAAAA", options, "seed-a", seats);
        store.createGame("BBBBB", options, "seed-b", seats);
        store.appendMove("AAAAA", 1, 1, pick);
        expect(store.load("AAAAA")!.moves).toHaveLength(1);
        expect(store.load("BBBBB")!.moves).toHaveLength(0);
    });

    it("撤销：删掉最后一步", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        store.appendMove("ABCDE", 1, 1, pick);
        store.appendMove("ABCDE", 2, 0, pass);
        store.removeLastMove("ABCDE", 2);
        expect(store.load("ABCDE")!.moves).toEqual([{ seat: 1, move: pick, at: SECONDS }]);
        // 删掉以后，同一个 seq 可以重新写（撤销以后再走一步）
        store.appendMove("ABCDE", 2, 1, pass);
        expect(store.load("ABCDE")!.moves).toHaveLength(2);
    });

    it("每一步的自动吸能 / 超时接替 / AI 替走标记会持久化并在读档时还原", () => {
        const store = new GameStore(":memory:");
        store.createGame("AIMRK", options, "seed-ai", seats);
        store.appendMove("AIMRK", 1, 1, pick, { aiPlay: true });
        store.appendMove("AIMRK", 2, 0, pass, { takeover: true });
        store.appendMove("AIMRK", 3, 1, pass, { auto: true });
        const loaded = store.load("AIMRK")!;
        expect(loaded.moves[0].aiPlay).toBe(true);
        expect(loaded.moves[0].takeover).toBeUndefined();
        expect(loaded.moves[1].takeover).toBe(true);
        expect(loaded.moves[2].auto).toBe(true);
    });

    it("撤销：不是最后一步、没有这一步，都抛错，什么都不删", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        store.appendMove("ABCDE", 1, 1, pick);
        store.appendMove("ABCDE", 2, 0, pass);
        expect(() => store.removeLastMove("ABCDE", 1)).toThrow();
        expect(() => store.removeLastMove("ABCDE", 3)).toThrow();
        expect(() => store.removeLastMove("ZZZZZ", 2)).toThrow();
        expect(store.load("ABCDE")!.moves).toHaveLength(2);
    });
});
describe("GameStore：自制派系（M7-2）", () => {
    const rec = (name: string, board?: string) => ({ v: 1, name, art: board === undefined ? null : { board, avatar: { x: 0.5, y: 0.5 } } });
    const bytes = (n: number) => new Uint8Array([n, n + 1, n + 2]);

    it("存一份、读回来；名单按存进来的先后排；没有的编号是 null", () => {
        const store = new GameStore(":memory:");
        store.saveFaction("u-a", rec("甲"), "Alice");
        store.saveFaction("u-b", rec("乙"), "Bob");
        expect(store.getFaction("u-a")).toEqual({ id: "u-a", record: rec("甲"), author: "Alice", owner: "", adopted: false, readopt: false, supersededBy: null, createdAt: expect.any(String) });
        expect(store.listFactions().map((f) => f.id)).toEqual(["u-a", "u-b"]);
        expect(store.getFaction("u-none")).toBeNull();
        expect(store.countFactions()).toBe(2);
    });
    it("同一个编号再存一次：不多出一行，作者还是第一次存的人", () => {
        const store = new GameStore(":memory:");
        store.saveFaction("u-a", rec("甲"), "Alice");
        store.saveFaction("u-a", rec("甲"), "Bob");
        expect(store.countFactions()).toBe(1);
        expect(store.getFaction("u-a")!.author).toBe("Alice");
    });
    it("名单里带着第一版的作者和时间：改了几次也是最早那一份的；改回原来的内容（绕了一圈）也不会转不出来", () => {
        const store = new GameStore(":memory:");
        store.saveFaction("u-a1", rec("甲"), "Alice");
        store.saveFaction("u-a2", rec("甲改"), "Bob", "u-a1");
        store.saveFaction("u-a3", rec("甲再改"), "Carol", "u-a2");
        store.saveFaction("u-b", rec("乙"), "Dave");
        const list = store.listFactions();
        expect(list.map((f) => [f.id, f.author, f.first?.author])).toEqual([["u-a3", "Carol", "Alice"], ["u-b", "Dave", "Dave"]]);
        expect(list[0].first!.createdAt).toBe(store.getFaction("u-a1")!.createdAt);
        // 绕回 u-a1：它被 u-a2 换下过、又换下了 u-a3，一路往前找不会转圈
        store.saveFaction("u-a1", rec("甲"), "Alice", "u-a3");
        expect(store.listFactions().map((f) => [f.id, typeof f.first?.author])).toEqual([["u-a1", "string"], ["u-b", "string"]]);
    });
    it("改一个派系：存成新的一份，旧的从名单里换下来但还读得到；收录的状态跟着新的走", () => {
        const store = new GameStore(":memory:");
        store.saveFaction("u-a1", rec("甲"), "Alice");
        expect(store.setFactionAdopted("u-a1", true)).toBe(true);
        store.saveFaction("u-a2", rec("甲改"), "Alice", "u-a1");
        expect(store.listFactions().map((f) => [f.id, f.adopted])).toEqual([["u-a2", true]]);
        expect(store.getFaction("u-a1")).toMatchObject({ supersededBy: "u-a2", adopted: true });
        // 再改回原来的内容：原来那一份重新成为最新的
        store.saveFaction("u-a1", rec("甲"), "Alice", "u-a2");
        expect(store.listFactions().map((f) => f.id)).toEqual(["u-a1"]);
        expect(store.getFaction("u-a2")!.supersededBy).toBe("u-a1");
        // 要换下的那一份不存在：照常存成新的
        store.saveFaction("u-c", rec("丙"), "Carol", "u-gone");
        expect(store.listFactions().map((f) => f.id)).toEqual(["u-a1", "u-c"]);
    });
    it("收录、取消收录；没有这一份返回 false", () => {
        const store = new GameStore(":memory:");
        store.saveFaction("u-a", rec("甲"), "Alice");
        expect(store.setFactionAdopted("u-a", true)).toBe(true);
        expect(store.getFaction("u-a")!.adopted).toBe(true);
        expect(store.setFactionAdopted("u-a", false)).toBe(true);
        expect(store.getFaction("u-a")!.adopted).toBe(false);
        expect(store.setFactionAdopted("u-none", true)).toBe(false);
    });
    it("图：存、取；同一个文件名只存一份", () => {
        const store = new GameStore(":memory:");
        store.saveArt("aa.webp", bytes(1));
        store.saveArt("aa.webp", bytes(9));
        expect([...store.getArt("aa.webp")!]).toEqual([1, 2, 3]);
        expect(store.hasArt("aa.webp")).toBe(true);
        expect(store.getArt("bb.webp")).toBeNull();
        expect(store.countArt()).toBe(1);
    });
    it("删除：这一份和它以前的各版都删；没人用的图一起删，别的派系还在用的图留着", () => {
        const store = new GameStore(":memory:");
        for (const [file, n] of [["old.webp", 1], ["new.webp", 2], ["shared.webp", 3]] as const) store.saveArt(file, bytes(n));
        store.saveFaction("u-a1", rec("甲", "old.webp"), "Alice");
        store.saveFaction("u-a2", rec("甲", "shared.webp"), "Alice", "u-a1");
        store.saveFaction("u-a3", rec("甲", "new.webp"), "Alice", "u-a2");
        store.saveFaction("u-b", rec("乙", "shared.webp"), "Bob");
        expect(store.deleteFaction("u-a3")).toEqual({ records: 3, art: 2 });
        expect(store.listFactions().map((f) => f.id)).toEqual(["u-b"]);
        expect(store.getFaction("u-a1")).toBeNull();
        expect(store.hasArt("old.webp")).toBe(false);
        expect(store.hasArt("new.webp")).toBe(false);
        expect(store.hasArt("shared.webp")).toBe(true);
        // 没有这一份：什么都不删
        expect(store.deleteFaction("u-a3")).toEqual({ records: 0, art: 0 });
        expect(store.deleteFaction("u-b")).toEqual({ records: 1, art: 1 });
        expect(store.countArt()).toBe(0);
    });
    it("刚传上来、还没有记录用的图：删别的派系时不会被顺带删掉", () => {
        const store = new GameStore(":memory:");
        store.saveArt("fresh.webp", bytes(1));
        store.saveFaction("u-a", rec("甲"), "Alice");
        store.deleteFaction("u-a");
        expect(store.hasArt("fresh.webp")).toBe(true);
    });

    it("修改记录：新的在前；名单里不带记录内容，单独读一条才有；能翻页；超过上限去掉最老的", () => {
        const store = new GameStore(":memory:");
        expect(store.logFaction({ action: "create", by: "Alice", factionId: "u-a1", name: "甲", record: rec("甲") })).toBe(1);
        store.logFaction({ action: "edit", by: "Bob", factionId: "u-a2", name: "甲改", previous: "u-a1", record: rec("甲改") });
        store.logFaction({ action: "adopt", by: "", factionId: "u-a2", name: "甲改" });
        store.logFaction({ action: "delete", by: "Carol", factionId: "u-a2", name: "甲改", removed: { records: 2, art: 1 }, record: rec("甲改") });
        const list = store.listFactionLog(10);
        expect(list.map((e) => [e.seq, e.action, e.by, e.factionId])).toEqual([[4, "delete", "Carol", "u-a2"], [3, "adopt", "", "u-a2"], [2, "edit", "Bob", "u-a2"], [1, "create", "Alice", "u-a1"]]);
        expect(list[0]).toEqual({ seq: 4, at: expect.any(String), action: "delete", by: "Carol", factionId: "u-a2", name: "甲改", removed: { records: 2, art: 1 } });
        expect(list[2].previous).toBe("u-a1");
        expect(list.some((e) => "record" in e)).toBe(false);
        expect(store.getFactionLog(4)!.record).toEqual(rec("甲改"));
        expect("record" in store.getFactionLog(3)!).toBe(false);
        expect(store.getFactionLog(99)).toBeNull();
        // 翻页
        expect(store.listFactionLog(2).map((e) => e.seq)).toEqual([4, 3]);
        expect(store.listFactionLog(2, 3).map((e) => e.seq)).toEqual([2, 1]);
        // 只留最新的 3 条
        store.logFaction({ action: "create", by: "", factionId: "u-b", name: "乙" }, 3);
        expect(store.listFactionLog(10).map((e) => e.seq)).toEqual([5, 4, 3]);
    });
    it("删掉派系，它的修改记录还在", () => {
        const store = new GameStore(":memory:");
        store.saveFaction("u-a", rec("甲"), "Alice");
        store.logFaction({ action: "create", by: "Alice", factionId: "u-a", name: "甲", record: rec("甲") });
        store.deleteFaction("u-a");
        expect(store.listFactionLog(10)).toHaveLength(1);
    });
});

describe("GameStore：做过了没有（meta，M7-3）", () => {
    const rec = (name: string) => ({ v: 1, name, art: null });
    it("读、写、改", () => {
        const store = new GameStore(":memory:");
        expect(store.getMeta("x")).toBeNull();
        store.setMeta("x", "1");
        expect(store.getMeta("x")).toBe("1");
        store.setMeta("x", "2");
        expect(store.getMeta("x")).toBe("2");
    });
    it("transaction 里套着存派系（saveFaction 自己也开事务）：一起做成；中途出错一起撤回", () => {
        const store = new GameStore(":memory:");
        store.transaction(() => {
            store.saveFaction("u-a", rec("甲"), "Alice");
            store.setMeta("done", "yes");
        });
        expect(store.listFactions()).toHaveLength(1);
        expect(() => store.transaction(() => {
            store.saveFaction("u-b", rec("乙"), "Bob");
            store.setMeta("done", "again");
            throw new Error("中途出错");
        })).toThrow("中途出错");
        expect(store.listFactions().map((f) => f.id)).toEqual(["u-a"]);
        expect(store.getMeta("done")).toBe("yes");
        // 出错以后还能接着用
        store.saveFaction("u-c", rec("丙"), "Carol");
        expect(store.listFactions()).toHaveLength(2);
    });
});

describe("GameStore：房间聊天与仅自己可见的私密笔记", () => {
    it("聊天记录按 seq 存取，支持旁观标记与批量转存，删掉对局时一并清理", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        store.saveChats("ABCDE", [
            { seq: 1, seat: null, sender: "Alice", text: "等一下开", at: "2026-12-22T03:00:00.000Z" },
        ]);
        store.appendChat("ABCDE", { seq: 2, seat: 0, sender: "Alice", text: "开始了", at: "2026-12-22T03:01:00.000Z" }, "acc-a");
        store.appendChat("ABCDE", { seq: 3, seat: null, spectator: true, sender: "Carol", text: "来围观", at: "2026-12-22T03:02:00.000Z" }, "acc-c");

        expect(store.loadChat("ABCDE")).toEqual([
            { seq: 1, seat: null, sender: "Alice", text: "等一下开", at: "2026-12-22T03:00:00.000Z" },
            { seq: 2, seat: 0, sender: "Alice", text: "开始了", at: "2026-12-22T03:01:00.000Z" },
            { seq: 3, seat: null, spectator: true, sender: "Carol", text: "来围观", at: "2026-12-22T03:02:00.000Z" },
        ]);
        expect(store.loadChat("ZZZZZ")).toEqual([]);

        store.deleteGame("ABCDE");
        expect(store.loadChat("ABCDE")).toEqual([]);
    });

    it("私密笔记按 (房间码, 账户) 严格隔离，互不可见；清空不留记录，删局一并清理", () => {
        const store = new GameStore(":memory:");
        store.createGame("ABCDE", options, "seed-1", seats);
        expect(store.getRoomNote("ABCDE", "acc-alice")).toBe("");

        store.setRoomNote("ABCDE", "acc-alice", "先抢工程能力板块，防 Bob 组城");
        store.setRoomNote("ABCDE", "acc-bob", "留 4 工具第 2 轮升学校");
        store.setRoomNote("OTHER", "acc-alice", "另一局的笔记");

        expect(store.getRoomNote("ABCDE", "acc-alice")).toBe("先抢工程能力板块，防 Bob 组城");
        expect(store.getRoomNote("ABCDE", "acc-bob")).toBe("留 4 工具第 2 轮升学校");
        expect(store.getRoomNote("ABCDE", "acc-carol")).toBe("");
        expect(store.getRoomNote("OTHER", "acc-alice")).toBe("另一局的笔记");

        // 更新与清空
        store.setRoomNote("ABCDE", "acc-bob", "");
        expect(store.getRoomNote("ABCDE", "acc-bob")).toBe("");

        store.deleteGame("ABCDE");
        expect(store.getRoomNote("ABCDE", "acc-alice")).toBe("");
        expect(store.getRoomNote("OTHER", "acc-alice")).toBe("另一局的笔记");
    });

    it("超时提醒开关与分钟数随对局存档持久化，默认开启 3 分钟", () => {
        const store = new GameStore(":memory:");
        store.createGame("DEF01", options, "seed-1", seats);
        expect(store.timeoutConfig("DEF01")).toEqual({ enabled: true, minutes: 3 });

        store.createGame("CUS02", options, "seed-2", seats, true, false, 10);
        expect(store.timeoutConfig("CUS02")).toEqual({ enabled: false, minutes: 10 });

        store.createGame("CUS03", options, "seed-3", seats, true, true, 5);
        expect(store.timeoutConfig("CUS03")).toEqual({ enabled: true, minutes: 5 });
    });

    it("games.steps、last_move_at 与 outcome 缓存随走步/撤销原子维护，并支持老库一次性回填", () => {
        const dir = mkdtempSync(join(tmpdir(), "aoi-store-v7-"));
        const dbFile = join(dir, "aoi.sqlite");
        try {
            const store1 = new GameStore(dbFile);
            store1.createGame("STP01", options, "seed-1", seats);
            expect(store1.getGameRow("STP01")).toMatchObject({
                code: "STP01",
                steps: 0,
                lastMoveAt: null,
                outcomeSteps: -1,
                outcomeStatus: null,
                outcomeJson: null,
            });

            store1.appendMove("STP01", 1, 1, pick);
            store1.appendMove("STP01", 2, 0, pass);
            const afterTwo = store1.getGameRow("STP01")!;
            expect(afterTwo.steps).toBe(2);
            expect(afterTwo.lastMoveAt).not.toBeNull();

            store1.saveOutcome("STP01", 2, "playing", JSON.stringify({ status: "playing" }));
            expect(store1.listGamesByCodes(["STP01", "NOPE"])).toHaveLength(1);
            expect(store1.getGameRow("STP01")).toMatchObject({
                steps: 2,
                outcomeSteps: 2,
                outcomeStatus: "playing",
            });

            store1.removeLastMove("STP01", 2);
            expect(store1.getGameRow("STP01")!.steps).toBe(1);
            expect(store1.getGameRow("STP01")!.lastMoveAt).not.toBeNull();
            store1.removeLastMove("STP01", 1);
            expect(store1.getGameRow("STP01")!.steps).toBe(0);
            expect(store1.getGameRow("STP01")!.lastMoveAt).toBeNull();

            // 模拟老存档升级：写入一步后把 games.steps 清零并删掉回填标记，重开库时自动一次性回填
            store1.appendMove("STP01", 1, 1, pick);
            store1.db.prepare("UPDATE games SET steps = 0, last_move_at = NULL WHERE code = 'STP01'").run();
            store1.db.prepare("DELETE FROM meta WHERE key = 'games-steps-filled'").run();
            store1.db.close();

            const store2 = new GameStore(dbFile);
            const restored = store2.getGameRow("STP01")!;
            expect(restored.steps).toBe(1);
            expect(restored.lastMoveAt).not.toBeNull();
            expect(store2.getMeta("games-steps-filled")).toBe("1");
            store2.db.close();
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});
