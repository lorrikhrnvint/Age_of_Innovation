// 试一项能力（M7-5 第 4 步）：照它的参数表拼几个只带这一项能力的派系，各打几局随机对局（准入测试 acceptFaction），
// 看它会不会把游戏弄坏。网页"能力代码"页的"检查"在后台线程里调 checkAbilityCode，包里的测试也用它，两边是同一段代码。
//
// 参数怎么取：先是默认的，再是都取最小、都取最大，然后随机取；这一项自己的检查（check）不让过的跳过，直到凑够几份不一样的。
// 默认的参数不合法是常有的事（"一样东西都不换"的行动、四种颜色都不填的奖励），所以不能只试默认的。
// 随机数是照能力的名字定的种子：同一个文件查两遍，拼出来的派系、打的局一模一样，出了错可以照着重现。
//
// 打的时候顺手把这项能力让玩家看到的字都收起来（AbilityTexts）：行动菜单的按钮、决定面板的标题和选项、日志里的那一行、
// 玩家卡片上的几行、能力说明。这些字大多是运行时照局面拼出来的，不打几局看不全。列在检查结果里，投稿时一起带上，
// 管理员不读代码就能看措辞。办法是把登记好的派系模块包一层：模块列行动、列选项、交回事件的时候记一笔，别的原样放过去。
import { factionModule, registerFaction, type Applied, type FactionAction, type FactionChoice, type FactionModule, type GameEvent } from "@aoi/engine/aoi";
import { acceptFaction, type AcceptOptions } from "../accept/index.js";
import { registerRecord } from "../bricks/index.js";
import { catalogItem, type CatalogItem, type ParamSpec, type Params, type RecordBundle } from "../catalog/index.js";
import { canonicalJson, emptyRecord, validateRecord, type FactionRecord } from "../record/index.js";
import { KIT } from "./kit.js";
import { abilityNameProblems, loadAbility } from "./load.js";
import { isTrialAbility, registerAbility, unregisterAbility } from "./register.js";

type Pick = "default" | "min" | "max" | "random";

/** 照一个字符串定种子的随机数（0~1）。和引擎、测试里的随机数没关系，只管"参数随机取"取成什么 */
function randomFrom(seed: string): () => number {
    let h = 2166136261;
    for (const ch of seed) {
        h ^= ch.codePointAt(0)!;
        h = Math.imul(h, 16777619);
    }
    let a = h >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** 一个参数取什么值 */
function valueOf(spec: ParamSpec, pick: Pick, random: () => number): Params[string] {
    const int = (min: number, max: number, fallback: number) =>
        (pick === "default" ? fallback : pick === "min" ? min : pick === "max" ? max : min + Math.floor(random() * (max - min + 1)));
    switch (spec.kind) {
        case "int": return int(spec.min, spec.max, spec.default);
        case "bool": return pick === "max" ? true : pick === "random" ? random() < 0.5 : false;
        case "bundle": {
            const out: RecordBundle = {};
            for (const [key, limit] of Object.entries(spec.max) as [keyof RecordBundle, number][]) {
                if (pick === "max") out[key] = limit;
                else if (pick === "random" && random() < 0.4) out[key] = 1 + Math.floor(random() * limit);
            }
            return out;
        }
        case "byCount": return [0, 1, 2, 3].map(() => int(spec.min, spec.max, spec.default)) as [number, number, number, number];
        case "pick": {
            if (pick === "default") return spec.default;
            const at = pick === "min" ? 0 : pick === "max" ? spec.options.length - 1 : Math.floor(random() * spec.options.length);
            return spec.options[at].value;
        }
        case "multi": {
            const all = Array.from({ length: spec.max - spec.min + 1 }, (_, i) => spec.min + i);
            return pick === "max" ? all : pick === "random" ? all.filter(() => random() < 0.4) : [];
        }
    }
}

const paramsFor = (item: CatalogItem, pick: Pick, random: () => number): Params =>
    Object.fromEntries(item.params.map((spec) => [spec.key, valueOf(spec, pick, random)]));

/** 拿来试的一个派系 */
export interface TrialRecord {
    record: FactionRecord;
    /** 这一项的参数是怎么取的："默认的参数""参数都取最小""参数都取最大""参数随机取" */
    how: string;
    params: Params;
}

const HOW: Record<Pick, string> = { default: "默认的参数", min: "参数都取最小", max: "参数都取最大", random: "参数随机取" };
/** 随机取最多试几回 */
const RANDOM_TRIES = 60;

/**
 * 照清单里的一项拼几个拿来试的派系：只带这一项能力，四门学科开局各 2 级（和学科有关的能力才有得用），别的都是空的。
 * 一份合法的都拼不出来时 records 是空的，problem 里写原因
 */
export function trialRecords(key: string, count = 4): { records: TrialRecord[]; problem: string | null } {
    const item = catalogItem(key);
    if (item === undefined) return { records: [], problem: `清单里没有“${key}”这一项` };
    const random = randomFrom(key);
    const seen = new Set<string>();
    const records: TrialRecord[] = [];
    let why = "";
    const picks: Pick[] = ["default", "min", "max", ...Array.from({ length: RANDOM_TRIES }, (): Pick => "random")];
    for (const pick of picks) {
        if (records.length >= count) break;
        const params = paramsFor(item, pick, random);
        const json = canonicalJson(params);
        if (seen.has(json)) continue;
        seen.add(json);
        const record: FactionRecord = {
            ...emptyRecord(`试跑${records.length + 1}`),
            startScience: { banking: 2, law: 2, engineering: 2, medicine: 2 },
            abilities: [{ item: key, params }],
        };
        const errors = validateRecord(record);
        if (errors.length > 0) {
            why = errors[0];
            continue;
        }
        records.push({ record, how: HOW[pick], params });
    }
    if (records.length > 0) return { records, problem: null };
    return { records, problem: `照参数表填了 ${seen.size} 种参数都不合法，没法拼派系来试（最后一次的原因：${why}）。看看 check 是不是把能填的都拦住了` };
}

// ---------- 出现过的文案 ----------

/** 检查的那几局里，这项能力让玩家看到的字。每一样都去掉了重复的，照第一次出现的先后排 */
export interface AbilityTexts {
    /** 能力说明（拿来试的几个派系参数不一样，写出来的句子也不一样） */
    lines: string[];
    /** 行动菜单的按钮，一个行动一组：界面上拼成的“行动名：选法”；main 是主行动还是自由行动 */
    actions: { name: string; main: boolean; labels: string[] }[];
    /** 决定面板，一个决定一组：标题，和出现过的选项 */
    decisions: { key: string; title: string; choices: string[] }[];
    /** 日志里“玩家：……”的那一行（派系事件的 text） */
    events: string[];
    /** 玩家卡片上的几行：“名字：内容” */
    status: string[];
    /** 有的地方出现的句子太多（带数字的句子每个数一句），只留了前面的 */
    truncated: boolean;
}

/** 收多少：一组里最多几句、最多几组、一句最多几个字。投稿时服务器也照这几个数收 */
export const TEXTS_LIMITS = { list: 40, groups: 20, chars: 200 } as const;

export const emptyAbilityTexts = (): AbilityTexts => ({ lines: [], actions: [], decisions: [], events: [], status: [], truncated: false });

/** 往一组里加一句：有了的不加，满了的记一下“没收全” */
function addText(texts: AbilityTexts, list: string[], text: string): void {
    const t = text.length > TEXTS_LIMITS.chars ? `${text.slice(0, TEXTS_LIMITS.chars)}…` : text;
    if (list.includes(t)) return;
    if (list.length >= TEXTS_LIMITS.list) texts.truncated = true;
    else list.push(t);
}

/** 记一个行动现在列出来的按钮（和界面拼的一样：有选法的是“行动名：选法”，选法没写字的只写行动名） */
function noteAction(texts: AbilityTexts, action: FactionAction): void {
    let entry = texts.actions.find((a) => a.name === action.action);
    if (entry === undefined) {
        if (texts.actions.length >= TEXTS_LIMITS.groups) { texts.truncated = true; return; }
        entry = { name: action.action, main: action.main, labels: [] };
        texts.actions.push(entry);
    }
    if (action.options === undefined) addText(texts, entry.labels, action.label);
    else for (const o of action.options) addText(texts, entry.labels, o.label === "" ? action.label : `${action.label}：${o.label}`);
}

/** 记一个决定的标题，和这一次列出来的选项 */
function noteDecision(texts: AbilityTexts, key: string, title: string, choices: readonly FactionChoice[]): void {
    let entry = texts.decisions.find((d) => d.key === key);
    if (entry === undefined) {
        if (texts.decisions.length >= TEXTS_LIMITS.groups) { texts.truncated = true; return; }
        entry = { key, title, choices: [] };
        texts.decisions.push(entry);
    }
    for (const c of choices) addText(texts, entry.choices, c.label);
}

/**
 * 把一个派系模块包一层：它列行动、列选项、交回事件的时候把字记进 texts，别的原样放过去（局面、事件一点不改）。
 * 玩家卡片上的几行引擎不会来要，所以在它列行动、每一步做完的时候顺手要一次
 */
export function observeTexts(module: FactionModule, texts: AbilityTexts): FactionModule {
    for (const line of module.text.lines) addText(texts, texts.lines, line);
    const titles = module.text.decisions ?? {};
    for (const [key, title] of Object.entries(titles)) noteDecision(texts, key, title, []);
    const events = (list: readonly GameEvent[]) => { for (const e of list) if (e.type === "faction") addText(texts, texts.events, e.text); };
    const watch = (applied: Applied): Applied => { events(applied.events); return applied; };
    const status = (player: Parameters<NonNullable<FactionModule["status"]>>[0] | undefined) => {
        if (module.status === undefined || player === undefined) return;
        for (const row of module.status(player)) addText(texts, texts.status, `${row.label}：${row.value}`);
    };
    const { actions, applyAction, choices, applyChoice, afterMove, roundStart } = module;
    return {
        ...module,
        ...(actions === undefined ? {} : {
            actions: (state, seat) => {
                const list = actions(state, seat);
                for (const a of list) noteAction(texts, a);
                status(state.players[seat]);
                return list;
            },
        }),
        ...(applyAction === undefined ? {} : { applyAction: (state, seat, action, args) => watch(applyAction(state, seat, action, args)) }),
        ...(choices === undefined ? {} : {
            choices: (state, seat, decision) => {
                const list = choices(state, seat, decision);
                noteDecision(texts, decision.key, titles[decision.key] ?? "", list);
                return list;
            },
        }),
        ...(applyChoice === undefined ? {} : { applyChoice: (state, seat, decision, value) => watch(applyChoice(state, seat, decision, value)) }),
        ...(afterMove === undefined ? {} : {
            afterMove: (state, seat, step) => {
                const applied = watch(afterMove(state, seat, step));
                status(applied.state.players[seat]);
                return applied;
            },
        }),
        ...(roundStart === undefined ? {} : { roundStart: (state, seat) => watch(roundStart(state, seat)) }),
    };
}

/** 一组句子：是字符串的留下，太长的截短，太多的去掉 */
function tidyList(value: unknown): string[] | null {
    if (!Array.isArray(value)) return null;
    return value.filter((v): v is string => typeof v === "string").slice(0, TEXTS_LIMITS.list)
        .map((v) => (v.length > TEXTS_LIMITS.chars + 1 ? `${v.slice(0, TEXTS_LIMITS.chars)}…` : v));
}

/**
 * 把别处来的一份文案（投稿时网页带上来的）整理成规矩的样子：太长的截短、太多的去掉、多出来的字段不要。
 * 不是这个形状的返回 null。只看形状，不管里面写的是什么
 */
export function tidyAbilityTexts(value: unknown): AbilityTexts | null {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const v = value as Record<string, unknown>;
    const lines = tidyList(v.lines);
    const events = tidyList(v.events);
    const status = tidyList(v.status);
    if (lines === null || events === null || status === null || !Array.isArray(v.actions) || !Array.isArray(v.decisions)) return null;
    const short = (text: unknown) => (typeof text === "string" ? text.slice(0, TEXTS_LIMITS.chars) : "");
    const actions: AbilityTexts["actions"] = [];
    for (const a of v.actions.slice(0, TEXTS_LIMITS.groups) as unknown[]) {
        const one = a as { name?: unknown; main?: unknown; labels?: unknown } | null;
        const labels = tidyList(one?.labels);
        if (typeof one !== "object" || one === null || labels === null) return null;
        actions.push({ name: short(one.name), main: one.main === true, labels });
    }
    const decisions: AbilityTexts["decisions"] = [];
    for (const d of v.decisions.slice(0, TEXTS_LIMITS.groups) as unknown[]) {
        const one = d as { key?: unknown; title?: unknown; choices?: unknown } | null;
        const choices = tidyList(one?.choices);
        if (typeof one !== "object" || one === null || choices === null) return null;
        decisions.push({ key: short(one.key), title: short(one.title), choices });
    }
    return { lines, actions, decisions, events, status, truncated: v.truncated === true };
}

/** 一共收了几句（界面上写“看文案（N 句）”） */
export const countAbilityTexts = (texts: AbilityTexts): number =>
    texts.lines.length + texts.events.length + texts.status.length
    + texts.actions.reduce((n, a) => n + a.labels.length, 0) + texts.decisions.reduce((n, d) => n + 1 + d.choices.length, 0);

// ---------- 检查 ----------

/** 一个拿来试的派系打下来的结果 */
export interface AbilityCheckRun {
    how: string;
    params: Params;
    ok: boolean;
    /** 不通过的原因，一条一句话，写着是哪一局、第几步 */
    errors: string[];
    /** 打完了几局随机对局、几个开局配对 */
    games: number;
    openings: number;
    /** 这项能力的专属行动、专属决定在这些局里各用了几次（"行动 xxx""决策 xxx"）；0 是这几局没测到 */
    used: Record<string, number>;
}

export interface AbilityCheckReport {
    /** 都通过了 */
    ok: boolean;
    /** 加载出来的这项能力；没加载成是 null */
    ability: { key: string; label: string; from: string; category: string } | null;
    /** 文字、加载、格式、名字的问题。有的话就不往下打了 */
    problems: string[];
    runs: AbilityCheckRun[];
    /** 这几局里这项能力让玩家看到的字。没打起来的是空的 */
    texts: AbilityTexts;
}

export interface AbilityCheckOptions {
    /** 上传的文件名（贴进来的代码没有）：要和里面写的名字一样 */
    fileName?: string;
    /** 拼几个派系来试。默认 4 */
    count?: number;
    /** 第一个派系怎么打。默认是派系工坊自检的那一套：2~5 人 × 三种开局各一局，加上和每个别的派系的开局配对 */
    full?: AcceptOptions;
    /** 别的派系怎么打。默认少一些：2 人、4 人 × 三种开局各一局，不做开局配对 */
    light?: AcceptOptions;
    /** 进度：第几个派系（从 1 数）、一共几个，这个派系打完了几个、一共几个 */
    onProgress?: (progress: { run: number; runs: number; done: number; total: number }) => void;
}

const LIGHT: AcceptOptions = { playerCounts: [2, 4], openings: false };

/**
 * 检查一份能力文件的文字：能不能加载、格式对不对、三条规矩里的字样、名字；都过了就拼几个派系各打几局。
 * 过程中会把这项能力临时登记成试跑的，跑完拿掉，所以要在后台线程（或者测试）里调，不要在页面的线程里调：
 * 页面上同名的那一版会被它顶掉、再拿掉。
 */
export async function checkAbilityCode(code: string, options: AbilityCheckOptions = {}): Promise<AbilityCheckReport> {
    const texts = emptyAbilityTexts();
    const loaded = await loadAbility(code, KIT);
    if (loaded.file === null) return { ok: false, ability: null, problems: loaded.problems, runs: [], texts };
    const { file } = loaded;
    const ability = { key: file.key, label: file.label, from: file.from, category: file.category };
    const named = abilityNameProblems(file.key, (key) => catalogItem(key) !== undefined && !isTrialAbility(key), options.fileName);
    if (named.length > 0) return { ok: false, ability, problems: named, runs: [], texts };

    const runs: AbilityCheckRun[] = [];
    try {
        registerAbility(file, { trial: true });
        const plan = trialRecords(file.key, options.count ?? 4);
        if (plan.problem !== null) return { ok: false, ability, problems: [plan.problem], runs, texts };
        for (const [i, trial] of plan.records.entries()) {
            const run: AbilityCheckRun = { how: trial.how, params: trial.params, ok: false, errors: [], games: 0, openings: 0, used: {} };
            runs.push(run);
            try {
                const id = registerRecord(trial.record);
                // 登记好的模块包一层，打的时候把它让玩家看到的字收起来（这个派系只带这一项能力，收到的都是它的）
                const module = factionModule(id);
                if (module !== undefined) registerFaction(id, observeTexts(module, texts));
                const base = i === 0 ? options.full ?? {} : options.light ?? LIGHT;
                // 参数里填了"解锁"或"时间旅行标记"（扩展的东西）：这几局要开扩展
                const recordJson = JSON.stringify(trial.record);
                const expansion = recordJson.includes('"unlocks"') || recordJson.includes('"chronos"') ? { expansion: true } : {};
                const report = acceptFaction(id, {
                    ...base,
                    options: { ...expansion, ...base.options },
                    seed: `trial-${file.key}-${i}`,
                    onProgress: (done, total) => options.onProgress?.({ run: i + 1, runs: plan.records.length, done, total }),
                });
                Object.assign(run, { ok: report.ok, errors: report.errors, games: report.games.length, openings: report.openings, used: report.used });
            } catch (error) {
                // 照这组参数生成能力、登记派系时就出错了（准入测试自己不抛错，问题都写在报告里）
                run.errors = [`照这组参数生成能力时出错了：${error instanceof Error ? error.message : String(error)}`];
            }
        }
    } finally {
        unregisterAbility(file.key);
    }
    return { ok: runs.length > 0 && runs.every((run) => run.ok), ability, problems: [], runs, texts };
}
