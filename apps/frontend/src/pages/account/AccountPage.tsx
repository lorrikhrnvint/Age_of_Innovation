import "./account.css";
import { useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { ApiError, NICKNAME_MAX, PASSWORD_MIN, changeNickname, changePassword, logout, openAccountDialog, useAccount, type AccountView } from "../../app/account.ts";
import { useFeedbackNews } from "../../app/feedbackNews.ts";
import { href } from "../../app/router.ts";

/** #/account：账户设置（M8-1）。改昵称、改密码、退出登录 */
export function AccountPage() {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    return (
        <Shell>
            <div className="account-page">
                <h1>账户设置</h1>
                {account !== null ? <Settings account={account} /> : checking ? <p className="muted">正在读……</p> : (
                    <section className="ui-panel account-card">
                        <p>还没有登录。</p>
                        <div className="dialog-actions account-start">
                            <button type="button" className="ui-btn" onClick={() => openAccountDialog("register")}>注册</button>
                            <button type="button" className="ui-btn ui-btn-primary" onClick={() => openAccountDialog("login")}>登录</button>
                        </div>
                    </section>
                )}
            </div>
        </Shell>
    );
}

/** 提交一个小表单：转圈、成功时的一句话、出错时服务器那句话 */
function useForm() {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const run = async (work: () => Promise<void>, done: string) => {
        setBusy(true);
        setMessage(null);
        try {
            await work();
            setMessage({ ok: true, text: done });
        } catch (e) {
            setMessage({ ok: false, text: e instanceof ApiError ? e.message : String(e) });
        } finally {
            setBusy(false);
        }
    };
    const note = message && <p className={message.ok ? "account-good" : "account-error"} role="status">{message.text}</p>;
    return { busy, run, note };
}

function Settings({ account }: { account: AccountView }) {
    const feedbackNews = useFeedbackNews((s) => s.count);
    return (
        <>
            {account.mustChangePassword && (
                <div className="ui-notice ui-notice-error">管理员给你重置过密码：先在下面用临时密码换一个自己的，才能做别的。</div>
            )}
            <section className="ui-panel account-card">
                <dl className="account-facts">
                    <dt>邮箱</dt><dd>{account.email}<small>登录用，别人看不到。不能自己改</small></dd>
                    <dt>昵称</dt><dd>{account.nickname}{account.admin && <em className="account-badge">管理员</em>}</dd>
                </dl>
            </section>
            <section className="ui-panel account-card">
                <h2 className="fb-account-heading">
                    我的反馈
                    {feedbackNews > 0 && <b className="site-badge">{feedbackNews > 99 ? "99+" : feedbackNews}</b>}
                </h2>
                <p className="muted">查看自己提交的反馈记录、处理进度（已收到 / 已挂起 / 已处理）与管理员备注留言。</p>
                <div className="dialog-actions account-start">
                    <a className="ui-btn ui-btn-primary" href={href({ name: "myFeedback" })}>
                        查看我的反馈{feedbackNews > 0 ? `（${feedbackNews} 条更新）` : ""}
                    </a>
                </div>
            </section>
            {!account.mustChangePassword && <NicknameForm account={account} />}
            <PasswordForm mustChange={account.mustChangePassword} />
            <section className="ui-panel account-card">
                <h2>退出登录</h2>
                <p className="muted">只退出这个浏览器。改了密码的话，别的设备会自动退出。</p>
                <div className="dialog-actions account-start">
                    <button type="button" className="ui-btn" onClick={() => void logout()}>退出登录</button>
                </div>
            </section>
        </>
    );
}

function NicknameForm({ account }: { account: AccountView }) {
    const [value, setValue] = useState(account.nickname);
    const { busy, run, note } = useForm();
    const name = value.trim();
    return (
        <form className="ui-panel account-card" onSubmit={(e) => { e.preventDefault(); void run(() => changeNickname(name), "改好了"); }}>
            <h2>改昵称</h2>
            <p className="muted">桌上大家看到的就是它，不能和别人重名。已经开了局的房间里还是原来的名字。老对局按注册时填的名字归，改昵称不影响。</p>
            <label className="field"><span>新昵称</span>
                <input className="field-input" maxLength={NICKNAME_MAX} value={value} onChange={(e) => setValue(e.target.value)} />
            </label>
            {note}
            <div className="dialog-actions account-start">
                <button type="submit" className="ui-btn ui-btn-primary" disabled={busy || name === "" || name === account.nickname}>保存</button>
            </div>
        </form>
    );
}

function PasswordForm({ mustChange }: { mustChange: boolean }) {
    const [current, setCurrent] = useState("");
    const [next, setNext] = useState("");
    const [again, setAgain] = useState("");
    const { busy, run, note } = useForm();
    const mismatch = again !== "" && again !== next;
    const submit = () => run(async () => {
        await changePassword(current, next);
        setCurrent(""); setNext(""); setAgain("");
    }, "改好了。别的设备上的登录都退出了，这个浏览器还登着");
    return (
        <form className="ui-panel account-card" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <h2>改密码</h2>
            <label className="field"><span>{mustChange ? "临时密码（管理员给你的）" : "现在的密码"}</span>
                <input className="field-input" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
            </label>
            <label className="field"><span>新密码（至少 {PASSWORD_MIN} 位）</span>
                <input className="field-input" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            </label>
            <label className="field"><span>新密码再输一遍</span>
                <input className="field-input" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
                {mismatch && <small className="account-bad">两遍不一样</small>}
            </label>
            {note}
            <div className="dialog-actions account-start">
                <button type="submit" className="ui-btn ui-btn-primary" disabled={busy || current === "" || [...next].length < PASSWORD_MIN || next !== again}>改密码</button>
            </div>
        </form>
    );
}
