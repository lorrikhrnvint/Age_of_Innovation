// 登记进来的板块与公共行动扩展（创新板块、能力板块、回合奖励板块、书本行动、能量行动）：
// 官方与船扩以外的板块扩展（如拆城与重建、未来 DIY 板块）都通过这里接进引擎，
// 引擎只认识下面的 5 类 Module 接口，具体内容写在 packages/community/src/tiles/，启动时登记。
// 一个扩展板块都没登记（或该局没启用对应池子）时，每个查询函数都原样返回，引擎行为和官方完全一致。
import type { BonusTileDef } from "./content/bonusTiles.js";
import type { CompetencyDef } from "./content/competencies.js";
import type { InnovationDef } from "./content/innovations.js";
import type { BookActionDef } from "./content/tiles.js";
import type { Applied } from "./turn.js";
import type {
    BonusTileId, BookActionId, CompetencyId, Decision, GameEvent, GameState, HexId, InnovationId,
    PlayerState, PowerActionId, RuleError, Seat,
} from "./types.js";

/** 板块扩展所属的随机池："rebuild" 在开局勾选拆城与重建时加入；"custom" 供未来自制板块使用 */
export type TilePool = "rebuild" | "custom";

/** 板块图片上的橙色八边形热区位置（占图片宽高的比例） */
export interface TileSpot {
    x: number;
    y: number;
    d: number;
    aspect?: number;
    hot?: number;
}

// ---------- 1. 创新板块 ----------

export interface InnovationModule {
    id: InnovationId;
    pool: TilePool;
    def: InnovationDef;
    text?: {
        name: string;
        text: string;
        spot?: TileSpot;
    };
    /** 拿到时额外加分（叠加在 def.points / def.pointsByStructure 之上） */
    bonusVp?(state: GameState, seat: Seat): number;
    /** 拿到时额外效果（在 def 基础效果之后） */
    onBonus?(state: GameState, seat: Seat, idPrefix: string): Applied;
    /** 特殊行动是否可用（默认可用） */
    canUseSpecial?(state: GameState, seat: Seat): boolean;
    /** 特殊行动执行（若提供，覆盖 def.special 的默认派发；调用前已记 specialsUsed 与 mainActionDone） */
    onSpecial?(state: GameState, seat: Seat, idPrefix: string): Applied;
    /** pass 时额外加分（叠加在 def.pass / def.passScholars 之上） */
    passVp?(state: GameState, seat: Seat): number;
}

// ---------- 2. 能力板块 ----------

export interface CompetencyModule {
    id: CompetencyId;
    pool: TilePool;
    def: CompetencyDef;
    text?: {
        short: string;
        text: string;
        spot?: TileSpot;
    };
    /** 拿到时额外效果（在 def 基础效果与学科奖励之后） */
    onTaken?(state: GameState, seat: Seat, idPrefix: string): Applied;
    /** pass 时额外加分（计入 competencyPass） */
    passVp?(state: GameState, seat: Seat): number;
    /** 行动阶段单条事件触发的额外得分（计入 competencyAction） */
    actionVp?(state: GameState, seat: Seat, event: GameEvent): number;
    /** 特殊行动执行（若提供，覆盖 def.special* 的默认派发；调用前已记 specialsUsed 与 mainActionDone） */
    onSpecial?(state: GameState, seat: Seat, idPrefix: string): Applied;
}

// ---------- 3. 回合奖励板块 ----------

export interface BonusTileModule {
    id: BonusTileId;
    pool: TilePool;
    def: BonusTileDef;
    text?: {
        short: string;
        text: string;
        /** 橙色八边形特殊行动的简短中文说明（行动菜单用） */
        specialLabel?: string;
        spot?: TileSpot;
    };
    /** 特殊行动执行（调用前已记 specialsUsed 与 mainActionDone） */
    onSpecial?(state: GameState, seat: Seat, idPrefix: string): Applied;
    /** pass 或交换板块时额外结算的跳过奖励（叠加在 def 基础 pass 结算之上） */
    onPass?(state: GameState, seat: Seat, idPrefix: string): {
        player: PlayerState;
        events: GameEvent[];
        decisions: Decision[];
    };
}

// ---------- 4. 书本行动 ----------

export interface BookActionModule {
    id: BookActionId;
    pool: TilePool;
    /** 需要付几本任意颜色的书 */
    cost: number;
    def: BookActionDef;
    text?: {
        label: string;
        statLabel?: string;
    };
    /** 额外合法性检查（轮次、付书、是否已用已由引擎查完） */
    validate?(state: GameState, seat: Seat, hex?: HexId): RuleError | null;
    /** 额外效果结算（付书、def 直接收益、公共行动奖励、bookActionsUsed 与 mainActionDone 已由引擎处理完） */
    apply?(state: GameState, seat: Seat, idPrefix: string): Applied;
}

// ---------- 5. 能量行动 ----------

export interface PowerActionModule {
    id: PowerActionId;
    pool: TilePool;
    /** 格子上印的基础能量花费 */
    cost: number;
    text?: {
        label: string;
    };
    /** 额外合法性检查（轮次、池子开关、occupied、能量/金币是否足够已由引擎查完） */
    validate?(state: GameState, seat: Seat): RuleError | null;
    /** 执行效果（付能量/金币、魔术师加分、公共行动奖励、powerActionsUsed 与 mainActionDone 已由引擎处理完） */
    apply(state: GameState, seat: Seat, idPrefix: string): Applied;
}

// ---------- 5 类登记表 ----------

const innovationRegistry = new Map<InnovationId, InnovationModule>();
const competencyRegistry = new Map<CompetencyId, CompetencyModule>();
const bonusTileRegistry = new Map<BonusTileId, BonusTileModule>();
const bookActionRegistry = new Map<BookActionId, BookActionModule>();
const powerActionRegistry = new Map<PowerActionId, PowerActionModule>();

function filterPool<T extends string, M extends { pool: TilePool }>(map: Map<T, M>, pool?: TilePool): T[] {
    if (pool === undefined) return [...map.keys()];
    const out: T[] = [];
    for (const [id, mod] of map) if (mod.pool === pool) out.push(id);
    return out;
}

/** 登记一块创新板块（按登记顺序保留，保证同种子洗牌确定性） */
export function registerInnovation(id: InnovationId, mod: InnovationModule): void {
    if (mod.id !== id || mod.def.id !== id) throw new Error(`创新板块 ${id} 的 module.id / def.id 不一致`);
    innovationRegistry.set(id, mod);
}

export function innovationModule(id: InnovationId): InnovationModule | undefined {
    return innovationRegistry.size === 0 ? undefined : innovationRegistry.get(id);
}

export function registeredInnovations(pool?: TilePool): InnovationId[] {
    return filterPool(innovationRegistry, pool);
}

/** 登记一块能力板块 */
export function registerCompetency(id: CompetencyId, mod: CompetencyModule): void {
    if (mod.id !== id || mod.def.id !== id) throw new Error(`能力板块 ${id} 的 module.id / def.id 不一致`);
    competencyRegistry.set(id, mod);
}

export function competencyModule(id: CompetencyId): CompetencyModule | undefined {
    return competencyRegistry.size === 0 ? undefined : competencyRegistry.get(id);
}

export function registeredCompetencies(pool?: TilePool): CompetencyId[] {
    return filterPool(competencyRegistry, pool);
}

/** 登记一块回合奖励板块 */
export function registerBonusTile(id: BonusTileId, mod: BonusTileModule): void {
    if (mod.id !== id || mod.def.id !== id) throw new Error(`回合奖励板块 ${id} 的 module.id / def.id 不一致`);
    bonusTileRegistry.set(id, mod);
}

export function bonusTileModule(id: BonusTileId): BonusTileModule | undefined {
    return bonusTileRegistry.size === 0 ? undefined : bonusTileRegistry.get(id);
}

export function registeredBonusTiles(pool?: TilePool): BonusTileId[] {
    return filterPool(bonusTileRegistry, pool);
}

/** 登记一个书本行动 */
export function registerBookAction(id: BookActionId, mod: BookActionModule): void {
    if (mod.id !== id) throw new Error(`书本行动 ${id} 的 module.id 不一致`);
    if (!Number.isInteger(mod.cost) || mod.cost < 1) throw new Error(`书本行动 ${id} 的费用必须是正整数`);
    bookActionRegistry.set(id, mod);
}

export function bookActionModule(id: BookActionId): BookActionModule | undefined {
    return bookActionRegistry.size === 0 ? undefined : bookActionRegistry.get(id);
}

export function registeredBookActions(pool?: TilePool): BookActionId[] {
    return filterPool(bookActionRegistry, pool);
}

/** 登记一个能量行动 */
export function registerPowerAction(id: PowerActionId, mod: PowerActionModule): void {
    if (mod.id !== id) throw new Error(`能量行动 ${id} 的 module.id 不一致`);
    if (!Number.isInteger(mod.cost) || mod.cost < 0) throw new Error(`能量行动 ${id} 的费用必须是非负整数`);
    powerActionRegistry.set(id, mod);
}

export function powerActionModule(id: PowerActionId): PowerActionModule | undefined {
    return powerActionRegistry.size === 0 ? undefined : powerActionRegistry.get(id);
}

export function registeredPowerActions(pool?: TilePool): PowerActionId[] {
    return filterPool(powerActionRegistry, pool);
}

/** 清空全部 5 类板块登记表（测试用） */
export function clearTileExtensions(): void {
    innovationRegistry.clear();
    competencyRegistry.clear();
    bonusTileRegistry.clear();
    bookActionRegistry.clear();
    powerActionRegistry.clear();
}
