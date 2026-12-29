// 第一层适配：将 @aoi/engine 的权威 GameState 转换为 AoI-Value 的 AoiValueBoard 输入结构
// 包含：
//  1. 地图格号转换（河流格计列号的引擎 HexId → 只数陆地格的 81 格编号，复用 engineHexToBga）
//  2. 全量数字编号对照表（派系、能力板、创新板、回合计分板、奖励板、书本与能量行动）
//  3. 宫殿「已拿未建 (plan)」与「已建生效 (palace)」严格区分
//  4. 扩展 / DIY / 民间派系条件掩码（未知或被 DIY 改版的专属编号置 -1 / 0，防特征越界与误套原版数值）
//  5. 跨轮过渡与已 pass 座位对齐：
//     - scienceBonus / income 过渡阶段通过引擎原生 advance + 确定性子决策快进到下一轮 actions 起点
//     - 第 1~5 轮已 pass 座位投影至下一轮收入后的 actions 起点（贴合 AoI-Value 2.2x 轮首训练分布，消除同轮未跨轮 OOD 幻觉与 pass 分双计）
import {
    DISCIPLINES, LAST_ROUND, STRUCTURE_POWER, activePalace, advance, applyLeech, applyMove, getLegalMoves,
    reachSet, resourceValue, scienceCap, terrainDistance,
    type BookActionId, type BonusTileId, type CompetencyId, type Discipline, type FinalRoundScoreId,
    type GameState, type HexId, type InnovationId, type Move, type OfficialFactionId, type PowerActionId,
    type RoundScoreId, type Seat, type Structure, type StructureType, type Terrain,
} from "@aoi/engine/aoi";
import {
    isOfficialUnmodifiedBonusTile, isOfficialUnmodifiedBookAction, isOfficialUnmodifiedCompetency,
    isOfficialUnmodifiedFaction, isOfficialUnmodifiedInnovation, isOfficialUnmodifiedPalace,
} from "../features/commonFeatures.js";
import { engineHexToBga } from "../replay/coordMap.js";
import type {
    AoiBuildingChar, AoiEventKey, AoiTerrainChar, AoiValueBoard, AoiValueBuilding, AoiValueMapId, AoiValuePlayer,
} from "./encode.js";

const TERRAIN_TO_CHAR: Record<Terrain, AoiTerrainChar> = {
    desert: "D",
    plains: "P",
    swamp: "S",
    lake: "L",
    forest: "F",
    mountain: "M",
    wasteland: "W",
};

const STRUCTURE_TO_CHAR: Record<StructureType, AoiBuildingChar> = {
    workshop: "w",
    guild: "g",
    school: "s",
    palace: "p",
    university: "u",
    tower: "t",
    monument: "m",
    // 船扩的船厂（3 点能量）：Aoi-Value 的编码里没有这一种，按能量值最接近的大学算（电脑对手不开船扩）
    shipyard: "u",
};

/** AoI-Value 内部 12 基础派系编号（经 sample.jsonl + encode.mjs 校验） */
export const AOI_VALUE_FACTION_ID: Partial<Record<OfficialFactionId, number>> = {
    felines: 0,
    inventors: 1,
    blessed: 2,
    goblins: 3,
    illusionists: 4,
    lizards: 5,
    monks: 6,
    moles: 7,
    navigators: 8,
    omar: 9,
    philosophers: 10,
    psychics: 11,
};

/** AoI-Value 内部 12 基础能力板块编号 */
export const AOI_VALUE_COMPETENCY_ID: Partial<Record<CompetencyId, number>> = {
    incomeToolLevel: 0,
    incomeVpCoins: 1,
    incomeBookPower: 2,
    bonusToolVpCoins: 3,
    bonusSpades: 4,
    annexes: 5,
    actionPower4: 6,
    scholarVp: 7,
    passCityVp: 8,
    borderWorkshopVp: 9,
    tower: 10,
    passLowestScience: 11,
};

/** AoI-Value 内部 18 基础创新板块编号 */
export const AOI_VALUE_INNOVATION_ID: Partial<Record<InnovationId, number>> = {
    deusExMachina: 0,
    tradingRoutes: 1,
    professors: 2,
    architecture: 3,
    census: 4,
    colleges: 5,
    sewerage: 6,
    leagueOfCities: 7,
    libraries: 8,
    communications: 9,
    steamPower: 10,
    steel: 11,
    workshop: 12,
    guild: 13,
    school: 14,
    university: 15,
    palace: 16,
    monument: 17,
};

export const AOI_VALUE_BONUS_ID: Partial<Record<BonusTileId, number>> = {
    riverWorkshop: 0,
    scholarSend: 1,
    guildBuild: 2,
    bigBuildingsPass: 3,
    spadeAction: 4,
    bridgeAction: 5,
    levelAction: 6,
    schoolsPass: 7,
    power4coins2: 8,
    coins6: 9,
};

export const AOI_VALUE_ROUND_SCORE_ID: Record<RoundScoreId, number> = {
    workshopLaw: 0,
    workshopBanking: 1,
    guildLaw: 2,
    guildMedicine: 3,
    schoolBanking: 4,
    bigMedicine: 5,
    bigBanking: 6,
    spadeEngineering: 7,
    levelMedicine: 8,
    cityEngineering: 9,
    trackEngineering: 10,
    innovationLaw: 11,
    // 船扩加的 4 块牌这个训练好的价值模型里没有对应的特征位（特征向量固定 392 维、只有基础那 12 块的位置）：
    // 记 -1，one-hot 全 0、TILES 查不到就按"这一轮不计分"算，不给模型乱塞一个近似的牌
    coloniseMedicine: -1,
    tradeMarkEngineering: -1,
    cityLaw: -1,
    tradeMarkBanking: -1,
    tradeMarkBankingSailing: -1,
};

export const AOI_VALUE_FINAL_ROUND_EXTRA: Record<FinalRoundScoreId, [AoiEventKey, number]> = {
    guild: ["g", 3],
    borderWorkshop: ["edge", 3],
    school: ["s", 4],
    workshop: ["w", 2],
    // 船扩的两块：这个训练好的价值模型只有"建大建筑"这一位，没有"放置贸易标记"；
    // 贸易标记那块记 0 分（等于这一项对模型不计分），大建筑那块照 5 分算
    tradeMark: ["w", 0],
    bigBuilding: ["big", 5],
};

// 训练时只有版图上这 6 格；船扩新加的 3 个公共行动不进这一列（按"不认识的格子"跳过）
const POWER_ACTION_INDEX: Partial<Record<PowerActionId, number>> = {
    bridge: 0,
    scholar: 1,
    tools2: 2,
    coins7: 3,
    spade1: 4,
    spade2: 5,
};

const BOOK_ACTION_INDEX: Partial<Record<BookActionId, number>> = {
    power5: 0,
    levels2: 1,
    coins6: 2,
    freeGuild: 3,
    guildVp: 4,
    spade3: 5,
};

const ALL_SPECIAL_KEYS = ["p", "b", "k", "f", "i0", "i2"] as const;

function mapPlayerSpecialsUsed(specialsUsed: readonly string[], passed: boolean): string[] {
    if (passed) return [...ALL_SPECIAL_KEYS];
    const out = new Set<string>();
    for (const src of specialsUsed) {
        if (src.startsWith("palace:")) out.add("p");
        else if (src.startsWith("bonus:")) out.add("b");
        else if (src === "competency:actionPower4") out.add("k");
        else if (src === "faction") out.add("f");
        else if (src === "innovation:deusExMachina") out.add("i0");
        else if (src === "innovation:professors") out.add("i2");
    }
    return [...out];
}

function pickPrimaryStructure(s1: Structure, s2?: Structure): AoiValueBuilding {
    if (s2 === undefined) {
        return {
            i: s1.owner,
            t: STRUCTURE_TO_CHAR[s1.type],
            neutral: s1.neutral,
            annex: s1.annex,
            city: s1.city !== null,
        };
    }
    const primary = STRUCTURE_POWER[s2.type] > STRUCTURE_POWER[s1.type] ? s2 : s1;
    return {
        i: primary.owner,
        t: STRUCTURE_TO_CHAR[primary.type],
        neutral: primary.neutral && (s1.neutral && s2.neutral),
        annex: s1.annex || s2.annex,
        city: s1.city !== null || s2.city !== null,
    };
}

const fastForwardCache = new WeakMap<GameState, GameState>();
const nextRoundProjCache = new WeakMap<GameState, GameState>();
const opponentLeechCache = new WeakMap<GameState, Map<Seat, GameState>>();

/**
 * 模拟结算队列前端属于「其他座位（非 excludeSeat）」的待回应吸能决策：
 *  - 结束回合后，本回合建造/升级触发的对手付费吸能会挂在 state.pending 中尚未生效；
 *  - 若直接把含未结算 leech 的 endState 送进 AoI-Value，对手能量碗和 VP 毫无变化，oppWeight 无法感知送能代价；
 *  - 按轮次与已 pass 状态模拟对手理性回应（第 6 轮已 pass 必拒付费吸能；第 1~4 轮及第 5 轮未 pass/低代价接受；第 6 轮未 pass 仅接受 ≤2 分代价），
 *    让对手能量增益真实反映到 AoI-Value 四座相对评估中。
 */
export function settlePendingOpponentLeeches(state: GameState, excludeSeat: Seat): GameState {
    if (state.phase !== "actions" || state.pending.length === 0) return state;
    const first = state.pending[0];
    if (first.kind !== "leech" || first.seat === excludeSeat) return state;

    let bySeat = opponentLeechCache.get(state);
    const cached = bySeat?.get(excludeSeat);
    if (cached !== undefined) return cached;

    let s = state;
    let guard = 0;
    while (s.phase === "actions" && s.pending.length > 0 && guard++ < 16) {
        const d = s.pending[0];
        if (d.kind !== "leech" || d.seat === excludeSeat) break;
        const opp = s.players[d.seat];
        let accept = false;
        if (d.vpCost === 0) {
            accept = true;
        } else if (s.round < LAST_ROUND) {
            accept = s.round <= 4 || !opp.passed || d.vpCost <= 2;
        } else {
            // 第 6 轮：已 pass 能量仅 5:1 折分绝不付 VP 吸能；未 pass 时仅在低代价（≤2 VP，即 2~3 能量）接受
            accept = !opp.passed && d.vpCost <= 2;
        }
        try {
            s = applyLeech(s, d.seat, accept).state;
        } catch {
            break;
        }
    }

    if (bySeat === undefined) {
        bySeat = new Map();
        opponentLeechCache.set(state, bySeat);
    }
    bySeat.set(excludeSeat, s);
    return s;
}

function tryApplyStep(state: GameState, seat: Seat, move: Move): GameState | null {
    try {
        return applyMove(state, seat, move).state;
    } catch {
        return null;
    }
}

/**
 * 将停留在 scienceBonus 或 income 过渡阶段的局面确定性快进到下一轮 actions（或第 6 轮 ended）：
 *  - bookColor：优先补齐数量最少的学科书（便于凑齐展示区 2 本同色门槛）
 *  - scienceLevels：有 passLowestScience 时抬最低学科，否则优先推未满 9 级的最高学科
 *  - spades（轮末非建造免费铲）：优先把可达空地朝家园地形推进
 */
export function fastForwardToActionsPhase(state: GameState): GameState {
    if (state.phase !== "scienceBonus" && state.phase !== "income") return state;
    const cached = fastForwardCache.get(state);
    if (cached !== undefined) return cached;

    let s = advance(state);
    let guard = 0;
    while ((s.phase === "scienceBonus" || s.phase === "income") && guard++ < 64) {
        const d = s.pending[0];
        if (d === undefined) {
            const next = advance(s);
            if (next === s) break;
            s = next;
            continue;
        }
        const pSeat = d.seat;
        const p = s.players[pSeat];
        let move: Move | null = null;
        if (d.kind === "bookColor") {
            const counts: Record<Discipline, number> = { ...p.books };
            const pickBooks: Partial<Record<Discipline, number>> = {};
            for (let k = 0; k < d.count; k++) {
                let bestD: Discipline = DISCIPLINES[0];
                for (const disc of DISCIPLINES) {
                    if (counts[disc] < counts[bestD]) bestD = disc;
                }
                counts[bestD]++;
                pickBooks[bestD] = (pickBooks[bestD] ?? 0) + 1;
            }
            move = { t: "decide", id: d.id, choice: { kind: "bookColor", books: pickBooks } };
        } else if (d.kind === "scienceLevels") {
            const hasLowest = p.competencies.includes("passLowestScience");
            let bestDisc: Discipline | null = null;
            let bestScore = -Infinity;
            for (const disc of DISCIPLINES) {
                const lv = p.science[disc];
                if (lv >= scienceCap(s, pSeat, disc)) continue;
                const sc = hasLowest ? -lv : (lv < 9 ? lv : lv - 2);
                if (sc > bestScore) {
                    bestScore = sc;
                    bestDisc = disc;
                }
            }
            move = bestDisc !== null
                ? { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline: bestDisc } }
                : { t: "decide", id: d.id, choice: { kind: "scienceLevels", skip: true } };
        } else if (d.kind === "scienceKey") {
            move = { t: "decide", id: d.id, choice: { kind: "scienceKey", useKey: true } };
        } else if (d.kind === "spades") {
            let bestHex: HexId | null = null;
            let bestDist = 99;
            if (d.spades > 0) {
                for (const hex of reachSet(s, pSeat)) {
                    const h = s.hexes[hex];
                    if (!h || h.structure !== null || (h.chrono !== undefined && h.chrono !== null && h.chrono !== pSeat)) {
                        continue;
                    }
                    if (d.firstHex !== undefined && hex === d.firstHex) continue;
                    const dist = terrainDistance(h.terrain, p.homeTerrain);
                    if (dist >= 1 && dist < bestDist) {
                        bestDist = dist;
                        bestHex = hex;
                        if (dist <= d.spades) break;
                    }
                }
            }
            move = bestHex !== null
                ? { t: "decide", id: d.id, choice: { kind: "spades", hex: bestHex, build: false } }
                : { t: "decide", id: d.id, choice: { kind: "spades", skip: true } };
        } else {
            const legal = getLegalMoves(s, pSeat);
            move = legal[0] ?? null;
        }
        if (move === null) break;
        const applied = tryApplyStep(s, pSeat, move);
        if (applied !== null) {
            s = applied;
        } else {
            const legal = getLegalMoves(s, pSeat);
            const fallback = legal[0] !== undefined ? tryApplyStep(s, pSeat, legal[0]) : null;
            if (fallback === null) break;
            s = fallback;
        }
    }

    fastForwardCache.set(state, s);
    return s;
}

/**
 * 将第 1~5 轮含已 pass 座位的 actions 局面投影到下一轮（round + 1）收入结算后的行动起点：
 *  - AoI-Value 特征没有 p.passed 位，训练集仅含未 pass 的行动起点（且轮首状态带 2.2x 权重）；
 *  - 直接编码同轮 p.passed=true 会漏扣轮次 offset 并双计当轮 pass 分与新奖励板收益，诱发带资源提前 pass；
 *  - 投影保留已 pass 座位锁定的下一轮顺位（nextTurnOrder）与新换奖励板，经引擎原生 advance 结算当轮科学奖励与下轮收入。
 */
export function projectPassedToNextRound(state: GameState): GameState {
    if (state.phase === "scienceBonus" || state.phase === "income") {
        return fastForwardToActionsPhase(state);
    }
    if (state.phase !== "actions" || state.round < 1 || state.round >= LAST_ROUND) {
        return state;
    }
    const cached = nextRoundProjCache.get(state);
    if (cached !== undefined) return cached;

    const nextOrder: Seat[] = [...state.nextTurnOrder];
    for (const seat of state.turnOrder) {
        if (!nextOrder.includes(seat)) nextOrder.push(seat);
    }
    for (const p of state.players) {
        if (!nextOrder.includes(p.seat)) nextOrder.push(p.seat);
    }
    const allPassed: GameState = {
        ...state,
        pending: [],
        turn: null,
        nextTurnOrder: nextOrder,
        players: state.players.map((p) => (p.passed ? p : { ...p, passed: true })),
    };
    const projected = fastForwardToActionsPhase(advance(allPassed));
    nextRoundProjCache.set(state, projected);
    return projected;
}

/** 当前对局是否满足 AoI-Value 编码的硬性前提（2~5 人局 + aoi-base/aoi-small 地图 + 第 1~6 轮） */
export function canEncodeAoiValue(state: GameState): boolean {
    return (
        state.players.length >= 2 &&
        state.players.length <= 5 &&
        (state.options.mapId === "aoi-base" || state.options.mapId === "aoi-small") &&
        state.round >= 1 &&
        state.round <= LAST_ROUND &&
        state.phase !== "setup" &&
        state.phase !== "ended"
    );
}

export interface ToAoiValueBoardOptions {
    /**
     * true 时完全原汁原味：不做任何已 pass 座位的特殊行动掩码或第 6 轮手牌 5:1 折算清零，
     * 100% 保持原始 AoI-Value encode.mjs 对盘面字段的直译。
     */
    readonly raw?: boolean;
}

/**
 * 将 @aoi/engine 的 GameState 转换为 AoI-Value 的 AoiValueBoard；
 * 若处在 scienceBonus / income 跨轮过渡阶段，先快进到下一轮 actions 起点再编码；
 * 若不满足 4 人 + aoi-base + 第 1~6 轮前提，返回 null。
 */
export function toAoiValueBoard(rawState: GameState, opts?: ToAoiValueBoardOptions): AoiValueBoard | null {
    const state = (rawState.phase === "scienceBonus" || rawState.phase === "income")
        ? fastForwardToActionsPhase(rawState)
        : rawState;
    if (!canEncodeAoiValue(state)) return null;
    const rawMode = opts?.raw === true;
    const mapId = state.options.mapId as AoiValueMapId;

    const terrain: Record<string, AoiTerrainChar> = {};
    const b: Record<string, AoiValueBuilding> = {};
    for (const [engHex, hexState] of Object.entries(state.hexes)) {
        const bgaHex = engineHexToBga(engHex, mapId);
        terrain[bgaHex] = TERRAIN_TO_CHAR[hexState.terrain];
        if (hexState.structure !== null) {
            b[bgaHex] = pickPrimaryStructure(hexState.structure, hexState.second);
        }
    }

    const bridges = state.bridges.map((br) => ({
        a: engineHexToBga(br.a, mapId),
        b: engineHexToBga(br.b, mapId),
        i: br.owner,
    }));

    const sharedUsed: string[] = [];
    for (const pa of state.board.powerActionsUsed) {
        const idx = POWER_ACTION_INDEX[pa];
        if (idx !== undefined) sharedUsed.push(`p${idx}`);
    }
    for (const ba of state.board.bookActionsUsed) {
        if (!isOfficialUnmodifiedBookAction(ba, state.options)) continue;
        const idx = BOOK_ACTION_INDEX[ba];
        if (idx !== undefined) sharedUsed.push(`b${idx}`);
    }

    const bookActions: number[] = [];
    for (const ba of state.board.bookActions) {
        if (!isOfficialUnmodifiedBookAction(ba, state.options)) continue;
        const idx = BOOK_ACTION_INDEX[ba];
        if (idx !== undefined) bookActions.push(idx);
    }

    const shelf: AoiValueBoard["shelf"] = [];
    for (const space of state.board.innovationDisplay) {
        if (space.takenBy !== null) continue;
        const disc: number[] = [];
        for (let d = 0; d < DISCIPLINES.length; d++) {
            if ((space.books[DISCIPLINES[d]] ?? 0) >= 2) disc.push(d);
        }
        shelf.push({
            id: isOfficialUnmodifiedInnovation(space.tile, state.options) ? (AOI_VALUE_INNOVATION_ID[space.tile] ?? -1) : -1,
            disc,
        });
    }

    const pool = state.board.bonusTiles.map((bt) => ({
        id: isOfficialUnmodifiedBonusTile(bt.id, state.options) ? (AOI_VALUE_BONUS_ID[bt.id] ?? -1) : -1,
        coins: bt.coins,
    }));

    const deployed = state.players.map((p) => Math.max(0, Math.min(7, 7 - p.scholarsInSupply - p.scholars)));

    const ps: AoiValuePlayer[] = state.players.map((p) => {
        const factionId = isOfficialUnmodifiedFaction(p.faction, state.options)
            ? (AOI_VALUE_FACTION_ID[p.faction] ?? -1)
            : -1;
        const built = activePalace(p);
        const palaceBuilt = built !== null || p.buildingsLeft.palace === 0;
        const palace = built !== null && isOfficialUnmodifiedPalace(built, state.options) ? built : 0;
        const plan = built === null && p.palaceTile !== null && isOfficialUnmodifiedPalace(p.palaceTile, state.options)
            ? p.palaceTile
            : 0;
        const bonus = p.bonusTile !== null && isOfficialUnmodifiedBonusTile(p.bonusTile, state.options)
            ? (AOI_VALUE_BONUS_ID[p.bonusTile] ?? -1)
            : -1;

        const effectiveSail = p.sailing + (p.sailingBonus ?? 0) + (p.competencies.includes("sailingTool") ? 1 : 0);

        // rawMode=false（融合 NN）时：第 6 轮已 pass 玩家不再消耗手牌资源做行动，按 5:1 折入终局确定分并清零活跃手牌；
        // rawMode=true（纯原味 baseLambda=1）时：不改任何编码特征，原样送入 encodeAoiValue
        const finishedAllActions = !rawMode && state.round === LAST_ROUND && p.passed;
        const endResBonus = finishedAllActions && p.free?.resources !== true
            ? Math.floor((resourceValue(p) + Math.floor(p.power[1] / 2)) / 5)
            : 0;

        return {
            i: p.seat,
            f: factionId,
            vp: p.vp + endResBonus,
            tools: finishedAllActions ? 0 : p.tools,
            coins: finishedAllActions ? 0 : p.coins,
            sch: finishedAllActions ? 0 : p.scholars,
            magic: finishedAllActions ? [0, 0, 0] : [p.power[0], p.power[1], p.power[2]],
            science: [p.science.banking, p.science.law, p.science.engineering, p.science.medicine],
            books: finishedAllActions ? [0, 0, 0, 0] : [p.books.banking, p.books.law, p.books.engineering, p.books.medicine],
            sail: effectiveSail,
            terraform: p.terraforming,
            used: mapPlayerSpecialsUsed(p.specialsUsed, !rawMode && p.passed),
            keys: p.keys,
            cities: p.cityTiles.map((_, idx) => idx),
            inv: p.innovations.map((id) =>
                isOfficialUnmodifiedInnovation(id, state.options) ? (AOI_VALUE_INNOVATION_ID[id] ?? -1) : -1,
            ),
            skills: p.competencies.map((id) =>
                isOfficialUnmodifiedCompetency(id, state.options) ? (AOI_VALUE_COMPETENCY_ID[id] ?? -1) : -1,
            ),
            palace,
            palaceBuilt,
            annex: finishedAllActions ? 0 : p.annexes,
            plan,
            home: TERRAIN_TO_CHAR[p.homeTerrain],
            bonus,
        };
    });

    const passed = state.nextTurnOrder.length > 0
        ? [...state.nextTurnOrder]
        : state.players.filter((p) => p.passed).map((p) => p.seat);
    const order = state.turnOrder.length === state.players.length
        ? [...state.turnOrder]
        : state.players.map((p) => p.seat);
    const rounds = state.board.roundScores.map((id) => AOI_VALUE_ROUND_SCORE_ID[id]);
    const extra = AOI_VALUE_FINAL_ROUND_EXTRA[state.board.finalRoundScore] ?? ["w", 2];

    return {
        mapId,
        round: state.round,
        phase: "action",
        ps,
        order,
        passed,
        rounds,
        extra,
        bridges,
        used: sharedUsed,
        b,
        terrain,
        pool,
        shelf,
        bookActions,
        deployed,
    };
}
