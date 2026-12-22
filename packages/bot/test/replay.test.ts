import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMPETENCY_ROW_REWARD, MAPS, parseMap } from "@aoi/engine/aoi";
import { bgaHexToEngine, engineHexToBga } from "../src/replay/coordMap.js";
import { initStateFromHeader, parseBgaHeader } from "../src/replay/initFromLog.js";
import { lookupFaction, lookupInnovation, lookupTerrain, parseBonusClass, parsePalaceId } from "../src/replay/nameDict.js";
import { replayBgaLog } from "../src/replay/replayLog.js";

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

describe("BGA replay nameDict", () => {
    it("maps factions, terrains, innovations, palaces, and bonus classes", () => {
        expect(lookupFaction("幻术师Illusionists")).toBe("illusionists");
        expect(lookupFaction("奥尔马Omar")).toBe("omar");
        expect(lookupTerrain("沼泽(深灰)")).toBe("swamp");
        expect(lookupTerrain("荒原(红)")).toBe("wasteland");
        expect(lookupInnovation("Deus Ex Machina机械神")).toBe("deusExMachina");
        expect(lookupInnovation("League of Cities城市联盟")).toBe("leagueOfCities");
        expect(parsePalaceId("#12")).toBe(12);
        expect(parseBonusClass("#1[类8]收入+4金币")).toBe("schoolsPass");
    });
});

describe("BGA replay initFromLog", () => {
    it("parses header, flips competency rows (row 0 = 3lv/0book), and extracts reverseSnake seating", () => {
        const sample = readFileSync(
            "../../logs/407xbw-241分，jequirity-219分，kjq555-214分，tianguajun-184分.txt",
            "utf-8",
        );
        const header = parseBgaHeader(sample);
        expect(header.tableId).toBe("765238725");
        expect(header.startingPlayerName).toBe("tianguajun");
        expect(header.roundScores).toHaveLength(6);
        expect(header.innovations).toHaveLength(10);
        expect(header.competencies).toHaveLength(12);

        // 引擎 row 0 = 3级0书（BGA 档3），row 2 = 1级2书（BGA 档1）
        expect(COMPETENCY_ROW_REWARD[0]).toEqual({ levels: 3, books: 0 });
        expect(COMPETENCY_ROW_REWARD[2]).toEqual({ levels: 1, books: 2 });
        // 该局日志：银行档1 = 收入2金币3分(incomeVpCoins)，银行档3 = 跳过时每个城镇板块+2分(passCityVp)
        expect(header.competencies[0]).toBe("passCityVp");
        expect(header.competencies[2]).toBe("incomeVpCoins");

        const init = initStateFromHeader(header);
        expect(init.names).toEqual(["tianguajun", "407xbw", "jequirity", "kjq555"]);
        expect(init.state.pending[0]?.kind).toBe("draftPick");
        expect(init.state.pending[0]?.seat).toBe(3);
    });

    it("replays full 6-round BGA logs end-to-end with 100% 4-player final score match", () => {
        const samples = [
            "../../logs/abt053-202分，Tikka_Masala-193分，czh23-189分，lol6408-174分.txt",
            "../../logs/FirstZzZzZz-208分，---Tae----191分，MooDengg-188分，natamon-138分.txt",
        ];
        for (const logPath of samples) {
            if (!existsSync(logPath)) continue;
            const raw = readFileSync(logPath, "utf-8");
            const res = replayBgaLog(raw, { recordSteps: true });
            expect(res.ok).toBe(true);
            expect(res.actualScores).toEqual(res.expectedScores);
            expect(res.finalState?.phase).toBe("ended");
            expect(res.steps?.length).toBeGreaterThan(400);
        }
    });
});
