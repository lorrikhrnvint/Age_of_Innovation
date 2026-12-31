import { useEffect, useMemo, useRef, useState } from "react";
import {
    BOT_ACTIONS_PER_ROUND, DISCIPLINES, LAST_ROUND, activePalaceModules, addBundles, bonusTileDef, bonusTilesOf, buildingPowerTotal, factionModule, factionOf, futuristIncome, incomeOf, largestArea, sailingLevel, sailingValue, scienceBonusOf, shipSkillIncome, toolsPerSpade,
    type GameState, type PlayerState, type ResourceBundle, type Seat,
} from "@aoi/engine/aoi";
import type { BotKind } from "../net.ts";
import { useNow } from "../ui/waitingSetup.ts";
import { AnimatedNumber } from "./anim.tsx";
import { describeBundle } from "./describe.ts";
import { TERRAIN_COLOR } from "./colors.ts";
import type { LogEntry } from "./GameLog.tsx";
import { formatDurationSec } from "./gameStats.ts";
import { BookIcon, CoinIcon, KeyIcon, PowerIcon, ToolIcon, UnlockIcon } from "./icons.tsx";
import { BOOK_NAME, DISCIPLINE_NAME, FUTURIST_PROFIT_LABEL, TERRAIN_NAME, factionName } from "./labels.ts";
import { Art, BridgeIcon, FactionToken, ScholarIcon, pieceSprite } from "./pieces.tsx";

const TAKEOVER_AI_OPTIONS: { id: BotKind; name: string; disabled?: boolean; title?: string }[] = [
    { id: "random", name: "随机电脑" },
    { id: "plus", name: "AI+" },
    { id: "nnBase", name: "NN-Base" },
    { id: "nnExp", name: "NN-Exp" },
    { id: "fastV14", name: "fast-v14" },
    { id: "vnextV3", name: "vnext-v3（正在优化中）", disabled: true, title: "vnext-v3 实验性架构正在优化中，暂未开放选择" },
];

const TAKEOVER_AI_NAME: Record<BotKind, string> = {
    random: "随机电脑",
    ai: "AI",
    plus: "AI+",
    nn: "NN",
    nnBase: "NN-Base",
    nnExp: "NN-Exp",
    fastV14: "fast-v14",
    vnextV3: "vnext-v3",
};

export interface PlayerCardTimeout {
    /** 本局是否开启超时提醒 */
    enabled: boolean;
    /** 提醒时间（分钟） */
    minutes: number;
    /** 当前等待行动开始的时间戳（已校正为本机 ms）；0 表示未在计时 */
    turnStartedAt: number;
    /** 当前已超时的座位号；无人超时是 null */
    timedOutSeat: Seat | null;
    /** 当前由 AI 接替的真人座位 */
    takeovers: Partial<Record<Seat, { kind: BotKind; mode: "turn" | "continuous" }>>;
    /** 当前用户是否为房主 */
    isHost: boolean;
    /** 房主触发 AI 接替超时玩家行动 */
    onTakeover?: (seat: Seat, kind: BotKind, mode: "turn" | "continuous") => void;
    /** 房主或被接替玩家本人取消 AI 接替 */
    onCancelTakeover?: (seat: Seat) => void;
}

interface Props {
    state: GameState;
    name: (seat: Seat) => string;
    /** 现在由谁操作（卡片上标出来）；只读预览时是"我"的座位 */
    me: Seat;
    meLabel: string;
    /** 联机时掉线了的座位 */
    offline?: readonly Seat[];
    viewed: Seat;
    onView: (seat: Seat) => void;
    /** 联机超时提醒与房主 AI 接替状态（本地试玩、回放不传） */
    timeout?: PlayerCardTimeout;
    /** 是否处于实时对局（联机或本地试玩）：为 true 时在当前行动玩家卡片上显示每回合思考计时 */
    liveClock?: boolean;
    /** 当前对局日志（用于鼠标悬停计时器时展示本局累计思考时间） */
    log?: readonly LogEntry[];
}

function formatClock(totalSeconds: number): string {
    const clamped = Math.max(0, Math.floor(totalSeconds));
    const hours = Math.floor(clamped / 3600);
    const minutes = Math.floor((clamped % 3600) / 60);
    const seconds = clamped % 60;
    const pad = (n: number) => String(n).padStart(2, "0");
    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

/**
 * 右边一列的玩家卡片，按本轮行动顺序排。这位玩家手上的所有资源都在卡片上：
 * 能量碗、钥匙、工具、金币、学者、桥、四色书，每轮收入，航行、改造、学科等级。
 * 拿过的城市板块不在卡片上（在下面抽屉的"当前拥有"里）。未来人还没拿的利润板块在卡片最下面一行。
 * 点卡片在下面看 TA 的规划板
 */
export function PlayerList({ state, name, me, meLabel, offline = [], viewed, onView, timeout, liveClock = false, log }: Props) {
    const activeSeat = state.phase === "ended" ? null : (state.pending[0]?.seat ?? state.turn?.seat ?? null);
    const turnSeat = state.phase === "actions" ? (state.turn?.seat ?? null) : null;
    // 用于未开启超时提醒（服务器不发 turnStartedAt）或本地试玩时的客户端兜底计时：
    // 同样支持同回合内撤回不重置、以及被他人吸能中断时暂停并恢复而不把吸能时长算给当前回合玩家
    const turnId = useMemo(() => {
        if (state.phase !== "actions" || turnSeat === null) return null;
        if (!log || log.length === 0) return `${state.round}:${turnSeat}:0`;
        let turns = 0;
        for (const entry of log) {
            if (entry.events.some((e) => e.type === "turn" || e.type === "phase")) turns++;
        }
        return `${state.round}:${turnSeat}:${turns}`;
    }, [state.phase, state.round, turnSeat, log]);

    const [fallbackStart, setFallbackStart] = useState<number>(() => (liveClock && activeSeat !== null ? Date.now() : 0));
    const fallbackClockRef = useRef<{
        turnId: string | null;
        elapsedMs: number;
        runningSince: number | null;
        prevSeat: Seat | null;
        prevPhase: GameState["phase"] | null;
        prevRound: number;
    }>({
        turnId,
        elapsedMs: 0,
        runningSince: liveClock && activeSeat !== null && turnId !== null && activeSeat === turnSeat ? Date.now() : null,
        prevSeat: activeSeat,
        prevPhase: state.phase,
        prevRound: state.round,
    });

    useEffect(() => {
        const now = Date.now();
        const ref = fallbackClockRef.current;
        if (!liveClock || activeSeat === null || state.phase === "ended") {
            ref.turnId = null;
            ref.elapsedMs = 0;
            ref.runningSince = null;
            ref.prevSeat = null;
            ref.prevPhase = null;
            ref.prevRound = -1;
            setFallbackStart(0);
            return;
        }
        // 先结算上一个周期的回合累计耗时
        if (ref.runningSince !== null) {
            ref.elapsedMs += Math.max(0, now - ref.runningSince);
            ref.runningSince = null;
        }
        // 换了新回合或离开了行动阶段：清空旧回合累计
        if (ref.turnId !== turnId) {
            ref.turnId = turnId;
            ref.elapsedMs = 0;
        }
        const isOwnActionTurn = turnId !== null && activeSeat === turnSeat;
        if (isOwnActionTurn) {
            ref.runningSince = now;
            ref.prevSeat = activeSeat;
            ref.prevPhase = state.phase;
            ref.prevRound = state.round;
            setFallbackStart(now - ref.elapsedMs);
            return;
        }
        // 非行动回合（开局、收入、轮末或他人蹭魔力豆等）：仅在换人、换阶段或换轮次时重新计时，
        // 同一玩家在多个待决策之间切换或连续结算不重置计时
        if (ref.prevSeat !== activeSeat || ref.prevPhase !== state.phase || ref.prevRound !== state.round || fallbackStart === 0) {
            ref.prevSeat = activeSeat;
            ref.prevPhase = state.phase;
            ref.prevRound = state.round;
            setFallbackStart(now);
        }
    }, [liveClock, activeSeat, turnSeat, turnId, state.phase, state.round]); // eslint-disable-line react-hooks/exhaustive-deps

    // 从对局日志统计每位玩家截至当前已累计的思考时间（秒），悬停计时器时展示
    const cumulativeThinkSec = useMemo(() => {
        const totals = new Map<Seat, number>();
        if (!log || log.length < 2) return totals;
        let prevMs: number | null = null;
        for (const entry of log) {
            const curMs = entry.at ? Date.parse(entry.at) : Number.NaN;
            if (!Number.isNaN(curMs)) {
                if (prevMs !== null && entry.auto !== true) {
                    const sec = Math.max(0, (curMs - prevMs) / 1000);
                    totals.set(entry.seat, (totals.get(entry.seat) ?? 0) + sec);
                }
                prevMs = curMs;
            }
        }
        return totals;
    }, [log]);

    const effectiveStart = timeout?.enabled
        ? timeout.turnStartedAt
        : (timeout && timeout.turnStartedAt > 0 ? timeout.turnStartedAt : fallbackStart);
    const ticking = Boolean(
        state.phase !== "ended" && (
            (liveClock && activeSeat !== null && effectiveStart > 0) ||
            (timeout?.enabled && (timeout.turnStartedAt > 0 || timeout.timedOutSeat !== null))
        ),
    );
    const now = useNow(ticking);
    const [menuSeat, setMenuSeat] = useState<Seat | null>(null);
    const [aiKind, setAiKind] = useState<BotKind>("plus");

    useEffect(() => {
        if (menuSeat !== null && timeout?.timedOutSeat !== menuSeat) setMenuSeat(null);
    }, [menuSeat, timeout?.timedOutSeat]);

    return (
        <ol className="players" aria-label="玩家（按本轮行动顺序），点一位看 TA 的规划板">
            {state.turnOrder.map((seat, i) => {
                const p = state.players[seat];
                const active = state.turn?.seat === seat;
                const deciding = state.pending[0]?.seat === seat;
                const isCurrentActor = activeSeat === seat;
                const status = p?.passed
                    ? "已 pass"
                    : deciding
                        ? "在做决定"
                        : active
                            ? (activeSeat !== null && activeSeat !== seat ? (state.pending[0]?.kind === "leech" ? "等待吸能" : "等待他人") : "正在行动")
                            : "";
                const color = p ? TERRAIN_COLOR[p.homeTerrain] : "#7d7362";
                const takeover = timeout?.takeovers[seat];
                const thresholdSec = (timeout?.minutes ?? 3) * 60;
                const elapsedSec = isCurrentActor && effectiveStart > 0 ? Math.max(0, Math.floor((now - effectiveStart) / 1000)) : 0;
                const serverTimedOut = Boolean(timeout?.enabled && state.phase !== "ended" && timeout.timedOutSeat === seat && takeover === undefined);
                const clientTimedOut = Boolean(timeout?.enabled && state.phase !== "ended" && isCurrentActor && takeover === undefined && timeout.turnStartedAt > 0 && elapsedSec >= thresholdSec);
                const isTimedOut = serverTimedOut || clientTimedOut;
                const remainingSec = Math.max(0, thresholdSec - elapsedSec);
                const showTimer = Boolean(
                    liveClock && state.phase !== "ended" && isCurrentActor && takeover === undefined && effectiveStart > 0,
                );
                const timerSoon = Boolean(timeout?.enabled && !isTimedOut && timeout.turnStartedAt > 0 && remainingSec <= 30);
                const prevCumSec = cumulativeThinkSec.get(seat) ?? 0;
                const totalWithNow = prevCumSec + (showTimer ? elapsedSec : 0);
                const timerHint = [
                    `本回合思考时间：${formatClock(elapsedSec)}`,
                    ...(timeout?.enabled ? [`超时提醒：${timeout.minutes} 分钟`] : []),
                    ...(totalWithNow > 0 ? [`本局累计：${formatDurationSec(totalWithNow)}`] : []),
                ].join(" · ");
                const timerInfo = showTimer
                    ? { text: formatClock(elapsedSec), soon: timerSoon, timedOut: isTimedOut, title: timerHint }
                    : null;
                const menuOpen = menuSeat === seat && isTimedOut;

                return (
                    <li key={seat}>
                        <div
                            className={
                                "pcard"
                                + (seat === viewed ? " pcard-viewed" : "")
                                + (isCurrentActor ? " pcard-active" : "")
                                + (isTimedOut ? " pcard-timeout" : "")
                                + (p?.passed ? " pcard-passed" : "")
                            }
                            style={{ ["--seat" as string]: color }}
                        >
                            <button
                                type="button"
                                className="pcard-body"
                                aria-pressed={seat === viewed}
                                onClick={() => onView(seat)}
                            >
                                <span className="pcard-head">
                                    <span className="pcard-order num" aria-label={`第 ${i + 1} 个行动`}>{i + 1}</span>
                                    <span className="pcard-name">
                                        {name(seat)}
                                        {seat === me && <em>{meLabel}</em>}
                                        {offline.includes(seat) && <em className="pcard-offline" title="掉线了，等 TA 回来">离线</em>}
                                    </span>
                                    <span className="pcard-vp" aria-label={`${p ? p.vp : 0} 分`}><span className="num">{p ? <AnimatedNumber value={p.vp} /> : "—"}</span></span>
                                </span>
                                {p === undefined ? (
                                    <span className="pcard-sub">
                                        <span>还没选派系</span>
                                        {timerInfo !== null && (
                                            <span
                                                className={
                                                    "pcard-timer num"
                                                    + (timerInfo.timedOut ? " pcard-timer-timeout" : timerInfo.soon ? " pcard-timer-soon" : "")
                                                }
                                                title={timerInfo.title}
                                            >
                                                {timerInfo.text}
                                            </span>
                                        )}
                                        {status && <span className={isCurrentActor ? "pcard-status pcard-status-on" : "pcard-status"}>{status}</span>}
                                    </span>
                                ) : (
                                    <Holdings
                                        p={p} color={color} status={status} on={isCurrentActor}
                                        timer={timerInfo}
                                        area={largestArea(state, seat)} base={nextIncome(state, p)} note={bonusTileNote(state, p)}
                                        bonus={roundBonus(state, seat)} lastRound={state.round >= LAST_ROUND} ships={nextIncomeShips(state, p)}
                                        milestone={milestoneOf(state, seat)}
                                        botLimit={BOT_ACTIONS_PER_ROUND[state.options.bots?.find((b) => b.seat === seat)?.strength ?? "mid"]}
                                    />
                                )}
                            </button>

                            {isTimedOut && (
                                <div className="pcard-timeout-bar" role="status">
                                    <div className="pcard-timeout-row">
                                        <span className="pcard-timeout-badge num" title={`已超过房主设定的 ${timeout!.minutes} 分钟提醒时间`}>
                                            已超时{timeout!.turnStartedAt > 0 ? ` ${formatClock(Math.max(thresholdSec, elapsedSec))}` : ""}
                                        </span>
                                        {timeout?.isHost && timeout.onTakeover && (
                                            <button
                                                type="button"
                                                className="pcard-takeover-btn"
                                                aria-expanded={menuOpen}
                                                onClick={() => setMenuSeat(menuOpen ? null : seat)}
                                            >
                                                {menuOpen ? "收起" : "AI 接替行动"}
                                            </button>
                                        )}
                                    </div>
                                    {menuOpen && timeout?.isHost && timeout.onTakeover && (
                                        <div className="pcard-takeover-menu" role="group" aria-label={`选择 AI 接替 ${name(seat)} 行动`}>
                                            <div className="pcard-takeover-ai" role="radiogroup" aria-label="接替 AI 类型">
                                                {TAKEOVER_AI_OPTIONS.map((opt) => (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        role="radio"
                                                        disabled={opt.disabled}
                                                        title={opt.title}
                                                        aria-checked={aiKind === opt.id}
                                                        className={aiKind === opt.id ? "on" : undefined}
                                                        onClick={() => { if (!opt.disabled) setAiKind(opt.id); }}
                                                    >
                                                        {opt.name}
                                                    </button>
                                                ))}
                                            </div>
                                            <div className="pcard-takeover-actions">
                                                <button
                                                    type="button"
                                                    className="pcard-takeover-go"
                                                    title={`由 ${TAKEOVER_AI_NAME[aiKind]} 完成 ${name(seat)} 本次行动/回合后自动停止`}
                                                    onClick={() => {
                                                        setMenuSeat(null);
                                                        timeout.onTakeover!(seat, aiKind, "turn");
                                                    }}
                                                >
                                                    接替本次行动
                                                </button>
                                                <button
                                                    type="button"
                                                    className="pcard-takeover-cont"
                                                    title={`由 ${TAKEOVER_AI_NAME[aiKind]} 持续接替 ${name(seat)}，直到房主取消或该玩家手动操作`}
                                                    onClick={() => {
                                                        setMenuSeat(null);
                                                        timeout.onTakeover!(seat, aiKind, "continuous");
                                                    }}
                                                >
                                                    持续接替
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {takeover !== undefined && state.phase !== "ended" && (
                                <div className="pcard-takeover-active" role="status">
                                    <span>
                                        {TAKEOVER_AI_NAME[takeover.kind]}{" "}
                                        {takeover.mode === "continuous" ? "持续接替中" : "接替本次行动中…"}
                                    </span>
                                    {(timeout?.isHost || seat === me) && timeout?.onCancelTakeover && (
                                        <button
                                            type="button"
                                            className="pcard-cancel-takeover-btn"
                                            onClick={() => timeout.onCancelTakeover!(seat)}
                                        >
                                            {seat === me ? "恢复手动" : "取消接替"}
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>
                    </li>
                );
            })}
        </ol>
    );
}

/**
 * 航行值比航行等级多出来的那几级是哪来的：派系一直有的 +N（僧侣 pyc）、能力板块「航行 +1」。
 * 没有多出来的返回空字符串；有的话是"，……再 +N"，接在"航行轨 X 级"后面
 */
function sailingExtraText(p: PlayerState): string {
    const faction = p.sailingBonus ?? 0;
    const tiles = sailingValue(p) - sailingLevel(p) - faction;
    return [faction > 0 ? `，派系能力再 +${faction}` : "", tiles > 0 ? `，能力板块「航行 +1」再 +${tiles}` : ""].join("");
}

/**
 * 下一轮收入阶段会拿的：建筑、宫殿、能力板块、创新板块、学科等。
 * 回合奖励板块要小心：还没 pass 时手上这块是这一轮的，pass 时要还回去，它的收入不算；
 * pass 时拿到的新板块才是下一轮的，所以 pass 以后才算进来
 */
export function nextIncome(state: GameState, p: PlayerState): ResourceBundle {
    // 第 6 轮（最后一轮）没有下一轮收入，全部写 0
    if (state.round >= LAST_ROUND) return {};
    // 开局（第 0 轮）手上的板块就是第 1 轮的；pass 了以后手上是新拿的板块，都算
    const returning = state.round >= 1 && !p.passed;
    // 第三个参数：整局的桥。河流守卫（过去与未来扩展）每座桥 1 工具
    // 未来人（过去与未来扩展）：下一轮是第 2、4、6 轮时，旁边那块收入板块也算
    // 第四个参数：地图上的格子。河流守卫 pyc 看自己的桥两头是什么建筑
    return addBundles(incomeOf(p, state.options, state.bridges, state.hexes, !returning), futuristIncome(p, state.round + 1));
}

/**
 * 下一轮收入阶段会拿到的帆船数（船扩）。帆船不在 ResourceBundle 里（拿到时要按"码头标记相邻的水格"一一下水），
 * 所以单独算一份，和 nextIncome 一个口径：还没 pass 时手上这块要还回去、不算；船厂技能板块 05 的 2 艘照算
 */
export function nextIncomeShips(state: GameState, p: PlayerState): number {
    if (state.round >= LAST_ROUND) return 0;
    const returning = state.round >= 1 && !p.passed;
    const tile = returning ? 0 : bonusTilesOf(p).reduce((sum, t) => sum + (bonusTileDef(t, state.options).incomeShips ?? 0), 0);
    return tile + shipSkillIncome(p).ships;
}

/** 这块回合奖励板块现在还算不算进下一轮收入（nextIncome 里不算的话，收入的说明里提一句） */
export function bonusTileNote(state: GameState, p: PlayerState): string {
    if (state.round >= LAST_ROUND) return "";
    return state.round >= 1 && !p.passed && bonusTilesOf(p).length > 0 ? "（手上的回合奖励板块 pass 时要还回去，它的收入不算；pass 时拿的新板块才算）" : "";
}

/**
 * 这一轮轮末的科学奖励（回合计分板块右半边，按现在的学科等级算）：第 1~5 轮才有，第 6 轮、开局时是 null。
 * 铲子放进 spades 一起返回
 */
export function roundBonus(state: GameState, seat: Seat): ResourceBundle | null {
    if (state.round < 1 || state.round >= LAST_ROUND) return null;
    // 圣者 pyc：学科奖励用派系特殊行动拿，轮末没有
    if (factionOf(state, seat).scienceBonusAction !== undefined) return null;
    const { gain, spades } = scienceBonusOf(state, seat);
    return spades > 0 ? { ...gain, spades } : gain;
}

/** 派系有"建筑能量值合计每到 N 的倍数"的：现在合计多少、下一次到多少拿奖励（拿过的倍数不再给，所以从拿到的下一个算）；别的派系 null */
function milestoneOf(state: GameState, seat: Seat): { total: number; next: number } | null {
    const def = factionOf(state, seat).milestone;
    if (def === undefined || def.every <= 0) return null;
    return { total: buildingPowerTotal(state, seat), next: ((state.players[seat].milestones ?? 0) + 1) * def.every };
}

/** 一位玩家手上的东西。收入 = 下一轮收入阶段拿的（nextIncome）+ 这一轮轮末的科学奖励 */
function Holdings({ p, color, status, on, timer, area, base, note, bonus, lastRound, ships, milestone, botLimit }: {
    p: PlayerState; color: string; status: string; on: boolean;
    timer: { text: string; soon: boolean; timedOut: boolean; title: string } | null;
    area: number; base: ResourceBundle; note: string; bonus: ResourceBundle | null;
    lastRound: boolean;
    /** 下一轮收入阶段拿到的帆船数（船扩：不在资源包里，单独算） */
    ships: number;
    /** 派系有"建筑能量值合计每到 N 的倍数"的（猫人族、蜥蜴、城市规划师 pyc）：现在合计多少、下一次到多少拿奖励；别的派系是 null */
    milestone: { total: number; next: number } | null;
    /** 这个座位的电脑开了"无视资源"时，每轮做几个主行动就 pass（按它的强度） */
    botLimit: number;
}) {
    const income = bonus ? addBundles(base, bonus) : base;
    const incomeBooks = income.books ? Object.values(income.books).reduce((a, b) => a + (b ?? 0), 0) : 0;
    const profits = p.futurist === undefined ? [] : ([[30, p.futurist.profit30], [40, p.futurist.profit40]] as const)
        .flatMap(([vp, side]) => (side === null ? [] : [[vp, side] as const]));
    const factionStatus = [
        ...(factionModule(p.faction)?.status?.(p) ?? []),
        ...activePalaceModules(p).flatMap((m) => m.status?.(p) ?? []),
    ];
    const incomeTitle = lastRound
        ? "第 6 轮是最后一轮，没有下一轮收入"
        : bonus
            ? `收入 = 下一轮收入阶段拿的 ${describeBundle(base)} + 本轮轮末科学奖励 ${describeBundle(bonus)}${note}`
            : `下一轮收入阶段拿的${note}`;
    return (
        <>
            <span className="pcard-sub">
                <FactionToken faction={p.faction} name={factionName(p.faction)} color={color} size={26} />
                <span>{factionName(p.faction)}（{TERRAIN_NAME[p.homeTerrain]}）</span>
                {timer !== null && (
                    <span
                        className={
                            "pcard-timer num"
                            + (timer.timedOut ? " pcard-timer-timeout" : timer.soon ? " pcard-timer-soon" : "")
                        }
                        title={timer.title}
                    >
                        {timer.text}
                    </span>
                )}
                {status && <span className={on ? "pcard-status pcard-status-on" : "pcard-status"}>{status}</span>}
            </span>

            {/* 开了开关的电脑：写明开了什么，大家心里有数。无视资源的还写这一轮做了几个主行动、做满几个就 pass */}
            {p.free !== undefined && (
                <span className="pcard-bot">
                    {p.free.resources === true && (
                        <span title={`这个电脑开了「无视资源」：做行动不用付金币、工具、能量、书（学者照付），终局不算剩余资源的分。每轮做满 ${botLimit} 个主行动就 pass，这一轮已经做了 ${p.botActions ?? 0} 个`}>
                            无视资源 · 本轮 <b className="num">{p.botActions ?? 0}</b> / {botLimit}
                        </span>
                    )}
                    {p.free.tracks === true && (
                        <span title="这个电脑开了「无视航行轨 / 改造轨」：这两条轨一直按推到头算：航行 3 级（够得着的范围、终局区域计分都按 3 级），每把铲子 1 个工具；它不用花行动去推轨道，建造时多半挑挨着别人建筑的格子。不是哪里都能建">
                            无视航行轨 / 改造轨
                        </span>
                    )}
                </span>
            )}

            <span className="pcard-grid">
                <span className="pcard-power" title={`能量碗 I / II / III：${p.power.join(" / ")}（碗 III 里的能量可以用）`}>
                    <PowerIcon size={16} />
                    <b className="num"><AnimatedNumber value={p.power[0]} /></b><b className="num"><AnimatedNumber value={p.power[1]} /></b><b className="num pcard-power-ready"><AnimatedNumber value={p.power[2]} /></b>
                </span>
                {/* 第 1 排：能量、钥匙、桥；第 2 排：工具（靠右，正好在碗 III 的能量下面）、金币、学者 */}
                <span title="钥匙"><KeyIcon size={16} /><b className="num"><AnimatedNumber value={p.keys} /></b></span>
                <span title="还没用的桥"><BridgeIcon color={color} size={22} /><b className="num"><AnimatedNumber value={p.bridges} /></b></span>
                <span title="工具" className="pcard-tools"><ToolIcon size={16} /><b className="num"><AnimatedNumber value={p.tools} /></b></span>
                <span title="金币"><CoinIcon size={16} /><b className="num"><AnimatedNumber value={p.coins} /></b></span>
                <span title="手上的学者"><ScholarIcon color={color} size={16} /><b className="num"><AnimatedNumber value={p.scholars} /></b></span>
                {/* 解锁（过去与未来扩展）：有才显示 */}
                {p.unlocks > 0 && (
                    <span title="手上的解锁：主行动之前可以用 1 个，拿掉一个行动格上的叉"><UnlockIcon size={16} /><b className="num"><AnimatedNumber value={p.unlocks} /></b></span>
                )}
            </span>

            <span className="pcard-books">
                {DISCIPLINES.map((d) => (
                    <span key={d} className={p.books[d] === 0 ? "pcard-book-none" : undefined} title={`${BOOK_NAME[d]}书`}>
                        <BookIcon color={d} /><b className="num"><AnimatedNumber value={p.books[d]} /></b>
                    </span>
                ))}
            </span>

            <span className="pcard-income" title={incomeTitle}>
                <span className="pcard-label">收入</span>
                <span title="工具"><ToolIcon size={14} />+{income.tools ?? 0}</span>
                <span title="金币"><CoinIcon size={14} />+{income.coins ?? 0}</span>
                <span title="学者"><ScholarIcon color={color} size={14} />+{income.scholars ?? 0}</span>
                <span title="能量"><PowerIcon size={14} />+{income.power ?? 0}</span>
                {incomeBooks > 0 && <span title="书">书 +{incomeBooks}</span>}
                {(income.vp ?? 0) > 0 && <span title="分数">分 +{income.vp}</span>}
                {(income.spades ?? 0) > 0 && <span title="免费铲子（轮末科学奖励）">铲 +{income.spades}</span>}
                {!lastRound && ships > 0 && (
                    <span title="收入时拿到帆船：获得时按通常规则放到码头标记相邻的水格上">
                        <img className="income-ship" src={pieceSprite("ship", color)} alt="" draggable={false} />+{ships}
                    </span>
                )}
            </span>

            <span className="pcard-extra">
                {/* 最大区域：互相够得着（相邻、隔河在航行范围内、有桥）的建筑连成一片，最大那片有几座。终局按这个排名 */}
                <span className="pcard-area" title="最大区域：互相够得着的建筑连成一片，最大那片有几座（终局按这个排名）">
                    区域 <b className="num"><AnimatedNumber value={area} /></b>
                </span>
                {milestone !== null && (
                    <span title={`派系能力：版图上自己的建筑（中立的也算）能量值合计现在是 ${milestone.total}（附楼 +1），到 ${milestone.next} 时拿派系奖励`}>
                        能量值 <b className="num"><AnimatedNumber value={milestone.total} /></b> / {milestone.next}
                    </span>
                )}
                {/* 开了"无视航行轨 / 改造轨"的电脑：航行按 3 级、每铲按 1 工具算（轨道上的标记不动） */}
                {sailingValue(p) > p.sailing
                    ? <span title={p.free?.tracks === true
                        ? `开了「无视航行轨 / 改造轨」：航行按 ${sailingLevel(p)} 级算（轨道上的标记在 ${p.sailing} 级）${sailingExtraText(p)}`
                        : `航行轨 ${p.sailing} 级${sailingExtraText(p)}`}>航行 <b className="num">{sailingValue(p)}</b></span>
                    : <span title="航行轨等级">航行 <b className="num">{p.sailing}</b></span>}
                <span title={p.free?.tracks === true
                    ? `开了「无视航行轨 / 改造轨」：每铲按 ${toolsPerSpade(p)} 个工具算（轨道上的标记在 ${p.terraforming} 级）`
                    : `改造轨 ${p.terraforming} 级：每铲 ${toolsPerSpade(p)} 个工具`}>每铲 <b className="num">{toolsPerSpade(p)}</b> 工具</span>
                <span title={DISCIPLINES.map((d) => `${DISCIPLINE_NAME[d]} ${p.science[d]} 级`).join("，")}>
                    学科 {DISCIPLINES.map((d) => p.science[d]).join(" / ")}
                </span>
            </span>

            {/* 民间派系：模块自己要显示的几行（比如"标记 2"）。没写 status 的派系不显示 */}
            {factionStatus.length > 0 && (
                <span className="pcard-extra pcard-faction" aria-label="派系状态">
                    {factionStatus.map((row) => <span key={row.label}><span className="pcard-faction-label">{row.label}</span><b className="num">{row.value}</b></span>)}
                </span>
            )}

            {/* 未来人（过去与未来扩展）：还没拿的利润板块，第一次到 30 / 40 分时拿，拿完就没有了 */}
            {profits.length > 0 && (
                <span className="pcard-profit" aria-label="未来人的利润板块">
                    <span className="pcard-label">利润板块</span>
                    {profits.map(([vp, side]) => (
                        <span key={vp} title={`第一次到达或越过 ${vp} 分时：${FUTURIST_PROFIT_LABEL[side].short}`}>
                            <Art kind="token" id={FUTURIST_PROFIT_LABEL[side].art} alt={`${vp} 分的利润板块：${FUTURIST_PROFIT_LABEL[side].short}`} />
                        </span>
                    ))}
                </span>
            )}
        </>
    );
}
