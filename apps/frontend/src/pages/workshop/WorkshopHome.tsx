// 派系工坊首页（12-10）：和组件图鉴的"民间"一样一张张卡片（派系板上的人物 + 名字 + 作者、创建时间）。
// M8-2 起分这几组（一个派系只出现在一组里，按这个顺序先到先得）：
//   - 改过、等再收录的（只有管理员看得到）：收录过、作者改了一下变回了未收录的
//   - 我的：服务器上我名下的派系（收录的、没收录的都在这里）
//   - 草稿：这个浏览器里、这个账户的草稿（还没存到服务器上的，见 draft.ts）
//   - 收录的、大家的（没收录的）：别人的派系。点开是只读的，能复制一份去改、能试玩
// 上面四个按钮：新增派系（到改派系那一页，WorkshopPage.tsx）、能力代码（自己写一项能力来试，AbilityCodePage.tsx，M7-5）、
// 批量删除、修改记录。点一张卡片也到改派系那一页
import "../codex/codex.css";
import "./workshop.css";
import { useEffect, useRef, useState } from "react";
import { emptyRecord, type FactionRecord } from "@aoi/community";
import { Shell } from "../../app/Shell.tsx";
import { requireLogin, useAccount } from "../../app/account.ts";
import { navigate } from "../../app/router.ts";
import {
    artUrl, canEditFaction, composeBoard, deleteFaction, fetchLog, loadCustomFactions, placeholderBoard, useCustomFactions,
    type FactionEntry, type FactionLogItem,
} from "../../aoi/customFactions.ts";
import { shortTime } from "../games/data.ts";
import { deleteDrafts, draftsOf, openDraft, setWorkshopDraft, setWorkshopNotice, useWorkshopDraft, useWorkshopNotice, type StoredDraft } from "./draft.ts";
import { trialOf, useTrial } from "./trial.ts";

const ACTION_NAME: Record<FactionLogItem["action"], string> = { create: "新建", edit: "改了", adopt: "收录", unadopt: "取消收录", delete: "删除" };

/** 一张卡片：服务器上的派系，或者一份草稿 */
type Card =
    | { kind: "server"; id: string; entry: FactionEntry }
    | { kind: "draft"; id: string; draft: StoredDraft };

/** 卡片上的派系板：照"图 + 名字"现画的那张（customFactions.ts 的 composeBoard）；没有图的用占位图 */
function useBoard(record: FactionRecord): string {
    const src = record.art === null ? null : artUrl(record.art.board);
    const [composed, setComposed] = useState<{ key: string; url: string } | null>(null);
    const key = `${src}\n${record.name}`;
    useEffect(() => {
        if (src === null) return;
        let live = true;
        composeBoard(src, record.name).then((url) => { if (live) setComposed({ key, url }); }, () => {
            if (live) setComposed({ key, url: placeholderBoard(record.name) });
        });
        return () => { live = false; };
    }, [src, record.name, key]);
    if (src === null) return placeholderBoard(record.name);
    return composed?.key === key ? composed.url : src;
}

function FactionCard({ card, selecting, selected, disabled, lockedTitle, onClick }: {
    card: Card; selecting: boolean; selected: boolean; disabled: boolean; lockedTitle: string; onClick: () => void;
}) {
    const record = card.kind === "server" ? card.entry.record : card.draft.record;
    const img = useBoard(record);
    const focus = record.art?.avatar;
    // 和图鉴一样：图放大到卡片宽度的 227%，把人物那一点放在卡片中间
    const position = focus === undefined ? undefined : `${((focus.x * 2.27 - 0.5) / 1.27) * 100}% ${((focus.y * 2.24 - 0.5) / 1.24) * 100}%`;
    let meta: string;
    let title: string | undefined;
    if (card.kind === "server") {
        const { entry } = card;
        const first = entry.first ?? { author: entry.author, createdAt: entry.createdAt };
        meta = `${first.author || "没留名字"} · 创建于 ${shortTime(first.createdAt)}`;
        if (entry.readopt) meta = `改过，等再收录 · ${meta}`;
        // 改过的：鼠标停上去看最后是谁改的
        if (entry.first !== undefined && entry.first.createdAt !== entry.createdAt) title = `最后由${entry.author || "有人"}改于 ${shortTime(entry.createdAt)}`;
    } else {
        meta = `草稿 · 改于 ${shortTime(card.draft.updatedAt)}`;
    }
    return (
        <button
            type="button" className={`ccard ws-card${selecting ? " is-selecting" : ""}${selected ? " is-selected" : ""}`}
            disabled={selecting && disabled} title={selecting && disabled ? lockedTitle : title} onClick={onClick}
            aria-pressed={selecting ? selected : undefined}
        >
            <span className="ccard-art ccard-portrait" style={{ backgroundImage: `url(${img})`, backgroundPosition: position }} aria-hidden />
            {selecting && <i className="ws-card-check" aria-hidden>{selected ? "✓" : ""}</i>}
            <span className="ccard-text">
                <b>{record.name || "（没有名字）"}</b>
                <small>{meta}</small>
            </span>
        </button>
    );
}

export function WorkshopHome() {
    const account = useAccount((s) => s.account);
    const { entries, loaded, error: listError, writable } = useCustomFactions();
    const drafts = draftsOf(useWorkshopDraft((s) => s.drafts), account?.id ?? null);
    /** 只显示写给首页的提示（批量删除、在改派系那一页删掉了）；改派系那一页的提示（“图裁好了”之类）不带到首页 */
    const notice = useWorkshopNotice((s) => (s.notice?.page === "home" ? s.notice : null));
    /** 批量删除：正在选；选了哪些（卡片的 id：服务器上的是派系编号，草稿是草稿的编号） */
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<string[]>([]);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [showLog, setShowLog] = useState(false);
    /** 这个账户在这个浏览器里试跑着几项能力（M7-5） */
    const trialCount = trialOf(useTrial((s) => s.stored), account?.id ?? null).length;

    useEffect(() => { void loadCustomFactions(); }, []);

    const server = (list: FactionEntry[]): Card[] => list.map((f) => ({ kind: "server", id: f.id, entry: f }));
    const readopt = account?.admin === true ? entries.filter((f) => f.readopt) : [];
    const rest = entries.filter((f) => !readopt.includes(f));
    const mine = account === null ? [] : rest.filter((f) => f.owner === account.id);
    const others = rest.filter((f) => !mine.includes(f));
    const cards: { title: string; note?: string; cards: Card[] }[] = [
        { title: "改过、等再收录的", note: "收录过、作者改了一下变回了未收录。看过没问题就点开收录", cards: server(readopt) },
        { title: "我的", note: "服务器上你名下的派系：收录了的在开局设置“民间”一栏，没收录的在“未收录”一栏", cards: server(mine) },
        {
            title: "草稿", note: "还没存到服务器上，只在这个浏览器里，别人看不到",
            cards: [...drafts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((d) => ({ kind: "draft", id: d.key, draft: d })),
        },
        { title: "收录的", note: "开局设置打开“民间派系”，这一栏的默认都勾着", cards: server(others.filter((f) => f.adopted)) },
        { title: "大家的", note: "别人存在服务器上、还没收录的，开局设置的“未收录”一栏里勾上才用。点开能试玩、复制一份去改", cards: server(others.filter((f) => !f.adopted)) },
    ];
    const all = cards.flatMap((g) => g.cards);
    /** 批量删除时选不了的卡片：只能试玩时服务器上的都选不了；别人的（不是我的、我也不是管理员）选不了 */
    const lockedCard = (c: Card) => c.kind === "server" && (!writable || !canEditFaction(c.entry, account));

    const open = (card: Card) => {
        if (selecting) {
            if (lockedCard(card)) return;
            setSelected((s) => (s.includes(card.id) ? s.filter((x) => x !== card.id) : [...s, card.id]));
            setConfirming(false);
            return;
        }
        setWorkshopNotice(null);
        if (card.kind === "server") setWorkshopDraft({ record: card.entry.record, base: card.entry.id, key: null });
        else openDraft(card.draft.key);
        navigate({ name: "workshop", section: "factions", edit: true });
    };
    const create = () => {
        setWorkshopNotice(null);
        setWorkshopDraft({ record: emptyRecord(), base: null, key: null });
        navigate({ name: "workshop", section: "factions", edit: true });
    };
    const stopSelecting = () => {
        setSelecting(false);
        setSelected([]);
        setConfirming(false);
    };

    const picked = all.filter((c) => selected.includes(c.id));
    const pickedServer = picked.filter((c): c is Extract<Card, { kind: "server" }> => c.kind === "server");
    const pickedDrafts = picked.filter((c): c is Extract<Card, { kind: "draft" }> => c.kind === "draft");

    const removePicked = async () => {
        if (pickedServer.length > 0 && account === null) return requireLogin(() => undefined, "登录以后才能删服务器上的派系");
        setBusy(true);
        deleteDrafts(pickedDrafts.map((c) => c.draft.key));
        const failed: string[] = [];
        let records = 0;
        for (const c of pickedServer) {
            const reply = await deleteFaction(c.entry.id);
            if (reply.ok) records += reply.data.records;
            else failed.push(`${c.entry.record.name}：${reply.message}`);
        }
        setBusy(false);
        stopSelecting();
        await loadCustomFactions();
        const parts = [
            ...(pickedServer.length - failed.length > 0 ? [`服务器上的 ${pickedServer.length - failed.length} 个派系（连以前的各版一共 ${records} 份）`] : []),
            ...(pickedDrafts.length > 0 ? [`${pickedDrafts.length} 份草稿`] : []),
        ];
        setWorkshopNotice(failed.length > 0
            ? { text: `有 ${failed.length} 个没删掉${parts.length > 0 ? `（删掉了${parts.join("、")}）` : ""}`, problems: failed, bad: true, page: "home" }
            : { text: `删掉了 ${parts.join("、")}`, page: "home" });
    };

    return (
        <Shell wide>
            <div className="codex">
                <header className="page-head ws-home-head">
                    <div className="ws-head-left">
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => navigate({ name: "workshop" })}>← 创意工坊</button>
                        <h1>派系工坊</h1>
                    </div>
                    <div className="ws-home-buttons">
                        <button type="button" className="ui-btn ui-btn-primary" onClick={create}>新增派系</button>
                        <button type="button" className="ui-btn" title="自己写一项能力，在自己的浏览器里试：范例、写法说明、上传、检查、试跑清单" onClick={() => navigate({ name: "workshop", section: "factions", code: true })}>
                            能力代码{trialCount > 0 ? `（试跑 ${trialCount}）` : ""}
                        </button>
                        <button type="button" className={selecting ? "ui-btn ws-danger is-on" : "ui-btn ws-danger"} disabled={all.length === 0} onClick={() => (selecting ? stopSelecting() : setSelecting(true))}>
                            {selecting ? "不删了" : "删除派系"}
                        </button>
                        <button type="button" className="ui-btn" onClick={() => setShowLog(true)}>修改记录</button>
                    </div>
                </header>

                {loaded && listError !== null && (
                    <p className="ui-notice ui-notice-error" role="alert">连不上游戏服务器（{listError}）：看不到服务器上的派系。草稿、新增派系、试玩照常能用</p>
                )}
                {notice !== null && (
                    <div className={notice.bad === true ? "ui-notice ui-notice-error ws-notice" : "ui-notice ws-notice"} role={notice.bad === true ? "alert" : "status"}>
                        <div>
                            {notice.text}
                            {notice.problems !== undefined && <ul>{notice.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                        </div>
                        <button type="button" onClick={() => setWorkshopNotice(null)} aria-label="关闭提示">×</button>
                    </div>
                )}
                {selecting && (
                    <div className="ui-panel ui-pad ws-select-bar" role="status">
                        <span>
                            点卡片选上要删的：选了 {picked.length} 个
                            {!writable ? "（现在只能试玩：只能删草稿，服务器上的派系删不了）" : account?.admin === true ? "" : "（只能删自己的派系和草稿）"}
                        </span>
                        <span className="ws-select-buttons">
                            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => { setSelected(all.filter((c) => !lockedCard(c)).map((c) => c.id)); setConfirming(false); }}>全选</button>
                            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={picked.length === 0} onClick={() => { setSelected([]); setConfirming(false); }}>全不选</button>
                            {confirming ? (
                                <button type="button" className="ui-btn ui-btn-sm ws-danger" disabled={busy} onClick={() => void removePicked()}>确定删除这 {picked.length} 个</button>
                            ) : (
                                <button type="button" className="ui-btn ui-btn-sm ws-danger" disabled={picked.length === 0} onClick={() => setConfirming(true)}>删除选中的</button>
                            )}
                        </span>
                        {confirming && (
                            <p className="ws-warn">
                                要删：{picked.map((c) => (c.kind === "server" ? c.entry.record.name : `${c.draft.record.name}（草稿）`)).join("、")}。
                                {pickedServer.length > 0 && "服务器上的连以前的各版一起删，没有别的派系在用的图也一起删；带它们的老对局不受影响。删了就找不回来了。"}
                                {pickedDrafts.length > 0 && "草稿只在这个浏览器里，删了就找不回来了。"}
                            </p>
                        )}
                    </div>
                )}

                {!loaded && entries.length === 0 && <p className="muted">正在拿服务器上的派系…</p>}
                {cards.filter((g) => g.cards.length > 0).map((g) => (
                    <section key={g.title} className="codex-group">
                        <h3>{g.title} · {g.cards.length}{g.note !== undefined && <small className="ws-group-note">{g.note}</small>}</h3>
                        <div className="codex-grid" style={{ ["--cols" as string]: 6 }}>
                            {g.cards.map((card) => (
                                <FactionCard
                                    key={card.id} card={card} selecting={selecting} selected={selected.includes(card.id)}
                                    disabled={lockedCard(card)} lockedTitle={!writable ? "现在只能试玩：服务器上的派系删不了" : "这是别人的派系，只有作者和管理员能删"}
                                    onClick={() => open(card)}
                                />
                            ))}
                        </div>
                    </section>
                ))}
                {loaded && all.length === 0 && <p className="muted codex-empty">还没有派系。点“新增派系”做第一个</p>}
            </div>
            {showLog && <LogDialog onClose={() => setShowLog(false)} />}
        </Shell>
    );
}

/** 修改记录：谁、什么时候、对哪个派系做了什么；"改了"的下面列出改了哪些地方。删了就是删了，不能从这里载入、找回（12-10） */
function LogDialog({ onClose }: { onClose: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [log, setLog] = useState<FactionLogItem[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (dialog.current && !dialog.current.open) dialog.current.showModal();
        void fetchLog().then((reply) => (reply.ok ? setLog(reply.data.entries) : setError(reply.message)));
    }, []);

    return (
        <dialog ref={dialog} className="ws-log-dialog" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
            <header>
                <h2 className="panel-heading">修改记录</h2>
                <button type="button" className="ui-btn ui-btn-sm" onClick={() => dialog.current?.close()}>关闭</button>
            </header>
            {error !== null && <p className="ui-notice ui-notice-error">{error}</p>}
            {log === null ? <p className="muted">正在拿…</p> : log.length === 0 ? <p className="muted">还没有记录</p> : (
                <ol className="ws-log">
                    {log.map((e) => (
                        <li key={e.seq}>
                            <span className="ws-log-text">
                                <small>{shortTime(e.at)}</small>
                                <span><b>{e.by || "有人"}</b> {ACTION_NAME[e.action]} <b>{e.name}</b></span>
                                {e.changes !== undefined && e.changes.length > 0 && (
                                    <ul className="ws-log-changes">{e.changes.map((c) => <li key={c}>{c}</li>)}</ul>
                                )}
                            </span>
                        </li>
                    ))}
                </ol>
            )}
            <p className="muted ws-hint">“谁”是做这件事的账户当时的昵称（12-11 以前的是他在网站上起的名字，只能当参考）。最多列最近 200 条。</p>
        </dialog>
    );
}
