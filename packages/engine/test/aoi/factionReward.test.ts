// DIY@pyc 第 3a 步：faction.ts 里"派系的组城奖励"那几段挪成共用的 factionReward，只挪地方，什么都不变。
// 这里把挪之前的 factionCityRewards 原样抄一份（oldFactionCityRewards），和现在的逐个情况比：
//  1. factionReward 自己：各种奖励组合，和挪之前那几段算出来的一模一样
//  2. factionCityRewards 整个：所有派系 × 官方 / 强化包 / DIY@洛瑞 / DIY@pyc × 有没有能力板块"建城"、创新板块"老桥"
//     × 队列里有没有"选城市板块" × 有没有城市，返回的局面和事件一模一样
import { describe, it, expect } from "vitest";
import {
    ALL_FACTION_IDS, competencyDef, diyFactionsOf, factionCityRewards, factionOf, factionReward, gainResources, innovationDef,
    type Applied, type Decision, type FactionReward, type GameEvent, type GameState, type PlayerState, type SetupOptions, type Seat,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, withPlayer } from "./fixtures.ts";

// ---------- 挪之前的代码（6dd4675 的 faction.ts，一个字没改） ----------

function afterCityTile(pending: Decision[], cityId: number, decisions: Decision[]): Decision[] {
    const i = pending.findIndex((d) => d.kind === "cityTile" && d.cityId === cityId);
    return [...pending.slice(0, i + 1), ...decisions, ...pending.slice(i + 1)];
}

function oldFactionCityRewards(state: GameState, seat: Seat, cityId: number, id: string): Applied {
    const def = factionOf(state, seat).city ?? {};
    let player = state.players[seat];
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    for (const c of player.competencies) {
        const reward = competencyDef(c)?.city;
        if (reward === undefined) continue;
        const gained = gainResources(player, reward);
        player = gained.player;
        events.push({ type: "resources", seat, delta: reward, reason: "competencyCity" });
        if (gained.bookChoices > 0) decisions.push({ id: `${id}-${c}-books`, seat, kind: "bookColor", count: gained.bookChoices });
    }
    const city = state.cities.find((c) => c.id === cityId);
    for (const i of player.innovations) {
        const reward = innovationDef(i, state.options).bridgeCity;
        if (reward === undefined || city === undefined) continue;
        const n = state.bridges.filter((b) => b.owner === seat && (city.hexes.includes(b.a) || city.hexes.includes(b.b))).length;
        if (n === 0) continue;
        player = { ...player, coins: player.coins + reward.coins * n };
        events.push({ type: "resources", seat, delta: { coins: reward.coins * n }, reason: "innovationCity" });
        for (let k = 0; k < n; k++) decisions.push({ id: `${id}-${i}-${k}`, seat, kind: "scienceLevels", levels: reward.levels });
    }
    if (events.length === 0 && decisions.length === 0 && Object.keys(def).length === 0) return { state, events: [] };
    for (let i = 0; i < (def.levels ?? 0); i++) {
        decisions.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
    }
    if ((def.power ?? 0) > 0) {
        player = gainResources(player, { power: def.power! }).player;
        events.push({ type: "resources", seat, delta: { power: def.power! }, reason: "faction" });
    }
    if (def.spadeAndWorkshop === true) {
        decisions.push({ id: `${id}-spade`, seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true });
    }
    if (def.freeGuild === true) {
        decisions.push(def.schoolGuildVp === undefined
            ? { id: `${id}-guild`, seat, kind: "upgradeWorkshop" }
            : { id: `${id}-guild`, seat, kind: "upgradeWorkshop", schoolVp: def.schoolGuildVp });
    }
    if ((def.books ?? 0) > 0) {
        const books = { books: { gray: def.books! } };
        player = gainResources(player, books).player;
        events.push({ type: "resources", seat, delta: books, reason: "faction" });
        decisions.push({ id: `${id}-books`, seat, kind: "bookColor", count: def.books! });
    }
    return {
        state: {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? player : p)),
            pending: afterCityTile(state.pending, cityId, decisions),
        },
        events,
    };
}

// ---------- 比 ----------

const base = readyGame();
const plains = seatOf(base, "plains");
const swamp = seatOf(base, "swamp");

/**
 * 挪之前 factionCityRewards 里"派系的组城奖励"那几段，单独抄出来（给 1 比）：
 * factionOf 只取得到派系表里有的组合，这里要试任意组合，所以直接传 def
 */
function oldRewardPart(p: PlayerState, def: FactionReward, id: string) {
    const seat = p.seat;
    let player = p;
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    for (let i = 0; i < (def.levels ?? 0); i++) {
        decisions.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
    }
    if ((def.power ?? 0) > 0) {
        player = gainResources(player, { power: def.power! }).player;
        events.push({ type: "resources", seat, delta: { power: def.power! }, reason: "faction" });
    }
    if (def.spadeAndWorkshop === true) {
        decisions.push({ id: `${id}-spade`, seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true });
    }
    if (def.freeGuild === true) {
        decisions.push(def.schoolGuildVp === undefined
            ? { id: `${id}-guild`, seat, kind: "upgradeWorkshop" }
            : { id: `${id}-guild`, seat, kind: "upgradeWorkshop", schoolVp: def.schoolGuildVp });
    }
    if ((def.books ?? 0) > 0) {
        const books = { books: { gray: def.books! } };
        player = gainResources(player, books).player;
        events.push({ type: "resources", seat, delta: books, reason: "faction" });
        decisions.push({ id: `${id}-books`, seat, kind: "bookColor", count: def.books! });
    }
    return { player, events, decisions };
}

describe("factionReward：各种奖励组合，和挪之前算出来的一样", () => {
    it("学科 0、1、3 次 × 书 0、1、2 本 × 能量 0、3 × 铲子和工坊 × 升行会（没有、只升、可以降学校）× 两种能量碗：216 种", () => {
        let n = 0;
        for (const levels of [undefined, 1, 3]) for (const books of [undefined, 1, 2]) for (const power of [undefined, 3])
            for (const spadeAndWorkshop of [undefined, true]) for (const guild of [undefined, "up", "school"] as const) {
                const def: FactionReward = {
                    ...(levels !== undefined ? { levels } : {}), ...(books !== undefined ? { books } : {}), ...(power !== undefined ? { power } : {}),
                    ...(spadeAndWorkshop ? { spadeAndWorkshop } : {}),
                    ...(guild === "up" ? { freeGuild: true } : guild === "school" ? { freeGuild: true, schoolGuildVp: 1 } : {}),
                };
                for (const power of [[0, 0, 0], [3, 5, 4]] as const) {
                    const s = withPlayer(base, plains, { power: [...power] });
                    expect(factionReward(s.players[plains], def, "x-1"), JSON.stringify(def)).toEqual(oldRewardPart(s.players[plains], def, "x-1"));
                    n++;
                }
            }
        expect(n).toBe(3 * 3 * 2 * 2 * 3 * 2);
    });
    it("给的是别的座位的玩家：决定、事件写的是那个座位", () => {
        const { events, decisions } = factionReward(base.players[swamp], { levels: 1, power: 3 }, "y");
        expect(decisions).toEqual([{ id: "y-level-0", seat: swamp, kind: "scienceLevels", levels: 1 }]);
        expect(events).toEqual([{ type: "resources", seat: swamp, delta: { power: 3 }, reason: "faction" }]);
    });
    it("什么都没有：原样返回玩家，没有事件、没有决定", () => {
        const p = base.players[plains];
        expect(factionReward(p, {}, "z")).toEqual({ player: p, events: [], decisions: [] });
    });
});

describe("factionCityRewards：挪之前、挪之后返回的局面和事件一模一样", () => {
    const pyc = diyFactionsOf({ luorui: false, pyc: true })!;
    const both = diyFactionsOf({ luorui: true, pyc: true })!;
    const RULES: Partial<SetupOptions>[] = [
        {}, { enhanced: true }, { diyBalance: true }, { diyBalance: true, diyTiles: true },
        { diyBalance: true, diyTiles: true, diyFactions: pyc }, { diyBalance: true, diyTiles: true, diyFactions: both },
    ];
    it("18 个派系 × 6 种开法 × 能力板块 × 创新板块 × 选城市板块的决定 × 有没有城市", () => {
        let n = 0;
        for (const faction of ALL_FACTION_IDS) for (const rules of RULES)
            for (const competencies of [[], ["cityVpBook"]] as const) for (const innovations of [[], ["ponteVecchio"]] as const)
                for (const tile of [false, true]) for (const cityId of [-1, 7]) {
                    let s: GameState = { ...base, options: { ...base.options, ...rules } };
                    s = withPlayer(s, plains, { faction, competencies: [...competencies], innovations: [...innovations], power: [2, 4, 1] });
                    s = {
                        ...s,
                        cities: cityId < 0 ? s.cities : [...s.cities, { id: cityId, owner: plains, hexes: ["C6"], tile: null }],
                        bridges: [{ owner: plains, a: "C6", b: "D5" }, { owner: swamp, a: "C7", b: "D8" }],
                        pending: [
                            ...(tile ? [{ id: "city-x", seat: plains, kind: "cityTile" as const, cityId, options: ["coins" as const] }] : []),
                            { id: "later", seat: swamp, kind: "leech", from: plains, power: 1, vpCost: 0 },
                        ],
                    };
                    const id = `faction-${s.version}-0`;
                    // 12-15：DIY@洛瑞 的蜥蜴组城改成二选一（cityHomeWorkshop），那个铲子决策多一个 anyHome；别的一模一样
                    const old = oldFactionCityRewards(s, plains, cityId, id);
                    const expected = factionOf(s, plains).cityHomeWorkshop !== true ? old : {
                        ...old,
                        state: { ...old.state, pending: old.state.pending.map((d) => (d.id === `${id}-spade` ? { ...d, anyHome: true } : d)) },
                    };
                    expect(factionCityRewards(s, plains, cityId, id), `${faction} ${JSON.stringify(rules)} ${competencies} ${innovations} ${tile} ${cityId}`)
                        .toEqual(expected);
                    n++;
                }
        expect(n).toBe(18 * 6 * 2 * 2 * 2 * 2);
    });
});
