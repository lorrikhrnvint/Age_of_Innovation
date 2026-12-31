// 两份派系记录比一比，改了哪些地方（12-10）：派系工坊"修改记录"里"改了"那一条下面列出来。
// 只写个大概：名字、派系板图、开局几项、开局变体、能力加了哪项 / 去掉了哪项 / 哪项的数值变了。
import { BUNDLE_KEYS, SETUP_VARIANT_LABEL, catalogItem, type ParamSpec, type ParamValue, type RecordBundle } from "../catalog/index.js";
import type { FactionRecord, RecordAbility } from "./index.js";

const DISCIPLINE_LABEL: Record<string, string> = { banking: "银行", law: "法律", engineering: "工程", medicine: "医学" };
/** 资源的短名字（清单里的 BUNDLE_LABEL 带括号说明，这里用不着） */
const BUNDLE_SHORT: Record<string, string> = { coins: "金币", tools: "工具", scholars: "学者", power: "能量", books: "书", vp: "分数", unlocks: "解锁", chronos: "时间旅行标记" };

/** 能力的名字太长时截短 */
const LABEL_MAX = 18;
const short = (label: string) => (label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX)}…` : label);
const abilityName = (key: string) => short(catalogItem(key)?.label ?? key);

const bundleText = (b: RecordBundle): string => {
    const parts = BUNDLE_KEYS.filter((k) => (b[k] ?? 0) !== 0).map((k) => `${b[k]} ${BUNDLE_SHORT[k]}`);
    return parts.length > 0 ? parts.join(" ") : "没有";
};

const valueText = (spec: ParamSpec | undefined, v: ParamValue | undefined): string => {
    if (v === undefined) return "没有";
    if (spec?.kind === "pick") return spec.options.find((o) => o.value === v)?.label ?? String(v);
    if (typeof v === "boolean") return v ? "是" : "否";
    if (Array.isArray(v)) return v.join("/");
    if (typeof v === "object") return bundleText(v);
    return String(v);
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 一项能力的数值改了哪些："得到 2 金币 → 3 金币" */
function paramChanges(before: RecordAbility, after: RecordAbility): string[] {
    const specs = catalogItem(after.item)?.params ?? [];
    const keys = [...new Set([...specs.map((s) => s.key), ...Object.keys(before.params), ...Object.keys(after.params)])];
    return keys
        .filter((k) => !same(before.params[k], after.params[k]))
        .map((k) => {
            const spec = specs.find((s) => s.key === k);
            return `${spec?.label ?? k} ${valueText(spec, before.params[k])} → ${valueText(spec, after.params[k])}`;
        });
}

/** 最多列几条，再多的合成一句"还有几处" */
export const CHANGES_MAX = 8;

/**
 * before 改成 after 改了哪些地方，一处一句。什么都没变是空数组。
 * 认不得的内容（比如旧格式）照字段名写，不出错。
 */
export function recordChanges(before: FactionRecord, after: FactionRecord): string[] {
    const out: string[] = [];
    if (before.name !== after.name) out.push(`名字：${before.name} → ${after.name}`);

    if (before.art === null && after.art !== null) out.push("加了派系板图");
    else if (before.art !== null && after.art === null) out.push("去掉了派系板图");
    else if (before.art !== null && after.art !== null) {
        if (before.art.board !== after.art.board) out.push("换了派系板图");
        else if (!same(before.art.avatar, after.art.avatar)) out.push("挪了头像的位置");
    }
    if (!same(before.spot, after.spot)) out.push("改了特殊行动热区位置");

    for (const k of BUNDLE_KEYS) {
        const a = before.start[k] ?? 0;
        const b = after.start[k] ?? 0;
        if (a !== b) out.push(`开局多拿${BUNDLE_SHORT[k]}：${a} → ${b}`);
    }
    for (const d of Object.keys(DISCIPLINE_LABEL)) {
        const a = (before.startScience as Record<string, number | undefined>)[d] ?? 0;
        const b = (after.startScience as Record<string, number | undefined>)[d] ?? 0;
        if (a !== b) out.push(`开局${DISCIPLINE_LABEL[d]}：${a} 级 → ${b} 级`);
    }
    if (before.scienceChoices !== after.scienceChoices) out.push(`开局任选学科：${before.scienceChoices} 次 → ${after.scienceChoices} 次`);
    if (before.startAnnexes !== after.startAnnexes) out.push(`开局附楼：${before.startAnnexes} 个 → ${after.startAnnexes} 个`);
    if (before.setup !== after.setup) {
        const name = (s: FactionRecord["setup"]) => (s === null ? "没有" : SETUP_VARIANT_LABEL[s] ?? s);
        out.push(`开局变体：${name(before.setup)} → ${name(after.setup)}`);
    }

    // 能力按清单里的项对上（同一项出现几次的，按先后一个对一个）
    const left = [...before.abilities];
    for (const ability of after.abilities) {
        const i = left.findIndex((a) => a.item === ability.item);
        if (i < 0) {
            out.push(`加了能力「${abilityName(ability.item)}」`);
            continue;
        }
        const [old] = left.splice(i, 1);
        const changed = paramChanges(old!, ability);
        if (changed.length > 0) out.push(`改了「${abilityName(ability.item)}」：${changed.join("；")}`);
    }
    for (const ability of left) out.push(`去掉了能力「${abilityName(ability.item)}」`);

    if (out.length > CHANGES_MAX) return [...out.slice(0, CHANGES_MAX - 1), `还有 ${out.length - CHANGES_MAX + 1} 处`];
    return out;
}
