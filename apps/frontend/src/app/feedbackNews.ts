// 我的反馈状态更新提醒：登录玩家有几条反馈被管理员更新了状态、还没看过。
// 右上角账户红点、菜单里“我的反馈（N）”、悬浮反馈球红点用它。
import { create } from "zustand";
import { fetchMyFeedbackUnseen } from "./feedbackApi.ts";

export const useFeedbackNews = create<{ count: number }>(() => ({ count: 0 }));

export const setFeedbackNews = (count: number) => useFeedbackNews.setState({ count });

export async function refreshFeedbackNews(): Promise<void> {
    try {
        setFeedbackNews(await fetchMyFeedbackUnseen());
    } catch {
        // 下一次再问
    }
}

const EVERY = 5 * 60 * 1000;

/** 玩家登录着的时候开启：马上问一次，之后每 5 分钟问一次，页面切回前台时也问一次。返回停止函数 */
export function watchFeedbackNews(): () => void {
    void refreshFeedbackNews();
    const timer = window.setInterval(() => { if (!document.hidden) void refreshFeedbackNews(); }, EVERY);
    const onVisible = () => { if (!document.hidden) void refreshFeedbackNews(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", onVisible);
    };
}
