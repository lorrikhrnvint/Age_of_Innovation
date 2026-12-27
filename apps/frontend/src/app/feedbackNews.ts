// 反馈更新提醒：
//  1) 玩家侧（useFeedbackNews）：登录玩家有几条反馈被管理员更新了状态或添加了备注留言、还没看过；
//  2) 管理员侧（useAdminFeedbackNews）：管理员反馈表里有几条玩家新提交的反馈还没看过。
// 右上角账户红点、菜单红点、悬浮反馈球红点用它们。
import { create } from "zustand";
import { fetchAdminFeedbackUnseen, fetchMyFeedbackUnseen } from "./feedbackApi.ts";

export const useFeedbackNews = create<{ count: number }>(() => ({ count: 0 }));

export const setFeedbackNews = (count: number) => useFeedbackNews.setState({ count });

export async function refreshFeedbackNews(): Promise<void> {
    try {
        setFeedbackNews(await fetchMyFeedbackUnseen());
    } catch {
        // 下一次再问
    }
}

export const useAdminFeedbackNews = create<{ count: number }>(() => ({ count: 0 }));

export const setAdminFeedbackNews = (count: number) => useAdminFeedbackNews.setState({ count });

export async function refreshAdminFeedbackNews(): Promise<void> {
    try {
        setAdminFeedbackNews(await fetchAdminFeedbackUnseen());
    } catch {
        // 下一次再问
    }
}

const EVERY = 5 * 60 * 1000;

function watchEvery(refresh: () => Promise<void>): () => void {
    void refresh();
    const timer = window.setInterval(() => { if (!document.hidden) void refresh(); }, EVERY);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", onVisible);
    };
}

/** 玩家登录着的时候开启：马上问一次，之后每 5 分钟问一次，页面切回前台时也问一次。返回停止函数 */
export function watchFeedbackNews(): () => void {
    return watchEvery(refreshFeedbackNews);
}

/** 管理员登录着的时候开启：马上问一次反馈表有没有新反馈，之后每 5 分钟及切回前台时再问。返回停止函数 */
export function watchAdminFeedbackNews(): () => void {
    return watchEvery(refreshAdminFeedbackNews);
}
