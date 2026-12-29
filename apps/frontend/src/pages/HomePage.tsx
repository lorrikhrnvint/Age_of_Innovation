import { useEffect, useState } from "react";
import "@fontsource/cinzel/latin-700.css";
import "./home.css";
import { Shell } from "../app/Shell.tsx";
import { requireName } from "../app/profile.ts";
import { href, navigate } from "../app/router.ts";
import { assetUrl } from "../aoi/assets.ts";
import { clearError, continueGame, createRoom, joinRoom, spectateRoom, useOnline } from "../net.ts";
import { openAccountDialog, requireLogin, useAccount } from "../app/account.ts";
import { abandonWaitingRoom, fetchLobby, type LobbyGame, type LobbyWaitingRoom, type MyGame, type MyWaitingRoom } from "./games/api.ts";
import { activeRuleSwitches, loadMyGames, modeName, ruleSwitchSummary, useMyGames } from "./games/data.ts";
import { factionName, learnFactionName } from "../aoi/labels.ts";
import { formatCountdown, useNow, waitingModeLine, waitingSwitchTags } from "../ui/waitingSetup.ts";
import { PastUpdatesDialog, UpdateAnnouncementDialog } from "../app/UpdateDialogs.tsx";
// 二维码图片走 Vite 打包（不放 public/）：打包时重新写出一份带哈希的文件，换了图浏览器也不会用旧缓存
import qqGroupQr from "./qq-group.png";
import wechatGroupQr from "./wechat-group.jpg";

/**
 * 首页：上面是铺满宽度的版图横幅，左边大标题、下面交流群（QQ 群 / 微信群）与 GitHub，右边"开一个房间"的框（创建、房间码加入、我的对局）；
 * 下面是三个板块：「我的对局」（作为房主创建的房间与已加入的房间、进行中对局）、「等待中的对局」（展示开放房间的开局设置、人数与超时倒计时，可直接加入）、
 * 「正在进行中的对局」（向所有玩家展示全部进行中的对局及房间开局设置信息，不让旁观的在按钮位标记"不让旁观"）。
 */
export function HomePage() {
    const joining = useOnline((s) => s.joining);
    const error = useOnline((s) => s.error);
    const account = useAccount((s) => s.account);
    const { lobby, reload: reloadLobby } = useLobby(account?.id ?? null);
    const myGamesRes = useMyGames((s) => s.list);
    useEffect(() => {
        if (account !== null) void loadMyGames();
    }, [account?.id]);
    const waiting = lobby.waiting;
    const live = lobby.games;
    const myWaiting = myGamesRes?.ok ? (myGamesRes.data.waiting ?? []).filter((w) => w.status === "waiting") : [];
    const myActiveGames = myGamesRes?.ok
        ? myGamesRes.data.games.filter((g) => !g.hidden && g.outcome.status === "playing" && g.abandonedAt === null)
        : [];
    const needTicker = waiting.length > 0 || myWaiting.length > 0;
    const now = useNow(needTicker);

    const refreshAll = () => {
        void reloadLobby();
        if (account !== null) void loadMyGames();
    };

    return (
        <Shell bleed>
            <div className="home">
                <section className="home-hero" style={{ ["--map" as string]: `url(${assetUrl("board", "map")})` }}>
                    <div className="home-hero-copy">
                        <div className="home-wordmark-row">
                            <p className="home-wordmark" lang="en">Age of Innovation</p>
                            <span className="home-winter-sub" lang="en" aria-hidden>❅ ALPINE PARCHMENT</span>
                        </div>
                        <h1 className="home-title">大创造时代</h1>
                        <p className="home-sub">和朋友在线打一局大创造时代。2～5 人，没人陪也能和电脑打。</p>
                        <TestGroup />
                    </div>

                    <div className="home-console">
                        <FrostCorners />
                        {(error || joining) && (
                            <p className={error ? "ui-notice ui-notice-error" : "ui-notice"} role={error ? "alert" : "status"}>
                                {error ?? "正在进入房间…"}
                                {error && <button type="button" onClick={clearError} aria-label="关闭提示">×</button>}
                            </p>
                        )}
                        <div className="home-console-head">
                            <h2>开一个房间</h2>
                            <span className="home-console-flake" aria-hidden>
                                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                                    <path d="M8 1.5v13M2.37 4.75l11.26 6.5M13.63 4.75l-11.26 6.5" />
                                    <circle cx="8" cy="8" r="1.8" />
                                </svg>
                            </span>
                        </div>
                        <p className="home-console-note">
                            开好以后把链接发给朋友，点开就能进来。
                            <br />
                            缺人时试试加入AI玩家！
                        </p>
                        <button type="button" className="ui-btn ui-btn-primary home-create" disabled={joining} onClick={() => requireName((n) => void createRoom(n))}>
                            创建房间
                        </button>

                        <p className="home-or">有房间码</p>
                        <JoinByCode disabled={joining} />

                        <div className="home-others">
                            {/* 我的对局（M8-3）：没登录先弹登录框，登好了再过去 */}
                            <a
                                className="home-other home-other-wide" href={href({ name: "games" })}
                                onClick={(e) => { if (account === null) { e.preventDefault(); requireLogin(() => navigate({ name: "games" }), "登录以后看自己的对局"); } }}
                            >
                                <b>我的对局</b>
                                <span>打过的每一局：接着打、看回放，还有我的战绩</span>
                            </a>
                        </div>
                    </div>
                </section>

                <div className="home-lower">
                    <WaitingGames rooms={waiting} loggedIn={account !== null} now={now} />
                    <HomeMyGames waiting={myWaiting} games={myActiveGames} loggedIn={account !== null} now={now} onChanged={refreshAll} />
                    <LiveGames games={live} loggedIn={account !== null} isAdmin={account?.admin === true} />
                </div>

                <Filing />
            </div>
        </Shell>
    );
}

// ---------- 底部：备案号 ----------

/**
 * ICP 备案号：管局要求挂在网站首页底部，并链接到工信部的备案查询网站。
 * 以后拿到公安联网备案号，也加在这里（它要链接到 beian.mps.gov.cn 上自己的那一页）
 */
const ICP_FILING = "鄂ICP备2026075600号-1";

function Filing() {
    return (
        <footer className="home-filing">
            <a href="https://beian.miit.gov.cn/" target="_blank" rel="noreferrer">{ICP_FILING}</a>
        </footer>
    );
}

function FrostCorners() {
    const corner = (
        <svg width="30" height="30" viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="1.25">
            <path d="M2 22V6a4 4 0 0 1 4-4h16" strokeOpacity="0.75" />
            <path d="M7 13l6-6M7 7h5v5" strokeOpacity="0.55" />
        </svg>
    );
    return (
        <>
            <span className="home-frost-corner home-frost-tl" aria-hidden>{corner}</span>
            <span className="home-frost-corner home-frost-tr" aria-hidden>{corner}</span>
        </>
    );
}

// ---------- 房间码：5 个六边形格子 ----------

/** 房间码里会出现的字（和服务器 GameRoom.ts 的 CODE_CHARS 一样，没有 I、O、0、1） */
const CODE_CHARS = /[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g;
const CODE_LENGTH = 5;
/** 填进去的字铺哪种地形：按字算，同一个房间码每次看起来都一样 */
const TERRAINS = ["plains", "swamp", "lake", "forest", "mountain", "wasteland", "desert"] as const;

/**
 * 输入框盖在 5 个格子上面、本身透明：打字、粘贴、删除、输入法都是浏览器自己的输入框在管，
 * 格子只负责画出来。填满 5 个字直接按回车也能加入
 */
function JoinByCode({ disabled }: { disabled: boolean }) {
    const [code, setCode] = useState("");
    const [focused, setFocused] = useState(false);
    const full = code.length === CODE_LENGTH;
    const cursor = focused ? Math.min(code.length, CODE_LENGTH - 1) : -1;

    return (
        <form className="home-join" onSubmit={(e) => { e.preventDefault(); if (full) requireName((n) => void joinRoom(code, n)); }}>
            <label className="hexcode">
                <input
                    className="hexcode-input" value={code} maxLength={CODE_LENGTH} aria-label="房间码（5 位）"
                    autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                    onChange={(e) => setCode(e.target.value.toUpperCase().replace(CODE_CHARS, "").slice(0, CODE_LENGTH))}
                    onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
                />
                <span className="hexcode-cells" aria-hidden>
                    {Array.from({ length: CODE_LENGTH }, (_, i) => {
                        const ch = code[i];
                        const terrain = ch ? TERRAINS[ch.charCodeAt(0) % TERRAINS.length] : null;
                        return (
                            <span
                                key={i}
                                className={["hexcode-cell", ch && "filled", i === cursor && "cursor"].filter(Boolean).join(" ")}
                                style={terrain ? { ["--terrain" as string]: `url(${assetUrl("terrain", terrain)})` } : undefined}
                            >
                                {ch}
                            </span>
                        );
                    })}
                </span>
            </label>
            <button type="submit" className="ui-btn" disabled={!full || disabled}>加入</button>
        </form>
    );
}

// ---------- 等待中的对局 & 正在进行的对局 ----------

/** 多久问一次服务器 */
const LOBBY_EVERY_MS = 10_000;

/**
 * 现在开着的房间（等待中的开放房间 + 正在打的对局）：登录了才问，每 10 秒问一次；页面切到后台时不问，切回来马上问一次。
 * 不开放的等待房间服务器只发给管理员和座位上的人；进行中的对局会发给所有登录玩家
 */
function useLobby(accountId: string | null): { lobby: { games: LobbyGame[]; waiting: LobbyWaitingRoom[] }; reload: () => Promise<void> } {
    const [lobby, setLobby] = useState<{ games: LobbyGame[]; waiting: LobbyWaitingRoom[] }>({ games: [], waiting: [] });
    const reload = async () => {
        if (accountId === null) return;
        const fetched = await fetchLobby();
        if (!fetched.ok) return;
        for (const g of fetched.data.games) for (const p of g.players) learnFactionName(p.faction, p.factionName);
        setLobby({ games: fetched.data.games, waiting: fetched.data.waiting ?? [] });
    };
    useEffect(() => {
        if (accountId === null) {
            setLobby({ games: [], waiting: [] });
            return;
        }
        let alive = true;
        const load = async () => {
            if (document.hidden) return;
            const fetched = await fetchLobby();
            if (!alive || !fetched.ok) return;
            for (const g of fetched.data.games) for (const p of g.players) learnFactionName(p.faction, p.factionName);
            setLobby({ games: fetched.data.games, waiting: fetched.data.waiting ?? [] });
        };
        void load();
        const timer = setInterval(() => void load(), LOBBY_EVERY_MS);
        document.addEventListener("visibilitychange", load);
        return () => {
            alive = false;
            clearInterval(timer);
            document.removeEventListener("visibilitychange", load);
        };
    }, [accountId]);
    return { lobby, reload };
}

/** 首页「我的对局」每页最多展示几局 */
const MY_GAMES_PAGE_SIZE = 5;

/** 等待中房间的座位条：已入座玩家 + 缺少人数对应个数的虚线圆圈加号空位 */
function WaitingSeatSlots({
    players,
    maxPlayers,
    onJoinEmpty,
    disabled,
}: {
    players: LobbyWaitingRoom["players"];
    maxPlayers: number;
    onJoinEmpty?: () => void;
    disabled?: boolean;
}) {
    const emptyCount = Math.max(0, maxPlayers - players.length);
    return (
        <div className="home-seat-slots" aria-label={`已入座 ${players.length} 人，还差 ${emptyCount} 人`}>
            {players.map((p) => (
                <span key={p.seat} className={p.bot ? "home-seat-pill is-bot" : "home-seat-pill"}>
                    {p.nickname}
                </span>
            ))}
            {Array.from({ length: emptyCount }, (_, idx) => (
                onJoinEmpty ? (
                    <button
                        key={`empty-${idx}`}
                        type="button"
                        className="home-seat-empty is-clickable"
                        disabled={disabled}
                        title="点击加入该空位"
                        aria-label="加入空位"
                        onClick={onJoinEmpty}
                    >
                        +
                    </button>
                ) : (
                    <span key={`empty-${idx}`} className="home-seat-empty" title="等待玩家加入" aria-hidden>
                        +
                    </span>
                )
            ))}
        </div>
    );
}

/** 首页卡片第一行展示的规则开关纯文本列表（去掉默认常开的强化包），用 · 分隔 */
function gameSwitchLabels(g: Pick<MyGame | LobbyGame, "options" | "contractVersion">): string[] {
    const list = activeRuleSwitches(g)
        .filter((sw) => sw.key !== "enhanced")
        .map((sw) => {
            const extra = sw.badge?.(g);
            return extra ? `${sw.label} ${extra}` : sw.label;
        });
    return list.length > 0 ? list : ["官方基础"];
}

/** 首页「我的对局」：展示作为房主创建的房间、已加入的等待房间以及进行中的对局（每页最多 5 局，超出分页） */
function HomeMyGames({ waiting, games, loggedIn, now, onChanged }: { waiting: MyWaitingRoom[]; games: MyGame[]; loggedIn: boolean; now: number; onChanged: () => void }) {
    const joining = useOnline((s) => s.joining);
    const currentRoom = useOnline((s) => s.room);
    const [confirmCode, setConfirmCode] = useState<string | null>(null);
    const [busyCode, setBusyCode] = useState<string | null>(null);
    const [actionError, setActionError] = useState<string | null>(null);
    const [page, setPage] = useState(1);

    const hostedCount = waiting.filter((w) => w.isHost).length;
    const allItems: ({ kind: "waiting"; data: MyWaitingRoom } | { kind: "game"; data: MyGame })[] = [
        ...waiting.map((data) => ({ kind: "waiting" as const, data })),
        ...games.map((data) => ({ kind: "game" as const, data })),
    ];
    const totalCount = allItems.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / MY_GAMES_PAGE_SIZE));
    const currentPage = Math.min(page, totalPages);
    const visibleItems = allItems.slice((currentPage - 1) * MY_GAMES_PAGE_SIZE, currentPage * MY_GAMES_PAGE_SIZE);

    useEffect(() => {
        if (page > totalPages) setPage(totalPages);
    }, [page, totalPages]);

    const doAbandonWaiting = async (code: string) => {
        setBusyCode(code);
        setActionError(null);
        const res = await abandonWaitingRoom(code);
        setBusyCode(null);
        setConfirmCode(null);
        if (!res.ok) setActionError(res.message);
        else onChanged();
    };

    return (
        <section className="home-block home-mine" aria-labelledby="home-mine-title">
            <h2 id="home-mine-title" className="home-heading">
                我的对局
                {loggedIn && totalCount > 0 && <span className="home-heading-count">{totalCount}</span>}
                {loggedIn && hostedCount > 0 && (
                    <span className="home-heading-sub" title="作为房主最多同时创建 2 个等待中的房间">
                        房主房间 {hostedCount}/2
                    </span>
                )}
                {loggedIn && (
                    <a className="home-heading-link" href={href({ name: "games" })}>全部对局 →</a>
                )}
            </h2>
            {actionError && <p className="ui-notice ui-notice-error" role="alert">{actionError}</p>}
            {!loggedIn ? (
                <p className="home-waiting-empty">
                    <button type="button" className="link-btn" onClick={() => openAccountDialog("login", "登录以后查看你的对局")}>登录</button>
                    后可查看你作为房主创建的房间、已加入的房间和进行中的对局。
                </p>
            ) : totalCount === 0 ? (
                <p className="home-waiting-empty">你当前没有等待中或进行中的对局，可以在上方「创建房间」或加入下方的等待中房间。</p>
            ) : (
                <>
                    <ul className="home-rows home-waiting-list">
                        {visibleItems.map((entry) => {
                            if (entry.kind === "waiting") {
                                const w = entry.data;
                                const inThisRoom = currentRoom?.roomId === w.code;
                                const full = w.players.length >= w.maxPlayers;
                                const bots = w.players.filter((p) => p.bot).length;
                                const tags = waitingSwitchTags(w.setup);
                                const countdown = formatCountdown(w.expiresAt, now);
                                const confirming = confirmCode === w.code;
                                return (
                                    <li key={`w-${w.code}`} className="home-waiting-row">
                                        <div className="home-waiting-main">
                                            <div className="home-waiting-top">
                                                <b className="home-code">{w.code}</b>
                                                <span className={w.isHost ? "home-role-badge is-host" : "home-role-badge is-joined"}>
                                                    {w.isHost ? "房主" : "已加入"}
                                                </span>
                                                <span className={full ? "home-waiting-seats is-full" : "home-waiting-seats"}>
                                                    {w.players.length} / {w.maxPlayers} 人{bots > 0 ? `（含 ${bots} 电脑）` : ""}
                                                </span>
                                                <span className="home-waiting-mode">
                                                    {[waitingModeLine(w.setup), ...tags.map((t) => t.label)].join(" · ")}
                                                </span>
                                                {!w.openRoom && <em className="home-live-locked">未开放</em>}
                                                {inThisRoom && <em>连着</em>}
                                            </div>
                                            <WaitingSeatSlots players={w.players} maxPlayers={w.maxPlayers} />
                                            {countdown && (
                                                <p className="home-waiting-countdown num">超时弃局倒计时：{countdown}</p>
                                            )}
                                        </div>
                                        <div className="home-row-actions">
                                            {confirming ? (
                                                <>
                                                    <button
                                                        type="button" className="ui-btn ui-btn-sm home-btn-danger" disabled={busyCode === w.code}
                                                        onClick={() => void doAbandonWaiting(w.code)}
                                                    >
                                                        确定关闭
                                                    </button>
                                                    <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={busyCode === w.code} onClick={() => setConfirmCode(null)}>
                                                        取消
                                                    </button>
                                                </>
                                            ) : (
                                                <>
                                                    <button
                                                        type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={joining}
                                                        onClick={() => (inThisRoom ? navigate({ name: "room", code: w.code }) : requireName((n) => void joinRoom(w.code, n)))}
                                                    >
                                                        进入房间
                                                    </button>
                                                    {w.canAbandon && (
                                                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirmCode(w.code)}>
                                                            弃局
                                                        </button>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </li>
                                );
                            }
                            const g = entry.data;
                            const inThisRoom = currentRoom?.roomId === g.code;
                            const switchLabels = gameSwitchLabels(g);
                            const summary = ruleSwitchSummary(g);
                            const myTurn = g.outcome.active === g.mySeat;
                            const playersLine = g.seats.map((s) => {
                                const f = g.outcome.factions[s.seat];
                                return `${s.nickname}${f ? `（${liveFaction(f)}）` : ""}`;
                            }).join("、");
                            return (
                                <li key={`g-${g.code}`} className="home-waiting-row">
                                    <div className="home-waiting-main">
                                        <div className="home-waiting-top">
                                            <b className="home-code">{g.code}</b>
                                            <span className="home-role-badge is-playing">进行中</span>
                                            <span className="home-waiting-mode" title={summary}>
                                                {[
                                                    g.outcome.round === 0 ? "开局设置" : `第 ${g.outcome.round} 轮`,
                                                    `${g.options.playerCount} 人`,
                                                    g.options.mapId === "aoi-small" ? "小地图" : "基础地图",
                                                    modeName(g),
                                                    ...switchLabels,
                                                ].join(" · ")}
                                            </span>
                                            {myTurn && <em className="home-live-locked">轮到你</em>}
                                            {inThisRoom && <em>连着</em>}
                                        </div>
                                        <p className="home-waiting-players" title={playersLine}>{playersLine}</p>
                                    </div>
                                    <div className="home-row-actions">
                                        <button
                                            type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={joining}
                                            onClick={() => (inThisRoom ? navigate({ name: "room", code: g.code }) : void continueGame(g.code))}
                                        >
                                            继续
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                    {totalPages > 1 && (
                        <nav className="home-pager" aria-label="我的对局分页">
                            <button
                                type="button" className="ui-btn ui-btn-sm ui-btn-quiet"
                                disabled={currentPage <= 1}
                                onClick={() => setPage((p) => Math.max(1, p - 1))}
                            >
                                ‹ 上一页
                            </button>
                            <span className="home-pager-info num">第 {currentPage} / {totalPages} 页</span>
                            <button
                                type="button" className="ui-btn ui-btn-sm ui-btn-quiet"
                                disabled={currentPage >= totalPages}
                                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                            >
                                下一页 ›
                            </button>
                        </nav>
                    )}
                </>
            )}
        </section>
    );
}

function WaitingGames({ rooms, loggedIn, now }: { rooms: LobbyWaitingRoom[]; loggedIn: boolean; now: number }) {
    const joining = useOnline((s) => s.joining);
    const currentRoom = useOnline((s) => s.room);

    return (
        <section className="home-block home-waiting" aria-labelledby="home-waiting-title">
            <h2 id="home-waiting-title" className="home-heading">
                等待中的对局
                {loggedIn && rooms.length > 0 && <span className="home-heading-count">{rooms.length}</span>}
            </h2>
            {!loggedIn ? (
                <p className="home-waiting-empty">
                    <button type="button" className="link-btn" onClick={() => openAccountDialog("login", "登录以后查看并加入等待中的对局")}>登录</button>
                    后可查看开放中的房间并直接加入。
                </p>
            ) : rooms.length === 0 ? (
                <p className="home-waiting-empty">当前没有开放的等待中房间，点击上方「创建房间」开一局吧。</p>
            ) : (
                <ul className="home-rows home-waiting-list">
                    {rooms.map((w) => {
                        const inThisRoom = currentRoom?.roomId === w.code;
                        const full = w.players.length >= w.maxPlayers;
                        const bots = w.players.filter((p) => p.bot).length;
                        const tags = waitingSwitchTags(w.setup);
                        const countdown = formatCountdown(w.expiresAt, now);
                        return (
                            <li key={w.code} className="home-waiting-row">
                                <div className="home-waiting-main">
                                    <div className="home-waiting-top">
                                        <b className="home-code">{w.code}</b>
                                        <span className={full ? "home-waiting-seats is-full" : "home-waiting-seats"}>
                                            {w.players.length} / {w.maxPlayers} 人{bots > 0 ? `（含 ${bots} 电脑）` : ""}
                                        </span>
                                        <span className="home-waiting-mode">
                                            {[waitingModeLine(w.setup), ...tags.map((t) => t.label)].join(" · ")}
                                        </span>
                                        {!w.openRoom && <em className="home-live-locked" title="房主关了开放房间：仅房内玩家与管理员可见">未开放</em>}
                                        {inThisRoom && <em>连着</em>}
                                    </div>
                                    <WaitingSeatSlots
                                        players={w.players}
                                        maxPlayers={w.maxPlayers}
                                        disabled={joining}
                                        onJoinEmpty={!inThisRoom && !w.mine && !full ? () => requireName((n) => void joinRoom(w.code, n)) : undefined}
                                    />
                                    {countdown && (
                                        <p className="home-waiting-countdown num">超时弃局倒计时：{countdown}</p>
                                    )}
                                </div>
                                {inThisRoom || w.mine ? (
                                    <button
                                        type="button" className="ui-btn ui-btn-sm" disabled={joining}
                                        onClick={() => (inThisRoom ? navigate({ name: "room", code: w.code }) : requireName((n) => void joinRoom(w.code, n)))}
                                    >
                                        回到房间
                                    </button>
                                ) : !full ? (
                                    <button
                                        type="button" className="ui-btn ui-btn-primary ui-btn-sm" disabled={joining}
                                        onClick={() => requireName((n) => void joinRoom(w.code, n))}
                                    >
                                        加入
                                    </button>
                                ) : w.allowSpectate ? (
                                    <button
                                        type="button" className="ui-btn ui-btn-sm" disabled={joining}
                                        onClick={() => void spectateRoom(w.code)}
                                    >
                                        旁观
                                    </button>
                                ) : (
                                    <button type="button" className="ui-btn ui-btn-sm" disabled>已满</button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}

/** 派系的名字；服务器没发名字、这个浏览器也不认识的自制派系写"自制派系" */
function liveFaction(id: NonNullable<LobbyGame["players"][number]["faction"]>): string {
    const name = factionName(id);
    return name === id ? "自制派系" : name;
}

function LiveGames({ games, loggedIn, isAdmin }: { games: LobbyGame[]; loggedIn: boolean; isAdmin: boolean }) {
    const joining = useOnline((s) => s.joining);
    const room = useOnline((s) => s.room);
    return (
        <section className="home-block home-live" aria-labelledby="home-live-title">
            <h2 id="home-live-title" className="home-heading">
                进行中的对局
                {loggedIn && games.length > 0 && <span className="home-heading-count">{games.length}</span>}
            </h2>
            {!loggedIn ? (
                <p className="home-waiting-empty">
                    <button type="button" className="link-btn" onClick={() => openAccountDialog("login", "登录以后查看正在进行中的对局")}>登录</button>
                    后可查看所有进行中的对局。
                </p>
            ) : games.length === 0 ? (
                <p className="home-waiting-empty">当前没有进行中的对局。</p>
            ) : (
                <ul className="home-rows home-waiting-list">
                    {games.map((g) => {
                        const inThisRoom = room?.roomId === g.code;
                        const switchLabels = gameSwitchLabels(g);
                        const summary = ruleSwitchSummary(g);
                        const playersText = g.players.map((p) => `${p.nickname}${p.faction ? `（${liveFaction(p.faction)}）` : ""}`).join("、");
                        return (
                            <li key={g.code} className="home-waiting-row">
                                <div className="home-waiting-main">
                                    <div className="home-waiting-top">
                                        <b className="home-code">{g.code}</b>
                                        <span className="home-waiting-mode" title={summary}>
                                            {[
                                                g.round === 0 ? "开局设置" : `第 ${g.round} 轮`,
                                                `${g.options.playerCount} 人`,
                                                g.options.mapId === "aoi-small" ? "小地图" : "基础地图",
                                                modeName(g),
                                                ...switchLabels,
                                                ...(g.spectators > 0 ? [`${g.spectators} 人在看`] : []),
                                            ].join(" · ")}
                                        </span>
                                        {!g.allowSpectate && (inThisRoom || g.mine || isAdmin) && (
                                            <em className="home-live-locked" title={isAdmin && !g.mine ? "房主关闭了旁观（管理员仍可旁观）" : "房主关闭了旁观"}>
                                                不让旁观
                                            </em>
                                        )}
                                        {inThisRoom && <em>连着</em>}
                                    </div>
                                    <p className="home-waiting-players home-live-players" title={playersText}>{playersText}</p>
                                </div>
                                {inThisRoom || g.mine ? (
                                    <button
                                        type="button" className="ui-btn ui-btn-sm" disabled={joining}
                                        onClick={() => (inThisRoom ? navigate({ name: "room", code: g.code }) : void continueGame(g.code))}
                                    >
                                        回到房间
                                    </button>
                                ) : g.allowSpectate || isAdmin ? (
                                    <button
                                        type="button" className="ui-btn ui-btn-sm" disabled={joining}
                                        onClick={() => void spectateRoom(g.code)}
                                    >
                                        旁观
                                    </button>
                                ) : (
                                    <button type="button" className="ui-btn ui-btn-sm home-btn-locked" disabled title="房主关闭了旁观">
                                        不让旁观
                                    </button>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}

// ---------- 交流群（QQ 群 & 微信群） ----------

/** 交流群（标题下面）：QQ 群与微信群二维码、QQ 群号（点了复制）、手机上直接打开 QQ 的加群链接（电脑上扫码，不显示这个按钮） */
const QQ_GROUP = { name: "大创aoi测试群", number: "2169073891", link: "https://qm.qq.com/q/O8KLyl9d6e" };
const GITHUB_URL = "https://github.com/tangqiuyuan724/Age_of_Innovation";

function TestGroup() {
    const [copied, setCopied] = useState(false);
    const [updatesOpen, setUpdatesOpen] = useState(false);
    const [announceOpen, setAnnounceOpen] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(QQ_GROUP.number);
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
        } catch {
            // 浏览器不让复制：群号就写在旁边，手动抄一下
        }
    };
    return (
        <>
            <section className="home-qq" aria-label="交流群">
                <div className="home-qq-qrs">
                    <figure className="home-qr-card">
                        <img src={qqGroupQr} alt={`QQ 群「${QQ_GROUP.name}」的二维码`} width={96} height={96} />
                        <figcaption>QQ 群</figcaption>
                    </figure>
                    <figure className="home-qr-card">
                        <img src={wechatGroupQr} alt="微信群的二维码" width={96} height={96} />
                        <figcaption>微信群</figcaption>
                    </figure>
                </div>
                <div className="home-qq-info">
                    <p className="home-qq-title">加入 QQ 群 / 微信群，获取邀请码</p>
                    <p className="home-qq-number">
                        QQ 群号 <span className="num">{QQ_GROUP.number}</span>
                        <button type="button" className="ui-btn ui-btn-sm" onClick={() => void copy()}>{copied ? "已复制" : "复制"}</button>
                        <a className="ui-btn ui-btn-sm home-qq-link" href={QQ_GROUP.link} target="_blank" rel="noreferrer">打开 QQ 加群</a>
                    </p>
                    <p className="home-qq-note">微信可直接扫码加群；遇到 bug、想要的功能都可以在群里说。</p>
                </div>
            </section>
            <p className="home-github">
                <span>GitHub（期待🌟 & pr）</span>
                <a href={GITHUB_URL} target="_blank" rel="noreferrer">{GITHUB_URL}</a>
            </p>
            <div className="home-updates-entry">
                <button type="button" className="ui-btn ui-btn-sm" onClick={() => setAnnounceOpen(true)}>
                    更新公告
                </button>
            </div>
            <UpdateAnnouncementDialog
                manualOpen={announceOpen}
                onManualClose={() => setAnnounceOpen(false)}
                onShowHistory={() => setUpdatesOpen(true)}
            />
            <PastUpdatesDialog
                open={updatesOpen}
                onClose={() => setUpdatesOpen(false)}
                onShowAnnouncement={() => setAnnounceOpen(true)}
            />
        </>
    );
}
