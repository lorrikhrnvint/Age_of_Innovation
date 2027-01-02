// 开局：摆版图、选规划板和派系（固定组合或轮抽两种方式）、放初始工坊。
import {
    AREA_SCORE_TILES, BRIDGES_TOTAL, BUILDINGS_TOTAL, COMPETENCY_COPIES, COMPETENCY_SLOTS, DISCIPLINES, DRAFT_EXTRA, DRAFT_PLANNING, MARKS_TOTAL, SCHOLARS_TOTAL, SCIENCE_POWER,
    SHIPS_TOTAL, STARTING_POWER,
    STARTING_VP, competencyCopies,
} from "./constants.js";
import { BONUS_TILE_IDS, EXPANSION_BONUS_TILE_IDS, SHIP_BONUS_TILE_IDS } from "./content/bonusTiles.js";
import { EXPANSION_FACTION_IDS, FACTION_IDS, LIBELLAS_TILE_IDS, diyFactionsError, factionDef, type FactionRules } from "./content/factions.js";
import { EXPANSION_PALACE_TILE_IDS, PALACE_TILE_ALWAYS, PALACE_TILE_IDS } from "./content/palaceTiles.js";
import { PLANNING_DISPLAYS, PLANNING_IDS } from "./content/planning.js";
import { BOOK_ACTION_CONFLICTS, BOOK_ACTION_IDS, EXPANSION_BOOK_ACTION_IDS, SHIP_BOOK_ACTION_IDS } from "./content/tiles.js";
import {
    FINAL_ROUND_SCORE_CONFLICTS, FINAL_ROUND_SCORE_IDS_BASE, FINAL_ROUND_SCORE_IDS_SHIP, FINAL_ROUND_SCORE_IDS_SHIP_LEGACY,
    ROUND_SCORE_IDS_BASE, ROUND_SCORE_IDS_SHIP, ROUND_SCORE_IDS_SHIP_V84, ROUND_SCORE_TILES,
    SECOND_FINAL_SCORE_IDS, isValidRoundScores, pickFinalRoundScore, pickRoundScores,
} from "./content/roundScores.js";
import { ALL_CITY_TILE_IDS, CITY_TILE_COPIES, CITY_TILE_IDS, SHIP_CITY_TILE_IDS } from "./content/cityTiles.js";
import { COMPETENCY_IDS, EXPANSION_COMPETENCY_IDS, SHIP_COMPETENCY_IDS, layCompetencies, layExtraCompetencies } from "./content/competencies.js";
import { EXPANSION_INNOVATION_IDS, INNOVATION_IDS, SHIP_INNOVATION_IDS, SHIP_INNOVATION_IDS_LEGACY, innovationCosts, layInnovations } from "./content/innovations.js";
import { chronoDecision, occupiedError } from "./chrono.js";
import { competencyOptions } from "./competency.js";
import { setupDockDecisions } from "./docks.js";
import { factionModule, setupBeforeHooks, setupDoneHooks, setupLatePieces, setupMainPieces } from "./extension.js";
import { palaceModule } from "./palaceExtension.js";
import {
    registeredBonusTiles, registeredBookActions, registeredCompetencies, registeredInnovations,
} from "./tileExtension.js";
import { factionOf } from "./faction.js";
import { isFuturistSetup } from "./futurist.js";
import { initialHexes, parseMap, validateMapDef } from "./map.js";
import { resolveMapDef } from "./reach.js";
import { addBundles, gainResources } from "./resources.js";
import { randomInt, seedFromString, shuffle } from "./rng.js";
import { expansionEnabled, rebuildEnabled, shipsEnabled, shipsOf } from "./rules.js";
import { neutralFaction, startingScholarSpaces } from "./twoPlayer.js";
import { drawShipSkills, SHIP_SKILL_DRAW, SHIP_SKILL_DRAW_FIVE, SHIP_SKILL_IDS } from "./shipSkills.js";
import {
    CONTRACT_VERSION,
    type BonusTileId, type BuildingType, type CityTileId, type CompetencyId, type Decision, type DecisionChoice, type DraftCategory, type DraftItem, type DraftPicks, type DraftPool,
    type Discipline, type FactionId, type FinalRoundScoreId,
    type FuturistIncomeId, type FuturistProfit30, type FuturistProfit40,
    type GameState, type HexId, type HexState, type InnovationId, type OfficialFactionId, type PalaceTileId, type PlayerState, type RoundScoreId, type RuleError,
    type Seat, type SecondFinalScoreId, type SetupOptions, type SetupSet, type SetupSetId, type StructureType, type BookActionId,
} from "./types.js";

/**
 * 这局的派系随机池：官方派系（开了扩展再加上扩展的）去掉 excludedFactions 里的，后面接上勾了的登记派系。
 * 顺序不能变：同一个种子开出来的局要和以前一样（一个都不去掉时，池子和以前一模一样）
 */
export function factionPoolOf(options: {
    expansion?: boolean; ships?: boolean; excludedFactions?: OfficialFactionId[]; communityFactions?: FactionId[];
}): FactionId[] {
    const excluded = options.excludedFactions ?? [];
    // 开了船扩的局一定同时开扩展（rules.ts），所以船扩的开关也决定扩展派系进不进池子
    const official = [...FACTION_IDS, ...(expansionEnabled(options) ? EXPANSION_FACTION_IDS : [])];
    return [...official.filter((id) => !excluded.includes(id)), ...new Set(options.communityFactions ?? [])];
}

/**
 * 这种开局方式，随机池里至少要有几个派系：
 * 固定组合 7 组各配 1 个；轮抽摆"人数 + 1"个；全摆轮抽全都摆出来，每人拿得到 1 个就行
 */
export function factionsNeeded(options: Pick<SetupOptions, "playerCount" | "setupMode">): number {
    if (options.setupMode.kind === "sets") return PLANNING_IDS.length;
    return options.playerCount + (options.setupMode.all === true ? 0 : DRAFT_EXTRA.faction);
}

/**
 * 开一局新游戏。同一个 seed 永远得到同一局。
 * contractVersion 默认为当前最新版；重放老存档时传入存档记录的 contractVersion，
 * 引擎自动按旧版规则重放（不触发新版才有的决策/结算顺序改动），保证老对局回放不受影响。
 */
export function createGame(options: SetupOptions, seed: string, contractVersion = CONTRACT_VERSION): GameState {
    const n = options.playerCount;
    if (!Number.isInteger(n) || n < 2 || n > 5) throw new Error(`人数必须是 2~5，收到 ${n}`);
    const mapDef = resolveMapDef(options);
    if (mapDef === undefined) throw new Error(`没有这张地图：${options.mapId}`);
    if (options.customMap !== undefined) {
        const mapErr = validateMapDef(mapDef);
        if (mapErr !== null) throw new Error(`自制地图不合法：${mapErr}`);
    }
    // 每个派系用哪一套 DIY 版（开了"DIY@pyc"才有）：写错了不开局。没写这一项时什么都不查
    const diyError = diyFactionsError(options.diyFactions);
    if (diyError !== null) throw new Error(diyError);

    // 随机数状态只在这个函数里面变；每抽一次，rng 就换成新的状态
    let rng = seedFromString(seed);
    function take<T>(items: readonly T[]): T[] {
        const [result, next] = shuffle(items, rng);
        rng = next;
        return result;
    }

    // 随机选起始玩家，然后按座位顺时针排行动顺序
    let start: number;
    [start, rng] = randomInt(rng, n);
    const turnOrder = Array.from({ length: n }, (_, i) => (start + i) % n);

    // 两种开局方式摆的东西不一样
    // 开了过去与未来扩展：扩展的板块也混进随机池（没开时和以前一模一样）
    // 80 版起船扩有开关（options.ships）：开了船扩的局一定同时开扩展；写了 ships: false 的局一处船扩内容都没有
    const ships = shipsEnabled(options, contractVersion);
    const expansion = expansionEnabled(options, contractVersion);
    const communityPalaces = [...new Set(options.communityPalaces ?? [])];
    for (const id of communityPalaces) if (palaceModule(id) === undefined) throw new Error(`这局要用的宫殿没有登记：${id}`);
    const otherPalaces = [
        ...PALACE_TILE_IDS,
        ...(expansion ? EXPANSION_PALACE_TILE_IDS : []),
        ...communityPalaces,
    ].filter((id) => id !== PALACE_TILE_ALWAYS);
    // 登记的派系（M7-1）：这局勾了的接在官方派系后面一起洗；一个都没勾时和以前一模一样
    for (const id of new Set(options.communityFactions ?? [])) if (factionModule(id) === undefined) throw new Error(`这局要用的派系没有登记：${id}`);
    const factionPool = factionPoolOf(options);
    // 去掉的官方派系太多时（excludedFactions）不够摆。只用官方派系、一个都不去掉时永远够
    if (factionPool.length < factionsNeeded(options)) {
        throw new Error(`派系不够：这种开局方式要 ${factionsNeeded(options)} 个，随机池里只有 ${factionPool.length} 个`);
    }
    // 77 版起船扩的 7 块也一起洗；76 版及更早的存档没有这 7 块（重放老存档时洗出来的板块不变）。
    // 79 版起没开船扩的局也没有这 7 块
    const shipBonus = contractVersion >= 78 && ships ? SHIP_BONUS_TILE_IDS : [];
    // 90 版起开了拆城与重建（DIY）的局再并进拆城池已登记的回合奖励板块；没开的局和以前一模一样
    const rebuildBonus = contractVersion >= 90 && rebuildEnabled(options) ? registeredBonusTiles("rebuild") : [];
    const bonusPool = [
        ...BONUS_TILE_IDS,
        ...(expansion ? EXPANSION_BONUS_TILE_IDS : []),
        ...shipBonus,
        ...rebuildBonus,
    ];
    // 船扩：船厂技能板块翻开几块——84 版起按规则书翻开「玩家人数 + 1」块（2 人 3 块、3 人 4 块、4 人 5 块、5 人 6 块），全摆轮抽仍把 10 块全摆出来。
    // 重放老存档时按当时的规则：67~83 版为 2~4 人 5 块 / 5 人 6 块 / 全摆 10 块，66 版固定 5 块，65 版及更早没有船厂技能板块。
    // 80 版起没开船扩的局一块都不翻开
    const allShipSkills = options.setupMode.kind === "draft" && options.setupMode.all === true;
    const shipSkillCount = !ships ? 0 : contractVersion >= 84
        ? allShipSkills ? SHIP_SKILL_IDS.length : Math.min(SHIP_SKILL_IDS.length, n + 1)
        : contractVersion >= 67
            ? allShipSkills ? SHIP_SKILL_IDS.length : n === 5 ? SHIP_SKILL_DRAW_FIVE : SHIP_SKILL_DRAW
            : contractVersion >= 66 ? SHIP_SKILL_DRAW : 0;
    // 用种子单独抽，不动主 rng
    const shipSkillPool = drawShipSkills(seed, shipSkillCount);
    let setupSets: SetupSet[] = [];
    let draft: DraftPool | null = null;
    let bonusOnBoard: BonusTileId[] = [];
    let palaceTiles: PalaceTileId[] = [];
    if (options.setupMode.kind === "sets") {
        // 7 块规划板旁边各放 1 个随机派系和 1 个随机回合奖励板块；剩下 3 个回合奖励板块放到场上
        const factions = take(factionPool);
        const bonusTiles = take(bonusPool);
        setupSets = PLANNING_IDS.map((planning, i): SetupSet => ({
            id: i, planning, faction: factions[i], bonusTile: bonusTiles[i], takenBy: null,
        }));
        // 场上的个数和基础游戏一样是 3 个（开了扩展时多出来的这局不用）
        bonusOnBoard = bonusTiles.slice(PLANNING_IDS.length, BONUS_TILE_IDS.length);
        // 宫殿板块：17 号每局都在，另外随机放"人数 + 1"个，升级宫殿时再选
        palaceTiles = [PALACE_TILE_ALWAYS, ...take(otherPalaces).slice(0, n + 1)];
    } else {
        // 轮抽：4 类东西分开摆；宫殿板块不用 17 号。
        // 普通轮抽：规划板洗好摆 6 块（随机拿掉 1 种地形），别的每类随机摆"人数 + 几"个；
        // 全摆轮抽：所有能选的都摆出来，按编号排好，不用洗
        const all = options.setupMode.all === true;
        const lay = <T>(ids: readonly T[], count: number): T[] => (all ? [...ids] : take(ids).slice(0, count));
        const planning = lay(PLANNING_IDS, DRAFT_PLANNING);
        const laidFactions = lay(factionPool, n + DRAFT_EXTRA.faction);
        // 派系轮抽多摆（如女帝 draftExtra.palaceTile = 1，兼容旧 palaceDraftExtra）
        const extraOf = (cat: DraftCategory) => (contractVersion >= 98
            ? laidFactions.reduce((max, id) => {
                const m = factionModule(id);
                const n = m?.draftExtra?.[cat] ?? (cat === "palaceTile" && m?.palaceDraftExtra === true ? 1 : 0);
                return Math.max(max, n);
            }, 0)
            : 0);
        draft = {
            planning,
            faction: laidFactions,
            bonusTile: lay(bonusPool, n + DRAFT_EXTRA.bonusTile + extraOf("bonusTile")),
            palaceTile: lay(otherPalaces, n + DRAFT_EXTRA.palaceTile + extraOf("palaceTile")),
            // 船扩：这局翻开的船厂技能板块（2~4 人 5 块、5 人 6 块；全摆轮抽时 10 块全摆）也摆出来一起抽
            shipSkill: [...shipSkillPool],
            picks: Array.from({ length: n }, (): DraftPicks => ({
                planning: null, faction: null, bonusTile: null, palaceTile: null, shipSkill: null,
            })),
        };
        // 博物学家（派系模块 besideBonusTile）：Ban & pick 时就先单独抽 1 块回合奖励板块放在一边，
        // 它不是轮抽选项（不能拿），开局结束时归博物学家（extraBonusTile 能力读 board.draft.besideBonusTile）。
        // 全摆轮抽时池子里没有剩下的，就从本局牌池里随机挑 1 块（和"全摆轮抽也要发"的老口径一致）
        if (contractVersion >= 110 && laidFactions.some((id) => factionModule(id)?.besideBonusTile === true)) {
            const taken = new Set(draft.bonusTile);
            const free = bonusPool.filter((id) => !taken.has(id));
            const [order] = shuffle(free.length > 0 ? free : [...bonusPool], seedFromString(`${seed}#besideBonusTile`));
            const beside: BonusTileId | undefined = order[0];
            if (beside !== undefined) draft = { ...draft, besideBonusTile: beside };
        }
    }

    // 下面三样按原来的顺序洗（洗的顺序一变，同一个种子开出来的局就不一样了）
    // 书本行动先照旧抽一次（把主 rng 消耗掉，同一个种子里后面的回合计分、能力板块、创新板块和以前一模一样）；
    // 69 版起真正摆上桌的那 3 个用种子单独抽（不占主 rng），池子里多了船扩的 3 个；重放老存档时照旧用这一次抽的
    const legacyBookPool = take(expansion ? [...BOOK_ACTION_IDS, ...EXPANSION_BOOK_ACTION_IDS] : BOOK_ACTION_IDS);
    const bookPool = contractVersion >= 70
        ? shuffle([
            ...BOOK_ACTION_IDS,
            ...(expansion ? EXPANSION_BOOK_ACTION_IDS : []),
            ...(ships ? SHIP_BOOK_ACTION_IDS : []),
            ...(contractVersion >= 90 && rebuildEnabled(options) ? registeredBookActions("rebuild") : []),
        ], seedFromString(`${seed}#book`))[0]
        : legacyBookPool;
    // 顺着洗好的顺序往桌上摆，遇到和已经摆下的互斥的（tradeMarkVp 与 guildVp / workshopVp）就跳过这一块
    const bookActions: BookActionId[] = [];
    for (const id of bookPool) {
        if (bookActions.length === 3) break;
        if (bookActions.includes(id)) continue;
        if ((BOOK_ACTION_CONFLICTS[id] ?? []).some((other) => bookActions.includes(other))) continue;
        bookActions.push(id);
    }
    // 回合计分板块照旧先抽一次（把主 rng 消耗掉，同一个种子里后面的终局板块、能力板块、创新板块都和以前一样）；
    // 75~83 版与 86 版起船扩为规则书 4 块（共 16 块），84~85 版曾额外包含 tradeMarkBankingSailing（5 块）；重放老存档时照旧用当时的池子
    const legacyRoundScores = pickRoundScores(take(ROUND_SCORE_IDS_BASE));
    const shipRoundPool = contractVersion === 84 || contractVersion === 85 ? ROUND_SCORE_IDS_SHIP_V84 : ROUND_SCORE_IDS_SHIP;
    const roundScores = contractVersion >= 75
        ? pickRoundScores(shuffle([...ROUND_SCORE_IDS_BASE, ...(ships ? shipRoundPool : [])], seedFromString(`${seed}#roundScore`))[0])
        : legacyRoundScores;
    // 船扩 / 拆城与重建可选的第 2 终局计分板（第二大链，用种子单独抽，不动主 rng；拆城不含贸易标记板）
    const secondFinalPool = availableSecondFinalScores(options, contractVersion);
    const secondFinalScore = secondFinalPool.length > 0
        ? shuffle(secondFinalPool, seedFromString(`${seed}#secondFinalScore`))[0][0]
        : null;
    // 终局回合计分板块照旧先抽一次（主 rng 消耗掉，同一个种子里后面能力板块、创新板块都和以前一样）；
    // 76~83 版船扩有 2 块（6 挑 1），84 版起按规则书只留 1 块 tradeMark（5 挑 1）；重放老存档时照旧用当时的池子。
    // 它不能和第 6 轮那条的左半边撞同一种行动（放置贸易标记那块还排斥殖民）
    const legacyFinalRoundScores = take(FINAL_ROUND_SCORE_IDS_BASE);
    const shipFinalPool = contractVersion >= 84 ? FINAL_ROUND_SCORE_IDS_SHIP : FINAL_ROUND_SCORE_IDS_SHIP_LEGACY;
    const finalRoundPool = contractVersion >= 76
        ? shuffle([...FINAL_ROUND_SCORE_IDS_BASE, ...(ships ? shipFinalPool : [])], seedFromString(`${seed}#finalRound`))[0]
        : legacyFinalRoundScores;
    const finalRoundScore = pickFinalRoundScore(finalRoundPool, roundScores[5]);
    // 能力板块：没开扩展时洗基础的 12 种（和以前一样）；开了扩展时连扩展的一起洗，取前 12 种，剩下的这局不用。
    // 71 版起船扩的 7 种也一起洗（用种子单独抽，不动主 rng，同一个种子的其它随机不跟着变）；
    // 重放 70 版及更早的存档时照旧用当时的池子
    const legacyCompetencyPool = take(expansion ? [...COMPETENCY_IDS, ...EXPANSION_COMPETENCY_IDS] : COMPETENCY_IDS);
    const competencyOrder = contractVersion >= 71
        ? shuffle([
            ...COMPETENCY_IDS,
            ...(expansion ? EXPANSION_COMPETENCY_IDS : []),
            ...(ships ? SHIP_COMPETENCY_IDS : []),
            ...(contractVersion >= 90 && rebuildEnabled(options) ? registeredCompetencies("rebuild") : []),
        ], seedFromString(`${seed}#competency`))[0]
        : legacyCompetencyPool;
    const competencyGrid = layCompetencies(competencyOrder);
    // 船扩：展示板下面那块额外底版（4 格，每格印着一门学科）。74 版起接着展示区没摆下的板块往后取 4 张摆上去，
    // 所以这局用 16 种、剩下 8 种不用（重放 73 版及更早的存档时没有这一块，那 4 种照旧算"这局没有"）。
    // 没开船扩的局没有这一块：展示区摆 12 种，剩下的（开着扩展时 5 种）算"这局没有"
    const extraCompetencySlots = contractVersion >= 74 && ships ? layExtraCompetencies(competencyOrder) : [];
    const competenciesOut = competencyOrder.slice(COMPETENCY_SLOTS + extraCompetencySlots.length);
    // 船扩能力板块每叠张数（85 版起全部 16 种：2~3 人 2 张、4 人 3 张、5 人 4 张；没开船扩照旧 4 张）。
    // 84 版老存档为人数减 1（2 人 1 张），71~83 版老存档为（2/3/4/4），70 版及更早照旧 4 张
    const copies = contractVersion >= 85
        ? (ships ? competencyCopies(n) : COMPETENCY_COPIES)
        : contractVersion === 84
            ? (ships ? Math.min(COMPETENCY_COPIES, Math.max(1, n - 1)) : COMPETENCY_COPIES)
            : contractVersion >= 71
                ? (n === 2 ? 2 : n === 3 ? 3 : COMPETENCY_COPIES)
                : COMPETENCY_COPIES;
    // 创新板块最后洗：放在别的东西后面，同一个种子开出来的局别的地方都和以前一样
    // 船扩的这几块从 68 版起一起洗：68~80 版是 22~30 那 9 块，81 版起换成 22~25 + 26 小额豁免（原来 26~30 那 5 块从船扩删掉）。
    // 重放老存档时按当时的池子洗，摆出来的和当时一样
    const shipInnovationPool = contractVersion >= 81 ? SHIP_INNOVATION_IDS : SHIP_INNOVATION_IDS_LEGACY;
    const innovationPool = expansion ? [...INNOVATION_IDS, ...EXPANSION_INNOVATION_IDS] : [...INNOVATION_IDS];
    // 拆城与重建（自制）：开了这一项才把 27~35 这 9 块并进池子；
    // 没开的时候池子和以前一模一样（take 的取值不变，同一个种子开出来的局不会变）
    const pooled = contractVersion >= 68 && ships ? [...innovationPool, ...shipInnovationPool] : innovationPool;
    const innovationDisplay = layInnovations(
        take(rebuildEnabled(options) ? [...pooled, ...registeredInnovations("rebuild")] : pooled), n,
    );
    // 双人局再抽一块区域计分板块，摆好中立派系（twoPlayer.ts）。放在最后抽，3~5 人局开出来的和以前一样
    const neutral = n === 2 ? neutralFaction(take(AREA_SCORE_TILES)[0], roundScores) : null;

    const state: GameState = {
        contractVersion,
        version: 0,
        options,
        rng: 0, // 最后再填，等所有随机都抽完
        round: 0,
        phase: "setup",
        turnOrder,
        nextTurnOrder: [],
        turn: null,
        pending: [],
        hexes: initialHexes(parseMap(mapDef)),
        bridges: [],
        cities: [],
        players: [], // 所有人选完之后才建立
        board: {
            setupSets,
            draft,
            powerActionsUsed: [],
            bookActions,
            bookActionsUsed: [],
            scholarSpaces: startingScholarSpaces(n === 2),
            level12: { banking: null, law: null, engineering: null, medicine: null },
            roundScores,
            finalRoundScore,
            bonusTiles: bonusOnBoard.map((id) => ({ id, coins: 1 })),
            innovationDisplay,
            competencyGrid,
            extraCompetencySlots,
            // 只记这局洗进来的那几种；拿掉的那些（73 版起 8 种）是 0。底版上那 4 种的张数也记在这里，和展示区一样多
            competenciesLeft: Object.fromEntries(
                competencyOrder.map((id) => [id, competenciesOut.includes(id) ? 0 : copies]),
            ) as Partial<Record<CompetencyId, number>>,
            competenciesOut,
            palaceTilesAvailable: palaceTiles,
            // 开了扩展才有扩展的城市板块（没开扩展时和以前一样只有基础的 7 种）；
            // 船扩的 2 种（3 分 + 1 钥匙 + 2 艘帆船 / 5 分 + 1 钥匙 + 航行轨前进 1 格）只有开了船扩才有
            cityTilesLeft: Object.fromEntries(
                (expansion ? ALL_CITY_TILE_IDS : CITY_TILE_IDS)
                    .filter((id) => ships || !SHIP_CITY_TILE_IDS.includes(id))
                    .map((id) => [id, CITY_TILE_COPIES]),
            ) as Partial<Record<CityTileId, number>>,
            neutral,
            // 船扩：船厂技能板块翻开人数 + 1 块（全摆轮抽 10 块，用种子单独算，不动主 rng）；没开船扩的局这里是空的
            shipSkills: shipSkillPool,
            ...(secondFinalScore !== null ? { secondFinalScore } : {}),
        },
        finalScores: null,
    };
    const first = options.customSetup === true && contractVersion >= 88
        ? ({ id: "customSetup", seat: customSetupSeatOf(options), kind: "customSetup" } as Decision)
        : options.setupMode.kind === "sets" ? nextPickSet(state) : nextDraftPick(state);
    return { ...state, rng, pending: [first!] };
}

// ---------- 自主设置（88 版起：轮抽 / 选开局组合前由房主设置版图板块） ----------

export type CustomSetupChoice = Extract<DecisionChoice, { kind: "customSetup" }>;
export type CustomBonusTilesChoice = Extract<DecisionChoice, { kind: "customBonusTiles" }>;

function customSetupSeatOf(options: SetupOptions): Seat {
    const seat = options.customSetupSeat ?? 0;
    return Number.isInteger(seat) && seat >= 0 && seat < options.playerCount ? seat : 0;
}

/** 本局可用的回合奖励板块池 */
export function availableBonusTiles(options: Pick<SetupOptions, "expansion" | "ships" | "rebuild">, contractVersion = CONTRACT_VERSION): BonusTileId[] {
    const ships = shipsEnabled(options, contractVersion);
    const expansion = expansionEnabled(options, contractVersion);
    return [
        ...BONUS_TILE_IDS,
        ...(expansion ? EXPANSION_BONUS_TILE_IDS : []),
        ...(contractVersion >= 78 && ships ? SHIP_BONUS_TILE_IDS : []),
        ...(contractVersion >= 90 && rebuildEnabled(options) ? registeredBonusTiles("rebuild") : []),
    ];
}

/** 从当前局面提取轮抽后剩余回合奖励板块的默认合法设置（供 AI 兜底与前端初始化） */
export function defaultCustomBonusTilesChoice(state: GameState): CustomBonusTilesChoice {
    return {
        kind: "customBonusTiles",
        bonusTiles: state.board.bonusTiles.map((t) => t.id),
    };
}

export function validateCustomBonusTiles(state: GameState, seat: Seat, bonusTiles: BonusTileId[]): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "customBonusTiles") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!Array.isArray(bonusTiles) || bonusTiles.length !== d.count) return "invalid-choice";
    if (new Set(bonusTiles).size !== d.count) return "invalid-choice";
    const pool = new Set(d.options);
    if (bonusTiles.some((id) => !pool.has(id))) return "invalid-choice";
    return null;
}

/** 应用房主自主设置的剩余回合奖励板块（每块初始放 1 金币），同步更新 bonusTilesShown，随后进入放初始工坊。调用前先用 validateCustomBonusTiles 检查 */
export function applyCustomBonusTiles(state: GameState, bonusTiles: BonusTileId[]): GameState {
    const picked = state.players.map((p) => p.bonusTile).filter((id): id is BonusTileId => id !== null);
    const bonusTilesShown = [...new Set([...picked, ...bonusTiles])];
    const board = { ...state.board, bonusTiles: bonusTiles.map((id) => ({ id, coins: 1 })), bonusTilesShown };
    return startInitialWorkshops({ ...state, board, pending: [] });
}

/** 本局可用的回合计分板块池 */
export function availableRoundScores(options: Pick<SetupOptions, "ships">, contractVersion = CONTRACT_VERSION): RoundScoreId[] {
    const ships = shipsEnabled(options, contractVersion);
    const shipPool = contractVersion === 84 || contractVersion === 85 ? ROUND_SCORE_IDS_SHIP_V84 : ROUND_SCORE_IDS_SHIP;
    return [...ROUND_SCORE_IDS_BASE, ...(ships ? shipPool : [])];
}

/** 本局可用的第 6 轮终局回合计分板块池 */
export function availableFinalRoundScores(options: Pick<SetupOptions, "ships">, contractVersion = CONTRACT_VERSION): FinalRoundScoreId[] {
    const ships = shipsEnabled(options, contractVersion);
    const shipPool = contractVersion >= 84 ? FINAL_ROUND_SCORE_IDS_SHIP : FINAL_ROUND_SCORE_IDS_SHIP_LEGACY;
    return [...FINAL_ROUND_SCORE_IDS_BASE, ...(ships ? shipPool : [])];
}

/** 本局可用的第 2 终局计分板块池（未开启时返回空数组；船扩含全部 6 张，拆城与重建不含贸易标记板共 5 张） */
export function availableSecondFinalScores(
    options: Pick<SetupOptions, "ships" | "rebuild" | "secondFinalScore">,
    contractVersion = CONTRACT_VERSION,
): SecondFinalScoreId[] {
    if (options.secondFinalScore !== true) return [];
    if (contractVersion >= 84 && shipsEnabled(options, contractVersion)) return [...SECOND_FINAL_SCORE_IDS];
    if (contractVersion >= 90 && rebuildEnabled(options)) return SECOND_FINAL_SCORE_IDS.filter((id) => id !== "tradeMarks");
    return [];
}

/** 本局可用的创新板块池 */
export function availableInnovations(options: Pick<SetupOptions, "expansion" | "ships" | "rebuild">, contractVersion = CONTRACT_VERSION): InnovationId[] {
    const ships = shipsEnabled(options, contractVersion);
    const expansion = expansionEnabled(options, contractVersion);
    const shipPool = contractVersion >= 81 ? SHIP_INNOVATION_IDS : SHIP_INNOVATION_IDS_LEGACY;
    return [
        ...INNOVATION_IDS,
        ...(expansion ? EXPANSION_INNOVATION_IDS : []),
        ...(contractVersion >= 68 && ships ? shipPool : []),
        ...(rebuildEnabled(options) ? registeredInnovations("rebuild") : []),
    ];
}

/** 本局可用的能力板块池 */
export function availableCompetencies(options: Pick<SetupOptions, "expansion" | "ships" | "rebuild">, contractVersion = CONTRACT_VERSION): CompetencyId[] {
    const ships = shipsEnabled(options, contractVersion);
    const expansion = expansionEnabled(options, contractVersion);
    return [
        ...COMPETENCY_IDS,
        ...(expansion ? EXPANSION_COMPETENCY_IDS : []),
        ...(contractVersion >= 71 && ships ? SHIP_COMPETENCY_IDS : []),
        ...(contractVersion >= 90 && rebuildEnabled(options) ? registeredCompetencies("rebuild") : []),
    ];
}

/** 本局可用的书本行动池 */
export function availableBookActions(options: Pick<SetupOptions, "expansion" | "ships" | "rebuild">, contractVersion = CONTRACT_VERSION): BookActionId[] {
    const ships = shipsEnabled(options, contractVersion);
    const expansion = expansionEnabled(options, contractVersion);
    return [
        ...BOOK_ACTION_IDS,
        ...(expansion ? EXPANSION_BOOK_ACTION_IDS : []),
        ...(contractVersion >= 70 && ships ? SHIP_BOOK_ACTION_IDS : []),
        ...(contractVersion >= 90 && rebuildEnabled(options) ? registeredBookActions("rebuild") : []),
    ];
}

/** 从当前局面版图提取一份合法的默认自主设置方案（供随机兜底和前端初始化） */
export function defaultCustomSetupChoice(state: GameState): CustomSetupChoice {
    const extra = (state.board.extraCompetencySlots ?? []).map((s) => s.tile);
    return {
        kind: "customSetup",
        roundScores: [...state.board.roundScores],
        finalRoundScore: state.board.finalRoundScore,
        ...(state.board.secondFinalScore !== undefined && state.board.secondFinalScore !== null
            ? { secondFinalScore: state.board.secondFinalScore }
            : {}),
        innovations: state.board.innovationDisplay.map((s) => s.tile),
        competencies: DISCIPLINES.flatMap((d) => state.board.competencyGrid[d]),
        ...(extra.length > 0 ? { extraCompetencies: extra } : {}),
        bookActions: [...state.board.bookActions],
    };
}

export function validateCustomSetup(state: GameState, seat: Seat, choice: CustomSetupChoice): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "customSetup") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";

    const cv = state.contractVersion ?? CONTRACT_VERSION;
    const opts = state.options;
    const ships = shipsEnabled(opts, cv);

    // 1. 回合计分板（6 块）+ 终局回合计分板（1 块）+ 可选第 2 终局计分板
    const roundPool = new Set(availableRoundScores(opts, cv));
    if (!Array.isArray(choice.roundScores) || choice.roundScores.length !== 6) return "invalid-choice";
    if (choice.roundScores.some((id) => !roundPool.has(id))) return "invalid-choice";
    if (!isValidRoundScores(choice.roundScores)) return "invalid-choice";

    const finalPool = new Set(availableFinalRoundScores(opts, cv));
    if (!finalPool.has(choice.finalRoundScore)) return "invalid-choice";
    if (FINAL_ROUND_SCORE_CONFLICTS[choice.finalRoundScore].includes(ROUND_SCORE_TILES[choice.roundScores[5]].action)) {
        return "invalid-choice";
    }

    const secondPool = availableSecondFinalScores(opts, cv);
    if (secondPool.length > 0) {
        if (!choice.secondFinalScore || !secondPool.includes(choice.secondFinalScore)) return "invalid-choice";
    } else if (choice.secondFinalScore !== undefined && choice.secondFinalScore !== null) {
        return "invalid-choice";
    }

    // 2. 创新板块（按人数精确数量，互不重复）
    const needInnov = innovationCosts(opts.playerCount).length;
    const innovPool = new Set(availableInnovations(opts, cv));
    if (!Array.isArray(choice.innovations) || choice.innovations.length !== needInnov) return "invalid-choice";
    if (new Set(choice.innovations).size !== needInnov || choice.innovations.some((id) => !innovPool.has(id))) return "invalid-choice";

    // 3. 能力板块（展示区 12 格 + 船扩额外底版 4 格，全部互不重复）
    const compPool = new Set(availableCompetencies(opts, cv));
    if (!Array.isArray(choice.competencies) || choice.competencies.length !== COMPETENCY_SLOTS) return "invalid-choice";
    if (new Set(choice.competencies).size !== COMPETENCY_SLOTS || choice.competencies.some((id) => !compPool.has(id))) return "invalid-choice";
    const needExtra = cv >= 74 && ships ? DISCIPLINES.length : 0;
    const extra = choice.extraCompetencies ?? [];
    if (extra.length !== needExtra) return "invalid-choice";
    if (extra.some((id) => !compPool.has(id))) return "invalid-choice";
    const allChosenComp = [...choice.competencies, ...extra];
    if (new Set(allChosenComp).size !== allChosenComp.length) return "invalid-choice";

    // 4. 书本行动（3 块，互不重复，满足互斥规则）
    const bookPool = new Set(availableBookActions(opts, cv));
    if (!Array.isArray(choice.bookActions) || choice.bookActions.length !== 3) return "invalid-choice";
    if (new Set(choice.bookActions).size !== 3 || choice.bookActions.some((id) => !bookPool.has(id))) return "invalid-choice";
    for (const id of choice.bookActions) {
        if ((BOOK_ACTION_CONFLICTS[id] ?? []).some((other) => choice.bookActions.includes(other))) return "invalid-choice";
    }
    return null;
}

/** 应用房主自主设置的版图板块，并进入正常的选组合 / 轮抽。调用前先用 validateCustomSetup 检查 */
export function applyCustomSetup(state: GameState, choice: CustomSetupChoice): GameState {
    const cv = state.contractVersion ?? CONTRACT_VERSION;
    const opts = state.options;
    const n = opts.playerCount;
    const ships = shipsEnabled(opts, cv);
    const copies = cv >= 85 ? (ships ? competencyCopies(n) : COMPETENCY_COPIES) : COMPETENCY_COPIES;

    const compOrder = [...choice.competencies, ...(choice.extraCompetencies ?? [])];
    const compPool = availableCompetencies(opts, cv);
    const compUsed = new Set(compOrder);
    const competenciesOut = compPool.filter((id) => !compUsed.has(id));
    const competenciesLeft = Object.fromEntries(
        compPool.map((id) => [id, compUsed.has(id) ? copies : 0]),
    ) as Partial<Record<CompetencyId, number>>;

    const extraCompetencySlots = cv >= 74 && ships
        ? DISCIPLINES.map((discipline, i) => ({ discipline, tile: choice.extraCompetencies![i] }))
        : [];

    const neutral = state.board.neutral === null
        ? null
        : { ...neutralFaction(state.board.neutral.area ?? 0, choice.roundScores), area: state.board.neutral.area };

    const board = {
        ...state.board,
        roundScores: [...choice.roundScores],
        finalRoundScore: choice.finalRoundScore,
        ...(availableSecondFinalScores(opts, cv).length > 0 ? { secondFinalScore: choice.secondFinalScore ?? null } : {}),
        innovationDisplay: layInnovations(choice.innovations, n),
        competencyGrid: layCompetencies(choice.competencies),
        extraCompetencySlots,
        competenciesLeft,
        competenciesOut,
        bookActions: [...choice.bookActions],
        neutral,
    };
    const next: GameState = { ...state, board };
    const first = opts.setupMode.kind === "sets" ? nextPickSet(next) : nextDraftPick(next);
    return { ...next, pending: first === null ? [] : [first] };
}

// ---------- 方式一：固定组合 ----------

/** 选组合的顺序：从起始玩家右手边开始逆时针，也就是行动顺序倒过来 */
export function pickSetOrder(state: GameState): Seat[] {
    return [...state.turnOrder].reverse();
}

/** 下一个要选组合的决策；所有人都选完了返回 null */
function nextPickSet(state: GameState): Decision | null {
    const sets = state.board.setupSets;
    const taken = sets.filter((s) => s.takenBy !== null).length;
    const order = pickSetOrder(state);
    if (taken >= order.length) return null;
    const seat = order[taken];
    return {
        id: `pickSet-${seat}`,
        seat,
        kind: "pickSet",
        options: sets.filter((s) => s.takenBy === null).map((s) => s.id),
    };
}

export function validatePickSet(state: GameState, seat: Seat, setId: SetupSetId): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "pickSet") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(setId)) return "invalid-choice";
    return null;
}

/** 选一组。调用前先用 validatePickSet 检查 */
export function applyPickSet(state: GameState, seat: Seat, setId: SetupSetId): GameState {
    const setupSets = state.board.setupSets.map((s) => (s.id === setId ? { ...s, takenBy: seat } : s));
    const next: GameState = { ...state, board: { ...state.board, setupSets } };

    const decision = nextPickSet(next);
    if (decision !== null) return { ...next, pending: [decision] };

    // 所有人都选完了：按座位建立玩家，然后开始放初始工坊
    const ships = shipsOf(next);
    const players = Array.from({ length: state.options.playerCount }, (_, s) =>
        createPlayer(s, setupSets.find((set) => set.takenBy === s)!, { ...state.options, ships }),
    );
    return startInitialWorkshops({ ...next, players });
}

// ---------- 方式二：轮抽 ----------

/** 轮抽的 5 类东西；每人每类拿 1 个，所以一共绕 5 圈（船扩的船厂技能板块也在这里抽） */
export const DRAFT_CATEGORIES: readonly DraftCategory[] = ["planning", "faction", "bonusTile", "palaceTile", "shipSkill"];

/**
 * 轮抽每一步轮到谁。按开局设置里的 order 排；
 * 以后要加别的顺序，就在 DraftOrder 类型里加一个名字，再在这里加一个 case。
 */
export function draftOrder(state: GameState): Seat[] {
    const mode = state.options.setupMode;
    if (mode.kind !== "draft") return [];
    const t = state.turnOrder;
    switch (mode.order) {
        case "snake":
        case "reverseSnake": {
            // 蛇形 1-2-3, 3-2-1, 1-2-3, 3-2-1；逆序蛇形从后手开始：3-2-1, 1-2-3, 3-2-1, 1-2-3
            const first = mode.order === "snake" ? t : [...t].reverse();
            const result: Seat[] = [];
            for (let lap = 0; lap < draftCategories(state).length; lap++) {
                result.push(...(lap % 2 === 0 ? first : [...first].reverse()));
            }
            return result;
        }
        default: {
            const unhandled: never = mode.order;
            return unhandled;
        }
    }
}

/**
 * 这局轮抽摆几类。船厂技能板块是第 65 版才进轮抽的：更老的存档重放时仍然只有前 4 类，
 * 否则老存档的轮抽圈数对不上
 */
export function draftCategories(state: GameState): readonly DraftCategory[] {
    return (state.contractVersion ?? CONTRACT_VERSION) >= 66 && shipsOf(state)
        ? DRAFT_CATEGORIES
        : DRAFT_CATEGORIES.filter((c) => c !== "shipSkill");
}

/** 这个座位现在能拿的东西：自己还没拿过的类别里，池子中剩下的 */
export function draftOptions(pool: DraftPool, seat: Seat, categories: readonly DraftCategory[] = DRAFT_CATEGORIES): DraftItem[] {
    const mine = pool.picks[seat];
    const items: DraftItem[] = [];
    const has = (c: DraftCategory): boolean => categories.includes(c);
    if (has("planning") && mine.planning === null) for (const id of pool.planning) items.push({ category: "planning", id });
    if (has("faction") && mine.faction === null) for (const id of pool.faction) items.push({ category: "faction", id });
    if (has("bonusTile") && mine.bonusTile === null) for (const id of pool.bonusTile) items.push({ category: "bonusTile", id });
    if (has("palaceTile") && mine.palaceTile === null) for (const id of pool.palaceTile) items.push({ category: "palaceTile", id });
    if (has("shipSkill") && mine.shipSkill === null) for (const id of pool.shipSkill) items.push({ category: "shipSkill", id });
    return items;
}

/** 已经拿了几样：数每个人手上不是 null 的格子，不用另外记 */
function draftPicksMade(pool: DraftPool, categories: readonly DraftCategory[]): number {
    return pool.picks.reduce((sum, p) => sum + categories.filter((c) => p[c] !== null).length, 0);
}

function nextDraftPick(state: GameState): Decision | null {
    const pool = state.board.draft!;
    const order = draftOrder(state);
    const categories = draftCategories(state);
    const k = draftPicksMade(pool, categories);
    if (k >= order.length) return null;
    const seat = order[k];
    return { id: `draftPick-${k}`, seat, kind: "draftPick", options: draftOptions(pool, seat, categories) };
}

export function validateDraftPick(state: GameState, seat: Seat, item: DraftItem): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "draftPick") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.some((o) => o.category === item.category && o.id === item.id)) return "invalid-choice";
    return null;
}

/** 把一样东西从池子里拿走，记到这个座位名下 */
function takeFromPool(pool: DraftPool, seat: Seat, item: DraftItem): DraftPool {
    const picks = [...pool.picks];
    const mine = picks[seat];
    switch (item.category) {
        case "planning":
            picks[seat] = { ...mine, planning: item.id };
            return { ...pool, picks, planning: pool.planning.filter((id) => id !== item.id) };
        case "faction":
            picks[seat] = { ...mine, faction: item.id };
            return { ...pool, picks, faction: pool.faction.filter((id) => id !== item.id) };
        case "bonusTile":
            picks[seat] = { ...mine, bonusTile: item.id };
            return { ...pool, picks, bonusTile: pool.bonusTile.filter((id) => id !== item.id) };
        case "palaceTile":
            picks[seat] = { ...mine, palaceTile: item.id };
            return { ...pool, picks, palaceTile: pool.palaceTile.filter((id) => id !== item.id) };
        case "shipSkill":
            picks[seat] = { ...mine, shipSkill: item.id };
            return { ...pool, picks, shipSkill: pool.shipSkill.filter((id) => id !== item.id) };
    }
}

/** 拿一样东西。调用前先用 validateDraftPick 检查 */
export function applyDraftPick(state: GameState, seat: Seat, item: DraftItem): GameState {
    const pool = takeFromPool(state.board.draft!, seat, item);
    const next: GameState = { ...state, board: { ...state.board, draft: pool } };

    const decision = nextDraftPick(next);
    if (decision !== null) return { ...next, pending: [decision] };

    // 所有人都拿完了：按座位建立玩家，宫殿板块先拿在手上（宫殿建好后才生效）
    // 船扩：轮抽里挑到的船厂技能板块这时就挂到玩家身上（挑到以后不用再单独走一步选牌）
    const ships = shipsOf(next);
    const players = pool.picks.map((p, s) => ({
        ...createPlayer(s, { planning: p.planning!, faction: p.faction!, bonusTile: p.bonusTile! }, { ...state.options, ships }),
        palaceTile: p.palaceTile,
        shipSkill: p.shipSkill ?? undefined,
    }));
    // 剩下的回合奖励板块放到场上，各放 1 金币；其他剩下的收回盒子。
    // 全摆轮抽剩下的多：随机抽 3 块放到场上（和别的开局方式一样，场上比人数多 3 块）
    let onBoard = pool.bonusTile;
    let rng = state.rng;
    if (onBoard.length > DRAFT_EXTRA.bonusTile) {
        [onBoard, rng] = shuffle(onBoard, rng);
        onBoard = onBoard.slice(0, DRAFT_EXTRA.bonusTile);
    }
    const leftover: DraftPool = { ...pool, bonusTile: [] };
    // 轮抽里摆出来过的回合奖励板块（含没人拿走、收回盒子的）：记下来，"本局没出现的板块"要扣掉它们
    const shown = [
        ...pool.picks.map((p) => p.bonusTile).filter((id): id is BonusTileId => id !== null),
        ...pool.bonusTile,
    ];    const board = { ...next.board, draft: leftover, bonusTiles: onBoard.map((id) => ({ id, coins: 1 })), bonusTilesShown: shown };
    const cv = state.contractVersion ?? CONTRACT_VERSION;
    if (state.options.customSetup === true && cv >= 89) {
        const picked = new Set(players.map((p) => p.bonusTile).filter((id): id is BonusTileId => id !== null));
        // 博物学家旁边那块（besideBonusTile）是它的，不放进自主设置的选项里
        const beside = pool.besideBonusTile;
        const options = availableBonusTiles(state.options, cv).filter((id) => !picked.has(id) && id !== beside);
        return {
            ...next,
            rng,
            board,
            players,
            pending: [{
                id: "customBonusTiles",
                seat: customSetupSeatOf(state.options),
                kind: "customBonusTiles",
                count: DRAFT_EXTRA.bonusTile,
                options,
            }],
        };
    }
    return startInitialWorkshops({ ...next, rng, board, players });
}

// ---------- 建立玩家 ----------

/** 建立一个玩家需要知道的三样东西 */
export type SetupChoice = Pick<SetupSet, "planning" | "faction" | "bonusTile">;

/** 船扩：开局每个人手上有几个箱子（正式规则从 0 起步） */
export const START_BOXES = 0;

/**
 * 船扩：开局供应区里有几艘帆船（"3 艘与你地形颜色相同的帆船，和学者、桥梁一起放在自己的供应堆里"）。
 * 下水一艘就少一艘
 */
export const START_SHIPS = SHIPS_TOTAL;

/** 根据选到的规划板、派系、回合奖励板块建立玩家：开局资源 = 规划板 + 派系。rules 是这局的几个开关（派系强化包、DIY 平衡、船扩） */
export function createPlayer(seat: Seat, choice: SetupChoice, rules: FactionRules & Pick<SetupOptions, "bots" | "ships"> = {}): PlayerState {
    const display = PLANNING_DISPLAYS[choice.planning];
    const faction = factionDef(choice.faction, rules);
    // 没开船扩的局：帆船、贸易标记、箱子一样都不发（不写这一项的局照旧发，老存档重放出来一样）
    const ships = rules.ships !== false;
    const science = { banking: 0, law: 0, engineering: 0, medicine: 0 };
    for (const d of DISCIPLINES) {
        science[d] = (display.startScience[d] ?? 0) + (faction.startScience[d] ?? 0);
    }
    const blank: PlayerState = {
        seat,
        faction: choice.faction,
        planning: choice.planning,
        homeTerrain: choice.planning,
        vp: STARTING_VP,
        coins: 0,
        tools: 0,
        scholars: 0,
        scholarsInSupply: SCHOLARS_TOTAL,
        books: { banking: 0, law: 0, engineering: 0, medicine: 0 },
        power: STARTING_POWER[choice.planning],
        bridges: BRIDGES_TOTAL,
        sailing: display.startSailing,
        terraforming: 0,
        science,
        keys: 0,
        buildingsLeft: { ...BUILDINGS_TOTAL },
        palaceTile: null,
        innovations: [],
        competencies: [],
        cityTiles: [],
        bonusTile: choice.bonusTile,
        specialsUsed: [],
        annexes: faction.startAnnexes,
        unlocks: 0,
        boxes: ships ? START_BOXES : 0,
        ships: ships ? START_SHIPS : 0,
        marks: ships ? MARKS_TOTAL : 0,
        shipPos: {},
        passed: false,
        // 蜻蜓人（过去与未来扩展）：4 块专属能力板块放在身边
        ...(faction.libellas === true ? { libellasTiles: [...LIBELLAS_TILE_IDS] } : {}),
        // 派系一直有的航行值 +N（僧侣 pyc）：记在玩家身上，算航行值时加（reach.ts 的 sailingValue）。没有这一项的派系不写
        ...((faction.sailingBonus ?? 0) > 0 ? { sailingBonus: faction.sailingBonus } : {}),
        ...botFree(rules.bots, seat),
    };
    // 开局的学科等级（规划板 + 派系，比如航海家法律 3 级）也算"升上去的"：经过 3、5、7 级的能量格照样拿（startSciencePower）
    // 任选颜色的书（荒地）在这里先不加，放完工坊后再让玩家选
    const power = startSciencePower(science);
    return gainResources(blank, addBundles(addBundles(display.start, faction.start), power > 0 ? { power } : {})).player;
}

/** 开局学科等级经过的能量格加起来（从 0 级升到开局等级时经过的 3、5、7、12 级），和后来在学科轨上前进时拿的一样 */
export function startSciencePower(science: Record<Discipline, number>): number {
    let power = 0;
    for (const d of DISCIPLINES) {
        for (let level = 1; level <= science[d]; level++) power += SCIENCE_POWER[level] ?? 0;
    }
    return power;
}

/** 这个座位的电脑开了哪几个规则开关（SetupOptions.bots），写成 PlayerState.free；一个都没开就什么都不加 */
function botFree(bots: SetupOptions["bots"], seat: Seat): Pick<PlayerState, "free"> {
    const bot = bots?.find((b) => b.seat === seat);
    if (bot === undefined || (bot.freeResources !== true && bot.freeTracks !== true)) return {};
    return { free: { ...(bot.freeResources === true ? { resources: true } : {}), ...(bot.freeTracks === true ? { tracks: true } : {}) } };
}

// ---------- 放初始工坊 ----------

/**
 * 放初始工坊的顺序：按行动顺序每人放一个，再倒过来每人放一个。僧侣不放工坊。奥马尔的中立塔见 setupPlacementOrder。
 * 登记的派系（M7-1）看自己的摆放单（setupMainPieces）：0 件的整个跳过，只有 1 件的第二圈不放
 */
export function initialWorkshopOrder(state: GameState): Seat[] {
    const pieces = (seat: Seat) => setupMainPieces(factionOf(state, seat)).length;
    const first = state.turnOrder.filter((seat) => pieces(seat) >= 1);
    const second = [...state.turnOrder].reverse().filter((seat) => pieces(seat) >= 2);
    return [...first, ...second];
}

/**
 * 开局放置的顺序：放初始工坊的顺序（initialWorkshopOrder），后面再给奥马尔加一次（他一共放 3 次：2 座工坊、1 座中立塔）。
 * 奥马尔每次轮到都可以自己选这次放工坊还是放塔，塔占掉一次放置的机会
 */
/**
 * 开局放置的顺序：工坊的顺序，后面再给奥马尔一次（他的 3 次里塔占一次）。
 * 注意：塔可能在他的前一次就放了，这时末尾那个位置没人能答，nextInitialWorkshop 会跳过这种位置
 */
export function setupPlacementOrder(state: GameState): Seat[] {
    const towers = state.turnOrder.filter((seat) => factionOf(state, seat).setup === "tower");
    return [...initialWorkshopOrder(state), ...towers];
}

/** seat 开局已经放了几座自己的主建筑（数版图上自己的非中立、非外派主建筑，避免被 second 外派工坊干扰） */
function piecesPlacedBy(state: GameState, seat: Seat): number {
    let n = 0;
    for (const h of Object.values(state.hexes)) {
        const s = h.structure;
        if (s !== null && s.owner === seat && !s.neutral && s.outpost !== true) n += 1;
    }
    return n;
}

/**
 * seat 已经放了几座初始工坊（登记的派系：摆放单 main 里已经放了几件）。
 * 数版图上自己的主建筑，不看规划板：开局时派系能力也可能从规划板上拿走建筑（探险家的外派工坊放在一格两座的 second 上），
 * 那时候规划板少了不代表开局摆放放过了
 */
function workshopsPlacedBy(state: GameState, seat: Seat): number {
    const main: readonly StructureType[] = setupMainPieces(factionOf(state, seat));
    const onBoard = Object.values(state.hexes).filter((h) => h.structure !== null && h.structure !== undefined
        && h.structure.owner === seat && !h.structure.neutral && h.structure.outpost !== true && main.includes(h.structure.type)).length;
    return Math.min(onBoard, main.length);
}

/**
 * seat 的摆放单 main 里还没放的那几件，按摆放单的顺序（M7-4）。已经放了哪几种从版图上自己的主建筑算出来，
 * 所以放的先后可以和摆放单不一样（圣禽族可以先放行会），也不会被外派工坊干扰
 */
function remainingSetupPieces(state: GameState, seat: Seat): BuildingType[] {
    const placed = Object.fromEntries((Object.keys(BUILDINGS_TOTAL) as BuildingType[]).map((t) => [t, 0])) as Record<BuildingType, number>;
    for (const h of Object.values(state.hexes)) {
        const s = h.structure;
        if (s !== null && s.owner === seat && !s.neutral && s.outpost !== true && s.type in placed) {
            placed[s.type as BuildingType] += 1;
        }
    }
    const out: BuildingType[] = [];
    for (const piece of setupMainPieces(factionOf(state, seat))) {
        if (placed[piece] > 0) placed[piece] -= 1;
        else out.push(piece);
    }
    return out;
}

/** seat 这次在蛇形顺序里不挑的话放哪种建筑：官方派系都是工坊，登记的派系是摆放单里剩下的第一件 */
export function nextSetupPiece(state: GameState, seat: Seat): BuildingType {
    return remainingSetupPieces(state, seat)[0] ?? "workshop";
}

/** seat 这次能挑哪几种建筑来放（M7-4）：摆放单里还没放的，去掉重复的。只有一种时不用挑 */
export function setupPieceChoices(state: GameState, seat: Seat): BuildingType[] {
    return [...new Set(remainingSetupPieces(state, seat))];
}

/** 已经放了几次：所有人放的初始工坊，加上奥马尔放的中立塔 */
function placementsDone(state: GameState): number {
    const workshops = state.players.reduce((sum, p) => sum + workshopsPlacedBy(state, p.seat), 0);
    const towers = state.players.filter((p) => setupTowerPlaced(state, p.seat)).length;
    return workshops + towers;
}

function nextInitialWorkshop(state: GameState): Decision | null {
    const order = setupPlacementOrder(state);
    // 从已经放了几次的那一格往后找第一个还能动手的人：奥马尔提前把塔放了，末尾那个塔位置就没人能答，跳过它
    for (let k = placementsDone(state); k < order.length; k++) {
        const seat = order[k];
        if (canPlaceSetupWorkshop(state, seat) || canPlaceSetupTower(state, seat)) return { id: `initialWorkshop-${k}`, seat, kind: "initialWorkshop" };
    }
    return null;
}

/** 未来人（过去与未来扩展）还没摆收入板块、利润板块：排一个摆板块的决策；不用摆返回 null */
function nextFuturistSetup(state: GameState): Decision | null {
    const seat = state.turnOrder.find((s) => factionOf(state, s).futurist === true && state.players[s].futurist === undefined);
    return seat === undefined ? null : { id: `futurist-setup-${seat}`, seat, kind: "futuristSetup" };
}

/**
 * 两种开局方式选完后都从这里接着走：先问派系要不要在摆放之前排自己的决策（女帝挑第二块宫殿板块），
 * 再让未来人摆好板块，再选船厂技能板块（船扩），然后开始放初始工坊。
 * 没有人要放初始工坊时（登记的派系可以不放工坊，比如 2 人局一边僧侣、一边熔岩族），直接去放后面的建筑
 */
function startInitialWorkshops(state: GameState): GameState {
    // 派系的开局决策自己排进队列，所以先把刚答完的那个（还有老存档里剩下的）清掉，不带给它们
    const next = setupBeforeHooks({ ...state, pending: [] });
    if (next.pending.length > 0) return next;
    const decision = nextFuturistSetup(next) ?? nextShipSkillSetup(next) ?? nextInitialWorkshop(next);
    return decision === null ? continueSetup(next) : { ...next, pending: [decision] };
}

/**
 * 摆放开始前排的那个决策答完以后接着走：再叫一次 startInitialWorkshops。
 * 派系模块自己保证同一个决策不会排第二次（女帝看 secondPalaceTile 拿没拿到），所以这里可以重复进来
 */
export function resumeSetupPlacement(state: GameState): GameState {
    return startInitialWorkshops({ ...state, pending: [] });
}

// ---------- 船扩：选船厂技能板块 ----------

/**
 * 下一个要选船厂技能板块的决策：按行动顺序每人选 1 块，池子里是这局翻开的 5 块减去别人已经选走的。
 * 轮完（或者这局没翻开板块、老对局）返回 null。人比牌多时，后面的名额就空着
 */
function nextShipSkillSetup(state: GameState): Decision | null {
    const pool = state.board.shipSkills ?? [];
    if (pool.length === 0 || state.players.length === 0) return null;
    const taken = state.players.filter((p) => p.shipSkill !== undefined).length;
    const order = state.turnOrder;
    if (taken >= order.length) return null;
    const left = pool.filter((id) => !state.players.some((p) => p.shipSkill === id));
    if (left.length === 0) return null;
    const seat = order[taken];
    return { id: `shipSkill-${seat}`, seat, kind: "shipSkill", options: left };
}

export function validateShipSkillPick(state: GameState, seat: Seat, tile: string): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "shipSkill") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(tile as (typeof d.options)[number])) return "invalid-choice";
    return null;
}

/** 选一块船厂技能板块：记到这个人身上，接着轮到下一个人选（都选完了就去放初始工坊）。调用前先用 validateShipSkillPick 检查 */
export function applyShipSkillPick(state: GameState, seat: Seat, tile: string): GameState {
    const players = state.players.map((p) => (p.seat === seat ? { ...p, shipSkill: tile as PlayerState["shipSkill"] } : p));
    return startInitialWorkshops({ ...state, players });
}

export function validateFuturistSetup(
    state: GameState, seat: Seat, income: FuturistIncomeId[], profit30: FuturistProfit30, profit40: FuturistProfit40,
): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "futuristSetup") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return isFuturistSetup(income, profit30, profit40) ? null : "invalid-choice";
}

/** 未来人摆好板块，接着开始放初始工坊。调用前先用 validateFuturistSetup 检查 */
export function applyFuturistSetup(
    state: GameState, seat: Seat, income: FuturistIncomeId[], profit30: FuturistProfit30, profit40: FuturistProfit40,
): GameState {
    const players = state.players.map((p) => (p.seat === seat ? { ...p, futurist: { income: [...income], profit30, profit40 } } : p));
    return startInitialWorkshops({ ...state, players });
}

/** 奥马尔的中立塔放了没有 */
function setupTowerPlaced(state: GameState, seat: Seat): boolean {
    return Object.values(state.hexes).some((h) => h.structure?.owner === seat && h.structure.type === "tower");
}

/** 这次放置能不能放中立塔：奥马尔、塔还没放 */
export function canPlaceSetupTower(state: GameState, seat: Seat): boolean {
    return factionOf(state, seat).setup === "tower" && !setupTowerPlaced(state, seat);
}

/** 这次放置能不能放工坊：一般都能；奥马尔的 2 座工坊放完了，最后一次只能放塔 */
export function canPlaceSetupWorkshop(state: GameState, seat: Seat): boolean {
    const allowed = initialWorkshopOrder(state).filter((x) => x === seat).length;
    return workshopsPlacedBy(state, seat) < allowed;
}

/**
 * 开局放置的一次：放初始工坊，或者（structure 是 "tower"，奥马尔）放中立塔。
 * structure 写了别的建筑（M7-4）：放摆放单里还没放的那一种（圣禽族挑这次放工坊还是行会）。
 * 都放在空的家园地形格上
 */
export function validateInitialWorkshop(state: GameState, seat: Seat, hex: HexId, structure?: StructureType): RuleError | null {
    const d = state.pending[0];
    if (state.phase !== "setup" || d === undefined || d.kind !== "initialWorkshop") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const tower = structure === "tower";
    if (tower ? !canPlaceSetupTower(state, seat) : !canPlaceSetupWorkshop(state, seat)) return "invalid-choice";
    if (!tower && structure !== undefined && !setupPieceChoices(state, seat).includes(structure as BuildingType)) return "invalid-choice";
    const h = state.hexes[hex];
    if (h === undefined) return "invalid-choice"; // 不存在的格子，或者是河流
    const occupied = occupiedError(state, seat, hex); // 有建筑，或者有别人的时间旅行板块（未来人开局放的）
    if (occupied !== null) return occupied;
    if (h.terrain !== state.players[seat].homeTerrain) return "not-home-terrain";
    return null;
}

/**
 * 放一个初始工坊（不花钱、不吸能）。登记的派系放 structure 写的那种，不写就放 nextSetupPiece 那种（M7-4）。
 * 调用前先用 validateInitialWorkshop 检查
 */
export function applyInitialWorkshop(state: GameState, seat: Seat, hex: HexId, structure?: BuildingType): GameState {
    const type = structure ?? nextSetupPiece(state, seat);
    const hexes: Record<HexId, HexState> = {
        ...state.hexes,
        [hex]: {
            ...state.hexes[hex],
            structure: { owner: seat, type, neutral: false, annex: false, city: null },
        },
    };
    const players = state.players.map((p) =>
        p.seat === seat ? { ...p, buildingsLeft: { ...p.buildingsLeft, [type]: p.buildingsLeft[type] - 1 } } : p,
    );
    const next: GameState = { ...state, hexes, players };

    const decision = nextInitialWorkshop(next);
    if (decision !== null) return { ...next, pending: [decision] };
    return continueSetup(next);
}

/**
 * 奥马尔这次放置选了中立塔：塔放下（中立的，不从规划板上拿），占掉这一次，接着轮到下一个人放。
 * 调用前先用 validateInitialWorkshop(…, true) 检查
 */
export function applySetupTower(state: GameState, seat: Seat, hex: HexId): GameState {
    const next: GameState = {
        ...state,
        hexes: {
            ...state.hexes,
            [hex]: { ...state.hexes[hex], structure: { owner: seat, type: "tower", neutral: true, annex: false, city: null } },
        },
    };
    const decision = nextInitialWorkshop(next);
    if (decision !== null) return { ...next, pending: [decision] };
    return continueSetup(next);
}

/**
 * 初始工坊都放完以后，还要放的建筑（M3-5）：僧侣的大学。
 * 奥马尔的中立塔现在排在放置顺序里（setupPlacementOrder），一般走到这里已经放了；没放的话（老存档）这里补上
 * 都放在任意一个空的家园地形格上（placeBuilding 决策），不能放弃。都放完了返回 null
 */
function nextSetupBuilding(state: GameState): Decision | null {
    for (const kind of ["tower", "university"] as const) {
        for (const seat of state.turnOrder) {
            if (factionOf(state, seat).setup !== kind) continue;
            if (kind === "tower") {
                if (!setupTowerPlaced(state, seat)) return { id: `setup-tower-${seat}`, seat, kind: "placeBuilding", structure: "tower", neutral: true };
            } else if (state.players[seat].buildingsLeft.university > 0) {
                return { id: `setup-university-${seat}`, seat, kind: "placeBuilding", structure: "university" };
            }
        }
    }
    // 登记的派系（M7-1）：摆放单 late 里的建筑，按行动顺序一件一件放。放到第几件了，从规划板上少了几座算出来
    for (const seat of state.turnOrder) {
        const faction = factionOf(state, seat);
        const late = setupLatePieces(faction);
        if (late.length === 0) continue;
        const done = piecesPlacedBy(state, seat) - setupMainPieces(faction).length - (faction.setup === "university" ? 1 : 0);
        const lateDouble = factionModule(faction.id)?.setup?.lateDouble === true;
        if (done < late.length) {
            return {
                id: `setup-late-${seat}-${done}`, seat, kind: "placeBuilding", structure: late[done],
                ...(lateDouble ? { double: true } : {}),
            };
        }
    }
    return null;
}

/** 开局摆放的下一步：还有奥马尔的塔、僧侣的大学要放就放，都放完了就结束开局设置 */
export function continueSetup(state: GameState): GameState {
    const decision = nextSetupBuilding(state);
    return decision === null ? finishSetup(state) : { ...state, pending: [decision] };
}

/**
 * 建筑都放完了：开局设置结束，进入第 1 轮的收入阶段。
 * 开局时要自己选的东西排进待决策队列。最前面是未来人的时间旅行板块，然后按行动顺序：
 *  - 荒地：1 本任选颜色的书
 *  - 蜥蜴（DIY 版还有僧侣）：任选学科前进 1 级
 *  - 发明家、僧侣（建了大学）：选一块能力板块
 *  - 河流守卫（过去与未来扩展）：免费建一座桥
 *  - 沙漠：1 把免费铲子，不能顺带建工坊
 */
function finishSetup(state: GameState): GameState {
    const pending: Decision[] = [];
    // 船扩：初始建筑放完，先按行动顺序轮流放码头标记（每人 1 个，自己挑压在哪座临河建筑下面）。
    // 一座临河建筑都没有的先不放，等以后建出第一座临河建筑时自动补（move.ts 的 syncDocks）。
    // 兼容老对局（contractVersion < 57）：那时还没有码头标记，重放老存档时不排这些决策
    if ((state.contractVersion ?? CONTRACT_VERSION) >= 57) pending.push(...setupDockDecisions(state));
    // 未来人（过去与未来扩展）：别的开局能力之前，先拿 1 个时间旅行板块并放下
    for (const seat of state.turnOrder) {
        if (factionOf(state, seat).futurist === true) pending.push(chronoDecision(`setup-chrono-${seat}`, seat));
    }
    for (const seat of state.turnOrder) {
        const p = state.players[seat];
        const display = PLANNING_DISPLAYS[p.planning];
        const faction = factionOf(state, seat);
        const startChronos = (display.start.chronos ?? 0) + (faction.start.chronos ?? 0);
        for (let i = 0; i < startChronos; i++) {
            pending.push(chronoDecision(`setup-start-chrono-${seat}-${i}`, seat));
        }
        const books = (display.start.books?.gray ?? 0) + (faction.start.books?.gray ?? 0);
        if (books > 0) pending.push({ id: `setup-book-${seat}`, seat, kind: "bookColor", count: books });
        for (let i = 0; i < faction.scienceChoices; i++) {
            pending.push({ id: `setup-level-${seat}-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
        if (faction.setup === "competency" || faction.setup === "university") {
            pending.push({ id: `setup-competency-${seat}`, seat, kind: "competency", options: competencyOptions(state, seat) });
        }
        // 河流守卫（过去与未来扩展）：免费建一座桥。排在沙漠的铲子前面，铲子就能用到桥对面
        if (faction.setupBridge === true) pending.push({ id: `setup-bridge-${seat}`, seat, kind: "bridge" });
        if (display.startSpades > 0) {
            pending.push({ id: `setup-spade-${seat}`, seat, kind: "spades", spades: display.startSpades, canBuild: false });
        }
    }
    return setupDoneHooks({ ...state, round: 1, phase: "income", pending });
}