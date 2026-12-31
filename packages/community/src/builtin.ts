// 野牛族、熔岩族、改造家的派系记录（M7-3 起搬进派系工坊）。
// 早期写成了代码（src/factions/bison.ts、lava.ts、reformer.ts），后来对应能力都进了能力清单；
// 服务器启动时把还没搬过的记录存进存档（标成收录，作者"内置"），以后和别的自制派系一样在工坊里改。
// 写成代码的版本留着，只给带 c-bison、c-lava、c-reformer 的老对局重放用。两边一模一样由 test/builtin.test.ts 的对照测试守着。
import type { FactionId } from "@aoi/engine/aoi";
import type { FactionRecord } from "./record/index.js";

export interface BuiltinRecord {
    /** 原来写成代码的那个派系的编号：派系板图在素材文件夹 factionCommunity 里就叫这个名字（c-bison.webp） */
    from: FactionId;
    /** 记录。派系板图（art）要等服务器读到图、按图的内容起了文件名才能填，这里先空着 */
    record: FactionRecord;
    /** 人物在派系板图上的位置，和代码版一样 */
    avatar: { x: number; y: number };
}

export const BUILTIN_RECORDS: readonly BuiltinRecord[] = [
    {
        from: "c-bison",
        avatar: { x: 0.57, y: 0.4 },
        record: {
            v: 1, name: "野牛族", art: null,
            start: {}, startScience: { engineering: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "income", params: { gain: { power: 4 } } },
                { item: "buildingPower", params: { workshop: 2, guild: 2, school: 2, university: 3, palace: 3 } },
                { item: "cityMin", params: { n: 3 } },
            ],
            template: null,
        },
    },
    {
        from: "c-lava",
        avatar: { x: 0.56, y: 0.42 },
        record: {
            v: 1, name: "熔岩族", art: null,
            start: { scholars: 1 }, startScience: { banking: 1, engineering: 1 }, scienceChoices: 0, startAnnexes: 0, setup: "palace",
            abilities: [],
            template: null,
        },
    },
    {
        from: "c-reformer",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "改造家", art: null,
            start: {}, startScience: { engineering: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "splitBuilding", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-gojo",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "五条悟", art: null,
            start: {}, startScience: { banking: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "gojoLimitless", params: {} },
                { item: "gojoSixEyes", params: { tokens: 3 } },
                { item: "gojoBlue", params: {} },
                { item: "gojoRed", params: {} },
                { item: "gojoPurple", params: {} },
                { item: "gojoInfiniteVoid", params: {} },
            ],
            template: null,
        },
    },
    // ---------- PR #25 新增的 25 个 DIY 自制派系 ----------
    {
        from: "c-ranger",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "游侠", art: null,
            start: {}, startScience: { medicine: 2 }, scienceChoices: 0, startAnnexes: 0, setup: "lateWorkshop",
            abilities: [
                { item: "startCityTile", params: {} },
                { item: "cityTileFreeWorkshop", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-treasure-vault",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "护宝人", art: null,
            start: {}, startScience: { banking: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "treasureVault", params: {} }],
            template: null,
        },
    },
    {
        from: "c-halflings",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "小人族", art: null,
            start: {}, startScience: { banking: 1, engineering: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "stackWorkshop", params: {} }],
            template: null,
        },
    },
    {
        from: "c-waterfolk",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "水行族", art: null,
            start: {}, startScience: { law: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "bridgeSpadeDiscount", params: {} },
                { item: "returnBridge", params: {} },
                { item: "scholarBridge", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-sheriff",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "治安官", art: null,
            start: {}, startScience: { banking: 1, law: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "sheriff", params: {} }],
            template: null,
        },
    },
    {
        from: "c-octopus",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "章鱼人", art: null,
            start: {}, startScience: { law: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "octopus", params: {} }],
            template: null,
        },
    },
    {
        from: "c-bounty-hunter",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "赏金猎人", art: null,
            start: {}, startScience: { banking: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "bountyHunter", params: {} }],
            template: null,
        },
    },
    {
        from: "c-magician",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "魔术师", art: null,
            start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "magicianIncome", params: {} },
                { item: "magicianLevel", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-diviner",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "占卜师", art: null,
            start: {}, startScience: { banking: 1, law: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "divinerSeer", params: {} }],
            template: null,
        },
    },
    {
        from: "c-witch",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "女巫", art: null,
            start: {}, startScience: { medicine: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "witchBoard", params: {} }],
            template: null,
        },
    },
    {
        from: "c-theologian",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "神学家", art: null,
            start: { scholars: 1, books: 1 }, startScience: { law: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "theologianTrack", params: {} }],
            template: null,
        },
    },
    {
        from: "c-naturalist",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "博物学家", art: null,
            start: {}, startScience: {}, scienceChoices: 2, startAnnexes: 0, setup: null,
            abilities: [
                { item: "extraBonusTile", params: {} },
                { item: "scienceBonusPenalty", params: { levels: 2 } },
            ],
            template: null,
        },
    },
    {
        from: "c-merfolk",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "人鱼族", art: null,
            start: {}, startScience: { law: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "merfolkCity", params: {} },
                { item: "startTrack", params: { track: "sailing", steps: 1 } },
            ],
            template: null,
        },
    },
    {
        from: "c-monk",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "武僧", art: null,
            start: { books: 1 }, startScience: { law: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: "lateUniversity",
            abilities: [
                { item: "monkMainCity", params: {} },
                { item: "riverBeans", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-empress",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "女帝", art: null,
            start: {}, startScience: { medicine: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "empress", params: {} }],
            template: null,
        },
    },
    {
        from: "c-double-builder",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "双筑人", art: null,
            start: { tools: 1 }, startScience: { engineering: 2 }, scienceChoices: 0, startAnnexes: 0, setup: "stackedWorkshop",
            abilities: [{ item: "doubleBuilder", params: {} }],
            template: null,
        },
    },
    {
        from: "c-mechanic",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "机械师", art: null,
            start: { tools: 1 }, startScience: { banking: 1, engineering: 1 }, scienceChoices: 0, startAnnexes: 0, setup: "lateWorkshop",
            abilities: [
                { item: "income", params: { gain: { coins: 2, power: 2 } } },
                { item: "riverTowerMove", params: {} },
                { item: "startRiverTower", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-panda",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "熊猫人", art: null,
            start: { books: 2 }, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "neutralInnovationBonus", params: {} },
                { item: "passPerNeutralGain", params: {} },
                { item: "startNeutralInnovation", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-butterfly-elf",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "蝶精灵", art: null,
            start: {}, startScience: { law: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: "guildStart",
            abilities: [{ item: "butterflyElf", params: {} }],
            template: null,
        },
    },
    {
        from: "c-shapeshifter",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "变形怪", art: null,
            start: {}, startScience: { banking: 1, law: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [
                { item: "income", params: { gain: { coins: 2, power: 2 } } },
                { item: "shapeshifterTerrain", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-time-walker",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "时空行者", art: null,
            start: {}, startScience: { banking: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "timeWalker", params: {} }],
            template: null,
        },
    },
    {
        from: "c-twin-elf",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "双子精灵", art: null,
            start: {}, startScience: {}, scienceChoices: 2, startAnnexes: 0, setup: null,
            abilities: [
                { item: "income", params: { gain: { power: 2 } } },
                { item: "startWorkshopAnnex", params: {} },
                { item: "twinElfIncome", params: {} },
            ],
            template: null,
        },
    },
    {
        from: "c-ghost",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "幽灵族", art: null,
            start: {}, startScience: { banking: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "ghost", params: {} }],
            template: null,
        },
    },
    {
        from: "c-explorer",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "探险家", art: null,
            start: {}, startScience: { banking: 1, engineering: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "explorer", params: {} }],
            template: null,
        },
    },
    {
        from: "c-geologist",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "地质学家", art: null,
            start: {}, startScience: { engineering: 2 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "geologist", params: {} }],
            template: null,
        },
    },
    {
        from: "c-time-official",
        avatar: { x: 0.5, y: 0.5 },
        record: {
            v: 1, name: "时序官", art: null,
            start: {}, startScience: { banking: 1, medicine: 1 }, scienceChoices: 0, startAnnexes: 0, setup: null,
            abilities: [{ item: "timeOfficial", params: {} }],
            template: null,
        },
    },
];
