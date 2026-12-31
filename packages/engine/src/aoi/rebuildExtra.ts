// 通用板块决策原语与回合奖励结算（供官方、扩展与已登记的板块模块共用）：
//  - 回合奖励板块的 pass 奖励汇总（含 BonusTileModule.onPass 钩子）与立即收入发放
//  - 与公共区交换回合奖励板块（bonusSwap）
//  - 两件事先做哪一件自选（order）与轨道单步推进（trackStep）
//  - 若干门各不相同的学科各前进 1 级（scienceThree）
//  - 免费工坊补铲决策构造（freeWorkshopSpadesDecision）
import { DISCIPLINES } from "./constants.js";
import { chronoDecision } from "./chrono.js";
import { bonusTileDef } from "./content/bonusTiles.js";
import { gainResources } from "./resources.js";
import { advanceScience } from "./science.js";
import { shipDecisions } from "./shipSkills.js";
import { structuresOn } from "./stack.js";
import { bonusTileModule } from "./tileExtension.js";
import { advanceTrackFree, type Track } from "./tracks.js";
import type { Applied } from "./turn.js";
import type {
    BonusTileId, Decision, Discipline, GameEvent, GameState, OrderStep, PlayerState, RuleError, Seat, StructureType,
} from "./types.js";

/** 版图上自己某种建筑有几座（白色的也算，拆过的格子两座都算） */
function countStructures(state: GameState, seat: Seat, types: StructureType[]): number {
    return Object.values(state.hexes).flatMap((h) => structuresOn(h))
        .filter((s) => s.owner === seat && types.includes(s.type)).length;
}

// ---------- 回合奖励板块的 pass 奖励 ----------

/**
 * 一块回合奖励板块在 pass 时给的东西：按建筑数得分 / 学科前进、每座桥几分、
 * 每几个贸易标记前进几级，以及已登记扩展板块的 onPass 钩子。
 * pass 换板块和"与公共区交换"（bonusSwap）都用这一份
 */
export function bonusTilePassRewards(
    state: GameState, seat: Seat, tile: BonusTileId | null, idPrefix: string,
): { player: PlayerState; events: GameEvent[]; decisions: Decision[] } {
    const p = state.players[seat];
    let player = p;
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    if (tile === null) return { player, events, decisions };
    const def = bonusTileDef(tile, state.options);

    const pass = def.pass;
    if (pass !== undefined) {
        const count = countStructures(state, seat, pass.buildings);
        if (pass.vp > 0 && count > 0) {
            player = { ...player, vp: player.vp + pass.vp * count };
            events.push({ type: "resources", seat, delta: { vp: pass.vp * count }, reason: "pass" });
        }
        for (let i = 0; i < count * pass.levels; i++) {
            decisions.push({ id: `${idPrefix}-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
    }
    if (def.passBridgeVp !== undefined) {
        const bridges = state.bridges.filter((b) => b.owner === seat).length;
        const vp = def.passBridgeVp * bridges;
        if (vp > 0) {
            player = { ...player, vp: player.vp + vp };
            events.push({ type: "resources", seat, delta: { vp }, reason: "pass" });
        }
    }
    // 船扩「跳过信仰+船」：版图上自己每 per 个贸易标记，任选学科前进 levels 级
    if (def.passTradeMarks !== undefined) {
        const marks = Object.values(state.hexes).reduce((sum, h) => sum + (h.marks ?? []).filter((m) => m === seat).length, 0);
        const levels = Math.floor(marks / def.passTradeMarks.per) * def.passTradeMarks.levels;
        for (let i = 0; i < levels; i++) {
            decisions.push({ id: `${idPrefix}-marks-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
    }
    const modPass = bonusTileModule(tile)?.onPass;
    if (modPass !== undefined) {
        const current: GameState = { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)) };
        const extra = modPass(current, seat, idPrefix);
        player = extra.player;
        events.push(...extra.events);
        decisions.push(...extra.decisions);
    }
    return { player, events, decisions };
}

/**
 * 立即发放一块回合奖励板块上的全部收入奖励（固定资源、选色书、时间旅行标记、收入学科前进、船扩收入帆船）。
 * 拆城扩能力板块 27（applyBonusSwap）与 DIY 宫殿 #40（奖励板宫殿）共用同一套标准管道
 */
export function grantBonusTileIncome(
    state: GameState, seat: Seat, tile: BonusTileId, idPrefix: string,
): { player: PlayerState; events: GameEvent[]; decisions: Decision[] } {
    const def = bonusTileDef(tile, state.options);
    const income = { ...def.income };
    const gained = gainResources(state.players[seat], income);
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    if (Object.keys(income).length > 0) events.push({ type: "resources", seat, delta: income, reason: "bonusTile" });
    if (gained.bookChoices > 0) decisions.push({ id: `${idPrefix}-books`, seat, kind: "bookColor", count: gained.bookChoices });
    for (let i = 0; i < gained.chronos; i++) decisions.push(chronoDecision(`${idPrefix}-chrono-${i}`, seat));
    for (let i = 0; i < (def.incomeLevels ?? 0); i++) {
        decisions.push({ id: `${idPrefix}-levels-${i}`, seat, kind: "scienceLevels", levels: 1 });
    }
    if ((def.incomeShips ?? 0) > 0) {
        const players = state.players.map((q) => (q.seat === seat ? gained.player : q));
        decisions.push(...shipDecisions({ ...state, players }, seat, def.incomeShips!, `${idPrefix}-ship`));
    }
    return { player: gained.player, events, decisions };
}

// ---------- 能力板块 27：与公共区的回合奖励板块交换 ----------

/** 公共区现在摆着的回合奖励板块（没有就不排决策：玩家口述里公共区一定还有能换的） */
export function bonusSwapDecision(state: GameState, seat: Seat, id: string): Decision | null {
    const options = state.board.bonusTiles.map((t) => t.id);
    return options.length === 0 ? null : { id, seat, kind: "bonusSwap", options };
}

export function validateBonusSwap(state: GameState, seat: Seat, tile: BonusTileId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "bonusSwap") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!d.options.includes(tile)) return "invalid-choice";
    return null;
}

/**
 * 换回合奖励板块（能力板块 27 拿到时的一次性效果）。玩家口述的口径：
 *  1. 交出去那块（旧板块）的跳过奖励整份结算——按旧板块的 pass 算
 *  2. 换进来那块（新板块）当场拿它印着的收入奖励；拿到手以后它的"拿着时"能力立刻生效、
 *     本大轮跳过阶段按新板块的跳过奖励结算（这些都由 bonusTile 本身实现，不需要这里再做）
 *  3. 交出去的旧板块放回公共区、正面朝上、上面没有金币（和 pass 一样）
 * 手上还没有板块（开局就拿到这块能力板块）时只拿不退：等于直接从公共区拿一块
 */
export function applyBonusSwap(state: GameState, seat: Seat, tile: BonusTileId): Applied {
    const d = state.pending[0];
    const p = state.players[seat];
    const old = p.bonusTile;
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    let player = p;

    // 1. 旧板块的跳过奖励整份结算
    if (old !== null) {
        const settled = bonusTilePassRewards(state, seat, old, `swap-${state.version}`);
        player = settled.player;
        events.push(...settled.events);
        decisions.push(...settled.decisions);
    }

    // 2. 新板块当场拿金币（公共区积攒的）和完整收入奖励（含选色书、时间标记、收入学科前进、船扩收入帆船）
    const taken = state.board.bonusTiles.find((t) => t.id === tile);
    let tiles = state.board.bonusTiles.filter((t) => t.id !== tile);
    if (old !== null) tiles = [...tiles, { id: old, coins: 0 }];
    const withSettled: GameState = {
        ...state,
        players: state.players.map((q) => (q.seat === seat ? { ...player, bonusTile: tile } : q)),
        board: { ...state.board, bonusTiles: tiles },
    };
    const inc = grantBonusTileIncome(withSettled, seat, tile, `${d.id}-income`);
    player = inc.player;
    if (taken !== undefined && taken.coins > 0) player = { ...player, coins: player.coins + taken.coins };
    events.push({ type: "tileTaken", seat, tile, kind: "bonus" }, ...inc.events);
    if (taken !== undefined && taken.coins > 0) {
        events.push({ type: "resources", seat, delta: { coins: taken.coins }, reason: "bonusTile" });
    }
    decisions.unshift(...inc.decisions);

    return {
        state: {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            board: { ...state.board, bonusTiles: tiles },
            pending: [...decisions, ...state.pending.slice(1)],
        },
        events,
    };
}

// ---------- 书行动 16、21：两件事先做哪一件自己定 ----------

/** 排队里"两件事先做哪件"的一步（OrderStep 的写法见 types.ts）：建桥、几把免费铲子（改造并建造）、航行轨前进几级 */

/** 把一步拼成决策。航行轨前进不用玩家再选，排一个只确认的 trackStep */
function orderStepDecision(step: OrderStep, id: string, seat: Seat): Decision {
    if (step === "bridge") return { id, seat, kind: "bridge" };
    if ("spade" in step) return { id, seat, kind: "spades", spades: step.spade, canBuild: true };
    return { id, seat, kind: "trackStep", track: "sailing", steps: step.sailing };
}

export function validateOrder(state: GameState, seat: Seat, first: number): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "order") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!Number.isInteger(first) || first < 0 || first >= d.steps.length) return "invalid-choice";
    return null;
}

/** 按选的顺序把两件事排进队列（先做的事在前面）。调用前先用 validateOrder 检查 */
export function applyOrder(state: GameState, seat: Seat, first: number): Applied {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "order") return { state, events: [] };
    const id = d.id;
    const order: OrderStep[] = first === 0 ? [d.steps[0], d.steps[1]] : [d.steps[1], d.steps[0]];
    const decisions = order.map((step, i) => orderStepDecision(step, `${id}-${i}`, seat));
    return { state: { ...state, pending: [...decisions, ...state.pending.slice(1)] }, events: [] };
}

export function validateTrackStep(state: GameState, seat: Seat): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "trackStep") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    return null;
}

/** 轨道前进（照常拿这一格的奖励）。调用前先用 validateTrackStep 检查 */
export function applyTrackStep(state: GameState, seat: Seat): Applied {
    const d = state.pending[0];
    const track: Track = d.kind === "trackStep" ? d.track : "sailing";
    const steps = d.kind === "trackStep" ? d.steps : 1;
    return advanceTrackFree({ ...state, pending: state.pending.slice(1) }, seat, track, steps, `${d.id}-books`);
}

// ---------- 书行动 20：三门各不相同的学科各前进 1 级 ----------

export function validateScienceThree(state: GameState, seat: Seat, disciplines: Discipline[]): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "scienceThree") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (disciplines.length !== d.levels) return "invalid-choice";
    if (!disciplines.every((discipline) => DISCIPLINES.includes(discipline))) return "invalid-choice";
    if (new Set(disciplines).size !== disciplines.length) return "invalid-choice"; // 3 门各不相同
    return null;
}

/** 三门各不相同的学科各前进 1 级。调用前先用 validateScienceThree 检查 */
export function applyScienceThree(state: GameState, seat: Seat, disciplines: Discipline[]): Applied {
    let next: GameState = { ...state, pending: state.pending.slice(1) };
    const events: GameEvent[] = [];
    // 按学科顺序推进，这样同一批里到 7 级的钥匙决策排在前面
    for (const discipline of DISCIPLINES.filter((d) => disciplines.includes(d))) {
        const advanced = advanceScience(next, seat, discipline, 1);
        next = advanced.state;
        events.push(...advanced.events);
    }
    return { state: next, events };
}

// ---------- 书行动 14：免费工坊，缺的铲子用工具补 ----------

/** 14 号：立刻免费建 1 座工坊。故意排成 0 把免费铲子的"改造并建造"：缺的铲子按改造等级付工具，工坊本身不要钱 */
export function freeWorkshopSpadesDecision(id: string, seat: Seat): Decision {
    return { id, seat, kind: "spades", spades: 0, canBuild: true, freeWorkshop: true, topUp: true };
}
