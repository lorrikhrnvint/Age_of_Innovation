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

const BASE_COORDS = buildCoordMap("aoi-base");

export function bgaHexToEngine(bgaHex: string): HexId {
    const key = bgaHex.trim().toUpperCase();
    const eng = BASE_COORDS.bgaToEngine.get(key);
    if (eng === undefined) throw new Error(`未知 BGA 格号：${bgaHex}`);
    return eng;
}

export function engineHexToBga(engHex: HexId): string {
    const bga = BASE_COORDS.engineToBga.get(engHex);
    if (bga === undefined) throw new Error(`未知引擎格号：${engHex}`);
    return bga;
}
