import { BOX_MAX } from "./constants.js";
import { gainPowerFor, payPower } from "./power.js";
import type { BookColor, GameEvent, PlayerState, ResourceBundle } from "./types.js";

/** 书以外的 9 种数量 */
const AMOUNT_KEYS = ["coins", "tools", "scholars", "vp", "power", "spades", "unlocks", "chronos", "boxes"] as const;

/** 两组资源相加。书按颜色分别相加；结果里不保留 0 */
export function addBundles(a: ResourceBundle, b: ResourceBundle): ResourceBundle {
    const result: ResourceBundle = {};
    for (const key of AMOUNT_KEYS) {
        const n = (a[key] ?? 0) + (b[key] ?? 0);
        if (n !== 0) result[key] = n;
    }
    const books: Partial<Record<BookColor, number>> = {};
    for (const source of [a.books ?? {}, b.books ?? {}]) {
        for (const [color, n] of Object.entries(source) as [BookColor, number][]) {
            books[color] = (books[color] ?? 0) + n;
        }
    }
    if (Object.keys(books).length > 0) result.books = books;
    return result;
}

/** 每一项都乘以 times，例如"转换 3 次" */
export function scaleBundle(b: ResourceBundle, times: number): ResourceBundle {
    let result: ResourceBundle = {};
    for (let i = 0; i < times; i++) result = addBundles(result, b);
    return result;
}

/**
 * 获得一组资源。
 * - 学者从个人供应区拿，供应区不够就能拿几个拿几个
 * - 能量按能量碗的规则流动
 * - 灰色的书（任选颜色）不直接加，算进 bookChoices，由调用的人生成 bookColor 决策
 * - 时间旅行标记（chronos）不存手上，算进 chronos，由调用的人生成 chrono 决策放到版图上
 */
export function gainResources(
    p: PlayerState,
    bundle: ResourceBundle,
): { player: PlayerState; bookChoices: number; chronos: number } {
    if (bundle.spades) throw new Error("铲子不能存起来，要用 spades 决策处理");
    const scholars = Math.min(bundle.scholars ?? 0, p.scholarsInSupply);
    const books = { ...p.books };
    let bookChoices = 0;
    for (const [color, n] of Object.entries(bundle.books ?? {}) as [BookColor, number][]) {
        if (color === "gray") bookChoices += n;
        else books[color] += n;
    }
    const base: PlayerState = {
        ...p,
        coins: p.coins + (bundle.coins ?? 0),
        tools: p.tools + (bundle.tools ?? 0),
        vp: p.vp + (bundle.vp ?? 0),
        scholars: p.scholars + scholars,
        scholarsInSupply: p.scholarsInSupply - scholars,
        // 解锁的公共储备只有 9 个：这里先照加，applyMove 最后把超出储备的扣回去（unlock.ts 的 limitUnlocks）
        unlocks: p.unlocks + (bundle.unlocks ?? 0),
        // 箱子（船扩）最多 15 个，多的作废
        boxes: Math.min((p.boxes ?? 0) + (bundle.boxes ?? 0), BOX_MAX),
        books,
    };
    // 能量最后加：派系里"特殊指示物优先移动"这类规则要看加完以后的碗（Modifiers.powerGained）
    return {
        player: gainPowerFor(base, bundle.power ?? 0),
        bookChoices,
        chronos: bundle.chronos ?? 0,
    };
}

/**
 * 这位玩家真正要付的那一部分。开了"无视资源"的电脑（p.free.resources）不用付金币、工具、能量、书；
 * 学者、分数、解锁照常付（学者是 7 个实物，不付的话数目对不上）。别的玩家原样返回
 */
export function chargedPart(p: PlayerState, bundle: ResourceBundle): ResourceBundle {
    if (p.free?.resources !== true) return bundle;
    const { coins: _coins, tools: _tools, power: _power, books: _books, ...rest } = bundle;
    return rest;
}

/**
 * 把开了开关的电脑的事件里"没真的付"的费用去掉：
 *  - 无视资源：resources 事件里金币、工具、能量、书的负数都是没付的费用，去掉
 * 去掉以后什么都不剩的事件整条不要（不然日志里会出现一条空的花费）。applyMove 最后统一调一次，各个行动自己不用管
 */
export function dropFreeCosts(players: readonly PlayerState[], events: GameEvent[]): GameEvent[] {
    if (!players.some((p) => p?.free !== undefined)) return events;
    const result: GameEvent[] = [];
    for (const e of events) {
        const free = e.type === "resources" ? players[e.seat]?.free : undefined;
        if (e.type !== "resources" || free === undefined) {
            result.push(e);
            continue;
        }
        const delta: ResourceBundle = { ...e.delta };
        if (free.resources === true) {
            for (const key of ["coins", "tools", "power"] as const) {
                if ((delta[key] ?? 0) < 0) delete delta[key];
            }
            if (delta.books !== undefined) {
                const books = Object.fromEntries(Object.entries(delta.books).filter(([, n]) => n >= 0));
                if (Object.keys(books).length > 0) delta.books = books;
                else delete delta.books;
            }
        }
        if (Object.keys(delta).length > 0) result.push({ ...e, delta });
    }
    return result;
}

/**
 * 支付一组资源，不够付时返回 null。开了"无视资源"的电脑只付 chargedPart 那一部分。
 * - 付出去的学者回到个人供应区
 * - 能量从碗 III 花
 * - 付书必须写清楚颜色，出现灰色说明调用的地方写错了
 */
export function payResources(p: PlayerState, whole: ResourceBundle): PlayerState | null {
    if (whole.spades) throw new Error("铲子不能用来付费");
    if (whole.chronos) throw new Error("时间旅行标记不能用来付费");
    const bundle = chargedPart(p, whole);
    const coins = p.coins - (bundle.coins ?? 0);
    const tools = p.tools - (bundle.tools ?? 0);
    const vp = p.vp - (bundle.vp ?? 0);
    const scholars = p.scholars - (bundle.scholars ?? 0);
    const unlocks = p.unlocks - (bundle.unlocks ?? 0);
    const boxes = (p.boxes ?? 0) - (bundle.boxes ?? 0);
    if (coins < 0 || tools < 0 || vp < 0 || scholars < 0 || unlocks < 0 || boxes < 0) return null;

    const afterPower = payPower(p, bundle.power ?? 0);
    if (afterPower === null) return null;

    const books = { ...p.books };
    for (const [color, n] of Object.entries(bundle.books ?? {}) as [BookColor, number][]) {
        if (color === "gray") throw new Error("付书时要写清楚颜色");
        books[color] -= n;
        if (books[color] < 0) return null;
    }

    return {
        ...afterPower,
        coins, tools, vp, scholars, unlocks, boxes, books,
        scholarsInSupply: p.scholarsInSupply + (bundle.scholars ?? 0),
    };
}

/** 每一项取相反数。费用写进事件时用负数，表示"少了这么多" */
export function negateBundle(b: ResourceBundle): ResourceBundle {
    const result: ResourceBundle = {};
    for (const key of AMOUNT_KEYS) {
        const n = b[key];
        if (n) result[key] = -n;
    }
    if (b.books !== undefined) {
        const books: Partial<Record<BookColor, number>> = {};
        for (const [color, n] of Object.entries(b.books) as [BookColor, number][]) books[color] = -n;
        result.books = books;
    }
    return result;
}