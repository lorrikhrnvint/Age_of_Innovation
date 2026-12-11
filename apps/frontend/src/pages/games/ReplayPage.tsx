import "./games.css";
import { useEffect, useMemo, useState } from "react";
import { applyMove, createGame, validateMove, type GameState, type Seat } from "@aoi/engine/aoi";
import { registerSnapshot } from "../../aoi/customFactions.ts";
import { Shell } from "../../app/Shell.tsx";
import { href } from "../../app/router.ts";
import type { LogEntry } from "../../aoi/GameLog.tsx";
import { RULE_ERROR_TEXT } from "../../aoi/labels.ts";
import { Table } from "../../aoi/Table.tsx";
import { fetchGame, type AdminGame, type Fetched } from "./api.ts";
import { NeedLogin } from "./NeedLogin.tsx";
import { useAccount } from "../../app/account.ts";
import { shortTime } from "./data.ts";

// #/games/房间码：回放一局。
// 从服务器拿这局的开局设置、种子和每一步，在浏览器里用引擎从头重放一遍，把每一步之后的局面都记下来；
// 然后用和对局时同一张桌面（Table，不传 send 就是只读）显示其中一步，下面的按钮、拖动条、键盘换着看。
// 规则改过以后，旧对局重放到某一步现在的引擎会不认：回放就停在那一步之前，并且提示一下。

/** 重放出来的每一步 */
interface Frames {
    game: AdminGame;
    /** states[0] 是开局，states[i] 是走完第 i 步以后 */
    states: GameState[];
    /** steps[i - 1] 是第 i 步：谁、什么指令、引擎说发生了什么（左边日志用） */
    steps: LogEntry[];
    /** 第几步开始不认了（从 1 数）和原因；都认是 null */
    broken: { at: number; reason: string } | null;
    /** 每一轮从哪一帧开始（"上一轮""下一轮"按钮用） */
    roundStarts: number[];
}

function buildFrames(game: AdminGame): Frames {
    // 这局用到的自制派系：记录抄在存档的开局设置里，先登记上
    registerSnapshot(game.options);
    let state = createGame(game.options, game.seed);
    const states = [state];
    const steps: LogEntry[] = [];
    let broken: Frames["broken"] = null;
    for (const [i, { seat, move }] of game.moves.entries()) {
        const error = validateMove(state, seat, move);
        if (error !== null) {
            broken = { at: i + 1, reason: RULE_ERROR_TEXT[error] ?? error };
            break;
        }
        try {
            const { state: next, events } = applyMove(state, seat, move);
            steps.push({ seat, move, events });
            states.push(next);
            state = next;
        } catch (e) {
            broken = { at: i + 1, reason: e instanceof Error ? e.message : String(e) };
            break;
        }
    }
    const roundStarts = states.flatMap((s, i) => (i === 0 || s.round !== states[i - 1].round ? [i] : []));
    return { game, states, steps, broken, roundStarts };
}

type Loaded = { kind: "loading" } | { kind: "failed"; fetched: Fetched<AdminGame> & { ok: false } } | { kind: "error"; message: string } | { kind: "ready"; frames: Frames };

export function ReplayPage({ code }: { code: string }) {
    const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
    // 输了管理密钥以后再要一次
    // 登录、换账户以后重新拉一次
    const attempt = useAccount((s) => s.account?.id ?? "");

    useEffect(() => {
        let alive = true;
        setLoaded({ kind: "loading" });
        void fetchGame(code).then((fetched) => {
            if (!alive) return;
            if (!fetched.ok) return setLoaded({ kind: "failed", fetched });
            try {
                setLoaded({ kind: "ready", frames: buildFrames(fetched.data) });
            } catch (e) {
                // createGame 就失败了（比如这局用的民间派系现在没有了）
                setLoaded({ kind: "error", message: `这局开不起来了：${e instanceof Error ? e.message : String(e)}` });
            }
        });
        return () => { alive = false; };
    }, [code, attempt]);

    if (loaded.kind === "loading") return <div className="loading-root"><p className="loading"><i />正在读 {code} 这一局…</p></div>;
    if (loaded.kind === "failed" && loaded.fetched.needLogin) return <Shell><NeedLogin what="看回放" /></Shell>;
    if (loaded.kind !== "ready") {
        return (
            <Shell>
                <section className="ui-panel empty-page">
                    <h1>回放不了</h1>
                    <p className="muted">{loaded.kind === "failed" ? loaded.fetched.message : loaded.message}</p>
                    <a className="ui-btn" href={href({ name: "games" })}>回对局列表</a>
                </section>
            </Shell>
        );
    }
    return <Replay frames={loaded.frames} />;
}

type Speed = "slow" | "normal" | "fast";
const SPEED_DELAY: Record<Speed, number> = { slow: 1000, normal: 450, fast: 120 };
const SPEED_LABEL: [Speed, string][] = [["slow", "慢"], ["normal", "中"], ["fast", "快"]];

function Replay({ frames }: { frames: Frames }) {
    const { game, states, steps, broken, roundStarts } = frames;
    const last = states.length - 1;
    // 打开时停在最后一步（打完的局直接看到终局计分）；从头看点 ⏮
    const [at, setAt] = useState(last);
    const [playing, setPlaying] = useState(false);
    const [speed, setSpeed] = useState<Speed>("normal");
    const [showBroken, setShowBroken] = useState(true);

    const go = (i: number) => setAt(Math.max(0, Math.min(last, i)));
    // 这一轮从哪开始、下一轮从哪开始
    const roundStart = [...roundStarts].reverse().find((r) => r <= at) ?? 0;
    const prevRound = () => go(at > roundStart ? roundStart : ([...roundStarts].reverse().find((r) => r < roundStart) ?? 0));
    const nextRound = () => go(roundStarts.find((r) => r > at) ?? last);

    // 自动播放：走到最后一步就停
    useEffect(() => {
        if (!playing) return;
        if (at >= last) { setPlaying(false); return; }
        const timer = setTimeout(() => setAt((i) => Math.min(last, i + 1)), SPEED_DELAY[speed]);
        return () => clearTimeout(timer);
    }, [playing, at, speed, last]);

    // 键盘：← → 一步，Shift+← → 一轮，Home / End 开头结尾，空格 播放 / 暂停
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement | null;
            if (t && (t.closest("input, textarea, select, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey)) return;
            if (e.key === "ArrowLeft") { e.preventDefault(); if (e.shiftKey) prevRound(); else go(at - 1); }
            else if (e.key === "ArrowRight") { e.preventDefault(); if (e.shiftKey) nextRound(); else go(at + 1); }
            else if (e.key === "Home") { e.preventDefault(); go(0); }
            else if (e.key === "End") { e.preventDefault(); go(last); }
            else if (e.key === " ") { e.preventDefault(); togglePlay(); }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    const togglePlay = () => {
        if (playing) return setPlaying(false);
        if (at >= last) setAt(0);   // 在最后一步点播放：从头放
        setPlaying(true);
    };

    const names = useMemo(() => new Map(game.seats.map((s) => [s.seat, s.nickname])), [game]);
    const name = (seat: Seat) => names.get(seat) ?? `座位 ${seat + 1}`;
    // "视角"：一开始看谁的玩家板。房主（一般是开房间的人），没有就第一个人；点左边的玩家卡片可以换着看
    const me: Seat = (game.seats.find((s) => s.host) ?? game.seats.find((s) => !s.bot) ?? game.seats[0])?.seat ?? 0;
    const log = useMemo(() => steps.slice(0, at), [steps, at]);

    const notice = broken && showBroken
        ? `这局第 ${broken.at} 步用现在的规则走不通了（${broken.reason}），回放只到第 ${broken.at - 1} 步。后面还有 ${game.moves.length - broken.at + 1} 步看不了`
        : null;

    return (
        <Table
            state={states[at]}
            name={name}
            me={me}
            meLabel="视角"
            log={log}
            notice={notice}
            onCloseNotice={() => setShowBroken(false)}
            lobbyLink={false}
            tools={
                <span className="replay-ctrl" aria-label="回放">
                    <span className="replay-code" title={`开局 ${new Date(game.createdAt).toLocaleString()}`}>回放 {game.code} · {shortTime(game.createdAt)}</span>
                    <button type="button" className="btn btn-icon" title="回到开局（Home）" disabled={at === 0} onClick={() => go(0)}>⏮</button>
                    <button type="button" className="btn btn-icon" title="上一轮（Shift + ←）" disabled={at === 0} onClick={prevRound}>«</button>
                    <button type="button" className="btn btn-icon" title="上一步（←）" disabled={at === 0} onClick={() => go(at - 1)}>‹</button>
                    <button type="button" className="btn replay-play" title="播放 / 暂停（空格）" onClick={togglePlay}>{playing ? "❚❚ 暂停" : "▶ 播放"}</button>
                    <button type="button" className="btn btn-icon" title="下一步（→）" disabled={at === last} onClick={() => go(at + 1)}>›</button>
                    <button type="button" className="btn btn-icon" title="下一轮（Shift + →）" disabled={at === last} onClick={nextRound}>»</button>
                    <button type="button" className="btn btn-icon" title="跳到最后（End）" disabled={at === last} onClick={() => go(last)}>⏭</button>
                    <input
                        className="replay-slider" type="range" min={0} max={last} value={at} aria-label="第几步"
                        onChange={(e) => go(Number(e.target.value))}
                    />
                    <span className="replay-at num" title={broken ? `存档一共 ${game.moves.length} 步，能回放 ${last} 步` : undefined}>
                        {at} / {last}{broken ? "*" : ""}
                    </span>
                    <span className="seg replay-speed" role="radiogroup" aria-label="播放速度">
                        {SPEED_LABEL.map(([k, label]) => (
                            <button key={k} type="button" role="radio" aria-checked={speed === k} className={speed === k ? "seg-on" : undefined} onClick={() => setSpeed(k)}>
                                {label}
                            </button>
                        ))}
                    </span>
                </span>
            }
            more={<a className="btn btn-quiet" href={href({ name: "games" })}>← 对局列表</a>}
        />
    );
}
