// 提案箱的提醒（M7-6）：管理员还没看过的投稿有几份（刚投的、作者又投了一版的）。
// 右上角昵称旁边的红点、菜单里“提案箱（2）”用它。接口在后端 src/proposalApi.ts。
// 只有管理员账户会问服务器：登录以后问一次，之后每 5 分钟问一次，页面切回前台时也问一次。
import { create } from "zustand";
import type { ProposalUnseen } from "@aoi/backend/proposalApi";
import { api } from "./account.ts";

export const useProposalNews = create<{ count: number }>(() => ({ count: 0 }));

/** 提案箱那一页自己知道还剩几份（标成看过以后服务器回的） */
export const setProposalNews = (count: number) => useProposalNews.setState({ count });

/** 问一次服务器。问不到（断网、登录过期了）就算了，数字留着上一次的，下一次再问 */
export async function refreshProposalNews(): Promise<void> {
    try {
        setProposalNews((await api<ProposalUnseen>("GET", "/api/admin/proposals/unseen")).count);
    } catch {
        // 下一次再问
    }
}

const EVERY = 5 * 60 * 1000;

/** 管理员登录着的时候开着：马上问一次，之后每 5 分钟问一次，页面切回前台时也问一次。返回“停下来”的函数 */
export function watchProposalNews(): () => void {
    void refreshProposalNews();
    const timer = window.setInterval(() => { if (!document.hidden) void refreshProposalNews(); }, EVERY);
    const onVisible = () => { if (!document.hidden) void refreshProposalNews(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
        window.clearInterval(timer);
        document.removeEventListener("visibilitychange", onVisible);
    };
}
