import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { create } from "zustand";
import type { GlobalChatEntry, GlobalChatList, GlobalChatPostReply } from "@aoi/backend/globalChatApi";
import { api, openAccountDialog, useAccount } from "./account.ts";
import { useRoute } from "./router.ts";
import { CHAT_TEXT_MAX, useOnline } from "../net.ts";
import { RoomChatPanel } from "../aoi/RoomChatAndNotes.tsx";

const POLL_MS = 4000;
const PAGE_LIMIT = 80;
const GUEST_SEEN_KEY = "aoi-global-chat-seen-guest";
const pad = (n: number) => String(n).padStart(2, "0");

function readGuestSeen(): number | null {
    try {
        const raw = localStorage.getItem(GUEST_SEEN_KEY);
        if (raw === null) return null;
        const n = Number(raw);
        return Number.isInteger(n) && n >= 0 ? n : null;
    } catch {
        return null;
    }
}

function saveGuestSeen(seq: number) {
    try {
        localStorage.setItem(GUEST_SEEN_KEY, String(seq));
    } catch { /* ignore */ }
}

/** 格式化未读角标文字（超过 99 显示 99+） */
function unreadLabel(n: number): string {
    return n > 99 ? "99+" : String(n);
}

function formatTime(iso: string): { text: string; full: string } | null {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    const sameYear = d.getFullYear() === now.getFullYear();
    return {
        text: sameDay ? hm : sameYear ? `${md} ${hm}` : `${d.getFullYear()}-${md} ${hm}`,
        full: `${d.getFullYear()}-${md} ${hm}:${pad(d.getSeconds())}`,
    };
}

interface GlobalChatStore {
    messages: GlobalChatEntry[];
    hasMore: boolean;
    loadingMore: boolean;
    initialized: boolean;
    seenSeq: number;
    /** 当前未读条数（登录用户由服务端按跨设备/离线已读游标精确统计，访客按本地游标统计） */
    unread: number;
    error: string | null;
}

export const useGlobalChat = create<GlobalChatStore>(() => ({
    messages: [],
    hasMore: false,
    loadingMore: false,
    initialized: false,
    seenSeq: readGuestSeen() ?? 0,
    unread: 0,
    error: null,
}));

/** 已经汇报给服务端的最新已读 seq，避免重复发 POST /api/chat/global/read */
let lastReportedReadSeq = 0;
let lastReportedAccountId: string | null = null;

function applyServerMeta(res: Pick<GlobalChatList, "lastReadSeq" | "unread">, loggedIn: boolean) {
    if (!loggedIn || res.unread === undefined) return;
    useGlobalChat.setState((prev) => ({
        seenSeq: Math.max(prev.seenSeq, res.lastReadSeq ?? 0),
        unread: res.unread!,
    }));
}

function mergeMessages(incoming: GlobalChatEntry[], isInit: boolean, serverMeta?: Pick<GlobalChatList, "lastReadSeq" | "unread">) {
    const loggedIn = useAccount.getState().account !== null;
    useGlobalChat.setState((prev) => {
        const bySeq = new Map<number, GlobalChatEntry>();
        for (const m of prev.messages) bySeq.set(m.seq, m);
        for (const m of incoming) bySeq.set(m.seq, m);
        const sorted = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
        const newest = sorted.at(-1)?.seq ?? 0;

        if (loggedIn && serverMeta?.unread !== undefined) {
            return {
                messages: sorted,
                initialized: prev.initialized || isInit,
                seenSeq: serverMeta.lastReadSeq ?? prev.seenSeq,
                unread: serverMeta.unread,
            };
        }

        // 未登录访客：沿用浏览器本地已读游标
        let nextSeen = prev.seenSeq;
        if (isInit && !prev.initialized) {
            const saved = readGuestSeen();
            nextSeen = saved ?? newest;
            if (saved === null && newest > 0) saveGuestSeen(newest);
        }
        const unread = sorted.filter((m) => m.seq > nextSeen).length;
        return {
            messages: sorted,
            initialized: prev.initialized || isInit,
            seenSeq: nextSeen,
            unread,
        };
    });
}

export function markGlobalChatSeen() {
    const st = useGlobalChat.getState();
    const newest = st.messages.at(-1)?.seq ?? 0;
    const account = useAccount.getState().account;
    if (newest > st.seenSeq || st.unread > 0) {
        useGlobalChat.setState({ seenSeq: Math.max(st.seenSeq, newest), unread: 0 });
    }
    if (newest <= 0) return;
    if (account === null) {
        saveGuestSeen(newest);
        return;
    }
    if (lastReportedAccountId !== account.id) {
        lastReportedAccountId = account.id;
        lastReportedReadSeq = 0;
    }
    if (newest > lastReportedReadSeq) {
        lastReportedReadSeq = newest;
        void api("POST", "/api/chat/global/read", { seq: newest }).catch(() => {
            if (lastReportedReadSeq === newest) lastReportedReadSeq = 0;
        });
    }
}

async function loadOlderGlobalChat(): Promise<number> {
    const { messages, loadingMore } = useGlobalChat.getState();
    const oldest = messages[0]?.seq;
    if (oldest === undefined || loadingMore) return 0;
    useGlobalChat.setState({ loadingMore: true, error: null });
    try {
        const res = await api<GlobalChatList>("GET", `/api/chat/global?before=${oldest}&limit=${PAGE_LIMIT}`);
        useGlobalChat.setState({ hasMore: res.hasMore });
        if (res.messages.length > 0) mergeMessages(res.messages, false);
        return res.messages.length;
    } catch {
        useGlobalChat.setState({ error: "加载历史消息失败，请稍后重试" });
        return 0;
    } finally {
        useGlobalChat.setState({ loadingMore: false });
    }
}

async function sendGlobalChatMessage(text: string): Promise<boolean> {
    try {
        useGlobalChat.setState({ error: null });
        const res = await api<GlobalChatPostReply>("POST", "/api/chat/global", { text });
        mergeMessages([res.message], false);
        markGlobalChatSeen();
        return true;
    } catch (err) {
        useGlobalChat.setState({ error: err instanceof Error ? err.message : "发送失败" });
        return false;
    }
}

/**
 * 全局聊天内容面板（供全站左下角浮窗与对局桌面左下角「聊天 / 全局聊天 / 笔记」页签共用）
 */
export function GlobalChatPanel() {
    const account = useAccount((s) => s.account);
    const messages = useGlobalChat((s) => s.messages);
    const hasMore = useGlobalChat((s) => s.hasMore);
    const loadingMore = useGlobalChat((s) => s.loadingMore);
    const error = useGlobalChat((s) => s.error);
    const [draft, setDraft] = useState("");
    const [sending, setSending] = useState(false);
    const listRef = useRef<HTMLOListElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    const latestSeq = messages.at(-1)?.seq ?? 0;

    useEffect(() => {
        markGlobalChatSeen();
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [latestSeq]);

    useEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }, [draft]);

    const onLoadOlder = async () => {
        const el = listRef.current;
        const prevHeight = el?.scrollHeight ?? 0;
        const added = await loadOlderGlobalChat();
        if (added > 0) {
            requestAnimationFrame(() => {
                if (el) el.scrollTop = el.scrollHeight - prevHeight;
            });
        }
    };

    const submit = async () => {
        const text = draft.trim();
        if (text === "" || sending) return;
        if (account === null) {
            openAccountDialog("login", "登录以后即可在全局聊天发言");
            return;
        }
        setSending(true);
        const ok = await sendGlobalChatMessage(text);
        setSending(false);
        if (ok) setDraft("");
    };

    const onSubmit = (e: FormEvent) => {
        e.preventDefault();
        void submit();
    };

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            void submit();
        }
    };

    return (
        <div className="room-chat global-chat-panel">
            {error && (
                <p className="global-chat-error" role="alert">
                    {error}
                    <button type="button" onClick={() => useGlobalChat.setState({ error: null })} aria-label="关闭提示">×</button>
                </p>
            )}
            {messages.length === 0 ? (
                <p className="muted room-chat-empty">全局聊天记录永久保留，发句消息和大家打个招呼吧。</p>
            ) : (
                <ol className="room-chat-list" ref={listRef}>
                    {hasMore && (
                        <li className="global-chat-more">
                            <button type="button" className="link-btn" disabled={loadingMore} onClick={() => void onLoadOlder()}>
                                {loadingMore ? "加载中…" : "加载更早的消息"}
                            </button>
                        </li>
                    )}
                    {messages.map((m) => {
                        const t = formatTime(m.at);
                        return (
                            <li key={m.seq}>
                                <div className="room-chat-head">
                                    <strong>{m.sender}</strong>
                                    {t && <time className="room-chat-time num" dateTime={m.at} title={t.full}>{t.text}</time>}
                                </div>
                                <p className="room-chat-text">{m.text}</p>
                            </li>
                        );
                    })}
                </ol>
            )}
            {account !== null ? (
                <form className="room-chat-form" onSubmit={onSubmit}>
                    <textarea
                        ref={inputRef}
                        rows={1}
                        className="room-chat-input"
                        value={draft}
                        maxLength={CHAT_TEXT_MAX}
                        placeholder="全局喊话，留言式聊天～"
                        aria-label="全局聊天消息"
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={onKeyDown}
                    />
                    <button type="submit" className="btn room-chat-send" disabled={sending || draft.trim() === ""}>
                        发送
                    </button>
                </form>
            ) : (
                <div className="global-chat-login">
                    <span className="muted">登录后即可发言</span>
                    <button
                        type="button"
                        className="ui-btn ui-btn-sm ui-btn-primary"
                        onClick={() => openAccountDialog("login", "登录以后即可在全局聊天发言")}
                    >
                        登录
                    </button>
                </div>
            )}
        </div>
    );
}

/**
 * 固定在全站屏幕左下角、可收起的聊天框：
 * - 始终负责全局聊天的增量轮询同步
 * - 在对局桌面（OnlinePlay）中自动隐藏悬浮框（已合并到桌面左下角聊天框的「全局聊天」页签中）
 * - 在等候室（等待开局阶段）中合并为「房间聊天 / 全局聊天」双页签
 */
export function GlobalChatDock() {
    const route = useRoute();
    const accountId = useAccount((s) => s.account?.id ?? null);
    const roomId = useOnline((s) => s.room?.roomId ?? null);
    const inWaitingRoom = useOnline((s) => s.room !== null && s.meta?.phase === "waiting");
    const inPlayingRoom = useOnline((s) => s.room !== null && s.meta !== null && s.meta.phase !== "waiting") && route.name === "room";
    const roomChatCount = useOnline((s) => s.chat.length);
    const globalUnread = useGlobalChat((s) => s.unread);

    // 默认贴边收起；进入房间或开局设置页时同样默认收起
    const [open, setOpen] = useState<boolean>(false);
    const [tab, setTab] = useState<"global" | "room">(() => (inWaitingRoom ? "room" : "global"));
    const [seenRoomCount, setSeenRoomCount] = useState(roomChatCount);
    const prevWaitingRef = useRef(inWaitingRoom);
    const prevRouteRef = useRef(route.name);
    const prevRoomIdRef = useRef(roomId);

    // 进/出等候室、进入房间或本地开局设置页时，自动切换默认页签并保持收起
    useEffect(() => {
        const enteredWaiting = inWaitingRoom && !prevWaitingRef.current;
        const leftWaiting = !inWaitingRoom && prevWaitingRef.current;
        const enteredRoomOrSetup =
            (route.name === "room" && (prevRouteRef.current !== "room" || roomId !== prevRoomIdRef.current))
            || (route.name === "local" && prevRouteRef.current !== "local");

        if (enteredWaiting) {
            setTab("room");
            setOpen(false);
        } else if (leftWaiting) {
            setTab("global");
        }
        if (enteredRoomOrSetup) {
            setOpen(false);
        }

        prevWaitingRef.current = inWaitingRoom;
        prevRouteRef.current = route.name;
        prevRoomIdRef.current = roomId;
    }, [inWaitingRoom, route.name, roomId]);

    // 账户登录/切换时重置已上报游标，并立刻向服务端拉取离线未读数
    useEffect(() => {
        lastReportedAccountId = accountId;
        lastReportedReadSeq = 0;
        let alive = true;
        const syncNow = async () => {
            try {
                const st = useGlobalChat.getState();
                const path = st.initialized
                    ? `/api/chat/global?after=${st.messages.at(-1)?.seq ?? 0}&limit=${PAGE_LIMIT}`
                    : `/api/chat/global?limit=${PAGE_LIMIT}`;
                const res = await api<GlobalChatList>("GET", path);
                if (!alive) return;
                if (!st.initialized) useGlobalChat.setState({ hasMore: res.hasMore });
                if (res.messages.length > 0 || !st.initialized) {
                    mergeMessages(res.messages, !st.initialized, res);
                } else {
                    applyServerMeta(res, accountId !== null);
                }
            } catch { /* ignore */ }
        };
        void syncNow();
        return () => { alive = false; };
    }, [accountId]);

    // 全局聊天后台增量轮询（全站唯一一份）
    useEffect(() => {
        let alive = true;
        const loadInitial = async () => {
            try {
                const res = await api<GlobalChatList>("GET", `/api/chat/global?limit=${PAGE_LIMIT}`);
                if (!alive) return;
                useGlobalChat.setState({ hasMore: res.hasMore });
                mergeMessages(res.messages, true, res);
            } catch { /* 网络暂不可用，等待下次轮询 */ }
        };

        const pollNew = async () => {
            if (document.hidden) return;
            const st = useGlobalChat.getState();
            if (!st.initialized) {
                await loadInitial();
                return;
            }
            const lastSeq = st.messages.at(-1)?.seq ?? 0;
            try {
                const res = await api<GlobalChatList>("GET", `/api/chat/global?after=${lastSeq}&limit=${PAGE_LIMIT}`);
                if (!alive) return;
                if (res.messages.length > 0) {
                    mergeMessages(res.messages, false, res);
                } else {
                    applyServerMeta(res, useAccount.getState().account !== null);
                }
            } catch { /* ignore */ }
        };

        const timer = setInterval(() => void pollNew(), POLL_MS);
        const onVis = () => { if (!document.hidden) void pollNew(); };
        document.addEventListener("visibilitychange", onVis);
        return () => {
            alive = false;
            clearInterval(timer);
            document.removeEventListener("visibilitychange", onVis);
        };
    }, []);

    const activeTab: "global" | "room" = inWaitingRoom ? tab : "global";

    useEffect(() => {
        if (open && activeTab === "room") setSeenRoomCount(roomChatCount);
    }, [open, activeTab, roomChatCount]);

    // 对局页面中全局聊天已并入桌面左下角「聊天」面板，不重复渲染悬浮框
    if (inPlayingRoom) return null;

    const unreadGlobal = open && activeTab === "global" ? 0 : globalUnread;
    const unreadRoom = open && activeTab === "room"
        ? 0
        : Math.max(0, roomChatCount - seenRoomCount);
    const totalUnread = unreadGlobal + (inWaitingRoom ? unreadRoom : 0);

    const toggleOpen = () => {
        setOpen((prev) => {
            const next = !prev;
            if (next && inWaitingRoom && unreadRoom === 0 && unreadGlobal > 0) {
                setTab("global");
            }
            return next;
        });
    };

    const openTab = (target: "room" | "global") => {
        setTab(target);
        setOpen(true);
    };

    const globalCollapsedTitle = unreadGlobal > 0 ? `全局聊天（有 ${unreadGlobal} 条新消息）` : "展开全局聊天";
    const roomCollapsedTitle = unreadRoom > 0 ? `房间聊天（有 ${unreadRoom} 条新消息）` : "展开房间聊天";

    return (
        <aside
            className={open
                ? "ui-panel global-chat-dock is-open"
                : `ui-panel global-chat-dock is-collapsed${totalUnread > 0 ? " has-unread" : ""}`}
            aria-label={inWaitingRoom ? "房间与全局聊天" : "全局聊天"}
        >
            {open ? (
                <>
                    <div className="global-chat-head">
                        {inWaitingRoom ? (
                            <div className="global-chat-tabs" role="tablist" aria-label="聊天频道">
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === "room"}
                                    className={activeTab === "room" ? "global-chat-tab is-on" : "global-chat-tab"}
                                    onClick={() => setTab("room")}
                                >
                                    房间聊天
                                    {unreadRoom > 0 ? <em className="is-unread">{unreadLabel(unreadRoom)}</em> : roomChatCount > 0 ? <em>{roomChatCount}</em> : null}
                                </button>
                                <button
                                    type="button"
                                    role="tab"
                                    aria-selected={activeTab === "global"}
                                    className={activeTab === "global" ? "global-chat-tab is-on" : "global-chat-tab"}
                                    onClick={() => setTab("global")}
                                >
                                    全局聊天
                                    {unreadGlobal > 0 && <em className="is-unread">{unreadLabel(unreadGlobal)}</em>}
                                </button>
                            </div>
                        ) : (
                            <button type="button" className="global-chat-title-btn" aria-expanded={open} onClick={toggleOpen}>
                                <span className="global-chat-title">
                                    全局聊天
                                    {totalUnread > 0 && <em className="is-unread">{unreadLabel(totalUnread)}</em>}
                                </span>
                            </button>
                        )}
                        <button
                            type="button"
                            className="global-chat-toggle"
                            aria-expanded={open}
                            onClick={toggleOpen}
                        >
                            收起 ▾
                        </button>
                    </div>

                    <div className="global-chat-body">
                        {activeTab === "room" ? <RoomChatPanel /> : <GlobalChatPanel />}
                    </div>
                </>
            ) : inWaitingRoom ? (
                <div className="global-chat-edge-split">
                    <button
                        type="button"
                        className="global-chat-edge-btn"
                        aria-expanded={false}
                        aria-label={roomCollapsedTitle}
                        title={roomCollapsedTitle}
                        onClick={() => openTab("room")}
                    >
                        {unreadRoom > 0 && <i className="global-chat-dot" aria-hidden />}
                        <span className="global-chat-edge-label">房间</span>
                    </button>
                    <button
                        type="button"
                        className="global-chat-edge-btn"
                        aria-expanded={false}
                        aria-label={globalCollapsedTitle}
                        title={globalCollapsedTitle}
                        onClick={() => openTab("global")}
                    >
                        {unreadGlobal > 0 && <i className="global-chat-dot" aria-hidden />}
                        <span className="global-chat-edge-label">全局</span>
                    </button>
                </div>
            ) : (
                <button
                    type="button"
                    className="global-chat-edge-btn"
                    aria-expanded={false}
                    aria-label={globalCollapsedTitle}
                    title={globalCollapsedTitle}
                    onClick={() => openTab("global")}
                >
                    {unreadGlobal > 0 && <i className="global-chat-dot" aria-hidden />}
                    <span className="global-chat-edge-label">全局聊天</span>
                </button>
            )}
        </aside>
    );
}
