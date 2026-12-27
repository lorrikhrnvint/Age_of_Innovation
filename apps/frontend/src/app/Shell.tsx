import "../styles/site.css";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useOnline } from "../net.ts";
import { NAV_ITEMS } from "./nav.ts";
import { NICKNAME_MAX, askName, askNameOnFirstVisit, closeNameDialog, setNickname, useProfile } from "./profile.ts";
import { href, navigate, useRoute } from "./router.ts";
import { logout, openAccountDialog, useAccount, type AccountView } from "./account.ts";
import { AccountDialog } from "./AccountDialog.tsx";
import { useAdminFeedbackNews, useFeedbackNews } from "./feedbackNews.ts";
import { useProposalNews } from "./proposalNews.ts";
import { ShellThemeSwitch, WinterSnow } from "./WinterTheme.tsx";

/**
 * 除了游戏桌面以外的页面都套在这个外壳里：上面一条导航栏（品牌、几页、右边是名字），下面是页面内容。
 * 游戏桌面要占满整个屏幕，不套外壳。bleed：页面内容贴着两边（首页的横幅），边距由页面自己加
 */
export function Shell({ children, wide = false, bleed = false }: { children: ReactNode; wide?: boolean; bleed?: boolean }) {
    const route = useRoute();
    const nickname = useProfile((s) => s.nickname);
    const room = useOnline((s) => s.room);
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);

    useEffect(askNameOnFirstVisit, []);

    return (
        <div className="site">
            <div className="site-bg" aria-hidden />
            <WinterSnow />
            <header className="site-nav">
                <a className="site-brand" href={href({ name: "home" })}>
                    <span className="site-brand-mark" aria-hidden />
                    大创造时代
                    <span className="site-winter-pill" aria-hidden>❅ 初雪晴空</span>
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
                    <ShellThemeSwitch />
                    {/* 人在房间里、却在看别的页面（比如开局前去翻图鉴）：一键回去 */}
                    {room && !(route.name === "room" && route.code === room.roomId) && (
                        <a className="site-room-chip" href={href({ name: "room", code: room.roomId })}>
                            <i className="site-dot" aria-hidden />房间 {room.roomId}<span>回去 →</span>
                        </a>
                    )}
                    {account !== null ? <AccountMenu account={account} /> : !checking && (
                        <>
                            <button type="button" className="site-name" onClick={askName} title="没登录时桌上用的名字">
                                <i aria-hidden>{nickname ? [...nickname][0] : "?"}</i>
                                {nickname || "起个名字"}
                                <small>{nickname ? "改名" : ""}</small>
                            </button>
                            <button type="button" className="ui-btn ui-btn-primary site-login" onClick={() => openAccountDialog("login")}>登录</button>
                        </>
                    )}
                </div>
            </header>
            {account?.mustChangePassword === true && route.name !== "account" && (
                <div className="ui-notice ui-notice-error site-banner">
                    管理员给你重置过密码，先去改一个自己的密码。
                    <a className="ui-btn" href={href({ name: "account" })}>去改密码</a>
                </div>
            )}
            <main className={bleed ? "site-main site-main-bleed" : wide ? "site-main site-main-wide" : "site-main"}>{children}</main>
            <NameDialog />
            <AccountDialog />
        </div>
    );
}

/** 登录以后右上角：点昵称打开一个小菜单 */
function AccountMenu({ account }: { account: AccountView }) {
    const [open, setOpen] = useState(false);
    const box = useRef<HTMLDivElement>(null);
    /** 提案箱里还没看过的投稿有几份（只有管理员有数，别人一直是 0） */
    const proposalNews = useProposalNews((s) => (account.admin ? s.count : 0));
    /** 我的反馈里有几条状态或管理员留言更新还没看过 */
    const feedbackNews = useFeedbackNews((s) => s.count);
    /** 管理员反馈表里有几条新反馈还没看过（只有管理员有数） */
    const adminFeedbackNews = useAdminFeedbackNews((s) => (account.admin ? s.count : 0));
    const totalNews = proposalNews + feedbackNews + adminFeedbackNews;
    const badgeTitle = [
        feedbackNews > 0 ? `我的反馈有 ${feedbackNews} 条更新` : "",
        adminFeedbackNews > 0 ? `反馈表有 ${adminFeedbackNews} 条新反馈` : "",
        proposalNews > 0 ? `提案箱里有 ${proposalNews} 份还没看过的投稿` : "",
    ].filter(Boolean).join("；");
    // 点菜单外面就关上
    useEffect(() => {
        if (!open) return;
        const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
        document.addEventListener("mousedown", close);
        return () => document.removeEventListener("mousedown", close);
    }, [open]);
    return (
        <div className="site-account" ref={box}>
            <button type="button" className="site-name" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu">
                <i aria-hidden>{[...account.nickname][0]}</i>
                {account.nickname}
                <small>{account.admin ? "管理员" : "▾"}</small>
                {totalNews > 0 && <b className="site-badge" title={badgeTitle}>{totalNews > 99 ? "99+" : totalNews}</b>}
            </button>
            {open && (
                <div className="site-account-menu" role="menu">
                    <div className="site-account-email">{account.email}</div>
                    <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate({ name: "games" }); }}>我的对局</button>
                    <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate({ name: "myFeedback" }); }}>
                        <span>我的反馈</span>
                        {feedbackNews > 0 && <b className="site-badge">{feedbackNews > 99 ? "99+" : feedbackNews}</b>}
                    </button>
                    {account.admin && <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate({ name: "users" }); }}>管理账户</button>}
                    {account.admin && (
                        <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate({ name: "proposals" }); }}>
                            <span>提案箱</span>
                            {proposalNews > 0 && <b className="site-badge">{proposalNews > 99 ? "99+" : proposalNews}</b>}
                        </button>
                    )}
                    {account.admin && (
                        <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate({ name: "feedback" }); }}>
                            <span>反馈表</span>
                            {adminFeedbackNews > 0 && <b className="site-badge">{adminFeedbackNews > 99 ? "99+" : adminFeedbackNews}</b>}
                        </button>
                    )}
                    <button type="button" role="menuitem" onClick={() => { setOpen(false); navigate({ name: "account" }); }}>账户设置</button>
                    <button type="button" role="menuitem" onClick={() => { setOpen(false); void logout(); }}>退出登录</button>
                </div>
            )}
        </div>
    );
}

/** 起名字 / 改名字的小框（没登录时用） */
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
                <p className="muted name-dialog-account">
                    有账户？<button type="button" className="link-btn" onClick={() => { closeNameDialog(); openAccountDialog("login"); }}>登录</button>
                    ，或者<button type="button" className="link-btn" onClick={() => { closeNameDialog(); openAccountDialog("register"); }}>注册一个</button>：换浏览器、换手机都是同一个人。
                </p>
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
