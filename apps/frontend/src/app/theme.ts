// 全站主题状态：默认开启冬日主题「初雪书卷」（winter），玩家可在顶栏一键切回经典深色（classic）或开关外围页面飘雪。
// 状态持久化在 localStorage，模块加载时同步写入 <html data-theme="..."> 避免首屏闪烁。
import { create } from "zustand";

export type ThemeMode = "winter" | "classic";

const THEME_KEY = "aoi-theme-mode";
const SNOW_KEY = "aoi-winter-snow";

function readInitialMode(): ThemeMode {
    try {
        return localStorage.getItem(THEME_KEY) === "classic" ? "classic" : "winter";
    } catch {
        return "winter";
    }
}

function readInitialSnow(): boolean {
    try {
        return localStorage.getItem(SNOW_KEY) !== "0";
    } catch {
        return true;
    }
}

function applyDomTheme(mode: ThemeMode) {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.theme = mode;
    document.documentElement.style.colorScheme = mode === "winter" ? "light" : "dark";
}

const initialMode = readInitialMode();
const initialSnow = readInitialSnow();
applyDomTheme(initialMode);

interface ThemeState {
    mode: ThemeMode;
    /** 外围页面（Shell）是否开启轻柔飘雪；对局桌面内始终保持静雪不干扰思考 */
    snow: boolean;
}

export const useTheme = create<ThemeState>(() => ({
    mode: initialMode,
    snow: initialSnow,
}));

export function toggleThemeMode() {
    const next: ThemeMode = useTheme.getState().mode === "winter" ? "classic" : "winter";
    useTheme.setState({ mode: next });
    applyDomTheme(next);
    try {
        localStorage.setItem(THEME_KEY, next);
    } catch {
        /* 隐私模式写不进 localStorage 时仅当次生效 */
    }
}

export function toggleWinterSnow() {
    const next = !useTheme.getState().snow;
    useTheme.setState({ snow: next });
    try {
        if (next) localStorage.removeItem(SNOW_KEY);
        else localStorage.setItem(SNOW_KEY, "0");
    } catch {
        /* 同上 */
    }
}
