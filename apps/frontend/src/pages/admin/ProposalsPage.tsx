import "../games/games.css";
import "../workshop/workshop.css";
import { useEffect, useMemo, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { ApiError, useAccount } from "../../app/account.ts";
import { setProposalNews } from "../../app/proposalNews.ts";
import { NeedLogin } from "../games/NeedLogin.tsx";
import { shortTime } from "../games/data.ts";
import { AbilityTextsBlock } from "../workshop/AbilityTextsBlock.tsx";
import { PrLink } from "../workshop/PrLink.tsx";
import {
    NEWS_LABEL, NOTE_MAX, STATUSES, STATUS_LABEL, allProposals, downloadText, isOpen, markProposalsSeen, proposalDetail, reviewProposal,
    type ProposalDetail, type ProposalStatus, type ProposalView,
} from "../workshop/proposals.ts";

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

/**
 * #/admin/proposals：提案箱（管理员，M7-5 第 5 步）。接口在后端 src/proposalApi.ts。
 * 玩家在“能力代码”页投上来的能力文件：一行一份，能看文案（作者的浏览器检查时收的按钮、决定、日志上的字，
 * 不读代码就能看措辞）、看代码（只当文字显示，不运行）、下载、改状态、留言。
 * 一份投稿怎么上线写在页面上面：下载 → 看代码 → 放进仓库 → 跑测试 → 提交部署 → 回来改成“已上线”。
 * 还没看过的（刚投的、作者又投了一版的，M7-6）标着“新”“新的一版”：列表读出来就告诉服务器这几份看过了，
 * 右上角的红点跟着清掉；标记这一次还留着，刷新、下次再来就没了。
 */
export function ProposalsPage() {
    const account = useAccount((s) => s.account);
    const checking = useAccount((s) => s.checking);
    const [list, setList] = useState<ProposalView[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    /** 只看还没处理完的（收到、在做）；关掉看全部 */
    const [openOnly, setOpenOnly] = useState(true);

    const load = async () => {
        setLoading(true);
        try {
            const all = await allProposals();
            setList(all);
            setError(null);
            // 看到的这几份标成看过。没标成也不要紧（下次打开再标），所以不报错
            const fresh = all.filter((p) => p.news !== "").map((p) => p.id);
            if (fresh.length > 0) void markProposalsSeen(fresh).then(setProposalNews).catch(() => {});
            else setProposalNews(0);
        } catch (e) {
            setError(errorText(e));
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { if (account?.admin) void load(); }, [account?.id, account?.admin]);   // eslint-disable-line react-hooks/exhaustive-deps

    const replace = (p: ProposalView) => setList((all) => all?.map((x) => (x.id === p.id ? p : x)) ?? null);
    const shown = useMemo(() => (list ?? []).filter((p) => !openOnly || isOpen(p.status)), [list, openOnly]);
    const open = (list ?? []).filter((p) => isOpen(p.status)).length;

    if (checking) return <Shell><p className="muted">正在读…</p></Shell>;
    if (account === null) return <Shell><NeedLogin what="看提案箱" /></Shell>;
    if (!account.admin) {
        return (
            <Shell>
                <section className="ui-panel empty-page">
                    <h1>只有管理员能看</h1>
                    <p className="muted">这一页是管理员看能力投稿用的。自己投的在派系工坊的“能力代码”页、“我的投稿”一栏里看。</p>
                </section>
            </Shell>
        );
    }

    return (
        <Shell wide>
            <header className="page-head games-head">
                <div>
                    <h1>提案箱</h1>
                    <p className="muted">
                        {list === null ? "玩家投上来的能力文件。" : `一共 ${list.length} 份投稿，${open} 份还没处理完。`}
                        代码在这里只当文字显示，服务器和这一页都不运行它。
                    </p>
                </div>
                <div className="games-head-actions">
                    <div className="ui-seg" role="tablist" aria-label="看哪些投稿">
                        <button type="button" role="tab" aria-selected={openOnly} className={openOnly ? "on" : ""} onClick={() => setOpenOnly(true)}>没处理完的</button>
                        <button type="button" role="tab" aria-selected={!openOnly} className={openOnly ? "" : "on"} onClick={() => setOpenOnly(false)}>全部</button>
                    </div>
                    <button type="button" className="ui-btn" onClick={() => void load()} disabled={loading}>{loading ? "正在读…" : "刷新"}</button>
                </div>
            </header>

            {error !== null && <p className="ui-notice ui-notice-error" role="alert">{error}</p>}

            <section className="ui-panel ui-pad ac-howto">
                <h3 className="ui-kicker">一份投稿怎么上线</h3>
                <ol>
                    <li>点“看文案”先看按钮上、日志里的字（是作者的浏览器检查时收的，只帮你看措辞，上不上线看的还是代码）。</li>
                    <li>
                        每周一上午 GitHub 会来取一趟，没处理完的投稿各开成一条 PR（想马上取：仓库的 Actions 页面 → Proposals → Run workflow）。
                        点每一行里的 PR 链接，在 Files changed 里看代码。
                    </li>
                    <li>看完以后在 PR 里点 “Approve workflows to run”，测试才会跑；过了再合并。合并以后和平时一样：CI → 批准 → 部署。</li>
                    <li>部署好了，这份投稿自己变成“已上线”。名字没变，作者试跑时做的派系草稿原样就能保存。</li>
                    <li>
                        想在本地改措辞、补测试：在自己电脑上跑 <code>./tools/deploy/proposals.sh pull 编号</code>，把文件写进仓库的{" "}
                        <code>packages/community/src/abilities/</code>。没看过代码之前先别跑测试：一跑就会在你电脑上运行它。这样提交上线的，PR 下一趟会自己关掉。
                    </li>
                </ol>
            </section>

            <section className="ui-panel ui-pad">
                <h3 className="ui-kicker">{list === null ? "正在读…" : `${shown.length} 份，最近有变动的在前`}</h3>
                {list !== null && shown.length === 0 && <p className="muted ac-empty">{openOnly ? "没有还没处理完的投稿。" : "还没有人投过稿。"}</p>}
                <ul className="ac-list">
                    {shown.map((p) => <ProposalRow key={p.id} proposal={p} onChanged={replace} />)}
                </ul>
            </section>
        </Shell>
    );
}

function ProposalRow({ proposal: p, onChanged }: { proposal: ProposalView; onChanged: (p: ProposalView) => void }) {
    /** 读出来的这一份（带代码和文案）；没点过“看文案”“看代码”“下载”是 null */
    const [detail, setDetail] = useState<ProposalDetail | null>(null);
    /** 展开着的是文案还是代码 */
    const [shown, setShown] = useState<"texts" | "code" | null>(null);
    const [status, setStatus] = useState<ProposalStatus>(p.status);
    const [reply, setReply] = useState(p.reply);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const changed = status !== p.status || reply.trim() !== p.reply;

    const read = async (): Promise<ProposalDetail | null> => {
        // 作者后来又投了一版（时间变了）：重新读
        if (detail !== null && detail.updatedAt === p.updatedAt) return detail;
        try {
            const next = await proposalDetail(p.id);
            setDetail(next);
            setError(null);
            return next;
        } catch (e) {
            setError(`没读出来：${errorText(e)}`);
            return null;
        }
    };
    const toggle = async (what: "texts" | "code") => {
        if (shown === what) return setShown(null);
        if (await read() !== null) setShown(what);
    };
    const save = async () => {
        const got = await read();
        if (got !== null) downloadText(`${p.key}.js`, got.code);
    };
    const review = async () => {
        setBusy(true);
        setSaved(false);
        try {
            const next = await reviewProposal(p.id, status, reply.trim());
            onChanged(next);
            setReply(next.reply);
            setError(null);
            setSaved(true);
        } catch (e) {
            setError(`没改成：${errorText(e)}`);
        }
        setBusy(false);
    };

    return (
        <li className={shown !== null ? "ac-open" : undefined}>
            <div className="ac-item-text">
                <b>
                    <code>{p.key}</code> <span className={`ui-tag ac-status ac-status-${p.status}`}>{STATUS_LABEL[p.status]}</span>
                    {p.news !== "" && <span className="ui-tag ac-news">{NEWS_LABEL[p.news]}</span>}
                </b>
                <small>{p.ownerName !== "" ? p.ownerName : "（账户没了）"} 投的：{p.note !== "" ? p.note : "没写说明"}</small>
                <small className="muted">
                    {shortTime(p.createdAt)} 投的{p.updatedAt !== p.createdAt ? `，${shortTime(p.updatedAt)} 有变动` : ""} · {(p.bytes / 1024).toFixed(1)} KB · 编号 <code>{p.id}</code>
                    {" · "}{p.pr !== null ? <PrLink pr={p.pr} /> : isOpen(p.status) ? "还没开 PR" : "没开过 PR"}
                </small>
            </div>
            <button
                type="button" className="ui-btn ui-btn-sm" disabled={!p.hasTexts} onClick={() => void toggle("texts")}
                title={p.hasTexts ? "作者的浏览器检查这项能力时，那几局里出现过的按钮、决定、日志上的字" : "这份投稿没带文案"}
            >
                {shown === "texts" ? "收起文案" : p.hasTexts ? "看文案" : "没带文案"}
            </button>
            <button type="button" className="ui-btn ui-btn-sm" onClick={() => void toggle("code")}>{shown === "code" ? "收起代码" : "看代码"}</button>
            <button type="button" className="ui-btn ui-btn-sm" onClick={() => void save()}>下载</button>
            <form className="ac-post ac-review" onSubmit={(e) => { e.preventDefault(); void review(); }}>
                <div className="ui-seg" role="radiogroup" aria-label="状态">
                    {STATUSES.map((s) => (
                        <button key={s} type="button" role="radio" aria-checked={status === s} className={status === s ? "on" : ""} onClick={() => { setStatus(s); setSaved(false); }}>{STATUS_LABEL[s]}</button>
                    ))}
                </div>
                <input
                    className="field-input ac-reply-input" value={reply} maxLength={NOTE_MAX} placeholder="给作者的留言（可以不写）" aria-label="给作者的留言"
                    onChange={(e) => { setReply(e.target.value); setSaved(false); }}
                />
                <button type="submit" className={changed ? "ui-btn ui-btn-sm ui-btn-primary" : "ui-btn ui-btn-sm"} disabled={busy || !changed}>{busy ? "正在改…" : "改状态、留言"}</button>
                {saved && !changed && <small className="users-note">改好了，作者在“我的投稿”里看得到</small>}
                {error !== null && <small className="ac-bad">{error}</small>}
            </form>
            {shown === "texts" && detail !== null && (
                <div className="ac-post">{detail.texts !== null ? <AbilityTextsBlock texts={detail.texts} /> : <p className="muted ac-empty">这一版没带文案。</p>}</div>
            )}
            {shown === "code" && detail !== null && <pre className="ac-code">{detail.code}</pre>}
        </li>
    );
}
