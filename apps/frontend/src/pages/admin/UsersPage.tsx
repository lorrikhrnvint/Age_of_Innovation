import "../games/games.css";
import "./users.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { api, ApiError, useAccount, type AccountView } from "../../app/account.ts";
import { NeedLogin } from "../games/NeedLogin.tsx";
import { ago, localDay } from "../games/data.ts";
import type { AdminResetResult, AdminUser, AdminUserList } from "@aoi/backend/accounts/adminUsersApi";

/**
 * #/admin/users：管理账户（管理员，M8-5）。接口在后端 src/accounts/adminUsersApi.ts。
 * 一行一个账户：昵称、邮箱、注册时间、最近一次来、坐过几局、名下几个派系、登录着几处；
 * 后面的按钮：重置密码、停用 / 恢复、设成管理员 / 取消、把一个名字下的老对局归给他。
 * 会改东西的按钮先在这一行里问一句"确定吗"
 */
export function UsersPage() {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    const [users, setUsers] = useState<AdminUser[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [query, setQuery] = useState("");
    /** 刚重置的密码：弹一个框显示一次 */
    const [reset, setReset] = useState<AdminResetResult | null>(null);

    const load = async () => {
        setLoading(true);
        try {
            setUsers((await api<AdminUserList>("GET", "/api/admin/users")).users);
            setError(null);
        } catch (e) {
            setError(e instanceof ApiError ? e.message : String(e));
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { if (account?.admin) void load(); }, [account?.id, account?.admin]);   // eslint-disable-line react-hooks/exhaustive-deps

    /** 改了一个账户：换掉列表里那一行 */
    const replace = (u: AdminUser) => setUsers((list) => list?.map((x) => (x.id === u.id ? u : x)) ?? null);

    const q = query.trim().toLowerCase();
    const shown = useMemo(() => (users ?? []).filter((u) =>
        q === "" || u.nickname.toLowerCase().includes(q) || u.registeredNickname.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)), [users, q]);

    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null) return <Shell><NeedLogin what="管理账户" /></Shell>;
    if (!account.admin) {
        return (
            <Shell>
                <section className="ui-panel empty-page">
                    <h1>只有管理员能看</h1>
                    <p className="muted">这一页是管理员管理账户用的。</p>
                </section>
            </Shell>
        );
    }

    const counts = users === null ? null : {
        admins: users.filter((u) => u.admin).length,
        disabled: users.filter((u) => u.disabled).length,
        week: users.filter((u) => u.lastSeenAt !== null && Date.now() - new Date(u.lastSeenAt).getTime() < 7 * 86400000).length,
    };

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    <h1>管理账户</h1>
                    <p className="muted">
                        {users !== null && counts !== null
                            ? <>一共 {users.length} 个账户，{counts.admins} 个管理员{counts.disabled > 0 ? `，${counts.disabled} 个停用了` : ""}；最近 7 天来过的 {counts.week} 个。</>
                            : "所有注册了的账户。"}
                    </p>
                </div>
                <div className="games-head-actions">
                    <button type="button" className="ui-btn" onClick={() => void load()} disabled={loading}>{loading ? "正在读…" : "刷新"}</button>
                </div>
            </header>

            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

            <div className="games-filters">
                <label className="field games-search"><span>找人</span>
                    <input className="field-input" value={query} placeholder="昵称、邮箱" onChange={(e) => setQuery(e.target.value)} />
                </label>
            </div>

            <section className="ui-panel games-panel">
                <div className="games-count"><span className="muted">{users === null ? "正在读…" : `${shown.length} 个账户，新注册的在前`}</span></div>
                {shown.length > 0 && (
                    <table className="games-table users-table">
                        <thead>
                            <tr>
                                <th>昵称</th><th>邮箱</th><th>注册</th><th>最近来过</th>
                                <th className="num-col" title="坐过几局（归到他名下的座位）">对局</th>
                                <th className="num-col" title="名下几个派系">派系</th>
                                <th className="num-col" title="现在有几处登录着（手机、电脑、浏览器各算一处）">登录着</th>
                                <th />
                            </tr>
                        </thead>
                        <tbody>
                            {shown.map((u) => <UserRow key={u.id} user={u} me={account} onChanged={replace} onReset={setReset} onReload={() => void load()} />)}
                        </tbody>
                    </table>
                )}
            </section>

            {reset !== null && <ResetDialog result={reset} onClose={() => setReset(null)} />}
        </Shell>
    );
}

type Confirm = "reset" | "disable" | "admin" | "unadmin";
const CONFIRM_TEXT: Record<Confirm, { ask: string; button: string }> = {
    reset: { ask: "旧密码马上不能用，他登着的设备都退出", button: "确定重置" },
    disable: { ask: "他登不了，登着的马上退出；派系、对局都留着", button: "确定停用" },
    admin: { ask: "他能看所有对局、管理账户、收录派系", button: "确定" },
    unadmin: { ask: "他不再是管理员", button: "确定" },
};

function UserRow({ user: u, me, onChanged, onReset, onReload }: {
    user: AdminUser; me: AccountView; onChanged: (u: AdminUser) => void; onReset: (r: AdminResetResult) => void; onReload: () => void;
}) {
    const [confirm, setConfirm] = useState<Confirm | null>(null);
    const [claiming, setClaiming] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [note, setNote] = useState<string | null>(null);
    const self = u.id === me.id;

    const run = async (work: () => Promise<void>) => {
        setError(null);
        setNote(null);
        try {
            await work();
        } catch (e) {
            setError(e instanceof ApiError ? e.message : String(e));
        } finally {
            setConfirm(null);
        }
    };
    const act = (c: Confirm) => run(async () => {
        if (c === "reset") {
            const r = await api<AdminResetResult>("POST", `/api/admin/users/${u.id}/reset`);
            onChanged(r.user);
            onReset(r);
        } else if (c === "disable") {
            onChanged(await api<AdminUser>("POST", `/api/admin/users/${u.id}/disabled`, { disabled: true }));
        } else {
            onChanged(await api<AdminUser>("POST", `/api/admin/users/${u.id}/admin`, { admin: c === "admin" }));
        }
    });

    return (
        <tr className={u.disabled ? "users-off" : undefined}>
            <td>
                <span className="users-name">
                    <b>{u.nickname}</b>
                    {self && <em className="users-tag users-tag-me">你</em>}
                    {u.admin && <em className="users-tag">管理员</em>}
                    {u.disabled && <em className="users-tag users-tag-off">停用</em>}
                    {u.mustChangePassword && <em className="users-tag users-tag-warn" title="管理员重置过密码，他还没换成自己的">要改密码</em>}
                </span>
                {u.registeredNickname !== u.nickname && <small className="muted users-sub">注册时叫 {u.registeredNickname}</small>}
            </td>
            <td className="users-email">{u.email}</td>
            <td className="nowrap muted" title={new Date(u.createdAt).toLocaleString()}>{localDay(u.createdAt)}</td>
            <td className="nowrap muted" title={u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : undefined}>{u.lastSeenAt ? ago(u.lastSeenAt) : "—"}</td>
            <td className="num num-col">{u.games}</td>
            <td className="num num-col">{u.factions}</td>
            <td className="num num-col">{u.sessions}</td>
            <td>
                {confirm !== null ? (
                    <span className="games-actions">
                        <span className="games-confirm">{CONFIRM_TEXT[confirm].ask}</span>
                        <button type="button" className={confirm === "disable" || confirm === "reset" ? "ui-btn ui-btn-sm games-danger" : "ui-btn ui-btn-sm ui-btn-primary"} onClick={() => void act(confirm)}>
                            {CONFIRM_TEXT[confirm].button}
                        </button>
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm(null)}>算了</button>
                    </span>
                ) : claiming ? (
                    <ClaimForm user={u} onDone={(n) => { setClaiming(false); setNote(n); if (n !== null) onReload(); }} />
                ) : (
                    <span className="games-actions">
                        {/* 自己的密码在"账户设置"里改；在这里重置会把自己也退出 */}
                        {!self && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm("reset")}>重置密码</button>}
                        {u.disabled
                            ? <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => void run(async () => onChanged(await api<AdminUser>("POST", `/api/admin/users/${u.id}/disabled`, { disabled: false })))}>恢复</button>
                            : !self && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm("disable")}>停用</button>}
                        {u.admin
                            ? !self && <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm("unadmin")}>取消管理员</button>
                            : <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => setConfirm("admin")}>设成管理员</button>}
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" title="他以前用别的名字打过的对局，整批归到他名下" onClick={() => setClaiming(true)}>归老对局</button>
                        {note !== null && <span className="users-note">{note}</span>}
                        {error !== null && <span className="games-error">{error}</span>}
                    </span>
                )}
            </td>
        </tr>
    );
}

/** 把一个名字下还没归人的老对局整批归给这个账户（后端 /api/admin/claim-name）。onDone(null) 是取消 */
function ClaimForm({ user, onDone }: { user: AdminUser; onDone: (note: string | null) => void }) {
    const [name, setName] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const submit = async () => {
        setBusy(true);
        setError(null);
        try {
            const r = await api<{ claimed: string[] }>("POST", "/api/admin/claim-name", { name: name.trim(), nickname: user.nickname });
            onDone(r.claimed.length > 0 ? `归过来 ${r.claimed.length} 局` : `“${name.trim()}”下没有还没归人的对局`);
        } catch (e) {
            setError(e instanceof ApiError ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };
    return (
        <form className="games-actions users-claim" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <input className="field-input" autoFocus value={name} placeholder="老对局里的名字" onChange={(e) => setName(e.target.value)} aria-label="老对局里的名字" />
            <button type="submit" className="ui-btn ui-btn-sm ui-btn-primary" disabled={busy || name.trim() === ""}>归给{user.nickname}</button>
            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => onDone(null)}>算了</button>
            {error !== null && <span className="games-error">{error}</span>}
        </form>
    );
}

/** 重置好的临时密码：只显示这一次，能一键复制 */
function ResetDialog({ result, onClose }: { result: AdminResetResult; onClose: () => void }) {
    const [copied, setCopied] = useState(false);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(result.password);
            setCopied(true);
        } catch { /* 浏览器不让写剪贴板：自己选中复制 */ }
    };
    // 浏览器自带的 <dialog>：背景盖一层、按 Esc 关上（和登录框一样）
    const box = useRef<HTMLDialogElement>(null);
    useEffect(() => { box.current?.showModal(); }, []);
    return (
        <dialog ref={box} className="site-dialog users-dialog" aria-labelledby="users-reset-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
            <h2 id="users-reset-title">{result.user.nickname} 的临时密码</h2>
            <p className="users-password"><code>{result.password}</code></p>
            <p className="muted">只显示这一次，关掉就看不到了。发给他：用邮箱 <b>{result.user.email}</b> 和这个密码登录，登录以后要先换一个自己的密码。他原来登着的设备都退出了。</p>
            <div className="dialog-actions">
                <button type="button" className="ui-btn" onClick={() => void copy()}>{copied ? "复制好了" : "复制"}</button>
                <button type="button" className="ui-btn ui-btn-primary" onClick={onClose}>记下了，关掉</button>
            </div>
        </dialog>
    );
}
