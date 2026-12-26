import { useEffect, useState } from "react";
import "@fontsource/cinzel/latin-700.css";
import "./home.css";
import { Shell } from "../app/Shell.tsx";
import { requireName } from "../app/profile.ts";
import { href, navigate } from "../app/router.ts";
import { assetUrl } from "../aoi/assets.ts";
import { clearError, continueGame, createRoom, joinRoom, recentSeats, rejoinRoom, spectateRoom, useOnline, type SavedSeat } from "../net.ts";
import { requireLogin, useAccount } from "../app/account.ts";
import { loadMyGames, useMyGames } from "./games/data.ts";
import { fetchLobby, type LobbyGame, type MyGame } from "./games/api.ts";
import { factionName, learnFactionName } from "../aoi/labels.ts";
import { UPDATES } from "./updates.ts";
// 二维码图片走 Vite 打包（不放 public/）：打包时重新写出一份带哈希的文件，换了图浏览器也不会用旧缓存
import qqGroupQr from "./qq-group.png";

/**
 * 首页：上面是铺满宽度的版图横幅，左边大标题、下面测试群与 GitHub，右边"开一个房间"的框（创建、房间码加入、我的对局）；
 * 下面左边是最近一天的更新，右边是回到房间、正在进行的对局（M8-4，登录了才有，能点进去旁观）。
 * 手机上一列：标题、测试群、开房间的框、回到房间、正在进行的对局、更新
 */
export function HomePage() {
    const joining = useOnline((s) => s.joining);
    const error = useOnline((s) => s.error);
    const account = useAccount((s) => s.account);
    const myList = useMyGames((s) => s.list);
    // 登录了（M8-3）："回到房间"从服务器拿我没打完的局，换设备也看得到；没登录照旧看这个浏览器记着的
    useEffect(() => { if (account !== null) void loadMyGames(); }, [account?.id]);   // eslint-disable-line react-hooks/exhaustive-deps
    const mine = account !== null && myList?.ok === true
        ? myList.data.games
            .filter((g) => g.outcome.status === "playing" && g.abandonedAt === null && !g.hidden)
            .sort((a, b) => (b.lastMoveAt ?? b.createdAt).localeCompare(a.lastMoveAt ?? a.createdAt))
            .slice(0, 5)
        : null;
    const recent = account === null ? recentSeats() : [];
    const hasRecent = mine !== null ? mine.length > 0 : recent.length > 0;
    // 正在进行的对局（M8-4）：自己坐着的局不列在这里（它在"回到房间"里）
    const live = useLobby(account?.id ?? null).filter((g) => !g.mine);
    const hasSide = hasRecent || live.length > 0;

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

                <div className={hasSide ? "home-lower" : "home-lower home-lower-single"}>
                    {hasSide && (
                        <div className="home-side">
                            {mine !== null ? mine.length > 0 && <MyRecentRooms games={mine} /> : recent.length > 0 && <RecentRooms seats={recent} />}
                            {live.length > 0 && <LiveGames games={live} />}
                        </div>
                    )}
                    <Updates />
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

// ---------- 回到房间 ----------

function RecentRooms({ seats }: { seats: SavedSeat[] }) {
    const joining = useOnline((s) => s.joining);
    const room = useOnline((s) => s.room);
    const rejoin = (seat: SavedSeat) => {
        // 已经连着这个房间（比如开局前出来翻了翻图鉴）：直接回去
        if (room?.roomId === seat.code) navigate({ name: "room", code: seat.code });
        else void rejoinRoom(seat);
    };
    return (
        <section className="home-block home-recent" aria-labelledby="home-recent-title">
            <h2 id="home-recent-title" className="home-heading">回到房间</h2>
            <ul className="home-rows">
                {seats.map((seat) => (
                    <li key={seat.code}>
                        <b className="home-code">{seat.code}</b>
                        <span>{seat.nickname}{room?.roomId === seat.code && <em>连着</em>}</span>
                        <button type="button" className="ui-btn ui-btn-sm" disabled={joining} onClick={() => rejoin(seat)}>回到房间</button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** 登录了：我没打完的局（服务器上的，最近的 5 局）。"轮到你"的标出来 */
function MyRecentRooms({ games }: { games: MyGame[] }) {
    const joining = useOnline((s) => s.joining);
    const room = useOnline((s) => s.room);
    return (
        <section className="home-block home-recent" aria-labelledby="home-recent-title">
            <h2 id="home-recent-title" className="home-heading">回到房间 <a className="home-heading-link" href={href({ name: "games" })}>我的对局 →</a></h2>
            <ul className="home-rows">
                {games.map((g) => {
                    const others = g.seats.filter((s) => s.seat !== g.mySeat).map((s) => s.nickname).join("、");
                    return (
                        <li key={g.code}>
                            <b className="home-code">{g.code}</b>
                            <span>
                                {g.outcome.round === 0 ? "开局设置" : `第 ${g.outcome.round} 轮`}{others && ` · 和${others}`}
                                {g.outcome.active === g.mySeat && <em>轮到你</em>}
                                {room?.roomId === g.code && <em>连着</em>}
                            </span>
                            <button
                                type="button" className="ui-btn ui-btn-sm" disabled={joining}
                                onClick={() => (room?.roomId === g.code ? navigate({ name: "room", code: g.code }) : void continueGame(g.code))}
                            >
                                回到房间
                            </button>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

// ---------- 正在进行的对局（M8-4） ----------

/** 多久问一次服务器 */
const LOBBY_EVERY_MS = 10_000;

/**
 * 现在开着、正在打的对局：登录了才问（accountId 是 null 就不问），每 10 秒问一次；页面切到后台时不问，切回来马上问一次。
 * 不让旁观的局服务器只发给管理员和座位上的人
 */
function useLobby(accountId: string | null): LobbyGame[] {
    const [games, setGames] = useState<LobbyGame[]>([]);
    useEffect(() => {
        if (accountId === null) {
            setGames([]);
            return;
        }
        let alive = true;
        const load = async () => {
            if (document.hidden) return;
            const fetched = await fetchLobby();
            if (!alive || !fetched.ok) return;
            for (const g of fetched.data.games) for (const p of g.players) learnFactionName(p.faction, p.factionName);
            setGames(fetched.data.games);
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
    return games;
}

/** 派系的名字；服务器没发名字、这个浏览器也不认识的自制派系写"自制派系" */
function liveFaction(id: NonNullable<LobbyGame["players"][number]["faction"]>): string {
    const name = factionName(id);
    return name === id ? "自制派系" : name;
}

function LiveGames({ games }: { games: LobbyGame[] }) {
    const joining = useOnline((s) => s.joining);
    const room = useOnline((s) => s.room);
    return (
        <section className="home-block home-live" aria-labelledby="home-live-title">
            <h2 id="home-live-title" className="home-heading">正在进行的对局</h2>
            <ul className="home-rows">
                {games.map((g) => (
                    <li key={g.code}>
                        <b className="home-code">{g.code}</b>
                        <span className="home-live-info">
                            <span title={g.players.map((p) => `${p.nickname}${p.faction ? `（${liveFaction(p.faction)}）` : ""}`).join("、")}>
                                {g.players.map((p) => `${p.nickname}${p.faction ? `（${liveFaction(p.faction)}）` : ""}`).join("、")}
                            </span>
                            <small>
                                {g.round === 0 ? "开局设置" : `第 ${g.round} 轮`}
                                {g.spectators > 0 && ` · ${g.spectators} 人在看`}
                                {!g.allowSpectate && <em className="home-live-locked" title="房主关了旁观：只有管理员看得到这一行、进得去">不让旁观</em>}
                                {room?.roomId === g.code && <em>连着</em>}
                            </small>
                        </span>
                        <button
                            type="button" className="ui-btn ui-btn-sm" disabled={joining}
                            onClick={() => (room?.roomId === g.code ? navigate({ name: "room", code: g.code }) : void spectateRoom(g.code))}
                        >
                            旁观
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}

// ---------- 更新：只显示最近一天 ----------

/** 最近一天先显示几条，多的点"还有 N 条"展开 */
const ITEMS_SHOWN = 4;

/** "12-10" → "12月10日" */
function dayLabel(date: string) {
    const [m, d] = date.split("-").map(Number);
    return m && d ? `${m}月${d}日` : date;
}

/** 一条更新拆成"标题"和"后面的话"：在第一个冒号或括号前断开；太长就不拆 */
function splitUpdate(text: string): [string, string] {
    const at = text.search(/[：（]/);
    if (at <= 0 || at > 40) return ["", text];
    return [text.slice(0, at), text.slice(at)];
}

/** updates.ts 里新的写在最上面：第一条的日期就是最近一天 */
function Updates() {
    const date = UPDATES[0]?.date;
    const items = UPDATES.filter((u) => u.date === date).map((u) => u.text);
    const [all, setAll] = useState(false);
    const [open, setOpen] = useState<Set<string>>(new Set());
    if (date === undefined) return null;
    const toggle = (text: string) => setOpen((s) => {
        const next = new Set(s);
        if (next.has(text)) next.delete(text);
        else next.add(text);
        return next;
    });
    const shown = all ? items : items.slice(0, ITEMS_SHOWN);

    return (
        <section className="home-block home-updates" aria-labelledby="home-updates-title">
            <h2 id="home-updates-title" className="home-heading">更新<time>{dayLabel(date)}</time></h2>
            <ul className="home-update-list">
                {shown.map((text) => {
                    const [title, rest] = splitUpdate(text);
                    const isOpen = open.has(text);
                    return (
                        <li key={text}>
                            <button type="button" className={isOpen ? "home-update open" : "home-update"} aria-expanded={isOpen} onClick={() => toggle(text)}>
                                {title && <b>{title}</b>}{rest}
                            </button>
                        </li>
                    );
                })}
            </ul>
            {items.length > ITEMS_SHOWN && (
                <button type="button" className="home-more" onClick={() => setAll((v) => !v)}>
                    {all ? "收起" : `还有 ${items.length - ITEMS_SHOWN} 条`}
                </button>
            )}
        </section>
    );
}

// ---------- 测试群 ----------

/** 测试群（标题下面）：QQ 群的二维码、群号（点了复制）、手机上直接打开 QQ 的加群链接（电脑上扫码，不显示这个按钮） */
const QQ_GROUP = { name: "大创aoi测试群", number: "2169073891", link: "https://qm.qq.com/q/O8KLyl9d6e" };
const GITHUB_URL = "https://github.com/tangqiuyuan724/Age_of_Innovation";

function TestGroup() {
    const [copied, setCopied] = useState(false);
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
            <section className="home-qq" aria-label="测试群">
                <img src={qqGroupQr} alt={`QQ 群「${QQ_GROUP.name}」的二维码`} width={96} height={96} />
                <div className="home-qq-info">
                    <p className="home-qq-title">加入测试群「{QQ_GROUP.name}」，获取邀请码</p>
                    <p className="home-qq-number">
                        QQ 群号 <span className="num">{QQ_GROUP.number}</span>
                        <button type="button" className="ui-btn ui-btn-sm" onClick={() => void copy()}>{copied ? "已复制" : "复制"}</button>
                        <a className="ui-btn ui-btn-sm home-qq-link" href={QQ_GROUP.link} target="_blank" rel="noreferrer">打开 QQ 加群</a>
                    </p>
                    <p className="home-qq-note">遇到 bug、想要的功能都可以在群里说。</p>
                </div>
            </section>
            <p className="home-github">
                <span>GitHub</span>
                <a href={GITHUB_URL} target="_blank" rel="noreferrer">{GITHUB_URL}</a>
            </p>
        </>
    );
}
