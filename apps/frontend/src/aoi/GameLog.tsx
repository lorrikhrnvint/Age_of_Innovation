import type { GameEvent, GameState, Move, Seat } from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import { describeEvent, describeMove, type Namer } from "./describe.ts";

/** 日志里的一条：谁执行了什么指令，引擎说发生了什么 */
export interface LogEntry {
    seat: Seat;
    move: Move;
    events: GameEvent[];
    /** 联机时房间按这个人的设置替他走的（自动吸能）：日志里标"自动" */
    auto?: true;
    /** 超时后房主指派 AI 接替执行的这一步：日志里标"AI 接替" */
    takeover?: true;
    /** 由 AI 替该玩家执行的这一步（自动替我走 / 托管）：日志里标"AI 替走" */
    aiPlay?: true;
    /** 这一步什么时候走的（ISO）。有就在这一步右边写出来；没有（比如很早以前的本地试玩存档）就不写 */
    at?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** 日志里写的时间：今天的写 "18:05"，以前的写 "12-16 18:05"（按你电脑的时区） */
function logTime(iso: string): { text: string; full: string } | null {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const md = `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const today = new Date();
    const sameDay = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
    return { text: sameDay ? hm : `${md} ${hm}`, full: `${d.getFullYear()}-${md} ${hm}:${pad(d.getSeconds())}` };
}

/** 日志：最新的一步在最上面。每一步下面列出引擎返回的事件 */
export function GameLog({ entries, state, namer }: { entries: LogEntry[]; state: GameState; namer: Namer }) {
    if (entries.length === 0) return <p className="muted">还没有人行动。</p>;
    const color = (seat: Seat) => {
        const p = state.players[seat];
        return p ? TERRAIN_COLOR[p.homeTerrain] : "var(--muted)";
    };
    return (
        <ol className="log" reversed>
            {entries.map((e, i) => ({ e, i })).reverse().map(({ e, i }) => (
                <li key={i} style={{ ["--seat-color" as string]: color(e.seat) }}>
                    <p>
                        <span className="log-step num">{i + 1}</span>
                        <strong>{namer.name(e.seat)}</strong>
                        {e.auto && <em className="log-auto" title="按这个人设的“自动吸能”替他回应的">自动</em>}
                        {e.takeover && <em className="log-auto log-takeover" title="玩家超时后由房主指派 AI 接替执行的这一步">AI 接替</em>}
                        {e.aiPlay && <em className="log-auto log-ai-play" title="由 AI 替该玩家执行的这一步（自动替我走 / 托管）">AI 替走</em>}
                        {"　"}{describeMove(e.move, namer, state.players[e.seat]?.free?.resources === true, e.events)}
                        <LogTime at={e.at} />
                    </p>
                    {e.events.length > 0 && (
                        <ul>
                            {e.events.map((ev, k) => <li key={k}>{describeEvent(ev, namer)}</li>)}
                        </ul>
                    )}
                </li>
            ))}
        </ol>
    );
}

/** 一步右边的时间；鼠标停上去看到秒 */
function LogTime({ at }: { at?: string }) {
    const t = at ? logTime(at) : null;
    return t === null ? null : <time className="log-time num" dateTime={at} title={t.full}>{t.text}</time>;
}
