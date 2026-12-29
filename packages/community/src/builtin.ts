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
];
