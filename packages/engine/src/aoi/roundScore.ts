// 行动得分：本轮回合计分板块的左半边，加上手上回合奖励板块、能力板块的行动分。
// 不在每个行动里各写一遍，而是看这一步发生了哪些事件：建了工坊、升了行会、学科前进了几级……
// 每种事件算成"做了几次哪种行动"，再按板块加分。
import { bonusTileDef } from "./content/bonusTiles.js";
import { COMPETENCIES } from "./content/competencies.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { activePalace } from "./palace.js";
import { activePalaceModule } from "./palaceExtension.js";
import { FINAL_ROUND_SCORES, ROUND_SCORE_TILES, type ScoreAction } from "./content/roundScores.js";
import { LAST_ROUND } from "./constants.js";
import { neighbors } from "./map.js";
import { geometryOf } from "./reach.js";
import { terrainDistance } from "./terrain.js";
import type { Applied } from "./turn.js";
import type { GameEvent, GameState, HexId, MapGeometry, PlayerState, Seat, StructureType } from "./types.js";

/** 河边：至少有一个邻居是河流格 */
export function isRiverside(geo: MapGeometry, hex: HexId): boolean {
    return neighbors(geo, hex).some((n) => geo.byId[n].river);
}

/** 版图边缘：最外圈的格子（河流格也算在版图里），邻居不到 6 个 */
export function isBorder(geo: MapGeometry, hex: HexId): boolean {
    return neighbors(geo, hex).length < 6;
}

/** 建成了一座 type：算哪种行动。工坊另外看是不是河边、版图边缘；塔楼、纪念碑不算 */
function buildingAction(type: StructureType): Partial<Record<ScoreAction, number>> {
    if (type === "guild") return { guild: 1 };
    if (type === "school") return { school: 1 };
    if (type === "palace" || type === "university") return { bigBuilding: 1 };
    return {};
}

/** 一个事件算做了几次哪些行动；和得分无关的事件返回空对象 */
export function scoreActions(geo: MapGeometry, e: GameEvent): Partial<Record<ScoreAction, number>> {
    switch (e.type) {
        case "built": {
            if (e.structure !== "workshop") return buildingAction(e.structure); // 直接放下的行会（宫殿板块 16）等
            const done: Partial<Record<ScoreAction, number>> = { workshop: 1 };
            if (isRiverside(geo, e.hex)) done.riverWorkshop = 1;
            if (isBorder(geo, e.hex)) done.borderWorkshop = 1;
            return done;
        }
        case "upgraded":
        case "downgraded": // 学校变回行会（宫殿板块 3）也算建了一座行会
            return buildingAction(e.to);
        case "terraformed":
            return { spade: e.spades ?? terrainDistance(e.from, e.to) }; // 改造了几步就是用了几把铲子（减铲时以实际用铲数为准）
        case "science":
            return { level: e.to - e.from };
        case "scholarSent":
            return { scholar: 1 };
        case "track":
            return { track: e.to - e.from };
        case "tileTaken":
            if (e.kind === "city") return { city: 1 };
            if (e.kind === "innovation") return { innovation: 1 };
            return {};
        default:
            return {};
    }
}

/** 给 seat 加 vp 分 */
function addVp(players: PlayerState[], seat: Seat, vp: number): PlayerState[] {
    return players.map((p) => (p.seat === seat ? { ...p, vp: p.vp + vp } : p));
}

/**
 * 按这一步发生的事件加行动分：本轮的回合计分板块、做事的人手上的回合奖励板块和能力板块，
 * 第 6 轮再加上终局回合计分板块。
 * 只在行动阶段算：开局放工坊、轮末科学奖励给的铲子都不得分
 */
export function actionPoints(state: GameState, events: GameEvent[]): Applied {
    if (state.phase !== "actions") return { state, events: [] };
    const geo = geometryOf(state);
    const tile = ROUND_SCORE_TILES[state.board.roundScores[state.round - 1]];
    const final = state.round === LAST_ROUND ? FINAL_ROUND_SCORES[state.board.finalRoundScore] : null;
    let players = state.players;
    const scored: GameEvent[] = [];
    for (const e of events) {
        if (!("seat" in e)) continue;
        const done = scoreActions(geo, e);
        const fromTile = (done[tile.action] ?? 0) * tile.vp;
        if (fromTile > 0) {
            players = addVp(players, e.seat, fromTile);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromTile }, reason: "roundScore" });
        }
        const fromFinal = final === null ? 0 : (done[final.action] ?? 0) * final.vp;
        if (fromFinal > 0) {
            players = addVp(players, e.seat, fromFinal);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromFinal }, reason: "finalRoundScore" });
        }
        const bonusTile = players[e.seat].bonusTile;
        const bonus = bonusTile === null ? undefined : bonusTileDef(bonusTile, state.options).action;
        const fromBonus = bonus === undefined ? 0 : (done[bonus.action] ?? 0) * bonus.vp;
        if (fromBonus > 0) {
            players = addVp(players, e.seat, fromBonus);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromBonus }, reason: "bonusTileAction" });
        }
        const palace = activePalace(players[e.seat]);
        const palaceAction = palace === null ? undefined : palaceTileDef(palace, state.options).action;
        const fromPalace = palaceAction === undefined ? 0 : (done[palaceAction.action] ?? 0) * palaceAction.vp;
        if (fromPalace > 0) {
            players = addVp(players, e.seat, fromPalace);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromPalace }, reason: "palaceAction" });
        }
        const fromPalaceExtra = activePalaceModule(players[e.seat])?.extraActionVp?.(state, e.seat, done) ?? 0;
        if (fromPalaceExtra > 0) {
            players = addVp(players, e.seat, fromPalaceExtra);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromPalaceExtra }, reason: "palaceAction" });
        }
        for (const c of players[e.seat].competencies) {
            const action = COMPETENCIES[c].action;
            const fromCompetency = action === undefined ? 0 : (done[action.action] ?? 0) * action.vp;
            if (fromCompetency > 0) {
                players = addVp(players, e.seat, fromCompetency);
                scored.push({ type: "resources", seat: e.seat, delta: { vp: fromCompetency }, reason: "competencyAction" });
            }
        }
    }
    if (scored.length === 0) return { state, events: [] };
    return { state: { ...state, players }, events: scored };
}