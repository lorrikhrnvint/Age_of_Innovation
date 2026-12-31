// 派系能力（M3-5）。数据在 content/factions.ts。
//  - factionOf：这位玩家的派系在这局实际用的那一份（官方版；开了"派系强化包""DIY 平衡"时盖上改过的项）
//  - factionTriggers：一步做完以后，看发生了哪些事，给派系能力的奖励（applyMove 里调用）
//  - 奥马尔（DIY）建大学时的"塔和行会对调"：决策 swapTower
// 别的派系能力写在用到它的地方：圣者在 round.ts（科学奖励），魔术师在 powerActions.ts，
// 哲学家、通灵者的特殊行动在 specialActions.ts。
import { bonusTileBook, competencyOptions, competencyPosition } from "./competency.js";
import { chronoDecision } from "./chrono.js";
import { BUILDINGS_TOTAL } from "./constants.js";
import { competencyDef } from "./content/competencies.js";
import { innovationDef } from "./content/innovations.js";
import { LIBELLAS_TILES, factionDef, type FactionDef } from "./content/factions.js";
import { modified } from "./extension.js";
import { addBundles, gainResources, scaleBundle } from "./resources.js";
import { advanceScience } from "./science.js";
import { geometryOf } from "./reach.js";
import { isRiverside } from "./roundScore.js";
import { canSingleUpgradeHex } from "./stack.js";
import { terrainDistance } from "./terrain.js";
import type { Applied } from "./turn.js";
import type { CompetencyId, Decision, GameEvent, GameState, HexId, LibellasTileId, PlayerState, ResourceBundle, RuleError, Seat } from "./types.js";

/** seat 的派系在这局用的那一份 */
export function factionOf(state: GameState, seat: Seat): FactionDef {
    return factionDef(state.players[seat].faction, state.options);
}

/**
 * 把 decisions 插到城市 cityId 的"选城市板块"决策后面；没有这个决策（城市板块拿完了）就插在最前面。
 * 这样组成城市以后，先选城市板块，再做派系给的事
 */
function afterCityTile(pending: Decision[], cityId: number, decisions: Decision[]): Decision[] {
    const i = pending.findIndex((d) => d.kind === "cityTile" && d.cityId === cityId);
    return [...pending.slice(0, i + 1), ...decisions, ...pending.slice(i + 1)];
}

/**
 * 这一步发生的事触发的派系能力：
 *  - 改造了地形：每用一把铲子，得到 perSpade（哥布林）；再任选学科前进 perSpadeLevels 次（哥布林 pyc）
 *  - 在河边建了工坊：得到 riverWorkshop（航海家，开局放的工坊不算）；再任选学科前进 riverWorkshopLevels 次（航海家 pyc）
 *  - 组成了城市：任选学科前进几次、几本任选颜色的书（猫人族）；
 *    几能量，再来一次改造并建造：1 把免费铲子，建工坊不花钱（蜥蜴）
 *  - 拿了能力板块：另外拿 1 本这一列学科的书（哲学家）；再选一块专属能力板块（蜻蜓人，前 4 次）
 *  - 建了工坊、规划板上的工坊第一次都建出去了：拿一块能力板块（僧侣 DIY，一局一次）
 *  - 升级出宫殿、大学，或者放下中立宫殿、中立大学：1 工具，再来一次带免费铲子的改造并建造（贵族）
 *  - 做了书本行动：3 分，任选学科前进 1 级（机械人）；DIY 版付了 X 本书：X 分，选一门学科前进 X 级
 * 资源马上加，事件的 reason 是 "faction"；要玩家选的排成决策
 */
export function factionTriggers(state: GameState, events: GameEvent[], beforePhase: GameState["phase"] = state.phase): Applied {
    let next = state;
    const out: GameEvent[] = [];
    // 任选学科前进 count 次（每次 1 级）：排在队列最前面，和这个人手上别的决定并列（自己挑先做哪个）。
    // 编号里带上这是这一步的第几件事（index），同一步里两件事各排各的也不会重号
    const levelChoices = (seat: Seat, count: number, index: number, source: string) => {
        if (count <= 0) return;
        const decisions: Decision[] = Array.from({ length: count }, (_, i) => (
            { id: `faction-${state.version}-${index}-${source}-level-${i}`, seat, kind: "scienceLevels", levels: 1 }
        ));
        next = { ...next, pending: [...decisions, ...next.pending] };
    };
    const gain = (seat: Seat, bundle: ResourceBundle, id: string) => {
        const gained = gainResources(next.players[seat], bundle);
        const added: Decision[] = [
            ...(gained.bookChoices > 0 ? [{ id: `${id}-books`, seat, kind: "bookColor" as const, count: gained.bookChoices }] : []),
            ...Array.from({ length: gained.chronos }, (_, i) => chronoDecision(`${id}-chrono-${i}`, seat)),
        ];
        const pending: Decision[] = added.length > 0 ? [...added, ...next.pending] : next.pending;
        next = { ...next, players: next.players.map((p) => (p.seat === seat ? gained.player : p)), pending };
        out.push({ type: "resources", seat, delta: bundle, reason: "faction" });
    };
    for (const [index, e] of events.entries()) {
        if (!("seat" in e) || next.players[e.seat] === undefined) continue;
        const def = factionOf(next, e.seat);
        const id = `faction-${state.version}-${out.length}`;
        if (e.type === "terraformed" && def.perSpade !== undefined) {
            const used = e.spades ?? terrainDistance(e.from, e.to);
            if (used > 0) gain(e.seat, scaleBundle(def.perSpade, used), id);
        }
        if (e.type === "terraformed" && def.perSpadeLevels !== undefined) {
            const used = e.spades ?? terrainDistance(e.from, e.to);
            if (used > 0) levelChoices(e.seat, def.perSpadeLevels * used, index, "spade");
        }
        if (e.type === "built" && e.structure === "workshop" && def.riverWorkshop !== undefined
            && beforePhase !== "setup" && isRiverside(geometryOf(next), e.hex)) {
            gain(e.seat, def.riverWorkshop, id);
        }
        if (e.type === "built" && e.structure === "workshop" && def.riverWorkshopLevels !== undefined
            && beforePhase !== "setup" && isRiverside(geometryOf(next), e.hex)) {
            levelChoices(e.seat, def.riverWorkshopLevels, index, "river");
        }
        if (e.type === "built" && e.structure === "workshop" && def.allWorkshopsCompetency === true) {
            const p = next.players[e.seat];
            const options = competencyOptions(next, e.seat);
            if (workshopsOnMap(next, e.seat) >= BUILDINGS_TOTAL.workshop && p.factionBonusUsed !== true && options.length > 0) {
                next = {
                    ...next,
                    players: next.players.map((q) => (q.seat === e.seat ? { ...q, factionBonusUsed: true } : q)),
                    pending: [{ id: `${id}-competency`, seat: e.seat, kind: "competency", options }, ...next.pending],
                };
            }
        }
        // 蜻蜓人（过去与未来扩展）：拿了普通能力板块、身边还有专属能力板块：选一块；
        // 那块普通能力板块所在学科的 1 级和 1 本书，在选的时候一起给（applyLibellasTile）
        const special = next.players[e.seat].libellasTiles ?? [];
        if (e.type === "tileTaken" && e.kind === "competency" && def.libellas === true && special.length > 0) {
            const { discipline } = competencyPosition(next, e.tile as CompetencyId);
            const decision: Decision = { id: `${id}-libellas`, seat: e.seat, kind: "libellasTile", options: [...special], discipline };
            next = { ...next, pending: [decision, ...next.pending] };
        }
        if (e.type === "tileTaken" && e.kind === "competency" && def.competencyBook === true) {
            const { discipline } = competencyPosition(next, e.tile as CompetencyId);
            gain(e.seat, { books: { [discipline]: 1 } }, id);
        }
        if (e.type === "cityFounded") {
            const city = factionCityRewards(next, e.seat, e.cityId, id);
            next = city.state;
            out.push(...city.events);
        }
        // 贵族（过去与未来扩展）：升级出宫殿、大学或船厂（DIY 船扩：船厂和宫殿、大学一样算大建筑）；
        // 放下中立宫殿、中立大学、中立船厂（创新板块给的）也算。没开船扩的局没有船厂，这条判定也就碰不到
        const big = e.type === "upgraded" ? e.to : e.type === "built" ? e.structure : null;
        if ((big === "palace" || big === "university" || big === "shipyard") && def.bigBuilding !== undefined) {
            gain(e.seat, def.bigBuilding.gain, id);
            const spades = def.bigBuilding.spades[next.options.playerCount] ?? 0;
            // 排在最后：先选宫殿板块 / 能力板块、拿完它们的奖励，再用这次免费铲子
            next = { ...next, pending: [...next.pending, { id: `${id}-spades`, seat: e.seat, kind: "spades", spades, canBuild: true }] };
        }
        // 机械人（过去与未来扩展）：每做一次书本行动（书本行动的资源事件每次正好一条）
        if (e.type === "resources" && e.reason === "bookAction" && def.bookAction !== undefined) {
            const { vp, levels, perBook } = def.bookAction;
            // DIY 版按付的书数 X 算（书本行动不给书，事件里 books 的负数就是付的书）：X 分，一门学科前进 X 级
            const x = perBook === true ? booksPaid(e.delta) : 1;
            gain(e.seat, { vp: vp * x }, id);
            const decisions: Decision[] = perBook === true
                ? [{ id: `${id}-level-0`, seat: e.seat, kind: "scienceLevels", levels: levels * x }]
                : Array.from({ length: levels }, (_, i) => ({ id: `${id}-level-${i}`, seat: e.seat, kind: "scienceLevels", levels: 1 }));
            next = { ...next, pending: [...next.pending, ...decisions] }; // 书本行动自己排的决策在前面
        }
    }
    return { state: next, events: out };
}

/** 资源变化里付了几本书（books 里负数的总和） */
function booksPaid(delta: ResourceBundle): number {
    return Object.values(delta.books ?? {}).reduce((sum, n) => sum + Math.max(0, -(n ?? 0)), 0);
}

/**
 * 版图上有几座 seat 的工坊：规划板上拿出去的（升级了的会回到规划板，不算），加上中立工坊（创新板块"工坊"等给的）。
 * 僧侣（DIY）凑满 9 座时拿能力板块
 */
export function workshopsOnMap(state: GameState, seat: Seat): number {
    const neutral = Object.values(state.hexes)
        .filter((h) => h.structure?.owner === seat && h.structure.neutral && h.structure.type === "workshop").length;
    return BUILDINGS_TOTAL.workshop - state.players[seat].buildingsLeft.workshop + neutral;
}

/**
 * 组成城市时的派系能力：任选学科前进几次、几本任选颜色的书（猫人族）；几能量，再来一次改造并建造（蜥蜴）；
 * 把一座工坊放到任意一个空的家园地形格上（cityHomeWorkshop；和"再来一次改造并建造"都有时二选一，蜥蜴 DIY@洛瑞）。
 * 能力板块"建城"的 4 分、1 本书，创新板块"老桥"城里每座桥的金币和学科（过去与未来扩展）也在这里给。
 * 地图上组成城市时由 factionTriggers 调用；宫殿板块 11 直接拿城市板块（算组成了一座城市，cityId 是 -1）时由 palaceBonus 调用。
 * 要选的排在这座城市"选城市板块"的决策后面
 */
export function factionCityRewards(state: GameState, seat: Seat, cityId: number, id: string): Applied {
    const faction = factionOf(state, seat);
    const def = faction.city ?? {};
    const homeWorkshop = faction.cityHomeWorkshop === true;
    let player = state.players[seat];
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    // 能力板块"建城"（过去与未来扩展）：每组成一座城市 4 分、1 本任选颜色的书
    for (const c of player.competencies) {
        const reward = competencyDef(c)?.city;
        if (reward === undefined) continue;
        const gained = gainResources(player, reward);
        player = gained.player;
        events.push({ type: "resources", seat, delta: reward, reason: "competencyCity" });
        if (gained.bookChoices > 0) decisions.push({ id: `${id}-${c}-books`, seat, kind: "bookColor", count: gained.bookChoices });
    }
    // 创新板块"老桥"（过去与未来扩展）：城里的每座桥（至少一头是这座城市的建筑，另一头是空地也算）2 金币、任选一门学科前进 2 级
    const city = state.cities.find((c) => c.id === cityId);
    for (const i of player.innovations) {
        const reward = innovationDef(i, state.options).bridgeCity;
        if (reward === undefined || city === undefined) continue;
        const n = state.bridges.filter((b) => b.owner === seat && (city.hexes.includes(b.a) || city.hexes.includes(b.b))).length;
        if (n === 0) continue;
        player = { ...player, coins: player.coins + reward.coins * n };
        events.push({ type: "resources", seat, delta: { coins: reward.coins * n }, reason: "innovationCity" });
        for (let k = 0; k < n; k++) decisions.push({ id: `${id}-${i}-${k}`, seat, kind: "scienceLevels", levels: reward.levels });
    }
    if (events.length === 0 && decisions.length === 0 && Object.keys(def).length === 0 && !homeWorkshop) return { state, events: [] };
    const reward = factionReward(player, def, id);
    player = reward.player;
    events.push(...reward.events);
    decisions.push(...homeWorkshopChoice(reward.decisions, homeWorkshop, seat, id));
    return {
        state: {
            ...state,
            players: state.players.map((p) => (p.seat === seat ? player : p)),
            pending: afterCityTile(state.pending, cityId, decisions),
        },
        events,
    };
}

/**
 * 组成城市时"把一座工坊放到任意一个空的家园地形格上"（FactionDef.cityHomeWorkshop，蜥蜴 DIY@洛瑞）。没有这一项时原样返回。
 *  - 这次的奖励里有"免费铲子 + 免费工坊"（编号 `${id}-spade`）：二选一，给那个铲子决策带上 anyHome
 *  - 没有：单独排一个放工坊的决策（和宫殿板块 16 放行会同一种，编号 `${id}-workshop`）
 */
function homeWorkshopChoice(decisions: Decision[], homeWorkshop: boolean, seat: Seat, id: string): Decision[] {
    if (!homeWorkshop) return decisions;
    const both = (d: Decision) => d.kind === "spades" && d.freeWorkshop === true && d.id === `${id}-spade`;
    if (decisions.some(both)) return decisions.map((d) => (both(d) ? { ...d, anyHome: true as const } : d));
    return [...decisions, { id: `${id}-workshop`, seat, kind: "placeBuilding", structure: "workshop" }];
}

/** 派系数值表里"组成城市时"的那一组奖励（猫人族、蜥蜴、城市规划师） */
export type FactionReward = NonNullable<FactionDef["city"]>;

/**
 * 一组派系奖励（FactionReward）给这位玩家的东西：资源马上加到返回的 player 上，事件、要排的决定也一起返回，
 * 决定排在哪由调用的地方管。id 是决定编号的前缀，编号是 `${id}-level-0`、`${id}-spade`、`${id}-guild`、`${id}-books`。
 * 给的顺序：任选学科前进几次 → 几能量 → 带免费铲子的改造和免费工坊 → 工坊升行会 / 学校降行会 → 几本任选颜色的书。
 * 组成城市时（factionCityRewards）、建筑能量值合计到 N 的倍数时（milestone.ts）用。
 * reach：铲子和免费工坊的可达范围再 +N（铲子决策带上 reach）；没有这一项时决策和以前一样
 */
export function factionReward(player: PlayerState, def: FactionReward, id: string): { player: PlayerState; events: GameEvent[]; decisions: Decision[] } {
    const seat = player.seat;
    const events: GameEvent[] = [];
    const decisions: Decision[] = [];
    for (let i = 0; i < (def.levels ?? 0); i++) {
        decisions.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
    }
    if ((def.power ?? 0) > 0) {
        player = gainResources(player, { power: def.power! }).player;
        events.push({ type: "resources", seat, delta: { power: def.power! }, reason: "faction" });
    }
    if (def.spadeAndWorkshop === true) {
        decisions.push({ id: `${id}-spade`, seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true, ...((def.reach ?? 0) > 0 ? { reach: def.reach } : {}) });
    }
    // 城市规划师（过去与未来扩展）：可以免费把一座工坊升成行会；DIY 版也可以改成把一座学校降成行会，得 schoolGuildVp 分
    if (def.freeGuild === true) {
        decisions.push(def.schoolGuildVp === undefined
            ? { id: `${id}-guild`, seat, kind: "upgradeWorkshop" }
            : { id: `${id}-guild`, seat, kind: "upgradeWorkshop", schoolVp: def.schoolGuildVp });
    }
    if ((def.books ?? 0) > 0) {
        const books = { books: { gray: def.books! } };
        player = gainResources(player, books).player;
        events.push({ type: "resources", seat, delta: books, reason: "faction" });
        decisions.push({ id: `${id}-books`, seat, kind: "bookColor", count: def.books! });
    }
    return { player, events, decisions };
}

// ---------- 蜻蜓人：拿普通能力板块时，再拿一块专属能力板块 ----------

export function validateLibellasTile(state: GameState, seat: Seat, tile: LibellasTileId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "libellasTile") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!(state.players[seat].libellasTiles ?? []).includes(tile)) return "tile-unavailable";
    return null;
}

/**
 * 蜻蜓人拿一块专属能力板块：在那块普通能力板块所在的学科前进 1 级、拿 1 本这种颜色的书，
 * 再拿专属板块上的东西；"4 能量 + 桥"再排一个建桥的决策（用自己的桥，可以放弃）。
 * 决策移出队列。调用前先用 validateLibellasTile 检查
 */
export function applyLibellasTile(state: GameState, seat: Seat, tile: LibellasTileId): Applied {
    const d = state.pending[0];
    if (d.kind !== "libellasTile") throw new Error("队列第一个不是选蜻蜓人的专属能力板块");
    const def = LIBELLAS_TILES[tile];
    const bridge: Decision[] = def.bridge === true ? [{ id: `${d.id}-bridge`, seat, kind: "bridge" }] : [];
    const taken: GameState = {
        ...state,
        players: state.players.map((p) => (p.seat === seat ? { ...p, libellasTiles: (p.libellasTiles ?? []).filter((t) => t !== tile) } : p)),
        pending: [...bridge, ...state.pending.slice(1)],
    };
    const advanced = advanceScience(taken, seat, d.discipline, 1);
    const gain = addBundles({ books: { [d.discipline]: 1 } }, def.gain);
    const { player } = gainResources(advanced.state.players[seat], gain);
    const withPlayer: GameState = { ...advanced.state, players: advanced.state.players.map((p) => (p.seat === seat ? player : p)) };
    const extraBook = bonusTileBook(withPlayer, seat, `${tile}-${state.version}-bonusBook`);
    return {
        state: extraBook.state,
        events: [
            { type: "tileTaken", seat, tile, kind: "libellas" },
            ...advanced.events,
            { type: "resources", seat, delta: gain, reason: "faction" },
        ],
    };
}

// ---------- 城市规划师：组成城市时，免费把一座工坊升成行会（DIY 版也可以把一座学校降成行会，得分） ----------

/**
 * seat 现在能免费变成行会的建筑：自己的工坊（不能是中立的）；schools 为真时（城市规划师 DIY）自己的学校也行。
 * 规划板上要还有行会
 */
export function upgradeWorkshopOptions(state: GameState, seat: Seat, schools = false): HexId[] {
    const p = state.players[seat];
    if (p.buildingsLeft.guild === 0) return [];
    return Object.keys(state.hexes).filter((h) => {
        const s = state.hexes[h].structure;
        if (!canSingleUpgradeHex(state.hexes[h])) return false; // 拆过的格子或外派工坊不能升级
        if (s === null || s.owner !== seat || s.neutral) return false;
        if (s.type === "workshop") return modified("canUpgrade", p, true, { state, player: p, hex: h, from: "workshop", to: "guild" });
        return schools && s.type === "school";
    }).sort();
}

export function validateUpgradeWorkshop(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "upgradeWorkshop") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const s = state.hexes[hex]?.structure;
    if (s === undefined || s === null || s.owner !== seat) return "no-own-building";
    if (!canSingleUpgradeHex(state.hexes[hex])) return "cannot-upgrade"; // 拆过的格子或外派工坊不能升级
    const school = s.type === "school" && d.schoolVp !== undefined;
    if (s.neutral || (s.type !== "workshop" && !school)) return "cannot-upgrade";
    const p = state.players[seat];
    if (s.type === "workshop" && !modified("canUpgrade", p, true, { state, player: p, hex, from: "workshop", to: "guild" })) return "cannot-upgrade";
    if (p.buildingsLeft.guild === 0) return "limit-reached";
    return null;
}

/**
 * 把 hex 上的工坊免费升成行会：和普通升级一样，行会从规划板上拿走、工坊放回去，算建了一座行会
 * （结束回合时邻居吸能、行动得分、可能组成城市）。
 * hex 上是学校（城市规划师 DIY）：学校放回规划板，换成行会，得 schoolVp 分；也算建了一座行会（和宫殿板块 3 一样）。
 * 决策移出队列。调用前先用 validateUpgradeWorkshop 检查
 */
export function applyUpgradeWorkshop(state: GameState, seat: Seat, hex: HexId): Applied {
    const d = state.pending[0];
    const h = state.hexes[hex];
    const from = h.structure!.type === "school" ? "school" : "workshop";
    const vp = from === "school" && d.kind === "upgradeWorkshop" ? d.schoolVp ?? 0 : 0;
    const turn = state.turn !== null && state.turn.seat === seat
        ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
        : state.turn;
    const events: GameEvent[] = from === "school"
        ? [{ type: "downgraded", seat, hex, from: "school", to: "guild" }]
        : [{ type: "upgraded", seat, hex, from: "workshop", to: "guild" }];
    if (vp > 0) events.push({ type: "resources", seat, delta: { vp }, reason: "faction" });
    return {
        state: {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, structure: { ...h.structure!, type: "guild" } } },
            players: state.players.map((p) => (p.seat === seat
                ? { ...p, vp: p.vp + vp, buildingsLeft: { ...p.buildingsLeft, guild: p.buildingsLeft.guild - 1, [from]: p.buildingsLeft[from] + 1 } }
                : p)),
            turn,
            pending: state.pending.slice(1),
        },
        events,
    };
}

// ---------- 奥马尔（DIY）：建大学时，塔和行会对调 ----------

/** seat 现在能对调的所有（塔，行会）：自己的每一座塔配自己的每一座行会（中立的也算） */
export function swapTowerOptions(state: GameState, seat: Seat): { tower: HexId; guild: HexId }[] {
    const own = (type: string) => Object.keys(state.hexes).filter((h) => {
        const s = state.hexes[h].structure;
        return s !== null && s.owner === seat && s.type === type;
    });
    return own("tower").flatMap((tower) => own("guild").map((guild) => ({ tower, guild })));
}

export function validateSwapTower(state: GameState, seat: Seat, tower: HexId, guild: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "swapTower") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    if (!swapTowerOptions(state, seat).some((o) => o.tower === tower && o.guild === guild)) return "invalid-choice";
    return null;
}

/**
 * 对调：两格上的建筑种类（和是不是中立）互换。城市、附楼跟着格子走，不动；
 * 塔和行会的能量值都是 2，城市不会因此变化。不算建造（邻居不吸能、不得行动分）。
 * 调用前先用 validateSwapTower 检查
 */
export function applySwapTower(state: GameState, seat: Seat, tower: HexId, guild: HexId): Applied {
    const t = state.hexes[tower].structure!;
    const g = state.hexes[guild].structure!;
    return {
        state: {
            ...state,
            hexes: {
                ...state.hexes,
                [tower]: { ...state.hexes[tower], structure: { ...t, type: g.type, neutral: g.neutral } },
                [guild]: { ...state.hexes[guild], structure: { ...g, type: t.type, neutral: t.neutral } },
            },
            pending: state.pending.slice(1),
        },
        events: [{ type: "towerSwapped", seat, tower, guild }],
    };
}