// 船厂面板（船扩"帆船与贸易"）第二部分：上半部分船运提示面板上的 6 项"箱子兑换"。
// 规则：回合开始时（做主行动之前）能且只能从 6 项里选一项做一次，不占用主行动，也不放叉。
//  1) 2 箱 → 4 点能量
//  2) 3 箱 → 1 工具 + 1 门任选学科前进 1 级（另排一个"选学科"的决策）
//  3) 4 箱 → 拿掉一处"船只移动"上的叉（81 版起不再给帆船：船厂面板下方那块八边形、回合奖励板块
//     "船只+移动"、25 号创新板块三处，挑一处；另排一个"清哪一处"的决策）
//  4) 5 箱 → 1 把铲子 + 1 本任选学科的书（另排"选书颜色""用铲子"两个决策）；
//     使用这把铲子直接算作本回合的"改造并建造"主行动（可付工具补铲、可建工坊）
//  5) 6 箱 → 1 学者 + 6 金币
//  6) 12 箱 → 1 块能力板块（另排"选能力板块"的决策）
import { BOX_MAX } from "./constants.js";
import { competencyOptions } from "./competency.js";
import { bonusTileDef } from "./content/bonusTiles.js";
import { bonusTilesOf } from "./extension.js";
import { innovationDef } from "./content/innovations.js";
import { canGetShip, dockRiverHexes } from "./docks.js";
import { gainPowerFor } from "./power.js";
import { gainResources } from "./resources.js";
import { shipsOf } from "./rules.js";
import { SHIP_MOVE_SOURCE } from "./ships.js";
import { checkMainAction, type Applied } from "./turn.js";
import { CONTRACT_VERSION, type Decision, type GameEvent, type GameState, type PlayerState, type ResourceBundle, type RuleError, type Seat, type ShipOption } from "./types.js";

/** 6 项兑换：要付几个箱子、换来什么（text 给按钮和日志用） */
export const SHIP_EXCHANGES: Record<ShipOption, { boxes: number; text: string }> = {
    1: { boxes: 2, text: "4 点能量" },
    2: { boxes: 3, text: "1 工具 + 1 门任选学科前进 1 级" },
    3: { boxes: 4, text: "拿掉一处船只移动上的叉" },
    4: { boxes: 5, text: "1 把铲子 + 1 本任选学科的书" },
    5: { boxes: 6, text: "1 学者 + 6 金币" },
    6: { boxes: 12, text: "1 块能力板块" },
};

/** 6 项按面板上的顺序（第三行左边是 2 箱，所以按钮的排法另定，这里只管顺序） */
export const SHIP_OPTION_IDS: ShipOption[] = [1, 2, 3, 4, 5, 6];

/** 这一项是不是已经做进引擎了（六项都做了） */
export function shipOptionReady(option: ShipOption): boolean {
    return option >= 1 && option <= 6;
}

/** 82 版起第 3 项（4 箱）只拿叉、不再给帆船 */
export function clearXOnly(state: GameState): boolean {
    return (state.contractVersion ?? CONTRACT_VERSION) >= 82;
}

/** 84~87 版老存档兼容：仅重置航运面板的「船只移动」（直接清叉）；88 版起恢复允许选择其他板件提供的船只移动上的叉 */
function onlyResetShipyardMove(state: GameState): boolean {
    const cv = state.contractVersion ?? CONTRACT_VERSION;
    return cv >= 84 && cv < 88;
}

/**
 * 现在盖着叉、可以用 4 箱拿掉的那几处"船只移动"：
 *  - 88 版起与 82~83 版：含 "shipyard"（航运面板下方）、"bonus:shipMoveBonus"（回合奖励板）、"innovation:tradeFleet"（25 号创新板）
 *  - 84~87 版老存档兼容：仅限 "shipyard"
 * 额外公共行动条上"4 能量做一次船只移动"不记在 specialsUsed 里，永远不会出现在这里
 */
export function shipMoveXSources(state: GameState, seat: Seat): string[] {
    const p = state.players[seat];
    if (onlyResetShipyardMove(state)) {
        return p.specialsUsed.includes(SHIP_MOVE_SOURCE) ? [SHIP_MOVE_SOURCE] : [];
    }
    const sources: string[] = [];
    if (p.specialsUsed.includes(SHIP_MOVE_SOURCE)) sources.push(SHIP_MOVE_SOURCE);
    for (const tile of new Set(bonusTilesOf(p))) {
        if (bonusTileDef(tile, state.options).special === "shipMove" && p.specialsUsed.includes(`bonus:${tile}`)) {
            sources.push(`bonus:${tile}`);
        }
    }
    for (const i of p.innovations) {
        if (innovationDef(i, state.options).special?.shipMove === true && p.specialsUsed.includes(`innovation:${i}`)) {
            sources.push(`innovation:${i}`);
        }
    }
    return sources;
}

/**
 * 80 版及更早的第 3 项（4 箱）二选一，现在哪几种做法能选：
 *  - "ship"：供应堆里还有帆船、版图上有自己的码头或船坞、码头旁边有河流格（下水的地方）
 *  - "clearX"：船厂面板下方"船只移动"上盖着叉（这一轮已经做过这个特殊行动）
 * 两个都做不了就返回空数组
 */
export function shipExchangePicks(state: GameState, seat: Seat): ("ship" | "clearX")[] {
    const p = state.players[seat];
    const picks: ("ship" | "clearX")[] = [];
    if ((p.ships ?? 0) > 0 && canGetShip(state, seat) && dockRiverHexes(state, seat).length > 0) picks.push("ship");
    if (p.specialsUsed.includes(SHIP_MOVE_SOURCE)) picks.push("clearX");
    return picks;
}

export function validateShipExchange(state: GameState, seat: Seat, option: ShipOption, pick?: "ship" | "clearX"): RuleError | null {
    // 船厂兑换是船扩的内容：没开船扩的局一项也做不了（这时玩家手上也没有箱子）
    if (!shipsOf(state)) return "bad-move";
    const def = SHIP_EXCHANGES[option];
    if (def === undefined) return "bad-move";
    // 回合开始时、做主行动之前：轮到这个人、没有待处理的决策、主行动还没做（规则书：所有交易点兑换都在执行主要行动之前）
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (state.turn!.shipExchangeUsed === true) return "limit-reached";
    if (!shipOptionReady(option)) return "not-implemented";
    const p = state.players[seat];
    if ((p.boxes ?? 0) < def.boxes) return "insufficient-resources";
    if (option === 3) {
        if (clearXOnly(state)) {
            // 81 版起：只能拿叉，不能写 pick；而且现在得有一处戴着叉
            if (pick !== undefined) return "bad-move";
            if (shipMoveXSources(state, seat).length === 0) return "bad-move";
        } else {
            // 80 版及更早：二选一必须写清选哪个做法，而且那个做法现在能做
            if (pick === undefined) return "bad-move";
            if (!shipExchangePicks(state, seat).includes(pick)) return "bad-move";
        }
    } else if (pick !== undefined) {
        return "bad-move";
    }
    // 12 箱换能力板块：展示区一块能拿的都没有了，做不了
    if (option === 6 && competencyOptions(state, seat).length === 0) return "tile-unavailable";
    return null;
}

/**
 * 做一项兑换：先扣箱子，再发东西，需要选的排成决策（选学科、选书、选能力板块、用铲子）。
 * 调用前先用 validateShipExchange 检查
 */
export function applyShipExchange(state: GameState, seat: Seat, option: ShipOption, pick?: "ship" | "clearX"): Applied {
    const def = SHIP_EXCHANGES[option];
    const p = state.players[seat];
    let player: PlayerState = { ...p, boxes: Math.max(0, Math.min((p.boxes ?? 0) - def.boxes, BOX_MAX)) };
    const events: GameEvent[] = [{ type: "resources", seat, delta: { boxes: -def.boxes }, reason: "shipExchange" }];
    const decisions: Decision[] = [];
    const id = (what: string) => `ship-${option}-${state.version}-${seat}-${what}`;
    const gain = (bundle: ResourceBundle, delta: ResourceBundle = bundle) => {
        player = gainResources(player, bundle).player;
        events.push({ type: "resources", seat, delta, reason: "shipExchange" });
    };

    switch (option) {
        case 1: {
            // 4 点能量：按能量碗的规则流动，碗装满了的部分作废（事件里写真正拿到的）
            const before = player.power[0] + player.power[1] + player.power[2];
            player = gainPowerFor(player, 4);
            const gained = player.power[0] + player.power[1] + player.power[2] - before;
            if (gained > 0) events.push({ type: "resources", seat, delta: { power: gained }, reason: "shipExchange" });
            break;
        }
        case 2:
            gain({ tools: 1 });
            decisions.push({ id: id("level"), seat, kind: "scienceLevels", levels: 1 });
            break;
        case 3:
            if (onlyResetShipyardMove(state)) {
                // 84~87 版老存档兼容：仅重置航运面板的"移动帆船"特殊行动，直接清掉该叉
                player = { ...player, specialsUsed: player.specialsUsed.filter((s) => s !== SHIP_MOVE_SOURCE) };
            } else if (clearXOnly(state)) {
                // 88 版起：只有 1 处船只移动盖着叉时直接清掉；2 处及以上时排 clearShipMoveX 决策由玩家挑
                // 82~83 版老存档兼容：总是排 clearShipMoveX 决策
                const sources = shipMoveXSources(state, seat);
                if ((state.contractVersion ?? CONTRACT_VERSION) >= 88 && sources.length === 1) {
                    player = { ...player, specialsUsed: player.specialsUsed.filter((s) => s !== sources[0]) };
                } else {
                    decisions.push({ id: id("clearX"), seat, kind: "clearShipMoveX", options: sources });
                }
            } else if (pick === "clearX") {
                // 80 版及更早：拿掉船厂面板下方"船只移动"上的叉（这一轮又能做一次这个特殊行动）
                player = { ...player, specialsUsed: player.specialsUsed.filter((s) => s !== SHIP_MOVE_SOURCE) };
            } else {
                // 80 版及更早：拿 1 艘帆船，船在"选哪个河格下水"的决策里才真正落到地图上
                decisions.push({ id: id("ship"), seat, kind: "shipPlace", options: dockRiverHexes(state, seat) });
            }
            break;
        case 4: {
            // 1 把铲子 + 1 本任选学科的书：书另排选颜色；使用这把铲子直接算作本回合的"改造并建造"主行动（可补铲、可建工坊）
            decisions.push({ id: id("books"), seat, kind: "bookColor", count: 1 });
            decisions.push({ id: id("spade"), seat, kind: "spades", spades: 1, canBuild: true });
            break;
        }
        case 5: {
            // 学者从个人供应区拿，供应区空了就拿不到
            const scholars = Math.min(1, player.scholarsInSupply);
            gain({ scholars: 1, coins: 6 }, { scholars, coins: 6 });
            break;
        }
        case 6:
            decisions.push({ id: id("competency"), seat, kind: "competency", options: competencyOptions(state, seat) });
            break;
        default:
            break;
    }

    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending: decisions.length === 0 ? state.pending : [...decisions, ...state.pending],
            turn: {
                ...state.turn!,
                shipExchangeUsed: true,
                ...(option === 4 ? { mainActionDone: true } : {}),
            },
        },
        events,
    };
}

/**
 * 81 版起：4 箱拿掉一处"船只移动"上的叉（船厂面板下方、回合奖励板块、25 号创新板块，挑一处）。
 * 拿掉以后这一轮又能做一次那个特殊行动（主行动已经用掉也能做，见 shipMoveGate）
 */
export function validateClearShipMoveX(state: GameState, seat: Seat, source: string): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "clearShipMoveX") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(source)) return "invalid-choice";
    return shipMoveXSources(state, seat).includes(source) ? null : "bad-move";
}

export function applyClearShipMoveX(state: GameState, seat: Seat, source: string): Applied {
    const p = state.players[seat];
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat
                ? { ...p, specialsUsed: p.specialsUsed.filter((s) => s !== source) }
                : q)),
            pending: state.pending.slice(1),
        },
        events: [],
    };
}
