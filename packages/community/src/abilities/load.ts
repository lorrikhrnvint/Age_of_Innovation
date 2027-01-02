// 能力文件的检查和加载（M7-5）。仓库里的文件登记时、测试里、网页上传时（第 4 步）用的是这同一段。
//  - sourceProblems：看文件的文字。有没有引用别的文件、有没有碰网页和网络、读时间、用随机数的字样
//  - abilityProblems：看文件交出来的东西。名字、参数表合不合规矩，照默认参数能不能生成能力
//  - loadAbility：把一份文字当成能力文件加载、运行，两样都查
// 这里的检查是帮写的人早点发现问题，不是安全措施：字样可以绕过去。上传的代码只在上传的人自己的浏览器里运行，
// 进仓库之前要有人看过。
import type { Modifiers } from "@aoi/engine/aoi";
import { ABILITY_CATEGORIES, BUNDLE_KEYS, defaultParams, type CatalogItem } from "../catalog/index.js";
import { KIT, type AbilityFile, type Kit } from "./kit.js";

/** 一份能力文件最大多少字节 */
export const ABILITY_SOURCE_MAX = 64 * 1024;

/** 能力的名字（也是文件名）、专属行动和专属决定的名字：小写字母开头，只用字母和数字，2~40 个字符 */
const KEY = /^[a-z][A-Za-z0-9]{1,39}$/;
/** 参数的名字：一样的写法，可以只有一个字母（n） */
const PARAM_KEY = /^[a-z][A-Za-z0-9]{0,39}$/;

/** 不能出现的字样（去掉注释以后查），和为什么 */
const FORBIDDEN: readonly [RegExp, string][] = [
    [/\bimport\b/, "不能引用（import）别的文件，要用的东西从 kit 里拿"],
    [/\brequire\s*\(/, "不能引用（require）别的文件，要用的东西从 kit 里拿"],
    [/\b(window|document|globalThis|self|navigator|location|history)\b/, "不能碰网页（window、document、globalThis、self、navigator、location、history）"],
    [/\b(fetch|XMLHttpRequest|WebSocket|EventSource|Worker|postMessage)\b/, "不能用网络和后台线程（fetch、XMLHttpRequest、WebSocket、Worker……）"],
    [/\b(localStorage|sessionStorage|indexedDB|cookie)\b/, "不能读写浏览器里存的东西（localStorage、cookie……）；自己的数据记在 kit.ext 里"],
    [/\b(eval|Function)\b/, "不能用 eval、Function"],
    [/\b(process|Deno|Bun)\b/, "不能碰服务器的东西（process）"],
    [/\bDate\b|\bperformance\b/, "不能读时间（Date、performance）：结果只能由传进来的局面决定，不然存档重放不出来"],
    [/Math\s*\.\s*random|\bcrypto\b/, "不能用随机数（Math.random、crypto）：结果只能由传进来的局面决定，不然存档重放不出来"],
    [/\b(async|await|Promise|setTimeout|setInterval|queueMicrotask)\b/, "不能等（async、await、Promise、setTimeout……）：引擎叫到的时候要当场给出结果"],
];

/** 去掉注释（类型都写在注释里，里面有 import("./kit.js") 这样的字样，不算数） */
function stripComments(code: string): string {
    return code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

/** 一份能力文件的文字有什么问题。没问题返回空的 */
export function sourceProblems(code: string): string[] {
    const problems: string[] = [];
    // 一个汉字 3 个字节，这里按最多的算，不用另外转码
    if (code.length * 3 > ABILITY_SOURCE_MAX && new TextEncoder().encode(code).length > ABILITY_SOURCE_MAX) {
        problems.push(`文件太大了，最多 ${ABILITY_SOURCE_MAX / 1024} KB`);
    }
    const bare = stripComments(code);
    if (!/\bexport\s+default\s+function\b/.test(bare)) problems.push("文件里要有 export default function ability(kit) { … }");
    // export default 以外的 export、import 都不要
    const rest = bare.replace(/\bexport\s+default\s+function\b/, "function");
    if (/\bexport\b/.test(rest)) problems.push("除了 export default 的那个函数，不要再 export 别的");
    for (const [pattern, why] of FORBIDDEN) if (pattern.test(rest)) problems.push(why);
    return problems;
}

/**
 * 不运行代码，从文字里找出这个文件写的名字：去掉注释以后第一处 key: "……"。找不到返回 null。
 * 上传页一选文件、一贴代码就用它查名字；只是提前看一眼，算数的还是加载以后文件交出来的那个 key
 */
export function abilityKeyOf(code: string): string | null {
    const found = /\bkey\s*:\s*(["'`])([^"'`\n]*)\1/.exec(stripComments(code));
    return found === null ? null : found[2];
}

/**
 * 上传的能力，名字有什么问题：写法对不对、和上传的文件名一不一样、和清单里已有的重不重。没问题返回空的。
 * taken(key)：清单里是不是已经有这个名字（试跑清单里自己的那一版不算）；fileName：上传的文件名，贴进来的代码没有
 */
export function abilityNameProblems(key: string | null, taken: (key: string) => boolean, fileName?: string): string[] {
    if (key === null) return ["没找到这项能力的名字：文件里要写 key: \"名字\""];
    const out: string[] = [];
    if (!KEY.test(key)) out.push(`名字“${key}”不合规矩：小写字母开头，只用字母和数字，2~40 个字符`);
    if (fileName !== undefined && fileName !== `${key}.js`) out.push(`文件名“${fileName}”要和里面写的名字一样：${key}.js`);
    if (taken(key)) out.push(`清单里已经有“${key}”这一项，换一个名字（文件里的 key 和文件名一起改）`);
    return out;
}

/** 能力交出来的那一部分（ModulePart）里能写的几样。开局摆放（setup）是开局变体的事，能力文件不写 */
const PART_FUNCTIONS = ["setupBefore", "afterMove", "spadeInstead", "setupDone", "roundStart", "status"] as const;

/** brick 返回的东西里认得的键（除 def、text）。写成表是为了引擎加了新的时这里编不过，提醒跟着加 */
const PART_KEYS: readonly string[] = ["lines", "modify", "decisions", "actions", "palaceDraftExtra", "draftExtra", "stackedBuild", "stackedUpgrade", "outpostBuild", "secondWorkshop", "spot", ...PART_FUNCTIONS];

/** 引擎让派系模块改的数（extension.ts 的 Modifiers）。写成表是为了引擎加了新的时这里编不过，提醒跟着加 */
const MODIFIER_KEYS: Record<keyof Modifiers, true> = {
    structurePower: true, cityMinBuildings: true, cityBridgePower: true, cityBridgeCount: true, sailingValue: true, canUpgrade: true,
    upgradeCost: true, trackCost: true, scholarLevels: true, powerActionCost: true, innovationCost: true,
    buildSpadeDiscount: true, leechDisabled: true, lockedHexes: true, scienceBonusLevels: true, cityTileOnCity: true,
    canBuild: true, toolSpades: true, extraBonusTiles: true, extraPalaceTiles: true, virtualBridges: true, virtualCityHexes: true, extraBuildings: true, extraScholars: true,
    reachOrigins: true, bridgeAnchors: true,
    powerAvailable: true, powerSpend: true, powerSacrifice: true, powerGained: true,
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** 一个参数的写法有什么问题 */
function paramProblems(spec: unknown, at: string): string[] {
    if (!isObject(spec)) return [`${at}要写成 { key, label, kind, … }`];
    const out: string[] = [];
    if (typeof spec.key !== "string" || !PARAM_KEY.test(spec.key)) out.push(`${at}的名字（key）要用小写字母开头，只用字母和数字`);
    if (!isText(spec.label, 80)) out.push(`${at}要写表单上的那句话（label），最多 80 个字`);
    switch (spec.kind) {
        case "int":
        case "byCount":
            if (!isInt(spec.min, 0, 99) || !isInt(spec.max, 0, 99) || !isInt(spec.default, 0, 99) || spec.min > spec.default || spec.default > spec.max) {
                out.push(`${at}要写 min、max、default（0~99 的整数，min ≤ default ≤ max）`);
            }
            break;
        case "bool":
            break;
        case "bundle": {
            const max = spec.max;
            if (!isObject(max) || Object.keys(max).length === 0
                || Object.entries(max).some(([k, n]) => !(BUNDLE_KEYS as readonly string[]).includes(k) || !isInt(n, 1, 99))) {
                out.push(`${at}的 max 要写每样资源最多几个（${BUNDLE_KEYS.join("、")}），至少写一样`);
            }
            break;
        }
        case "pick": {
            const options = spec.options;
            if (!Array.isArray(options) || options.length < 2 || options.length > 20
                || options.some((o) => !isObject(o) || typeof o.value !== "string" || o.value === "" || !isText(o.label, 80))) {
                out.push(`${at}的 options 要写 2~20 个 { value, label }`);
            } else {
                const values = options.map((o) => (o as { value: string }).value);
                if (new Set(values).size !== values.length) out.push(`${at}的 options 里 value 不能重复`);
                if (typeof spec.default !== "string" || !values.includes(spec.default)) out.push(`${at}的 default 要是 options 里的一个 value`);
            }
            break;
        }
        case "multi":
            if (!isInt(spec.min, 0, 99) || !isInt(spec.max, 0, 99) || spec.min > spec.max || spec.max - spec.min > 20) {
                out.push(`${at}要写 min、max（0~99 的整数，min ≤ max，最多隔 20）`);
            }
            break;
        default:
            out.push(`${at}的 kind 要是 int、bool、bundle、byCount、pick、multi 里的一种`);
    }
    return out;
}

/** 生成出来的那一部分有什么问题 */
function partProblems(part: unknown): string[] {
    if (!isObject(part)) return ["brick(params) 要返回一个 { lines, … }"];
    const out: string[] = [];
    for (const key of Object.keys(part)) {
        if (key === "setup") out.push("能力文件不能改开局摆放（setup）");
        else if (!PART_KEYS.includes(key)) out.push(`brick 返回的东西里不认识“${key}”`);
    }
    if (!Array.isArray(part.lines) || part.lines.length === 0 || part.lines.some((line) => !isText(line, 300))) {
        out.push("brick 要返回能力说明 lines：至少一句话，每句最多 300 个字");
    }
    if (part.modify !== undefined) {
        if (!isObject(part.modify)) out.push("modify 要写成 { 改哪个数: 函数 }");
        else {
            for (const [key, fn] of Object.entries(part.modify)) {
                if (!(key in MODIFIER_KEYS)) out.push(`modify 里不认识“${key}”（能改的数：${Object.keys(MODIFIER_KEYS).join("、")}）`);
                else if (typeof fn !== "function") out.push(`modify.${key} 要是函数`);
            }
        }
    }
    for (const key of PART_FUNCTIONS) if (part[key] !== undefined && typeof part[key] !== "function") out.push(`${key} 要是函数`);
    if (part.palaceDraftExtra !== undefined && typeof part.palaceDraftExtra !== "boolean") out.push("palaceDraftExtra 要是 true 或 false");
    if (part.draftExtra !== undefined) {
        const categories = ["planning", "faction", "palaceTile", "bonusTile"];
        if (!isObject(part.draftExtra) || Object.entries(part.draftExtra).some(([k, v]) => !categories.includes(k) || !isInt(v, 1, 10))) {
            out.push(`draftExtra 要写成 { 类别: 正整数 }（类别：${categories.join("、")}）`);
        }
    }
    for (const flag of ["stackedBuild", "stackedUpgrade", "outpostBuild", "secondWorkshop"] as const) {
        if (part[flag] !== undefined && typeof part[flag] !== "boolean") out.push(`${flag} 要是 true 或 false`);
    }
    if (part.spot !== undefined) {
        const s = part.spot;
        const unit = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
        const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
        if (!isObject(s) || !unit(s.x) || !unit(s.y) || !pos(s.d) || (s.aspect !== undefined && !pos(s.aspect)) || (s.hot !== undefined && !pos(s.hot))) {
            out.push("spot 要写成 { x, y, d }（x、y 在 0~1 之间，d 为正数）");
        }
    }
    const named = (field: "actions" | "decisions", need: readonly string[], text?: string) => {
        const group = part[field];
        if (group === undefined) return;
        if (!isObject(group)) { out.push(`${field} 要写成 { 名字: { … } }`); return; }
        for (const [name, one] of Object.entries(group)) {
            if (!KEY.test(name)) out.push(`${field} 里的名字“${name}”要用小写字母开头，只用字母和数字`);
            if (!isObject(one) || need.some((fn) => typeof one[fn] !== "function") || (text !== undefined && !isText(one[text], 80))) {
                out.push(`${field}.${name} 要有 ${[...(text === undefined ? [] : [text]), ...need].join("、")}`);
            }
        }
    };
    named("actions", ["list", "apply"]);
    named("decisions", ["choices", "apply"], "title");
    return out;
}

/** 一个能力文件交出来的东西有什么问题。没问题返回空的 */
export function abilityProblems(file: unknown): string[] {
    if (!isObject(file)) return ["export default 的函数要返回一个 { key, label, from, category, params, brick }"];
    const out: string[] = [];
    const known = ["key", "label", "from", "category", "params", "check", "usesSpecial", "repeat", "groups", "tidy", "brick"];
    for (const key of Object.keys(file)) if (!known.includes(key)) out.push(`不认识“${key}”这一样`);
    if (typeof file.key !== "string" || !KEY.test(file.key)) out.push("名字（key）要用小写字母开头，只用字母和数字，2~40 个字符");
    if (!isText(file.label, 120)) out.push("要写表单里的那句话（label），最多 120 个字");
    if (!isText(file.from, 40)) out.push("要写出自哪个派系（from），最多 40 个字");
    if (!ABILITY_CATEGORIES.some((c) => c.key === file.category)) out.push(`归哪一类（category）要是这几个里的一个：${ABILITY_CATEGORIES.map((c) => c.key).join("、")}`);

    const params = file.params;
    let paramsOk = Array.isArray(params) && params.length <= 40;
    if (!paramsOk) out.push("参数表（params）要是一个列表，最多 40 个；没有参数写 []");
    else {
        const list = params as unknown[];
        const found = list.flatMap((spec, i) => paramProblems(spec, `第 ${i + 1} 个参数`));
        const keys = list.map((spec) => (isObject(spec) ? spec.key : undefined));
        if (new Set(keys).size !== keys.length) found.push("参数的名字（key）不能重复");
        out.push(...found);
        paramsOk = found.length === 0;
    }
    for (const fn of ["check", "usesSpecial", "tidy"] as const) if (file[fn] !== undefined && typeof file[fn] !== "function") out.push(`${fn} 要是函数`);
    if (file.repeat !== undefined) {
        const r = file.repeat;
        if (!isObject(r) || !isInt(r.max, 2, 8) || typeof r.sameAs !== "function" || typeof r.order !== "function" || !isText(r.label, 40)) {
            out.push("repeat 要写 { max（2~8）, sameAs, label, order }");
        }
    }
    if (file.groups !== undefined) {
        const g = file.groups;
        const keys = paramsOk ? (params as { key: string }[]).map((spec) => spec.key) : [];
        if (!isObject(g) || !Array.isArray(g.keys) || !isInt(g.shown, 1, 8)
            || g.keys.some((group) => !Array.isArray(group) || group.some((key) => typeof key !== "string" || (paramsOk && !keys.includes(key))))) {
            out.push("groups 要写 { keys: [[参数的名字, …], …], shown }，名字都要在参数表里");
        }
    }
    if (typeof file.brick !== "function") out.push("要有 brick(params)：照填的参数生成这项能力");
    else if (paramsOk) {
        // 照默认的参数生成一遍：写错了名字、少了括号这一类的问题在这里就能看出来
        try {
            out.push(...partProblems((file.brick as AbilityFile["brick"])(defaultParams({ params } as CatalogItem))));
        } catch (error) {
            out.push(`照默认的参数生成能力时出错了：${error instanceof Error ? error.message : String(error)}`);
        }
    }
    return out;
}

export type LoadedAbility = { file: AbilityFile; problems: [] } | { file: null; problems: string[] };

/**
 * 把一份文字当成能力文件加载、运行，交出这项能力。文字、交出来的东西有问题的都不收，说明哪里不对。
 * 加载的办法：把文字当成一个模块引用（data: 地址），浏览器、后台线程、Node 里都能用；文件自己不能再引用别的。
 */
export async function loadAbility(code: string, kit: Kit = KIT): Promise<LoadedAbility> {
    const text = sourceProblems(code);
    if (text.length > 0) return { file: null, problems: text };
    let made: unknown;
    try {
        const module = await import(/* @vite-ignore */ `data:text/javascript;charset=utf-8,${encodeURIComponent(code)}`) as { default?: unknown };
        if (typeof module.default !== "function") return { file: null, problems: ["文件里要有 export default function ability(kit) { … }"] };
        made = (module.default as (kit: Kit) => unknown)(kit);
    } catch (error) {
        return { file: null, problems: [`这个文件运行不了：${error instanceof Error ? error.message : String(error)}`] };
    }
    const problems = abilityProblems(made);
    return problems.length > 0 ? { file: null, problems } : { file: made as AbilityFile, problems: [] };
}