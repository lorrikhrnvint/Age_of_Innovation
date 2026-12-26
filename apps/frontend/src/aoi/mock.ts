// 假数据：一局进行到第 2 轮的 3 人游戏。
// 只用来在引擎和服务器接好之前预览界面；M2 起换成服务器发来的快照。
import {
    CONTRACT_VERSION, INNOVATION_IDS, STARTING_VP, initialHexes, layInnovations,
    type GameState, type HexId, type HexState, type PlayerState, type Seat, type StructureType, type Terrain,
} from "@aoi/engine/aoi";
import { AOI_BASE } from "./mapView.ts";

export const MOCK_NAMES = ["小唐", "朋友A", "朋友B"];
export const MOCK_MY_SEAT = 0;

function player(p: Partial<PlayerState> & Pick<PlayerState, "seat" | "faction" | "homeTerrain">): PlayerState {
    return {
        planning: p.homeTerrain,
        vp: STARTING_VP,
        coins: 0, tools: 0, scholars: 0, scholarsInSupply: 7,
        books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        power: [5, 7, 0],
        bridges: 3, sailing: 0, terraforming: 0,
        science: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        keys: 0,
        buildingsLeft: { workshop: 9, guild: 4, school: 3, university: 1, palace: 1, shipyard: 1 },
        palaceTile: null, innovations: [], competencies: [], cityTiles: [], bonusTile: null,
        specialsUsed: [], annexes: 0, unlocks: 0, boxes: 0, ships: 3, passed: false,
        ...p,
    };
}

/** 朋友A 的城市 */
const CITY_HEXES: HexId[] = ["B1", "C1", "D1", "D2"];

/**
 * 地图上的建筑。和下面每位玩家的 buildingsLeft 对得上：
 *  - 小唐（平原）：工坊 E1、E4（E4 原来是沙漠，改造过），行会 G3，学校 E3
 *  - 朋友A（山脉）：工坊 C1（原来是荒地）、D1（原来是沙漠），行会 D2（刚升级，挨着小唐的学校，所以小唐有一次吸能量的机会），
 *    宫殿 B1，一座桥 B1—A3。B1、C1、D1、D2 连在一起，能量值 3 + 1 + 1 + 2 = 7，组成了一个城市
 *  - 朋友B（湖泊）：工坊 F12、B11，行会 E10（航行 2 级，隔两格河也能到）
 */
function mockHexes(): Record<HexId, HexState> {
    const hexes = initialHexes(AOI_BASE);
    const put = (id: HexId, owner: Seat, type: StructureType, terraformedTo?: Terrain) => {
        hexes[id] = {
            terrain: terraformedTo ?? hexes[id].terrain,
            structure: { owner, type, neutral: false, annex: false, city: CITY_HEXES.includes(id) ? 0 : null },
        };
    };
    put("E1", 0, "workshop");
    put("E4", 0, "workshop", "plains");
    put("G3", 0, "shipyard");   // 船扩：小唐的行会升成了船厂（4 工具 6 金币），船厂面板下面那块"船只移动"才能用
    put("E3", 0, "school");
    put("C1", 1, "workshop", "mountain");
    put("D1", 1, "workshop", "mountain");
    put("D2", 1, "guild");
    put("B1", 1, "palace");
    put("F12", 2, "workshop");
    put("B11", 2, "workshop");
    put("E10", 2, "guild");
    put("E9", 2, "shipyard");   // 船扩：朋友B 的第二座行会升成了船厂（4 工具 6 金币）
    // 船扩：朋友A 的行会 D2 被两家做过交易（小唐、朋友B），那栋楼上并排压着两个贸易标记
    hexes["D2"] = { ...hexes["D2"], marks: [0, 2] };
    return hexes;
}

export const MOCK_STATE: GameState = {
    contractVersion: CONTRACT_VERSION,
    version: 37,
    options: { playerCount: 3, mapId: "aoi-base", setupMode: { kind: "sets" } },
    rng: 20261124,
    round: 2,
    phase: "actions",
    turnOrder: [1, 0, 2],
    nextTurnOrder: [],
    turn: { seat: 0, mainActionDone: false, builtHexes: [] },   // 朋友A 刚结束回合，轮到小唐
    pending: [{ id: "d-41", seat: 0, kind: "leech", from: 1, power: 2, vpCost: 1 }],
    hexes: mockHexes(),
    bridges: [{ owner: 1, a: "B1", b: "A3" }],
    cities: [{ id: 0, owner: 1, hexes: CITY_HEXES, tile: "power" }],
    players: [
        player({
            seat: 0, faction: "philosophers", homeTerrain: "plains",
            vp: 27, coins: 6, tools: 4, scholars: 1, scholarsInSupply: 4, boxes: 9, ships: 1,
            shipPos: { 0: "E5", 1: "D9" }, marks: 14, dock: "G3",   // 船扩：一艘停在 E4 旁边的河上，一艘停在朋友B 船厂/行会旁边的河上（方便试上岸换贸易标记）；D2 上已经放掉 1 个标记；码头压在自己临河的船厂下
            books: { banking: 1, law: 2, engineering: 0, medicine: 0 },
            power: [2, 8, 2], sailing: 1, terraforming: 1,
            science: { banking: 3, law: 5, engineering: 1, medicine: 0 },
            buildingsLeft: { workshop: 7, guild: 4, school: 2, university: 1, palace: 1, shipyard: 0 },
            competencies: ["incomeVpCoins"], bonusTile: "levelAction",
        }),
        player({
            seat: 1, faction: "moles", homeTerrain: "mountain",
            vp: 31, coins: 2, tools: 5, scholars: 0, scholarsInSupply: 5, keys: 1, boxes: 4, ships: 1,
            shipPos: { 0: "G5", 1: "G9" }, marks: 15, dock: "B1",   // 两艘在河上，一艘在供应堆；码头压在自己临河的宫殿下面
            books: { banking: 0, law: 0, engineering: 2, medicine: 1 },
            power: [0, 6, 6], terraforming: 2, bridges: 2,
            science: { banking: 0, law: 1, engineering: 6, medicine: 2 },
            buildingsLeft: { workshop: 7, guild: 3, school: 3, university: 1, palace: 0, shipyard: 1 },
            palaceTile: 9, bonusTile: "guildBuild", cityTiles: ["power"], innovations: ["libraries"],
        }),
        player({
            seat: 2, faction: "navigators", homeTerrain: "lake",
            vp: 22, coins: 11, tools: 1, scholars: 2, scholarsInSupply: 4, boxes: 14, ships: 0,
            shipPos: { 0: "F4", 1: "F7", 2: "G8" }, marks: 14, dock: "E9",   // 三艘都在河上；D2 上的贸易标记已经用掉 1 个；码头压在自己临河的船厂下
            books: { banking: 1, law: 0, engineering: 0, medicine: 3 },
            power: [4, 7, 1], sailing: 2,
            science: { banking: 2, law: 0, engineering: 0, medicine: 4 },
            buildingsLeft: { workshop: 7, guild: 3, school: 3, university: 1, palace: 1, shipyard: 0 },
            bonusTile: "riverWorkshop",
        }),
    ],
    board: {
        // 开局摆出的 7 组；没被选走的那几组在真实游戏里会收回盒子，这里留着方便前端显示
        setupSets: [
            { id: 0, planning: "lake", faction: "navigators", bonusTile: "coins6", takenBy: 2 },
            { id: 1, planning: "wasteland", faction: "goblins", bonusTile: "schoolsPass", takenBy: null },
            { id: 2, planning: "plains", faction: "philosophers", bonusTile: "spadeAction", takenBy: 0 },
            { id: 3, planning: "desert", faction: "felines", bonusTile: "bridgeAction", takenBy: null },
            { id: 4, planning: "mountain", faction: "moles", bonusTile: "power4coins2", takenBy: 1 },
            { id: 5, planning: "swamp", faction: "psychics", bonusTile: "bigBuildingsPass", takenBy: null },
            { id: 6, planning: "forest", faction: "blessed", bonusTile: "levelAction", takenBy: null },
        ],
        draft: null,
        powerActionsUsed: ["coins7", "spade1"],
        bookActions: ["power5", "coins6", "spade3"],
        bookActionsUsed: ["coins6"],
        scholarSpaces: {
            banking: [0, null, null, null],
            law: [0, null, null, null],
            engineering: [1, 1, null, null],
            medicine: [2, null, null, null],
        },
        level12: { banking: null, law: null, engineering: null, medicine: null },
        roundScores: ["workshopLaw", "guildMedicine", "levelMedicine", "spadeEngineering", "schoolBanking", "bigBanking"],
        finalRoundScore: "guild",
        bonusTiles: [
            { id: "power4coins2", coins: 1 },
            { id: "coins6", coins: 2 },
            { id: "scholarSend", coins: 1 },
        ],
        // 摆 3 人局的 8 格；朋友A 拿走了第 4 格（法律那一列的第 2 格）
        innovationDisplay: layInnovations(INNOVATION_IDS, 3).map((s, i) => (i === 3 ? { ...s, takenBy: 1 } : s)),
        competencyGrid: {
            banking: ["incomeBookPower", "bonusToolVpCoins", "passLowestScience"],
            law: ["incomeToolLevel", "bonusSpades", "tower"],
            engineering: ["incomeVpCoins", "passCityVp", "borderWorkshopVp"],
            medicine: ["actionPower4", "scholarVp", "annexes"],
        },
        competenciesLeft: {
            incomeBookPower: 4, bonusToolVpCoins: 4, passLowestScience: 4, incomeToolLevel: 4,
            bonusSpades: 4, tower: 4, incomeVpCoins: 3, passCityVp: 4,
            borderWorkshopVp: 4, actionPower4: 4, scholarVp: 4, annexes: 4,
        },
        competenciesOut: [],
        palaceTilesAvailable: [3, 12, 17],
        cityTilesLeft: { ships: 3, tools: 3, spades: 3, books: 3, sailing: 3, coins: 3, levels: 3, power: 2, scholar: 3 },
        neutral: null,
    },
    finalScores: null,
};
