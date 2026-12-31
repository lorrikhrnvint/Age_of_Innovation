import "./aoi.css";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { decisionRun, getLegalMoves, rebuildOf, shipReach, shipsOf, validateMove, type GameState, type HexId, type Move, type Seat } from "@aoi/engine/aoi";
import { HEX_KINDS, NO_MENU, innovationTiles, menuTargets, type MenuState } from "./actionMenu.ts";
import { ActionPanel, StatusLine } from "./ActionPanel.tsx";
import { ActionRow } from "./ActionRow.tsx";
import { useMissingAssets } from "./assets.ts";
import { describeMove, type Namer } from "./describe.ts";
import { CompetenciesOut, DisplayBoard } from "./DisplayBoard.tsx";
import { ExtraCompetencyBoard } from "./ExtraCompetencyBoard.tsx";
import { ExtraActions } from "./ExtraActions.tsx";
import { FinalScoreSheet } from "./FinalScoreSheet.tsx";
import { GameLog, type LogEntry } from "./GameLog.tsx";
import { HexPanel } from "./HexPanel.tsx";
import { InnovationBoard } from "./InnovationBoard.tsx";
import { MapBoard } from "./MapBoard.tsx";
import { NeutralPanel, NeutralSlot, SecondFinalPanel } from "./NeutralPanel.tsx";
import { boardLabels, mapGeometry, reachableEmpty } from "./mapView.ts";
import { decisionKey, focusedState, type DecisionFocus } from "./decisions.ts";
import { decisionTargets, hexChoices, myShips, passChoices, powerPlans, shipMoveTargets } from "./options.ts";
import { PlayerBoard } from "./PlayerBoard.tsx";
import { PlayContext, type BookMove, type PlayCtx } from "./specials.tsx";
import { PieceFilters } from "./pieces.tsx";
import { PlayerList, bonusTileNote, nextIncome, nextIncomeShips, roundBonus, type PlayerCardTimeout } from "./PlayerList.tsx";
import { RoundTrack } from "./RoundTrack.tsx";
import { ScienceBoard } from "./ScienceBoard.tsx";
import { SetupPanel, TerrainWheel } from "./SetupPanel.tsx";
import { CustomBonusTilesPanel, CustomSetupPanel } from "./CustomSetupPanel.tsx";
import { ShipPanel } from "./ShipPanel.tsx";
import { BonusTiles, CityAndPalaceTiles } from "./SupplyTiles.tsx";
import { PHASE_NAME } from "./labels.ts";
import { TableThemeButton } from "../app/WinterTheme.tsx";

/** 右边公共版图的几页 */
type PublicTab = "science" | "display" | "supply";
const PUBLIC_TABS: [PublicTab, string][] = [["science", "学科"], ["display", "创新 · 能力"], ["supply", "奖励 · 城市 · 宫殿"]];

/** 左边栏除了"玩家""日志"以外附加的页签（联机房间的聊天、私密笔记） */
export interface ExtraSideTab {
    key: string;
    label: string;
    /** 手机折叠栏上的标题（不写就用 label） */
    mobileLabel?: string;
    /** 当前总条数（比如聊天消息条数）：不在这一页时新增的条数会显示成未读角标 */
    count?: number;
    /** 直接指定的未读条数（比如服务端统计的全局聊天离线未读数）；传了它时优先于 count 差值 */
    unread?: number;
    /** 页签角上亮一个小圆点（比如笔记里有字时） */
    dot?: boolean;
    /** 面板内容占满左边栏高度（聊天输入框贴底、笔记文本框撑满） */
    fill?: boolean;
    content: ReactNode;
}

interface Props {
    state: GameState;
    name: (seat: Seat) => string;
    /**
     * 现在由谁操作。本地试玩时是"该行动的那个人"（大家轮流坐到电脑前）；
     * 只读预览时是"我"的座位
     */
    me: Seat;
    /** 替别的座位操作（联机人机对战：电脑的初始工坊由人来放）。不传就是操作 me */
    actAs?: Seat;
    /** 发指令。不传就是只读预览：能看、能点格子看信息，但没有操作按钮 */
    send?: (move: Move) => void;
    /**
     * 连着发几条（比如先牺牲能量再做能量行动）。联机时要一条成功了再发下一条；
     * 不传就挨个调 send（本地试玩里 send 是同步的，直接连着调就行）
     */
    sendSeq?: (moves: Move[]) => void;
    log?: LogEntry[];
    /** 提示（比如引擎拒绝了一条指令） */
    notice?: string | null;
    onCloseNotice?: () => void;
    /** 顶栏右边一直露在外面的东西（撤销、房间码……） */
    tools?: ReactNode;
    /** 顶栏最右边、一条竖线后面的按钮（随机走、结束试玩、离开房间……），直接平铺 */
    more?: ReactNode;
    /** 玩家卡片上"我"的标签。默认：能操作时是"操作中"（本地试玩，大家轮流坐到电脑前），只读预览是"你" */
    meLabel?: string;
    /** 联机时掉线了的座位，玩家卡片上标"离线" */
    offline?: readonly Seat[];
    /** 联机超时提醒与房主 AI 接替状态（本地试玩、回放不传） */
    timeout?: PlayerCardTimeout;
    /** 「⋯」菜单里要不要"回首页"的链接。联机时离开房间要点"离开房间"，就不要这个链接 */
    lobbyLink?: boolean;
    /** 左下角独立可收起、可调高度的面板页签（联机房间的聊天、仅自己可见的笔记），和左边栏同宽 */
    sideBottomTabs?: readonly ExtraSideTab[];
}

/**
 * 整张桌面，一屏放下、不滚动（深色应用风）：
 *   顶栏：品牌 │ 第几轮 │ 现在轮到谁、做什么 │ 撤销等工具 │ 随机走、离开等按钮
 *   左：玩家卡片、事件日志　中：地图（回合轨、书本行动、能量行动画在地图贴图上）
 *   右：公共版图，三块上下排着滚动，点页签滚到那一块
 *   下：抽屉（可以收起），规划板 │ 当前拥有 │ 供应区 │ 行动面板并排；标题和"收起"竖着放在最右边一窄条
 *   游戏结束时：终局计分表盖在最上面
 * 手机（窄屏、横过来的矮屏）换一种排法：一列往下滚，行动面板吸在顶上（见下面 mobile 那一段）
 * 预览页、本地试玩、联机共用这一个组件：预览页没有 send；本地试玩的 send 交给浏览器里的引擎；联机的 send 发给服务器
 */
export function Table({ state: real, name, me, actAs, send, sendSeq, log, notice, onCloseNotice, tools, more, meLabel, offline, timeout, lobbyLink = true, sideBottomTabs = [] }: Props) {
    // 同一个人的几个待决定并列，可以挑先做哪个：记住操作的人点了哪个（focus）。
    // 把它挪到队列最前面以后的局面叫 state，下面各块（地图高亮、学科板、板块区、行动面板）都照它画；
    // 发出去的回应带着决定的编号，引擎认并列里的任意一个，所以不用另外告诉引擎
    const [focus, setFocus] = useState<DecisionFocus | null>(null);
    const state = useMemo(() => focusedState(real, focus), [real, focus]);
    const queue = useMemo(() => decisionRun(real), [real]);
    const choosing = queue.length > 1;
    useEffect(() => {
        if (!choosing) setFocus(null);   // 没得挑了：下次再有并列的决定，从第一个开始
    }, [choosing]);

    const geo = mapGeometry(state.options.mapId);
    const labels = useMemo(() => boardLabels(geo), [geo]);
    const namer: Namer = { name, hex: (id) => labels[id] ?? id, diy: state.options.diyBalance === true, tiles: state.options.diyTiles === true, ships: state.options.ships === true };
    const missing = useMissingAssets((s) => s.urls);
    // 自制派系的图取不到时会换成占位图：看着这个数，换了整张桌面重画一遍
    useMissingAssets((s) => s.swapped);

    // 正在查看谁的玩家板。默认看操作的人；点右边的玩家卡片切换
    const [viewed, setViewed] = useState<Seat>(me);
    const [selected, setSelected] = useState<HexId | null>(null);
    // pass 的时候先进入"选回合奖励板块"
    const [passing, setPassing] = useState(false);
    // 提示条上的行动列表停在哪一步（选了哪种行动、哪一格）
    const [menu, setMenu] = useState<MenuState>(NO_MENU);
    // 游戏结束时盖在桌面上的计分表。收起以后，点提示条上的"看终局计分"再打开
    const ended = state.phase === "ended" && state.finalScores !== null;
    const [showFinal, setShowFinal] = useState(true);
    // 自主开局设置弹窗（房主可收起查看地图后再重新打开）
    const [showCustomSetup, setShowCustomSetup] = useState(true);
    // 右边公共版图看哪一页；底部抽屉开着还是收起
    const [tab, setTab] = useState<PublicTab>("science");
    const [drawerOpen, setDrawerOpen] = useState(true);
    // 抽屉高度：拖抽屉上边缘调；左边栏宽度：拖它的右边缘调；左下角聊天/笔记高度：拖它的上边缘调
    const [drawerH, onGripDown, resetDrawerH] = useDragSize(DRAWER_SIZE);
    const [sideW, onSideGripDown, resetSideW] = useDragSize(SIDE_SIZE);
    const [sideBottomH, onSideBottomGripDown, resetSideBottomH] = useDragSize(SIDE_BOTTOM_SIZE);
    // 左边栏看玩家还是日志；上次看日志时有几步（撤销、重新开局后日志变短了，也跟着变小）
    const [sideTab, setSideTab] = useState<"players" | "log">("players");
    const logCount = log?.length ?? 0;
    const [seen, setSeen] = useState(logCount);
    useEffect(() => {
        if (sideTab === "log" || logCount < seen) setSeen(logCount);
    }, [sideTab, logCount, seen]);
    const unread = logCount - seen;
    // 左下角面板（聊天 / 笔记）：展开状态记在浏览器里，默认展开；停在别的页签或收起时记未读条数
    const [bottomOpen, setBottomOpen] = useState<boolean>(() => {
        try {
            return localStorage.getItem("aoi-side-bottom-open") !== "0";
        } catch {
            return true;
        }
    });
    const toggleBottomOpen = (next: boolean) => {
        setBottomOpen(next);
        try {
            if (next) localStorage.removeItem("aoi-side-bottom-open");
            else localStorage.setItem("aoi-side-bottom-open", "0");
        } catch { /* 浏览器不让存不影响当场用 */ }
    };
    const [bottomTab, setBottomTab] = useState<string>(() => sideBottomTabs[0]?.key ?? "");
    const [mobileBottomOpen, setMobileBottomOpen] = useState(false);
    const activeBottom = sideBottomTabs.find((t) => t.key === bottomTab) ?? sideBottomTabs[0];
    const bottomCountsKey = sideBottomTabs.map((t) => `${t.key}:${t.count ?? 0}`).join("|");
    const [bottomSeen, setBottomSeen] = useState<Record<string, number>>(() =>
        Object.fromEntries(sideBottomTabs.map((t) => [t.key, t.count ?? 0])),
    );
    const isBottomVisible = (key: string) =>
        (bottomOpen && activeBottom?.key === key) || (mobileBottomOpen && activeBottom?.key === key);
    useEffect(() => {
        setBottomSeen((prev) => {
            let changed = false;
            const next = { ...prev };
            for (const t of sideBottomTabs) {
                const c = t.count ?? 0;
                const s = prev[t.key] ?? c;
                if (!(t.key in prev) || isBottomVisible(t.key) || c < s) {
                    if (next[t.key] !== c) {
                        next[t.key] = c;
                        changed = true;
                    }
                }
            }
            return changed ? next : prev;
        });
    }, [bottomOpen, mobileBottomOpen, activeBottom?.key, bottomCountsKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // 换人操作了（本地试玩时轮到下一个人、人机对战替电脑放工坊），就切到这个人的玩家板
    const operator = actAs ?? me;
    useEffect(() => {
        setViewed(operator);
        setSelected(null);
        setMenu(NO_MENU);
    }, [operator]);
    // 每执行一步（version 变了），关掉格子卡片、pass 选择，行动列表回到第一步，免得上面的选项已经过时。
    // 船只移动是连着几步的（开始 → 一艘一艘挪 → 结束）：正在挪的时候别把行动列表退回去；
    // 引擎那边已经进了船只移动（八边形那块、25 贸易船队、船扩书本行动 1）就直接把选船那一步摆出来
    useEffect(() => {
        setSelected(null);
        setPassing(false);
        const moving = state.phase === "actions" && state.turn?.shipMoveActive === true;
        setMenu((m) => (m.kind === "ship" && moving ? m : moving ? { ...NO_MENU, kind: "ship" } : NO_MENU));
    }, [state.version]);
    // 刚结束（或者撤销回去再走到结束）时自动打开计分表
    useEffect(() => {
        if (ended) setShowFinal(true);
    }, [ended]);

    const actor = send ? operator : null;
    const d = state.pending[0];
    const myDecision = d !== undefined && actor !== null && d.seat === actor ? d : null;
    // 能做主行动：轮到操作的人、还没做主行动、没有人在等决定、不在选 pass 板块
    const canAct = actor !== null && state.turn?.seat === actor && !state.turn.mainActionDone && state.pending.length === 0;

    // 轮到操作的人、没有人在等决定：问引擎现在能做哪些指令，行动列表按这个列
    const myTurn = actor !== null && state.phase === "actions" && state.turn?.seat === actor && state.pending.length === 0;
    const legal = useMemo(() => (myTurn ? getLegalMoves(state, actor!) : []), [myTurn, state, actor]);
    // 连着发几条指令（先牺牲能量、再做能量行动）：联机的 OnlinePlay 会传一个，本地就一条一条发
    const seq = useMemo(() => sendSeq ?? (send ? (moves: Move[]) => moves.forEach(send) : undefined), [sendSeq, send]);
    // 行动列表选了一种要选格子的行动：能选的格子
    const menuHexes = useMemo(
        () => (myTurn && menu.kind !== null && HEX_KINDS.includes(menu.kind) ? menuTargets(state, actor!, legal, menu.kind) : []),
        [myTurn, menu.kind, state, actor, legal],
    );

    // 能研发的创新板块：展示区上亮起来，点一下就在提示条上选付哪几本书
    const innovations = useMemo(() => innovationTiles(legal), [legal]);

    const reach = useMemo(() => reachableEmpty(geo, state, viewed), [geo, state, viewed]);
    // 书本行动"免费升行会"选好书以后：能升级的工坊（引擎认可的）
    const [bookPick, setBookPick] = useState<BookMove | null>(null);
    useEffect(() => setBookPick(null), [state.version, operator]);
    const bookHexes = useMemo(
        () => (bookPick !== null && actor !== null
            ? Object.keys(state.hexes).filter((hex) => validateMove(state, actor, { ...bookPick, hex }) === null)
            : []),
        [bookPick, actor, state],
    );

    // 地图上描亮框的格子：选好书要升级的工坊、行动列表要选的格子，或者待决策能点的格子
    const targets = useMemo(() => {
        if (bookPick !== null) return new Set(bookHexes);
        if (menuHexes.length > 0) return new Set(menuHexes);
        return actor !== null ? decisionTargets(state, geo, actor) : new Set<HexId>();
    }, [bookPick, bookHexes, menuHexes, actor, state, geo]);
    // 放初始工坊、用免费铲子时，地图上只画能点的格子，不画可达范围，免得太乱
    const showReach = targets.size === 0 && state.phase !== "setup";
    // 船扩：船只移动。选中那艘船能去的地方在地图上发光——浅黄＝免费走得到，浅白＝付 1 点能量多走 1 格
    const shipPick = useMemo(() => {
        if (!myTurn || actor === null || menu.kind !== "ship" || menu.ship === null) return null;
        const t = shipMoveTargets(state, actor, menu.ship);
        return { ship: menu.ship, free: t.free, power: t.power };
    }, [myTurn, actor, menu.kind, menu.ship, state]);
    // 船只移动时（还没开始也行），地图上自己的帆船可以直接点着选：点了就先开始这次行动，再选这艘
    const shipHits = useMemo(() => {
        if (!myTurn || actor === null) return undefined;
        if (!legal.some((m) => m.t === "shipMoveEnd" || m.t === "shipMoveStart")) return undefined;
        const ships = myShips(state, actor).filter((s) => !shipReach(state, actor, s.ship).finished).map((s) => s.ship);
        return ships.length > 0 ? { seat: actor, ships } : undefined;
    }, [myTurn, actor, legal, state]);
    const viewedPlayer = state.players[viewed];
    // 船扩的“挑船厂技能板块”与“自主开局设置 / 自主设置剩余回合奖励板”也在开局阶段，同样把底栏换成开局面板
    const choosingSetup = d !== undefined && (d.kind === "customSetup" || d.kind === "customBonusTiles" || d.kind === "pickSet" || d.kind === "draftPick" || d.kind === "shipSkill");
    const myCustomSetup = myDecision?.kind === "customSetup" ? myDecision : null;
    const myCustomBonusTiles = myDecision?.kind === "customBonusTiles" ? myDecision : null;
    const customModalId = myCustomSetup?.id ?? myCustomBonusTiles?.id ?? null;
    useEffect(() => {
        if (customModalId !== null) setShowCustomSetup(true);
    }, [customModalId]);
    // 现在等操作的人做事（抽屉收起时，把手上提醒一下）
    const isMyMove = actor !== null && (d !== undefined ? d.seat === actor : state.turn?.seat === actor);

    // 公共版图哪一页上有要操作的人点的东西
    const tabWants: Record<PublicTab, boolean> = {
        science: myDecision?.kind === "scienceLevels" || myDecision?.kind === "scienceKey",
        display: myDecision?.kind === "competency",
        supply: (passing && canAct) || myDecision?.kind === "cityTile" || myDecision?.kind === "palaceTile",
    };
    // 手机（窄屏、横过来的矮屏）：所有东西排成一列往下滚，行动面板吸在顶上（参考 BGA 的手机版）
    const mobile = useMobile();
    const mobileBar = useRef<HTMLDivElement>(null);
    // 手机上整页滚动：刚进桌面时回到最上面（从开始页点进来时，页面可能还停在开始页滚到的位置）
    useEffect(() => {
        if (mobile) window.scrollTo(0, 0);
    }, []);
    // 右栏三块（学科、创新 · 能力、奖励 · 城市 · 宫殿）上下排在一起滚动：点页签滚到那一块，滚动时页签跟着亮
    const pubBody = useRef<HTMLDivElement>(null);
    const pubSecs = useRef<Partial<Record<PublicTab, HTMLElement | null>>>({});
    const spyLock = useRef(0);
    const scrollToTab = (k: PublicTab) => {
        const body = pubBody.current, sec = pubSecs.current[k];
        setTab(k);
        // 手机：三块排在页面里，整页滚到那一块（让开顶上吸住的行动面板）
        if (mobile) {
            if (!sec) return;
            const bar = mobileBar.current?.getBoundingClientRect().height ?? 0;
            const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            window.scrollTo({ top: sec.getBoundingClientRect().top + window.scrollY - bar - 8, behavior: smooth ? "smooth" : "auto" });
            return;
        }
        if (!body || !sec) return;
        // 滚动动画期间不让"滚到哪亮哪"改页签，免得经过中间那块时闪一下
        spyLock.current = performance.now() + 800;
        const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        body.scrollTo({ top: sec.offsetTop - 6, behavior: smooth ? "smooth" : "auto" });
    };
    const onPubScroll = () => {
        const body = pubBody.current;
        if (!body || performance.now() < spyLock.current) return;
        let current: PublicTab = PUBLIC_TABS[0][0];
        for (const [k] of PUBLIC_TABS) {
            const sec = pubSecs.current[k];
            if (sec && sec.offsetTop - 48 <= body.scrollTop) current = k;
        }
        // 滚到底了：最后一块露出来就算它（它可能矮，顶不到最上面）
        if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) current = PUBLIC_TABS[PUBLIC_TABS.length - 1][0];
        setTab(current);
    };
    // 出现了要在某一块上点的决定（选能力板块、pass 选板块……），自动滚到那一块
    const wantedTab = (Object.keys(tabWants) as PublicTab[]).find((k) => tabWants[k]);
    useEffect(() => {
        if (wantedTab) scrollToTab(wantedTab);
    }, [wantedTab]);

    // 自己回合的行动阶段里，即使正在回应本人的待决策（如拿完能力板块爬轨转魔后要用免费铲子建工坊、放中立建筑等），也允许随时牺牲魔力与资源转换
    const canConvert = actor !== null && !passing && state.phase === "actions" && state.turn?.seat === actor
        && (state.pending.length === 0 || (state.pending[0].seat === actor && state.pending[0].kind !== "leech"));

    // 桌面上直接点着做的东西（特殊行动的八边形、规划板上的航行轨和改造轨）：轮到操作的人、不在选 pass 板块时才亮
    const play = useMemo<PlayCtx>(() => ({
        seat: myTurn && !passing ? actor : null,
        convertSeat: canConvert ? actor : null,
        legal, send,
        pickSpecialHex: () => { setMenu({ ...NO_MENU, kind: "special" }); setSelected(null); },
        pickPalaceAction: () => { setMenu({ ...NO_MENU, kind: "palace" }); setSelected(null); },
        pickFaction: () => { setMenu({ ...NO_MENU, kind: "faction" }); setSelected(null); },
        occupiedPower: myTurn && !passing && actor !== null ? powerPlans(state, actor).filter((p) => p.move.occupied === true) : [],
        // 机械人（DIY）：有人做过、现在付得起的书本行动（legal 里写了 occupied 的）
        occupiedBooks: myTurn && !passing ? [...new Set(legal.flatMap((m) => (m.t === "bookAction" && m.occupied === true ? [m.id] : [])))] : [],
        pickOccupied: () => { setMenu({ ...NO_MENU, kind: "occupied" }); setSelected(null); },
        pickShipMove: () => {
            // 船只移动是八边形特殊行动：没开始的话先发 shipMoveStart（占掉这次主行动、面板下方盖叉），再进菜单
            const start = legal.find((m) => m.t === "shipMoveStart");
            if (start !== undefined) send?.(start);
            setMenu({ ...NO_MENU, kind: "ship" });
            setSelected(null);
        },
        // 引擎那边已经进了船只移动（25 贸易船队的特殊行动）：只把菜单切过去，不再发 shipMoveStart
        openShipMenu: () => {
            setMenu({ ...NO_MENU, kind: "ship" });
            setSelected(null);
        },
        sendSeq: seq,
        bookPick, setBookPick,
        check: canConvert && actor !== null ? (move: Move) => validateMove(state, actor, move) : undefined,
    }), [myTurn, canConvert, passing, actor, legal, send, seq, bookPick, state]);

    const roundText = state.round === 0 ? "开局" : `第 ${state.round} 轮`;
    const actionPanel = (
        <ActionPanel
            state={state} actor={actor} name={name} hexName={namer.hex} send={send}
            legal={legal} menu={menu} onMenu={setMenu} sendSeq={seq}
            passing={passing && canAct} onPassing={(on) => { setPassing(on); setMenu(NO_MENU); }}
            onShowFinal={ended ? () => setShowFinal(true) : undefined}
            onOpenCustomSetup={customModalId !== null ? () => setShowCustomSetup(true) : undefined}
            onFocus={(d) => { setFocus({ id: d.id, key: decisionKey(d) }); setSelected(null); }}
            queue={queue}
        />
    );

    const onHexClick = (id: HexId) => {
        // 帆船下水：点亮框的河流格就直接把这艘船放下去
        if (myDecision?.kind === "shipPlace" && myDecision.options.includes(id) && send) {
            send({ t: "decide", id: myDecision.id, choice: { kind: "shipPlace", hex: id } });
            return;
        }
        // 派系/宫殿专属决策（含河流格，如机械师开局放塔）：这一格只对应一个合法选项时直接点选执行
        if ((myDecision?.kind === "faction" || myDecision?.kind === "palace") && send && actor !== null && state.hexes[id] === undefined) {
            const here = hexChoices(state, actor, id).filter((c) => c.error === null);
            if (here.length === 1) {
                send(here[0].move);
                return;
            }
        }
        // 免费升行会：点一个亮框的工坊就做
        if (bookPick !== null && bookHexes.includes(id) && send) {
            send({ ...bookPick, hex: id });
            setBookPick(null);
            return;
        }
        // 隔河组城：点亮框的河流格就直接做
        if (menu.kind === "riverCity" && menuHexes.includes(id) && send) {
            const move = legal.find((m) => m.t === "riverCity" && m.river === id);
            if (move) {
                send(move);
                return;
            }
        }
        // 宫殿板块 3、4 的特殊行动（学校变回行会、工坊升行会）：点亮框的建筑就直接做
        if (menu.kind === "special" && menuHexes.includes(id) && send) {
            const moves = legal.filter((m) => m.t === "specialAction" && m.hex === id);
            if (moves.length === 1) {
                send(moves[0]);
                return;
            }
        }
        // 派系行动（民间派系）与宫殿行动（DIY 宫殿）：这一格只对着一种选法就直接做；有几种的照下面，列出来再选
        if ((menu.kind === "faction" || menu.kind === "palace") && menuHexes.includes(id) && send && actor !== null) {
            const targetType = menu.kind === "faction" ? "factionAction" : "palaceAction";
            const here = hexChoices(state, actor, id).filter((c) => c.move.t === targetType && c.error === null);
            if (here.length === 1) {
                send(here[0].move);
                return;
            }
        }
        // 船只移动：地图上发光的河格，点一下就挪过去（浅白的格子自动付 1 点能量）
        if (menu.kind === "ship" && menu.ship !== null && send) {
            const ship = menu.ship;
            const move = legal.find((m) => m.t === "shipMove" && m.ship === ship && m.to === id && m.power !== true)
                ?? legal.find((m) => m.t === "shipMove" && m.ship === ship && m.to === id && m.power === true);
            if (move) {
                send(move);
                return;
            }
        }
        // 行动列表正在选格子：点亮框格子就是选它；点别的陆地格照常打开格子卡片（河流格不在 state.hexes 里，不打开）
        if (menuHexes.includes(id)) {
            setMenu({ ...NO_MENU, kind: menu.kind, hex: id });
            setSelected(null);
        } else if (state.hexes[id] !== undefined) {
            setSelected(id === selected ? null : id);
        }
    };

    const topbar = (
        <header className="topbar">
            <div className="brand"><span className="brand-mark">AoI</span><span className="brand-name">大创造时代</span></div>
            <div className="round-chip"><b>{roundText}</b>{state.round > 0 && <span>{PHASE_NAME[state.phase]}</span>}</div>
            <StatusLine state={state} actor={actor} name={name} send={send} last={log ? lastTurnText(log, state, namer) : null} />
            <div className="topbar-tools">
                {tools}
                <span className="topbar-more">
                    <TableThemeButton />
                    {more}
                    {lobbyLink && <a className="btn btn-quiet" href="#/">回首页</a>}
                </span>
            </div>
        </header>
    );

    const overlays = (
        <>
            {ended && showFinal && <FinalScoreSheet state={state} name={name} log={log} onClose={() => setShowFinal(false)} />}
            {myCustomSetup !== null && send !== undefined && showCustomSetup && (
                <CustomSetupPanel state={state} decisionId={myCustomSetup.id} send={send} onMinimize={() => setShowCustomSetup(false)} />
            )}
            {myCustomBonusTiles !== null && send !== undefined && showCustomSetup && (
                <CustomBonusTilesPanel
                    state={state}
                    decisionId={myCustomBonusTiles.id}
                    count={myCustomBonusTiles.count}
                    options={myCustomBonusTiles.options}
                    send={send}
                    onMinimize={() => setShowCustomSetup(false)}
                />
            )}

            {(notice || missing.length > 0) && (
                <div className="toasts">
                    {notice && (
                        <p className="toast" role="alert">
                            {notice}
                            {onCloseNotice && <button type="button" onClick={onCloseNotice} aria-label="关闭提示">×</button>}
                        </p>
                    )}
                    {missing.length > 0 && (
                        <p className="toast toast-assets" role="alert">
                            缺少 {missing.length} 张素材图（比如 {missing[0]}）。在仓库根目录运行
                            <code>python3 tools/assets/make_game_assets.py</code>，然后刷新页面。
                        </p>
                    )}
                </div>
            )}
        </>
    );

    const players = (
        <PlayerList
            state={real}
            name={name}
            me={me}
            meLabel={meLabel ?? (send ? "操作中" : "你")}
            offline={offline}
            viewed={viewed}
            onView={setViewed}
            timeout={timeout}
            liveClock={send !== undefined || timeout !== undefined}
            log={log}
        />
    );
    const logList = log ? <GameLog entries={log} state={state} namer={namer} /> : <p className="muted">预览页没有日志。</p>;

    const shipsOn = shipsOf(state);
    /** 拆城与重建：也有一排 3 个公共行动（和船扩互斥，两排不会同时出现） */
    const extraOn = rebuildOf(state);
    const stage = (
        <main className={shipsOn ? "stage stage-ships" : "stage"}>
            {/* 船扩：航运面板摆在地图左侧（与地图＋下方 3 个新增能量行动整体等高） */}
            {shipsOn && <ShipPanel p={viewedPlayer} ownerName={viewedPlayer ? name(viewedPlayer.seat) : undefined} />}
            <div className="map-col">
                <div className="map-wrap">
                    <MapBoard
                        geo={geo} state={state} name={name}
                        reach={showReach ? reach : []}
                        targets={targets}
                        selected={selected ?? menu.hex}
                        onHexClick={onHexClick}
                        shipPick={shipPick}
                        shipHits={shipHits}
                        shipPlaceTargets={myDecision?.kind === "shipPlace"}
                        onShipClick={(ship) => {
                            // 还没开始这次行动：点船就顺便开始（占主行动、面板下方盖叉）
                            const start = legal.find((m) => m.t === "shipMoveStart");
                            if (start !== undefined) send?.(start);
                            setMenu({ ...NO_MENU, kind: "ship", ship });
                            setSelected(null);
                        }}
                    />
                    {/* 回合轨和行动格叠在地图贴图对应的位置上 */}
                    <RoundTrack state={state} />
                    <NeutralSlot state={state} />
                    <ActionRow
                        state={state} actor={canAct && !passing ? actor : null} hexName={namer.hex} send={send}
                        sendSeq={seq}
                    />
                    {selected !== null && (
                        <HexPanel
                            geo={geo} state={state} hex={selected} name={name}
                            viewed={viewedPlayer ? viewed : me}
                            actor={actor} send={send}
                            onClose={() => setSelected(null)}
                        />
                    )}
                </div>
                {/* 船扩 / 拆城与重建：版图外面的 3 个公共行动放在地图下方靠右对齐，高度与地图底部基础能量行动一致 */}
                {(shipsOn || extraOn) && (
                    <ExtraActions state={state} actor={canAct && !passing ? actor : null} send={send} sendSeq={seq} />
                )}
            </div>
        </main>
    );

    // 公共版图的三块：桌面上排在右栏里滚，手机上排在页面里
    const publicSections = (
        <>
            <section className="pub-sec pub-sec-science" ref={(el) => { pubSecs.current.science = el; }} aria-label="学科">
                <ScienceBoard
                    state={state} name={name}
                    actor={canAct && !passing ? actor : null}
                    choosingLevels={myDecision?.kind === "scienceLevels" ? { seat: myDecision.seat, id: myDecision.id } : null}
                    send={send}
                />
                <NeutralPanel state={state} />
                <SecondFinalPanel state={state} name={name} />
            </section>
            <section className="pub-sec" ref={(el) => { pubSecs.current.display = el; }} aria-label="创新板块和能力板块">
                {/* 创新板块和能力板块是同一块展示板的上下两半，紧挨着放，看起来是一整块 */}
                <div className="display-stack">
                    <InnovationBoard
                        state={state} name={name} actor={actor}
                        picking={innovations.length > 0 && !passing
                            ? { tiles: innovations, selected: menu.innovation, onPick: (tile) => setMenu({ ...NO_MENU, kind: "innovation", innovation: tile }) }
                            : null}
                    />
                    <DisplayBoard
                        state={state} name={name}
                        choosing={myDecision?.kind === "competency" ? { seat: myDecision.seat, id: myDecision.id, options: myDecision.options, extra: myDecision.extra, plain: myDecision.plain } : null}
                        send={send}
                    />
                    {/* 船扩：能力板块展示板下面还贴着一块额外底版（4 格），紧挨着放 */}
                    <ExtraCompetencyBoard
                        state={state} name={name}
                        choosing={myDecision?.kind === "competency" ? { id: myDecision.id, options: myDecision.options, extra: myDecision.extra, plain: myDecision.plain } : null}
                        send={send}
                    />
                </div>
                {/* 这局没上桌的几种：写在整块板子（展示区 + 额外底版）下面，不插在中间 */}
                <CompetenciesOut state={state} />
            </section>
            <section className="pub-sec" ref={(el) => { pubSecs.current.supply = el; }} aria-label="回合奖励、城市、宫殿板块">
                <BonusTiles state={state} name={name} passing={passing && canAct ? passChoices(state, actor!) : null} send={send} />
                <CityAndPalaceTiles
                    state={state}
                    choosingCity={myDecision?.kind === "cityTile" ? { id: myDecision.id, options: myDecision.options } : null}
                    choosingPalace={myDecision?.kind === "palaceTile" ? { id: myDecision.id, options: myDecision.options } : null}
                    send={send}
                />
            </section>
        </>
    );

    // 抽屉左边那块：开局时是选组合 / 轮抽，之后是正在看的那位玩家的规划板
    const boardOrSetup = choosingSetup || viewedPlayer === undefined
        ? <SetupPanel state={state} actor={actor} name={name} send={send} onOpenCustomSetup={customModalId !== null ? () => setShowCustomSetup(true) : undefined} />
        : <PlayerBoard p={viewedPlayer} name={name(viewed)} isMe={viewed === me} options={state.options}
            income={nextIncome(state, viewedPlayer)} incomeNote={bonusTileNote(state, viewedPlayer)} bonus={roundBonus(state, viewed)} round={state.round}
            ships={nextIncomeShips(state, viewedPlayer)} />;

    if (mobile) {
        // 手机：一列往下排，顺序照 BGA：顶栏 → 玩家 → 行动（吸在顶上）→ 地图 → 规划板 → 公共版图 → 日志
        return (
            <PlayContext.Provider value={play}>
            <div className="aoi-root table table-mobile">
                <PieceFilters />
                {topbar}
                {overlays}
                <section className="panel m-players" aria-label="玩家">
                    {players}
                </section>
                {/* 开局选组合、轮抽：选项放在地图上面，不用滚到下面去找；别的时候行动面板吸在顶上 */}
                {choosingSetup
                    ? <section className="panel m-board m-setup" aria-label="开局">{boardOrSetup}</section>
                    : <div className="m-actions" ref={mobileBar}>{actionPanel}</div>}
                {stage}
                {!choosingSetup && <section className="panel m-board" aria-label="规划板">{boardOrSetup}</section>}
                {state.phase === "setup" && <TerrainWheel />}
                <div className="m-public">{publicSections}</div>
                <details className="panel m-log" onToggle={(e) => setSideTab((e.currentTarget as HTMLDetailsElement).open ? "log" : "players")}>
                    <summary>
                        日志
                        {unread > 0 && <i className="seg-count num">{unread}</i>}
                    </summary>
                    <div className="side-log">{logList}</div>
                </details>
                {sideBottomTabs.length > 0 && activeBottom !== undefined && (() => {
                    const totalUnread = sideBottomTabs.reduce(
                        (sum, t) => sum + (t.unread !== undefined ? t.unread : Math.max(0, (t.count ?? 0) - (bottomSeen[t.key] ?? (t.count ?? 0)))),
                        0,
                    );
                    return (
                        <details
                            className="panel m-log"
                            onToggle={(e) => setMobileBottomOpen((e.currentTarget as HTMLDetailsElement).open)}
                        >
                            <summary>
                                {sideBottomTabs.map((t) => t.label).join(" / ")}
                                {totalUnread > 0 && <i className="seg-count num">{totalUnread}</i>}
                            </summary>
                            <div className="side-log side-mobile-extra">
                                <div className="seg side-bottom-mobile-tabs" role="tablist">
                                    {sideBottomTabs.map((t) => {
                                        const tabUnread = t.unread !== undefined ? t.unread : Math.max(0, (t.count ?? 0) - (bottomSeen[t.key] ?? (t.count ?? 0)));
                                        const on = activeBottom.key === t.key;
                                        return (
                                            <button
                                                key={t.key} type="button" role="tab" aria-selected={on}
                                                className={on ? "seg-on" : undefined}
                                                onClick={() => setBottomTab(t.key)}
                                            >
                                                {t.mobileLabel ?? t.label}
                                                {!on && tabUnread > 0 && <i className="seg-count num">{tabUnread}</i>}
                                                {!on && tabUnread === 0 && t.dot && <i className="seg-dot" aria-hidden />}
                                            </button>
                                        );
                                    })}
                                </div>
                                {activeBottom.content}
                            </div>
                        </details>
                    );
                })()}
            </div>
            </PlayContext.Provider>
        );
    }

    return (
        <PlayContext.Provider value={play}>
        <div
            className="aoi-root table"
            style={{
                ...(drawerH === null ? {} : { ["--drawer-h" as string]: `${drawerH}px` }),
                ...(sideW === null ? {} : { ["--side-w" as string]: `${sideW}px` }),
                ...(sideBottomH === null ? {} : { ["--side-bottom-h" as string]: `${sideBottomH}px` }),
            }}
        >
            <PieceFilters />
            {topbar}
            {overlays}

            <div className="side-col">
                <div
                    className="side-grip" role="separator" aria-orientation="vertical" aria-label="拖动调整左边栏宽度"
                    title="左右拖动调整宽度（双击恢复默认）" onPointerDown={onSideGripDown} onDoubleClick={resetSideW}
                />
                <aside className="panel side" aria-label="玩家和日志">
                    <div className="panel-head">
                        <div className="seg" role="tablist">
                            <button type="button" role="tab" aria-selected={sideTab === "players"} className={sideTab === "players" ? "seg-on" : undefined} onClick={() => setSideTab("players")}>
                                玩家
                                {sideTab !== "players" && timeout?.enabled && timeout.timedOutSeat !== null && (
                                    <i className="seg-dot seg-dot-warn" aria-label="有玩家已超时" />
                                )}
                            </button>
                            <button type="button" role="tab" aria-selected={sideTab === "log"} className={sideTab === "log" ? "seg-on" : undefined} onClick={() => setSideTab("log")}>
                                日志
                                {/* 停在"玩家"时有人走了新的一步：日志页签上写新了几步 */}
                                {unread > 0 && <i className="seg-count num">{unread}</i>}
                            </button>
                        </div>
                    </div>
                    <div key={sideTab} className={`panel-body side-${sideTab}`}>
                        {sideTab === "players"
                            ? <>
                                {players}
                                {/* 开局时：地形转换圈，选规划板、放初始工坊时看看家园地形和别的地形隔多远 */}
                                {state.phase === "setup" && <TerrainWheel />}
                            </>
                            : logList}
                    </div>
                </aside>

                {sideBottomTabs.length > 0 && activeBottom !== undefined && (
                    <section className={bottomOpen ? "panel side-bottom" : "panel side-bottom side-bottom-closed"} aria-label="聊天和笔记">
                        {bottomOpen && (
                            <div
                                className="side-bottom-grip" role="separator" aria-orientation="horizontal" aria-label="拖动调整聊天和笔记高度"
                                title="上下拖动调整高度（双击恢复默认）" onPointerDown={onSideBottomGripDown} onDoubleClick={resetSideBottomH}
                            />
                        )}
                        <div className="panel-head side-bottom-head">
                            <div className="seg seg-compact" role="tablist">
                                {sideBottomTabs.map((t) => {
                                    const tabUnread = t.unread !== undefined ? t.unread : Math.max(0, (t.count ?? 0) - (bottomSeen[t.key] ?? (t.count ?? 0)));
                                    const on = bottomOpen && activeBottom.key === t.key;
                                    return (
                                        <button
                                            key={t.key} type="button" role="tab" aria-selected={on}
                                            className={on ? "seg-on" : undefined}
                                            onClick={() => {
                                                setBottomTab(t.key);
                                                if (!bottomOpen) toggleBottomOpen(true);
                                            }}
                                        >
                                            {t.label}
                                            {(!bottomOpen || activeBottom.key !== t.key) && tabUnread > 0 && <i className="seg-count num">{tabUnread}</i>}
                                            {(!bottomOpen || activeBottom.key !== t.key) && tabUnread === 0 && t.dot && <i className="seg-dot" aria-hidden />}
                                        </button>
                                    );
                                })}
                            </div>
                            <button
                                type="button" className="side-bottom-toggle" aria-expanded={bottomOpen}
                                title={bottomOpen ? "收起聊天和笔记" : "展开聊天和笔记"}
                                onClick={() => toggleBottomOpen(!bottomOpen)}
                            >
                                {bottomOpen ? "收起 ▾" : "展开 ▴"}
                            </button>
                        </div>
                        {bottomOpen && (
                            <div key={activeBottom.key} className="panel-body side-fill side-bottom-body">
                                {activeBottom.content}
                            </div>
                        )}
                    </section>
                )}
            </div>

            {stage}

            <aside className="panel public" aria-label="公共版图">
                <div className="panel-head">
                    <div className="seg" role="tablist">
                        {PUBLIC_TABS.map(([k, label]) => (
                            <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "seg-on" : undefined} onClick={() => scrollToTab(k)}>
                                {label}
                                {/* 那一块上有东西能点（比如要选能力板块），页签上亮一个小点 */}
                                {tab !== k && tabWants[k] && <i className="seg-dot" aria-label="这一页有要你点的" />}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="panel-body pub-scroll" ref={pubBody} onScroll={onPubScroll}>
                    {publicSections}
                </div>
            </aside>

            <section className={drawerOpen ? "panel drawer" : "panel drawer drawer-closed"}>
                {drawerOpen && (
                    <div
                        className="drawer-grip" role="separator" aria-orientation="horizontal" aria-label="拖动调整抽屉高度"
                        title="上下拖动调整抽屉高度（双击恢复默认）" onPointerDown={onGripDown} onDoubleClick={resetDrawerH}
                    />
                )}
                <button type="button" className="drawer-handle" aria-expanded={drawerOpen} onClick={() => setDrawerOpen(!drawerOpen)}>
                    <span>{choosingSetup || viewedPlayer === undefined ? "开局" : `${name(viewed)}的规划板`}</span>
                    {!drawerOpen && isMyMove && <span className="drawer-mine">轮到你</span>}
                    <i aria-hidden>{drawerOpen ? "收起" : "展开 ▴"}</i>
                </button>
                {drawerOpen && (
                    <div className="drawer-body">
                        {boardOrSetup}
                        {/* 选开局组合、轮抽的时候，顶栏已经写了轮到谁、做什么，就在左边点，不要右边的行动面板 */}
                        {!choosingSetup && actionPanel}
                    </div>
                )}
            </section>
        </div>
        </PlayContext.Provider>
    );
}

/**
 * 顶栏第二行："上一回合 · 电脑：升级 B6 为行会；结束回合"。
 * 从日志最后往前看：先跳过现在操作的人自己刚走的（这一回合里的），
 * 再往前连着是同一个人走的那几步，就是"上一个人上一回合做的事"。结束回合不写
 */
function lastTurnText(log: LogEntry[], state: GameState, namer: Namer): string | null {
    const now = state.pending[0]?.seat ?? state.turn?.seat ?? null;
    let i = log.length - 1;
    while (i >= 0 && log[i].seat === now) i--;
    if (i < 0) return null;
    const seat = log[i].seat;
    const moves: string[] = [];
    for (; i >= 0 && log[i].seat === seat; i--) {
        if (log[i].move.t !== "endTurn") moves.unshift(describeMove(log[i].move, namer, state.players[seat]?.free?.resources === true, log[i].events));
    }
    if (moves.length === 0) return null;
    return `上一回合 · ${namer.name(seat)}：${moves.join("；")}`;
}

/**
 * 拖边缘调大小的面板：底部抽屉的高度（拖上边缘）、左边玩家 / 日志栏的宽度（拖右边缘）。
 * 拖完记在浏览器里，下次打开还是这个大小；双击边缘恢复默认（CSS 里的 --drawer-h、--side-w）
 */
interface DragSize {
    /** 记在 localStorage 里用的名字 */
    key: string;
    /** "y"：往上拖变大（抽屉）；"x"：往右拖变大（左边栏） */
    axis: "x" | "y";
    min: number;
    /** 最大多少：按窗口大小算 */
    max: () => number;
    /** 按住的那条边属于哪个元素：从它量出开始拖时的大小 */
    measure: (grip: HTMLElement) => HTMLElement | null | undefined;
}

function savedSize(key: string): number | null {
    try {
        const v = Number(localStorage.getItem(key));
        return Number.isFinite(v) && v > 0 ? v : null;
    } catch {
        return null;
    }
}

function useDragSize({ key, axis, min, max, measure }: DragSize): [number | null, (e: ReactPointerEvent<HTMLDivElement>) => void, () => void] {
    const [size, setSize] = useState<number | null>(() => savedSize(key));
    const clamp = (v: number) => Math.round(Math.min(Math.max(v, min), Math.max(min, max())));

    const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        e.preventDefault();
        const grip = e.currentTarget;
        const el = measure(grip);
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const start = axis === "y" ? e.clientY : e.clientX;
        const startSize = axis === "y" ? rect.height : rect.width;
        let last = startSize;
        grip.setPointerCapture(e.pointerId);
        document.body.classList.add(axis === "y" ? "dragging-y" : "dragging-x");
        const move = (ev: PointerEvent) => {
            last = axis === "y" ? clamp(startSize - (ev.clientY - start)) : clamp(startSize + (ev.clientX - start));
            setSize(last);
        };
        const up = () => {
            grip.removeEventListener("pointermove", move);
            grip.removeEventListener("pointerup", up);
            grip.removeEventListener("pointercancel", up);
            document.body.classList.remove("dragging-x", "dragging-y");
            try {
                localStorage.setItem(key, String(last));
            } catch {
                // 存不了就算了：只是下次打开回到默认大小
            }
        };
        grip.addEventListener("pointermove", move);
        grip.addEventListener("pointerup", up);
        grip.addEventListener("pointercancel", up);
    };

    const reset = () => {
        setSize(null);
        try {
            localStorage.removeItem(key);
        } catch {
            // 同上
        }
    };

    // 窗口变小了，存下来的大小可能超过上限：跟着缩
    useEffect(() => {
        const fit = () => setSize((v) => (v === null ? v : clamp(v)));
        fit();
        window.addEventListener("resize", fit);
        return () => window.removeEventListener("resize", fit);
    }, []);

    return [size, onDown, reset];
}

/** 抽屉：最矮 130；最高不超过窗口的 60%，地图总要留一块。抽屉变高，地图那一行变矮，地图、学科板自己缩放 */
const DRAWER_SIZE: DragSize = {
    key: "aoi-drawer-h", axis: "y", min: 130, max: () => window.innerHeight * 0.6,
    measure: (grip) => grip.parentElement?.querySelector<HTMLElement>(".drawer-body"),
};

/** 左边玩家 / 日志栏：最窄 200；最宽 520，也不超过窗口的 32% */
const SIDE_SIZE: DragSize = {
    key: "aoi-side-w", axis: "x", min: 200, max: () => Math.min(520, window.innerWidth * 0.32),
    measure: (grip) => grip.parentElement,
};

/** 左下角聊天 / 笔记面板：最矮 120；最高不超过窗口的 65%，上方给玩家 / 日志留一块 */
const SIDE_BOTTOM_SIZE: DragSize = {
    key: "aoi-side-bottom-h", axis: "y", min: 120, max: () => window.innerHeight * 0.65,
    measure: (grip) => grip.parentElement?.querySelector<HTMLElement>(".side-bottom-body"),
};

/**
 * 手机布局：窄屏（竖着拿的手机、平板竖屏）或者矮屏（手机横过来）。
 * 桌面布局要 1240 宽、一屏放下，这两种屏幕都放不下，改成一列往下滚
 */
const MOBILE_QUERY = "(max-width: 900px), (max-height: 500px)";

/** 现在是不是手机布局（回放页也用它决定控制条放哪：pages/games/ReplayPage.tsx） */
export function useMobile(): boolean {
    const [mobile, setMobile] = useState(() => window.matchMedia(MOBILE_QUERY).matches);
    useEffect(() => {
        const mq = window.matchMedia(MOBILE_QUERY);
        const update = () => setMobile(mq.matches);
        update();
        mq.addEventListener("change", update);
        return () => mq.removeEventListener("change", update);
    }, []);
    return mobile;
}
