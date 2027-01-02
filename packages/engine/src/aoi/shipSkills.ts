// 船厂技能板块（船扩）：一共 10 块。2~4 人局翻开 5 块、5 人局翻开 6 块，全摆轮抽时 10 块全摆出来；
// 轮抽（规划板、派系、奖励板块、宫殿板块之后）按行动顺序每人选 1 块，放在自己的船厂面板上，一局跟着这个人。
//
// 每块牌上有两样东西：
//  - 特殊行动：只有建好船厂以后才能做（船扩：船厂是第 6 种建筑）。占主行动，每轮一次，和别的特殊行动一样记在 specialsUsed 里
//  - 一次性（图上写 1x）：船厂建好的那一瞬间触发一次，"一次性"的奖励只拿这一回
// 另外有的牌还有一直生效的效果（贸易多 1 箱、收入多船、船厂能和 2 格建筑组城……），在各自的地方查
import { BOX_MAX, DISCIPLINES, SCIENCE_KEY_THRESHOLD, SCIENCE_MAX, SHIPS_TOTAL } from "./constants.js";
import { chronoDecision } from "./chrono.js";
import { canGetShip, dockRiverHexes } from "./docks.js";
import { neighbors } from "./map.js";
import { geometryOf } from "./reach.js";
import { advanceTrackFree } from "./tracks.js";
import { checkMainAction, type Applied } from "./turn.js";
import { negateBundle, payResources } from "./resources.js";
import { seedFromString, shuffle } from "./rng.js";
import {
    CONTRACT_VERSION,
    type Decision, type Discipline, type GameEvent, type GameState, type HexId, type PlayerState, type ResourceBundle, type RuleError, type Seat, type ShipSkillId,
} from "./types.js";

// 船厂技能板块的编号（01 ~ 10）定义在 types.ts 里（PlayerState 要用），这里照旧导出，别处从哪都能拿
export type { ShipSkillId };

export const SHIP_SKILL_IDS: readonly ShipSkillId[] = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"];

/** 每局随机抽几块给大家选：2~4 人 5 块，5 人 6 块（全摆轮抽时 10 块全摆出来） */
export const SHIP_SKILL_DRAW = 5;
/** 5 人局多翻开一块 */
export const SHIP_SKILL_DRAW_FIVE = 6;

/** 船厂技能板块的特殊行动在 specialsUsed 里记的来源 */
export const SHIP_SKILL_SOURCE = "shipSkill";

export interface ShipSkillDef {
    id: ShipSkillId;
    /** 这块牌叫什么（按钮、日志里用），几个字 */
    name: string;
    /** 特殊行动要付的资源（书另外写在 bookCost 里） */
    cost: ResourceBundle;
    /** 特殊行动要付的书（另外写的，颜色由玩家自己挑）：09 两本任意颜色 */
    bookCost?: { count: number };
    /** 特殊行动要降几级学科（10 号：某一门降 4 级） */
    dropLevels?: number;
    /** 特殊行动给几艘帆船 */
    ships: number;
    /** 一次性：航行轨免费前进几级 */
    sailing: number;
    /** 一次性另外给的东西 */
    oneTime?: { ships?: number; books?: number; levels?: number; chrono?: true };
    /** 每轮收入阶段另外给的东西 */
    income?: { ships?: number; books?: number };
    /** 一句话说清这块牌（鼠标停上去、日志里用） */
    text: string;
}

/**
 * 10 块船厂技能板块。
 * 前 5 块的顶上印的都是"1 工具 + 2 金币 → 2 艘帆船"（05 是 1 艘），一次性的都是航行 +1；
 * 06 贵一点（1 工具 3 金币）但一次性航行 +2；07 用 3 工具换 3 艘船；
 * 09 付 2 本书（颜色自己挑）；10 把某一门学科降 4 级（不到 4 级的那门不能降，降到 7 级以下把用掉的钥匙还回来）。
 * name 只是内部/日志里的叫法，牌面上不印（界面上只显示图和一行规则文字）
 */
export const SHIP_SKILLS: Record<ShipSkillId, ShipSkillDef> = {
    "01": {
        id: "01", name: "多拿 1 船",
        cost: { tools: 1, coins: 2 }, ships: 2, sailing: 1,
        oneTime: { ships: 1 },
        text: "特殊行动：1 工具 + 2 金币 → 2 艘帆船；建好船厂：航行 +1、1 艘帆船",
    },
    "02": {
        id: "02", name: "船抵工坊 +2 箱",
        cost: { tools: 1, coins: 2 }, ships: 2, sailing: 1,
        text: "特殊行动：1 工具 + 2 金币 → 2 艘帆船；用帆船抵工坊花费时多拿 2 箱；建好船厂：航行 +1",
    },
    "03": {
        id: "03", name: "贸易 +1 箱",
        cost: { tools: 1, coins: 2 }, ships: 2, sailing: 1,
        text: "特殊行动：1 工具 + 2 金币 → 2 艘帆船；每次贸易多拿 1 箱；建好船厂：航行 +1",
    },
    "04": {
        id: "04", name: "船厂组城",
        cost: { tools: 1, coins: 2 }, ships: 2, sailing: 1,
        text: "特殊行动：1 工具 + 2 金币 → 2 艘帆船；船厂能和 2 座建筑组成城市、船厂算 4 点能量值；建好船厂：航行 +1",
    },
    "05": {
        id: "05", name: "收入 2 船",
        cost: { tools: 1, coins: 2 }, ships: 1, sailing: 1,
        income: { ships: 2 },
        text: "特殊行动：1 工具 + 2 金币 → 1 艘帆船；每轮收入拿 2 艘帆船；建好船厂：航行 +1",
    },
    "06": {
        id: "06", name: "航行 +2",
        cost: { tools: 1, coins: 3 }, ships: 2, sailing: 2,
        text: "特殊行动：1 工具 + 3 金币 → 2 艘帆船；建好船厂：航行 +2",
    },
    "07": {
        id: "07", name: "3 工具 3 船",
        cost: { tools: 3 }, ships: 3, sailing: 1,
        text: "特殊行动：3 工具 → 3 艘帆船；建好船厂：航行 +1",
    },
    "08": {
        id: "08", name: "学者换 2 船",
        cost: { scholars: 1 }, ships: 2, sailing: 1,
        oneTime: { chrono: true },
        text: "特殊行动：1 学者 → 2 艘帆船；建好船厂：航行 +1、1 个时间旅行板块",
    },
    "09": {
        id: "09", name: "书换 2 船",
        cost: {}, bookCost: { count: 2 }, ships: 2, sailing: 1,
        oneTime: { books: 1 },
        income: { books: 1 },
        text: "特殊行动：2 本书（颜色自己挑）→ 2 艘帆船；建好船厂：航行 +1、1 本书；每轮收入拿 1 本书",
    },
    "10": {
        id: "10", name: "学科降 4 级换 2 船",
        cost: {}, dropLevels: 4, ships: 2, sailing: 1,
        oneTime: { levels: 1 },
        text: "特殊行动：某一门学科降 4 级（不足 4 级不能降）→ 2 艘帆船；建好船厂：航行 +1、任选学科前进 1 级；每用 1 艘船任选学科前进 1 级",
    },
};

export function shipSkillDefOf(id: ShipSkillId | undefined): ShipSkillDef | undefined {
    return id === undefined ? undefined : SHIP_SKILLS[id];
}

/** 这个座位选的船厂技能板块（没选、或者老对局没有这一项就是 undefined） */
export function shipSkillDef(p: PlayerState | undefined): ShipSkillDef | undefined {
    return p === undefined ? undefined : shipSkillDefOf(p.shipSkill);
}

/** 这个人有没有这块牌 */
export function hasShipSkill(p: PlayerState | undefined, id: ShipSkillId): boolean {
    return p?.shipSkill === id;
}

/**
 * 这局翻开给大家挑的几块。用种子单独算一条随机流（不和主 rng 混），
 * 所以加了这个系统以后，同一个种子开出来的局别的地方和以前一模一样。
 * count：翻几块（2~4 人 5 块、5 人 6 块、全摆轮抽 10 块）
 */
export function drawShipSkills(seed: string, count = SHIP_SKILL_DRAW): ShipSkillId[] {
    const [shuffled] = shuffle(SHIP_SKILL_IDS, seedFromString(`${seed}#shipSkill`));
    return shuffled.slice(0, Math.max(0, Math.min(count, SHIP_SKILL_IDS.length)));
}

// ---------- 代价 ----------

/** 特殊行动要付的费用写成一句话 */
export function shipSkillCostText(def: ShipSkillDef): string {
    const parts: string[] = [];
    const coins = def.cost.coins ?? 0;
    const tools = def.cost.tools ?? 0;
    const scholars = def.cost.scholars ?? 0;
    if (tools > 0) parts.push(`${tools} 工具`);
    if (coins > 0) parts.push(`${coins} 金币`);
    if (scholars > 0) parts.push(`${scholars} 学者`);
    if (def.bookCost !== undefined) parts.push(`${def.bookCost.count} 本书（颜色自己挑）`);
    if (def.dropLevels !== undefined) parts.push(`某一门学科降 ${def.dropLevels} 级`);
    return parts.join(" + ");
}

/** 手上书的颜色和本数（只列有的） */
export function bookCounts(p: PlayerState): Partial<Record<Discipline, number>> {
    const out: Partial<Record<Discipline, number>> = {};
    for (const d of DISCIPLINES) {
        const n = p.books[d] ?? 0;
        if (n > 0) out[d] = n;
    }
    return out;
}

/** 手上书一共几本 */
export function booksTotal(p: PlayerState): number {
    return DISCIPLINES.reduce((sum, d) => sum + (p.books[d] ?? 0), 0);
}

/**
 * 这块牌这次能不能挑学科降级：哪几门够 dropLevels 级（降完不低于 0 级）。
 * 一门都不够就做不了这个特殊行动
 */
export function droppableDisciplines(p: PlayerState, levels: number): Discipline[] {
    return DISCIPLINES.filter((d) => (p.science[d] ?? 0) >= levels);
}

/**
 * 检查当前玩家是否能获得至少 1 艘新帆船（有码头或临河船坞且相邻有河格，且供应堆有船、版图船位未满）。
 * 规则书规定无码头/船坞或帆船已全在版图上时无法获得新帆船；用于拦截需要付费的纯拿船行动（4 魔拿船、船厂技能造船）
 */
export function shipGainError(state: GameState, seat: Seat): RuleError | null {
    if (!canGetShip(state, seat) || dockRiverHexes(state, seat).length === 0) return "wrong-phase";
    const p = state.players[seat];
    const queued = state.pending.filter((d) => d.seat === seat && d.kind === "shipPlace").length;
    const slots = Math.max(SHIPS_TOTAL, p.shipSlots ?? SHIPS_TOTAL);
    const free = Math.max(0, slots - Object.keys(p.shipPos ?? {}).length - queued);
    const supply = Math.max(0, (p.ships ?? 0) - queued);
    return Math.min(supply, free) >= 1 ? null : "limit-reached";
}

/** 现在能不能做这块牌上的特殊行动（造了船厂、这轮还没用过、能下水拿船、付得起） */
export function validateShipSkillAction(state: GameState, seat: Seat): RuleError | null {
    const error = checkMainAction(state, seat);
    if (error !== null) return error;
    const p = state.players[seat];
    const def = shipSkillDef(p);
    // 没挑板块 / 船厂还没建：分开报，界面上才不会都落成同一句"引擎还没实现"
    if (def === undefined) return "no-ship-skill";
    // 只有造了船厂才允许做这块牌上的特殊行动（船厂是第 6 种建筑，建好了规划板上就没有了）
    if (p.buildingsLeft.shipyard !== 0) return "no-shipyard";
    if ((p.specialsUsed ?? []).includes(SHIP_SKILL_SOURCE)) return "action-taken";
    if ((state.contractVersion ?? CONTRACT_VERSION) >= 84) {
        const gainError = shipGainError(state, seat);
        if (gainError !== null) return gainError;
    }
    // 09：手上书够不够（开了"无视资源"的电脑跳过书本检查）；10：得有一门学科够降 4 级
    if (def.bookCost !== undefined && p.free?.resources !== true && booksTotal(p) < def.bookCost.count) return "insufficient-resources";
    if (def.dropLevels !== undefined && droppableDisciplines(p, def.dropLevels).length === 0) return "insufficient-resources";
    // 工具 / 金币 / 学者用真正付款试一次
    if (payResources(p, def.cost) === null) return "insufficient-resources";
    return null;
}

/**
 * 这些帆船下水的决策：一艘一个（和 4 箱换 1 船一样，放到码头旁边的河里）。
 * 供应堆里不够、没有码头、码头旁边没有河格时一艘都拿不到（牌照做，船拿不到）
 */
export function shipDecisions(
    state: GameState, seat: Seat, count: number, idBase: string, riversOverride?: HexId[],
): Decision[] {
    if (count <= 0) return [];
    const p = state.players[seat];
    if (riversOverride === undefined && !canGetShip(state, seat)) return [];
    const rivers = riversOverride ?? dockRiverHexes(state, seat);
    if (rivers.length === 0) return [];
    // 能下水的船：供应堆里现有的，再加上"版图上还空着的船位"（扣掉队列里已经排着等下水的 shipPlace）
    const queued = state.pending.filter((d) => d.seat === seat && d.kind === "shipPlace").length;
    const slots = Math.max(SHIPS_TOTAL, p.shipSlots ?? SHIPS_TOTAL);
    const free = Math.max(0, slots - Object.keys(p.shipPos ?? {}).length - queued);
    const supply = Math.max(0, (p.ships ?? 0) - queued);
    const n = Math.min(count, supply, free);
    return Array.from({ length: n }, (_, i): Decision => ({ id: `${idBase}-${i}`, seat, kind: "shipPlace", options: rivers }));
}

/**
 * 做这块牌上的特殊行动：付工具 / 金币 / 学者，拿帆船。调用前先用 validateShipSkillAction 检查。
 * 09（付书）、10（降学科）的"挑什么"排在帆船前面：先做那个决定，再放船下水
 */
export function applyShipSkillAction(state: GameState, seat: Seat): Applied {
    const p = state.players[seat];
    const def = shipSkillDef(p);
    const player = def === undefined ? null : payResources(p, def.cost);
    // 没选板块 / 付不起：什么都不做（正常流程 validate 会先拦掉，这里兜底）
    if (def === undefined || player === null) return { state, events: [] };
    const picks: Decision[] = [];
    if (def.bookCost !== undefined && p.free?.resources !== true) {
        picks.push({ id: `shipSkill-${def.id}-books-${state.version}`, seat, kind: "bookPay", count: def.bookCost.count });
    }
    if (def.dropLevels !== undefined) {
        picks.push({
            id: `shipSkill-${def.id}-drop-${state.version}`, seat, kind: "scienceDrop",
            options: droppableDisciplines(player, def.dropLevels), levels: def.dropLevels,
        });
    }
    const ships = shipDecisions(state, seat, def.ships, `shipSkill-${def.id}-${state.version}`);
    const decisions = [...picks, ...ships];
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat
                ? { ...player, specialsUsed: [...(player.specialsUsed ?? []), SHIP_SKILL_SOURCE] }
                : q)),
            pending: decisions.length === 0 ? state.pending : [...state.pending, ...decisions],
            turn: { ...state.turn!, mainActionDone: true },
        },
        events: [
            { type: "resources", seat, delta: negateBundle(def.cost), reason: "shipSkill" },
            { type: "shipSkillUsed", seat, skill: def.id },
        ],
    };
}

// ---------- 09：付书时自己挑颜色 ----------

/**
 * 付书行不行：本数对得上、每种颜色不超过手上的本数。
 * 一张一张点着减（界面上就是每色一个加减），点错了随时改
 */
export function validateBookPay(
    state: GameState, seat: Seat, books: Partial<Record<Discipline, number>>,
): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "bookPay") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const p = state.players[seat];
    let total = 0;
    for (const [color, n] of Object.entries(books)) {
        if (!(DISCIPLINES as readonly string[]).includes(color)) return "invalid-choice";
        if (!Number.isInteger(n) || n! < 0) return "invalid-choice";
        if (n! > (p.books[color as Discipline] ?? 0)) return "insufficient-resources";
        total += n!;
    }
    if (total !== d.count) return "invalid-choice";
    return null;
}

/** 付掉选好的书（帆船在这一步之后由排着的 shipPlace 决策下水）。调用前先用 validateBookPay 检查 */
export function applyBookPay(state: GameState, seat: Seat, books: Partial<Record<Discipline, number>>): Applied {
    const paid = books;
    const players = state.players.map((q) => {
        if (q.seat !== seat) return q;
        const next = { ...q.books };
        for (const d of DISCIPLINES) next[d] = (next[d] ?? 0) - (paid[d] ?? 0);
        return { ...q, books: next };
    });
    // 日志里写成负数（付出去的书）；只列真付了的颜色
    const delta: Partial<Record<Discipline, number>> = {};
    for (const d of DISCIPLINES) if ((paid[d] ?? 0) > 0) delta[d] = -(paid[d] ?? 0);
    return {
        state: { ...state, players, pending: state.pending.slice(1) },
        events: [{ type: "resources", seat, delta: { books: delta }, reason: "shipSkill" }],
    };
}

/** 付 count 本书的所有分法（每种颜色不超过手上有的），给合法指令表（bot、提示）用 */
export function bookPayChoices(p: PlayerState, count: number): Partial<Record<Discipline, number>>[] {
    const out: Partial<Record<Discipline, number>>[] = [];
    const walk = (i: number, left: number, acc: Partial<Record<Discipline, number>>): void => {
        if (i === DISCIPLINES.length) {
            if (left === 0) out.push({ ...acc });
            return;
        }
        const d = DISCIPLINES[i];
        const max = Math.min(left, p.books[d] ?? 0);
        for (let n = 0; n <= max; n++) walk(i + 1, left - n, n === 0 ? acc : { ...acc, [d]: n });
    };
    walk(0, count, {});
    return out;
}

// ---------- 10：某一门学科降 4 级 ----------

/** 挑的那门行不行：得在这块牌列出来的几门里，而且现在够降 */
export function validateScienceDrop(state: GameState, seat: Seat, discipline: Discipline): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "scienceDrop") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(discipline)) return "invalid-choice";
    if ((state.players[seat].science[discipline] ?? 0) < d.levels) return "insufficient-resources";
    return null;
}

/**
 * 降级：一门学科掉 levels 级（最低 0 级）。
 * p.keys 存的是拥有的城市钥匙总数（scienceCap 动态统计 > 7 级的学科数），所以降到 7 级及以下后这把钥匙自动腾出来，不改 p.keys；
 * 从 12 级掉下来的，把 12 级那格让出来
 */
export function applyScienceDrop(state: GameState, seat: Seat, discipline: Discipline): Applied {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "scienceDrop") throw new Error("队列第一个不是选学科降级");
    const p = state.players[seat];
    const from = p.science[discipline] ?? 0;
    const to = Math.max(0, from - d.levels);
    const keyBack = from > SCIENCE_KEY_THRESHOLD && to <= SCIENCE_KEY_THRESHOLD;
    const level12 = to < SCIENCE_MAX && state.board.level12[discipline] === seat
        ? { ...state.board.level12, [discipline]: null }
        : state.board.level12;
    const next: PlayerState = {
        ...p,
        science: { ...p.science, [discipline]: to },
    };
    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? next : q)),
            board: level12 === state.board.level12 ? state.board : { ...state.board, level12 },
            pending: state.pending.slice(1),
        },
        events: [{ type: "scienceDropped", seat, discipline, from, to, keyBack }],
    };
}

// ---------- 一次性：船厂建好的那一瞬间 ----------

/**
 * 船厂建好：把这块牌上印的"1x"奖励发一次（航行轨免费前进 + 额外的东西）。
 * 已经发过的（shipSkillDone）不再发。没选板块、老对局没有这一项时什么都不做
 */
export function shipSkillOnShipyard(state: GameState, seat: Seat, hex?: HexId): Applied {
    const p = state.players[seat];
    const def = shipSkillDef(p);
    if (def === undefined || p.shipSkillDone === true) return { state, events: [] };
    let next: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat ? { ...q, shipSkillDone: true } : q)),
    };
    const events: GameEvent[] = [{ type: "shipSkillUsed", seat, skill: def.id, once: true }];
    if (def.sailing > 0) {
        const advanced = advanceTrackFree(next, seat, "sailing", def.sailing, `shipSkill-${def.id}-sailing-${state.version}`);
        next = advanced.state;
        events.push(...advanced.events);
    }
    const decisions: Decision[] = [];
    const ships = def.oneTime?.ships ?? 0;
    if (ships > 0) {
        // 一次性给的帆船和别的船一样：放在"自己码头标记旁边的河格"。码头可以是这座刚建好的临河船厂
        // （临河船厂自动带码头），也可以是之前就压着的别的码头标记（创新板块 25 起一个人可以有好几个码头），
        // 所以这里取所有码头旁的河格，再加上这座船厂自己旁边的河格，而不是只认船厂那一格旁边
        const rivers = new Set<HexId>(dockRiverHexes(next, seat));
        if (hex !== undefined) {
            const geo = geometryOf(next);
            for (const n of neighbors(geo, hex)) if (geo.byId[n]?.river === true) rivers.add(n);
        }
        decisions.push(...shipDecisions(next, seat, ships, `shipSkill-${def.id}-ship-${state.version}`, [...rivers].sort()));
    }
    const books = def.oneTime?.books ?? 0;
    if (books > 0) decisions.push({ id: `shipSkill-${def.id}-books-${state.version}`, seat, kind: "bookColor", count: books });
    const levels = def.oneTime?.levels ?? 0;
    for (let i = 0; i < levels; i++) {
        decisions.push({ id: `shipSkill-${def.id}-science-${state.version}-${i}`, seat, kind: "scienceLevels", levels: 1 });
    }
    if (def.oneTime?.chrono === true) decisions.push(chronoDecision(`shipSkill-${def.id}-chrono-${state.version}`, seat));
    const pending = decisions.length === 0 ? next.pending : [...decisions, ...next.pending];
    return { state: { ...next, pending }, events };
}

// ---------- 建出船厂后生效的效果（与宫殿板块一样，未建出船厂前不触发收入与持续效果） ----------

/** 这位玩家的船厂已经建到地图上了吗 */
export function hasBuiltShipyard(p: PlayerState | undefined): boolean {
    return p !== undefined && p.buildingsLeft.shipyard === 0;
}

/** 这个人选了这块船厂技能板块且已造出船厂 */
export function hasActiveShipSkill(p: PlayerState | undefined, id: ShipSkillId): boolean {
    return hasBuiltShipyard(p) && p?.shipSkill === id;
}

/** 02：用帆船抵工坊花费时多拿几个箱子（建出船厂后生效） */
export function shipPayBoxes(p: PlayerState | undefined): number {
    return hasActiveShipSkill(p, "02") ? 2 : 0;
}

/** 03：每次贸易（每座被贸易的建筑）多拿几个箱子（建出船厂后生效） */
export function tradeBoxes(p: PlayerState | undefined): number {
    return hasActiveShipSkill(p, "03") ? 1 : 0;
}

/** 10：每用 1 艘船（贸易、抵工坊花费）任选学科前进几级（建出船厂后生效） */
export function shipUseScience(p: PlayerState | undefined): number {
    return hasActiveShipSkill(p, "10") ? 1 : 0;
}

/** 04：自己的船厂能和 2 座建筑组成城市，船厂算 4 点能量值（建出船厂后生效） */
export function shipyardCity(p: PlayerState | undefined): boolean {
    return hasActiveShipSkill(p, "04");
}

/** 收入阶段另外拿的东西（建出船厂后才开始给收入） */
export function shipSkillIncome(p: PlayerState | undefined): { ships: number; books: number } {
    if (!hasBuiltShipyard(p)) return { ships: 0, books: 0 };
    const def = shipSkillDef(p);
    return { ships: def?.income?.ships ?? 0, books: def?.income?.books ?? 0 };
}

/** 箱子最多 15 个，多的作废 */
export function addBoxes(boxes: number, n: number): number {
    return Math.max(0, Math.min(boxes + n, BOX_MAX));
}
