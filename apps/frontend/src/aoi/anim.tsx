// 动画用到的几个小工具。
// 思路都一样：记住上一次的游戏状态（或者上一次的数字），和这一次比，变了的地方才播动画。
// 第一次显示（刚打开页面、刚进房间）没有"上一次"，什么都不播。
// 系统设置里开了"减少动态效果"时，CSS 动画在 aoi.css 末尾统一关掉；这里的数字滚动也直接跳到新值。
import { useEffect, useMemo, useRef, useState } from "react";
import type { GameState, HexId } from "@aoi/engine/aoi";
import { beansOfState, seerOfHex, towersOfState } from "@aoi/community";

function reducedMotion(): boolean {
    return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/** 上一次渲染时的值（第一次是 undefined） */
export function usePrevious<T>(value: T): T | undefined {
    const ref = useRef<T | undefined>(undefined);
    useEffect(() => {
        ref.current = value;
    }, [value]);
    return ref.current;
}

/**
 * 这一步里地形或建筑变了的格子（改造、建造、升级、放附楼……）。地图上这些格子闪一下，新建筑从上面落下来。
 * 一下子变了很多格（开新局、读档、换了一局）不算，免得满地图乱闪
 */
export function useChangedHexes(state: GameState): Set<HexId> {
    const prevRef = useRef<GameState | null>(null);
    const changed = useMemo(() => {
        const prev = prevRef.current;
        const out = new Set<HexId>();
        if (prev === null || prev === state) return out;
        for (const id of Object.keys(state.hexes) as HexId[]) {
            const a = prev.hexes[id], b = state.hexes[id];
            if (!a || !b) continue;
            const sa = a.structure, sb = b.structure;
            const structureChanged = (sa === null) !== (sb === null)
                || (sa !== null && sb !== null && (sa.type !== sb.type || sa.owner !== sb.owner || sa.annex !== sb.annex));
            const s2a = a.second, s2b = b.second;
            const secondChanged = (s2a === undefined) !== (s2b === undefined)
                || (s2a !== undefined && s2b !== undefined && (s2a.type !== s2b.type || s2a.owner !== s2b.owner || s2a.outpost !== s2b.outpost));
            if (a.terrain !== b.terrain || structureChanged || secondChanged || a.chrono !== b.chrono || a.travel !== b.travel || seerOfHex(prev, id) !== seerOfHex(state, id)) out.add(id);
        }
        // 机械师的河流塔、武僧/双子精灵的能量豆变化时也标出来播落子动画
        const prevTowers = new Set(towersOfState(prev).map((t) => `${t.seat}:${t.hex}`));
        for (const t of towersOfState(state)) if (!prevTowers.has(`${t.seat}:${t.hex}`)) out.add(t.hex);
        const prevBeans = new Set(beansOfState(prev).map((b) => `${b.seat}:${b.hex}`));
        for (const b of beansOfState(state)) if (!prevBeans.has(`${b.seat}:${b.hex}`)) out.add(b.hex);
        return out.size > 6 ? new Set<HexId>() : out;
    }, [state]);
    useEffect(() => {
        prevRef.current = state;
    }, [state]);
    return changed;
}

/**
 * 会"滚动"的数字：变了以后在 0.45 秒里从旧值数到新值，旁边飘起一个 +3 / -2。
 * 玩家卡片上的分数、资源用这个
 */
export function AnimatedNumber({ value }: { value: number }) {
    const [shown, setShown] = useState(value);
    const [delta, setDelta] = useState<{ d: number; key: number } | null>(null);
    const prev = useRef(value);

    useEffect(() => {
        const from = prev.current;
        prev.current = value;
        if (from === value) return;
        setDelta({ d: value - from, key: performance.now() });
        if (reducedMotion()) {
            setShown(value);
            return;
        }
        const t0 = performance.now();
        const duration = 450;
        let frame = 0;
        const step = (t: number) => {
            const f = Math.min(1, (t - t0) / duration);
            const eased = 1 - (1 - f) ** 3; // 先快后慢
            setShown(Math.round(from + (value - from) * eased));
            if (f < 1) frame = requestAnimationFrame(step);
        };
        frame = requestAnimationFrame(step);
        // 动画还没播完数字又变了：停掉这一次，下一次从当前的新值开始
        return () => cancelAnimationFrame(frame);
    }, [value]);

    return (
        <span className="anum">
            {shown}
            {delta && (
                <i key={delta.key} className={delta.d > 0 ? "anum-delta anum-up" : "anum-delta anum-down"} aria-hidden onAnimationEnd={() => setDelta(null)}>
                    {delta.d > 0 ? `+${delta.d}` : delta.d}
                </i>
            )}
        </span>
    );
}
