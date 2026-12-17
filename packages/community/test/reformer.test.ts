// 改造家（M7-12）：拆开一座建筑，两座留在同一格。
// 规则出处：《DIY种族202612》第 1 页"改造家"；三处裁定是秋源 12-17 定的（见 factions/reformer.ts 开头的注释）。
import { beforeAll, describe, expect, it } from "vitest";
import {
    applyMove, largestArea, leechAmounts, neighbors, geometryOf, updateCities, validateMove,
    type GameState, type HexId, type Seat, type Structure,
} from "@aoi/engine/aoi";
import { registerCommunity } from "../src/index.ts";
import { answerAll, placeAll, rowOf, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

beforeAll(() => registerCommunity());

/** 改造家和哥布林开一局（固定组合），开局摆完、决策回应完 */
function start(): GameState {
    return answerAll(placeAll(setsGame(["c-reformer", "goblins"])).state).state;
}

/** 在这一格上放两座建筑（第一座 + second），模拟"已经拆过" */
function stacked(state: GameState, hex: HexId, owner: Seat, a: Structure["type"], b: Structure["type"]): GameState {
    const city = state.hexes[hex].structure?.city ?? null;
    const first: Structure = { owner, type: a, neutral: false, annex: false, city };
    const second: Structure = { owner, type: b, neutral: false, annex: false, city };
    return { ...state, hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], terrain: state.players[owner].homeTerrain, structure: first, second } } };
}

/** 摆一个只属于自己的局面：rowOf 的 4 格删干净，改成自己的家园地形，轮到改造家 */
function board(state: GameState): { state: GameState; seat: Seat; row: HexId[] } {
    const row = rowOf(state);
    const seat = seatOf(state, "c-reformer");
    let next = state;
    for (const id of Object.keys(next.hexes)) {
        const h = next.hexes[id];
        if (h.structure !== null && (h.structure.owner === seat || row.includes(id))) {
            next = { ...next, hexes: { ...next.hexes, [id]: { ...h, structure: null, second: undefined } } };
        }
    }
    next = turnOf(withPlayer(next, seat, { coins: 40, tools: 20 }), seat);
    return { state: next, seat, row };
}

const splitMove = (hex: HexId) => ({ t: "factionAction" as const, action: "split", args: { hex } });

describe("改造家", () => {
    it("开局：工程 2 级", () => {
        const state = start();
        const seat = seatOf(state, "c-reformer");
        expect(state.players[seat].science.engineering).toBe(2);
    });

    it("拆宫殿：两座行会留在同一格，规划板上的数对得上", () => {
        const base = board(start());
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "palace");
        const palace = state.players[base.seat].buildingsLeft.palace;
        const guilds = state.players[base.seat].buildingsLeft.guild;

        const after = applyMove(state, base.seat, splitMove(hex)).state;
        const h = after.hexes[hex];
        expect(h.structure?.type).toBe("guild");
        expect(h.second?.type).toBe("guild");
        expect(after.players[base.seat].buildingsLeft).toEqual({
            ...state.players[base.seat].buildingsLeft,
            palace: palace + 1, // 宫殿放回规划板
            guild: guilds - 2, // 两座行会从规划板上拿走
        });
    });

    it("拆开算主行动：拆完这一回合不能再做别的（再拆一次会被拦）", () => {
        const base = board(start());
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "palace");
        expect(validateMove(state, base.seat, splitMove(hex))).toBeNull();
        const after = applyMove(state, base.seat, splitMove(hex)).state;
        expect(after.turn?.mainActionDone).toBe(true);
        // 同一格不能再拆，换一格也不能（这回合的主行动已经用掉了）
        expect(validateMove(after, base.seat, splitMove(hex))).not.toBeNull();
    });

    it("拆过的格子永久不能升级", () => {
        const base = board(start());
        const hex = base.row[0];
        const state = stacked(base.state, hex, base.seat, "guild", "workshop");
        expect(validateMove(state, base.seat, { t: "upgrade", hex, to: "school" })).toBe("cannot-upgrade");
    });

    it("规划板上没有要拆出来的建筑时不能拆（行会只剩 1 座，拆不出 2 座）", () => {
        const base = board(start());
        const hex = base.row[0];
        const state = withPlayer(withStructure(base.state, hex, base.seat, "palace"), base.seat, {
            buildingsLeft: { workshop: 9, guild: 1, school: 3, university: 1, palace: 0 },
        });
        expect(() => applyMove(state, base.seat, splitMove(hex))).toThrow();
    });

    it("组城：拆过的格子两座各算 1 座（3 座工坊 + 一个拆过的格子 = 5 座）", () => {
        const base = board(start());
        let state = base.state;
        base.row.slice(0, 3).forEach((hex) => { state = withStructure(state, hex, base.seat, "workshop"); });
        state = stacked(state, base.row[3], base.seat, "guild", "guild");
        const after = updateCities(state, base.seat).state;
        expect(after.cities).toHaveLength(1);
        expect(after.cities[0].hexes).toHaveLength(4);
        // 两座都归进这座城
        expect(after.hexes[base.row[3]].structure?.city).toBe(0);
        expect(after.hexes[base.row[3]].second?.city).toBe(0);
    });

    it("终局连片：拆过的格子算两块地", () => {
        const base = board(start());
        let state = base.state;
        state = withStructure(state, base.row[0], base.seat, "workshop");
        state = stacked(state, base.row[1], base.seat, "workshop", "workshop");
        expect(largestArea(state, base.seat)).toBe(3);
    });

    it("吸能：邻格拆过的两座，能量值加起来（这一格算一块地）", () => {
        const base = board(start());
        const geo = geometryOf(base.state);
        const mine = base.row[0];
        const theirs = neighbors(geo, mine)[0];
        const goblin = seatOf(base.state, "goblins");
        let state = stacked(base.state, mine, base.seat, "guild", "school");
        state = withStructure(state, theirs, goblin, "workshop");
        const amounts = leechAmounts(state, goblin, theirs);
        expect(amounts).toEqual([{ seat: base.seat, power: 4 }]); // 行会 2 + 学校 2
    });

    it("大学拆成学校：排一张选能力板块的决策", () => {
        const base = board(start());
        const hex = base.row[0];
        const state = withStructure(base.state, hex, base.seat, "university");
        const after = applyMove(state, base.seat, splitMove(hex)).state;
        expect(after.hexes[hex].structure?.type).toBe("school");
        expect(after.hexes[hex].second?.type).toBe("workshop");
        expect(after.pending[0]?.kind).toBe("competency");
    });

    it("拆带附楼的宫殿：附楼留在原来那座，拆出来的第二座不挂附楼（一格只有一个附楼）", () => {
        const base = board(start());
        const hex = base.row[0];
        const state = withPlayer(withStructure(base.state, hex, base.seat, "palace", { annex: true }), base.seat, { annexes: 1 });
        const after = applyMove(state, base.seat, splitMove(hex)).state;
        expect(after.hexes[hex].structure?.annex).toBe(true);
        expect(after.hexes[hex].second?.annex).toBe(false);
        // 这一格已经有一个附楼了，手上还有附楼也放不上去（下一回合，主行动没被拆分占掉）
        const nextTurn = turnOf(after, base.seat);
        expect(validateMove(nextTurn, base.seat, { t: "placeAnnex", hex })).toBe("limit-reached");
    });

    it("拆掉宫殿以后再建一座宫殿：板块不重新抽，建宫殿时的奖励再给一次", () => {
        const base = board(start());
        const seat = base.seat;
        // 手上已经有 17 号宫殿板块（建宫殿时 10 分），宫殿建在这一格，另一格留着行会用来重建
        let state = withPlayer(base.state, seat, {
            palaceTile: 17, coins: 40, tools: 20,
            buildingsLeft: { ...base.state.players[seat].buildingsLeft, palace: 0 }, // 宫殿已经在版图上
        });
        state = withStructure(state, base.row[0], seat, "palace");
        state = withStructure(state, base.row[1], seat, "guild");
        const tiles = state.board.palaceTilesAvailable;
        const vp = state.players[seat].vp;
        // 先把宫殿拆掉：宫殿回到规划板，板块还留在手上
        const split = applyMove(state, seat, splitMove(base.row[0])).state;
        expect(split.players[seat].palaceTile).toBe(17);
        expect(split.hexes[base.row[0]].structure?.type).toBe("guild");
        expect(split.players[seat].buildingsLeft.palace).toBe(1);
        // 下一回合把另一格的行会升成宫殿：板块还在手上，所以不用再选板块，建宫殿的奖励再给一次
        const next = turnOf(split, seat);
        expect(validateMove(next, seat, { t: "upgrade", hex: base.row[1], to: "palace" })).toBeNull();
        const rebuilt = applyMove(next, seat, { t: "upgrade", hex: base.row[1], to: "palace" }).state;
        expect(rebuilt.hexes[base.row[1]].structure?.type).toBe("palace");
        expect(rebuilt.players[seat].vp).toBe(vp + 10);
        expect(rebuilt.pending).toHaveLength(0); // 没有再排"选宫殿板块"的决策
        expect(rebuilt.board.palaceTilesAvailable).toEqual(tiles); // 场上的板块没动
    });
});
