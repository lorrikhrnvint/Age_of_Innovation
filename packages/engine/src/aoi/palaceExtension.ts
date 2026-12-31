// 登记进来的宫殿板块（DIY 宫殿扩展）：官方 1~20 号宫殿以外的宫殿，都通过这里接进引擎。
// 引擎只认识下面的 PalaceModule；具体宫殿实现写在 packages/community/src/palaces/，启动时调 registerPalace 登记。
// 一个宫殿都没登记（或这局没启用）时，这里的每个函数都原样返回，引擎和以前完全一样。
import type { PalaceTileDef } from "./content/palaceTiles.js";
import type { ScoreAction } from "./content/roundScores.js";
import type { FactionAction, FactionChoice } from "./extension.js";
import { activePalace, palaceTilesOf } from "./palace.js";
import { checkFreeAction, checkMainAction, type Applied } from "./turn.js";
import type {
    Bridge, CompetencyId, Decision, GameEvent, GameState, HexId, Json, Move, PalaceTileId, PlayerState, ResourceBundle,
    RuleError, Seat, SetupOptions,
} from "./types.js";

/** 界面上用的宫殿文字与八边形位置 */
export interface PalaceText {
    name: string;
    /** 完整效果说明（不含固定收入，图鉴/悬停/开局设置说明用） */
    effect: string;
    /** 专属决策的标题：决策的 key → 一句话 */
    decisions?: Record<string, string>;
    /** 特殊行动八边形在图上的位置（占 400 × 195 图宽、图高的比例），有特殊行动才写 */
    spot?: { x: number; y: number; d: number };
    /** 非八边形主行动（如点豆宫殿学者当附楼）在图上的按钮热区（占 400 × 195 图宽、图高的比例） */
    actionSpot?: { x: number; y: number; w: number; h: number };
}

export type PalaceDecision = Extract<Decision, { kind: "palace" }>;

/** 宫殿模块能改的数。第一个参数是引擎原来的值，返回改过的值 */
export interface PalaceModifiers {
    /** 航行轨 / 改造轨每一级的奖励数组（下标 = 等级） */
    trackRewards(base: ResourceBundle[], ctx: { player: PlayerState; track: "sailing" | "terraforming" }): ResourceBundle[];
    /** 改造并建造工坊时减免的铲子数（边D宫殿：边缘格且 build 为真时减 1） */
    buildSpadeDiscount(base: number, ctx: { state: GameState; player: PlayerState; hex: HexId; build: boolean }): number;
    /** 能否用金币代替工具买铲子；返回每铲金币价，不能买返回 null */
    coinSpadePrice(base: number | null, ctx: { state: GameState; player: PlayerState }): number | null;
    /** 付费买铲子时额外获得的资源（toolSpades：付工具买的铲数；coinSpades：付金币买的铲数） */
    boughtSpadeGain(base: ResourceBundle, ctx: { state: GameState; player: PlayerState; toolSpades: number; coinSpades: number }): ResourceBundle;
    /** 吸能参数：搜索步数范围（1 或 2，桥直连算 1 步）和扣分减免 */
    leechParams(base: { range: number; discount: number }, ctx: { state: GameState; player: PlayerState }): { range: number; discount: number };
    /** 不可再次拿取的能力板块（如已被覆盖的板块） */
    blockedCompetencies(base: readonly CompetencyId[], ctx: { player: PlayerState }): readonly CompetencyId[];
}

/** 宫殿模块自带的特殊行动（橙色八边形，source = "palace:<id>"） */
export interface PalaceModuleSpecial {
    /** 不算主行动（做完还能做本回合主行动） */
    freeAction?: boolean;
    /** 额外前置条件检查（轮到自己、主行动未做、本轮未用过由引擎先查） */
    canUse?(state: GameState, seat: Seat): boolean;
    /** 执行特殊行动。调用前引擎已标记本轮已用并设置 mainActionDone */
    apply(state: GameState, seat: Seat, id: string): Applied;
}

/** 一个登记进来的宫殿模块。只在玩家建好宫殿（activePalace(p) === id）后生效 */
export interface PalaceModule {
    id: PalaceTileId;
    /** 基础宫殿定义（复用官方已有的 pass / action / bonus / special 等字段） */
    def: PalaceTileDef;
    /** 固定收入（与 PALACE_TILE_INCOME 一致） */
    income: ResourceBundle;
    text: PalaceText;
    /** 建宫殿时的一次性奖励（在 def.bonus 等之后执行） */
    onBuilt?(state: GameState, seat: Seat, id: string): Applied;
    /** 收入阶段额外动态收入（会一起计入 incomeOf 预览与结算） */
    extraIncome?(player: PlayerState, options: Pick<SetupOptions, "enhanced" | "diyBalance" | "diyTiles" | "diyFactions">, bridges: readonly Bridge[], hexes: GameState["hexes"]): ResourceBundle;
    /** 收入发完以后（可对比 before/after 排决策，如点豆宫殿学者改书） */
    afterIncome?(before: GameState, after: GameState, seat: Seat): Applied;
    /** 轮末科学奖励发完以后（可对比 before/after 排决策） */
    afterScienceBonus?(before: GameState, after: GameState, seat: Seat): Applied;
    /** 每轮开始、发收入之前 */
    roundStart?(state: GameState, seat: Seat): Applied;
    /** pass 时的额外加分 */
    passVp?(state: GameState, seat: Seat): number;
    /** 行动阶段的额外回合计分 */
    extraActionVp?(state: GameState, seat: Seat, done: Partial<Record<ScoreAction, number>>): number;
    /** 宫殿特殊行动（八边形，每轮一次，可被解锁） */
    special?: PalaceModuleSpecial;
    /** 任何人走完一步以后（在 factionTriggers 与派系 afterMove 之后调用） */
    afterMove?(state: GameState, seat: Seat, step: { before: GameState; actor: Seat; move: Move; events: GameEvent[] }): Applied;
    /** 宫殿提供的额外行动（指令 palaceAction） */
    actions?(state: GameState, seat: Seat): FactionAction[];
    applyAction?(state: GameState, seat: Seat, action: string, args: Json): Applied;
    /** 宫殿专属决策（决策 kind: "palace"） */
    choices?(state: GameState, seat: Seat, decision: PalaceDecision): FactionChoice[];
    applyChoice?(state: GameState, seat: Seat, decision: PalaceDecision, value: Json): Applied;
    modify?: Partial<PalaceModifiers>;
    /** 玩家卡片上显示的状态行（给界面用） */
    status?(player: PlayerState): { label: string; value: string }[];
}

// ---------- 登记表 ----------

const registry = new Map<PalaceTileId, PalaceModule>();

/** 官方与扩展的宫殿编号上限（1~20 不可被登记覆盖） */
export const OFFICIAL_PALACE_MAX_ID = 20;

/** 登记一个自定义/民间宫殿模块。编号必须为大于 20 的整数，不能覆盖官方 1~20 */
export function registerPalace(id: PalaceTileId, module: PalaceModule): void {
    if (!Number.isInteger(id) || id <= OFFICIAL_PALACE_MAX_ID) {
        throw new Error(`登记的宫殿编号必须是大于 ${OFFICIAL_PALACE_MAX_ID} 的整数：${id}`);
    }
    if (module.id !== id || module.def.id !== id) {
        throw new Error(`宫殿 ${id} 的 module.id / def.id 不一致`);
    }
    registry.set(id, module);
}

/** 清空宫殿登记表（测试用） */
export function clearPalaces(): void {
    registry.clear();
}

/** 查登记过的宫殿模块；没登记（包括官方 1~20）返回 undefined */
export function palaceModule(id: PalaceTileId): PalaceModule | undefined {
    return registry.size === 0 ? undefined : registry.get(id);
}

/** 所有已登记的宫殿编号，按登记顺序 */
export function registeredPalaces(): PalaceTileId[] {
    return [...registry.keys()];
}

/** player 当前已建好且生效的所有自定义宫殿模块（支持女帝第二块宫殿板块） */
export function activePalaceModules(p: PlayerState | undefined): PalaceModule[] {
    if (registry.size === 0 || p === undefined) return [];
    const out: PalaceModule[] = [];
    for (const tile of palaceTilesOf(p)) {
        const mod = registry.get(tile);
        if (mod !== undefined) out.push(mod);
    }
    return out;
}

/** player 当前已建好且生效的宫殿模块；没建宫殿或用的是官方宫殿返回 undefined */
export function activePalaceModule(p: PlayerState | undefined): PalaceModule | undefined {
    if (registry.size === 0 || p === undefined) return undefined;
    const tile = activePalace(p);
    return tile === null ? undefined : registry.get(tile);
}

// ---------- 数字修正 ----------

export function palaceModified<K extends keyof PalaceModifiers>(
    point: K, player: PlayerState | undefined, base: Parameters<PalaceModifiers[K]>[0], ctx: Parameters<PalaceModifiers[K]>[1],
): Parameters<PalaceModifiers[K]>[0] {
    let val = base;
    for (const mod of activePalaceModules(player)) {
        const f = mod.modify?.[point] as ((b: typeof base, c: typeof ctx) => typeof base) | undefined;
        if (f !== undefined) val = f(val, ctx);
    }
    return val;
}

// ---------- 流程钩子 ----------

export function palaceAfterMoveHooks(
    before: GameState, state: GameState, actor: Seat, move: Move, events: GameEvent[],
): Applied {
    if (registry.size === 0) return { state, events: [] };
    let next = state;
    const out: GameEvent[] = [];
    for (const seat of state.turnOrder) {
        for (const mod of activePalaceModules(next.players[seat])) {
            const result = mod.afterMove?.(next, seat, { before, actor, move, events });
            if (result === undefined) continue;
            next = result.state;
            out.push(...result.events);
        }
    }
    return { state: next, events: out };
}

export function palaceRoundStartHooks(state: GameState): Applied {
    if (registry.size === 0) return { state, events: [] };
    let next = state;
    const out: GameEvent[] = [];
    for (const seat of state.turnOrder) {
        for (const mod of activePalaceModules(next.players[seat])) {
            const result = mod.roundStart?.(next, seat);
            if (result === undefined) continue;
            next = result.state;
            out.push(...result.events);
        }
    }
    return { state: next, events: out };
}

export function palaceAfterIncomeHooks(before: GameState, after: GameState): Applied {
    if (registry.size === 0) return { state: after, events: [] };
    let next = after;
    const out: GameEvent[] = [];
    for (const seat of after.turnOrder) {
        for (const mod of activePalaceModules(next.players[seat])) {
            const result = mod.afterIncome?.(before, next, seat);
            if (result === undefined) continue;
            next = result.state;
            out.push(...result.events);
        }
    }
    return { state: next, events: out };
}

export function palaceAfterScienceBonusHooks(before: GameState, after: GameState): Applied {
    if (registry.size === 0) return { state: after, events: [] };
    let next = after;
    const out: GameEvent[] = [];
    for (const seat of after.nextTurnOrder) {
        for (const mod of activePalaceModules(next.players[seat])) {
            const result = mod.afterScienceBonus?.(before, next, seat);
            if (result === undefined) continue;
            next = result.state;
            out.push(...result.events);
        }
    }
    return { state: next, events: out };
}

// ---------- 宫殿专属行动 ----------

function sameJson(a: Json | undefined, b: Json | undefined): boolean {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function palaceActions(state: GameState, seat: Seat): FactionAction[] {
    return activePalaceModules(state.players[seat]).flatMap((mod) => mod.actions?.(state, seat) ?? []);
}

export function validatePalaceAction(state: GameState, seat: Seat, action: string, args: Json | undefined): RuleError | null {
    const free = checkFreeAction(state, seat);
    if (free !== null) return free;
    const found = palaceActions(state, seat).find((a) => a.action === action);
    if (found === undefined) return "bad-move";
    if (found.main) {
        const error = checkMainAction(state, seat);
        if (error !== null) return error;
    }
    const listed = found.options === undefined ? args === undefined || args === null : found.options.some((o) => sameJson(o.args, args));
    return listed ? null : "invalid-choice";
}

export function applyPalaceAction(state: GameState, seat: Seat, action: string, args: Json | undefined): Applied {
    let found: FactionAction | undefined;
    let owner: PalaceModule | undefined;
    for (const mod of activePalaceModules(state.players[seat])) {
        const a = (mod.actions?.(state, seat) ?? []).find((x) => x.action === action);
        if (a !== undefined) {
            found = a;
            owner = mod;
            break;
        }
    }
    if (owner?.applyAction === undefined || found === undefined) throw new Error(`没有这个宫殿行动：${action}`);
    const result = owner.applyAction(state, seat, action, args ?? null);
    if (!found.main || result.state.turn === null) return result;
    return { ...result, state: { ...result.state, turn: { ...result.state.turn, mainActionDone: true } } };
}

// ---------- 宫殿专属决策 ----------

function palaceDecisionOwner(state: GameState, d: PalaceDecision): PalaceModule | undefined {
    const mods = activePalaceModules(state.players[d.seat]);
    // 优先找 text.decisions 里登记了这个 key 的模块，其次找能给出选项的模块，最后退回第一个有 applyChoice 的模块
    return mods.find((m) => m.text.decisions !== undefined && d.key in m.text.decisions)
        ?? mods.find((m) => (m.choices?.(state, d.seat, d) ?? []).length > 0)
        ?? mods.find((m) => m.applyChoice !== undefined);
}

export function palaceChoices(state: GameState, d: PalaceDecision): FactionChoice[] {
    return palaceDecisionOwner(state, d)?.choices?.(state, d.seat, d) ?? [];
}

export function validatePalaceChoice(state: GameState, seat: Seat, value: Json): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "palace") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return palaceChoices(state, d).some((c) => sameJson(c.value, value)) ? null : "invalid-choice";
}

export function applyPalaceChoice(state: GameState, seat: Seat, value: Json): Applied {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "palace") throw new Error("队列第一个不是宫殿的决策");
    const mod = palaceDecisionOwner(state, d);
    if (mod?.applyChoice === undefined) throw new Error("队列第一个不是宫殿的决策");
    return mod.applyChoice({ ...state, pending: state.pending.slice(1) }, seat, d, value);
}
