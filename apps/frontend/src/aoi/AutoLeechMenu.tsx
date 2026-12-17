import { useEffect, useRef, useState } from "react";
import { useAccount } from "../app/account.ts";
import { LEECH_ALWAYS, autoLeechLabel, loadPrefs, saveAutoLeech, usePrefs, type AutoLeech } from "../app/prefs.ts";
import { recheckAuto } from "../net.ts";

/** 能拿几点以内自动吸：关、2～5 点、都吸（1 点不用付分，本来就自动给，不用列） */
const UP_TO: [number, string][] = [[0, "关"], [2, "2 点"], [3, "3 点"], [4, "4 点"], [5, "5 点"], [LEECH_ALWAYS, "都吸"]];

/** 没读到设置时按钮上先当作关着 */
const OFF: AutoLeech = { upTo: 0, over: "ask", lastRound: true };

/** 面板上那一句：现在这样设，会怎么回应 */
function explain(s: AutoLeech): string {
    if (s.upTo <= 0) return "关着：每次吸不吸都自己点（只拿 1 点的不用问）";
    const over = s.over === "decline" ? "自动不吸" : "留给你自己点";
    if (s.upTo >= LEECH_ALWAYS) return s.lastRound ? `不管几点都吸（第 6 轮你 pass 以后${over}）` : "不管几点都吸";
    return `能拿 ${s.upTo} 点以内（最多付 ${s.upTo - 1} 分）自动吸；更多的${over}`;
}

/**
 * 联机对局顶栏上的"自动吸能"（OnlinePlay 里坐着的人才有）：点开一个小面板设阈值。
 * 设置存在账户上（app/prefs.ts），改了马上存，再通知房间按新设置看一遍（net.ts 的 recheckAuto）：
 * 正等着你回应的吸能会马上按新设置处理。真正替你回应的是服务器（backend rooms/autoLeech.ts），你关了网页也照样
 */
export function AutoLeechMenu() {
    const account = useAccount((s) => s.account);
    const prefs = usePrefs((s) => s.prefs);
    const saving = usePrefs((s) => s.saving);
    const error = usePrefs((s) => s.error);
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLSpanElement>(null);

    useEffect(() => { if (account !== null) void loadPrefs(account.id); }, [account?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

    // 点到面板外面、按 Esc：收起
    useEffect(() => {
        if (!open) return;
        const close = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener("pointerdown", close);
        document.addEventListener("keydown", close);
        return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
    }, [open]);

    const s = prefs?.autoLeech ?? OFF;
    const on = s.upTo > 0;
    const change = (patch: Partial<AutoLeech>) => void saveAutoLeech({ ...s, ...patch }, () => void recheckAuto());

    return (
        <span className="autoleech" ref={box}>
            <button
                type="button" className={on ? "btn btn-quiet autoleech-on" : "btn btn-quiet"} aria-expanded={open}
                disabled={account === null}
                title={account === null ? "登录以后才能设" : `自动吸能：${explain(s)}`}
                onClick={() => setOpen(!open)}
            >
                自动吸能：{autoLeechLabel(prefs?.autoLeech)}
            </button>
            {open && (
                <span className="popover autoleech-panel" role="dialog" aria-label="自动吸能">
                    <b className="popover-title">自动吸能</b>
                    <span className="autoleech-note">别人建造、升级挨着你的时候，房间按这里替你回应。拿 N 点能量付 N−1 分。</span>

                    <span className="autoleech-label">能拿几点以内自动吸</span>
                    <span className="seg autoleech-seg" role="radiogroup" aria-label="能拿几点以内自动吸">
                        {UP_TO.map(([v, label]) => (
                            <button key={v} type="button" role="radio" aria-checked={s.upTo === v} className={s.upTo === v ? "seg-on" : undefined} onClick={() => change({ upTo: v })}>
                                {label}
                            </button>
                        ))}
                    </span>

                    <span className="autoleech-label">超过的</span>
                    <span className="seg autoleech-seg" role="radiogroup" aria-label="超过的怎么办" aria-disabled={!on}>
                        {([["ask", "问我"], ["decline", "不吸"]] as const).map(([v, label]) => (
                            <button key={v} type="button" role="radio" disabled={!on} aria-checked={s.over === v} className={s.over === v ? "seg-on" : undefined} onClick={() => change({ over: v })}>
                                {label}
                            </button>
                        ))}
                    </span>

                    <label className="autoleech-check">
                        <input type="checkbox" checked={s.lastRound} disabled={!on} onChange={(e) => change({ lastRound: e.target.checked })} />
                        第 6 轮我 pass 以后不自动吸（按“超过的”办）
                    </label>

                    <span className="autoleech-explain">{explain(s)}</span>
                    <span className={error !== null ? "autoleech-foot autoleech-error" : "autoleech-foot"} role="status">
                        {error ?? (saving ? "正在存…" : "存在你的账户里：每一局、换设备都按这个来；你没开着网页也照样替你回应")}
                    </span>
                </span>
            )}
        </span>
    );
}
