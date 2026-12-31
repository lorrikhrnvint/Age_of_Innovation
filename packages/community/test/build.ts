// 拼派系的小工具（combos.test.ts、combos-max.test.ts 共用）：照清单拼出一份派系记录。
// 清单里的每个参数在最小、最大、随机三种取法里挑一种；拼出来不合法的项（没效果、缺前提、抢特殊行动的位置）换参数重来，还不行就不要。
import { ALL_FACTION_IDS, type SetupMode, type SetupOptions } from "@aoi/engine/aoi";
import {
    CATALOG, OPENING_LIMITS, START_MAX, validateRecord,
    type BundleLimits, type CatalogItem, type FactionRecord, type ParamSpec, type Params, type RecordBundle,
} from "../src/index.ts";

/** 开局配对的对手：官方 18 个派系（这份测试没有登记包里写成代码的民间派系） */
export const OPPONENTS = ALL_FACTION_IDS.length;

export const MODES: SetupMode[] = [{ kind: "sets" }, { kind: "draft", order: "snake" }, { kind: "draft", order: "snake", all: true }];
/** 一起开的开关轮着换 */
export const SWITCHES: Partial<SetupOptions>[] = [
    {}, { expansion: true }, { expansion: true, diyBalance: true, diyTiles: true }, { enhanced: true }, { expansion: true, enhanced: true, diyBalance: true, diyTiles: true },
];

export type Pick = "min" | "max" | "random";

function bundle(max: BundleLimits, random: () => number, pick: Pick): RecordBundle {
    const out: RecordBundle = {};
    for (const [key, limit] of Object.entries(max) as [keyof RecordBundle, number][]) {
        if (pick === "max") out[key] = limit;
        else if (pick === "random" && random() < 0.4) out[key] = 1 + Math.floor(random() * limit);
    }
    return out;
}

function param(spec: ParamSpec, random: () => number, pick: Pick): Params[string] {
    const int = (min: number, max: number) => (pick === "min" ? min : pick === "max" ? max : min + Math.floor(random() * (max - min + 1)));
    switch (spec.kind) {
        case "int": return int(spec.min, spec.max);
        case "bool": return pick === "max" ? true : pick === "min" ? false : random() < 0.5;
        case "bundle": return bundle(spec.max, random, pick);
        case "byCount": return [int(spec.min, spec.max), int(spec.min, spec.max), int(spec.min, spec.max), int(spec.min, spec.max)];
        case "pick": return spec.options[pick === "min" ? 0 : pick === "max" ? spec.options.length - 1 : Math.floor(random() * spec.options.length)].value;
        // 多选：最小一个都不挑（这一项的 check 不让过，会换参数重来），最大全挑，随机挑一些
        case "multi": {
            const all = Array.from({ length: spec.max - spec.min + 1 }, (_, i) => spec.min + i);
            return pick === "min" ? [] : pick === "max" ? all : all.filter(() => random() < 0.4);
        }
    }
}

const paramsOf = (item: CatalogItem, random: () => number, pick: Pick): Params =>
    Object.fromEntries(item.params.map((spec) => [spec.key, param(spec, random, pick)]));

/** 拼一个派系：include 决定清单里的每一项要不要；不合法的项（没效果、缺前提、抢特殊行动的位置）换参数重来，还不行就不要 */
export function build(name: string, setup: FactionRecord["setup"], random: () => number, pick: Pick, include: (item: CatalogItem) => boolean): FactionRecord {
    const record: FactionRecord = {
        v: 1, name, art: null,
        start: bundle(START_MAX, random, pick),
        startScience: pick === "min" ? {} : {
            banking: pick === "max" ? OPENING_LIMITS.science : Math.floor(random() * (OPENING_LIMITS.science + 1)),
            medicine: pick === "max" ? OPENING_LIMITS.science : Math.floor(random() * 3),
            ...(pick === "max" ? { law: OPENING_LIMITS.science, engineering: OPENING_LIMITS.science } : {}),
        },
        scienceChoices: pick === "min" ? 0 : pick === "max" ? OPENING_LIMITS.scienceChoices : Math.floor(random() * (OPENING_LIMITS.scienceChoices + 1)),
        startAnnexes: pick === "min" ? 0 : pick === "max" ? OPENING_LIMITS.annexes : Math.floor(random() * (OPENING_LIMITS.annexes + 1)),
        setup, abilities: [], template: null,
    };
    for (const item of CATALOG) {
        if (item.legacy === true || !include(item)) continue;
        for (let attempt = 0; attempt < 30; attempt++) {
            // 拉满的派系第一次全取最大；不合法（比如和别的项抢位置）就改成随机再试
            const params = paramsOf(item, random, attempt === 0 ? pick : "random");
            const next = { ...record, abilities: [...record.abilities, { item: item.key, params }] };
            if (validateRecord(next).length === 0) {
                record.abilities = next.abilities;
                break;
            }
        }
    }
    return record;
}
