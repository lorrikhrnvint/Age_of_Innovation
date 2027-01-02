// 代码积木的公共部分（M7-3）：一块积木照填的参数生成派系模块的"一部分"（ModulePart），
// 一个派系选了好几块，这里把它们拼成一个模块要的那几样（assemble）。
import type {
    Applied, Decision, FactionAction, FactionChoice, FactionDecision, FactionModule, FactionText, GameEvent, GameState, Json, Modifiers, PlayerState, Seat,
} from "@aoi/engine/aoi";
import type { Params } from "../catalog/index.js";

/** 一个专属决策（引擎的 faction 决策）：key 是决策的 key */
export interface PartDecision {
    /** 界面上这个决策的标题 */
    title: string;
    choices(state: GameState, seat: Seat, decision: FactionDecision): FactionChoice[];
    apply(state: GameState, seat: Seat, decision: FactionDecision, value: Json): Applied;
}

/** 一块积木生成的东西。都可以不写 */
export interface ModulePart {
    /** 能力说明，一行一条（照填的数生成） */
    lines?: string[];
    /** 改数 */
    modify?: Partial<Modifiers>;
    /** 开局摆放（只有开局变体会写；一个派系只能有一个开局变体） */
    setup?: FactionModule["setup"];
    afterMove?: FactionModule["afterMove"];
    /** 拿到的铲子换成别的（地质学家：换成在地形环上放 / 取 X 片） */
    spadeInstead?: FactionModule["spadeInstead"];
    /** 开局摆放开始前（女帝：挑第二块宫殿板块） */
    setupBefore?: FactionModule["setupBefore"];
    /** 开局摆放结束时（M7-4）：几块积木的按清单的顺序一块一块做 */
    setupDone?: FactionModule["setupDone"];
    /** 轮抽开局时宫殿板块这一类多摆 1 块（女帝，旧写法；优先用 draftExtra） */
    palaceDraftExtra?: boolean;
    /** 轮抽开局时给某类多摆几块（如女帝 { palaceTile: 1 }） */
    draftExtra?: FactionModule["draftExtra"];
    /** Ban & pick 时额外单独抽 1 块回合奖励板块放在一边给这个派系（博物学家） */
    /** 建造时可以一次在一个地形格上放两座工坊（双筑人） */
    stackedBuild?: boolean;
    /** 一格两座自己同类建筑的格子，可以两座一起升级（双筑人） */
    stackedUpgrade?: boolean;
    /** 同一格再盖一座（小人族）：自己一座建筑的格子再放 1 座工坊 */
    secondWorkshop?: boolean;
    /** 外派工坊（探险家）：建工坊时可以把工坊当别人那一格的第二座建筑放上去 */
    outpostBuild?: boolean;
    roundStart?: FactionModule["roundStart"];
    /** 专属决策：决策的 key → 怎么列选项、怎么回应 */
    decisions?: Record<string, PartDecision>;
    /** 专属行动（M7-4）：行动的名字 → 现在能不能做、怎么做 */
    actions?: Record<string, PartAction>;
    /** 玩家卡片上显示的几行（M7-4） */
    status?(player: PlayerState): { label: string; value: string }[];
    /** 派系特殊行动八边形在角色卡上的位置（数据驱动，挂到 FactionModule.text.spot） */
    spot?: FactionText["spot"];
}

/** 一个专属行动（引擎的 factionAction 指令）：名字是 actions 的 key */
export interface PartAction {
    /** 现在能做就返回它（action 字段不用写，拼的时候填上）；不能做返回 null */
    list(state: GameState, seat: Seat): Omit<FactionAction, "action"> | null;
    /** 做。args 是 list 列出来的某一种选法的 args（没有选法时是 null） */
    apply(state: GameState, seat: Seat, args: Json): Applied;
}

/** 一块代码积木：照参数生成一部分 */
export type Brick = (params: Params) => ModulePart;

/** 拼好的结果：模块里除了 def、text 以外的几样，加上能力说明和决策标题 */
export type Assembled = Pick<FactionModule, "setup" | "setupBefore" | "setupDone" | "afterMove" | "spadeInstead" | "roundStart" | "choices" | "applyChoice" | "modify" | "actions" | "applyAction" | "status" | "palaceDraftExtra" | "draftExtra" | "stackedBuild" | "stackedUpgrade" | "outpostBuild" | "secondWorkshop"> & {
    lines: string[];
    decisions: Record<string, string>;
    spot?: FactionText["spot"];
};

/** 几个返回 Applied 的函数按顺序接起来：后一个拿前一个的局面，事件都收起来 */
function chain<A extends unknown[]>(fns: ((state: GameState, seat: Seat, ...args: A) => Applied)[]) {
    return (state: GameState, seat: Seat, ...args: A): Applied => {
        let next = state;
        const events: GameEvent[] = [];
        for (const f of fns) {
            const result = f(next, seat, ...args);
            next = result.state;
            events.push(...result.events);
        }
        return { state: next, events };
    };
}

/** 玩家卡片的几行：名字一样的接成一行（"第一次达成"选了好几条时），先后照第一次出现的 */
function mergeRows(rows: { label: string; value: string }[]): { label: string; value: string }[] {
    const out: { label: string; value: string }[] = [];
    for (const row of rows) {
        const same = out.find((r) => r.label === row.label);
        if (same === undefined) out.push({ ...row });
        else same.value = `${same.value}，${row.value}`;
    }
    return out;
}

/**
 * 把几块积木生成的部分拼起来，按清单的顺序：
 *  - 能力说明一行一行接起来
 *  - 改同一个数的，后一块拿前一块改过的数接着改
 *  - afterMove、roundStart 一块一块按顺序做
 *  - 专属决策按 key 分给各自的积木（key 不能重复）
 */
export function assemble(parts: ModulePart[]): Assembled {
    const lines = parts.flatMap((p) => p.lines ?? []);

    const modify: Partial<Record<keyof Modifiers, unknown>> = {};
    const keys = new Set(parts.flatMap((p) => Object.keys(p.modify ?? {}) as (keyof Modifiers)[]));
    for (const key of keys) {
        const fns = parts.map((p) => p.modify?.[key]).filter((f) => f !== undefined) as ((base: unknown, ctx: unknown) => unknown)[];
        modify[key] = fns.length === 1 ? fns[0] : (base: unknown, ctx: unknown) => fns.reduce((value, f) => f(value, ctx), base);
    }

    const setups = parts.map((p) => p.setup).filter((s) => s !== undefined);
    if (setups.length > 1) throw new Error("一个派系只能有一个开局变体");

    const after = parts.map((p) => p.afterMove).filter((f) => f !== undefined);
    const spade = parts.map((p) => p.spadeInstead).filter((f) => f !== undefined);
    const round = parts.map((p) => p.roundStart).filter((f) => f !== undefined);
    const before = parts.map((p) => p.setupBefore).filter((f) => f !== undefined);
    const done = parts.map((p) => p.setupDone).filter((f) => f !== undefined);

    const handlers: Record<string, PartDecision> = {};
    for (const p of parts) {
        for (const [key, d] of Object.entries(p.decisions ?? {})) {
            if (key in handlers) throw new Error(`两块积木的专属决策用了同一个 key：${key}`);
            handlers[key] = d;
        }
    }
    const hasDecisions = Object.keys(handlers).length > 0;

    const actionHandlers: Record<string, PartAction> = {};
    for (const p of parts) {
        for (const [key, a] of Object.entries(p.actions ?? {})) {
            if (key in actionHandlers) throw new Error(`两块积木的专属行动用了同一个名字：${key}`);
            actionHandlers[key] = a;
        }
    }
    const statuses = parts.map((p) => p.status).filter((f) => f !== undefined);
    const spot = parts.find((p) => p.spot !== undefined)?.spot;
    const draftExtra: Partial<Record<keyof NonNullable<FactionModule["draftExtra"]>, number>> = {};
    for (const p of parts) {
        if (p.draftExtra === undefined) continue;
        for (const [k, n] of Object.entries(p.draftExtra) as [keyof NonNullable<FactionModule["draftExtra"]>, number | undefined][]) {
            if (typeof n === "number" && n > 0) draftExtra[k] = Math.max(draftExtra[k] ?? 0, n);
        }
    }

    return {
        lines,
        decisions: Object.fromEntries(Object.entries(handlers).map(([key, d]) => [key, d.title])),
        ...(spot === undefined ? {} : { spot: { ...spot } }),
        ...(keys.size > 0 ? { modify: modify as Partial<Modifiers> } : {}),
        ...(setups.length === 1 ? { setup: setups[0] } : {}),
        ...(after.length > 0 ? { afterMove: after.length === 1 ? after[0] : chain(after) } : {}),
        // 几块积木都想换同一把铲子：返回 null 表示这块积木不管，保留当前结果继续交给后面的积木
        ...(spade.length > 0 ? {
            spadeInstead: (state: GameState, seat: Seat, decision: Decision) => {
                let cur = decision;
                let changed = false;
                for (const f of spade) {
                    const out = f(state, seat, cur);
                    if (out !== null) {
                        cur = out;
                        changed = true;
                    }
                }
                return changed ? cur : null;
            },
        } : {}),
        ...(round.length > 0 ? { roundStart: round.length === 1 ? round[0] : chain(round) } : {}),
        ...(before.length > 0 ? { setupBefore: (state: GameState, seat: Seat) => before.reduce((next, f) => f(next, seat), state) } : {}),
        ...(done.length > 0 ? { setupDone: (state: GameState, seat: Seat) => done.reduce((next, f) => f(next, seat), state) } : {}),
        ...(hasDecisions ? {
            choices: (state: GameState, seat: Seat, d: FactionDecision) => handlers[d.key]?.choices(state, seat, d) ?? [],
            applyChoice: (state: GameState, seat: Seat, d: FactionDecision, value: Json) => {
                const handler = handlers[d.key];
                if (handler === undefined) throw new Error(`没有这个专属决策：${d.key}`);
                return handler.apply(state, seat, d, value);
            },
        } : {}),
        ...(Object.keys(actionHandlers).length > 0 ? {
            actions: (state: GameState, seat: Seat) => Object.entries(actionHandlers).flatMap(([action, a]) => {
                const listed = a.list(state, seat);
                return listed === null ? [] : [{ action, ...listed }];
            }),
            applyAction: (state: GameState, seat: Seat, action: string, args: Json) => {
                const handler = actionHandlers[action];
                if (handler === undefined) throw new Error(`没有这个专属行动：${action}`);
                return handler.apply(state, seat, args);
            },
        } : {}),
        ...(parts.some((p) => p.palaceDraftExtra === true) ? { palaceDraftExtra: true } : {}),
        ...(Object.keys(draftExtra).length > 0 ? { draftExtra } : {}),
        ...(parts.some((p) => p.stackedBuild === true) ? { stackedBuild: true } : {}),
        ...(parts.some((p) => p.stackedUpgrade === true) ? { stackedUpgrade: true } : {}),
        ...(parts.some((p) => p.outpostBuild === true) ? { outpostBuild: true } : {}),
        ...(parts.some((p) => p.secondWorkshop === true) ? { secondWorkshop: true } : {}),
        ...(statuses.length > 0 ? { status: (player: PlayerState) => mergeRows(statuses.flatMap((f) => f(player))) } : {}),
    };
}