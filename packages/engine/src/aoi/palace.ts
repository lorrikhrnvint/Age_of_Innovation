// 宫殿板块的效果（M3-2）。数据在 content/palaceTiles.ts。
//  - 宫殿建好以后才生效：activePalace
//  - 建宫殿时的奖励：palaceBonus。固定组合开局是"升级宫殿 → 选宫殿板块"时给，轮抽开局是升级宫殿时给
//  - 决策 placeBuilding（宫殿板块 16 放行会）；宫殿板块 15 的三份奖励直接排成决策，带 pack（不能混着做）
// 特殊行动在 specialActions.ts，pass 在 pass.ts，行动得分在 roundScore.ts，组城条件在 city.ts。
import { canBuildHere } from "./build.js";
import { occupiedError } from "./chrono.js";
import { ALL_CITY_TILE_IDS } from "./content/cityTiles.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { modified } from "./extension.js";
import { palaceModule } from "./palaceExtension.js";
import { competencyOptions } from "./competency.js";
import { factionCityRewards } from "./faction.js";
import { gainResources } from "./resources.js";
import { advanceTrackFree } from "./tracks.js";
import { structuresOn } from "./stack.js";
import type { Applied } from "./turn.js";
import {
    CONTRACT_VERSION,
    type BuildingType, type Decision, type GameEvent, type GameState, type HexId, type PalaceTileId, type PlayerState, type RewardPackage, type RuleError, type Seat,
} from "./types.js";

/** 宫殿已经建好的话，返回宫殿板块编号；还没建好、还没有宫殿板块返回 null */
export function activePalace(p: PlayerState): PalaceTileId | null {
    return p.palaceTile !== null && p.buildingsLeft.palace === 0 ? p.palaceTile : null;
}

/** 除 player.palaceTile 外，派系通过 extraPalaceTiles 钩子（或 <= 105 老存档 secondPalaceTile）额外持有的宫殿板块（无论宫殿是否已建） */
export function extraPalaceTilesOf(p: PlayerState): PalaceTileId[] {
    const out: PalaceTileId[] = [];
    if (p.secondPalaceTile != null) out.push(p.secondPalaceTile);
    for (const tile of modified("extraPalaceTiles", p, [], { player: p })) {
        if (!out.includes(tile)) out.push(tile);
    }
    return out;
}

/** 已经生效的宫殿板块（自己的 + extraPalaceTiles，第一块在前）。没建宫殿时是空的 */
export function palaceTilesOf(p: PlayerState): PalaceTileId[] {
    if (p.buildingsLeft.palace !== 0) return [];
    const out: PalaceTileId[] = [];
    if (p.palaceTile !== null) out.push(p.palaceTile);
    for (const tile of extraPalaceTilesOf(p)) {
        if (!out.includes(tile)) out.push(tile);
    }
    return out;
}

/**
 * 建宫殿时的 1x 一次性奖励。宫殿还没建好、还没有宫殿板块时什么都不做。
 * 资源马上加；要做选择的排成决策，插在队列最前面。多块宫殿板块（女帝）的奖励都会发放；
 * 106 版起每块宫殿板块的 1x 建宫奖励整局仅领一次（拆宫殿后再建不重复发）
 */
export function palaceBonus(state: GameState, seat: Seat): Applied {
    let next = state;
    const events: GameEvent[] = [];
    const v106 = (state.contractVersion ?? CONTRACT_VERSION) >= 106;
    for (const tile of palaceTilesOf(state.players[seat])) {
        const claimed = next.players[seat].palaceBonusClaimed ?? [];
        if (v106 && claimed.includes(tile)) continue;
        if (v106) {
            next = {
                ...next,
                players: next.players.map((q) => (q.seat === seat ? { ...q, palaceBonusClaimed: [...claimed, tile] } : q)),
            };
        }
        const applied = palaceBonusOfTile(next, seat, tile);
        next = applied.state;
        events.push(...applied.events);
    }
    return { state: next, events };
}

/** 一块宫殿板块（编号 tile，已经建好）建出来时的那份奖励 */
function palaceBonusOfTile(state: GameState, seat: Seat, tile: PalaceTileId): Applied {
    const def = palaceTileDef(tile, state.options);
    // 女帝的第二块宫殿板块：决策编号带上板块，免得和自己的那块撞
    const id = tile === activePalace(state.players[seat]) ? `palace-${state.version}` : `palace-${state.version}-second`;
    let player = state.players[seat];
    const events: GameEvent[] = [];
    const next: Decision[] = [];
    if (def.bonus !== undefined) {
        const gained = gainResources(player, def.bonus);
        player = gained.player;
        events.push({ type: "resources", seat, delta: def.bonus, reason: "palaceBonus" });
        if (gained.bookChoices > 0) next.push({ id: `${id}-books`, seat, kind: "bookColor", count: gained.bookChoices });
    }
    if (def.bonusExtra === "competency") {
        const options = competencyOptions(state, seat);
        // 宫殿板块 5 的 DIY 版：拿的这块，那一格的学科多前进 1 级、那种颜色的书多拿 1 本（applyCompetency 里给）
        const extra = def.competencyExtra === undefined ? {} : { extra: def.competencyExtra };
        if (options.length > 0) next.push({ id, seat, kind: "competency", options, ...extra });
    }
    // 宫殿板块 4 的 DIY 版：一次带免费铲子的改造并建造（缺的铲子可以付工具，可以顺带建工坊）
    if (def.buildSpades !== undefined) next.push({ id: `${id}-spades`, seat, kind: "spades", spades: def.buildSpades, canBuild: true });
    if (def.bonusExtra === "cityTile") {
        const options = ALL_CITY_TILE_IDS.filter((t) => (state.board.cityTilesLeft[t] ?? 0) > 0);
        if (options.length > 0) next.push({ id, seat, kind: "cityTile", cityId: -1, options });
    }
    // 宫殿板块 20（过去与未来扩展）：任选学科一共前进几级，一次 1 级分开选
    for (let i = 0; i < (def.bonusLevels ?? 0); i++) next.push({ id: `${id}-level-${i}`, seat, kind: "scienceLevels", levels: 1 });
    if (def.bonusExtra === "guildAnywhere") next.push({ id, seat, kind: "placeBuilding", structure: "guild" });
    if (def.bonusExtra === "spadesBridgesBooks") {
        // 宫殿板块 15：三份奖励直接排上，先做哪一份由玩家自己挑（同一个人的决策并列）；
        // pack 管着"不能混着做"：开始了一份，做完或放弃之前别的两份不能动（decide.ts 的 decisionGroup）
        for (const part of REWARD_PACKAGES) {
            const reward = rewardPackage(player, seat, `${id}-${part}`, part, def.bonusSpades ?? 2);
            player = reward.player;
            events.push(...reward.events);
            next.push(...reward.decisions.map((d) => ({ ...d, pack: { set: id, part } })));
        }
    }
    let after: GameState = {
        ...state, players: state.players.map((q) => (q.seat === seat ? player : q)), pending: [...next, ...state.pending],
    };
    if (def.bonusExtra === "cityTile") {
        // 宫殿板块 11 算组成了一座城市：猫人族、蜥蜴的派系能力也要给
        const city = factionCityRewards(after, seat, -1, `${id}-city`);
        after = city.state;
        events.push(...city.events);
    }
    if (def.freeSailing !== undefined) {
        // 宫殿板块 14：航行轨免费前进
        const sailed = advanceTrackFree(after, seat, "sailing", def.freeSailing, `${id}-sailing`);
        after = sailed.state;
        events.push(...sailed.events);
    }
    const built = palaceModule(tile)?.onBuilt?.(after, seat, id);
    if (built === undefined) return { state: after, events };
    return { state: built.state, events: [...events, ...built.events] };
}

// ---------- 决策：从规划板上拿一座建筑，放到任意一个空的家园地形格上 ----------

export function validatePlaceBuilding(state: GameState, seat: Seat, hex: HexId): RuleError | null {
    const d = state.pending[0];
    if (d === undefined || d.kind !== "placeBuilding") return "wrong-phase";
    if (d.seat !== seat) return "not-your-decision";
    const p = state.players[seat];
    if (d.neutral !== true && p.buildingsLeft[d.structure as BuildingType] === 0) return "limit-reached";
    const h = state.hexes[hex];
    if (h === undefined) return "bad-move";
    const occupied = occupiedError(state, seat, hex); // 有建筑，或者有别人的时间旅行板块
    if (occupied !== null) return occupied;
    if (h.terrain !== p.homeTerrain) return "not-home-terrain"; // 不能改造
    // 行动阶段非中立放建筑（如书行动免费工坊）：地质学家等派系可能限制这一格能不能建
    if (state.phase !== "setup" && d.neutral !== true && !canBuildHere(state, p, hex, d.structure as BuildingType)) return "bad-move";
    // 双筑人开局：一格放两座，规划板上要够两座（放的是同一种）
    if (d.double === true && p.buildingsLeft[d.structure as BuildingType] < 2) return "limit-reached";
    return null; // 不用在可达范围内
}

/**
 * 放下建筑：算建造（邻居吸能、行动得分、组成城市）。中立建筑（奥马尔开局的塔）不从规划板上拿。
 * 调用前先用 validatePlaceBuilding 检查
 */
export function applyPlaceBuilding(state: GameState, seat: Seat, hex: HexId): Applied {
    const d = state.pending[0];
    if (d.kind !== "placeBuilding") throw new Error("队列第一个不是放建筑");
    const neutral = d.neutral === true;
    // 双筑人开局：一格两座（同一种建筑，按两座建造算，邻居可以吸两次能）
    const double = d.double === true && !neutral;
    const hexes = double
        ? {
            ...state.hexes,
            [hex]: {
                ...state.hexes[hex],
                structure: { owner: seat, type: d.structure, neutral: false, annex: false, city: null },
                second: { owner: seat, type: d.structure, neutral: false, annex: false, city: null },
            },
        }
        : {
            ...state.hexes,
            [hex]: { ...state.hexes[hex], structure: { owner: seat, type: d.structure, neutral, annex: false, city: null } },
        };
    const turn = state.turn !== null && state.turn.seat === seat
        ? { ...state.turn, builtHexes: double ? [...state.turn.builtHexes, hex, hex] : [...state.turn.builtHexes, hex] }
        : state.turn;
    return {
        state: {
            ...state,
            hexes,
            players: state.players.map((p) => (p.seat === seat && !neutral
                ? {
                    ...p,
                    buildingsLeft: {
                        ...p.buildingsLeft,
                        [d.structure]: p.buildingsLeft[d.structure as BuildingType] - (double ? 2 : 1),
                    },
                }
                : p)),
            turn,
            pending: state.pending.slice(1),
        },
        events: double
            ? [
                { type: "built", seat, hex, structure: d.structure },
                { type: "built", seat, hex, structure: d.structure },
            ]
            : [{ type: "built", seat, hex, structure: d.structure }],
    };
}

// ---------- 宫殿板块 15 的三份奖励 ----------

/** 三份奖励，按排进队列的顺序 */
const REWARD_PACKAGES: readonly RewardPackage[] = ["spades", "bridges", "books"];

/** 一份奖励：要排的决策；书直接拿，颜色另外选（2 本任选，可以同一学科）。spades：改造并建造带几把免费铲子（官方 2 把，DIY 版 3 把） */
function rewardPackage(player: PlayerState, seat: Seat, id: string, reward: RewardPackage, spades: number) {
    if (reward === "spades") {
        return { player, decisions: [{ id, seat, kind: "spades", spades, canBuild: true }] as Decision[], events: [] as GameEvent[] };
    }
    if (reward === "bridges") {
        return { player, decisions: [{ id: `${id}-1`, seat, kind: "bridge" }, { id: `${id}-2`, seat, kind: "bridge" }] as Decision[], events: [] as GameEvent[] };
    }
    const books = { books: { gray: 2 } };
    return {
        player: gainResources(player, books).player,
        decisions: [{ id, seat, kind: "bookColor", count: 2 }] as Decision[],
        events: [{ type: "resources", seat, delta: books, reason: "palaceBonus" }] as GameEvent[],
    };
}

// ---------- pass ----------

/** 宫殿板块的 pass 奖励：自己地图上每座某种建筑得几分。女帝两块宫殿板块的都给（两块不一样时的加成累加） */
export function palacePassVp(state: GameState, seat: Seat): number {
    const player = state.players[seat];
    const tiles = palaceTilesOf(player);
    if (tiles.length === 0) return 0;
    let total = 0;
    for (const tile of tiles) {
        const def = palaceTileDef(tile, state.options);
        // 宫殿板块 19（过去与未来扩展）：每个城市板块几分
        const cityVp = (def.passCityTileVp ?? 0) * player.cityTiles.length;
        const extraVp = palaceModule(tile)?.passVp?.(state, seat) ?? 0;
        const pass = def.pass;
        total += cityVp + extraVp;
        if (pass === undefined) continue;
        // 拆过的格子（改造家）两座都算
        const count = Object.values(state.hexes)
            .flatMap((h) => structuresOn(h))
            .filter((s) => s.owner === seat && s.type === pass.building).length;
        total += count * pass.vp;
    }
    return total;
}