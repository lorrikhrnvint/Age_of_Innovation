// 时间旅行（过去与未来扩展）。
//  - 来源：回合奖励板块"时间旅行"的特殊行动、能力板块"时间旅行、能量、工具"。拿到时排一个 chrono 决策，马上放
//  - 放在"未开发"的格子上：没有建筑、也没有时间旅行板块；要在自己的建筑或自己的时间旅行板块的可达范围内（含航行）
//  - 从自己的供应区拿 1 个学者放在上面（scholarsInSupply − 1），供应区没有学者就放不了；公共储备一共 9 个
//  - 放下不算建造：不吸能、不让别人吸能、不算组城、不算建筑数
//  - 放着时别人不能在这格改造、建造、放中立建筑、放时间旅行板块；放的人自己可以
//  - 放的人以后在这格建了建筑（改造并建造、免费铲子、中立建筑……）：板块拿走，学者回到手上（不回供应区）
//  - 可达范围、建桥、终局区域计分都把它当起点 / 连接点；终局每个还在版图上的扣 5 分
// 版图上一个能放的格子都没有（或者没有学者、板块用完了）时，可以跳过不放。
import { CHRONO_PENALTY, CHRONO_TOTAL } from "./constants.js";
import { innovationDef } from "./content/innovations.js";
import { isHexLocked } from "./extension.js";
import { chronoHexesOf, isInReach } from "./reach.js";
import { gainResources } from "./resources.js";
import { structuresOn } from "./stack.js";
import type { Applied } from "./turn.js";
import { CONTRACT_VERSION, type Decision, type GameEvent, type GameState, type HexId, type RuleError, type Seat } from "./types.js";

/** 公共储备里还剩几个时间旅行板块：9 个减去版图上放着的 */
export function chronoLeft(state: GameState): number {
    return CHRONO_TOTAL - Object.values(state.hexes).filter((h) => h.chrono !== undefined).length;
}

/**
 * seat 能不能在 hex 上改造、建造：不能有建筑，也不能有别人的时间旅行板块（自己的可以）。
 * 能的话返回 null，不能返回 "hex-occupied"；不存在的格子由调用的地方自己查
 */
export function occupiedError(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const h = state.hexes[hex];
    if (h.structure !== null) return "hex-occupied";
    if (h.chrono !== undefined && h.chrono !== seat) return "hex-occupied";
    if (h.travel !== undefined && h.travel !== seat) return "hex-occupied";
    if (isHexLocked(state, hex)) return "hex-occupied";
    return null;
}

/** 拿到一个时间旅行板块：排一个放板块的决策 */
export function chronoDecision(id: string, seat: Seat): Decision {
    return { id, seat, kind: "chrono" };
}

/** 不管哪一格，先看能不能放：储备里还有板块，供应区还有学者 */
function chronoSupplyError(state: GameState, seat: Seat): RuleError | null {
    if (chronoLeft(state) < 1) return "tile-unavailable";
    if (state.players[seat].scholarsInSupply < 1) return "insufficient-resources";
    return null;
}

/** 在 hex 放时间旅行板块的检查（不看决策队列） */
function placeError(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move"; // 不存在的格子，或者是河流
    if (h.structure !== null || h.chrono !== undefined || h.travel !== undefined || isHexLocked(state, hex)) return "hex-occupied";
    if (!isInReach(state, seat, hex)) return "not-in-reach";
    return chronoSupplyError(state, seat);
}

/** seat 现在能放时间旅行板块的所有格子 */
export function chronoOptions(state: GameState, seat: Seat): HexId[] {
    if (chronoSupplyError(state, seat) !== null) return [];
    return Object.keys(state.hexes).filter((hex) => placeError(state, seat, hex) === null).sort();
}

// ---------- 决策：放时间旅行板块 ----------

export function validateChrono(state: GameState, seat: Seat, hex: HexId | null): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "chrono") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (hex === null) return chronoOptions(state, seat).length === 0 ? null : "invalid-choice"; // 有能放的格子就不能跳过
    return placeError(state, seat, hex);
}

/** 放下时间旅行板块（hex 为 null：跳过），决策移出队列。调用前先用 validateChrono 检查 */
export function applyChrono(state: GameState, seat: Seat, hex: HexId | null): Applied {
    const pending = state.pending.slice(1);
    if (hex === null) return { state: { ...state, pending }, events: [] };
    const p = state.players[seat];
    return {
        state: {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...state.hexes[hex], chrono: seat } },
            players: state.players.map((q) => (q.seat === seat ? { ...p, scholarsInSupply: p.scholarsInSupply - 1 } : q)),
            pending,
        },
        events: [{ type: "chronoPlaced", seat, hex }],
    };
}

/**
 * 一步指令执行完以后：执行前放着时间旅行板块、现在建了建筑的格子，板块拿走，学者回到放的人手上。
 * 拆城扩 35「时间旅行」（106 版起）：若持有该创新板块且在自己的时间旅行板块格上建出了工坊（含白色工坊），
 * 额外得 1 分 + 1 本任选颜色的书。
 * 统一在 applyMove 里做，这样不管用哪种方式建的（改造并建造、免费铲子、中立建筑、放建筑……）都不会漏
 */
export function resolveChronos(before: GameState, after: GameState): Applied {
    const events: GameEvent[] = [];
    const pending: Decision[] = [];
    let hexes = after.hexes;
    let players = after.players;
    const v106 = (after.contractVersion ?? CONTRACT_VERSION) >= 106;
    for (const [hex, h] of Object.entries(before.hexes)) {
        if (h.chrono === undefined) continue;
        const now = hexes[hex];
        if (now.structure === null) continue;
        const owner = h.chrono;
        // 只去掉时间旅行板块这一项，别的照留（第二座建筑 second、登记派系放的 ext 都不能丢）
        const { chrono: _placed, ...rest } = now;
        hexes = { ...hexes, [hex]: rest };
        players = players.map((p) => (p.seat === owner ? { ...p, scholars: p.scholars + 1 } : p));
        events.push({ type: "chronoResolved", seat: owner, hex });
        // 创新板块的「时间旅行格建工坊奖励」（如时间旅行创新板块：额外得 1 分 + 1 本任选颜色的书）
        if (v106 && structuresOn(now).some((s) => s.type === "workshop" && s.owner === owner)) {
            for (const inn of players[owner].innovations) {
                const bonus = innovationDef(inn, after.options)?.chronoWorkshopBonus;
                if (bonus === undefined) continue;
                const gained = gainResources(players[owner], bonus);
                players = players.map((p) => (p.seat === owner ? gained.player : p));
                if (gained.bookChoices > 0) {
                    pending.push({ id: `timeTravel-${hex}-${after.version}`, seat: owner, kind: "bookColor", count: gained.bookChoices });
                }
                events.push({ type: "resources", seat: owner, delta: bonus, reason: "timeTravel" });
            }
        }
    }
    if (events.length === 0) return { state: after, events };
    return {
        state: { ...after, hexes, players, ...(pending.length > 0 ? { pending: [...pending, ...after.pending] } : {}) },
        events,
    };
}

/** 终局扣分：版图上每个还放着自己学者的时间旅行板块扣 5 分（返回正数，算分时减掉） */
export function chronoPenalty(state: GameState, seat: Seat): number {
    return chronoHexesOf(state, seat).length * CHRONO_PENALTY;
}
