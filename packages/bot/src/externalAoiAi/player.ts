// 外置双权重（fast-v14 & vnext-v3）适配器中间件：
//  - 零侵入宿主引擎，实现统一的 Player 接口（同步 pick + placesOwnSetup: true）
//  - 仅在合约 47 完整支持的对局（官方基础 + 官方扩展「过去与未来」，2~5 人，aoi-base / aoi-small）调用 WASM 推理
//  - 遇到船扩 / DIY 平衡 / 民间或自制派系 / 民间宫殿 / scienceKey，或模型尚在后台预热时，自动平滑回退到内置 AI
import { validateMove, type GameState, type Move, type Seat } from "@aoi/engine/aoi";
import type { Player } from "../player.js";
import {
    getLoadedExternalAoiAi,
    warmupExternalAoiAi,
    type ExternalAoiAiVariant,
} from "./runtime.js";

const SUPPORTED_MAPS = new Set(["aoi-base", "aoi-small"]);

const OFFICIAL_FACTIONS = new Set([
    "blessed",
    "felines",
    "goblins",
    "illusionists",
    "inventors",
    "lizards",
    "moles",
    "monks",
    "navigators",
    "omar",
    "philosophers",
    "psychics",
    "aristocrats",
    "mechas",
    "urbaneers",
    "riverguards",
    "libellas",
    "futurists",
]);

/** 判断当前局面是否落在外置合约 47 WASM 权重的完整支持范围内 */
export function isSupportedByExternalAoiAi(state: GameState): boolean {
    const opts = state.options;
    if (!opts) return false;
    if (opts.playerCount < 2 || opts.playerCount > 5) return false;
    if (!SUPPORTED_MAPS.has(opts.mapId)) return false;
    // 船扩、DIY 平衡、民间派系/宫殿、自制工坊派系均平滑回退
    if (opts.ships === true) return false;
    if (opts.diyBalance === true || opts.diyTiles === true) return false;
    if (opts.diyFactions && Object.keys(opts.diyFactions).length > 0) return false;
    if (opts.communityFactions && opts.communityFactions.length > 0) return false;
    if (opts.communityPalaces && opts.communityPalaces.length > 0) return false;
    if (opts.customFactions && opts.customFactions.length > 0) return false;
    if (opts.bots && opts.bots.length > 0) return false;

    // 合约 50 新增的独立 scienceKey 决策与船扩/民间决策由宿主内置 AI 接手
    const head = state.pending[0];
    if (
        head &&
        (head.kind === "scienceKey"
            || head.kind === "dock"
            || head.kind === "shipPlace"
            || head.kind === "clearShipMoveX"
            || head.kind === "swapBuilding"
            || head.kind === "tradeBox"
            || head.kind === "shipPayBox"
            || head.kind === "bookPay"
            || head.kind === "scienceDrop"
            || head.kind === "scienceSwap"
            || head.kind === "shipSkill"
            || head.kind === "palace"
            || head.kind === "faction")
    ) {
        return false;
    }

    for (const p of state.players) {
        if (p && p.faction && !OFFICIAL_FACTIONS.has(p.faction)) {
            return false;
        }
    }

    return true;
}

/** 将宿主公开局面适配为外置 WASM 内核期望的合约 47 形态（纯函数，不修改原 state） */
export function toContract47State(state: GameState): Record<string, unknown> {
    return {
        ...state,
        contractVersion: 47,
    };
}

export interface ExternalAoiAiPlayerOptions {
    readonly variant: ExternalAoiAiVariant;
    readonly name: string;
    readonly description: string;
    readonly fallback: Player;
    /** fast-v14 搜索模拟预算（默认 16，避免单进程事件循环阻塞；可通过 AOI_FAST_V14_SIMS 覆盖） */
    readonly sims?: number;
    /** vnext-v3 帕累托前瞻束宽（默认 2） */
    readonly paretoK?: number;
}

function resolveFastV14Sims(explicit?: number): number {
    if (explicit !== undefined) return Math.max(1, Math.min(96, Math.round(explicit)));
    const raw = Number(process.env.AOI_FAST_V14_SIMS);
    if (Number.isFinite(raw) && raw >= 1) return Math.max(1, Math.min(96, Math.round(raw)));
    return 16;
}

export function createExternalAoiAiPlayer(opts: ExternalAoiAiPlayerOptions): Player {
    let warnedFallback = false;

    return {
        name: opts.name,
        description: opts.description,
        placesOwnSetup: true,
        pick(state: GameState, seat: Seat, moves: Move[], random: () => number): Move {
            if (moves.length <= 1) return moves[0];
            if (!isSupportedByExternalAoiAi(state)) {
                return opts.fallback.pick(state, seat, moves, random);
            }

            const loaded = getLoadedExternalAoiAi(opts.variant);
            if (!loaded) {
                void warmupExternalAoiAi();
                if (!warnedFallback) {
                    warnedFallback = true;
                    console.warn(
                        `[external-aoi-ai] ${opts.name} 权重尚未就绪（正在后台加载/下载），本步平滑回退到 ${opts.fallback.name}`,
                    );
                }
                return opts.fallback.pick(state, seat, moves, random);
            }

            try {
                const state47 = toContract47State(state);
                const decision = loaded.engine.chooseMove(
                    state47,
                    opts.variant === "fastV14"
                        ? { model: loaded.handle, sims: resolveFastV14Sims(opts.sims) }
                        : { model: loaded.handle, temperature: 0, paretoK: opts.paretoK ?? 2 },
                );
                const candidate = decision.move as Move | undefined;
                if (candidate && validateMove(state, seat, candidate) === null) {
                    return candidate;
                }
                console.warn(
                    `[external-aoi-ai] ${opts.name} 返回的指令未通过宿主合法性校验，回退到 ${opts.fallback.name}`,
                );
            } catch (err) {
                console.warn(
                    `[external-aoi-ai] ${opts.name} 推理异常，回退到 ${opts.fallback.name}：`,
                    err instanceof Error ? err.message : String(err),
                );
            }

            return opts.fallback.pick(state, seat, moves, random);
        },
    };
}
