// 玩家反馈与管理员反馈表的前端接口封装（后端见 apps/backend/src/feedbackApi.ts）
import type {
    FeedbackList, FeedbackReplyView, FeedbackStatus, FeedbackSubmitted, FeedbackUnseen, FeedbackView,
    MyFeedbackList, MyFeedbackUpdated, MyFeedbackView,
} from "@aoi/backend/feedbackApi";
import { ApiError, api, sessionToken } from "./account.ts";

export type { FeedbackReplyView, FeedbackStatus, FeedbackView, MyFeedbackView };

export const FEEDBACK_CONTENT_MAX = 300;
export const FEEDBACK_NOTE_MAX = 500;
export const FEEDBACK_REPLY_MAX = 500;
export const FEEDBACK_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

export const FEEDBACK_STATUSES: readonly FeedbackStatus[] = ["received", "resolved", "pending"];
export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = {
    received: "已收到",
    resolved: "已处理",
    pending: "已挂起",
};

export interface SubmitFeedbackPayload {
    source: string;
    email: string;
    nickname: string;
    content: string;
    imageDataUrl?: string;
}

/** 玩家提交一条反馈 */
export async function submitFeedback(payload: SubmitFeedbackPayload): Promise<FeedbackView> {
    const res = await api<FeedbackSubmitted>("POST", "/api/feedback", payload);
    return res.feedback;
}

/** 玩家拉取自己提交的全部反馈 */
export async function listMyFeedback(): Promise<MyFeedbackView[]> {
    const res = await api<MyFeedbackList>("GET", "/api/feedback/mine");
    return res.feedbacks;
}

/** 玩家查询自己有几条反馈有状态或管理员留言更新还没看过 */
export async function fetchMyFeedbackUnseen(): Promise<number> {
    const res = await api<FeedbackUnseen>("GET", "/api/feedback/mine/unseen");
    return res.count;
}

/** 玩家把反馈更新标成已看，返回剩余未看条数 */
export async function markMyFeedbackSeen(ids?: string[]): Promise<number> {
    const res = await api<FeedbackUnseen>("POST", "/api/feedback/mine/seen", ids === undefined ? {} : { ids });
    return res.count;
}

/** 玩家拉取自己某条反馈附带的图片（返回 Object URL，调用方负责 revokeObjectURL） */
export async function fetchMyFeedbackImageUrl(id: string, signal?: AbortSignal): Promise<string> {
    const token = sessionToken();
    const res = await fetch(`/api/feedback/${encodeURIComponent(id)}/image`, {
        headers: token ? { "X-Aoi-Session": token } : {},
        signal,
    });
    if (!res.ok) {
        const data = await res.json().catch(() => null) as { error?: string } | null;
        throw new ApiError(data?.error ?? `图片读取失败（${res.status}）`, res.status);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
}

/** 玩家在「我的反馈」中回复管理员 */
export async function replyMyFeedback(id: string, content: string): Promise<MyFeedbackView> {
    const res = await api<MyFeedbackUpdated>("POST", `/api/feedback/${encodeURIComponent(id)}/reply`, { content });
    return res.feedback;
}

/** 管理员拉取全部反馈列表 */
export async function listAllFeedback(): Promise<FeedbackView[]> {
    const res = await api<FeedbackList>("GET", "/api/admin/feedback");
    return res.feedbacks;
}

/** 管理员查询有几条新反馈还没看过 */
export async function fetchAdminFeedbackUnseen(): Promise<number> {
    const res = await api<FeedbackUnseen>("GET", "/api/admin/feedback/unseen");
    return res.count;
}

/** 管理员把反馈表里的新反馈标成已看，返回剩余未看条数 */
export async function markAdminFeedbackSeen(ids?: string[]): Promise<number> {
    const res = await api<FeedbackUnseen>("POST", "/api/admin/feedback/seen", ids === undefined ? {} : { ids });
    return res.count;
}

/** 管理员更新反馈状态与管理员备注留言 */
export async function updateFeedback(id: string, status: FeedbackStatus, adminNote: string): Promise<FeedbackView> {
    const res = await api<FeedbackSubmitted>("POST", `/api/admin/feedback/${encodeURIComponent(id)}`, { status, adminNote });
    return res.feedback;
}

/** 管理员在反馈表中追加回复给玩家 */
export async function replyAdminFeedback(id: string, content: string): Promise<FeedbackView> {
    const res = await api<FeedbackSubmitted>("POST", `/api/admin/feedback/${encodeURIComponent(id)}/reply`, { content });
    return res.feedback;
}

/** 管理员拉取反馈附带的图片（带会话令牌，返回 Object URL，调用方负责 revokeObjectURL） */
export async function fetchFeedbackImageUrl(id: string, signal?: AbortSignal): Promise<string> {
    const token = sessionToken();
    const res = await fetch(`/api/admin/feedback/${encodeURIComponent(id)}/image`, {
        headers: token ? { "X-Aoi-Session": token } : {},
        signal,
    });
    if (!res.ok) {
        const data = await res.json().catch(() => null) as { error?: string } | null;
        throw new ApiError(data?.error ?? `图片读取失败（${res.status}）`, res.status);
    }
    const blob = await res.blob();
    return URL.createObjectURL(blob);
}
