import "../styles/site.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useOnline } from "../net.ts";
import { NAV_ITEMS } from "./nav.ts";
import { NICKNAME_MAX, askName, askNameOnFirstVisit, closeNameDialog, setNickname, useProfile } from "./profile.ts";
import { href, useRoute } from "./router.ts";

/**
 * 除了游戏桌面以外的页面都套在这个外壳里：上面一条导航栏（品牌、几页、右边是名字），下面是页面内容。
 * 游戏桌面要占满整个屏幕，不套外壳。bleed：页面内容贴着两边（首页的横幅），边距由页面自己加
 */
export function Shell({ children, wide = false, bleed = false }: { children: ReactNode; wide?: boolean; bleed?: boolean }) {
    const route = useRoute();
    const nickname = useProfile((s) => s.nickname);
    const room = useOnline((s) => s.room);

    useEffect(askNameOnFirstVisit, []);

    return (
        <div className="site">
            <div className="site-bg" aria-hidden />
            <header className="site-nav">
                <a className="site-brand" href={href({ name: "home" })}>
                    <span className="site-brand-mark" aria-hidden />
                    大创造时代
                </a>
                <nav className="site-links" aria-label="页面">
                    {NAV_ITEMS.map((item) => {
                        const on = item.active.includes(route.name);
                        return item.soon ? (
                            <span key={item.label} className="site-link site-link-soon" title="还没做，以后加">{item.label}</span>
                        ) : (
                            <a key={item.label} className={on ? "site-link site-link-on" : "site-link"} href={href(item.route)} aria-current={on ? "page" : undefined}>
                                {item.label}
                            </a>
                        );
                    })}
                </nav>
                <div className="site-nav-right">
                    {/* 人在房间里、却在看别的页面（比如开局前去翻图鉴）：一键回去 */}
                    {room && !(route.name === "room" && route.code === room.roomId) && (
                        <a className="site-room-chip" href={href({ name: "room", code: room.roomId })}>
                            <i className="site-dot" aria-hidden />房间 {room.roomId}<span>回去 →</span>
                        </a>
                    )}
                    <button type="button" className="site-name" onClick={askName} title="改名字">
                        <i aria-hidden>{nickname ? nickname.slice(0, 1) : "?"}</i>
                        {nickname || "起个名字"}
                        <small>{nickname ? "改名" : ""}</small>
                    </button>
                </div>
            </header>
            <main className={bleed ? "site-main site-main-bleed" : wide ? "site-main site-main-wide" : "site-main"}>{children}</main>
            <NameDialog />
        </div>
    );
}

/** 起名字 / 改名字的小框 */
function NameDialog() {
    const asking = useProfile((s) => s.asking);
    const nickname = useProfile((s) => s.nickname);
    const pending = useProfile((s) => s.then !== null);
    const [value, setValue] = useState(nickname);
    const dialog = useRef<HTMLDialogElement>(null);

    // 用浏览器自带的 <dialog>：showModal() 打开时背景盖一层、焦点留在框里、按 Esc 关上
    useEffect(() => {
        const d = dialog.current;
        if (!d) return;
        if (asking && !d.open) {
            setValue(nickname);
            d.showModal();
        }
        if (!asking && d.open) d.close();
    }, [asking, nickname]);

    const first = nickname === "";
    return (
        <dialog ref={dialog} className="site-dialog name-dialog" onCancel={(e) => { e.preventDefault(); closeNameDialog(); }}>
            <form method="dialog" onSubmit={(e) => { e.preventDefault(); setNickname(value); }}>
                <h2>{first ? "欢迎来到大创造时代" : "改名字"}</h2>
                <p className="muted">{first ? "起个名字，桌上的朋友看到的就是它。以后点右上角可以改。" : "大家在桌上看到的就是这个名字。已经在桌上的房间里不会变。"}</p>
                <input
                    className="field-input" autoFocus value={value} maxLength={NICKNAME_MAX}
                    onChange={(e) => setValue(e.target.value)} aria-label="名字"
                />
                <div className="dialog-actions">
                    <button type="button" className="ui-btn ui-btn-quiet" onClick={closeNameDialog}>{first && !pending ? "先逛逛" : "取消"}</button>
                    <button type="submit" className="ui-btn ui-btn-primary" disabled={value.trim() === ""}>{pending ? "好，继续" : "保存"}</button>
                </div>
            </form>
        </dialog>
    );
}
