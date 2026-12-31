// 触发器共用的东西（M7-3）：给"效果"（一份资源、几个附楼、任选学科前进几次），数版图上的东西，写说明。
import {
    chronoDecision, competencyOptions, gainResources, isAdjacent, geometryOf, structuresOn,
    type Applied, type Decision, type GameEvent, type GameState, type HexId, type Move, type Seat,
} from "@aoi/engine/aoi";
import { toEngineBundle, type CompetencyTake, type Params, type RecordBundle } from "../catalog/index.js";

/** 一次效果 */
export interface Effect {
    gain: RecordBundle;
    annexes: number;
    levels: number;
}

const key = (prefix: string, name: string) => (prefix === "" ? name : `${prefix}${name[0].toUpperCase()}${name.slice(1)}`);

/** 从参数里取出效果（清单里 effectParams 生成的那几个参数） */
export function effectOf(p: Params, prefix = ""): Effect {
    return {
        gain: (p[key(prefix, "gain")] ?? {}) as RecordBundle,
        annexes: (p[key(prefix, "annexes")] ?? 0) as number,
        levels: (p[key(prefix, "levels")] ?? 0) as number,
    };
}

/** 效果乘 n 倍（按数量给的时候） */
export function scaleEffect(e: Effect, n: number): Effect {
    const gain: RecordBundle = {};
    for (const [k, v] of Object.entries(e.gain)) gain[k as keyof RecordBundle] = (v ?? 0) * n;
    return { gain, annexes: e.annexes * n, levels: e.levels * n };
}

export const isEmptyEffect = (e: Effect): boolean => Object.keys(e.gain).length === 0 && e.annexes === 0 && e.levels === 0;

/** 把排出来的决策放进队列：平常放在最前面（和这个人手上别的决定并列，自己挑先做哪个） */
export type Place = (pending: Decision[], decisions: Decision[]) => Decision[];
export const atFront: Place = (pending, decisions) => [...decisions, ...pending];
export const atEnd: Place = (pending, decisions) => [...pending, ...decisions];
/** 组成城市时：放在这座城市"选城市板块"的决策后面（先选城市板块，再做派系给的事；和引擎的组城奖励一样） */
export const afterCityTile = (cityId: number): Place => (pending, decisions) => {
    const i = pending.findIndex((d) => d.kind === "cityTile" && d.cityId === cityId);
    return [...pending.slice(0, i + 1), ...decisions, ...pending.slice(i + 1)];
};

/**
 * 给 seat 一次效果：资源马上加（任选颜色的书排一个选颜色的决策），附楼加到手上，学科排 levels 个"任选学科前进 1 级"的决策。
 * id 是决策编号的前缀，要在这一步里不重复
 */
export function giveEffect(state: GameState, seat: Seat, effect: Effect, id: string, place: Place = atFront): Applied {
    if (isEmptyEffect(effect)) return { state, events: [] };
    let player = state.players[seat];
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    if (Object.keys(effect.gain).length > 0) {
        const bundle = toEngineBundle(effect.gain);
        const gained = gainResources(player, bundle);
        player = gained.player;
        events.push({ type: "resources", seat, delta: bundle, reason: "faction" });
        if (gained.bookChoices > 0) decisions.push({ id: `${id}-books`, seat, kind: "bookColor", count: gained.bookChoices });
        for (let i = 0; i < gained.chronos; i++) decisions.push(chronoDecision(`${id}-chrono-${i}`, seat));
    }
    if (effect.annexes > 0) {
        player = { ...player, annexes: player.annexes + effect.annexes };
        events.push({ type: "faction", seat, text: `手上多了 ${effect.annexes} 个附楼` });
    }
    for (let i = 0; i < effect.levels; i++) decisions.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
    return {
        state: {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? player : p)),
            pending: decisions.length > 0 ? place(state.pending, decisions) : state.pending,
        },
        events,
    };
}

/** 这一步是不是开局摆放（放初始工坊、开局变体放的大学 / 塔 / 宫殿） */
export const isSetupPlacement = (move: Move): boolean =>
    move.t === "decide" && (move.id.startsWith("initialWorkshop-") || move.id.startsWith("setup-"));

/** 版图上 seat 自己的附楼、行会、学校、城市有几个（中立建筑算放它的人的；拆过的格子两座都算） */
export function countOf(state: GameState, seat: Seat, what: string): number {
    if (what === "city") return state.cities.filter((c) => c.owner === seat).length;
    return Object.values(state.hexes)
        .flatMap((h) => structuresOn(h))
        .filter((s) => s.owner === seat)
        .filter((s) => (what === "annex" ? s.annex : s.type === what)).length;
}

/**
 * hex 直接相邻（地图上挨着，或者有桥连着；和吸能用同一个判断）的格子上，有没有别的玩家的建筑。
 * 别人放的中立建筑也算；双人局的中立派系不是玩家，不算（它也不吸能）
 */
export function othersAdjacent(state: GameState, seat: Seat, hex: HexId): boolean {
    const geo = geometryOf(state);
    return Object.entries(state.hexes).some(([id, h]) => {
        const hasOther = structuresOn(h).some((s) => s.owner !== seat && state.players[s.owner] !== undefined);
        if (!hasOther) return false;
        return id === hex || isAdjacent(geo, state.bridges, id, hex);
    });
}

// ---------- 说明 ----------

const UNIT: Record<keyof RecordBundle, string> = {
    coins: "金币", tools: "工具", scholars: "学者", power: "能量", books: "本任选颜色的书", vp: "分", unlocks: "解锁", chronos: "个时间旅行标记",
};

/** 一份资源写成"3 金币、1 工具" */
export function describeGain(gain: RecordBundle): string {
    return (Object.keys(UNIT) as (keyof RecordBundle)[]).filter((k) => (gain[k] ?? 0) > 0).map((k) => `${gain[k]} ${UNIT[k]}`).join("、");
}

/** 一次效果写成"3 金币、1 个附楼、任选学科前进 3 次" */
export function describeEffect(e: Effect): string {
    return [
        ...(Object.keys(e.gain).length > 0 ? [describeGain(e.gain)] : []),
        ...(e.annexes > 0 ? [`手上多 ${e.annexes} 个附楼`] : []),
        ...(e.levels > 0 ? [`任选学科前进 ${e.levels} 次（每次 1 级）`] : []),
    ].join("、");
}

// ---------- 效果 v2（M7-4） ----------

/** 效果 v2：M7-3 的三样，再加一门学科前进几级、几把免费铲子、拿一块能力板块（catalog 的 effect2Params） */
export interface Effect2 extends Effect {
    oneLevels: number;
    spades: number;
    /** 拿不拿能力板块、拿的那块给不给那一格的学科和书（共用的那一套，下面的 competencyDecision） */
    competency: CompetencyTake;
}

/** 从参数里取出效果 v2（prefix 是这一样的前缀，比如 "a"） */
export function effect2Of(p: Params, prefix: string): Effect2 {
    return {
        ...effectOf(p, prefix),
        oneLevels: (p[key(prefix, "oneLevels")] ?? 0) as number,
        spades: (p[key(prefix, "spades")] ?? 0) as number,
        competency: (p[key(prefix, "competency")] ?? "none") as CompetencyTake,
    };
}

export const isEmptyEffect2 = (e: Effect2): boolean => isEmptyEffect(e) && e.oneLevels === 0 && e.spades === 0 && e.competency === "none";

/**
 * 给 seat 一次效果 v2：M7-3 那三样照 giveEffect；再排"一门学科前进几级"、"几把免费铲子"、"选一块能力板块"的决策。
 * 免费铲子的决策写着可以接着建工坊；不在自己回合里拿到的，引擎统一改成只能改造（move.ts 的 terraformOnly）。
 * 能力板块拿完了就不给
 */
export function giveEffect2(state: GameState, seat: Seat, effect: Effect2, id: string, place: Place = atFront): Applied {
    const base = giveEffect(state, seat, effect, id, place);
    const decisions: Decision[] = [];
    if (effect.oneLevels > 0) decisions.push({ id: `${id}-one`, seat, kind: "scienceLevels", levels: effect.oneLevels });
    const competency = competencyDecision(base.state, seat, effect.competency, `${id}-competency`);
    if (competency !== null) decisions.push(competency);
    if (effect.spades > 0) decisions.push({ id: `${id}-spades`, seat, kind: "spades", spades: effect.spades, canBuild: true });
    if (decisions.length === 0) return base;
    return { state: { ...base.state, pending: place(base.state.pending, decisions) }, events: base.events };
}

/** 一次效果 v2 写成"2 工具、一门学科前进 3 级" */
export function describeEffect2(e: Effect2): string {
    return [
        ...(isEmptyEffect(e) ? [] : [describeEffect(e)]),
        ...(e.oneLevels > 0 ? [`一门学科前进 ${e.oneLevels} 级`] : []),
        ...(e.spades > 0 ? [`${e.spades} 把免费铲子（在自己的回合里拿到的可以接着建工坊）`] : []),
        ...(e.competency === "none" ? [] : [describeCompetency(e.competency)]),
    ].join("、");
}

// ---------- 拿一块能力板块（M7-4 v7，共用） ----------
// 效果 v2 的那一样、"建出某种建筑时另拿一块"都走这里：参数是 catalog 的 competencyParam，发放和说明是下面两个函数

/** 排一个"选一块能力板块"的决定；"plain" 的带上引擎的 plain 标记（不拿那一格的学科和书）。不拿、或者没有能拿的了，返回 null */
export function competencyDecision(state: GameState, seat: Seat, take: CompetencyTake, id: string): Decision | null {
    if (take === "none") return null;
    const options = competencyOptions(state, seat);
    if (options.length === 0) return null;
    return { id, seat, kind: "competency", options, ...(take === "plain" ? { plain: true as const } : {}) };
}

/** 给 seat 一块能力板块：排进决定队列（place 决定放哪） */
export function giveCompetency(state: GameState, seat: Seat, take: CompetencyTake, id: string, place: Place = atFront): Applied {
    const d = competencyDecision(state, seat, take, id);
    return d === null ? { state, events: [] } : { state: { ...state, pending: place(state.pending, [d]) }, events: [] };
}

/** "拿一块能力板块" / "拿一块能力板块（不拿那一格的学科和书）" */
export function describeCompetency(take: Exclude<CompetencyTake, "none">): string {
    return take === "plain" ? "拿一块能力板块（不拿那一格的学科和书）" : "拿一块能力板块";
}
