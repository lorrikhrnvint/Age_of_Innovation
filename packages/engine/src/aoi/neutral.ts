// 中立建筑：能力板块"塔楼"（以后还有创新板块、奥马尔）给的建筑，不从规划板上拿，算作自己的建筑。
//  - 拿到时马上放：放在可达范围内一个空的陆地格上，也可以选择不放（之后也不能再放）
//  - 行动阶段放的时候，够不着的格子可以飞过去（宫殿板块 9）、挖隧道过去（鼹鼠），代价和奖励跟改造并建造时一样
//  - 不是家园地形就先改造，铲子只能用工具买（价格看改造轨），不能用免费铲子
//  - 放下算"建造"：邻居可以吸能，可以组成城市；不能升级
//  - 能量值：塔楼 2、纪念碑 4，和玩家建筑同名的就用那种建筑的能量值（STRUCTURE_POWER）
import { spadeCost, toolSpadesAllowed } from "./build.js";
import { occupiedError } from "./chrono.js";
import { payFlight, validateFlight } from "./flight.js";
import { isInReach } from "./reach.js";
import { addBundles, negateBundle, payResources } from "./resources.js";
import { isCoastal, shipReachSet } from "./ships.js";
import { payTunnel, tunnelTools, validateTunnel } from "./tunnel.js";
import { terrainDistance } from "./terrain.js";
import type { Applied } from "./turn.js";
import type { GameEvent, GameState, HexId, ResourceBundle, RuleError, Seat } from "./types.js";

/** 在 hex 放中立建筑要付多少：改成家园地形要几把铲子，用工具买 */
export function neutralBuildingCost(state: GameState, seat: Seat, hex: HexId): ResourceBundle {
    const p = state.players[seat];
    return spadeCost(p, terrainDistance(state.hexes[hex].terrain, p.homeTerrain));
}

/**
 * 能不能在 hex 放中立建筑。flight 为真时飞过去（宫殿板块 9，付 1 学者），tunnel 为真时挖隧道过去（鼹鼠，付工具）：
 * 只有行动阶段能用，两个不能一起用；能不能飞到、挖到照飞行、隧道自己的规则
 */
export function validateNeutralBuilding(state: GameState, seat: Seat, hex: HexId, flight = false, tunnel = false): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "neutralBuilding") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move"; // 不存在的格子，或者是河流
    // 船扩创新板块 22 船坞：中立船坞只能建造在沿河地形格
    if (d.structure === "shipyard" && !isCoastal(state, hex)) return "invalid-choice";
    const occupied = occupiedError(state, seat, hex); // 有建筑，或者有别人的时间旅行板块
    if (occupied !== null) return occupied;
    if (flight && tunnel) return "bad-move";
    if (flight || tunnel) {
        if (state.phase !== "actions") return "invalid-choice"; // 开局拿到的中立建筑不能飞、不能挖
        const error = tunnel ? validateTunnel(state, seat, hex) : validateFlight(state, seat, hex);
        if (error !== null) return error;
    } else if (!isInReach(state, seat, hex) && !shipReachSet(state, seat).has(hex)) {
        return "not-in-reach";
    }
    const p = state.players[seat];
    const distance = terrainDistance(h.terrain, p.homeTerrain);
    if (distance > 0 && !toolSpadesAllowed(state, p)) return "bad-move";
    const cost = addBundles(neutralBuildingCost(state, seat, hex), tunnel ? { tools: tunnelTools(state, seat) } : {});
    if (payResources(p, cost) === null) return "insufficient-resources";
    return null;
}

/**
 * 在 hex 放下队列第一个决策要的中立建筑；flight 为真时飞过去，tunnel 为真时挖隧道过去（付的、得的和改造并建造时一样，
 * DIY 版飞行、隧道给的学科前进排在队列最前面）。调用前先用 validateNeutralBuilding 检查
 */
export function applyNeutralBuilding(state: GameState, seat: Seat, hex: HexId, flight = false, tunnel = false): Applied {
    const d = state.pending[0];
    if (d.kind !== "neutralBuilding") throw new Error("队列第一个不是中立建筑");
    const p = state.players[seat];
    const h = state.hexes[hex];
    const cost = neutralBuildingCost(state, seat, hex);
    const events: GameEvent[] = [];
    if (h.terrain !== p.homeTerrain) {
        events.push({ type: "terraformed", seat, hex, from: h.terrain, to: p.homeTerrain });
    }
    events.push({ type: "built", seat, hex, structure: d.structure });
    if (Object.keys(cost).length > 0) events.push({ type: "resources", seat, delta: negateBundle(cost), reason: "build" });
    let player = payResources(p, cost)!;
    let pending = state.pending.slice(1);
    if (flight) {
        const flown = payFlight(state, player, d.id);
        player = flown.player;
        events.push(flown.event);
        pending = [...flown.decisions, ...pending];
    }
    if (tunnel) {
        const dug = payTunnel(state, player, d.id);
        player = dug.player;
        events.push(dug.event);
        pending = [...dug.decisions, ...pending];
    }

    // 算作在这一回合建造：结束回合时邻居吸能
    const turn = state.turn !== null && state.turn.seat === seat
        ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
        : state.turn;
    return {
        state: {
            ...state,
            hexes: {
                ...state.hexes,
                // 只换地形和建筑，格子上原来别的记号（占卜师的学者 seer、时间旅行、贸易标记、改造家 second……）留着：
                // 占卜师要靠格子上的 seer 把学者收回供应区，整格重写会把它悄悄抹掉
                [hex]: {
                    ...h,
                    terrain: p.homeTerrain,
                    structure: { owner: seat, type: d.structure, neutral: true, annex: false, city: null },
                },
            },
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            turn,
            pending,
        },
        events,
    };
}