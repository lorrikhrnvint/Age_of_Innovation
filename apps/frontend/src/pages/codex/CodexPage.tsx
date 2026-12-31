import "./codex.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "../../app/Shell.tsx";
import { href, navigate } from "../../app/router.ts";
import { useMissingAssets } from "../../aoi/assets.ts";
import { loadCustomFactions, useCustomFactions } from "../../aoi/customFactions.ts";
import { openAccountDialog } from "../../app/account.ts";
import { CATEGORIES, categoriesOf, groupsOf, itemsOf, viewOf, withCustomFactions, type CodexCategory, type CodexItem } from "./data.ts";
import { EDITIONS, setCodexEdition, useCodexEdition, type CodexEdition } from "./edition.ts";

/**
 * #/codex/分类/组件：组件图鉴。上面是分类页签和搜索，下面是卡片网格；
 * 网址里带了组件就打开它的大图。卡片和大图的样式照开局工具（codex.css）。
 * 标题右边切换"官方基础 / DIY@洛瑞 / DIY@pyc / 官方扩展 / 船扩 / 民间"：卡片换成那一套的说明和图，
 * "官方扩展"另外多出扩展的组件，"船扩"只看船扩的全部配件（船扩不是官方扩展，单独占一条）
 */
export function CodexPage({ category, item }: { category: string | null; item: string | null }) {
    const edition = useCodexEdition((s) => s.edition);
    // 派系工坊里做的派系：从服务器拿名单（拿过就不再拿），"民间"这一套里列出来
    const entries = useCustomFactions((s) => s.entries);
    const loaded = useCustomFactions((s) => s.loaded);
    const needLogin = useCustomFactions((s) => s.needLogin);   // 没登录看不到自制的派系（M8-3 第 2 步）
    useEffect(() => { if (!loaded) void loadCustomFactions(); }, [loaded]);
    // 自制派系的派系板是现画的（customFactions.ts 的 composeBoard），画好以后 swapped 会变：重新拿一遍图的地址
    const swapped = useMissingAssets((s) => s.swapped);
    const all = useMemo(() => (swapped >= 0 ? withCustomFactions(entries) : []), [entries, swapped]);
    const categories = categoriesOf(edition, all);
    // 直接点开 #/codex/rebuild（或 #/codex/ships、#/codex/diyPalaces）时，版本也跟到那一套：
    // 不然浏览器里存的还是上次那套（比如"官方基础"），地址写着拆城与重建，列出来的却是基础的那一堆
    useEffect(() => {
        if (category === null) return;
        const only = CATEGORIES.find((c) => c.id === category)?.editions;
        if (only === undefined || only.includes(edition)) return;
        if (only.includes("rebuild")) setCodexEdition("rebuild");
        else if (only.includes("ships")) setCodexEdition("ships");
        else if (only.includes("diyPalaces")) setCodexEdition("diyPalaces");
    }, [category, edition]);
    const current = categories.find((c) => c.id === category) ?? categories[0];
    const [query, setQuery] = useState("");
    const [subTab, setSubTab] = useState<string | null>(null);
    const q = query.trim();
    // 切换版本或主分类时回到「全部」
    useEffect(() => { setSubTab(null); }, [edition, current.id]);

    // 搜索：这一套里所有分类，名字或说明里有这几个字的
    const results = useMemo(() => {
        if (q === "") return null;
        return categoriesOf(edition, all)
            .map((c) => ({
                category: c,
                items: itemsOf(c, edition).filter((i) => {
                    const v = viewOf(i, edition);
                    return v.name.includes(q) || v.lines.some((l) => l.includes(q));
                }),
            }))
            .filter((r) => r.items.length > 0);
    }, [q, edition, all]);

    const open = (c: CodexCategory, i: CodexItem) => navigate({ name: "codex", category: c.id, item: i.id });
    // 换成"船扩""拆城与重建"或"DIY 宫殿"那一套时网址也跟到对应分类：不然地址栏还写着上一类，刷新或互切回来对不上
    const pickEdition = (e: CodexEdition) => {
        setCodexEdition(e);
        if (e === "ships") navigate({ name: "codex", category: "ships", item: null }, true);
        else if (e === "rebuild") navigate({ name: "codex", category: "rebuild", item: null }, true);
        else if (e === "diyPalaces") navigate({ name: "codex", category: "diyPalaces", item: null }, true);
        else if (category === "ships" || category === "rebuild" || category === "diyPalaces") navigate({ name: "codex", category: null, item: null }, true);
    };
    // 大图：在整类里找（包括这一套里看不到的扩展组件），分享出去的链接换了一套也能打开
    const openCategory = item === null ? null : current;
    const openItem = openCategory ? itemsOf(openCategory).find((i) => i.id === item) ?? null : null;
    const groups = groupsOf(current, edition);
    // 船扩这种单一大类包含多种小类分组时，在页签栏里提供「全部」+ 各小类筛选页签
    const subGroups = categories.length === 1 && groups.length > 1 && groups.every((g) => g.id !== undefined) ? groups : null;
    const activeSub = subGroups?.find((g) => g.id === subTab) ?? null;
    const shownGroups = activeSub ? [activeSub] : groups;
    const detailItems = activeSub ? activeSub.items : undefined;

    const activeEditionInfo = EDITIONS.find((e) => e.id === edition);

    return (
        <Shell>
            <div className="codex codex-page">
                <header className="codex-head">
                    <div>
                        <span className="ui-kicker">组件图鉴</span>
                        <h1>
                            {results ? `搜索「${q}」` : current.name}
                            {!results && activeEditionInfo?.credit && (
                                <span className="codex-head-credit">{activeEditionInfo.credit}</span>
                            )}
                            <small>{results ? `${results.reduce((n, r) => n + r.items.length, 0)} 件` : current.note}</small>
                        </h1>
                    </div>
                    <EditionSwitch edition={edition} onPick={pickEdition} />
                    <label className="codex-search">
                        <span aria-hidden>⌕</span>
                        <input value={query} placeholder="搜索：铲、书、能量、学者……" onChange={(e) => setQuery(e.target.value)} aria-label="搜索组件" />
                        {query && <button type="button" onClick={() => setQuery("")} aria-label="清空">×</button>}
                    </label>
                </header>

                {/* 多大类时摆主分类页签；船扩这种单大类多小类时，摆「全部 + 各小类」筛选页签 */}
                {categories.length > 1 && (
                    <nav className="codex-tabs" aria-label="分类">
                        {categories.map((c) => (
                            <a
                                key={c.id} href={href({ name: "codex", category: c.id, item: null })}
                                className={!results && c.id === current.id ? "codex-tab on" : "codex-tab"}
                                onClick={() => setQuery("")}
                            >
                                {c.name}<em>{itemsOf(c, edition).length}</em>
                            </a>
                        ))}
                    </nav>
                )}
                {subGroups && (
                    <nav className="codex-tabs" aria-label={`${current.name}小类筛选`}>
                        <button
                            type="button"
                            className={!results && activeSub === null ? "codex-tab on" : "codex-tab"}
                            onClick={() => { setSubTab(null); setQuery(""); }}
                        >
                            全部<em>{itemsOf(current, edition).length}</em>
                        </button>
                        {subGroups.map((g) => (
                            <button
                                key={g.id}
                                type="button"
                                className={!results && activeSub?.id === g.id ? "codex-tab on" : "codex-tab"}
                                onClick={() => { setSubTab(g.id!); setQuery(""); }}
                            >
                                {g.tabLabel ?? g.title}<em>{g.items.length}</em>
                            </button>
                        ))}
                    </nav>
                )}

                {needLogin && edition === "community" && (
                    <p className="muted codex-login">
                        派系工坊里大家做的派系，要<button type="button" className="link-btn" onClick={() => openAccountDialog("login", "登录以后能看民间派系")}>登录</button>以后才看得到
                    </p>
                )}

                {results ? (
                    results.length === 0 ? <p className="muted codex-empty">没有找到。换个词试试，比如"工具""学科"。</p> : results.map((r) => (
                        <CardGroup key={r.category.id} category={r.category} title={r.category.name} items={r.items} edition={edition} onOpen={open} />
                    ))
                ) : (
                    shownGroups.map((g, k) => (
                        <CardGroup key={g.id ?? k} category={current} cols={g.cols} title={groups.length > 1 ? g.title : null} items={g.items} edition={edition} onOpen={open} />
                    ))
                )}
            </div>
            {openCategory && openItem && <Detail category={openCategory} item={openItem} edition={edition} scope={detailItems} />}
        </Shell>
    );
}

/** 官方基础 / DIY@洛瑞 / DIY@pyc / 官方扩展 / 船扩 / 民间 */
function EditionSwitch({ edition, only, onPick }: {
    edition: CodexEdition; only?: CodexEdition[]; onPick?: (e: CodexEdition) => void;
}) {
    const list = only ? EDITIONS.filter((e) => only.includes(e.id)) : EDITIONS;
    return (
        <div className="codex-editions" role="radiogroup" aria-label="版本">
            {list.map((e) => (
                <button
                    key={e.id} type="button" role="radio" aria-checked={e.id === edition} title={e.note}
                    className={e.id === edition ? "on" : undefined}
                    onClick={() => (onPick ? onPick(e.id) : setCodexEdition(e.id))}
                >
                    {e.label}
                </button>
            ))}
        </div>
    );
}

function CardGroup({ category, cols, title, items, edition, onOpen }: {
    category: CodexCategory; cols?: number; title: string | null; items: CodexItem[]; edition: CodexEdition; onOpen: (c: CodexCategory, i: CodexItem) => void;
}) {
    return (
        <section className="codex-group">
            {title && <h3>{title} · {items.length}</h3>}
            <div className="codex-grid" style={{ ["--cols" as string]: cols ?? category.cols }}>
                {items.map((i) => {
                    const v = viewOf(i, edition);
                    return (
                        <button key={i.id} type="button" className="ccard" onClick={() => onOpen(category, i)} aria-label={`查看 ${v.name} 的大图`}>
                            <CardArt category={category} img={v.img} focus={i.focus} ratio={i.ratio} />
                            <span className="ccard-text">
                                <b>{i.color && <i className="ccard-dot" style={{ background: i.color }} aria-hidden />}{v.name}</b>
                                <small>{v.note}</small>
                            </span>
                        </button>
                    );
                })}
            </div>
        </section>
    );
}

function CardArt({ category, img, focus, ratio }: {
    category: CodexCategory; img: string; focus?: { x: number; y: number }; ratio?: number;
}) {
    if (category.shape.kind === "portrait") {
        // 图放大到卡片宽度的 227%（高度大约是卡片的 224%）。把人物那一点放在卡片中间：background-position 的百分比 = (点 × 倍数 − 0.5) ÷ (倍数 − 1)
        const position = focus === undefined ? undefined
            : `${((focus.x * 2.27 - 0.5) / 1.27) * 100}% ${((focus.y * 2.24 - 0.5) / 1.24) * 100}%`;
        return <span className="ccard-art ccard-portrait" style={{ backgroundImage: `url(${img})`, backgroundPosition: position }} aria-hidden />;
    }
    // 同一类里图片长宽比不一样的（船扩：竖着的牌和横着的板块混在一类里），单个组件可以自己写一个
    const aspect = ratio ?? category.shape.ratio;
    return (
        <span className="ccard-art ccard-contain" style={{ aspectRatio: String(aspect) }} aria-hidden>
            <img src={img} alt="" loading="lazy" draggable={false} />
        </span>
    );
}

/**
 * 大图：开局工具那样的对话框。左右方向键、两边的箭头翻到同一类的上一个、下一个。
 * 有几个版本的组件（派系、创新板块），上面可以直接切换，和图鉴页上的切换是同一个
 */
function Detail({ category, item, edition, scope }: { category: CodexCategory; item: CodexItem; edition: CodexEdition; scope?: CodexItem[] }) {
    const dialog = useRef<HTMLDialogElement>(null);
    // 翻页在这一套（或当前选中的小类）能看到的组件里翻；打开的是这一套里看不到的（比如别人分享的扩展组件链接），就在整类里翻
    const visible = scope ?? itemsOf(category, edition);
    const items = visible.some((i) => i.id === item.id) ? visible : itemsOf(category);
    const index = items.findIndex((i) => i.id === item.id);
    const close = () => navigate({ name: "codex", category: category.id, item: null }, true);
    const go = (step: number) => {
        const next = items[(index + step + items.length) % items.length];
        navigate({ name: "codex", category: category.id, item: next.id }, true);
    };

    useEffect(() => {
        if (dialog.current && !dialog.current.open) dialog.current.showModal();
    }, []);
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "ArrowLeft") go(-1);
            if (e.key === "ArrowRight") go(1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    const { img, lines, name: title } = viewOf(item, edition);
    // 这个组件有哪几套不一样：官方基础，加上写了版本的那几套
    const versions = item.versions ? (["base", ...Object.keys(item.versions)] as CodexEdition[]) : null;
    return (
        <dialog
            ref={dialog} className="cdetail"
            onCancel={(e) => { e.preventDefault(); close(); }}
            // 点对话框外面（背景）关上：点到的是 <dialog> 自己而不是里面的东西
            onClick={(e) => { if (e.target === e.currentTarget) close(); }}
        >
            <header>
                <h2>{item.color && <i className="ccard-dot" style={{ background: item.color }} aria-hidden />}{title}</h2>
                <span className="cdetail-tag">{category.name}</span>
                <span className="cdetail-count">{index + 1} / {items.length}</span>
                <button type="button" className="cbtn" onClick={close}>关闭</button>
            </header>
            {versions && (
                <div className="cdetail-variants">
                    {/* "官方扩展"里基础组件用的是官方基础那一版 */}
                    <EditionSwitch edition={versions.includes(edition) ? edition : "base"} only={versions} />
                </div>
            )}
            <div className="cdetail-art">
                <button type="button" className="cdetail-nav cdetail-prev" onClick={() => go(-1)} aria-label="上一个">‹</button>
                <img key={img} src={img} alt={title} />
                <button type="button" className="cdetail-nav cdetail-next" onClick={() => go(1)} aria-label="下一个">›</button>
            </div>
            <ul className="cdetail-lines">
                {lines.map((l) => <li key={l}>{l}</li>)}
            </ul>
        </dialog>
    );
}
