// 电脑玩家：联机的人机对战、本地试玩的"随机走"都用它挑下一步。
// 能走哪些由 getLegalMoves 说了算，这里只负责"挑哪一条"。挑法和 random.test.ts 里的机器人一样。
import { LAST_ROUND } from "./constants.js";
import { neighbors } from "./map.js";
import { geometryOf } from "./reach.js";
import { terrainDistance } from "./terrain.js";
import type { BotStrength, GameState, HexId, Move, Seat } from "./types.js";

/** 还没做主行动时：能升级的话多大机会去升级；建造和升级加起来多大机会 */
const UPGRADE_CHANCE = 0.6;
const BUILD_OR_UPGRADE_CHANCE = 0.8;

/** 只剩"小动作"（派学者、只改造不建造……）时，多大机会 pass */
const PASS_WHEN_ONLY_MINOR = 0.3;

/** 自由行动：电脑不做，免得来回转换（船厂兑换也不做：选了"5 箱换 1 铲 + 1 书"就锁死成"改造并建造"） */
const FREE: Move["t"][] = ["convert", "sacrificePower", "shipExchange"];

// ---------- 开了开关的电脑（SetupOptions.bots）多出来的几个数 ----------

/**
 * 开了"无视资源"的电脑每轮做几个主行动就 pass（强度三档）。它不缺资源，永远有事可做，只能靠这个数收手；
 * 这个数同时决定它多碍事、能拿多少分
 */
export const BOT_ACTIONS_PER_ROUND: Record<BotStrength, number> = { low: 4, mid: 6, high: 8 };

/** 开了"无视资源"的电脑：还有空的能量行动格 / 书本行动格时，多大机会这一回合去占一个（给什么都占，占住了别人就用不了） */
const TAKE_SPACE_CHANCE = 0.3;

/** 开了"无视航行轨 / 改造轨"的电脑：选格子时多大机会挑挨着别人建筑的（没有这样的格子就随便挑） */
const NEAR_OTHERS_CHANCE = 0.7;

/** 开了开关的电脑：能建造时多大机会去建造（剩下的到 80% 为止去升级）。普通电脑是反过来的：先 60% 升级 */
const SWITCH_BUILD_CHANCE = 0.5;

/** 模拟调强度用：不传就按开局设置里这个电脑的强度 */
export interface BotTuning {
    actionsPerRound?: number;
}

/**
 * 从能走的指令 moves（getLegalMoves 给的，不能是空的）里挑一条：
 *  - 在做决定：不放弃好处（吸能一定吸，学科前进、建桥、铲子等不选"放弃"），在剩下的里随便挑；
 *    铲子能顺手建工坊就建，挑要铲得最少的格子，不只用一部分铲子（见下面的"两条偏好"）
 *  - 主行动做完了：结束回合
 *  - 还没做主行动：能建造、升级时多半去建造、升级（地图上东西多，城市、吸能都会出现）。
 *    能升级时 60% 去升级（原来升级和建造混在一起随便挑，只有一半左右），剩下的到 80% 为止去建造
 *    （不能升级时建造占 80%，不能建造时升级占 80%）；
 *    否则看要不要 pass：
 *      - 第 6 轮：pass 拿不到回合奖励板块，提早 pass 没好处，只要还有主行动能做就不 pass
 *      - 别的轮：还有"有意义的行动"（建造、升级、推轨道、能量行动、书本行动、研发、特殊行动）时不主动 pass；
 *        只剩派学者、只改造不建造这类小动作时 30% pass
 *      - 一个主行动都做不了：只能 pass
 *    不 pass 就从主行动里随便挑（能建造时不挑只改造不建造的）
 *  - 两条偏好（开没开开关的电脑都有）：
 *      - 铲地：在能选的格子里只挑要铲得最少的（家园地形的格子 0 铲，最先挑）；能建就建，不只改造
 *      - 升级：只挑挨着别人建筑最多的那些建筑升级（都不挨着就随便挑）。免费升行会的书本行动也一样
 * random 是 [0, 1) 的随机数，不传就用 Math.random；测试里传一个带种子的，每次挑的都一样
 */
/** 船只移动进行中：优先直接踩到对手建筑贸易，其次把免费步数走完，走完就结束船只移动 */
function pickShipMoveStep(state: GameState, moves: Move[], any: (list: Move[]) => Move): Move | null {
    const shipMoves = moves.filter((m): m is Extract<Move, { t: "shipMove" }> => m.t === "shipMove");
    const trades = shipMoves.filter((m) => state.hexes[m.to]?.structure != null);
    if (trades.length > 0) return any(trades);
    const freeSteps = shipMoves.filter((m) => m.power !== true);
    if (freeSteps.length > 0) return any(freeSteps);
    return moves.find((m) => m.t === "shipMoveEnd") ?? null;
}

export function pickRandomMove(state: GameState, moves: Move[], random: () => number = Math.random, tuning: BotTuning = {}): Move {
    const any = (list: Move[]) => list[Math.floor(random() * list.length)];
    // 开了开关的电脑另有一套挑法；没开的（还有本地试玩的"随机走"）和以前一模一样
    const seat = state.pending[0]?.seat ?? state.turn?.seat;
    if (seat !== undefined && state.players[seat]?.free !== undefined) return pickWithSwitches(state, seat, moves, random, tuning);
    const better = (list: Move[]) => (seat === undefined ? list : preferBetter(state, seat, list));
    if (state.pending.length > 0) {
        const useful = moves.filter((m) => !isDecline(m));
        const pool = useful.length > 0 ? useful : moves;
        const withBuild = pool.filter((m) => m.t === "decide" && m.choice.kind === "spades" && "build" in m.choice && m.choice.build);
        return any(better(finishSpades(withBuild.length > 0 ? withBuild : pool)));
    }
    if (state.turn?.shipMoveActive === true) {
        const step = pickShipMoveStep(state, moves, any);
        if (step !== null) return step;
    }
    const end = moves.find((m) => m.t === "endTurn");
    if (end) return end;
    const passes = moves.filter((m) => m.t === "pass");
    // "免费升行会"有不升级的写法：能升的时候不选不升
    const main = moves.filter((m) => m.t !== "pass" && m.t !== "endTurn" && !FREE.includes(m.t))
        .filter((m) => !(m.t === "bookAction" && m.id === "freeGuild" && m.hex === undefined
            && moves.some((x) => x.t === "bookAction" && x.id === "freeGuild" && x.hex !== undefined)));
    const upgrades = better(main.filter((m) => m.t === "upgrade"));
    const builds = better(main.filter((m) => m.t === "terraformAndBuild" && m.build));
    const r = random();
    if (upgrades.length > 0 && r < UPGRADE_CHANCE) return any(upgrades);
    if (builds.length > 0 && r < BUILD_OR_UPGRADE_CHANCE) return any(builds);
    if (upgrades.length > 0 && r < BUILD_OR_UPGRADE_CHANCE) return any(upgrades);
    if (main.length === 0) return any(passes.length > 0 ? passes : moves);
    if (passes.length > 0 && state.round !== LAST_ROUND && !main.some(isMeaningful) && random() < PASS_WHEN_ONLY_MINOR) return any(passes);
    // 铲完尽量建：能建造时不挑只改造不建造的
    const rest = builds.length > 0 ? main.filter((m) => !(m.t === "terraformAndBuild" && !m.build)) : main;
    const picked = any(rest);
    // 挑中的是铲地、升级这一类：在同一类里再按偏好挑一次
    const same = rest.filter((m) => groupOf(m) !== undefined && groupOf(m) === groupOf(picked));
    return same.length > 1 ? any(better(same)) : picked;
}

/**
 * 开了开关的电脑怎么挑。目的是让它更碍事，同时分数还能和人比：
 *  - 无视资源：
 *      - 这一轮做满 BOT_ACTIONS_PER_ROUND 个主行动就 pass（没有主行动能做也 pass）
 *      - 还有空的能量行动格、书本行动格时，30% 去占一个（每一格机会一样，给什么都占）
 *      - 吸能要扣分的不吸（能量对它没用）
 *  - 无视航行轨 / 改造轨（两条轨按推到头算：航行 3 级、每铲 1 工具）：
 *      - 不推这两条轨（对它没用）
 *      - 选格子（建造、免费铲子、中立建筑、时间旅行板块）时 70% 挑挨着别人建筑的
 *  - 两个都一样的：只改造不建造的不做（只剩它能做的话就 pass）；
 *    建造 50%、升级到 80%（普通电脑是先 60% 升级；它升级随时升得起，那样几乎不出新建筑）；剩下的先随机挑一类行动，再在这一类里随机挑一条
 *    （不按条数挑：研发创新、书本行动一类里有很多条，按条数挑会老是挑到它们）
 *  - 两条偏好和普通电脑一样（铲地挑铲得少的、能建就建，升级挑挨着别人多的），排在"70% 挑挨着别人"之后
 */
function pickWithSwitches(state: GameState, seat: Seat, moves: Move[], random: () => number, tuning: BotTuning): Move {
    const any = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
    const p = state.players[seat];
    const free = p.free!;
    /** 有挨着别人建筑的就 70% 从里面挑 */
    const preferNearOthers = (list: Move[]): Move[] => {
        if (free.tracks !== true) return list;
        const near = list.filter((m) => { const hex = hexOf(m); return hex !== undefined && isNearOthers(state, seat, hex); });
        return near.length > 0 && random() < NEAR_OTHERS_CHANCE ? near : list;
    };
    /** 两条偏好（铲地挑铲得少的，升级挑挨着别人多的），放在"挨着别人"之后 */
    const better = (list: Move[]) => preferBetter(state, seat, list);

    if (state.pending.length > 0) {
        // 无视资源：要扣分的吸能不吸（对这些吸能来说"不要"才是该选的）。
        // 同一个人的几个决定是并列的，moves 里可能有好几个决定的选项，所以按决定的编号认，不能只看队列第一个
        const paidLeech = new Set(free.resources === true
            ? state.pending.filter((d) => d.seat === seat && d.kind === "leech" && d.vpCost > 0).map((d) => d.id)
            : []);
        const useful = moves.filter((m) => (m.t === "decide" && m.choice.kind === "leech" && paidLeech.has(m.id) ? !m.choice.accept : !isDecline(m)));
        const pool = useful.length > 0 ? useful : moves;
        const withBuild = pool.filter((m) => m.t === "decide" && m.choice.kind === "spades" && "build" in m.choice && m.choice.build);
        return any(better(preferNearOthers(finishSpades(withBuild.length > 0 ? withBuild : pool))));
    }
    if (state.turn?.shipMoveActive === true) {
        const step = pickShipMoveStep(state, moves, any);
        if (step !== null) return step;
    }
    const end = moves.find((m) => m.t === "endTurn");
    if (end) return end;
    const passes = moves.filter((m) => m.t === "pass");
    let main = moves.filter((m) => m.t !== "pass" && m.t !== "endTurn" && !FREE.includes(m.t) && m.t !== "unlock")
        .filter((m) => !(m.t === "bookAction" && m.id === "freeGuild" && m.hex === undefined
            && moves.some((x) => x.t === "bookAction" && x.id === "freeGuild" && x.hex !== undefined)));
    if (free.tracks === true) main = main.filter((m) => m.t !== "advanceTrack");
    // 只改造不建造的不做：对它来说铲子很便宜（两个开关都开的话不要钱），让它挖的话"每铲得分"的那一轮能白拿很多分
    const digging = (m: Move) => m.t === "terraformAndBuild" && !m.build;
    if (passes.length > 0 || main.some((m) => !digging(m))) main = main.filter((m) => !digging(m));
    if (main.length === 0) return any(passes.length > 0 ? passes : moves);

    if (free.resources === true) {
        const strength = state.options.bots?.find((b) => b.seat === seat)?.strength ?? "mid";
        const limit = tuning.actionsPerRound ?? BOT_ACTIONS_PER_ROUND[strength];
        if (passes.length > 0 && (p.botActions ?? 0) >= limit) return any(passes);
        // 占一个行动格：先挑哪一格，再挑这一格的一条指令
        const spaces = main.filter((m) => (m.t === "powerAction" && m.occupied !== true) || m.t === "bookAction");
        if (spaces.length > 0 && random() < TAKE_SPACE_CHANCE) {
            const key = any([...new Set(spaces.map(spaceKey))]);
            return any(spaces.filter((m) => spaceKey(m) === key));
        }
    }
    const upgrades = better(main.filter((m) => m.t === "upgrade"));
    const builds = main.filter((m) => m.t === "terraformAndBuild" && m.build);
    const r = random();
    // 建造排在前面：它升级随时都升得起，照普通电脑"能升级就 60% 升级"的话几乎不出新建筑，占不了地方
    if (builds.length > 0 && r < SWITCH_BUILD_CHANCE) return any(better(preferNearOthers(builds)));
    if (upgrades.length > 0 && r < BUILD_OR_UPGRADE_CHANCE) return any(upgrades);
    if (builds.length > 0 && r < BUILD_OR_UPGRADE_CHANCE) return any(better(preferNearOthers(builds)));
    // 没开"无视资源"的：和普通电脑一样，只剩小动作时 30% pass
    if (free.resources !== true && passes.length > 0 && state.round !== LAST_ROUND && !main.some(isMeaningful) && random() < PASS_WHEN_ONLY_MINOR) return any(passes);
    const kind = any([...new Set(main.map((m) => m.t))]);
    const ofKind = main.filter((m) => m.t === kind);
    const picked = any(preferNearOthers(ofKind));
    // 挑中的是铲地、升级这一类（书本行动里的免费升行会也算）：在同一类里再按偏好挑一次
    const same = ofKind.filter((m) => groupOf(m) !== undefined && groupOf(m) === groupOf(picked));
    return same.length > 1 ? any(better(preferNearOthers(same))) : picked;
}

/** 这条指令占的是哪个行动格（能量行动、书本行动） */
function spaceKey(m: Move): string {
    return m.t === "powerAction" || m.t === "bookAction" ? `${m.t}:${m.id}` : m.t;
}

/** 这条指令选的是哪一格（没有选格子的返回 undefined） */
function hexOf(m: Move): HexId | undefined {
    if (m.t === "terraformAndBuild") return m.hex;
    if (m.t === "decide" && "hex" in m.choice && typeof m.choice.hex === "string") return m.choice.hex;
    return undefined;
}

/** 这一格挨着别的玩家的建筑（紧挨着的 6 格里有） */
function isNearOthers(state: GameState, seat: Seat, hex: HexId): boolean {
    return neighbors(geometryOf(state), hex).some((n) => {
        const owner = state.hexes[n]?.structure?.owner;
        return owner !== undefined && owner !== seat;
    });
}

// ---------- 两条偏好：铲地挑要铲得少的，升级挑挨着别人多的 ----------

/** 这一格改成 seat 的家园地形要几铲 */
function spadesNeeded(state: GameState, seat: Seat, hex: HexId): number {
    return terrainDistance(state.hexes[hex].terrain, state.players[seat].homeTerrain);
}

/** 这一格挨着几座别的玩家的建筑（共用一条边的，加上桥对岸的） */
function othersNearby(state: GameState, seat: Seat, hex: HexId): number {
    const around = new Set(neighbors(geometryOf(state), hex));
    for (const b of state.bridges) {
        if (b.a === hex) around.add(b.b);
        if (b.b === hex) around.add(b.a);
    }
    let count = 0;
    for (const n of around) {
        const owner = state.hexes[n]?.structure?.owner;
        if (owner !== undefined && owner !== seat) count++;
    }
    return count;
}

/** 铲地的指令（改造并建造、用免费铲子）铲的是哪一格；不是铲地的返回 undefined */
function digHex(m: Move): HexId | undefined {
    if (m.t === "terraformAndBuild") return m.hex;
    if (m.t === "decide" && m.choice.kind === "spades" && "hex" in m.choice) return m.choice.hex;
    return undefined;
}

/** 升级的指令（升级、免费升行会）升的是哪一格；不是升级的返回 undefined */
function upgradeHex(m: Move): HexId | undefined {
    if (m.t === "upgrade") return m.hex;
    if (m.t === "bookAction" && m.id === "freeGuild") return m.hex;
    return undefined;
}

/** 同一类指令（按偏好挑的时候放在一起比）：铲地分"建 / 不建"两类，升级、免费升行会各一类；别的不分类 */
function groupOf(m: Move): string | undefined {
    if (m.t === "terraformAndBuild") return m.build ? "build" : "dig";
    if (upgradeHex(m) !== undefined) return m.t;
    return undefined;
}

/** 只留 score 最小的那些（list 不能是空的） */
function lowest<T>(list: T[], score: (x: T) => number): T[] {
    const scores = list.map(score);
    const best = Math.min(...scores);
    return list.filter((_, i) => scores[i] === best);
}

/**
 * 按两条偏好筛一遍：
 *  - 全是铲地的：只留要铲得最少的格子
 *  - 全是升级的：只留挨着别人建筑最多的（都是 0 的话就是全部）
 * 混着别的指令的不筛（不知道该怎么比），原样返回
 */
function preferBetter(state: GameState, seat: Seat, list: Move[]): Move[] {
    if (list.length < 2) return list;
    if (list.every((m) => digHex(m) !== undefined)) return lowest(list, (m) => spadesNeeded(state, seat, digHex(m)!));
    if (list.every((m) => upgradeHex(m) !== undefined)) return lowest(list, (m) => -othersNearby(state, seat, upgradeHex(m)!));
    return list;
}

/**
 * 铲完尽量建：免费铲子的选项里，"只用其中几把"（use，剩下的留给下一格）不挑，
 * 这样这一格能改到家园地形，之后能建工坊。只剩这种选项时照挑
 */
function finishSpades(list: Move[]): Move[] {
    const whole = list.filter((m) => !(m.t === "decide" && m.choice.kind === "spades" && "use" in m.choice && m.choice.use !== undefined));
    return whole.length > 0 ? whole : list;
}

/** 有意义的主行动：有这些可做时电脑不主动 pass。派学者、只改造不建造算"小动作"，不在这里 */
function isMeaningful(m: Move): boolean {
    switch (m.t) {
        case "terraformAndBuild": return m.build;
        case "upgrade":
        case "advanceTrack":
        case "powerAction":
        case "bookAction":
        case "developInnovation":
        case "specialAction":
        case "factionAction":
        case "palaceAction":
            return true;
        default:
            return false;
    }
}

/**
 * 放弃好处的选项：吸能选"不要"；学科前进、建桥、用铲子、放中立建筑等选"放弃"（skip）。
 * 电脑有别的可选时不选这些
 */
function isDecline(m: Move): boolean {
    if (m.t !== "decide") return false;
    const c = m.choice;
    if (c.kind === "leech") return !c.accept;
    return "skip" in c && c.skip === true;
}

/**
 * 现在的决定是不是开局摆放：放初始工坊，还有放完工坊以后奥马尔的中立塔、僧侣的大学。
 * 人机对战里，电脑的这几个决定由人替它做（摆在哪儿对整局影响太大，随机放没法玩），别的都由电脑随机走
 */
export function isSetupPlacement(state: GameState): boolean {
    const d = state.pending[0];
    return state.phase === "setup" && d !== undefined && (d.kind === "initialWorkshop" || d.kind === "placeBuilding");
}