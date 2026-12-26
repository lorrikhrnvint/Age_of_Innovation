// 9 种城市板块（基础 7 种 + 船扩 2 种），每种 3 张。组成城市时拿一张：得分、拿奖励、再拿 1 把钥匙。
// 来源：规则书附录 VII，和 Images 里的 47~51 号图核对过（"5 分 2 本书""8 分 1 学者"两种没有图）；
// 船扩的两种按玩家给的成品图（城片08 = 3 分 2 艘帆船、城片09 = 5 分 航行 +1）做。
import type { CityTileId, ResourceBundle } from "../types.js";

export interface CityTileDef {
    id: CityTileId;
    /** 马上获得：分数和资源。books 里的 gray 是任选颜色的书 */
    gain: ResourceBundle;
    /** 一次"改造并建造"，带几把免费铲子（可以顺带建工坊） */
    spades?: number;
    /** 每门学科前进几级 */
    levels?: number;
    /** 拿几艘帆船（供应堆里不够就给能拿到的；没有码头、码头旁边没有河格就一艘也下不了水，板块照样能拿） */
    ships?: number;
    /** 航行轨免费前进几格（到顶了就停：这时只拿分数和钥匙，板块照样能拿） */
    sailing?: number;
}

export const CITY_TILES: Record<CityTileId, CityTileDef> = {
    tools: { id: "tools", gain: { vp: 4, tools: 3 } },
    spades: { id: "spades", gain: { vp: 5 }, spades: 2 },
    books: { id: "books", gain: { vp: 5, books: { gray: 2 } } },
    coins: { id: "coins", gain: { vp: 6, coins: 6 } },
    levels: { id: "levels", gain: { vp: 7 }, levels: 1 },
    power: { id: "power", gain: { vp: 8, power: 8 } },
    scholar: { id: "scholar", gain: { vp: 8, scholars: 1 } },
    ships: { id: "ships", gain: { vp: 3 }, ships: 2 },
    sailing: { id: "sailing", gain: { vp: 5 }, sailing: 1 },
    unlock: { id: "unlock", gain: { vp: 6, unlocks: 1 } },
};

/** 基础游戏 + 船扩的 9 种（船扩的两种也每种 3 张，每局都在） */
export const CITY_TILE_IDS: readonly CityTileId[] = ["ships", "tools", "spades", "books", "sailing", "coins", "levels", "power", "scholar"];
/** 船扩加的那 2 种（3 分 + 2 艘帆船 / 5 分 + 航行 +1）：79 版起没开船扩的局不放这两种 */
export const SHIP_CITY_TILE_IDS: readonly CityTileId[] = ["ships", "sailing"];
/** 过去与未来扩展的城市板块（开了扩展才有，也是每种 3 张） */
export const EXPANSION_CITY_TILE_IDS: readonly CityTileId[] = ["unlock"];
/** 所有城市板块（基础 + 扩展）。选城市板块时按这个顺序列出还有剩的 */
export const ALL_CITY_TILE_IDS: readonly CityTileId[] = [...CITY_TILE_IDS, ...EXPANSION_CITY_TILE_IDS];

/** 每种城市板块有几张 */
export const CITY_TILE_COPIES = 3;