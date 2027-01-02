// 登记进来的派系（M7-1）：官方 18 个派系以外的派系，都通过这里接进引擎。
// 引擎只认识下面的 FactionModule；派系本身写在别的包里（packages/community），启动时调 registerFaction 登记。
// 一个模块都没登记时，这里的每个函数都原样返回，引擎和以前完全一样。
//
// 引擎在这些地方叫模块（"口子"）：
//  - 开局：摆放单 setup（setup.ts 的放置顺序）、setupDone（开局摆放结束时）
//  - 流程：afterMove（move.ts，每一步做完）、roundStart（round.ts，每轮发收入之前）
//  - 专属行动 actions / applyAction（指令 factionAction）、专属决策 choices / applyChoice（决策 faction）
//  - 数字 modify：建筑能量值、组城、航行、升级路线、几种费用（见 Modifiers，一共 12 个）
import type { FactionDef } from "./content/factions.js";
import { checkFreeAction, checkMainAction, type Applied } from "./turn.js";
import type {
    BonusTileId, BookColor, Bridge, BuildingType, City, Decision, Discipline, DraftCategory, FactionId, GameEvent, GameState, HexId, HexState, InnovationSpace,
    Json, MapGeometry, Move, PalaceTileId, PlayerState, PowerActionId, ResourceBundle, RuleError, Seat, Structure, StructureType,
} from "./types.js";

/** 界面上用的文字 */
export interface FactionText {
    name: string;
    /** 能力说明，一行一条（def 里官方已有的能力界面会自己算出来，这里只写别的） */
    lines: string[];
    /** 专属决策的标题：决策的 key → 一句话 */
    decisions?: Record<string, string>;
    /** 人物在派系板图上的位置（占图宽、图高的比例），头像把这一点放在圆心。不写就是正中间 */
    avatar?: { x: number; y: number };
    /** 派系特殊行动八边形在角色卡图上的位置（占图宽、图高的比例），有八边形特殊行动才写 */
    spot?: { x: number; y: number; d: number; aspect?: number; hot?: number };
}

/** 专属行动的一种选法 */
export interface FactionActionOption {
    args: Json;
    label: string;
    /** 这种选法对着哪一格（界面在地图上描亮框） */
    hex?: HexId;
}

/** 一个专属行动。options 不写：这个行动没有参数；写了：只能选列出来的这些 */
export interface FactionAction {
    action: string;
    label: string;
    /** true 是主行动（每回合一个），false 是自由行动 */
    main: boolean;
    options?: FactionActionOption[];
}

export type FactionDecision = Extract<Decision, { kind: "faction" }>;

/** 专属决策的一个选项 */
export interface FactionChoice {
    value: Json;
    label: string;
    hex?: HexId;
}

/** 模块能改的数。第一个参数是引擎原来的值，返回改过的值 */
export interface Modifiers {
    /** 一座建筑的能量值（组城、吸能、创新板块"宪法"） */
    structurePower(base: number, ctx: { state: GameState; player: PlayerState; structure: Structure }): number;
    /** 组城最少几座建筑 */
    cityMinBuildings(base: number, ctx: { state: GameState; player: PlayerState }): number;
    /** 组城时，连着这组建筑的每座桥算几点能量值 */
    cityBridgePower(base: number, ctx: { state: GameState; player: PlayerState }): number;
    /** 组城时，连着这组建筑的每座桥算几座建筑 */
    cityBridgeCount(base: number, ctx: { state: GameState; player: PlayerState }): number;
    /** 航行值（可达范围、终局连片） */
    sailingValue(base: number, ctx: { player: PlayerState }): number;
    /** 能不能把 from 升级成 to */
    canUpgrade(base: boolean, ctx: { state: GameState; player: PlayerState; hex: HexId; from: StructureType; to: BuildingType }): boolean;
    /** 把 hex 上的建筑升级成 to 的费用 */
    upgradeCost(base: ResourceBundle, ctx: { state: GameState; player: PlayerState; hex: HexId; to: BuildingType }): ResourceBundle;
    /** 升航行轨、改造轨的费用 */
    trackCost(base: ResourceBundle, ctx: { player: PlayerState; track: "sailing" | "terraforming" }): ResourceBundle;
    /**
     * 铲并建造工坊时要几把铲子：减免几把（水行族：连着这一格的每座自己的桥减 1 把）。
     * 宫殿板块（边D）那一层减免先算，这里拿到的 base 是减过一轮的数
     */
    buildSpadeDiscount(base: number, ctx: { state: GameState; player: PlayerState; hex: HexId; build: boolean }): number;
    /**
     * 这一格能不能建这种建筑（地质学家：工坊只能建在和自己地形环上 X 片相邻种类的地形上）。
     * 只看"建"这一步，升级不看这个；开局的摆放也不看
     */
    canBuild(base: boolean, ctx: { state: GameState; player: PlayerState; hex: HexId; type: BuildingType }): boolean;
    /** 派一个学者前进几级 */
    scholarLevels(base: number, ctx: { state: GameState; player: PlayerState; discipline: Discipline; space: number | "return" }): number;
    /**
     * 轮末科学奖励时，这一轮那门学科的等级加几级（可以是负数：博物学家把对应学科视为降 2 级）。
     * 算的时候等级不低于 0，每 per 级给一份奖励
     */
    scienceBonusLevels(base: number, ctx: { state: GameState; player: PlayerState; discipline: Discipline; round: number }): number;
    /** 组成城市时给不给城市奖励片（人鱼族：不给，改成按自己在版图上的建筑能量之和算） */
    cityTileOnCity(base: boolean, ctx: { state: GameState; player: PlayerState; cityId: number }): boolean;
    /**
     * 能不能用工具买铲子（地质学家：永远不能，任何拿工具换铲子的路都拦掉）。
     * 这里只拦"用工具买的铲子"，金币买的铲子（宫殿能力）不受影响
     */
    toolSpades(base: boolean, ctx: { state: GameState; player: PlayerState }): boolean;
    /** 能量行动花多少能量、得几分 */
    powerActionCost(base: { power: number; vp: number }, ctx: { state: GameState; player: PlayerState; id: PowerActionId }): { power: number; vp: number };
    /** 研发创新板块的费用 */
    innovationCost(
        base: { books: Partial<Record<BookColor, number>>; coins: number }, ctx: { player: PlayerState; space: InnovationSpace },
    ): { books: Partial<Record<BookColor, number>>; coins: number };
    /** 常规建筑/升级吸能是否禁用：give 为真时自己建造/升级不给别人吸能；receive 为真时别人建造/升级自己不吸能 */
    leechDisabled(base: { give: boolean; receive: boolean }, ctx: { state: GameState; player: PlayerState }): { give: boolean; receive: boolean };
    /** 当前被该派系能力封锁的格子列表（不能改造、不能新建工坊/中立建筑/时间旅行板块、已有建筑不能放附楼；不影响升级与建桥） */
    lockedHexes(base: HexId[], ctx: { state: GameState; player: PlayerState }): HexId[];
    /** 除 player.bonusTile 外额外持有的回合奖励板块（如博物学家角色板旁边那块），同时完整参与收入、特殊行动、航行与计分 */
    extraBonusTiles(base: readonly BonusTileId[], ctx: { player: PlayerState }): readonly BonusTileId[];
    /** 除 player.palaceTile 外额外持有的宫殿板块（如女帝压在角色板上的第二块宫殿板块），建出宫殿后同时完整生效 */
    extraPalaceTiles(base: readonly PalaceTileId[], ctx: { player: PlayerState }): readonly PalaceTileId[];
    /** 问相邻时额外加入的虚拟桥（只参与连通/可达/组城，不计入木桥数、桥收入与老桥能量） */
    virtualBridges(base: readonly Bridge[], ctx: { state: GameState; seat: Seat; geo: MapGeometry }): readonly Bridge[];
    /** 算城市时额外补进临时 hexes 视图的虚拟格/虚拟建筑（如机械师河流塔；不写回 state.hexes） */
    virtualCityHexes(base: Record<HexId, HexState>, ctx: { state: GameState; seat: Seat; cities: readonly City[] }): Record<HexId, HexState>;
    /** 可达范围从哪些格子算起，额外再加几格（机械师：河流格上的塔也算起点）。只加不减，重复的会去掉 */
    reachOrigins(base: readonly HexId[], ctx: { state: GameState; player: PlayerState; geo: MapGeometry }): readonly HexId[];
    /**
     * 建桥时桥的一头还可以是哪些格子，额外再加几格（机械师：河流格上的塔旁边那几格陆地也能当桥头）。
     * overLand：这次建的是不是"可以跨过陆地格"的桥（船扩与拆城扩的 4 能量陆桥）；tool：是不是"付工具建桥"（鼹鼠那种）
     */
    bridgeAnchors(base: readonly HexId[], ctx: {
        state: GameState; player: PlayerState; geo: MapGeometry; overLand: boolean; tool: boolean;
    }): readonly HexId[];
    /**
     * 碗 III 里的能量现在能当几点用（默认就是碗 III 的指示物数）。派系里要是有"一颗顶几点"的特殊指示物，
     * 就在这里把它多出来的那几点加进 base。付能量的判定、列可选行动都看这一个数
     */
    powerAvailable(base: number, ctx: { player: PlayerState }): number;
    /** 付 n 点能量：付完以后的玩家（碗、身上的记录都要改好）；付不起返回 null。base 是引擎照常规规矩算的 */
    powerSpend(base: PlayerState | null, ctx: { player: PlayerState; amount: number }): PlayerState | null;
    /** 牺牲能量 times 次：牺牲以后的玩家；牺牲不起返回 null。base 是引擎照常规规矩算的 */
    powerSacrifice(base: PlayerState | null, ctx: { player: PlayerState; times: number }): PlayerState | null;
    /**
     * 获得 amount 点能量之后：玩家（base 已经照能量碗的规矩流过了）。
     * 特殊指示物要"优先移动"这类规则在这里改自己身上的 ext
     */
    powerGained(base: PlayerState, ctx: { player: PlayerState; amount: number }): PlayerState;
    /** 建筑守恒检查时额外计入的该类型建筑数量（如暂存在玩家 ext 里的建筑，无需新增核心字段） */
    extraBuildings(base: number, ctx: { state: GameState; player: PlayerState; type: BuildingType }): number;
    /** 学者守恒检查时额外计入的学者数量（如暂存在玩家 ext 里的学者，无需新增核心字段） */
    extraScholars(base: number, ctx: { state: GameState; player: PlayerState }): number;
}

/** 一个派系模块 */
export interface FactionModule {
    /** 开局数值，和官方派系已有的那些能力（收入、组城奖励……）：引擎照老办法处理 */
    def: FactionDef;
    text: FactionText;
    /**
     * 开局摆放。main：蛇形顺序里轮到自己时依次放什么（不写就是两座工坊；写 0 件整个跳过，写 1 件只在第一圈放；最多 2 件）；
     * late：所有人的 main（和奥马尔的塔、僧侣的大学）都放完以后，按行动顺序再放什么。
     * 都放在空的家园地形格上，不花钱、不吸能、不算回合计分
     */
    setup?: { main?: BuildingType[]; late?: BuildingType[]; lateDouble?: boolean };
    /** 开局摆放开始前（还没放任何人第一座建筑）：排自己的开局决策（女帝：从轮抽剩下的宫殿板块里再挑 1 块） */
    setupBefore?(state: GameState, seat: Seat): GameState;
    /** 开局摆放结束时（已经进了第 1 轮的收入阶段，收入还没发）：排自己的开局决策、写自己的初始数据、改公共区 */
    setupDone?(state: GameState, seat: Seat): GameState;
    /** 轮抽开局时，各类轮抽池额外多摆几块（如女帝：{ palaceTile: 1 }）。固定组合开局不生效 */
    draftExtra?: Partial<Record<DraftCategory, number>>;
    /** @deprecated 请改用 draftExtra: { palaceTile: 1 }（保留以兼容旧模块） */
    palaceDraftExtra?: boolean;
    /**
     * 一格两座建筑（双筑人）：建工坊时可以一次在这一格建两座（terraformAndBuild 的 double），
     * 两座都付工坊的钱；建完这一格就是 HexState.second 有两座的状态
     */
    stackedBuild?: boolean;
    /**
     * 一格两座建筑（双筑人）：自己一格上有两座同类建筑时可以对这两座同时升级（upgrade 的 second），
     * 一次付两座的升级费用、算两次升级行动；别的派系一格两座的格子永久不能升级
     */
    stackedUpgrade?: boolean;
    /**
     * 外派工坊（探险家）：建工坊时可以挑一格"已经有别人（或别人摆的白色）一座建筑"的地形格，
     * 把自己的工坊当成这一格的第二座建筑放上去（terraformAndBuild 的 outpost）：不付铲子、不改地形，工坊的钱照付。
     * 这座工坊以后不能升级，也不进城市，但照常算一座建筑、照常有能量值
     */
    outpostBuild?: boolean;
    /**
     * 同一格再盖一座（小人族）：改造并建造时可以挑"自己已经有 1 座建筑、还没有第二座"的地形格，
     * 在这一格再放 1 座工坊（terraformAndBuild 的 stack）：不改造地形、工坊的钱（或退 1 艘帆船抵费）照付。
     * 建完这一格就是 HexState.second 有两座的状态，这一格永久不能再升级
     */
    secondWorkshop?: boolean;
    /**
     * 任何人走完一步以后：看这一步的指令和事件，给奖励、排决策。seat 是这个模块的主人，step.actor 是走这一步的人。
     * 这里发生的事不算回合计分板块的行动分；在这里放了建筑、建了桥的话，自己调 updateCities 整理城市
     */
    afterMove?(state: GameState, seat: Seat, step: { actor: Seat; move: Move; events: GameEvent[] }): Applied;
    /**
     * 排出来的"铲子"决策要不要换成别的（地质学家：拿到的铲子不拿，换成在地形环上放 / 取 X 片）。
     * 返回 null 就照原样留给玩家；返回一个决策就整条换掉（只在算完这一局所有东西以后统一问一次，收入、轮末给的铲子也管）
     */
    spadeInstead?(state: GameState, seat: Seat, decision: Decision): Decision | null;
    /** 每轮开始、发收入之前。在这里排的决策，收入发完以后、行动阶段开始之前回应 */
    roundStart?(state: GameState, seat: Seat): Applied;
    /** 自己的回合里现在能做的专属行动。自由行动要有花费或者次数限制（电脑玩家看到能做的就可能一直做） */
    actions?(state: GameState, seat: Seat): FactionAction[];
    /**
     * 做一个专属行动。调用前引擎已经检查过：轮到你、这个行动和参数是 actions 列出来的。
     * 返回的事件里有 built、upgraded、bridgeBuilt 这些的话，引擎照常整理城市、算回合计分板块的行动分
     */
    applyAction?(state: GameState, seat: Seat, action: string, args: Json): Applied;
    /** 一个专属决策现在能选的选项 */
    choices?(state: GameState, seat: Seat, decision: FactionDecision): FactionChoice[];
    /** 回应一个专属决策。传进来的 state 里这个决策已经从队列里拿掉了；value 是 choices 列出来的 */
    applyChoice?(state: GameState, seat: Seat, decision: FactionDecision, value: Json): Applied;
    modify?: Partial<Modifiers>;
    /** 玩家卡片上显示的几行（比如"X 标记：2"）。只给界面用，引擎不叫它 */
    status?(player: PlayerState): { label: string; value: string }[];
}

// ---------- 登记表 ----------

const registry = new Map<string, FactionModule>();

/** 登记的派系编号的写法：c- 或 u- 开头，后面是小写字母、数字、连字符，最多 60 个字符（服务端检查指令格式也用它） */
export const COMMUNITY_FACTION_ID = /^[cu]-[a-z0-9-]{1,60}$/;

/** 登记一个派系。编号只能是 "c-…"（内置的民间派系）或 "u-…"（玩家自己做的），官方派系不能换掉 */
export function registerFaction(id: FactionId, module: FactionModule): void {
    if (!COMMUNITY_FACTION_ID.test(id)) throw new Error(`登记的派系编号要以 c- 或 u- 开头，后面只用小写字母、数字、连字符：${id}`);
    if (module.def.id !== id) throw new Error(`派系 ${id} 的 def.id 写成了 ${module.def.id}`);
    if ((module.setup?.main?.length ?? 0) > 2) throw new Error(`派系 ${id} 的 setup.main 最多 2 件（多的写在 late 里）`);
    registry.set(id, module);
}

/** 清空登记表（测试用） */
export function clearFactions(): void {
    registry.clear();
}

/** 登记过的派系；没登记（包括官方派系）返回 undefined */
export function factionModule(id: FactionId): FactionModule | undefined {
    return registry.size === 0 ? undefined : registry.get(id);
}

/** 登记过的所有派系编号，按登记的先后 */
export function registeredFactions(): FactionId[] {
    return [...registry.keys()] as FactionId[];
}

/** seat 的派系模块。开局还没选完派系时（players 是空的）没有 */
function moduleOf(state: GameState, seat: Seat): FactionModule | undefined {
    if (registry.size === 0) return undefined;
    const p = state.players[seat];
    return p === undefined ? undefined : registry.get(p.faction);
}

// ---------- 数字 ----------

/** 问 player 的派系模块：point 这个数要不要改。没登记、没写这一项时返回 base */
export function modified<K extends keyof Modifiers>(
    point: K, player: PlayerState | undefined, base: Parameters<Modifiers[K]>[0], ctx: Parameters<Modifiers[K]>[1],
): Parameters<Modifiers[K]>[0] {
    if (registry.size === 0 || player === undefined) return base;
    const f = registry.get(player.faction)?.modify?.[point] as ((b: typeof base, c: typeof ctx) => typeof base) | undefined;
    return f === undefined ? base : f(base, ctx);
}

/** 这位玩家手上所有生效中的回合奖励板块（主板块 + 派系能力通过 extraBonusTiles 提供的额外板块） */
export function bonusTilesOf(p: PlayerState): BonusTileId[] {
    const extra = modified("extraBonusTiles", p, [], { player: p });
    if (p.bonusTile === null) return [...extra];
    return extra.length === 0 ? [p.bonusTile] : [p.bonusTile, ...extra];
}

/** 当前局面里被任意派系能力封锁的所有格子集合（如领域展开：无量空处） */
export function allLockedHexes(state: GameState): Set<HexId> {
    const out = new Set<HexId>();
    if (registry.size === 0) return out;
    for (const player of state.players) {
        const list = modified("lockedHexes", player, [], { state, player });
        for (const hex of list) out.add(hex);
    }
    return out;
}

/** hex 是否当前被任意派系能力封锁 */
export function isHexLocked(state: GameState, hex: HexId): boolean {
    if (registry.size === 0) return false;
    for (const player of state.players) {
        if (modified("lockedHexes", player, [], { state, player }).includes(hex)) return true;
    }
    return false;
}

// ---------- 开局 ----------

const DEFAULT_MAIN: readonly BuildingType[] = ["workshop", "workshop"];

/** 这个派系在蛇形顺序里依次放什么：官方派系两座工坊（僧侣不放），登记的派系看摆放单 */
export function setupMainPieces(def: FactionDef): readonly BuildingType[] {
    const main = factionModule(def.id)?.setup?.main;
    if (main !== undefined) return main;
    return def.setup === "university" ? [] : DEFAULT_MAIN;
}

/** 这个派系在所有人放完以后再放什么（官方派系没有；僧侣的大学、奥马尔的塔是 setup.ts 里原来的写法） */
export function setupLatePieces(def: FactionDef): readonly BuildingType[] {
    return factionModule(def.id)?.setup?.late ?? [];
}

/** 开局摆放开始前：按行动顺序问每个模块要不要先排自己的决策，返回更新后的局面（有没有排看 pending.length） */
export function setupBeforeHooks(state: GameState): GameState {
    if (registry.size === 0) return state;
    let next = state;
    for (const seat of state.turnOrder) {
        const out = moduleOf(next, seat)?.setupBefore?.(next, seat);
        if (out !== undefined) next = out;
    }
    return next;
}

/** 开局摆放结束：按行动顺序叫每个模块的 setupDone */
export function setupDoneHooks(state: GameState): GameState {
    if (registry.size === 0) return state;
    let next = state;
    for (const seat of state.turnOrder) next = moduleOf(next, seat)?.setupDone?.(next, seat) ?? next;
    return next;
}

// ---------- 流程 ----------

/** 一步做完以后：按行动顺序叫每个模块的 afterMove */
export function afterMoveHooks(state: GameState, actor: Seat, move: Move, events: GameEvent[]): Applied {
    if (registry.size === 0) return { state, events: [] };
    let next = state;
    const out: GameEvent[] = [];
    for (const seat of state.turnOrder) {
        const result = moduleOf(next, seat)?.afterMove?.(next, seat, { actor, move, events });
        if (result === undefined) continue;
        next = result.state;
        out.push(...result.events);
    }
    return { state: next, events: out };
}

/**
 * 等着的"铲子"决策里，有没有派系要换成别的（地质学家：拿到的铲子换成在地形环上放 / 取 X 片）。
 * 只换还没动过的（正式拿到的铲子；用到一半的不会在这里出现），换出来的决策排在原来的位置上
 */
export function spadeInsteadHooks(state: GameState): GameState {
    if (registry.size === 0) return state;
    let changed = false;
    const pending = state.pending.flatMap((d): Decision[] => {
        if (d.kind !== "spades" || d.spades <= 0 || d.firstHex !== undefined) return [d];
        const replaced = moduleOf(state, d.seat)?.spadeInstead?.(state, d.seat, d);
        if (replaced === null || replaced === undefined) return [d];
        changed = true;
        const first = d.pack !== undefined && replaced.pack === undefined ? { ...replaced, pack: d.pack } : replaced;
        // 若原铲子决策附带免费工坊（如 #27 铲D宫殿、章鱼哥、蜥蜴组城），替换铲子后保留免费建工坊决策（spades: 0）
        if (d.freeWorkshop === true) {
            return [first, { ...d, id: `${d.id}-build`, spades: 0 }];
        }
        return [first];
    });
    return changed ? { ...state, pending } : state;
}

/** 每轮开始、发收入之前：按行动顺序叫每个模块的 roundStart */
export function roundStartHooks(state: GameState): Applied {
    if (registry.size === 0) return { state, events: [] };
    let next = state;
    const out: GameEvent[] = [];
    for (const seat of state.turnOrder) {
        const result = moduleOf(next, seat)?.roundStart?.(next, seat);
        if (result === undefined) continue;
        next = result.state;
        out.push(...result.events);
    }
    return { state: next, events: out };
}

// ---------- 专属行动 ----------

/** 两份 JSON 数据是不是一样（选项都是模块自己列出来的，写法固定，直接比文本） */
function sameJson(a: Json | undefined, b: Json | undefined): boolean {
    return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** seat 的派系模块现在列出来的专属行动 */
export function factionActions(state: GameState, seat: Seat): FactionAction[] {
    return moduleOf(state, seat)?.actions?.(state, seat) ?? [];
}

/** 专属行动能不能做：轮到你（主行动还要没做过主行动）、这个行动和参数是模块列出来的 */
export function validateFactionAction(state: GameState, seat: Seat, action: string, args: Json | undefined): RuleError | null {
    const free = checkFreeAction(state, seat);
    if (free !== null) return free;
    const found = factionActions(state, seat).find((a) => a.action === action);
    if (found === undefined) return "bad-move";
    if (found.main) {
        const error = checkMainAction(state, seat);
        if (error !== null) return error;
    }
    const listed = found.options === undefined ? args === undefined || args === null : found.options.some((o) => sameJson(o.args, args));
    return listed ? null : "invalid-choice";
}

/** 做专属行动；主行动做完以后记上"这回合做过主行动了"。调用前先用 validateFactionAction 检查 */
export function applyFactionAction(state: GameState, seat: Seat, action: string, args: Json | undefined): Applied {
    const module = moduleOf(state, seat);
    const found = factionActions(state, seat).find((a) => a.action === action);
    if (module?.applyAction === undefined || found === undefined) throw new Error(`没有这个派系行动：${action}`);
    const result = module.applyAction(state, seat, action, args ?? null);
    if (!found.main || result.state.turn === null) return result;
    return { ...result, state: { ...result.state, turn: { ...result.state.turn, mainActionDone: true } } };
}

// ---------- 专属决策 ----------

/** 专属决策 d 现在能选的选项（由 d.seat 的派系模块列出来） */
export function factionChoices(state: GameState, d: FactionDecision): FactionChoice[] {
    return moduleOf(state, d.seat)?.choices?.(state, d.seat, d) ?? [];
}

/** 回应专属决策（队列第一个）：只能选模块列出来的 */
export function validateFactionChoice(state: GameState, seat: Seat, value: Json): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "faction") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return factionChoices(state, d).some((c) => sameJson(c.value, value)) ? null : "invalid-choice";
}

/** 回应专属决策：决策移出队列，交给模块。调用前先用 validateFactionChoice 检查 */
export function applyFactionChoice(state: GameState, seat: Seat, value: Json): Applied {
    const d = state.pending[0];
    const module = moduleOf(state, seat);
    if (d === undefined || d.kind !== "faction" || module?.applyChoice === undefined) throw new Error("队列第一个不是派系的决策");
    return module.applyChoice({ ...state, pending: state.pending.slice(1) }, seat, d, value);
}
