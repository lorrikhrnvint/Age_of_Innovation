// 特殊行动（橙色八边形）用过以后，在八边形上盖一个叉，和能量行动格一样。
// 引擎在 PlayerState.specialsUsed 里记着这一轮用过的特殊行动（"bonus:板块编号"、"competency:…"、"palace:…"、"innovation:…"、"faction"），
// 每轮开始清空。下面是每张图上八边形的中心和大小（占图的宽度、高度的比例），在图上量的：
// 用过了在这里盖叉；轮到自己、现在能做时，八边形上亮一圈亮边，直接点就做（SpecialHot）。
import { createContext, useContext } from "react";
import { PALACE_TILES, palaceModule, type BookActionId, type Move, type PalaceTileId, type PlayerState, type RuleError, type Seat } from "@aoi/engine/aoi";
import { assetUrl, type AssetKind } from "./assets.ts";
import type { PowerPlan } from "./options.ts";

interface Spot {
    /** 八边形中心：占图宽、图高的比例 */
    x: number;
    y: number;
    /** 八边形的直径：占图宽的比例（叉按 0.78 缩小） */
    d: number;
    /** 这张图的宽高比（宽 / 高）。船扩的新板块是 331 × 1039，和基础的 239 × 640 不一样，一张一张写 */
    aspect?: number;
    /** 能点的范围（占图宽的比例，默认和八边形一样大）：船扩 07"船只移动"那条横幅比叉大得多 */
    hot?: number;
}

/** 图的原始像素大小（宽 / 高），用来把"占宽的比例"换成"占高的比例" */
const ASPECT: Partial<Record<AssetKind, number>> = {
    bonus: 239 / 640,
    competency: 260 / 251,
    palace: 400 / 195,
    innovation: 663 / 404,
    innovationDiy: 286 / 172,
    faction: 520 / 352,
    factionDiy: 750 / 508,
    factionPyc: 750 / 505,
    // 自制派系（民间）的派系板：composeBoard 现画的 900 × 610 那张
    factionCommunity: 900 / 610,
    // "DIY 平衡"的板块图生成时统一成了基础板块的尺寸（make_game_assets.py 的 to_base_size）
    palaceDiy: 400 / 195,
    competencyDiy: 260 / 251,
    bonusDiy: 239 / 640,
};

const BONUS: Spot = { x: 0.52, y: 0.24, d: 0.66 };
const FACTION_SPOT: Record<string, Spot> = { philosophers: { x: 0.127, y: 0.8, d: 0.2 }, psychics: { x: 0.137, y: 0.56, d: 0.22 } };
// 魔术师（DIY）、机械人（DIY）：派系板左下角的八边形都是"做一个这轮已经有人做过的能量行动或书本行动"
const FACTION_DIY_SPOT: Record<string, Spot> = {
    philosophers: { x: 0.127, y: 0.76, d: 0.21 }, psychics: { x: 0.133, y: 0.56, d: 0.22 }, illusionists: { x: 0.127, y: 0.82, d: 0.215 },
    mechas: { x: 0.128, y: 0.822, d: 0.215 },
};

// "DIY@pyc"的派系板（《DIY官方种族修改202612》里的图）：魔术师、机械人的八边形在左下角，做一个这轮已经有人做过的能量行动或书本行动。
// 圣者的八边形在左上角，是"立刻拿学科奖励"
const FACTION_PYC_SPOT: Record<string, Spot> = {
    illusionists: { x: 0.128, y: 0.815, d: 0.215 }, mechas: { x: 0.129, y: 0.813, d: 0.215 },
    blessed: { x: 0.128, y: 0.318, d: 0.205 }, // 圣者的八边形在左上角：立刻拿这一轮的学科奖励
};

const SPOTS: Partial<Record<AssetKind, Record<string, Spot>>> = {
    bonus: {
        spadeAction: BONUS, bridgeAction: BONUS, levelAction: BONUS,
        // 过去与未来扩展：原图比基础的窄，生成素材时左右补了透明边（make_game_assets.py 的 pad_to_aspect）
        timeTravelAction: { x: 0.521, y: 0.252, d: 0.66 },
        // 船扩（已统一补透明边缩放至 239 × 640 基础奖励板尺寸）：
        // 03 行会得工人（上方的八边形）、04 贸易标记得分（下方的八边形）、07 船只+移动（中上那条横着的大八边形，能点的地方比叉宽）
        guildTools: { x: 0.533, y: 0.254, d: 0.73, aspect: 331 / 1039 },
        tradeMarkScore: { x: 0.505, y: 0.748, d: 0.73, aspect: 331 / 1039 },
        shipMoveBonus: { x: 0.505, y: 0.258, d: 0.34, hot: 0.86, aspect: 331 / 1039 },
        // 拆城与重建第二批（331 × 1039 的原图，位置是在原图上量的橙色八边形）：
        // 21 行会得分（版图上每座行会 1 分 1 金币）、22 大建得书（每座宫殿/大学 1 本书）、25 聚落得分（1 把能多伸 1 格的铲子）
        rebuildGuildScore: { x: 0.532, y: 0.254, d: 0.707, aspect: 331 / 1039 },
        rebuildBigBooks: { x: 0.535, y: 0.254, d: 0.701, aspect: 331 / 1039 },
        rebuildSettlementPass: { x: 0.5, y: 0.746, d: 0.698, aspect: 331 / 1039 },
    },
    competency: {
        actionPower4: { x: 0.5, y: 0.49, d: 0.65 },
        actionGuildVpCoins: { x: 0.52, y: 0.53, d: 0.75 }, // 过去与未来扩展：行会得分
        shipSpecial: { x: 0.492, y: 0.5, d: 0.68 }, // 船扩：帆船（免费获得 1 艘帆船）
        // 拆城与重建 25 按钮铲（354 × 354 的原图，八边形在正中）
        rebuildButtonSpade: { x: 0.501, y: 0.499, d: 0.726, aspect: 1 },
    },
    // "DIY 平衡"版的「6 能量」（开局工具里的图）
    competencyDiy: { actionPower4: { x: 0.487, y: 0.492, d: 0.66 } },
    palace: {
        1: { x: 0.66, y: 0.48, d: 0.36 },
        2: { x: 0.48, y: 0.48, d: 0.36 },
        3: { x: 0.6, y: 0.47, d: 0.34 },
        4: { x: 0.74, y: 0.5, d: 0.36 },
        6: { x: 0.735, y: 0.5, d: 0.36 },
        13: { x: 0.205, y: 0.49, d: 0.33 },
    },
    // "DIY 平衡"版的宫殿板块（开局工具里的图）：八边形挪到了右边（4、12 号在左边），比官方的大一点
    palaceDiy: {
        1: { x: 0.751, y: 0.48, d: 0.365 },
        2: { x: 0.746, y: 0.48, d: 0.365 },
        3: { x: 0.751, y: 0.48, d: 0.365 },
        4: { x: 0.226, y: 0.487, d: 0.365 },
        6: { x: 0.746, y: 0.482, d: 0.365 },
        12: { x: 0.222, y: 0.487, d: 0.36 },
    },
    innovation: {
        deusExMachina: { x: 0.27, y: 0.45, d: 0.43 }, professors: { x: 0.51, y: 0.45, d: 0.42 },
        // 船扩里印着八边形的三块：22 船坞（拿 1 艘帆船）、25 贸易船队（船只移动），还有已经从船扩删掉的 30 迁都（要塞换工坊，只给老存档）。
        // 位置是在 661×402 的原图上量的橙色八边形中心与直径
        dockyard: { x: 0.697, y: 0.453, d: 0.36 },
        tradeFleet: { x: 0.682, y: 0.506, d: 0.34 },
        relocation: { x: 0.263, y: 0.427, d: 0.36 },
    },
    innovationDiy: {
        deusExMachina: { x: 0.26, y: 0.41, d: 0.44 }, professors: { x: 0.5, y: 0.41, d: 0.42 },
        dockyard: { x: 0.697, y: 0.453, d: 0.36 },
        tradeFleet: { x: 0.682, y: 0.506, d: 0.34 },
        relocation: { x: 0.263, y: 0.427, d: 0.36 },
        // 拆城与重建 35：时间旅行板块左边那个大橙色八边形（特殊行动：拿 1 个时间旅行标记）
        timeTravel: { x: 0.273, y: 0.448, d: 0.38, aspect: 660 / 402 },
    },
    faction: FACTION_SPOT,
    factionDiy: FACTION_DIY_SPOT,
    factionPyc: FACTION_PYC_SPOT,
    // 民间派系的派系板是玩家自己传的角色卡，位置按角色名字放在下面 COMMUNTY_CARD_SPOT 里（编号是内容哈希，没法静态写）
    factionCommunity: {},
};

/**
 * 民间派系（自制角色卡）上橙色八边形的中心与直径：按角色名字对，一张一张在 750 × 508 的角色卡上量的。
 * 只有画着橙色八边形（派系专属特殊行动）的角色才有；没有八边形的角色卡不画叉
 */
const COMMUNITY_CARD_SPOT: Record<string, Spot> = {
    机械师: { x: 0.128, y: 0.776, d: 0.194 },   // 左下角，中心约 (96, 394)，直径约 145
    武僧: { x: 0.126, y: 0.829, d: 0.195 },     // 左下角，中心约 (95, 421)，直径约 146
    水行族: { x: 0.127, y: 0.814, d: 0.187 },   // 左下角，中心约 (95, 414)，直径约 140
    变形怪: { x: 0.125, y: 0.760, d: 0.196 },   // 左下角，中心约 (94, 386)，直径约 147
    时空行者: { x: 0.127, y: 0.560, d: 0.195 },   // 左栏中下，中心约 (95, 284)，直径约 146
};

/** 已经量过位置的民间派系：角色卡的编号（u-…）→ 八边形在哪。登记自制派系时按名字写进来 */
const COMMUNITY_SPOT = new Map<string, Spot>();

/** 登记一张自制派系卡时叫一下：名字在表里，就把这张卡的八边形位置记到它的编号上（之后画叉、能点的亮框都按它） */
export function setCommunitySpot(id: string, name: string): void {
    // 名字后面可能带着"（DIY）""v2"这类后缀，去掉括号里的再对
    const key = name.trim().replace(/[（(].*$/, "").trim();
    const spot = COMMUNITY_CARD_SPOT[key] ?? COMMUNITY_CARD_SPOT[name.trim()];
    if (spot !== undefined) COMMUNITY_SPOT.set(id, spot);
}

/** 引擎里的来源名（specialsUsed 里记的） */
const SOURCE_PREFIX: Partial<Record<AssetKind, string>> = {
    bonus: "bonus", competency: "competency", palace: "palace", innovation: "innovation", innovationDiy: "innovation",
    bonusDiy: "bonus", competencyDiy: "competency", palaceDiy: "palace",
};

/** 引擎里这个特殊行动的来源（specialAction 指令的 source） */
function sourceOf(kind: AssetKind, id: string | number): string {
    // 民间派系（factionCommunity）的派系板就是玩家自己传的角色卡，SPOTS 里量过位置的那几个才画八边形；
    // 来源一律记成 "faction"（几个 DIY 版本也一样）
    return kind === "faction" || kind === "factionDiy" || kind === "factionPyc" || kind === "factionEnhanced" || kind === "factionCommunity"
        ? "faction" : `${SOURCE_PREFIX[kind]}:${id}`;
}

/**
 * 桌面上能直接点着做的东西（特殊行动的八边形、规划板上的航行轨和改造轨）要知道：现在谁在操作、引擎允许哪些指令、怎么发。
 * Table 在最外面放一个 PlayContext.Provider；预览页、不轮到自己、正在选 pass 板块时 seat 是 null，什么都不亮
 */
export interface PlayCtx {
    seat: Seat | null;
    legal: readonly Move[];
    send?: (move: Move) => void;
    /** 要选一座建筑的特殊行动（宫殿板块 3、4）：打开行动列表的"特殊行动"，地图上描亮框 */
    pickSpecialHex: () => void;
    /** 宫殿专属行动（如点豆宫殿学者当附楼）：打开行动列表的"宫殿行动"，地图上描亮框 */
    pickPalaceAction?: () => void;
    /** 派系板上橙色八边形的专属行动（机械师的移塔）：打开行动列表的"派系" */
    pickFaction?: () => void;
    /** 魔术师、机械人（DIY）的派系特殊行动现在能做的几种做法（包括先牺牲能量才够的） */
    occupiedPower: PowerPlan[];
    /** 机械人（DIY）的派系特殊行动现在能做的书本行动（这轮已经有人做过的） */
    occupiedBooks?: BookActionId[];
    /** 打开行动列表的"派系特殊行动"：列出这轮已经有人做过、现在能做的能量行动和书本行动，或者放弃 */
    pickOccupied?: () => void;
    /** 打开行动列表的"船只移动"（船扩：船厂面板最下面那一块，占主行动） */
    pickShipMove?: () => void;
    /** 只把行动列表切到"船只移动"那一步（引擎那边已经进入船只移动了，别再发 shipMoveStart） */
    openShipMenu?: () => void;
    /** 连着发几条（先牺牲能量、再做能量行动） */
    sendSeq?: (moves: Move[]) => void;
    /**
     * 书本行动"免费升行会"：书选好了，正在地图上选升哪个工坊（hex 还没填）。
     * 这时地图上能升的工坊描亮框，点一个就做；不在选的时候是 null
     */
    bookPick: BookMove | null;
    setBookPick: (move: BookMove | null) => void;
    /** 现在允许在玩家板上点资源转换 / 牺牲魔力的座位（自己回合处理本人待决策时也开放） */
    convertSeat?: Seat | null;
    /** 轮到操作的人时：引擎觉得这一步现在能不能走（资源转换的小按钮用） */
    check?: (move: Move) => RuleError | null;
}
export type BookMove = Extract<Move, { t: "bookAction" }>;
export const PlayContext = createContext<PlayCtx>({ seat: null, legal: [], pickSpecialHex: () => {}, occupiedPower: [], bookPick: null, setBookPick: () => {} });

/** 查这张图上的八边形位置：民间派系先查登记时写进来的运行时表，再查静态表；宫殿最后查登记的 DIY 宫殿模块 */
function spotOf(kind: AssetKind, id: string | number): Spot | undefined {
    if (kind === "factionCommunity") {
        const measured = COMMUNITY_SPOT.get(String(id));
        if (measured !== undefined) return measured;
    }
    return SPOTS[kind]?.[String(id)] ?? (kind === "palace" || kind === "palaceDiy" ? palaceModule(Number(id))?.text.spot : undefined);
}

/** 这张图上的特殊行动现在能不能点：能的话返回点了以后做什么、鼠标停上去的说明 */
function useSpecialAction(p: PlayerState | undefined, kind: AssetKind, id: string | number): { run: () => void; title: string } | null {
    const ctx = useContext(PlayContext);
    const send = ctx.send;
    if (p === undefined || send === undefined || ctx.seat !== p.seat || spotOf(kind, id) === undefined) return null;
    const source = sourceOf(kind, id);
    // 用过了（盖着叉）、手上有解锁、还没做主行动（过去与未来扩展）：点一下用 1 个解锁拿掉叉
    const unlock = ctx.legal.find((m) => m.t === "unlock" && m.space.kind === "special" && m.space.source === source);
    if (unlock !== undefined) return { run: () => send(unlock), title: "用 1 个解锁拿掉这个特殊行动上的叉（这回合就能再做）" };
    const moves = ctx.legal.filter((m) => m.t === "specialAction" && m.source === source);
    if (moves.length === 0 && source === "faction") {
        // 机械师（DIY）这类"橙色八边形 = 派系专属行动"的：用过（盖了叉）就不再点亮，没用过且有派系行动时点一下打开「派系」
        const faction = ctx.legal.filter((m) => m.t === "factionAction");
        if (!p.specialsUsed.includes("faction") && faction.length > 0 && ctx.pickFaction !== undefined) {
            return { run: ctx.pickFaction, title: "派系特殊行动：点一下，选这次怎么做（橙色八边形，一大轮 1 次，占一次主行动）" };
        }
        // 魔术师、机械人（DIY）的派系特殊行动在引擎里不是 specialAction，是"能量行动 / 书本行动 + occupied"：
        // 做一个这轮已经有人做过的。点了先列出现在能做的几个（碗 III 不够、先牺牲几次能量就够的也算），选一个做或者放弃
        if ((kind !== "factionDiy" && kind !== "factionPyc") || (id !== "illusionists" && id !== "mechas")) return null;
        const count = ctx.occupiedPower.length + (ctx.occupiedBooks ?? []).length;
        if (count === 0 || ctx.pickOccupied === undefined) return null;
        return { run: ctx.pickOccupied, title: "派系特殊行动：点一下，选做哪个这轮已经有人做过的行动，或者放弃" };
    }
    if (moves.length === 0) return null;
    // 圣者 pyc 第 6 轮：点一下，在特殊行动列表里选拿第几轮的学科奖励
    if (moves.some((m) => m.t === "specialAction" && m.round !== undefined)) {
        return { run: ctx.pickSpecialHex, title: "特殊行动：点一下，再选拿第 1~5 轮里哪一轮的学科奖励" };
    }
    // 二选一的（宫殿板块 2 的 DIY 版）：点一下，在特殊行动列表里选铲子还是航行；只剩一种能做（航行轨到顶）就直接做
    const picks = moves.filter((m) => m.t === "specialAction" && m.pick !== undefined);
    if (picks.length > 1) return { run: ctx.pickSpecialHex, title: "特殊行动：点一下，再选 2 把免费铲子还是航行轨前进 1 格" };
    if (picks.length === 1) {
        const only = picks[0];
        const what = only.t === "specialAction" && only.pick === "spades" ? "2 把免费铲子（航行轨已经到顶）" : "航行轨前进 1 格";
        return { run: () => send(only), title: `特殊行动：${what}，点一下就做` };
    }
    // 要选建筑的（宫殿板块 3、4），而且现在有建筑能选：点一下，再在地图上选那座建筑
    if (moves.some((m) => m.t === "specialAction" && m.hex !== undefined)) {
        return { run: ctx.pickSpecialHex, title: "特殊行动：点一下，再在地图上点一座亮框的建筑" };
    }
    const direct = moves.find((m) => m.t === "specialAction" && m.hex === undefined);
    if (direct === undefined) return null;
    // 宫殿板块 4 的"不填格子"写法：没有能升级的工坊（行会用完了、或者没有自己的工坊）时，
    // 照样能点、照样用掉这次主行动，但什么都不升。点之前问一下，免得误点浪费一个主行动
    if (needsBuilding(kind, id)) {
        return {
            run: () => {
                if (window.confirm("现在没有可以升级的工坊，做这个特殊行动会用掉一次主行动，但什么都不会升级。确定要做吗？")) send(direct);
            },
            title: "特殊行动：现在没有可以升级的工坊；点了会用掉一次主行动，什么都不升",
        };
    }
    // 25 贸易船队、船扩 07 回合奖励板块：这一下做完就进了"船只移动"，顺手把行动列表切过去
    // （不然还得自己点面板下面的橘子带）。两处各盖各的叉，互不阻挡
    if (source === "innovation:tradeFleet" || source === "bonus:shipMoveBonus") {
        return {
            run: () => { send(direct); ctx.openShipMenu?.(); },
            title: "特殊行动：船只移动（点一下进船只移动，占一个主行动）",
        };
    }
    const mod = kind === "palace" || kind === "palaceDiy" ? palaceModule(Number(id)) : undefined;
    const title = mod ? `特殊行动（${mod.text.name}）：点一下就做` : "特殊行动：点一下就做";
    return { run: () => send(direct), title };
}

/** 这张图上的特殊行动要不要选一座建筑（宫殿板块 3：学校变回行会；4：工坊升行会） */
function needsBuilding(kind: AssetKind, id: string | number): boolean {
    if (kind !== "palace" && kind !== "palaceDiy") return false;
    return PALACE_TILES[Number(id) as PalaceTileId]?.special?.building !== undefined;
}

/** 这位玩家这一轮用过 kind/id 这张图上的特殊行动了吗 */
export function specialUsed(p: PlayerState | undefined, kind: AssetKind, id: string | number): boolean {
    if (p === undefined) return false;
    return p.specialsUsed.includes(sourceOf(kind, id)) && spotOf(kind, id) !== undefined;
}

/** 这张图的宽高比：板块自己写了就用它（船扩的新板块和基础板块比例不一样），否则按图种类 */
function aspectOf(kind: AssetKind, id: string | number): number {
    return spotOf(kind, id)?.aspect ?? ASPECT[kind] ?? 1;
}

/** 叉 / 能点的框在图里的位置（占图宽、图高的比例）；这张图上没有特殊行动返回 null */
function spotBox(kind: AssetKind, id: string | number, hot = false) {
    const s = spotOf(kind, id);
    if (!s) return null;
    const aspect = aspectOf(kind, id);
    // 叉（"已用"的 x 片）比八边形略小一点；能点的亮框默认和八边形一样大，板块写了 hot 就用 hot
    const size = hot ? (s.hot ?? s.d) : s.d * 0.78;
    return { left: s.x - size / 2, top: s.y - (size * aspect) / 2, w: size, h: size * aspect };
}

/** 盖在一张 HTML 图片（<img>，宽度撑满父元素）上的叉。父元素要是 position: relative */
export function UsedX({ kind, id }: { kind: AssetKind; id: string | number }) {
    const b = spotBox(kind, id);
    if (!b) return null;
    return (
        <img
            className="special-x" src={assetUrl("marker", "x")} alt="本轮已用" title="这个特殊行动本轮已经用过了" draggable={false}
            style={{ left: `${b.left * 100}%`, top: `${b.top * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
        />
    );
}

/**
 * 盖在 SVG 里一张图上的叉。box 是这张图在 SVG 里占的格子（preserveAspectRatio="xMidYMid meet"：图按比例缩放、居中），
 * 先算出图实际画在哪，再按比例放叉
 */
export function UsedXSvg({ kind, id, box }: { kind: AssetKind; id: string | number; box: { x: number; y: number; w: number; h: number } }) {
    const b = spotBox(kind, id);
    if (!b) return null;
    const aspect = aspectOf(kind, id);
    const w = Math.min(box.w, box.h * aspect), h = w / aspect;
    const x0 = box.x + (box.w - w) / 2, y0 = box.y + (box.h - h) / 2;
    return (
        <image className="special-x" href={assetUrl("marker", "x")} x={x0 + b.left * w} y={y0 + b.top * h} width={b.w * w} height={b.h * h}>
            <title>这个特殊行动本轮已经用过了</title>
        </image>
    );
}

/** 盖在一张 HTML 图片上、能直接点的特殊行动八边形（亮框一闪一闪）。现在不能做就什么都不画。父元素要是 position: relative */
export function SpecialHot({ p, kind, id }: { p: PlayerState | undefined; kind: AssetKind; id: string | number }) {
    const act = useSpecialAction(p, kind, id);
    const b = spotBox(kind, id, true);
    if (act === null || b === null) return null;
    return (
        <button
            type="button" className="special-hot" title={act.title} aria-label={act.title}
            style={{ left: `${b.left * 100}%`, top: `${b.top * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
            onClick={(e) => { e.stopPropagation(); act.run(); }}
        />
    );
}

/** 同上，盖在 SVG 里一张图上（box 的意思和 UsedXSvg 的一样） */
export function SpecialHotSvg({ p, kind, id, box }: {
    p: PlayerState | undefined; kind: AssetKind; id: string | number; box: { x: number; y: number; w: number; h: number };
}) {
    const act = useSpecialAction(p, kind, id);
    const b = spotBox(kind, id, true);
    if (act === null || b === null) return null;
    const aspect = aspectOf(kind, id);
    const w = Math.min(box.w, box.h * aspect), h = w / aspect;
    const x0 = box.x + (box.w - w) / 2, y0 = box.y + (box.h - h) / 2;
    const cx = x0 + (b.left + b.w / 2) * w, cy = y0 + (b.top + b.h / 2) * h, r = (b.w * w) / 2;
    // 八边形：8 个顶点，第一个转 22.5°，平边朝上
    const pts = Array.from({ length: 8 }, (_, k) => {
        const a = (Math.PI / 4) * k + Math.PI / 8;
        return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
    }).join(" ");
    return (
        <polygon
            className="special-hot-svg" points={pts} role="button" tabIndex={0} aria-label={act.title}
            onClick={act.run} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); act.run(); } }}
        >
            <title>{act.title}</title>
        </polygon>
    );
}

/** 宫殿板块上非八边形的主行动按钮（如点豆宫殿右半边的“学者当附楼”）：现在能做时亮一圈框，点一下打开选建筑模式 */
export function PalaceActionHotSvg({ p, kind, id, box }: {
    p: PlayerState | undefined; kind: AssetKind; id: number; box: { x: number; y: number; w: number; h: number };
}) {
    const ctx = useContext(PlayContext);
    if (p === undefined || ctx.seat !== p.seat || ctx.pickPalaceAction === undefined) return null;
    const mod = palaceModule(id);
    const area = mod?.text.actionSpot;
    if (area === undefined) return null;
    if (!ctx.legal.some((m) => m.t === "palaceAction")) return null;
    const aspect = ASPECT[kind] ?? 1;
    const w = Math.min(box.w, box.h * aspect), h = w / aspect;
    const x0 = box.x + (box.w - w) / 2, y0 = box.y + (box.h - h) / 2;
    const title = `${mod!.text.name}：点一下，在地图上选一座自己的建筑执行宫殿行动`;
    return (
        <rect
            className="special-hot-svg"
            x={x0 + area.x * w} y={y0 + area.y * h} width={area.w * w} height={area.h * h} rx={10} ry={10}
            role="button" tabIndex={0} aria-label={title}
            onClick={ctx.pickPalaceAction}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ctx.pickPalaceAction!(); } }}
        >
            <title>{title}</title>
        </rect>
    );
}
