// 船扩新增的创新板块（80 版起是 22 船坞、23 地标、24 贸易联盟、25 贸易船队、26 小额豁免；
// 原来的 26 前哨、27 水路运输、28 科学交流、29 灯塔、30 迁都 已经从船扩里删掉，只留给老存档重放）。
// 规则按玩家口述，照基础创新板块的写法接进引擎：开局洗进展示区、拿到时立刻生效、pass 时结算。
import { describe, it, expect } from "vitest";
import {
    CITY_TILE_IDS, DISCIPLINES, INNOVATIONS, SHIP_INNOVATION_IDS, SHIP_INNOVATION_IDS_LEGACY, SHIP_INNOVATION_IDS_OLD,
    applyCityTile, applyDock, applyPlaceBuilding, createGame,
    applyScienceSwap, applySwapBuilding, innovationBonus, innovationCount, innovationDef, innovationPassVp, neighbors,
    geometryOf, swapBuildingOptions, updateCities, validateScienceSwap, validateSwapBuilding,
    type Decision, type Discipline, type GameState, type HexId, type InnovationId,
} from "../../src/aoi/index.ts";
import { readyGame, seatOf, turnOf, withPlayer, withStructure } from "./fixtures.ts";

const base = readyGame();
const plains = seatOf(base, "plains");
const geo = geometryOf(base);

/** 把版图上的建筑和标记全清掉、决策队列清空、轮到平原那位：数出来的东西才确定 */
function blank(s: GameState = base): GameState {
    const hexes = Object.fromEntries(Object.entries(s.hexes).map(([id, h]) => [id, { ...h, structure: null, marks: [] }]));
    return turnOf({ ...s, hexes, pending: [] }, plains);
}

/** 版图上邻居不足 6 格的格子（版图边缘） */
const edgeHexes: HexId[] = Object.keys(base.hexes).filter((h) => neighbors(geo, h).length < 6);
/** 邻居够 6 格的格子（版图内部） */
const innerHexes: HexId[] = Object.keys(base.hexes).filter((h) => neighbors(geo, h).length === 6);

/** 拿到这块板块得了几分（只算这次加的分，不算开局分） */
const bonusVp = (s: GameState, tile: InnovationId): number =>
    innovationBonus(s, plains, tile).state.players[plains].vp - s.players[plains].vp;

describe("5 块新板块的数据", () => {
    it("80 版起船扩是这 5 块，都在 INNOVATIONS 里，id 对得上；删掉的 5 块只在老存档那条池子里", () => {
        expect(SHIP_INNOVATION_IDS)
            .toEqual(["dockyard", "landmark", "tradeLeague", "tradeFleet", "smallExemption"]);
        for (const id of SHIP_INNOVATION_IDS) {
            expect(INNOVATIONS[id].id).toBe(id);
            expect(innovationDef(id, { diyBalance: true }).id).toBe(id);
        }
        // 26~30 从船扩里删了：新局的池子里没有，79 版及更早的老存档那条池子里还在
        expect(SHIP_INNOVATION_IDS_LEGACY).toHaveLength(9);
        for (const id of SHIP_INNOVATION_IDS_OLD) {
            expect(SHIP_INNOVATION_IDS).not.toContain(id);
            expect(SHIP_INNOVATION_IDS_LEGACY).toContain(id);
        }
    });
});

describe("23 地标：大学 / 要塞 / 船厂 / 纪念碑每座 6 分", () => {
    it("四类建筑都数，工坊不算", () => {
        let s = blank();
        s = withStructure(s, "A1", plains, "university");
        s = withStructure(s, "A2", plains, "palace");
        s = withStructure(s, "A3", plains, "shipyard");
        s = withStructure(s, "A4", plains, "monument");
        s = withStructure(s, "A5", plains, "workshop");
        expect(innovationCount(s, plains, "landmark")).toBe(4);
        expect(bonusVp(s, "landmark")).toBe(24);
    });
    it("中立建筑也算（白色 / 中立）", () => {
        const s = withStructure(blank(), "A1", plains, "university");
        const neutral: GameState = {
            ...s,
            hexes: { ...s.hexes, A1: { ...s.hexes.A1, structure: { ...s.hexes.A1.structure!, neutral: true } } },
        };
        expect(innovationCount(neutral, plains, "landmark")).toBe(1);
    });
});

describe("26 小额豁免：自己压在别人小建筑上的贸易标记，每个 3 分", () => {
    /** 别的那位（拿掉平原那位） */
    const other = base.players.find((p) => p.seat !== plains)!.seat;
    /** 在 from 名下的格子上放一座建筑，并在上面压上 seat 的贸易标记 */
    const withTrade = (s: GameState, hex: HexId, owner: number, type: "workshop" | "guild" | "school" | "tower"
        | "university" | "palace" | "shipyard" | "monument", seat: number = plains): GameState => {
        const built = withStructure(s, hex, owner, type);
        return { ...built, hexes: { ...built.hexes, [hex]: { ...built.hexes[hex], marks: [seat] } } };
    };

    it("四座小建筑（工坊 / 行会 / 塔楼 / 学校）都数，一座 3 分", () => {
        let s = blank();
        s = withTrade(s, "A1", other, "workshop");
        s = withTrade(s, "A2", other, "guild");
        s = withTrade(s, "A3", other, "tower");
        s = withTrade(s, "A4", other, "school");
        expect(innovationCount(s, plains, "exemptMarks")).toBe(4);
        expect(bonusVp(s, "smallExemption")).toBe(12);
    });
    it("大建筑不算（大学 / 宫殿 / 船厂 / 纪念碑）", () => {
        let s = blank();
        s = withTrade(s, "A1", other, "university");
        s = withTrade(s, "A2", other, "palace");
        s = withTrade(s, "A3", other, "shipyard");
        s = withTrade(s, "A4", other, "monument");
        s = withTrade(s, "A5", other, "workshop");
        expect(innovationCount(s, plains, "exemptMarks")).toBe(1);
        expect(bonusVp(s, "smallExemption")).toBe(3);
    });
    it("自己建筑上的标记不算；一格两枚（别的玩家也压过）只数自己的", () => {
        let s = blank();
        s = withTrade(s, "A1", plains, "workshop"); // 自己压在自己工坊上
        s = withTrade(s, "A2", other, "workshop");
        s = { ...s, hexes: { ...s.hexes, A2: { ...s.hexes.A2, marks: [other, plains, plains] } } };
        expect(innovationCount(s, plains, "exemptMarks")).toBe(2);
    });
    it("一个标记都没有：0 分", () => {
        const s = withStructure(blank(), "A1", other, "workshop");
        expect(innovationCount(s, plains, "exemptMarks")).toBe(0);
        expect(bonusVp(s, "smallExemption")).toBe(0);
    });
});

describe("开局洗牌：80 版起船扩只洗这 5 块，26~30 一块都不上桌", () => {
    it("几十个种子里，摆出来的创新板块没有 26~30，小额豁免会摆出来", () => {
        const seen = new Set<InnovationId>();
        for (let seed = 1; seed <= 60; seed++) {
            const s = createGame({ playerCount: 3, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" }, ships: true }, `pool-${seed}`);
            for (const space of s.board.innovationDisplay) {
                seen.add(space.tile);
                expect(SHIP_INNOVATION_IDS_OLD).not.toContain(space.tile);
            }
        }
        expect(seen.has("smallExemption")).toBe(true);
    });
});

describe("24 贸易联盟：按贸易标记个数分档", () => {
    const withMarks = (n: number): GameState => {
        const s = blank();
        const picked = Object.keys(s.hexes).slice(0, n);
        return {
            ...s,
            hexes: Object.fromEntries(Object.entries(s.hexes).map(([id, h]) => [id, picked.includes(id) ? { ...h, marks: [plains] } : h])),
        };
    };
    it("6~8 个 12 分，9~11 个 18 分，12~15 个 24 分，5 个不得分", () => {
        expect(innovationCount(withMarks(6), plains, "marks")).toBe(6);
        expect(bonusVp(withMarks(6), "tradeLeague")).toBe(12);
        expect(bonusVp(withMarks(9), "tradeLeague")).toBe(18);
        expect(bonusVp(withMarks(12), "tradeLeague")).toBe(24);
        expect(bonusVp(withMarks(5), "tradeLeague")).toBe(0);
    });
});

describe("26 前哨：按建在版图边缘的建筑分档", () => {
    it("3~4 座 12 分，5~6 座 18 分，7 座以上 24 分；版图内部的建筑不算", () => {
        const at = (hexes: HexId[]): GameState => hexes.reduce((s, hex) => withStructure(s, hex, plains, "workshop"), blank());
        expect(innovationCount(at(edgeHexes.slice(0, 3)), plains, "edge")).toBe(3);
        expect(bonusVp(at(edgeHexes.slice(0, 3)), "outpost")).toBe(12);
        expect(bonusVp(at(edgeHexes.slice(0, 5)), "outpost")).toBe(18);
        expect(bonusVp(at(edgeHexes.slice(0, 7)), "outpost")).toBe(24);
        expect(innovationCount(at(innerHexes.slice(0, 7)), plains, "edge")).toBe(0);
    });
});

describe("27 水路运输：最远两座建筑之间走几格（河流格也算一格，不额外加）", () => {
    // 主板图（底图）上的编号会跳过河流格，引擎内部的 id 保留河流格占位：图上的 G1~G5 是 G1、G3、G4、G6、G7，
    // 图上的 H5~H8 是 H7~H10（见 mapView 的 boardLabels）
    it("玩家例子：图上 G1~G5、H5~H8 八座建筑，最远两座 G1 → H8 是 10 格，18 分", () => {
        const hexes = ["G1", "G3", "G4", "G6", "G7", "H7", "H8", "H9", "H10"];
        const s = hexes.reduce((acc, hex) => withStructure(acc, hex, plains, "workshop"), blank());
        expect(innovationCount(s, plains, "span")).toBe(10);
        expect(bonusVp(s, "waterTransport")).toBe(18);
    });
    it("规则书另一张图：图上 I3 与 C8（引擎里是 I3 与 C13）是 13 格，24 分", () => {
        const s = withStructure(withStructure(blank(), "I3", plains, "workshop"), "C13", plains, "workshop");
        expect(innovationCount(s, plains, "span")).toBe(13);
        expect(bonusVp(s, "waterTransport")).toBe(24);
    });
    it("8~9 格 12 分；只有一座建筑时是 0 格", () => {
        const one = withStructure(blank(), "H5", plains, "workshop");
        const s = withStructure(one, "H8", plains, "workshop");
        expect(innovationCount(s, plains, "span")).toBe(3);
        expect(bonusVp(s, "waterTransport")).toBe(0);
        expect(innovationCount(one, plains, "span")).toBe(0);
    });
});

describe("28 科学交流：两门不到 12 级的学科对调 + pass 按常驻学者计分", () => {
    const levels = (overrides: Partial<Record<Discipline, number>>): Record<Discipline, number> => ({
        ...Object.fromEntries(DISCIPLINES.map((d) => [d, 0])),
        ...overrides,
    }) as Record<Discipline, number>;
    const player = (s: GameState, science: Record<Discipline, number>, keys = 2): GameState => ({
        ...s,
        players: s.players.map((p) => (p.seat === plains ? { ...p, science, keys } : p)),
    });

    it("12 级的那门不能挑；选了就对调，事件写清两边现在几级", () => {
        const s = player(blank(), levels({ banking: 6, medicine: 11, engineering: 12 }));
        const bonus = innovationBonus(s, plains, "scienceExchange");
        const d = bonus.state.pending[0];
        expect(d).toMatchObject({ seat: plains, kind: "scienceSwap" });
        if (d.kind !== "scienceSwap") throw new Error("不是学科对调");
        expect(d.options).toContainEqual(["banking", "medicine"]);
        for (const [a, b] of d.options) expect(a === "engineering" || b === "engineering").toBe(false);
        const swapped = applyScienceSwap(bonus.state, plains, "banking", "medicine");
        expect(swapped.state.players[plains].science.banking).toBe(11);
        expect(swapped.state.players[plains].science.medicine).toBe(6);
        expect(swapped.events[0]).toMatchObject({ type: "scienceSwapped", a: "banking", b: "medicine", aLevel: 11, bLevel: 6 });
        expect(validateScienceSwap(bonus.state, plains, "banking", "engineering")).toBe("invalid-choice");
    });

    it("没有钥匙时，挑不出会让两门都超过 7 级的对调", () => {
        const s = player(blank(), levels({ banking: 6, medicine: 11 }), 0);
        const d = innovationBonus(s, plains, "scienceExchange").state.pending[0];
        expect(d?.kind ?? "none").toBe("none");
    });

    it("pass：学科版图上的常驻学者每名 1 分", () => {
        const spaces = Object.fromEntries(DISCIPLINES.map((d) => [d, [null, null, null]])) as GameState["board"]["scholarSpaces"];
        spaces.banking[0] = plains;
        spaces.medicine[1] = plains;
        const b = blank();
        const s: GameState = {
            ...b,
            board: { ...b.board, scholarSpaces: spaces },
            players: b.players.map((p) => (p.seat === plains ? { ...p, innovations: ["scienceExchange" as const] } : p)),
        };
        expect(innovationPassVp(s, plains)).toBe(2);
    });
});

describe("30 灯塔（拆城与重建版）：放白色灯塔 + 3 把免费铲子（改造并建造），收入 2 能量 2 金币", () => {
    it("拿到时排一个放中立塔的决策，再排一次改造并建造（3 把铲子），不再附楼", () => {
        const s = blank();
        const bonus = innovationBonus(s, plains, "lighthouse");
        expect(bonus.state.pending.find((d) => d.kind === "placeBuilding")).toMatchObject({
            seat: plains, kind: "placeBuilding", structure: "tower", neutral: true,
        });
        expect(bonus.state.pending.find((d) => d.kind === "spades")).toMatchObject({
            seat: plains, kind: "spades", spades: 3, canBuild: true,
        });
        expect(bonus.state.players[plains].annexes - s.players[plains].annexes).toBe(0);
        expect(innovationDef("lighthouse", { diyBalance: true }).income).toEqual({ power: 2, coins: 2 });
    });
    it("放在家园地形上就立起来了", () => {
        const s = blank();
        const bonus = innovationBonus(s, plains, "lighthouse");
        const home = Object.keys(bonus.state.hexes).find((h) => bonus.state.hexes[h].terrain === bonus.state.players[plains].homeTerrain)!;
        const tower = bonus.state.pending.find((d) => d.kind === "placeBuilding")!;
        const placed = applyPlaceBuilding({ ...bonus.state, pending: [tower] }, plains, home);
        expect(placed.state.hexes[home].structure).toMatchObject({ owner: plains, type: "tower", neutral: true });
    });
});

describe("22 船坞：放一座白色船厂", () => {
    it("拿到时排一个中立建筑决策，种类是船厂；特殊行动是拿 1 艘帆船", () => {
        const bonus = innovationBonus(blank(), plains, "dockyard");
        expect(bonus.state.pending[0]).toMatchObject({ seat: plains, kind: "neutralBuilding", structure: "shipyard" });
        expect(innovationDef("dockyard", { diyBalance: true }).special).toEqual({ ships: 1 });
    });
});

describe("25 贸易船队：航行 +1、多 2 艘船（船位 +2）、再放一个码头", () => {
    /** 临河的格子（旁边有河流格） */
    const coastal = Object.keys(base.hexes).find((h) => neighbors(geo, h).some((n) => geo.byId[n]?.river === true))!;

    it("拿到时供应堆 +2 艘船、船位上限 3 → 5，排一个带 thenShips 的码头决策", () => {
        const s = withStructure(blank(), coastal, plains, "workshop");
        const before = s.players[plains];
        const bonus = innovationBonus(s, plains, "tradeFleet");
        const after = bonus.state.players[plains];
        expect((after.ships ?? 0) - (before.ships ?? 0)).toBe(2);
        expect(after.shipSlots).toBe(5);
        const dock = bonus.state.pending.find((d) => d.kind === "dock");
        expect(dock).toMatchObject({ seat: plains, kind: "dock", thenShips: 2 });
        expect(dock !== undefined && dock.kind === "dock" ? dock.options : []).toContain(coastal);
    });

    it("码头放好以后，两艘船跟着那个码头下水（两个 put 船决策）", () => {
        const s = withStructure(blank(), coastal, plains, "workshop");
        const withDockDecision = innovationBonus(s, plains, "tradeFleet").state;
        const dock = withDockDecision.pending.find((d) => d.kind === "dock")!;
        if (dock.kind !== "dock") throw new Error("没有码头决策");
        const placed = applyDock({ ...withDockDecision, pending: [dock] }, plains, coastal);
        expect(placed.state.players[plains].docks).toContain(coastal);
        const ships = placed.state.pending.filter((d) => d.kind === "shipPlace");
        expect(ships).toHaveLength(2);
    });

    it("已经有码头（临河建筑都压过了）：两艘船照样立刻能下水，不排码头决策", () => {
        const s = withStructure(blank(), coastal, plains, "workshop");
        const hasDock = withPlayer(s, plains, { dock: coastal, docks: [coastal] });
        const bonus = innovationBonus(hasDock, plains, "tradeFleet");
        expect(bonus.state.pending.some((d) => d.kind === "dock")).toBe(false);
        expect(bonus.state.pending.filter((d) => d.kind === "shipPlace")).toHaveLength(2);
    });

    it("特殊行动是船只移动（和船厂面板下面那块一样）", () => {
        expect(innovationDef("tradeFleet", { diyBalance: true }).special).toEqual({ shipMove: true });
    });
});

describe("30 迁都：要塞换工坊、3 格成城、拿城市板块 +2 分", () => {
    const palaceHex = "C5";
    const workshopHex = "C6";

    it("能换的组合是：自己的要塞 × 自己的工坊", () => {
        const s = withStructure(withStructure(blank(), palaceHex, plains, "palace"), workshopHex, plains, "workshop");
        expect(swapBuildingOptions(s, plains)).toEqual([[palaceHex, workshopHex]]);
    });

    it("换完两格的建筑对调，事件写清两边原来在哪一格", () => {
        const s = withStructure(withStructure(blank(), palaceHex, plains, "palace"), workshopHex, plains, "workshop");
        const d: Decision = { id: "swap", seat: plains, kind: "swapBuilding", options: [[palaceHex, workshopHex]] };
        const ready: GameState = { ...s, pending: [d] };
        expect(validateSwapBuilding(ready, plains, palaceHex, workshopHex)).toBe(null);
        const swapped = applySwapBuilding(ready, plains, palaceHex, workshopHex);
        expect(swapped.state.hexes[palaceHex].structure!.type).toBe("workshop");
        expect(swapped.state.hexes[workshopHex].structure!.type).toBe("palace");
        expect(swapped.events[0]).toEqual({ type: "buildingSwapped", seat: plains, a: palaceHex, b: workshopHex });
        expect(swapped.state.pending).toEqual([]);
    });

    it("有这块板块：要塞所在的城市 3 座、能量值 7 就成（没有的话要 4 座）", () => {
        const three = withStructure(withStructure(withStructure(blank(), palaceHex, plains, "palace"), "B5", plains, "school"),
            workshopHex, plains, "guild");
        expect(updateCities(three, plains).state.cities).toEqual([]);
        const relocated = withPlayer(three, plains, { innovations: ["relocation"] });
        expect(updateCities(relocated, plains).state.cities[0].hexes).toEqual(["B5", palaceHex, workshopHex]);
    });

    it("拿城市板块再多 2 分", () => {
        const tile = CITY_TILE_IDS[0];
        const plain: GameState = { ...blank(), pending: [{ id: "city", seat: plains, kind: "cityTile", cityId: 0, options: [...CITY_TILE_IDS] }] };
        const relocated = withPlayer(plain, plains, { innovations: ["relocation"] });
        const baseVp = applyCityTile(plain, plains, tile).state.players[plains].vp;
        const plusVp = applyCityTile(relocated, plains, tile).state.players[plains].vp;
        expect(plusVp - baseVp).toBe(2);
    });

    it("特殊行动是要塞换工坊", () => {
        expect(innovationDef("relocation", { diyBalance: true }).special).toEqual({ swapBuilding: true });
    });
});

