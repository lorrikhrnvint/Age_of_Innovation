import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
    DRAFT_CATEGORIES, SHIP_SKILLS, draftCategories,
    type BonusTileId, type DraftItem, type FactionId, type GameState, type Move, type PalaceTileId, type Seat,
    type SetupOptions, type ShipSkillId, type Terrain,
} from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import { factionRulesText, factionTitle, palaceTitle } from "./describe.ts";
import { DRAFT_CATEGORY_NAME, TERRAIN_NAME, bonusTileLabel } from "./labels.ts";
import { bonusArt, factionArt, palaceArt } from "./assets.ts";
import { Art } from "./pieces.tsx";
import { ShipSkillArt } from "./shipSkillArt.tsx";

interface Props {
    state: GameState;
    /** 现在由谁操作；只读预览时为 null */
    actor: Seat | null;
    name: (seat: Seat) => string;
    send?: (move: Move) => void;
    /** 自主设置阶段时，打开自主设置弹窗的回调（仅房主有效） */
    onOpenCustomSetup?: () => void;
}

/**
 * 开局选择：放在底栏（这时还没有玩家板可以显示）。
 * 固定组合 7 组，或者轮抽的 4 类东西（地形转换圈在左栏玩家卡片下面，见 TerrainWheel）
 */
export function SetupPanel(props: Props) {
    return <SetupChoices {...props} />;
}

/** 地形转换圈：7 种地形围成一圈，改造时沿着圈走，隔几格就要几把铲子。开局时放在左栏玩家卡片下面 */
export function TerrainWheel() {
    return (
        <figure className="terrain-wheel" title="地形转换：沿着圈走，相邻的地形 1 铲，隔一种 2 铲，最远（隔两种）3 铲">
            <Art kind="board" id="terrainWheel" alt="地形转换圈" />
            <figcaption>地形转换<small>相邻 1 铲<br />隔一种 2 铲<br />最远 3 铲</small></figcaption>
        </figure>
    );
}

/** 固定组合开局显示 7 组；轮抽开局显示 4 类东西和每人已经拿到的 */
/** 这局随机池里加了几个民间派系：写在"派系：官方规则"后面；一个都没加就什么都不写 */
function communityNote(options: SetupOptions): string {
    const f = options.communityFactions?.length ?? 0;
    const p = options.communityPalaces?.length ?? 0;
    return [
        f > 0 ? `，随机池里加了 ${f} 个民间派系` : "",
        p > 0 ? `，宫殿池里加了 ${p} 个 DIY 宫殿` : "",
    ].join("");
}

function SetupChoices({ state, actor, name, send, onOpenCustomSetup }: Props) {
    const d = state.pending[0];
    const myDecision = d !== undefined && d.seat === actor && send !== undefined;

    if (d?.kind === "customSetup") {
        return (
            <section className="setup" aria-label="自主开局设置">
                <p className="setup-title">
                    {myDecision
                        ? "请完成本局的自主开局设置（回合计分板、创新板块、能力板块、书本行动）"
                        : `等待房主（${name(d.seat)}）完成自主开局设置…`}
                    <small className="setup-rules">
                        完成后将进入{state.options.setupMode.kind === "sets" ? "选开局组合" : "轮抽"}。
                    </small>
                </p>
                {myDecision && onOpenCustomSetup && (
                    <p>
                        <button type="button" className="btn btn-primary" onClick={onOpenCustomSetup}>
                            打开自主开局设置面板
                        </button>
                    </p>
                )}
            </section>
        );
    }

    if (d?.kind === "customBonusTiles") {
        return (
            <section className="setup" aria-label="自主设置剩余回合奖励板">
                <p className="setup-title">
                    {myDecision
                        ? `所有玩家已完成轮抽，请自主设置摆放到场上的 ${d.count} 块剩余回合奖励板块`
                        : `所有玩家已完成轮抽，等待房主（${name(d.seat)}）设置场上剩余的 ${d.count} 块回合奖励板块…`}
                    <small className="setup-rules">
                        完成后将开始放初始工坊。
                    </small>
                </p>
                {myDecision && onOpenCustomSetup && (
                    <p>
                        <button type="button" className="btn btn-primary" onClick={onOpenCustomSetup}>
                            打开剩余回合奖励板设置面板
                        </button>
                    </p>
                )}
            </section>
        );
    }

    // 船扩：船厂技能板块。这局翻开 5 块（5 人 6 块、全摆轮抽 10 块），
    // 选完轮抽 / 开局组合以后按行动顺序每人挑 1 块，挂在自己的船厂面板上
    if (d?.kind === "shipSkill") {
        const options = myDecision ? d.options : [];
        return (
            <section className="setup" aria-label="选船厂技能板块">
                <p className="setup-title">
                    {myDecision ? `${name(d.seat)}挑一块船厂技能板块` : `${name(d.seat)}在挑船厂技能板块`}
                    <small className="setup-rules">
                        这局翻开 {state.board.shipSkills?.length ?? d.options.length} 块，每人 1 块；
                        只有把自己的行会升级成船厂（4 工具 6 金币）以后才能做上面印的特殊行动，
                        船厂建好的那一下先拿一次上面"1x"（一次性）的奖励
                    </small>
                </p>
                <ul className="ship-skill-pick">
                    {d.options.map((id) => (
                        <li key={id}>
                            <button
                                type="button"
                                className="ship-skill-card"
                                disabled={!options.includes(id)}
                                onClick={() => send!({ t: "decide", id: d.id, choice: { kind: "shipSkill", tile: id } })}
                                title={SHIP_SKILLS[id].text}
                            >
                                <ShipSkillArt id={id} />
                                <small className="ship-skill-text">{SHIP_SKILLS[id].text}</small>
                            </button>
                        </li>
                    ))}
                </ul>
            </section>
        );
    }

    if (state.options.setupMode.kind === "sets") {
        const options = myDecision && d.kind === "pickSet" ? d.options : [];
        return (
            <section className="setup" aria-label="选开局组合">
                <p className="setup-title">
                    {d?.kind === "pickSet" ? `${name(d.seat)}选一组：规划板 + 派系 + 回合奖励板块` : "开局组合"}
                    <small className="setup-rules">派系：{factionRulesText(state.options)}{communityNote(state.options)}（鼠标停在派系板上看能力）</small>
                </p>
                <ul className="setup-sets">
                    {state.board.setupSets.map((set) => {
                        const can = options.includes(set.id);
                        return (
                            <li key={set.id}>
                                <button
                                    type="button"
                                    className={"setup-card" + (set.takenBy !== null ? " setup-taken" : "")}
                                    disabled={!can}
                                    onClick={() => send!({ t: "decide", id: d.id, choice: { kind: "pickSet", set: set.id } })}
                                    style={{ ["--seat-color" as string]: TERRAIN_COLOR[set.planning] }}
                                >
                                    <PlanningCard terrain={set.planning} />
                                    <FactionCard id={set.faction} options={state.options} />
                                    <BonusChip id={set.bonusTile} options={state.options} />
                                    {set.takenBy !== null && <span className="setup-stamp">{name(set.takenBy)}选了</span>}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </section>
        );
    }

    const pool = state.board.draft!;
    const options = myDecision && d.kind === "draftPick" ? d.options : [];
    const can = (item: DraftItem) => options.some((o) => o.category === item.category && o.id === item.id);
    const pick = (item: DraftItem) => send!({ t: "decide", id: d.id, choice: { kind: "draftPick", item } });

    return (
        <section className="setup" aria-label="轮抽">
            <p className="setup-title">
                {d?.kind === "draftPick" ? `${name(d.seat)}拿一样（每类只能拿一个）` : "轮抽"}
            </p>
            <div className={state.options.setupMode.kind === "draft" && state.options.setupMode.all ? "draft draft-all" : "draft"}>
                <DraftColumn category="planning" count={pool.planning.length}>
                    {pool.planning.map((id) => (
                        <ItemButton key={id} item={{ category: "planning", id }} can={can} pick={pick}><PlanningCard terrain={id} /></ItemButton>
                    ))}
                </DraftColumn>
                <DraftColumn category="faction" count={pool.faction.length}>
                    {pool.faction.map((id) => (
                        <ItemButton key={id} item={{ category: "faction", id }} can={can} pick={pick}><FactionCard id={id} options={state.options} /></ItemButton>
                    ))}
                </DraftColumn>
                <DraftColumn category="bonusTile" count={pool.bonusTile.length} keepOpen={pool.besideBonusTile !== undefined}>
                    {pool.bonusTile.map((id) => (
                        <ItemButton key={id} item={{ category: "bonusTile", id }} can={can} pick={pick}><BonusChip id={id} options={state.options} bare /></ItemButton>
                    ))}
                    {/* 博物学家：Ban & pick 时留出的一块（放在末尾、和别人隔开一段、不能拿，开局结束时归博物学家） */}
                    {pool.besideBonusTile !== undefined && (
                        <li className="draft-beside">
                            <div className="draft-beside-box" title="博物学家：这块放在它的角色板旁边，轮抽时不能拿，开局结束时归博物学家">
                                <BonusChip id={pool.besideBonusTile} options={state.options} bare />
                                <span className="draft-beside-label">博物学家</span>
                            </div>
                        </li>
                    )}
                </DraftColumn>
                <DraftColumn category="palaceTile" count={pool.palaceTile.length}>
                    {pool.palaceTile.map((id) => (
                        <ItemButton key={id} item={{ category: "palaceTile", id }} can={can} pick={pick}><PalaceChip id={id} options={state.options} /></ItemButton>
                    ))}
                </DraftColumn>
                {/* 船厂技能板块只有开了船扩的局才有（没开时池子是空的，这一列不摆） */}
                {pool.shipSkill.length > 0 && (
                    <DraftColumn category="shipSkill" count={pool.shipSkill.length}>
                        {pool.shipSkill.map((id) => (
                            <ItemButton key={id} item={{ category: "shipSkill", id }} can={can} pick={pick}>
                                <ShipSkillArt id={id} className="draft-ship-skill" title={SHIP_SKILLS[id].text} />
                            </ItemButton>
                        ))}
                    </DraftColumn>
                )}
            </div>
            <table className="draft-picks">
                <caption>已经拿到的</caption>
                <thead>
                    {/* 这一局有哪几类就列哪几类（没开船扩的局没有"船厂技能"这一列，老对局也照引擎算） */}
                    <tr><th scope="col">玩家</th>{draftCategories(state).map((c) => <th key={c} scope="col">{DRAFT_CATEGORY_NAME[c]}</th>)}</tr>
                </thead>
                <tbody>
                    {state.turnOrder.map((seat) => {
                        const p = pool.picks[seat];
                        return (
                            <tr key={seat}>
                                <th scope="row">{name(seat)}</th>
                                <td>{p.planning ? <PlanningCard terrain={p.planning} /> : "—"}</td>
                                <td>{p.faction ? <FactionCard id={p.faction} options={state.options} /> : "—"}</td>
                                <td>{p.bonusTile ? <BonusChip id={p.bonusTile} options={state.options} /> : "—"}</td>
                                <td>{p.palaceTile ? <PalaceChip id={p.palaceTile} options={state.options} /> : "—"}</td>
                                {pool.shipSkill.length > 0
                                    && <td>{p.shipSkill ? <ShipSkillArt id={p.shipSkill} className="draft-ship-skill tiny" title={SHIP_SKILLS[p.shipSkill].text} /> : "—"}</td>}
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </section>
    );
}

const DRAFT_MAX_ROWS: Record<DraftItem["category"], number> = {
    planning: 2,
    faction: 3,
    bonusTile: 2,
    palaceTile: 3,
    // 船扩：船厂技能板块比派系板窄，一层摆 2 个刚好
    shipSkill: 2,
};

function DraftColumn({ category, count, keepOpen = false, children }: { category: DraftItem["category"]; count: number; keepOpen?: boolean; children: ReactNode }) {
    const maxRows = DRAFT_MAX_ROWS[category];
    const scrollRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const [cols, setCols] = useState(() => Math.max(1, Math.ceil(count / maxRows)));
    const [scrollState, setScrollState] = useState({ overflows: false, left: false, right: false });

    const syncScroll = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
        const overflows = maxScroll > 2;
        const left = overflows && el.scrollLeft > 2;
        const right = overflows && el.scrollLeft < maxScroll - 2;
        setScrollState((prev) =>
            prev.overflows === overflows && prev.left === left && prev.right === right
                ? prev
                : { overflows, left, right },
        );
    }, []);

    useLayoutEffect(() => {
        const scrollEl = scrollRef.current;
        const listEl = listRef.current;
        if (!scrollEl || !listEl || count === 0) {
            setCols(1);
            setScrollState({ overflows: false, left: false, right: false });
            return;
        }

        const measure = () => {
            const scrollStyle = getComputedStyle(scrollEl);
            const padX = (parseFloat(scrollStyle.paddingLeft) || 0) + (parseFloat(scrollStyle.paddingRight) || 0);
            const innerW = Math.max(0, scrollEl.clientWidth - padX);
            const gap = parseFloat(getComputedStyle(listEl).columnGap) || 6;
            let itemW = 0;
            for (const child of Array.from(listEl.children)) {
                const w = (child as HTMLElement).getBoundingClientRect().width;
                if (w > itemW) itemW = w;
            }
            const minCols = Math.max(1, Math.ceil(count / maxRows));
            const visibleCols = itemW > 0 && innerW > 0
                ? Math.max(1, Math.floor((innerW + gap) / (itemW + gap)))
                : minCols;
            const nextCols = Math.min(count, Math.max(visibleCols, minCols));
            setCols((prev) => (prev === nextCols ? prev : nextCols));
            syncScroll();
        };

        measure();
        if (typeof ResizeObserver === "undefined") return;
        const ro = new ResizeObserver(measure);
        ro.observe(scrollEl);
        const firstChild = listEl.firstElementChild;
        if (firstChild) ro.observe(firstChild);
        return () => ro.disconnect();
    }, [count, maxRows, syncScroll]);

    useLayoutEffect(() => {
        syncScroll();
    }, [cols, count, syncScroll]);

    const nudge = (dir: -1 | 1) => {
        const el = scrollRef.current;
        if (!el) return;
        const delta = Math.max(140, Math.round(el.clientWidth * 0.75));
        el.scrollBy({ left: dir * delta, behavior: "smooth" });
    };

    return (
        <div className="draft-col">
            <div className="draft-col-head">
                <h3>
                    {DRAFT_CATEGORY_NAME[category]}
                    <span className="draft-col-count">{count}</span>
                </h3>
                {scrollState.overflows && (
                    <span className="draft-scroll-ctrl">
                        <span className="draft-scroll-hint">左右滑动</span>
                        <button
                            type="button"
                            className="draft-scroll-btn"
                            disabled={!scrollState.left}
                            onClick={() => nudge(-1)}
                            aria-label={`向左滑动${DRAFT_CATEGORY_NAME[category]}`}
                        >
                            ‹
                        </button>
                        <button
                            type="button"
                            className="draft-scroll-btn"
                            disabled={!scrollState.right}
                            onClick={() => nudge(1)}
                            aria-label={`向右滑动${DRAFT_CATEGORY_NAME[category]}`}
                        >
                            ›
                        </button>
                    </span>
                )}
            </div>
            {count === 0 && !keepOpen ? (
                <p className="draft-empty">已全部选完</p>
            ) : (
                <div
                    ref={scrollRef}
                    className={"draft-scroll" + (scrollState.overflows ? " is-scrollable" : "")}
                    onScroll={syncScroll}
                >
                    <ul
                        ref={listRef}
                        className="draft-grid"
                        style={{ ["--draft-cols" as string]: cols }}
                    >
                        {children}
                    </ul>
                </div>
            )}
        </div>
    );
}

interface ItemButtonProps {
    item: DraftItem;
    can: (item: DraftItem) => boolean;
    pick: (item: DraftItem) => void;
    children: ReactNode;
}

function ItemButton({ item, can, pick, children }: ItemButtonProps) {
    return (
        <li>
            <button type="button" className="draft-item" disabled={!can(item)} onClick={() => pick(item)}>{children}</button>
        </li>
    );
}

// ---------- 小卡片：有实物图就用图，没有就用扁平样式 ----------

/** 派系板：开了"DIY 平衡"用开局工具里的 DIY 派系板，否则用官方的；鼠标悬停显示这局的派系能力 */
export function FactionCard({ id, options }: { id: FactionId; options: SetupOptions }) {
    return <Art kind={factionArt(options, id)} id={id} alt={factionTitle(id, options)} className="setup-faction" />;
}

/** 规划板的小卡片（家园地形 + 规划板上的特殊之处），轮抽时用，比整张规划板小、好认 */
export function PlanningCard({ terrain }: { terrain: Terrain }) {
    return <Art kind="planningCard" id={terrain} alt={`${TERRAIN_NAME[terrain]}规划板`} className="setup-planning-card" />;
}

export function PlanningChip({ terrain }: { terrain: Terrain }) {
    return <Art kind="planning" id={terrain} alt={`${TERRAIN_NAME[terrain]}规划板`} className="setup-planning" />;
}

/** bare：放在"回合奖励板块"那一栏里时，鼠标悬停不用再写"回合奖励："几个字 */
export function BonusChip({ id, options, bare = false }: { id: BonusTileId; options: SetupOptions; bare?: boolean }) {
    return <Art kind={bonusArt(options, id)} id={id} alt={`${bare ? "" : "回合奖励："}${bonusTileLabel(id, options).text}`} className="setup-bonus" />;
}

export function PalaceChip({ id, options }: { id: PalaceTileId; options: SetupOptions }) {
    return <Art kind={palaceArt(options, id)} id={id} alt={palaceTitle(id, options)} className="setup-palace" />;
}
