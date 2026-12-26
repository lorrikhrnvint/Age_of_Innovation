// 主行动"改造并建造"：把一格的地形朝自己的家园地形改造，改成家园地形后可以建工坊。
import { BUILD_WORKSHOP_COST, FREE_TRACKS_TERRAFORMING, TOOLS_PER_SPADE } from "./constants.js";
import { COMPETENCIES } from "./content/competencies.js";
import { occupiedError } from "./chrono.js";
import { factionOf } from "./faction.js";
import { payFlight, validateFlight } from "./flight.js";
import { isInReach } from "./reach.js";
import { addBundles, negateBundle, payResources, scaleBundle } from "./resources.js";
import { shipNextTo, shipReachSet, shipSlots } from "./ships.js";
import { addBoxes, shipPayBoxes, shipUseBooks } from "./shipSkills.js";
import { terrainDistance, terraformToward } from "./terrain.js";
import { payTunnel, tunnelTools, validateTunnel } from "./tunnel.js";
import { checkMainAction, type Applied } from "./turn.js";
import { CONTRACT_VERSION, type GameEvent, type GameState, type HexId, type PlayerState, type ResourceBundle, type RuleError, type Seat, type Structure, type TurnInfo } from "./types.js";

/** 这位玩家每把铲子要几个工具：看改造轨等级；开了"无视航行轨 / 改造轨"的电脑按推到头算（1 个工具） */
export function toolsPerSpade(p: PlayerState): number {
    return TOOLS_PER_SPADE[p.free?.tracks === true ? Math.max(p.terraforming, FREE_TRACKS_TERRAFORMING) : p.terraforming];
}

/** 用工具买 spades 把铲子要付多少：每把铲子的工具数看改造轨等级 */
export function spadeCost(p: PlayerState, spades: number): ResourceBundle {
    return spades === 0 ? {} : { tools: spades * toolsPerSpade(p) };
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
    state: GameState, seat: Seat, hex: HexId, spades: number, build: boolean, flight = false, tunnel = false, shipPay = false,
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
    } else if (!isInReach(state, seat, hex) && !shipReachSet(state, seat).has(hex)) {
        // 船扩：自己的帆船紧挨着的地形格也能改造 / 建造（只认相邻这一层，不按航行等级延伸）
        return "not-in-reach";
    }
    // 船扩：旁边有自己的帆船时，可以退掉一艘船，把工坊的花费（1 工具、2 金币）免掉
    if (shipPay) {
        if (!build) return "bad-move"; // 只有"建工坊"能用船换
        if (shipNextTo(state, seat, hex) === null) return "bad-move"; // 旁边没有自己的帆船
    }

    const distance = terrainDistance(h.terrain, p.homeTerrain);
    if (!Number.isInteger(spades) || spades < 0 || spades > distance) return "bad-move";
    if (spades === 0 && !build) return "bad-move"; // 什么都不做
    if (build) {
        if (spades !== distance) return "not-home-terrain"; // 改造完还不是家园地形，不能建
        if (p.buildingsLeft.workshop === 0) return "limit-reached";
    }
    // 用铲子马上拿到的派系奖励（哥布林的金币）可以拿来付工坊的钱
    const first = addBundles(spadeCost(p, spades), tunnel ? { tools: tunnelTools(state, seat) } : {});
    const then = build && !shipPay ? BUILD_WORKSHOP_COST : {};
    if (payWithSpadeGain(p, first, then, build ? spadeGain(state, seat, spades) : {}) === null) return "insufficient-resources";
    return null;
}

/**
 * 改造（可以只改一部分），并且可以选择建工坊；flight 为真时飞过去，tunnel 为真时挖隧道过去。
 * shipPay 为真时建工坊不付工坊的花费，改成把旁边的一艘帆船退回供应堆。调用前先用 validateTerraformAndBuild 检查
 */
export function applyTerraformAndBuild(
    state: GameState, seat: Seat, hex: HexId, spades: number, build: boolean, flight = false, tunnel = false, shipPay = false,
): Applied {
    const p = state.players[seat];
    const h = state.hexes[hex];
    // 用船付的时候工坊不要钱：只有铲子（和隧道）的工具
    const workshopCost = build && !shipPay ? BUILD_WORKSHOP_COST : {};
    const cost = addBundles(spadeCost(p, spades), workshopCost);
    const paidShip = build && shipPay ? shipNextTo(state, seat, hex) : null;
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
    player = payWithSpadeGain(player, spadeCost(p, spades), workshopCost, build ? spadeGain(state, seat, spades) : {})!;
    const terrain = terraformToward(h.terrain, p.homeTerrain, spades);
    if (terrain !== h.terrain) events.push({ type: "terraformed", seat, hex, from: h.terrain, to: terrain });
    if (build) {
        player = { ...player, buildingsLeft: { ...player.buildingsLeft, workshop: player.buildingsLeft.workshop - 1 } };
        events.push({ type: "built", seat, hex, structure: "workshop" });
    }
    // 用船付工坊：这艘船退回供应堆（地图上就没有了，编号空出来给以后的新船）
    if (paidShip !== null) {
        const shipPos = { ...(player.shipPos ?? {}) };
        delete shipPos[paidShip];
        player = { ...player, shipPos, ships: Math.min(shipSlots(player), (player.ships ?? 0) + 1) };
        // forBuild：这是"殖民"用的退船（回合计分板块的左半边按殖民算分），和换贸易标记的退船分开
        events.push({ type: "shipReturned", seat, ship: paidShip, forBuild: true });
        // 船厂技能板块（船扩）：02 用帆船抵工坊花费时多拿 2 箱；10 每用 1 艘船多拿 1 本书
        const extraBoxes = shipPayBoxes(p);
        if (extraBoxes > 0) {
            player = { ...player, boxes: addBoxes(player.boxes ?? 0, extraBoxes) };
            events.push({ type: "resources", seat, delta: { boxes: extraBoxes }, reason: "shipSkill" });
        }
        const extraBooks = shipUseBooks(p);
        if (extraBooks > 0) {
            pending = [{ id: `shipPay-${state.version}-books`, seat, kind: "bookColor", count: extraBooks }, ...pending];
        }
        // 船扩能力板块「殖民得分」：每用 1 艘船代替付掉 1 个工坊的建造费用，得 3 分
        const coloniseVp = p.competencies.reduce((sum, id) => sum + (COMPETENCIES[id].shipPayVp ?? 0), 0);
        if (coloniseVp > 0) {
            player = { ...player, vp: player.vp + coloniseVp };
            events.push({ type: "resources", seat, delta: { vp: coloniseVp }, reason: "competency" });
        }
        // 船扩核心规则（补完的那一句）：退船抵费以后可以选"失去 1 分换 1 交易点（1 箱）"，
        // 也可以什么都不换。每次用船抵费问一次（接了扣 1 分、拿 1 箱；箱子满 15 就只扣分）。
        // 71 版以前没有这个决定：老存档重放时不排，否则后面的指令全错位
        if ((state.contractVersion ?? CONTRACT_VERSION) >= 71) {
            pending = [{ id: `shipPay-${state.version}-box`, seat, kind: "shipPayBox", hex }, ...pending];
        }
    }
    events.push({ type: "resources", seat, delta: negateBundle(cost), reason: build ? "build" : "terraform" });
    events.push(...extra);

    const structure: Structure | null = build
        ? { owner: seat, type: "workshop", neutral: false, annex: false, city: null }
        : null;
    const turn = state.turn!;
    let nextTurn: TurnInfo = {
        ...turn,
        mainActionDone: true,
        builtHexes: build ? [...turn.builtHexes, hex] : turn.builtHexes,
    };
    // 退掉的船不该留着"这次已经走了几格"的记录：编号会分给以后的新船，不能让新船一上来就少走
    if (paidShip !== null) {
        const walk = { ...(nextTurn.shipWalk ?? {}) };
        delete walk[paidShip];
        nextTurn = {
            ...nextTurn,
            shipWalk: walk,
            shipPower: (nextTurn.shipPower ?? []).filter((s) => s !== paidShip),
            shipDone: (nextTurn.shipDone ?? []).filter((s) => s !== paidShip),
        };
    }
    return {
        state: {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, terrain, structure } }, // 只改造不建时，自己的时间旅行板块还留着
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending,
            turn: nextTurn,
        },
        events,
    };
}