// 主行动"升级建筑"，以及升级成宫殿后的决策"选宫殿板块"。
import { competencyOptions } from "./competency.js";
import { modified } from "./extension.js";
import { factionOf, swapTowerOptions } from "./faction.js";
import { UPGRADE_COST, UPGRADE_FROM } from "./constants.js";
import { isAdjacent } from "./map.js";
import { geometryOf } from "./reach.js";
import { palaceBonus } from "./palace.js";
import { negateBundle, payResources } from "./resources.js";
import { shipsOf } from "./rules.js";
import { isCoastal } from "./ships.js";
import { isStacked } from "./stack.js";
import { shipSkillOnShipyard } from "./shipSkills.js";
import { checkMainAction, type Applied } from "./turn.js";
import type {
    BuildingType, Decision, GameEvent, GameState, HexId, PalaceTileId, PlayerState, ResourceBundle, RuleError, Seat,
} from "./types.js";

/** 可以升级成的建筑：UPGRADE_FROM 的键，也就是 "guild" | "school" | "palace" | "university" */
export type UpgradeTarget = keyof typeof UPGRADE_FROM;

/** 升级的费用。工坊升行会时，旁边有别人的建筑就便宜一些；登记的派系（M7-1）可以改 */
export function upgradeCost(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget): ResourceBundle {
    const player = state.players[seat];
    return modified("upgradeCost", player, standardUpgradeCost(state, seat, hex, to), { state, player, hex, to });
}

/** 规划板上印的升级费用 */
function standardUpgradeCost(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget): ResourceBundle {
    if (to !== "guild") return UPGRADE_COST[to];
    const geo = geometryOf(state);
    const neighbor = Object.entries(state.hexes).some(
        ([id, h]) => h.structure !== null && h.structure.owner !== seat && isAdjacent(geo, state.bridges, id, hex),
    );
    return neighbor ? UPGRADE_COST.guildWithNeighbor : UPGRADE_COST.guild;
}

export function validateUpgrade(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const s = state.hexes[hex]?.structure;
    if (s === undefined || s === null || s.owner !== seat) return "no-own-building";
    // 拆过的格子（改造家）永久不能升级：两座都在这一格上
    if (state.hexes[hex] !== undefined && isStacked(state.hexes[hex])) return "cannot-upgrade";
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
export function applyUpgrade(state: GameState, seat: Seat, hex: HexId, to: UpgradeTarget): Applied {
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
        // 船扩：建好船厂的那一瞬间发一次船厂技能板块上的"1x"奖励（一次性帆船必须放在与该船厂相邻的河格）
        if (to === "shipyard") {
            const skill = shipSkillOnShipyard(upgraded, seat, hex);
            return { state: skill.state, events: [...events, ...skill.events] };
        }
        return { state: upgraded, events };
    }
    const bonus = palaceBonus(upgraded, seat); // 还没有宫殿板块时什么都不做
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