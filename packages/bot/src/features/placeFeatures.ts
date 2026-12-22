// PlacementNet 地图无关相对几何特征提取器：
// 接管 initialWorkshop（含奥马尔初始中立塔）与开局/局中 placeBuilding（僧侣大学、奥马尔塔、宫殿免费公会等）。
// 不编码任何固定 HexId 坐标，只提取跨地图（aoi-base / aoi-small）与跨人数（2~5 人）通用的相对几何与战略协同特征。
import {
    DISCIPLINES, FACTION_IDS, ROUND_SCORE_TILES, factionOf, geometryOf, hexesInReach,
    isRiverside, neighbors, palaceTileDef, terrainDistance, toolsPerSpade,
    type GameState, type HexId, type Move, type Seat, type StructureType,
} from "@aoi/engine/aoi";
import { isOfficialUnmodifiedFaction } from "./commonFeatures.js";

function clampFinite(v: number, lo = -10, hi = 10): number {
    if (!Number.isFinite(v)) return 0;
    return v < lo ? lo : v > hi ? hi : v;
}

export function extractPlacementTarget(state: GameState, seat: Seat, move: Move): { hex: HexId; structure: StructureType } | null {
    if (move.t !== "decide") return null;
    if (move.choice.kind === "initialWorkshop") {
        const st: StructureType = move.choice.structure ?? (move.choice.tower === true ? "tower" : "workshop");
        return { hex: move.choice.hex, structure: st };
    }
    if (move.choice.kind === "placeBuilding" && !("skip" in move.choice)) {
        const d = state.pending.find((x) => x.id === move.id && x.seat === seat);
        const st: StructureType = d && d.kind === "placeBuilding" ? d.structure : "workshop";
        return { hex: move.choice.hex, structure: st };
    }
    return null;
}

/**
 * PlacementNet 输入特征总维数：
 *  - 放置上下文与建筑种类：10 维
 *  - 候选格基础几何（临河、边缘、中心度、航行 0/1/2/3 辐射陆地与家园格）：14 维
 *  - 局部扩张地形分布（1 跳与航行 1 跳内 0/1/2/3 铲空格数及改造工具负担）：10 维
 *  - 与本方既有建筑的分路/组团关系（最近距离、是否连通、新增可达扩张格净增量）：6 维
 *  - 对手邻接吸能密度、3 钱公会位与竞争卡位：8 维
 *  - 派系/宫殿/计分板空间契合项 + 官方派系掩码：20 维
 *  合计 = 68 维
 */
export const PLACE_FEATURE_DIM = 68;

export function extractPlaceFeatures(state: GameState, seat: Seat, move: Move, out?: Float32Array): Float32Array {
    const buf = out && out.length === PLACE_FEATURE_DIM ? out : new Float32Array(PLACE_FEATURE_DIM);
    buf.fill(0);
    let idx = 0;
    const put = (v: number) => {
        buf[idx++] = clampFinite(v);
    };

    const target = extractPlacementTarget(state, seat, move);
    if (!target) return buf;
    const { hex, structure } = target;

    const p = state.players[seat];
    if (!p) return buf;
    const geo = geometryOf(state);
    const nPlayers = state.players.length;
    const totalLandHexes = Object.keys(state.hexes).length || 1;

    const ownHexes: HexId[] = [];
    const oppHexes: HexId[] = [];
    for (const h of Object.keys(state.hexes) as HexId[]) {
        const st = state.hexes[h].structure;
        if (!st) continue;
        if (st.owner === seat) ownHexes.push(h);
        else oppHexes.push(h);
    }
    const ownBridges = state.bridges.filter((b) => b.owner === seat);

    // 1. 放置上下文与建筑类型 (10 维)
    put(state.phase === "setup" ? 1 : 0);
    put(ownHexes.length / 3);
    put(ownHexes.length >= 1 ? 1 : 0);
    put(oppHexes.length / Math.max(1, (nPlayers - 1) * 2));
    put(nPlayers / 5);
    put(structure === "workshop" ? 1 : 0);
    put(structure === "tower" ? 1 : 0);
    put(structure === "university" ? 1 : 0);
    put(structure === "guild" ? 1 : 0);
    put((state.round || 0) / 6);

    // 2. 候选格基础几何与多档航行辐射力 (14 维)
    const adjAll = neighbors(geo, hex); // 包含河流邻格与陆地邻格
    const adjLand = adjAll.filter((h) => state.hexes[h] !== undefined);
    const riverNeighbors = adjAll.length - adjLand.length;
    const riverside = isRiverside(geo, hex);
    const isBorder = adjAll.length < 6;

    put(riverside ? 1 : 0);
    put(riverNeighbors / 4);
    put(isBorder ? 1 : 0);
    put(adjLand.length / 6);

    const reach0 = hexesInReach(geo, [hex], 0, ownBridges).filter((h) => h !== hex && state.hexes[h] !== undefined);
    const reach1 = hexesInReach(geo, [hex], 1, ownBridges).filter((h) => h !== hex && state.hexes[h] !== undefined);
    const reach2 = hexesInReach(geo, [hex], 2, ownBridges).filter((h) => h !== hex && state.hexes[h] !== undefined);
    const reach3 = hexesInReach(geo, [hex], 3, ownBridges).filter((h) => h !== hex && state.hexes[h] !== undefined);

    put(reach0.length / 6);
    put(reach1.length / 16);
    put(reach2.length / 28);
    put(reach3.length / Math.max(20, totalLandHexes * 0.5));

    const emptyIn = (list: HexId[]) => list.filter((h) => state.hexes[h]?.structure === null);
    const empty0 = emptyIn(reach0);
    const empty1 = emptyIn(reach1);
    const empty2 = emptyIn(reach2);
    put(empty0.length / 6);
    put(empty1.length / 14);
    put(empty2.length / 24);

    const homeIn1 = empty1.filter((h) => state.hexes[h].terrain === p.homeTerrain).length;
    const homeIn2 = empty2.filter((h) => state.hexes[h].terrain === p.homeTerrain).length;
    const riverEmptyIn1 = empty1.filter((h) => isRiverside(geo, h)).length;
    put(homeIn1 / 4);
    put(homeIn2 / 6);
    put(riverEmptyIn1 / 10);

    // 3. 局部扩张铲数分布 (10 维)
    const countBySpade = (list: HexId[], d: number) =>
        list.filter((h) => terrainDistance(state.hexes[h].terrain, p.homeTerrain) === d).length;
    put(countBySpade(empty0, 0) / 3);
    put(countBySpade(empty0, 1) / 4);
    put(countBySpade(empty0, 2) / 4);
    put(countBySpade(empty0, 3) / 3);
    put(countBySpade(empty1, 0) / 4);
    put(countBySpade(empty1, 1) / 6);
    put(countBySpade(empty1, 2) / 6);
    put(countBySpade(empty1, 3) / 4);

    const sortedSpades1 = empty1.map((h) => terrainDistance(state.hexes[h].terrain, p.homeTerrain)).sort((a, b) => a - b);
    const nearest3Spades = (sortedSpades1[0] ?? 3) + (sortedSpades1[1] ?? 3) + (sortedSpades1[2] ?? 3);
    put(nearest3Spades / 9);
    put((nearest3Spades * toolsPerSpade(p)) / 27);

    // 4. 与本方已放置建筑的分路 / 组团关系 (6 维)
    if (ownHexes.length === 0) {
        put(0); put(0); put(0); put(0);
        put(empty1.length / 14);
        put(0);
    } else {
        const reach0Set = new Set(reach0);
        const reach1Set = new Set(reach1);
        const reach2Set = new Set(reach2);
        const touchesOwn0 = ownHexes.some((h) => reach0Set.has(h));
        const touchesOwn1 = ownHexes.some((h) => reach1Set.has(h));
        const touchesOwn2 = ownHexes.some((h) => reach2Set.has(h));

        const beforeReach1 = new Set(
            hexesInReach(geo, ownHexes, 1, ownBridges).filter((h) => state.hexes[h]?.structure === null),
        );
        const afterReach1 = new Set(
            hexesInReach(geo, [...ownHexes, hex], 1, ownBridges).filter((h) => h !== hex && state.hexes[h]?.structure === null),
        );
        const netNewReach1 = afterReach1.size - beforeReach1.size;

        // BFS 陆地+河流图距离衡量双工坊跨度
        let minGraphDist = 8;
        const visited = new Set<HexId>([hex]);
        let frontier: HexId[] = [hex];
        const ownSet = new Set(ownHexes);
        for (let d = 1; d <= 7 && frontier.length > 0; d++) {
            const nextF: HexId[] = [];
            for (const cur of frontier) {
                for (const nb of neighbors(geo, cur)) {
                    if (visited.has(nb)) continue;
                    visited.add(nb);
                    if (ownSet.has(nb) && d < minGraphDist) minGraphDist = d;
                    nextF.push(nb);
                }
            }
            if (minGraphDist <= d) break;
            frontier = nextF;
        }

        put(touchesOwn0 ? 1 : 0);
        put(touchesOwn1 ? 1 : 0);
        put(touchesOwn2 ? 1 : 0);
        put(minGraphDist / 8);
        put(netNewReach1 / 14);
        put(!touchesOwn1 && touchesOwn2 ? 1 : 0);
    }

    // 5. 对手邻接吸能密度、折扣公会与家园卡位 (8 维)
    const reach0AllSet = new Set(reach0);
    const reach1AllSet = new Set(reach1);
    let adjOppCount = 0;
    let reach1OppCount = 0;
    const adjOppSeats = new Set<Seat>();
    for (const oh of oppHexes) {
        if (reach0AllSet.has(oh)) {
            adjOppCount++;
            adjOppSeats.add(state.hexes[oh].structure!.owner);
        } else if (reach1AllSet.has(oh)) {
            reach1OppCount++;
        }
    }
    const oppHomeTerrains = new Set(
        state.players.filter((pl) => pl.seat !== seat).map((pl) => pl.homeTerrain),
    );
    const adjOppHomeEmpty = empty0.filter((h) => oppHomeTerrains.has(state.hexes[h].terrain)).length;
    const reach1OppHomeEmpty = empty1.filter((h) => oppHomeTerrains.has(state.hexes[h].terrain)).length;
    const oppDist1Empty0 = empty0.filter((h) =>
        state.players.some((pl) => pl.seat !== seat && terrainDistance(state.hexes[h].terrain, pl.homeTerrain) === 1),
    ).length;

    put(adjOppCount / 3);
    put(adjOppCount > 0 ? 1 : 0);
    put(adjOppSeats.size / Math.max(1, nPlayers - 1));
    put(reach1OppCount / 6);
    put(adjOppHomeEmpty / 3);
    put(reach1OppHomeEmpty / 8);
    put(oppDist1Empty0 / 4);
    put(adjOppCount === 0 && reach1OppCount === 0 ? 1 : 0); // 完全孤立惩罚指示

    // 6. 派系/宫殿/能力板/回合计分空间协同 + 官方派系条件掩码 (8 + 12 = 20 维)
    const fDef = factionOf(state, seat);
    const palDef = p.palaceTile !== null ? palaceTileDef(p.palaceTile, state.options) : null;
    const hasBorderCompOnBoard = DISCIPLINES.some((d) => state.board.competencyGrid[d].includes("borderWorkshopVp"));
    const r1Def = state.board.roundScores[0] !== undefined ? ROUND_SCORE_TILES[state.board.roundScores[0]] : undefined;
    const r2Def = state.board.roundScores[1] !== undefined ? ROUND_SCORE_TILES[state.board.roundScores[1]] : undefined;

    put((fDef.riverWorkshop !== undefined || p.bonusTile === "riverWorkshop") && riverside ? 1 : 0);
    put(fDef.tunnel !== undefined ? 1 : 0);
    put(palDef?.flight !== undefined ? 1 : 0);
    put(palDef?.riverCity === true && riverside ? 1 : 0);
    put(isBorder && hasBorderCompOnBoard ? 1 : 0);
    put(r1Def?.action === "guild" && adjOppCount > 0 ? 1 : 0);
    put(r1Def?.action === "workshop" || r1Def?.action === "spade" ? 1 : 0);
    put(r2Def?.action === "guild" || r2Def?.action === "school" ? 1 : 0);

    const facOfficial = isOfficialUnmodifiedFaction(p.faction, state.options);
    for (const fid of FACTION_IDS) {
        put(facOfficial && p.faction === fid ? 1 : 0);
    }

    if (idx !== PLACE_FEATURE_DIM) {
        throw new Error(`PLACE_FEATURE_DIM mismatch: expected ${PLACE_FEATURE_DIM}, wrote ${idx}`);
    }
    return buf;
}
