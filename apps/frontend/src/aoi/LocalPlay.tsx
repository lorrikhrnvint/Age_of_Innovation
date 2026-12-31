import "./aoi.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Seat } from "@aoi/engine/aoi";
import {
    LOCAL_AI_OPTIONS, clearNotice, quitLocalGame, sendLocal, setAutoAi, setAutoSpeed, startAuto, stopAuto,
    undoLocal, useLocalGame, type AutoGoal, type AutoSpeed, type LocalAiKind,
} from "./localGame.ts";
import { actingSeat } from "./options.ts";
import { Table } from "./Table.tsx";

/**
 * 本地试玩：一台电脑，大家轮流操作，每一步都由你写的引擎判断和执行。
 * extra：顶栏右边多放的按钮（从派系工坊开的试玩，放"回到派系工坊"）
 */
export function LocalPlay({ extra }: { extra?: ReactNode }) {
    const state = useLocalGame((s) => s.state);
    const names = useLocalGame((s) => s.names);
    const steps = useLocalGame((s) => s.steps);
    const notice = useLocalGame((s) => s.notice);
    const auto = useLocalGame((s) => s.auto);

    // 还没开局时的开始页在 pages/LocalPage.tsx
    if (state === null) return null;

    const name = (seat: Seat) => names[seat] || `玩家${seat + 1}`;
    // 该谁操作就以谁的身份操作。正常不会出现"没有人该操作"，万一出现就停在行动顺序第一个人
    const me = actingSeat(state) ?? state.turnOrder[0];

    return (
        <Table
            state={state}
            name={name}
            me={me}
            send={sendLocal}
            log={steps}
            notice={notice}
            onCloseNotice={clearNotice}
            tools={
                <>
                    {/* 正在自动替我走的时候，"停止自动走"、速度和换 AI 挪到撤销前面 */}
                    {auto !== null && <AutoPlay ended={state.phase === "ended"} />}
                    <button type="button" className="btn btn-icon" title="撤销一步" disabled={steps.length === 0 || auto !== null} onClick={undoLocal}>↶ 撤销</button>
                </>
            }
            more={
                <>
                    {auto === null && <AutoPlay ended={state.phase === "ended"} />}
                    {extra}
                    <button type="button" className="btn btn-quiet" onClick={quitLocalGame}>结束试玩</button>
                </>
            }
        />
    );
}

const AUTO_SPEED_LABEL: [AutoSpeed, string][] = [["slow", "慢"], ["normal", "中"], ["fast", "快"]];

/** 速度：慢 / 中 / 快，三个小按钮 */
function SpeedPicker() {
    const speed = useLocalGame((s) => s.autoSpeed);
    return (
        <span className="seg autoplay-speed" role="radiogroup" aria-label="自动走的速度">
            {AUTO_SPEED_LABEL.map(([k, label]) => (
                <button key={k} type="button" role="radio" aria-checked={speed === k} className={speed === k ? "seg-on" : undefined}
                    title={k === "slow" ? "每步停 0.9 秒，看得清每一步" : k === "normal" ? "每步停 0.4 秒" : "很快，用来跳到后面的局面"}
                    onClick={() => setAutoSpeed(k)}>
                    {label}
                </button>
            ))}
        </span>
    );
}

const AUTO_GOALS: { goal: AutoGoal; label: string }[] = [
    { goal: "step", label: "走一步" },
    { goal: "round", label: "走到下一轮" },
    { goal: "end", label: "走到游戏结束" },
];

/**
 * 本地试玩「自动替我走」：由玩家选择 AI（AI+ / NN-Base）与速度，按目标（走一步 / 走到下一轮 / 走到游戏结束）代走。
 * 走的每一步和手动走的一样记进日志、能撤销、会存档。运行中可一键停下或随时切换 AI
 */
function AutoPlay({ ended }: { ended: boolean }) {
    const auto = useLocalGame((s) => s.auto);
    const savedAi = useLocalGame((s) => s.autoAi);
    const [open, setOpen] = useState(false);
    // 菜单打开时：点到菜单外面、按 Esc 就关上
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!open) return;
        const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
        document.addEventListener("pointerdown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const selectedAi: LocalAiKind = auto?.kind ?? savedAi;
    const currentShort = LOCAL_AI_OPTIONS.find((o) => o.id === selectedAi)?.short ?? "AI+";

    if (auto !== null) {
        return (
            <span className="autoplay autoplay-on" ref={ref}>
                <SpeedPicker />
                <button
                    type="button" className="btn btn-quiet autoplay-running"
                    title={`正在由 ${currentShort} 自动替你走，点一下立即停下`}
                    onClick={() => { setOpen(false); stopAuto(); }}
                >
                    停止自动走（{currentShort}）<small className="num">已走 {auto.done} 步</small>
                </button>
                <button
                    type="button" className="btn btn-quiet" aria-expanded={open}
                    title="切换自动替你走的 AI 玩家"
                    onClick={() => setOpen(!open)}
                >
                    换 AI ▾
                </button>
                {open && (
                    <span className="popover autoplay-panel online-autoplay-panel" role="dialog" aria-label="切换替你走的 AI 玩家">
                        <b className="popover-title">选择替你走的 AI 玩家</b>
                        <span className="online-autoplay-list" role="menu">
                            {LOCAL_AI_OPTIONS.map((opt) => {
                                const isCurrent = selectedAi === opt.id;
                                return (
                                    <button
                                        key={opt.id} type="button" role="menuitemradio" aria-checked={isCurrent}
                                        disabled={opt.disabled}
                                        title={opt.title}
                                        className={isCurrent ? "online-autoplay-opt on" : "online-autoplay-opt"}
                                        onClick={() => { if (!opt.disabled) { setAutoAi(opt.id); setOpen(false); } }}
                                    >
                                        <span className="online-autoplay-opt-head">
                                            <b>{opt.name}</b>
                                            {isCurrent && <em>当前</em>}
                                        </span>
                                    </button>
                                );
                            })}
                        </span>
                        <button type="button" className="btn btn-quiet online-autoplay-stop" onClick={() => { setOpen(false); stopAuto(); }}>
                            停止自动走
                        </button>
                    </span>
                )}
            </span>
        );
    }

    return (
        <span className="autoplay" ref={ref}>
            <button
                type="button" className="btn btn-quiet" disabled={ended} aria-expanded={open}
                title="选择 AI 玩家自动替当前座位走棋" onClick={() => setOpen(!open)}
            >
                自动替我走 ▾
            </button>
            {open && (
                <span className="popover autoplay-panel online-autoplay-panel local-autoplay-panel" role="dialog" aria-label="自动替我走设置">
                    <b className="popover-title">选择替你走的 AI 玩家</b>
                    <span className="online-autoplay-list" role="radiogroup" aria-label="选择 AI 玩家">
                        {LOCAL_AI_OPTIONS.map((opt) => {
                            const isCurrent = selectedAi === opt.id;
                            return (
                                <button
                                    key={opt.id} type="button" role="radio" aria-checked={isCurrent}
                                    disabled={opt.disabled}
                                    title={opt.title}
                                    className={isCurrent ? "online-autoplay-opt on" : "online-autoplay-opt"}
                                    onClick={() => { if (!opt.disabled) setAutoAi(opt.id); }}
                                >
                                    <span className="online-autoplay-opt-head">
                                        <b>{opt.name}</b>
                                        {isCurrent && <em>已选</em>}
                                    </span>
                                </button>
                            );
                        })}
                    </span>
                    <span className="autoplay-speed-row local-autoplay-speed">速度 <SpeedPicker /></span>
                    <span className="local-autoplay-goals" role="menu" aria-label="自动走到哪里">
                        {AUTO_GOALS.map(({ goal, label }) => (
                            <button
                                key={goal} type="button" role="menuitem" className="btn"
                                onClick={() => { setOpen(false); startAuto(goal, selectedAi); }}
                            >
                                {label}
                            </button>
                        ))}
                    </span>
                </span>
            )}
        </span>
    );
}
