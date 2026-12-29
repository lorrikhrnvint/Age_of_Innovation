import "../games/games.css";
import "../../styles/feedback.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { ApiError, useAccount } from "../../app/account.ts";
import {
    FEEDBACK_REPLY_MAX, FEEDBACK_STATUSES, FEEDBACK_STATUS_LABEL,
    fetchMyFeedbackImageUrl, listMyFeedback, markMyFeedbackSeen, replyMyFeedback,
    type FeedbackStatus, type MyFeedbackView,
} from "../../app/feedbackApi.ts";
import { setFeedbackNews } from "../../app/feedbackNews.ts";
import { NeedLogin } from "../games/NeedLogin.tsx";
import { shortTime } from "../games/data.ts";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

type FilterTab = "all" | FeedbackStatus;

/**
 * #/feedback：玩家「我的反馈」页。
 * 展示自己提交的全部反馈、处理状态（已收到 / 已处理 / 已挂起）与管理员备注留言；
 * 管理员更新状态或备注留言后未看过的条目高亮显示“有更新”，打开页面后自动通知服务器清除红点。
 */
export function MyFeedbackPage() {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    const [list, setList] = useState<MyFeedbackView[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [filter, setFilter] = useState<FilterTab>("all");
    const [zoomUrl, setZoomUrl] = useState<string | null>(null);
    const lightboxRef = useRef<HTMLDialogElement>(null);

    const load = async () => {
        setLoading(true);
        try {
            const all = await listMyFeedback();
            setList(all);
            setError(null);
            // 打开本页后将本次看到的“有更新”标成已读，清掉全局红点；本次停留仍保留高亮标签便于识别
            const unseenIds = all.filter((f) => f.unseen).map((f) => f.id);
            if (unseenIds.length > 0) {
                void markMyFeedbackSeen(unseenIds).then(setFeedbackNews).catch(() => {});
            } else {
                setFeedbackNews(0);
            }
        } catch (e) {
            setError(errorText(e));
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { if (account !== null) void load(); }, [account?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const d = lightboxRef.current;
        if (!d) return;
        if (zoomUrl !== null && !d.open) d.showModal();
        if (zoomUrl === null && d.open) d.close();
    }, [zoomUrl]);

    const replace = (updated: MyFeedbackView) => {
        setList((all) => all?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
    };

    const counts = useMemo(() => {
        const c = { all: 0, received: 0, resolved: 0, pending: 0, unseen: 0 };
        for (const item of list ?? []) {
            c.all++;
            c[item.status]++;
            if (item.unseen) c.unseen++;
        }
        return c;
    }, [list]);

    const shown = useMemo(
        () => (list ?? []).filter((item) => filter === "all" || item.status === filter),
        [list, filter],
    );

    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null) return <Shell><NeedLogin what="查看我的反馈" /></Shell>;

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    <h1>我的反馈</h1>
                    <p className="muted">
                        {list === null
                            ? "你通过悬浮反馈按钮（F）提交的意见与问题记录。"
                            : `共 ${counts.all} 条：已收到 ${counts.received} · 已挂起 ${counts.pending} · 已处理 ${counts.resolved}${counts.unseen > 0 ? `（本次有 ${counts.unseen} 条有更新）` : ""}`}
                    </p>
                </div>
                <div className="games-head-actions fb-admin-head-actions">
                    <div className="ui-seg fb-admin-filter-seg" role="tablist" aria-label="按状态筛选我的反馈">
                        <button type="button" role="tab" aria-selected={filter === "all"} className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
                            全部（{counts.all}）
                        </button>
                        {FEEDBACK_STATUSES.map((st) => (
                            <button
                                key={st}
                                type="button"
                                role="tab"
                                aria-selected={filter === st}
                                className={filter === st ? "on" : ""}
                                onClick={() => setFilter(st)}
                            >
                                {FEEDBACK_STATUS_LABEL[st]}（{counts[st]}）
                            </button>
                        ))}
                    </div>
                    <button type="button" className="ui-btn" onClick={() => void load()} disabled={loading}>
                        {loading ? "正在读…" : "刷新"}
                    </button>
                </div>
            </header>

            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

            <section className="ui-panel ui-pad">
                <h3 className="ui-kicker">{list === null ? "正在读…" : `${shown.length} 条，最新提交在前`}</h3>
                {list !== null && shown.length === 0 && (
                    <p className="muted" style={{ marginTop: 12 }}>
                        {filter === "all" ? "你还没有提交过反馈，点击页面上的圆形「F」按钮即可随时提交。" : "当前筛选下没有反馈记录。"}
                    </p>
                )}
                <ul className="fb-admin-list">
                    {shown.map((item) => (
                        <MyFeedbackCard key={item.id} item={item} onChanged={replace} onZoom={setZoomUrl} />
                    ))}
                </ul>
            </section>

            <dialog
                ref={lightboxRef}
                className="fb-lightbox"
                aria-label="附加图片大图预览"
                onCancel={(e) => { e.preventDefault(); setZoomUrl(null); }}
                onClick={(e) => { if (e.target === lightboxRef.current) setZoomUrl(null); }}
            >
                {zoomUrl !== null && <img src={zoomUrl} alt="反馈附加图片大图" />}
                <div className="fb-lightbox-bar">
                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => setZoomUrl(null)}>关闭</button>
                </div>
            </dialog>
        </Shell>
    );
}

function MyFeedbackCard({
    item,
    onChanged,
    onZoom,
}: {
    item: MyFeedbackView;
    onChanged: (next: MyFeedbackView) => void;
    onZoom: (url: string) => void;
}) {
    const [imgUrl, setImgUrl] = useState<string | null>(null);
    const [imgError, setImgError] = useState<string | null>(null);
    const [replyText, setReplyText] = useState("");
    const [replyBusy, setReplyBusy] = useState(false);
    const [replyError, setReplyError] = useState<string | null>(null);
    const [replySent, setReplySent] = useState(false);

    useEffect(() => {
        if (!item.hasImage) return;
        const controller = new AbortController();
        let objectUrl: string | null = null;
        void fetchMyFeedbackImageUrl(item.id, controller.signal)
            .then((url) => {
                objectUrl = url;
                setImgUrl(url);
                setImgError(null);
            })
            .catch((e) => {
                if (!controller.signal.aborted) setImgError(errorText(e));
            });
        return () => {
            controller.abort();
            if (objectUrl !== null) URL.revokeObjectURL(objectUrl);
        };
    }, [item.id, item.hasImage]);

    const sendReply = async () => {
        const trimmed = replyText.trim();
        if (trimmed === "" || replyBusy) return;
        setReplyBusy(true);
        setReplyError(null);
        setReplySent(false);
        try {
            const next = await replyMyFeedback(item.id, trimmed);
            onChanged(next);
            setReplyText("");
            setReplySent(true);
            setTimeout(() => setReplySent(false), 2000);
        } catch (e) {
            setReplyError(errorText(e));
        } finally {
            setReplyBusy(false);
        }
    };

    return (
        <li className={[
            "fb-admin-card",
            item.status === "resolved" ? "is-resolved" : "",
            item.unseen ? "is-updated" : "",
        ].filter(Boolean).join(" ")}>
            <div className="fb-admin-top">
                <div className="fb-admin-who">
                    <span className={`fb-status-pill fb-status-${item.status}`}>
                        {FEEDBACK_STATUS_LABEL[item.status]}
                    </span>
                    {item.unseen && <span className="fb-updated-pill">有更新</span>}
                    <code>{item.id}</code>
                </div>
                <span className="fb-admin-time" title={item.createdAt}>
                    提交于 {shortTime(item.createdAt)}
                    {item.updatedAt !== item.createdAt ? ` · 更新于 ${shortTime(item.updatedAt)}` : ""}
                </span>
            </div>

            <div className="fb-admin-source">
                <strong>来源</strong>
                {item.source || "未记录"}
            </div>

            <p className="fb-admin-content">{item.content}</p>

            {item.adminNote !== "" && (
                <div className="fb-admin-reply">
                    <strong>管理员留言</strong>
                    <p>{item.adminNote}</p>
                </div>
            )}

            {item.replies.length > 0 && (
                <ul className="fb-thread" aria-label="回复记录">
                    {item.replies.map((r) => (
                        <li key={r.id} className={r.sender === "admin" ? "fb-thread-item is-admin" : "fb-thread-item is-user"}>
                            <div className="fb-thread-head">
                                <strong>{r.sender === "admin" ? `管理员${r.nickname ? `（${r.nickname}）` : ""}` : "我的回复"}</strong>
                                <span title={r.createdAt}>{shortTime(r.createdAt)}</span>
                            </div>
                            <p>{r.content}</p>
                        </li>
                    ))}
                </ul>
            )}

            {item.hasImage && (
                <div className="fb-admin-img-box">
                    {imgUrl !== null ? (
                        <button type="button" className="fb-admin-thumb-btn" title="点击查看大图" onClick={() => onZoom(imgUrl)}>
                            <img src={imgUrl} alt={`反馈 ${item.id} 附加图片`} />
                        </button>
                    ) : imgError !== null ? (
                        <span className="muted">图片加载失败：{imgError}</span>
                    ) : (
                        <span className="muted">正在加载附加图片…</span>
                    )}
                </div>
            )}

            <div className="fb-reply-bar">
                <input
                    className="field-input fb-reply-input"
                    maxLength={FEEDBACK_REPLY_MAX}
                    placeholder="回复管理员（补充说明、复现细节或跟进追问，最多 500 字）"
                    aria-label="回复管理员"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && replyText.trim() !== "" && !replyBusy) void sendReply(); }}
                />
                <button
                    type="button"
                    className="ui-btn ui-btn-primary ui-btn-sm"
                    disabled={replyBusy || replyText.trim() === ""}
                    onClick={() => void sendReply()}
                >
                    {replyBusy ? "发送中…" : "回复管理员"}
                </button>
                {replySent && <span className="fb-admin-saved">已发送</span>}
            </div>
            {replyError !== null && <p className="ui-notice ui-notice-error" role="alert">{replyError}</p>}
        </li>
    );
}
