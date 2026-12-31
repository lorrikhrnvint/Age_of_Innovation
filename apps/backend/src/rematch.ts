// 一键重开 & 热局重放开局辅助逻辑：
//  - extractPrefixMoves：从历史存档提取开局设置（含自主设置）或到 BP 结束为止的合法前缀指令；
//  - createRematchGame：我的对局一键重开（同开局设置+轮抽池+先后手，或同开局设置+先后手+BP 搭配）；
//  - createHotChallengeGame：热局重放单人挑战 AI（沿用相同开局设置、轮抽池与先后手，玩家任选顺位入座）。
import { randomBytes } from "node:crypto";
import {
    applyMove, createGame, validateMove,
    type GameState, type Move, type Seat, type SetupOptions,
} from "@aoi/engine/aoi";
import { registerCustomFactions } from "./community.js";
import { outcomeFromState, recordGameOutcome } from "./admin.js";
import type { Account, AccountStore } from "./accounts/accountStore.js";
import { makeRoomCode } from "./rooms/GameRoom.js";
import { store, type SavedGame, type SavedSeat } from "./rooms/store.js";

export type RematchMode = "samePool" | "sameBp";
export type RematchBotKind = "random" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14";

const BP_DECISION_KINDS = new Set(["customSetup", "draftPick", "pickSet", "shipSkill", "customBonusTiles"]);

export type PrefixExtractResult =
    | { ok: true; state: GameState; prefixMoves: { seat: Seat; move: Move }[] }
    | { ok: false; status: number; error: string };

/**
 * 从一局存档重放并提取前缀指令：
 *  - samePool：只保留开局时的自主设置（若有），紧接着进入轮抽 / 选组合，确保开局设置、轮抽池与先后手完全一致；
 *  - sameBp：保留到所有玩家完成轮抽 / 选组合（含船扩技能板与轮抽后剩余回合奖励板自主设置）为止，紧接着开始放初始工坊。
 */
export function extractPrefixMoves(saved: SavedGame, mode: RematchMode): PrefixExtractResult {
    let state: GameState;
    try {
        registerCustomFactions(saved.options.customFactions);
        state = createGame(saved.options, saved.seed, saved.contractVersion);
    } catch (e) {
        return { ok: false, status: 409, error: `原对局规则无法重放：${e instanceof Error ? e.message : String(e)}` };
    }

    const prefixMoves: { seat: Seat; move: Move }[] = [];
    for (const step of saved.moves) {
        if (step.move.t !== "decide") break;
        const kind = step.move.choice.kind;
        if (mode === "samePool") {
            if (kind !== "customSetup") break;
        } else {
            if (!BP_DECISION_KINDS.has(kind)) break;
        }
        const err = validateMove(state, step.seat, step.move);
        if (err !== null) {
            return { ok: false, status: 409, error: `原对局前缀重放失败（${err}），无法重开` };
        }
        state = applyMove(state, step.seat, step.move).state;
        prefixMoves.push({ seat: step.seat, move: step.move });
    }

    if (mode === "sameBp") {
        const pendingKind = state.pending[0]?.kind;
        if (state.players.length !== saved.options.playerCount || (pendingKind !== undefined && BP_DECISION_KINDS.has(pendingKind))) {
            return { ok: false, status: 409, error: "该对局尚未完成轮抽 / 选组合，无法沿用相同 BP 搭配重开" };
        }
    }

    return { ok: true, state, prefixMoves };
}

/** 归一化开局设置用于比对“是否为同一开局设置”（忽略电脑难度/作弊开关与自主设置操作座位） */
function canonicalSetupOptions(o: SetupOptions): string {
    const diyFactions = o.diyFactions
        ? Object.entries(o.diyFactions).sort(([a], [b]) => a.localeCompare(b))
        : null;
    const setupMode = o.setupMode.kind === "draft"
        ? { kind: "draft", order: o.setupMode.order, all: Boolean(o.setupMode.all) }
        : { kind: "sets" };
    return JSON.stringify({
        playerCount: o.playerCount,
        mapId: o.mapId,
        setupMode,
        enhanced: Boolean(o.enhanced),
        diyBalance: Boolean(o.diyBalance),
        diyTiles: Boolean(o.diyTiles),
        diyFactions,
        expansion: Boolean(o.expansion),
        ships: o.ships === undefined ? null : Boolean(o.ships),
        secondFinalScore: Boolean(o.secondFinalScore),
        rebuild: Boolean(o.rebuild),
        customSetup: Boolean(o.customSetup),
        excludedFactions: o.excludedFactions ? [...o.excludedFactions].sort() : [],
        communityFactions: o.communityFactions ? [...o.communityFactions].sort() : [],
        communityPalaces: o.communityPalaces ? [...o.communityPalaces].sort() : [],
    });
}

/**
 * 计算一局对局在“种子 + 开局设置 + 先后手 + BP 搭配（含自主设置与剩余回合奖励板）”维度下的唯一指纹。
 * 若该对局尚未完成 BP 或无法重放，返回 null。
 */
export function sameBpSignature(saved: SavedGame): string | null {
    const extracted = extractPrefixMoves(saved, "sameBp");
    if (!extracted.ok) return null;
    const s = extracted.state;
    const lineup = s.turnOrder.map((seat) => {
        const p = s.players[seat];
        return {
            seat,
            planning: p?.planning ?? null,
            faction: p?.faction ?? null,
            palaceTile: p?.palaceTile ?? null,
            bonusTile: p?.bonusTile ?? null,
            shipSkill: p?.shipSkill ?? null,
        };
    });
    return JSON.stringify({
        seed: saved.seed,
        contractVersion: saved.contractVersion,
        options: canonicalSetupOptions(saved.options),
        turnOrder: s.turnOrder,
        lineup,
        board: {
            roundScores: s.board.roundScores,
            finalRoundScore: s.board.finalRoundScore,
            secondFinalScore: s.board.secondFinalScore ?? null,
            bookActions: s.board.bookActions,
            innovationDisplay: s.board.innovationDisplay.map((sp) => sp.tile),
            competencyGrid: s.board.competencyGrid,
            extraCompetencySlots: s.board.extraCompetencySlots ?? null,
            bonusTiles: s.board.bonusTiles.map((b) => b.id).sort(),
        },
    });
}

/**
 * 按种子查找数据库中与 saved 具有完全相同开局设置、先后手与 BP 搭配的所有其他对局房间码（不含 saved 自身）。
 * 无论是从热局重放开出的对局，还是从「我的对局」重开（或收录前就已重开）的对局，只要同种子同设置同先后手同 BP 都会被统计进来。
 */
export function listSameBpGameCodes(saved: SavedGame): string[] {
    const sig = sameBpSignature(saved);
    if (sig === null) return [];
    const optKey = canonicalSetupOptions(saved.options);
    const matched: string[] = [];
    for (const otherCode of store.listGameCodesBySeed(saved.seed)) {
        if (otherCode === saved.code) continue;
        const other = store.load(otherCode);
        if (other === null) continue;
        if (other.contractVersion !== saved.contractVersion) continue;
        if (canonicalSetupOptions(other.options) !== optKey) continue;
        if (sameBpSignature(other) === sig) matched.push(otherCode);
    }
    return matched;
}

/** 查找与 saved 同种子、同开局设置、同先后手且同 BP 搭配的所有已收录热局房间码 */
export function listMatchingHotCodes(saved: SavedGame): string[] {
    const candidates = store.listHotGamesBySeed(saved.seed);
    if (candidates.length === 0) return [];
    const sig = sameBpSignature(saved);
    if (sig === null) return [];
    const optKey = canonicalSetupOptions(saved.options);
    const matched: string[] = [];
    for (const rec of candidates) {
        if (rec.code === saved.code) {
            matched.push(rec.code);
            continue;
        }
        const hotSaved = store.load(rec.code);
        if (hotSaved === null) continue;
        if (hotSaved.contractVersion !== saved.contractVersion) continue;
        if (canonicalSetupOptions(hotSaved.options) !== optKey) continue;
        if (sameBpSignature(hotSaved) === sig) matched.push(rec.code);
    }
    return matched;
}

function botFlagsOf(kind: RematchBotKind): Pick<SavedSeat, "bot" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14"> {
    return {
        bot: true,
        ...(kind !== "random" ? { ai: true } : {}),
        ...(kind === "plus" ? { plus: true } : {}),
        ...(kind === "nn" ? { nn: true } : {}),
        ...(kind === "nnBase" ? { nnBase: true } : {}),
        ...(kind === "nnExp" ? { nnExp: true } : {}),
        ...(kind === "fastV14" ? { fastV14: true } : {}),
    };
}

function botPrefixOf(kind: RematchBotKind): string {
    switch (kind) {
        case "fastV14": return "fast-v14";
        case "nnExp": return "NN-Exp";
        case "nnBase": return "NN-Base";
        case "nn": return "NN";
        case "plus": return "AI+";
        case "ai": return "AI";
        case "random": return "电脑";
    }
}

/**
 * 我的对局一键重开：沿用原局的玩家座位（先后手）、开局设置、种子与契约版本，创建一局新对局并写入前缀步。
 */
export function createRematchGame(
    sourceCode: string,
    mode: RematchMode,
    initiator: Account,
    accounts: AccountStore,
): { ok: true; code: string; mode: RematchMode } | { ok: false; status: number; error: string } {
    const saved = store.load(sourceCode);
    if (saved === null) return { ok: false, status: 404, error: `没有 ${sourceCode} 这局` };

    const mySeat = store.seatOf(sourceCode, initiator.id);
    if (mySeat === null && !initiator.admin) {
        return { ok: false, status: 403, error: "只能重开自己参与过的对局" };
    }

    const extracted = extractPrefixMoves(saved, mode);
    if (!extracted.ok) return extracted;

    const owners = new Map(store.gamePlayers(sourceCode).map((p) => [p.seat, p.accountId]));
    const hostSeat = mySeat ?? saved.seats.find((s) => s.host === true && s.bot !== true)?.seat ?? saved.seats.find((s) => s.bot !== true)?.seat ?? 0;

    const seats: SavedSeat[] = [...saved.seats]
        .sort((a, b) => a.seat - b.seat)
        .map((s): SavedSeat => {
            if (s.bot === true) {
                return {
                    seat: s.seat,
                    nickname: s.nickname,
                    seatToken: "",
                    bot: true,
                    ...(s.ai ? { ai: true } : {}),
                    ...(s.plus ? { plus: true } : {}),
                    ...(s.nn ? { nn: true } : {}),
                    ...(s.nnBase ? { nnBase: true } : {}),
                    ...(s.nnExp ? { nnExp: true } : {}),
                    ...(s.fastV14 ? { fastV14: true } : {}),
                    ...(s.vnextV3 ? { vnextV3: true } : {}),
                };
            }
            const accountId = owners.get(s.seat) ?? s.accountId ?? null;
            const nickname = (accountId !== null ? accounts.byId(accountId)?.nickname : null) ?? s.nickname;
            return {
                seat: s.seat,
                nickname,
                seatToken: randomBytes(24).toString("hex"),
                ...(accountId !== null ? { accountId } : {}),
                ...(s.seat === hostSeat ? { host: true } : {}),
            };
        });

    const newCode = makeRoomCode();
    const allowSpectate = store.allowSpectate(sourceCode);
    const timeout = store.timeoutConfig(sourceCode);
    // 若原局本身是从热局开的、本身就是收录热局，或按种子匹配到同设置同先后手同 BP 的已收录热局，同 BP 重开自动关联以便刷新最高分
    let hotSourceCode: string | null = null;
    if (mode === "sameBp") {
        hotSourceCode = store.hotSourceOf(sourceCode)
            ?? (store.getHotGame(sourceCode) !== null ? sourceCode : null)
            ?? (listMatchingHotCodes(saved)[0] ?? null);
    }

    store.createGame(
        newCode,
        saved.options,
        saved.seed,
        seats,
        allowSpectate,
        timeout.enabled,
        timeout.minutes,
        saved.contractVersion,
        hotSourceCode,
    );
    extracted.prefixMoves.forEach((step, idx) => {
        store.appendMove(newCode, idx + 1, step.seat, step.move);
    });
    if (hotSourceCode !== null) store.incrementHotPlayCount(hotSourceCode);

    const outcome = outcomeFromState(extracted.state, seats, saved.options.playerCount);
    recordGameOutcome(newCode, extracted.state.version, outcome);
    return { ok: true, code: newCode, mode };
}

/**
 * 热局重放：单人挑战 AI，立刻以相同的开局设置、相同的先后手和相同的 BP 搭配开局（直接进入放初始工坊）。
 * turnPosition 为玩家选择的顺位（0 = 1 顺位先手，1 = 2 顺位……），自动映射到 turnOrder[turnPosition] 对应的引擎座位号。
 */
export function createHotChallengeGame(
    hotCode: string,
    opts: { turnPosition?: number; botKind?: RematchBotKind },
    initiator: Account,
): { ok: true; code: string; seat: Seat } | { ok: false; status: number; error: string } {
    if (store.getHotGame(hotCode) === null) return { ok: false, status: 404, error: `热局 ${hotCode} 不存在或已取消收录` };
    const saved = store.load(hotCode);
    if (saved === null) return { ok: false, status: 404, error: `找不到热局 ${hotCode} 的原对局存档` };

    const extracted = extractPrefixMoves(saved, "sameBp");
    if (!extracted.ok) return extracted;

    const n = saved.options.playerCount;
    const pos = Number.isInteger(opts.turnPosition) ? Math.max(0, Math.min(n - 1, opts.turnPosition!)) : 0;
    const humanSeat = extracted.state.turnOrder[pos] ?? 0;
    const botKind: RematchBotKind = opts.botKind ?? "plus";
    const botFlags = botFlagsOf(botKind);
    const botPrefix = botPrefixOf(botKind);

    // 若新局为热局挑战，去掉原局可能存在的作弊电脑开关（freeResources / freeTracks），保证挑战公平；保留其他全部开局设置
    const { bots: _oldBots, ...cleanOptions } = saved.options;
    const seats: SavedSeat[] = [];
    let botNum = 1;
    for (let seat = 0; seat < n; seat++) {
        if (seat === humanSeat) {
            seats.push({
                seat,
                nickname: initiator.nickname,
                seatToken: randomBytes(24).toString("hex"),
                accountId: initiator.id,
                host: true,
            });
        } else {
            seats.push({
                seat,
                nickname: `${botPrefix} ${botNum++}`,
                seatToken: "",
                ...botFlags,
            });
        }
    }

    const newCode = makeRoomCode();
    const allowSpectate = store.allowSpectate(hotCode);
    const timeout = store.timeoutConfig(hotCode);
    store.createGame(
        newCode,
        cleanOptions,
        saved.seed,
        seats,
        allowSpectate,
        timeout.enabled,
        timeout.minutes,
        saved.contractVersion,
        hotCode,
    );
    extracted.prefixMoves.forEach((step, idx) => {
        store.appendMove(newCode, idx + 1, step.seat, step.move);
    });
    store.incrementHotPlayCount(hotCode);

    const outcome = outcomeFromState(extracted.state, seats, n);
    recordGameOutcome(newCode, extracted.state.version, outcome);
    return { ok: true, code: newCode, seat: humanSeat };
}
