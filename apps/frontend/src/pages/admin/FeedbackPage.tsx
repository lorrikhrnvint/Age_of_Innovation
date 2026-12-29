import "../games/games.css";
import "../../styles/feedback.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { ApiError, useAccount } from "../../app/account.ts";
import {
    FEEDBACK_NOTE_MAX, FEEDBACK_REPLY_MAX, FEEDBACK_STATUSES, FEEDBACK_STATUS_LABEL,
    fetchFeedbackImageUrl, listAllFeedback, markAdminFeedbackSeen, replyAdminFeedback, updateFeedback,
    type FeedbackStatus, type FeedbackView,
} from "../../app/feedbackApi.ts";
import { setAdminFeedbackNews } from "../../app/feedbackNews.ts";
import { NeedLogin } from "../games/NeedLogin.tsx";
import { shortTime } from "../games/data.ts";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

type FilterTab = "all" | FeedbackStatus;

/**
 * #/admin/feedback：管理员反馈表页。
 * 展示玩家通过悬浮反馈球提交的全部反馈（来源、邮箱、昵称、反馈内容、附加图片），
 * 支持按状态筛选（全部 / 已收到 / 已处理 / 已挂起），修改反馈状态并保存管理员备注留言；
 * 未看过的新反馈高亮显示“新反馈”，打开页面后自动通知服务器清除红点。
 */
export function FeedbackPage() {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    const [list, setList] = useState<FeedbackView[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [filter, setFilter] = useState<FilterTab>("all");
    const [zoomUrl, setZoomUrl] = useState<string | null>(null);
    const lightboxRef = useRef<HTMLDialogElement>(null);

    const load = async () => {
        setLoading(true);
        try {
            const all = await listAllFeedback();
            setList(all);
            setError(null);
            // 打开本页后将本次看到的“新反馈”标成已读，清掉全局红点；本次停留仍保留高亮标签便于识别
            const unseenIds = all.filter((f) => f.adminUnseen).map((f) => f.id);
            if (unseenIds.length > 0) {
                void markAdminFeedbackSeen(unseenIds).then(setAdminFeedbackNews).catch(() => {});
            } else {
                setAdminFeedbackNews(0);
            }
        } catch (e) {
            setError(errorText(e));
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { if (account?.admin) void load(); }, [account?.id, account?.admin]);   // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        const d = lightboxRef.current;
        if (!d) return;
        if (zoomUrl !== null && !d.open) d.showModal();
        if (zoomUrl === null && d.open) d.close();
    }, [zoomUrl]);

    const replace = (updated: FeedbackView) => {
        setList((all) => all?.map((x) => (x.id === updated.id ? updated : x)) ?? null);
    };

    const counts = useMemo(() => {
        const c = { all: 0, received: 0, resolved: 0, pending: 0, unseen: 0 };
        for (const item of list ?? []) {
            c.all++;
            c[item.status]++;
            if (item.adminUnseen) c.unseen++;
        }
        return c;
    }, [list]);

    const shown = useMemo(
        () => (list ?? []).filter((item) => filter === "all" || item.status === filter),
        [list, filter],
    );

    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null) return <Shell><NeedLogin what="看反馈表" /></Shell>;
    if (!account.admin) {
        return (
            <Shell>
                <section className="ui-panel empty-page">
                    <h1>只有管理员能看</h1>
                    <p className="muted">这一页是管理员查看和处理玩家反馈用的。</p>
                </section>
            </Shell>
        );
    }

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    <h1>反馈表</h1>
                    <p className="muted">
                        {list === null
                            ? "玩家提交的意见与问题反馈。"
                            : `共 ${counts.all} 条：已收到 ${counts.received} · 已挂起 ${counts.pending} · 已处理 ${counts.resolved}${counts.unseen > 0 ? `（本次有 ${counts.unseen} 条新反馈）` : ""}`}
                    </p>
                </div>
                <div className="games-head-actions fb-admin-head-actions">
                    <div className="ui-seg fb-admin-filter-seg" role="tablist" aria-label="按状态筛选反馈">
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
                    <p className="muted" style={{ marginTop: 12 }}>当前筛选下没有反馈记录。</p>
                )}
                <ul className="fb-admin-list">
                    {shown.map((item) => (
                        <FeedbackCard key={item.id} item={item} onChanged={replace} onZoom={setZoomUrl} />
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
                {zoomUrl !== null && <img src={zoomUrl} alt="玩家反馈附加图片大图" />}
                <div className="fb-lightbox-bar">
                    <button type="button" className="ui-btn ui-btn-sm" onClick={() => setZoomUrl(null)}>关闭</button>
                </div>
            </dialog>
        </Shell>
    );
}

function FeedbackCard({
    item,
    onChanged,
    onZoom,
}: {
    item: FeedbackView;
    onChanged: (next: FeedbackView) => void;
    onZoom: (url: string) => void;
}) {
    const [status, setStatus] = useState<FeedbackStatus>(item.status);
    const [note, setNote] = useState(item.adminNote);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const [replyText, setReplyText] = useState("");
    const [replyBusy, setReplyBusy] = useState(false);
    const [replySent, setReplySent] = useState(false);
    const [imgUrl, setImgUrl] = useState<string | null>(null);
    const [imgError, setImgError] = useState<string | null>(null);

    useEffect(() => {
        setStatus(item.status);
        setNote(item.adminNote);
    }, [item.status, item.adminNote]);

    useEffect(() => {
        if (!item.hasImage) return;
        const controller = new AbortController();
        let objectUrl: string | null = null;
        void fetchFeedbackImageUrl(item.id, controller.signal)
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

    const changed = status !== item.status || note.trim() !== item.adminNote;

    const save = async () => {
        setBusy(true);
        setError(null);
        setSaved(false);
        try {
            const next = await updateFeedback(item.id, status, note.trim());
            onChanged(next);
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
        } catch (e) {
            setError(errorText(e));
        } finally {
            setBusy(false);
        }
    };

    const sendReply = async () => {
        const trimmed = replyText.trim();
        if (trimmed === "" || replyBusy) return;
        setReplyBusy(true);
        setError(null);
        setReplySent(false);
        try {
            const next = await replyAdminFeedback(item.id, trimmed);
            onChanged(next);
            setReplyText("");
            setReplySent(true);
            setTimeout(() => setReplySent(false), 2000);
        } catch (e) {
            setError(errorText(e));
        } finally {
            setReplyBusy(false);
        }
    };

    return (
        <li className={[
            "fb-admin-card",
            item.status === "resolved" ? "is-resolved" : "",
            item.adminUnseen ? "is-updated" : "",
        ].filter(Boolean).join(" ")}>
            <div className="fb-admin-top">
                <div className="fb-admin-who">
                    <span className={`fb-status-pill fb-status-${item.status}`}>
                        {FEEDBACK_STATUS_LABEL[item.status]}
                    </span>
                    {item.adminUnseen && <span className="fb-updated-pill">新反馈</span>}
                    <b>{item.nickname || "未设置昵称"}</b>
                    <span className="fb-admin-email">{item.email || "未登录（无邮箱）"}</span>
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

            {item.replies.length > 0 && (
                <ul className="fb-thread" aria-label="对话回复记录">
                    {item.replies.map((r) => (
                        <li key={r.id} className={r.sender === "admin" ? "fb-thread-item is-admin" : "fb-thread-item is-user"}>
                            <div className="fb-thread-head">
                                <strong>{r.sender === "admin" ? `管理员${r.nickname ? `（${r.nickname}）` : ""}` : `玩家回复（${r.nickname || item.nickname || "玩家"}）`}</strong>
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

            <div className="fb-admin-controls">
                <div className="ui-seg fb-admin-status-seg" role="radiogroup" aria-label={`反馈 ${item.id} 状态`}>
                    {FEEDBACK_STATUSES.map((st) => (
                        <button
                            key={st}
                            type="button"
                            role="radio"
                            aria-checked={status === st}
                            className={status === st ? "on" : ""}
                            onClick={() => setStatus(st)}
                        >
                            {FEEDBACK_STATUS_LABEL[st]}
                        </button>
                    ))}
                </div>
                <input
                    className="field-input fb-admin-note"
                    maxLength={FEEDBACK_NOTE_MAX}
                    placeholder="管理员备注留言（玩家在「我的反馈」可见，最多 500 字）"
                    aria-label="管理员备注留言"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && changed && !busy) void save(); }}
                />
                <button
                    type="button"
                    className="ui-btn ui-btn-primary ui-btn-sm"
                    disabled={busy || !changed}
                    onClick={() => void save()}
                >
                    {busy ? "保存中…" : "保存"}
                </button>
                {saved && <span className="fb-admin-saved">已保存</span>}
            </div>

            <div className="fb-reply-bar">
                <input
                    className="field-input fb-reply-input"
                    maxLength={FEEDBACK_REPLY_MAX}
                    placeholder="追加回复给玩家（显示在对话记录中并触发玩家未读提醒，最多 500 字）"
                    aria-label="回复玩家"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter" && replyText.trim() !== "" && !replyBusy) void sendReply(); }}
                />
                <button
                    type="button"
                    className="ui-btn ui-btn-sm"
                    disabled={replyBusy || replyText.trim() === ""}
                    onClick={() => void sendReply()}
                >
                    {replyBusy ? "发送中…" : "回复玩家"}
                </button>
                {replySent && <span className="fb-admin-saved">已回复</span>}
            </div>

            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}
        </li>
    );
}
