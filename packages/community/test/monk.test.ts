// 武僧（DIY）：开局不发放工坊、最后放 1 座大学；1 法律学 1 医学、1 本任选颜色的书。
// 不按项目"组成城市拿 1 片城市奖励片"：只有自己最大的一座城市按能量之和每满 7 点拿 1 片，
// 并按 7/14/21/28/35 给五档奖励（建出宫殿板块 8 的宫殿后门槛换成 6/12/18/24/30）。
// 特殊行动（每轮一次）：花 1 本或 2 本书，放同样数量的能量豆到自己的建筑或已有的豆旁边的河流格上。
import { afterAll, describe, expect, it } from "vitest";
import {
    applyMove, clearFactions, factionActions, factionModule, geometryOf, isAdjacent, neighbors, updateCities, validateMove,
    bridgesFor,
    type Decision, type FactionId, type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { beansOfState, registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

const beanHexes = (state: GameState, seat: Seat): HexId[] => beansOfState(state).filter((b) => b.seat === seat).map((b) => b.hex);

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 武僧：1 法律学 1 医学、1 本任选颜色的书写在记录里；开局变体 lateUniversity + 主城能量拿片与五档奖励 + 花书放河流能量豆 */
const MONK: FactionRecord = {
    ...blank("武僧"),
    start: { books: 1 },
    startScience: { law: 1, medicine: 1 },
    setup: "lateUniversity",
    abilities: [
        { item: "monkMainCity", params: {} },
        { item: "riverBeans", params: {} },
    ],
};

/** 对照组：什么能力都没有 */
const PLAIN: FactionRecord = blank("对照组");

function gameWith(record: FactionRecord): { state: GameState; seat: Seat; id: FactionId } {
    const id = registerRecord(record);
    const made = placeAll(setsGame([id, "goblins"]));
    const seat = seatOf(made.state, id);
    const state = answerAll(made.state).state;
    return { state, seat, id };
}

const game = () => gameWith(MONK);

/** 从 F8 开始走 n 块连着的陆地（广度优先，只走陆地格：河流格不在 state.hexes 里） */
function line(state: GameState, n: number): HexId[] {
    const geo = geometryOf(state);
    const out: HexId[] = ["F8"];
    for (let i = 0; i < out.length && out.length < n; i += 1) {
        for (const near of neighbors(geo, out[i])) {
            if (out.length >= n) break;
            if (state.hexes[near] === undefined || out.includes(near)) continue;
            out.push(near);
        }
    }
    if (out.length < n) throw new Error(`走不出 ${n} 块连着的陆地`);
    return out;
}

/** 在场上一排格子上摆自己的建筑（annexAt 里写了下标的带附楼；先把这排改成自己的家园地形，免得和原生地形打架） */
function buildings(state: GameState, seat: Seat, hexes: HexId[], types: ("workshop" | "guild" | "school" | "university" | "monument")[], annexAt: number[] = []): GameState {
    let next = clearMine(state, seat);
    const home = next.players[seat].homeTerrain;
    next = { ...next, hexes: { ...next.hexes, ...Object.fromEntries(hexes.map((id) => [id, { ...next.hexes[id], terrain: home }])) } };
    types.forEach((type, i) => {
        next = withStructure(next, hexes[i], seat, type, { annex: annexAt.includes(i) });
    });
    return next;
}

/** 把自己版图上的建筑都拿走（开局放的大学、工坊等），测试里自己摆 */
function clearMine(state: GameState, seat: Seat): GameState {
    let next = state;
    for (const [id, h] of Object.entries(state.hexes)) {
        if (h.structure !== null && h.structure.owner === seat) next = { ...next, hexes: { ...next.hexes, [id]: { ...next.hexes[id], structure: null } } };
    }
    return { ...next, cities: next.cities.filter((c) => c.owner !== seat) };
}

/** 让能力看一眼现在的局面（真跑一次"自己动过以后"） */
function look(state: GameState, seat: Seat, id: FactionId): GameState {
    const module = factionModule(id);
    if (module?.afterMove === undefined) throw new Error("武僧没有 afterMove");
    return module.afterMove(state, seat, { actor: seat, move: { t: "pass", bonusTile: null } as never, events: [] }).state;
}

const cityTileDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d): d is Extract<Decision, { kind: "cityTile" }> => d.kind === "cityTile" && d.seat === seat);
const competencyDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d) => d.kind === "competency" && d.seat === seat);
const bookDecisions = (state: GameState, seat: Seat) =>
    state.pending.filter((d): d is Extract<Decision, { kind: "bookColor" }> => d.kind === "bookColor" && d.seat === seat);

/** 组一座城（四座带附楼的工坊 8 点，够 7 点），并让能力看一眼 */
function cityOf8(state: GameState, seat: Seat, id: FactionId): GameState {
    const row = line(state, 4);
    const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
    return look(updateCities(built, seat).state, seat, id);
}

describe("武僧：开局", () => {
    it("蛇形顺序里不放工坊，所有人放完以后放 1 座大学", () => {
        const { state, seat } = game();
        const p = state.players[seat];
        const workshops = Object.keys(state.hexes).filter((hex) => state.hexes[hex].structure?.owner === seat && state.hexes[hex].structure?.type === "workshop");
        expect(workshops).toHaveLength(0); // 蛇形顺序里一座工坊都没放
        expect(p.buildingsLeft.workshop).toBeGreaterThanOrEqual(2);
        expect(p.buildingsLeft.university).toBe(0); // 大学放出去了
        const universities = Object.keys(state.hexes).filter((hex) => state.hexes[hex].structure?.owner === seat && state.hexes[hex].structure?.type === "university");
        expect(universities).toHaveLength(1);
    });

    it("1 法律学 1 医学、1 本任选颜色的书", () => {
        const { state, seat } = game();
        const p = state.players[seat];
        expect(p.science.law).toBeGreaterThanOrEqual(1);
        expect(p.science.medicine).toBeGreaterThanOrEqual(1);
        expect(Object.values(p.books).reduce((a, b) => a + b, 0)).toBe(1);
    });

    it("开局设置时放出来的大学同样送 1 块能力板块", () => {
        const id = registerRecord(MONK);
        const placed = placeAll(setsGame([id, "goblins"])).state;
        const seat = seatOf(placed, id);
        const decision = placed.pending.find((d): d is Extract<Decision, { kind: "competency" }> => d.kind === "competency" && d.seat === seat);
        expect(decision).toBeDefined();
        const state = answerAll(placed).state;
        expect(state.players[seat].competencies).toHaveLength(1);
        // 开局没放大学的派系不会多这一块
        const plain = registerRecord(PLAIN);
        const other = answerAll(placeAll(setsGame([plain, "goblins"])).state).state;
        expect(other.players[seatOf(other, plain)].competencies).toHaveLength(0);
    });
});

describe("武僧：不按城市拿城市奖励片", () => {
    it("同样的四座建筑组城：普通派系会排“选城市板块”，武僧不排", () => {
        const { state, seat, id } = game();
        const row = line(state, 4);
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
        const after = updateCities(built, seat).state;
        expect(cityTileDecisions(after, seat)).toHaveLength(0);
        expect(after.cities.filter((c) => c.owner === seat && c.hexes.length >= 4)).toHaveLength(1);

        const plain = gameWith(PLAIN);
        const plainRow = line(plain.state, 4);
        const plainBuilt = buildings(plain.state, plain.seat, plainRow, ["workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3]);
        expect(cityTileDecisions(updateCities(plainBuilt, plain.seat).state, plain.seat)).toHaveLength(1);
        void id;
    });
});

describe("武僧：这片城市的能量给城市奖励片和五档奖励", () => {
    it("8 点：1 片城市奖励片 + 第 1 档（1 本任选颜色的书）", () => {
        const { state, seat, id } = game();
        const looked = cityOf8(state, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(1);
        expect(bookDecisions(looked, seat)).toHaveLength(1);
        // 拿 1 本书以后书多 1 本
        const d = bookDecisions(looked, seat)[0];
        const before = looked.players[seat].books.law ?? 0;
        const done = applyMove(looked, seat, { t: "decide", id: d.id, choice: { kind: "bookColor", books: { law: d.count } } }).state;
        expect(done.players[seat].books.law).toBe(before + 1);
    });

    it("14 点：2 片 + 第 2 档（1 块能力板块）", () => {
        const { state, seat, id } = game();
        const row = line(state, 7);
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3, 4, 5, 6]);
        const looked = look(updateCities(built, seat).state, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(2);
        expect(bookDecisions(looked, seat)).toHaveLength(1);
        expect(competencyDecisions(looked, seat)).toHaveLength(1);
    });

    it("28 点：4 片 + 前四档（书、2 块能力板块、5 分）", () => {
        const { state, seat, id } = game();
        const row = line(state, 14);
        const built = buildings(state, seat, row, Array.from({ length: 14 }, () => "workshop" as const), row.map((_, i) => i));
        const before = built.players[seat].vp;
        const looked = look(updateCities(built, seat).state, seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(4);
        expect(bookDecisions(looked, seat)).toHaveLength(1);
        expect(competencyDecisions(looked, seat)).toHaveLength(2);
        expect(looked.players[seat].vp).toBe(before + 5);
    });

    it("连着看两次不会重复排、重复发档位", () => {
        const { state, seat, id } = game();
        const once = cityOf8(state, seat, id);
        const twice = look(once, seat, id);
        expect(cityTileDecisions(twice, seat)).toHaveLength(1);
        expect(bookDecisions(twice, seat)).toHaveLength(1);
    });

    it("先发的城锁定：后来另一座城长得更大，还是只按锁定的那片算", () => {
        const { state, seat, id } = game();
        // 先做出第一片城（8 点，主城锁定成它）
        const looked = cityOf8(state, seat, id);
        const first = looked.cities.filter((c) => c.owner === seat).map((c) => c.id).sort()[0];
        expect(first).toBeDefined();
        // 隔开几格再摆 7 座带附楼的工坊（14 点）：它单独成为第二座城，能量比第一片大
        const row = line(looked, 14).slice(7);
        let built = looked;
        const home = built.players[seat].homeTerrain;
        built = { ...built, hexes: { ...built.hexes, ...Object.fromEntries(row.map((h) => [h, { ...built.hexes[h], terrain: home }])) } };
        for (const h of row) built = withStructure(built, h, seat, "workshop", { annex: true });
        const merged = updateCities(built, seat).state;
        expect(merged.cities.filter((c) => c.owner === seat).length).toBe(2);
        const again = look(merged, seat, id);
        // 主城还是第一片：城市奖励片还是 1 片、档位还是第 1 档
        expect(cityTileDecisions(again, seat)).toHaveLength(1);
        expect(bookDecisions(again, seat)).toHaveLength(1);
        const rows = factionModule(id)?.status?.(again.players[seat]) ?? [];
        expect(rows[0].value).toContain(`第 ${first} 号城市`);
        expect(rows[2].value).toContain("已发 1 档");
    });

    it("卡片上写清这片城市的能量、应得片数和五档进度", () => {
        const { state, seat, id } = game();
        const looked = cityOf8(state, seat, id);
        const rows = factionModule(id)?.status?.(looked.players[seat]) ?? [];
        expect(rows[0].value).toContain("8");
        expect(rows[0].value).toContain("7");
        expect(rows[1].value).toContain("应得 1 片");
        expect(rows[2].value).toContain("已发 1 档");
    });
});

describe("武僧：建出宫殿板块 8 的宫殿以后门槛换成 6", () => {
    const withPalace8 = (state: GameState, seat: Seat): GameState => {
        const p = state.players[seat];
        return withPlayer(state, seat, { palaceTile: 8, buildingsLeft: { ...p.buildingsLeft, palace: 0 } });
    };

    it("12 点：2 片 + 第 2 档；五档门槛换成 6、12、18、24、30", () => {
        const { state, seat, id } = game();
        const row = line(state, 6);
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3, 4, 5]);
        const looked = look(withPalace8(updateCities(built, seat).state, seat), seat, id);
        expect(cityTileDecisions(looked, seat)).toHaveLength(2);
        expect(bookDecisions(looked, seat)).toHaveLength(1);
        expect(competencyDecisions(looked, seat)).toHaveLength(1);
        const rows = factionModule(id)?.status?.(looked.players[seat]) ?? [];
        expect(rows[0].value).toContain("6");
    });

    it("已经拿了 1 片：按 6 点重算，补足差的 1 片", () => {
        const { state, seat, id } = game();
        const row = line(state, 6);
        const built = buildings(state, seat, row, ["workshop", "workshop", "workshop", "workshop", "workshop", "workshop"], [0, 1, 2, 3, 4, 5]);
        const withTile = withPlayer(withPalace8(updateCities(built, seat).state, seat), seat, { cityTiles: ["coins"] });
        expect(cityTileDecisions(look(withTile, seat, id), seat)).toHaveLength(1);
    });
});

describe("武僧：特殊行动放能量豆", () => {
    /** 一格河，旁边有自己的建筑（先把那格陆地改成自己的工坊） */
    function beanScene(seed = "community"): { state: GameState; seat: Seat; id: FactionId; river: HexId } {
        const made = gameWith(MONK);
        const geo = geometryOf(made.state);
        let state = clearMine(made.state, made.seat);
        let river: HexId | null = null;
        for (const h of geo.hexes) {
            if (!h.river) continue;
            // 旁边要有空地放工坊，还要有别的河流格（花 2 本书时第 2 颗豆才放得下）
            if (geo.byId[h.id] === undefined) continue;
            if (!neighbors(geo, h.id).some((id) => geo.byId[id]?.river === true)) continue;
            const near = neighbors(geo, h.id).find((id) => state.hexes[id] !== undefined && state.hexes[id].structure === null);
            if (near === undefined) continue;
            river = h.id;
            const home = state.players[made.seat].homeTerrain;
            state = { ...state, hexes: { ...state.hexes, [near]: { ...state.hexes[near], terrain: home } } };
            state = withStructure(state, near, made.seat, "workshop");
            break;
        }
        if (river === null) throw new Error(`找不到旁边有空地的河流格（种子 ${seed}）`);
        return { state: turnOf(withPlayer(state, made.seat, { books: { law: 2, medicine: 0, banking: 0, engineering: 0 } }), made.seat), seat: made.seat, id: made.id, river };
    }

    it("花 1 本书放 1 颗豆：书少 1 本、豆在河上、占掉主行动、以 specialsUsed(\"faction\") 记录已用且可被解锁重置", () => {
        const { state, seat, river } = beanScene();
        const before = state.players[seat];
        const after = applyMove(state, seat, { t: "factionAction", action: "monkBean", args: { hex: river, count: 1 } });
        expect(beanHexes(after.state, seat)).toContain(river);
        expect((after.state.players[seat].books.law ?? 0)).toBe((before.books.law ?? 0) - 1);
        expect(after.state.turn?.mainActionDone).toBe(true);
        expect(after.state.players[seat].specialsUsed).toContain("faction");
        expect(factionActions(after.state, seat).map((a) => a.action)).not.toContain("monkBean");
        // 解锁（Lock Breaker）拿掉 "faction" 叉后，本轮可再次使用
        const withUnlock = turnOf(withPlayer(after.state, seat, { unlocks: 1 }), seat);
        const unlocked = applyMove(withUnlock, seat, { t: "unlock", space: { kind: "special", source: "faction" } }).state;
        expect(unlocked.players[seat].specialsUsed).not.toContain("faction");
        expect(factionActions(unlocked, seat).map((a) => a.action)).toContain("monkBean");
        // 换到自己下一个回合（新的大轮开始清掉"这一轮用过了"）还能再放
        const cleared = factionModule(state.players[seat].faction)!.roundStart!({ ...after.state, pending: [] }, seat).state;
        const again = turnOf(cleared, seat);
        expect(factionActions(again, seat).map((a) => a.action)).toContain("monkBean");
        // 派系八边形坐标挂在 FactionModule.text.spot（改名也不受影响）
        expect(factionModule(state.players[seat].faction)?.text.spot).toEqual({ x: 0.126, y: 0.829, d: 0.195 });
    });

    it("花 2 本书：第 2 颗豆接着挑，两颗都落在河上", () => {
        const { state, seat, river } = beanScene();
        const listed = factionActions(state, seat).find((a) => a.action === "monkBean");
        const two = (listed?.options ?? []).find((o) => (o.args as { hex: HexId; count: number }).hex === river && (o.args as { count: number }).count === 2);
        if (two === undefined) throw new Error("这格河旁边放不下第 2 颗豆，测试的局面挑得不好");
        const after = applyMove(state, seat, { t: "factionAction", action: "monkBean", args: { hex: river, count: 2 } });
        expect((after.state.players[seat].books.law ?? 0)).toBe(0);
        expect(beanHexes(after.state, seat)).toHaveLength(1);
        const ask = after.state.pending.find((d) => d.kind === "faction" && (d as { key?: string }).key === "monkBeanNext");
        expect(ask).toBeDefined();
        const choices = factionModule(state.players[seat].faction)?.choices?.(after.state, seat, ask as never) ?? [];
        expect(choices.length).toBeGreaterThan(0);
        const second = applyMove(after.state, seat, { t: "decide", id: ask!.id, choice: { kind: "faction", value: choices[0].value } }).state;
        expect(beanHexes(second, seat)).toHaveLength(2);
    });

    it("豆上记着付掉的那本书的颜色：花 2 本不同颜色的书，两颗豆各记各的", () => {
        const { state, seat, river } = beanScene();
        // 一手 1 法律 + 1 医学：按学科顺序先付法律，再付医学
        const before = withPlayer(state, seat, { books: { law: 1, medicine: 1, banking: 0, engineering: 0 } });
        const listed = factionActions(before, seat).find((a) => a.action === "monkBean");
        const two = (listed?.options ?? []).find((o) => (o.args as { hex: HexId; count: number }).count === 2);
        if (two === undefined) throw new Error("这格河旁边放不下第 2 颗豆，测试的局面挑得不好");
        const after = applyMove(before, seat, { t: "factionAction", action: "monkBean", args: { hex: river, count: 2 } });
        expect(beansOfState(after.state)[0]?.book).toBe("law");
        const ask = after.state.pending.find((d) => d.kind === "faction" && (d as { key?: string }).key === "monkBeanNext");
        expect(ask).toBeDefined();
        const choices = factionModule(before.players[seat].faction)?.choices?.(after.state, seat, ask as never) ?? [];
        const second = applyMove(after.state, seat, { t: "decide", id: ask!.id, choice: { kind: "faction", value: choices[0].value } }).state;
        expect(beansOfState(second).map((b) => b.book)).toEqual(["law", "medicine"]);
    });

    it("书不够 1 本时列不出来", () => {
        const { state, seat } = beanScene();
        const broke = withPlayer(state, seat, { books: { law: 0, medicine: 0, banking: 0, engineering: 0 } });
        expect(factionActions(broke, seat).map((a) => a.action)).not.toContain("monkBean");
    });

    it("放在离自己建筑和已有的豆都远的河上：走不了", () => {
        const { state, seat } = beanScene();
        const geo = geometryOf(state);
        const far = geo.hexes.filter((h) => h.river).map((h) => h.id).find((id) => !beanHexes(state, seat).includes(id)
            && !neighbors(geo, id).some((near) => state.hexes[near]?.structure?.owner === seat));
        if (far === undefined) throw new Error("没有够远的河");
        expect(validateMove(state, seat, { t: "factionAction", action: "monkBean", args: { hex: far, count: 1 } })).not.toBeNull();
    });
});

describe("武僧：豆让两岸视为直接相邻、并成一片城市", () => {
    it("豆连出来的虚拟桥让河两岸的两格直接相邻", () => {
        const { state, seat } = (() => {
            const made = gameWith(MONK);
            return { state: made.state, seat: made.seat };
        })();
        const geo = geometryOf(state);
        const river = geo.hexes.find((h) => h.river && neighbors(geo, h.id).filter((id) => state.hexes[id]?.terrain !== null && state.hexes[id]?.terrain !== undefined).length >= 2);
        if (river === undefined) throw new Error("找不到两岸都有陆地的河流格");
        const [a, b] = neighbors(geo, river.id).filter((id) => state.hexes[id]?.terrain !== null && state.hexes[id]?.terrain !== undefined);
        const withBean = { ...state, beans: [{ seat, hex: river.id }] };
        expect(isAdjacent(geo, bridgesFor(withBean, seat, geo), a, b)).toBe(true);
        expect(isAdjacent(geo, bridgesFor(state, seat, geo), a, b)).toBe(false);
    });

    it("隔着一格河的两组建筑：放豆以后并成一座城市", () => {
        const { state, seat, id } = game();
        const geo = geometryOf(state);
        // 找一格河，两边各有陆地
        const river = geo.hexes.find((h) => h.river && neighbors(geo, h.id).filter((x) => state.hexes[x] !== undefined).length >= 2);
        if (river === undefined) throw new Error("找不到两岸都有陆地的河流格");
        const lands = neighbors(geo, river.id).filter((x) => state.hexes[x] !== undefined);
        // 两组各 4 座带附楼的工坊（各 8 点），分别贴着河的两边（各自从河边的格子往外走，不跨河）
        const grow = (start: HexId, taken: HexId[]): HexId[] => {
            const out: HexId[] = [start];
            for (let i = 0; i < out.length && out.length < 4; i += 1) {
                for (const near of neighbors(geo, out[i])) {
                    if (out.length >= 4) break;
                    if (state.hexes[near] === undefined || out.includes(near) || taken.includes(near)) continue;
                    out.push(near);
                }
            }
            if (out.length < 4) throw new Error("河两边走不出各 4 格");
            return out;
        };
        const left = grow(lands[0], [lands[1]]);
        const right = grow(lands[1], left);
        let built = clearMine(state, seat);
        const home = built.players[seat].homeTerrain;
        const all = [...new Set([...left, ...right])];
        built = { ...built, hexes: { ...built.hexes, ...Object.fromEntries(all.map((h) => [h, { ...built.hexes[h], terrain: home }])) } };
        for (const h of left) built = withStructure(built, h, seat, "workshop", { annex: true });
        for (const h of right) built = withStructure(built, h, seat, "workshop", { annex: true });
        const before = updateCities(built, seat).state;
        const cityIdOf = (state: GameState, hex: HexId): number | null => state.hexes[hex].structure?.city ?? null;
        const beforeIds = new Set([...left, ...right].map((hex) => cityIdOf(before, hex)));
        // 放豆把两边连起来（走真的特殊行动）
        const ready = turnOf(withPlayer(before, seat, { books: { law: 2, medicine: 0, banking: 0, engineering: 0 } }), seat);
        const after = applyMove(ready, seat, { t: "factionAction", action: "monkBean", args: { hex: river.id, count: 1 } }).state;
        // 原来两边各是一座城（两个不同的编号），放豆以后并成同一座城
        expect(beforeIds.size).toBe(2);
        const afterIds = new Set([...left, ...right].map((hex) => cityIdOf(after, hex)));
        expect(afterIds.size).toBe(1);
        void id;
    });
});
