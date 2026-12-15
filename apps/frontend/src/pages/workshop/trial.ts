// 试跑的能力（M7-5 第 4 步）：通过了“能力代码”页检查的能力文件，存在这个浏览器里，登记进这个网页的能力清单。
//  - 存在哪：浏览器里的一项（localStorage），按账户分开，和草稿一样：同一个浏览器换账户登录，各看各的。服务器上没有。
//  - 什么时候登记：只在派系工坊（首页、改派系、能力代码三页）和本地试玩。别的页面（首页、房间、回放……）都拿掉。
//    App.tsx 每次换页、换账户调一次 syncTrial；登记好之前这两处的页面先不画（TrialGate）。
//  - 登记就是运行这份代码：它在这个浏览器里、以登录的这个账户的身份运行。所以只登记这个账户自己存的。
//  - 自检的后台线程有自己的一份清单：页面把派系用到的试跑能力的代码一起发过去（trialCodesFor）。
import { create } from "zustand";
import {
    KIT, isTrialAbility, loadAbility, registerAbility, tidyAbilityTexts, trialAbilityKeys, unregisterAbility, type AbilityTexts, type FactionRecord,
} from "@aoi/community";
import { useAccount } from "../../app/account.ts";

/** 存着的一项试跑能力 */
export interface TrialAbility {
    /** 名字（文件里写的 key） */
    key: string;
    /** 文件的文字 */
    code: string;
    /** 表单里的那句话、出自、归哪一类：存的时候记下来，列清单时不用再运行代码 */
    label: string;
    from: string;
    category: string;
    /** 存的时间（ISO）。换新版的时候更新 */
    savedAt: string;
    /** 谁存的：账户编号 */
    owner: string;
    /** 通过检查的那一次收的文案（按钮、决定、日志上的字）：投稿时一起带上。加这一项以前存的没有 */
    texts?: AbilityTexts;
}

interface TrialState {
    /** 这个浏览器里存着的（所有账户的） */
    stored: TrialAbility[];
    /** 现在登记着的是哪个账户存的；一个都没登记（不在派系工坊、本地试玩，或者没登录）是 null */
    loadedFor: string | null;
    /** 登记好了没有（换页、换账户以后要等一下） */
    ready: boolean;
    /** 登记着的东西每变一次加 1：表单照它重新算 */
    rev: number;
    /** 存着但是这一次登记不上的：名字 → 原因（清单里后来有了同名的、文件现在不合规矩了） */
    failed: Record<string, string>;
}

const STORE_KEY = "aoi-trial-abilities";

function read(): TrialAbility[] {
    try {
        const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]") as unknown;
        if (!Array.isArray(raw)) return [];
        return raw.filter((item): item is TrialAbility =>
            typeof item === "object" && item !== null && typeof (item as TrialAbility).key === "string" && typeof (item as TrialAbility).code === "string"
            && typeof (item as TrialAbility).owner === "string");
    } catch {
        return [];
    }
}

/** 存进浏览器。存不了（不允许、空间满了）返回 false */
function write(items: TrialAbility[]): boolean {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify(items));
        return true;
    } catch {
        return false;
    }
}

export const useTrial = create<TrialState>(() => ({ stored: read(), loadedFor: null, ready: true, rev: 0, failed: {} }));

/** 这个账户存的试跑能力（按名字排） */
export const trialOf = (stored: readonly TrialAbility[], accountId: string | null): TrialAbility[] =>
    stored.filter((item) => item.owner === accountId).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

/** 这一页要用的试跑能力登记好了没有（派系工坊、本地试玩的页面用）：登记着的正是现在这个账户的 */
export function useTrialReady(): boolean {
    const accountId = useAccount((s) => s.account?.id ?? null);
    return useTrial((s) => s.ready && s.loadedFor === accountId);
}

/** 把现在登记着的试跑能力都拿掉 */
function unregisterAll(): void {
    for (const key of trialAbilityKeys()) unregisterAbility(key);
}

/** 加载一份代码、登记成试跑的。不成返回原因 */
async function register(item: TrialAbility): Promise<string | null> {
    try {
        const loaded = await loadAbility(item.code, KIT);
        if (loaded.file === null) return loaded.problems.join("；");
        if (loaded.file.key !== item.key) return `文件里的名字是“${loaded.file.key}”，和存的时候不一样`;
        registerAbility(loaded.file, { trial: true });
        return null;
    } catch (e) {
        return e instanceof Error ? e.message : String(e);
    }
}

/** 换页、换账户时一个接一个地来：后来的那一次说了算 */
let generation = 0;

/**
 * 换页、换账户时调：wanted 是这一页用不用试跑的能力（派系工坊、本地试玩用），accountId 是登录着的账户。
 * 用的就把这个账户存的登记上，不用的都拿掉
 */
export async function syncTrial(wanted: boolean, accountId: string | null): Promise<void> {
    const target = wanted ? accountId : null;
    const state = useTrial.getState();
    if (state.ready && state.loadedFor === target) return;
    const mine = target === null ? [] : trialOf(state.stored, target);
    const my = ++generation;
    // 没有要登记的、也没有要拿掉的（绝大多数人是这样）：当场就好，页面不用等
    if (mine.length === 0 && trialAbilityKeys().length === 0) {
        useTrial.setState({ loadedFor: target, ready: true, failed: {} });
        return;
    }
    useTrial.setState({ ready: false });
    unregisterAll();
    const failed: Record<string, string> = {};
    for (const item of mine) {
        const problem = await register(item);
        // 等的时候又换页了：这一次作废，后来的那一次会重新来
        if (my !== generation) return;
        if (problem !== null) failed[item.key] = problem;
    }
    useTrial.setState((s) => ({ loadedFor: target, ready: true, rev: s.rev + 1, failed }));
}

/**
 * 把一份通过了检查的能力存进试跑清单（同名的换成新版），当场登记上。texts 是检查时收的文案，一起存着。
 * 返回 null 是好了；不然是没存成的原因
 */
export async function saveTrial(code: string, accountId: string, texts?: AbilityTexts): Promise<string | null> {
    const loaded = await loadAbility(code, KIT);
    if (loaded.file === null) return loaded.problems.join("；");
    const { key, label, from, category } = loaded.file;
    const tidied = tidyAbilityTexts(texts);
    const item: TrialAbility = { key, code, label, from, category, savedAt: new Date().toISOString(), owner: accountId, ...(tidied === null ? {} : { texts: tidied }) };
    const stored = [...useTrial.getState().stored.filter((other) => !(other.owner === accountId && other.key === key)), item];
    if (!write(stored)) return "浏览器不让存，或者存满了";
    useTrial.setState({ stored });
    // 现在登记着的就是这个账户的：把这一项登记上（换新版就是顶掉旧的）
    if (useTrial.getState().loadedFor === accountId) {
        try {
            registerAbility(loaded.file, { trial: true });
            useTrial.setState((s) => {
                const { [key]: _gone, ...failed } = s.failed;
                return { rev: s.rev + 1, failed };
            });
        } catch (e) {
            return e instanceof Error ? e.message : String(e);
        }
    }
    return null;
}

/** 从试跑清单里删掉一项，登记着的也拿掉 */
export function removeTrial(key: string, accountId: string): void {
    const stored = useTrial.getState().stored.filter((item) => !(item.owner === accountId && item.key === key));
    write(stored);
    const loaded = useTrial.getState().loadedFor === accountId;
    if (loaded) unregisterAbility(key);
    useTrial.setState((s) => {
        const { [key]: _gone, ...failed } = s.failed;
        return { stored, rev: loaded ? s.rev + 1 : s.rev, failed };
    });
}

/** 这份记录用到了哪些试跑的能力（名字） */
export const trialKeysIn = (record: Pick<FactionRecord, "abilities">): string[] =>
    [...new Set(record.abilities.map((a) => a.item).filter((key) => isTrialAbility(key)))];

/** 这份记录用到的试跑能力的代码：自检的后台线程要先登记它们 */
export function trialCodesFor(record: Pick<FactionRecord, "abilities">, accountId: string | null): string[] {
    const keys = trialKeysIn(record);
    return trialOf(useTrial.getState().stored, accountId).filter((item) => keys.includes(item.key)).map((item) => item.code);
}
