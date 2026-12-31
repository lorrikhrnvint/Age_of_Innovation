// 两个派系特殊行动（M7-4 清单 v2 第 1、2 项；圣禽族、魔盗者）。
//  - 每轮一次：统一以玩家身上的 specialsUsed（"faction"）为唯一事实源，每轮开始自动清空，并直接支持解锁（Lock Breaker）和八边形盖叉
//  - 默认算主行动（派系板上的八边形）；勾了"不算主行动"的是自由行动
//  - 一个派系只有一个八边形：和清单里别的"派系特殊行动"只能选一项（record 校验管）
import { negateBundle, payResources, type Applied, type GameState, type Json, type PlayerState, type Seat } from "@aoi/engine/aoi";
import { PICK_OPTIONS, REFILL_KEYS, toEngineBundle, type Params, type RecordBundle } from "../catalog/index.js";
import { describeEffect2, describeGain, effect2Of, giveEffect, giveEffect2, isEmptyEffect2, type Effect2 } from "./effects.js";
import type { Brick, ModulePart } from "./part.js";

/** 引擎用 player.specialsUsed 记这一轮用过的特殊行动；"faction" 就是派系板上的八边形 */
const SOURCE = "faction";

/** 这一轮做过派系特殊行动了没有（M7-5 起能力文件也用，从工具箱 kit.special 拿） */
export const used = (p: PlayerState): boolean => (p.specialsUsed ?? []).includes(SOURCE);
/** 记上（true）或清掉（false）"这一轮做过了" */
export const markUsed = (state: GameState, seat: Seat, value: boolean): GameState => ({
    ...state,
    players: state.players.map((q) => {
        if (q.seat !== seat) return q;
        const list = q.specialsUsed ?? [];
        const specialsUsed = value
            ? (list.includes(SOURCE) ? list : [...list, SOURCE])
            : list.filter((s) => s !== SOURCE);
        return { ...q, specialsUsed };
    }),
});

/** 占八边形的项共用：每轮开始清掉"用过了"、玩家卡片上的一行 */
export const common: Pick<ModulePart, "roundStart" | "status"> = {
    roundStart: (state, seat) => (used(state.players[seat]) ? { state: markUsed(state, seat, false), events: [] } : { state, events: [] }),
    status: (p) => [{ label: "派系特殊行动", value: used(p) ? "这一轮用过了" : "这一轮还能用" }],
};

/** 能力说明开头："派系特殊行动（每轮一次）" 或 "……（每轮一次，不算主行动）" */
export const head = (main: boolean) => `派系特殊行动（每轮一次${main ? "" : "，不算主行动"}）`;

/** 付出……，从 n 样里挑一样（圣禽族：付 5 金币，2 工具或一门学科前进 3 级） */
export const specialPick: Brick = (p: Params): ModulePart => {
    const cost = p.cost as RecordBundle;
    const main = p.free !== true;
    /** 填了的几样（空着的不算），记着原来是第几样：选法的 args 就是这个号 */
    const options: [number, Effect2][] = PICK_OPTIONS.map((prefix, i): [number, Effect2] => [i, effect2Of(p, prefix)]).filter(([, e]) => !isEmptyEffect2(e));
    const pay = describeGain(cost);
    const what = options.map(([, e]) => describeEffect2(e)).join("，或者 ");
    const line = `${head(main)}：${pay === "" ? "" : `付 ${pay}，`}${what}${options.length > 1 ? "（挑一样）" : ""}`;
    // 行动菜单的按钮写短的（长的那句在能力说明里）：有好几样时按钮写"派系特殊行动（付 5 金币）"，每种选法写"2 工具"；
    // 只有一样时写"派系特殊行动（付 5 金币）：2 工具"
    const button = `派系特殊行动${pay === "" ? "" : `（付 ${pay}）`}`;
    return {
        lines: [line],
        // 圣禽族角色卡上的橙色八边形位置（老版 617×413 卡按派系板 900×610 换算）
        spot: { x: 0.1225, y: 0.799, d: 0.219 },
        ...common,
        actions: {
            specialPick: {
                list: (state, seat) => {
                    const player = state.players[seat];
                    if (used(player) || payResources(player, toEngineBundle(cost)) === null) return null;
                    return {
                        label: options.length > 1 ? button : `${button}：${describeEffect2(options[0][1])}`, main,
                        ...(options.length > 1 ? { options: options.map(([i, e]) => ({ args: i, label: describeEffect2(e) })) } : {}),
                    };
                },
                apply: (state, seat, args: Json): Applied => {
                    const paid = payResources(state.players[seat], toEngineBundle(cost))!;
                    const after = markUsed({ ...state, players: state.players.map((q) => (q.seat === seat ? paid : q)) }, seat, true);
                    const chosen = options.length > 1 ? options.find(([i]) => i === args)! : options[0];
                    const r = giveEffect2(after, seat, chosen[1], `brick-${state.version}-special`);
                    const spent = Object.keys(cost).length === 0 ? [] : [{ type: "resources" as const, seat, delta: negateBundle(toEngineBundle(cost)), reason: "faction" as const }];
                    return { state: r.state, events: [...spent, ...r.events] };
                },
            },
        },
    };
};

/** 手上少的补上（魔盗者：书 ≤ 1 补 1 本、金币 ≤ 3 补 3、工具 ≤ 1 补 1）。一样都对不上时也能做，什么都拿不到 */
export const specialRefill: Brick = (p: Params): ModulePart => {
    const main = p.free !== true;
    const rows = REFILL_KEYS.filter(([k]) => (p[`${k}Gain`] as number) > 0).map(([k, name]) => ({ key: k, name, at: p[`${k}At`] as number, gain: p[`${k}Gain`] as number }));
    const unit: Record<string, string> = { coins: "金币", tools: "工具", books: "本任选颜色的书", power: "能量", scholars: "学者" };
    const line = `${head(main)}：${rows.map((r) => `${r.name}不多于 ${r.at} 时得 ${r.gain} ${unit[r.key]}`).join("；")}（对得上几样给几样，一样都对不上也能做）`;
    /** 现在手上有几个 */
    const have = (player: PlayerState, k: string): number => {
        if (k === "books") return Object.values(player.books).reduce((a, b) => a + b, 0);
        if (k === "power") return player.power[2];
        return player[k as "coins" | "tools" | "scholars"];
    };
    return {
        lines: [line],
        // 魔盗者角色卡上的橙色八边形位置（老版 617×413 卡按派系板 900×610 换算）
        spot: { x: 0.1225, y: 0.349, d: 0.217 },
        ...common,
        actions: {
            specialRefill: {
                list: (state, seat) => (used(state.players[seat]) ? null : { label: "派系特殊行动：手上少的补上", main }),
                apply: (state, seat): Applied => {
                    const player = state.players[seat];
                    const gain: RecordBundle = {};
                    for (const r of rows) if (have(player, r.key) <= r.at) gain[r.key] = r.gain;
                    const after = markUsed(state, seat, true);
                    if (Object.keys(gain).length === 0) return { state: after, events: [{ type: "faction", seat, text: "派系特殊行动：手上的都不少，什么都没拿到" }] };
                    return giveEffect(after, seat, { gain, annexes: 0, levels: 0 }, `brick-${state.version}-special`);
                },
            },
        },
    };
};
