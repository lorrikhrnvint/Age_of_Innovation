import "./games.css";
import { useEffect, useRef, useState } from "react";
import type { HotGameLogEntry } from "@aoi/backend/rooms/store";
import { Shell } from "../../app/Shell.tsx";
import { openAccountDialog, useAccount } from "../../app/account.ts";
import { href } from "../../app/router.ts";
import { TERRAIN_COLOR } from "../../aoi/colors.ts";
import { TERRAIN_NAME, factionName, learnFactionName } from "../../aoi/labels.ts";
import { continueGame, createHotRoom } from "../../net.ts";
import {
    fetchHotGameLogs, fetchHotGames, startHotGame, uncurateHotGame,
    type HotGameItem, type RematchBotKind,
} from "./api.ts";
import { activeRuleSwitches, modeName, ruleSwitchSummary, shortTime } from "./data.ts";

const BOT_CHOICES: { id: RematchBotKind; label: string; note: string }[] = [
    { id: "plus", label: "AI+", note: "均衡强度，支持任意人数与规则" },
    { id: "nnBase", label: "NN-Base", note: "神经网络评估，适合 2~4 人局" },
    { id: "random", label: "随机电脑", note: "随机走棋，适合轻松测试思路" },
];

/**
 * 热局重放（#/hot，导航栏「首页」右侧）：
 *  - 展示所有收录的经典对局：最高分数、先后手颜色与派系、开关开启情况、挑战次数；
 *  - 所有玩家都可以选择以相同的开局设置、相同的先后手和相同的 BP 搭配开始这一局（单人任选顺位挑战 AI，或开多人房约好友打），
 *    完局后根据分数自动更新最高分记录；
 *  - 管理员可以直接取消收录任意热局，并查看完整收录记录。
 */
export function HotGamesPage() {
    const account = useAccount((s) => s.account);
    const isAdmin = account?.admin === true;
    const [games, setGames] = useState<HotGameItem[] | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [playingGame, setPlayingGame] = useState<HotGameItem | null>(null);
    const [showLogs, setShowLogs] = useState(false);

    const load = async () => {
        setLoading(true);
        const res = await fetchHotGames();
        setLoading(false);
        if (!res.ok) {
            setError(res.message);
            return;
        }
        setError(null);
        for (const g of res.data.games) {
            for (const s of g.lineup) learnFactionName(s.faction, s.factionName);
            learnFactionName(g.bestFaction, g.bestFactionName);
        }
        setGames(res.data.games);
    };

    useEffect(() => { void load(); }, []);

    const onStartClick = (g: HotGameItem) => {
        if (account === null) {
            openAccountDialog("login", "登录以后才能开始热局重放挑战");
            return;
        }
        setPlayingGame(g);
    };

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    <h1>热局重放</h1>
                    <p className="muted">
                        收录的精选对局：展示最高分数、先后手颜色派系与开关开启情况。每位玩家都可以用相同的开局设置、相同的先后手和相同的 BP 搭配开打，完局后自动刷新最高分数。
                    </p>
                </div>
                <div className="games-head-actions">
                    <a className="ui-btn ui-btn-primary" href={href({ name: "games" })}>
                        去我的对局收录
                    </a>
                    {isAdmin && (
                        <button type="button" className="ui-btn" onClick={() => setShowLogs(true)}>
                            收录记录
                        </button>
                    )}
                    <button type="button" className="ui-btn" onClick={() => void load()} disabled={loading}>
                        {loading ? "正在读…" : "刷新"}
                    </button>
                </div>
            </header>

            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

            {games === null && error === null && (
                <p className="muted">正在载入热局列表…</p>
            )}

            {games !== null && games.length === 0 && (
                <section className="ui-panel ui-pad hot-empty">
                    <h2>还没有收录的热局</h2>
                    <p className="muted">
                        在「我的对局」{isAdmin ? "或「所有对局」" : ""}中点击任意完成 BP 的对局右侧的「收录」，即可把它展示到这里供大家挑战。
                    </p>
                </section>
            )}

            {games !== null && games.length > 0 && (
                <ul className="hot-grid">
                    {games.map((g) => (
                        <HotGameCard
                            key={g.code}
                            game={g}
                            isAdmin={isAdmin}
                            onStart={() => onStartClick(g)}
                            onChanged={() => void load()}
                        />
                    ))}
                </ul>
            )}

            {playingGame !== null && account !== null && (
                <StartHotGameDialog
                    game={playingGame}
                    nickname={account.nickname}
                    onClose={() => setPlayingGame(null)}
                />
            )}

            {showLogs && isAdmin && (
                <HotGameLogsDialog onClose={() => setShowLogs(false)} />
            )}
        </Shell>
    );
}

function HotGameCard({
    game: g, isAdmin, onStart, onChanged,
}: {
    game: HotGameItem; isAdmin: boolean; onStart: () => void; onChanged: () => void;
}) {
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const switches = activeRuleSwitches(g);
    const switchSummary = ruleSwitchSummary(g);

    const doUncurate = async () => {
        if (busy) return;
        setBusy(true);
        setError(null);
        const res = await uncurateHotGame(g.code);
        setBusy(false);
        if (!res.ok) {
            setError(res.message);
            return;
        }
        setConfirming(false);
        onChanged();
    };

    return (
        <li className="ui-panel hot-card">
            <div className="hot-card-top">
                <div className="hot-card-id">
                    <a className="games-code hot-code" href={href({ name: "replay", code: g.code, from: "hot" })} title="查看原对局回放">
                        #{g.code}
                    </a>
                    <span className="muted hot-meta">
                        由 {g.curatedByName || "玩家"} 收录于 {shortTime(g.curatedAt)}
                        {g.playCount > 0 ? ` · 已重开 ${g.playCount} 次` : ""}
                    </span>
                </div>
                <div className="hot-best" title={g.bestGameCode ? `最高分产生于对局 #${g.bestGameCode}` : undefined}>
                    <span className="hot-best-label">最高分数</span>
                    {g.bestScore !== null ? (
                        <div className="hot-best-val">
                            <strong className="num">{g.bestScore}</strong>
                            <small>
                                {g.bestPlanning && (
                                    <i className="hot-dot" style={{ background: TERRAIN_COLOR[g.bestPlanning] }} aria-hidden />
                                )}
                                {g.bestFaction ? factionName(g.bestFaction) : ""}
                                {g.bestPlayerName ? ` · ${g.bestPlayerName}` : ""}
                                {g.bestGameCode && (
                                    <>
                                        {" "}
                                        <a
                                            href={href({
                                                name: "replay",
                                                code: g.bestGameCode,
                                                ...(g.bestSeat !== null ? { seat: g.bestSeat } : {}),
                                                from: "hot",
                                            })}
                                            title="重放最高分玩家对局"
                                        >
                                            #{g.bestGameCode}
                                        </a>
                                    </>
                                )}
                            </small>
                        </div>
                    ) : (
                        <div className="hot-best-val">
                            <strong className="muted">—</strong>
                            <small className="muted">尚无完结记录</small>
                        </div>
                    )}
                </div>
            </div>

            <div className="hot-section">
                <span className="hot-section-label">先后手 · 颜色与派系</span>
                <ol className="hot-lineup">
                    {g.lineup.map((s) => (
                        <li key={s.seat} className="hot-seat">
                            <span className="hot-order num">{s.order}</span>
                            {s.planning && (
                                <i
                                    className="hot-dot"
                                    style={{ background: TERRAIN_COLOR[s.planning] }}
                                    title={TERRAIN_NAME[s.planning]}
                                    aria-hidden
                                />
                            )}
                            <span className="hot-seat-text">
                                <b>{s.faction ? factionName(s.faction) : "未选派系"}</b>
                                <small>
                                    {s.planning ? TERRAIN_NAME[s.planning] : ""}
                                    {s.score !== null && g.sourceStatus === "ended" ? ` · ${s.score} 分` : ""}
                                </small>
                            </span>
                        </li>
                    ))}
                </ol>
            </div>

            <div className="hot-section" title={switchSummary}>
                <span className="hot-section-label">开局与开关</span>
                <span className="games-tags">
                    <span className="ui-tag">{g.options.playerCount} 人</span>
                    <span className="ui-tag">{g.options.mapId === "aoi-small" ? "小地图" : "基础图"}</span>
                    <span className="ui-tag">{modeName(g)}</span>
                    {g.options.customSetup === true && <span className="ui-tag is-ext">自主设置</span>}
                    {switches.length === 0 ? (
                        <span className="ui-tag is-vanilla">纯基础</span>
                    ) : (
                        switches.map((sw) => {
                            const extra = sw.badge?.(g);
                            return (
                                <span
                                    key={sw.key}
                                    className={sw.group === "ext" ? "ui-tag is-ext" : "ui-tag is-diy"}
                                    title={`${sw.detail(g)}\n${switchSummary}`}
                                >
                                    {sw.label}{extra ? ` ${extra}` : ""}
                                </span>
                            );
                        })
                    )}
                </span>
            </div>

            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

            <div className="hot-card-actions">
                <button
                    type="button"
                    className="ui-btn ui-btn-primary"
                    onClick={onStart}
                >
                    以此 BP 开始对局
                </button>
                {g.bestGameCode !== null && (
                    <a
                        className="ui-btn"
                        href={href({
                            name: "replay",
                            code: g.bestGameCode,
                            ...(g.bestSeat !== null ? { seat: g.bestSeat } : {}),
                            from: "hot",
                        })}
                        title={`重放最高分玩家（${g.bestPlayerName || "玩家"}${g.bestScore !== null ? ` · ${g.bestScore} 分` : ""}）的对局 #${g.bestGameCode}`}
                    >
                        重放最高分对局
                    </a>
                )}
                {(g.bestGameCode === null || g.bestGameCode !== g.code) && (
                    <a className="ui-btn ui-btn-quiet" href={href({ name: "replay", code: g.code, from: "hot" })}>
                        看原局回放
                    </a>
                )}
                {isAdmin && (
                    confirming ? (
                        <span className="hot-admin-confirm">
                            <button type="button" className="ui-btn ui-btn-sm games-danger" disabled={busy} onClick={() => void doUncurate()}>
                                {busy ? "处理中…" : "确定取消收录"}
                            </button>
                            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={busy} onClick={() => setConfirming(false)}>
                                算了
                            </button>
                        </span>
                    ) : (
                        <button
                            type="button"
                            className="ui-btn ui-btn-sm ui-btn-quiet hot-uncurate-btn"
                            onClick={() => setConfirming(true)}
                        >
                            取消收录
                        </button>
                    )
                )}
            </div>
        </li>
    );
}

/** 从热局开局弹窗：支持单人任选顺位挑战 AI（立刻开局）或创建多人热局联机房 */
function StartHotGameDialog({ game: g, nickname, onClose }: { game: HotGameItem; nickname: string; onClose: () => void }) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [pos, setPos] = useState(0);
    const [botKind, setBotKind] = useState<RematchBotKind>("plus");
    const [busy, setBusy] = useState<"ai" | "room" | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const d = dialogRef.current;
        if (d && !d.open) d.showModal();
    }, []);

    const startVsAi = async () => {
        if (busy !== null) return;
        setBusy("ai");
        setError(null);
        const res = await startHotGame(g.code, pos, botKind);
        if (!res.ok) {
            setBusy(null);
            setError(res.message);
            return;
        }
        dialogRef.current?.close();
        onClose();
        await continueGame(res.data.code);
    };

    const startMultiplayer = async () => {
        if (busy !== null) return;
        setBusy("room");
        setError(null);
        dialogRef.current?.close();
        onClose();
        await createHotRoom(g.code, nickname);
    };

    return (
        <dialog
            ref={dialogRef}
            className="site-dialog rematch-dialog hot-start-dialog"
            aria-labelledby={`hot-start-title-${g.code}`}
            onClose={onClose}
            onClick={(e) => { if (e.target === e.currentTarget && busy === null) e.currentTarget.close(); }}
        >
            <span className="ui-kicker">热局重放 · #{g.code}</span>
            <h2 id={`hot-start-title-${g.code}`}>以相同设置、先后手与 BP 搭配开局</h2>
            <p className="muted leave-dialog-desc">
                保留原热局的开局设置、版图、先后手顺序与各顺位 BP 搭配，直接从放初始工坊开始；完局后若超过当前最高分将自动刷新榜单。
            </p>
            {error && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

            <div className="hot-pick-block">
                <span className="hot-section-label">选择你要扮演的顺位（单人挑战 AI）</span>
                <div className="hot-pick-seats" role="radiogroup" aria-label="选择顺位">
                    {g.lineup.map((s, idx) => (
                        <button
                            key={s.seat}
                            type="button"
                            role="radio"
                            aria-checked={pos === idx}
                            className={pos === idx ? "hot-pick-seat is-on" : "hot-pick-seat"}
                            onClick={() => setPos(idx)}
                        >
                            <span className="hot-order num">{s.order}</span>
                            {s.planning && <i className="hot-dot" style={{ background: TERRAIN_COLOR[s.planning] }} aria-hidden />}
                            <span>
                                <b>{s.faction ? factionName(s.faction) : `第 ${s.order} 顺位`}</b>
                                {s.planning && <small>{TERRAIN_NAME[s.planning]}</small>}
                            </span>
                        </button>
                    ))}
                </div>
            </div>

            <div className="hot-pick-block">
                <span className="hot-section-label">其余 {g.options.playerCount - 1} 个顺位的 AI 对手</span>
                <div className="ui-seg" role="radiogroup" aria-label="AI 对手类型">
                    {BOT_CHOICES.map((b) => (
                        <button
                            key={b.id}
                            type="button"
                            role="radio"
                            aria-checked={botKind === b.id}
                            className={botKind === b.id ? "on" : undefined}
                            title={b.note}
                            onClick={() => setBotKind(b.id)}
                        >
                            {b.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="leave-dialog-actions hot-start-actions">
                <button type="button" className="ui-btn ui-btn-primary" disabled={busy !== null} onClick={() => void startVsAi()}>
                    {busy === "ai" ? "正在开局…" : `以第 ${pos + 1} 顺位开始`}
                </button>
                <button
                    type="button"
                    className="ui-btn"
                    disabled={busy !== null}
                    title={`创建一间 ${g.options.playerCount} 人等待房间，邀请好友或混合 AI 一起以相同 BP 开打`}
                    onClick={() => void startMultiplayer()}
                >
                    {busy === "room" ? "正在建房…" : `建 ${g.options.playerCount} 人联机房`}
                </button>
                <button type="button" className="ui-btn ui-btn-quiet" disabled={busy !== null} onClick={() => dialogRef.current?.close()}>
                    取消
                </button>
            </div>
        </dialog>
    );
}

/** 管理员：热局收录与取消收录日志弹窗 */
function HotGameLogsDialog({ onClose }: { onClose: () => void }) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const [logs, setLogs] = useState<HotGameLogEntry[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const d = dialogRef.current;
        if (d && !d.open) d.showModal();
        void fetchHotGameLogs().then((res) => {
            if (res.ok) setLogs(res.data.logs);
            else setError(res.message);
        });
    }, []);

    return (
        <dialog
            ref={dialogRef}
            className="site-dialog hot-logs-dialog"
            aria-labelledby="hot-logs-title"
            onClose={onClose}
            onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
        >
            <header className="hot-logs-head">
                <h2 id="hot-logs-title">热局收录记录</h2>
                <button type="button" className="ui-btn ui-btn-sm" onClick={() => dialogRef.current?.close()}>关闭</button>
            </header>
            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}
            {logs === null && error === null && <p className="muted">正在读取收录记录…</p>}
            {logs !== null && logs.length === 0 && <p className="muted">还没有收录记录</p>}
            {logs !== null && logs.length > 0 && (
                <ol className="hot-logs-list">
                    {logs.map((entry) => (
                        <li key={entry.seq}>
                            <small className="muted nowrap">{shortTime(entry.at)}</small>
                            <span className={entry.action === "curate" ? "ui-tag is-ext" : "ui-tag hot-log-un"}>
                                {entry.action === "curate" ? "收录" : "取消收录"}
                            </span>
                            <a className="games-code" href={href({ name: "replay", code: entry.code })} onClick={() => dialogRef.current?.close()}>
                                #{entry.code}
                            </a>
                            <span className="hot-log-by">
                                <b>{entry.byName || "有人"}</b>
                                {entry.detail && <small className="muted"> · {entry.detail}</small>}
                            </span>
                        </li>
                    ))}
                </ol>
            )}
            <p className="muted hot-logs-hint">仅管理员可见，按时间倒序保留最近 200 条收录与取消收录记录。</p>
        </dialog>
    );
}
