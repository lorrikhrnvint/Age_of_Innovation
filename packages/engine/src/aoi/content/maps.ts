// 地图数据。每个字符是一格：D 沙漠、P 平原、S 沼泽、L 湖泊、F 森林、M 山脉、W 荒地，~ 是河流，. 是版图外（不是格子）。
// 来源：aoi-base 是 tools/maps/aoi-base.json（M1-2 录入）；aoi-small 照版图 1~3 人那一面的截图录入。
// 搬进引擎后服务端和前端都从这里拿。
import type { MapDef } from "../types.js";

export const MAPS: Record<string, MapDef> = {
    "aoi-base": {
        id: "aoi-base",
        name: "大创造时代版图",
        rows: [
            "F~LSPWM~LSPD~",
            "M~~FLFD~FML~S",
            "WLS~MPS~~W~~W",
            "DMW~DW~S~~PMF",
            "PFPD~~~FMLWDP",
            "S~~~LM~DP~SLW",
            "L~PS~FP~~~~~~",
            "~DL~WSDWSLFS~",
            "FMW~DMPLFMWDP",
        ],
        /*
         * 运河（82 版）：版图上 E7、E8 之间那条紫色的桥。
         * 两头是"版图 D7、C7、E7、E8 之间的河"和"版图 F5、F6、E7、E8 之间的河"，
         * 引擎编号是 D10（E7/E8 上方那条河）和 F10（下方那条河，带瀑布）。
         * 船在这两格之间走 1 格就到，两边都算；不算桥、也不挡 E7 与 E8 相邻。
         */
        canals: [["D10", "F10"]],
    },
    // 版图背面（1~3 人那一面）：59 个陆地格。左边 E、G 两行最外面一格是岸上，不是格子
    "aoi-small": {
        id: "aoi-small",
        name: "大创造时代小地图",
        rows: [
            "FMDP~LFMW~",
            "SLSW~SPL~F",
            "~PMF~~D~~D",
            "~WD~F~~MPS",
            ".~~~SPLDWM",
            "~LP~WM~FLD",
            ".~SM~~~~~~",
            "~DFWDFLSF~",
            "~WPMLSPDWM",
        ],
    },
};