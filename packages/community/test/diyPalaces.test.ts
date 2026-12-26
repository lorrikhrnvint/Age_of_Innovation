// 《DIY宫殿能力板等202612》第 1 页全部 21 块 DIY 宫殿（#21 ~ #41）测试：
// 覆盖登记、开关隔离、21 块宫殿逐项规则与边界条件、以及 2~5 人完整随机对局不变量校验
import { beforeAll, describe, expect, it } from "vitest";
import {
    applyMove, createGame, geometryOf, getLegalMoves, incomeOf, invariantErrors, isBorder, leechAmounts, leechDecisions,
    neighbors, palaceModule, palacePassVp, pickRandomMove, registeredPalaces, sailingValue, trackRewards, validateMove,
    type GameState, type HexId, type PalaceTileId, type Seat,
} from "@aoi/engine/aoi";
import { COMMUNITY_PALACES, bonusLockOf, coveredCompetenciesOf, registerCommunity } from "../src/index.js";
import { answerAll, draftGame, placeAll, setsGame, turnOf, withPlayer, withStructure, withoutStructure } from "./helpers.js";

beforeAll(() => {
    registerCommunity();
});

const ALL_21: PalaceTileId[] = COMMUNITY_PALACES.map((p) => p.id);

/** 准备一个 2 人行动阶段局面：座位 0 拥有已建好的指定 DIY 宫殿（默认给足金币/工具） */
function setupPalace(palaceId: PalaceTileId, extra: { faction?: "inventors" | "goblins" | "philosophers" | "libellas" | "omar"; expansion?: boolean; round?: number } = {}) {
    const f0 = extra.faction ?? "inventors";
    let state = answerAll(placeAll(draftGame(
        [{ faction: f0, palaceTile: palaceId }, { faction: "monks" }],
        { communityPalaces: [palaceId], expansion: extra.expansion },
        `diy-palace-${palaceId}`,
    )).state).state;
    const seat: Seat = 0;
    // 把一座规划板宫殿建出来（放地图上 + buildingsLeft.palace = 0，满足建筑总数不变量）
    const p = state.players[seat];
    const palaceSpot = Object.keys(state.hexes).find((h) => state.hexes[h].structure === null)!;
    state = withStructure(state, palaceSpot, seat, "palace");
    state = withPlayer(state, seat, {
        buildingsLeft: { ...p.buildingsLeft, palace: 0 },
        coins: 30,
        tools: 20,
        scholars: 2,
        scholarsInSupply: p.scholarsInSupply - 2 >= 0 ? p.scholarsInSupply - 2 : 0,
    });
    state = turnOf(state, seat);
    if (extra.round !== undefined) state = { ...state, round: extra.round };
    return { state, seat };
}

/** 模拟正常升级出宫殿以触发 onBuilt */
function upgradeToPalace(palaceId: PalaceTileId, faction: "inventors" | "goblins" | "omar" = "inventors") {
    let state = answerAll(placeAll(draftGame(
        [{ faction, palaceTile: palaceId }, { faction: "monks" }],
        { communityPalaces: [palaceId] },
        `upgrade-palace-${palaceId}`,
    )).state).state;
    const seat: Seat = 0;
    const guildHex = Object.keys(state.hexes).find((h) => state.hexes[h].structure?.owner === seat)!;
    const p = state.players[seat];
    state = withStructure(state, guildHex, seat, "guild");
    state = withPlayer(state, seat, {
        coins: 30,
        tools: 20,
        buildingsLeft: { ...p.buildingsLeft, workshop: p.buildingsLeft.workshop + 1, guild: p.buildingsLeft.guild - 1 },
    });
    state = turnOf(state, seat);
    const res = applyMove(state, seat, { t: "upgrade", hex: guildHex, to: "palace" });
    return { before: state, after: res.state, events: res.events, seat, guildHex };
}

describe("DIY 宫殿登记与开局池隔离", () => {
    it("21 块 DIY 宫殿编号为 21~41 且全部登记", () => {
        expect(COMMUNITY_PALACES).toHaveLength(21);
        expect(ALL_21).toEqual(Array.from({ length: 21 }, (_, i) => i + 21));
        for (const id of ALL_21) expect(palaceModule(id)?.text.name).toBeTruthy();
        expect(registeredPalaces().slice(0, 21)).toEqual(ALL_21);
    });

    it("不开 communityPalaces 时，登记了 21 块 DIY 宫殿也不会出现在宫殿池中", () => {
        const g1 = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true } }, "iso-1");
        expect(g1.board.draft!.palaceTile.every((id) => id <= 17)).toBe(true);
        const g2 = createGame({ playerCount: 4, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: true }, communityPalaces: [21, 30, 41] }, "iso-1");
        expect(g2.board.draft!.palaceTile).toEqual(expect.arrayContaining([21, 30, 41]));
    });
});

describe("21 块 DIY 宫殿逐项规则验证", () => {
    it("#21 SA宫殿：收入 2 能量 1 书；建宫殿时可达范围内免费建大学（可买铲、可放弃、拿能力板）", () => {
        const { after, seat } = upgradeToPalace(21);
        expect(incomeOf(after.players[seat], after.options).power).toBeGreaterThanOrEqual(2);
        expect(after.pending[0]?.kind).toBe("palace");
        expect(after.pending[0]?.kind === "palace" && after.pending[0].key).toBe("saUniversity");

        // 找一个可达的非原生地形格，验证买铲建大学后拿到能力板决策
        const moves = getLegalMoves(after, seat);
        expect(moves.some((m) => m.t === "decide" && m.choice.kind === "palace" && (m.choice.value as { skip?: boolean }).skip === true)).toBe(true);
        const nonHome = moves.find((m) => {
            if (m.t !== "decide" || m.choice.kind !== "palace") return false;
            const hex = (m.choice.value as { hex?: HexId }).hex;
            return hex !== undefined && after.hexes[hex].terrain !== after.players[seat].homeTerrain;
        });
        expect(nonHome).toBeDefined();
        const toolsBefore = after.players[seat].tools;
        const built = applyMove(after, seat, nonHome!);
        expect(built.state.players[seat].buildingsLeft.university).toBe(0);
        expect(built.state.players[seat].tools).toBeLessThan(toolsBefore);
        expect(built.state.pending.some((d) => d.kind === "competency" && d.seat === seat)).toBe(true);
    });

    it("#22 出城宫殿：每建 1 个城市额外得 5 分、2 金币、1 学者", () => {
        let { state, seat } = setupPalace(22);
        const home = state.players[seat].homeTerrain;
        const geo = geometryOf(state);
        // 找 4 块相连陆地，放 3 座学校（6 能量）+ 在第 4 格建工坊组城
        const cluster: HexId[] = ["F8"];
        while (cluster.length < 4) {
            const n = neighbors(geo, cluster[cluster.length - 1]).find((id) => state.hexes[id] !== undefined && !cluster.includes(id))!;
            cluster.push(n);
        }
        for (const h of cluster) {
            state = withoutStructure(state, h);
            state = { ...state, hexes: { ...state.hexes, [h]: { ...state.hexes[h], terrain: home } } };
        }
        state = withStructure(state, cluster[0], seat, "guild");
        state = withStructure(state, cluster[1], seat, "guild");
        state = withStructure(state, cluster[2], seat, "guild");
        const vp0 = state.players[seat].vp;
        const coins0 = state.players[seat].coins;
        const sch0 = state.players[seat].scholars;
        // 建工坊花 2 金币，组城奖励 +5 分 +2 金币 +1 学者
        const res = applyMove(state, seat, { t: "terraformAndBuild", hex: cluster[3], spades: 0, build: true });
        expect(res.events.some((e) => e.type === "cityFounded" && e.seat === seat)).toBe(true);
        expect(res.state.players[seat].vp).toBeGreaterThanOrEqual(vp0 + 5);
        expect(res.state.players[seat].coins).toBe(coins0 - 2 + 2);
        expect(res.state.players[seat].scholars).toBe(sch0 + 1);
    });

    it("#23 桥PASS宫殿：pass 时自己两端都有建筑（含他人建筑）的桥每座 3 分", () => {
        let { state, seat } = setupPalace(23);
        const other: Seat = 1;
        state = withStructure(state, "C5", seat, "workshop");
        state = withStructure(state, "D4", other, "workshop");
        state = withStructure(state, "G1", seat, "workshop");
        state = withoutStructure(state, "I1");
        state = {
            ...state,
            bridges: [
                { owner: seat, a: "C5", b: "D4" }, // 两端都有（一端是他人）→ 算
                { owner: seat, a: "G1", b: "I1" }, // 一端为空 → 不算
                { owner: other, a: "C5", b: "D4" }, // 他人的桥 → 不算
            ],
        };
        expect(palacePassVp(state, seat)).toBe(3);
    });

    it("#24 女巫宫殿：收入任选 1 学科前进 2 级；特殊行动空降工坊到任意空家园格", () => {
        const { state, seat } = setupPalace(24);
        const res = applyMove(state, seat, { t: "specialAction", source: "palace:24" });
        expect(res.state.pending[0]?.kind).toBe("placeBuilding");
        expect(res.state.pending[0]?.kind === "placeBuilding" && res.state.pending[0].structure).toBe("workshop");
    });

    it("#25 D信宫殿：建宫殿航行 +1；每次建工坊得 2 能量 + 任选学科 +1 级", () => {
        const { after, seat } = upgradeToPalace(25);
        expect(after.players[seat].sailing).toBeGreaterThanOrEqual(1);
        const ready = turnOf(after, seat);
        const p = ready.players[seat];
        const buildMove = getLegalMoves(ready, seat).find((m) => m.t === "terraformAndBuild" && m.build);
        expect(buildMove).toBeDefined();
        const res = applyMove(ready, seat, buildMove!);
        expect(res.events.some((e) => e.type === "resources" && e.seat === seat && e.delta.power === 2 && e.reason === "palaceAction")).toBe(true);
        expect(res.state.pending.some((d) => d.kind === "scienceLevels" && d.levels === 1 && d.seat === seat)).toBe(true);
        void p;
    });

    it("#26 D PASS宫殿：收入 8 能量；pass 时每座工坊 1 分", () => {
        const { state, seat } = setupPalace(26);
        const workshops = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === "workshop").length;
        expect(palacePassVp(state, seat)).toBe(workshops);
    });

    it("#27 铲D宫殿：特殊行动排 1 铲 + 免费工坊（可在不同格）", () => {
        const { state, seat } = setupPalace(27);
        const res = applyMove(state, seat, { t: "specialAction", source: "palace:27" });
        const d = res.state.pending[0];
        expect(d?.kind).toBe("spades");
        if (d?.kind === "spades") {
            expect(d.spades).toBe(1);
            expect(d.freeWorkshop).toBe(true);
            expect(d.canBuild).toBe(true);
        }
    });

    it("#28 流萤宫殿：建宫殿 2 书 + 空降工坊；建行会得 1 把行动阶段铲子", () => {
        const { after, seat } = upgradeToPalace(28);
        expect(after.pending.some((d) => d.kind === "placeBuilding" && d.structure === "workshop")).toBe(true);
        expect(after.pending.some((d) => d.kind === "bookColor" && d.count === 2)).toBe(true);

        const ready = turnOf(answerAll(after).state, seat);
        const wsHex = Object.keys(ready.hexes).find((h) => ready.hexes[h].structure?.owner === seat && ready.hexes[h].structure.type === "workshop")!;
        const up = applyMove(ready, seat, { t: "upgrade", hex: wsHex, to: "guild" });
        expect(up.state.pending.some((d) => d.kind === "spades" && d.spades === 1 && d.canBuild === true)).toBe(true);
    });

    it("#29 白建宫殿：特殊行动 1 铲 1 书；pass 时每座自己中立建筑 2 分", () => {
        let { state, seat } = setupPalace(29);
        const res = applyMove(state, seat, { t: "specialAction", source: "palace:29" });
        expect(res.state.pending.some((d) => d.kind === "spades" && d.spades === 1)).toBe(true);
        expect(res.state.pending.some((d) => d.kind === "bookColor" && d.count === 1)).toBe(true);

        state = withStructure(state, "A1", seat, "tower", { neutral: true });
        state = withStructure(state, "A2", seat, "workshop", { neutral: true });
        state = withStructure(state, "A3", 1, "tower", { neutral: true }); // 别人的不算
        expect(palacePassVp(state, seat)).toBe(4);
    });

    it("#30 点豆宫殿：供应区有学者时可改拿书，供应区为空时不触发；用 1 学者当永久附楼 +3 级且不触发派学者", () => {
        let { state, seat } = setupPalace(30);
        // 1. 供应区有学者，能量行动拿学者 → 触发 scholarToBook
        state = withPlayer(state, seat, { power: [0, 0, 10], scholars: 1, scholarsInSupply: 6 });
        const pa = applyMove(state, seat, { t: "powerAction", id: "scholar" });
        const d = pa.state.pending[0];
        expect(d?.kind === "palace" && d.key === "scholarToBook").toBe(true);
        // 选择改拿 1 书 → 学者回供应区，排 bookColor
        const swapped = applyMove(pa.state, seat, { t: "decide", id: d!.id, choice: { kind: "palace", value: { swap: 1 } } });
        expect(swapped.state.players[seat].scholars).toBe(1);
        expect(swapped.state.players[seat].scholarsInSupply).toBe(6);
        expect(swapped.state.pending[0]?.kind).toBe("bookColor");

        // 2. 供应区为空时，拿学者不触发 scholarToBook
        const emptySupply = withPlayer(state, seat, { power: [0, 0, 10], scholars: 7, scholarsInSupply: 0 });
        const pa2 = applyMove(emptySupply, seat, { t: "powerAction", id: "scholar" });
        expect(pa2.state.pending.some((x) => x.kind === "palace" && x.key === "scholarToBook")).toBe(false);

        // 3. 主行动用 1 学者当附楼：永久留在版图、+3 级同一门学科、不算派学者、守恒成立
        const ownHex = Object.keys(state.hexes).find((h) => state.hexes[h].structure?.owner === seat)!;
        const withBonus = withPlayer(state, seat, { bonusTile: "scholarSend", scholars: 2, scholarsInSupply: 5 });
        const vp0 = withBonus.players[seat].vp;
        const annexRes = applyMove(withBonus, seat, { t: "palaceAction", action: "scholarAnnex", args: { hex: ownHex } });
        expect(annexRes.state.hexes[ownHex].structure?.annex).toBe(true);
        expect(annexRes.state.hexes[ownHex].structure?.scholarAnnex).toBe(true);
        expect(annexRes.state.players[seat].scholars).toBe(1);
        expect(annexRes.state.players[seat].scholarsInSupply).toBe(5); // 不回供应区
        expect(annexRes.state.players[seat].vp).toBe(vp0); // 不触发 scholarSend +2 分
        expect(annexRes.state.pending[0]?.kind).toBe("scienceLevels");
        expect(annexRes.state.pending[0]?.kind === "scienceLevels" && annexRes.state.pending[0].levels).toBe(3);
        expect(invariantErrors(annexRes.state)).toEqual([]);
    });

    it("#31 兑换宫殿：建宫殿得 2 解锁；书本行动得 5 能量，能量行动得 1 书", () => {
        const { after, seat } = upgradeToPalace(31);
        expect(after.players[seat].unlocks).toBe(2);

        let s = turnOf(withPlayer(after, seat, { power: [6, 0, 6], books: { banking: 5, law: 0, engineering: 0, medicine: 0 } }), seat);
        const pa = applyMove(s, seat, { t: "powerAction", id: "coins7" });
        expect(pa.state.pending.some((d) => d.kind === "bookColor" && d.count === 1)).toBe(true);

        const bookId = s.board.bookActions[0];
        const cost = bookId === "spade3" ? 3 : bookId === "power5" || bookId === "levels2" || bookId === "scholar1" ? 1 : 2;
        const ba = applyMove(s, seat, { t: "bookAction", id: bookId, books: { banking: cost } });
        expect(ba.events.some((e) => e.type === "resources" && e.seat === seat && e.delta.power === 5 && e.reason === "palaceAction")).toBe(true);
    });

    it("#32 创新宫殿：特殊行动得同色 1 学科 1 书；研发创新另得 plain 能力板且触发哲学家", () => {
        let { state, seat } = setupPalace(32, { faction: "philosophers" });
        const sp = applyMove(state, seat, { t: "specialAction", source: "palace:32" });
        const d = sp.state.pending[0];
        expect(d?.kind === "palace" && d.key === "sameColorLevelBook").toBe(true);
        const chosen = applyMove(sp.state, seat, { t: "decide", id: d!.id, choice: { kind: "palace", value: { discipline: "law" } } });
        expect(chosen.state.players[seat].science.law).toBe(state.players[seat].science.law + 1);
        expect(chosen.state.players[seat].books.law).toBe(state.players[seat].books.law + 1);

        // 研发创新板块 → 拿到 plain 能力板块决策，选完后不拿展示区学科但哲学家照常 +1 同色书
        let s2 = turnOf(withPlayer(state, seat, { books: { banking: 5, law: 5, engineering: 5, medicine: 5 } }), seat);
        const devMove = getLegalMoves(s2, seat).find((m) => m.t === "developInnovation")!;
        const dev = applyMove(s2, seat, devMove);
        const compD = dev.state.pending.find((x) => x.kind === "competency" && x.plain === true);
        expect(compD).toBeDefined();
        if (compD?.kind === "competency") {
            const tile = compD.options[0];
            const booksBefore = Object.values(dev.state.players[seat].books).reduce((a, b) => a + b, 0);
            const sciBefore = Object.values(dev.state.players[seat].science).reduce((a, b) => a + b, 0);
            const afterComp = applyMove(dev.state, seat, { t: "decide", id: compD.id, choice: { kind: "competency", tile } });
            const booksAfter = Object.values(afterComp.state.players[seat].books).reduce((a, b) => a + b, 0);
            const sciAfter = Object.values(afterComp.state.players[seat].science).reduce((a, b) => a + b, 0);
            expect(sciAfter).toBe(sciBefore); // 不拿左侧学科
            expect(booksAfter).toBe(booksBefore + 1); // 哲学家照常触发 +1 书
        }

        // 蜻蜓人拿无左侧学科的创新宫殿能力板，同样触发蜻蜓人专属板块
        let { state: libState, seat: libSeat } = setupPalace(32, { faction: "libellas", expansion: true });
        libState = turnOf(withPlayer(libState, libSeat, { books: { banking: 5, law: 5, engineering: 5, medicine: 5 }, coins: 20 }), libSeat);
        const libMove = getLegalMoves(libState, libSeat).find((m) => m.t === "developInnovation")!;
        const libDev = applyMove(libState, libSeat, libMove);
        const libComp = libDev.state.pending.find((d) => d.kind === "competency" && d.plain === true);
        expect(libComp).toBeDefined();
        if (libComp?.kind === "competency") {
            const afterLibComp = applyMove(libDev.state, libSeat, { t: "decide", id: libComp.id, choice: { kind: "competency", tile: libComp.options[0] } });
            expect(afterLibComp.state.pending.some((d) => d.kind === "libellasTile")).toBe(true);
        }
    });

    it("#33 边D宫殿：边缘格建工坊少花 1 铲且不算使用铲子，并得 3 分；免费铲子建边缘格同样减 1 铲", () => {
        let { state, seat } = setupPalace(33, { faction: "goblins" });
        const geo = geometryOf(state);
        const home = state.players[seat].homeTerrain;
        // 找一个与自己建筑相邻的空边缘格（或直接把建筑放在相邻格）
        const borderHex = Object.keys(state.hexes).find((h) => isBorder(geo, h) && state.hexes[h].structure === null)!;
        const adjHex = neighbors(geo, borderHex).find((n) => state.hexes[n] !== undefined)!;
        state = withStructure(state, adjHex, seat, "workshop");
        // 把 borderHex 设为离家园地形 1 铲的地形，本轮回合计分设为 spadeEngineering
        const oneAway = (["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"] as const)
            .find((t) => Math.abs(["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"].indexOf(t) - ["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"].indexOf(home)) === 1)!;
        state = {
            ...state,
            hexes: { ...state.hexes, [borderHex]: { terrain: oneAway, structure: null } },
            board: { ...state.board, roundScores: ["spadeEngineering", ...state.board.roundScores.slice(1)] },
            round: 1,
        };
        const vp0 = state.players[seat].vp;
        const coins0 = state.players[seat].coins;
        const tools0 = state.players[seat].tools;
        // 只改造不建工坊：不能少花铲子（spades=0, build=false 非法）
        expect(validateMove(state, seat, { t: "terraformAndBuild", hex: borderHex, spades: 0, build: false })).not.toBeNull();
        // 建造工坊：spades=0 合法，工具只花 1（工坊费），得 3 分，不触发哥布林和铲子回合计分
        const built = applyMove(state, seat, { t: "terraformAndBuild", hex: borderHex, spades: 0, build: true });
        expect(built.state.hexes[borderHex].terrain).toBe(home);
        expect(built.state.players[seat].tools).toBe(tools0 - 1);
        expect(built.state.players[seat].coins).toBe(coins0 - 2); // 没拿哥布林 2 金币
        expect(built.state.players[seat].vp).toBe(vp0 + 3); // 只有边D 3 分，没有 spadeEngineering 2 分

        // 免费铲子决策（spades: 1）在需要 2 铲的边缘格建工坊：需求减 1 后刚好只需 1 把免费铲子，不额外花工具
        const twoAway = (["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"] as const)
            .find((t) => {
                const idx = ["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"];
                const d = Math.abs(idx.indexOf(t) - idx.indexOf(home));
                return Math.min(d, 7 - d) === 2;
            })!;
        const border2 = Object.keys(state.hexes).find((h) => h !== borderHex && isBorder(geo, h) && state.hexes[h].structure === null)!;
        const adj2 = neighbors(geo, border2).find((n) => state.hexes[n] !== undefined)!;
        let spState = withStructure(state, adj2, seat, "workshop");
        spState = {
            ...spState,
            hexes: { ...spState.hexes, [border2]: { terrain: twoAway, structure: null } },
            pending: [{ id: "free-sp-33", seat, kind: "spades", spades: 1, canBuild: true }],
        };
        const spTools0 = spState.players[seat].tools;
        const spBuilt = applyMove(spState, seat, { t: "decide", id: "free-sp-33", choice: { kind: "spades", hex: border2, build: true } });
        expect(spBuilt.state.hexes[border2].structure?.type).toBe("workshop");
        expect(spBuilt.state.players[seat].tools).toBe(spTools0 - 1); // 只花了 1 个工坊工具，免费铲够用
    });

    it("#34 TP宫殿：收入每行会 +1 能量 1 工具；建宫殿可批量将学校降级为行会", () => {
        let { before, seat, guildHex } = upgradeToPalace(34);
        // 预先摆两座自己的学校
        const otherHexes = Object.keys(before.hexes).filter((h) => h !== guildHex && before.hexes[h].structure === null).slice(0, 2);
        const p0 = before.players[seat];
        let s = withStructure(withStructure(before, otherHexes[0], seat, "school"), otherHexes[1], seat, "school");
        s = withPlayer(s, seat, { buildingsLeft: { ...p0.buildingsLeft, school: p0.buildingsLeft.school - 2 } });
        const up = applyMove(s, seat, { t: "upgrade", hex: guildHex, to: "palace" });
        expect(up.state.pending[0]?.kind === "palace" && up.state.pending[0].key === "tpDowngrade").toBe(true);
        // 降级第一座学校
        const d1 = applyMove(up.state, seat, { t: "decide", id: up.state.pending[0].id, choice: { kind: "palace", value: { hex: otherHexes[0] } } });
        expect(d1.state.hexes[otherHexes[0]].structure?.type).toBe("guild");
        expect(d1.events.some((e) => e.type === "downgraded" && e.to === "guild")).toBe(true);
        // 仍可继续降级第二座，然后结束
        expect(d1.state.pending[0]?.kind === "palace" && d1.state.pending[0].key === "tpDowngrade").toBe(true);
        const d2 = applyMove(d1.state, seat, { t: "decide", id: d1.state.pending[0].id, choice: { kind: "palace", value: { skip: true } } });
        // 收入里应包含 1 座行会带来的 +1 能量 +1 工具
        const incWithGuild = incomeOf(d2.state.players[seat], d2.state.options, d2.state.bridges, d2.state.hexes);
        const incNoGuild = incomeOf(d2.state.players[seat], d2.state.options, d2.state.bridges, withoutStructure(d2.state, otherHexes[0]).hexes);
        expect((incWithGuild.power ?? 0) - (incNoGuild.power ?? 0)).toBe(1);
        expect((incWithGuild.tools ?? 0) - (incNoGuild.tools ?? 0)).toBe(1);
    });

    it("#35 钥匙宫殿：建宫殿得 1 钥匙（不计城市）+ 2 书 + 4 学科各 +2；学科 9 级+ 收入翻倍", () => {
        const { after, before, seat } = upgradeToPalace(35);
        expect(after.players[seat].keys).toBe(before.players[seat].keys + 1);
        expect(after.players[seat].cityTiles).toEqual(before.players[seat].cityTiles);
        expect(after.players[seat].science.banking).toBe(before.players[seat].science.banking + 2);
        expect(after.players[seat].science.law).toBe(before.players[seat].science.law + 2);
        expect(after.players[seat].science.engineering).toBe(before.players[seat].science.engineering + 2);
        expect(after.players[seat].science.medicine).toBe(before.players[seat].science.medicine + 2);
        expect(after.pending.some((d) => d.kind === "bookColor" && d.count === 2)).toBe(true);

        // 银行到 9 级时，银行收入 3 金币翻倍为 6 金币
        const lv8 = withPlayer(after, seat, { science: { banking: 8, law: 0, engineering: 0, medicine: 0 } });
        const lv9 = withPlayer(after, seat, { science: { banking: 9, law: 0, engineering: 0, medicine: 0 } });
        expect((incomeOf(lv9.players[seat], lv9.options).coins ?? 0) - (incomeOf(lv8.players[seat], lv8.options).coins ?? 0)).toBe(6);
    });

    it("#36 吸魔宫殿：建宫殿 2 铲 10 分；2 格范围（桥两边算 1 步）吸能且少扣 2 分", () => {
        const { before, after, seat } = upgradeToPalace(36);
        expect(after.players[seat].vp).toBe(before.players[seat].vp + 10);
        expect(after.pending.some((d) => d.kind === "spades" && d.spades === 2)).toBe(true);

        // 清空棋盘，测试 2 格范围吸能与扣分 -2（吸 3 扣 0 自动吸，吸 4 扣 1）
        let s = answerAll(after).state;
        for (const h of Object.keys(s.hexes)) s = withoutStructure(s, h);
        const geo = geometryOf(s);
        // 建造者在 F8，座位 0 在距离 2 的陆地格放一座宫殿（3 能量）
        const n1 = neighbors(geo, "F8");
        const d2Hex = n1.flatMap((m) => neighbors(geo, m)).find((h) => h !== "F8" && !n1.includes(h) && s.hexes[h] !== undefined)!;
        s = withStructure(s, d2Hex, seat, "palace"); // 能量值 3
        s = withPlayer(s, seat, { power: [6, 0, 0] });
        expect(leechAmounts(s, 1, "F8")).toEqual([{ seat, power: 3 }]);
        // 吸 3 扣 0 → 自动免费吸能，不进 pending
        const l3 = leechDecisions(s, 1, "F8");
        expect(l3.state.pending).toHaveLength(0);
        expect(l3.events[0]).toMatchObject({ type: "leech", seat, power: 3, vpCost: 0, accepted: true });
        // 再加 1 座距离 2 的工坊（共 4 能量）→ 吸 4 扣 1，进 pending
        const d2Hex2 = n1.flatMap((m) => neighbors(geo, m)).find((h) => h !== "F8" && h !== d2Hex && !n1.includes(h) && s.hexes[h] !== undefined)!;
        const s4 = withStructure(s, d2Hex2, seat, "workshop");
        const l4 = leechDecisions(s4, 1, "F8");
        expect(l4.state.pending[0]).toMatchObject({ kind: "leech", seat, power: 4, vpCost: 1 });

        // 桥不算 1 步，桥两端算 1 步相邻：建造者在桥一端 endA，桥另一端 endB 的邻居 step2ViaBridge 距 endA 为 2 步，应被计入吸能
        let sb = answerAll(after).state;
        for (const h of Object.keys(sb.hexes)) sb = withoutStructure(sb, h);
        const allLand = Object.keys(sb.hexes);
        const endA = allLand[0]!;
        const endB = allLand[allLand.length - 1]!;
        const step2ViaBridge = neighbors(geo, endB).find((h) => h !== endA && !neighbors(geo, endA).includes(h) && sb.hexes[h] !== undefined)!;
        sb = { ...sb, bridges: [{ owner: 1, a: endA, b: endB }] };
        sb = withStructure(sb, step2ViaBridge, seat, "guild"); // 能量值 2
        sb = withPlayer(sb, seat, { power: [6, 0, 0] });
        expect(leechAmounts(sb, 1, endA)).toEqual([{ seat, power: 2 }]);
    });

    it("#37 航铲宫殿：建宫殿双轨 +1；航行上限 4（2 书、航行值 4）、改造上限 3（2 书、买 1 铲返 2 金币）", () => {
        const { before, after, seat } = upgradeToPalace(37);
        expect(after.players[seat].sailing).toBe(before.players[seat].sailing + 1);
        expect(after.players[seat].terraforming).toBe(before.players[seat].terraforming + 1);
        expect(trackRewards(after.players[seat], "sailing")).toHaveLength(5);
        expect(trackRewards(after.players[seat], "terraforming")).toHaveLength(4);

        // 推进到 4 级航行拿 2 书，航行值 = 4
        let s = turnOf(withPlayer(answerAll(after).state, seat, { sailing: 3, terraforming: 2, coins: 20, tools: 20, scholars: 3 }), seat);
        const sail4 = applyMove(s, seat, { t: "advanceTrack", track: "sailing" });
        expect(sail4.state.players[seat].sailing).toBe(4);
        expect(sailingValue(sail4.state.players[seat])).toBe(4);
        expect(sail4.state.pending.some((d) => d.kind === "bookColor" && d.count === 2)).toBe(true);

        // 推进到 3 级改造拿 2 书，随后 0 金币 2 工具在 1 铲格直接买铲建工坊（返还的 2 金币可直接付工坊费）
        const tf3 = applyMove(turnOf(answerAll(sail4.state).state, seat), seat, { t: "advanceTrack", track: "terraforming" });
        expect(tf3.state.players[seat].terraforming).toBe(3);
        expect(tf3.state.pending.some((d) => d.kind === "bookColor" && d.count === 2)).toBe(true);

        const poor = turnOf(withPlayer(answerAll(tf3.state).state, seat, { coins: 0, tools: 2 }), seat);
        const oneSpadeBuild = getLegalMoves(poor, seat).find((m) => m.t === "terraformAndBuild" && m.build && m.spades === 1);
        expect(oneSpadeBuild).toBeDefined();
        const built = applyMove(poor, seat, oneSpadeBuild!);
        expect(built.state.players[seat].coins).toBe(0);
        expect(built.state.players[seat].tools).toBe(0);
    });

    it("#38 钱铲宫殿：特殊行动按全图行会发金币；3 金币买 1 铲（可混付）得 1 能量 1 分", () => {
        let { state, seat } = setupPalace(38);
        state = withStructure(state, "A1", seat, "guild");
        state = withStructure(state, "A2", seat, "guild", { neutral: true });
        state = withStructure(state, "A3", 1, "guild");
        const coins0 = state.players[seat].coins;
        const sp = applyMove(state, seat, { t: "specialAction", source: "palace:38" });
        expect(sp.state.players[seat].coins).toBe(coins0 + 5); // 2*2 + 1*1

        // 买 1 铲用 3 金币：得 1 能量 1 分
        let s2 = turnOf(withPlayer(state, seat, { coins: 10, tools: 1, power: [4, 0, 0] }), seat);
        const coinMove = getLegalMoves(s2, seat).find((m) => m.t === "terraformAndBuild" && m.build && m.spades >= 1 && (m.coinSpades ?? 0) === 1);
        expect(coinMove).toBeDefined();
        const vp0 = s2.players[seat].vp;
        const res = applyMove(s2, seat, coinMove!);
        expect(res.state.players[seat].vp).toBeGreaterThanOrEqual(vp0 + 1);
        expect(res.events.some((e) => e.type === "resources" && e.seat === seat && e.delta.power === 1 && e.delta.vp === 1)).toBe(true);
    });

    it("#39 盖FAV宫殿：无能力板不可用；覆盖已有板块后失去效果且仍不可再拿，拿新板不拿左侧学科但触发哲学家", () => {
        let { state, seat } = setupPalace(39, { faction: "philosophers" });
        // 没有能力板时不可用
        state = withPlayer(state, seat, { competencies: [] });
        expect(validateMove(state, seat, { t: "specialAction", source: "palace:39" })).not.toBeNull();

        // 给一块有收入的能力板块
        state = withPlayer(state, seat, { competencies: ["incomeVpCoins"] });
        const incBefore = incomeOf(state.players[seat], state.options);
        const sp = applyMove(state, seat, { t: "specialAction", source: "palace:39" });
        const covD = sp.state.pending[0];
        expect(covD?.kind === "palace" && covD.key === "coverCompetency").toBe(true);
        const afterCov = applyMove(sp.state, seat, { t: "decide", id: covD!.id, choice: { kind: "palace", value: { tile: "incomeVpCoins" } } });
        expect(coveredCompetenciesOf(afterCov.state.players[seat])).toEqual(["incomeVpCoins"]);
        expect(afterCov.state.players[seat].competencies).toEqual([]);
        const incAfter = incomeOf(afterCov.state.players[seat], afterCov.state.options);
        expect((incBefore.vp ?? 0) - (incAfter.vp ?? 0)).toBe(3);

        // 下一步选新能力板块：列表不含已被覆盖的 incomeVpCoins，且 plain=true
        const takeD = afterCov.state.pending[0];
        expect(takeD?.kind).toBe("competency");
        if (takeD?.kind === "competency") {
            expect(takeD.plain).toBe(true);
            expect(takeD.options).not.toContain("incomeVpCoins");
        }
    });

    it("#40 奖励板宫殿：特殊行动换板（结算交还板 pass、得拿取板收入并拿场上金币）；pass 放魔力标记仅限制自己特殊行动", () => {
        let { state, seat } = setupPalace(40);
        state = withPlayer(state, seat, { bonusTile: "workshopPass" });
        state = {
            ...state,
            board: { ...state.board, bonusTiles: [{ id: "coins6", coins: 4 }, { id: "power4coins2", coins: 2 }] },
        };
        const workshops = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.type === "workshop").length;
        const coins0 = state.players[seat].coins;
        const vp0 = state.players[seat].vp;

        const sp = applyMove(state, seat, { t: "specialAction", source: "palace:40" });
        const d = sp.state.pending[0];
        expect(d?.kind === "palace" && d.key === "swapBonusTile").toBe(true);
        const swapped = applyMove(sp.state, seat, { t: "decide", id: d!.id, choice: { kind: "palace", value: { tile: "coins6" } } });
        // 结算了 workshopPass 的 pass 分，拿走了板上积攒的 4 金币，并获得了 coins6 的 6 金币收入（共 +10 金币）
        expect(swapped.state.players[seat].vp).toBe(vp0 + workshops);
        expect(swapped.state.players[seat].coins).toBe(coins0 + 4 + 6);
        expect(swapped.state.players[seat].bonusTile).toBe("coins6");

        // pass 时在交还板 coins6 上放魔力标记（持续至下轮末）
        const passed = applyMove(turnOf(swapped.state, seat), seat, { t: "pass", bonusTile: "power4coins2" });
        expect(bonusLockOf(passed.state.players[seat])).toEqual({ tile: "coins6", untilRound: state.round + 1 });

        // 下一轮特殊行动不能选 coins6，但 pass 可以选 coins6
        const nextR = turnOf({ ...passed.state, round: state.round + 1, players: passed.state.players.map((p) => ({ ...p, passed: false, specialsUsed: [] })) }, seat);
        const sp2 = applyMove(nextR, seat, { t: "specialAction", source: "palace:40" });
        const swapChoices = getLegalMoves(sp2.state, seat);
        expect(swapChoices.every((m) => !(m.t === "decide" && m.choice.kind === "palace" && (m.choice.value as { tile?: string }).tile === "coins6"))).toBe(true);
        expect(validateMove(nextR, seat, { t: "pass", bonusTile: "coins6" })).toBeNull();

        // 其他玩家拿走被锁的 coins6 后，魔力标记立即移除
        const otherTakes = applyMove(turnOf(nextR, 1), 1, { t: "pass", bonusTile: "coins6" });
        expect(bonusLockOf(otherTakes.state.players[seat])).toBeNull();
    });

    it("#41 贴板宫殿：玩家自选碗 I/II 移至碗 III 数量；R5 含终局 R6，R6 含 R1 且 R1 铲 2 分变 1 分", () => {
        let { state, seat } = setupPalace(41);
        state = withPlayer(state, seat, { power: [4, 4, 0] });
        const sp = applyMove(state, seat, { t: "specialAction", source: "palace:41" });
        const d = sp.state.pending[0];
        expect(d?.kind === "palace" && d.key === "movePowerToBowl3").toBe(true);
        // 玩家选择从碗 I 移 2、碗 II 移 3 → 碗 III +5
        const moved = applyMove(sp.state, seat, { t: "decide", id: d!.id, choice: { kind: "palace", value: { from1: 2, from2: 3 } } });
        expect(moved.state.players[seat].power).toEqual([2, 1, 5]);

        // 第 5 轮：按 R5 + R6 + 终局 R6 计分
        const baseBoard = {
            ...state.board,
            roundScores: ["spadeEngineering", "guildLaw", "schoolBanking", "bigMedicine", "workshopLaw", "workshopBanking"] as typeof state.board.roundScores,
            finalRoundScore: "workshop" as const,
        };
        let r5 = turnOf({ ...state, round: 5, board: baseBoard }, seat);
        const geo41 = geometryOf(r5);
        const ownHex41 = Object.keys(r5.hexes).find((h) => r5.hexes[h].structure?.owner === seat)!;
        const adj41 = neighbors(geo41, ownHex41).find((h) => r5.hexes[h]?.structure === null)!;
        r5 = { ...r5, hexes: { ...r5.hexes, [adj41]: { terrain: r5.players[seat].homeTerrain, structure: null } } };
        const buildR5 = getLegalMoves(r5, seat).find((m) => m.t === "terraformAndBuild" && m.build && m.spades === 0)!;
        const vp5 = r5.players[seat].vp;
        const afterR5 = applyMove(r5, seat, buildR5);
        // R5 工坊 2 + R6 工坊 2 + 终局 R6 工坊 2 = +6 分
        expect(afterR5.state.players[seat].vp).toBe(vp5 + 6);

        // 第 6 轮：R1 是 spadeEngineering，用 1 铲只额外得 1 分（而非 2 分）
        const home41 = state.players[seat].homeTerrain;
        const terrains41 = ["desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland"] as const;
        const oneAway41 = terrains41[(terrains41.indexOf(home41) + 1) % 7];
        let r6 = turnOf({
            ...state,
            round: 6,
            board: baseBoard,
            hexes: { ...state.hexes, [adj41]: { terrain: oneAway41, structure: null } },
        }, seat);
        const digR6 = getLegalMoves(r6, seat).find((m) => m.t === "terraformAndBuild" && !m.build && m.spades === 1)!;
        const vp6 = r6.players[seat].vp;
        const afterR6 = applyMove(r6, seat, digR6);
        expect(afterR6.state.players[seat].vp).toBe(vp6 + 1);
    });
});

describe("全 21 块 DIY 宫殿完整随机对局不变量压测", () => {
    for (const [playerCount, seed] of [[2, "diy-p-2p"], [3, "diy-p-3p"], [4, "diy-p-4p"], [5, "diy-p-5p"]] as const) {
        it(`${playerCount} 人全摆轮抽（含全部 21 块 DIY 宫殿、扩展）：随机打到终局，每步不变量全成立`, () => {
            let state: GameState = createGame({
                playerCount,
                mapId: playerCount === 2 ? "aoi-small" : "aoi-base",
                setupMode: { kind: "draft", order: "snake", all: true },
                expansion: true,
                communityPalaces: ALL_21,
            }, seed);
            let rng = 12345 + playerCount * 997;
            const nextRand = () => {
                rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
                return rng / 4294967296;
            };
            let steps = 0;
            while (state.phase !== "ended" && steps < 4000) {
                const seat = state.pending.length > 0 ? state.pending[0].seat : state.turn!.seat;
                let moves = getLegalMoves(state, seat);
                // 轮抽阶段优先拿 DIY 宫殿，确保整局真的用到 DIY 宫殿
                if (state.pending[0]?.kind === "draftPick") {
                    const diyPick = moves.filter((m) => m.t === "decide" && m.choice.kind === "draftPick" && m.choice.item.category === "palaceTile" && m.choice.item.id >= 21);
                    if (diyPick.length > 0) moves = diyPick;
                }
                expect(moves.length).toBeGreaterThan(0);
                const move = pickRandomMove(state, moves, nextRand) ?? moves[0];
                const picked = state.pending[0]?.kind === "draftPick" ? moves[Math.floor(nextRand() * moves.length)] : move;
                state = applyMove(state, seat, picked).state;
                const errs = invariantErrors(state);
                if (errs.length > 0) throw new Error(`第 ${steps} 步不变量失败（${JSON.stringify(picked)}）：${errs.join("；")}`);
                steps += 1;
            }
            expect(state.phase).toBe("ended");
            expect(state.finalScores).not.toBeNull();
        });
    }
});
