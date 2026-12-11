import { useEffect, useRef, useState } from "react";
import {
    ApiError, NICKNAME_MAX, PASSWORD_MIN, checkName, closeAccountDialog, devLogin, login, register, registerInfo, useAccount,
    type AccountDialogMode, type NameCheck,
} from "./account.ts";
import { useProfile } from "./profile.ts";

/** 登录 / 注册的框（M8-1）。Shell 里放一个，哪一页都能打开（openAccountDialog、requireLogin） */
export function AccountDialog() {
    const mode = useAccount((s) => s.dialog);
    const note = useAccount((s) => s.dialogNote);
    const dialog = useRef<HTMLDialogElement>(null);

    useEffect(() => {
        const d = dialog.current;
        if (!d) return;
        if (mode !== null && !d.open) d.showModal();
        if (mode === null && d.open) d.close();
    }, [mode]);

    const switchTo = (m: AccountDialogMode) => useAccount.setState({ dialog: m });

    return (
        <dialog ref={dialog} className="site-dialog account-dialog" onCancel={(e) => { e.preventDefault(); closeAccountDialog(); }}>
            {mode !== null && (
                <>
                    <div className="ui-seg account-tabs" role="tablist">
                        <button type="button" role="tab" aria-selected={mode === "login"} className={mode === "login" ? "on" : ""} onClick={() => switchTo("login")}>登录</button>
                        <button type="button" role="tab" aria-selected={mode === "register"} className={mode === "register" ? "on" : ""} onClick={() => switchTo("register")}>注册</button>
                    </div>
                    {note && <p className="account-note">{note}</p>}
                    {mode === "login" ? <LoginForm key="login" /> : <RegisterForm key="register" />}
                    {import.meta.env.DEV && <DevAccounts />}
                </>
            )}
        </dialog>
    );
}

/** 提交一个表单：转圈、出错时显示服务器那句话 */
function useSubmit() {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        setError(null);
        try {
            await work();
        } catch (e) {
            setError(e instanceof ApiError ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };
    return { busy, error, run };
}

function TabOnly({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
    return (
        <label className="account-check">
            <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
            只在这个标签页登录<small>关掉这个标签页就退出。在别人的电脑上登录时勾上</small>
        </label>
    );
}

function LoginForm() {
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [tabOnly, setTabOnly] = useState(false);
    const { busy, error, run } = useSubmit();
    return (
        <form className="account-form" onSubmit={(e) => { e.preventDefault(); void run(() => login(email, password, tabOnly)); }}>
            <label className="field"><span>邮箱</span>
                <input className="field-input" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label className="field"><span>密码</span>
                <input className="field-input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
            <TabOnly value={tabOnly} onChange={setTabOnly} />
            {error && <p className="account-error" role="alert">{error}</p>}
            <p className="muted account-small">忘了密码：找管理员重置。</p>
            <div className="dialog-actions">
                <button type="button" className="ui-btn ui-btn-quiet" onClick={closeAccountDialog}>取消</button>
                <button type="submit" className="ui-btn ui-btn-primary" disabled={busy || email.trim() === "" || password === ""}>{busy ? "登录中……" : "登录"}</button>
            </div>
        </form>
    );
}

function RegisterForm() {
    const [email, setEmail] = useState("");
    // 先填上这个浏览器里现在的名字：老对局是按这个名字归过来的
    const [nickname, setNickname] = useState(() => useProfile.getState().nickname);
    const [password, setPassword] = useState("");
    const [invite, setInvite] = useState("");
    // 要不要填邀请码：打开注册框时问一次服务器。没问到就先显示着（填了服务器不需要也不碍事）
    const [inviteRequired, setInviteRequired] = useState(true);
    const [tabOnly, setTabOnly] = useState(false);
    const [check, setCheck] = useState<{ name: string; result: NameCheck } | null>(null);
    const { busy, error, run } = useSubmit();

    // 边打字边问服务器：这个名字能不能用、名下有几局老对局（停下来 0.4 秒再问）
    const name = nickname.trim();
    useEffect(() => {
        if (name === "") return;
        let live = true;
        const timer = setTimeout(() => {
            checkName(name).then((result) => { if (live) setCheck({ name, result }); }, () => { /* 查不到就不显示 */ });
        }, 400);
        return () => { live = false; clearTimeout(timer); };
    }, [name]);
    const result = check?.name === name ? check.result : null;

    useEffect(() => {
        let live = true;
        registerInfo().then((info) => { if (live) setInviteRequired(info.inviteRequired); }, () => { /* 问不到就照常显示 */ });
        return () => { live = false; };
    }, []);

    const short = password !== "" && [...password].length < PASSWORD_MIN;
    return (
        <form className="account-form" onSubmit={(e) => { e.preventDefault(); void run(() => register(email, name, password, inviteRequired ? invite.trim() : "", tabOnly)); }}>
            {inviteRequired && (
                <label className="field"><span>邀请码</span>
                    <input className="field-input" autoComplete="off" autoFocus value={invite} onChange={(e) => setInvite(e.target.value)} />
                    <small className="account-hint">向管理员要</small>
                </label>
            )}
            <label className="field"><span>邮箱</span>
                <input className="field-input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
                <small className="account-hint">只用来登录，别人看不到，也不会给你发邮件</small>
            </label>
            <label className="field"><span>昵称</span>
                <input className="field-input" autoComplete="nickname" maxLength={NICKNAME_MAX} value={nickname} onChange={(e) => setNickname(e.target.value)} />
                <small className="account-hint">以前用这个名字打过的对局，会归到这个账户下。桌上大家看到的也是它，以后能改</small>
                {name !== "" && result !== null && (
                    result.ok
                        ? <small className="account-hint account-good">{result.oldGames > 0 ? `这个名字下有 ${result.oldGames} 局老对局` : "这个名字下没有老对局"}</small>
                        : <small className="account-hint account-bad">{result.reason}</small>
                )}
            </label>
            <label className="field"><span>密码</span>
                <input className="field-input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
                <small className={short ? "account-hint account-bad" : "account-hint"}>至少 {PASSWORD_MIN} 位</small>
            </label>
            <TabOnly value={tabOnly} onChange={setTabOnly} />
            {error && <p className="account-error" role="alert">{error}</p>}
            <div className="dialog-actions">
                <button type="button" className="ui-btn ui-btn-quiet" onClick={closeAccountDialog}>取消</button>
                <button type="submit" className="ui-btn ui-btn-primary" disabled={busy || (inviteRequired && invite.trim() === "") || email.trim() === "" || name === "" || [...password].length < PASSWORD_MIN || result?.ok === false}>
                    {busy ? "注册中……" : "注册"}
                </button>
            </div>
        </form>
    );
}

/** 开发时才有：一点就登录测试账户（只在这个标签页），自己开几个标签页各坐一个座位 */
function DevAccounts() {
    const { busy, error, run } = useSubmit();
    return (
        <div className="account-dev">
            <span>开发用：</span>
            {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" className="ui-btn ui-btn-quiet" disabled={busy} onClick={() => void run(() => devLogin(n))}>测试账户 {n}</button>
            ))}
            {error && <p className="account-error">{error}</p>}
        </div>
    );
}
