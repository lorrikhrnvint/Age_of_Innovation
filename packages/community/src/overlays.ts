// 民间派系在版图与玩家板上的只读投影（overlays）：
// 统一读取玩家 `ext`（contractVersion >= 106）以及旧存档顶层遗留字段（<= 105 的 `state.beans`、`state.towers`、`hex.seer`、`player.stashed`），
// 供前端绘制与测试读取，避免引擎核心包耦合单个派系的数据结构。
import type { BuildingType, Discipline, GameState, HexId, PlayerState, Seat } from "@aoi/engine/aoi";

/** 版图上的能量豆（武僧的河流豆 + 双子精灵的陆地标记豆，兼容旧存档 state.beans） */
export interface OverlayBean {
    seat: Seat;
    hex: HexId;
    book?: Discipline;
}

/** 河流格上的塔（机械师，兼容旧存档 state.towers） */
export interface OverlayTower {
    seat: Seat;
    hex: HexId;
}

const VALID_BOOKS = new Set<string>(["banking", "law", "engineering", "medicine"]);

/** 这一局版图上所有能量豆（按先 ext 后旧 state.beans 去重合并） */
export function beansOfState(state: GameState): OverlayBean[] {
    const out: OverlayBean[] = [];
    const seen = new Set<string>();
    const push = (bean: OverlayBean) => {
        const key = `${bean.seat}:${bean.hex}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(bean);
    };
    for (const p of state.players) {
        const monk = p.ext?.monkBeans;
        if (Array.isArray(monk)) {
            for (const entry of monk) {
                if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
                const e = entry as Record<string, unknown>;
                if (typeof e.hex !== "string") continue;
                const book = typeof e.book === "string" && VALID_BOOKS.has(e.book) ? (e.book as Discipline) : undefined;
                push({ seat: p.seat, hex: e.hex, ...(book === undefined ? {} : { book }) });
            }
        }
        const twin = p.ext?.twinElf;
        if (twin !== null && typeof twin === "object" && !Array.isArray(twin)) {
            const hexes = (twin as Record<string, unknown>).hexes;
            if (Array.isArray(hexes)) {
                for (const hex of hexes) {
                    if (typeof hex === "string") push({ seat: p.seat, hex });
                }
            }
        }
    }
    for (const b of state.beans ?? []) {
        push({ seat: b.seat, hex: b.hex, ...(b.book === undefined ? {} : { book: b.book }) });
    }
    return out;
}

/** 这一局河流格上所有的塔（先读 ext.mechanicTower，兼容旧存档 state.towers） */
export function towersOfState(state: GameState): OverlayTower[] {
    const out: OverlayTower[] = [];
    const seats = new Set<Seat>();
    for (const p of state.players) {
        const raw = p.ext?.mechanicTower;
        if (typeof raw === "string" && raw.length > 0) {
            seats.add(p.seat);
            out.push({ seat: p.seat, hex: raw });
        }
    }
    for (const t of state.towers ?? []) {
        if (seats.has(t.seat)) continue;
        seats.add(t.seat);
        out.push({ seat: t.seat, hex: t.hex });
    }
    return out;
}

/** 某位玩家的河流塔落在哪一格（没有返回 undefined） */
export function towerHexOfState(state: GameState, seat: Seat): HexId | undefined {
    return towersOfState(state).find((t) => t.seat === seat)?.hex;
}

/** 某一格上放着哪位玩家的占卜师学者（没有返回 undefined） */
export function seerOfHex(state: GameState, hex: HexId): Seat | undefined {
    for (const p of state.players) {
        const list = p.ext?.divinerSeer;
        if (Array.isArray(list) && list.includes(hex)) return p.seat;
    }
    return state.hexes[hex]?.seer;
}

/** 某位玩家在版图上放的占卜师学者都在哪几格 */
export function seerHexesOf(state: GameState, seat: Seat): HexId[] {
    const out = new Set<HexId>();
    const list = state.players[seat]?.ext?.divinerSeer;
    if (Array.isArray(list)) {
        for (const hex of list) if (typeof hex === "string") out.add(hex);
    }
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (h.seer === seat) out.add(hex);
    }
    return [...out].sort();
}

/** 某位玩家放在角色板上的建筑计数（女巫：先读 ext.witchBoard.stashed，兼容旧存档 player.stashed） */
export function stashedBuildingsOf(player: PlayerState): Partial<Record<BuildingType, number>> {
    const raw = player.ext?.witchBoard;
    if (raw !== null && typeof raw === "object" && !Array.isArray(raw)) {
        const stashed = (raw as Record<string, unknown>).stashed;
        if (stashed !== null && typeof stashed === "object" && !Array.isArray(stashed)) {
            const out: Partial<Record<BuildingType, number>> = {};
            for (const [k, v] of Object.entries(stashed)) {
                if (typeof v === "number" && v > 0) out[k as BuildingType] = v;
            }
            return out;
        }
    }
    return player.stashed ? { ...player.stashed } : {};
}
