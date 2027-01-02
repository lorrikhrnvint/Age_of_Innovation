// 主行动"改造并建造"：把一格的地形朝自己的家园地形改造，改成家园地形后可以建工坊。
import { bridgesFor } from "./bridge.js";
import { BUILD_WORKSHOP_COST, FREE_TRACKS_TERRAFORMING, TOOLS_PER_SPADE } from "./constants.js";
import { competencyDef } from "./content/competencies.js";
import { occupiedError } from "./chrono.js";
import { factionModule, isHexLocked, modified } from "./extension.js";
import { factionOf } from "./faction.js";
import { payFlight, validateFlight } from "./flight.js";
import { palaceModified } from "./palaceExtension.js";
import { isInReach, geometryOf } from "./reach.js";
import { isAdjacent } from "./map.js";
import { addBundles, gainResources, negateBundle, payResources, scaleBundle } from "./resources.js";
import { shipNextTo, shipReachSet, shipSlots, shipsNextTo } from "./ships.js";
import { addBoxes, shipPayBoxes, shipUseScience } from "./shipSkills.js";
import { terrainDistance, terraformToward } from "./terrain.js";
import { payTunnel, tunnelTools, validateTunnel } from "./tunnel.js";
import { checkMainAction, type Applied } from "./turn.js";
import { CONTRACT_VERSION, type BuildingType, type Decision, type GameEvent, type GameState, type HexId, type PlayerState, type ResourceBundle, type RuleError, type Seat, type Structure, type TurnInfo } from "./types.js";

/**
 * 铲并建造工坊时能减免几把铲子：先算宫殿板块那一层（边D：边缘格减 1），再问登记的派系（水行族：连着这一格的每座
 * 自己的桥减 1 把）。validate、apply、铲子决策、可选指令列表都用这一个函数，四处算出来的数才一样
 */
export function buildSpadeDiscount(state: GameState, p: PlayerState, hex: HexId, build: boolean): number {
    const base = palaceModified("buildSpadeDiscount", p, 0, { state, player: p, hex, build });
    return modified("buildSpadeDiscount", p, base, { state, player: p, hex, build });
}

/** 这位玩家每把铲子要几个工具：看改造轨等级；开了"无视航行轨 / 改造轨"的电脑按推到头算（1 个工具） */
export function toolsPerSpade(p: PlayerState): number {
    const level = p.free?.tracks === true ? Math.max(p.terraforming, FREE_TRACKS_TERRAFORMING) : p.terraforming;
    return TOOLS_PER_SPADE[Math.min(level, TOOLS_PER_SPADE.length - 1)];
}

/** 这位玩家的工具能不能换铲子（地质学家：不能）。金币买铲子那条路不看这个 */
export function toolSpadesAllowed(state: GameState, p: PlayerState): boolean {
    return modified("toolSpades", p, true, { state, player: p });
}

/** 这一格能不能建这种建筑（地质学家：工坊只能建在和自己地形环上 X 片相邻种类的地形上） */
export function canBuildHere(state: GameState, p: PlayerState, hex: HexId, type: BuildingType): boolean {
    return modified("canBuild", p, true, { state, player: p, hex, type });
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
    // 派系能力说"不能用工具买铲子"（地质学家）：用工具的那部分一把都不许买
    if (toolSpades > 0 && !toolSpadesAllowed(state, p)) return null;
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

/**
 * 建工坊要付多少：双筑人一次建两座就是两份；每退一艘帆船抵掉一座的 1 工具、2 金币
 * （shipPay 抵第一座，shipPay2 抵第二座）。不建、或者已经全用船抵掉，就是空
 */
function workshopCostOf(build: boolean, double: boolean, shipPay: boolean, shipPay2: boolean): ResourceBundle {
    if (!build) return {};
    const total = scaleBundle(BUILD_WORKSHOP_COST, double ? 2 : 1);
    const saves = (shipPay ? 1 : 0) + (shipPay2 ? 1 : 0);
    return saves === 0 ? total : addBundles(total, { tools: -saves, coins: -2 * saves });
}

/**
 * 探险家（DIY）的外派工坊：这一格能不能把工坊当第二座建筑放上去。
 * 要开了这一项能力（模块的 outpostBuild）、这一格上已经有别的玩家一座建筑（别人摆的白色建筑也算，
 * 自己摆的白色建筑不算）、还没有第二座，并且和自己的一座建筑直接相邻（桥也算，引擎统一的相邻口径）
 */
export function outpostSpotOk(state: GameState, seat: Seat, hex: HexId): boolean {
    const h = state.hexes[hex];
    if (h === undefined || h.structure === null) return false;
    if (isHexLocked(state, hex)) return false;
    // 自己的建筑（含自己摆的白色建筑）那一格不行；别人的建筑、别人摆的白色建筑都可以
    if (h.structure.owner === seat) return false;
    if (h.second !== undefined) return false;
    const p = state.players[seat];
    if (!canBuildHere(state, p, hex, "workshop")) return false;
    const geo = geometryOf(state);
    // 仅认自己这一方的桥与虚拟桥，且不从外派工坊接力起算
    const bridges = bridgesFor(state, seat, geo);
    return Object.keys(state.hexes).some((id) => {
        const other = state.hexes[id].structure;
        return other !== null && other !== undefined && other.owner === seat && other.outpost !== true && isAdjacent(geo, bridges, hex, id);
    });
}

/** 这一格能不能放外派工坊（能力、格子的情况）——不看钱、不看主行动 */
export function canOutpostHere(state: GameState, seat: Seat, hex: HexId): boolean {
    if (factionModule(state.players[seat].faction)?.outpostBuild !== true) return false;
    return outpostSpotOk(state, seat, hex);
}

export function validateTerraformAndBuild(
    state: GameState, seat: Seat, hex: HexId, spades: number, build: boolean, flight = false, tunnel = false, shipPay = false, coinSpades = 0,
    double = false, shipPay2 = false, outpost = false, stack = false,
): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const p = state.players[seat];
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move";
    if (stack) {
        // 同一格再盖一座（小人族）：不改造、不飞、不挖、不一次两座；这一格得是自己的一座建筑、还没有第二座
        if (!build || spades !== 0 || flight || tunnel || double || shipPay2 || coinSpades !== 0) return "bad-move";
        if (factionModule(state.players[seat].faction)?.secondWorkshop !== true) return "bad-move";
        const own = h.structure;
        if (own === null || own.owner !== seat || own.neutral === true || own.outpost === true) return "bad-move";
        if (h.second !== undefined) return "bad-move";
        if (isHexLocked(state, hex)) return "bad-move";
        if (!canBuildHere(state, p, hex, "workshop")) return "bad-move";
        // 这一格本来就是自己的一座建筑：不看"够不够得着"
        if (p.buildingsLeft.workshop === 0) return "limit-reached";
        // 船扩的殖民：旁边有自己的帆船时可以退一艘抵掉这一座工坊的花费
        if (shipPay) return shipNextTo(state, seat, hex) === null ? "bad-move" : null;
        if (payResources(p, BUILD_WORKSHOP_COST) === null) return "insufficient-resources";
        return null;
    }
    if (outpost) {
        // 外派工坊：不改造、不飞、不挖、不一次两座、不退船抵费（那几样都要动这一格的地形或这一格的船）
        if (!build || spades !== 0 || flight || tunnel || double || shipPay || shipPay2 || coinSpades !== 0) return "bad-move";
        if (!canOutpostHere(state, seat, hex)) return "bad-move";
        if (!isInReach(state, seat, hex)) return "not-in-reach";
        if (p.buildingsLeft.workshop === 0) return "limit-reached";
        if (payResources(p, BUILD_WORKSHOP_COST) === null) return "insufficient-resources";
        return null;
    }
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
    // 双筑人：一格一次建两座工坊
    if (double) {
        if (!build || factionModule(state.players[seat].faction)?.stackedBuild !== true) return "bad-move";
        if ((state.players[seat].buildingsLeft.workshop ?? 0) < 2) return "limit-reached";
    }
    // 双筑人：第二座也用船抵费（旁边得还有一艘另外的船）
    if (shipPay2) {
        if (!double || !shipPay) return "bad-move";
        if (shipsNextTo(state, seat, hex).length < 2) return "bad-move";
    }

    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const discount = build ? buildSpadeDiscount(state, p, hex, build) : 0;
    const needed = build ? Math.max(0, distance - discount) : distance;
    if (!Number.isInteger(spades) || spades < 0 || spades > needed) return "bad-move";
    if (spades === 0 && !build) return "bad-move"; // 什么都不做
    if (build) {
        // 派系能力说这一格不能建（地质学家：工坊只能建在和自己 X 片相邻种类的地形上）
        if (!canBuildHere(state, p, hex, "workshop")) return "bad-move";
        if (spades !== needed) return "not-home-terrain"; // 改造完还不是家园地形，不能建
        if (double ? p.buildingsLeft.workshop < 2 : p.buildingsLeft.workshop === 0) return "limit-reached";
    }
    const breakdown = paidSpadesBreakdown(state, p, spades, coinSpades);
    if (breakdown === null) return "bad-move";
    // 用铲子马上拿到的派系奖励（哥布林的金币）和宫殿买铲奖励（航铲满级返金币）可以拿来付工坊的钱
    const first = addBundles(breakdown.cost, tunnel ? { tools: tunnelTools(state, seat) } : {});
    const then = workshopCostOf(build, double, shipPay, shipPay2);
    const instantGain = addBundles(build ? spadeGain(state, seat, spades) : {}, breakdown.extraGain);
    if (payWithSpadeGain(p, first, then, instantGain) === null) return "insufficient-resources";
    return null;
}

/**
 * 船扩：用与工坊所在格直接相邻的 1 艘帆船代替支付建造工坊的 1 工具 2 金币（terraformAndBuild 与免费铲子建工坊共用）。
 * 退回该帆船至供应堆、清除本回合已走记录、触发船厂技能 02/10 与能力板块「殖民得分」，以及可选的 -1 分换 1 箱决策。
 */
export function applyShipPayWorkshop(
    state: GameState, seat: Seat, hex: HexId, paidShip: number,
    player: PlayerState, turn: TurnInfo | null, pending: readonly Decision[], events: GameEvent[], tag = "",
): { player: PlayerState; turn: TurnInfo | null; pending: Decision[] } {
    const p = state.players[seat];
    const shipPos = { ...(player.shipPos ?? {}) };
    delete shipPos[paidShip];
    let nextPlayer: PlayerState = {
        ...player,
        shipPos,
        ships: Math.min(shipSlots(player), (player.ships ?? 0) + 1),
    };
    let nextPending = [...pending];
    // forBuild：这是"殖民"用的退船（回合计分板块的左半边按殖民算分），和换贸易标记的退船分开
    events.push({ type: "shipReturned", seat, ship: paidShip, forBuild: true });
    // 船厂技能板块（船扩）：02 用帆船抵工坊花费时多拿 2 箱；10 每用 1 艘船任选学科前进 1 级
    const extraBoxes = shipPayBoxes(p);
    if (extraBoxes > 0) {
        nextPlayer = { ...nextPlayer, boxes: addBoxes(nextPlayer.boxes ?? 0, extraBoxes) };
        events.push({ type: "resources", seat, delta: { boxes: extraBoxes }, reason: "shipSkill" });
    }
    const extraLevels = shipUseScience(p);
    for (let i = 0; i < extraLevels; i++) {
        nextPending = [{ id: `shipPay-${state.version}${tag}-level-${i}`, seat, kind: "scienceLevels", levels: 1 }, ...nextPending];
    }
    // 船扩能力板块「殖民得分」：每用 1 艘船代替付掉 1 个工坊的建造费用，得 3 分
    const coloniseVp = p.competencies.reduce((sum, id) => sum + (competencyDef(id)?.shipPayVp ?? 0), 0);
    if (coloniseVp > 0) {
        nextPlayer = { ...nextPlayer, vp: nextPlayer.vp + coloniseVp };
        events.push({ type: "resources", seat, delta: { vp: coloniseVp }, reason: "competency" });
    }
    // 船扩核心规则：退船抵费以后若手里至少有 1 分，可以选"失去 1 分换 1 交易点（1 箱）"，也可以什么都不换。
    // 72 版以前没有这个决定：老存档重放时不排，否则后面的指令全错位
    if ((state.contractVersion ?? CONTRACT_VERSION) >= 72 && nextPlayer.vp >= 1) {
        nextPending = [{ id: `shipPay-${state.version}${tag}-box`, seat, kind: "shipPayBox", hex }, ...nextPending];
    }
    let nextTurn = turn;
    if (nextTurn !== null) {
        const walk = { ...(nextTurn.shipWalk ?? {}) };
        delete walk[paidShip];
        nextTurn = {
            ...nextTurn,
            shipWalk: walk,
            shipPower: (nextTurn.shipPower ?? []).filter((s) => s !== paidShip),
            shipDone: (nextTurn.shipDone ?? []).filter((s) => s !== paidShip),
        };
    }
    return { player: nextPlayer, turn: nextTurn, pending: nextPending };
}

/**
 * 改造（可以只改一部分），并且可以选择建工坊；flight 为真时飞过去，tunnel 为真时挖隧道过去。
 * shipPay 为真时建工坊不付工坊的花费，改成把旁边的一艘帆船退回供应堆。调用前先用 validateTerraformAndBuild 检查
 */
export function applyTerraformAndBuild(
    state: GameState, seat: Seat, hex: HexId, spades: number, build: boolean, flight = false, tunnel = false, shipPay = false, coinSpades = 0,
    double = false, shipPay2 = false, outpost = false, stack = false,
): Applied {
    const p = state.players[seat];
    const h = state.hexes[hex];
    // 同一格再盖一座（小人族）：不改造地形，工坊落在这一格的第二座（付工坊的钱，或者退 1 艘帆船抵费）
    if (stack) {
        const nearShips = shipsNextTo(state, seat, hex);
        const paidShips = shipPay && nearShips.length > 0 ? [nearShips[0]] : [];
        const workshopCost = build && !shipPay ? BUILD_WORKSHOP_COST : {};
        let player: PlayerState = payResources(p, workshopCost)!;
        player = { ...player, buildingsLeft: { ...player.buildingsLeft, workshop: player.buildingsLeft.workshop - 1 } };
        const second: Structure = { owner: seat, type: "workshop", neutral: false, annex: false, city: h.structure?.city ?? null };
        let turn: TurnInfo = { ...state.turn!, mainActionDone: true, builtHexes: [...state.turn!.builtHexes, hex] };
        let pending = state.pending;
        const events: GameEvent[] = [{ type: "built", seat, hex, structure: "workshop", second: true }];
        if (Object.keys(workshopCost).length > 0) events.push({ type: "resources", seat, delta: negateBundle(workshopCost), reason: "build" });
        for (const ship of paidShips) {
            const paid = applyShipPayWorkshop(state, seat, hex, ship, player, turn, pending, events, "");
            player = paid.player;
            if (paid.turn !== null) turn = paid.turn;
            pending = paid.pending;
        }
        return {
            state: {
                ...state,
                hexes: { ...state.hexes, [hex]: { ...h, second } },
                players: state.players.map((q) => (q.seat === seat ? player : q)),
                pending,
                turn,
            },
            events,
        };
    }
    // 探险家的外派工坊：不改造地形，工坊当成这一格的第二座建筑放上去（付工坊的钱，别的什么都不动）
    if (outpost) {
        const paid = payResources(p, BUILD_WORKSHOP_COST)!;
        const player: PlayerState = { ...paid, buildingsLeft: { ...paid.buildingsLeft, workshop: paid.buildingsLeft.workshop - 1 } };
        const structure: Structure = { owner: seat, type: "workshop", neutral: false, annex: false, city: null, outpost: true };
        const turn = state.turn!;
        return {
            state: {
                ...state,
                hexes: { ...state.hexes, [hex]: { ...h, second: structure } },
                players: state.players.map((q) => (q.seat === seat ? player : q)),
                turn: { ...turn, mainActionDone: true, builtHexes: [...turn.builtHexes, hex] },
            },
            events: [
                { type: "built", seat, hex, structure: "workshop" },
                { type: "resources", seat, delta: negateBundle(BUILD_WORKSHOP_COST), reason: "build" },
            ],
        };
    }
    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const breakdown = paidSpadesBreakdown(state, p, spades, coinSpades)!;
    // 用船付的时候那几座工坊不要钱：只有铲子（和隧道）的花费
    const workshopCost = workshopCostOf(build, double, shipPay, shipPay2);
    const cost = addBundles(breakdown.cost, workshopCost);
    // 双筑人一次建两座：先用 shipPay 那艘抵第一座，有 shipPay2 再用另外一艘抵第二座
    const nearShips = build ? shipsNextTo(state, seat, hex) : [];
    const paidShips: number[] = [];
    if (build && shipPay && nearShips.length > 0) paidShips.push(nearShips[0]);
    if (build && shipPay2 && nearShips.length > 1) paidShips.push(nearShips[1]);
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
    player = payWithSpadeGain(player, breakdown.cost, workshopCost, instantGain)!;
    if (Object.keys(breakdown.extraGain).length > 0) {
        player = gainResources(player, breakdown.extraGain).player;
    }
    const terrain = build ? p.homeTerrain : terraformToward(h.terrain, p.homeTerrain, spades);
    if (terrain !== h.terrain) {
        const actualUsed = spades;
        events.push({ type: "terraformed", seat, hex, from: h.terrain, to: terrain, ...(actualUsed !== terrainDistance(h.terrain, terrain) ? { spades: actualUsed } : {}) });
    }
    if (build) {
        player = { ...player, buildingsLeft: { ...player.buildingsLeft, workshop: player.buildingsLeft.workshop - (double ? 2 : 1) } };
        events.push({ type: "built", seat, hex, structure: "workshop" });
        // 双筑人：这一格一次放两座，两座各算一次建造行动（邻居能吸两次能量）
        if (double) events.push({ type: "built", seat, hex, structure: "workshop" });
    }
    const turn = state.turn!;
    let nextTurn: TurnInfo | null = {
        ...turn,
        mainActionDone: true,
        builtHexes: build ? [...turn.builtHexes, ...(double ? [hex, hex] : [hex])] : turn.builtHexes,
    };
    // 用船付工坊：退回供应堆（地图上就没有了，编号空出来给以后的新船）
    for (let i = 0; i < paidShips.length; i += 1) {
        const paid = applyShipPayWorkshop(state, seat, hex, paidShips[i], player, nextTurn, pending, events, i === 0 ? "" : `-2`);
        player = paid.player;
        nextTurn = paid.turn;
        pending = paid.pending;
    }
    if (Object.keys(cost).length > 0) events.push({ type: "resources", seat, delta: negateBundle(cost), reason: build ? "build" : "terraform" });
    if (Object.keys(breakdown.extraGain).length > 0) events.push({ type: "resources", seat, delta: breakdown.extraGain, reason: "palaceAction" });
    events.push(...extra);
    void distance;

    const structure: Structure | null = build
        ? { owner: seat, type: "workshop", neutral: false, annex: false, city: null }
        : null;
    const hexState = build && double
        ? { ...h, terrain, structure, second: { owner: seat, type: "workshop" as const, neutral: false, annex: false, city: null } }
        : { ...h, terrain, structure };
    return {
        state: {
            ...state,
            hexes: { ...state.hexes, [hex]: hexState }, // 只改造不建时，自己的时间旅行板块还留着
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            pending,
            turn: nextTurn,
        },
        events,
    };
}