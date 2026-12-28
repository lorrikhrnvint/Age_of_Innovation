import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { GameState } from "@aoi/engine/aoi";
import { CHAT_TEXT_MAX, NOTE_TEXT_MAX, sendChat, setRoomNote, useOnline, type ChatEntry } from "../net.ts";
import { TERRAIN_COLOR } from "./colors.ts";

const pad = (n: number) => String(n).padStart(2, "0");

function formatChatTime(iso: string): { text: string; full: string } | null {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const now = new Date();
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return { text: sameDay ? hm : `${md} ${hm}`, full: `${d.getFullYear()}-${md} ${hm}:${pad(d.getSeconds())}` };
}

function seatColor(state: GameState | null | undefined, entry: ChatEntry): string {
    if (!state || entry.seat === null) return "var(--line-strong)";
    const player = state.players[entry.seat];
    return player ? TERRAIN_COLOR[player.homeTerrain] : "var(--line-strong)";
}

/** 房间聊天面板：所有人（座位上的玩家、旁观者）可见 */
export function RoomChatPanel({ state }: { state?: GameState | null }) {
    const chat = useOnline((s) => s.chat);
    const reconnecting = useOnline((s) => s.reconnecting);
    const [draft, setDraft] = useState("");
    const [sending, setSending] = useState(false);
    const listRef = useRef<HTMLOListElement>(null);
    const inputRef = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [chat.length]);

    useEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        el.style.height = "auto";
        el.style.height = `${el.scrollHeight}px`;
    }, [draft]);

    const submit = async () => {
        const text = draft.trim();
        if (text === "" || sending || reconnecting) return;
        setSending(true);
        const ok = await sendChat(text);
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
        <div className="room-chat">
            {chat.length === 0 ? (
                <p className="muted room-chat-empty">还没有人发言，发句消息打个招呼吧。</p>
            ) : (
                <ol className="room-chat-list" ref={listRef}>
                    {chat.map((c) => {
                        const t = formatChatTime(c.at);
                        return (
                            <li key={c.seq} style={{ ["--seat-color" as string]: seatColor(state, c) }}>
                                <div className="room-chat-head">
                                    <strong>{c.sender}</strong>
                                    {c.spectator && <em className="room-chat-tag">旁观</em>}
                                    {t && <time className="room-chat-time num" dateTime={c.at} title={t.full}>{t.text}</time>}
                                </div>
                                <p className="room-chat-text">{c.text}</p>
                            </li>
                        );
                    })}
                </ol>
            )}
            <form className="room-chat-form" onSubmit={onSubmit}>
                <textarea
                    ref={inputRef}
                    rows={1}
                    className="room-chat-input"
                    value={draft}
                    maxLength={CHAT_TEXT_MAX}
                    disabled={reconnecting}
                    placeholder={reconnecting ? "重连中…" : "发消息给房间所有人…"}
                    aria-label="聊天消息"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={onKeyDown}
                />
                <button type="submit" className="btn room-chat-send" disabled={sending || reconnecting || draft.trim() === ""}>
                    发送
                </button>
            </form>
        </div>
    );
}

/** 房间个人私密笔记面板：仅当前登录账户自己可见，自动保存 */
export function RoomNotePanel() {
    const note = useOnline((s) => s.note);
    const saving = useOnline((s) => s.noteSaving);

    return (
        <div className="room-note">
            <div className="room-note-head">
                <span className="room-note-privacy">仅自己可见 · 不会发给其他人</span>
                <span className="room-note-status" role="status">{saving ? "保存中…" : "自动保存"}</span>
            </div>
            <textarea
                className="room-note-area"
                value={note}
                maxLength={NOTE_TEXT_MAX}
                placeholder="记下这局的规划路线、想抢的创新/能力板块、对手关键动向……（仅你自己可见，刷新或换设备登录同一账户也能看到）"
                aria-label="仅自己可见的笔记"
                onChange={(e) => setRoomNote(e.target.value)}
            />
            {note.length > 0 && (
                <div className="room-note-foot num">{note.length} / {NOTE_TEXT_MAX}</div>
            )}
        </div>
    );
}
