// 派系工坊：开局与能力清单资源中新增时间旅行标记（chronos）
import { describe, expect, it } from "vitest";
import { applyMove, createGame, factionDef, validateMove } from "@aoi/engine/aoi";
import {
    emptyRecord, normalizeRecord, recordId, registerRecord, validateRecord,
    type FactionRecord,
} from "../src/index.js";

describe("派系工坊：时间旅行标记（chronos）", () => {
    it("开局与能力清单资源中允许填写 chronos，且不影响旧派系编号", () => {
        const plain: FactionRecord = {
            ...emptyRecord("普通派系"),
            start: { coins: 2 },
            abilities: [{ item: "income", params: { gain: { tools: 1 } } }],
        };
        expect(validateRecord(plain)).toEqual([]);
        expect(normalizeRecord(plain).start).toEqual({ coins: 2 });
        expect("chronos" in normalizeRecord(plain).start).toBe(false);

        const withChronos: FactionRecord = {
            ...emptyRecord("时间旅人"),
            start: { chronos: 1, coins: 2 },
            abilities: [
                { item: "income", params: { gain: { chronos: 1, tools: 1 } } },
                { item: "special", params: { gain: { chronos: 1 }, freeAction: false } },
                { item: "incomePer", params: { what: "guild", gain: { chronos: 1 } } },
                { item: "passPer", params: { what: "city", first: { chronos: 1 }, second: { coins: 2 } } },
            ],
        };
        expect(validateRecord(withChronos)).toEqual([]);
        const id = registerRecord(withChronos);
        expect(id).toBe(recordId(withChronos));
        const def = factionDef(id);
        expect(def.start.chronos).toBe(1);
        expect(def.income?.chronos).toBe(1);
        expect(def.special?.gain.chronos).toBe(1);

        // 超出上限被拦截
        const tooMany: FactionRecord = { ...emptyRecord("太多"), start: { chronos: 4 } };
        expect(validateRecord(tooMany).length).toBeGreaterThan(0);
    });

    it("开局与收入给的 chronos 会在引擎中排成 chrono 决策并正常放置", () => {
        const rec: FactionRecord = {
            ...emptyRecord("开局时空"),
            start: { chronos: 1 },
            abilities: [{ item: "income", params: { gain: { chronos: 1 } } }],
        };
        const id = registerRecord(rec);
        let state = createGame({
            playerCount: 2,
            mapId: "aoi-base",
            setupMode: { kind: "draft", order: "snake", all: true },
            expansion: true,
            ships: false,
            communityFactions: [id],
        }, "chrono-workshop-seed");

        // 完成轮抽：让座位 0 拿自制派系
        while (state.pending[0]?.kind === "draftPick") {
            const d = state.pending[0];
            const pick = d.seat === 0
                ? (d.options.find((o) => o.category === "faction" && o.id === id) ?? d.options[0])
                : (d.options.find((o) => !(o.category === "faction" && o.id === id)) ?? d.options[0]);
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: pick } }).state;
        }
        // 放完初始工坊
        while (state.pending[0]?.kind === "initialWorkshop") {
            const d = state.pending[0];
            const home = state.players[d.seat].homeTerrain;
            const hex = Object.keys(state.hexes).find((h) => state.hexes[h].terrain === home && state.hexes[h].structure === null)!;
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex } }).state;
        }
        // 此时进入第 1 轮 income 阶段，座位 0 应有来自 start 的 chrono 决策
        const chronoDecs = state.pending.filter((d) => d.seat === 0 && d.kind === "chrono");
        expect(chronoDecs.length).toBeGreaterThanOrEqual(1);
        expect(validateMove(state, 0, { t: "decide", id: chronoDecs[0].id, choice: { kind: "chrono", skip: true } })).toBe("invalid-choice");
    });
});
