// 网站搬家的提示：还在用旧网址（试用服务器的 47-83-150-114.sslip.io）打开时，弹一个框请大家改用新网址。
// 看的是浏览器地址栏里的网址，所以过渡期新网址转给旧服务器（见《改动说明-新旧服务器过渡》）也不会误弹。
// 旧服务器停了以后旧网址本来就打不开，这个框也就不会再出现。
// 样式自己带（moved.css），不靠网站外壳的 site.css：桌面页没有外壳，也要能弹出来
import { useEffect, useRef, useState } from "react";
import "../styles/moved.css";

/** 新网址 */
export const NEW_ORIGIN = "https://aoi.ayuana.top";
/** 旧网址的主机名：这些地址打开时提示 */
const OLD_HOSTS = ["47-83-150-114.sslip.io", "47.83.150.114"];
/** 这个标签页里点过"先不了"：不再提示（关掉标签页、重新打开还会提示） */
const DISMISSED = "aoi-moved-dismissed";

/** 现在是不是旧网址 */
export function onOldHost(hostname: string = window.location.hostname): boolean {
    return OLD_HOSTS.includes(hostname.toLowerCase());
}

/** 跳到新网址的同一页（房间链接 #/room/… 也带上，朋友发的链接跳过去还是同一个房间） */
export function newAddress(loc: Pick<Location, "pathname" | "search" | "hash"> = window.location): string {
    return `${NEW_ORIGIN}${loc.pathname}${loc.search}${loc.hash}`;
}

function dismissed(): boolean {
    try { return sessionStorage.getItem(DISMISSED) === "1"; } catch { return false; }
}

export function MovedNotice() {
    const [open, setOpen] = useState(() => onOldHost() && !dismissed());
    const dialog = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const d = dialog.current;
        if (!d) return;
        if (open && !d.open) d.showModal();
        if (!open && d.open) d.close();
        if (!open) return;
        // 别的弹框（登录、起名字……）后打开会盖在上面：这个框还开着的话，重新打开一次，回到最上面
        const raise = new MutationObserver((changes) => {
            const other = changes.some((c) => c.target !== d && c.target instanceof HTMLDialogElement && c.target.open);
            if (other && d.open) {
                d.close();
                d.showModal();
            }
        });
        raise.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
        return () => raise.disconnect();
    }, [open]);

    if (!onOldHost()) return null;
    const later = () => {
        try { sessionStorage.setItem(DISMISSED, "1"); } catch { /* 存不了就算了，这次还是关掉 */ }
        setOpen(false);
    };
    return (
        <dialog ref={dialog} className="moved-dialog" aria-labelledby="moved-title" onCancel={(e) => { e.preventDefault(); later(); }}>
            <h2 id="moved-title">网站换新网址了</h2>
            <p>请改用 <a href={newAddress()}>aoi.ayuana.top</a>，以后也从这个网址进来。</p>
            <p className="moved-note">对局、账户都是同一份。第一次打开新网址要重新登录一次。</p>
            <div className="moved-actions">
                <button type="button" className="moved-btn moved-btn-quiet" onClick={later}>先不了</button>
                <a className="moved-btn moved-btn-primary" href={newAddress()} autoFocus>去新网址</a>
            </div>
        </dialog>
    );
}
