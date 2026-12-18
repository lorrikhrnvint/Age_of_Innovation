// 评估的第三段：潜力，现在不算分、以后能换成分的东西
import {
    CITY_MIN_BUILDINGS, CITY_MIN_POWER, DISCIPLINES, geometryOf, groupHexes, isAdjacent, structureCount, structurePower,
    type GameState, type HexId, type Seat,
} from "@aoi/engine/aoi";
import { futureRoundVp } from "./roundAhead.js";
import type { PhaseWeights } from "./weights.js";

export interface PotentialParts {
    holdings: number;
    buildings: number;
    tracks: number;
    science: number;
    keys: number;
    city: number;
    /** 以后几轮的回合计分（M9-7） */
    rounds: number;
}

/**
 * 离下一座城市还差多少：还没归入城市的建筑连成的每一片里，能量值够 7 的几成、座数够 4 的几成，取小的那个；
 * 各片里取最大的。0～1
 */
export function cityProgress(state: GameState, seat: Seat): number {
    const free: HexId[] = Object.keys(state.hexes).filter((h) => {
        const s = state.hexes[h].structure;
        return s !== null && s.owner === seat && s.city === null;
    });
    if (free.length === 0) return 0;
    const geo = geometryOf(state);
    const bridges = state.bridges.filter((b) => b.owner === seat);
    let best = 0;
    for (const group of groupHexes(free, (a, b) => isAdjacent(geo, bridges, a, b))) {
        const power = group.reduce((sum, h) => sum + structurePower(state.hexes[h].structure!, state), 0);
        const count = group.reduce((sum, h) => sum + structureCount(state.hexes[h].structure!), 0);
        best = Math.max(best, Math.min(1, power / CITY_MIN_POWER, count / CITY_MIN_BUILDINGS));
    }
    return best;
}

export function potentialParts(state: GameState, seat: Seat, w: PhaseWeights): PotentialParts {
    const p = state.players[seat];
    const v = w.values;
    const books = DISCIPLINES.reduce((sum, d) => sum + p.books[d], 0);
    const holdings = (p.coins * v.coins + p.tools * v.tools + p.scholars * v.scholars + books * v.books
        + p.power[0] * w.powerBowls[0] + p.power[1] * w.powerBowls[1] + p.power[2] * w.powerBowls[2]) * w.holdings;
    const science = DISCIPLINES.reduce((sum, d) => sum + p.science[d], 0);
    let buildings = 0;
    for (const h of Object.values(state.hexes)) {
        const s = h.structure;
        if (s === null || s.owner !== seat) continue;
        buildings += (w.buildings as Record<string, number>)[s.type] ?? 0;
    }
    return {
        holdings,
        buildings,
        tracks: p.sailing * w.sailing + p.terraforming * w.terraforming,
        science: science * w.scienceLevel,
        keys: p.keys * w.key,
        city: cityProgress(state, seat) * w.city,
        rounds: w.futureRounds === 0 ? 0 : futureRoundVp(state, seat) * w.futureRounds,
    };
}
