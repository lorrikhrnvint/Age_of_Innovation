// 地图工坊内置收录的经典版图（启动时自动搬进存档，标成“已收录”、作者“内置”，与 BUILTIN_RECORDS 同机制）。
// 均采用大地图 9×13 坐标系，奇偶行半格版图外边界用 "." 留空，完整保留经典《神秘大地》13-12 / 12-13 原版拓扑与邻接关系。
import type { MapRecord } from "./types.js";

export interface BuiltinMapEntry {
    /** meta 表里记录“已搬过”的稳定键名 */
    key: string;
    record: MapRecord;
}

export const BUILTIN_MAP_RECORDS: readonly BuiltinMapEntry[] = [
    {
        key: "tm-loon-lake",
        record: {
            version: 1,
            name: "loon lake",
            size: "base",
            variant: "base",
            rows: [
                "FS~PDMSMDWSLD",
                "LP~LFW~~~~~P.",
                "MFW~~P~SMPD~M",
                "~~~M~~FWLFW~.",
                "WMD~LW~PDMP~S",
                "SP~FDF~MLF~M.",
                "DL~SMSL~PS~FW",
                "F~PWPDW~~~WL.",
                "S~~FLML~FDSPD",
            ],
            canals: [],
            description: "经典《神秘大地》Loon Lake 基础版图（80 陆 / 33 河）",
        },
    },
    {
        key: "tm-fjords",
        record: {
            version: 1,
            name: "fjords",
            size: "base",
            variant: "base",
            rows: [
                ".MLWPDLDW~~FL",
                "DSF~~SP~FM~PS",
                ".P~~FWM~SLW~D",
                "LWM~DPF~~D~SW",
                ".FD~SL~~W~MFP",
                "M~PM~D~M~PSLW",
                ".W~~~WFPSD~~M",
                "DLS~LML~~MF~L",
                ".SP~F~~~FWPDS",
            ],
            canals: [],
            description: "经典《神秘大地》Fjords 基础版图（77 陆 / 35 河）",
        },
    },
    {
        key: "tm-original",
        record: {
            version: 1,
            name: "TM original",
            size: "base",
            variant: "base",
            rows: [
                "PMFLDWPSWFLWS",
                "D~~PS~~DS~~D.",
                "~~S~M~F~F~M~~",
                "FLD~~WL~W~WP.",
                "SPWLSPMD~~FSL",
                "MF~~DF~~~PMP.",
                "~~~M~W~F~DSLD",
                "DLP~~~LS~MPM.",
                "WSMLWFDPM~LFW",
            ],
            canals: [],
            description: "经典《神秘大地》原版基础版图（77 陆 / 36 河）",
        },
    },
];
