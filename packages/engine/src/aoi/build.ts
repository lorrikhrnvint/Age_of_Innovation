// 主行动"改造并建造"：把一格的地形朝自己的家园地形改造，改成家园地形后可以建工坊。
import { BUILD_WORKSHOP_COST, FREE_TRACKS_TERRAFORMING, TOOLS_PER_SPADE } from "./constants.js";
import { occupiedError } from "./chrono.js";
import { factionOf } from "./faction.js";
import { payFlight, validateFlight } from "./flight.js";
import { palaceModified } from "./palaceExtension.js";
import { isInReach } from "./reach.js";
import { addBundles, gainResources, negateBundle, payResources, scaleBundle } from "./resources.js";
import { terrainDistance, terraformToward } from "./terrain.js";
import { payTunnel, tunnelTools, validateTunnel } from "./tunnel.js";
import { checkMainAction, type Applied } from "./turn.js";
import type { GameEvent, GameState, HexId, PlayerState, ResourceBundle, RuleError, Seat, Structure } from "./types.js";

/** 这位玩家每把铲子要几个工具：看改造轨等级；开了"无视航行轨 / 改造轨"的电脑按推到头算（1 个工具） */
export function toolsPerSpade(p: PlayerState): number {
    const level = p.free?.tracks === true ? Math.max(p.terraforming, FREE_TRACKS_TERRAFORMING) : p.terraforming;
    return TOOLS_PER_SPADE[Math.min(level, TOOLS_PER_SPADE.length - 1)];
}

/** 用工具买 spades 把铲子要付多少：每把铲子的工具数看改造轨等级 */
export function spadeCost(p: PlayerState, spades: number): ResourceBundle {
    return spades === 0 ? {} : { tools: spades * toolsPerSpade(p) };
}

/** 买 paidSpades 把铲子（其中 coinSpades 把改用金币买）的费用与额外收益；不合法时返回 null */
export function paidSpadesBreakdown(
    state: GameState, p: PlayerState, paidSpades: number, coinSpades = 0,
): { cost: ResourceBundle; extraGain: ResourceBundle } | null {
    if (!Number.isInteger(coinSpades) || coinSpades < 0 || coinSpades > paidSpades) return null;
    const coinPrice = coinSpades > 0 ? palaceModified("coinSpadePrice", p, null, { state, player: p }) : null;
    if (coinSpades > 0 && coinPrice === null) return null;
    const toolSpades = paidSpades - coinSpades;
    const cost = addBundles(spadeCost(p, toolSpades), coinSpades > 0 ? { coins: coinSpades * coinPrice! } : {});
    const extraGain = paidSpades > 0
        ? palaceModified("boughtSpadeGain", p, {}, { state, player: p, toolSpades, coinSpades })
        : {};
    return { cost, extraGain };
}

/**
 * 用 steps 把铲子改造马上拿到的派系奖励（每把铲子 perSpade：哥布林 2 金币……）。
 * 真正发奖励的是 applyMove 里的 factionTriggers；这里只用来算"建工坊的钱够不够"：铲子先用、奖励马上到手，再付工坊的钱
 */
export function spadeGain(state: GameState, seat: Seat, steps: number): ResourceBundle {
    const per = factionOf(state, seat).perSpade;
    return per === undefined || steps <= 0 ? {} : scaleBundle(per, steps);
}

/**
 * 先付 first（买铲子、挖隧道的工具），用铲子马上拿到 gain（spadeGain），再付 then（工坊的钱）。
 * 付不起返回 null。gain 里的金币、工具这里先借来付 then，不加到玩家身上（applyMove 的 factionTriggers 会发），
 * 所以返回的玩家金币、工具可能暂时是负的，发完奖励以后正好不负。别的付款（飞行的学者、隧道的工具）要在这之前付
 */
export function payWithSpadeGain(p: PlayerState, first: ResourceBundle, then: ResourceBundle, gain: ResourceBundle): PlayerState | null {
    const direct = payResources(p, addBundles(first, then));
    if (direct !== null) return direct;
    const afterSpades = payResources(p, first);
    if (afterSpades === null) return null;
    const lend = { coins: gain.coins ?? 0, tools: gain.tools ?? 0 };
    if (lend.coins === 0 && lend.tools === 0) return null;
    const paid = payResources({ ...afterSpades, coins: afterSpades.coins + lend.coins, tools: afterSpades.tools + lend.tools }, then);
    return paid === null ? null : { ...paid, coins: paid.coins - lend.coins, tools: paid.tools - lend.tools };
}

export function validateTerraformAndBuild(
    state: GameState, seat: Seat, hex: HexId, spades: number, build: boolean, flight = false, tunnel = false, coinSpades = 0,
): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const p = state.players[seat];
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move";
    const occupied = occupiedError(state, seat, hex); // 有建筑，或者有别人的时间旅行板块
    if (occupied !== null) return occupied;
    if (flight && tunnel) return "bad-move"; // 不能又飞又挖
    if (tunnel) {
        const tunnelError = validateTunnel(state, seat, hex);
        if (tunnelError !== null) return tunnelError;
    } else if (flight) {
        const flightError = validateFlight(state, seat, hex);
        if (flightError !== null) return flightError;
    } else if (!isInReach(state, seat, hex)) {
        return "not-in-reach";
    }

    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const discount = build ? palaceModified("buildSpadeDiscount", p, 0, { state, player: p, hex, build }) : 0;
    const needed = build ? Math.max(0, distance - discount) : distance;
    if (!Number.isInteger(spades) || spades < 0 || spades > needed) return "bad-move";
    if (spades === 0 && !build) return "bad-move"; // 什么都不做
    if (build) {
        if (spades !== needed) return "not-home-terrain"; // 改造完还不是家园地形，不能建
        if (p.buildingsLeft.workshop === 0) return "limit-reached";
    }
    const breakdown = paidSpadesBreakdown(state, p, spades, coinSpades);
    if (breakdown === null) return "bad-move";
    // 用铲子马上拿到的派系奖励（哥布林的金币）和宫殿买铲奖励（航铲满级返金币）可以拿来付工坊的钱
    const first = addBundles(breakdown.cost, tunnel ? { tools: tunnelTools(state, seat) } : {});
    const then = build ? BUILD_WORKSHOP_COST : {};
    const instantGain = addBundles(build ? spadeGain(state, seat, spades) : {}, breakdown.extraGain);
    if (payWithSpadeGain(p, first, then, instantGain) === null) return "insufficient-resources";
    return null;
}

/**
 * 改造（可以只改一部分），并且可以选择建工坊；flight 为真时飞过去，tunnel 为真时挖隧道过去。
 * 调用前先用 validateTerraformAndBuild 检查
 */
export function applyTerraformAndBuild(
    state: GameState, seat: Seat, hex: HexId, spades: number, build: boolean, flight = false, tunnel = false, coinSpades = 0,
): Applied {
    const p = state.players[seat];
    const h = state.hexes[hex];
    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const breakdown = paidSpadesBreakdown(state, p, spades, coinSpades)!;
    const cost = addBundles(breakdown.cost, build ? BUILD_WORKSHOP_COST : {});
    const events: GameEvent[] = [];

    // 飞行、挖隧道先付：后面付工坊的钱时可能先借了用铲子马上拿到的金币（payWithSpadeGain），金币会暂时是负的
    let player = p;
    let pending = state.pending;
    const extra: GameEvent[] = [];
    if (flight) {
        const flown = payFlight(state, player, `build-${state.version}`);
        player = flown.player;
        extra.push(flown.event);
        pending = [...flown.decisions, ...pending];
    }
    if (tunnel) {
        const dug = payTunnel(state, player, `build-${state.version}`);
        player = dug.player;
        extra.push(dug.event);
        pending = [...dug.decisions, ...pending];
    }
    const instantGain = addBundles(build ? spadeGain(state, seat, spades) : {}, breakdown.extraGain);
    player = payWithSpadeGain(player, breakdown.cost, build ? BUILD_WORKSHOP_COST : {}, instantGain)!;
    if (Object.keys(breakdown.extraGain).length > 0) {
        player = gainResources(player, breakdown.extraGain).player;
    }
    const terrain = build ? p.homeTerrain : terraformToward(h.terrain, p.homeTerrain, spades);
    if (terrain !== h.terrain) {
        const actualUsed = spades;
        events.push({ type: "terraformed", seat, hex, from: h.terrain, to: terrain, ...(actualUsed !== terrainDistance(h.terrain, terrain) ? { spades: actualUsed } : {}) });
    }
    if (build) {
        player = { ...player, buildingsLeft: { ...player.buildingsLeft, workshop: player.buildingsLeft.workshop - 1 } };
        events.push({ type: "built", seat, hex, structure: "workshop" });
    }
    if (Object.keys(cost).length > 0) events.push({ type: "resources", seat, delta: negateBundle(cost), reason: build ? "build" : "terraform" });
    if (Object.keys(breakdown.extraGain).length > 0) events.push({ type: "resources", seat, delta: breakdown.extraGain, reason: "palaceAction" });
    events.push(...extra);
    void distance;

    const structure: Structure | null = build
        ? { owner: seat, type: "workshop", neutral: false, annex: false, city: null }
        : null;
    const turn = state.turn!;
    return {
        state: {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, terrain, structure } }, // 只改造不建时，自己的时间旅行板块还留着
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending,
            turn: { ...turn, mainActionDone: true, builtHexes: build ? [...turn.builtHexes, hex] : turn.builtHexes },
        },
        events,
    };
}