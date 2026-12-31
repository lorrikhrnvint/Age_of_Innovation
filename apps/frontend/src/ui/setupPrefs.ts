// 开局设置的偏好：人数、地图、开局方式、逆序选择、派系规则、电脑速度、允许旁观。
// 改了就记在这个浏览器里（localStorage），下次打开本地试玩或者当房主开局，还是上次选的；
// 本地试玩和联机房间共用一份（人数只有本地试玩用，电脑速度、允许旁观只有联机房间用）。
// "恢复默认"把它清回官方规则的默认值
import { isCustomMapId, isRandomMapId, type RiverMode } from "@aoi/community";
import { create } from "zustand";
import { OFFICIAL_RULES, type FactionRules } from "../aoi/FactionRulesField.tsx";
import type { BotSpeed, StartMode } from "../net.ts";
import type { MapChoice } from "./GameSetupForm.tsx";

export interface SetupPrefs {
    playerCount: number;
    mapId: MapChoice;
    /** 随机地图河道模式：默认 official（沿用官方河道、仅重排 7 色） */
    randomRiverMode: RiverMode;
    /** 随机地图精选河道模板 ID（空字符串表示按种子随机挑模板） */
    randomPresetId: string;
    /** 随机地图可选种子（留空＝开局随机） */
    randomSeed: string;
    mode: StartMode;
    reverse: boolean;
    /** 自主设置：开局后在轮抽 / 选组合前由房主亲自设置回合计分板、创新板、能力板、书本行动 */
    customSetup: boolean;
    rules: FactionRules;
    botSpeed: BotSpeed;
    /** 允许旁观（M8-4）：只有联机房间用。关了以后只有座位上的人和管理员能看 */
    allowSpectate: boolean;
    /** 开放房间：只有联机房间用。开启（默认）后其他用户能在首页「等待中的对局」看到并加入 */
    openRoom: boolean;
    /** 超时提醒开关：只有联机房间用，默认开启 */
    timeoutReminder: boolean;
    /** 超时提醒时间（分钟）：由房主设置，默认 3 分钟 */
    timeoutMinutes: number;
}

export const DEFAULT_SETUP_PREFS: SetupPrefs = {
    playerCount: 3,
    mapId: "aoi-base",
    randomRiverMode: "official",
    randomPresetId: "",
    randomSeed: "",
    mode: "sets",
    reverse: false,
    customSetup: false,
    rules: OFFICIAL_RULES,
    botSpeed: "normal",
    allowSpectate: true,
    openRoom: false,
    timeoutReminder: true,
    timeoutMinutes: 3,
};

const KEY = "aoi.setupPrefs";

const oneOf = <T>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);

/** 读存着的偏好。以后加了新选项、或者存的值已经不认了，那一项就用默认值 */
function load(): SetupPrefs {
    const d = DEFAULT_SETUP_PREFS;
    let raw: Partial<SetupPrefs> | null = null;
    try {
        raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    } catch { /* 读不了就用默认的 */ }
    if (!raw || typeof raw !== "object") return d;
    const rules = (raw.rules ?? {}) as Partial<FactionRules>;
    const rawMap = typeof raw.mapId === "string" ? raw.mapId : "";
    const mapId: MapChoice =
        rawMap === "aoi-base" || rawMap === "aoi-small" || isRandomMapId(rawMap) || isCustomMapId(rawMap)
            ? rawMap
            : d.mapId;
    return {
        playerCount: oneOf(raw.playerCount, [2, 3, 4, 5], d.playerCount),
        mapId,
        randomRiverMode: oneOf(raw.randomRiverMode, ["official", "preset", "random"] as const, d.randomRiverMode),
        randomPresetId: typeof raw.randomPresetId === "string" ? raw.randomPresetId : "",
        randomSeed: typeof raw.randomSeed === "string" ? raw.randomSeed : "",
        mode: oneOf(raw.mode, ["sets", "draft", "draftAll"] as const, d.mode),
        reverse: raw.reverse === true,
        customSetup: raw.customSetup === true,
        rules: {
            enhanced: true, diyBalance: rules.diyBalance === true,
            // 船扩、拆城与重建均绑在扩展上，且两者互斥：读档时自动对齐开关状态
            rebuild: rules.rebuild === true,
            ships: rules.rebuild !== true && rules.ships === true,
            expansion: rules.expansion === true || rules.ships === true || rules.rebuild === true,
            secondFinalScore: (rules.ships === true || rules.rebuild === true) && rules.secondFinalScore === true,
            diyPyc: rules.diyPyc === true,
            // 只留认识的写法（"luorui" / "pyc"）；派系编号对不对开局时再筛
            diyPicks: Object.fromEntries(Object.entries(rules.diyPicks && typeof rules.diyPicks === "object" ? rules.diyPicks : {})
                .filter(([, set]) => set === "luorui" || set === "pyc")) as FactionRules["diyPicks"],
            community: rules.community === true,
            communityOff: Array.isArray(rules.communityOff) ? rules.communityOff.filter((id): id is string => typeof id === "string") : [],
            officialPick: rules.officialPick === true,
            officialOff: Array.isArray(rules.officialOff) ? rules.officialOff.filter((id): id is string => typeof id === "string") : [],
            customOn: Array.isArray(rules.customOn) ? rules.customOn.filter((id): id is string => typeof id === "string") : [],
            diyPalaces: rules.diyPalaces === true,
            diyPalacesOff: Array.isArray(rules.diyPalacesOff) ? rules.diyPalacesOff.filter((id): id is number => typeof id === "number" && Number.isInteger(id)) : [],
        },
        botSpeed: oneOf(raw.botSpeed, ["slow", "normal", "fast"] as const, d.botSpeed),
        allowSpectate: raw.allowSpectate !== false,
        openRoom: raw.openRoom !== false,
        timeoutReminder: raw.timeoutReminder !== false,
        timeoutMinutes: typeof raw.timeoutMinutes === "number" && Number.isInteger(raw.timeoutMinutes) && raw.timeoutMinutes >= 1 && raw.timeoutMinutes <= 120
            ? raw.timeoutMinutes
            : d.timeoutMinutes,
    };
}

function save(prefs: SetupPrefs | null) {
    try {
        if (prefs === null) localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch { /* 存不了也没关系：只是下次要重新选 */ }
}

export const useSetupPrefs = create<SetupPrefs>(() => load());

/** 改几项（改完马上记下来） */
export function setSetupPrefs(patch: Partial<SetupPrefs>) {
    useSetupPrefs.setState(patch);
    save(useSetupPrefs.getState());
}

/** 恢复默认：清掉记着的偏好 */
export function resetSetupPrefs() {
    useSetupPrefs.setState(DEFAULT_SETUP_PREFS);
    save(null);
}

/** 现在的设置是不是就是默认的（是的话"恢复默认"不用显示） */
export function isDefaultSetup(p: SetupPrefs, fields: (keyof SetupPrefs)[]): boolean {
    return fields.every((k) => JSON.stringify(p[k]) === JSON.stringify(DEFAULT_SETUP_PREFS[k]));
}
