// 能力清单（M7-2 起）：派系工坊的表单里能选的每一项能力，有哪些参数、每个参数能填多大、哪些项不能同时选。
// 清单里的项分两种（kind）：
//  - "def"：引擎已经会处理的能力，也就是官方派系用到的那些（清单 v0；DIY@pyc 第 5 步又加了 pyc 版用到的 8 项）。
//    每一项对应派系数值表（FactionDef）里的一个字段，toDef 把填的参数变成那个字段的值，fromDef 反过来（"从官方派系复制"用）。
//  - "code"：引擎不认识、由这个包自己写代码实现的能力（清单 v1，M7-3 起）。每一项在 src/bricks/ 里有一段代码，
//    照填的参数生成派系模块（FactionModule）的一部分：改数（modify）、某件事发生时给东西（afterMove、roundStart）、能力说明。
//    M7-5 起新加的 "code" 项不再写在这个文件里：一项能力一个文件，放在 src/abilities/，登记时加到清单后面（addCatalogItem）。
// 表单照这份清单自动画，服务器照它校验；加积木就是往 CATALOG 里加项。
import type { ByPlayerCount, FactionDef, ResourceBundle, StructureType } from "@aoi/engine/aoi";

// ---------- 一份资源 ----------

/** 记录里"一份资源"能写的几样。书只有"任选颜色"的 */
export const BUNDLE_KEYS = ["coins", "tools", "scholars", "power", "books", "vp", "unlocks", "chronos"] as const;
export type BundleKey = typeof BUNDLE_KEYS[number];
/** 记录里的一份资源：哪样几个。0 的不写 */
export type RecordBundle = Partial<Record<BundleKey, number>>;
/** 每样最多几个；没写的那样不能填 */
export type BundleLimits = Partial<Record<BundleKey, number>>;

export const BUNDLE_LABEL: Record<BundleKey, string> = {
    coins: "金币", tools: "工具", scholars: "学者", power: "能量", books: "书（任选颜色）", vp: "分数", unlocks: "解锁（要开扩展）", chronos: "时间旅行标记（要开扩展）",
};

/** 开局另外多拿的上限（开局不给分数） */
export const START_MAX: BundleLimits = { coins: 10, tools: 5, scholars: 3, power: 8, books: 4, unlocks: 3, chronos: 3 };
/** 能力里"得到一份资源"的上限 */
export const GAIN_MAX: BundleLimits = { coins: 8, tools: 4, scholars: 2, power: 8, books: 3, vp: 6, unlocks: 2, chronos: 2 };
/** pass 时"每座中立建筑得到"的上限：中立建筑可能有好几座，每座给的比一次性的少 */
export const PER_NEUTRAL_MAX: BundleLimits = { coins: 3, tools: 2, power: 4, books: 1, vp: 3, chronos: 1 };
/** "收入时 / pass 时，按数量"每个给的上限（M7-3）：和"每座中立建筑"一样，数量可能很多，每个给的少一点 */
export const PER_COUNT_MAX: BundleLimits = { coins: 3, tools: 2, power: 4, books: 1, vp: 3, chronos: 1 };

/** 记录里的一份资源 → 引擎的写法（书写成"任选颜色的书"） */
export function toEngineBundle(bundle: RecordBundle): ResourceBundle {
    const { books, ...rest } = bundle;
    const out: ResourceBundle = {};
    for (const key of BUNDLE_KEYS) {
        if (key !== "books" && (rest[key] ?? 0) > 0) out[key] = rest[key];
    }
    if ((books ?? 0) > 0) out.books = { gray: books };
    return out;
}

/** 引擎的一份资源 → 记录里的写法。带指定颜色的书、铲子这些记录里写不了的，返回 null */
export function fromEngineBundle(bundle: ResourceBundle): RecordBundle | null {
    const out: RecordBundle = {};
    for (const [key, value] of Object.entries(bundle)) {
        if (value === undefined) continue;
        if (key === "books") {
            const colors = Object.entries(value as Record<string, number>).filter(([, n]) => n > 0);
            if (colors.some(([color]) => color !== "gray")) return null;
            const gray = (value as { gray?: number }).gray ?? 0;
            if (gray > 0) out.books = gray;
        } else if ((BUNDLE_KEYS as readonly string[]).includes(key)) {
            if ((value as number) > 0) out[key as BundleKey] = value as number;
        } else if ((value as number) !== 0) {
            return null;
        }
    }
    return out;
}

// ---------- 参数 ----------

/** 按人数填的数：依次是 2、3、4、5 人局 */
export type ByCountValue = [number, number, number, number];

export type ParamValue = number | boolean | string | RecordBundle | ByCountValue | number[];
export type Params = Record<string, ParamValue>;

/** 一个参数：表单画成什么、能填多大 */
export type ParamSpec =
    | { key: string; label: string; kind: "int"; min: number; max: number; default: number }
    | { key: string; label: string; kind: "bool" }
    | { key: string; label: string; kind: "bundle"; max: BundleLimits }
    | { key: string; label: string; kind: "byCount"; min: number; max: number; default: number }
    /** 从几个里选一个（M7-3）：表单画成下拉框；记录里写选的那个的 value */
    | { key: string; label: string; kind: "pick"; options: readonly { value: string; label: string }[]; default: string }
    /** 多选（M7-4）：min~max 里挑几个整数（规划板上的第几个工坊位）；记录里写从小到大、不重复的数组。至少挑几个由这一项的 check 管 */
    | { key: string; label: string; kind: "multi"; min: number; max: number };

/** 参数的默认值（表单里新加一项时用） */
export function defaultParams(item: CatalogItem): Params {
    const out: Params = {};
    for (const p of item.params) {
        out[p.key] = p.kind === "int" || p.kind === "pick" ? p.default : p.kind === "bool" ? false : p.kind === "bundle" ? {} : p.kind === "multi" ? []
            : [p.default, p.default, p.default, p.default];
    }
    return out;
}

const toByCount = (v: ByCountValue): ByPlayerCount => ({ 2: v[0], 3: v[1], 4: v[2], 5: v[3] });
const fromByCount = (v: ByPlayerCount): ByCountValue => [v[2] ?? 0, v[3] ?? 0, v[4] ?? 0, v[5] ?? 0];

// ---------- 清单 ----------

/** 清单里的一项（两种共有的部分） */
interface ItemBase {
    /** 这一项的名字（记录里写的就是它）。"def" 项的名字就是 FactionDef 里那个字段的名字 */
    key: string;
    /** 表单里放在哪一组：开局、能力 */
    group: "opening" | "ability";
    label: string;
    /** 官方哪个派系有这个能力 */
    from: string;
    params: ParamSpec[];
    /** 这一项单独的要求（参数各自的范围另外查）。不满足返回一句话 */
    check?(params: Params, record: { setup: string | null }): string | null;
    /** 占不占"派系特殊行动"那一个位置（一个派系只能有一项占） */
    usesSpecial?(params: Params): boolean;
    /**
     * 一个派系最多能选几次（M7-4 起；不写是 1 次）。能选好几次的项，sameAs 给出"算同一条"的标记：标记一样的两条不能同时选；
     * order 是规整记录时这几条的先后（填的先后不同也算同一份记录，编号一样）
     */
    repeat?: { max: number; sameAs(params: Params): string; label: string; order(params: Params): number };
    /**
     * 表单里成组出现的参数（M7-4 第 3 步，"从几样里挑一样"的四样）：一开始摆 shown 组，点"再加一样"再摆一组，最多摆完。
     * 只管表单怎么摆，记录里每组的参数都在（没摆出来的是默认值）
     */
    groups?: { keys: readonly (readonly string[])[]; shown: number };
    /** 规整记录时把用不着的参数摆成固定的值（比如"两轨都到顶"不看 N），意思一样的两份记录编号就一样 */
    tidy?(params: Params): Params;
    /** 兼容老存档/历史回放的旧复合积木：照常校验与运行，但不在工坊“添加清单”里展示 */
    legacy?: boolean;
}

/** 引擎会处理的一项：对应数值表的一个字段 */
export interface DefItem extends ItemBase {
    kind: "def";
    key: keyof FactionDef & string;
    /** 填的参数 → 数值表里这个字段的值 */
    toDef(params: Params): unknown;
    /** 数值表里这个字段的值 → 参数；记录里写不了的返回 null */
    fromDef(value: unknown): Params | null;
}

/** 这个包自己写代码实现的一项（M7-3 起）：代码在 src/bricks/ 里，按 key 找 */
export interface CodeItem extends ItemBase {
    kind: "code";
}

export type CatalogItem = DefItem | CodeItem;

/** "得到一份资源"的项：只有一个参数 gain，数值表里直接是一份资源 */
function gainItem(key: DefItem["key"], label: string, from: string): DefItem {
    return {
        kind: "def", key, group: "ability", label, from,
        params: [{ key: "gain", label: "得到", kind: "bundle", max: GAIN_MAX }],
        check: (p) => (Object.keys(p.gain as RecordBundle).length === 0 ? "至少要得到一样东西" : null),
        toDef: (p) => toEngineBundle(p.gain as RecordBundle),
        fromDef: (v) => {
            const gain = fromEngineBundle(v as ResourceBundle);
            return gain === null ? null : { gain };
        },
    };
}

/** 没有参数、只是"有这个能力"的项：数值表里是 true */
function flagItem(key: DefItem["key"], group: DefItem["group"], label: string, from: string, extra: Partial<DefItem> = {}): DefItem {
    return { kind: "def", key, group, label, from, params: [], toDef: () => true, fromDef: (v) => (v === true ? {} : null), ...extra };
}

type City = NonNullable<FactionDef["city"]>;
type Special = NonNullable<FactionDef["special"]>;
type PowerAction = NonNullable<FactionDef["powerAction"]>;
type Tunnel = NonNullable<FactionDef["tunnel"]>;
type BigBuilding = NonNullable<FactionDef["bigBuilding"]>;
type BookAction = NonNullable<FactionDef["bookAction"]>;
type Milestone = NonNullable<FactionDef["milestone"]>;
type BridgeEnd = NonNullable<FactionDef["bridgeEndIncome"]>;

/** 收入看桥两头时，七种建筑的写法顺序和名字 */
const BRIDGE_END_TYPES: readonly [StructureType, string][] = [
    ["workshop", "工坊"], ["guild", "行会"], ["school", "学校"], ["university", "大学"], ["palace", "宫殿"], ["tower", "塔楼"], ["monument", "纪念碑"],
];

/** "再任选学科前进几次"的项（DIY@pyc 的哥布林、航海家）：数值表里直接是次数 */
function levelsItem(key: DefItem["key"], label: string, from: string): DefItem {
    return {
        kind: "def", key, group: "ability", label, from,
        params: [{ key: "levels", label: "几次", kind: "int", min: 1, max: 3, default: 1 }],
        toDef: (p) => p.levels,
        fromDef: (v) => ({ levels: v as number }),
    };
}

// ---------- M7-3 的触发器共用的"效果" ----------

/**
 * 触发器给的东西（效果）：一份资源、几个附楼、任选学科前进几次（每次 1 级）。
 * prefix 写了，参数的名字前面加上它（比如 bridgeGain、bridgeLevels）
 */
function effectParams(prefix = "", label = "", max: BundleLimits = GAIN_MAX, annexes = true): ParamSpec[] {
    const key = (name: string) => (prefix === "" ? name : `${prefix}${name[0].toUpperCase()}${name.slice(1)}`);
    return [
        { key: key("gain"), label: `${label}得到`, kind: "bundle", max },
        ...(annexes ? [{ key: key("annexes"), label: `${label}手上多几个附楼`, kind: "int", min: 0, max: 3, default: 0 } as ParamSpec] : []),
        { key: key("levels"), label: `${label}任选学科前进几次（每次 1 级）`, kind: "int", min: 0, max: 6, default: 0 },
    ];
}

/** 效果是不是什么都没有 */
export function emptyEffect(p: Params, prefix = ""): boolean {
    const key = (name: string) => (prefix === "" ? name : `${prefix}${name[0].toUpperCase()}${name.slice(1)}`);
    return Object.keys((p[key("gain")] ?? {}) as RecordBundle).length === 0 && ((p[key("annexes")] ?? 0) as number) === 0 && ((p[key("levels")] ?? 0) as number) === 0;
}

// ---------- M7-4 的效果 v2 ----------

/**
 * 效果 v2（M7-4 的新积木用）：M7-3 的三样（一份资源、几个附楼、任选学科前进几次），再加三样：
 * 一门学科前进几级、几把免费铲子（行动阶段自己的回合里拿到的可以接着建工坊）、拿一块能力板块。
 * M7-3 的老积木不加这三样：加了参数，已经存在服务器上的派系编号会变
 */
/**
 * "拿一块能力板块"的三种（M7-4 v7）：效果 v2 的那一样、"建出某种建筑时另拿一块"的三格都用这一个下拉框。
 * "plain"：板块照拿、板块自己的效果照给，不拿板块所在那一格的学科和书（引擎决定上的 plain 标记）
 */
export const COMPETENCY_TAKE = [
    { value: "none", label: "不拿" }, { value: "take", label: "拿一块" }, { value: "plain", label: "拿一块，不拿那一格的学科和书" },
] as const;
export type CompetencyTake = typeof COMPETENCY_TAKE[number]["value"];

/** "拿一块能力板块"这一格参数（共用） */
export function competencyParam(key: string, label: string): ParamSpec {
    return { key, label, kind: "pick", options: COMPETENCY_TAKE, default: "none" };
}

export function effect2Params(prefix: string, label: string): ParamSpec[] {
    const key = (name: string) => `${prefix}${name[0].toUpperCase()}${name.slice(1)}`;
    return [
        { key: key("gain"), label: `${label}得到`, kind: "bundle", max: GAIN_MAX },
        { key: key("annexes"), label: `${label}手上多几个附楼`, kind: "int", min: 0, max: 3, default: 0 },
        { key: key("levels"), label: `${label}任选学科前进几次（每次 1 级）`, kind: "int", min: 0, max: 6, default: 0 },
        { key: key("oneLevels"), label: `${label}一门学科前进几级`, kind: "int", min: 0, max: 6, default: 0 },
        { key: key("spades"), label: `${label}几把免费铲子（在自己的回合里拿到的，可以接着建工坊）`, kind: "int", min: 0, max: 3, default: 0 },
        competencyParam(key("competency"), `${label}拿一块能力板块`),
    ];
}

/** 效果 v2 是不是什么都没有 */
export function emptyEffect2(p: Params, prefix: string): boolean {
    const key = (name: string) => `${prefix}${name[0].toUpperCase()}${name.slice(1)}`;
    return emptyEffect(p, prefix) && (p[key("oneLevels")] ?? 0) === 0 && (p[key("spades")] ?? 0) === 0 && (p[key("competency")] ?? "none") === "none";
}

/** "特殊行动：从 n 样里挑一样"最多几样，表单里默认摆几样 */
export const PICK_OPTIONS = ["a", "b", "c", "d"] as const;
export const PICK_OPTIONS_SHOWN = 2;
const PICK_LABEL = ["第一样", "第二样", "第三样", "第四样"];
/** 特殊行动"付出"的上限 */
/** （书不能当代价：付书要说清楚颜色，记录里的书只有"任选颜色"的） */
export const COST_MAX: BundleLimits = { coins: 10, tools: 5, scholars: 2, power: 8, vp: 6 };
/** "手上少的补上"看哪几样：资源、名字 */
export const REFILL_KEYS: readonly [Exclude<BundleKey, "vp" | "unlocks" | "chronos">, string][] = [
    ["coins", "金币"], ["tools", "工具"], ["books", "书（各色加起来）"], ["power", "能量（第 III 区能用的）"], ["scholars", "学者"],
];
/**
 * "第一次达成时"的条件（M7-4）。min~max 是 N 能填的范围（max 0 是不用填 N）。
 * 建筑数版图上自己的，中立的也算；城市数地图上自己的城市；附楼数版图上的
 */
export const REACH_WHAT = [
    { value: "workshop", label: "版图上自己的工坊有 N 座", min: 2, max: 9, short: "工坊 N 座" },
    { value: "guild", label: "行会有 N 座", min: 1, max: 4, short: "行会 N 座" },
    { value: "school", label: "学校有 N 座", min: 1, max: 3, short: "学校 N 座" },
    { value: "university", label: "大学有 N 座", min: 1, max: 1, short: "大学" },
    { value: "palace", label: "宫殿有 N 座", min: 1, max: 1, short: "宫殿" },
    { value: "big", label: "宫殿、大学加起来有 N 座", min: 1, max: 2, short: "宫殿大学 N 座" },
    { value: "anyScience", label: "有一门学科到 N 级", min: 3, max: 12, short: "学科 N 级" },
    { value: "allScience", label: "四门学科都到 N 级", min: 1, max: 8, short: "四门 N 级" },
    { value: "sailing", label: "航行轨到 N 级", min: 1, max: 3, short: "航行 N 级" },
    { value: "terraforming", label: "改造轨到 N 级", min: 1, max: 2, short: "改造 N 级" },
    { value: "tracksTop", label: "航行轨、改造轨都到顶", min: 0, max: 0, short: "两轨到顶" },
    { value: "city", label: "城市有 N 座", min: 1, max: 7, short: "城市 N 座" },
    { value: "annex", label: "附楼有 N 个", min: 1, max: 8, short: "附楼 N 个" },
] as const;
/** "第一次达成时"一个派系最多选几条 */
export const REACH_MAX = 8;
/** "第一次达成时"的一条记成什么（玩家数据里记着拿过哪几条；同一个条件不能写两条） */
export function reachKey(what: string, n: number): string {
    return REACH_WHAT.find((o) => o.value === what)?.max === 0 ? what : `${what}:${n}`;
}
/** "第一次达成时"的一条写成短的（玩家卡片上用）："工坊 5 座" */
export function reachShort(what: string, n: number): string {
    return (REACH_WHAT.find((o) => o.value === what)?.short ?? what).replace("N", String(n));
}
/** "第一次达成时"的一条写成话："版图上自己的工坊有 5 座" */
export function reachLabel(what: string, n: number): string {
    return (REACH_WHAT.find((o) => o.value === what)?.label ?? what).replace("N", String(n));
}
/** "建出某种建筑时另拿一块能力板块"看哪几种 */
export const BUILD_COMPETENCY_TYPES: readonly ["school" | "palace" | "university", string][] = [["school", "学校"], ["palace", "宫殿"], ["university", "大学"]];

/** "宫殿从哪种建筑升"能选的（官方是行会，不用选） */
export const PALACE_FROM = [{ value: "school", label: "学校" }] as const;

/** "按数量"能数的几样 */
export const COUNT_WHAT = [
    { value: "annex", label: "附楼" }, { value: "guild", label: "行会" }, { value: "school", label: "学校" }, { value: "city", label: "城市" },
] as const;
/** "升轨时"是哪条轨 */
export const TRACK_WHICH = [
    { value: "both", label: "航行轨、改造轨都算" }, { value: "sailing", label: "航行轨" }, { value: "terraforming", label: "改造轨" },
] as const;
/** "建造 / 升级时"是哪一种 */
export const BUILD_WHEN = [
    { value: "both", label: "建造、升级都算" }, { value: "build", label: "建造" }, { value: "upgrade", label: "升级" },
] as const;
/** "建造 / 升级时"是哪种建筑（升级看升成的那种） */
export const BUILD_TYPE = [
    { value: "any", label: "任意建筑" }, { value: "workshop", label: "工坊" }, { value: "guild", label: "行会" },
    { value: "school", label: "学校" }, { value: "university", label: "大学" }, { value: "palace", label: "宫殿" },
] as const;

/** 官方的建筑能量值（"建筑能量值"这一项的默认值；测试对着引擎的 STRUCTURE_POWER 查过） */
export const OFFICIAL_POWER = { workshop: 1, guild: 2, school: 2, university: 3, palace: 3 } as const;
/** "建筑能量值"这一项能改的五种建筑，和它们的名字 */
export const POWER_TYPES: readonly [keyof typeof OFFICIAL_POWER, string][] = [
    ["workshop", "工坊"], ["guild", "行会"], ["school", "学校"], ["university", "大学"], ["palace", "宫殿"],
];

/**
 * 清单 v1（v0 加上 M7-3 的代码积木）。顺序就是表单里、记录里的顺序。
 * 新项插在相关的旧项旁边，旧项之间的先后不变：记录的编号照这个顺序排能力算出来，所以以前存的派系编号不变
 */
export const CATALOG: readonly CatalogItem[] = [
    flagItem("setupBridge", "opening", "开局所有人放完以后，免费建一座桥", "河流守卫"),
    gainItem("income", "每轮收入另外得到", "奥马尔"),
    gainItem("incomePerBridge", "收入时，版图上自己的每座桥得到", "河流守卫"),
    {
        kind: "def", key: "bridgeEndIncome", group: "ability", label: "收入时，自己的每座桥（白桥也算）两头格子上的建筑，不管是谁的，每一种只算一次", from: "河流守卫（DIY@pyc）",
        params: BRIDGE_END_TYPES.flatMap(([type, name]): ParamSpec[] => [
            { key: type, label: `${name}：得到`, kind: "bundle", max: GAIN_MAX },
            { key: `${type}Levels`, label: `${name}：任选学科前进几次（每次 1 级）`, kind: "int", min: 0, max: 2, default: 0 },
        ]),
        check: (p) => (BRIDGE_END_TYPES.some(([t]) => Object.keys(p[t] as RecordBundle).length > 0 || (p[`${t}Levels`] as number) > 0) ? null : "至少要有一种建筑给东西"),
        toDef: (p): BridgeEnd => {
            const out: BridgeEnd = {};
            for (const [t] of BRIDGE_END_TYPES) {
                const gain = p[t] as RecordBundle;
                const levels = p[`${t}Levels`] as number;
                if (Object.keys(gain).length === 0 && levels === 0) continue;
                out[t] = { ...(Object.keys(gain).length > 0 ? { gain: toEngineBundle(gain) } : {}), ...(levels > 0 ? { levels } : {}) };
            }
            return out;
        },
        fromDef: (v) => {
            const ends = v as BridgeEnd;
            const out: Params = {};
            for (const [t] of BRIDGE_END_TYPES) {
                const gain = ends[t]?.gain === undefined ? {} : fromEngineBundle(ends[t]!.gain!);
                if (gain === null) return null;
                out[t] = gain;
                out[`${t}Levels`] = ends[t]?.levels ?? 0;
            }
            return Object.keys(ends).every((t) => BRIDGE_END_TYPES.some(([x]) => x === t)) ? out : null;
        },
    },
    {
        kind: "code", key: "incomePer", group: "ability", label: "收入时，按数量：版图上自己的每个……得到", from: "狸猫族（DIY）",
        params: [
            { key: "what", label: "数什么", kind: "pick", options: COUNT_WHAT, default: "annex" },
            { key: "gain", label: "每个得到", kind: "bundle", max: PER_COUNT_MAX },
        ],
        check: (p) => (Object.keys(p.gain as RecordBundle).length === 0 ? "至少要得到一样东西" : null),
    },
    gainItem("perSpade", "每用 1 把铲子改造得到", "哥布林"),
    levelsItem("perSpadeLevels", "每用 1 把铲子改造，再任选学科前进几次（每次 1 级）", "哥布林（DIY@pyc）"),
    gainItem("riverWorkshop", "在河边建工坊得到", "航海家"),
    levelsItem("riverWorkshopLevels", "在河边建工坊，再任选学科前进几次（每次 1 级）", "航海家（DIY@pyc）"),
    {
        kind: "code", key: "trackStep", group: "ability", label: "航行轨 / 改造轨每前进 1 格（不花钱的也算；开局的航行不算）", from: "科学家（DIY）",
        params: [{ key: "track", label: "哪条轨", kind: "pick", options: TRACK_WHICH, default: "both" }, ...effectParams()],
        check: (p) => (emptyEffect(p) ? "至少要有一样效果" : null),
    },
    {
        kind: "code", key: "buildExtra", group: "ability", label: "建造 / 升级时（开局摆放不算；每次建造或升级只给一次）", from: "异教徒（DIY）",
        params: [
            { key: "when", label: "什么时候", kind: "pick", options: BUILD_WHEN, default: "both" },
            { key: "type", label: "哪种建筑", kind: "pick", options: BUILD_TYPE, default: "any" },
            { key: "nearOthers", label: "只在直接相邻（挨着或有桥连着）的格子上有别的玩家的建筑时", kind: "bool" },
            { key: "first", label: "第一样：得到", kind: "bundle", max: GAIN_MAX },
            { key: "firstLevels", label: "第一样：任选学科前进几次（每次 1 级）", kind: "int", min: 0, max: 3, default: 0 },
            { key: "second", label: "第二样（空着就直接给第一样，填了就二选一）：得到", kind: "bundle", max: GAIN_MAX },
            { key: "secondLevels", label: "第二样：任选学科前进几次（每次 1 级）", kind: "int", min: 0, max: 3, default: 0 },
        ],
        check: (p) => {
            if (Object.keys(p.first as RecordBundle).length === 0 && (p.firstLevels as number) === 0) return "第一样至少要有一样东西";
            return null;
        },
    },
    // ---- M7-3：改数的代码积木（修正项），代码在 src/bricks/modifiers.ts ----
    {
        kind: "code", key: "buildingPower", group: "ability",
        label: "建筑能量值：自己的每种建筑各算几点（中立的也算，带附楼的再 +1）；组城、吸能、按能量值算分的板块都用这个数", from: "野牛族（DIY）",
        params: POWER_TYPES.map(([type, name]): ParamSpec => ({ key: type, label: name, kind: "int", min: 1, max: 4, default: OFFICIAL_POWER[type] })),
        check: (p) => (POWER_TYPES.some(([type]) => p[type] !== OFFICIAL_POWER[type]) ? null : "至少要有一种建筑和官方的不一样"),
    },
    {
        kind: "code", key: "cityMin", group: "ability",
        label: "组成城市最少要几座建筑（能量值的要求不变；和宫殿板块 8 的 DIY 版不叠加，取小的）", from: "野牛族、深海领主（DIY）",
        params: [{ key: "n", label: "几座", kind: "int", min: 2, max: 3, default: 3 }],
    },
    {
        kind: "code", key: "cityBridges", group: "ability", label: "组成城市时，连着这组建筑的每座自己的桥", from: "河精灵（DIY）",
        params: [
            { key: "count", label: "算几座建筑", kind: "int", min: 0, max: 1, default: 1 },
            { key: "power", label: "算几点能量值", kind: "int", min: 0, max: 2, default: 1 },
        ],
        check: (p) => ((p.count as number) > 0 || (p.power as number) > 0 ? null : "至少要算一样"),
    },
    {
        kind: "def", key: "city", group: "ability", label: "组成城市时", from: "猫人族、蜥蜴、城市规划师",
        params: [
            { key: "levels", label: "任选学科前进几次（每次 1 级）", kind: "int", min: 0, max: 6, default: 0 },
            { key: "books", label: "得几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "power", label: "得几点能量", kind: "int", min: 0, max: 8, default: 0 },
            { key: "spadeAndWorkshop", label: "再来一次带 1 把免费铲子的改造，并免费建一座工坊", kind: "bool" },
            { key: "freeGuild", label: "可以免费把一座工坊升成行会", kind: "bool" },
            { key: "schoolGuildVp", label: "也可以改成把一座学校降成行会，得几分（0 是不能）", kind: "int", min: 0, max: 5, default: 0 },
        ],
        check: (p) => {
            if ((p.schoolGuildVp as number) > 0 && p.freeGuild !== true) return "“学校降成行会”是“工坊升成行会”的另一种选法，要先勾上后者";
            const any = (p.levels as number) > 0 || (p.books as number) > 0 || (p.power as number) > 0 || p.spadeAndWorkshop === true || p.freeGuild === true;
            return any ? null : "至少要有一样效果";
        },
        toDef: (p): City => ({
            ...((p.levels as number) > 0 ? { levels: p.levels as number } : {}),
            ...((p.books as number) > 0 ? { books: p.books as number } : {}),
            ...((p.power as number) > 0 ? { power: p.power as number } : {}),
            ...(p.spadeAndWorkshop === true ? { spadeAndWorkshop: true } : {}),
            ...(p.freeGuild === true ? { freeGuild: true } : {}),
            ...((p.schoolGuildVp as number) > 0 ? { schoolGuildVp: p.schoolGuildVp as number } : {}),
        }),
        fromDef: (v) => {
            const c = v as City;
            return {
                levels: c.levels ?? 0, books: c.books ?? 0, power: c.power ?? 0,
                spadeAndWorkshop: c.spadeAndWorkshop === true, freeGuild: c.freeGuild === true, schoolGuildVp: c.schoolGuildVp ?? 0,
            };
        },
    },
    // 12-15：蜥蜴（DIY@洛瑞）组城的二选一。单独一项，不往上面"组成城市时"里加参数（加了参数，已经存在服务器上的派系编号会变）
    flagItem("cityHomeWorkshop", "ability",
        "组成城市时，可以把一座工坊放到任意一个空的家园地形格上（不用在可达范围内，不能改造，不花钱，可以不放）。上面“组成城市时”里也勾了“免费铲子的改造并免费建工坊”的话是二选一：用了铲子就不能这样放",
        "蜥蜴（DIY@洛瑞）"),
    {
        kind: "code", key: "cityExtra", group: "ability", label: "组成城市时，另外得到（和上面那项“组成城市时”可以一起选）", from: "狸猫族、深海领主、河精灵（DIY）",
        params: [
            ...effectParams(),
            { key: "competency", label: "拿一块能力板块", kind: "bool" },
            { key: "competencyVp", label: "拿能力板块要花几分（0 是白拿；要花分的可以不换，分不够不能换）", kind: "int", min: 0, max: 6, default: 0 },
            ...effectParams("bridge", "城里每座自己的桥：", GAIN_MAX, false),
        ],
        check: (p) => {
            if ((p.competencyVp as number) > 0 && p.competency !== true) return "要先勾上“拿一块能力板块”，才能填花几分";
            return emptyEffect(p) && p.competency !== true && emptyEffect(p, "bridge") ? "至少要有一样效果" : null;
        },
    },
    {
        kind: "def", key: "milestone", group: "ability", label: "版图上自己的建筑（中立的也算）能量值合计（附楼 +1）第一次到达或越过 N 的每个倍数时", from: "猫人族、蜥蜴、城市规划师（DIY@pyc）",
        params: [
            { key: "every", label: "N（每几点）", kind: "int", min: 4, max: 14, default: 7 },
            { key: "levels", label: "任选学科前进几次（每次 1 级）", kind: "int", min: 0, max: 6, default: 0 },
            { key: "books", label: "得几本任选颜色的书", kind: "int", min: 0, max: 3, default: 0 },
            { key: "power", label: "得几点能量", kind: "int", min: 0, max: 8, default: 0 },
            { key: "spadeAndWorkshop", label: "再来一次带 1 把免费铲子的改造，并免费建一座工坊（可以不在同一格）", kind: "bool" },
            { key: "reach", label: "这一次铲子和工坊的可达范围再 +几", kind: "int", min: 0, max: 2, default: 0 },
            { key: "freeGuild", label: "可以免费把一座工坊升成行会", kind: "bool" },
            { key: "schoolGuild", label: "也可以改成把一座学校降成行会", kind: "bool" },
            { key: "schoolGuildVp", label: "学校降成行会时得几分", kind: "int", min: 0, max: 5, default: 0 },
        ],
        check: (p) => {
            if (p.schoolGuild === true && p.freeGuild !== true) return "“学校降成行会”是“工坊升成行会”的另一种选法，要先勾上后者";
            if ((p.schoolGuildVp as number) > 0 && p.schoolGuild !== true) return "要先勾上“学校降成行会”，才能填降学校得几分";
            if ((p.reach as number) > 0 && p.spadeAndWorkshop !== true) return "要先勾上“免费铲子和免费工坊”，才能填范围";
            const any = (p.levels as number) > 0 || (p.books as number) > 0 || (p.power as number) > 0 || p.spadeAndWorkshop === true || p.freeGuild === true;
            return any ? null : "至少要有一样效果";
        },
        toDef: (p): Milestone => ({
            every: p.every as number,
            reward: {
                ...((p.levels as number) > 0 ? { levels: p.levels as number } : {}),
                ...((p.books as number) > 0 ? { books: p.books as number } : {}),
                ...((p.power as number) > 0 ? { power: p.power as number } : {}),
                ...(p.spadeAndWorkshop === true ? { spadeAndWorkshop: true } : {}),
                ...((p.reach as number) > 0 ? { reach: p.reach as number } : {}),
                ...(p.freeGuild === true ? { freeGuild: true } : {}),
                // 和"组成城市时"不一样：降学校可以不得分（城市规划师 pyc），所以有没有这个选法单独一个勾
                ...(p.schoolGuild === true ? { schoolGuildVp: p.schoolGuildVp as number } : {}),
            },
        }),
        fromDef: (v) => {
            const { every, reward: r } = v as Milestone;
            return {
                every, levels: r.levels ?? 0, books: r.books ?? 0, power: r.power ?? 0, spadeAndWorkshop: r.spadeAndWorkshop === true, reach: r.reach ?? 0,
                freeGuild: r.freeGuild === true, schoolGuild: r.schoolGuildVp !== undefined, schoolGuildVp: r.schoolGuildVp ?? 0,
            };
        },
    },
    flagItem("competencyBook", "ability", "拿能力板块时，多拿 1 本那一列学科的书", "哲学家"),
    {
        kind: "code", key: "competencyExtra", group: "ability", label: "拿能力板块时（不管从哪来），另外得到", from: "树精族（DIY）",
        params: effectParams(),
        check: (p) => (emptyEffect(p) ? "至少要有一样效果" : null),
    },
    {
        kind: "def", key: "special", group: "ability", label: "派系特殊行动（每轮一次）：得到", from: "哲学家、通灵者",
        params: [
            { key: "gain", label: "得到", kind: "bundle", max: GAIN_MAX },
            { key: "freeAction", label: "不算主行动（做完还能做主行动）", kind: "bool" },
        ],
        check: (p) => (Object.keys(p.gain as RecordBundle).length === 0 ? "至少要得到一样东西" : null),
        usesSpecial: () => true,
        toDef: (p): Special => ({ gain: toEngineBundle(p.gain as RecordBundle), ...(p.freeAction === true ? { freeAction: true } : {}) }),
        fromDef: (v) => {
            const s = v as Special;
            const gain = fromEngineBundle(s.gain);
            return gain === null ? null : { gain, freeAction: s.freeAction === true };
        },
    },
    {
        kind: "def", key: "powerAction", group: "ability", label: "做能量行动时", from: "魔术师",
        params: [
            { key: "discount", label: "少花几点能量", kind: "int", min: 0, max: 3, default: 1 },
            { key: "vp", label: "得几分", kind: "byCount", min: 0, max: 6, default: 0 },
            { key: "anyOccupied", label: "派系特殊行动（每轮一次）：可以做一个这轮已经有人做过的能量行动", kind: "bool" },
        ],
        check: (p) => ((p.discount as number) > 0 || (p.vp as ByCountValue).some((n) => n > 0) || p.anyOccupied === true ? null : "至少要有一样效果"),
        usesSpecial: (p) => p.anyOccupied === true,
        toDef: (p): PowerAction => ({ discount: p.discount as number, vp: toByCount(p.vp as ByCountValue), ...(p.anyOccupied === true ? { anyOccupied: true } : {}) }),
        fromDef: (v) => {
            const a = v as PowerAction;
            return { discount: a.discount, vp: fromByCount(a.vp), anyOccupied: a.anyOccupied === true };
        },
    },
    flagItem("powerActionCoins", "ability", "做能量行动可以改用金币付（付的金币和要花的能量一样多，不能一半一半）", "通灵者（DIY@pyc）"),
    {
        kind: "def", key: "scienceBonusAction", group: "ability", label: "派系特殊行动（每轮一次，算主行动）：立刻拿这一轮回合计分板块上的学科奖励（第 6 轮从第 1~5 轮里任选一份）；轮末不再拿", from: "圣者（DIY@pyc）",
        params: [{ key: "levels", label: "学科等级当作高几级", kind: "int", min: 0, max: 6, default: 4 }],
        usesSpecial: () => true,
        toDef: (p) => ({ levels: p.levels as number }),
        fromDef: (v) => ({ levels: (v as NonNullable<FactionDef["scienceBonusAction"]>).levels }),
    },
    {
        kind: "def", key: "scienceBonusLevels", group: "ability", label: "轮末学科奖励时，学科等级当作高几级", from: "圣者",
        params: [{ key: "levels", label: "高几级", kind: "int", min: 1, max: 6, default: 3 }],
        toDef: (p) => p.levels,
        fromDef: (v) => ({ levels: v as number }),
    },
    {
        kind: "def", key: "tunnel", group: "ability", label: "挖隧道：改造并建造时可以越过一格", from: "鼹鼠",
        params: [
            { key: "tools", label: "付几个工具", kind: "int", min: 0, max: 3, default: 1 },
            { key: "vp", label: "得几分", kind: "byCount", min: 0, max: 8, default: 4 },
            { key: "levels", label: "再任选学科前进几次（每次 1 级）", kind: "int", min: 0, max: 3, default: 0 },
        ],
        toDef: (p): Tunnel => ({ tools: p.tools as number, vp: toByCount(p.vp as ByCountValue), levels: p.levels as number }),
        fromDef: (v) => {
            const t = v as Tunnel;
            return { tools: t.tools, vp: fromByCount(t.vp), levels: t.levels };
        },
    },
    flagItem("toolBridge", "ability", "主行动：付 1 工具建一座桥，桥可以跨过陆地格", "鼹鼠"),
    {
        kind: "def", key: "sailingBonus", group: "ability", label: "航行值一直 +N（够不够得着、终局最大区域都算；航行轨上的标记不动）", from: "僧侣（DIY@pyc）",
        params: [{ key: "n", label: "N", kind: "int", min: 1, max: 2, default: 1 }],
        toDef: (p) => p.n,
        fromDef: (v) => ({ n: v as number }),
    },
    flagItem("allWorkshopsCompetency", "ability", "版图上第一次有 9 座工坊时（中立工坊也算），拿一块能力板块", "僧侣（DIY@洛瑞）"),
    flagItem("swapTowerOnUniversity", "ability", "建出大学时，可以把自己的一座行会和一座塔楼对调位置", "奥马尔（DIY@洛瑞）", {
        check: (_p, record) => (record.setup === "tower" ? null : "要先把开局变体选成“多放一座中立塔楼”，不然没有塔楼可以对调"),
    }),
    {
        kind: "def", key: "passPerNeutral", group: "ability", label: "pass 时，自己的每座中立建筑从两样里挑一样（可以一部分拿这样、一部分拿那样）", from: "奥马尔（DIY@pyc）",
        params: [
            { key: "first", label: "第一样", kind: "bundle", max: PER_NEUTRAL_MAX },
            { key: "second", label: "第二样", kind: "bundle", max: PER_NEUTRAL_MAX },
        ],
        check: (p) => (Object.keys(p.first as RecordBundle).length > 0 && Object.keys(p.second as RecordBundle).length > 0 ? null : "两样都要填"),
        toDef: (p) => [toEngineBundle(p.first as RecordBundle), toEngineBundle(p.second as RecordBundle)],
        fromDef: (v) => {
            const [a, b] = v as NonNullable<FactionDef["passPerNeutral"]>;
            const first = fromEngineBundle(a), second = fromEngineBundle(b);
            return first === null || second === null ? null : { first, second };
        },
    },
    {
        kind: "code", key: "passPer", group: "ability", label: "pass 时，按数量：版图上自己的每个……从两样里挑一样（可以一部分拿这样、一部分拿那样）", from: "树精族（DIY）",
        params: [
            { key: "what", label: "数什么", kind: "pick", options: COUNT_WHAT, default: "annex" },
            { key: "first", label: "第一样", kind: "bundle", max: PER_COUNT_MAX },
            { key: "second", label: "第二样（空着就直接给第一样）", kind: "bundle", max: PER_COUNT_MAX },
        ],
        check: (p) => (Object.keys(p.first as RecordBundle).length === 0 ? "第一样要填" : null),
    },
    {
        kind: "def", key: "bigBuilding", group: "ability", label: "每建成一座宫殿或大学", from: "贵族",
        params: [
            { key: "gain", label: "得到", kind: "bundle", max: GAIN_MAX },
            { key: "spades", label: "再来一次带几把免费铲子的改造并建造", kind: "byCount", min: 0, max: 4, default: 0 },
        ],
        // 开局变体是"只放一座大学"时，开局放的那座也算"建成一座大学"，铲子照给，但只能改造：
        // 不在自己回合里拿到的铲子，引擎统一不让顺带建工坊（move.ts 的 terraformOnly）
        check: (p) => (Object.keys(p.gain as RecordBundle).length > 0 || (p.spades as ByCountValue).some((n) => n > 0) ? null : "至少要有一样效果"),
        toDef: (p): BigBuilding => ({ gain: toEngineBundle(p.gain as RecordBundle), spades: toByCount(p.spades as ByCountValue) }),
        fromDef: (v) => {
            const b = v as BigBuilding;
            const gain = fromEngineBundle(b.gain);
            return gain === null ? null : { gain, spades: fromByCount(b.spades) };
        },
    },
    {
        kind: "def", key: "bookAction", group: "ability", label: "每做一次书本行动", from: "机械人",
        params: [
            { key: "vp", label: "得几分", kind: "int", min: 0, max: 5, default: 0 },
            { key: "levels", label: "任选学科前进几次（每次 1 级）", kind: "int", min: 0, max: 3, default: 0 },
            { key: "perBook", label: "按付的书数翻倍：付 X 本就得 X 倍的分，并且选一门学科前进 X 倍的级数", kind: "bool" },
        ],
        check: (p) => ((p.vp as number) > 0 || (p.levels as number) > 0 ? null : "至少要有一样效果"),
        toDef: (p): BookAction => ({ vp: p.vp as number, levels: p.levels as number, ...(p.perBook === true ? { perBook: true } : {}) }),
        fromDef: (v) => {
            const b = v as BookAction;
            return { vp: b.vp, levels: b.levels, perBook: b.perBook === true };
        },
    },
    flagItem("occupiedActions", "ability", "派系特殊行动（每轮一次）：做一个这轮已经有人做过的书本行动或能量行动", "机械人（DIY@洛瑞）", { usesSpecial: () => true }),
    // ---- M7-4：特殊行动、修正项，代码在 src/bricks/special.ts、src/bricks/modifiers.ts ----
    {
        kind: "code", key: "specialPick", group: "ability",
        label: "派系特殊行动（每轮一次）：付出……，从几样里挑一样", from: "圣禽族（DIY）",
        params: [
            { key: "cost", label: "付出（可以不付）", kind: "bundle", max: COST_MAX },
            ...PICK_OPTIONS.flatMap((prefix, i) => effect2Params(prefix, `${PICK_LABEL[i]}：`)),
            { key: "free", label: "不算主行动（自由行动）", kind: "bool" },
        ],
        check: (p) => (PICK_OPTIONS.some((prefix) => !emptyEffect2(p, prefix)) ? null : "至少要填一样"),
        usesSpecial: () => true,
        groups: { keys: PICK_OPTIONS.map((prefix) => effect2Params(prefix, "").map((spec) => spec.key)), shown: PICK_OPTIONS_SHOWN },
    },
    {
        kind: "code", key: "specialRefill", group: "ability",
        label: "派系特殊行动（每轮一次）：手上少的补上（每样不多于几个时，补几个；对不上的不补）", from: "魔盗者（DIY）",
        params: [
            ...REFILL_KEYS.flatMap(([k, name]): ParamSpec[] => [
                { key: `${k}At`, label: `${name}不多于几个时`, kind: "int", min: 0, max: 10, default: 0 },
                { key: `${k}Gain`, label: `${name}补几个（0 是不看这一样）`, kind: "int", min: 0, max: 5, default: 0 },
            ]),
            { key: "free", label: "不算主行动（自由行动）", kind: "bool" },
        ],
        check: (p) => (REFILL_KEYS.some(([k]) => (p[`${k}Gain`] as number) > 0) ? null : "至少要补一样"),
        usesSpecial: () => true,
    },
    {
        kind: "code", key: "palaceFrom", group: "ability",
        label: "宫殿从别的建筑升（不再从行会升；费用照旧 4 工具 6 金币）", from: "造物师（DIY）",
        params: [{ key: "from", label: "从哪种建筑升", kind: "pick", options: PALACE_FROM, default: "school" }],
    },
    {
        kind: "code", key: "firstReach", group: "ability",
        label: "第一次达成时，一次性得到（可以选好几条）", from: "战略家（DIY）",
        params: [
            { key: "what", label: "条件", kind: "pick", options: REACH_WHAT, default: "workshop" },
            { key: "n", label: "N", kind: "int", min: 1, max: 12, default: 2 },
            ...effect2Params("get", "得到："),
        ],
        check: (p) => {
            const what = REACH_WHAT.find((o) => o.value === p.what)!;
            if (what.max > 0 && ((p.n as number) < what.min || (p.n as number) > what.max)) {
                return `“${what.label.replace("N", "几")}”的 N 要填 ${what.min}~${what.max}`;
            }
            return emptyEffect2(p, "get") ? "至少要得到一样东西" : null;
        },
        // "航行轨、改造轨都到顶"不看 N：规整成 1
        tidy: (p) => (REACH_WHAT.find((o) => o.value === p.what)?.max === 0 ? { ...p, n: 1 } : p),
        repeat: {
            max: REACH_MAX, label: "同一个条件",
            sameAs: (p) => reachKey(p.what as string, p.n as number),
            // 按条件在清单里的先后、再按 N 排
            order: (p) => REACH_WHAT.findIndex((o) => o.value === p.what) * 100 + (p.n as number),
        },
    },
    {
        kind: "code", key: "buildCompetency", group: "ability",
        label: "建出某种建筑时，另外拿一块能力板块", from: "混沌法师（DIY）",
        params: BUILD_COMPETENCY_TYPES.map(([type, name]) => competencyParam(type, `建出${name}时`)),
        check: (p) => (BUILD_COMPETENCY_TYPES.some(([type]) => p[type] !== "none") ? null : "至少要有一种建筑另拿一块"),
    },
    {
        kind: "code", key: "workshopSlots", group: "ability",
        label: "规划板上的工坊位：工坊从这几个位置建出去、放回来时得到", from: "魔骑士（DIY）",
        params: [
            { key: "slots", label: "哪几个位置（从左往右数）", kind: "multi", min: 1, max: 9 },
            ...effect2Params("out", "建出去时："),
            ...effect2Params("back", "放回来时："),
        ],
        check: (p) => ((p.slots as number[]).length === 0 ? "至少要选一个位置"
            : emptyEffect2(p, "out") && emptyEffect2(p, "back") ? "建出去、放回来至少要有一样得到东西" : null),
    },
];

// ---------- 分类（12-10）：派系工坊里按"什么时候生效"分组列能力 ----------

/** 分类，按表单里的顺序 */
export const ABILITY_CATEGORIES = [
    { key: "opening", label: "开局" },
    { key: "income", label: "收入时" },
    { key: "build", label: "改造、建造、升级时" },
    { key: "city", label: "组成城市" },
    { key: "power", label: "建筑能量值" },
    { key: "competency", label: "拿能力板块时" },
    { key: "track", label: "航行、升轨" },
    { key: "science", label: "学科" },
    { key: "reach", label: "第一次达成时" },
    { key: "action", label: "行动（特殊行动、能量行动、书本行动）" },
    { key: "pass", label: "pass 和轮末" },
] as const;
export type CategoryKey = typeof ABILITY_CATEGORIES[number]["key"];

/** 清单里每一项归哪一类。新加的项要在这里写上（测试会查） */
const ITEM_CATEGORY: Record<string, CategoryKey> = {
    setupBridge: "opening",
    income: "income", incomePerBridge: "income", bridgeEndIncome: "income", incomePer: "income",
    perSpade: "build", perSpadeLevels: "build", riverWorkshop: "build", riverWorkshopLevels: "build", buildExtra: "build",
    bigBuilding: "build", allWorkshopsCompetency: "build", swapTowerOnUniversity: "build", tunnel: "build",
    cityMin: "city", cityBridges: "city", city: "city", cityHomeWorkshop: "city", cityExtra: "city",
    buildingPower: "power", milestone: "power",
    competencyBook: "competency", competencyExtra: "competency",
    trackStep: "track", sailingBonus: "track",
    special: "action", powerAction: "action", powerActionCoins: "action", scienceBonusAction: "action", bookAction: "action",
    occupiedActions: "action", toolBridge: "action", specialPick: "action", specialRefill: "action",
    palaceFrom: "build", buildCompetency: "build", workshopSlots: "build",
    firstReach: "reach",
    passPerNeutral: "pass", passPer: "pass", scienceBonusLevels: "pass",
};

/** 一项归哪一类；没写的算"行动"（测试保证每一项都写了） */
export function categoryOf(item: Pick<CatalogItem, "key">): CategoryKey {
    return ITEM_CATEGORY[item.key] ?? "action";
}

/** 按名字找清单里的一项 */
export function catalogItem(key: string): CatalogItem | undefined {
    return CATALOG.find((item) => item.key === key);
}

/** 写在这个文件里的项有几个（v0~v2）。后面登记进来的（能力文件）排在它们后面 */
const BUILT_IN = CATALOG.length;

/**
 * 登记一项能力文件里的能力（M7-5）：加到清单后面，记下它归哪一类。
 * 同一个名字再登记一次是换成新的（开发时改了文件重新加载、试跑的能力换新版）；和这个文件里写的项重名不行。
 * 登记进来的项按名字排：加一个新文件，原来几项之间的先后不变（规整记录、算编号要用清单的顺序）
 */
export function addCatalogItem(item: CodeItem, category: CategoryKey): void {
    const list = CATALOG as CatalogItem[];
    const at = list.findIndex((i) => i.key === item.key);
    if (at >= 0 && at < BUILT_IN) throw new Error(`清单里已经有“${item.key}”这一项`);
    if (at >= 0) list.splice(at, 1);
    const after = list.findIndex((i, index) => index >= BUILT_IN && i.key > item.key);
    list.splice(after < 0 ? list.length : after, 0, item);
    ITEM_CATEGORY[item.key] = category;
}

/**
 * 把登记进来的一项拿掉（M7-5 第 4 步：网页上试跑的能力删掉时用）。写在这个文件里的项（v0~v2）拿不掉。
 * 拿掉了返回 true
 */
export function removeCatalogItem(key: string): boolean {
    const list = CATALOG as CatalogItem[];
    const at = list.findIndex((i) => i.key === key);
    // 没找到（-1）也在这里挡住
    if (at < BUILT_IN) return false;
    list.splice(at, 1);
    delete ITEM_CATEGORY[key];
    return true;
}

// ---------- 开局 ----------

/**
 * 开局变体：只能选一个。null 是没有。前三个引擎自己会处理（写进数值表的 setup）；
 * "palace" 是这个包写的代码（src/bricks/palaceStart.ts，M7-3）；"lateWorkshop"、"lateUniversity"、"guildSwap" 是开局摆放单（src/bricks/setupPieces.ts，M7-4）
 */
export const SETUP_VARIANTS = ["tower", "university", "competency", "palace", "lateWorkshop", "lateUniversity", "guildSwap", "guildStart", "stackedWorkshop"] as const;
export type SetupVariant = typeof SETUP_VARIANTS[number];
/** 引擎自己会处理的开局变体 */
export type EngineSetupVariant = NonNullable<FactionDef["setup"]>;
export const ENGINE_SETUP_VARIANTS: readonly EngineSetupVariant[] = ["tower", "university", "competency"];
export const SETUP_VARIANT_LABEL: Record<SetupVariant, string> = {
    tower: "多放一座中立塔楼（奥马尔）",
    university: "不放工坊，只放一座大学（僧侣）",
    competency: "开局选一块能力板块（发明家）",
    palace: "不放工坊，所有人放完以后放一座宫殿（熔岩族）",
    lateWorkshop: "少放 1 座工坊，所有人放完以后再放（混沌法师）",
    lateUniversity: "不放工坊，所有人放完以后再放 1 座大学（武僧）",
    stackedWorkshop: "少放 1 座工坊，所有人放完以后挑 1 格原生地形格放 2 座工坊（双筑人）",
    guildSwap: "开局的两座工坊里，一座换成行会（哪一圈放行会自己挑；圣禽族）",
    guildStart: "开局不放工坊，两座都放行会（蝶精灵）",
};

/** 开局几项数的上限 */
export const OPENING_LIMITS = {
    /** 每门学科开局最高几级 */
    science: 5,
    /** 开局任选学科最多几次 */
    scienceChoices: 4,
    /** 开局最多几个附楼 */
    annexes: 3,
} as const;
