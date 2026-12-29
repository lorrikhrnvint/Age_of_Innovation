import { useEffect, useRef, useState } from "react";
import { LATEST_ANNOUNCEMENT, UPDATES } from "../pages/updates.ts";
import { useAccount } from "./account.ts";
import { abandonSoloAiGames, fetchMyGames } from "../pages/games/api.ts";
import { loadMyGames } from "../pages/games/data.ts";

const SEEN_KEY = "aoi-seen-update-announcement";
const SEEN_SOLO_AI_KEY = "aoi-seen-solo-ai-abandon";

function hasSeenLatest(): boolean {
    try {
        return localStorage.getItem(SEEN_KEY) === LATEST_ANNOUNCEMENT.id;
    } catch {
        return false;
    }
}

function markSeenLatest() {
    try {
        localStorage.setItem(SEEN_KEY, LATEST_ANNOUNCEMENT.id);
    } catch { /* ignore */ }
}

function hasSeenSoloAiPrompt(accountId: string): boolean {
    try {
        return localStorage.getItem(`${SEEN_SOLO_AI_KEY}:${accountId}`) === LATEST_ANNOUNCEMENT.id;
    } catch {
        return false;
    }
}

function markSeenSoloAiPrompt(accountId: string) {
    try {
        localStorage.setItem(`${SEEN_SOLO_AI_KEY}:${accountId}`, LATEST_ANNOUNCEMENT.id);
    } catch { /* ignore */ }
}

/**
 * 更新公告弹窗：每个用户在每次大更新后第一次打开网站时自动弹出一次，关闭后不再提示。
 * 关闭更新公告后，若当前已登录账户存在过去未结束的"仅含 AI 玩家"对局，紧接着弹出一次"是否一键弃局"确认弹窗。
 * 也可通过 manualOpen / onManualClose 手动再次打开查阅（手动查看不触发一键弃局弹窗）。
 */
export function UpdateAnnouncementDialog({ manualOpen, onManualClose, onShowHistory }: { manualOpen?: boolean; onManualClose?: () => void; onShowHistory?: () => void } = {}) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const isManual = manualOpen !== undefined;
    const [announceDone, setAnnounceDone] = useState<boolean>(() => !isManual && hasSeenLatest());
    const [historyOpen, setHistoryOpen] = useState(false);

    useEffect(() => {
        if (isManual) {
            const el = dialogRef.current;
            if (!el) return;
            if (manualOpen && !el.open) el.showModal();
            else if (!manualOpen && el.open) el.close();
            return;
        }
        if (hasSeenLatest()) {
            setAnnounceDone(true);
            return;
        }
        const el = dialogRef.current;
        if (el && !el.open) el.showModal();
    }, [isManual, manualOpen]);

    const dismiss = () => {
        markSeenLatest();
        if (dialogRef.current?.open) dialogRef.current.close();
        if (!isManual) setAnnounceDone(true);
        onManualClose?.();
    };

    const openHistory = () => {
        dismiss();
        if (onShowHistory) onShowHistory();
        else setHistoryOpen(true);
    };

    return (
        <>
            <dialog
                ref={dialogRef}
                className="site-dialog setup-help update-announce-dialog"
                aria-labelledby="update-announce-title"
                onClose={() => {
                    markSeenLatest();
                    if (!isManual) setAnnounceDone(true);
                    onManualClose?.();
                }}
                onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
            >
                <div className="setup-help-box">
                    <header>
                        <div>
                            <span className="ui-kicker">更新公告 · {LATEST_ANNOUNCEMENT.date}</span>
                            <h2 id="update-announce-title">{LATEST_ANNOUNCEMENT.title}</h2>
                        </div>
                        <button type="button" className="ui-btn ui-btn-sm" onClick={dismiss}>关闭</button>
                    </header>
                    <div className="setup-help-body update-announce-body">
                        <p className="update-announce-sub">{LATEST_ANNOUNCEMENT.subtitle}</p>
                        <ol className="update-announce-list">
                            {LATEST_ANNOUNCEMENT.items.map((item, idx) => (
                                <li key={idx}>
                                    <div className="update-announce-item-head">
                                        <span className="update-announce-badge">{item.tag}</span>
                                        <strong>{item.title}</strong>
                                    </div>
                                    <p>{item.body}</p>
                                </li>
                            ))}
                        </ol>
                        <div className="update-announce-foot">
                            <button type="button" className="ui-btn ui-btn-quiet" onClick={openHistory}>查看往期更新</button>
                            <button type="button" className="ui-btn ui-btn-primary" onClick={dismiss}>我知道了，开始探索</button>
                        </div>
                    </div>
                </div>
            </dialog>
            {!onShowHistory && (
                <PastUpdatesDialog open={historyOpen} onClose={() => setHistoryOpen(false)} />
            )}
            {!isManual && <SoloAiCleanupDialog ready={announceDone && !historyOpen} />}
        </>
    );
}

/**
 * 本次更新公告关闭后弹出一次：询问是否一键弃局过去未结束的"仅含 AI 玩家"对局。
 * 高亮确认按钮，玩家确认后生效；取消或确认后均不再重复提示。
 */
function SoloAiCleanupDialog({ ready }: { ready: boolean }) {
    const account = useAccount((s) => s.account);
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [count, setCount] = useState<number>(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const checkedAccountRef = useRef<string | null>(null);

    useEffect(() => {
        if (!ready || account === null) return;
        if (hasSeenSoloAiPrompt(account.id)) return;
        if (checkedAccountRef.current === account.id) return;
        checkedAccountRef.current = account.id;

        let alive = true;
        void (async () => {
            const res = await fetchMyGames();
            if (!alive || !res.ok) return;
            const soloAi = res.data.games.filter(
                (g) => g.outcome.status === "playing" && g.abandonedAt === null && g.humans === 1 && g.seats.some((s) => s.bot === true),
            );
            if (soloAi.length === 0) {
                markSeenSoloAiPrompt(account.id);
                return;
            }
            setCount(soloAi.length);
            setError(null);
            const el = dialogRef.current;
            if (el && !el.open) el.showModal();
        })();
        return () => { alive = false; };
    }, [ready, account]);

    const dismiss = () => {
        if (account !== null) markSeenSoloAiPrompt(account.id);
        if (dialogRef.current?.open) dialogRef.current.close();
    };

    const confirmAbandon = async () => {
        if (account === null || busy) return;
        setBusy(true);
        setError(null);
        const res = await abandonSoloAiGames();
        setBusy(false);
        if (!res.ok) {
            setError(res.message);
            return;
        }
        markSeenSoloAiPrompt(account.id);
        if (dialogRef.current?.open) dialogRef.current.close();
        void loadMyGames();
    };

    return (
        <dialog
            ref={dialogRef}
            className="site-dialog leave-dialog solo-ai-dialog"
            aria-labelledby="solo-ai-cleanup-title"
            onClose={() => { if (account !== null) markSeenSoloAiPrompt(account.id); }}
            onClick={(e) => { if (e.target === e.currentTarget && !busy) dismiss(); }}
        >
            <span className="ui-kicker">清理提示</span>
            <h2 id="solo-ai-cleanup-title">一键弃局过去的纯 AI 对局？</h2>
            <p className="muted leave-dialog-desc">
                检测到你过去有 <strong className="solo-ai-count">{count}</strong> 局尚未结束、且其余玩家均为 AI 电脑的房间。
                首页现已展示「我的对局」，是否一键将这些纯 AI 对局全部弃局？（弃局后仍可在「我的对局」查看回放，多人对局不受影响）
            </p>
            {error && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}
            <div className="leave-dialog-actions">
                <button type="button" className="ui-btn ui-btn-quiet" disabled={busy} onClick={dismiss}>
                    暂不弃局
                </button>
                <button
                    type="button"
                    className="ui-btn ui-btn-primary solo-ai-confirm"
                    disabled={busy}
                    autoFocus
                    onClick={() => void confirmAbandon()}
                >
                    {busy ? "正在弃局…" : `确认一键弃局（${count} 局）`}
                </button>
            </div>
        </dialog>
    );
}

/**
 * 往期更新弹窗：完整展示过往所有更新记录，无时间限制。
 */
export function PastUpdatesDialog({ open, onClose, onShowAnnouncement }: { open: boolean; onClose: () => void; onShowAnnouncement?: () => void }) {
    const dialogRef = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const el = dialogRef.current;
        if (!el) return;
        if (open && !el.open) el.showModal();
        else if (!open && el.open) el.close();
    }, [open]);

    return (
        <dialog
            ref={dialogRef}
            className="site-dialog setup-help updates-dialog"
            aria-labelledby="past-updates-title"
            onClose={onClose}
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
        >
            <div className="setup-help-box">
                <header>
                    <div>
                        <span className="ui-kicker">更新日志 · 共 {UPDATES.length} 条</span>
                        <h2 id="past-updates-title">往期更新</h2>
                    </div>
                    <div className="updates-dialog-actions">
                        {onShowAnnouncement && (
                            <button
                                type="button"
                                className="ui-btn ui-btn-sm ui-btn-quiet"
                                onClick={() => {
                                    onClose();
                                    onShowAnnouncement();
                                }}
                            >
                                查看最新公告
                            </button>
                        )}
                        <button type="button" className="ui-btn ui-btn-sm" onClick={onClose}>关闭</button>
                    </div>
                </header>
                <div className="setup-help-body">
                    <ul className="updates-history-list">
                        {UPDATES.map((u, idx) => (
                            <li key={`${u.date}-${idx}`}>
                                <time>{u.date}</time>
                                <span>{u.text}</span>
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </dialog>
    );
}
