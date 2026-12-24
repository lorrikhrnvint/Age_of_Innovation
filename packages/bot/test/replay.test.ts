import { describe, expect, it } from "vitest";
import { MAPS, parseMap } from "@aoi/engine/aoi";
import { bgaHexToEngine, engineHexToBga } from "../src/replay/coordMap.js";

describe("BGA replay coordMap", () => {
    it("round-trips every land hex on aoi-base and matches printed numbering", () => {
        const geo = parseMap(MAPS["aoi-base"]);
        const landHexes = geo.hexes.filter((h) => !h.river);
        expect(landHexes.length).toBeGreaterThan(70);
        for (const h of landHexes) {
            const bga = engineHexToBga(h.id);
            expect(bgaHexToEngine(bga)).toBe(h.id);
        }
        expect(bgaHexToEngine("A2")).toBe("A3");
        expect(bgaHexToEngine("B4")).toBe("B6");
        expect(bgaHexToEngine("F3")).toBe("F6");
        expect(bgaHexToEngine("H5")).toBe("H7");
    });
});
