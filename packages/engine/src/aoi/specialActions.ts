// 主行动"特殊行动"：橙色八边形，每轮一次，不用付任何东西。source 说明是哪一个：
//  - "bonus:板块编号"：回合奖励板块上的，有 3 个：免费 1 铲改造并建造、免费建桥、任选学科前进 1 级
//    （过去与未来扩展再加一个：拿 1 个时间旅行板块并放下）
//  - "competency:板块编号"：能力板块上的："获得 4 能量"；过去与未来扩展的"每座行会 1 分、1 金币"
//  - "palace:板块编号"：宫殿板块上的，宫殿建好以后才能用。宫殿板块 3、4 要用 hex 说明对哪座建筑做
//    （开了"DIY 平衡"时用 DIY 版的那一份，见 content/palaceTiles.ts 的 palaceTileDef）
//  - "innovation:板块编号"：创新板块上的，有 2 个：1 铲改造并建造、1 学者和 3 分
//  - "faction"：派系板上的：哲学家 1 本任选颜色的书；通灵者 5 能量（DIY 6 能量），不算主行动
//    （魔术师 DIY 的特殊行动是"做一个已经有人做过的能量行动"，写在 powerActions.ts）
// 特殊行动随时能做（每轮一次），排出来的铲子、建桥、学科前进的决策都可以选放弃。
import { chronoDecision } from "./chrono.js";
import { bonusTileDef } from "./content/bonusTiles.js";
import { competencyDef } from "./content/competencies.js";
import { innovationDef, type InnovationDef } from "./content/innovations.js";
import { palaceTileDef, type PalaceSpecial } from "./content/palaceTiles.js";
import { bonusTilesOf, modified } from "./extension.js";
import { factionOf } from "./faction.js";
import { palaceTilesOf } from "./palace.js";
import { palaceModule, type PalaceModuleSpecial } from "./palaceExtension.js";
import { bonusTileModule, competencyModule, innovationModule } from "./tileExtension.js";
import { LAST_ROUND } from "./constants.js";
import { scienceBonusOf } from "./round.js";
import { gainResources, scaleBundle } from "./resources.js";
import { advanceTrackFree, trackRewards } from "./tracks.js";
import { canSingleUpgradeHex, structuresOn } from "./stack.js";
import { checkMainAction, type Applied } from "./turn.js";
import { SHIP_SKILL_SOURCE, applyShipSkillAction, shipDecisions, validateShipSkillAction } from "./shipSkills.js";
import { swapBuildingOptions } from "./innovation.js";
import { travelMarkDecision } from "./rebuild.js";
import {
    CONTRACT_VERSION,
    type BonusTileId, type CompetencyId, type Decision, type GameEvent, type GameState, type HexId, type HexState,
    type InnovationId, type PlayerState, type RuleError, type Seat, type SpecialPick,
} from "./types.js";

/** source 是 "bonus:板块编号"，而且正是这位玩家手上的某块（博物学家两块板都算）：返回板块编号，否则返回 null */
function bonusTileOf(state: GameState, seat: Seat, source: string): BonusTileId | null {
    return bonusTilesOf(state.players[seat]).find((t) => source === `bonus:${t}`) ?? null;
}

/** source 是 "competency:板块编号"，而且这位玩家有这块：返回板块编号，否则返回 null */
function competencyOf(state: GameState, seat: Seat, source: string): CompetencyId | null {
    return state.players[seat].competencies.find((c) => source === `competency:${c}`) ?? null;
}

/** source 是 "palace:板块编号"，而且是这位玩家已经建好的宫殿（女帝两块宫殿板块都算）：返回这块宫殿板块的特殊行动，否则返回 undefined */
function palaceSpecialOf(state: GameState, seat: Seat, source: string): PalaceSpecial | undefined {
    const tile = palaceTilesOf(state.players[seat]).find((t) => source === `palace:${t}`);
    return tile === undefined ? undefined : palaceTileDef(tile, state.options).special;
}

/** source 是 "palace:板块编号"，且该宫殿登记了自定义特殊行动：返回它（女帝两块宫殿板块都算） */
function palaceModuleSpecialOf(state: GameState, seat: Seat, source: string): PalaceModuleSpecial | undefined {
    const tile = palaceTilesOf(state.players[seat]).find((t) => source === `palace:${t}`);
    return tile === undefined ? undefined : palaceModule(tile)?.special;
}

/** source 是 "innovation:板块编号"，而且这位玩家有这块：返回板块编号，否则返回 null */
function innovationTileOf(state: GameState, seat: Seat, source: string): InnovationId | null {
    return state.players[seat].innovations.find((i) => source === `innovation:${i}`) ?? null;
}

/** source 是 "innovation:板块编号"，而且这位玩家有这块：返回这块板块的特殊行动，否则返回 undefined */
function innovationSpecialOf(state: GameState, seat: Seat, source: string): InnovationDef["special"] {
    const tile = innovationTileOf(state, seat, source);
    return tile === null ? undefined : innovationDef(tile, state.options)?.special;
}

/** source 是 "faction"：返回这位玩家派系的特殊行动；没有返回 undefined */
function factionSpecialOf(state: GameState, seat: Seat, source: string) {
    return source === "faction" ? factionOf(state, seat).special : undefined;
}

/** 能力板块上有没有特殊行动："4 能量"，过去与未来扩展的"每座行会 1 分 1 金币"，船扩的"获得 1 艘帆船"，或已登记扩展板块的特殊行动 */
export function competencyHasSpecial(c: CompetencyId): boolean {
    if (competencyModule(c)?.onSpecial !== undefined) return true;
    const def = competencyDef(c);
    if (def === undefined) return false;
    return def.special !== undefined || def.specialPerGuild !== undefined
        || def.specialShips !== undefined || def.specialSpades !== undefined;
}

/** source 是 "faction"、派系有"立刻拿学科奖励"的特殊行动（圣者 pyc）：返回它；没有返回 undefined */
function scienceBonusActionOf(state: GameState, seat: Seat, source: string) {
    return source === "faction" ? factionOf(state, seat).scienceBonusAction : undefined;
}

/** 这个来源有没有特殊行动 */
function hasSpecial(state: GameState, seat: Seat, source: string): boolean {
    if (factionSpecialOf(state, seat, source) !== undefined) return true;
    if (scienceBonusActionOf(state, seat, source) !== undefined) return true;
    const tile = bonusTileOf(state, seat, source);
    if (tile !== null) return bonusTileDef(tile, state.options)?.special !== undefined || bonusTileModule(tile)?.onSpecial !== undefined;
    const competency = competencyOf(state, seat, source);
    if (competency !== null) return competencyHasSpecial(competency);
    if (palaceSpecialOf(state, seat, source) !== undefined) return true;
    if (palaceModuleSpecialOf(state, seat, source) !== undefined) return true;
    const innTile = innovationTileOf(state, seat, source);
    if (innTile !== null && innovationModule(innTile)?.onSpecial !== undefined) return true;
    return innovationSpecialOf(state, seat, source) !== undefined;
}

/**
 * 宫殿板块 3、4 对 hex 上的建筑做事，检查 hex：
 *  - 3（学校变回行会）：一定要填 hex，是自己的学校（不能是中立的），规划板上还有行会
 *  - 4（工坊免费升成行会）：可以不填（放弃升级），填了就是自己的工坊（不能是中立的），规划板上还有行会
 * 别的特殊行动不能填 hex
 */
function validateHex(state: GameState, seat: Seat, special: PalaceSpecial | undefined, hex: HexId | undefined): RuleError | null {
    const building = special?.building;
    if (building === undefined) return hex === undefined ? null : "bad-move";
    if (hex === undefined) return building === "downgradeSchool" ? "bad-move" : null;
    const s = state.hexes[hex]?.structure;
    if (s === undefined || s === null || s.owner !== seat) return "no-own-building";
    // 拆过的格子（改造家）永久不能升级、降级；外派工坊本身不能升，但不挡别人主建筑
    if (!canSingleUpgradeHex(state.hexes[hex])) return "cannot-upgrade";
    if (s.neutral || s.type !== (building === "downgradeSchool" ? "school" : "workshop")) return "cannot-upgrade";
    if (building === "upgradeWorkshop") {
        const p = state.players[seat];
        if (!modified("canUpgrade", p, true, { state, player: p, hex, from: "workshop", to: "guild" })) return "cannot-upgrade";
    }
    if (state.players[seat].buildingsLeft.guild === 0) return "limit-reached";
    return null;
}

/**
 * 二选一的特殊行动（宫殿板块 2 的 DIY 版）一定要写 pick；选航行时航行轨不能已经到顶。别的特殊行动不能写 pick
 */
function validatePick(state: GameState, seat: Seat, special: PalaceSpecial | undefined, pick: SpecialPick | undefined): RuleError | null {
    if (special?.orSailing === undefined) return pick === undefined ? null : "bad-move";
    if (pick === undefined) return "bad-move";
    const p = state.players[seat];
    if (pick === "sailing" && p.sailing >= trackRewards(p, "sailing").length - 1) return "limit-reached";
    return null;
}

/**
 * round 只给"立刻拿学科奖励"的派系特殊行动（圣者 pyc）用：第 6 轮一定要写，是 1~5；第 1~5 轮不能写（拿的就是这一轮的）。
 * 别的特殊行动不能写 round
 */
function validateRound(state: GameState, seat: Seat, source: string, round: number | undefined): RuleError | null {
    if (scienceBonusActionOf(state, seat, source) === undefined) return round === undefined ? null : "bad-move";
    if (state.round !== LAST_ROUND) return round === undefined ? null : "bad-move";
    return Number.isInteger(round) && round! >= 1 && round! < LAST_ROUND ? null : "bad-move";
}

export function validateSpecialAction(
    state: GameState, seat: Seat, source: string, hex?: HexId, pick?: SpecialPick, round?: number,
): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    // 船扩：船厂技能板块上印的特殊行动（只有建好船厂才能做，代价和给的帆船看那块牌）
    if (source === SHIP_SKILL_SOURCE) return validateShipSkillAction(state, seat);
    // 不是自己手上的板块、这个板块没有特殊行动、写错格式
    if (!hasSpecial(state, seat, source)) return "bad-move";
    if (state.players[seat].specialsUsed.includes(source)) return "action-taken";
    // 船扩创新板块 22 船坞：特殊行动拿 1 艘帆船。和能力板块「帆船」一个口径——没有码头（或临河船厂）、
    // 码头旁没有空河格、供应堆里没船、船位满了，都允许点下去，只是这一次一艘船也拿不到（用户的口径：一起放开）
    const innTile = innovationTileOf(state, seat, source);
    const innMod = innTile === null ? undefined : innovationModule(innTile);
    if (innMod?.canUseSpecial !== undefined && !innMod.canUseSpecial(state, seat)) return "insufficient-resources";
    const innovation = innovationSpecialOf(state, seat, source);
    // 船扩创新板块 30 迁都：要塞、工坊两样都得有才能换
    if (innovation?.swapBuilding === true && swapBuildingOptions(state, seat).length === 0) return "insufficient-resources";
    // 船扩能力板块「帆船」：特殊行动免费拿 1 艘帆船。船只能摆在码头标记相邻的河流格上，
    // 但"放不下"不算做不了：没有码头（或临河船厂）、码头旁边的河格被占满、供应堆里没船、船位满了，
    // 都允许点下去——只是这一次走完一艘船也拿不到，特殊行动照样算用掉（用户的口径）
    const palace = palaceSpecialOf(state, seat, source);
    const modSpecial = palaceModuleSpecialOf(state, seat, source);
    if (modSpecial !== undefined) {
        if (hex !== undefined || pick !== undefined || round !== undefined) return "bad-move";
        if (modSpecial.canUse !== undefined && !modSpecial.canUse(state, seat)) return "invalid-choice";
        return null;
    }
    return validateHex(state, seat, palace, hex) ?? validatePick(state, seat, palace, pick) ?? validateRound(state, seat, source, round);
}

/** 这个特殊行动算不算主行动：通灵者的派系特殊行动、DIY 版宫殿板块 12、DIY 版能力板块「6 能量」不算 */
export function specialIsFree(state: GameState, seat: Seat, source: string): boolean {
    if (factionSpecialOf(state, seat, source)?.freeAction === true) return true;
    if (palaceSpecialOf(state, seat, source)?.freeAction === true) return true;
    if (palaceModuleSpecialOf(state, seat, source)?.freeAction === true) return true;
    const competency = competencyOf(state, seat, source);
    return competency !== null && competencyDef(competency, state.options).specialFree === true;
}

/** 做特殊行动：记下本轮用过了，按种类排一个决策或者直接拿东西。调用前先用 validateSpecialAction 检查 */
export function applySpecialAction(state: GameState, seat: Seat, source: string, hex?: HexId, pick?: SpecialPick, round?: number): Applied {
    // 船扩：船厂技能板块的特殊行动自成一套（付费用、拿帆船），不走下面这些板块的写法
    if (source === SHIP_SKILL_SOURCE) return applyShipSkillAction(state, seat);
    const pending: Decision[] = [...state.pending];
    const events: GameEvent[] = [];
    let player: PlayerState = { ...state.players[seat], specialsUsed: [...state.players[seat].specialsUsed, source] };
    let hexes = state.hexes;
    let builtHexes = state.turn!.builtHexes;
    /** 圣者的科学奖励里"免费前进几格航行轨"：等 after 拼好了再推进（推进要拿到手的那个 state） */
    let scienceSailing = 0;
    const id = `special-${state.version}`;
    const gain = (bundle: Parameters<typeof gainResources>[1], reason: "specialAction" | "scienceBonus" = "specialAction") => {
        const gained = gainResources(player, bundle);
        player = gained.player;
        events.push({ type: "resources", seat, delta: bundle, reason });
        if (gained.bookChoices > 0) pending.push({ id: `${id}-books`, seat, kind: "bookColor", count: gained.bookChoices });
        for (let i = 0; i < gained.chronos; i++) pending.push(chronoDecision(`${id}-chrono-${i}`, seat));
    };
    /** hex 上自己的建筑换成行会：from 放回规划板，行会从规划板上拿走，算建了一座行会（邻居吸能） */
    const toGuild = (at: HexId): HexState => {
        const h = hexes[at];
        const from = h.structure!.type;
        const left = player.buildingsLeft;
        player = { ...player, buildingsLeft: { ...left, guild: left.guild - 1, [from]: left[from as keyof typeof left] + 1 } };
        builtHexes = [...builtHexes, at];
        return { ...h, structure: { ...h.structure!, type: "guild" } };
    };

    const tile = bonusTileOf(state, seat, source);
    const competency = competencyOf(state, seat, source);
    const palace = palaceSpecialOf(state, seat, source);
    const modSpecial = palaceModuleSpecialOf(state, seat, source);
    const innovation = innovationSpecialOf(state, seat, source);
    const faction = factionSpecialOf(state, seat, source);
    const scienceBonus = scienceBonusActionOf(state, seat, source);
    if (faction !== undefined) {
        gain(faction.gain);
    } else if (scienceBonus !== undefined) {
        // 圣者 pyc：拿这一轮（第 6 轮是选的那一轮）回合计分板块上的学科奖励，学科等级当作高几级。
        // 资源马上给（事件原因和轮末的一样是 scienceBonus）；铲子是行动阶段的铲子：能顺带建工坊、缺的能付工具补
        const { gain: bonus, spades, ships, sailing } = scienceBonusOf(state, seat, round ?? state.round, scienceBonus.levels);
        if (Object.keys(bonus).length > 0) gain(bonus, "scienceBonus");
        if (spades > 0) pending.push({ id, seat, kind: "spades", spades, canBuild: true });
        // 船扩那 4 块的科学奖励是帆船 / 航海等级（不是资源）：圣者拿这一轮时也照给
        scienceSailing = sailing ?? 0;
        if (ships !== undefined && ships > 0) {
            pending.push(...shipDecisions(state, seat, ships, `${id}-ship`));
        }
    } else if (tile !== null) {
        const tileMod = bonusTileModule(tile);
        if (tileMod?.onSpecial !== undefined) {
            const marked: GameState = {
                ...state,
                players: state.players.map((p) => (p.seat === seat ? player : p)),
                turn: { ...state.turn!, mainActionDone: !specialIsFree(state, seat, source), builtHexes },
            };
            return tileMod.onSpecial(marked, seat, id);
        }
        const special = bonusTileDef(tile, state.options).special;
        if (special === "spade") pending.push({ id, seat, kind: "spades", spades: 1, canBuild: true });
        if (special === "bridge") pending.push({ id, seat, kind: "bridge" });
        if (special === "level") pending.push({ id, seat, kind: "scienceLevels", levels: 1 });
        if (special === "chrono") pending.push(chronoDecision(id, seat)); // 过去与未来扩展：拿 1 个时间旅行板块并放下
        // 船扩"行会得工人"：版图上自己每座行会（中立的也算，拆过的格子两座都算）1 工具
        if (special === "guildTools") {
            const guilds = Object.values(state.hexes)
                .flatMap((h) => structuresOn(h))
                .filter((s) => s.owner === seat && s.type === "guild").length;
            if (guilds > 0) gain({ tools: guilds });
        }
        // 船扩"贸易标记得分"：拿 1 艘帆船，照通常规则摆到码头旁边的河流格（放不下就一艘也拿不到，但照样算用过）
        if (special === "ship1") pending.push(...shipDecisions(state, seat, 1, `${id}-ship`));
    } else if (competency !== null) {
        const compMod = competencyModule(competency);
        if (compMod?.onSpecial !== undefined) {
            const marked: GameState = {
                ...state,
                players: state.players.map((p) => (p.seat === seat ? player : p)),
                turn: { ...state.turn!, mainActionDone: !specialIsFree(state, seat, source), builtHexes },
            };
            return compMod.onSpecial(marked, seat, id);
        }
        const def = competencyDef(competency, state.options);
        if (def.special !== undefined) gain(def.special);
        // 船扩「帆船」：免费拿 1 艘，照常摆到码头旁边的河流格（排一个下水决策）
        if (def.specialShips !== undefined) {
            pending.push(...shipDecisions(state, seat, def.specialShips, `${id}-ship`));
        }
        // 按钮铲等：特殊行动得若干免费铲子
        if (def.specialSpades !== undefined) pending.push({ id, seat, kind: "spades", spades: def.specialSpades, canBuild: true });
        if (def.specialPerGuild !== undefined) {
            // 行会收入（过去与未来扩展）：自己每座行会（中立的也算），拆过的格子两座都算
            const guilds = Object.values(state.hexes)
                .flatMap((h) => structuresOn(h))
                .filter((s) => s.owner === seat && s.type === "guild").length;
            if (guilds > 0) gain(scaleBundle(def.specialPerGuild, guilds));
        }
    } else if (modSpecial !== undefined) {
        const marked: GameState = {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? player : p)),
            turn: { ...state.turn!, mainActionDone: !specialIsFree(state, seat, source), builtHexes },
        };
        return modSpecial.apply(marked, seat, id);
    } else if (palace !== undefined) {
        if (palace.gain !== undefined) gain(palace.gain);
        // 二选一的（宫殿板块 2 的 DIY 版）选了航行就不排铲子
        if (palace.spades !== undefined && pick !== "sailing") pending.push({ id, seat, kind: "spades", spades: palace.spades, canBuild: true });
        if (palace.levels !== undefined) pending.push({ id, seat, kind: "scienceLevels", levels: palace.levels });
        // 宫殿板块 6 的 DIY 版：任选学科一共前进几级，一次 1 级分开选（编号只差最后的序号：算同一批）
        for (let i = 0; i < (palace.levelSteps ?? 0); i++) pending.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
        if (palace.building === "downgradeSchool") {
            hexes = { ...hexes, [hex!]: toGuild(hex!) };
            events.push({ type: "downgraded", seat, hex: hex!, from: "school", to: "guild" });
            if (palace.buildingGain !== undefined) gain(palace.buildingGain); // 官方 3 分、1 工具；DIY 版没有
        }
        if (palace.building === "upgradeWorkshop" && hex !== undefined) {
            hexes = { ...hexes, [hex]: toGuild(hex) };
            events.push({ type: "upgraded", seat, hex, from: "workshop", to: "guild" });
        }
    } else {
        const innTile = innovationTileOf(state, seat, source);
        const innMod = innTile === null ? undefined : innovationModule(innTile);
        if (innMod?.onSpecial !== undefined) {
            const marked: GameState = {
                ...state,
                players: state.players.map((p) => (p.seat === seat ? player : p)),
                turn: { ...state.turn!, mainActionDone: !specialIsFree(state, seat, source), builtHexes },
            };
            return innMod.onSpecial(marked, seat, id);
        }
        if (innovation !== undefined) {
            if (innovation.gain !== undefined) gain(innovation.gain);
            if (innovation.spades !== undefined) pending.push({ id, seat, kind: "spades", spades: innovation.spades, canBuild: true });
            // 船扩创新板块 22 船坞：拿 1 艘帆船（放到码头旁边的河流格，一艘一个决策）
            if (innovation.ships !== undefined) pending.push(...shipDecisions(state, seat, innovation.ships, `${id}-ship`));
            // 船扩创新板块 30 迁都：拿自己的要塞和自己的工坊换个位置
            if (innovation.swapBuilding === true) {
                pending.push({ id, seat, kind: "swapBuilding", options: swapBuildingOptions(state, seat) });
            }
            // 时间旅行特殊行动：106 版起走标准 chrono 时间旅行板块（<= 105 老存档兼容旧 travelMark）
            if (innovation.travelMark === true) {
                pending.push((state.contractVersion ?? CONTRACT_VERSION) >= 106 ? chronoDecision(id, seat) : travelMarkDecision(id, seat));
            }
        }
    }
    const after: GameState = {
        ...state,
        hexes,
        players: state.players.map((p) => (p.seat === seat ? player : p)),
        pending,
        // 通灵者的派系特殊行动、DIY 版宫殿板块 12 和能力板块「6 能量」不算主行动：做完还能做这回合的主行动
        // （橙色八边形特殊行动默认是占这个回合的主行动的）
        turn: { ...state.turn!, mainActionDone: !specialIsFree(state, seat, source), builtHexes },
    };
    // 圣者拿到的科学奖励里有"免费航海等级"（船扩 tradeMarkBanking 那一侧）：照常拿新格子的奖励，到顶就停
    if (scienceSailing > 0) {
        const sailed = advanceTrackFree(after, seat, "sailing", scienceSailing, `${id}-science-sailing`);
        return { state: sailed.state, events: [...events, ...sailed.events] };
    }
    // 二选一选了航行（宫殿板块 2 的 DIY 版）：航行轨免费前进，照常拿奖励（和宫殿板块 14 一样）
    if (palace?.orSailing !== undefined && pick === "sailing") {
        const sailed = advanceTrackFree(after, seat, "sailing", palace.orSailing, `${id}-sailing`);
        return { state: sailed.state, events: [...events, ...sailed.events] };
    }
    // 船扩创新板块 25 贸易船队、回合奖励板块"船只+移动"：直接进入"船只移动"（八边形玩法），一艘一艘挪，挪完 shipMoveEnd。
    // 它们和船厂面板那块、额外公共行动条 4 能量那格是各自不同的按钮，各盖各的叉、互不阻挡；
    // 但橙色八边形特殊行动一律占掉这个回合（turn）的主行动，所以同一个回合里只能做其中一处，
    // 同一个大轮里换到自己下个回合可以再做另一处（用户的口径）
    const shipMoveSpecial = innovation?.shipMove === true
        || (tile !== null && bonusTileDef(tile, state.options).special === "shipMove");
    if (shipMoveSpecial) {
        return {
            state: {
                ...after,
                // 这是回合奖励板块 / 创新板块 25 自己的船只移动，后续挪船不能把船厂面板的 SHIP_MOVE_SOURCE 也盖叉
                turn: { ...after.turn!, mainActionDone: true, shipMoveActive: true, shipMoveNoCross: true, shipWalk: {}, shipPower: [], shipDone: [] },
            },
            events,
        };
    }
    return { state: after, events };
}