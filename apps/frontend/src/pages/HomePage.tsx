import { useState } from "react";
import "@fontsource/cinzel/latin-700.css";
import "./home.css";
import { Shell } from "../app/Shell.tsx";
import { requireName } from "../app/profile.ts";
import { href, navigate } from "../app/router.ts";
import { assetUrl } from "../aoi/assets.ts";
import { clearError, createRoom, joinRoom, recentSeats, rejoinRoom, useOnline, type SavedSeat } from "../net.ts";
import { UPDATES } from "./updates.ts";
// 二维码图片走 Vite 打包（不放 public/）：打包时重新写出一份带哈希的文件，换了图浏览器也不会用旧缓存
import qqGroupQr from "./qq-group.png";

/**
 * 首页：上面是铺满宽度的版图横幅，左边大标题，右边"开一个房间"的框（创建、房间码加入、和电脑打、本地试玩）；
 * 下面左边是更新（按天分组），右边是回到房间、测试群。手机上一列：横幅、开房间的框、回到房间、更新、测试群
 */
export function HomePage() {
    const joining = useOnline((s) => s.joining);
    const error = useOnline((s) => s.error);
    const recent = recentSeats();

    return (
        <Shell bleed>
            <div className="home">
                <section className="home-hero" style={{ ["--map" as string]: `url(${assetUrl("board", "map")})` }}>
                    <div className="home-hero-copy">
                        <p className="home-wordmark" lang="en">Age of Innovation</p>
                        <h1 className="home-title">大创造时代</h1>
                        <p className="home-sub">和朋友在线打一局神秘大地。2～5 人，没人陪也能和电脑打。</p>
                    </div>

                    <div className="home-console">
                        {(error || joining) && (
                            <p className={error ? "ui-notice ui-notice-error" : "ui-notice"} role={error ? "alert" : "status"}>
                                {error ?? "正在进入房间…"}
                                {error && <button type="button" onClick={clearError} aria-label="关闭提示">×</button>}
                            </p>
                        )}
                        <h2>开一个房间</h2>
                        <p className="home-console-note">开好以后把链接发给朋友，点开就能进来</p>
                        <button type="button" className="ui-btn ui-btn-primary home-create" disabled={joining} onClick={() => requireName((n) => void createRoom(n))}>
                            创建房间
                        </button>

                        <p className="home-or">有房间码</p>
                        <JoinByCode disabled={joining} />

                        <div className="home-others">
                            <button type="button" className="home-other" disabled={joining} onClick={() => requireName((n) => void createRoom(n, true))}>
                                <b>和电脑打</b>
                                <span>先坐一个电脑，进了房间还能多加</span>
                            </button>
                            <a className="home-other" href={href({ name: "local" })}>
                                <b>本地试玩</b>
                                <span>一台电脑轮流操作，测规则用</span>
                            </a>
                        </div>
                    </div>
                </section>

                <div className="home-lower">
                    {recent.length > 0 && <RecentRooms seats={recent} />}
                    <Updates />
                    <TestGroup />
                </div>
            </div>
        </Shell>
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

// ---------- 更新：按天分组 ----------

/** 一次先显示几天；每天先显示几条 */
const DAYS_STEP = 3;
const ITEMS_PER_DAY = 4;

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

function Updates() {
    const days = groupByDay();
    const [shownDays, setShownDays] = useState(DAYS_STEP);
    const [openDays, setOpenDays] = useState<Set<string>>(new Set());
    const [openItems, setOpenItems] = useState<Set<string>>(new Set());
    const toggle = (set: Set<string>, key: string) => {
        const next = new Set(set);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
    };

    return (
        <section className="home-block home-updates" aria-labelledby="home-updates-title">
            <h2 id="home-updates-title" className="home-heading">更新</h2>
            {days.slice(0, shownDays).map(({ date, items }) => {
                const dayOpen = openDays.has(date);
                const shown = dayOpen ? items : items.slice(0, ITEMS_PER_DAY);
                return (
                    <div className="home-day" key={date}>
                        <h3><time>{dayLabel(date)}</time></h3>
                        <ul>
                            {shown.map((text) => {
                                const [title, rest] = splitUpdate(text);
                                const open = openItems.has(text);
                                return (
                                    <li key={text}>
                                        <button type="button" className={open ? "home-update open" : "home-update"} aria-expanded={open} onClick={() => setOpenItems((s) => toggle(s, text))}>
                                            {title && <b>{title}</b>}{rest}
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                        {items.length > ITEMS_PER_DAY && (
                            <button type="button" className="home-more" onClick={() => setOpenDays((s) => toggle(s, date))}>
                                {dayOpen ? "收起" : `这天还有 ${items.length - ITEMS_PER_DAY} 条`}
                            </button>
                        )}
                    </div>
                );
            })}
            {days.length > shownDays && (
                <button type="button" className="ui-btn ui-btn-sm home-earlier" onClick={() => setShownDays((n) => n + DAYS_STEP)}>看更早的</button>
            )}
        </section>
    );
}

function groupByDay() {
    const days: { date: string; items: string[] }[] = [];
    for (const u of UPDATES) {
        const last = days[days.length - 1];
        if (last?.date === u.date) last.items.push(u.text);
        else days.push({ date: u.date, items: [u.text] });
    }
    return days;
}

// ---------- 测试群 ----------

/** 测试群：QQ 群的二维码、群号（点了复制）、手机上直接点的加群链接 */
const QQ_GROUP = { name: "大创aoi测试群", number: "2169073891", link: "https://qm.qq.com/q/O8KLyl9d6e" };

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
        <section className="home-block home-qq" aria-labelledby="home-qq-title">
            <h2 id="home-qq-title" className="home-heading">测试群</h2>
            <div className="home-qq-body">
                <img src={qqGroupQr} alt={`QQ 群「${QQ_GROUP.name}」的二维码`} width={104} height={104} />
                <div>
                    <b>{QQ_GROUP.name}</b>
                    <p className="home-qq-number">
                        群号 <span className="num">{QQ_GROUP.number}</span>
                        <button type="button" className="ui-btn ui-btn-sm" onClick={() => void copy()}>{copied ? "已复制" : "复制"}</button>
                    </p>
                    <p className="muted">遇到 bug、想要的功能都可以在群里说。手机上可以<a href={QQ_GROUP.link} target="_blank" rel="noreferrer">直接点这里加群</a>。</p>
                </div>
            </div>
        </section>
    );
}
