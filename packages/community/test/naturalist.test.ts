// 博物学家（DIY）：开局 1 门 +1 级、另 1 门 +1 级；开局多拿 1 块本局没出现的回合奖励板块；
// 每轮 pass 时手上 2 块板块 2 换 2，两块的 pass 奖励都结算；结算科学奖励时对应学科少 2 级。
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
    applyMove, BONUS_TILE_IDS, bonusTilesOf, clearFactions, collectIncome, createGame, factionModule, getLegalMoves, incomeOf,
    innovationBookDiscountOf, invariantErrors, publicActionBonusOf, reachRange, ROUND_SCORE_TILES, scienceBonusOf,
    type BonusTileId, type Decision, type FactionId, type GameState, type Seat,
} from "@aoi/engine/aoi";
import { registerRebuildTiles, registerRecord, type FactionRecord } from "../src/index.ts";
import { answerAll, draftGame, placeAll, seatOf, setsGame, turnOf, withPlayer, withStructure } from "./helpers.ts";

beforeAll(() => registerRebuildTiles());
afterAll(() => clearFactions());

const blank = (name: string): FactionRecord => ({
    v: 1, name, art: null, start: {}, startScience: {}, scienceChoices: 0, startAnnexes: 0, setup: null, abilities: [], template: null,
});

/** 博物学家：开局两门任意学科各 +1 级（scienceChoices: 2）+ 开局多拿 1 块回合奖励板 + 科学奖励少算 2 级 */
const NATURALIST: FactionRecord = {
    ...blank("博物学家"),
    scienceChoices: 2,
    abilities: [
        { item: "extraBonusTile", params: {} },
        { item: "scienceBonusPenalty", params: { levels: 2 } },
    ],
};

const register = (): FactionId => registerRecord(NATURALIST);

/** 开局摆完、等着的决策都回应掉（两门学科挑第一个走法） */
function game(): { state: GameState; seat: Seat; id: FactionId } {
    const id = register();
    const made = placeAll(setsGame([id, "goblins"]));
    const seat = seatOf(made.state, id);
    const state = answerAll(made.state).state;
    return { state, seat, id };
}

/** 角色板旁边那片板块（ext.naturalist.tile） */
const extraOf = (state: GameState, seat: Seat): string | null => {
    const raw = state.players[seat].ext?.naturalist;
    if (typeof raw !== "object" || raw === null) return null;
    const tile = (raw as Record<string, unknown>).tile;
    return typeof tile === "string" ? tile : null;
};

/** 等着的"再挑 1 片板块"决策 */
const takeDecision = (state: GameState, seat: Seat) =>
    state.pending.find((d): d is Extract<Decision, { kind: "faction" }> => d.kind === "faction" && d.key === "naturalistTake" && d.seat === seat);

describe("博物学家：开局", () => {
    it("抽 1 块本局没出现的回合奖励板块，放在角色板旁边", () => {
        const { state, seat } = game();
        const extra = extraOf(state, seat);
        expect(extra).not.toBeNull();
        // 版图上摆着的、别的玩家手上的都没有这一块
        expect(state.board.bonusTiles.some((t) => t.id === extra)).toBe(false);
        expect(state.players.some((p) => p.bonusTile === extra)).toBe(false);
        expect(invariantErrors(state)).toEqual([]);
    });

    it("全摆轮抽：整副板块都摆出来过，由引擎随机挑 1 块放在角色板旁边", () => {
        const id = register();
        const made = draftGame([{ faction: id }, { faction: "goblins" }]);
        const seat = seatOf(made, id);
        const state = answerAll(placeAll(made).state).state;
        // 摆出来过的就是整副
        expect((state.board.bonusTilesShown ?? []).length).toBe(BONUS_TILE_IDS.length);
        const extra = extraOf(state, seat);
        // 随机挑的也是本局这副板块里的一块（可能和场上某一块重复）
        expect(BONUS_TILE_IDS).toContain(extra);
        expect(state.rng).not.toBe(0);
        expect(invariantErrors(state)).toEqual([]);
    });

    it("全摆轮抽：同一个种子挑到的还是同一块（随机数走存档里的种子，重放对得上）", () => {
        const id = register();
        const pick = (): string | null => {
            const made = draftGame([{ faction: id }, { faction: "goblins" }]);
            const seat = seatOf(made, id);
            return extraOf(answerAll(placeAll(made).state).state, seat);
        };
        // 重新登记一次不影响种子；两次跑同样的开局，挑到的应该一样
        register();
        const first = pick();
        clearFactions();
        register();
        const second = pick();
        expect(first).not.toBeNull();
        expect(second).toBe(first);
    });

    it("普通轮抽：摆出来过又收回盒子的那几块不能当那片额外的", () => {
        const id = register();
        // 普通轮抽只摆「人数 + 几」个派系，未必抽到登记的这一个：换个种子直到它被摆出来
        let state: GameState | null = null;
        for (let s = 0; s < 60 && state === null; s += 1) {
            const made = createGame({
                playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake", all: false }, communityFactions: [id], ships: false,
            }, `community-${s}`);
            if (made.pending[0]?.kind === "draftPick" && made.pending[0].options.some((o) => o.category === "faction" && o.id === id)) state = made;
        }
        expect(state).not.toBeNull();
        let draft = state!;
        while (draft.pending[0]?.kind === "draftPick") {
            const d = draft.pending[0];
            const item = d.options.find((o) => o.category === "faction" && o.id === id) ?? d.options[0];
            draft = applyMove(draft, d.seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item } }).state;
        }
        const done = answerAll(placeAll(draft).state).state;
        const seat = seatOf(done, id);
        const extra = extraOf(done, seat);
        expect(extra).not.toBeNull();
        const shown = done.board.bonusTilesShown ?? [];
        expect(shown.length).toBeGreaterThan(0);
        expect(shown).not.toContain(extra);
    });

    it("记录里开局学科选择 2 次，开局两门任意学科各 +1 级", () => {
        const { state, seat } = game();
        const total = Object.values(state.players[seat].science).reduce((a, b) => a + b, 0);
        expect(total).toBeGreaterThanOrEqual(2);
    });

    it("玩家卡片上有三行：角色板旁边的板块、手上两块、科学奖励", () => {
        const { state, seat, id } = game();
        const rows = factionModule(id)?.status?.(state.players[seat]) ?? [];
        expect(rows).toHaveLength(3);
        expect(rows[0].label).toContain("角色板旁边");
        expect(rows[1].label).toContain("手上两块");
        expect(rows[2].value).toContain("少 2 级");
    });
});

describe("博物学家：pass 时 2 换 2", () => {
    it("第 1 轮 pass：引擎换 1 片，角色板旁边那片放回场上，并排一次“再挑 1 片”；回应后手上 2 片", () => {
        const { state, seat } = game();
        const before = state.players[seat];
        const extra = extraOf(state, seat)!;
        const taken = state.board.bonusTiles[0].id;
        const passed = applyMove(turnOf(state, seat), seat, { t: "pass", bonusTile: taken }).state;
        // 引擎换来的那片到了手上
        expect(passed.players[seat].bonusTile).toBe(taken);
        // 角色板旁边那片已经放回场上（金币不带）
        const back = passed.board.bonusTiles.find((t) => t.id === extra);
        expect(back).toBeDefined();
        expect(back?.coins).toBe(0);
        // 排了一次"再挑 1 片"
        const d = takeDecision(passed, seat);
        expect(d).toBeDefined();
        // 挑一片新的：手上就是两块
        const pick = passed.board.bonusTiles[0].id;
        const done = applyMove(passed, seat, { t: "decide", id: d!.id, choice: { kind: "faction", value: { tile: pick } } }).state;
        expect(extraOf(done, seat)).toBe(pick);
        expect(done.players[seat].bonusTile).toBe(taken);
        expect(done.board.bonusTiles.some((t) => t.id === pick)).toBe(false);
        expect(done.players[seat].coins).toBeGreaterThanOrEqual(before.coins);
        expect(invariantErrors(done)).toEqual([]);
    });

    it("刚放回场上的那片不再出现在这次挑选里（第 1 轮：角色板旁边那片）", () => {
        const { state, seat, id } = game();
        const extra = extraOf(state, seat)!;
        const passed = applyMove(turnOf(state, seat), seat, { t: "pass", bonusTile: state.board.bonusTiles[0].id }).state;
        const d = takeDecision(passed, seat)!;
        const choices = factionModule(id)!.choices!(passed, seat, d).map((c) => (c.value as { tile: string }).tile);
        expect(choices.length).toBeGreaterThan(0);
        expect(choices).not.toContain(extra);
    });

    it("第 2 轮挑片：引擎放回场上的那片和角色板旁边那片，两块旧片都不能挑回来", () => {
        const { state, seat, id } = game();
        const taken1 = state.board.bonusTiles[0].id;
        const passed = applyMove(turnOf(state, seat), seat, { t: "pass", bonusTile: taken1 }).state;
        const d1 = takeDecision(passed, seat)!;
        const pick1 = passed.board.bonusTiles.find((t) => t.id !== extraOf(passed, seat))!.id;
        const done = applyMove(passed, seat, { t: "decide", id: d1.id, choice: { kind: "faction", value: { tile: pick1 } } }).state;
        // 第 2 轮：手上是 taken1，角色板旁边是 pick1
        expect(done.players[seat].bonusTile).toBe(taken1);
        expect(extraOf(done, seat)).toBe(pick1);
        const taken2 = done.board.bonusTiles[0].id;
        const passed2 = applyMove(turnOf({ ...done, round: 2 }, seat), seat, { t: "pass", bonusTile: taken2 }).state;
        const d2 = takeDecision(passed2, seat)!;
        const choices = factionModule(id)!.choices!(passed2, seat, d2).map((c) => (c.value as { tile: string }).tile);
        expect(choices).not.toContain(taken1);
        expect(choices).not.toContain(pick1);
        // 两块旧片都回到了场上
        expect(passed2.board.bonusTiles.some((t) => t.id === taken1)).toBe(true);
        expect(passed2.board.bonusTiles.some((t) => t.id === pick1)).toBe(true);
    });

    it("挑的那片板块上有金币，挑的时候一起拿走", () => {
        const { state, seat } = game();
        const passed = applyMove(turnOf(state, seat), seat, { t: "pass", bonusTile: state.board.bonusTiles[0].id }).state;
        const d = takeDecision(passed, seat)!;
        // 给场上第一片板块攒 5 金币
        const pick = passed.board.bonusTiles[0].id;
        const rich = {
            ...passed,
            board: { ...passed.board, bonusTiles: passed.board.bonusTiles.map((t) => (t.id === pick ? { ...t, coins: 5 } : t)) },
        };
        const coins = rich.players[seat].coins;
        const done = applyMove(rich, seat, { t: "decide", id: d.id, choice: { kind: "faction", value: { tile: pick } } }).state;
        expect(done.players[seat].coins).toBe(coins + 5);
        expect(extraOf(done, seat)).toBe(pick);
    });

    it("角色板旁边那片板块的 pass 奖励也结算（大学 = 每座 4 分）", () => {
        const { state, seat } = game();
        const row = Object.keys(state.hexes).filter((id) => state.hexes[id].structure === null).slice(0, 1);
        let s = withPlayer(state, seat, { ext: { ...state.players[seat].ext, naturalist: { tile: "bigBuildingsPass" } } });
        s = withStructure(s, row[0], seat, "university");
        const vp = s.players[seat].vp;
        const passed = applyMove(turnOf(s, seat), seat, { t: "pass", bonusTile: s.board.bonusTiles[0].id }).state;
        expect(passed.players[seat].vp).toBeGreaterThanOrEqual(vp + 4);
    });

    it("第 6 轮 pass：不换片、不再排挑片决策，角色板旁边那片留在手上", () => {
        const { state, seat } = game();
        const extra = extraOf(state, seat)!;
        const last: GameState = { ...turnOf(state, seat), round: 6 };
        const passed = applyMove(last, seat, { t: "pass", bonusTile: null }).state;
        expect(takeDecision(passed, seat)).toBeUndefined();
        expect(passed.board.bonusTiles.some((t) => t.id === extra)).toBe(false);
        expect(extraOf(passed, seat)).toBe(extra);
        expect(invariantErrors(passed)).toEqual([]);
    });
});

describe("博物学家：科学奖励少 2 级", () => {
    /** 找一轮科学奖励给的是资源（不是船 / 航行等级）的 */
    const roundWithGain = (state: GameState): number => {
        for (let i = 0; i < 6; i += 1) {
            const science = ROUND_SCORE_TILES[state.board.roundScores[i]].science;
            if (Object.keys(science.reward).length > 0 && science.ships === undefined && science.sailing === undefined) return i + 1;
        }
        throw new Error("这局没有给资源的科学奖励");
    };

    it("学科正好等于每几级给一份时，少 2 级以后这一份就没了", () => {
        const { state, seat } = game();
        const round = roundWithGain(state);
        const science = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
        const s = withPlayer(state, seat, { science: { ...state.players[seat].science, [science.discipline]: science.per } });
        // 不给派系改数时（givenLevels 0）应有 1 份；博物学家减 2 级以后变成 0 份
        const plain = scienceBonusOf(s, seat, round, 0);
        expect(Object.keys(plain.gain).length).toBeGreaterThan(0);
        const gimped = scienceBonusOf(s, seat, round);
        expect(gimped.gain).toEqual({});
        expect(gimped.spades).toBe(0);
    });

    it("学科等级不够 2 级时按 0 算，不会算成负的", () => {
        const { state, seat } = game();
        const round = roundWithGain(state);
        const science = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
        const s = withPlayer(state, seat, { science: { ...state.players[seat].science, [science.discipline]: 1 } });
        const gimped = scienceBonusOf(s, seat, round);
        expect(gimped.gain).toEqual({});
        expect(gimped.spades).toBe(0);
    });

    it("只有博物学家自己的科学奖励被改，别人的照常", () => {
        const { state, seat } = game();
        const round = roundWithGain(state);
        const science = ROUND_SCORE_TILES[state.board.roundScores[round - 1]].science;
        const other = state.players.find((p) => p.seat !== seat)!;
        const s = {
            ...state,
            players: state.players.map((p) => (p.seat === other.seat || p.seat === seat ? { ...p, science: { ...p.science, [science.discipline]: science.per } } : p)),
        };
        const mine = scienceBonusOf(s, seat, round);
        const theirs = scienceBonusOf(s, other.seat, round);
        expect(mine.gain).toEqual({});
        expect(Object.keys(theirs.gain).length).toBeGreaterThan(0);
    });
});

describe("博物学家：两块回合奖励板块同时完整生效", () => {
    const withPair = (state: GameState, seat: Seat, main: BonusTileId, extra: BonusTileId): GameState =>
        withPlayer(state, seat, { bonusTile: main, ext: { ...state.players[seat].ext, naturalist: { tile: extra, held: main, blocked: [] } } });

    it("bonusTilesOf 返回两块板块；两块的固定收入与收入学科前进同时生效", () => {
        const { state, seat } = game();
        const sRes = withPair(state, seat, "coins6", "power4coins2");
        expect(bonusTilesOf(sRes.players[seat])).toEqual(["coins6", "power4coins2"]);
        const baseIncome = incomeOf(withPlayer(sRes, seat, { bonusTile: null, ext: {} }).players[seat], sRes.options, sRes.bridges, sRes.hexes);
        const bothIncome = incomeOf(sRes.players[seat], sRes.options, sRes.bridges, sRes.hexes);
        // coins6 (+6 金币) + power4coins2 (+4 能量 +2 金币) 同时叠加
        expect((bothIncome.coins ?? 0) - (baseIncome.coins ?? 0)).toBe(8);
        expect((bothIncome.power ?? 0) - (baseIncome.power ?? 0)).toBe(4);
        // workshopPass 的 incomeLevels（收入时任选学科前进 1 级）在 collectIncome 中生效
        const sLv = withPair(state, seat, "coins6", "workshopPass");
        const collected = collectIncome({ ...sLv, round: 2, pending: [] });
        expect(collected.pending.some((d) => d.seat === seat && d.kind === "scienceLevels" && d.id.includes("-bonus-"))).toBe(true);
    });

    it("角色板旁边那块是河边工坊时：航行范围 +1，且建行会/派学者等行动得分照常生效", () => {
        const { state, seat } = game();
        const baseReach = reachRange(withPair(state, seat, "coins6", "schoolsPass").players[seat]);
        const withRiver = withPair(state, seat, "coins6", "riverWorkshop");
        expect(reachRange(withRiver.players[seat])).toBe(baseReach + 1);
        // pass 以后不再享受本轮河边工坊的 +1 航行
        expect(reachRange(withPlayer(withRiver, seat, { passed: true }).players[seat])).toBe(baseReach);
        // 行动得分：角色板旁边那块是 scholarSend，派学者到学科板时得 2 分
        const ready = turnOf(withPlayer(withPair(state, seat, "coins6", "scholarSend"), seat, { scholars: 1 }), seat);
        const vpBefore = ready.players[seat].vp;
        const sent = applyMove(ready, seat, { t: "sendScholar", discipline: "banking", space: 0 });
        expect(sent.events.some((e) => e.type === "resources" && e.seat === seat && e.reason === "bonusTileAction" && e.delta.vp === 2)).toBe(true);
        expect(sent.state.players[seat].vp).toBeGreaterThanOrEqual(vpBefore + 2);
    });

    it("两块板块各自的特殊行动都能做、各自记叉，且都能用解锁（Lock Breaker）重开", () => {
        const { state, seat } = game();
        const ready = turnOf(withPlayer(withPair(state, seat, "levelAction", "spadeAction"), seat, { unlocks: 1 }), seat);
        const legal = getLegalMoves(ready, seat);
        expect(legal).toContainEqual({ t: "specialAction", source: "bonus:levelAction" });
        expect(legal).toContainEqual({ t: "specialAction", source: "bonus:spadeAction" });
        // 先用角色板旁边那块（spadeAction）的特殊行动
        const used = applyMove(ready, seat, { t: "specialAction", source: "bonus:spadeAction" }).state;
        expect(used.players[seat].specialsUsed).toContain("bonus:spadeAction");
        expect(used.pending[0]?.kind).toBe("spades");
        // 解锁拿掉 bonus:spadeAction 上的叉
        const nextTurn = turnOf({ ...used, pending: [] }, seat);
        const unlocked = applyMove(nextTurn, seat, { t: "unlock", space: { kind: "special", source: "bonus:spadeAction" } }).state;
        expect(unlocked.players[seat].specialsUsed).not.toContain("bonus:spadeAction");
        expect(getLegalMoves(unlocked, seat)).toContainEqual({ t: "specialAction", source: "bonus:spadeAction" });
    });

    it("角色板旁边那块的创新少书（拆城扩 27）与公共行动得豆（拆城扩 26）同样生效", () => {
        const { state, seat } = game();
        const disc = withPair(state, seat, "coins6", "rebuildInnovationDiscount");
        expect(innovationBookDiscountOf(disc.players[seat], disc.options)).toBe(1);
        const pub = withPair(state, seat, "coins6", "rebuildPublicBean");
        expect(publicActionBonusOf(pub.players[seat], pub.options)).toEqual({ coins: 1, beans: 1 });
    });
});

describe("博物学家：轮抽（Ban & pick）时预留的那块", () => {
    /** 开一局普通轮抽（不全摆），停在第一次挑之前；换种子换到把博物学家摆进池子里 */
    const draftStart = (): GameState => {
        const id = register();
        for (let i = 0; i < 40; i++) {
            const made = createGame({
                playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" }, communityFactions: [id], ships: false,
            }, `community-beside-${i}`);
            if (made.board.draft?.faction.includes(id) === true) return made;
        }
        throw new Error("40 个种子里都没把博物学家摆进轮抽池");
    };

    /** 把人选/东西挑完，停在放初始建筑之前（want 是派系时优先把那个派系挑走） */
    const finishDraft = (made: GameState, want?: FactionId): GameState => {
        let state = made;
        while (state.pending[0]?.kind === "draftPick") {
            const d = state.pending[0];
            const wanted = want === undefined ? undefined : d.options.find((o) => o.category === "faction" && o.id === want);
            const first = wanted ?? d.options[0];
            if (first === undefined) throw new Error("轮抽：没有能拿的东西");
            state = applyMove(state, d.seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: first } }).state;
        }
        return state;
    };

    it("开局摆出来那一刻就已经抽好 1 块放在一边（不用等开局结束）", () => {
        const id = register();
        const made = draftStart();
        const pool = made.board.draft;
        expect(pool).not.toBeNull();
        const beside = pool?.besideBonusTile;
        expect(beside).toBeDefined();
        // 这一块不在轮抽选项里（不能拿），也没被谁拿走
        expect(pool?.bonusTile.includes(beside as BonusTileId)).toBe(false);
        expect(pool?.picks.some((p) => p.bonusTile === beside)).toBe(false);
        expect(made.players.some((p) => p.bonusTile === beside)).toBe(false);
        expect(made.board.draft?.faction).toContain(id);
    });

    it("轮抽挑完、开局结束：这块归博物学家，版图和别人手上都没有", () => {
        const id = register();
        const made = draftStart();
        const beside = made.board.draft?.besideBonusTile;
        const state = answerAll(placeAll(finishDraft(made, id)).state).state;
        const seat = seatOf(state, id);
        expect(extraOf(state, seat)).toBe(beside);
        expect(state.board.bonusTiles.some((t) => t.id === beside)).toBe(false);
        expect(state.players.some((p) => p.bonusTile === beside && p.seat !== seat)).toBe(false);
        expect(invariantErrors(state)).toEqual([]);
    });

    it("这局没有博物学家就不用预留（轮抽池里没有这一项）", () => {
        const made = createGame({
            playerCount: 2, mapId: "aoi-base", setupMode: { kind: "draft", order: "snake" }, ships: false,
        }, "community");
        expect(made.board.draft?.besideBonusTile).toBeUndefined();
    });
});
