import { openAccountDialog } from "../../app/account.ts";
import { href } from "../../app/router.ts";

/** 没登录时（我的对局、回放、统计共用）：先登录。登录好了页面会自己重新拉 */
export function NeedLogin({ what }: { what: string }) {
    return (
        <section className="ui-panel empty-page">
            <h1>先登录</h1>
            <p className="muted">{what}要先登录。</p>
            <div className="dialog-actions" style={{ justifyContent: "center" }}>
                <button type="button" className="ui-btn ui-btn-primary" onClick={() => openAccountDialog("login")}>登录</button>
                <a className="ui-btn" href={href({ name: "home" })}>回首页</a>
            </div>
        </section>
    );
}
