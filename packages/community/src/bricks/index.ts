// 解释器（M7-2 起）：把一份派系记录翻译成引擎认识的派系模块。
//  - 清单里 "def" 的项（引擎本来就会处理的能力）：把参数填进派系数值表（FactionDef）；能力说明界面照数值表自己生成
//  - 清单里 "code" 的项（M7-3 起）：每一项一段代码（下面的 CODE_BRICKS），照参数生成模块的一部分：改数、触发器、能力说明，
//    几项拼成一个模块（part.ts 的 assemble）
//  - 开局变体：引擎会处理的写进数值表的 setup；"不放工坊，最后放宫殿"（palaceStart.ts）和 M7-4 的两个（setupPieces.ts）是代码
import { registerFaction, type Discipline, type FactionDef, type FactionId, type FactionModule, type FactionText } from "@aoi/engine/aoi";
import {
    CATALOG, ENGINE_SETUP_VARIANTS, catalogItem, fromEngineBundle, toEngineBundle, type EngineSetupVariant, type SetupVariant,
} from "../catalog/index.js";
import { normalizeRecord, recordId, validateRecord, type FactionRecord, type RecordAbility } from "../record/index.js";
import { buildingPower, cityBridges, cityMin, palaceFrom } from "./modifiers.js";
import { guildStart, guildSwap, lateUniversity, lateWorkshop, stackedWorkshop } from "./setupPieces.js";
import { specialPick, specialRefill } from "./special.js";
import { buildCompetency } from "./triggers/buildCompetency.js";
import { buildExtra } from "./triggers/buildExtra.js";
import { cityExtra } from "./triggers/cityExtra.js";
import { competencyExtra } from "./triggers/competencyExtra.js";
import { incomePer } from "./triggers/incomePer.js";
import { passPer } from "./triggers/passPer.js";
import { trackStep } from "./triggers/trackStep.js";
import { workshopSlots } from "./triggers/workshopSlots.js";
import { firstReach } from "./firstReach.js";
import { palaceStart } from "./palaceStart.js";
import { assemble, type Brick, type ModulePart } from "./part.js";

export { assemble, type Brick, type ModulePart, type PartDecision } from "./part.js";

/**
 * 清单里每一项 "code" 积木的代码：清单的 key → 照参数生成一部分。和清单对不上由测试查（test/bricks.test.ts）。
 * 下面写的是 M7-3、M7-4 的；M7-5 起的能力文件（src/abilities/）登记时加进来（addBrick）
 */
export const CODE_BRICKS: Readonly<Record<string, Brick>> = {
    // 修正项（modifiers.ts）
    buildingPower,
    cityMin,
    cityBridges,
    palaceFrom,
    // 触发器（triggers/，一项一个文件）
    incomePer,
    passPer,
    cityExtra,
    competencyExtra,
    trackStep,
    buildExtra,
    buildCompetency,
    workshopSlots,
    // 第一次达成时（firstReach.ts；一个派系可以选好几条）
    firstReach,
    // 派系特殊行动（special.ts）
    specialPick,
    specialRefill,
};

/** 登记一项能力文件的代码（M7-5）。同一个名字再登记一次是换成新的 */
export function addBrick(key: string, brick: Brick): void {
    (CODE_BRICKS as Record<string, Brick>)[key] = brick;
}

/** 把一项能力文件的代码拿掉（M7-5 第 4 步：试跑的能力删掉时用，和 removeCatalogItem 一起调） */
export function removeBrick(key: string): void {
    delete (CODE_BRICKS as Record<string, Brick>)[key];
}

const isEngineSetup = (setup: SetupVariant): setup is EngineSetupVariant => (ENGINE_SETUP_VARIANTS as readonly string[]).includes(setup);

/**
 * 4 个使用通用特殊行动积木（specialPick / specialRefill / scienceSwap / scienceShift）的老民间派系的卡图八边形热区：
 * 挂在具体派系装配层（不污染通用积木，其他玩家用这 4 项通用积木做新派系时不会误叠错位八边形），
 * 同时兼容数据库里尚未写 record.spot 的老记录（不改变原有 u- 内容哈希编号）。
 * 优先级：record.spot > 具体派系表 FACTION_SPOTS > 专属能力文件自带的 spot
 */
const FACTION_SPOTS: Readonly<Record<string, NonNullable<FactionText["spot"]>>> = {
    圣禽族: { x: 0.1225, y: 0.799, d: 0.219 },
    魔盗者: { x: 0.1225, y: 0.349, d: 0.217 },
    御灵者: { x: 0.1226, y: 0.366, d: 0.206 },
    伪装者: { x: 0.1218, y: 0.547, d: 0.222 },
};

/** 一份合法的记录 → 派系模块。id 不传就按内容算 */
export function recordToModule(record: FactionRecord, id: FactionId = recordId(record)): FactionModule {
    const def: FactionDef = {
        id,
        start: toEngineBundle(record.start),
        startScience: { ...record.startScience },
        scienceChoices: record.scienceChoices,
        startAnnexes: record.startAnnexes,
        ...(record.setup !== null && isEngineSetup(record.setup) ? { setup: record.setup } : {}),
    };
    const fields = def as unknown as Record<string, unknown>;
    // 开局变体的代码排在最前面，后面按清单的顺序
    const SETUP_PARTS: Partial<Record<SetupVariant, () => ModulePart>> = { palace: palaceStart, lateWorkshop, lateUniversity, guildSwap, guildStart, stackedWorkshop };
    const setupPart = record.setup === null ? undefined : SETUP_PARTS[record.setup];
    const parts: ModulePart[] = setupPart === undefined ? [] : [setupPart()];
    for (const ability of record.abilities) {
        const item = catalogItem(ability.item);
        if (item === undefined) throw new Error(`清单里没有“${ability.item}”这一项`);
        if (item.kind === "def") {
            fields[item.key] = item.toDef(ability.params);
        } else {
            const brick = CODE_BRICKS[item.key];
            if (brick === undefined) throw new Error(`“${item.key}”这一项还没有代码`);
            parts.push(brick(ability.params));
        }
    }
    const { lines, decisions, spot: partSpot, ...hooks } = assemble(parts);
    const usesSpecial = record.abilities.some((a) => catalogItem(a.item)?.usesSpecial?.(a.params) === true);
    const factionSpot = record.spot ?? (usesSpecial ? FACTION_SPOTS[record.name] : undefined);
    const spot = factionSpot ?? partSpot;
    return {
        def,
        // "def" 项的能力说明由界面照 def 生成；这里只放代码积木自己写的
        text: {
            name: record.name, lines,
            ...(Object.keys(decisions).length > 0 ? { decisions } : {}),
            ...(record.art === null ? {} : { avatar: { ...record.art.avatar } }),
            ...(spot === undefined ? {} : { spot: { ...spot } }),
        },
        ...hooks,
    };
}

/** 数值表里不归清单管的字段 */
const BASE_KEYS: readonly string[] = ["id", "start", "startScience", "scienceChoices", "startAnnexes", "setup"];

/**
 * 派系数值表 → 一份记录（"从官方派系复制"用）。
 * 数值表里有清单写不了的东西（蜻蜓人、未来人的专属板块；指定颜色的书）时返回 null：这个派系不能复制
 */
export function defToRecord(def: FactionDef, name: string): FactionRecord | null {
    const start = fromEngineBundle(def.start);
    if (start === null || "vp" in start) return null;
    const abilities: RecordAbility[] = [];
    for (const [key, value] of Object.entries(def)) {
        if (BASE_KEYS.includes(key) || value === undefined) continue;
        const item = catalogItem(key);
        if (item === undefined || item.kind !== "def") return null;
        const params = item.fromDef(value);
        if (params === null) return null;
        abilities.push({ item: key, params });
    }
    const record: FactionRecord = {
        v: 1, name, art: null, start,
        startScience: { ...def.startScience } as Partial<Record<Discipline, number>>,
        scienceChoices: def.scienceChoices, startAnnexes: def.startAnnexes,
        setup: (def.setup ?? null) as SetupVariant | null,
        abilities, template: null,
    };
    return validateRecord(record).length === 0 ? normalizeRecord(record) : null;
}

/**
 * 校验一份记录，翻译成模块，登记进引擎；返回它的编号。不合法就抛错，错误信息是每一处问题的说明。
 * 同一份记录可以重复登记（编号由内容决定，登记的东西一模一样）
 */
export function registerRecord(input: unknown): FactionId {
    const errors = validateRecord(input);
    if (errors.length > 0) throw new Error(`派系记录不合法：${errors.join("；")}`);
    const record = normalizeRecord(input as FactionRecord);
    const id = recordId(record);
    registerFaction(id, recordToModule(record, id));
    return id;
}

/** 清单里现在一共有哪些项（能力文件登记进来的也算，所以是现算的） */
export const catalogKeys = (): string[] => CATALOG.map((item) => item.key);

