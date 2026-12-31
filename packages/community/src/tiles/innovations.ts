// 拆城与重建扩展（DIY）：创新板块（编号 27 ~ 35，共 9 块）。
// 顺序必须保持固定：同种子洗牌决定性依赖登记顺序。
import type { InnovationModule } from "@aoi/engine/aoi";

export const REBUILD_INNOVATIONS: readonly InnovationModule[] = [
    {
        id: "outpost",
        pool: "rebuild",
        def: { id: "outpost", points: { count: "edge", tiers: [[7, 24], [5, 18], [3, 12]] } },
        text: {
            name: "前哨",
            text: "立即：建在版图边缘的建筑 3~4 / 5~6 / 7 座以上，得 12 / 18 / 24 分",
        },
    },
    {
        id: "waterTransport",
        pool: "rebuild",
        def: { id: "waterTransport", points: { count: "span", tiers: [[12, 24], [10, 18], [8, 12]] } },
        text: {
            name: "水路运输",
            text: "立即：自己最远的两座建筑之间要走 8~9 / 10~11 / 12 格以上，得 12 / 18 / 24 分（相邻一格算 1 步，河流格也照常算 1 步，走最省的那条）",
        },
    },
    {
        id: "scienceExchange",
        pool: "rebuild",
        def: { id: "scienceExchange", bonusExtra: "scienceSwap", passScholars: 1 },
        text: {
            name: "科学交流",
            text: "立即：把两门不到 12 级的学科等级对调；pass 时：学科板上的常驻学者每名 1 分",
        },
    },
    {
        id: "lighthouse",
        pool: "rebuild",
        def: { id: "lighthouse", place: { structure: "tower", neutral: true }, buildSpades: 3, income: { power: 2, coins: 2 } },
        text: {
            name: "灯塔",
            text: "立即：在任意一格自己的家园地形上免费放一座白色灯塔，再做一次改造并建造（带 3 把免费铲子，可以分到几格用，盖工坊只能在第一铲那格选）；收入 2 能量、2 金币",
        },
    },
    {
        id: "relocation",
        pool: "rebuild",
        def: { id: "relocation", bonusExtra: "relocateCapital", special: { swapBuilding: true } },
        text: {
            name: "迁都",
            text: "持有者：自己要塞（含白色要塞）所在的城市只要 3 个地形格（魔力还是 7），拿城市板块时额外 +2 分；特殊行动：把自己的一座要塞和一座工坊换个位置（不触发别人蹭魔力）",
            spot: { x: 0.263, y: 0.427, d: 0.36 },
        },
    },
    {
        id: "tradeCooperation",
        pool: "rebuild",
        def: { id: "tradeCooperation", pointsByStructure: { palace: 6, university: 6, guild: 3 } },
        text: {
            name: "经贸合作",
            text: "立即：自己的宫殿、大学每座 6 分，行会每座 3 分",
        },
    },
    {
        id: "threeLine",
        pool: "rebuild",
        def: { id: "threeLine", points: { count: "inland", tiers: [[6, 24], [5, 18], [4, 12]] } },
        text: {
            name: "三线建设",
            text: "立即：自己的不临河建筑 4 / 5 / 6 座以上，得 12 / 18 / 24 分",
        },
    },
    {
        id: "cityBuild",
        pool: "rebuild",
        def: { id: "cityBuild", annexes: 1, bridges: 2, chooseCityTile: true },
        text: {
            name: "城市建设",
            text: "立即：1 个附楼、免费建 2 座桥（用自己的桥）；再挑一张自己已经拿到的城市板块，领它的分数和资源（不拿钥匙，也不触发任何关于建立城市的计分）",
        },
    },
    {
        id: "timeTravel",
        pool: "rebuild",
        def: { id: "timeTravel", special: { travelMark: true }, chronoWorkshopBonus: { vp: 1, books: { gray: 1 } } },
        text: {
            name: "时间旅行",
            text: "特殊行动：拿 1 个时间旅行板块并放下（放 1 个学者上去）；以后在自己的任意时间旅行板块上建工坊（含白色工坊）时，额外得 1 分和 1 本任选颜色的书",
            spot: { x: 0.273, y: 0.448, d: 0.38, aspect: 660 / 402 },
        },
    },
];

export const REBUILD_INNOVATION_IDS = REBUILD_INNOVATIONS.map((m) => m.id);
