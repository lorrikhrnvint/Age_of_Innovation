// 主行动"升级建筑"，以及升级成宫殿后的决策"选宫殿板块"。
import { bridgesFor } from "./bridge.js";
import { competencyOptions } from "./competency.js";
import { modified } from "./extension.js";
import { factionOf, swapTowerOptions } from "./faction.js";
import { factionModule } from "./extension.js";
import { UPGRADE_COST, UPGRADE_FROM } from "./constants.js";
import { isAdjacent } from "./map.js";
import { geometryOf } from "./reach.js";
import { palaceBonus } from "./palace.js";
import { addBundles, negateBundle, payResources } from "./resources.js";
import { shipsOf } from "./rules.js";
import { isCoastal } from "./ships.js";
import { canSingleUpgradeHex, structuresOn } from "./stack.js";
import { shipSkillOnShipyard } from "./shipSkills.js";
import { checkMainAction, type Applied } from "./turn.js";
import type {
    BuildingType, Decision, GameEvent, GameState, HexId, PalaceTileId, PlayerState, ResourceBundle, RuleError, Seat,
} from "./types.js";

/** 可以升级成的建筑：UPGRADE_FROM 的键，也就是 "guild" | "school" | "palace" | "university" */
export type UpgradeTarget = keyof typeof UPGRADE_FROM;

/** 升级的费用。工坊升行会时，旁边有别人的建筑就便宜一些；登记的派系（M7-1）可以改 */
export function upgradeCost(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget, second?: UpgradeTarget): ResourceBundle {
    const player = state.players[seat];
    if (second !== undefined) {
        // 双筑人：一格两座一起升，两座各自走一遍费用修正后合起来
        const c1 = modified("upgradeCost", player, standardUpgradeCost(state, seat, hex, to), { state, player, hex, to });
        const c2 = modified("upgradeCost", player, standardUpgradeCost(state, seat, hex, second), { state, player, hex, to: second });
        return addBundles(c1, c2);
    }
    return modified("upgradeCost", player, standardUpgradeCost(state, seat, hex, to), { state, player, hex, to });
}

/**
 * 双筑人：这一格上能同时升的两座。两座必须是同一个人的同一种建筑、都不是中立；
 * 路线按卡面：2 工坊 → 2 行会；2 行会 → 2 学校，或者 1 学校 + 1 宫殿（以后这一格的学校不能再升）
 */
function stackedFrom(state: GameState, seat: Seat, hex: HexId): BuildingType | null {
    const h = state.hexes[hex];
    if (h === undefined || h.structure === null || h.second === undefined) return null;
    if (factionModule(state.players[seat].faction)?.stackedUpgrade !== true) return null;
    const a = h.structure;
    const b = h.second;
    if (a.owner !== seat || b.owner !== seat || a.neutral || b.neutral) return null;
    return a.type === b.type && (a.type === "workshop" || a.type === "guild") ? a.type : null;
}

/** 双筑人：两座一起升的目标对不对（工坊两座只能一起升成两个行会；行会两座能升成两个学校或者学校 + 宫殿） */
export type StackedTarget = "guild" | "school" | "palace";

export function stackedUpgradeTargets(state: GameState, seat: Seat, hex: HexId): [StackedTarget, StackedTarget][] {
    const from = stackedFrom(state, seat, hex);
    if (from === "workshop") return [["guild", "guild"]];
    if (from === "guild") return [["school", "school"], ["school", "palace"], ["palace", "school"]];
    return [];
}

/** 双筑人：一格两座一起升的检查。两座的目标都得在 stackedUpgradeTargets 里，规划板上的两座都够，钱也够 */
function validateStackedUpgrade(state: GameState, seat: Seat, hex: HexId, to: StackedTarget, second: StackedTarget): RuleError | null {
    const pairs = stackedUpgradeTargets(state, seat, hex);
    if (!pairs.some(([a, b]) => a === to && b === second)) return "cannot-upgrade";
    const p = state.players[seat];
    const from = state.hexes[hex].structure!.type;
    if (!modified("canUpgrade", p, true, { state, player: p, hex, from, to })
        || !modified("canUpgrade", p, true, { state, player: p, hex, from, to: second })) {
        return "cannot-upgrade";
    }
    if (to === second) {
        if ((p.buildingsLeft[to] ?? 0) < 2) return "limit-reached";
    } else if ((p.buildingsLeft[to] ?? 0) < 1 || (p.buildingsLeft[second] ?? 0) < 1) {
        return "limit-reached";
    }
    if (payResources(p, upgradeCost(state, seat, hex, to, second)) === null) return "insufficient-resources";
    return null;
}

/** 双筑人：一格两座一起升。调用前先用 validateUpgrade 检查 */
function applyStackedUpgrade(state: GameState, seat: Seat, hex: HexId, to: StackedTarget, second: StackedTarget): Applied {
    const p = state.players[seat];
    const h = state.hexes[hex];
    const from = h.structure!.type as BuildingType;
    const cost = upgradeCost(state, seat, hex, to, second);
    const paid = payResources(p, cost)!;
    const left = { ...paid.buildingsLeft, [from]: paid.buildingsLeft[from] + 2 };
    left[to] = left[to] - 1;
    left[second] = left[second] - 1;
    const player: PlayerState = { ...paid, buildingsLeft: left };
    const pending: Decision[] = [...state.pending];
    if ((to === "palace" || second === "palace") && p.palaceTile === null) {
        pending.push({ id: `palaceTile-${state.version}`, seat, kind: "palaceTile", options: state.board.palaceTilesAvailable });
    }
    // 每升出一所学校各选一张能力板块（两所就是两次）
    const schools = [to, second].filter((t) => t === "school").length;
    for (let i = 0; i < schools; i += 1) {
        const options = competencyOptions(state, seat);
        if (options.length > 0) pending.push({ id: `competency-${state.version}${i === 0 ? "" : `-${i + 1}`}`, seat, kind: "competency", options });
    }
    const turn = state.turn!;
    const upgraded: GameState = {
        ...state,
        hexes: {
            ...state.hexes,
            [hex]: { ...h, structure: { ...h.structure!, type: to }, second: { ...h.second!, type: second } },
        },
        players: state.players.map((q) => (q.seat === seat ? player : q)),
        pending,
        // 两座各算一次升级行动：builtHexes 记两次，回合结束时邻居能吸两次能量
        turn: { ...turn, mainActionDone: true, builtHexes: [...turn.builtHexes, hex, hex] },
    };
    const events: GameEvent[] = [
        { type: "upgraded", seat, hex, from, to },
        { type: "upgraded", seat, hex, from, to: second },
        { type: "resources", seat, delta: negateBundle(cost), reason: "upgrade" },
    ];
    if ((to === "palace" || second === "palace") && p.palaceTile !== null) {
        const bonus = palaceBonus(upgraded, seat);
        return { state: bonus.state, events: [...events, ...bonus.events] };
    }
    return { state: upgraded, events };
}

/** 规划板上印的升级费用 */
function standardUpgradeCost(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget): ResourceBundle {
    if (to !== "guild") return UPGRADE_COST[to];
    const geo = geometryOf(state);
    const bridges = bridgesFor(state, seat, geo);
    const neighbor = Object.entries(state.hexes).some(
        ([id, h]) => structuresOn(h).some((s) => s.owner !== seat) && isAdjacent(geo, bridges, id, hex),
    );
    return neighbor ? UPGRADE_COST.guildWithNeighbor : UPGRADE_COST.guild;
}

export function validateUpgrade(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget, second?: StackedTarget): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const s = state.hexes[hex]?.structure;
    if (s === undefined || s === null || s.owner !== seat) return "no-own-building";
    // 双筑人：一格两座一起升（两座都是自己的同类建筑时才行）
    if (second !== undefined) return validateStackedUpgrade(state, seat, hex, to as StackedTarget, second);
    // 拆过的格子（改造家、小人族、双筑人建出来的两座）只有双筑人能一起升（second 那条），单升一律不行；
    // 探险家的外派工坊本身不能升，但坐在别人建筑同一格上时不挡那一格的主建筑升级
    if (!canSingleUpgradeHex(state.hexes[hex])) return "cannot-upgrade";
    const p = state.players[seat];
    // 船厂是船扩的建筑，且规则书规定只有沿河的行会才能升级为船厂（非沿河行会不能升船厂）
    if (to === "shipyard" && (!shipsOf(state) || !isCoastal(state, hex))) return "cannot-upgrade";
    // 能不能这样升：中立建筑不能升，只能沿着升级路线升；登记的派系（M7-1）可以改
    const allowed = modified("canUpgrade", p, !s.neutral && s.type === UPGRADE_FROM[to], { state, player: p, hex, from: s.type, to });
    if (!allowed) return "cannot-upgrade";
    if (p.buildingsLeft[to] === 0) return "limit-reached";
    if (payResources(p, upgradeCost(state, seat, hex, to)) === null) return "insufficient-resources";
    return null;
}

/**
 * 升级：新建筑从规划板上拿走，旧建筑放回规划板。调用前先用 validateUpgrade 检查。
 * 升级成宫殿时，还没有宫殿板块的人（固定组合开局）要选一个；已经有宫殿板块的人（轮抽开局）马上拿建宫殿的奖励。
 * 升级成学校、大学时，选一张能力板块。奥马尔（DIY）升级成大学时，接着问要不要把塔和行会对调。
 */
export function applyUpgrade(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget, second?: StackedTarget): Applied {
    if (second !== undefined) return applyStackedUpgrade(state, seat, hex, to as StackedTarget, second);
    const p = state.players[seat];
    const h = state.hexes[hex];
    const from = h.structure!.type as BuildingType;
    const cost = upgradeCost(state, seat, hex, to);
    const paid = payResources(p, cost)!;
    const player: PlayerState = {
        ...paid,
        buildingsLeft: { ...paid.buildingsLeft, [to]: paid.buildingsLeft[to] - 1, [from]: paid.buildingsLeft[from] + 1 },
    };

    const pending: Decision[] = [...state.pending];
    if (to === "palace" && p.palaceTile === null) {
        pending.push({ id: `palaceTile-${state.version}`, seat, kind: "palaceTile", options: state.board.palaceTilesAvailable });
    }
    if (to === "school" || to === "university") {
        const options = competencyOptions(state, seat);
        if (options.length > 0) pending.push({ id: `competency-${state.version}`, seat, kind: "competency", options });
    }
    if (to === "university" && factionOf(state, seat).swapTowerOnUniversity === true && swapTowerOptions(state, seat).length > 0) {
        pending.push({ id: `swapTower-${state.version}`, seat, kind: "swapTower" });
    }
    const turn = state.turn!;
    const upgraded: GameState = {
        ...state,
        hexes: { ...state.hexes, [hex]: { ...h, structure: { ...h.structure!, type: to } } },
        players: state.players.map((q) => (q.seat === seat ? player : q)),
        pending,
        turn: { ...turn, mainActionDone: true, builtHexes: [...turn.builtHexes, hex] },
    };
    const events: GameEvent[] = [
        { type: "upgraded", seat, hex, from, to },
        { type: "resources", seat, delta: negateBundle(cost), reason: "upgrade" },
    ];
    if (to !== "palace") {
        // 船扩：建好船厂的那一瞬间发一次船厂技能板块上的"1x"奖励（一次性帆船照通常规则放在自己任意码头旁的河格）
        if (to === "shipyard") {
            const skill = shipSkillOnShipyard(upgraded, seat, hex);
            return { state: skill.state, events: [...events, ...skill.events] };
        }
        return { state: upgraded, events };
    }
    if (p.palaceTile === null) return { state: upgraded, events };
    const bonus = palaceBonus(upgraded, seat);
    return { state: bonus.state, events: [...events, ...bonus.events] };
}

// ---------- 决策：选宫殿板块 ----------

export function validatePalaceTile(state: GameState, seat: Seat, tile: PalaceTileId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "palaceTile") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(tile)) return "invalid-choice";
    return null;
}

/** 选宫殿板块：归这位玩家，从场上拿走，马上拿建宫殿的奖励。调用前先用 validatePalaceTile 检查 */
export function applyPalaceTile(state: GameState, seat: Seat, tile: PalaceTileId): Applied {
    const players = state.players.map((p) => (p.seat === seat ? { ...p, palaceTile: tile } : p));
    const palaceTilesAvailable = state.board.palaceTilesAvailable.filter((t) => t !== tile);
    const taken: GameState = { ...state, players, board: { ...state.board, palaceTilesAvailable }, pending: state.pending.slice(1) };
    const bonus = palaceBonus(taken, seat);
    return { state: bonus.state, events: [{ type: "tileTaken", seat, tile: String(tile), kind: "palace" }, ...bonus.events] };
}