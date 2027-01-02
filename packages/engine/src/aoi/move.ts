// 指令的统一入口：服务端收到一条指令，先 validateMove，通过了再 applyMove。
// 资源转换、牺牲能量这两种自由行动很短，也直接写在这里。
import { applyPlaceAnnex, validatePlaceAnnex } from "./annex.js";
import { applyBookAction, validateBookAction } from "./bookActions.js";
import { applyToolBridge, validateToolBridge } from "./bridge.js";
import { applyTerraformAndBuild, validateTerraformAndBuild } from "./build.js";
import { resolveChronos } from "./chrono.js";
import { resolveTravelMarks } from "./rebuild.js";
import { refreshCompetencyDecisions } from "./competency.js";
import { applyRiverCity, updateCities, validateRiverCity } from "./city.js";
import { DISCIPLINES } from "./constants.js";
import { syncDocks } from "./docks.js";
import { dropFreeCosts } from "./resources.js";
import { convert } from "./convert.js";
import { applyDecide, focusDecision, startBatch, startPack, validateDecide } from "./decide.js";
import { applyEndTurn, validateEndTurn } from "./endturn.js";
import { afterMoveHooks, applyFactionAction, factionActions, spadeInsteadHooks, validateFactionAction } from "./extension.js";
import { applyPalaceAction, palaceActions, palaceAfterMoveHooks, validatePalaceAction } from "./palaceExtension.js";
import { factionTriggers } from "./faction.js";
import { futuristProfits } from "./futurist.js";
import { milestones } from "./milestone.js";
import { applyDevelopInnovation, validateDevelopInnovation } from "./innovation.js";
import { recordBuilds } from "./leech.js";
import { applyPass, validatePass } from "./pass.js";
import { sacrificePowerFor } from "./power.js";
import { applyPowerAction, validatePowerAction } from "./powerActions.js";
import { autoAdvance } from "./round.js";
import { actionPoints } from "./roundScore.js";
import { refreshScienceKeyDecisions } from "./science.js";
import { applySendScholar, validateSendScholar } from "./scholar.js";
import { applySpecialAction, specialIsFree, validateSpecialAction } from "./specialActions.js";
import { applyShipExchange, validateShipExchange } from "./shipyard.js";
import {
    applyShipMove, applyShipMoveEnd, applyShipMoveStart, validateShipMove, validateShipMoveEnd, validateShipMoveStart,
} from "./ships.js";
import { applyAdvanceTrack, validateAdvanceTrack } from "./tracks.js";
import { checkFreeConversion, type Applied } from "./turn.js";
import { applyUnlock, limitUnlocks, validateUnlock } from "./unlock.js";
import { applyUpgrade, validateUpgrade } from "./upgrade.js";
import { CONTRACT_VERSION, type Decision, type GameEvent, type GameState, type Move, type RuleError, type Seat } from "./types.js";

/**
 * 老存档兼容：以前奥马尔的中立塔在所有初始工坊放完以后单独放（决策 setup-tower-座位，回应 placeBuilding）。
 * 现在塔排在放置顺序里（最后一次放置），同一个时机的决策变成了 initialWorkshop。
 * 存档重放到这一步时，把老指令换成新写法，老对局还能接着打、能看回放
 */
function upgradeLegacyMove(state: GameState, seat: Seat, move: Move): Move {
    if (move.t !== "decide" || move.choice.kind !== "placeBuilding" || "skip" in move.choice || !move.id.startsWith("setup-tower-")) return move;
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "initialWorkshop" || d.seat !== seat) return move;
    return { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex: move.choice.hex, structure: "tower" } };
}

/**
 * 主行动的种类（除了"改造并建造"）。兼容老局面 turn.mustTerraform 为真时，只允许"改造并建造"或自由行动
 */
const OTHER_MAIN_ACTIONS: Move["t"][] = [
    "upgrade", "advanceTrack", "sendScholar", "developInnovation", "powerAction", "bookAction",
    "placeAnnex", "toolBridge", "shipMoveStart", "shipMove", "pass",
];

/** 这一回合只能"改造并建造"时（turn.mustTerraform），别的主行动都做不了（不占主行动的免费特殊/派系/宫殿行动放行） */
function validateMainActionAllowed(state: GameState, seat: Seat, move: Move): RuleError | null {
    if (state.turn?.mustTerraform !== true) return null;
    if (OTHER_MAIN_ACTIONS.includes(move.t)) return "must-terraform";
    if (move.t === "specialAction" && !specialIsFree(state, seat, move.source)) return "must-terraform";
    if (move.t === "factionAction" && factionActions(state, seat).find((a) => a.action === move.action)?.main === true) return "must-terraform";
    if (move.t === "palaceAction" && palaceActions(state, seat).find((a) => a.action === move.action)?.main === true) return "must-terraform";
    return null;
}

/** 移动帆船进行中（turn.shipMoveActive === true）允许执行的指令：挪船、结束挪船结算交易、自由转换与牺牲魔力（及可能产生的决策回应） */
const SHIP_MOVE_ACTIVE_ALLOWED: readonly Move["t"][] = ["shipMove", "shipMoveEnd", "convert", "sacrificePower", "decide"];

/** 这条指令现在能不能执行？能返回 null，不能返回原因 */
export function validateMove(state: GameState, seat: Seat, original: Move): RuleError | null {
    const move = upgradeLegacyMove(state, seat, original);
    const mainAction = validateMainActionAllowed(state, seat, move);
    if (mainAction !== null) return mainAction;
    const error = validateMoveKind(state, seat, move);
    if (error !== null) return error;
    if (state.turn?.shipMoveActive === true && (state.contractVersion ?? CONTRACT_VERSION) >= 84
        && !SHIP_MOVE_ACTIVE_ALLOWED.includes(move.t)) {
        return "wrong-phase";
    }
    return null;
}

function validateMoveKind(state: GameState, seat: Seat, move: Move): RuleError | null {
    switch (move.t) {
        case "convert": return validateConvert(state, seat, move);
        case "sacrificePower": return validateSacrifice(state, seat, move.times);
        case "shipExchange": return validateShipExchange(state, seat, move.option, move.pick);
        case "shipMoveStart": return validateShipMoveStart(state, seat);
        case "shipMove": return validateShipMove(state, seat, move.ship, move.to, move.power);
        case "shipMoveEnd": return validateShipMoveEnd(state, seat);
        case "riverCity": return validateRiverCity(state, seat, move.river);
        case "unlock": return validateUnlock(state, seat, move.space);
        case "terraformAndBuild": return validateTerraformAndBuild(state, seat, move.hex, move.spades, move.build, move.flight, move.tunnel, move.shipPay, move.coinSpades, move.double, move.shipPay2, move.outpost === true, move.stack === true);
        case "upgrade": return validateUpgrade(state, seat, move.hex, move.to, move.second);
        case "endTurn": return validateEndTurn(state, seat);
        case "decide": return validateDecide(state, seat, move.id, move.choice);
        case "sendScholar": return validateSendScholar(state, seat, move.discipline, move.space);
        case "advanceTrack": return validateAdvanceTrack(state, seat, move.track);
        case "powerAction": return validatePowerAction(state, seat, move.id, move.occupied, move.pay);
        case "bookAction": return validateBookAction(state, seat, move.id, move.books, move.hex, move.occupied);
        case "specialAction": return validateSpecialAction(state, seat, move.source, move.hex, move.pick, move.round);
        case "placeAnnex": return validatePlaceAnnex(state, seat, move.hex);
        case "toolBridge": return validateToolBridge(state, seat, move.a, move.b);
        case "pass": return validatePass(state, seat, move.bonusTile);
        case "developInnovation": return validateDevelopInnovation(state, seat, move.tile, move.books);
        case "factionAction": return validateFactionAction(state, seat, move.action, move.args);
        case "palaceAction": return validatePalaceAction(state, seat, move.action, move.args);
        default: {
            const unhandled: never = move;
            return unhandled;
        }
    }
}

/**
 * 执行指令。调用前必须先用 validateMove 检查。执行完以后：
 *  0. 在自己的时间旅行板块上建了建筑的，板块拿走、学者回到手上
 *  1. 建了建筑、升级了建筑、建了桥、放了附楼的人，整理城市（可能组成新城市）
 *  2. 派系能力：看这一步发生了哪些事，给派系的奖励（faction.ts）；登记进来的派系的 afterMove（extension.ts）。
 *     然后把等着的"选能力板块"决策照现在的局面重新筛一遍选项（拿过的、拿完了的去掉，competency.ts）
 *  3. 按这一步发生的事件加行动分（回合计分板块、回合奖励板块）
 *  4. 未来人的利润板块（分数第一次到 30 / 40 分）；派系的"建筑能量值合计每到 N 的倍数"（milestone.ts，猫人族、蜥蜴、城市规划师 pyc）；
 *     自动推进（开始第 1 轮、一轮结束、进入下一轮……）
 *  5. 解锁的公共储备只有 9 个：这一步拿超了的还回去（unlock.ts）
 *  6. 这一步建造 / 升级了的格子：记下这时版图上有几座桥（吸能按建造那一刻的桥算，leech.ts 的 recordBuilds）
 * 最后把 version 加 1
 */
export function applyMove(before: GameState, seat: Seat, original: Move): Applied {
    const move = upgradeLegacyMove(before, seat, original);
    // 回应决策：选的不一定是队列第一个（同一个人的几个决策并列），先把它挪到最前面
    const state = move.t === "decide" ? focusDecision(before, move.id) ?? before : before;
    const decided = move.t === "decide" ? state.pending[0] : undefined;
    const dispatched = countBotAction(state, dispatch(state, seat, move), seat, move);
    // 在自己的时间旅行板块上建了建筑：板块拿走，学者回到手上（chrono.ts）
    const chrono = resolveChronos(state, dispatched.state);
    // 拆城扩 35 时间旅行：在标记那一格建了工坊：标记拿走，1 金币 + 1 本任选颜色的书（rebuild.ts）
    const travel = resolveTravelMarks(state, chrono.state);
    const result = { state: travel.state, events: [...dispatched.events, ...chrono.events, ...travel.events] };
    const cities = settleCities(result.state, result.events);
    // 船扩：这一步建出了自己的第一座临河建筑（含临河船厂）→ 自动把码头标记补上去
    const docks = syncDocks(cities.state);
    const faction = factionTriggers(docks.state, [...result.events, ...cities.events, ...docks.events], state.phase);
    // 登记进来的派系（extension.ts）、登记进来的宫殿（palaceExtension.ts）：看这一步的指令和事件，给奖励、排决策。没登记时什么都不做
    const stepEvents = [...result.events, ...cities.events, ...docks.events, ...faction.events];
    const hooks = afterMoveHooks(faction.state, seat, move, stepEvents);
    const palaceHooks = palaceAfterMoveHooks(before, hooks.state, seat, move, [...stepEvents, ...hooks.events]);
    // 等着的"选能力板块"、"学科钥匙"决策：这一步拿走的板块或用掉的钥匙，别的决策里不再有效。在自动推进之前清理
    const refreshed = refreshScienceKeyDecisions(refreshCompetencyDecisions(palaceHooks.state));
    const points = actionPoints(refreshed, [...result.events, ...cities.events, ...faction.events, ...hooks.events, ...palaceHooks.events]);
    // 未来人的利润板块：这一步里分数到了 30 / 40 分。先于自动推进检查（排出来的决策要在一轮结束、游戏结束之前做）；
    // 自动推进里也可能得分（收入给的分），推进完再查一次
    const profit = futuristProfits(points.state);
    // 建筑能量值合计到了 N 的倍数（没有这项能力的派系什么都不做）。也在自动推进之前：排出来的决定要在一轮结束之前做
    const mile = milestones(profit.state);
    const advanced = autoAdvance(mile.state);
    const profitAfter = futuristProfits(advanced.state);
    const next = { state: profitAfter.state, events: [...profit.events, ...mile.events, ...advanced.events, ...profitAfter.events] };
    const supply = limitUnlocks(state, next.state);
    // 这一份（宫殿板块 15）、这一批（几次学科前进）还没做完：剩下的标成已经开始，做完之前别的决策不能动
    const packed = terraformOnly(startBatch(startPack(supply.state, decided?.pack), state.phase === "setup" ? undefined : decided));
    // 最后一道：这一步（含轮末、收入）排出来的铲子，派系要换成别的（地质学家换成地形环上的 X 片）
    const swapped = spadeInsteadHooks(packed);
    const events = [...result.events, ...cities.events, ...docks.events, ...faction.events, ...hooks.events, ...palaceHooks.events, ...points.events, ...next.events, ...supply.events];
    return {
        state: { ...recordBuilds(swapped), version: state.version + 1 },
        // 开了"无视资源"的电脑没真的付的费用，不写进事件（日志里不出现"-2 金币"）
        events: dropFreeCosts(swapped.players, events),
    };
}

/**
 * 不在自己回合里的免费铲子只能改造：不能顺带建工坊、不能另外买铲子（开局、收入、轮末拿到的铲子都是这样）。
 * 排铲子决策的地方很多（宫殿板块、城市片、派系能力……），不用各自判断是不是在回合里，统一在这里把 canBuild 关掉。
 * 建工坊要记进这个回合的 builtHexes（回合结束时邻居吸能），没有回合就没地方记
 */
function terraformOnly(state: GameState): GameState {
    const off = (d: Decision): boolean => d.kind === "spades" && d.canBuild && state.turn?.seat !== d.seat;
    if (!state.pending.some(off)) return state;
    return { ...state, pending: state.pending.map((d) => (off(d) ? { ...d, canBuild: false } : d)) };
}

/**
 * 开了"无视资源"的电脑：数它这一轮做了几个主行动（PlayerState.botActions），pass 时清零。
 * 它不缺资源，只能靠这个数决定什么时候 pass（bot.ts）。别的玩家什么都不记
 */
function countBotAction(before: GameState, after: Applied, seat: Seat, move: Move): Applied {
    const p = after.state.players[seat];
    if (p?.free?.resources !== true) return after;
    const turn = after.state.turn;
    const didMain = before.turn?.seat === seat && !before.turn.mainActionDone && turn?.seat === seat && turn.mainActionDone;
    const botActions = move.t === "pass" ? 0 : (p.botActions ?? 0) + (didMain ? 1 : 0);
    if (botActions === (p.botActions ?? 0)) return after;
    return { ...after, state: { ...after.state, players: after.state.players.map((q) => (q.seat === seat ? { ...q, botActions } : q)) } };
}

/** 这一步建了建筑、升级了建筑、建了桥或者放了附楼的人，整理他们的城市 */
function settleCities(state: GameState, events: GameEvent[]): Applied {
    const seats = new Set<Seat>();
    for (const e of events) {
        if (e.type === "built" || e.type === "upgraded" || e.type === "bridgeBuilt" || e.type === "annexPlaced") seats.add(e.seat);
    }
    let next = state;
    const founded: GameEvent[] = [];
    for (const seat of seats) {
        const result = updateCities(next, seat);
        next = result.state;
        founded.push(...result.events);
    }
    return { state: next, events: founded };
}

function dispatch(state: GameState, seat: Seat, move: Move): Applied {
    switch (move.t) {
        case "convert": return applyConvert(state, seat, move);
        case "sacrificePower": return applySacrifice(state, seat, move.times);
        case "shipExchange": return applyShipExchange(state, seat, move.option, move.pick);
        case "shipMoveStart": return applyShipMoveStart(state, seat);
        case "shipMove": return applyShipMove(state, seat, move.ship, move.to, move.power);
        case "shipMoveEnd": return applyShipMoveEnd(state, seat);
        case "riverCity": return applyRiverCity(state, seat, move.river);
        case "unlock": return applyUnlock(state, seat, move.space);
        case "terraformAndBuild": return applyTerraformAndBuild(state, seat, move.hex, move.spades, move.build, move.flight, move.tunnel, move.shipPay, move.coinSpades, move.double, move.shipPay2, move.outpost === true, move.stack === true);
        case "upgrade": return applyUpgrade(state, seat, move.hex, move.to, move.second);
        case "endTurn": return applyEndTurn(state, seat);
        case "decide": return applyDecide(state, seat, move.choice);
        case "sendScholar": return applySendScholar(state, seat, move.discipline, move.space);
        case "advanceTrack": return applyAdvanceTrack(state, seat, move.track);
        case "powerAction": return applyPowerAction(state, seat, move.id, move.occupied, move.pay);
        case "bookAction": return applyBookAction(state, seat, move.id, move.books, move.hex, move.occupied);
        case "specialAction": return applySpecialAction(state, seat, move.source, move.hex, move.pick, move.round);
        case "placeAnnex": return applyPlaceAnnex(state, seat, move.hex);
        case "toolBridge": return applyToolBridge(state, seat, move.a, move.b);
        case "pass": return applyPass(state, seat, move.bonusTile);
        case "developInnovation": return applyDevelopInnovation(state, seat, move.tile, move.books);
        case "factionAction": return applyFactionAction(state, seat, move.action, move.args);
        case "palaceAction": return applyPalaceAction(state, seat, move.action, move.args);
        default: {
            const unhandled: never = move;
            throw new Error(`不认识的指令：${JSON.stringify(unhandled)}`);
        }
    }
}

// ---------- 自由行动：资源转换、牺牲能量 ----------

type ConvertMove = Extract<Move, { t: "convert" }>;

function validateConvert(state: GameState, seat: Seat, move: ConvertMove): RuleError | null {
    const error = checkFreeConversion(state, seat);
    if (error !== null) return error;
    if (!Number.isInteger(move.times) || move.times < 1) return "bad-move";
    const needsColor = move.conversion === "power5ToBook" || move.conversion === "bookToCoin";
    if (needsColor && (move.color === undefined || !DISCIPLINES.includes(move.color))) return "bad-move";
    if (convert(state.players[seat], move.conversion, move.times, move.color) === null) return "insufficient-resources";
    return null;
}

function applyConvert(state: GameState, seat: Seat, move: ConvertMove): Applied {
    const player = convert(state.players[seat], move.conversion, move.times, move.color)!;
    return {
        state: { ...state, players: state.players.map((p) => (p.seat === seat ? player : p)) },
        events: [],
    };
}

function validateSacrifice(state: GameState, seat: Seat, times: number): RuleError | null {
    const error = checkFreeConversion(state, seat);
    if (error !== null) return error;
    if (!Number.isInteger(times) || times < 1) return "bad-move";
    if (sacrificePowerFor(state.players[seat], times) === null) return "insufficient-power";
    return null;
}

function applySacrifice(state: GameState, seat: Seat, times: number): Applied {
    const players = state.players.map((p) =>
        p.seat === seat ? sacrificePowerFor(p, times)! : p,
    );
    return { state: { ...state, players }, events: [] };
}