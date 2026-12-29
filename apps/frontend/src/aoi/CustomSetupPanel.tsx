// 开局「自主设置」面板：开启自主设置后，在轮抽 / 选开局组合前，由房主亲自设置本局的
// 回合计分板（含第 6 轮终局计分板及可选第 2 终局计分板）、创新板块、能力板块（含船扩额外底版 4 格）与书本行动。
import { useEffect, useMemo, useRef, useState } from "react";
import {
    BOOK_ACTION_CONFLICTS, CONTRACT_VERSION, DISCIPLINES, FINAL_ROUND_SCORE_CONFLICTS, ROUND_SCORE_TILES,
    availableBookActions, availableCompetencies, availableFinalRoundScores, availableInnovations,
    availableRoundScores, availableSecondFinalScores, defaultCustomBonusTilesChoice, defaultCustomSetupChoice, fitsRound,
    innovationCosts, pickFinalRoundScore, pickRoundScores, shipsEnabled, validateMove,
    type BonusTileId, type BookActionId, type BookColor, type CompetencyId, type CustomSetupChoice, type FinalRoundScoreId,
    type GameState, type InnovationId, type Move, type RoundScoreId, type SecondFinalScoreId,
} from "@aoi/engine/aoi";
import { bonusArt, bookActionArt, competencyArt, innovationArt, roundScoreAssetId } from "./assets.ts";
import {
    BOOK_NAME, DISCIPLINE_NAME, FINAL_ROUND_LABEL, SECOND_FINAL_LABEL,
    bonusTileLabel, bookActionLabel, competencyLabel, innovationLabel, roundScoreLabel,
} from "./labels.ts";
import { Art } from "./pieces.tsx";

type Tab = "rounds" | "innovations" | "competencies" | "books";

const COMPETENCY_ROW_REWARD = ["+3 级", "+2 级 +1 书", "+1 级 +2 书"] as const;

function shuffleLocal<T>(items: readonly T[]): T[] {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

/** 把创新格子的书费写成简短标签，例如 "2银行+3任意" */
function shortCost(books: Partial<Record<BookColor, number>>): string {
    const parts: string[] = [];
    for (const d of DISCIPLINES) {
        if ((books[d] ?? 0) > 0) parts.push(`${books[d]}${BOOK_NAME[d]}`);
    }
    if ((books.gray ?? 0) > 0) parts.push(`${books.gray}任意`);
    return parts.join("+");
}

interface Props {
    state: GameState;
    decisionId: string;
    send: (move: Move) => void;
    onMinimize: () => void;
}

export function CustomSetupPanel({ state, decisionId, send, onMinimize }: Props) {
    const cv = state.contractVersion ?? CONTRACT_VERSION;
    const opts = state.options;
    const ships = shipsEnabled(opts, cv);
    const hasExtraComp = cv >= 74 && ships;

    const roundPool = useMemo(() => availableRoundScores(opts, cv), [opts, cv]);
    const finalPool = useMemo(() => availableFinalRoundScores(opts, cv), [opts, cv]);
    const secondPool = useMemo(() => availableSecondFinalScores(opts, cv), [opts, cv]);
    const innovPool = useMemo(() => availableInnovations(opts, cv), [opts, cv]);
    const compPool = useMemo(() => availableCompetencies(opts, cv), [opts, cv]);
    const bookPool = useMemo(() => availableBookActions(opts, cv), [opts, cv]);
    const innovSlots = useMemo(() => innovationCosts(opts.playerCount), [opts.playerCount]);

    const initial = useMemo(() => defaultCustomSetupChoice(state), []); // eslint-disable-line react-hooks/exhaustive-deps

    const [tab, setTab] = useState<Tab>("rounds");
    const [rounds, setRounds] = useState<(RoundScoreId | null)[]>(() => [...initial.roundScores]);
    const [finalRound, setFinalRound] = useState<FinalRoundScoreId | null>(() => initial.finalRoundScore);
    const [secondFinal, setSecondFinal] = useState<SecondFinalScoreId | null>(() => initial.secondFinalScore ?? null);
    const [innovs, setInnovs] = useState<(InnovationId | null)[]>(() => [...initial.innovations]);
    const [comps, setComps] = useState<(CompetencyId | null)[]>(() => [...initial.competencies]);
    const [extraComps, setExtraComps] = useState<(CompetencyId | null)[]>(() =>
        hasExtraComp ? [...(initial.extraCompetencies ?? [null, null, null, null])] : [],
    );
    const [books, setBooks] = useState<(BookActionId | null)[]>(() => [...initial.bookActions]);

    // 各页签当前选中的格子下标
    const [roundSlot, setRoundSlot] = useState<number>(0);
    const [innovSlot, setInnovSlot] = useState<number>(0);
    // 0..11 为展示区 12 格，12..15 为船扩额外底版 4 格
    const [compSlot, setCompSlot] = useState<number>(0);
    const [bookSlot, setBookSlot] = useState<number>(0);

    const allComps = hasExtraComp ? [...comps, ...extraComps] : comps;
    const totalCompSlots = hasExtraComp ? 16 : 12;

    const roundDone = rounds.filter(Boolean).length + (finalRound ? 1 : 0) + (secondPool.length > 0 ? (secondFinal ? 1 : 0) : 0);
    const roundTotal = 6 + 1 + (secondPool.length > 0 ? 1 : 0);
    const innovDone = innovs.filter(Boolean).length;
    const compDone = allComps.filter(Boolean).length;
    const bookDone = books.filter(Boolean).length;

    // ---------- 操作：回合计分板 ----------

    const pickRoundTile = (id: RoundScoreId) => {
        const idx = Math.max(0, Math.min(5, roundSlot));
        const existingIdx = rounds.indexOf(id);
        const next = [...rounds];
        if (existingIdx >= 0 && existingIdx !== idx) {
            // 与已有格子互换：检查互换后是否合法
            const prev = next[idx];
            next[idx] = id;
            next[existingIdx] = prev;
            if (!fitsRound(id, idx + 1, next)) return;
            if (prev !== null && !fitsRound(prev, existingIdx + 1, next)) {
                next[existingIdx] = null;
            }
        } else {
            next[idx] = id;
            if (!fitsRound(id, idx + 1, next)) return;
        }
        setRounds(next);
        // 若改了第 6 轮且和当前终局回合计分板冲突，则清掉终局回合计分板
        if (next[5] !== null && finalRound !== null && FINAL_ROUND_SCORE_CONFLICTS[finalRound].includes(ROUND_SCORE_TILES[next[5]].action)) {
            setFinalRound(null);
        }
        // 自动跳到下一个空格，没有空格就往后移一格
        const empty = next.findIndex((x, i) => i > idx && x === null);
        const anyEmpty = next.findIndex((x) => x === null);
        setRoundSlot(empty >= 0 ? empty : anyEmpty >= 0 ? anyEmpty : Math.min(5, idx + 1));
    };

    const randomizeRounds = (onlyEmpty: boolean) => {
        if (!onlyEmpty) {
            const picked = pickRoundScores(shuffleLocal(roundPool));
            setRounds(picked);
            setFinalRound(pickFinalRoundScore(shuffleLocal(finalPool), picked[5]));
            if (secondPool.length > 0) setSecondFinal(shuffleLocal(secondPool)[0]);
            return;
        }
        // 尽量保留已选格子，随机补齐空位（如果已选冲突则重抽空位，实在凑不齐就整组重抽）
        const next = [...rounds];
        const remaining = shuffleLocal(roundPool.filter((id) => !next.includes(id)));
        // 先补第 6、5 轮再补 4..1 轮，保证铲子板和学科限制容易满足
        let ok = true;
        for (const r of [6, 5, 4, 3, 2, 1]) {
            if (next[r - 1] !== null) continue;
            const i = remaining.findIndex((id) => fitsRound(id, r, next));
            if (i < 0) {
                ok = false;
                break;
            }
            next[r - 1] = remaining[i];
            remaining.splice(i, 1);
        }
        const finalRounds = ok ? (next as RoundScoreId[]) : pickRoundScores(shuffleLocal(roundPool));
        setRounds(finalRounds);
        const r6Action = ROUND_SCORE_TILES[finalRounds[5]].action;
        if (finalRound === null || FINAL_ROUND_SCORE_CONFLICTS[finalRound].includes(r6Action)) {
            setFinalRound(pickFinalRoundScore(shuffleLocal(finalPool), finalRounds[5]));
        }
        if (secondPool.length > 0 && secondFinal === null) {
            setSecondFinal(shuffleLocal(secondPool)[0]);
        }
    };

    // ---------- 操作：创新板块 ----------

    const pickInnovTile = (id: InnovationId) => {
        const idx = Math.max(0, Math.min(innovs.length - 1, innovSlot));
        const next = [...innovs];
        const existingIdx = next.indexOf(id);
        if (existingIdx >= 0 && existingIdx !== idx) {
            const prev = next[idx];
            next[idx] = id;
            next[existingIdx] = prev;
        } else {
            next[idx] = id;
        }
        setInnovs(next);
        const empty = next.findIndex((x, i) => i > idx && x === null);
        const anyEmpty = next.findIndex((x) => x === null);
        setInnovSlot(empty >= 0 ? empty : anyEmpty >= 0 ? anyEmpty : Math.min(next.length - 1, idx + 1));
    };

    const randomizeInnovs = (onlyEmpty: boolean) => {
        if (!onlyEmpty) {
            setInnovs(shuffleLocal(innovPool).slice(0, innovSlots.length));
            return;
        }
        const next = [...innovs];
        const rest = shuffleLocal(innovPool.filter((id) => !next.includes(id)));
        let k = 0;
        for (let i = 0; i < next.length; i++) {
            if (next[i] === null) next[i] = rest[k++];
        }
        setInnovs(next);
    };

    // ---------- 操作：能力板块 ----------

    const setAllComps = (combined: (CompetencyId | null)[]) => {
        setComps(combined.slice(0, 12));
        if (hasExtraComp) setExtraComps(combined.slice(12, 16));
    };

    const pickCompTile = (id: CompetencyId) => {
        const idx = Math.max(0, Math.min(totalCompSlots - 1, compSlot));
        const next = [...allComps];
        const existingIdx = next.indexOf(id);
        if (existingIdx >= 0 && existingIdx !== idx) {
            const prev = next[idx];
            next[idx] = id;
            next[existingIdx] = prev;
        } else {
            next[idx] = id;
        }
        setAllComps(next);
        const empty = next.findIndex((x, i) => i > idx && x === null);
        const anyEmpty = next.findIndex((x) => x === null);
        setCompSlot(empty >= 0 ? empty : anyEmpty >= 0 ? anyEmpty : Math.min(totalCompSlots - 1, idx + 1));
    };

    const randomizeComps = (onlyEmpty: boolean) => {
        if (!onlyEmpty) {
            setAllComps(shuffleLocal(compPool).slice(0, totalCompSlots));
            return;
        }
        const next = [...allComps];
        const rest = shuffleLocal(compPool.filter((id) => !next.includes(id)));
        let k = 0;
        for (let i = 0; i < next.length; i++) {
            if (next[i] === null) next[i] = rest[k++];
        }
        setAllComps(next);
    };

    // ---------- 操作：书本行动 ----------

    const bookConflictsWithOthers = (id: BookActionId, slotIdx: number): boolean => {
        const conflicts = BOOK_ACTION_CONFLICTS[id] ?? [];
        return books.some((other, i) => i !== slotIdx && other !== null && conflicts.includes(other));
    };

    const pickBookTile = (id: BookActionId) => {
        const idx = Math.max(0, Math.min(2, bookSlot));
        const existingIdx = books.indexOf(id);
        const next = [...books];
        if (existingIdx >= 0 && existingIdx !== idx) {
            const prev = next[idx];
            next[idx] = id;
            next[existingIdx] = prev;
        } else {
            if (bookConflictsWithOthers(id, idx)) return;
            next[idx] = id;
        }
        setBooks(next);
        const empty = next.findIndex((x, i) => i > idx && x === null);
        const anyEmpty = next.findIndex((x) => x === null);
        setBookSlot(empty >= 0 ? empty : anyEmpty >= 0 ? anyEmpty : Math.min(2, idx + 1));
    };

    const randomizeBooks = (onlyEmpty: boolean) => {
        const next: (BookActionId | null)[] = onlyEmpty ? [...books] : [null, null, null];
        const rest = shuffleLocal(bookPool.filter((id) => !next.includes(id)));
        for (let i = 0; i < 3; i++) {
            if (next[i] !== null) continue;
            const pick = rest.findIndex((id) => !(BOOK_ACTION_CONFLICTS[id] ?? []).some((other) => next.includes(other)));
            if (pick >= 0) {
                next[i] = rest[pick];
                rest.splice(pick, 1);
            }
        }
        setBooks(next);
    };

    // ---------- 整局操作与校验 ----------

    const clearAll = () => {
        setRounds([null, null, null, null, null, null]);
        setFinalRound(null);
        setSecondFinal(null);
        setInnovs(Array(innovSlots.length).fill(null));
        setAllComps(Array(totalCompSlots).fill(null));
        setBooks([null, null, null]);
        setRoundSlot(0);
        setInnovSlot(0);
        setCompSlot(0);
        setBookSlot(0);
    };

    const fillRemainingRandom = () => {
        randomizeRounds(true);
        randomizeInnovs(true);
        randomizeComps(true);
        randomizeBooks(true);
    };

    const rerollAll = () => {
        randomizeRounds(false);
        randomizeInnovs(false);
        randomizeComps(false);
        randomizeBooks(false);
    };

    const complete = roundDone === roundTotal && innovDone === innovSlots.length && compDone === totalCompSlots && bookDone === 3;
    const choice: CustomSetupChoice | null = complete
        ? {
            kind: "customSetup",
            roundScores: rounds as RoundScoreId[],
            finalRoundScore: finalRound!,
            ...(secondPool.length > 0 ? { secondFinalScore: secondFinal! } : {}),
            innovations: innovs as InnovationId[],
            competencies: comps as CompetencyId[],
            ...(hasExtraComp ? { extraCompetencies: extraComps as CompetencyId[] } : {}),
            bookActions: books as BookActionId[],
        }
        : null;

    const seat = state.pending[0]?.seat ?? 0;
    const move: Move | null = choice ? { t: "decide", id: decisionId, choice } : null;
    const validError = move ? validateMove(state, seat, move) : "incomplete";

    const missingParts: string[] = [];
    if (roundDone < roundTotal) missingParts.push(`回合计分板还差 ${roundTotal - roundDone} 项`);
    if (innovDone < innovSlots.length) missingParts.push(`创新板块还差 ${innovSlots.length - innovDone} 格`);
    if (compDone < totalCompSlots) missingParts.push(`能力板块还差 ${totalCompSlots - compDone} 格`);
    if (bookDone < 3) missingParts.push(`书本行动还差 ${3 - bookDone} 格`);

    const nextStageLabel = opts.setupMode.kind === "sets" ? "进入选开局组合" : "进入轮抽";

    // 2 / 4 人局前两格跨两列，其余按 4 门学科排成 4 列
    const topWideCount = opts.playerCount === 2 || opts.playerCount === 4 ? 2 : 0;
    const innovRowsPerCol = (innovSlots.length - topWideCount) / 4;

    const dialogRef = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = dialogRef.current;
        if (dialog && !dialog.open) dialog.showModal();
    }, []);

    return (
        <dialog
            ref={dialogRef}
            className="cs-dialog"
            aria-labelledby="cs-dialog-title"
            onClose={onMinimize}
            onClick={(e) => { if (e.target === e.currentTarget) onMinimize(); }}
        >
            <div className="cs-modal">
                <header className="cs-head">
                    <div>
                        <h2 id="cs-dialog-title">自主开局设置</h2>
                        <p className="muted">设置本局的回合计分板、创新板块、能力板块与书本行动，确认后{nextStageLabel}。</p>
                    </div>
                    <button type="button" className="btn btn-quiet" onClick={onMinimize}>
                        收起查看地图
                    </button>
                </header>

                <nav className="cs-tabs" role="tablist" aria-label="自主设置分类">
                    {([
                        ["rounds", "回合计分板", roundDone, roundTotal],
                        ["innovations", "创新板块", innovDone, innovSlots.length],
                        ["competencies", "能力板块", compDone, totalCompSlots],
                        ["books", "书本行动", bookDone, 3],
                    ] as [Tab, string, number, number][]).map(([key, label, done, total]) => (
                        <button
                            key={key}
                            type="button"
                            role="tab"
                            aria-selected={tab === key}
                            className={`cs-tab${tab === key ? " is-on" : ""}${done === total ? " is-done" : ""}`}
                            onClick={() => setTab(key)}
                        >
                            <span>{label}</span>
                            <em className="num">{done}/{total}</em>
                        </button>
                    ))}
                </nav>

                <div className="cs-body">
                    {tab === "rounds" && (
                        <div className="cs-sec">
                            <div className="cs-sec-head">
                                <span>先点下面要改的轮次格子，再点候选板块填入（点已摆板块可对调）</span>
                                <span className="cs-sec-btns">
                                    <button type="button" className="btn btn-quiet" onClick={() => randomizeRounds(false)}>随机本项</button>
                                    <button type="button" className="btn btn-quiet" onClick={() => { setRounds([null, null, null, null, null, null]); setFinalRound(null); setSecondFinal(null); setRoundSlot(0); }}>清空本项</button>
                                </span>
                            </div>

                            <div className="cs-round-slots">
                                {rounds.map((id, i) => {
                                    const active = roundSlot === i;
                                    const label = id ? roundScoreLabel(id, opts) : undefined;
                                    return (
                                        <div key={i} className={`cs-slot cs-slot-round${active ? " is-active" : ""}`} onClick={() => setRoundSlot(i)}>
                                            <div className="cs-slot-head">
                                                <strong>第 {i + 1} 轮</strong>
                                                {id && (
                                                    <button type="button" className="cs-clear" aria-label={`清空第 ${i + 1} 轮`} onClick={(e) => {
                                                        e.stopPropagation();
                                                        const next = [...rounds];
                                                        next[i] = null;
                                                        setRounds(next);
                                                        setRoundSlot(i);
                                                    }}>×</button>
                                                )}
                                            </div>
                                            {id ? (
                                                <div className="cs-slot-art">
                                                    <Art kind="roundScore" id={roundScoreAssetId(opts, id)} alt={label ? `${label.action}；${label.science}` : id} />
                                                    {label && <small>{label.action} / {i === 5 ? "终局盖住" : label.science}</small>}
                                                </div>
                                            ) : (
                                                <div className="cs-slot-empty">点击下方选择</div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>

                            <div className="cs-sub-title">候选回合计分板（当前编辑：第 {roundSlot + 1} 轮；铲子板不可放第 5/6 轮，前 5 轮同学科最多 2 块）</div>
                            <div className="cs-pool cs-pool-round">
                                {roundPool.map((id) => {
                                    const placedAt = rounds.indexOf(id);
                                    const label = roundScoreLabel(id, opts);
                                    const preview = [...rounds];
                                    if (placedAt >= 0 && placedAt !== roundSlot) {
                                        preview[placedAt] = preview[roundSlot];
                                    }
                                    preview[roundSlot] = id;
                                    const ok = fitsRound(id, roundSlot + 1, preview);
                                    const tip = label ? `${label.action}；轮末 ${label.science}` : id;
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`cs-tile cs-tile-round${placedAt >= 0 ? " is-used" : ""}${placedAt === roundSlot ? " is-here" : ""}`}
                                            disabled={!ok}
                                            title={ok ? tip : `${tip}（不符合第 ${roundSlot + 1} 轮摆放规则）`}
                                            onClick={() => pickRoundTile(id)}
                                        >
                                            <Art kind="roundScore" id={roundScoreAssetId(opts, id)} alt={tip} />
                                            <span>{label?.action ?? id}</span>
                                            {placedAt >= 0 && <b className="cs-badge">R{placedAt + 1}</b>}
                                        </button>
                                    );
                                })}
                            </div>

                            <div className="cs-sub-title">第 6 轮终局回合计分板（不可与第 6 轮左半边计分行动冲突）</div>
                            <div className="cs-pool cs-pool-final">
                                {finalPool.map((id) => {
                                    const r6 = rounds[5];
                                    const conflict = r6 !== null && FINAL_ROUND_SCORE_CONFLICTS[id].includes(ROUND_SCORE_TILES[r6].action);
                                    const on = finalRound === id;
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`cs-tile cs-tile-final${on ? " is-here" : ""}`}
                                            disabled={conflict}
                                            title={conflict ? `${FINAL_ROUND_LABEL[id]}（与第 6 轮计分行动冲突）` : FINAL_ROUND_LABEL[id]}
                                            onClick={() => setFinalRound(id)}
                                        >
                                            <Art kind="finalRound" id={id} alt={FINAL_ROUND_LABEL[id]} />
                                            <span>{FINAL_ROUND_LABEL[id]}</span>
                                            {on && <b className="cs-badge">已选</b>}
                                        </button>
                                    );
                                })}
                            </div>

                            {secondPool.length > 0 && (
                                <>
                                    <div className="cs-sub-title">第 2 终局计分板（船扩可选：第二大链）</div>
                                    <div className="cs-pool cs-pool-second">
                                        {secondPool.map((id) => {
                                            const info = SECOND_FINAL_LABEL[id];
                                            const on = secondFinal === id;
                                            return (
                                                <button
                                                    key={id}
                                                    type="button"
                                                    className={`cs-tile cs-tile-second${on ? " is-here" : ""}`}
                                                    title={`${info.name}：${info.text}`}
                                                    onClick={() => setSecondFinal(id)}
                                                >
                                                    <Art kind="secondFinal" id={id} alt={info.name} />
                                                    <span>{info.name}</span>
                                                    {on && <b className="cs-badge">已选</b>}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </>
                            )}
                        </div>
                    )}

                    {tab === "innovations" && (
                        <div className="cs-sec">
                            <div className="cs-sec-head">
                                <span>点展示区里的格子选中位置，再点下方候选创新板块填入（{opts.playerCount} 人局共 {innovSlots.length} 格）</span>
                                <span className="cs-sec-btns">
                                    <button type="button" className="btn btn-quiet" onClick={() => randomizeInnovs(false)}>随机本项</button>
                                    <button type="button" className="btn btn-quiet" onClick={() => { setInnovs(Array(innovSlots.length).fill(null)); setInnovSlot(0); }}>清空本项</button>
                                </span>
                            </div>

                            {topWideCount > 0 && (
                                <div className="cs-innov-top">
                                    {[0, 1].map((idx) => {
                                        const id = innovs[idx];
                                        const info = id ? innovationLabel(id, opts) : null;
                                        return (
                                            <div key={idx} className={`cs-slot cs-slot-innov${innovSlot === idx ? " is-active" : ""}`} onClick={() => setInnovSlot(idx)}>
                                                <div className="cs-slot-head">
                                                    <strong>顶格 {idx + 1} · {shortCost(innovSlots[idx])}</strong>
                                                    {id && (
                                                        <button type="button" className="cs-clear" aria-label="清空" onClick={(e) => {
                                                            e.stopPropagation();
                                                            const next = [...innovs];
                                                            next[idx] = null;
                                                            setInnovs(next);
                                                            setInnovSlot(idx);
                                                        }}>×</button>
                                                    )}
                                                </div>
                                                {id && info ? (
                                                    <div className="cs-slot-art">
                                                        <Art kind={innovationArt(opts, id)} id={id} alt={info.name} />
                                                        <small>{info.name}</small>
                                                    </div>
                                                ) : (
                                                    <div className="cs-slot-empty">点击下方选择</div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            <div className="cs-innov-cols">
                                {DISCIPLINES.map((disc, col) => (
                                    <div key={disc} className="cs-col">
                                        <div className="cs-col-head">{DISCIPLINE_NAME[disc]}列</div>
                                        {Array.from({ length: innovRowsPerCol }, (_, row) => {
                                            const idx = topWideCount + col * innovRowsPerCol + row;
                                            const id = innovs[idx];
                                            const info = id ? innovationLabel(id, opts) : null;
                                            return (
                                                <div key={idx} className={`cs-slot cs-slot-innov${innovSlot === idx ? " is-active" : ""}`} onClick={() => setInnovSlot(idx)}>
                                                    <div className="cs-slot-head">
                                                        <strong>{shortCost(innovSlots[idx])}</strong>
                                                        {id && (
                                                            <button type="button" className="cs-clear" aria-label="清空" onClick={(e) => {
                                                                e.stopPropagation();
                                                                const next = [...innovs];
                                                                next[idx] = null;
                                                                setInnovs(next);
                                                                setInnovSlot(idx);
                                                            }}>×</button>
                                                        )}
                                                    </div>
                                                    {id && info ? (
                                                        <div className="cs-slot-art">
                                                            <Art kind={innovationArt(opts, id)} id={id} alt={info.name} />
                                                            <small>{info.name}</small>
                                                        </div>
                                                    ) : (
                                                        <div className="cs-slot-empty">空</div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ))}
                            </div>

                            <div className="cs-sub-title">候选创新板块（共 {innovPool.length} 种，当前编辑第 {innovSlot + 1} 格）</div>
                            <div className="cs-pool cs-pool-innov">
                                {innovPool.map((id) => {
                                    const placedAt = innovs.indexOf(id);
                                    const info = innovationLabel(id, opts);
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`cs-tile cs-tile-innov${placedAt >= 0 ? " is-used" : ""}${placedAt === innovSlot ? " is-here" : ""}`}
                                            title={`${info.name}：${info.text}`}
                                            onClick={() => pickInnovTile(id)}
                                        >
                                            <Art kind={innovationArt(opts, id)} id={id} alt={info.name} />
                                            <span>{info.name}</span>
                                            {placedAt >= 0 && <b className="cs-badge">#{placedAt + 1}</b>}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {tab === "competencies" && (
                        <div className="cs-sec">
                            <div className="cs-sec-head">
                                <span>点展示区（{hasExtraComp ? "12 格 + 船扩额外底版 4 格" : "12 格"}）选中位置，再点下方候选能力板块填入</span>
                                <span className="cs-sec-btns">
                                    <button type="button" className="btn btn-quiet" onClick={() => randomizeComps(false)}>随机本项</button>
                                    <button type="button" className="btn btn-quiet" onClick={() => { setAllComps(Array(totalCompSlots).fill(null)); setCompSlot(0); }}>清空本项</button>
                                </span>
                            </div>

                            <div className="cs-comp-cols">
                                {DISCIPLINES.map((disc, col) => (
                                    <div key={disc} className="cs-col">
                                        <div className="cs-col-head">{DISCIPLINE_NAME[disc]}</div>
                                        {[0, 1, 2].map((row) => {
                                            const idx = col * 3 + row;
                                            const id = allComps[idx];
                                            const info = id ? competencyLabel(id, opts) : null;
                                            return (
                                                <div key={idx} className={`cs-slot cs-slot-comp${compSlot === idx ? " is-active" : ""}`} onClick={() => setCompSlot(idx)}>
                                                    <div className="cs-slot-head">
                                                        <strong>{COMPETENCY_ROW_REWARD[row]}</strong>
                                                        {id && (
                                                            <button type="button" className="cs-clear" aria-label="清空" onClick={(e) => {
                                                                e.stopPropagation();
                                                                const next = [...allComps];
                                                                next[idx] = null;
                                                                setAllComps(next);
                                                                setCompSlot(idx);
                                                            }}>×</button>
                                                        )}
                                                    </div>
                                                    {id && info ? (
                                                        <div className="cs-slot-art">
                                                            <Art kind={competencyArt(opts, id)} id={id} alt={info.short} />
                                                            <small>{info.short}</small>
                                                        </div>
                                                    ) : (
                                                        <div className="cs-slot-empty">空</div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                ))}
                            </div>

                            {hasExtraComp && (
                                <>
                                    <div className="cs-sub-title">船扩额外底版（4 格，每格 +1 级 +2 书）</div>
                                    <div className="cs-comp-cols">
                                        {DISCIPLINES.map((disc, i) => {
                                            const idx = 12 + i;
                                            const id = allComps[idx];
                                            const info = id ? competencyLabel(id, opts) : null;
                                            return (
                                                <div key={disc} className={`cs-slot cs-slot-comp${compSlot === idx ? " is-active" : ""}`} onClick={() => setCompSlot(idx)}>
                                                    <div className="cs-slot-head">
                                                        <strong>{DISCIPLINE_NAME[disc]}底版</strong>
                                                        {id && (
                                                            <button type="button" className="cs-clear" aria-label="清空" onClick={(e) => {
                                                                e.stopPropagation();
                                                                const next = [...allComps];
                                                                next[idx] = null;
                                                                setAllComps(next);
                                                                setCompSlot(idx);
                                                            }}>×</button>
                                                        )}
                                                    </div>
                                                    {id && info ? (
                                                        <div className="cs-slot-art">
                                                            <Art kind={competencyArt(opts, id)} id={id} alt={info.short} />
                                                            <small>{info.short}</small>
                                                        </div>
                                                    ) : (
                                                        <div className="cs-slot-empty">空</div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </>
                            )}

                            <div className="cs-sub-title">候选能力板块（共 {compPool.length} 种，当前编辑第 {compSlot + 1} 格）</div>
                            <div className="cs-pool cs-pool-comp">
                                {compPool.map((id) => {
                                    const placedAt = allComps.indexOf(id);
                                    const info = competencyLabel(id, opts);
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`cs-tile cs-tile-comp${placedAt >= 0 ? " is-used" : ""}${placedAt === compSlot ? " is-here" : ""}`}
                                            title={`${info.short}：${info.text}`}
                                            onClick={() => pickCompTile(id)}
                                        >
                                            <Art kind={competencyArt(opts, id)} id={id} alt={info.short} />
                                            <span>{info.short}</span>
                                            {placedAt >= 0 && <b className="cs-badge">{placedAt < 12 ? `#${placedAt + 1}` : `底${placedAt - 11}`}</b>}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    {tab === "books" && (
                        <div className="cs-sec">
                            <div className="cs-sec-head">
                                <span>选择本局翻开的 3 个书本行动（船扩「每个贸易标记 1 分」与「行会得分 / 工坊得分」互斥）</span>
                                <span className="cs-sec-btns">
                                    <button type="button" className="btn btn-quiet" onClick={() => randomizeBooks(false)}>随机本项</button>
                                    <button type="button" className="btn btn-quiet" onClick={() => { setBooks([null, null, null]); setBookSlot(0); }}>清空本项</button>
                                </span>
                            </div>

                            <div className="cs-book-slots">
                                {books.map((id, i) => {
                                    const label = id ? bookActionLabel(id, opts) : null;
                                    return (
                                        <div key={i} className={`cs-slot cs-slot-book${bookSlot === i ? " is-active" : ""}`} onClick={() => setBookSlot(i)}>
                                            <div className="cs-slot-head">
                                                <strong>书本行动 {i + 1}</strong>
                                                {id && (
                                                    <button type="button" className="cs-clear" aria-label="清空" onClick={(e) => {
                                                        e.stopPropagation();
                                                        const next = [...books];
                                                        next[i] = null;
                                                        setBooks(next);
                                                        setBookSlot(i);
                                                    }}>×</button>
                                                )}
                                            </div>
                                            {id && label ? (
                                                <div className="cs-slot-art">
                                                    <Art kind={bookActionArt(opts, id)} id={id} alt={label} />
                                                    <small>{label}</small>
                                                </div>
                                            ) : (
                                                <div className="cs-slot-empty">点击下方选择</div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>

                            <div className="cs-sub-title">候选书本行动（共 {bookPool.length} 种，当前编辑第 {bookSlot + 1} 格）</div>
                            <div className="cs-pool cs-pool-book">
                                {bookPool.map((id) => {
                                    const placedAt = books.indexOf(id);
                                    const conflict = placedAt < 0 && bookConflictsWithOthers(id, bookSlot);
                                    const label = bookActionLabel(id, opts);
                                    return (
                                        <button
                                            key={id}
                                            type="button"
                                            className={`cs-tile cs-tile-book${placedAt >= 0 ? " is-used" : ""}${placedAt === bookSlot ? " is-here" : ""}`}
                                            disabled={conflict}
                                            title={conflict ? `${label}（与已选书本行动互斥）` : label}
                                            onClick={() => pickBookTile(id)}
                                        >
                                            <Art kind={bookActionArt(opts, id)} id={id} alt={label} />
                                            <span>{label}</span>
                                            {placedAt >= 0 && <b className="cs-badge">#{placedAt + 1}</b>}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    )}
                </div>

                <footer className="cs-foot">
                    <div className="cs-foot-left">
                        <button type="button" className="btn btn-quiet" onClick={clearAll}>清空全部</button>
                        <button type="button" className="btn btn-quiet" onClick={fillRemainingRandom}>随机补齐未选格</button>
                        <button type="button" className="btn btn-quiet" onClick={rerollAll}>全部重随机</button>
                    </div>
                    <div className="cs-foot-right">
                        {missingParts.length > 0 && <span className="cs-warn">{missingParts.join("；")}</span>}
                        {missingParts.length === 0 && validError !== null && <span className="cs-warn">当前配置有规则冲突，请检查</span>}
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={move === null || validError !== null}
                            onClick={() => { if (move !== null && validError === null) send(move); }}
                        >
                            确认设置，{nextStageLabel}
                        </button>
                    </div>
                </footer>
            </div>
        </dialog>
    );
}

interface BonusSetupProps {
    state: GameState;
    decisionId: string;
    count: number;
    options: BonusTileId[];
    send: (move: Move) => void;
    onMinimize: () => void;
}

/**
 * 轮抽完成后的「自主设置剩余回合奖励板」弹窗：
 * 房主可从所有未被玩家拿走的回合奖励板块中挑选 3 块摆放到场上（各带 1 金币）。
 */
export function CustomBonusTilesPanel({ state, decisionId, count, options, send, onMinimize }: BonusSetupProps) {
    const opts = state.options;
    const initial = useMemo(() => {
        const def = defaultCustomBonusTilesChoice(state).bonusTiles.filter((id) => options.includes(id));
        const padded: (BonusTileId | null)[] = [...def.slice(0, count)];
        while (padded.length < count) padded.push(null);
        return padded;
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    const [slots, setSlots] = useState<(BonusTileId | null)[]>(initial);
    const [activeSlot, setActiveSlot] = useState<number>(0);

    const dialogRef = useRef<HTMLDialogElement>(null);
    useEffect(() => {
        const dialog = dialogRef.current;
        if (dialog && !dialog.open) dialog.showModal();
    }, []);

    const pickTile = (id: BonusTileId) => {
        const idx = Math.max(0, Math.min(count - 1, activeSlot));
        const next = [...slots];
        const existingIdx = next.indexOf(id);
        if (existingIdx >= 0 && existingIdx !== idx) {
            const prev = next[idx];
            next[idx] = id;
            next[existingIdx] = prev;
        } else {
            next[idx] = id;
        }
        setSlots(next);
        const empty = next.findIndex((x, i) => i > idx && x === null);
        const anyEmpty = next.findIndex((x) => x === null);
        setActiveSlot(empty >= 0 ? empty : anyEmpty >= 0 ? anyEmpty : Math.min(count - 1, idx + 1));
    };

    const randomize = (onlyEmpty: boolean) => {
        if (!onlyEmpty) {
            setSlots(shuffleLocal(options).slice(0, count));
            return;
        }
        const next = [...slots];
        const rest = shuffleLocal(options.filter((id) => !next.includes(id)));
        let k = 0;
        for (let i = 0; i < next.length; i++) {
            if (next[i] === null) next[i] = rest[k++] ?? null;
        }
        setSlots(next);
    };

    const done = slots.filter(Boolean).length;
    const complete = done === count;
    const seat = state.pending[0]?.seat ?? 0;
    const move: Move | null = complete
        ? { t: "decide", id: decisionId, choice: { kind: "customBonusTiles", bonusTiles: slots as BonusTileId[] } }
        : null;
    const validError = move ? validateMove(state, seat, move) : "incomplete";

    return (
        <dialog
            ref={dialogRef}
            className="cs-dialog"
            aria-labelledby="cs-bonus-title"
            onClose={onMinimize}
            onClick={(e) => { if (e.target === e.currentTarget) onMinimize(); }}
        >
            <div className="cs-modal">
                <header className="cs-head">
                    <div>
                        <h2 id="cs-bonus-title">自主设置剩余回合奖励板（{done}/{count}）</h2>
                        <p className="muted">所有玩家已完成轮抽。请从剩余未选的回合奖励板块中挑选 {count} 块摆放到场上（各带 1 金币），确认后开始放初始工坊。</p>
                    </div>
                    <button type="button" className="btn btn-quiet" onClick={onMinimize}>
                        收起查看地图
                    </button>
                </header>

                <div className="cs-body">
                    <div className="cs-sec">
                        <div className="cs-sec-head">
                            <span>先点下方格子选中位置，再点候选回合奖励板块填入（点已选板块可对调）</span>
                            <span className="cs-sec-btns">
                                <button type="button" className="btn btn-quiet" onClick={() => randomize(false)}>随机重选</button>
                                <button type="button" className="btn btn-quiet" onClick={() => { setSlots(Array(count).fill(null)); setActiveSlot(0); }}>清空</button>
                            </span>
                        </div>

                        <div className="cs-bonus-slots">
                            {slots.map((id, i) => {
                                const info = id ? bonusTileLabel(id, opts) : null;
                                return (
                                    <div key={i} className={`cs-slot cs-slot-bonus${activeSlot === i ? " is-active" : ""}`} onClick={() => setActiveSlot(i)}>
                                        <div className="cs-slot-head">
                                            <strong>场上奖励板 {i + 1}</strong>
                                            {id && (
                                                <button type="button" className="cs-clear" aria-label={`清空奖励板 ${i + 1}`} onClick={(e) => {
                                                    e.stopPropagation();
                                                    const next = [...slots];
                                                    next[i] = null;
                                                    setSlots(next);
                                                    setActiveSlot(i);
                                                }}>×</button>
                                            )}
                                        </div>
                                        {id && info ? (
                                            <div className="cs-slot-art">
                                                <Art kind={bonusArt(opts, id)} id={id} alt={info.text} />
                                                <small>{info.short}</small>
                                            </div>
                                        ) : (
                                            <div className="cs-slot-empty">点击下方选择</div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>

                        <div className="cs-sub-title">候选回合奖励板块（共 {options.length} 块未选，当前编辑：场上奖励板 {activeSlot + 1}）</div>
                        <div className="cs-pool cs-pool-bonus">
                            {options.map((id) => {
                                const placedAt = slots.indexOf(id);
                                const info = bonusTileLabel(id, opts);
                                return (
                                    <button
                                        key={id}
                                        type="button"
                                        className={`cs-tile cs-tile-bonus${placedAt >= 0 ? " is-used" : ""}${placedAt === activeSlot ? " is-here" : ""}`}
                                        title={`${info.short}：${info.text}`}
                                        onClick={() => pickTile(id)}
                                    >
                                        <Art kind={bonusArt(opts, id)} id={id} alt={info.text} />
                                        <span>{info.short}</span>
                                        {placedAt >= 0 && <b className="cs-badge">#{placedAt + 1}</b>}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>

                <footer className="cs-foot">
                    <div className="cs-foot-left">
                        <button type="button" className="btn btn-quiet" onClick={() => { setSlots(Array(count).fill(null)); setActiveSlot(0); }}>清空</button>
                        <button type="button" className="btn btn-quiet" onClick={() => randomize(true)}>随机补齐未选格</button>
                        <button type="button" className="btn btn-quiet" onClick={() => randomize(false)}>全部重随机</button>
                    </div>
                    <div className="cs-foot-right">
                        {!complete && <span className="cs-warn">还差 {count - done} 块回合奖励板块</span>}
                        {complete && validError !== null && <span className="cs-warn">当前配置不合法，请检查</span>}
                        <button
                            type="button"
                            className="btn btn-primary"
                            disabled={move === null || validError !== null}
                            onClick={() => { if (move !== null && validError === null) send(move); }}
                        >
                            确认设置，开始放初始工坊
                        </button>
                    </div>
                </footer>
            </div>
        </dialog>
    );
}
