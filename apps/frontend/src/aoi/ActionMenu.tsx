import { useEffect, useRef, useState, type ReactNode } from "react";
import {
    BOOK_ACTION_COST, DISCIPLINES, LAST_ROUND, PLANNING_DISPLAYS, SCHOLAR_SPACE_LEVELS, innovationBookDiscountOf, innovationCost, innovationSpace,
    powerActionCost, shipReach, terrainDistance, validateMove,
    type BookActionId, type Discipline, type GameState, type HexId, type InnovationId, type Move, type Seat,
} from "@aoi/engine/aoi";
import { BookActionForm, BookStepper } from "./ActionRow.tsx";
import {
    FREE_KINDS, MENU_LABEL, NO_MENU, innovationTiles, menuKind, menuKinds, menuTargets, movesOf, onlyByFlight, onlyByTunnel,
    type MenuKind, type MenuState,
} from "./actionMenu.ts";
import { actionSpaceName, describeBundle, innovationBooksText, innovationCostText, innovationTitle } from "./describe.ts";
import {
    DISCIPLINE_NAME, POWER_ACTION_LABEL, STRUCTURE_NAME, TERRAIN_NAME, bookActionLabel, innovationLabel,
    reasonText,
} from "./labels.ts";
import { bookOccupied, factionActionChoices, hexChoices, myShips, palaceActionChoices, passChoices, powerPayText, powerPlans, sacrificeText, shipMoveChoices, specialActionChoices, type Choice } from "./options.ts";

interface Props {
    state: GameState;
    me: Seat;
    name: (seat: Seat) => string;
    hexName: (id: HexId) => string;
    send: (move: Move) => void;
    /** 连着发几条（先牺牲能量、再做能量行动） */
    sendSeq: (moves: Move[]) => void;
    /** 引擎给的、me 现在能做的所有指令（getLegalMoves） */
    legal: Move[];
    menu: MenuState;
    onMenu: (menu: MenuState) => void;
    passing: boolean;
    onPassing: (on: boolean) => void;
}

/**
 * 轮到自己、没有人在等决定时的提示条：
 *  1. 先列出能做的几种行动（不带坐标）；
 *  2. 点了一种，列出这种行动的具体选项（哪一格、哪门学科、哪一个），要选格子的在地图上同时描亮框；
 *  3. 选了一格，列出在这一格的几种做法（改几铲、建不建工坊、升成什么……）。
 * 不需要再选的（推进航行轨、能量行动的某一个……）点了直接做。地图格子、行动格、学者格也照样可以直接点
 */
export function MyTurn({ state, me, name, hexName, send, sendSeq, legal, menu, onMenu, passing, onPassing }: Props) {
    const who = <strong>{name(me)}</strong>;
    const back = (to: MenuState) => <button type="button" className="btn btn-quiet btn-small" onClick={() => onMenu(to)}>← 返回</button>;

    if (passing) {
        const choices = passChoices(state, me).filter((c) => c.error === null);
        return (
            <>
                <p className="prompt-text">{who}：pass，选一块回合奖励板块带走（上面的金币一起拿）<span className="prompt-hint">亮起来的回合奖励板块也能点</span></p>
                <span className="prompt-buttons">
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => onPassing(false)}>← 返回</button>
                    {choices.map((c) => <ChoiceButton key={c.label} choice={c} send={send} small />)}
                </span>
            </>
        );
    }

    // 第 3 步：书本行动选好了是哪一个，接着选付哪几本书
    if (menu.kind === "book" && menu.book !== null) {
        return (
            <>
                <p className="prompt-text">{who}：书本行动 · {bookActionLabel(menu.book, state.options)}</p>
                <span className="prompt-buttons">
                    {back({ ...NO_MENU, kind: bookOccupied(state, me, menu.book) ? "occupied" : "book" })}
                    <span className="menu-pop">
                        <BookActionForm key={menu.book} state={state} seat={me} id={menu.book} hexName={hexName} send={send}
                            onCancel={() => onMenu({ ...NO_MENU, kind: bookOccupied(state, me, menu.book!) ? "occupied" : "book" })} />
                    </span>
                </span>
            </>
        );
    }

    // 第 3 步：创新板块选好了是哪一块，接着选付哪几本书
    if (menu.kind === "innovation" && menu.innovation !== null) {
        return (
            <>
                <p className="prompt-text">{who}：研发创新 · {innovationLabel(menu.innovation, state.options).name}</p>
                <span className="prompt-buttons">
                    {back({ ...NO_MENU, kind: "innovation" })}
                    <span className="menu-pop">
                        <InnovationForm
                            key={menu.innovation} state={state} me={me} tile={menu.innovation} legal={legal} send={send}
                            onCancel={() => onMenu({ ...NO_MENU, kind: "innovation" })}
                        />
                    </span>
                </span>
            </>
        );
    }

    // 第 3 步：选好了一格，列出在这一格的做法
    if (menu.kind !== null && menu.hex !== null) {
        const kind = menu.kind;
        const all = hexChoices(state, me, menu.hex, hexName).filter((c) => menuKind(c.move) === kind);
        // 只能飞过去、挖隧道过去的格子：直接去够不着的那几个选项不列
        const reachable = all.filter((c) => c.error !== "not-in-reach");
        const choices = reachable.length > 0 ? reachable : all;
        return (
            <>
                <p className="prompt-text">{who}：{MENU_LABEL[kind]} · {hexName(menu.hex)}<span className="prompt-hint">选一种做法</span></p>
                <span className="prompt-buttons">
                    {back({ ...NO_MENU, kind })}
                    {choices.map((c) => <ChoiceButton key={c.label} choice={c} send={send} showCost />)}
                </span>
            </>
        );
    }

    // 第 3 步（船只移动）：选好了哪一艘船，列出它能挪到哪几格
    if (menu.kind === "ship" && menu.ship !== null) {
        const choices = shipMoveChoices(state, me, menu.ship, hexName);
        const reach = shipReach(state, me, menu.ship);
        return (
            <>
                <p className="prompt-text">
                    {who}：船只移动 · 第 {menu.ship + 1} 艘船（现在在 {hexName(state.players[me].shipPos?.[menu.ship] ?? "")}）
                    <span className="prompt-hint">
                        {reach.finished
                            ? "这艘船这次走完了，选别的船"
                            : `还能免费走 ${reach.free} 格${reach.power > 0 ? "；可额外付 1 点能量多走 1 格（浅白格子，每艘船至多一次）" : reach.paid ? "（这艘船已额外付过 1 点能量，不能再付）" : "（没有能量可付，只能免费走）"}：点地图上发光的格子，或者点下面`}
                    </span>
                </p>
                <span className="prompt-buttons">
                    {back({ ...NO_MENU, kind: "ship" })}
                    {choices.length === 0 && <button type="button" className="btn btn-small" disabled>这艘船现在没有能去的地方</button>}
                    {choices.map((c) => <ChoiceButton key={c.label} choice={c} send={send} showCost />)}
                </span>
            </>
        );
    }

    // 第 2 步：选好了一种行动，列出具体选项
    if (menu.kind !== null) {
        return (
            <>
                <p className="prompt-text">{who}：{MENU_LABEL[menu.kind]}<span className="prompt-hint">{KIND_HINT[menu.kind]}</span></p>
                <span className="prompt-buttons">
                    {menu.kind !== "occupied" && back(NO_MENU)}
                    <KindOptions state={state} me={me} hexName={hexName} send={send} sendSeq={sendSeq} legal={legal} kind={menu.kind} onMenu={onMenu} />
                    {menu.kind === "occupied" && <button type="button" className="btn btn-quiet btn-small" onClick={() => onMenu(NO_MENU)}>放弃</button>}
                </span>
            </>
        );
    }

    // 第 1 步：能做的几种行动
    const mainDone = state.turn!.mainActionDone;
    const kinds = menuKinds(legal);
    // 能量行动：碗 III 不够、先牺牲几次能量就够的，也算能做
    if (!kinds.includes("power") && !mainDone && powerPlans(state, me).length > 0) kinds.push("power");
    const end = legal.find((m) => m.t === "endTurn");
    return (
        <>
            <p className="prompt-text">
                {who}：{mainDone ? "主行动做完了。还可以做自由行动，然后结束回合" : "做一个主行动"}
                {!mainDone && <span className="prompt-hint">选一种行动，或者直接点地图格子、行动格、学者格</span>}
            </p>
            <span className="prompt-buttons action-bar">
                {ACTION_GROUPS.map((g) => {
                    const ks = g.kinds.filter((k) => kinds.includes(k));
                    if (ks.length === 0) return null;
                    return (
                        <span key={g.label} className={`action-group action-group-${g.id}`}>
                            <span className="action-group-label">{g.label}</span>
                            <span className="action-group-btns">
                                {ks.map((k) => <KindButton key={k} state={state} me={me} send={send} legal={legal} kind={k} onMenu={onMenu} onPassing={onPassing} />)}
                            </span>
                        </span>
                    );
                })}
                {mainDone && (
                    <button type="button" className="btn btn-primary action-end" disabled={end === undefined} onClick={() => end && send(end)}>结束回合</button>
                )}
            </span>
        </>
    );
}

/**
 * 最后一轮（第 6 轮）点 pass 时的确认框：pass 完这局就不会再轮到你了，收不回来。
 * 第 1~5 轮的 pass 不问（那边点了还要再选一块回合奖励板块，本来就是两步）
 */
function PassConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    // 用浏览器自带的 <dialog>：showModal() 打开时背景盖一层、焦点留在框里、按 Esc 关上（当成「取消」）
    useEffect(() => {
        const d = dialog.current;
        if (d && !d.open) d.showModal();
    }, []);

    return (
        <dialog
            ref={dialog} className="pass-confirm" aria-labelledby="pass-confirm-title"
            onCancel={(e) => { e.preventDefault(); onCancel(); }}
            onClick={(e) => { if (e.target === dialog.current) onCancel(); }}   // 点框外面那层也当成取消
        >
            <h2 id="pass-confirm-title">这是最后一轮，确定 pass 吗？</h2>
            <div className="pass-confirm-actions">
                <button type="button" className="btn" onClick={onCancel}>取消</button>
                <button type="button" className="btn btn-primary" onClick={onConfirm}>pass</button>
            </div>
        </dialog>
    );
}

/** 第 1 步的按钮分组：顶栏第二行从左到右 */
const ACTION_GROUPS: { id: string; label: string; kinds: MenuKind[] }[] = [
    { id: "map", label: "地图", kinds: ["build", "upgrade", "annex", "ship", "toolBridge"] },
    { id: "board", label: "版图", kinds: ["scholar", "innovation", "power", "book", "special"] },
    { id: "faction", label: "派系", kinds: ["faction"] },
    { id: "palace", label: "宫殿", kinds: ["palace"] },
    { id: "track", label: "轨道", kinds: ["sailing", "terraforming"] },
    { id: "free", label: "自由行动", kinds: ["riverCity", "unlock"] },
    { id: "pass", label: "", kinds: ["pass"] },
];

/** 第 2 步提示条上的说明 */
const KIND_HINT: Record<MenuKind, string> = {
    build: "选一格（地图上描了亮框），数字是改成家园地形要几铲",
    upgrade: "选一座建筑（地图上描了亮框）",
    annex: "选一座建筑（地图上描了亮框）",
    scholar: "选一门学科",
    sailing: "",
    terraforming: "",
    power: "选一个能量行动",
    book: "选一个书本行动，再选付哪几本书",
    innovation: "选一块创新板块（展示区上亮起来的也能点），再选付哪几本书",
    special: "选一个特殊行动；要选建筑的（宫殿板块），直接点地图上亮框的建筑",
    ship: "选一艘船，再选挪到哪一格（落上去就结束这艘船的移动）",
    toolBridge: "选桥的一头（地图上描了亮框），再选另一头；桥可以跨过陆地格",
    faction: "选一个派系行动；对着格子的，也可以点地图上亮框的格子",
    palace: "选一个宫殿专属行动；对着格子的，也可以点地图上亮框的建筑",
    pass: "",
    riverCity: "选隔着哪一格河：点地图上亮框的河流格，或者点下面的按钮",
    unlock: "花 1 个解锁拿掉哪个行动格上的叉（每回合 1 个，主行动之前）；桌面上盖着叉、亮起来的格也能直接点",
    occupied: "做一个这轮已经有人做过的行动（每轮一次），或者放弃",
};

/**
 * 第 1 步的一个按钮。不用再选什么的直接做：推进航行轨、推进改造轨、最后一轮的 pass。
 */
function KindButton({ state, me, send, legal, kind, onMenu, onPassing }: {
    state: GameState; me: Seat; send: (move: Move) => void; legal: Move[]; kind: MenuKind;
    onMenu: (menu: MenuState) => void; onPassing: (on: boolean) => void;
}) {
    const [confirmPass, setConfirmPass] = useState(false);   // 最后一轮点 pass 先问一句（PassConfirm）
    const display = PLANNING_DISPLAYS[state.players[me].planning];
    const free = FREE_KINDS.includes(kind);
    if (kind === "sailing" || kind === "terraforming") {
        const cost = kind === "sailing" ? display.sailingCost : display.terraformingCost;
        return <MoveButton state={state} me={me} send={send} move={{ t: "advanceTrack", track: kind }} label={MENU_LABEL[kind]} hint={`付 ${describeBundle(cost)}`} />;
    }
    if (kind === "ship") {
        // 船扩：船只移动是一个橙色八边形特殊行动。点一下先发 shipMoveStart（占掉这个回合的主行动、
        // 船厂面板下方盖叉），然后再在菜单里一艘一艘地挪
        const start = legal.find((m) => m.t === "shipMoveStart");
        return (
            <button
                type="button" className="btn"
                title={start !== undefined ? "点一下就用掉这个回合的主行动（船厂面板下方会盖叉），然后一艘一艘地挪自己的帆船" : "接着挪自己的帆船"}
                onClick={() => { if (start !== undefined) send(start); onMenu({ ...NO_MENU, kind }); }}
            >
                {MENU_LABEL[kind]}
            </button>
        );
    }
    if (kind === "pass") {
        if (state.round === LAST_ROUND) {
            const pass = movesOf(legal, "pass")[0];
            return (
                <>
                    <button type="button" className="btn" title="最后一轮，不拿板块。pass 时碗 II 里的能量自动全部牺牲（每 2 个：1 个移出游戏、1 个进碗 III），碗 III 的能量终局算资源" onClick={() => setConfirmPass(true)}>pass</button>
                    {confirmPass && (
                        <PassConfirm onCancel={() => setConfirmPass(false)} onConfirm={() => { setConfirmPass(false); send(pass); }} />
                    )}
                </>
            );
        }
        return <button type="button" className="btn" title="这一轮不再行动：选一块回合奖励板块带走" onClick={() => onPassing(true)}>pass…</button>;
    }
    return (
        <button type="button" className="btn" onClick={() => onMenu({ ...NO_MENU, kind })}>
            {MENU_LABEL[kind]}
        </button>
    );
}

/** 第 2 步：这种行动的具体选项 */
function KindOptions({ state, me, hexName, send, sendSeq, legal, kind, onMenu }: {
    state: GameState; me: Seat; hexName: (id: HexId) => string; send: (move: Move) => void; sendSeq: (moves: Move[]) => void; legal: Move[];
    kind: MenuKind; onMenu: (menu: MenuState) => void;
}) {
    const p = state.players[me];
    const pickHex = (hex: HexId) => onMenu({ ...NO_MENU, kind, hex });
    const structureAt = (hex: HexId) => {
        const s = state.hexes[hex]?.structure;
        return s ? STRUCTURE_NAME[s.type] : "";
    };
    switch (kind) {
        case "build":
            return (
                <>
                    {menuTargets(state, me, legal, kind).map((hex) => {
                        const terrain = state.hexes[hex].terrain;
                        const need = terrainDistance(terrain, p.homeTerrain);
                        return (
                            <button key={hex} type="button" className="btn btn-small" onClick={() => pickHex(hex)}>
                                {hexName(hex)}<small>{TERRAIN_NAME[terrain]} · {need === 0 ? "可建" : `${need} 铲`}{onlyByFlight(legal, hex) ? " · 飞" : onlyByTunnel(legal, hex) ? " · 隧道" : ""}</small>
                            </button>
                        );
                    })}
                </>
            );
        case "upgrade":
        case "annex":
        case "toolBridge":
            return (
                <>
                    {menuTargets(state, me, legal, kind).map((hex) => (
                        <button key={hex} type="button" className="btn btn-small" onClick={() => pickHex(hex)}>
                            {hexName(hex)}<small>{structureAt(hex)}</small>
                        </button>
                    ))}
                </>
            );
        case "ship": {
            // 先选哪一艘船（地图上自己的帆船也能直接点）；正在挪的时候还有一条"结束船只移动"
            const ships = myShips(state, me);
            const active = state.turn?.shipMoveActive === true;
            return (
                <>
                    {ships.map((s) => {
                        const reach = shipReach(state, me, s.ship);
                        const tips = reach.finished
                            ? "这艘船这次已经走完了（额度与额外能量步数已用完，或者已经停在别人的建筑上）"
                            : "选这艘船，再选挪到哪一格（地图上浅黄的格子免费、浅白的可额外付 1 点能量多走 1 格，每艘船至多一次）";
                        return (
                            <button
                                key={s.ship} type="button" className="btn btn-small"
                                disabled={reach.finished}
                                title={tips}
                                onClick={() => onMenu({ ...NO_MENU, kind: "ship", ship: s.ship })}
                            >
                                第 {s.ship + 1} 艘船<small>
                                    {hexName(s.hex)}
                                    {reach.finished ? " · 走完了" : ` · 免费 ${reach.free} 格${reach.power > 0 ? `，能量 ${reach.power} 点` : ""}`}
                                </small>
                            </button>
                        );
                    })}
                    {ships.length === 0 && <button type="button" className="btn btn-small" disabled>地图上没有自己的帆船</button>}
                    {active && (
                        <button type="button" className="btn btn-small" title="停在别人建筑上的船换成本人的贸易标记，这个主行动就做完了" onClick={() => send({ t: "shipMoveEnd" })}>
                            结束船只移动<small>放下贸易标记</small>
                        </button>
                    )}
                </>
            );
        }
        case "faction":
            // 民间派系的专属行动：模块列出来的每种选法一个按钮。主行动做完以后，主行动的那几个会变灰。
            // 按钮上的字是能力自己写的，长短不一：一行放不下就换行（btn-wrap），不截掉
            return (
                <>
                    {factionActionChoices(state, me).map((c) => (
                        <button key={JSON.stringify(c.move)} type="button" className="btn btn-small btn-wrap" disabled={c.error !== null} title={c.error === null ? undefined : reasonText(c.error)} onClick={() => send(c.move)}>
                            {c.hex === undefined ? c.label : `${c.label}（${hexName(c.hex)}）`}<small>{c.main ? "主行动" : "自由行动"}</small>
                        </button>
                    ))}
                </>
            );
        case "palace":
            return (
                <>
                    {palaceActionChoices(state, me).map((c) => (
                        <button key={JSON.stringify(c.move)} type="button" className="btn btn-small btn-wrap" disabled={c.error !== null} title={c.error === null ? undefined : reasonText(c.error)} onClick={() => send(c.move)}>
                            {c.hex === undefined ? c.label : `${c.label}（${hexName(c.hex)}）`}<small>{c.main ? "主行动" : "自由行动"}</small>
                        </button>
                    ))}
                </>
            );
        case "special": {
            // 不用选建筑的直接做；宫殿板块 3、4 要选一座建筑
            const direct = specialActionChoices(state, me).filter((c) => c.error === null);
            return (
                <>
                    {direct.map((c) => <ChoiceButton key={c.label} choice={c} send={send} small />)}
                    {menuTargets(state, me, legal, kind).map((hex) => (
                        <button key={hex} type="button" className="btn btn-small" onClick={() => pickHex(hex)}>
                            宫殿特殊行动：{hexName(hex)}<small>{structureAt(hex)}</small>
                        </button>
                    ))}
                </>
            );
        }
        case "scholar":
            return (
                <>
                    {DISCIPLINES.map((d) => {
                        const moves = movesOf(legal, kind).filter((m) => m.t === "sendScholar" && m.discipline === d);
                        // 学者格从第 1 格开始放：第 1 格 +3 级，后面的 +2 级。只给能放的第一格，再加上"退回"
                        const space = moves.map((m) => (m.t === "sendScholar" ? m.space : "return")).filter((s): s is number => s !== "return").sort((a, b) => a - b)[0];
                        const back = moves.some((m) => m.t === "sendScholar" && m.space === "return");
                        return (
                            <span key={d} className="menu-group">
                                {space !== undefined && (
                                    <button type="button" className="btn btn-small" onClick={() => send({ t: "sendScholar", discipline: d, space })}>
                                        {DISCIPLINE_NAME[d]} +{SCHOLAR_SPACE_LEVELS[space]} 级<small>学者格第 {space + 1} 格</small>
                                    </button>
                                )}
                                {back && (
                                    <button type="button" className="btn btn-small" onClick={() => send({ t: "sendScholar", discipline: d, space: "return" })}>
                                        {DISCIPLINE_NAME[d]} +1 级<small>学者退回供应区</small>
                                    </button>
                                )}
                            </span>
                        );
                    })}
                </>
            );
        case "power":
            return (
                <>
                    {/* 碗 III 不够、但先牺牲几次能量就够的也列出来，点了先自动牺牲再做 */}
                    {/* 能改用金币付的派系（通灵者 pyc）：每个行动多一个"付 N 金币"的按钮 */}
                    {powerPlans(state, me).map(({ move: m, plan, times }) => (
                        <button key={`${m.id}${m.occupied ? "-occupied" : ""}${m.pay ? `-${m.pay}` : ""}`} type="button" className="btn btn-small" onClick={() => sendSeq(plan)}
                            title={[m.occupied ? "派系特殊行动（每轮一次）：这一格这轮已经有人做过，照样能做" : "", m.pay === "coins" ? "派系能力：改用金币付，能量碗不动" : "", times > 0 ? `碗 III 不够：点了${sacrificeText(times)}，再做这个行动` : ""].filter(Boolean).join("；") || undefined}>
                            {POWER_ACTION_LABEL[m.id]}{m.occupied ? "（已有人做过）" : ""}
                            <small>{powerPayText(powerActionCost(state, me, m.id).power, m.pay, times)}</small>
                        </button>
                    ))}
                </>
            );
        case "occupied": {
            // 派系特殊行动：这轮已经有人做过的能量行动（包括先牺牲几次能量才够的）、书本行动（机械人 DIY，再选付哪几本书）
            const books = [...new Set(legal.flatMap((m) => (m.t === "bookAction" && m.occupied === true ? [m.id] : [])))];
            return (
                <>
                    {powerPlans(state, me).filter((x) => x.move.occupied === true).map(({ move: m, plan, times }) => (
                        <button key={`power-${m.id}${m.pay ? `-${m.pay}` : ""}`} type="button" className="btn btn-small" onClick={() => sendSeq(plan)}
                            title={times > 0 ? `碗 III 不够：点了${sacrificeText(times)}，再做这个行动` : undefined}>
                            能量行动：{POWER_ACTION_LABEL[m.id]}
                            <small>{powerPayText(powerActionCost(state, me, m.id).power, m.pay, times)}</small>
                        </button>
                    ))}
                    {books.map((id) => (
                        <button key={`book-${id}`} type="button" className="btn btn-small" onClick={() => onMenu({ ...NO_MENU, kind: "book", book: id })}>
                            书本行动：{bookActionLabel(id, state.options)}<small>付 {BOOK_ACTION_COST[id]} 本书</small>
                        </button>
                    ))}
                </>
            );
        }
        case "book": {
            const ids = [...new Set(movesOf(legal, kind).map((m) => (m.t === "bookAction" ? m.id : null)))].filter((id): id is BookActionId => id !== null);
            return (
                <>
                    {ids.map((id) => (
                        <button key={id} type="button" className="btn btn-small" onClick={() => onMenu({ ...NO_MENU, kind, book: id })}
                            title={state.board.bookActionsUsed.includes(id) ? "派系特殊行动（每轮一次）：这一格这轮已经有人做过，照样能做" : undefined}>
                            {bookActionLabel(id, state.options)}{state.board.bookActionsUsed.includes(id) ? "（已有人做过）" : ""}<small>付 {BOOK_ACTION_COST[id]} 本书</small>
                        </button>
                    ))}
                </>
            );
        }
        case "innovation":
            return (
                <>
                    {innovationTiles(legal).map((tile) => {
                        const space = innovationSpace(state, tile)!;
                        return (
                            <button key={tile} type="button" className="btn btn-small" title={innovationTitle(tile, state.options)} onClick={() => onMenu({ ...NO_MENU, kind, innovation: tile })}>
                                {innovationLabel(tile, state.options).name}<small>{innovationBooksText(innovationCost(p, space, state.hexes).books)}</small>
                            </button>
                        );
                    })}
                </>
            );
        case "riverCity":
            return (
                <>
                    {movesOf(legal, kind).map((m) => m.t === "riverCity" && (
                        <button key={m.river} type="button" className="btn btn-small" onClick={() => send(m)}>隔着 {hexName(m.river)}</button>
                    ))}
                </>
            );
        case "unlock":
            return (
                <>
                    {movesOf(legal, kind).map((m) => m.t === "unlock" && (
                        <button key={JSON.stringify(m.space)} type="button" className="btn btn-small" onClick={() => send(m)}>
                            {actionSpaceName(m.space, state.options.diyBalance === true, state.options.diyTiles === true)}
                        </button>
                    ))}
                </>
            );
        default:
            return null;
    }
}

interface InnovationFormProps {
    state: GameState;
    me: Seat;
    tile: InnovationId;
    legal: Move[];
    send: (move: Move) => void;
    onCancel: () => void;
}

/**
 * 研发创新的表单：每种颜色付几本。一开始先填好引擎给的第一种付法，可以改；
 * 指定颜色的书不够、总数不对时"确定"按钮是灰的
 */
function InnovationForm({ state, me, tile, legal, send, onCancel }: InnovationFormProps) {
    const p = state.players[me];
    const first = legal.find((m) => m.t === "developInnovation" && m.tile === tile);
    const start = first?.t === "developInnovation" ? first.books : {};
    const [books, setBooks] = useState<Record<Discipline, number>>(
        Object.fromEntries(DISCIPLINES.map((x) => [x, start[x] ?? 0])) as Record<Discipline, number>);
    const space = innovationSpace(state, tile);
    if (space === undefined) return null;

    const cost = innovationCost(p, space, state.hexes);
    const rawNeed = Object.values(cost.books).reduce((sum, n) => sum + n, 0);
    const discount = Math.min(rawNeed, innovationBookDiscountOf(p, state.options));
    const need = rawNeed - discount;
    const total = DISCIPLINES.reduce((sum, x) => sum + books[x], 0);
    const payment = Object.fromEntries(DISCIPLINES.filter((x) => books[x] > 0).map((x) => [x, books[x]]));
    const move: Move = { t: "developInnovation", tile, books: payment };
    const error = validateMove(state, me, move);
    // 界面发出的付法格式一定对，引擎说 bad-move 只会是指定颜色的书不够
    const why = error === null ? null : error === "bad-move" ? "指定颜色的书不够" : reasonText(error);
    const label = innovationLabel(tile, state.options);

    return (
        <div className="popover bookform innovform" role="dialog" aria-label={`研发「${label.name}」：付哪几本书`}>
            <p className="popover-title">研发「{label.name}」</p>
            <p className="innovform-text">{label.text}</p>
            <p className="innovform-cost">付：{innovationCostText(cost)}{discount > 0 ? `（回合奖励板少付 ${discount} 本书）` : ""}</p>
            <BookStepper books={books} max={(x) => Math.min(p.books[x], books[x] + Math.max(0, need - total))} onChange={(x, by) => setBooks({ ...books, [x]: books[x] + by })} />
            <p className="bookform-row">
                <button type="button" className="btn btn-primary" disabled={error !== null} title={why ?? undefined} onClick={() => send(move)}>
                    确定（{total} / {need}）
                </button>
                <button type="button" className="btn" onClick={onCancel}>取消</button>
                {why !== null && total === need && <span className="muted">{why}</span>}
            </p>
        </div>
    );
}

/** 一个选项按钮。引擎说不行的变灰，鼠标悬停显示原因；showCost 时在按钮上写要付什么 */
function ChoiceButton({ choice, send, small = false, showCost = false }: { choice: Choice; send: (move: Move) => void; small?: boolean; showCost?: boolean }) {
    const cost = describeBundle(choice.cost);
    return (
        <button
            type="button" className={small ? "btn btn-small" : "btn"} disabled={choice.error !== null}
            title={choice.error === null ? undefined : reasonText(choice.error)} onClick={() => send(choice.move)}
        >
            {choice.label}{showCost && <small>{cost === "无" ? "免费" : `付 ${cost}`}</small>}
        </button>
    );
}

interface MoveButtonProps {
    state: GameState;
    me: Seat;
    send: (move: Move) => void;
    move: Move;
    label: string;
    hint?: string;
    primary?: boolean;
}

/** 一个"问过引擎"的按钮：不能做时变灰，鼠标悬停显示原因 */
function MoveButton({ state, me, send, move, label, hint, primary = false }: MoveButtonProps) {
    const error = validateMove(state, me, move);
    return (
        <button type="button" className={primary ? "btn btn-primary" : "btn"} disabled={error !== null} title={error === null ? hint : reasonText(error)} onClick={() => send(move)}>
            {label}{hint && <small>{hint}</small>}
        </button>
    );
}
