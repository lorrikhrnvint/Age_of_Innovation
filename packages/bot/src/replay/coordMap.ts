// BGA 日志格号（版图上印的"只数陆地格"编号）↔ 引擎 HexId（河流格也算列号）对照表。
// 与 tools/maps/aoi-base-编号对照.png 严格一致。
import { MAPS, hexId, type HexId } from "@aoi/engine/aoi";

function buildCoordMap(mapId: string): { bgaToEngine: Map<string, HexId>; engineToBga: Map<HexId, string> } {
    const def = MAPS[mapId];
    if (def === undefined) throw new Error(`未知地图：${mapId}`);
    const bgaToEngine = new Map<string, HexId>();
    const engineToBga = new Map<HexId, string>();
    def.rows.forEach((line, row) => {
        let landIndex = 0;
        [...line].forEach((ch, col) => {
            if (ch === "." || ch === "~") return;
            landIndex += 1;
            const bga = String.fromCharCode(65 + row) + landIndex;
            const eng = hexId(row, col);
            bgaToEngine.set(bga, eng);
            engineToBga.set(eng, bga);
        });
    });
    return { bgaToEngine, engineToBga };
}

const COORDS_BY_MAP = new Map<string, { bgaToEngine: Map<string, HexId>; engineToBga: Map<HexId, string> }>();

function coordsFor(mapId: string) {
    let cached = COORDS_BY_MAP.get(mapId);
    if (cached === undefined) {
        cached = buildCoordMap(mapId);
        COORDS_BY_MAP.set(mapId, cached);
    }
    return cached;
}

export function bgaHexToEngine(bgaHex: string, mapId = "aoi-base"): HexId {
    const key = bgaHex.trim().toUpperCase();
    const eng = coordsFor(mapId).bgaToEngine.get(key);
    if (eng === undefined) throw new Error(`未知 BGA 格号（${mapId}）：${bgaHex}`);
    return eng;
}

export function engineHexToBga(engHex: HexId, mapId = "aoi-base"): string {
    const bga = coordsFor(mapId).engineToBga.get(engHex);
    if (bga === undefined) throw new Error(`未知引擎格号（${mapId}）：${engHex}`);
    return bga;
}
