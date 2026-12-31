// 等待中房间的开局设置摘要展示、倒计时与弃局原因标签（首页、等候室、我的对局共用）
import { useEffect, useState } from "react";
import type { WaitingRoomSetup } from "../pages/games/api.ts";
import { DIY_SET_NAME } from "../aoi/describe.ts";

export interface WaitingSwitchTag {
    key: string;
    label: string;
    group: "ext" | "diy" | "vanilla";
    title: string;
}

const MODE_LABEL: Record<WaitingRoomSetup["setupMode"], string> = {
    sets: "固定组合",
    draft: "轮抽",
    draftAll: "全摆轮抽",
};

/** 地图 + 开局方式（含逆序），例如 "基础地图 · 全摆轮抽 · 逆序" */
export function waitingModeLine(s: WaitingRoomSetup): string {
    const map = s.mapName
        ? s.mapName
        : s.mapId === "aoi-small"
            ? "小地图"
            : s.mapId === "random-base"
                ? "随机大地图"
                : s.mapId === "random-small"
                    ? "随机小地图"
                    : s.mapId.startsWith("m-")
                        ? "自制地图"
                        : "基础地图";
    const rev = s.setupMode !== "sets" && s.reverse ? " · 逆序" : "";
    return `${map} · ${MODE_LABEL[s.setupMode]}${rev}`;
}

/** 已开启的扩展与 DIY 开关标签；全关时返回「官方基础」 */
export function waitingSwitchTags(s: WaitingRoomSetup): WaitingSwitchTag[] {
    const tags: WaitingSwitchTag[] = [];
    if (s.rebuild) tags.push({ key: "rebuild", label: "拆城与重建", group: "ext", title: "扩展：自制扩展《拆城与重建》" });
    if (!s.rebuild && s.ships) tags.push({ key: "ships", label: "船扩", group: "ext", title: "扩展：船扩（帆船与贸易）" });
    if ((s.ships || s.rebuild) && s.secondFinalScore) tags.push({ key: "secondFinalScore", label: "第 2 终局", group: "ext", title: "扩展：第 2 终局计分（第二大链）" });
    if (s.customSetup) tags.push({ key: "customSetup", label: "自主设置", group: "diy", title: "自主设置：轮抽 / 选组合前由房主亲自设置回合计分板、创新板、能力板、书本行动" });
    if (s.expansion || s.ships || s.rebuild) tags.push({ key: "expansion", label: "过去与未来", group: "ext", title: "扩展：过去与未来扩展" });
    if (s.diyBalance) tags.push({ key: "diyBalance", label: DIY_SET_NAME.luorui, group: "diy", title: `DIY：${DIY_SET_NAME.luorui}` });
    if (s.diyPyc) tags.push({ key: "diyPyc", label: DIY_SET_NAME.pyc, group: "diy", title: `DIY：${DIY_SET_NAME.pyc}` });
    if (s.excludedCount > 0) tags.push({ key: "excluded", label: `自选官方 -${s.excludedCount}`, group: "diy", title: `自选官方派系：禁用 ${s.excludedCount} 个` });
    if (s.communityCount > 0) tags.push({ key: "community", label: `民间派系 ${s.communityCount}`, group: "diy", title: `民间派系：加入 ${s.communityCount} 个` });
    if (s.diyPalacesCount > 0) tags.push({ key: "diyPalaces", label: `DIY 宫殿 ${s.diyPalacesCount}`, group: "diy", title: `DIY 宫殿：加入 ${s.diyPalacesCount} 块` });
    if (tags.length === 0) tags.push({ key: "vanilla", label: "官方基础", group: "vanilla", title: "未开启扩展与 DIY 开关（默认含派系强化包）" });
    return tags;
}

/** 从 RoomMeta.setupSummary JSON 字符串安全解析 WaitingRoomSetup */
export function parseWaitingSetup(raw: string | undefined): WaitingRoomSetup | null {
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<WaitingRoomSetup>;
        if (!parsed || typeof parsed !== "object") return null;
        return {
            maxPlayers: typeof parsed.maxPlayers === "number" ? parsed.maxPlayers : 5,
            mapId: typeof parsed.mapId === "string" && parsed.mapId !== "" ? parsed.mapId : "aoi-base",
            ...(typeof parsed.mapName === "string" && parsed.mapName !== "" ? { mapName: parsed.mapName } : {}),
            ...(parsed.randomRiverMode === "official" || parsed.randomRiverMode === "preset" || parsed.randomRiverMode === "random"
                ? { randomRiverMode: parsed.randomRiverMode }
                : {}),
            ...(typeof parsed.randomPresetId === "string" && parsed.randomPresetId !== "" ? { randomPresetId: parsed.randomPresetId } : {}),
            ...(typeof parsed.randomSeed === "string" && parsed.randomSeed !== "" ? { randomSeed: parsed.randomSeed } : {}),
            setupMode: parsed.setupMode === "draft" || parsed.setupMode === "draftAll" ? parsed.setupMode : "sets",
            reverse: parsed.reverse === true,
            ships: parsed.rebuild !== true && parsed.ships === true,
            secondFinalScore: (parsed.ships === true || parsed.rebuild === true) && parsed.secondFinalScore === true,
            rebuild: parsed.rebuild === true,
            customSetup: parsed.customSetup === true,
            expansion: parsed.expansion === true || parsed.ships === true || parsed.rebuild === true,
            diyBalance: parsed.diyBalance === true,
            diyPyc: parsed.diyPyc === true,
            excludedCount: typeof parsed.excludedCount === "number" ? parsed.excludedCount : 0,
            communityCount: typeof parsed.communityCount === "number" ? parsed.communityCount : 0,
            diyPalacesCount: typeof parsed.diyPalacesCount === "number" ? parsed.diyPalacesCount : 0,
            timeoutReminder: parsed.timeoutReminder !== false,
            timeoutMinutes: typeof parsed.timeoutMinutes === "number" && Number.isInteger(parsed.timeoutMinutes) && parsed.timeoutMinutes >= 1 && parsed.timeoutMinutes <= 120
                ? parsed.timeoutMinutes
                : 3,
        };
    } catch {
        return null;
    }
}

/** 超时弃局倒计时：固定返回 "x天x小时x分钟x秒"（已超时返回 "已超时"） */
export function formatCountdown(expiresAt: string | undefined, nowMs: number): string | null {
    if (!expiresAt) return null;
    const end = Date.parse(expiresAt);
    if (Number.isNaN(end)) return null;
    const diffMs = end - nowMs;
    if (diffMs <= 0) return "已超时";
    const totalSec = Math.floor(diffMs / 1000);
    const days = Math.floor(totalSec / 86400);
    const hours = Math.floor((totalSec % 86400) / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    return `${days}天${hours}小时${minutes}分钟${seconds}秒`;
}

/** 每秒刷新的当前时间戳（用于驱动倒计时显示） */
export function useNow(active = true): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (!active) return;
        setNow(Date.now());
        const id = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(id);
    }, [active]);
    return now;
}

/** 弃局原因中文文案 */
export function abandonReasonLabel(reason: "manual" | "timeout" | null | undefined): string {
    return reason === "timeout" ? "超时" : "主动弃局";
}
