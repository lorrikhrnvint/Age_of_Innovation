// 本地试玩「自动替我走」AI 算步接口：
//
//   POST /api/local/auto-move   { state, seat, kind } → { move }
//
// 本地试玩不连 Colyseus 房间，也不强制登录；当玩家在本地试玩里选用 AI+ 或 NN-Base 自动替我走时，
// 前端把当前公开局面发到这里，复用服务端已加载好的 BP 数据、PlacementNet 与 AoI-Value 权重计算一步合法指令。
import express, { type Application, type Response } from "express";
import {
    getLegalMoves, pickRandomMove, toPublicState, validateMove,
    type GameState, type Move, type Seat,
} from "@aoi/engine/aoi";
import { pickExternalAoiAiAsync, pickNnExpAsync, type Player } from "@aoi/bot";
import { siteGuard } from "./accounts/accountApi.js";
import { RateLimiter } from "./accounts/rateLimit.js";
import { registerCustomFactions } from "./community.js";
import { GameRoom } from "./rooms/GameRoom.js";

export type LocalAiBotKind = "random" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14" | "vnextV3";

const VALID_KINDS = new Set<string>(["random", "ai", "plus", "nn", "nnBase", "nnExp", "fastV14", "vnextV3"]);

/** 单个 IP 每 10 分钟最多请求次数（一次完整 4 人局走完约 250~400 步） */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_WINDOW = 1500;
const AI_SLOW_MS = 300;

export interface LocalAiApiOptions {
    guard?: boolean;
    limiter?: RateLimiter;
    /** 测试用：替换各 AI 实例，避免测试加载大模型 */
    agents?: Partial<Record<LocalAiBotKind, Player>>;
}

function fail(res: Response, status: number, error: string) {
    res.status(status).json({ error });
}

function isGameStateLike(v: unknown): v is GameState {
    if (typeof v !== "object" || v === null) return false;
    const s = v as Partial<GameState>;
    return (
        typeof s.phase === "string"
        && typeof s.options === "object" && s.options !== null
        && typeof s.options.playerCount === "number"
        && Array.isArray(s.players)
        && Array.isArray(s.pending)
        && Array.isArray(s.turnOrder)
        && typeof s.board === "object" && s.board !== null
    );
}

function agentOf(kind: LocalAiBotKind, overrides?: Partial<Record<LocalAiBotKind, Player>>): Player {
    if (overrides?.[kind]) return overrides[kind]!;
    switch (kind) {
        case "vnextV3": return GameRoom.aiVnextV3;
        case "fastV14": return GameRoom.aiFastV14;
        case "nnExp": return GameRoom.aiNnExp;
        case "nnBase": return GameRoom.aiNnBase;
        case "nn": return GameRoom.aiNn;
        case "plus": return GameRoom.aiPlus;
        case "ai": return GameRoom.ai;
        case "random": return GameRoom.aiRandom;
    }
}

export function localAiRoutes(app: Application, opts: LocalAiApiOptions = {}) {
    const guard = opts.guard ?? process.env.NODE_ENV === "production";
    const limiter = opts.limiter ?? new RateLimiter();
    const json = express.json({ limit: "2mb" });

    app.post("/api/local/auto-move", siteGuard(guard), json, async (req, res) => {
        const ip = req.ip || req.socket.remoteAddress || "unknown";
        const key = `local-ai:${ip}`;
        if (limiter.count(key, WINDOW_MS) >= MAX_PER_WINDOW) {
            return fail(res, 429, "AI 请求过于频繁，请稍后再试");
        }
        limiter.hit(key, WINDOW_MS);

        const body = req.body as { state?: unknown; seat?: unknown; kind?: unknown } | null;
        if (!body || typeof body !== "object") return fail(res, 400, "请求格式不正确");

        const kind = typeof body.kind === "string" && VALID_KINDS.has(body.kind) ? (body.kind as LocalAiBotKind) : null;
        if (kind === null) return fail(res, 400, "不支持的 AI 类型");

        if (!isGameStateLike(body.state)) return fail(res, 400, "局面数据不完整");
        const state = body.state;
        if (state.phase === "ended") return fail(res, 400, "对局已结束");

        const seat = body.seat;
        if (typeof seat !== "number" || !Number.isInteger(seat) || seat < 0 || seat >= state.options.playerCount) {
            return fail(res, 400, "座位号不正确");
        }

        // 若本地局用到了派系工坊自制派系，按局面里携带的快照登记进引擎；仅限浏览器试跑的能力代码无法在服务端执行
        if (state.options.customFactions && state.options.customFactions.length > 0) {
            try {
                registerCustomFactions(state.options.customFactions);
            } catch {
                return fail(res, 400, "该局包含仅限本地试跑的能力，暂不支持服务器 AI 计算");
            }
        }

        let moves: Move[];
        try {
            moves = getLegalMoves(state, seat as Seat);
        } catch (e) {
            return fail(res, 400, `局面校验失败：${e instanceof Error ? e.message : String(e)}`);
        }
        if (moves.length === 0) return fail(res, 400, "当前座位没有可执行的指令");

        const agent = agentOf(kind, opts.agents);
        const start = Date.now();
        let chosen: Move;
        try {
            const pub = toPublicState(state);
            if (kind === "nnExp" && !opts.agents?.nnExp) {
                const resPick = await pickNnExpAsync(pub, seat as Seat, moves, () => agent.pick(pub, seat as Seat, moves, Math.random));
                chosen = resPick.move;
                const ms = Math.round(resPick.elapsedMs);
                if (ms > AI_SLOW_MS) console.warn(`本地试玩 AI（${kind}/${resPick.engine === "cpp" ? resPick.mode : "TS"}，座位 ${seat}）这一步想了 ${ms} 毫秒`);
            } else if ((kind === "fastV14" || kind === "vnextV3") && !opts.agents?.[kind]) {
                const fallbackNnBase = agentOf("nnBase", opts.agents);
                const resPick = await pickExternalAoiAiAsync(pub, seat as Seat, moves, kind, () => fallbackNnBase.pick(pub, seat as Seat, moves, Math.random));
                chosen = resPick.move;
                const ms = Math.round(resPick.elapsedMs);
                if (ms > AI_SLOW_MS) console.warn(`本地试玩 AI（${kind}/${resPick.engine}，座位 ${seat}）这一步想了 ${ms} 毫秒`);
            } else {
                chosen = agent.pick(pub, seat as Seat, moves, Math.random);
                const ms = Date.now() - start;
                if (ms > AI_SLOW_MS) console.warn(`本地试玩 AI（${kind}，座位 ${seat}）这一步想了 ${ms} 毫秒`);
            }
        } catch (e) {
            console.error(`本地试玩 AI（${kind}，座位 ${seat}）出错，退回随机挑一条`, e);
            chosen = pickRandomMove(state, moves);
        }

        if (validateMove(state, seat as Seat, chosen) !== null) {
            chosen = pickRandomMove(state, moves);
        }

        res.json({ move: chosen });
    });
}
