// 主行动"能量行动"：花碗 III 里的能量，做行动板上的 6 个能量行动之一。
// 行动格大家共用，每一格每轮只能用一次（用过的盖一个 X，下一轮开始时拿掉）。
// 只要能量够就能做，拿到的效果可以放弃：学者拿完了就拿不到，铲子、建桥的决策可以选放弃。
// 船扩另外在主版图下面加了 3 个公共行动，花 4 能量：建一座桥（可以架在陆地上）、获得 1 艘帆船、做一次船只移动。
// 它们和上面 6 个一格一轮一次，盖 X 的规则完全一样。
// 魔术师：少花 1 能量，另外得分（M3-5）；DIY 版还有特殊行动，可以做一格已经有人做过的（机械人 DIY 也有，见 hasOccupiedSpecial）。
import { POWER_ACTION_COST, REBUILD_POWER_ACTIONS, SHIP_POWER_ACTIONS } from "./constants.js";
import { publicActionCoins } from "./content/competencies.js";
import { publicActionBonusOf } from "./content/bonusTiles.js";
import { competencyOptions } from "./competency.js";
import { modified } from "./extension.js";
import { factionOf } from "./faction.js";
import { addBundles, gainResources, payResources } from "./resources.js";
import { rebuildOf, shipsOf } from "./rules.js";
import { shipDecisions, shipGainError } from "./shipSkills.js";
import { advanceTrackFree } from "./tracks.js";
import { checkMainAction, type Applied } from "./turn.js";
import { CONTRACT_VERSION, type Decision, type GameEvent, type GameState, type PowerActionId, type ResourceBundle, type RuleError, type Seat, type TurnInfo } from "./types.js";

/** 有没有"做一个这轮已经有人做过的行动"的派系特殊行动：魔术师（DIY，能量行动）、机械人（DIY，书本行动和能量行动） */
export function hasOccupiedSpecial(state: GameState, seat: Seat, kind: "power" | "book"): boolean {
    const def = factionOf(state, seat);
    if (def.occupiedActions === true) return true;
    return kind === "power" && def.powerAction?.anyOccupied === true;
}

/**
 * 做已经有人做过的行动（派系特殊行动）的通用检查：有这个能力、这一格确实已经有人做过、这轮还没用过派系特殊行动（"faction"）。
 * 魔术师、机械人一轮只有一次，能量行动、书本行动合起来算
 */
export function occupiedSpecialError(state: GameState, seat: Seat, kind: "power" | "book", taken: boolean): RuleError | null {
    if (!hasOccupiedSpecial(state, seat, kind)) return "bad-move";
    if (!taken) return "bad-move"; // 没人做过，直接做就行
    if (state.players[seat].specialsUsed.includes("faction")) return "action-taken";
    return null;
}

/** 直接拿资源的 3 个能量行动。另外 3 个（建桥、1 铲、2 铲）要再排一个决策，让玩家选用在哪 */
const POWER_ACTION_GAIN: Partial<Record<PowerActionId, ResourceBundle>> = {
    scholar: { scholars: 1 },
    tools2: { tools: 2 },
    coins7: { coins: 7 },
};

/**
 * seat 做 id 这个能量行动要花几能量：行动格上印的，魔术师少花 1。
 * 还有魔术师做一次能得几分（不是魔术师是 0）
 */
export function powerActionCost(state: GameState, seat: Seat, id: PowerActionId): { power: number; vp: number } {
    const ability = factionOf(state, seat).powerAction;
    const base = ability === undefined
        ? { power: POWER_ACTION_COST[id], vp: 0 }
        : { power: Math.max(0, POWER_ACTION_COST[id] - ability.discount), vp: ability.vp[state.options.playerCount] ?? 0 };
    const player = state.players[seat];
    return modified("powerActionCost", player, base, { state, player, id }); // 登记的派系（M7-1）可以改
}

/**
 * occupied 为真：魔术师、机械人（DIY）的特殊行动，做一个这轮已经有人做过的能量行动。
 * 要有这个能力、这轮还没用过特殊行动（"faction"），而且这一格确实已经有人做过。
 * pay 是 "coins"：改用金币付（派系数值表的 powerActionCoins，通灵者 pyc）。要有这个能力，付的金币数和要花的能量数一样；不写就是付能量
 */
export function validatePowerAction(state: GameState, seat: Seat, id: PowerActionId, occupied = false, pay?: "coins"): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (!Object.hasOwn(POWER_ACTION_COST, id)) return "bad-move"; // 不用 in：in 会把 "toString" 这种也算进去
    // 4 能量建桥 / 获得 1 艘帆船 / 做一次船只移动是船扩加的三格：没开船扩的局这一条上只有基础的 7 格
    if (SHIP_POWER_ACTIONS.includes(id) && !shipsOf(state)) return "bad-move";
    // 拆城扩另外加的 3 格（4 能量陆桥 / 6 能量航行 +1 / 6 能量退学者拿能力板）：没开这一项的局不存在
    if (REBUILD_POWER_ACTIONS.includes(id) && !rebuildOf(state)) return "bad-move";
    const taken = state.board.powerActionsUsed.includes(id);
    if (occupied) {
        const error = occupiedSpecialError(state, seat, "power", taken);
        if (error !== null) return error;
    } else if (taken) {
        return "action-taken";
    }
    if (id === "ship4" && (state.contractVersion ?? CONTRACT_VERSION) >= 84) {
        const gainError = shipGainError(state, seat);
        if (gainError !== null) return gainError;
    }
    const p = state.players[seat];
    // 拆城扩「6 能量 + 退还 1 名学者」：手上没有学者做不了；展示区一块能拿的都没有也做不了
    if (id === "rebuildCompetency6") {
        if (p.scholars < 1) return "insufficient-resources";
        if (competencyOptions(state, seat).length === 0) return "limit-reached";
    }
    if (pay !== undefined) {
        if (pay !== "coins" || factionOf(state, seat).powerActionCoins !== true) return "bad-move";
        return payResources(p, { coins: powerActionCost(state, seat, id).power }) === null ? "insufficient-resources" : null;
    }
    if (payResources(p, { power: powerActionCost(state, seat, id).power }) === null) return "insufficient-power";
    return null;
}

/** 做能量行动。pay 是 "coins" 时付金币（数目和要花的能量一样），不动能量碗。调用前先用 validatePowerAction 检查 */
export function applyPowerAction(state: GameState, seat: Seat, id: PowerActionId, occupied = false, pay?: "coins"): Applied {
    const p = state.players[seat];
    const { power: cost, vp } = powerActionCost(state, seat, id);
    let gain = POWER_ACTION_GAIN[id] ?? {};
    if (id === "scholar" && p.scholarsInSupply === 0) gain = {}; // 7 个学者都拿出来了：行动照做，学者拿不到
    const price: ResourceBundle = pay === "coins" ? { coins: cost } : { power: cost };
    const gained = gainResources(payResources(p, price)!, gain); // 开了"无视资源"的电脑不用付
    let player = gained.player;
    // 船扩能力板块「公共行动金币」：每做一次公共行动（能量行动，含 3 个 4 能量行动）立刻得 2 金币
    const actionCoins = publicActionCoins(p);
    if (actionCoins > 0) player = { ...player, coins: player.coins + actionCoins };
    // 拆城扩 26 公共行动得豆：拿着这块回合奖励板块时，每做一次公共行动 1 金币 + 1 颗能量豆（直接进碗 III）
    const bonusTile = publicActionBonusOf(p, state.options);
    if (bonusTile.coins > 0) player = { ...player, coins: player.coins + bonusTile.coins };
    if (bonusTile.beans > 0) player = { ...player, power: [player.power[0], player.power[1], player.power[2] + bonusTile.beans] };
    // 拆城扩「6 能量 + 退还 1 名学者」：学者退回个人供应区
    if (id === "rebuildCompetency6") {
        player = { ...player, scholars: player.scholars - 1, scholarsInSupply: player.scholarsInSupply + 1 };
    }

    const pending: Decision[] = [...state.pending];
    if (id === "spade1" || id === "spade2") {
        const spades = id === "spade1" ? 1 : 2;
        pending.push({ id: `spades-${state.version}`, seat, kind: "spades", spades, canBuild: true });
    }
    if (id === "bridge") pending.push({ id: `bridge-${state.version}`, seat, kind: "bridge" });
    // 4 能量建桥：和上面的桥一样，只是这种桥可以跨过陆地格
    if (id === "bridge4") pending.push({ id: `bridge-${state.version}`, seat, kind: "bridge", overLand: true });
    // 拆城扩「4 能量建桥」：同 4 能量建桥，也是能跨过陆地格的"陆桥"
    if (id === "rebuildBridge4") pending.push({ id: `bridge-${state.version}`, seat, kind: "bridge", overLand: true });
    // 拆城扩「6 能量：拿 1 块能力板块」：不拿那一格的学科和书（plain），学科、书都不给
    if (id === "rebuildCompetency6") {
        pending.push({
            id: `competency-${state.version}`, seat, kind: "competency", options: competencyOptions(state, seat), plain: true,
        });
    }
    // 4 能量获得 1 艘帆船：和"4 箱换 1 船"一样，在"选哪个河格下水"的决策里真正落到地图上。
    // 船只能摆到自己码头标记相邻的河流格（shipDecisions 统一管：供应堆没船、没码头、没空船位都排不出来）。
    // 排不出来也允许做：4 能量照花、这一格照盖 X，船一艘也拿不到（用户的口径）
    if (id === "ship4") {
        const withGain: GameState = { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)) };
        pending.push(...shipDecisions(withGain, seat, 1, `ship-${state.version}`));
    }

    // 4 能量做一次船只移动：和船厂面板最下面那块八边形一样，直接开始（之后一艘一艘点着走）。
    // 但这是公共行动板上的一格，不是船厂那块八边形：挪船时不记"shipyard"那个叉（shipMoveNoCross）
    let turn: TurnInfo = { ...state.turn!, mainActionDone: true };
    if (id === "shipMove4") turn = { ...turn, shipMoveActive: true, shipWalk: {}, shipPower: [], shipDone: [], shipMoveNoCross: true };

    // 付能量：花的和得的写在一条事件里（一直是这样）。付金币：花的金币单独一条，
    // 不然"7 金币"这一格花 4 得 7 会并成"+3 金币"，看不出付了多少
    const events: GameEvent[] = pay === "coins"
        ? [{ type: "resources", seat, delta: { coins: -cost }, reason: "powerAction" }]
        : [{ type: "resources", seat, delta: addBundles({ power: -cost }, gain), reason: "powerAction" }];
    if (pay === "coins" && Object.keys(gain).length > 0) events.push({ type: "resources", seat, delta: gain, reason: "powerAction" });
    if (actionCoins > 0) events.push({ type: "resources", seat, delta: { coins: actionCoins }, reason: "competency" });
    if (bonusTile.coins > 0) events.push({ type: "resources", seat, delta: { coins: bonusTile.coins }, reason: "bonusTile" });
    if (bonusTile.beans > 0) events.push({ type: "resources", seat, delta: { power: bonusTile.beans }, reason: "bonusTile" });
    if (vp > 0) events.push({ type: "resources", seat, delta: { vp }, reason: "faction" });

    // 拆城扩「6 能量：航行轨前进 1 级」：照常拿这一格的奖励（奖励里有书时先排选颜色的决策）
    let after: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat
            ? { ...player, vp: player.vp + vp, specialsUsed: occupied ? [...player.specialsUsed, "faction"] : player.specialsUsed }
            : q)),
        board: { ...state.board, powerActionsUsed: occupied ? state.board.powerActionsUsed : [...state.board.powerActionsUsed, id] },
        pending,
        turn,
    };
    if (id === "rebuildSailing6") {
        const sailed = advanceTrackFree(after, seat, "sailing", 1, `sailing-${state.version}`);
        after = sailed.state;
        events.push(...sailed.events);
    }
    return { state: after, events };
}