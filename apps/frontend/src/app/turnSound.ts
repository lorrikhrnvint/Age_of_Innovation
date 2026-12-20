// 联机房间的"轮到自己时提示音"开关：存在这个浏览器里（localStorage），默认关。
// 用浏览器自带的 Web Audio 合成两声短促清脆的双音提示（不用额外下载音频文件，切到别的标签页也能响）。
import { useEffect, useRef } from "react";
import { create } from "zustand";

const KEY = "aoi.turnSound";

function load(): boolean {
    try {
        return localStorage.getItem(KEY) === "1";
    } catch {
        return false;
    }
}

function save(on: boolean) {
    try {
        if (on) localStorage.setItem(KEY, "1");
        else localStorage.removeItem(KEY);
    } catch { /* 浏览器不让存也不影响当场用 */ }
}

interface TurnSoundState {
    on: boolean;
}

export const useTurnSound = create<TurnSoundState>(() => ({ on: load() }));

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (audioCtx !== null) return audioCtx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
        audioCtx = new Ctor();
        return audioCtx;
    } catch {
        return null;
    }
}

/** 趁用户点击页面时把挂起的 AudioContext 唤醒（刷新页面后浏览器要求先有一次交互才允许出声） */
export function unlockTurnSound() {
    const ctx = getAudioContext();
    if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => {});
}

function scheduleNotes(ctx: AudioContext) {
    const now = ctx.currentTime;
    const notes: [freq: number, start: number, duration: number, peak: number][] = [
        [659.25, 0, 0.22, 0.15],     // E5
        [880, 0.11, 0.32, 0.18],     // A5
    ];
    for (const [freq, offset, duration, peak] of notes) {
        const t0 = now + offset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "triangle";
        osc.frequency.setValueAtTime(freq, t0);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(peak, t0 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + duration + 0.02);
    }
}

/** 播一声简短的双音提示音 */
export function playTurnSound() {
    const ctx = getAudioContext();
    if (!ctx) return;
    try {
        if (ctx.state === "suspended") {
            void ctx.resume().then(() => {
                if (ctx.state === "running") scheduleNotes(ctx);
            }).catch(() => {});
            return;
        }
        scheduleNotes(ctx);
    } catch { /* 某些受限环境禁了音频时不报错 */ }
}

/** 改提示音开关。打开时顺便唤醒音频并响一声，让玩家确认浏览器有声音 */
export function setTurnSound(on: boolean) {
    useTurnSound.setState({ on });
    save(on);
    if (on) playTurnSound();
}

export function toggleTurnSound() {
    setTurnSound(!useTurnSound.getState().on);
}

/** 对局里看着"是不是轮到我"：从没轮到变成轮到我时，如果开着开关就响一声 */
export function useTurnAlertSound(myTurn: boolean, enabled: boolean) {
    const wasMyTurn = useRef(false);

    useEffect(() => {
        if (!enabled) return;
        const unlock = () => unlockTurnSound();
        window.addEventListener("pointerdown", unlock, { once: true, passive: true });
        window.addEventListener("keydown", unlock, { once: true });
        return () => {
            window.removeEventListener("pointerdown", unlock);
            window.removeEventListener("keydown", unlock);
        };
    }, [enabled]);

    useEffect(() => {
        const becameMine = myTurn && !wasMyTurn.current;
        wasMyTurn.current = myTurn;
        if (becameMine && enabled) playTurnSound();
    }, [myTurn, enabled]);
}
