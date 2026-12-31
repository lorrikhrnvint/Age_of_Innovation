// 地图工坊首页（#/workshop/maps）：服务器上的自制地图（等再收录 / 我的 / 收录的 / 大家的）+ 本浏览器草稿。
import "../../codex/codex.css";
import "../workshop.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
    MAP_VARIANT_LABEL, analyzeMapDef, generateRandomMap, mapRecordToDef, mapVariantOf, normalizeMapRecord,
    type MapRecord, type MapVariant,
} from "@aoi/community";
import { Shell } from "../../../app/Shell.tsx";
import { requireLogin, useAccount } from "../../../app/account.ts";
import { navigate } from "../../../app/router.ts";
import {
    canEditMap, deleteCustomMap, fetchMapLog, loadCustomMaps, useCustomMaps,
    type MapEntry, type MapLogItem,
} from "../../../aoi/customMaps.ts";
import { shortTime } from "../../games/data.ts";
import {
    deleteMapDrafts, mapDraftsOf, openMapDraft, setMapWorkshopDraft, setMapWorkshopNotice,
    useMapWorkshopDraft, useMapWorkshopNotice, type StoredMapDraft,
} from "./mapDraft.ts";
import { MapPreviewSvg } from "./MapPreviewSvg.tsx";

const ACTION_NAME: Record<MapLogItem["action"], string> = {
    create: "新建", edit: "改了", adopt: "收录", unadopt: "取消收录", delete: "删除",
};

type MapCard =
    | { kind: "server"; id: string; entry: MapEntry }
    | { kind: "draft"; id: string; draft: StoredMapDraft };

function MapItemCard({ card, selecting, selected, disabled, lockedTitle, onClick, onCopy }: {
    card: MapCard; selecting: boolean; selected: boolean; disabled: boolean; lockedTitle: string; onClick: () => void; onCopy: () => void;
}) {
    const record: MapRecord = card.kind === "server" ? card.entry.record : card.draft.record;
    const variant = mapVariantOf(record);
    const def = useMemo(() => mapRecordToDef(record, card.id), [record, card.id]);
    const analysis = useMemo(() => {
        try { return analyzeMapDef(def, record.size); } catch { return null; }
    }, [def, record.size]);

    let meta: string;
    let title: string | undefined;
    if (card.kind === "server") {
        const { entry } = card;
        const first = entry.first ?? { author: entry.author, createdAt: entry.createdAt };
        meta = `${first.author || "没留名字"} · 创建于 ${shortTime(first.createdAt)}`;
        if (entry.readopt) meta = `改过，等再收录 · ${meta}`;
        if (entry.first !== undefined && entry.first.createdAt !== entry.createdAt) {
            title = `最后由${entry.author || "有人"}改于 ${shortTime(entry.createdAt)}`;
        }
    } else {
        meta = `草稿 · 改于 ${shortTime(card.draft.updatedAt)}`;
    }
    const isDisabled = selecting && disabled;

    return (
        <div
            role="button"
            tabIndex={isDisabled ? -1 : 0}
            className={`ccard mw-card${selecting ? " is-selecting" : ""}${selected ? " is-selected" : ""}${isDisabled ? " is-disabled" : ""}`}
            aria-disabled={isDisabled || undefined}
            title={isDisabled ? lockedTitle : title}
            onClick={() => { if (!isDisabled) onClick(); }}
            onKeyDown={(e) => {
                if (isDisabled) return;
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onClick();
                }
            }}
            aria-pressed={selecting ? selected : undefined}
        >
            <span className="mw-card-thumb" aria-hidden>
                <MapPreviewSvg def={def} className="mw-card-svg" />
                <span className="mw-card-tags">
                    <i className={`mw-tag ${variant === "ships" ? "mw-tag-ships" : "mw-tag-base"}`}>{MAP_VARIANT_LABEL[variant]}</i>
                    <i className="mw-tag">{record.size === "small" ? "小 9×10" : "大 9×13"}</i>
                    {analysis !== null && <i className="mw-tag mw-tag-score">平衡 {analysis.balanceScore}</i>}
                </span>
            </span>
            {selecting && <i className="ws-card-check" aria-hidden>{selected ? "✓" : ""}</i>}
            <span className="ccard-text">
                <b>{record.name || "（没有名字）"}</b>
                <small>{meta}</small>
                {analysis !== null && (
                    <small className="muted">
                        {analysis.landCount} 陆 / {analysis.riverCount} 河 · {analysis.bridgePairs.length} 架桥
                        {variant === "ships" && record.canals.length > 0 ? ` · ${record.canals.length} 运河` : ""}
                    </small>
                )}
                {!selecting && (
                    <span className="mw-card-actions">
                        <button
                            type="button"
                            className="ui-btn ui-btn-sm ui-btn-quiet mw-card-copy"
                            onClick={(e) => { e.stopPropagation(); onCopy(); }}
                        >
                            复制并修改
                        </button>
                    </span>
                )}
            </span>
        </div>
    );
}

export function MapWorkshopHome() {
    const account = useAccount((s) => s.account);
    const { entries, loaded, error: listError, writable } = useCustomMaps();
    const drafts = mapDraftsOf(useMapWorkshopDraft((s) => s.drafts), account?.id ?? null);
    const notice = useMapWorkshopNotice((s) => (s.notice?.page === "home" ? s.notice : null));
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<string[]>([]);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [showLog, setShowLog] = useState(false);
    const [variantFilter, setVariantFilter] = useState<"all" | MapVariant>("all");

    useEffect(() => { void loadCustomMaps(); }, []);

    const server = (list: MapEntry[]): MapCard[] => list.map((m) => ({ kind: "server", id: m.id, entry: m }));
    const cardVariant = (c: MapCard): MapVariant => mapVariantOf(c.kind === "server" ? c.entry.record : c.draft.record);
    const readopt = account?.admin === true ? entries.filter((m) => m.readopt) : [];
    const rest = entries.filter((m) => !readopt.includes(m));
    const mine = account === null ? [] : rest.filter((m) => m.owner === account.id);
    const others = rest.filter((m) => !mine.includes(m));
    const rawGroups: { title: string; note?: string; cards: MapCard[] }[] = [
        { title: "改过、等再收录的", note: "收录过、作者改了一下变回了未收录。看过没问题就点开收录", cards: server(readopt) },
        { title: "我的", note: "服务器上你名下的自制地图，在开局设置“自制地图”里随时可用", cards: server(mine) },
        {
            title: "草稿", note: "还没存到服务器上，只在这个浏览器里，别人看不到",
            cards: [...drafts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((d) => ({ kind: "draft", id: d.key, draft: d })),
        },
        { title: "收录的", note: "经管理员收录的精选社区地图，在开局设置“自制地图 → 已收录”中展示", cards: server(others.filter((m) => m.adopted)) },
        { title: "大家的", note: "别人存在服务器上的自制地图。点开能查看平衡体检、试玩、复制一份去改", cards: server(others.filter((m) => !m.adopted)) },
    ];
    const allUnfiltered = rawGroups.flatMap((g) => g.cards);
    const baseCount = allUnfiltered.filter((c) => cardVariant(c) === "base").length;
    const shipsCount = allUnfiltered.filter((c) => cardVariant(c) === "ships").length;
    const groups = variantFilter === "all"
        ? rawGroups
        : rawGroups.map((g) => ({ ...g, cards: g.cards.filter((c) => cardVariant(c) === variantFilter) }));
    const all = groups.flatMap((g) => g.cards);
    const lockedCard = (c: MapCard) => c.kind === "server" && (!writable || !canEditMap(c.entry, account));

    const open = (card: MapCard) => {
        if (selecting) {
            if (lockedCard(card)) return;
            setSelected((s) => (s.includes(card.id) ? s.filter((x) => x !== card.id) : [...s, card.id]));
            setConfirming(false);
            return;
        }
        setMapWorkshopNotice(null);
        if (card.kind === "server") setMapWorkshopDraft({ record: card.entry.record, base: card.entry.id, key: null });
        else openMapDraft(card.draft.key);
        navigate({ name: "workshop", section: "maps", edit: true });
    };

    const copyAndEdit = (card: MapCard) => {
        const rec = card.kind === "server" ? card.entry.record : card.draft.record;
        const baseName = rec.name.replace(/（副本）$/, "").trim() || "未命名地图";
        const copied: MapRecord = normalizeMapRecord({ ...rec, name: `${baseName.slice(0, 20)}（副本）` });
        setMapWorkshopDraft({ record: copied, base: null, key: null });
        setMapWorkshopNotice({ text: `已复制「${rec.name || "未命名地图"}」为新副本，现在可以自由修改并另存为新地图` });
        navigate({ name: "workshop", section: "maps", edit: true });
    };

    const createRandom = (variant: MapVariant) => {
        setMapWorkshopNotice(null);
        const seed = `map-${Math.floor(Math.random() * 100000)}`;
        const gen = generateRandomMap({ size: "base", variant, riverMode: "official", seed });
        setMapWorkshopDraft({ record: gen.record, base: null, key: null });
        navigate({ name: "workshop", section: "maps", edit: true });
    };

    const switchFilter = (next: "all" | MapVariant) => {
        setVariantFilter(next);
        setSelected([]);
        setConfirming(false);
    };

    const stopSelecting = () => {
        setSelecting(false);
        setSelected([]);
        setConfirming(false);
    };

    const picked = all.filter((c) => selected.includes(c.id));
    const pickedServer = picked.filter((c): c is Extract<MapCard, { kind: "server" }> => c.kind === "server");
    const pickedDrafts = picked.filter((c): c is Extract<MapCard, { kind: "draft" }> => c.kind === "draft");

    const removePicked = async () => {
        if (pickedServer.length > 0 && account === null) return requireLogin(() => undefined, "登录以后才能删服务器上的地图");
        setBusy(true);
        deleteMapDrafts(pickedDrafts.map((c) => c.draft.key));
        const failed: string[] = [];
        let records = 0;
        for (const c of pickedServer) {
            const reply = await deleteCustomMap(c.entry.id);
            if (reply.ok) records += reply.data.records;
            else failed.push(`${c.entry.record.name}：${reply.message}`);
        }
        setBusy(false);
        stopSelecting();
        await loadCustomMaps();
        const parts = [
            ...(pickedServer.length - failed.length > 0 ? [`服务器上的 ${pickedServer.length - failed.length} 张地图（含旧版共 ${records} 份）`] : []),
            ...(pickedDrafts.length > 0 ? [`${pickedDrafts.length} 份草稿`] : []),
        ];
        setMapWorkshopNotice(failed.length > 0
            ? { text: `有 ${failed.length} 张没删掉${parts.length > 0 ? `（删掉了${parts.join("、")}）` : ""}`, problems: failed, bad: true, page: "home" }
            : { text: `删掉了 ${parts.join("、")}`, page: "home" });
    };

    return (
        <Shell wide>
            <div className="codex">
                <header className="page-head ws-home-head">
                    <div className="ws-head-left">
                        <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => navigate({ name: "workshop" })}>← 创意工坊</button>
                        <h1>地图工坊</h1>
                    </div>
                    <div className="ws-home-buttons">
                        <button
                            type="button"
                            className={variantFilter === "ships" ? "ui-btn" : "ui-btn ui-btn-primary"}
                            onClick={() => createRandom("base")}
                        >
                            新增基础地图
                        </button>
                        <button
                            type="button"
                            className={variantFilter === "ships" ? "ui-btn ui-btn-primary" : "ui-btn"}
                            onClick={() => createRandom("ships")}
                        >
                            新增船扩地图
                        </button>
                        <button
                            type="button"
                            className={selecting ? "ui-btn ws-danger is-on" : "ui-btn ws-danger"}
                            disabled={all.length === 0}
                            onClick={() => (selecting ? stopSelecting() : setSelecting(true))}
                        >
                            {selecting ? "不删了" : "删除地图"}
                        </button>
                        <button type="button" className="ui-btn" onClick={() => setShowLog(true)}>修改记录</button>
                    </div>
                </header>

                <div className="mw-filter-bar">
                    <div className="ui-seg" role="radiogroup" aria-label="按地图类型筛选">
                        <button
                            type="button" role="radio" aria-checked={variantFilter === "all"}
                            className={variantFilter === "all" ? "on" : undefined}
                            onClick={() => switchFilter("all")}
                        >
                            全部（{allUnfiltered.length}）
                        </button>
                        <button
                            type="button" role="radio" aria-checked={variantFilter === "base"}
                            className={variantFilter === "base" ? "on" : undefined}
                            onClick={() => switchFilter("base")}
                        >
                            基础地图（{baseCount}）
                        </button>
                        <button
                            type="button" role="radio" aria-checked={variantFilter === "ships"}
                            className={variantFilter === "ships" ? "on" : undefined}
                            onClick={() => switchFilter("ships")}
                        >
                            船扩地图（{shipsCount}）
                        </button>
                    </div>
                    <small className="muted mw-filter-note">
                        {variantFilter === "base"
                            ? "基础地图：用于常规 / 过去与未来 / 拆城扩对局，不含船扩运河"
                            : variantFilter === "ships"
                                ? "船扩地图：支持配置船扩运河与航行布局，试玩自动开启船扩"
                                : "基础地图用于常规与拆城扩对局；船扩地图支持船扩运河与航行布局"}
                    </small>
                </div>

                {loaded && listError !== null && (
                    <p className="ui-notice ui-notice-error" role="alert">连不上游戏服务器（{listError}）：看不到服务器上的地图。草稿、随机生成与本地试玩照常能用</p>
                )}
                {notice !== null && (
                    <div className={notice.bad === true ? "ui-notice ui-notice-error ws-notice" : "ui-notice ws-notice"} role={notice.bad === true ? "alert" : "status"}>
                        <div>
                            {notice.text}
                            {notice.problems !== undefined && <ul>{notice.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
                        </div>
                        <button type="button" onClick={() => setMapWorkshopNotice(null)} aria-label="关闭提示">×</button>
                    </div>
                )}

                {selecting && (
                    <div className="ui-panel ui-pad ws-select-bar" role="status">
                        <span>
                            点卡片选上要删的：选了 {picked.length} 张
                            {!writable ? "（现在只能试玩：只能删草稿，服务器上的地图删不了）" : account?.admin === true ? "" : "（只能删自己的地图和草稿）"}
                        </span>
                        <span className="ws-select-buttons">
                            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" onClick={() => { setSelected(all.filter((c) => !lockedCard(c)).map((c) => c.id)); setConfirming(false); }}>全选</button>
                            <button type="button" className="ui-btn ui-btn-sm ui-btn-quiet" disabled={picked.length === 0} onClick={() => { setSelected([]); setConfirming(false); }}>全不选</button>
                            {confirming ? (
                                <button type="button" className="ui-btn ui-btn-sm ws-danger" disabled={busy} onClick={() => void removePicked()}>确定删除这 {picked.length} 张</button>
                            ) : (
                                <button type="button" className="ui-btn ui-btn-sm ws-danger" disabled={picked.length === 0} onClick={() => setConfirming(true)}>删除选中的</button>
                            )}
                        </span>
                        {confirming && (
                            <p className="ws-warn">
                                要删：{picked.map((c) => (c.kind === "server" ? c.entry.record.name : `${c.draft.record.name}（草稿）`)).join("、")}。
                                带它们的历史对局自带地图快照，不受影响。删了就找不回来了。
                            </p>
                        )}
                    </div>
                )}

                {!loaded && entries.length === 0 && <p className="muted">正在拿服务器上的地图…</p>}
                {groups.filter((g) => g.cards.length > 0).map((g) => (
                    <section key={g.title} className="codex-group">
                        <h3>{g.title} · {g.cards.length}{g.note !== undefined && <small className="ws-group-note">{g.note}</small>}</h3>
                        <div className="codex-grid mw-grid">
                            {g.cards.map((card) => (
                                <MapItemCard
                                    key={card.id}
                                    card={card}
                                    selecting={selecting}
                                    selected={selected.includes(card.id)}
                                    disabled={lockedCard(card)}
                                    lockedTitle={!writable ? "现在只能试玩：服务器上的地图删不了" : "这是别人的地图，只有作者和管理员能删"}
                                    onClick={() => open(card)}
                                    onCopy={() => copyAndEdit(card)}
                                />
                            ))}
                        </div>
                    </section>
                ))}
                {loaded && all.length === 0 && (
                    <p className="muted codex-empty">
                        {allUnfiltered.length === 0
                            ? "还没有自制地图。点“新增基础地图”或“新增船扩地图”创作第一张吧！"
                            : `当前分类下还没有${variantFilter === "ships" ? "船扩地图" : "基础地图"}，点右上角“新增${variantFilter === "ships" ? "船扩地图" : "基础地图"}”创作一张吧！`}
                    </p>
                )}
            </div>
            {showLog && <MapLogDialog onClose={() => setShowLog(false)} />}
        </Shell>
    );
}

function MapLogDialog({ onClose }: { onClose: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [log, setLog] = useState<MapLogItem[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        if (dialog.current && !dialog.current.open) dialog.current.showModal();
        void fetchMapLog().then((reply) => (reply.ok ? setLog(reply.data.entries) : setError(reply.message)));
    }, []);

    return (
        <dialog ref={dialog} className="ws-log-dialog" onClose={onClose} onClick={(e) => { if (e.target === dialog.current) dialog.current?.close(); }}>
            <header>
                <h2 className="panel-heading">地图工坊修改记录</h2>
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
            <p className="muted ws-hint">最多列最近 200 条操作记录。</p>
        </dialog>
    );
}
