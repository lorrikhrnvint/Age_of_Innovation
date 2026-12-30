// 热局重放接口（首页右侧「热局重放」Tab）：
//   GET    /api/hot-games              公开列表：所有已收录的热局（最高分、先后手颜色与派系、开关开启情况、挑战次数）
//   POST   /api/hot-games/:code/curate 收录一局（登录玩家可收录自己坐过的局；管理员可收录任意局）
//   DELETE /api/hot-games/:code        取消收录（仅管理员）
//   POST   /api/hot-games/:code/start  以相同的开局设置、先后手和 BP 搭配立刻开一局（单人选顺位挑战 AI）
//   GET    /api/admin/hot-games/logs   收录与取消收录操作记录（仅管理员）
import express, { type Application, type Response } from "express";
import {
    applyMove, createGame, validateMove,
    type FactionId, type GameState, type Seat, type SetupOptions, type Terrain,
} from "@aoi/engine/aoi";
import { customFactionName, registerCustomFactions } from "./community.js";
import { accounts as defaultAccounts, type Account, type AccountStore } from "./accounts/accountStore.js";
import { requireAccount, siteGuard } from "./accounts/accountApi.js";
import { createHotChallengeGame, extractPrefixMoves, listMatchingHotCodes, listSameBpGameCodes, type RematchBotKind } from "./rematch.js";
import { store, type HotGameLogEntry, type SavedGame } from "./rooms/store.js";

/** 热局卡片上按先后手顺序展示的每位玩家颜色与派系 */
export interface HotGameLineupSeat {
    /** 顺位：1 = 先手，2 = 二手…… */
    order: number;
    seat: Seat;
    planning: Terrain | null;
    faction: FactionId | null;
    factionName: string | null;
    nickname: string;
    score: number | null;
    bot: boolean;
}

/** 热局重放列表中的一项 */
export interface HotGameItem {
    code: string;
    curatedByName: string;
    curatedAt: string;
    playCount: number;
    contractVersion: number;
    options: Pick<
        SetupOptions,
        "playerCount" | "mapId" | "setupMode" | "enhanced" | "diyBalance" | "diyTiles" | "diyFactions"
        | "expansion" | "ships" | "secondFinalScore" | "rebuild" | "customSetup"
        | "excludedFactions" | "communityFactions" | "communityPalaces"
    >;
    /** 按先后手顺序（turnOrder）排列的各顺位颜色（地形）与派系 */
    lineup: HotGameLineupSeat[];
    /** 当前最高分记录（尚无完结局时为 null） */
    bestScore: number | null;
    bestGameCode: string | null;
    bestPlayerName: string | null;
    bestFaction: FactionId | null;
    bestFactionName: string | null;
    bestPlanning: Terrain | null;
    bestSeat: Seat | null;
    bestUpdatedAt: string | null;
    /** 原对局当前状态 */
    sourceStatus: "ended" | "playing" | "broken";
}

export interface HotGameListResponse {
    games: HotGameItem[];
}

export interface HotGameLogsResponse {
    logs: HotGameLogEntry[];
}

/** 从已重放或实时终局状态里提取最高分候选（优先统计真人玩家最高分；若全为电脑则取全场最高分） */
function extractBestFromEndedState(
    code: string,
    state: GameState,
    seats: readonly { seat: Seat; nickname: string; bot?: boolean; accountId?: string }[],
    accounts: AccountStore = defaultAccounts,
): { score: number; gameCode: string; playerName: string; faction: string | null; planning: string | null; seat: number } | null {
    if (state.phase !== "ended" || state.finalScores === null || state.finalScores.length === 0) return null;
    const seatByNo = new Map(seats.map((s) => [s.seat, s]));
    const owners = new Map(store.gamePlayers(code).map((p) => [p.seat, p.accountId]));
    const humanScores = state.finalScores.filter((fs) => seatByNo.get(fs.seat)?.bot !== true);
    const pool = humanScores.length > 0 ? humanScores : state.finalScores;
    let best = pool[0];
    for (const fs of pool) {
        if (fs.total > best.total) best = fs;
    }
    const meta = seatByNo.get(best.seat);
    const accountId = meta?.bot ? null : (owners.get(best.seat) ?? meta?.accountId ?? null);
    const playerName = (accountId !== null ? accounts.byId(accountId)?.nickname : null) ?? meta?.nickname ?? `座位 ${best.seat + 1}`;
    const p = state.players[best.seat];
    return {
        score: best.total,
        gameCode: code,
        playerName,
        faction: p?.faction ?? null,
        planning: p?.planning ?? null,
        seat: best.seat,
    };
}

/** 重放一局存档以提取先后手 lineup 与终局状态 */
function replayForHotView(saved: SavedGame, accounts: AccountStore): {
    status: "ended" | "playing" | "broken";
    state: GameState | null;
    lineup: HotGameLineupSeat[];
    best: { score: number; gameCode: string; playerName: string; faction: string | null; planning: string | null; seat: number } | null;
} {
    let state: GameState;
    try {
        registerCustomFactions(saved.options.customFactions);
        state = createGame(saved.options, saved.seed, saved.contractVersion);
    } catch {
        return { status: "broken", state: null, lineup: [], best: null };
    }
    // 先后手顺序以开局（第 1 回合）的 turnOrder 为准，而非终局第 6 回合的过牌顺序
    const initialTurnOrder = state.turnOrder;
    let broken = false;
    for (const step of saved.moves) {
        try {
            if (validateMove(state, step.seat, step.move) !== null) {
                broken = true;
                break;
            }
            state = applyMove(state, step.seat, step.move).state;
        } catch {
            broken = true;
            break;
        }
    }
    const owners = new Map(store.gamePlayers(saved.code).map((p) => [p.seat, p.accountId]));
    const seatByNo = new Map(saved.seats.map((s) => [s.seat, s]));
    const final = state.finalScores;
    const lineup: HotGameLineupSeat[] = initialTurnOrder.map((seat, idx) => {
        const s = seatByNo.get(seat);
        const p = state.players[seat];
        const accId = s?.bot ? null : (owners.get(seat) ?? s?.accountId ?? null);
        const nickname = (accId !== null ? accounts.byId(accId)?.nickname : null) ?? s?.nickname ?? `座位 ${seat + 1}`;
        const faction = p?.faction ?? null;
        return {
            order: idx + 1,
            seat,
            planning: p?.planning ?? null,
            faction,
            factionName: customFactionName(faction),
            nickname,
            score: final?.find((f) => f.seat === seat)?.total ?? p?.vp ?? null,
            bot: s?.bot === true,
        };
    });
    const status = broken ? "broken" : final !== null ? "ended" : "playing";
    const best = status === "ended" ? extractBestFromEndedState(saved.code, state, saved.seats, accounts) : null;
    return { status, state, lineup, best };
}

/**
 * 某局对局打完时调用（GameRoom.play 终局触发）：
 * 如果本局本身被收录在热局重放中，或本局是从某局热局开出的挑战局，则按分数高低自动刷新对应热局的最高分记录。
 */
export function updateHotGameScoreFromEnded(code: string, state: GameState, accounts: AccountStore = defaultAccounts): void {
    if (state.phase !== "ended" || state.finalScores === null) return;
    const saved = store.load(code);
    if (saved === null) return;

    const targets = new Set<string>();
    if (store.getHotGame(code) !== null) targets.add(code);
    const source = store.hotSourceOf(code);
    if (source !== null && store.getHotGame(source) !== null) targets.add(source);
    // 按种子匹配：任何同开局设置、同先后手、同 BP 搭配的已收录热局（含从「我的对局」重开的局）一并刷新最高分
    for (const hotCode of listMatchingHotCodes(saved)) targets.add(hotCode);
    if (targets.size === 0) return;

    const best = extractBestFromEndedState(code, state, saved.seats, accounts);
    if (best === null) return;
    for (const hotCode of targets) {
        store.updateHotBestScore(hotCode, best);
    }
}

/** 构造热局列表（缓存各热局静态 lineup，仅在收录变化或刷新时轻量化组装） */
function buildHotGameItem(rec: ReturnType<typeof store.listHotGames>[number], accounts: AccountStore): HotGameItem | null {
    const saved = store.load(rec.code);
    if (saved === null) return null;
    const info = replayForHotView(saved, accounts);
    const {
        playerCount, mapId, setupMode, enhanced, diyBalance, diyTiles, diyFactions,
        expansion, ships, secondFinalScore, rebuild, customSetup,
        excludedFactions, communityFactions, communityPalaces,
    } = saved.options;
    // 自制派系名（若最高分使用自制派系，尽量从最佳对局存档解析其名称）
    let bestFactionName = customFactionName(rec.bestFaction as FactionId | null);
    if (bestFactionName === null && rec.bestFaction !== null && rec.bestFaction.startsWith("u-") && rec.bestGameCode !== null && rec.bestGameCode !== rec.code) {
        const bestSaved = store.load(rec.bestGameCode);
        if (bestSaved !== null) {
            registerCustomFactions(bestSaved.options.customFactions);
            bestFactionName = customFactionName(rec.bestFaction as FactionId);
        }
    }
    // 按种子实时统计所有同开局设置、同先后手且同 BP 搭配的重开局数（含热局挑战与「我的对局」重开）
    const playCount = listSameBpGameCodes(saved).length;
    return {
        code: rec.code,
        curatedByName: rec.curatedByName,
        curatedAt: rec.curatedAt,
        playCount,
        contractVersion: saved.contractVersion,
        options: {
            playerCount, mapId, setupMode, enhanced, diyBalance, diyTiles, diyFactions,
            expansion, ships, secondFinalScore, rebuild, customSetup,
            excludedFactions, communityFactions, communityPalaces,
        },
        lineup: info.lineup,
        bestScore: rec.bestScore,
        bestGameCode: rec.bestGameCode,
        bestPlayerName: rec.bestPlayerName,
        bestFaction: rec.bestFaction as FactionId | null,
        bestFactionName,
        bestPlanning: rec.bestPlanning as Terrain | null,
        bestSeat: rec.bestSeat,
        bestUpdatedAt: rec.bestUpdatedAt,
        sourceStatus: info.status,
    };
}

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

export function hotGamesRoutes(
    app: Application,
    accounts: AccountStore = defaultAccounts,
    guard: boolean = process.env.NODE_ENV === "production",
) {
    const api = express.Router();
    const json = express.json({ limit: "16kb" });
    const auth = [siteGuard(guard), requireAccount(accounts)];
    const me = (res: Response) => res.locals.account as Account;

    /** 公开：所有已收录的热局列表（访客与登录玩家皆可浏览） */
    api.get("/api/hot-games", (_req, res) => {
        const games: HotGameItem[] = [];
        for (const rec of store.listHotGames()) {
            const item = buildHotGameItem(rec, accounts);
            if (item !== null) games.push(item);
        }
        const body: HotGameListResponse = { games };
        res.json(body);
    });

    /** 收录对局到热局重放（普通玩家可收录自己坐过的局；管理员可收录任意局） */
    api.post("/api/hot-games/:code/curate", ...auth, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const who = me(res);
        const saved = store.load(code);
        if (saved === null) return fail(res, 404, `没有 ${code} 这局`);
        if (!who.admin && store.seatOf(code, who.id) === null) {
            return fail(res, 403, "只能收录自己参与过的对局（管理员可收录任意对局）");
        }
        const info = replayForHotView(saved, accounts);
        if (info.status === "broken") return fail(res, 409, "这一局因规则变更无法完整重放，不能收录");
        const bpCheck = extractPrefixMoves(saved, "sameBp");
        if (!bpCheck.ok) return fail(res, 409, "这一局尚未完成轮抽 / 选组合，不能收录到热局重放");
        // 若此前已有同种子、同开局设置、同先后手、同 BP 搭配（或衍生）的完结对局，也一并计入初始最高分
        let best = info.best;
        const relatedCodes = new Set([...store.listDerivedGameCodes(code), ...listSameBpGameCodes(saved)]);
        for (const derivedCode of relatedCodes) {
            const derivedSaved = store.load(derivedCode);
            if (derivedSaved === null) continue;
            const dInfo = replayForHotView(derivedSaved, accounts);
            if (dInfo.best !== null && (best === null || dInfo.best.score > best.score)) {
                best = dInfo.best;
            }
        }
        const inserted = store.curateHotGame({
            code,
            byAccount: who.id,
            byName: who.nickname,
            best,
            detail: `${saved.options.playerCount}人局${best !== null ? ` · 初始最高分 ${best.score}` : ""}`,
        });
        if (!inserted) return fail(res, 409, "这一局已经收录在热局重放里了");
        res.json({ ok: true, code });
    });

    /** 管理员取消收录热局 */
    api.delete("/api/hot-games/:code", ...auth, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const who = me(res);
        if (!who.admin) return fail(res, 403, "只有管理员可以取消收录");
        const removed = store.uncurateHotGame(code, who.id, who.nickname);
        if (!removed) return fail(res, 404, `${code} 不在热局重放列表中`);
        res.json({ ok: true });
    });

    /** 玩家以相同的开局设置、轮抽池和先后手立刻开一局（单人选顺位挑战 AI） */
    api.post("/api/hot-games/:code/start", ...auth, json, (req, res) => {
        const code = String(req.params.code).toUpperCase();
        const rawPos = req.body?.turnPosition;
        const turnPosition = typeof rawPos === "number" && Number.isInteger(rawPos) ? rawPos : 0;
        const rawBot = req.body?.botKind;
        const botKind: RematchBotKind =
            rawBot === "random" || rawBot === "ai" || rawBot === "plus" || rawBot === "nn" || rawBot === "nnBase" || rawBot === "nnExp" || rawBot === "fastV14"
                ? rawBot
                : "plus";
        const result = createHotChallengeGame(code, { turnPosition, botKind }, me(res));
        if (!result.ok) return fail(res, result.status, result.error);
        res.json({ code: result.code, seat: result.seat });
    });

    /** 管理员查看热局收录 / 取消收录日志 */
    api.get("/api/admin/hot-games/logs", ...auth, (_req, res) => {
        if (!me(res).admin) return fail(res, 403, "只有管理员能看收录记录");
        const body: HotGameLogsResponse = { logs: store.listHotGameLogs(200) };
        res.json(body);
    });

    app.use(api);
}
