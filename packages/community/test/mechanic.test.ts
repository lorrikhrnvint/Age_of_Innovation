// 机械师（DIY）：开局少放 1 座工坊、在河流格上放 1 座塔；收入 2 金币 2 能量；
// 特殊行动：把塔沿河流移动至多 3 格；塔算河流格上的 1 座 2 点能量建筑参与组城，
// 从已拿城市奖励片的城把塔移走时可以挑一个聚落移出城市。
import { afterAll, describe, expect, it } from "vitest";
import {
    CITY_TILES, applyBridge, applyMove, applyPowerAction, bridgesFor, bridgesWithin, bridgeOptions, clearFactions, factionActions, factionChoices,
    factionModule, gainPower, geometryOf, getLegalMoves, isAdjacent, isInReach, isRiverHex, neighbors, roundStartHooks, riverHexes, updateCities,
    validateBridge, validateMove, validatePowerAction,
    type CityTileId, type GameState, type HexId, type Move, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { registerCommunity, registerRecord, towerHexOfState, towersOfState, type FactionRecord } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer } from "./helpers.ts";

/** 测试辅助：某河流格直接相邻的河流格（不过运河） */
function riverNeighborsOf(state: GameState, hex: HexId): HexId[] {
    const geo = geometryOf(state);
    return neighbors(geo, hex).filter((n) => geo.byId[n]?.river === true);
}

/** 测试辅助：列出当前局面机械师移塔行动给出的全部合法目标格 */
function moveSpotsOf(state: GameState, seat: Seat): HexId[] {
    const action = factionActions(state, seat).find((a) => a.action === "mechanicTowerMove");
    return (action?.options ?? []).map((o) => (o.args as { hex: HexId }).hex);
}

/** 测试辅助：设置 seat 的河流塔（写入 ext.mechanicTower） */
function withTower(state: GameState, seat: Seat, hex: HexId): GameState {
    return withPlayer(state, seat, { ext: { ...(state.players[seat].ext ?? {}), mechanicTower: hex } });
}

afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 机械师：1 经济学 1 工程学、1 工具、少放 1 座工坊（lateWorkshop）、河流塔 + 收入 2 金币 2 能量 + 移塔 */
const ME: FactionRecord = {
    ...blank("机械师"),
    start: { tools: 1 },
    startScience: { banking: 1, engineering: 1 },
    setup: "lateWorkshop",
    abilities: [{ item: "mechanic", params: {} }],
};

function make(record: FactionRecord): { state: ReturnType<typeof setsGame>; seat: Seat } {
    const id = registerRecord(record);
    const made = setsGame([id, "goblins"]);
    const seat = seatOf(made, id);
    const state = answerAll(placeAll(made).state).state;
    return { state, seat };
}

/** 一格上放一座自己的建筑（地形改成自己的家园地形） */
function place(state: ReturnType<typeof make>["state"], hex: HexId, seat: Seat, type: Structure["type"], city: number | null = null): typeof state {
    const structure: Structure = { owner: seat, type, neutral: false, annex: false, city };
    return {
        ...state,
        hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: state.players[seat].homeTerrain, structure } },
    };
}

/** 找到一格河流：有河上的邻居（走得动）、至少 3 个陆地邻居（好摆建筑） */
function goodRiver(state: ReturnType<typeof make>["state"]): HexId {
    const geo = geometryOf(state);
    const found = riverHexes(state).find((id) => {
        const around = neighbors(geo, id);
        const land = around.filter((n) => state.hexes[n] !== undefined);
        const river = around.filter((n) => geo.byId[n]?.river === true);
        return land.length >= 3 && river.length >= 1;
    });
    if (found === undefined) throw new Error("这张图上没有合适的河流格");
    return found;
}

describe("机械师：开局、收入", () => {
    it("能力文件登记好（城市这一类）", () => {
        const id = registerRecord(ME);
        const module = factionModule(id);
        expect(module?.actions).toBeTypeOf("function");
    });

    it("开局只放 1 座工坊（少放 1 座），所有人放完以后放；再在河流格上放 1 座塔", () => {
        const { state, seat } = make(ME);
        const own = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === "workshop");
        expect(own).toHaveLength(1);
        expect(towersOfState(state)).toHaveLength(1);
        expect(towersOfState(state)[0].seat).toBe(seat);
        expect(isRiverHex(state, towersOfState(state)[0].hex)).toBe(true);
        expect(towerHexOfState(state, seat)).toBe(towersOfState(state)[0].hex);
        // 1 工具、1 经济学 1 工程学
        expect(state.players[seat].tools).toBeGreaterThanOrEqual(1);
        expect(state.players[seat].science.banking).toBe(1);
        expect(state.players[seat].science.engineering).toBe(1);
    });

    it("收入每轮另外给 2 金币、2 点能量", () => {
        const { state, seat } = make(ME);
        const before = state.players[seat];
        const after = roundStartHooks({ ...state, round: 3 }).state.players[seat];
        expect(after.coins).toBe(before.coins + 2);
        // 能量是"往上走 2 格"（不新增指示物）
        expect(after.power).toEqual(gainPower(before.power, 2).bowls);
        expect(after.power).not.toEqual(before.power);
    });
});

describe("机械师：塔参与城市建设", () => {
    it("塔算河流格上的 1 座建筑、2 点能量值：2 行会 + 1 工坊 + 塔 = 7 点，组成城市（河流格算进城里）", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined).slice(0, 3);
        let next = turnOf(state, seat);
        next = place(next, land[0], seat, "guild");
        next = place(next, land[1], seat, "guild");
        next = place(next, land[2], seat, "workshop");
        next = withTower(next, seat, river);
        const settled = updateCities(next, seat).state;
        expect(settled.cities).toHaveLength(1);
        const city = settled.cities[0];
        expect(city.owner).toBe(seat);
        expect(city.hexes).toContain(river);
        for (const hex of land) expect(city.hexes).toContain(hex);
    });

    it("只有塔 + 两座工坊（4 点能量、3 座）不组成城市", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined).slice(0, 2);
        let next = turnOf(state, seat);
        next = place(next, land[0], seat, "workshop");
        next = place(next, land[1], seat, "workshop");
        next = withTower(next, seat, river);
        const settled = updateCities(next, seat).state;
        expect(settled.cities).toHaveLength(0);
    });
});

describe("机械师：特殊行动（移动河流塔）", () => {
    it("能移动到的只有 3 步以内、空置的河流格；移塔不算建造、没有建造记录", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = turnOf(withTower(state, seat, river), seat);
        const spots = moveSpotsOf(next, seat);
        expect(spots.length).toBeGreaterThan(0);
        expect(spots).not.toContain(river);
        for (const hex of spots) expect(isRiverHex(next, hex)).toBe(true);
        // 走得动的那几格都列出来了
        const moves = getLegalMoves(next, seat).filter((m): m is Extract<Move, { t: "factionAction" }> => m.t === "factionAction");
        expect(moves).toHaveLength(spots.length);
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: spots[0] } });
        expect(towerHexOfState(done.state, seat)).toBe(spots[0]);
        expect(done.events.some((e) => e.type === "built")).toBe(false);
        expect(done.state.turn?.builtHexes).toEqual([]);
    });

    it("橙色八边形：一大轮只能移动一次，做完盖叉、同时占掉这次主行动", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = turnOf(withTower(state, seat, river), seat);
        const to = moveSpotsOf(next, seat)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } }).state;
        // 盖叉：specialsUsed 记上派系特殊行动（前端照这个在橙色八边形上盖 x）
        expect(done.players[seat].specialsUsed).toContain("faction");
        // 占主行动：这回合做过主行动了
        expect(done.turn?.mainActionDone).toBe(true);
        const movesThisRound = getLegalMoves(done, seat).filter((m) => m.t === "factionAction");
        expect(movesThisRound).toEqual([]);
        expect(validateMove(done, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: river } })).not.toBeNull();
        // 引擎每轮结束会清空 specialsUsed、主行动标记（这里手动清空，等于新的一大轮）
        const again = {
            ...done,
            players: done.players.map((p) => (p.seat === seat ? { ...p, specialsUsed: [] } : p)),
            turn: done.turn === null ? null : { ...done.turn, mainActionDone: false },
        };
        expect(getLegalMoves(again, seat).some((m) => m.t === "factionAction" && m.action === "mechanicTowerMove")).toBe(true);
    });

    it("塔过不了船扩的运河：运河两头（D10、F10）互为运河，但不算河流上相邻", () => {
        const { state, seat } = make(ME);
        const geo = geometryOf(state);
        expect(geo.canals).toEqual([["D10", "F10"]]);
        // 两头都是河流格，而且地图上并不挨着（所以才要用运河）
        expect(isRiverHex(state, "D10")).toBe(true);
        expect(isRiverHex(state, "F10")).toBe(true);
        expect(neighbors(geo, "D10")).not.toContain("F10");
        // 塔沿河走：运河那一对不算相邻，只能顺河流绕过去
        expect(riverNeighborsOf(state, "D10")).not.toContain("F10");
        expect(riverNeighborsOf(state, "F10")).not.toContain("D10");
        const next = turnOf(withTower(state, seat, "D10"), seat);
        for (const near of riverNeighborsOf(state, "D10")) expect(moveSpotsOf(next, seat)).toContain(near);
        expect(moveSpotsOf(next, seat)).not.toContain("F10");
    });

    it("不能移到陆地格，也不能移到 3 步以外的河流格", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = turnOf(withTower(state, seat, river), seat);
        const land = Object.keys(next.hexes)[0];
        expect(validateMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: land } })).not.toBeNull();
        const far = riverHexes(next).find((id) => !moveSpotsOf(next, seat).includes(id) && id !== river);
        if (far !== undefined) {
            expect(validateMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: far } })).not.toBeNull();
        }
    });

    it("从已经拿过城市奖励片的城把塔移走：挑一簇算在这座城的范围里，其余的脱开城市、能重新参与组城", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined);
        const row = rowOf(state);
        // 城的两个聚落：land[0]、land[1]（离得远的两块）
        let next = turnOf(state, seat);
        next = place(next, row[0], seat, "guild", 0);
        next = place(next, row[1], seat, "guild", 0);
        next = place(next, land[0], seat, "guild", 0);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        next = withTower({
            ...next,
            cities: [{ id: 0, owner: seat, hexes: [row[0], row[1], land[0], river], tile: cityTile }],
        }, seat, river);
        const to = moveSpotsOf(next, seat)[0];
        expect(to).toBeDefined();
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } });
        const ask = done.state.pending[0];
        expect(ask.kind).toBe("faction");
        const clusters = (ask as Extract<typeof ask, { kind: "faction" }>).data as { clusters: HexId[][] };
        expect(clusters.clusters.length).toBeGreaterThanOrEqual(2);
        // 每一簇各是一个选项（"算在这座城的范围里"），没有"不移除"这一项
        const choices = factionChoices(done.state, ask as never);
        expect(choices.length).toBe(clusters.clusters.length);
        const keep = clusters.clusters[0];
        const out = clusters.clusters.slice(1).flat();
        const removed = applyMove(done.state, seat, {
            t: "decide", id: ask.id, choice: { kind: "faction", value: { cluster: 0 } },
        }).state;
        const city = removed.cities.find((c) => c.id === 0);
        expect(city).toBeDefined();
        // 选中的那一簇留在这座城里，城市奖励片不动
        for (const hex of keep) expect(city!.hexes).toContain(hex);
        expect(city!.tile).toBe(cityTile);
        // 其余的脱开城市，以后可以自己重新建城
        for (const hex of out) {
            expect(city!.hexes).not.toContain(hex);
            if (removed.hexes[hex].structure !== null) expect(removed.hexes[hex].structure?.city).toBeNull();
        }
        expect(city!.hexes).not.toContain(river);
    });

    it("只剩一簇：无事发生，这座城照旧留着那块城市奖励片", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const row = rowOf(state);
        let next = turnOf(state, seat);
        for (const hex of row) next = place(next, hex, seat, "guild", 0);
        const cityTile = Object.keys(CITY_TILES)[0] as CityTileId;
        next = withTower({ ...next, cities: [{ id: 0, owner: seat, hexes: [...row, river], tile: cityTile }] }, seat, river);
        const before = next.players[seat].cityTiles.length;
        const to = moveSpotsOf(next, seat)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } });
        // 剩下 4 座行会还连在一起：不弹选项、不重新选片，这座城照旧
        expect(done.state.pending.some((d) => d.kind === "faction" && d.key === "mechanicSettle")).toBe(false);
        expect(done.state.pending.some((d) => d.kind === "cityTile")).toBe(false);
        expect(done.state.players[seat].cityTiles.length).toBe(before);
        const city = done.state.cities.find((c) => c.hexes.includes(row[0]))!;
        expect(city.tile).toBe(cityTile);
        expect(city.hexes).not.toContain(river);
        for (const hex of row) expect(city.hexes).toContain(hex);
    });

    it("塔那座城还没拿城市奖励片：移塔不排“挑一簇”的决策", () => {        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const row = rowOf(state);
        const land = neighbors(geometryOf(state), river).filter((n) => state.hexes[n] !== undefined);
        let next = turnOf(state, seat);
        next = place(next, row[0], seat, "guild", 0);
        next = place(next, row[1], seat, "guild", 0);
        next = place(next, land[0], seat, "guild", 0);
        next = withTower({
            ...next,
            cities: [{ id: 0, owner: seat, hexes: [row[0], row[1], land[0], river], tile: null }],
        }, seat, river);
        const to = moveSpotsOf(next, seat)[0];
        const done = applyMove(next, seat, { t: "factionAction", action: "mechanicTowerMove", args: { hex: to } });
        expect(done.state.pending.some((d) => d.kind === "faction" && d.key === "mechanicSettle")).toBe(false);
        expect(done.state.cities[0].hexes).not.toContain(river);
    });
});


describe("机械师：塔让四周的地形格视为直接相邻、也当可达范围的起点", () => {
    /** 把我自己在版图上的建筑都清掉、航行改成 0 级：可达范围只能从塔那一格算起 */
    function towerOnly(state: GameState, seat: Seat, river: HexId): GameState {
        const hexes = Object.fromEntries(Object.entries(state.hexes).map(([id, h]) => [
            id,
            h.structure?.owner === seat ? { ...h, structure: null } : h,
        ]));
        const cleared = withPlayer({ ...state, hexes }, seat, { sailing: 0 });
        return withTower(cleared, seat, river);
    }

    it("塔所在的河流格，它四周的地形格彼此视为直接相邻（虚拟桥，不算真的桥）", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const geo = geometryOf(state);
        const land = neighbors(geo, river).filter((n) => state.hexes[n] !== undefined);
        const next = withTower(state, seat, river);
        const bridges = bridgesFor(next, seat, geo);
        expect(bridges.some((b) => b.virtual === true)).toBe(true);
        // 四周任意两格地形格都算直接相邻
        expect(isAdjacent(geo, bridges, land[0], land[1])).toBe(true);
        // 没有塔的人不算
        expect(bridgesFor(next, 1 - seat, geo).some((b) => b.virtual === true)).toBe(false);
        // 虚拟桥不是真的桥：不进 state.bridges、组城时不算能量值、不算座数
        expect(next.bridges).toHaveLength(state.bridges.length);
        expect(bridgesWithin(bridges, [river, ...land]).some((b) => b.virtual === true)).toBe(false);
    });

    it("够不够得着从塔那一格算起：航行 0 级、自己没有任何建筑，塔旁边的陆地格也算够得着", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const geo = geometryOf(state);
        const next = towerOnly(state, seat, river);
        const land = neighbors(geo, river).filter((n) => next.hexes[n] !== undefined);
        expect(land.length).toBeGreaterThan(0);
        for (const hex of land) expect(isInReach(next, seat, hex)).toBe(true);
    });

    it("塔挪走以后可达范围跟着变（不是从原来那格算）", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const geo = geometryOf(state);
        const next = towerOnly(state, seat, river);
        const land = neighbors(geo, river).filter((n) => next.hexes[n] !== undefined);
        expect(isInReach(next, seat, land[0])).toBe(true);
        // 塔挪到别的河流格（不在原来那格旁边）：原来那格旁边就不再从塔算起
        const other = riverHexes(next).find((id) => id !== river && !riverNeighborsOf(next, river).includes(id));
        if (other === undefined) throw new Error("这张图上没有第二个河流格");
        const moved = withTower(next, seat, other);
        expect(neighbors(geo, other).includes(land[0])).toBe(false);
        expect(isInReach(moved, seat, land[0])).toBe(false);
    });
});

describe("机械师：河流塔也能当桥的一头（4 能量建桥 / 拆城扩的陆桥）", () => {
    /** 建筑全清、航行 0 级、桥 3 座、手上 10 点能量：可达范围的起点只剩塔 */
    function towerOnlyTurn(state: GameState, seat: Seat, river: HexId): GameState {
        const hexes = Object.fromEntries(Object.entries(state.hexes).map(([id, h]) => [
            id,
            h.structure?.owner === seat ? { ...h, structure: null } : h,
        ]));
        const cleared = withPlayer({ ...state, hexes }, seat, { sailing: 0, bridges: 3, power: [0, 0, 10] });
        return withTower(turnOf(cleared, seat), seat, river);
    }

    it("塔旁边那几格陆地也算桥的一头：自己一座建筑都没有时也列得出来", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const geo = geometryOf(state);
        const near = neighbors(geo, river).filter((n) => state.hexes[n] !== undefined);
        const next = towerOnlyTurn(state, seat, river);
        const options = bridgeOptions(next, seat, true);
        expect(options.length).toBeGreaterThan(0);
        // 至少有一条是从塔旁边架出去的
        expect(options.some((o) => near.includes(o.a) || near.includes(o.b))).toBe(true);
        // 两头都还是陆地格（塔自己那一格是河流格，当不了端点）
        for (const o of options) {
            expect(isRiverHex(next, o.a)).toBe(false);
            expect(isRiverHex(next, o.b)).toBe(false);
        }
        // 塔挪走以后就不再从塔算起了：一格桥都架不出来
        const noTower = withPlayer(next, seat, { ext: {} }); // 把塔这一项从玩家身上拿掉
        expect(bridgeOptions(noTower, seat, true)).toEqual([]);
    });

    it("4 能量建桥：排出来的决策认塔旁边那一格，桥架得成、占掉这次主行动", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const geo = geometryOf(state);
        const near = neighbors(geo, river).filter((n) => state.hexes[n] !== undefined);
        const next = { ...towerOnlyTurn(state, seat, river), options: { ...state.options, ships: true, rebuild: false } };
        expect(validatePowerAction(next, seat, "bridge4")).toBeNull();
        const opened = applyPowerAction(next, seat, "bridge4").state;
        expect(opened.pending[0]).toMatchObject({ kind: "bridge", seat, overLand: true });
        const option = bridgeOptions(opened, seat, true).find((o) => near.includes(o.a));
        expect(option).toBeDefined();
        expect(validateBridge(opened, seat, option!.a, option!.b)).toBeNull();
        const done = applyBridge(opened, seat, option!.a, option!.b).state;
        expect(done.bridges.at(-1)).toMatchObject({ owner: seat, a: option!.a, b: option!.b });
        expect(done.players[seat].bridges).toBe(2);
        expect(done.pending).toEqual([]);
        expect(done.turn?.mainActionDone).toBe(true);
    });

    it("拆城扩的 4 能量陆桥也一样认塔旁边那一格", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const geo = geometryOf(state);
        const near = neighbors(geo, river).filter((n) => state.hexes[n] !== undefined);
        registerCommunity(); // 拆城扩的公共行动是社区板块登记进来的
        const next = { ...towerOnlyTurn(state, seat, river), options: { ...state.options, rebuild: true } };
        expect(validatePowerAction(next, seat, "rebuildBridge4")).toBeNull();
        const opened = applyPowerAction(next, seat, "rebuildBridge4").state;
        expect(opened.pending[0]).toMatchObject({ kind: "bridge", overLand: true });
        expect(bridgeOptions(opened, seat, true).some((o) => near.includes(o.a) || near.includes(o.b))).toBe(true);
    });

    it("付工具建桥（tool = true）不吃河流塔旁边的额外桥头，与 validateToolBridge 口径一致", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = towerOnlyTurn(state, seat, river);
        expect(bridgeOptions(next, seat, true, false).length).toBeGreaterThan(0);
        expect(bridgeOptions(next, seat, true, true)).toEqual([]);
    });

    it("塔自己那一格（河流格）当不了桥的一头", () => {
        const { state, seat } = make(ME);
        const river = goodRiver(state);
        const next = { ...towerOnlyTurn(state, seat, river), options: { ...state.options, ships: true, rebuild: false } };
        const opened = applyPowerAction(next, seat, "bridge4").state;
        const other = bridgeOptions(opened, seat, true)[0].b;
        expect(validateBridge(opened, seat, river, other)).toBe("bad-move");
    });
});
