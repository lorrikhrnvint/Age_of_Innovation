// 机械师（DIY）放在河流格上的塔：每人至多 1 座。河流格不在 hexes 里，所以塔单独记在 GameState.towers。
//  - 算城市时，塔当作河流格上的一座建筑：2 点能量值、算 1 格（towerView 把这一格临时补进"算城市用的那份 hexes"）
//  - 塔不阻碍航行、也不阻碍船只停留（船只看自己的位置，完全不看塔）
//  - 移塔不算建造：不发 built 事件、别人不会因为移塔吸到能量
//  - 塔四周的陆地格和它相邻（河流格和陆地格本来就相邻），所以塔能把两岸的建筑连进同一座城市
import { STRUCTURE_POWER } from "./constants.js";
import { modified } from "./extension.js";
import { groupHexes, neighbors } from "./map.js";
import { bridgesFor } from "./beans.js";
import { geometryOf } from "./reach.js";
import type { HexId, HexState, Seat, Structure } from "./types.js";
import type { GameState } from "./types.js";

/** 这一格上有谁的塔（按放下去的先后） */
export function towersOn(state: GameState, hex: HexId): Seat[] {
    return (state.towers ?? []).filter((t) => t.hex === hex).map((t) => t.seat);
}

/** 这位玩家的塔在哪一格（没有就是 undefined） */
export function towerHexOf(state: GameState, seat: Seat): HexId | undefined {
    return (state.towers ?? []).find((t) => t.seat === seat)?.hex;
}

/** 这一格是不是河流格（版图上有、而且是河流） */
export function isRiverHex(state: GameState, hex: HexId): boolean {
    const info = geometryOf(state).byId[hex];
    return info !== undefined && info.river === true;
}

/** 版图上所有的河流格 */
export function riverHexes(state: GameState): HexId[] {
    return geometryOf(state).hexes.filter((h) => h.river).map((h) => h.id).sort();
}

/**
 * 河流格之间"能走过去"的相邻：只看地图上真的挨着的河流格。
 * 船扩 82 版地图 E7、E8 之间那条紫色运河不算：塔不能越过运河（运河是给船走的），
 * 要过到运河另一头的河，只能沿河流绕过去
 */
export function riverNeighbors(state: GameState, hex: HexId): HexId[] {
    const geo = geometryOf(state);
    return neighbors(geo, hex).filter((id) => geo.byId[id]?.river === true).sort();
}

/**
 * 塔能移动到哪几格：沿着河流格走至多 steps 步（运河过不去），停下来的那一格要是空置的河流格
 * （没有别人的塔；自己的塔本来就在原来的格上）
 */
export function towerMoveSpots(state: GameState, seat: Seat, steps = 3): HexId[] {
    const from = towerHexOf(state, seat);
    if (from === undefined) return [];
    const seen = new Set<HexId>([from]);
    let frontier: HexId[] = [from];
    const spots: HexId[] = [];
    for (let step = 0; step < steps; step += 1) {
        const next: HexId[] = [];
        for (const id of frontier) {
            for (const near of riverNeighbors(state, id)) {
                if (seen.has(near)) continue;
                seen.add(near);
                next.push(near);
            }
        }
        frontier = next;
        for (const id of frontier) {
            // 空置：没有别的塔（自己只有 1 座）
            if (towersOn(state, id).length === 0) spots.push(id);
        }
    }
    return [...new Set(spots)].sort();
}

/**
 * 算城市用的那份 hexes：把自己的河流塔补成一个"地形格"，上面的建筑是塔（2 点能量值、算 1 格）。
 * 只用来算城市，不写回局面：城市的成员记在 cities[].hexes 里（河流格的编号也放进去）
 */
export function towerView(
    state: GameState, seat: Seat, hexes: Record<HexId, HexState> = state.hexes, cities = state.cities,
): Record<HexId, HexState> {
    let view = hexes;
    const hex = towerHexOf(state, seat);
    if (hex !== undefined && view[hex] === undefined && isRiverHex(state, hex)) {
        const city = cities.find((c) => c.owner === seat && c.hexes.includes(hex));
        const structure: Structure = {
            owner: seat, type: "tower", neutral: false, annex: false, city: city === undefined ? null : city.id,
        };
        // 地形只是占位：算城市只看结构（不看地形），而且这份 hexes 不会写回局面
        view = { ...view, [hex]: { terrain: state.players[seat].homeTerrain, structure } };
    }
    return modified("virtualCityHexes", state.players[seat], view, { state, seat, cities });
}

/** 塔算几点能量值（和别的塔一样：2） */
export const RIVER_TOWER_POWER = STRUCTURE_POWER.tower;

/**
 * 这几格（都是陆地格）按自己的桥连成的几组：塔被移走以后，城市会不会分成好几块
 * （河水本身不算桥，所以两岸只有靠建筑或桥连着才在同一组）
 */
export function splitLandGroups(state: GameState, seat: Seat, hexes: HexId[]): HexId[][] {
    const geo = geometryOf(state);
    const bridges = bridgesFor(state, seat, geo);
    return groupHexes(hexes, (a, b) => {
        const near = neighbors(geo, a).includes(b);
        if (near) return true;
        return bridges.some((br) => (br.a === a && br.b === b) || (br.a === b && br.b === a));
    });
}
