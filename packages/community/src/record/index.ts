// 派系记录（M7-2）：派系工坊里做出来的一个派系，就是一段普通数据。
// 这里管三件事：记录长什么样、合不合法（校验）、编号怎么算。
// 服务器和浏览器用的是同一份代码：浏览器里先查一遍给人看，服务器收到以后自己再查一遍，不信任前端。
import { DISCIPLINES, type Discipline, type FactionId, type FactionText } from "@aoi/engine/aoi";
import {
    BUNDLE_KEYS, BUNDLE_LABEL, CATALOG, OPENING_LIMITS, SETUP_VARIANTS, START_MAX, catalogItem,
    type BundleLimits, type CatalogItem, type ParamSpec, type Params, type RecordBundle, type SetupVariant,
} from "../catalog/index.js";
import { sha256 } from "./sha256.js";

export { sha256, sha256Bytes } from "./sha256.js";
export { CHANGES_MAX, recordChanges } from "./diff.js";

/** 记录里的一项能力：清单里的哪一项 + 参数 */
export interface RecordAbility {
    item: string;
    params: Params;
}

/** 派系板图：board 是图的文件名（服务器按图的内容起的名）；avatar 是人物在图上的位置（占图宽、图高的比例） */
export interface RecordArt {
    board: string;
    avatar: { x: number; y: number };
}

/** 一份派系记录 */
export interface FactionRecord {
    /** 格式版本号 */
    v: 1;
    name: string;
    art: RecordArt | null;
    /** 开局另外多拿的资源 */
    start: RecordBundle;
    startScience: Partial<Record<Discipline, number>>;
    /** 开局任选学科几次（每次 1 级） */
    scienceChoices: number;
    startAnnexes: number;
    /** 开局变体，没有是 null */
    setup: SetupVariant | null;
    abilities: RecordAbility[];
    /** 留给第 2 档派系的"照着改数值"（M7-5 才用），现在只能是 null */
    template: null;
    /** 派系特殊行动八边形在角色卡上的位置（可选，挂在具体派系层；未填时不污染通用积木） */
    spot?: FactionText["spot"];
}

export const RECORD_VERSION = 1;
export const RECORD_LIMITS = {
    /** 名字最多几个字 */
    name: 12,
    /** 一份记录存成 JSON 最多多少字节 */
    bytes: 8192,
} as const;

/** 派系板图收哪几种格式：扩展名 → 浏览器认的类型（MIME type）。要多收一种，改这里和下面的 artKind */
export const ART_KINDS = { webp: "image/webp", png: "image/png", jpg: "image/jpeg" } as const;
export type ArtKind = keyof typeof ART_KINDS;

/** 图的文件名：图内容的 SHA-256（64 位十六进制）加扩展名（jpg 一律写成 .jpg，不写 .jpeg） */
export const ART_FILE = /^[0-9a-f]{64}\.(webp|png|jpg)$/;

/** 看文件头（magic number）认图的格式，不看文件名；认不出来的是 null。网页和服务器都用这一个 */
export function artKind(data: Uint8Array): ArtKind | null {
    const text = (offset: number, s: string) => [...s].every((c, i) => data[offset + i] === c.charCodeAt(0));
    const bytes = (head: number[]) => data.length >= head.length && head.every((b, i) => data[i] === b);
    if (data.length >= 12 && text(0, "RIFF") && text(8, "WEBP")) return "webp";
    if (bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "png";
    if (bytes([0xff, 0xd8, 0xff])) return "jpg";
    return null;
}

/** 文件名对应的类型（文件名要先过了 ART_FILE） */
export function artMime(file: string): string {
    return ART_KINDS[file.slice(file.lastIndexOf(".") + 1) as ArtKind];
}

/** 一份空的记录（表单里"新建"用） */
export function emptyRecord(name = "新派系"): FactionRecord {
    return { v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null };
}

// ---------- 校验 ----------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** 多出来的字段 */
function extraKeys(value: Record<string, unknown>, allowed: readonly string[]): string[] {
    return Object.keys(value).filter((k) => !allowed.includes(k));
}

/** 一份资源合不合法 */
function bundleErrors(value: unknown, max: BundleLimits, where: string): string[] {
    if (!isObject(value)) return [`${where}：格式不对`];
    const errors: string[] = [];
    for (const [key, n] of Object.entries(value)) {
        const limit = (BUNDLE_KEYS as readonly string[]).includes(key) ? max[key as keyof BundleLimits] : undefined;
        if (limit === undefined) errors.push(`${where}：不能填“${BUNDLE_LABEL[key as keyof typeof BUNDLE_LABEL] ?? key}”`);
        else if (!isInt(n, 0, limit)) errors.push(`${where}：${BUNDLE_LABEL[key as keyof typeof BUNDLE_LABEL]}要填 0~${limit} 的整数`);
    }
    return errors;
}

function paramErrors(spec: ParamSpec, value: unknown, where: string): string[] {
    switch (spec.kind) {
        case "int": return isInt(value, spec.min, spec.max) ? [] : [`${where}“${spec.label}”要填 ${spec.min}~${spec.max} 的整数`];
        case "bool": return typeof value === "boolean" ? [] : [`${where}“${spec.label}”要选是或否`];
        case "bundle": return bundleErrors(value, spec.max, `${where}“${spec.label}”`);
        case "byCount":
            return Array.isArray(value) && value.length === 4 && value.every((n) => isInt(n, spec.min, spec.max))
                ? [] : [`${where}“${spec.label}”要给 2、3、4、5 人局各填一个 ${spec.min}~${spec.max} 的整数`];
        case "pick":
            return typeof value === "string" && spec.options.some((o) => o.value === value)
                ? [] : [`${where}“${spec.label}”要从这几个里选一个：${spec.options.map((o) => o.label).join("、")}`];
        case "multi":
            return Array.isArray(value) && value.every((n) => isInt(n, spec.min, spec.max)) && new Set(value).size === value.length
                ? [] : [`${where}“${spec.label}”要从 ${spec.min}~${spec.max} 里挑，不能重复`];
    }
}

function abilityErrors(value: unknown, setup: string | null): { errors: string[]; item?: CatalogItem; params?: Params } {
    if (!isObject(value) || typeof value.item !== "string" || !isObject(value.params)) return { errors: ["能力：格式不对"] };
    const item = catalogItem(value.item);
    if (item === undefined) return { errors: [`能力：清单里没有“${value.item}”这一项`] };
    const where = `能力“${item.label}”`;
    const errors = [
        ...extraKeys(value, ["item", "params"]).map((k) => `${where}：多了一项 ${k}`),
        ...extraKeys(value.params, item.params.map((p) => p.key)).map((k) => `${where}：多了一个参数 ${k}`),
        ...item.params.flatMap((spec) => paramErrors(spec, (value.params as Record<string, unknown>)[spec.key], where)),
    ];
    if (errors.length > 0) return { errors };
    const params = value.params as Params;
    const problem = item.check?.(params, { setup }) ?? null;
    return { errors: problem === null ? [] : [`${where}：${problem}`], item, params };
}

/**
 * 一份记录合不合法。返回每一处问题的说明（给人看的一句话）；空的就是合法。
 * 传进来的可以是任何东西（服务器收到的请求、导入的文件）
 */
export function validateRecord(input: unknown): string[] {
    if (!isObject(input)) return ["记录的格式不对"];
    const errors: string[] = extraKeys(input, ["v", "name", "art", "start", "startScience", "scienceChoices", "startAnnexes", "setup", "abilities", "template", "spot"])
        .map((k) => `多了一项 ${k}`);
    if (input.v !== RECORD_VERSION) errors.push(`格式版本号要是 ${RECORD_VERSION}`);

    const name = input.name;
    if (typeof name !== "string" || name.trim() === "") errors.push("要起个名字");
    else if (name !== name.trim() || /[\u0000-\u001f\u007f]/.test(name)) errors.push("名字前后不能有空格，中间不能换行");
    else if ([...name].length > RECORD_LIMITS.name) errors.push(`名字最多 ${RECORD_LIMITS.name} 个字`);

    const art = input.art;
    if (art !== null) {
        const ok = isObject(art) && extraKeys(art, ["board", "avatar"]).length === 0
            && typeof art.board === "string" && ART_FILE.test(art.board)
            && isObject(art.avatar) && extraKeys(art.avatar, ["x", "y"]).length === 0
            && [art.avatar.x, art.avatar.y].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1);
        if (!ok) errors.push("派系板图：格式不对");
    }

    errors.push(...bundleErrors(input.start, START_MAX, "开局另外多拿"));

    const science = input.startScience;
    if (!isObject(science)) errors.push("开局学科等级：格式不对");
    else {
        for (const [key, level] of Object.entries(science)) {
            if (!(DISCIPLINES as readonly string[]).includes(key)) errors.push(`开局学科等级：没有“${key}”这门学科`);
            else if (!isInt(level, 0, OPENING_LIMITS.science)) errors.push(`开局学科等级要填 0~${OPENING_LIMITS.science} 的整数`);
        }
    }
    if (!isInt(input.scienceChoices, 0, OPENING_LIMITS.scienceChoices)) errors.push(`开局任选学科要填 0~${OPENING_LIMITS.scienceChoices} 的整数`);
    if (!isInt(input.startAnnexes, 0, OPENING_LIMITS.annexes)) errors.push(`开局附楼要填 0~${OPENING_LIMITS.annexes} 的整数`);

    const setup = input.setup;
    const setupOk = setup === null || (typeof setup === "string" && (SETUP_VARIANTS as readonly string[]).includes(setup));
    if (!setupOk) errors.push("开局变体：没有这一种");

    if (input.template !== null) errors.push("模板：这一版还不能用");

    if (input.spot !== undefined) {
        const s = input.spot;
        const unit = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
        const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
        const ok = isObject(s) && extraKeys(s, ["x", "y", "d", "aspect", "hot"]).length === 0
            && unit(s.x) && unit(s.y) && pos(s.d)
            && (s.aspect === undefined || pos(s.aspect))
            && (s.hot === undefined || pos(s.hot));
        if (!ok) errors.push("特殊行动热区（spot）：格式不对");
    }

    const abilities = input.abilities;
    if (!Array.isArray(abilities)) errors.push("能力：格式不对");
    else {
        // 每一项选了几次；能选好几次的项（M7-4 的"第一次达成时"）还要看同一条有没有写两遍
        const times = new Map<string, number>();
        const same = new Set<string>();
        let specials = 0;
        for (const ability of abilities) {
            const result = abilityErrors(ability, setupOk ? (setup as string | null) : null);
            errors.push(...result.errors);
            if (result.item === undefined || result.params === undefined) continue;
            const n = (times.get(result.item.key) ?? 0) + 1;
            times.set(result.item.key, n);
            const repeat = result.item.repeat;
            if (repeat === undefined) {
                if (n === 2) errors.push(`能力“${result.item.label}”选了两次`);
            } else {
                if (n === repeat.max + 1) errors.push(`能力“${result.item.label}”最多选 ${repeat.max} 条`);
                const key = `${result.item.key}|${repeat.sameAs(result.params)}`;
                if (same.has(key)) errors.push(`能力“${result.item.label}”：${repeat.label}写了两条`);
                same.add(key);
            }
            if (result.item.usesSpecial?.(result.params) === true) specials++;
        }
        if (specials > 1) errors.push("“派系特殊行动”只有一个位置：清单里写着“派系特殊行动”的几项（还有“立刻拿学科奖励”）只能选一样");
    }

    if (errors.length === 0 && new TextEncoder().encode(JSON.stringify(input)).length > RECORD_LIMITS.bytes) errors.push("记录太大了");
    return errors;
}

// ---------- 规整和编号 ----------

/** 一份资源里是 0 的不写 */
function tidyBundle(bundle: RecordBundle): RecordBundle {
    const out: RecordBundle = {};
    for (const key of BUNDLE_KEYS) if ((bundle[key] ?? 0) > 0) out[key] = bundle[key];
    return out;
}

/**
 * 把一份合法的记录规整成固定的写法：是 0 的不写、能力按清单的顺序排、头像位置留 3 位小数。
 * 意思一样的两份记录规整以后一模一样，编号也就一样。传进来的记录要先过 validateRecord
 */
export function normalizeRecord(record: FactionRecord): FactionRecord {
    const startScience: Partial<Record<Discipline, number>> = {};
    for (const d of DISCIPLINES) if ((record.startScience[d] ?? 0) > 0) startScience[d] = record.startScience[d];
    const order = CATALOG.map((item) => item.key as string);
    // 同一项选了好几次的（"第一次达成时"），按这一项的 order 排、再按参数排，填的先后不同也算同一份
    const sameItem = (a: RecordAbility, b: RecordAbility): number => {
        const repeat = catalogItem(a.item)?.repeat;
        return (repeat === undefined ? 0 : repeat.order(a.params) - repeat.order(b.params)) || compare(canonicalJson(a.params), canonicalJson(b.params));
    };
    const abilities = [...record.abilities]
        .sort((a, b) => order.indexOf(a.item) - order.indexOf(b.item) || (a.item === b.item ? sameItem(a, b) : 0))
        .map((ability) => {
            const item = catalogItem(ability.item)!;
            const params: Params = {};
            for (const spec of item.params) {
                const value = ability.params[spec.key];
                params[spec.key] = spec.kind === "bundle" ? tidyBundle(value as RecordBundle)
                    : spec.kind === "byCount" ? [...(value as number[])] as Params[string]
                    : spec.kind === "multi" ? [...(value as number[])].sort((x, y) => x - y)
                    : value;
            }
            return { item: ability.item, params: item.tidy?.(params) ?? params };
        });
    const round = (n: number) => Math.round(n * 1000) / 1000;
    const round4 = (n: number) => Math.round(n * 10000) / 10000;
    const spot = record.spot === undefined ? undefined : {
        x: round4(record.spot.x),
        y: round4(record.spot.y),
        d: round4(record.spot.d),
        ...(record.spot.aspect === undefined ? {} : { aspect: round4(record.spot.aspect) }),
        ...(record.spot.hot === undefined ? {} : { hot: round4(record.spot.hot) }),
    };
    return {
        v: 1,
        name: record.name,
        art: record.art === null ? null : { board: record.art.board, avatar: { x: round(record.art.avatar.x), y: round(record.art.avatar.y) } },
        start: tidyBundle(record.start),
        startScience,
        scienceChoices: record.scienceChoices,
        startAnnexes: record.startAnnexes,
        setup: record.setup,
        abilities,
        template: null,
        ...(spot === undefined ? {} : { spot }),
    };
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 把一段数据写成固定样子的 JSON：字段按名字排序、没有空白。同样的内容写出来一字不差，用来算编号 */
export function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
    if (isObject(value)) {
        return `{${Object.keys(value).filter((k) => value[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
    }
    return JSON.stringify(value);
}

/**
 * 一份记录的编号：u- 加上内容指纹的前 16 位。内容一样编号就一样，改一点编号就变（内容哈希，content hash）。
 * 传进来的记录要先过 validateRecord
 */
export function recordId(record: FactionRecord): FactionId {
    return `u-${sha256(canonicalJson(normalizeRecord(record))).slice(0, 16)}` as FactionId;
}
