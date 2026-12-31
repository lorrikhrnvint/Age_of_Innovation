// 武僧（DIY）的能量豆：放在河流格上，让这格河四周的陆地格对放豆的人"视为直接相邻"。
// 实现办法：问相邻时把豆连出来的"虚拟桥"和真的桥放在一起用（isAdjacent 只认两头的那一对格子），
// 所以城市合并、可建造范围这些地方照原来的写法就能算对。虚拟桥不进 state.bridges：
//  - 不算自己的桥（不算收入、不算桥的座数、不算老桥的能量值）
//  - bridgesWithin（组城时每座桥算几点能量值 / 几座建筑）会跳过它们
import { modified } from "./extension.js";
import { neighbors } from "./map.js";
import type { Bridge, GameState, HexId, MapGeometry, Seat } from "./types.js";

/** 这一格河上有谁的豆（按放下去的先后） */
export function beansOn(state: GameState, hex: HexId): Seat[] {
    return (state.beans ?? []).filter((b) => b.hex === hex).map((b) => b.seat);
}

/** 这位玩家把豆放在了哪几格河上 */
export function beanHexes(state: GameState, seat: Seat): HexId[] {
    return (state.beans ?? []).filter((b) => b.seat === seat).map((b) => b.hex).sort();
}

/** 这位玩家一共放了几颗豆 */
export function beanCount(state: GameState, seat: Seat): number {
    return (state.beans ?? []).filter((b) => b.seat === seat).length;
}

/**
 * 这位玩家的豆连出来的虚拟桥：只在河流格上的豆才连陆地（双子精灵放在陆地格上的标记豆不参与）；
 * 相邻的多格带豆河流格视为连通的一整片水域，把它四周的所有陆地格两两连起来。
 * 河流格本身不是建筑、也不进城市，它只让两岸（以及沿河连起来的几格）互相"视为直接相邻"
 */
export function beanLinks(state: GameState, seat: Seat, geo: MapGeometry): Bridge[] {
    const rivers = beanHexes(state, seat).filter((id) => geo.byId[id]?.river === true);
    if (rivers.length === 0) return [];
    const riverSet = new Set(rivers);
    const visited = new Set<HexId>();
    const out: Bridge[] = [];
    for (const start of rivers) {
        if (visited.has(start)) continue;
        // 找出相连的一簇带豆河流格
        const queue: HexId[] = [start];
        visited.add(start);
        const landSet = new Set<HexId>();
        while (queue.length > 0) {
            const cur = queue.shift()!;
            for (const n of neighbors(geo, cur)) {
                const info = geo.byId[n];
                if (info === undefined) continue;
                if (info.river === true) {
                    if (riverSet.has(n) && !visited.has(n)) {
                        visited.add(n);
                        queue.push(n);
                    }
                } else {
                    landSet.add(n);
                }
            }
        }
        const land = [...landSet].sort();
        for (let i = 0; i < land.length; i += 1) {
            for (let j = i + 1; j < land.length; j += 1) out.push({ owner: seat, a: land[i], b: land[j], bean: true });
        }
    }
    return out;
}

/** 问相邻时该用的一组"桥"：自己真的桥 + 豆连出来的虚拟桥 + 派系 virtualBridges 钩子提供的虚拟桥 */
export function bridgesFor(state: GameState, seat: Seat, geo: MapGeometry): Bridge[] {
    const own = state.bridges.filter((b) => b.owner === seat);
    const links = beanLinks(state, seat, geo);
    const base = links.length === 0 ? own : [...own, ...links];
    const virtual = modified("virtualBridges", state.players[seat], [], { state, seat, geo });
    return virtual.length === 0 ? base : [...base, ...virtual];
}
