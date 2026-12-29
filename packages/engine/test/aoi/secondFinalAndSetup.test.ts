import { describe, expect, it } from "vitest";
import {
    ROUND_SCORE_IDS_SHIP, SECOND_FINAL_SCORE_IDS, applySpecialAction, createGame, endGame, finalScores,
    invariantErrors, scienceBonusOf, secondFinalValue, specialIsFree,
    type GameState, type SecondFinalScoreId,
} from "../../src/aoi/index.js";

function withHexes(base: GameState, patches: Record<string, Partial<GameState["hexes"][string]>>): GameState {
    const hexes = { ...base.hexes };
    for (const [id, patch] of Object.entries(patches)) {
        hexes[id] = { ...hexes[id], ...patch };
    }
    return { ...base, hexes };
}

function startedShipGame(playerCount: number, seed = "sf-1", secondFinalScore = true): GameState {
    const g = createGame({
        playerCount,
        mapId: "aoi-base",
        setupMode: { kind: "sets" },
        ships: true,
        secondFinalScore,
    }, seed);
    // 手动补齐玩家，方便直接测试终局/行动逻辑
    const players = Array.from({ length: playerCount }, (_, seat) => ({
        seat,
        faction: (["blessed", "felines", "goblins", "inventors", "lizards"] as const)[seat],
        planning: (["desert", "plains", "swamp", "lake", "forest"] as const)[seat],
        homeTerrain: (["desert", "plains", "swamp", "lake", "forest"] as const)[seat],
        vp: 20,
        coins: 0,
        tools: 0,
        scholars: 0,
        scholarsInSupply: 7,
        books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        power: [5, 7, 0] as [number, number, number],
        bridges: 3,
        sailing: 0,
        terraforming: 0,
        science: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        keys: 0,
        buildingsLeft: { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 },
        palaceTile: null,
        innovations: [],
        competencies: [],
        cityTiles: [],
        bonusTile: "coins6" as const,
        specialsUsed: [],
        annexes: 0,
        unlocks: 0,
        boxes: 0,
        ships: 3,
        marks: 15,
        shipPos: {},
        passed: false,
    }));
    return {
        ...g,
        round: 1,
        phase: "actions",
        turn: { seat: 0, mainActionDone: false, builtHexes: [] },
        pending: [],
        players,
    };
}

describe("船厂技能板块抽取数量（人数 + 1，全摆轮抽仍全摆 10 块）", () => {
    it("84 版：普通开局按玩家人数 + 1 抽取", () => {
        for (const [n, expected] of [[2, 3], [3, 4], [4, 5], [5, 6]] as const) {
            const sets = createGame({ playerCount: n, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true }, `sk-${n}`);
            expect(sets.board.shipSkills?.length).toBe(expected);
            const draft = createGame({ playerCount: n, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" }, ships: true }, `sk-d-${n}`);
            expect(draft.board.shipSkills?.length).toBe(expected);
            expect(draft.board.draft?.shipSkill.length).toBe(expected);
        }
    });

    it("全摆轮抽仍然把全部 10 块船厂技能板块摆出", () => {
        for (const n of [2, 3, 4, 5] as const) {
            const g = createGame({ playerCount: n, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, ships: true }, `sk-all-${n}`);
            expect(g.board.shipSkills?.length).toBe(10);
            expect(g.board.draft?.shipSkill.length).toBe(10);
        }
    });

    it("83 版老存档保持旧的 2~4 人 5 块规则", () => {
        const old2p = createGame({ playerCount: 2, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true }, "sk-old", 83);
        expect(old2p.board.shipSkills?.length).toBe(5);
    });
});

describe("4 魔力改 6 魔力能力板仅属于 DIY（不随船扩自动替换）", () => {
    it("ships: true 且未开 diyTiles：actionPower4 仍为官方 4 能量且占主行动", () => {
        const g = startedShipGame(3);
        const s: GameState = {
            ...g,
            players: g.players.map((p) => (p.seat === 0 ? { ...p, competencies: ["actionPower4"] } : p)),
        };
        expect(specialIsFree(s, 0, "competency:actionPower4")).toBe(false);
        const { state, events } = applySpecialAction(s, 0, "competency:actionPower4");
        expect(events).toContainEqual({ type: "resources", seat: 0, delta: { power: 4 }, reason: "specialAction" });
        expect(state.turn!.mainActionDone).toBe(true);
    });

    it("开启 diyTiles 时：actionPower4 变为 6 能量且不算主行动", () => {
        const g = startedShipGame(3);
        const s: GameState = {
            ...g,
            options: { ...g.options, diyTiles: true },
            players: g.players.map((p) => (p.seat === 0 ? { ...p, competencies: ["actionPower4"] } : p)),
        };
        expect(specialIsFree(s, 0, "competency:actionPower4")).toBe(true);
        const { state, events } = applySpecialAction(s, 0, "competency:actionPower4");
        expect(events).toContainEqual({ type: "resources", seat: 0, delta: { power: 6 }, reason: "specialAction" });
        expect(state.turn!.mainActionDone).toBe(false);
    });
});

describe("船扩回合计分板：移出 6 经济学 1 航行（tradeMarkBankingSailing），新局保留 6 经济学 1 解锁（tradeMarkBanking）", () => {
    it("新局抽牌池不含 tradeMarkBankingSailing，但保留其定义供 84~85 版老存档重放", () => {
        expect(ROUND_SCORE_IDS_SHIP).toContain("tradeMarkBanking");
        expect(ROUND_SCORE_IDS_SHIP).not.toContain("tradeMarkBankingSailing");
        for (let i = 0; i < 60; i++) {
            const g = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true }, `no-tbs-${i}`);
            expect(g.board.roundScores).not.toContain("tradeMarkBankingSailing");
        }

        const g = startedShipGame(3);
        const s: GameState = {
            ...g,
            board: {
                ...g.board,
                roundScores: ["tradeMarkBanking", "tradeMarkBankingSailing", "cityLaw", "coloniseMedicine", "tradeMarkEngineering", "workshopLaw"],
            },
            players: g.players.map((p) => (p.seat === 0 ? { ...p, science: { ...p.science, banking: 6 } } : p)),
        };
        const r1 = scienceBonusOf(s, 0, 1);
        expect(r1.gain.unlocks).toBe(1);
        expect(r1.sailing ?? 0).toBe(0);

        const r2 = scienceBonusOf(s, 0, 2);
        expect(r2.gain.unlocks ?? 0).toBe(0);
        expect(r2.sailing).toBe(1);
    });
});

describe("船扩第 2 终局计分板（第二大链）", () => {
    it("仅当 ships 与 secondFinalScore 同时开启时随机抽取 1 张（6 种均能抽到）", () => {
        const off = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true }, "sf-off");
        expect(off.board.secondFinalScore).toBeUndefined();

        const noShips = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: false, secondFinalScore: true }, "sf-noships");
        expect(noShips.board.secondFinalScore).toBeUndefined();
        expect(invariantErrors(noShips)).toEqual([]);

        const seen = new Set<SecondFinalScoreId>();
        for (let i = 0; i < 60; i++) {
            const g = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: true, secondFinalScore: true }, `sf-seed-${i}`);
            expect(g.board.secondFinalScore).toBeDefined();
            seen.add(g.board.secondFinalScore!);
        }
        expect(seen.size).toBe(SECOND_FINAL_SCORE_IDS.length);

        const rebuildSeen = new Set<SecondFinalScoreId>();
        for (let i = 0; i < 60; i++) {
            const g = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "sets" }, ships: false, rebuild: true, secondFinalScore: true }, `sf-rebuild-${i}`);
            expect(g.board.secondFinalScore).toBeDefined();
            expect(g.board.secondFinalScore).not.toBe("tradeMarks");
            expect(invariantErrors(g)).toEqual([]);
            rebuildSeen.add(g.board.secondFinalScore!);
        }
        expect(rebuildSeen.size).toBe(SECOND_FINAL_SCORE_IDS.length - 1);
    });

    it("6 张板块计分规则与终局排名精确核算", () => {
        const base = startedShipGame(3);
        // 在基础大地图上摆放可控结构：
        // 座位 0（航行 1）：
        //   - A1（边缘格）、B1（边缘格，与 A1 相邻）组成聚落 #1
        //   - A3（边缘格，隔 A2 河流与 A1/B1 在航行 1 内间接相连）+ B4（与 A3 隔河或相邻）
        //   先用明确相邻的格子：A1-B1（边缘 2 座），C1（与 B1 相邻，边缘 1 座）；再放 E1（边缘，经 D1 相邻）
        //   用 A1、B1（聚落 1，均为边缘），A3（聚落 2，边缘，隔河流 A2，航行 1 可连到 A1），另放一块不相连的 I13（孤立边缘）
        const s0 = withHexes({
            ...base,
            players: base.players.map((p) => (p.seat === 0 ? { ...p, sailing: 1 } : p)),
        }, {
            // 座位 0：A1（宫殿，边缘）、B1（工坊，边缘，与 A1 相邻）、C1（工坊，边缘，与 B1 相邻）→ 聚落 1（3 座，3 边缘）
            //        A3（大学，边缘，隔 A2 河与 A1 航行 1 间接相连）→ 聚落 2（1 座，1 边缘）
            //        I13（船厂，边缘，孤立不相连）→ 聚落 3（1 座，1 边缘）
            A1: { structure: { owner: 0, type: "palace", neutral: false, annex: false, city: null } },
            B1: { structure: { owner: 0, type: "workshop", neutral: false, annex: false, city: null } },
            C1: { structure: { owner: 0, type: "workshop", neutral: false, annex: false, city: null } },
            A3: { structure: { owner: 0, type: "university", neutral: false, annex: false, city: null } },
            I13: { structure: { owner: 0, type: "shipyard", neutral: false, annex: false, city: null } },
            // 座位 1：I5、I6、I7、I8（连续 4 座底边边缘陆地格，前两座有座位 0 的 2 个贸易标记）
            I5: { structure: { owner: 1, type: "workshop", neutral: false, annex: false, city: null }, marks: [0] },
            I6: { structure: { owner: 1, type: "guild", neutral: false, annex: false, city: null }, marks: [0] },
            I7: { structure: { owner: 1, type: "school", neutral: false, annex: false, city: null } },
            I8: { structure: { owner: 1, type: "workshop", neutral: false, annex: false, city: null } },
        });

        // 1. 边地建筑数：座位 0 相连群 {A1, B1, C1, A3} 有 4 座边缘（I13 不相连不合并）；座位 1 {I5..I8} 也有 4 座边缘
        expect(secondFinalValue(s0, 0, "edge")).toBe(4);
        expect(secondFinalValue(s0, 1, "edge")).toBe(4);
        expect(secondFinalValue(s0, 2, "edge")).toBe(0);

        // 2. 建筑聚落数：座位 0 相连群 {A1, B1, C1, A3} 内有 2 个聚落（{A1,B1,C1} 和 {A3}）；座位 1 只有 1 个聚落
        expect(secondFinalValue(s0, 0, "clusters")).toBe(2);
        expect(secondFinalValue(s0, 1, "clusters")).toBe(1);

        // 3. 最大聚落建筑数：座位 0 最大直接聚落 {A1, B1, C1} = 3；座位 1 {I5, I6, I7, I8} = 4
        expect(secondFinalValue(s0, 0, "largestCluster")).toBe(3);
        expect(secondFinalValue(s0, 1, "largestCluster")).toBe(4);

        // 4. 最大距离：座位 0 相连群 {A1, B1, C1, A3} 中 C1 到 A3 最短 3 格（C1 → B1 → A2 → A3 或 C1 → B2 → A2 → A3）；座位 1 I5 到 I8 为 3 格
        expect(secondFinalValue(s0, 0, "maxDistance")).toBe(3);
        expect(secondFinalValue(s0, 1, "maxDistance")).toBe(3);

        // 5. 大型建筑最大距离：座位 0 相连的宫殿 A1 与大学 A3 距离为 2（孤立船厂 I13 不相连不计）；座位 1 没有大建筑为 0
        expect(secondFinalValue(s0, 0, "bigBuildingDistance")).toBe(2);
        expect(secondFinalValue(s0, 1, "bigBuildingDistance")).toBe(0);

        // 6. 最多贸易标记数：座位 0 有 2 个，其余 0 个
        expect(secondFinalValue(s0, 0, "tradeMarks")).toBe(2);
        expect(secondFinalValue(s0, 1, "tradeMarks")).toBe(0);

        // 终局计分验证（以 edge 为第 2 终局计分：座位 0 与座位 1 并列第一 3 座 → 平分 (18+12)/2 = 15 分；座位 2 为 0 不得分）
        const withEdge: GameState = { ...s0, board: { ...s0.board, secondFinalScore: "edge" } };
        const scores = finalScores(withEdge);
        expect(scores[0].breakdown.secondArea).toBe(15);
        expect(scores[1].breakdown.secondArea).toBe(15);
        expect(scores[2].breakdown.secondArea).toBe(0);

        const ended = endGame(withEdge);
        expect(ended.events).toContainEqual({ type: "resources", seat: 0, delta: { vp: 15 }, reason: "finalSecondArea" });
        expect(ended.events).toContainEqual({ type: "resources", seat: 1, delta: { vp: 15 }, reason: "finalSecondArea" });
        expect(ended.events.some((e) => e.type === "resources" && e.seat === 2 && e.reason === "finalSecondArea")).toBe(false);
    });
});
