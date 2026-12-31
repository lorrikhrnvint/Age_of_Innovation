// 行动得分：本轮回合计分板块的左半边，加上手上回合奖励板块、能力板块的行动分。
// 不在每个行动里各写一遍，而是看这一步发生了哪些事件：建了工坊、升了行会、学科前进了几级……
// 每种事件算成"做了几次哪种行动"，再按板块加分。
import { bonusTileDef } from "./content/bonusTiles.js";
import { COMPETENCIES, hasExtraRoundScore, hasNearbyScore } from "./content/competencies.js";
import { nearbyPlayerCount } from "./rebuildExtra.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { bonusTilesOf } from "./extension.js";
import { palaceTilesOf } from "./palace.js";
import { activePalaceModules } from "./palaceExtension.js";
import { FINAL_ROUND_SCORES, ROUND_SCORE_TILES, type ScoreAction } from "./content/roundScores.js";
import { LAST_ROUND } from "./constants.js";
import { neighbors } from "./map.js";
import { geometryOf } from "./reach.js";
import { shipDecisions } from "./shipSkills.js";
import { terrainDistance } from "./terrain.js";
import type { Applied } from "./turn.js";
import type { Decision, GameEvent, GameState, HexId, MapGeometry, PlayerState, Seat, StructureType } from "./types.js";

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
    // 船扩：船厂（含白色/中立船厂）和宫殿、大学一样，统一记成"建大建筑一次"
    if (type === "palace" || type === "university" || type === "shipyard") return { bigBuilding: 1 };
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
        // 船扩的两种新计分行动：
        //  - 殖民：退一艘与工坊所在格紧邻的船，代替付 1 工具 2 金币（换贸易标记的退船不算）
        //  - 放置贸易标记：船停在别人建筑上换成自己的贸易标记
        case "shipReturned":
            return e.forBuild === true ? { colonise: 1 } : {};
        case "shipTraded":
            return { tradeMark: 1 };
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
    /** 船扩"城市得船"：拿着这块回合奖励板块组出城市时，要下水几艘帆船（按座位汇总，避免同一步组 2 座城生成重复决策编号） */
    const shipsWanted = new Map<Seat, number>();
    /** 拆城扩 24 起城得分：组出城市时按座位汇总每次"任选学科前进几级"（同样按座位汇总，避免重复编号） */
    const cityLevels = new Map<Seat, number[]>();
    for (const e of events) {
        if (!("seat" in e)) continue;
        // 回合奖励板块"城市得船"（船扩）与"起城得分"（拆城扩 24）：博物学家两块板都算
        if (e.type === "cityFounded") {
            for (const cityTile of bonusTilesOf(players[e.seat])) {
                const cityFound = bonusTileDef(cityTile, state.options).cityFound;
                if (cityFound !== undefined) {
                    if (cityFound.vp > 0) {
                        players = addVp(players, e.seat, cityFound.vp);
                        scored.push({ type: "resources", seat: e.seat, delta: { vp: cityFound.vp }, reason: "bonusTileAction" });
                    }
                    if (cityFound.ships > 0) shipsWanted.set(e.seat, (shipsWanted.get(e.seat) ?? 0) + cityFound.ships);
                }
                const levels = bonusTileDef(cityTile, state.options).cityFoundLevels;
                if (levels !== undefined && levels > 0) {
                    const list = cityLevels.get(e.seat) ?? [];
                    list.push(levels);
                    cityLevels.set(e.seat, list);
                }
            }
        }
        const done = scoreActions(geo, e);
        const fromTile = (done[tile.action] ?? 0) * tile.vp;
        if (fromTile > 0) {
            players = addVp(players, e.seat, fromTile);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromTile }, reason: "roundScore" });
            // 拆城扩 28 额外得分：按回合计分板得分时再得「该分数 -1」，
            // 只有"每推进 1 级学科得 1 分"那种计分板不给额外分（用户的口径）
            if (tile.action !== "level" && hasExtraRoundScore(players[e.seat])) {
                const extra = fromTile - 1;
                if (extra > 0) {
                    players = addVp(players, e.seat, extra);
                    scored.push({ type: "resources", seat: e.seat, delta: { vp: extra }, reason: "competencyAction" });
                }
            }
        }
        // 拆城扩 29 附近得分：紧邻其他玩家的格子上建 / 升级（含学校降成行会）建筑，按相邻的不同玩家数得分（和计分板无关）
        if (hasNearbyScore(players[e.seat]) && (e.type === "built" || e.type === "upgraded" || (e.type === "downgraded" && e.to === "guild"))) {
            const near = nearbyPlayerCount(state, e.seat, e.hex);
            if (near > 0) {
                players = addVp(players, e.seat, near);
                scored.push({ type: "resources", seat: e.seat, delta: { vp: near }, reason: "competencyAction" });
            }
        }
        const fromFinal = final === null ? 0 : (done[final.action] ?? 0) * final.vp;
        if (fromFinal > 0) {
            players = addVp(players, e.seat, fromFinal);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromFinal }, reason: "finalRoundScore" });
            // 拆城扩 28：第 6 轮的终局回合计分板也算（终局那几块都不是"每推进 1 级学科得 1 分"）
            if (final !== null && final.action !== "level" && hasExtraRoundScore(players[e.seat])) {
                const extra = fromFinal - 1;
                if (extra > 0) {
                    players = addVp(players, e.seat, extra);
                    scored.push({ type: "resources", seat: e.seat, delta: { vp: extra }, reason: "competencyAction" });
                }
            }
        }
        let fromBonus = 0;
        for (const bonusTile of bonusTilesOf(players[e.seat])) {
            const bonus = bonusTileDef(bonusTile, state.options).action;
            if (bonus !== undefined) fromBonus += (done[bonus.action] ?? 0) * bonus.vp;
        }
        if (fromBonus > 0) {
            players = addVp(players, e.seat, fromBonus);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromBonus }, reason: "bonusTileAction" });
        }
        // 宫殿板块"某种行动得几分"：女帝两块宫殿板块的加起来
        let fromPalace = 0;
        for (const tile of palaceTilesOf(players[e.seat])) {
            const palaceAction = palaceTileDef(tile, state.options).action;
            fromPalace += palaceAction === undefined ? 0 : (done[palaceAction.action] ?? 0) * palaceAction.vp;
        }
        if (fromPalace > 0) {
            players = addVp(players, e.seat, fromPalace);
            scored.push({ type: "resources", seat: e.seat, delta: { vp: fromPalace }, reason: "palaceAction" });
        }
        const fromPalaceExtra = activePalaceModules(players[e.seat]).reduce(
            (sum, mod) => sum + (mod.extraActionVp?.(state, e.seat, done) ?? 0), 0,
        );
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
    if (scored.length === 0 && shipsWanted.size === 0 && cityLevels.size === 0) return { state, events: [] };
    const after: GameState = { ...state, players };
    // 船扩"城市得船"：船照通常规则摆到码头旁边的河流格，一艘一个决策；放不下（没码头、河格占满、供应堆没船）
    // 就一艘也不下水，分数照样拿
    const ships = [...shipsWanted.entries()].flatMap(([seat, count]) => shipDecisions(
        { ...after, players }, seat, count, `cityShip-${state.version}-${seat}`,
    ));
    // 拆城扩 24 起城得分：每座城市一次"任选学科前进 2 级"
    const levels = [...cityLevels.entries()].flatMap(([seat, list]) => list.map((lv, i): Decision => ({
        id: `cityScore-${state.version}-${seat}-${i}`, seat, kind: "scienceLevels", levels: lv,
    })));
    const pending = [...levels, ...ships];
    return {
        state: pending.length === 0 ? after : { ...after, pending: [...after.pending, ...pending] },
        events: scored,
    };
}