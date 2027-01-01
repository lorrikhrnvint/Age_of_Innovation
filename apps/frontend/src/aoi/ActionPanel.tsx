import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
    DISCIPLINES, FUTURIST_INCOME_IDS, FUTURIST_INCOME_ROUNDS, FUTURIST_PROFIT30, FUTURIST_PROFIT40, SCIENCE_KEY_THRESHOLD, addBundles, bridgeOptions, canPlaceSetupTower, chronoLeft, chronoOptions, canPlaceSetupWorkshop, decisionGroup, decisionRun, factionChoices, palaceChoices, scaleBundle, scienceCap, shipNextTo, shipsNextTo, factionModule, swapTowerOptions, travelMarkOptions, upgradeWorkshopOptions, validateMove,
    type Decision, type DecisionChoice, type FactionChoice, type Discipline, type FuturistIncomeId, type FuturistProfit30, type FuturistProfit40, palaceTileIncome,
    type GameState, type HexId, type Move, type OrderStep, type Seat,
} from "@aoi/engine/aoi";
import { MyTurn } from "./ActionMenu.tsx";
import { BookStepper } from "./ActionRow.tsx";
import type { MenuState } from "./actionMenu.ts";
import { decisionTabs } from "./decisions.ts";
import { describeBundle, describeDecision } from "./describe.ts";
import { palaceArt } from "./assets.ts";
import { winnerText } from "./FinalScoreSheet.tsx";
import { PowerIcon } from "./icons.tsx";
import { CITY_TILE_LABEL, DISCIPLINE_NAME, FUTURIST_INCOME_LABEL, FUTURIST_PROFIT_LABEL, LIBELLAS_TILE_LABEL, bonusTileLabel, palaceEffect, palaceName, reasonText, shipMoveXLabel } from "./labels.ts";
import { Art } from "./pieces.tsx";

interface Props {
    state: GameState;
    /** 现在由谁操作；只读预览时为 null */
    actor: Seat | null;
    name: (seat: Seat) => string;
    hexName: (id: HexId) => string;
    send?: (move: Move) => void;
    /** 引擎给的、actor 现在能做的所有指令（getLegalMoves），行动列表用 */
    legal: Move[];
    /** 连着发几条（先牺牲能量、再做能量行动） */
    sendSeq?: (moves: Move[]) => void;
    /** 行动列表停在哪一步 */
    menu: MenuState;
    onMenu: (menu: MenuState) => void;
    /** 正在选 pass 时拿哪块回合奖励板块 */
    passing: boolean;
    onPassing: (on: boolean) => void;
    /** 游戏结束后重新打开终局计分表 */
    onShowFinal?: () => void;
    /** 自主开局设置弹窗收起后，重新打开弹窗 */
    onOpenCustomSetup?: () => void;
    /** 同一个人的几个待决定并列：操作的人点了其中一个，要先做它（Table 记着，再把它挪到队列最前面） */
    onFocus?: (d: Decision) => void;
    /** 并列的那几个决定原来的排队顺序（state 里选中的那个已经挪到最前面了；按钮要照原来的顺序摆，点了不乱跳） */
    queue?: Decision[];
}

/** 现在要等 actor 做事吗（轮到 TA 行动，或者第一个决定是 TA 的） */
function isMine(state: GameState, actor: Seat | null, send: unknown): boolean {
    const d = state.pending[0];
    return send !== undefined && actor !== null && (d !== undefined ? d.seat === actor : state.turn?.seat === actor);
}

/**
 * 顶栏中间那一句：现在轮到谁、要做什么。轮到操作的人时前面有一块象牙白的"轮到你"。
 * 只是说明，按钮都在底部抽屉的行动面板（ActionPanel）里
 */
export function StatusLine({ state, actor, name, send, last }: {
    state: GameState; actor: Seat | null; name: (seat: Seat) => string; send?: unknown;
    /** 上一个人上一回合做了什么（一行字），没有就不显示 */
    last?: string | null;
}) {
    const d = state.pending[0];
    const turn = state.turn;
    const mine = isMine(state, actor, send);
    let text: ReactNode;
    if (state.phase === "ended") {
        text = <>游戏结束{state.finalScores && <>：<strong>{winnerText(state.finalScores, name)}</strong></>}</>;
    } else if (d !== undefined) {
        text = <><strong>{name(d.seat)}</strong>{mine ? "：" : " 正在决定："}{describeDecision(d, name, state)}</>;
    } else if (turn) {
        text = mine
            ? turn.mainActionDone
                ? <><strong>{name(turn.seat)}</strong>：主行动做完了，还可以做自由行动，然后结束回合</>
                : <><strong>{name(turn.seat)}</strong>：做一个主行动<span className="status-hint">在下面选一种行动，或者直接点地图格子、行动格、学者格</span></>
            : <><strong>{name(turn.seat)}</strong> 正在行动</>;
    } else {
        text = "等待下一步";
    }
    return (
        <p className={mine ? "status status-mine" : "status"} aria-live="polite">
            {mine && <span className="status-badge">轮到你</span>}
            <span className="status-lines">
                <span className="status-text">{text}</span>
                {last && <span className="status-last" title={last}>{last}</span>}
            </span>
        </p>
    );
}

/**
 * 底部抽屉右边的行动面板：
 * 轮到自己时是行动列表（ActionMenu.tsx），有人在等决定时是这个决定的说明和选项，轮到别人时写在等谁。
 * 地图格子、行动格、学者格、板块也可以直接在桌面上点
 */
export function ActionPanel({ state, actor, name, hexName, send, legal, sendSeq, menu, onMenu, passing, onPassing, onShowFinal, onOpenCustomSetup, onFocus, queue }: Props) {
    const d = state.pending[0];
    const turn = state.turn;
    const mine = isMine(state, actor, send);
    const panel = usePinnedPopovers();

    let body: ReactNode;
    if (state.phase === "ended") {
        body = (
            <>
                <p className="prompt-text">游戏结束{state.finalScores && <>：<strong>{winnerText(state.finalScores, name)}</strong></>}</p>
                {onShowFinal && <span className="prompt-buttons"><button type="button" className="btn" onClick={onShowFinal}>看终局计分</button></span>}
            </>
        );
    } else if (d !== undefined) {
        // 同一个人连在一起的几个决定并列（开局阶段只有第一个）；排在它们后面的是别人的
        const run = queue !== undefined && queue.length > 0 ? queue : decisionRun(state);
        const others = state.pending.length - run.length;
        body = (
            <>
                {mine && run.length > 1 && <DecisionTabs run={run} open={decisionGroup(state)} current={d} onFocus={onFocus} />}
                <p className="prompt-text">
                    <strong>{name(d.seat)}</strong>
                    {mine ? "：" : " 正在决定："}{describeDecision(d, name, state)}
                    {!mine && run.length > 1 && <span className="prompt-queue">TA 一共有 {run.length} 个决定要做</span>}
                    {others > 0 && <span className="prompt-queue">后面还有别人的 {others} 个决定</span>}
                </p>
                {mine && <DecisionControls state={state} d={d} hexName={hexName} send={send!} onOpenCustomSetup={onOpenCustomSetup} />}
            </>
        );
    } else if (turn) {
        body = mine
            ? <MyTurn state={state} me={actor!} name={name} hexName={hexName} send={send!} sendSeq={sendSeq ?? ((moves) => moves.forEach(send!))} legal={legal} menu={menu} onMenu={onMenu} passing={passing} onPassing={onPassing} />
            : <p className="actions-wait">等待 <strong>{name(turn.seat)}</strong> 行动…</p>;
    } else {
        body = <p className="actions-wait">等待下一步</p>;
    }

    return (
        <section ref={panel} className={mine ? "actions actions-mine" : "actions"} aria-label="行动">
            <h3 className="actions-title">{mine ? "轮到你 · 行动" : "行动"}</h3>
            <div className="actions-body">{body}</div>
        </section>
    );
}

/** 第一个决定的选择按钮。地图、学科板、板块上能点的，这里只给提示 */
function DecisionControls({ state, d, hexName, send, onOpenCustomSetup }: {
    state: GameState; d: Decision; hexName: (id: HexId) => string; send: (move: Move) => void; onOpenCustomSetup?: () => void;
}) {
    /** 一个选项按钮：先问引擎这个回应行不行，不行就变灰，鼠标悬停显示原因 */
    const option = (key: string, choice: DecisionChoice, label: ReactNode, primary = false) => {
        const move: Move = { t: "decide", id: d.id, choice };
        const error = validateMove(state, d.seat, move);
        return (
            <button key={key} type="button" className={primary ? "btn btn-primary" : "btn"} disabled={error !== null} title={error === null ? undefined : reasonText(error)} onClick={() => send(move)}>
                {label}
            </button>
        );
    };
    const hint = (text: string) => <span className="prompt-hint">{text}</span>;

    switch (d.kind) {
        case "leech":
            return <span className="prompt-buttons">{option("yes", { kind: "leech", accept: true }, "接受", true)}{option("no", { kind: "leech", accept: false }, "不要")}</span>;
        case "tradeBox":
            // 船扩：自己的建筑被别人的船贸易了，可以 -1 分换 1 箱（标题里已经写清是哪一格、什么建筑，这里只留两个按钮）
            return (
                <span className="prompt-buttons">
                    {option("yes", { kind: "tradeBox", accept: true }, `要这 ${d.boxes} 箱（-${d.vp} 分）`, true)}
                    {option("no", { kind: "tradeBox", accept: false }, "不要")}
                </span>
            );
        case "shipPayBox":
            // 船扩：刚用一艘帆船抵掉工坊的花费，可以 -1 分换 1 个箱子（交易点），也可以什么都不换
            return (
                <span className="prompt-buttons">
                    {option("yes", { kind: "shipPayBox", accept: true }, "失 1 分，拿 1 箱", true)}
                    {option("no", { kind: "shipPayBox", accept: false }, "不失分，也不要")}
                </span>
            );
        case "scienceLevels":
            return <span className="prompt-buttons">{hint("在学科板上点一条轨道")}{option("skip", { kind: "scienceLevels", skip: true }, "放弃")}</span>;        case "scienceKey": {
            const target = Math.min(SCIENCE_KEY_THRESHOLD + d.levels, scienceCap(state, d.seat, d.discipline));
            return (
                <span className="prompt-buttons">
                    {option("yes", { kind: "scienceKey", useKey: true }, `使用钥匙前进（7 → ${target} 级）`, true)}
                    {option("no", { kind: "scienceKey", useKey: false }, "不用钥匙，不前进")}
                </span>
            );
        }
        case "bookColor":
            return <BookColorPicker key={d.id} count={d.count} onDone={(books) => send({ t: "decide", id: d.id, choice: { kind: "bookColor", books } })} />;
        case "bookPay":
            // 船扩：09 号牌付书，颜色自己挑（每种最多减到手上有的那几本）
            return <BookPayPicker key={d.id} count={d.count} state={state} seat={d.seat} onDone={(books) => send({ t: "decide", id: d.id, choice: { kind: "bookPay", books } })} />;
        case "scienceDrop":
            // 船扩：10 号牌挑一门学科降 4 级（只列够降的那几门，按钮上写明降到几级）
            return (
                <span className="prompt-buttons">
                    {d.options.map((x) => option(
                        x, { kind: "scienceDrop", discipline: x },
                        `${DISCIPLINE_NAME[x]} ${state.players[d.seat].science[x]} → ${Math.max(0, state.players[d.seat].science[x] - d.levels)} 级`,
                        true,
                    ))}
                </span>
            );
        case "scienceSwap":
            // 船扩创新板块 28 科学交流：挑两门不到 12 级的学科对调（按钮上写明现在各几级、对调后各几级）
            return (
                <span className="prompt-buttons">
                    {d.options.map(([a, b]) => option(
                        `${a}-${b}`, { kind: "scienceSwap", a, b },
                        `${DISCIPLINE_NAME[a]} ${state.players[d.seat].science[a]} ↔ ${DISCIPLINE_NAME[b]} ${state.players[d.seat].science[b]}`,
                        true,
                    ))}
                    {option("skip", { kind: "scienceSwap", skip: true }, "不对调")}
                </span>
            );
        case "swapBuilding":
            // 船扩创新板块 30 迁都：把自己的要塞和工坊换个位置（按钮上写明哪一格换哪一格）
            return (
                <span className="prompt-buttons">
                    {d.options.map(([a, b]) => option(
                        `${a}-${b}`, { kind: "swapBuilding", a, b },
                        `要塞 ${hexName(a)} ↔ 工坊 ${hexName(b)}`,
                        true,
                    ))}
                    {option("skip", { kind: "swapBuilding", skip: true }, "不换")}
                </span>
            );
        case "competency":
            return <span className="prompt-buttons">{hint("在能力板块里点一张亮起来的")}</span>;
        case "clearShipMoveX":
            // 船扩 81 版起：4 箱拿掉一处"船只移动"上的叉——现在戴着叉的那几处各一个按钮
            // （船厂面板下方 / 回合奖励「船只+移动」/ 25 号创新板块；额外公共行动那格不在里面）
            return (
                <span className="prompt-buttons">
                    {hint("挑一处，拿掉它上面的叉（拿掉以后这一轮还能再做一次那个船只移动）")}
                    {d.options.map((source) => option(
                        source, { kind: "clearShipMoveX", source },
                        shipMoveXLabel(source, state.options),
                        true,
                    ))}
                </span>
            );
        case "palaceTile":
            return <span className="prompt-buttons">{hint("在宫殿板块里点一块")}</span>;
        case "cityTile":
            return <span className="prompt-buttons">{hint("在城市板块里点一种")}</span>;
        case "initialWorkshop":
            return (
                <span className="prompt-buttons">
                    {hint(!canPlaceSetupTower(state, d.seat) ? "在地图上点一个亮框格子"
                        : canPlaceSetupWorkshop(state, d.seat) ? "在地图上点一个亮框格子，选这次放工坊还是中立塔"
                            : "在地图上点一个亮框格子放中立塔")}
                </span>
            );
        case "spades":
            if (d.firstHex !== undefined) {
                // 第一格已经改成家园地形了：多的铲子用在别的格子；行动阶段的铲子都用完了，就问要不要在第一格建工坊
                if (d.spades === 0) {
                    const free = d.freeWorkshop === true;
                    const hasShip = !free && shipNextTo(state, d.seat, d.firstHex) !== null;
                    const stacked = factionModule(state.players[d.seat].faction)?.stackedBuild === true && (state.players[d.seat].buildingsLeft.workshop ?? 0) >= 2;
                    const shipsHere = stacked ? shipsNextTo(state, d.seat, d.firstHex).length : 0;
                    return (
                        <span className="prompt-buttons">
                            {hint(`铲子都用完了：要不要在 ${hexName(d.firstHex)} 建工坊？`)}
                            {option("build", { kind: "spades", hex: d.firstHex, build: true }, "建工坊", true)}
                            {hasShip && option("build-ship", { kind: "spades", hex: d.firstHex, build: true, shipPay: true }, "退 1 艘帆船建工坊", true)}
                            {stacked && option("build-double", { kind: "spades", hex: d.firstHex, build: true, double: true }, "建 2 座工坊（第二座照付）", true)}
                            {stacked && hasShip && option("build-double-ship1", { kind: "spades", hex: d.firstHex, build: true, double: true, shipPay: true }, "建 2 座工坊（退 1 船抵第一座）", true)}
                            {stacked && free && shipsHere >= 1 && option("build-double-ship2", { kind: "spades", hex: d.firstHex, build: true, double: true, shipPay2: true }, "建 2 座工坊（退 1 船抵第二座）", true)}
                            {stacked && hasShip && shipsHere >= 2 && option("build-double-ship12", { kind: "spades", hex: d.firstHex, build: true, double: true, shipPay: true, shipPay2: true }, "建 2 座工坊（退 2 船免两座）", true)}
                            {option("skip", { kind: "spades", skip: true }, "不建")}
                        </span>
                    );
                }
                return (
                    <span className="prompt-buttons">
                        {hint(`还多 ${d.spades} 把铲子：在地图上点另一个亮框格子（只能改造，不能另外买铲子）${d.canBuild ? `。用完或者放弃以后，再决定要不要在 ${hexName(d.firstHex)} 建工坊` : ""}`)}
                        {option("skip", { kind: "spades", skip: true }, "放弃多的铲子")}
                    </span>
                );
            }
            if (d.spades === 0) {
                // 拆城扩 14（topUp）：0 把免费铲但可用工具补铲并免费建工坊；蜥蜴组成城市以后的免费工坊只能建家园地形
                return <span className="prompt-buttons">{hint(d.topUp === true
                    ? "在地图上点一个亮框格子，免费建工坊（非家园地形会按改造等级用工具补铲）"
                    : d.anyHome === true
                        ? "在地图上点任意一个亮框的家园地形格子，放一座工坊（不花钱，不用在范围内）"
                        : "在地图上点一个亮框的家园地形格子，免费建工坊")}{option("skip", { kind: "spades", skip: true }, "不建工坊")}</span>;
            }
            if (d.anyHome === true && d.canBuild) {
                // 蜥蜴（DIY@洛瑞）组成城市：二选一
                return (
                    <span className="prompt-buttons">
                        {hint("二选一：① 点一个够得着的亮框格子，用免费铲子改造，可以顺带建工坊（工坊不花钱；只改造不建的话，接着还能把免费工坊建在够得着的家园地形上）；② 不用铲子，直接点任意一个空的家园地形格子放一座工坊（不花钱，不用在范围内）")}
                        {option("skip", { kind: "spades", skip: true }, "放弃铲子")}
                    </span>
                );
            }
            return (
                <span className="prompt-buttons">
                    {hint(`在地图上点一个亮框格子${!d.canBuild ? "" : d.freeWorkshop === true ? "，可以顺带建工坊（工坊不花钱）；也可以直接点一个家园地形格子建免费工坊（铲子就不用了）；只改造不建的话，接着还能把免费工坊建在家园地形上" : "，可以顺带建工坊"}${d.spades > 1 ? `；先把一格改成家园地形，多的铲子才能用到下一格${d.canBuild ? "，全部用完再决定要不要在第一格建工坊" : ""}` : ""}`)}
                    {option("skip", { kind: "spades", skip: true }, d.freeWorkshop === true ? "放弃铲子" : "放弃")}
                </span>
            );
        case "bridge": {
            // 能架的桥一般没几座，直接列成按钮；也可以在地图上点桥的一头
            const options = bridgeOptions(state, d.seat, d.overLand === true);
            return (
                <span className="prompt-buttons">
                    {options.length === 0 && hint("没有能架桥的地方，只能放弃")}
                    {options.map((o) => option(`${o.a}-${o.b}`, { kind: "bridge", a: o.a, b: o.b }, `${hexName(o.a)}—${hexName(o.b)}`))}
                    {option("skip", { kind: "bridge", skip: true }, "放弃建桥")}
                </span>
            );
        }
        case "neutralBuilding":
            return <span className="prompt-buttons">{hint(`在地图上点一个亮框格子；不是家园地形的话要用工具买铲子${state.phase === "actions" ? "；有飞行（宫殿板块 9）、能挖隧道（鼹鼠）的话，够不着的格子也可以飞过去、挖过去" : ""}`)}{option("skip", { kind: "neutralBuilding", skip: true }, "不放")}</span>;
        case "placeBuilding":
            // 开局放的塔（奥马尔）、大学（僧侣）不能不放
            return (
                <span className="prompt-buttons">
                    {hint("在地图上点一个亮框格子（自己家园地形的空格，哪里都行）")}
                    {state.phase !== "setup" && option("skip", { kind: "placeBuilding", skip: true }, "不放")}
                </span>
            );
        case "swapTower":
            return (
                <span className="prompt-buttons">
                    {swapTowerOptions(state, d.seat).map((o) => option(`${o.tower}-${o.guild}`, { kind: "swapTower", tower: o.tower, guild: o.guild }, `塔 ${hexName(o.tower)} ⇄ 行会 ${hexName(o.guild)}`))}
                    {option("skip", { kind: "swapTower", skip: true }, "不对调")}
                </span>
            );
        case "split": {
            // 几份拿第一样：从全拿第一样到全拿第二样，每种分法一个按钮，按钮上写合起来拿什么（奥马尔 pyc：2 分 / 1 分、1 金币 / 2 金币）
            const [a, b] = d.options;
            return (
                <span className="prompt-buttons">
                    {Array.from({ length: d.count + 1 }, (_, k) => d.count - k).map((first) => option(String(first), { kind: "split", first },
                        describeBundle(addBundles(scaleBundle(a, first), scaleBundle(b, d.count - first))) || "什么都不拿"))}
                </span>
            );
        }
        case "futuristSetup":
            return <FuturistSetupPicker key={d.id} onDone={(choice) => send({ t: "decide", id: d.id, choice: { kind: "futuristSetup", ...choice } })} />;
        case "libellasTile":
            return (
                <span className="prompt-buttons">
                    {d.options.map((tile) => option(tile, { kind: "libellasTile", tile }, (
                        <span className="tile-option">
                            <Art kind="token" id={LIBELLAS_TILE_LABEL[tile].art} alt="" />
                            {LIBELLAS_TILE_LABEL[tile].short}
                        </span>
                    )))}
                </span>
            );
        case "upgradeWorkshop": {
            // 城市规划师：能升的工坊一般没几座，直接列成按钮；也可以在地图上点亮框的工坊。
            // DIY 版（d.schoolVp）学校也能选：降成行会并得分
            const options = upgradeWorkshopOptions(state, d.seat, d.schoolVp !== undefined);
            const label = (hex: HexId) => (state.hexes[hex].structure?.type === "school"
                ? `${hexName(hex)} 学校降成行会${(d.schoolVp ?? 0) > 0 ? `（+${d.schoolVp} 分）` : "（不得分）"}`
                : `${hexName(hex)} 升成行会`);
            return (
                <span className="prompt-buttons">
                    {options.length === 0 && hint(state.players[d.seat].buildingsLeft.guild === 0 ? "规划板上没有行会了，升不了" : d.schoolVp !== undefined ? "没有能升的工坊、能降的学校" : "没有能升的工坊")}
                    {options.map((hex) => option(hex, { kind: "upgradeWorkshop", hex }, label(hex)))}
                    {option("skip", { kind: "upgradeWorkshop", skip: true }, "不升")}
                </span>
            );
        }
        case "chrono": {
            // 版图上没有能放的格子（或者供应区没有学者、9 个都放出去了）才能跳过
            const none = chronoOptions(state, d.seat).length === 0;
            return (
                <span className="prompt-buttons">
                    {none ? hint(state.players[d.seat].scholarsInSupply === 0 ? "供应区没有学者了，放不了"
                        : chronoLeft(state) === 0 ? "9 个时间旅行板块都放出去了，放不了" : "可达范围内没有空格子，放不了")
                        : hint("在地图上点一个亮框格子放时间旅行板块（供应区的 1 个学者放上去）")}
                    {none && option("skip", { kind: "chrono", skip: true }, "放不了，跳过")}
                </span>
            );
        }
        case "customSetup":
            return (
                <span className="prompt-buttons">
                    {hint("请在自主开局设置弹窗中设置回合计分板、创新板块、能力板块和书本行动")}
                    {onOpenCustomSetup && (
                        <button type="button" className="btn btn-primary" onClick={onOpenCustomSetup}>打开自主开局设置弹窗</button>
                    )}
                </span>
            );
        case "customBonusTiles":
            return (
                <span className="prompt-buttons">
                    {hint(`轮抽已完成：请在弹窗中自主设置摆放到场上的 ${d.count} 块剩余回合奖励板块`)}
                    {onOpenCustomSetup && (
                        <button type="button" className="btn btn-primary" onClick={onOpenCustomSetup}>打开剩余回合奖励板设置弹窗</button>
                    )}
                </span>
            );
        case "travelMark": {
            // 拆城扩 35 时间旅行：放一个时间旅行标记。地图上没有空的陆地格才能跳过
            const none = travelMarkOptions(state, d.seat).length === 0;
            return (
                <span className="prompt-buttons">
                    {none ? hint("版图上没有空格子，放不了")
                        : hint("在地图上点一个亮框格子放时间旅行标记（以后在这格建工坊得 1 金币、1 本书）")}
                    {none && option("skip", { kind: "travelMark", skip: true }, "放不了，跳过")}
                </span>
            );
        }
        case "cityTileCopy": {
            // 拆城扩 34 城市建设：挑一张自己已经拿到的城市板块，领它的分数和资源
            return (
                <span className="prompt-buttons">
                    {hint("挑一张自己的城市板块，领它的分数和资源（不拿钥匙）")}
                    {d.options.map((tile) => option(tile, { kind: "cityTileCopy", tile }, CITY_TILE_LABEL[tile], true))}
                </span>
            );
        }
        case "bonusSwap": {
            // 拆城扩 27「换板块」：公共区的每一块回合奖励板块一个按钮
            return (
                <span className="prompt-buttons prompt-buttons-wrap">
                    {hint("手上这块与公共区的哪一块交换？旧板块的跳过奖励照结算，新板块当场生效")}
                    {d.options.map((tile) => option(tile, { kind: "bonusSwap", tile }, bonusTileLabel(tile, state.options).short, true))}
                </span>
            );
        }
        case "order": {
            // 拆城扩 书行动 16、21：两件事先做哪一件。点哪个就先做哪一步
            return (
                <span className="prompt-buttons">
                    {hint("两件事先做哪一件由你定")}
                    {d.steps.map((_, i) => {
                        const move: Move = { t: "decide", id: d.id, choice: { kind: "order", first: i } };
                        return option(String(i), move.choice, `先做：${orderStepText(d.steps[i])}`);
                    })}
                </span>
            );
        }
        case "trackStep": {
            // 拆城扩 书行动 21：航行轨前进 1 级，照常拿奖励。没有可选的，点一下继续
            return (
                <span className="prompt-buttons">
                    {option("go", { kind: "trackStep" }, "航行轨前进 1 级（照常拿奖励）")}
                </span>
            );
        }
        case "scienceThree": {
            // 拆城扩 书行动 20：3 门各不相同的学科各前进 1 级 —— 4 门里漏掉哪一门，4 种组合各一个按钮
            const combos: [Discipline, Discipline, Discipline][] = [];
            for (let skip = 0; skip < DISCIPLINES.length; skip++) {
                const three = DISCIPLINES.filter((_, i) => i !== skip) as [Discipline, Discipline, Discipline];
                combos.push(three);
            }
            return (
                <span className="prompt-buttons prompt-buttons-wrap">
                    {hint("挑 3 门各不相同的学科，每门前进 1 级（剩下那门不动）")}
                    {combos.map((three, i) =>
                        option(String(i), { kind: "scienceThree", disciplines: three }, three.map((x) => DISCIPLINE_NAME[x]).join("、")))}
                </span>
            );
        }
        case "pickSet":
        case "draftPick":
            return <span className="prompt-buttons">{hint("在开局组合 / 轮抽那一块里选")}</span>;
        case "faction": {
            // 民间派系的专属决策：模块列出来的每个选项一个按钮；选项对着格子的，地图上也描了亮框，点格子也行。
            // 按钮上的字是能力自己写的，长短不一：一行放不下就换行（prompt-buttons-wrap），不截掉
            const choices = factionChoices(state, d);
            // 女帝挑第二块宫殿板块：只写数字看不出是哪块，弹一个框，框里画出每块的贴图（组件图鉴里的图）与效果
            if (d.key === "empressPick") {
                return (
                    <span className="prompt-buttons">
                        <PalacePickDialog state={state} decisionId={d.id} choices={choices} send={send} />
                    </span>
                );
            }
            return (
                <span className="prompt-buttons prompt-buttons-wrap">
                    {choices.some((c) => c.hex !== undefined) && hint("也可以点地图上亮框的格子")}
                    {choices.map((c, i) => option(String(i), { kind: "faction", value: c.value }, c.hex === undefined ? c.label : c.label === "" ? hexName(c.hex) : `${hexName(c.hex)}：${c.label}`))}
                </span>
            );
        }
        case "dock": {
            // 船扩：开局把码头标记放到自己的一座临河建筑下面。只有一座时不用挑；地图上也描了亮框
            if (d.options.length === 1) {
                const hex = d.options[0];
                return <span className="prompt-buttons">{option(hex, { kind: "dock", hex }, `${hexName(hex)} 临河建筑下`)}</span>;
            }
            return (
                <span className="prompt-buttons prompt-buttons-wrap">
                    {hint("把码头标记放到自己的一座临河建筑下面（也可以点地图上亮框的格子）")}
                    {d.options.map((hex) => option(hex, { kind: "dock", hex }, `${hexName(hex)} 临河建筑下`))}
                </span>
            );
        }
        case "shipPlace": {
            // 船扩：新拿到的帆船放到码头旁边的哪一格河。地图上这些河流格会亮框，点亮框或点下面一个都行
            const many = d.options.length > 6;
            return (
                <span className="prompt-buttons prompt-buttons-wrap">
                    {hint(many
                        ? `地图上高亮的 ${d.options.length} 个河流格都能让帆船下水：点其中一格`
                        : "地图上高亮的河流格就是能让帆船下水的地方：点一格，或者点下面一个")}
                    {!many && d.options.map((hex) => option(hex, { kind: "shipPlace", hex }, hexName(hex)))}
                </span>
            );
        }
        case "shipSkill": {
            // 船扩：开局挑船厂技能板块（这个只在开局阶段出现，底栏的 SetupPanel 里点牌挑，这里只写一句提示）
            const count = state.board.shipSkills?.length ?? d.options.length;
            return <span className="prompt-buttons">{hint(`在下面的 ${count} 块船厂技能板块里点一块`)}</span>;
        }
        case "palace": {
            // 贴板宫殿（#41）特殊行动：改用和选书一样的加减器，分别选从碗 I、碗 II 移至碗 III 的数量
            if (d.key === "movePowerToBowl3") {
                const [b1, b2] = state.players[d.seat].power;
                return (
                    <PowerMovePicker
                        key={d.id} max1={b1} max2={b2}
                        onDone={(from1, from2) => send({ t: "decide", id: d.id, choice: { kind: "palace", value: { from1, from2 } } })}
                    />
                );
            }
            const choices = palaceChoices(state, d);
            return (
                <span className="prompt-buttons prompt-buttons-wrap">
                    {choices.some((c) => c.hex !== undefined) && hint("也可以点地图上亮框的格子")}
                    {choices.map((c, i) => option(String(i), { kind: "palace", value: c.value }, c.hex === undefined ? c.label : c.label === "" ? hexName(c.hex) : `${hexName(c.hex)}：${c.label}`))}
                </span>
            );
        }
        default: {
            const unhandled: never = d;
            return unhandled;
        }
    }
}

/** 拆城扩 书行动 16、21 里那两步各自叫什么（按钮上要写清先做的是哪一件） */
function orderStepText(step: OrderStep): string {
    if (step === "bridge") return "建 1 座桥";
    if ("spade" in step) return `${step.spade} 把免费铲子，改造并建造`;
    return `航行轨前进 ${step.sailing} 级（照常拿这一格的奖励）`;
}

/**
 * 未来人开局摆板块：3 块收入板块分给第 2、4、6 轮（每轮点一块；点了别的轮已经放着的那块，两轮对调）， * 两块利润板块各点一面朝上，最后点确定
 */
function FuturistSetupPicker({ onDone }: {
    onDone: (choice: { income: FuturistIncomeId[]; profit30: FuturistProfit30; profit40: FuturistProfit40 }) => void;
}) {
    const [income, setIncome] = useState<FuturistIncomeId[]>([...FUTURIST_INCOME_IDS]);
    const [profit30, setProfit30] = useState<FuturistProfit30>(FUTURIST_PROFIT30[0]);
    const [profit40, setProfit40] = useState<FuturistProfit40>(FUTURIST_PROFIT40[0]);
    /** 把 tile 放到第 i 个位置：原来在那儿的换到 tile 原来的位置 */
    const place = (i: number, tile: FuturistIncomeId) => {
        const from = income.indexOf(tile);
        const next = [...income];
        next[from] = income[i];
        next[i] = tile;
        setIncome(next);
    };
    const pick = (key: string, on: boolean, art: string, label: string, onClick: () => void) => (
        <button key={key} type="button" className={on ? "fsetup-tile fsetup-on" : "fsetup-tile"} aria-pressed={on} title={label} onClick={onClick}>
            <Art kind="token" id={art} alt={label} />
        </button>
    );
    return (
        <div className="fsetup">
            {FUTURIST_INCOME_ROUNDS.map((round, i) => (
                <div key={round} className="fsetup-row">
                    <span className="fsetup-label">第 {round} 轮</span>
                    {FUTURIST_INCOME_IDS.map((id) => pick(id, income[i] === id, FUTURIST_INCOME_LABEL[id].art, FUTURIST_INCOME_LABEL[id].short, () => place(i, id)))}
                    <span className="fsetup-text">{FUTURIST_INCOME_LABEL[income[i]].short}</span>
                </div>
            ))}
            <div className="fsetup-row">
                <span className="fsetup-label">30 分</span>
                {FUTURIST_PROFIT30.map((side) => pick(side, profit30 === side, FUTURIST_PROFIT_LABEL[side].art, FUTURIST_PROFIT_LABEL[side].short, () => setProfit30(side)))}
                <span className="fsetup-text">{FUTURIST_PROFIT_LABEL[profit30].short}</span>
            </div>
            <div className="fsetup-row">
                <span className="fsetup-label">40 分</span>
                {FUTURIST_PROFIT40.map((side) => pick(side, profit40 === side, FUTURIST_PROFIT_LABEL[side].art, FUTURIST_PROFIT_LABEL[side].short, () => setProfit40(side)))}
                <span className="fsetup-text">{FUTURIST_PROFIT_LABEL[profit40].short}</span>
            </div>
            <button type="button" className="btn btn-primary" onClick={() => onDone({ income, profit30, profit40 })}>确定</button>
        </div>
    );
}

/**
 * 并列的待决定：一排按钮，点哪个先做哪个。来源相同、内容一样的合成一个。
 * 有一件事做到一半（用到一半的铲子、宫殿板块 15 开始了的那一份、做了一次的几次学科前进）时，别的按钮都是灰的
 */
/** 女帝挑第二块宫殿板块用的弹框：每块剩余宫殿一张卡，卡上是组件图鉴里的贴图 + 名字 + 效果与收入 */
function PalacePickDialog({ state, decisionId, choices, send }: {
    state: GameState;
    decisionId: string;
    choices: FactionChoice[];
    send?: (move: Move) => void;
}) {
    return (
        <div className="palace-pick-backdrop">
            <div className="palace-pick-dialog" role="dialog" aria-label="女帝：选第二块宫殿板块">
                <p className="palace-pick-title">女帝：从剩下的宫殿板块里再挑 1 块（宫殿建好以后它的效果也生效）</p>
                <div className="palace-pick-cards">
                    {choices.map((c, i) => {
                        const tile = typeof c.value === "number" ? c.value : -1;
                        const pick = () => send?.({ t: "decide", id: decisionId, choice: { kind: "faction", value: c.value } });
                        return (
                            <button
                                key={`${i}-${String(c.value)}`} type="button" className="palace-pick-card"
                                disabled={send === undefined} onClick={pick}
                            >
                                {tile >= 0 && (
                                    <Art
                                        kind={palaceArt(state.options, tile)} id={tile}
                                        alt={`${palaceName(tile)}：${palaceEffect(tile, state.options)}`}
                                        className="palace-pick-art"
                                    />
                                )}
                                <span className="palace-pick-name">{tile >= 0 ? palaceName(tile) : c.label}</span>
                                {tile >= 0 && (
                                    <span className="palace-pick-effect">
                                        {palaceEffect(tile, state.options)}
                                        {`；收入 ${describeBundle(palaceTileIncome(tile, state.options)) || "无"}`}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

function DecisionTabs({ run, open, current, onFocus }: { run: Decision[]; open: Decision[]; current: Decision; onFocus?: (d: Decision) => void }) {
    const tabs = decisionTabs(run, open, current);
    return (
        <div className="decision-tabs" role="tablist" aria-label="待决定，点一个先做">
            <span className="decision-tabs-title">
                {tabs.some((t) => t.locked) ? "这一件开始了，要做完（或者放弃）才能做灰的那几件：" : "这几件事先做哪件都行，点一个："}
            </span>
            {tabs.map((t) => (
                <button
                    key={t.key} type="button" role="tab" aria-selected={t.active} className={t.active ? "decision-tab on" : "decision-tab"}
                    disabled={t.locked} title={t.lockedHint} onClick={() => onFocus?.(t.first)}
                >
                    {t.label}
                </button>
            ))}
        </div>
    );
}

/** 贴板宫殿特殊行动：从碗 I 与碗 II 分别用加减器选移至碗 III 的数量（合计至多 5 个） */
function PowerMovePicker({ max1, max2, onDone }: { max1: number; max2: number; onDone: (from1: number, from2: number) => void }) {
    const maxTotal = Math.min(5, max1 + max2);
    const [from1, setFrom1] = useState(0);
    const [from2, setFrom2] = useState(0);
    const total = from1 + from2;
    const cap1 = Math.min(max1, from1 + maxTotal - total);
    const cap2 = Math.min(max2, from2 + maxTotal - total);
    return (
        <span className="prompt-buttons">
            <p className="bookstepper">
                <span className="stepper" title={`从碗 I 移至碗 III（当前碗 I 有 ${max1} 个）`}>
                    <PowerIcon size={16} />
                    <span>碗 I</span>
                    <button type="button" disabled={from1 === 0} onClick={() => setFrom1(from1 - 1)} aria-label="少移一个碗 I 能量">−</button>
                    <span className="num">{from1}</span>
                    <button type="button" disabled={from1 >= cap1} onClick={() => setFrom1(from1 + 1)} aria-label="多移一个碗 I 能量">+</button>
                </span>
                <span className="stepper" title={`从碗 II 移至碗 III（当前碗 II 有 ${max2} 个）`}>
                    <PowerIcon size={16} />
                    <span>碗 II</span>
                    <button type="button" disabled={from2 === 0} onClick={() => setFrom2(from2 - 1)} aria-label="少移一个碗 II 能量">−</button>
                    <span className="num">{from2}</span>
                    <button type="button" disabled={from2 >= cap2} onClick={() => setFrom2(from2 + 1)} aria-label="多移一个碗 II 能量">+</button>
                </span>
            </p>
            <button type="button" className="btn btn-primary" disabled={maxTotal > 0 && total === 0} onClick={() => onDone(from1, from2)}>
                {maxTotal === 0 ? "确定（无可移动指示物）" : `确定（${total} / 最多 ${maxTotal}）`}
            </button>
        </span>
    );
}

/** 选书的颜色：每种颜色加减，加起来等于 count 本才能确定 */
function BookColorPicker({ count, onDone }: { count: number; onDone: (books: Partial<Record<Discipline, number>>) => void }) {
    const [books, setBooks] = useState<Record<Discipline, number>>({ banking: 0, law: 0, engineering: 0, medicine: 0 });
    const total = DISCIPLINES.reduce((sum, x) => sum + books[x], 0);
    return (
        <span className="prompt-buttons">
            <BookStepper books={books} max={(x) => books[x] + count - total} onChange={(x, by) => setBooks({ ...books, [x]: books[x] + by })} />
            {/* 只把选了的颜色发出去，日志里就不会出现"0 本银行书" */}
            <button type="button" className="btn btn-primary" disabled={total !== count}
                onClick={() => onDone(Object.fromEntries(DISCIPLINES.filter((x) => books[x] > 0).map((x) => [x, books[x]])))}>
                确定（{total} / {count}）
            </button>
        </span>
    );
}

/**
 * 船扩：09 号牌付书时自己挑颜色。每种颜色最多能减到手上有的那几本，
 * 加起来正好 count 本才能确定（比 BookColorPicker 多了"手上有的"这个上限）
 */
function BookPayPicker({ count, state, seat, onDone }: {
    count: number; state: GameState; seat: Seat; onDone: (books: Partial<Record<Discipline, number>>) => void;
}) {
    const have = state.players[seat].books;
    const [books, setBooks] = useState<Record<Discipline, number>>({ banking: 0, law: 0, engineering: 0, medicine: 0 });
    const total = DISCIPLINES.reduce((sum, x) => sum + books[x], 0);
    return (
        <span className="prompt-buttons">
            <BookStepper
                books={books}
                max={(x) => Math.min(have[x] ?? 0, books[x] + count - total)}
                onChange={(x, by) => setBooks({ ...books, [x]: books[x] + by })}
            />
            <button type="button" className="btn btn-primary" disabled={total !== count}
                onClick={() => onDone(Object.fromEntries(DISCIPLINES.filter((x) => books[x] > 0).map((x) => [x, books[x]])))}>
                付这本书（{total} / {count}）
            </button>
        </span>
    );
}

/**
 * 行动面板里弹出的小面板（付书、研发创新）：position: fixed，钉在行动面板正上方、左边对齐；
 * 上面放不下（手机上行动面板吸在屏幕顶上）就放在面板正下方。
 * 行动面板是可以滚动的（overflow: auto），用 absolute 的话小面板超出面板的部分会被切掉；
 * fixed 不受滚动框限制。小面板是子组件自己开关的，所以用 MutationObserver 看面板里的元素有没有变
 */
function usePinnedPopovers() {
    const ref = useRef<HTMLElement>(null);
    useLayoutEffect(() => {
        const root = ref.current;
        if (!root) return;
        const place = () => {
            const box = root.getBoundingClientRect();
            for (const el of root.querySelectorAll<HTMLElement>(".bookform")) {
                // 抽屉有 backdrop-filter，fixed 是相对抽屉定位的，不是相对整个窗口。
                // 放一个 left: 0; bottom: 0 的小探针，量出抽屉的左下角在窗口的哪里，再换算
                const probe = document.createElement("i");
                probe.style.cssText = "position: fixed; left: 0; bottom: 0; width: 0; height: 0;";
                root.parentElement!.appendChild(probe);   // 放在行动面板外面（还在抽屉里），不会触发下面的 MutationObserver
                const origin = probe.getBoundingClientRect();
                probe.remove();
                const left = Math.max(8, Math.min(box.left, window.innerWidth - el.offsetWidth - 8));
                el.style.left = `${left - origin.left}px`;
                if (box.top - 8 - el.offsetHeight >= 8) {
                    el.style.top = "auto";
                    el.style.bottom = `${origin.bottom - (box.top - 8)}px`;
                } else {
                    // 上面放不下（手机上行动面板吸在屏幕顶上）：放到面板下面
                    el.style.bottom = "auto";
                    el.style.top = `${box.bottom + 8 - (origin.bottom - window.innerHeight)}px`;
                }
            }
        };
        place();
        const observer = new MutationObserver(place);
        observer.observe(root, { childList: true, subtree: true });
        window.addEventListener("resize", place);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", place);
        };
    }, []);
    return ref;
}
