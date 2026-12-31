// 决策：玩家回应待决策队列里的第一个决定。按决策的种类分给各自的函数处理。
// 这里还放着两种决策：选书的颜色、免费铲子（沙漠开局、能量行动、书本行动、特殊行动都会给）。
import { applyBridge, validateBridge } from "./bridge.js";
import { applyShipPayWorkshop, buildSpadeDiscount, canBuildHere, paidSpadesBreakdown, payWithSpadeGain, spadeCost, spadeGain } from "./build.js";
import { applyChrono, occupiedError, validateChrono } from "./chrono.js";
import { applyCityTileCopy, applyTravelMark, validateCityTileCopy, validateTravelMark } from "./rebuild.js";
import {
    applyBonusSwap, applyOrder, applyScienceThree, applyTrackStep,
    validateBonusSwap, validateOrder, validateScienceThree, validateTrackStep,
} from "./rebuildExtra.js";
import { applyCityTile, validateCityTile } from "./city.js";
import { applyCompetency, validateCompetency } from "./competency.js";
import { BUILD_WORKSHOP_COST, DISCIPLINES } from "./constants.js";
import { applyDock, validateDock } from "./docks.js";
import { applyShipPayBox, applyShipPlace, applyTradeBox, shipNextTo, shipReachSet, shipsNextTo, validateShipPayBox, validateShipPlace, validateTradeBox } from "./ships.js";
import { applyBookPay, applyScienceDrop, validateBookPay, validateScienceDrop } from "./shipSkills.js";
import { applyClearShipMoveX, validateClearShipMoveX } from "./shipyard.js";
import {
    applyLibellasTile, applySwapTower, applyUpgradeWorkshop, validateLibellasTile, validateSwapTower, validateUpgradeWorkshop,
} from "./faction.js";
import { applyFactionChoice, factionModule, validateFactionChoice } from "./extension.js";
import { applyPalaceChoice, palaceModified, validatePalaceChoice } from "./palaceExtension.js";
import { applyLeech, validateLeech } from "./leech.js";
import { payFlight, validateFlight } from "./flight.js";
import { payTunnel, tunnelTools, validateTunnel } from "./tunnel.js";
import { applyNeutralBuilding, validateNeutralBuilding } from "./neutral.js";
import { applyScienceSwap, applySwapBuilding, validateScienceSwap, validateSwapBuilding } from "./innovation.js";
import { applyPlaceBuilding, validatePlaceBuilding } from "./palace.js";
import { isInReach } from "./reach.js";
import { addBundles, gainResources, negateBundle, payResources, scaleBundle } from "./resources.js";
import { applyScienceKey, applyScienceLevels, validateScienceKey, validateScienceLevels } from "./science.js";
import {
    applyCustomBonusTiles, applyCustomSetup, applyDraftPick, applyFuturistSetup, applyInitialWorkshop, applySetupTower, applyPickSet, applyShipSkillPick, continueSetup, nextSetupPiece,
    resumeSetupPlacement,
    validateCustomBonusTiles, validateCustomSetup, validateDraftPick, validateFuturistSetup, validateInitialWorkshop, validatePickSet, validateShipSkillPick,
} from "./setup.js";
import { terrainDistance, terraformToward } from "./terrain.js";
import type { Applied } from "./turn.js";
import { applyPalaceTile, validatePalaceTile } from "./upgrade.js";
import type {
    BuildingType, Decision, DecisionChoice, Discipline, GameEvent, GameState, HexId, PlayerState, ResourceBundle, RuleError, Seat, Structure, StructureType,
} from "./types.js";

/** 开局放置的回应这次放哪种（M7-4）：新写法 structure；老存档的 tower: true 等于 structure: "tower" */
function setupStructure(choice: Extract<DecisionChoice, { kind: "initialWorkshop" }>): StructureType | undefined {
    return choice.structure ?? (choice.tower === true ? "tower" : undefined);
}

// ---------- 同一个人的几个决策并列：自己挑先做哪个 ----------

/**
 * 队列最前面、属于同一个人、连在一起的那几个决策。规则上它们没有先后，由这个人自己定先做哪个。
 * 开局阶段（选组合、轮抽、放初始工坊……）还是按顺序一个个来，只有第一个
 */
export function decisionRun(state: GameState): Decision[] {
    const first = state.pending[0];
    if (first === undefined) return [];
    if (state.phase === "setup") return [first];
    const end = state.pending.findIndex((d) => d.seat !== first.seat);
    return end === -1 ? state.pending : state.pending.slice(0, end);
}

/**
 * 这一次免费铲子做到一半了：第一格已经改成家园地形、还有多的铲子没用（带 firstHex），
 * 或者铲子都用完了、只剩建不建工坊（spades 为 0：第一格建不建，蜥蜴的免费工坊）。刚拿到、还没动过的不算
 */
export function spadesInProgress(d: Decision): boolean {
    return d.kind === "spades" && (d.firstHex !== undefined || d.spades === 0);
}

/**
 * 这个决策属于一件已经开始、还没做完的事：
 *  - 用到一半的免费铲子（spadesInProgress）
 *  - 宫殿板块 15 已经开始的那一份里剩下的（pack.started）
 *  - 同一批里已经做了一个，剩下的那几个（begun：几次"学科前进 1 级"做了一次……）
 */
export function decisionBusy(d: Decision): boolean {
    return d.kind === "scienceKey" || d.begun === true || d.pack?.started === true || spadesInProgress(d);
}

/**
 * 现在能回应的决策。都还没开始：decisionRun 里的哪个都行，自己挑先做哪件。
 * 有学科钥匙决定（scienceKey）时优先处理，避免同一门学科还在等是否用钥匙就被别的决定继续推；
 * 有一件事开始了、还没做完（decisionBusy）：只能接着做它，做完或放弃之前别的都不能动。
 * 宫殿板块 15 的三份奖励不能混着做，也是这一条管的
 */
export function decisionGroup(state: GameState): Decision[] {
    const run = decisionRun(state);
    const keys = run.filter((d) => d.kind === "scienceKey");
    if (keys.length > 0) return keys;
    const busy = run.filter(decisionBusy);
    return busy.length > 0 ? busy : run;
}

/**
 * 把编号是 id 的决策挪到队列最前面（别的顺序不变）。它现在不能回应（不在 decisionGroup 里）返回 null。
 * 各种决策自己的检查、执行都只看队列第一个，所以先挪到最前面再交给它们
 */
export function focusDecision(state: GameState, id: string): GameState | null {
    const d = decisionGroup(state).find((x) => x.id === id);
    if (d === undefined) return null;
    if (state.pending[0] === d) return state;
    return { ...state, pending: [d, ...state.pending.filter((x) => x !== d)] };
}

/**
 * 做完（或放弃）了一个带 pack 的决策以后：同一份奖励里还有剩下的（第 2 座桥、没用完的铲子），标成"已经开始"，
 * 做完之前别的决策不能动
 */
export function startPack(state: GameState, pack: Decision["pack"]): GameState {
    if (pack === undefined) return state;
    const same = (d: Decision) => d.pack !== undefined && d.pack.set === pack.set && d.pack.part === pack.part && d.pack.started !== true;
    if (!state.pending.some(same)) return state;
    return { ...state, pending: state.pending.map((d) => (same(d) ? { ...d, pack: { ...d.pack!, started: true } } : d)) };
}

/** 同一批的决策：同一个人、同一种、编号只差最后的序号（…-level-0 和 …-level-1，…-bridges-1 和 …-bridges-2） */
function sameBatch(a: Decision, b: Decision): boolean {
    const batch = (id: string) => /^(.*)-\d+$/.exec(id)?.[1];
    const key = batch(a.id);
    return key !== undefined && a.id !== b.id && a.seat === b.seat && a.kind === b.kind && batch(b.id) === key;
}

/**
 * 做完（或放弃）了一个决策以后：和它同一批的还有剩下的（几次学科前进里的下一次），标成"已经开始"（begun），
 * 这一批做完之前别的决策不能动。开局阶段本来就是一个个来，不标
 */
export function startBatch(state: GameState, done: Decision | undefined): GameState {
    if (done === undefined || state.phase === "setup") return state;
    const rest = (d: Decision) => d.begun !== true && sameBatch(done, d);
    if (!state.pending.some(rest)) return state;
    return { ...state, pending: state.pending.map((d) => (rest(d) ? { ...d, begun: true as const } : d)) };
}

/**
 * 回应决策之前的通用检查：游戏没结束、id 对得上（是现在能回应的决策里的一个，防止回应一个已经过去的决策）、种类对得上。
 * 回应的不是队列第一个时，先把它挪到最前面再检查
 */
export function validateDecide(original: GameState, seat: Seat, id: string, choice: DecisionChoice): RuleError | null {
    if (original.phase === "ended") return "game-over";
    const state = focusDecision(original, id);
    if (state === null) return "invalid-choice";
    const d = state.pending[0];
    if (d.kind !== choice.kind) return "bad-move";
    switch (choice.kind) {
        case "customSetup": return validateCustomSetup(state, seat, choice);
        case "customBonusTiles": return validateCustomBonusTiles(state, seat, choice.bonusTiles);
        case "pickSet": return validatePickSet(state, seat, choice.set);
        case "draftPick": return validateDraftPick(state, seat, choice.item);
        case "shipSkill": return validateShipSkillPick(state, seat, choice.tile);
        case "initialWorkshop": return validateInitialWorkshop(state, seat, choice.hex, setupStructure(choice));
        case "bookColor": return validateBookColor(state, seat, choice.books);
        case "bookPay": return validateBookPay(state, seat, choice.books);
        case "scienceDrop": return validateScienceDrop(state, seat, choice.discipline);
        case "scienceSwap":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateScienceSwap(state, seat, choice.a, choice.b);
        case "swapBuilding":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateSwapBuilding(state, seat, choice.a, choice.b);
        case "leech": return validateLeech(state, seat);
        case "tradeBox": return validateTradeBox(state, seat, choice.accept);
        case "shipPayBox": return validateShipPayBox(state, seat, choice.accept);
        case "palaceTile": return validatePalaceTile(state, seat, choice.tile);
        case "scienceLevels":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateScienceLevels(state, seat, choice.discipline);
        case "scienceKey": return validateScienceKey(state, seat);
        case "competency": return validateCompetency(state, seat, choice.tile);
        case "spades":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateSpades(state, seat, choice.hex, choice.build, choice.flight, choice.tunnel, spadesHow(choice));
        case "bridge":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateBridge(state, seat, choice.a, choice.b);
        case "cityTile": return validateCityTile(state, seat, choice.tile);
        case "neutralBuilding":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateNeutralBuilding(state, seat, choice.hex, choice.flight, choice.tunnel);
        case "placeBuilding":
            if ("skip" in choice) {
                if (state.phase === "setup") return "invalid-choice"; // 开局放的建筑不能放弃
                return d.seat === seat ? null : "not-your-decision";
            }
            return validatePlaceBuilding(state, seat, choice.hex);
        case "swapTower":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateSwapTower(state, seat, choice.tower, choice.guild);
        case "split": return validateSplit(state, seat, choice.first);
        case "chrono": return validateChrono(state, seat, "skip" in choice ? null : choice.hex);
        case "travelMark": return validateTravelMark(state, seat, "skip" in choice ? null : choice.hex);
        case "cityTileCopy": return validateCityTileCopy(state, seat, choice.tile);
        case "bonusSwap": return validateBonusSwap(state, seat, choice.tile);
        case "order": return validateOrder(state, seat, choice.first);
        case "trackStep": return validateTrackStep(state, seat);
        case "scienceThree": return validateScienceThree(state, seat, choice.disciplines);
        case "upgradeWorkshop":
            if ("skip" in choice) return d.seat === seat ? null : "not-your-decision";
            return validateUpgradeWorkshop(state, seat, choice.hex);
        case "libellasTile": return validateLibellasTile(state, seat, choice.tile);
        case "futuristSetup": return validateFuturistSetup(state, seat, choice.income, choice.profit30, choice.profit40);
        case "faction": return validateFactionChoice(state, seat, choice.value);
        case "dock": return validateDock(state, seat, choice.hex);
        case "shipPlace": return validateShipPlace(state, seat, choice.hex);
        case "clearShipMoveX": return validateClearShipMoveX(state, seat, choice.source);
        case "palace": return validatePalaceChoice(state, seat, choice.value);
        default: {
            const unhandled: never = choice;
            return unhandled;
        }
    }
}

/** 执行决策：回应的是队列第一个（applyMove 会先用 focusDecision 把选中的挪到最前面）。调用前先用 validateDecide 检查 */
export function applyDecide(state: GameState, seat: Seat, choice: DecisionChoice): Applied {
    switch (choice.kind) {
        case "customSetup": return { state: applyCustomSetup(state, choice), events: [{ type: "customSetupApplied", seat }] };
        case "customBonusTiles": return {
            state: applyCustomBonusTiles(state, choice.bonusTiles),
            events: [{ type: "customBonusTilesApplied", seat, bonusTiles: [...choice.bonusTiles] }],
        };
        case "pickSet": return { state: applyPickSet(state, seat, choice.set), events: [] };
        case "draftPick": return { state: applyDraftPick(state, seat, choice.item), events: [] };
        case "shipSkill": {
            // 船扩：选船厂技能板块（开局阶段，不算拿板块的事件，日志里由前端写"选了 XX"）
            return { state: applyShipSkillPick(state, seat, choice.tile), events: [] };
        }
        case "initialWorkshop": {
            const structure = setupStructure(choice);
            if (structure === "tower") {
                return { state: applySetupTower(state, seat, choice.hex), events: [{ type: "built", seat, hex: choice.hex, structure: "tower" }] };
            }
            const type = (structure as BuildingType | undefined) ?? nextSetupPiece(state, seat);
            return {
                state: applyInitialWorkshop(state, seat, choice.hex, type),
                events: [{ type: "built", seat, hex: choice.hex, structure: type }],
            };
        }
        case "bookColor": return applyBookColor(state, seat, choice.books);
        case "bookPay": return applyBookPay(state, seat, choice.books);
        case "scienceDrop": return applyScienceDrop(state, seat, choice.discipline);
        case "scienceSwap": return "skip" in choice ? applySkip(state) : applyScienceSwap(state, seat, choice.a, choice.b);
        case "swapBuilding": return "skip" in choice ? applySkip(state) : applySwapBuilding(state, seat, choice.a, choice.b);
        case "leech": return applyLeech(state, seat, choice.accept);
        case "tradeBox": return applyTradeBox(state, seat, choice.accept);
        case "shipPayBox": return applyShipPayBox(state, seat, choice.accept);
        case "palaceTile": return applyPalaceTile(state, seat, choice.tile);
        case "scienceLevels": return "skip" in choice ? applySkip(state) : applyScienceLevels(state, seat, choice.discipline);
        case "scienceKey": return applyScienceKey(state, seat, choice.useKey);
        case "competency": return applyCompetency(state, seat, choice.tile);
        case "spades": return "skip" in choice ? applySkipSpades(state) : applySpades(state, seat, choice.hex, choice.build, choice.flight, choice.tunnel, spadesHow(choice))
        case "bridge": return "skip" in choice ? applySkip(state) : applyBridge(state, seat, choice.a, choice.b);
        case "cityTile": return applyCityTile(state, seat, choice.tile);
        case "neutralBuilding": return "skip" in choice ? applySkip(state) : applyNeutralBuilding(state, seat, choice.hex, choice.flight, choice.tunnel);
        case "placeBuilding": {
            if ("skip" in choice) return applySkip(state);
            const placed = applyPlaceBuilding(state, seat, choice.hex);
            // 开局放奥马尔的塔、僧侣的大学：放完一座，接着放下一座，或者结束开局设置
            if (state.phase === "setup") return { ...placed, state: continueSetup(placed.state) };
            return placed;
        }
        case "swapTower": return "skip" in choice ? applySkip(state) : applySwapTower(state, seat, choice.tower, choice.guild);
        case "split": return applySplit(state, seat, choice.first);
        case "chrono": return applyChrono(state, seat, "skip" in choice ? null : choice.hex);
        case "travelMark": return applyTravelMark(state, seat, "skip" in choice ? null : choice.hex);
        case "cityTileCopy": return applyCityTileCopy(state, seat, choice.tile);
        case "bonusSwap": return applyBonusSwap(state, seat, choice.tile);
        case "order": return applyOrder(state, seat, choice.first);
        case "trackStep": return applyTrackStep(state, seat);
        case "scienceThree": return applyScienceThree(state, seat, choice.disciplines);
        case "upgradeWorkshop": return "skip" in choice ? applySkip(state) : applyUpgradeWorkshop(state, seat, choice.hex);
        case "libellasTile": return applyLibellasTile(state, seat, choice.tile);
        case "futuristSetup":
            return {
                state: applyFuturistSetup(state, seat, choice.income, choice.profit30, choice.profit40),
                events: [{ type: "futuristSetup", seat, income: choice.income, profit30: choice.profit30, profit40: choice.profit40 }],
            };
        case "faction": {
            const applied = applyFactionChoice(state, seat, choice.value);
            // 开局摆放开始前排的派系决策（女帝挑第二块宫殿板块）：答完接着放初始建筑
            if (applied.state.phase === "setup" && applied.state.pending.length === 0) {
                return { ...applied, state: resumeSetupPlacement(applied.state) };
            }
            return applied;
        }
        case "dock": return applyDock(state, seat, choice.hex);
        case "shipPlace": return applyShipPlace(state, seat, choice.hex);
        case "clearShipMoveX": return applyClearShipMoveX(state, seat, choice.source);
        case "palace": return applyPalaceChoice(state, seat, choice.value);
        default: {
            const unhandled: never = choice;
            throw new Error(`不认识的决策：${JSON.stringify(unhandled)}`);
        }
    }
}

// ---------- 选书的颜色 ----------

export function validateBookColor(
    state: GameState, seat: Seat, books: Partial<Record<Discipline, number>>,
): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "bookColor") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    let total = 0;
    for (const [color, n] of Object.entries(books)) {
        if (!(DISCIPLINES as readonly string[]).includes(color)) return "invalid-choice";
        if (!Number.isInteger(n) || n! < 0) return "invalid-choice";
        total += n!;
    }
    if (total !== d.count) return "invalid-choice";
    return null;
}
/** 按选的颜色把书加给玩家。调用前先用 validateBookColor 检查 */
export function applyBookColor(state: GameState, seat: Seat, books: Partial<Record<Discipline, number>>): Applied {
    const players = state.players.map((p) => {
        if (p.seat !== seat) return p;
        const next = { ...p.books };
        for (const d of DISCIPLINES) next[d] += books[d] ?? 0;
        return { ...p, books: next };
    });
    return {
        state: { ...state, players, pending: state.pending.slice(1) },
        events: [{ type: "resources", seat, delta: { books }, reason: "bookColor" }],
    };
}

// ---------- 免费铲子 ----------

/**
 * 免费铲子不够改到家园地形时，建工坊要另外付多少：缺的铲子用工具买（价格看改造等级），再加上工坊的钱。
 * freeWorkshop 为真时工坊不花钱（蜥蜴组成城市以后的那一次）
 */
export function spadesBuildCost(p: PlayerState, free: number, distance: number, freeWorkshop = false): ResourceBundle {
    return addBundles(spadeCost(p, Math.max(0, distance - free)), freeWorkshop ? {} : BUILD_WORKSHOP_COST);
}

/** 免费铲子回应里的 use / toHome / coinSpades / shipPay（不填就是 {}） */
export interface SpadesHow {
    use?: number;
    toHome?: boolean;
    coinSpades?: number;
    shipPay?: boolean;
    /** 双筑人：同一格一次放两座工坊（第二座照付；免费工坊这条路上第一座免费） */
    double?: boolean;
    /** 双筑人：第二座也用船抵费（旁边还得有另一艘自己的帆船） */
    shipPay2?: boolean;
}
function spadesHow(choice: { use?: number; toHome?: boolean; coinSpades?: number; shipPay?: boolean; double?: boolean; shipPay2?: boolean }): SpadesHow {
    return {
        ...(choice.use === undefined ? {} : { use: choice.use }),
        ...(choice.toHome === undefined ? {} : { toHome: choice.toHome }),
        ...(choice.coinSpades === undefined ? {} : { coinSpades: choice.coinSpades }),
        ...(choice.shipPay === undefined ? {} : { shipPay: choice.shipPay }),
        ...(choice.double === undefined ? {} : { double: choice.double }),
        ...(choice.shipPay2 === undefined ? {} : { shipPay2: choice.shipPay2 }),
    };
}

/** 这一格改几步：建工坊、付工具改到家园地形都是改到家园地形；填了 use 就改 use 步；都没有就把能用的免费铲子用完 */
function spadesSteps(free: number, distance: number, build: boolean, how: SpadesHow): number {
    if (build || how.toHome === true) return distance;
    return how.use ?? Math.min(free, distance);
}

/**
 * 免费铲子用在哪一格。一格有三种用法：
 *  - 只改造：use 把（不填就是能用的都用上），朝家园地形改几步，不付工具
 *  - toHome：不建工坊，缺的铲子付工具，直接改成家园地形（只有行动阶段的免费铲子能这样）
 *  - build：改成家园地形后顺带建一个工坊，缺的铲子付工具
 * 顺序（不管铲子从哪来）：
 *  - 第一格：朝家园地形改。行动阶段的铲子（canBuild）缺的可以买（toHome、build），开局、轮末奖励的不能买。
 *    没有多的铲子时，建不建就在这一步选；改成家园地形还有多的铲子时，这一步不能建（build），要等多的铲子用完
 *  - 多的铲子（决策带 firstHex）：用在别的格子，只能改造，不能买铲子、不能建；那一格也改成家园地形了还有多的，再下一格
 *  - 行动阶段的铲子都用完或放弃了（带 firstHex、spades 为 0）：只能回应"在 firstHex 建工坊"，或者 skip 不建
 * 一格没改到家园地形（只用了几把，或者铲子不够）时，没用的铲子作废；一次免费铲子只能建一座工坊。
 * flight 为真时飞过去（宫殿板块 9），这次改造并建造已经飞过的不能再飞；
 * tunnel 为真时挖隧道过去（鼹鼠），只有行动阶段拿到的铲子能挖，一次改造并建造只能挖一次
 */
export function validateSpades(
    state: GameState, seat: Seat, hex: HexId, build: boolean, flight = false, tunnel = false, how: SpadesHow = {},
): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "spades") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (build && !d.canBuild) return "invalid-choice";
    const p = state.players[seat];
    // 规划板上没有工坊了就不能建。直接选"就在这一格建"这条路以前不查数量，派系能力一次给 1 铲加免费工坊时
    // 会把 buildingsLeft.workshop 减成负数，到收入阶段按"建了几座"取收入格就越界了
    if (build && p.buildingsLeft.workshop < 1) return "limit-reached";
    // 派系能力说这一格不能建（地质学家：工坊只能建在和自己 X 片相邻种类的地形上）
    if (build && !canBuildHere(state, p, hex, "workshop")) return "bad-move";
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move";
    const occupied = occupiedError(state, seat, hex); // 有建筑，或者有别人的时间旅行板块
    if (occupied !== null) return occupied;
    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const discount = build ? buildSpadeDiscount(state, p, hex, build) : 0;
    const needed = build ? Math.max(0, distance - discount) : distance;
    // 多的铲子都用完了：只剩在第一格建工坊（那一格当初怎么够着的不再查）
    const lastBuild = d.firstHex !== undefined && d.spades === 0;
    if (lastBuild && (!build || hex !== d.firstHex || flight || tunnel)) return "invalid-choice";
    // 已经是家园地形，铲子没地方用。蜥蜴的免费工坊可以直接建在家园地形上：铲子还没用的话，等于放弃铲子
    const directWorkshop = distance === 0 && build && d.freeWorkshop === true;
    // 二选一的另一样（anyHome，蜥蜴 DIY@洛瑞）：不用铲子，把工坊放到任意一个空的家园地形格上，不用在可达范围内
    const anywhere = directWorkshop && d.anyHome === true && !flight && !tunnel;
    if (distance === 0 && !lastBuild && !directWorkshop) return "invalid-choice";
    // 蜥蜴的铲子已经用在别的格子上了，剩下的免费工坊只能建在家园地形上（除非减铲后需求为 0）。
    // 拆城扩 14（书行动）：0 把免费铲、工坊免费时，缺的铲子按改造等级付工具补，所以这里放行
    const freeWorkshopTopUp = d.topUp === true;
    if (d.spades === 0 && d.freeWorkshop === true && !freeWorkshopTopUp && distance > 0) return "invalid-choice";
    if (d.spades === 0 && needed > 0 && !freeWorkshopTopUp) return "invalid-choice";
    if (flight && tunnel) return "bad-move";
    if (!lastBuild) {
        // 第一格改成家园地形还有多的铲子：先把多的用完（或放弃），再决定建不建（边D减铲建工坊可直接建，余铲继续用）
        if (d.firstHex === undefined && build && distance < d.spades && !directWorkshop && discount === 0) return "invalid-choice";
        // 多的铲子用在别的格子：只能改造，不能建，不能另外买铲子
        if (d.firstHex !== undefined && (build || how.toHome === true)) return "invalid-choice";
    }
    if (how.use !== undefined) {
        if (build || how.toHome === true) return "bad-move";
        if (!Number.isInteger(how.use) || how.use < 1 || how.use > Math.min(d.spades, distance)) return "invalid-choice";
    }
    if (how.toHome === true) {
        if (build) return "bad-move";
        // 开局、轮末学科奖励的铲子不能另外买铲子
        if (!d.canBuild) return "invalid-choice";
    }
    if (tunnel) {
        if (state.phase !== "actions") return "invalid-choice"; // 开局、科学奖励的铲子不能挖隧道
        if (d.tunneled === true) return "invalid-choice";        // 剩下的铲子不能再挖
        const tunnelError = validateTunnel(state, seat, hex);
        if (tunnelError !== null) return tunnelError;
    } else if (flight) {
        if (d.flown === true) return "invalid-choice";
        const flightError = validateFlight(state, seat, hex);
        if (flightError !== null) return flightError;
    } else if (!lastBuild && !anywhere && !isInReach(state, seat, hex, d.reach ?? 0) && !shipReachSet(state, seat).has(hex)) { // reach：蜥蜴 pyc 那一次范围 +N，平常是 0；帆船直接相邻的陆地格也算可达
        return "not-in-reach";
    }
    const tools = tunnel ? { tools: tunnelTools(state, seat) } : {};
    const coinSpades = how.coinSpades ?? 0;
    const shipPay = how.shipPay === true;
    if (shipPay) {
        if (!build || d.freeWorkshop === true) return "bad-move";
        if (shipNextTo(state, seat, hex) === null) return "bad-move";
    }
    // 双筑人：同一格一次放两座（第二座照付；用船抵第二座时旁边得还有另一艘自己的帆船）
    const doubleBuild = how.double === true;
    if (doubleBuild) {
        if (!build || factionModule(state.players[seat].faction)?.stackedBuild !== true) return "bad-move";
        if (p.buildingsLeft.workshop < 2) return "limit-reached";
    }
    const shipPay2 = how.shipPay2 === true;
    if (shipPay2) {
        if (!doubleBuild) return "bad-move";
        // 第一座不是免费工坊时，要先退第一艘船抵第一座，才能再退第二艘船抵第二座（和 build.ts 口径一致）
        if (d.freeWorkshop !== true && !shipPay) return "bad-move";
        if (shipsNextTo(state, seat, hex).length < (shipPay ? 2 : 1)) return "bad-move";
    }
    if (build) {
        if (p.buildingsLeft.workshop === 0) return "limit-reached";
        const paidCount = Math.max(0, needed - d.spades);
        const breakdown = paidSpadesBreakdown(state, p, paidCount, coinSpades);
        if (breakdown === null) return "bad-move";
        // 买铲子、挖隧道的工具先付，用铲子马上拿到的派系奖励（哥布林的金币）和宫殿买铲奖励可以拿来付工坊的钱
        const first = addBundles(breakdown.cost, tools);
        // 双筑人两座：第二座照付建造费（用船抵第二座时那份也免）
        let then = d.freeWorkshop === true || shipPay ? {} : BUILD_WORKSHOP_COST;
        if (doubleBuild) then = addBundles(then, shipPay2 ? {} : BUILD_WORKSHOP_COST);
        const instantGain = addBundles(spadeGain(state, seat, needed), breakdown.extraGain);
        if (payWithSpadeGain(p, first, then, instantGain) === null) return "insufficient-resources";
    } else if (how.toHome === true) {
        const paidCount = Math.max(0, distance - d.spades);
        const breakdown = paidSpadesBreakdown(state, p, paidCount, coinSpades);
        if (breakdown === null) return "bad-move";
        if (payResources(p, addBundles(breakdown.cost, tools)) === null) return "insufficient-resources";
    } else {
        if (coinSpades !== 0) return "bad-move";
        if (payResources(p, tools) === null) return "insufficient-resources";
    }
    return null;
}

/**
  * 在 hex 用免费铲子，build 为真时顺带建工坊，flight 为真时飞过去，tunnel 为真时挖隧道过去。
 * 这一格改成家园地形了，多的铲子才排成新的决策留给下一格（不然作废）；下一格只能改造（飞过了不能再飞，挖过了不能再挖）。
 * 行动阶段的铲子：多的都用完以后，第一格还能建工坊的话，排一个"要不要在第一格建工坊"的决策（spadesBuildQuestion）。
 * 第一格没有多的铲子时不排：建不建在第一格那一步就选了。
 */
export function applySpades(
    state: GameState, seat: Seat, hex: HexId, build: boolean, flight = false, tunnel = false, how: SpadesHow = {},
): Applied {
    const d = state.pending[0];
    if (d.kind !== "spades") throw new Error("队列第一个不是免费铲子");
    const p = state.players[seat];
    const h = state.hexes[hex];
    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const discount = build ? buildSpadeDiscount(state, p, hex, build) : 0;
    const needed = build ? Math.max(0, distance - discount) : distance;
    const steps = build ? needed : spadesSteps(d.spades, distance, false, how);
    const used = Math.min(d.spades, steps); // 用掉几把免费铲子；不够的（建工坊、toHome）付工具/金币
    const terrain = build ? p.homeTerrain : terraformToward(h.terrain, p.homeTerrain, steps);
    const events: GameEvent[] = terrain === h.terrain
        ? []
        : [{ type: "terraformed", seat, hex, from: h.terrain, to: terrain, ...(steps !== terrainDistance(h.terrain, terrain) ? { spades: steps } : {}) }];

    let player = p;
    let structure: Structure | null = null;
    let turn = state.turn;
    // 飞行、挖隧道先付：建工坊时可能先借了用铲子马上拿到的金币（payWithSpadeGain），金币会暂时是负的
    let rest = state.pending.slice(1);
    const extra: GameEvent[] = [];
    if (flight) {
        const flown = payFlight(state, player, d.id);
        player = flown.player;
        extra.push(flown.event);
        rest = [...flown.decisions, ...rest];
    }
    if (tunnel) {
        const dug = payTunnel(state, player, d.id);
        player = dug.player;
        extra.push(dug.event);
        rest = [...dug.decisions, ...rest];
    }
    const coinSpades = how.coinSpades ?? 0;
    const shipPay = build && how.shipPay === true;
    const paidShip = shipPay ? shipNextTo(state, seat, hex) : null;
    // 双筑人：一次放两座，第二座也可能用另一艘船抵
    const doubleBuild = build && how.double === true;
    const nearShips = doubleBuild ? shipsNextTo(state, seat, hex) : [];
    const secondShip = build && how.shipPay2 === true ? nearShips.find((id) => id !== paidShip) ?? null : null;
    if (build) {
        const paidCount = Math.max(0, needed - d.spades);
        const breakdown = paidSpadesBreakdown(state, p, paidCount, coinSpades)!;
        const workshopCost = d.freeWorkshop === true || shipPay ? {} : BUILD_WORKSHOP_COST;
        const secondCost = doubleBuild ? (how.shipPay2 === true ? {} : BUILD_WORKSHOP_COST) : {};
        const cost = addBundles(breakdown.cost, addBundles(workshopCost, secondCost));
        const instantGain = addBundles(spadeGain(state, seat, steps), breakdown.extraGain);
        player = payWithSpadeGain(player, breakdown.cost, addBundles(workshopCost, secondCost), instantGain)!;
        if (Object.keys(breakdown.extraGain).length > 0) player = gainResources(player, breakdown.extraGain).player;
        player = { ...player, buildingsLeft: { ...player.buildingsLeft, workshop: player.buildingsLeft.workshop - (doubleBuild ? 2 : 1) } };
        structure = { owner: seat, type: "workshop", neutral: false, annex: false, city: null };
        turn = { ...turn!, builtHexes: doubleBuild ? [...turn!.builtHexes, hex, hex] : [...turn!.builtHexes, hex] };
        events.push({ type: "built", seat, hex, structure: "workshop" });
        if (doubleBuild) events.push({ type: "built", seat, hex, structure: "workshop" });
        if (paidShip !== null) {
            const paid = applyShipPayWorkshop(state, seat, hex, paidShip, player, turn, rest, events);
            player = paid.player;
            turn = paid.turn;
            rest = paid.pending;
        }
        if (secondShip !== null) {
            const paid = applyShipPayWorkshop(state, seat, hex, secondShip, player, turn, rest, events, "-2");
            player = paid.player;
            turn = paid.turn;
            rest = paid.pending;
        }
        if (Object.keys(cost).length > 0) events.push({ type: "resources", seat, delta: negateBundle(cost), reason: "build" });
        if (Object.keys(breakdown.extraGain).length > 0) events.push({ type: "resources", seat, delta: breakdown.extraGain, reason: "palaceAction" });
    } else if (how.toHome === true) {
        const paidCount = steps - used;
        const breakdown = paidSpadesBreakdown(state, p, paidCount, coinSpades)!;
        player = payResources(player, breakdown.cost)!;
        if (Object.keys(breakdown.extraGain).length > 0) player = gainResources(player, breakdown.extraGain).player;
        if (steps > used) events.push({ type: "resources", seat, delta: negateBundle(breakdown.cost), reason: "terraform" });
        if (Object.keys(breakdown.extraGain).length > 0) events.push({ type: "resources", seat, delta: breakdown.extraGain, reason: "palaceAction" });
    }
    events.push(...extra);

    // 这一格改成家园地形了，多的铲子才能用到下一格；没改到家园地形，没用的作废。
    // 蜥蜴把免费工坊直接建在家园地形上（distance 为 0）：铲子还没用的话就放弃了
    const left = (!build && steps < distance) || (build && distance === 0) ? 0 : d.spades - used;
    // 第一格：改成家园地形以后还有多的铲子才记。多的铲子都用完以后，问要不要在这一格建工坊。
    // （没有多的铲子时，建不建在这一步就选了：build 是建，只改造、toHome 是不建，不用再问）
    const firstHex = d.firstHex ?? (left > 0 ? hex : undefined);
    // 蜥蜴的那一次：先用铲子（或者放弃铲子），再放免费工坊。用铲子的这一格可以顺带建；
    // 没建的话免费工坊留着（spades 为 0），可以建在可达范围内任意一格家园地形上
    const keepWorkshop = d.freeWorkshop === true && !build;
    // 铲子用了，二选一就选定了：anyHome 不往下带，留着的免费工坊只能建在可达范围内
    const { freeWorkshop: _free, anyHome: _any, ...base } = d;
    const marks = {
        ...(firstHex !== undefined ? { firstHex } : {}), ...(flight ? { flown: true } : {}), ...(tunnel ? { tunneled: true } : {}),
    };
    let next: Decision | null = null;
    if (left > 0 || keepWorkshop) {
        next = { ...base, id: `${d.id}-rest`, spades: left, ...(keepWorkshop ? { freeWorkshop: true } : {}), ...marks };
    } else if (!build && firstHex !== undefined) {
        const empty = firstHex === hex || state.hexes[firstHex].structure === null;
        next = spadesBuildQuestion({ ...base, ...marks }, empty, player);
    }
    const pending: Decision[] = next === null ? rest : [next, ...rest];
    return {
        state: {
            ...state,
            hexes: {
                ...state.hexes,
                [hex]: doubleBuild
                    ? { ...h, terrain, structure, second: { owner: seat, type: "workshop", neutral: false, annex: false, city: h.structure?.city ?? null } }
                    : { ...h, terrain, structure },
            }, // 只改造不建时，自己的时间旅行板块还留着
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            turn,
            pending,
        },
        events,
    };
}

/**
 * 多的铲子都用完（或放弃）以后：要不要在第一格建工坊。只有行动阶段的铲子（canBuild）才问。
 * 第一格（d.firstHex：改成家园地形以后还有多的铲子才记）还空着、规划板上还有工坊时才问；都不满足返回 null。
 * 付不付得起留到回应时再查（按钮上会写原因）
 */
function spadesBuildQuestion(d: Extract<Decision, { kind: "spades" }>, empty: boolean, p: PlayerState): Decision | null {
    if (d.firstHex === undefined || !d.canBuild || !empty || p.buildingsLeft.workshop === 0) return null;
    return { ...d, id: `${d.id}-build`, spades: 0 };
}

/**
 * 放弃免费铲子。蜥蜴那一次还没用铲子时，放弃的只是铲子：免费工坊留着，接着在家园地形上放（spades 为 0 的决策；
 * 带 anyHome 的照样带着：铲子没用，还是可以放到任意一个空的家园地形格上）；
 * 放弃的是多的那几把（第一格已经改成家园地形了）：行动阶段的铲子接着问要不要在第一格建工坊；
 * 别的情况和 applySkip 一样，整个决策移出队列
 */
export function applySkipSpades(state: GameState): Applied {
    const d = state.pending[0];
    if (d.kind === "spades" && d.firstHex !== undefined && d.spades > 0) {
        const question = spadesBuildQuestion(d, state.hexes[d.firstHex].structure === null, state.players[d.seat]);
        if (question !== null) return { state: { ...state, pending: [question, ...state.pending.slice(1)] }, events: [] };
    }
    if (d.kind === "spades" && d.freeWorkshop === true && d.spades > 0 && d.canBuild) {
        return { state: { ...state, pending: [{ ...d, id: `${d.id}-rest`, spades: 0 }, ...state.pending.slice(1)] }, events: [] };
    }
    return applySkip(state);
}

// ---------- 几份奖励各挑一样（奥马尔 pyc pass 时，每座中立建筑 1 分或 1 金币） ----------

export function validateSplit(state: GameState, seat: Seat, first: number): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "split") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!Number.isInteger(first) || first < 0 || first > d.count) return "invalid-choice";
    return null;
}

/** first 份拿第一样，剩下的拿第二样，马上加上（要选颜色的书再排一个决策）。决策移出队列。调用前先用 validateSplit 检查 */
export function applySplit(state: GameState, seat: Seat, first: number): Applied {
    const d = state.pending[0];
    if (d.kind !== "split") throw new Error("队列第一个不是几份奖励各挑一样");
    const total = addBundles(scaleBundle(d.options[0], first), scaleBundle(d.options[1], d.count - first));
    const gained = gainResources(state.players[seat], total);
    const extra: Decision[] = [
        ...(gained.bookChoices > 0 ? [{ id: `${d.id}-books`, seat, kind: "bookColor" as const, count: gained.bookChoices }] : []),
        ...Array.from({ length: gained.chronos }, (_, i): Decision => ({ id: `${d.id}-chrono-${i}`, seat, kind: "chrono" })),
    ];
    return {
        state: {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? gained.player : p)),
            pending: [...extra, ...state.pending.slice(1)],
        },
        events: Object.keys(total).length > 0 ? [{ type: "resources", seat, delta: total, reason: "faction" }] : [],
    };
}

/** 放弃这个决策（免费铲子、建桥、学科前进、中立建筑都能放弃）：移出队列，别的都不变 */
export function applySkip(state: GameState): Applied {
    return { state: { ...state, pending: state.pending.slice(1) }, events: [] };
}