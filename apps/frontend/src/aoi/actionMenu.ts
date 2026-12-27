// 行动列表：轮到自己时，先列出"能做哪几种行动"（改造并建造、升级、派学者……），不带坐标；
// 点了一种以后，再列出这种行动的具体选项（哪一格、哪一个），地图上同时描亮框。
// "能做"由引擎的 getLegalMoves 说了算：这里只是把它给的指令按种类分组。
import type { BookActionId, GameState, HexId, InnovationId, Move, Seat } from "@aoi/engine/aoi";
import { factionActions, palaceActions, terrainDistance } from "@aoi/engine/aoi";

/** 行动的种类：行动列表上的一个按钮 */
export type MenuKind =
    | "build"        // 改造（并建造）
    | "upgrade"      // 升级建筑
    | "annex"        // 放附楼
    | "scholar"      // 派学者
    | "sailing"      // 推进航行轨
    | "terraforming" // 推进改造轨
    | "power"        // 能量行动
    | "book"         // 书本行动
    | "innovation"   // 研发创新
    | "special"      // 特殊行动
    | "ship"         // 船只移动（船扩，船厂面板最下面那一块：橙色八边形特殊行动，占这个回合的主行动）
    | "toolBridge"   // 付 1 工具建桥（鼹鼠）
    | "faction"      // 派系行动：民间派系的专属行动（主行动、自由行动都在这里）
    | "palace"       // 宫殿行动：DIY 宫殿的专属行动（如点豆宫殿用学者当附楼）
    | "pass"         // pass
    | "riverCity"    // 隔河组城（自由行动，宫殿板块 14）
    | "unlock"       // 用解锁拿掉一个行动格上的叉（自由行动，过去与未来扩展；主行动之前）
    | "occupied";    // 派系特殊行动：做一个这轮已经有人做过的能量行动、书本行动（魔术师、机械人 DIY）。只从派系板的八边形进来，不在行动列表里
// 资源转换、牺牲能量不在行动列表里：在抽屉"当前拥有"里的小按钮上做（PlayerBoard.tsx 的 ConvChip）

/** 行动列表上按钮的顺序 */
export const MENU_ORDER: MenuKind[] = [
    "build", "upgrade", "annex", "scholar", "sailing", "terraforming", "power", "book", "innovation", "special", "ship", "toolBridge", "faction", "palace", "pass", "riverCity", "unlock",
];

export const MENU_LABEL: Record<MenuKind, string> = {
    build: "改造（并建造）",
    upgrade: "升级建筑",
    annex: "放附楼",
    scholar: "派学者",
    sailing: "推进航行轨",
    terraforming: "推进改造轨",
    power: "能量行动",
    book: "书本行动",
    innovation: "研发创新",
    special: "特殊行动",
    ship: "船只移动",
    toolBridge: "付工具建桥",
    faction: "派系行动",
    palace: "宫殿行动",
    pass: "pass",
    riverCity: "隔河组城",
    unlock: "用解锁…",
    occupied: "派系特殊行动",
};

/** 自由行动：主行动前后都能做 */
export const FREE_KINDS: MenuKind[] = ["riverCity", "unlock"];

/** 这几种要先在地图上选一格（隔河组城选的是河流格） */
export const HEX_KINDS: MenuKind[] = ["build", "upgrade", "annex", "special", "toolBridge", "riverCity", "faction", "palace"];

/** 行动列表现在停在哪：还没选（kind 为 null）→ 选了一种 → 选了一格 / 一个书本行动 / 一块创新板块 */
export interface MenuState {
    kind: MenuKind | null;
    hex: HexId | null;
    book: BookActionId | null;
    innovation: InnovationId | null;
    /** 船只移动：选的是第几艘船（0 起）；没选是 null */
    ship: number | null;
}

export const NO_MENU: MenuState = { kind: null, hex: null, book: null, innovation: null, ship: null };

/** 一条指令属于哪一种行动；结束回合、回应决定不在行动列表里，返回 null */
export function menuKind(m: Move): MenuKind | null {
    switch (m.t) {
        case "terraformAndBuild": return "build";
        case "upgrade": return "upgrade";
        case "placeAnnex": return "annex";
        case "sendScholar": return "scholar";
        case "advanceTrack": return m.track;
        case "powerAction": return "power";
        case "bookAction": return "book";
        case "developInnovation": return "innovation";
        case "specialAction": return "special";
        case "shipMove":
        case "shipMoveEnd":
        case "shipMoveStart": return "ship";
        case "toolBridge": return "toolBridge";
        case "pass": return "pass";
        case "riverCity": return "riverCity";
        case "unlock": return "unlock";
        case "factionAction": return "faction";
        case "palaceAction": return "palace";
        default: return null;
    }
}

/** 现在能做的几种行动（每种至少有一条引擎认可的指令），按 MENU_ORDER 排 */
export function menuKinds(legal: Move[]): MenuKind[] {
    const kinds = new Set(legal.map(menuKind));
    return MENU_ORDER.filter((k) => kinds.has(k));
}

/** 一条指令作用在哪几格；不需要选格子的返回空。建桥的两头都算 */
function moveHexes(m: Move): HexId[] {
    switch (m.t) {
        case "terraformAndBuild":
        case "upgrade":
        case "placeAnnex": return [m.hex];
        case "specialAction": return m.hex === undefined ? [] : [m.hex];
        case "shipMove": return [m.to];
        case "toolBridge": return [m.a, m.b];
        case "riverCity": return [m.river];
        default: return [];
    }
}

/** 这种行动的指令 */
export function movesOf(legal: Move[], kind: MenuKind): Move[] {
    return legal.filter((m) => menuKind(m) === kind);
}

/** 这种行动可以选哪几格（不重复）。改造并建造按"要改几铲"从少到多排，同样多的按地图顺序 */
export function menuTargets(state: GameState, seat: Seat, legal: Move[], kind: MenuKind): HexId[] {
    if (kind === "faction") return factionActionHexes(state, seat, legal);
    if (kind === "palace") return palaceActionHexes(state, seat, legal);
    const hexes = [...new Set(movesOf(legal, kind).flatMap(moveHexes))];
    if (kind !== "build") return hexes;
    const home = state.players[seat].homeTerrain;
    const need = (h: HexId) => terrainDistance(state.hexes[h].terrain, home);
    return hexes.sort((a, b) => need(a) - need(b));
}

/**
 * 派系行动（民间派系）对着哪几格：指令里只有模块自己认识的参数，格子要去模块列的选法里找（factionActions），
 * 只留引擎认可的（legal 里有的）
 */
function factionActionHexes(state: GameState, seat: Seat, legal: Move[]): HexId[] {
    const listed = (action: string, args: unknown) =>
        legal.some((m) => m.t === "factionAction" && m.action === action && JSON.stringify(m.args) === JSON.stringify(args));
    const hexes = factionActions(state, seat).flatMap((a) =>
        (a.options ?? []).flatMap((o) => (o.hex !== undefined && listed(a.action, o.args) ? [o.hex] : [])));
    return [...new Set(hexes)];
}

function palaceActionHexes(state: GameState, seat: Seat, legal: Move[]): HexId[] {
    const listed = (action: string, args: unknown) =>
        legal.some((m) => m.t === "palaceAction" && m.action === action && JSON.stringify(m.args) === JSON.stringify(args));
    const hexes = palaceActions(state, seat).flatMap((a) =>
        (a.options ?? []).flatMap((o) => (o.hex !== undefined && listed(a.action, o.args) ? [o.hex] : [])));
    return [...new Set(hexes)];
}

/** 现在能研发的创新板块（至少有一种付得起的付法），按展示区的顺序 */
export function innovationTiles(legal: Move[]): InnovationId[] {
    return [...new Set(legal.flatMap((m) => (m.t === "developInnovation" ? [m.tile] : [])))];
}

/** 改造并建造：这一格只能飞过去（宫殿板块 9） */
export function onlyByFlight(legal: Move[], hex: HexId): boolean {
    const here = legal.filter((m) => m.t === "terraformAndBuild" && m.hex === hex);
    return here.length > 0 && here.every((m) => m.t === "terraformAndBuild" && m.flight === true);
}

/** 改造并建造：这一格只能挖隧道过去（鼹鼠） */
export function onlyByTunnel(legal: Move[], hex: HexId): boolean {
    const here = legal.filter((m) => m.t === "terraformAndBuild" && m.hex === hex);
    return here.length > 0 && here.every((m) => m.t === "terraformAndBuild" && m.tunnel === true);
}
