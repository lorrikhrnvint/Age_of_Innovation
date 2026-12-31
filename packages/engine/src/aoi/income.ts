import { BUILDINGS_TOTAL, DISCIPLINES, SCIENCE_INCOME, SCIENCE_INCOME_LEVEL } from "./constants.js";
import { chronoDecision } from "./chrono.js";
import { bonusTileDef } from "./content/bonusTiles.js";
import { competencyDef } from "./content/competencies.js";
import { factionDef } from "./content/factions.js";
import { innovationDef } from "./content/innovations.js";
import { palaceTileDef, palaceTileIncome } from "./content/palaceTiles.js";
import { palaceModule, palaceAfterIncomeHooks } from "./palaceExtension.js";
import { palaceTilesOf } from "./palace.js";
import { PLANNING_DISPLAYS } from "./content/planning.js";
import { bonusTilesOf } from "./extension.js";
import { discardFuturistIncome, futuristIncome } from "./futurist.js";
import { addBundles, gainResources, scaleBundle } from "./resources.js";
import { structuresOn } from "./stack.js";
import { shipDecisions, shipSkillIncome } from "./shipSkills.js";
import { CONTRACT_VERSION, type Bridge, type BuildingType, type GameState, type PlayerState, type ResourceBundle, type Seat, type SetupOptions, type StructureType } from "./types.js";

const BUILDING_TYPES: readonly BuildingType[] = ["workshop", "guild", "school", "university", "palace"];

/**
 * 一位玩家这一轮的收入：
 *  1. 规划板上一直都有的收入
 *  2. 规划板上建筑建出去后露出来的格子
 *  3. 宫殿板块（宫殿建好后）
 *  4. 手上的回合奖励板块
 *  5. 学科 9 级及以上的额外收入
 *  6. 能力板块
 *  7. 创新板块
 *  8. 派系（奥马尔 2 能量 2 金币；通灵者 pyc 3 金币；河流守卫每座桥 1 工具，要传 bridges；河流守卫 pyc 看桥两头的建筑，要再传 hexes；登记进来的派系也认）。
 *     强化包、DIY@洛瑞 都没改收入，以前用的是不带开关的 factionDef；DIY@pyc 改了（通灵者），所以现在带上这局的开关取，
 *     没开 DIY@pyc 的局取出来的和以前一样
 * 创新板块的收入基础版和 DIY 版不一样（宫殿 4 / 6 能量等），按 options.diyBalance 用 innovationDef 挑。
 * 宫殿板块、回合奖励板块的收入 DIY 版也有不一样的，按 options.diyTiles 用 palaceTileIncome、bonusTileDef 挑。
 * 能力板块"任选学科前进 1 级"不是资源，不算在这里，见 collectIncome。
 * hexes（地图上的格子）：河流守卫 pyc 看自己的桥两头是什么建筑（bridgeEndIncome）。不传就当没有建筑，别的派系用不到
 */
export function incomeOf(
    p: PlayerState, options: Pick<SetupOptions, "enhanced" | "diyBalance" | "diyTiles" | "diyFactions"> = {}, bridges: readonly Bridge[] = [],
    hexes: GameState["hexes"] = {}, includeBonusTiles = true,
): ResourceBundle {
    const display = PLANNING_DISPLAYS[p.planning];
    let total = display.baseIncome;
    for (const type of BUILDING_TYPES) {
        const built = BUILDINGS_TOTAL[type] - p.buildingsLeft[type];
        for (let i = 0; i < built; i++) total = addBundles(total, display.income[type][i]);
    }
    // 轮抽开局时宫殿板块一开始就在手上，但宫殿建好了才有收入。
    // 女帝有两块宫殿板块（压在角色板上的那块一样算）
    for (const tile of palaceTilesOf(p)) {
        total = addBundles(total, palaceTileIncome(tile, options));
        const extra = palaceModule(tile)?.extraIncome?.(p, options, bridges, hexes);
        if (extra !== undefined) total = addBundles(total, extra);
    }
    if (includeBonusTiles) {
        for (const tile of bonusTilesOf(p)) total = addBundles(total, bonusTileDef(tile, options).income);
    }
    for (const d of DISCIPLINES) {
        if (p.science[d] >= SCIENCE_INCOME_LEVEL) total = addBundles(total, SCIENCE_INCOME[d]);
    }
    for (const c of p.competencies) total = addBundles(total, competencyDef(c)?.income ?? {});
    for (const i of p.innovations) total = addBundles(total, innovationDef(i, options).income ?? {});
    const faction = factionDef(p.faction, options);
    total = addBundles(total, faction.income ?? {});
    // 河流守卫（过去与未来扩展）：版图上自己的每座桥 1 工具（白桥也算）。bridges 传整局的桥（state.bridges）
    const perBridge = faction.incomePerBridge;
    const own = bridges.filter((b) => b.owner === p.seat).length;
    if (perBridge !== undefined && own > 0) total = addBundles(total, scaleBundle(perBridge, own));
    // 河流守卫 pyc：桥两头的建筑，每种一次（没有这一项的派系不算）
    const ends = faction.bridgeEndIncome;
    if (ends !== undefined) {
        for (const type of bridgeEndTypes(hexes, bridges, p.seat)) total = addBundles(total, ends[type]?.gain ?? {});
    }
    return total;
}

const STRUCTURE_ORDER: readonly StructureType[] = [
    "workshop", "guild", "school", "university", "palace", "shipyard", "tower", "monument",
];

/** seat 自己的每座桥（白桥也算）两头格子上有哪几种建筑（不管是谁的，每种只算一次），按固定的顺序 */
export function bridgeEndTypes(hexes: GameState["hexes"], bridges: readonly Bridge[], seat: Seat): StructureType[] {
    const found = new Set<StructureType>();
    for (const b of bridges) {
        if (b.owner !== seat) continue;
        for (const end of [b.a, b.b]) {
            // 拆过的格子（改造家）两座都算
            const h = hexes[end];
            if (h === undefined) continue;
            for (const s of structuresOn(h)) found.add(s.type);
        }
    }
    return STRUCTURE_ORDER.filter((t) => found.has(t));
}

/** 宫殿板块收入时一门学科前进几级（宫殿板块 11 的 DIY 版，宫殿建好以后才有）；没有是 0。女帝两块宫殿板块的加起来 */
export function palaceIncomeLevels(p: PlayerState, options: Pick<SetupOptions, "diyTiles"> = {}): number {
    let total = 0;
    for (const tile of palaceTilesOf(p)) total += palaceTileDef(tile, options).incomeLevels ?? 0;
    return total;
}

/** 收入阶段：按本轮行动顺序结算收入。要选颜色的书、能力板块的"任选学科前进 1 级"也按行动顺序排进待决策队列 */
export function collectIncome(state: GameState): GameState {
    const pending = [...state.pending];
    const players = [...state.players];
    // 兼容老对局（contractVersion < 50）：以前按座位号顺序结算，50 起按本轮行动顺序（turnOrder）结算
    const byTurnOrder = (state.contractVersion ?? CONTRACT_VERSION) >= 50;
    const order = byTurnOrder && state.turnOrder !== undefined
        ? state.turnOrder
        : state.players.map((p) => p.seat);
    for (const seat of order) {
        const p = players[seat];
        // 未来人（过去与未来扩展）第 2、4、6 轮多拿旁边那块收入板块，拿完弃掉
        const total = addBundles(incomeOf(p, state.options, state.bridges, state.hexes), futuristIncome(p, state.round));
        const gained = gainResources(p, total);
        const player = discardFuturistIncome(gained.player, state.round);
        const bookChoices = gained.bookChoices;
        if (bookChoices > 0) {
            pending.push({ id: `income-${state.round}-${p.seat}`, seat: p.seat, kind: "bookColor", count: bookChoices });
        }
        for (let i = 0; i < gained.chronos; i++) {
            pending.push(chronoDecision(`income-${state.round}-${p.seat}-chrono-${i}`, p.seat));
        }
        for (const c of p.competencies) {
            for (let i = 0; i < (competencyDef(c)?.incomeLevels ?? 0); i++) {
                pending.push({ id: `income-${state.round}-${p.seat}-${c}-${i}`, seat: p.seat, kind: "scienceLevels", levels: 1 });
            }
        }
        // 回合奖励板块"工坊"（过去与未来扩展）：收入任选学科前进 1 级（博物学家两块板都算）
        const bonusLevels = bonusTilesOf(p).reduce((sum, tile) => sum + (bonusTileDef(tile, state.options).incomeLevels ?? 0), 0);
        for (let i = 0; i < bonusLevels; i++) {
            pending.push({ id: `income-${state.round}-${p.seat}-bonus-${i}`, seat: p.seat, kind: "scienceLevels", levels: 1 });
        }
        // 河流守卫 pyc：桥两头有学校，任选学科前进 1 级（没有这一项的派系不排）
        const ends = factionDef(p.faction, state.options).bridgeEndIncome;
        if (ends !== undefined) {
            const levels = bridgeEndTypes(state.hexes, state.bridges, p.seat).reduce((n, t) => n + (ends[t]?.levels ?? 0), 0);
            for (let i = 0; i < levels; i++) {
                pending.push({ id: `income-${state.round}-${p.seat}-bridge-${i}`, seat: p.seat, kind: "scienceLevels", levels: 1 });
            }
        }
        // 宫殿板块 11 的 DIY 版（宫殿建好以后）：收入时一门学科前进 2 级（同一门，可以放弃）
        const palaceLevels = palaceIncomeLevels(p, state.options);
        if (palaceLevels > 0) {
            pending.push({ id: `income-${state.round}-${p.seat}-palace`, seat: p.seat, kind: "scienceLevels", levels: palaceLevels });
        }
        // 船扩的回合奖励板块（跳过信仰+船、船只+移动）：收入 1 艘帆船，照通常规则下水（博物学家两块板都算）
        const bonusShips = bonusTilesOf(p).reduce((sum, tile) => sum + (bonusTileDef(tile, state.options).incomeShips ?? 0), 0);
        if (bonusShips > 0) {
            pending.push(...shipDecisions({ ...state, players, pending }, p.seat, bonusShips, `income-${state.round}-${p.seat}-bonusShip`));
        }
        // 船厂技能板块（船扩）：05 每轮收入拿 2 艘帆船（下水），09 拿 1 本任选颜色的书
        const skill = shipSkillIncome(p);
        if (skill.books > 0) {
            pending.push({ id: `income-${state.round}-${p.seat}-shipSkill`, seat: p.seat, kind: "bookColor", count: skill.books });
        }
        if (skill.ships > 0) {
            pending.push(...shipDecisions({ ...state, players, pending }, p.seat, skill.ships, `income-${state.round}-${p.seat}-ship`));
        }
        players[seat] = player;
    }
    const after: GameState = { ...state, players, pending };
    return palaceAfterIncomeHooks(state, after).state;
}