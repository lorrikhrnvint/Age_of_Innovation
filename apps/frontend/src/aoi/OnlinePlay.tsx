import "./aoi.css";
import { useEffect, useRef, useState } from "react";
import { getLegalMoves, isSetupPlacement, pickRandomMove, validateUndo, type Seat } from "@aoi/engine/aoi";
import { navigate } from "../app/router.ts";
import { toggleTurnSound, useTurnAlertSound, useTurnSound } from "../app/turnSound.ts";
import { clearError, isSpectating, leaveRoom, sendMove, sendMoves, setSpectate, undoMove, useOnline } from "../net.ts";
import { actingSeat } from "./options.ts";
import { AutoLeechMenu } from "./AutoLeechMenu.tsx";
import { RoomChatPanel, RoomNotePanel } from "./RoomChatAndNotes.tsx";
import { Table, type ExtraSideTab } from "./Table.tsx";

/**
 * 联机：开局以后的整张桌面（开局前的等人房间在 pages/RoomPage.tsx）。和本地试玩是同一个 Table，只是指令发给服务器，我只能操作自己的座位
 *    （有电脑时还有一个例外：电脑的初始工坊由房主来放，那时房主替电脑的座位操作）。
 * 旁观的人（M8-4）看到的是同一张桌面，只读：不传 send，没有操作按钮；点左边的玩家卡片换着看各人的玩家板
 */
export function OnlinePlay() {
    const room = useOnline((s) => s.room)!;
    const meta = useOnline((s) => s.meta);
    const state = useOnline((s) => s.state);
    const steps = useOnline((s) => s.steps);
    const chatCount = useOnline((s) => s.chat.length);
    const hasNote = useOnline((s) => s.note.trim().length > 0);
    const error = useOnline((s) => s.error);
    const reconnecting = useOnline((s) => s.reconnecting);
    const turnSound = useTurnSound((s) => s.on);
    const [autoPlay, setAutoPlay] = useState(false);

    const seats = meta ? Object.values(meta.players) : [];
    const me = meta?.players[room.sessionId]?.seat ?? null;
    // 轮到电脑的开局摆放（初始工坊等）时，由房主替电脑放；房主不在线时谁都能替它放（服务器也是这么认的）
    const botSeats = seats.filter((p) => p.bot).map((p) => p.seat);
    const isHost = meta?.hostSessionId === room.sessionId;
    const hostOnline = meta?.players[meta.hostSessionId]?.connected === true;
    const botPlacing = state !== null && isSetupPlacement(state) && botSeats.includes(state.pending[0].seat) ? state.pending[0].seat : null;
    const placingForBot = botPlacing !== null && (isHost || !hostOnline);
    const actAs = placingForBot ? botPlacing : me;
    const myTurn = state !== null && actAs !== null && state.phase !== "ended" && actingSeat(state) === actAs;
    // 旁观（M8-4）：几个人在看、都是谁；我自己是不是在旁观
    const watching = isSpectating(room, meta);
    // 旁观的人的昵称：自己排第一个、标"（你）"
    const spectators = Object.entries(meta?.spectators ?? {})
        .sort(([a], [b]) => (a === room.sessionId ? -1 : b === room.sessionId ? 1 : 0))
        .map(([id, s]) => (id === room.sessionId ? `${s.nickname}（你）` : s.nickname));
    const watchers = spectators.length > 0 && <Watchers names={spectators} />;

    useTurnTitle(myTurn);
    useTurnAlertSound(myTurn && !autoPlay, turnSound);
    useAutoPlay(autoPlay && myTurn, actAs);

    // 开局前的等人房间在 pages/RoomPage.tsx；这里只管开局以后
    if (meta === null || state === null || (me === null && !watching)) return <Loading text={meta === null ? "正在进入房间…" : "正在同步局面…"} />;

    const name = (seat: Seat) => seats.find((p) => p.seat === seat)?.nickname ?? `座位 ${seat + 1}`;
    const offline = seats.filter((p) => !p.connected).map((p) => p.seat);
    const sideBottomTabs: ExtraSideTab[] = [
        { key: "chat", label: "聊天", count: chatCount, fill: true, content: <RoomChatPanel state={state} /> },
        { key: "note", label: "笔记", mobileLabel: "笔记（仅自己可见）", dot: hasNote, fill: true, content: <RoomNotePanel /> },
    ];

    // 旁观：只读的桌面（不传 send）。一开始看房主的玩家板，点玩家卡片换着看
    if (me === null) {
        const view: Seat = meta.players[meta.hostSessionId]?.seat ?? seats.find((p) => !p.bot)?.seat ?? 0;
        return (
            <Table
                state={state}
                name={name}
                me={view}
                meLabel="视角"
                log={steps}
                sideBottomTabs={sideBottomTabs}
                notice={error}
                onCloseNotice={clearError}
                offline={offline}
                lobbyLink={false}
                tools={
                    <>
                        {reconnecting && <span className="online-status" role="status">连接断了，正在重连…</span>}
                        <span className="online-status online-auto" role="status" title="只能看，不能操作">旁观中</span>
                        {watchers}
                        <span className="online-code" title="房间码">房间 {room.roomId}</span>
                    </>
                }
                more={<button type="button" className="btn btn-quiet" onClick={() => { leaveRoom(); navigate({ name: "home" }); }}>不看了</button>}
            />
        );
    }

    // 能不能撤销：只能撤自己这一回合里走的（引擎的 validateUndo）。自动走的时候不撤，免得和电脑抢
    const canUndo = !autoPlay && !reconnecting && validateUndo(state, me, steps.at(-1)) === null;

    return (
        <Table
            state={state}
            name={name}
            me={me}
            actAs={actAs ?? me}
            meLabel="你"
            send={sendMove}
            sendSeq={(moves) => void sendMoves(moves)}
            log={steps}
            sideBottomTabs={sideBottomTabs}
            notice={error}
            onCloseNotice={clearError}
            offline={offline}
            lobbyLink={false}
            tools={
                <>
                    {reconnecting && <span className="online-status" role="status">连接断了，正在重连…</span>}
                    {placingForBot && <span className="online-status online-auto" role="status">替{name(botPlacing)}放</span>}
                    {botPlacing !== null && !placingForBot && <span className="online-status" role="status">等房主替{name(botPlacing)}放</span>}
                    {watchers}
                    <span className="online-code" title="房间码">房间 {room.roomId}</span>
                    {state.phase !== "ended" && (
                        <button
                            type="button" className="btn btn-icon" disabled={!canUndo} onClick={() => void undoMove()}
                            title={canUndo ? "撤销你这一回合里走的最后一步（pass 了还没结束回合也能撤）" : "只能撤销自己这一回合里走的；结束回合以后就不能撤了"}
                        >
                            ↶ 撤销
                        </button>
                    )}
                    {autoPlay && <span className="online-status online-auto" role="status">电脑替你走中</span>}
                </>
            }
            more={
                <>
                    {/* 自动吸能：设在账户上，服务器替你回应（AutoLeechMenu.tsx） */}
                    {state.phase !== "ended" && <AutoLeechMenu />}
                    {state.phase !== "ended" && (
                        <button
                            type="button" className={turnSound ? "btn btn-quiet autoleech-on" : "btn btn-quiet"} aria-pressed={turnSound}
                            title={turnSound ? "轮到你操作或做决定时会响提示音。点一下关掉" : "开启后，轮到你操作或做决定时浏览器会发出提示音"}
                            onClick={toggleTurnSound}
                        >
                            {turnSound ? "提示音：开" : "提示音：关"}
                        </button>
                    )}
                    {state.phase !== "ended" && (
                        <button
                            type="button" className={autoPlay ? "btn btn-quiet autoplay-running" : "btn btn-quiet"} aria-pressed={autoPlay}
                            title="测试用：轮到你的时候，电脑替你随机走一步" onClick={() => setAutoPlay(!autoPlay)}
                        >
                            {autoPlay ? "停止自动走" : "自动替我走"}
                        </button>
                    )}
                    {/* 房主开局以后还能开、关旁观（开局设置里选的那个）。关掉时正在看的人会被请出去 */}
                    {isHost && (
                        <button
                            type="button" className="btn btn-quiet" aria-pressed={meta.allowSpectate}
                            title={meta.allowSpectate ? "现在登录了的人都能进来看。点一下关掉：正在看的人会被请出去，以后只有座位上的人和管理员能看" : "现在只有座位上的人和管理员能看。点一下打开：登录了的人都能进来看"}
                            onClick={() => void setSpectate(!meta.allowSpectate)}
                        >
                            {meta.allowSpectate ? "旁观：开" : "旁观：关"}
                        </button>
                    )}
                    <button type="button" className="btn btn-quiet" onClick={() => { leaveRoom(); navigate({ name: "home" }); }}>离开房间</button>
                </>
            }
        />
    );
}

/** 顶栏上旁观的人：直接写出前两个昵称，多的写"等 N 人"；点一下展开全部名单（手机上看不到鼠标停留的提示） */
function Watchers({ names }: { names: string[] }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener("pointerdown", close);
        document.addEventListener("keydown", close);
        return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
    }, [open]);
    const shown = names.slice(0, 2).join("、");
    const label = names.length > 2 ? `${shown} 等 ${names.length} 人` : shown;
    return (
        <span className="online-watchers" ref={box}>
            <button type="button" className="online-code online-watchers-btn" aria-expanded={open} title={`旁观：${names.join("、")}`} onClick={() => setOpen(!open)}>
                旁观：{label}
            </button>
            {open && (
                <span className="online-watchers-list" role="dialog" aria-label="旁观的人">
                    <b>{names.length} 人在看</b>
                    {names.map((n, i) => <span key={i}>{n}</span>)}
                </span>
            )}
        </span>
    );
}

/** 轮到我的时候，浏览器标签页的标题变成"【轮到你】"，切到别的窗口也能看到 */
function useTurnTitle(myTurn: boolean) {
    useEffect(() => {
        document.title = myTurn ? "【轮到你】大创造时代" : "大创造时代";
    }, [myTurn]);
}

/**
 * 测试用的"自动替我走"：轮到我时，从 getLegalMoves 里随机挑一条发给服务器。
 * 每个标签页都打开，几个标签页就会自己把一局打完
 */
function useAutoPlay(on: boolean, me: Seat | null) {
    const state = useOnline((s) => s.state);
    // 每个版本只发一次，免得服务器还没回、局面还没变的时候又发一遍
    const sentVersion = useRef(-1);
    useEffect(() => {
        if (!on || state === null || me === null || sentVersion.current === state.version) return;
        const timer = setTimeout(() => {
            sentVersion.current = state.version;
            const moves = getLegalMoves(state, me);
            if (moves.length > 0) void sendMove(pickRandomMove(state, moves));
        }, 300);
        return () => clearTimeout(timer);
    }, [on, state, me]);
}

/** 进房间、同步局面的时候：桌面的位置先放一句话 */
export function Loading({ text }: { text: string }) {
    return (
        <div className="aoi-root loading-root">
            <p className="loading" role="status"><i aria-hidden />{text}</p>
        </div>
    );
}
