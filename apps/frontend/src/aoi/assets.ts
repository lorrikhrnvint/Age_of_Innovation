// 实物图片：由 tools/assets/make_game_assets.py 从 Images 文件夹生成到 public/game-assets/。
// 这些图只在你自己电脑上有（不提交、不发布）。整个桌面都靠它们画，
// 某张图加载失败时，Table 顶上会出现"缺少素材"的提示，告诉你运行哪个脚本。
import {
    DIY_BONUS_TILES, DIY_BOOK_ACTIONS, DIY_COMPETENCIES, DIY_EXPANSION_FACTIONS, DIY_PALACE_TILES, DIY_PALACE_TILE_INCOME,
    SHIP_INNOVATION_IDS, SHIP_INNOVATION_IDS_OLD, factionModule, factionVersion,
    type BonusTileId, type BookActionId, type CompetencyId, type FactionId, type PalaceTileId, type SetupOptions,
} from "@aoi/engine/aoi";
import { create } from "zustand";

export type AssetKind =
    | "faction" | "factionDiy" | "factionPyc" | "factionEnhanced" | "factionCommunity" | "planning" | "planningCard" | "competency" | "palace" | "bonus" | "bookAction"
    | "roundScore" | "roundScoreShip" | "finalRound" | "secondFinal" | "marker" | "book" | "board" | "terrain" | "powerAction" | "cityTile" | "innovation" | "innovationDiy"
    | "brand" | "token" | "palaceDiy" | "competencyDiy" | "bonusDiy" | "bonusShip" | "bookActionDiy";

/** 不在 game-assets 里的图：种类/编号 → 地址（setAssetUrl 登记的） */
const OTHER_URL = new Map<string, string>();

/** 更新过尺寸或分离过船扩版本的贴图种类：带上版本号避免浏览器沿用旧缓存 */
const ASSET_VER: Partial<Record<AssetKind, string>> = {
    bonus: "20261230a",
    bonusShip: "20261227b",
    innovationDiy: "20261230a",
    roundScore: "20261227c",
    roundScoreShip: "20261227c",
};

/** public 文件夹里的文件，网页上从根路径 / 开始就能访问到 */
export function assetUrl(kind: AssetKind, id: string | number): string {
    const custom = OTHER_URL.get(`${kind}/${id}`);
    if (custom !== undefined) return custom;
    const v = ASSET_VER[kind];
    return v === undefined ? `/game-assets/${kind}/${id}.webp` : `/game-assets/${kind}/${id}.webp?v=${v}`;
}

/** 替补图（fallback）：这个地址的图取不到时改用哪张（setAssetUrl 登记的） */
const FALLBACK_URL = new Map<string, string>();

/**
 * 这一张图不从 game-assets 里拿，用给的地址：开发用的演示派系（dev/demoFaction.ts）、自制派系（customFactions.ts）用它。
 * fallback：这个地址要是取不到（比如自制派系的图已经从服务器上删了），就换成这一张，不弹"缺少素材图"
 */
export function setAssetUrl(kind: AssetKind, id: string, url: string, fallback?: string): void {
    OTHER_URL.set(`${kind}/${id}`, url);
    if (fallback !== undefined) FALLBACK_URL.set(url, fallback);
}

/** 过去与未来扩展与船扩的创新板块只有一个版本，图放在 innovation 里 */
const EXPANSION_INNOVATION_ART: readonly string[] = [
    "ponteVecchio", "metropolis", "constitution",
    ...SHIP_INNOVATION_IDS,
];

/** 拆城与重建扩展（自制）的 9 块：只有 DIY 版一张图，统一放 innovationDiy */
const REBUILD_INNOVATION_ART: readonly string[] = [
    "outpost", "waterTransport", "scienceExchange", "lighthouse", "relocation",
    "tradeCooperation", "threeLine", "cityBuild", "timeTravel",
];

/** 创新板块的图：开了"DIY 平衡"用 DIY 版（innovationDiy），没开用基础版（innovation）；扩展的 3 块都用 innovation；拆城扩的 9 块都用 innovationDiy（79 版及更早老船扩回放中旧 5 块用 innovation） */
export function innovationArt(options: { diyBalance?: boolean; rebuild?: boolean; ships?: boolean }, tile?: string): "innovation" | "innovationDiy" {
    if (tile !== undefined && EXPANSION_INNOVATION_ART.includes(tile)) return "innovation";
    if (tile !== undefined && REBUILD_INNOVATION_ART.includes(tile)) {
        if ((SHIP_INNOVATION_IDS_OLD as readonly string[]).includes(tile) && options.rebuild !== true && options.ships !== false) {
            return "innovation";
        }
        return "innovationDiy";
    }
    return options.diyBalance === true ? "innovationDiy" : "innovation";
}

/** 过去与未来扩展的派系（只有官方版的图） */
const EXPANSION_FACTION_ART: readonly string[] = ["aristocrats", "mechas", "urbaneers", "riverguards", "libellas", "futurists"];

/** 派系强化包改了派系板的派系（官方素材-种族修正.pdf 里的 3 块）：只有它们有 factionEnhanced 的图 */
const ENHANCED_ART: readonly string[] = ["moles", "navigators", "illusionists"];

/** 是不是登记的派系（民间派系）：它们只有一张图，放在 factionCommunity 里，文件名就是编号（c-lava.webp） */
export function isCommunityFaction(faction: string): boolean {
    return factionModule(faction as FactionId) !== undefined;
}

/**
 * 派系板的图：开了"DIY@洛瑞"（以前的"DIY 平衡"）用洛瑞版（factionDiy）；只开"派系强化包"时，改过的 3 个派系用种族修正版（factionEnhanced）；
 * 别的用官方的（faction）。民间派系不管开了什么都用它自己那张（factionCommunity）。
 * 开了"DIY@pyc"的局（开局设置里写了 diyFactions）：一局里可能两套混着用，照每个派系这局用的那一版挑：
 * pyc 版用 factionPyc，洛瑞版用 factionDiy，别的用官方的（强化包改过的用种族修正版）
 */
export function factionArt(
    options: Pick<SetupOptions, "enhanced" | "diyBalance" | "diyTiles" | "diyFactions">, faction: string,
): "faction" | "factionDiy" | "factionPyc" | "factionEnhanced" | "factionCommunity" {
    if (isCommunityFaction(faction)) return "factionCommunity";
    if (options.diyFactions !== undefined) {
        const version = factionVersion(faction as FactionId, options);
        if (version === "pyc") return faction === "mechas" ? "factionDiy" : "factionPyc";
        if (version === "luorui") return "factionDiy";
        return version === "enhanced" && ENHANCED_ART.includes(faction) ? "factionEnhanced" : "faction";
    }
    // 过去与未来扩展的派系：DIY 平衡只改了机械人、城市规划师（看 diyTiles，老的 DIY 局还是官方图），别的只有官方版一张图
    if (EXPANSION_FACTION_ART.includes(faction)) {
        return options.diyTiles === true && DIY_EXPANSION_FACTIONS[faction as FactionId] !== undefined ? "factionDiy" : "faction";
    }
    if (options.diyBalance === true) return "factionDiy";
    if (options.enhanced === true && ENHANCED_ART.includes(faction)) return "factionEnhanced";
    return "faction";
}

/** 派系头像用的那张派系板图：官方派系用官方版的，民间派系用它自己的 */
export function factionPortrait(faction: string): string {
    return assetUrl(isCommunityFaction(faction) ? "factionCommunity" : "faction", faction);
}

// "DIY 平衡"改过的宫殿板块、回合奖励板块、书本行动：开了开关（diyTiles）、而且引擎里这一块按 DIY 版算的时候，
// 用开局工具里的 DIY 版的图（palaceDiy 等，make_game_assets.py 生成）；别的还是官方的图。
// 看的是引擎的覆盖表，所以引擎里做好一块，图就跟着换，不用另外改这里
type TileRules = Pick<SetupOptions, "diyTiles">;

/** 宫殿板块的图 */
export function palaceArt(options: TileRules, id: PalaceTileId): "palace" | "palaceDiy" {
    return options.diyTiles === true && (id in DIY_PALACE_TILES || id in DIY_PALACE_TILE_INCOME) ? "palaceDiy" : "palace";
}

/** 回合计分板块的图片文件名：非船扩时 2 块「大建 +5 分」板用 _noShip 版（不含船厂），船扩用原 id（含船厂与锚） */
export function roundScoreAssetId(options: Pick<SetupOptions, "ships">, id: string): string {
    return options.ships !== true && (id === "bigMedicine" || id === "bigBanking") ? `${id}_noShip` : id;
}

/** 回合奖励板块的图：开了船扩时「大建筑」用船扩替换版（bonusShip，含船厂图标），否则开了 DIY 板块用 bonusDiy */
export function bonusArt(options: Pick<SetupOptions, "diyTiles" | "ships">, id: BonusTileId): "bonus" | "bonusDiy" | "bonusShip" {
    if (options.ships === true && id === "bigBuildingsPass") return "bonusShip";
    return options.diyTiles === true && id in DIY_BONUS_TILES ? "bonusDiy" : "bonus";
}

/** 能力板块的图 */
export function competencyArt(options: TileRules, id: CompetencyId): "competency" | "competencyDiy" {
    return options.diyTiles === true && id in DIY_COMPETENCIES ? "competencyDiy" : "competency";
}

/** 书本行动的图：开了 DIY 板块，或开了船扩时的「2 书 7 金币」「2 书 1+2 分/公会」带锚修改板，都用 bookActionDiy */
export function bookActionArt(options: Pick<SetupOptions, "diyTiles" | "ships">, id: BookActionId): "bookAction" | "bookActionDiy" {
    return (options.diyTiles === true || options.ships === true) && id in DIY_BOOK_ACTIONS ? "bookActionDiy" : "bookAction";
}

/**
 * urls：加载失败的图片地址，有一个就在页面顶上提示一次。
 * swapped：有几张图换成了替补图。画图的组件看着这个数，变了就重画一遍，用上新的地址
 */
export const useMissingAssets = create<{ urls: string[]; swapped: number }>(() => ({ urls: [], swapped: 0 }));

/** 一张图加载失败了。有替补图的换成替补图，没有的记下来在页面顶上提示 */
/**
 * 登记过的图换了地址（比如自制派系的派系板现画好了，customFactions.ts）：让用到图的地方重画一遍。
 * 和"换成替补图"用同一个计数（useMissingAssets 的 swapped），订了它的组件都会重画
 */
export function refreshAssets() {
    useMissingAssets.setState((s) => ({ swapped: s.swapped + 1 }));
}

export function reportMissing(url: string) {
    const fallback = FALLBACK_URL.get(url);
    if (fallback !== undefined) {
        let swapped = 0;
        for (const [key, value] of OTHER_URL) {
            if (value !== url) continue;
            OTHER_URL.set(key, fallback);
            swapped += 1;
        }
        if (swapped > 0) useMissingAssets.setState((s) => ({ swapped: s.swapped + swapped }));
        return;
    }
    const { urls } = useMissingAssets.getState();
    if (!urls.includes(url)) useMissingAssets.setState({ urls: [...urls, url] });
}
