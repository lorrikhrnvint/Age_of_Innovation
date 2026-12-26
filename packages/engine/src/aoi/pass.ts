// 主行动"pass"：这一轮不再行动。
//  1. 拿手上回合奖励板块的 pass 奖励（按自己的某种建筑数量得分、或者学科前进），
//     再拿能力板块、宫殿板块、创新板块的 pass 奖励
//  2. 从场上拿一块新的回合奖励板块，连同上面积攒的金币（第 6 轮没有这一步）
//  3. 旧的板块放回场上，正面朝上，上面没有金币
//  4. 下一轮的行动顺序按 pass 的先后排
import { DISCIPLINES, LAST_ROUND } from "./constants.js";
import { bonusTileDef } from "./content/bonusTiles.js";
import { COMPETENCIES } from "./content/competencies.js";
import { factionOf } from "./faction.js";
import { innovationPassVp } from "./innovation.js";
import { palacePassVp } from "./palace.js";
import { sacrificePower } from "./power.js";
import { structuresOf } from "./reach.js";
import { isCoastal } from "./ships.js";
import { structuresOn } from "./stack.js";
import { checkMainAction, type Applied } from "./turn.js";
import type { BonusTileId, BuildingType, Decision, GameEvent, GameState, PlayerState, RuleError, Seat, StructureType } from "./types.js";

export function validatePass(state: GameState, seat: Seat, bonusTile: BonusTileId | null): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    if (state.round === LAST_ROUND) return bonusTile === null ? null : "bad-move";
    if (bonusTile === null) return "bad-move"; // 第 1~5 轮一定要拿一块
    if (!state.board.bonusTiles.some((t) => t.id === bonusTile)) return "tile-unavailable";
    return null;
}

/** 这位玩家有几座 types 里的建筑（拆过的格子两座都算） */
function countBuildings(state: GameState, seat: Seat, types: BuildingType[]): number {
    return structuresOf(state, seat)
        .flatMap((h) => structuresOn(state.hexes[h]))
        .filter((s) => types.some((t) => t === s.type)).length;
}

/**
 * 版图上自己的贸易标记有几个（别人建筑上的那些小剪影，格子的 marks 数组里自己的）
 */
export function tradeMarksOnBoard(state: GameState, seat: Seat): number {
    return Object.values(state.hexes).reduce(
        (sum, h) => sum + (h.marks ?? []).filter((m) => m === seat).length, 0,
    );
}

/** 沿河（临河地形格）上自己的宫殿 / 大学 / 船厂 / 纪念碑有几座，中立的（白色）也算，拆过的格子两座都算 */
export function coastalBigBuildings(state: GameState, seat: Seat): number {
    const big: StructureType[] = ["palace", "university", "shipyard", "monument"];
    let count = 0;
    for (const [hex, h] of Object.entries(state.hexes)) {
        if (!isCoastal(state, hex)) continue;
        count += structuresOn(h).filter((s) => s.owner === seat && big.some((t) => t === s.type)).length;
    }
    return count;
}

/**
 * 能力板块的 pass 奖励一共几分：
 *  - lowestScience：最低的那门学科有几级就得几分
 *  - cityTiles：每个城市板块 2 分
 *  - bigBuildings：沿河的宫殿 / 大学 / 船厂 / 纪念碑（白色的也算）每座 2 分（船扩「大建得分」）
 *  - tradeMarks：1 分，再加上版图上自己每 3 个贸易标记 2 分（船扩「贸易跳过分」）
 */
export function competencyPassVp(state: GameState, seat: Seat): number {
    const p = state.players[seat];
    let vp = 0;
    for (const c of p.competencies) {
        const pass = COMPETENCIES[c].pass;
        if (pass === "lowestScience") vp += Math.min(...DISCIPLINES.map((d) => p.science[d]));
        if (pass === "cityTiles") vp += 2 * p.cityTiles.length;
        if (pass === "bigBuildings") vp += 2 * coastalBigBuildings(state, seat);
        if (pass === "tradeMarks") vp += 1 + 2 * Math.floor(tradeMarksOnBoard(state, seat) / 3);
    }
    return vp;
}

/** pass。调用前先用 validatePass 检查 */
export function applyPass(state: GameState, seat: Seat, bonusTile: BonusTileId | null): Applied {
    const p = state.players[seat];
    const events: GameEvent[] = [];
    const pending: Decision[] = [...state.pending];
    let player = p;

    // 1. pass 奖励
    const bonus = p.bonusTile === null ? undefined : bonusTileDef(p.bonusTile, state.options).pass;
    if (bonus !== undefined) {
        const count = countBuildings(state, seat, bonus.buildings);
        if (bonus.vp > 0 && count > 0) {
            player = { ...player, vp: player.vp + bonus.vp * count };
            events.push({ type: "resources", seat, delta: { vp: bonus.vp * count }, reason: "pass" });
        }
        for (let i = 0; i < count * bonus.levels; i++) {
            pending.push({ id: `pass-${state.version}-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
    }
    // 回合奖励板块"桥"（过去与未来扩展）：自己每座桥几分
    const bridgeVp = p.bonusTile === null ? 0 : bonusTileDef(p.bonusTile, state.options).passBridgeVp ?? 0;
    const bridges = state.bridges.filter((b) => b.owner === seat).length;
    if (bridgeVp > 0 && bridges > 0) {
        player = { ...player, vp: player.vp + bridgeVp * bridges };
        events.push({ type: "resources", seat, delta: { vp: bridgeVp * bridges }, reason: "pass" });
    }
    // 回合奖励板块"跳过信仰+船"（船扩）：版图上自己每 3 个贸易标记，任选学科前进 1 级
    const perMarks = p.bonusTile === null ? undefined : bonusTileDef(p.bonusTile, state.options).passTradeMarks;
    if (perMarks !== undefined) {
        const levels = Math.floor(tradeMarksOnBoard(state, seat) / perMarks.per) * perMarks.levels;
        for (let i = 0; i < levels; i++) {
            pending.push({ id: `pass-${state.version}-marks-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
    }
    const fromCompetencies = competencyPassVp(state, seat);
    if (fromCompetencies > 0) {
        player = { ...player, vp: player.vp + fromCompetencies };
        events.push({ type: "resources", seat, delta: { vp: fromCompetencies }, reason: "competencyPass" });
    }
    const fromPalace = palacePassVp(state, seat);
    if (fromPalace > 0) {
        player = { ...player, vp: player.vp + fromPalace };
        events.push({ type: "resources", seat, delta: { vp: fromPalace }, reason: "palacePass" });
    }
    const fromInnovations = innovationPassVp(state, seat);
    if (fromInnovations > 0) {
        player = { ...player, vp: player.vp + fromInnovations };
        events.push({ type: "resources", seat, delta: { vp: fromInnovations }, reason: "innovationPass" });
    }
    // 奥马尔 pyc：自己的每座中立建筑从两样里挑一样（排一个决策，几座拿第一样自己定）。没有这项能力的派系不排
    const perNeutral = factionOf(state, seat).passPerNeutral;
    if (perNeutral !== undefined) {
        const count = Object.values(state.hexes).filter((h) => h.structure?.owner === seat && h.structure.neutral).length;
        if (count > 0) pending.push({ id: `faction-${state.version}-pass-neutral`, seat, kind: "split", count, options: perNeutral });
    }


    // 2、3. 换回合奖励板块（第 6 轮不换）
    let tiles = state.board.bonusTiles;
    if (bonusTile !== null) {
        const taken = tiles.find((t) => t.id === bonusTile)!;
        tiles = tiles.filter((t) => t.id !== bonusTile);
        if (p.bonusTile !== null) tiles = [...tiles, { id: p.bonusTile, coins: 0 }];
        player = { ...player, bonusTile, coins: player.coins + taken.coins };
        events.push({ type: "tileTaken", seat, tile: bonusTile, kind: "bonus" });
        if (taken.coins > 0) events.push({ type: "resources", seat, delta: { coins: taken.coins }, reason: "bonusTile" });
    }

    // 最后一轮（第 6 轮）pass 以后不会再行动了：碗 II 里能牺牲的能量全部牺牲掉，碗 III 里的能量终局时能换分
    const sacrifices = Math.floor(player.power[1] / 2);
    if (state.round === LAST_ROUND && sacrifices > 0) {
        player = { ...player, power: sacrificePower(player.power, sacrifices)! };
    }

    // 4. 记下 pass 的先后，下一轮按这个顺序行动
    player = { ...player, passed: true };
    events.push({ type: "passed", seat, bonusTile });
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            board: { ...state.board, bonusTiles: tiles },
            nextTurnOrder: [...state.nextTurnOrder, seat],
            pending,
            turn: { ...state.turn!, mainActionDone: true },
        },
        events,
    };
}