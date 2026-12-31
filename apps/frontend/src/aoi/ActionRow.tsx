import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
    DISCIPLINES, bookActionCost, powerActionBaseCost, powerActionCost, validateMove,
    type ActionSpace, type BookActionId, type Discipline, type GameState, type HexId, type Move, type PowerActionId, type Seat,
} from "@aoi/engine/aoi";
import { bookActionArt } from "./assets.ts";
import { BOOK_NAME, bookActionLabel, powerActionLabel, reasonText } from "./labels.ts";
import {
    POWER_ACTIONS, autoBooks, bookActionChoices, bookOccupied, canPayPowerActionWithCoins, powerActionChoices, sacrificeText, withSacrifice, type Choice,
} from "./options.ts";
import { BOARD_PX, boardBox } from "./mapView.ts";
import { Art } from "./pieces.tsx";
import { PlayContext } from "./specials.tsx";

/** 底图最下面一排行动格的位置（底图像素）：左边 3 个书本行动、右边 6 个能量行动，每格 148 × 83 */
const SLOT_Y = 883, SLOT_W = 148, SLOT_H = 83;
const BOOK_SLOT_X = [10, 176, 343];
const POWER_SLOT_X = [551, 719, 887, 1055, 1223, 1391];

interface Props {
    state: GameState;
    /** 能操作的人：轮到 TA、还没做主行动、没有人在等决定时才传，否则为 null（行动格只是显示） */
    actor: Seat | null;
    hexName: (id: HexId) => string;
    send?: (move: Move) => void;
    /** 连着发几条（先牺牲能量、再做能量行动） */
    sendSeq?: (moves: Move[]) => void;
}

/**
 * 行动格：叠在底图最下面那一排上。
 *  - 书本行动每局翻开的不一样，摆上这一局的 3 个（盖住图上原来的）
 *  - 能量行动 6 个是固定的，用图上画好的，只在上面放按钮
 * 本轮用过的盖一个 X 标记。轮到你时，能做的格子会亮起来：能量行动点了直接做，书本行动点了先选付哪几本书。
 * 能量行动碗 III 里不够、但牺牲几次能量就够了的，也亮起来（角上标"−n"：牺牲 n 次），点了先自动牺牲再做。
 * 能改用金币付的派系（通灵者 pyc）：能量或金币够一样就亮，点了先问付能量还是付金币（PowerPayForm）；别的派系和以前一样
 */
export function ActionRow({ state, actor, hexName, send, sendSeq }: Props) {
    const { board } = state;
    const powerChoices = actor !== null ? powerActionChoices(state, actor) : [];
    /** 能量行动 id 的某一种做法：occupied 是不是"有人做过也能做"的那种，coins 是不是用金币付的那种（通灵者 pyc 才有） */
    const powerVariant = (id: PowerActionId, occupied: boolean, coins: boolean): Choice | undefined =>
        powerChoices.find((c) => c.move.t === "powerAction" && c.move.id === id && (c.move.occupied === true) === occupied && (c.move.pay === "coins") === coins);
    /**
     * 能量行动格 id 上的那个选项（付能量的）。这一格这轮有人做过、魔术师（DIY）的派系特殊行动还能做时
     * （包括先牺牲几次能量才够的；能改用金币付的派系金币够也算），用"已经有人做过也能做"的那一个
     */
    const powerChoice = (id: PowerActionId): Choice | undefined => {
        const of = (occupied: boolean) => powerVariant(id, occupied, false);
        const occupied = of(true);
        const doable = occupied !== undefined && (occupied.error === null || (actor !== null && withSacrifice(state, actor, occupied.move) !== null)
            || powerVariant(id, true, true)?.error === null);
        return doable ? occupied : of(false);
    };
    /** 能操作的人做能量行动能不能改用金币付 */
    const payCoins = actor !== null && canPayPowerActionWithCoins(state, actor);
    /** 正在问"付能量还是付金币"的那一格 */
    const [payingPower, setPayingPower] = useState<PowerActionId | null>(null);
    /** 花几个能量：能操作的人是魔术师的话少 1 个 */
    const cost = (id: PowerActionId) => (actor === null ? (powerActionBaseCost(id) ?? 0) : powerActionCost(state, actor, id).power);
    const bookChoices = actor !== null ? bookActionChoices(state, actor) : [];
    const [paying, setPaying] = useState<BookActionId | null>(null);
    useEffect(() => { setPaying(null); setPayingPower(null); }, [state.version]);
    /** 盖着叉、能用解锁拿掉的格（过去与未来扩展）：点了就用 1 个解锁拿掉叉，这回合就能做 */
    const unlockOf = (space: ActionSpace): (() => void) | undefined => {
        if (actor === null || send === undefined) return undefined;
        const move: Move = { t: "unlock", space };
        return validateMove(state, actor, move) === null ? () => send(move) : undefined;
    };

    return (
        <div className="actionrow">
            <ul className="slots" aria-label="书本行动">
                {board.bookActions.map((id, i) => {
                    // 机械人（DIY）的派系特殊行动：有人做过的也能做（不花解锁），这时点格子就是做它
                    const occupied = bookChoices[i]?.move.t === "bookAction" && bookChoices[i].move.occupied === true && bookChoices[i].error === null;
                    return (
                        <Slot
                            key={id}
                            box={boardBox(BOOK_SLOT_X[i], SLOT_Y, SLOT_W, SLOT_H)}
                            art={<Art kind={bookActionArt(state.options, id)} id={id} alt={`${bookActionCost(id)} 本书：${bookActionLabel(id, state.options)}`} />}
                            used={board.bookActionsUsed.includes(id)}
                            choice={bookChoices[i]}
                            picked={paying === id}
                            hint={`付 ${bookActionCost(id)} 本书：${bookActionLabel(id, state.options)}${occupied ? "（派系特殊行动：已经有人做过也能做）" : ""}（点了以后选付哪几本）`}
                            onClick={() => { setPayingPower(null); setPaying(paying === id ? null : id); }}
                            unlock={occupied ? undefined : unlockOf({ kind: "book", id })}
                        />
                    );
                })}
            </ul>
            <ul className="slots" aria-label="能量行动">
                {POWER_ACTIONS.map((id, i) => {
                    const c = powerChoice(id);
                    const occupied = c?.move.t === "powerAction" && c.move.occupied === true ? "（派系特殊行动：已经有人做过也能做）" : "";
                    // 能量不够时：看看先牺牲几次能量够不够
                    const plan = c !== undefined && c.error !== null && actor !== null ? withSacrifice(state, actor, c.move) : null;
                    const times = plan !== null && plan[0].t === "sacrificePower" ? plan[0].times : 0;
                    const hint = `花 ${cost(id)} 能量：${powerActionLabel(id)}${occupied}`;
                    // 魔术师、机械人（DIY）的派系特殊行动能做时，点格子就是做它（不花解锁）
                    const special = occupied !== "" && (c!.error === null || times > 0);
                    if (payCoins && c !== undefined) {
                        // 能改用金币付（通灵者 pyc）：能量（算上牺牲）或金币够一样就亮，点了问怎么付
                        const coin = powerVariant(id, occupied !== "", true);
                        const ready = c.error === null || times > 0 || coin?.error === null;
                        return (
                            <Slot
                                key={id}
                                box={boardBox(POWER_SLOT_X[i], SLOT_Y, SLOT_W, SLOT_H)}
                                label={`花 ${cost(id)} 能量或 ${cost(id)} 金币：${powerActionLabel(id)}`}
                                used={board.powerActionsUsed.includes(id)}
                                choice={ready ? { ...c, error: null } : c}
                                picked={payingPower === id}
                                hint={`花 ${cost(id)} 能量，或者付 ${cost(id)} 金币：${powerActionLabel(id)}${occupied}（点了以后选怎么付）`}
                                onClick={() => { setPaying(null); setPayingPower(payingPower === id ? null : id); }}
                                unlock={occupied !== "" && ready ? undefined : unlockOf({ kind: "power", id })}
                            />
                        );
                    }
                    return (
                        <Slot
                            key={id}
                            box={boardBox(POWER_SLOT_X[i], SLOT_Y, SLOT_W, SLOT_H)}
                            label={`花 ${cost(id)} 能量：${powerActionLabel(id)}`}
                            used={board.powerActionsUsed.includes(id)}
                            choice={times > 0 ? { ...c!, error: null } : c}
                            hint={times > 0
                                ? `${hint}。碗 III 不够：点了先自动牺牲 ${times} 次能量（碗 II 里 ${times * 2} 个：${times} 个移出游戏、${times} 个进碗 III），再做这个行动`
                                : hint}
                            badge={times > 0 ? `−${times}` : undefined}
                            onClick={() => (times > 0 && plan !== null ? sendSeq!(plan) : send!(c!.move))}
                            unlock={special ? undefined : unlockOf({ kind: "power", id })}
                        />
                    );
                })}
            </ul>
            {payingPower !== null && actor !== null && send && sendSeq && (() => {
                const i = POWER_ACTIONS.indexOf(payingPower);
                const c = powerChoice(payingPower);
                if (c === undefined || c.move.t !== "powerAction") return null;
                // 右边 3 格的小面板靠格子的右边对齐，不伸到地图外面
                const end = i >= POWER_ACTIONS.length / 2;
                const left = boardBox(POWER_SLOT_X[i] + (end ? SLOT_W : 0), 0, 0, 0).left;
                return (
                    <div className={"actionrow-pay" + (end ? " actionrow-pay-end" : "")} style={{ left, bottom: `calc(${(1 - SLOT_Y / BOARD_PX.h) * 100}% + 8px)` }}>
                        <PowerPayForm
                            key={payingPower} state={state} seat={actor} power={c} coins={powerVariant(payingPower, c.move.occupied === true, true)}
                            send={send} sendSeq={sendSeq} onCancel={() => setPayingPower(null)}
                        />
                    </div>
                );
            })()}
            {paying !== null && actor !== null && send && (
                <div
                    className="actionrow-pay"
                    style={{ left: boardBox(BOOK_SLOT_X[board.bookActions.indexOf(paying)], 0, 0, 0).left, bottom: `calc(${(1 - SLOT_Y / BOARD_PX.h) * 100}% + 8px)` }}
                >
                    <BookActionForm key={paying} state={state} seat={actor} id={paying} hexName={hexName} send={send} onCancel={() => setPaying(null)} />
                </div>
            )}
        </div>
    );
}

interface SlotProps {
    /** 在底图上的位置 */
    box: CSSProperties;
    /** 盖在图上的板块（书本行动）；能量行动用图上画好的，不传 */
    art?: ReactNode;
    /** 没有 art 时，给读屏软件的说明 */
    label?: string;
    used: boolean;
    /** 引擎对这个行动的判断；不能操作时没有 */
    choice: Choice | undefined;
    picked?: boolean;
    hint: string;
    /** 角上的小标签（"−2"：要先牺牲 2 次能量才能做） */
    badge?: string;
    onClick: () => void;
    /** 盖着叉、现在能用解锁拿掉时：点了就拿掉叉（过去与未来扩展） */
    unlock?: () => void;
}

function Slot({ box, art, label, used, choice, picked = false, hint, badge, onClick, unlock }: SlotProps) {
    const marker = used && <Art kind="marker" id="x" alt="本轮已用" className="slot-x" />;
    if (used && unlock !== undefined) {
        const title = `用 1 个解锁拿掉叉（这回合就能做）：${hint}`;
        return (
            <li className="slot slot-unlock" style={box}>
                <button type="button" title={title} aria-label={title} onClick={unlock}>{art}{marker}</button>
            </li>
        );
    }
    if (choice === undefined) {
        return <li className="slot" style={box} title={hint} aria-label={label}>{art}{marker}</li>;
    }
    const ok = choice.error === null;
    return (
        <li className={"slot" + (ok ? " slot-ready" : "") + (picked ? " slot-picked" : "")} style={box}>
            <button type="button" disabled={!ok} title={ok ? hint : reasonText(choice.error!)} aria-label={label} onClick={onClick}>
                {art}{marker}
                {badge && ok && <span className="slot-badge">{badge}</span>}
            </button>
        </li>
    );
}

interface PowerPayFormProps {
    state: GameState;
    seat: Seat;
    /** 付能量的那一种做法 */
    power: Choice;
    /** 付金币的那一种做法 */
    coins: Choice | undefined;
    send: (move: Move) => void;
    sendSeq: (moves: Move[]) => void;
    onCancel: () => void;
}

/**
 * 能量行动怎么付（能改用金币付的派系才会弹出来，通灵者 pyc）：付能量，或者付一样多的金币，不能各付一半。
 * 碗 III 不够、牺牲几次能量就够的，"付能量"照样能点（先自动牺牲）
 */
function PowerPayForm({ state, seat, power, coins, send, sendSeq, onCancel }: PowerPayFormProps) {
    if (power.move.t !== "powerAction") return null;
    const { id } = power.move;
    const cost = powerActionCost(state, seat, id).power;
    const plan = power.error === null ? [power.move] : withSacrifice(state, seat, power.move);
    const times = plan !== null && plan[0].t === "sacrificePower" ? plan[0].times : 0;
    const label = `${powerActionLabel(id)}${power.move.occupied === true ? "（派系特殊行动：已经有人做过也能做）" : ""}`;
    return (
        <div className="popover bookform" role="dialog" aria-label={`${label}：付能量还是付金币`}>
            <p className="popover-title">{label}：怎么付？</p>
            <p className="bookform-row">
                <button type="button" className="btn btn-primary" disabled={plan === null}
                    title={plan === null ? reasonText(power.error!) : times > 0 ? `碗 III 不够：点了${sacrificeText(times)}，再做这个行动` : undefined}
                    onClick={() => sendSeq(plan!)}>
                    付 {cost} 能量{times > 0 ? `（先牺牲 ${times} 次）` : ""}
                </button>
                <button type="button" className="btn btn-primary" disabled={coins === undefined || coins.error !== null}
                    title={coins === undefined ? undefined : coins.error !== null ? reasonText(coins.error) : "派系能力：改用金币付，能量碗不动"}
                    onClick={() => send(coins!.move)}>
                    付 {cost} 金币
                </button>
                <button type="button" className="btn" onClick={onCancel}>取消</button>
            </p>
        </div>
    );
}

interface BookActionFormProps {
    state: GameState;
    seat: Seat;
    id: BookActionId;
    hexName: (id: HexId) => string;
    send: (move: Move) => void;
    onCancel: () => void;
}

/**
 * 书本行动的表单：每种颜色付几本（一开始先填好一种付法，可以改）。
 * "免费升行会"分两步：这里只选书，点"下一步"以后地图上能升级的工坊描亮框，点一个就升级（Table 处理）；
 * 这时表单变成一句提示，可以不升级（放弃这个效果）、回去重选书或者取消
 */
export function BookActionForm({ state, seat, id, send, onCancel }: BookActionFormProps) {
    const p = state.players[seat];
    const cost = bookActionCost(id) ?? 0;
    const label = bookActionLabel(id, state.options);
    const start = autoBooks(p, cost) ?? {};
    const [books, setBooks] = useState<Record<Discipline, number>>(
        Object.fromEntries(DISCIPLINES.map((x) => [x, start[x] ?? 0])) as Record<Discipline, number>);
    const { bookPick, setBookPick } = useContext(PlayContext);
    const picking = bookPick !== null && bookPick.id === id;
    // 表单关掉（取消、点了别的行动格）时，地图上也不要再选工坊了
    const clear = useRef(setBookPick);
    clear.current = setBookPick;
    useEffect(() => () => clear.current(null), []);

    const total = DISCIPLINES.reduce((sum, x) => sum + books[x], 0);
    const change = (x: Discipline, by: number) => setBooks({ ...books, [x]: books[x] + by });
    const payment = Object.fromEntries(DISCIPLINES.filter((x) => books[x] > 0).map((x) => [x, books[x]]));
    // 这轮已经有人做过的：机械人（DIY）的派系特殊行动（occupied）
    const occupied = bookOccupied(state, seat, id);
    const move: Move = { t: "bookAction", id, books: payment, ...(occupied ? { occupied } : {}) };
    const error = validateMove(state, seat, move);
    // 免费升行会：有没有工坊能升（自己的、不是中立的，行会也还没建完）。具体哪几个能升由引擎判断，地图上描亮框
    const canUpgrade = id === "freeGuild" && p.buildingsLeft.guild > 0
        && Object.values(state.hexes).some((h) => h.structure?.owner === seat && h.structure.type === "workshop" && !h.structure.neutral);

    if (picking) {
        return (
            // 只占一行，尽量少挡地图
            <div className="popover bookform bookform-pick" role="dialog" aria-label={`${label}：选升级哪个工坊`}>
                <span className="bookform-pick-text">在地图上点一个亮框的工坊，升级为行会</span>
                <button type="button" className="btn btn-small" onClick={() => send(bookPick)}>不升级</button>
                <button type="button" className="btn btn-small" onClick={() => setBookPick(null)}>重选书</button>
                <button type="button" className="btn btn-small btn-quiet" onClick={onCancel}>取消</button>
            </div>
        );
    }

    return (
        <div className="popover bookform" role="dialog" aria-label={`${label}：付哪几本书`}>
            <p className="popover-title">{label}：付 {cost} 本书，颜色随意{occupied ? "（派系特殊行动：这一格已经有人做过）" : ""}</p>
            <BookStepper books={books} max={(x) => Math.min(p.books[x], books[x] + cost - total)} onChange={change} />
            <p className="bookform-row">
                {canUpgrade
                    ? (
                        <button type="button" className="btn btn-primary" disabled={error !== null} title={error === null ? "选好书以后，在地图上点要升级的工坊" : reasonText(error)}
                            onClick={() => setBookPick(move)}>
                            下一步：选工坊（{total} / {cost}）
                        </button>
                    )
                    : (
                        <button type="button" className="btn btn-primary" disabled={error !== null} title={error === null ? undefined : reasonText(error)} onClick={() => send(move)}>
                            {id === "freeGuild" ? "确定（没有能升级的工坊）" : "确定"}（{total} / {cost}）
                        </button>
                    )}
                <button type="button" className="btn" onClick={onCancel}>取消</button>
                {error !== null && total === cost && <span className="muted">{reasonText(error)}</span>}
            </p>
        </div>
    );
}

interface StepperProps {
    books: Record<Discipline, number>;
    /** 这种颜色最多能选到几本 */
    max: (x: Discipline) => number;
    onChange: (x: Discipline, by: number) => void;
}

/** 四种颜色的书，每种一个加减器。付书、拿任选颜色的书都用它 */
export function BookStepper({ books, max, onChange }: StepperProps) {
    return (
        <p className="bookstepper">
            {DISCIPLINES.map((x) => (
                <span key={x} className="stepper" title={`${BOOK_NAME[x]}书`}>
                    <Art kind="book" id={x} alt={`${BOOK_NAME[x]}书`} className="stepper-book" />
                    <button type="button" disabled={books[x] === 0} onClick={() => onChange(x, -1)} aria-label={`少一本${BOOK_NAME[x]}书`}>−</button>
                    <span className="num">{books[x]}</span>
                    <button type="button" disabled={books[x] >= max(x)} onClick={() => onChange(x, 1)} aria-label={`多一本${BOOK_NAME[x]}书`}>+</button>
                </span>
            ))}
        </p>
    );
}
