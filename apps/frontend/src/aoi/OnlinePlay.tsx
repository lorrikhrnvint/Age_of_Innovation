import "./aoi.css";
import { useEffect, useRef, useState } from "react";
import { validateUndo, type Seat } from "@aoi/engine/aoi";
import { navigate } from "../app/router.ts";
import { playTurnSound, toggleTurnSound, useTurnAlertSound, useTurnSound } from "../app/turnSound.ts";
import { cancelAiTakeover, clearError, closeGameRoom, isSpectating, leaveRoom, sendAutoMove, sendMove, sendMoves, setSpectate, takeoverTimedOutPlayer, undoMove, useOnline, type BotKind } from "../net.ts";
import { actingSeat } from "./options.ts";
import { AutoLeechMenu } from "./AutoLeechMenu.tsx";
import { RoomChatPanel, RoomNotePanel } from "./RoomChatAndNotes.tsx";
import { GlobalChatPanel, useGlobalChat } from "../app/GlobalChatDock.tsx";
import type { PlayerCardTimeout } from "./PlayerList.tsx";
import { Table, type ExtraSideTab } from "./Table.tsx";

/**
 * 联机：开局以后的整张桌面（开局前的等人房间在 pages/RoomPage.tsx）。和本地试玩是同一个 Table，只是指令发给服务器，我只能操作自己的座位
 *    （所有电脑的开局初始工坊均由服务器通过 PlacementNet 自主落位，无需房主代摆）。
 * 旁观的人（M8-4）看到的是同一张桌面，只读：不传 send，没有操作按钮；点左边的玩家卡片换着看各人的玩家板
 */
/** "自动替我走"可选的 AI 玩家 */
const AUTO_AI_OPTIONS: { id: BotKind; name: string; short: string }[] = [
    { id: "plus", name: "AI+", short: "AI+" },
    { id: "nnBase", name: "NN-Base", short: "NN-Base" },
];

export function OnlinePlay() {
    const room = useOnline((s) => s.room)!;
    const meta = useOnline((s) => s.meta);
    const state = useOnline((s) => s.state);
    const steps = useOnline((s) => s.steps);
    const chatCount = useOnline((s) => s.chat.length);
    const globalChatUnread = useGlobalChat((s) => s.unread);
    const hasNote = useOnline((s) => s.note.trim().length > 0);
    const error = useOnline((s) => s.error);
    const reconnecting = useOnline((s) => s.reconnecting);
    const clockOffset = useOnline((s) => s.clockOffset);
    const turnSound = useTurnSound((s) => s.on);
    const [autoKind, setAutoKind] = useState<BotKind | null>(null);
    const [closingBusy, setClosingBusy] = useState(false);
    const leaveDialog = useRef<HTMLDialogElement>(null);
    const autoPlay = autoKind !== null;

    const seats = meta ? Object.values(meta.players) : [];
    const me = meta?.players[room.sessionId]?.seat ?? null;
    const isHost = meta?.hostSessionId === room.sessionId;
    const humanCount = seats.filter((p) => !p.bot).length;
    const canCloseRoom = state !== null && state.phase !== "ended" && (isHost || humanCount <= 1);
    const actAs = me;
    const myTurn = state !== null && actAs !== null && state.phase !== "ended" && actingSeat(state) === actAs;
    const timedOutSeat: Seat | null = meta !== null && state !== null && state.phase !== "ended" && meta.timeoutReminder && meta.turnTimedOut && meta.timedOutSeat >= 0
        ? meta.timedOutSeat
        : null;
    const myTimedOut = me !== null && timedOutSeat === me;
    const hostOtherTimedOut = isHost && timedOutSeat !== null && timedOutSeat !== me;
    // 旁观（M8-4）：几个人在看、都是谁；我自己是不是在旁观
    const watching = isSpectating(room, meta);
    // 旁观的人的昵称：自己排第一个、标"（你）"
    const spectators = Object.entries(meta?.spectators ?? {})
        .sort(([a], [b]) => (a === room.sessionId ? -1 : b === room.sessionId ? 1 : 0))
        .map(([id, s]) => (id === room.sessionId ? `${s.nickname}（你）` : s.nickname));
    const watchers = spectators.length > 0 && <Watchers names={spectators} />;

    useTurnTitle(myTurn, myTimedOut, hostOtherTimedOut);
    useTurnAlertSound(myTurn && !autoPlay, turnSound);
    useTimeoutAlertSound(myTimedOut);
    useAutoPlay(myTurn ? autoKind : null, actAs, () => setAutoKind(null));

    // 开局前的等人房间在 pages/RoomPage.tsx；这里只管开局以后
    if (meta === null || state === null || (me === null && !watching)) return <Loading text={meta === null ? "正在进入房间…" : "正在同步局面…"} />;

    const name = (seat: Seat) => seats.find((p) => p.seat === seat)?.nickname ?? `座位 ${seat + 1}`;
    const offline = seats.filter((p) => !p.connected).map((p) => p.seat);
    const takeovers: PlayerCardTimeout["takeovers"] = {};
    for (const p of seats) {
        if (!p.bot && p.aiTakeover) {
            takeovers[p.seat] = {
                kind: p.aiTakeover as BotKind,
                mode: p.aiTakeoverMode === "continuous" ? "continuous" : "turn",
            };
        }
    }
    const baseTimeout: PlayerCardTimeout = {
        enabled: meta.timeoutReminder !== false,
        minutes: meta.timeoutMinutes || 3,
        turnStartedAt: meta.turnStartedAt > 0 ? meta.turnStartedAt - clockOffset : 0,
        timedOutSeat,
        takeovers,
        isHost: false,
    };
    const sideBottomTabs: ExtraSideTab[] = [
        { key: "chat", label: "房间", mobileLabel: "房间聊天", count: chatCount, fill: true, content: <RoomChatPanel state={state} /> },
        { key: "global", label: "全局", mobileLabel: "全局聊天", unread: globalChatUnread, fill: true, content: <GlobalChatPanel /> },
        { key: "note", label: "笔记", mobileLabel: "私密笔记", dot: hasNote, fill: true, content: <RoomNotePanel /> },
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
                timeout={baseTimeout}
                lobbyLink={false}
                tools={
                    <>
                        {reconnecting && <span className="online-status" role="status">连接断了，正在重连…</span>}
                        {timedOutSeat !== null && <span className="online-status online-timeout" role="status">{name(timedOutSeat)} 已超时</span>}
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
    const myTakeover = takeovers[me];
    const playerTimeout: PlayerCardTimeout = {
        ...baseTimeout,
        isHost,
        onTakeover: isHost ? (seat, kind, mode) => void takeoverTimedOutPlayer(seat, kind, mode) : undefined,
        onCancelTakeover: (seat) => void cancelAiTakeover(seat),
    };

    const onLeaveClick = () => {
        if (state.phase === "ended") {
            leaveRoom();
            navigate({ name: "home" });
            return;
        }
        leaveDialog.current?.showModal();
    };
    const confirmComeBackLater = () => {
        leaveDialog.current?.close();
        leaveRoom();
        navigate({ name: "home" });
    };
    const confirmCloseGame = async () => {
        setClosingBusy(true);
        const ok = await closeGameRoom();
        setClosingBusy(false);
        leaveDialog.current?.close();
        if (ok) navigate({ name: "home" });
    };

    return (
        <>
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
                timeout={playerTimeout}
                lobbyLink={false}
                tools={
                    <>
                        {reconnecting && <span className="online-status" role="status">连接断了，正在重连…</span>}
                        {timedOutSeat !== null && (
                            <span
                                className="online-status online-timeout"
                                role="status"
                                title={timedOutSeat === me
                                    ? `已超过本局设定的 ${baseTimeout.minutes} 分钟超时提醒时间，请尽快行动`
                                    : isHost
                                        ? `${name(timedOutSeat)} 已超过 ${baseTimeout.minutes} 分钟未行动，可在左侧玩家卡片上让 AI 接替行动`
                                        : `${name(timedOutSeat)} 已超过 ${baseTimeout.minutes} 分钟未行动`}
                            >
                                {timedOutSeat === me ? "你已超时，请尽快行动" : isHost ? `${name(timedOutSeat)} 已超时 · 可在卡片 AI 接替` : `${name(timedOutSeat)} 已超时`}
                            </span>
                        )}
                        {myTakeover !== undefined && state.phase !== "ended" && (
                            <span className="online-status online-auto" role="status">
                                AI 正在接替你行动
                                <button type="button" className="online-resume-btn" onClick={() => void cancelAiTakeover(me)}>恢复手动</button>
                            </span>
                        )}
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
                        {autoKind !== null && (
                            <span className="online-status online-auto" role="status">
                                {AUTO_AI_OPTIONS.find((o) => o.id === autoKind)?.short ?? "电脑"} 替你走中
                            </span>
                        )}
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
                            <OnlineAutoPlayMenu
                                active={autoKind}
                                onSelect={setAutoKind}
                            />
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
                        <button type="button" className="btn btn-quiet" onClick={onLeaveClick}>离开房间</button>
                    </>
                }
            />
            <dialog
                ref={leaveDialog}
                className="site-dialog leave-dialog"
                aria-labelledby="game-leave-dialog-title"
                onClick={(e) => { if (e.target === e.currentTarget && !closingBusy) e.currentTarget.close(); }}
            >
                <h2 id="game-leave-dialog-title">离开房间</h2>
                <p className="muted leave-dialog-desc">
                    {canCloseRoom
                        ? "选择「稍后回来」会保留当前对局进度与座位，随时可在「我的对局」继续；选择「关闭房间」将把本局标为主动弃局并关闭房间（仍可查看回放）。"
                        : "选择「稍后回来」会保留当前对局进度与座位，随时可在「我的对局」继续。多人对局仅房主可以关闭房间。"}
                </p>
                <div className="leave-dialog-actions">
                    <button type="button" className="ui-btn ui-btn-primary" disabled={closingBusy} onClick={confirmComeBackLater}>
                        稍后回来
                    </button>
                    <button
                        type="button"
                        className="ui-btn leave-dialog-danger"
                        disabled={closingBusy || !canCloseRoom}
                        title={canCloseRoom ? "将本局标为主动弃局并关闭房间" : "多人对局仅房主可以关闭房间"}
                        onClick={() => void confirmCloseGame()}
                    >
                        关闭房间
                    </button>
                    <button type="button" className="ui-btn ui-btn-quiet" disabled={closingBusy} onClick={() => leaveDialog.current?.close()}>
                        取消
                    </button>
                </div>
            </dialog>
        </>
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

/** 轮到我或超时的时候，更新浏览器标签页标题，切到别的窗口也能看到 */
function useTurnTitle(myTurn: boolean, myTimedOut: boolean, hostOtherTimedOut: boolean) {
    useEffect(() => {
        document.title = myTimedOut
            ? "【已超时】大创造时代"
            : myTurn
                ? "【轮到你】大创造时代"
                : hostOtherTimedOut
                    ? "【玩家超时】大创造时代"
                    : "大创造时代";
        return () => { document.title = "大创造时代"; };
    }, [myTurn, myTimedOut, hostOtherTimedOut]);
}

/** 自己刚触发超时提醒时响一声提示音 */
function useTimeoutAlertSound(myTimedOut: boolean) {
    const prev = useRef(false);
    useEffect(() => {
        if (myTimedOut && !prev.current) playTurnSound();
        prev.current = myTimedOut;
    }, [myTimedOut]);
}

/** 联机顶栏"自动替我走"菜单：可选择由哪一位 AI 玩家（AI+ / NN-Base）替自己走，运行中支持一键停下或随时切换 AI */
function OnlineAutoPlayMenu({ active, onSelect }: { active: BotKind | null; onSelect: (kind: BotKind | null) => void }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: Event) => {
            if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
        };
        document.addEventListener("pointerdown", close);
        document.addEventListener("keydown", close);
        return () => {
            document.removeEventListener("pointerdown", close);
            document.removeEventListener("keydown", close);
        };
    }, [open]);

    const currentShort = active === null ? null : (AUTO_AI_OPTIONS.find((o) => o.id === active)?.short ?? "AI");

    return (
        <span className={active !== null ? "autoplay autoplay-on" : "autoplay"} ref={box}>
            {active !== null ? (
                <>
                    <button
                        type="button" className="btn btn-quiet autoplay-running"
                        title={`正在由 ${currentShort} 替你自动操作，点一下立即停止`}
                        onClick={() => { setOpen(false); onSelect(null); }}
                    >
                        停止自动走（{currentShort}）
                    </button>
                    <button
                        type="button" className="btn btn-quiet" aria-expanded={open}
                        title="切换替你走的 AI 玩家"
                        onClick={() => setOpen(!open)}
                    >
                        换 AI ▾
                    </button>
                </>
            ) : (
                <button
                    type="button" className="btn btn-quiet" aria-expanded={open}
                    title="轮到你时，选择由哪个 AI 玩家自动替你走"
                    onClick={() => setOpen(!open)}
                >
                    自动替我走 ▾
                </button>
            )}
            {open && (
                <span className="popover autoplay-panel online-autoplay-panel" role="dialog" aria-label="选择替你走的 AI 玩家">
                    <b className="popover-title">选择替你走的 AI 玩家</b>
                    <span className="online-autoplay-list" role="menu">
                        {AUTO_AI_OPTIONS.map((opt) => {
                            const isCurrent = active === opt.id;
                            return (
                                <button
                                    key={opt.id} type="button" role="menuitemradio" aria-checked={isCurrent}
                                    className={isCurrent ? "online-autoplay-opt on" : "online-autoplay-opt"}
                                    onClick={() => { setOpen(false); onSelect(opt.id); }}
                                >
                                    <span className="online-autoplay-opt-head">
                                        <b>{opt.name}</b>
                                        {isCurrent && <em>当前</em>}
                                    </span>
                                </button>
                            );
                        })}
                    </span>
                    {active !== null && (
                        <button type="button" className="btn btn-quiet online-autoplay-stop" onClick={() => { setOpen(false); onSelect(null); }}>
                            停止自动走
                        </button>
                    )}
                </span>
            )}
        </span>
    );
}

/**
 * "自动替我走"：轮到我（或需要我替电脑摆初始建筑）时，请求服务器按所选 AI（随机 / AI / AI+ / NN / NN-Base）走一步。
 */
function useAutoPlay(kind: BotKind | null, me: Seat | null, onStop: () => void) {
    const state = useOnline((s) => s.state);
    const reconnecting = useOnline((s) => s.reconnecting);
    const stopRef = useRef(onStop);
    stopRef.current = onStop;
    // 每个 (局面版本 + AI 类型 + 座位) 只发一次；停止或断线重连时清空，确保撤销后再开也能继续走
    const sentKey = useRef("");
    useEffect(() => {
        if (kind === null || reconnecting) {
            sentKey.current = "";
            return;
        }
        if (state === null || me === null) return;
        const key = `${state.version}:${kind}:${me}`;
        if (sentKey.current === key) return;
        const version = state.version;
        const timer = setTimeout(() => {
            if (sentKey.current === key) return;
            sentKey.current = key;
            void sendAutoMove(kind, version).then((ok) => {
                if (!ok) {
                    const now = useOnline.getState();
                    // 若局面未变且并非断线重连（说明服务器明确拒绝），自动停下免得循环重试
                    if (!now.reconnecting && now.state?.version === version) stopRef.current();
                }
            });
        }, 300);
        return () => clearTimeout(timer);
    }, [kind, reconnecting, state, me]);
}

/** 进房间、同步局面的时候：桌面的位置先放一句话 */
export function Loading({ text }: { text: string }) {
    return (
        <div className="aoi-root loading-root">
            <p className="loading" role="status"><i aria-hidden />{text}</p>
        </div>
    );
}
