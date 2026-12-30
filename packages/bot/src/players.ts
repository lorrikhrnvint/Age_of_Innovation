// 能拿来对打的电脑，按名字登记。以后每做出一个新版本就在这里加一行，旧的留着当对手
import { pickRandomMove, shipsOf } from "@aoi/engine/aoi";
import {
    DEFAULT_AOI_VALUE_BLEND, PURE_AOI_VALUE_BLEND, aoiValueBlendWeight, createAoiValuePlayer,
    createNnExpPlayer, evaluateAoiValueRelative, getDefaultAoiValueModels, type AoiValueBlendParams,
} from "./aoiValue/index.js";
import { createExternalAoiAiPlayer } from "./externalAoiAi/index.js";
import type { Weights } from "./evaluate/weights.js";
import {
    createNeuralSetupPicker, createPlacementPicker, getDefaultNeuralBundle, lastRoundCleanupHybrid, pickBestTurn,
    scoreTurnHybrid, type CompiledNeuralBundle, type ExternalValueHead,
} from "./model/index.js";
import { randomPlayer, type Player } from "./player.js";
import { onePlyPlayer } from "./search/onePly.js";
import { turnAheadPlayer } from "./search/turnAhead.js";
import { bpPicker, type SetupPicker } from "./setup/bpPick.js";
import type { BpTable } from "./setup/bpRates.js";
import { OFFICIAL_ENHANCED, OFFICIAL_ENHANCED_TUNED } from "./weights/index.js";

/** M9-2：看 1 步、手写权重。开局阶段随机挑 */
export const onePlyV1 = onePlyPlayer("onePly", "看 1 步的 AI 电脑，手写权重（M9-2），开局随机选", OFFICIAL_ENHANCED);

/** M9-4：看 1 步，开局按 BP 数据选。要先有 BP 数据（table），所以不是常量 */
export function onePlyBp(table: BpTable): Player {
    return onePlyPlayer("onePlyBp", "看 1 步的 AI 电脑，开局按 BP 数据选胜率高的（M9-4）", OFFICIAL_ENHANCED, bpPicker(table));
}

const defaultPlacementPicker: SetupPicker = createPlacementPicker(getDefaultNeuralBundle);

function withPlacementNet(setup?: SetupPicker): SetupPicker {
    return (state, seat, moves, random) =>
        defaultPlacementPicker(state, seat, moves, random) ?? setup?.(state, seat, moves, random) ?? null;
}

/** M9-6：每个候选走到回合结束再打分；资源差一点的主行动配最省的转换补上。开局随机挑，初始工坊由 PlacementNet 落位 */
export const turnAheadV1 = turnAheadPlayer(
    "turnAhead",
    "看完整个回合的 AI 电脑，缺什么补什么（M9-6），开局随机选、PlacementNet 摆工坊",
    OFFICIAL_ENHANCED,
    defaultPlacementPicker,
    true,
);

/** M9-6，开局按 BP 数据选、PlacementNet 摆工坊 */
export function turnAheadBp(table: BpTable): Player {
    return turnAheadPlayer(
        "turnAheadBp",
        "看完整个回合的 AI 电脑，缺什么补什么，开局按 BP 数据选、PlacementNet 摆工坊（M9-6）",
        OFFICIAL_ENHANCED,
        withPlacementNet(bpPicker(table)),
        true,
    );
}

/** M9-7：看完整个回合，权重是调出来的。开局随机挑、PlacementNet 摆工坊。线上叫 AI+ */
export const turnAheadPlusV1 = turnAheadPlayer(
    "turnAheadPlus",
    "看完整个回合的 AI 电脑，调出来的权重（M9-7），开局随机选、PlacementNet 摆工坊",
    OFFICIAL_ENHANCED_TUNED,
    defaultPlacementPicker,
    true,
);

/** M9-7，开局按 BP 数据选、PlacementNet 摆工坊 */
export function turnAheadPlusBp(table: BpTable): Player {
    return turnAheadPlayer(
        "turnAheadPlusBp",
        "看完整个回合的 AI 电脑，调出来的权重，开局按 BP 数据选、PlacementNet 摆工坊（M9-7）",
        OFFICIAL_ENHANCED_TUNED,
        withPlacementNet(bpPicker(table)),
        true,
    );
}

/** 线上房间里的随机电脑：开局初始建筑由 PlacementNet 自主落位，其余沿用引擎 pickRandomMove */
export const SERVER_RANDOM: Player = {
    name: "serverRandom",
    description: "线上随机电脑（开局初始工坊由 PlacementNet 自动落位，其余沿用引擎 pickRandomMove）",
    placesOwnSetup: true,
    pick(state, seat, moves, random) {
        return defaultPlacementPicker(state, seat, moves, random) ?? pickRandomMove(state, moves, random);
    },
};

/**
 * AI Pro 构造器：全流程接管开局轮抽/选组 (DraftNet)、初始建筑落位 (PlacementNet) 与第 1~6 轮残差混合搜索 (TurnResidualNet)。
 * 若尚未放入 bgaNeural.json 权重文件，则平滑回退到 AI+ 评估 + BP/几何启发式落位，绝不抛错阻塞运行。
 */
export function turnAheadProPlayer(
    name: string,
    description: string,
    getBundle: () => CompiledNeuralBundle | null = getDefaultNeuralBundle,
    bpTable: BpTable | null = null,
    weights: Weights = OFFICIAL_ENHANCED_TUNED,
    extValue: ExternalValueHead | null = null,
): Player {
    const setup = createNeuralSetupPicker(getBundle, bpTable);
    return {
        name,
        description,
        placesOwnSetup: true,
        pick(state, seat, moves, random) {
            if (moves.length <= 1) return moves[0];
            const chosen = setup(state, seat, moves, random);
            if (chosen !== null && chosen !== undefined) return chosen;
            if (state.phase === "setup") return pickRandomMove(state, moves, random);
            const bundle = getBundle();
            const turnNet = bundle?.turnNet ?? null;
            const policyNet = bundle?.policyNet ?? null;
            const tdValue = bundle?.tdValue ?? null;
            // 权重包标记 valueHead = "aoiValue" 时自动挂载 AoI-Value 392d 价值头
            const ext = extValue ?? (bundle?.meta.valueHead === "aoiValue" ? defaultAoiHead() : null);
            const scored = scoreTurnHybrid(state, seat, moves, turnNet, weights, setup, policyNet, tdValue, ext);
            if (scored.length === 0) return moves[Math.floor(random() * moves.length)];
            const picked = pickBestTurn(scored, random);
            if (picked.action.t === "pass") {
                return lastRoundCleanupHybrid(state, seat, moves, turnNet, weights, tdValue, ext) ?? picked.move;
            }
            return picked.move;
        },
    };
}

/**
 * AoI-Value 392d 价值头（供 AI Pro 融合方案阶段 0 使用）：
 *   λ 按 NN 同款分轮次参数在决策起点计算；仅 4 人 aoi-base 局生效，其它配置 λ = 0 自动退回 AI+ / 权重包自带价值头
 */
export function aoiValueHead(
    blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
    policyOnMainActions = true,
): ExternalValueHead {
    return {
        weight: (state) => aoiValueBlendWeight(state, blend),
        relative: (state, seat) => evaluateAoiValueRelative(state, seat, getDefaultAoiValueModels(), blend.oppWeight),
        policyOnMainActions,
    };
}

let cachedAoiHead: ExternalValueHead | null = null;
/** 权重包标记 valueHead = "aoiValue" 时使用的默认 AoI-Value 价值头（NN 同款融合参数） */
function defaultAoiHead(): ExternalValueHead {
    if (cachedAoiHead === null) cachedAoiHead = aoiValueHead();
    return cachedAoiHead;
}

/** AI Pro × AoI-Value：AoI-Value 392d 价值头 + 权重包内 PolicyNet / DraftNet / PlacementNet */
export function turnAheadProAoiPlayer(
    name: string,
    description: string,
    getBundle: () => CompiledNeuralBundle | null = getDefaultNeuralBundle,
    bpTable: BpTable | null = null,
    blend: AoiValueBlendParams = DEFAULT_AOI_VALUE_BLEND,
    policyOnMainActions = true,
): Player {
    return turnAheadProPlayer(name, description, getBundle, bpTable, OFFICIAL_ENHANCED_TUNED, aoiValueHead(blend, policyOnMainActions));
}

/** AI Pro（基于 BGA 日志训练的神经网络残差估值 + 自主开局轮抽与初始落位） */
export const turnAheadProV1: Player = turnAheadProPlayer(
    "turnAheadPro",
    "AI Pro：基于 BGA 高手日志训练的神经网络 AI（全流程接管轮抽、初始落位与回合残差搜索）",
);

/** 带 BP 兜底表的 AI Pro */
export function turnAheadProBp(table: BpTable): Player {
    return turnAheadProPlayer(
        "turnAheadProBp",
        "AI Pro：神经网络全流程接管（带 BP 胜率兜底表）",
        getDefaultNeuralBundle,
        table,
    );
}

/** NN（@一千 AoI-Value 价值网络 + AI+ 融合搜索 + DraftNet/PlacementNet 接管轮抽与初始工坊摆放） */
export const nnV1: Player = createAoiValuePlayer(
    "nn",
    "NN：AoI-Value 价值网络 + AI+ 融合搜索，DraftNet/PlacementNet 接管轮抽与初始落位（适用 4 人基础地图）",
);

/** 带 BP 兜底表的 NN */
export function nnBp(table: BpTable): Player {
    return createAoiValuePlayer(
        "nnBp",
        "NN：AoI-Value 价值网络 + AI+ 融合搜索（带 BP 胜率兜底表）",
        getDefaultNeuralBundle,
        table,
    );
}

/** NN-Base（baseLambda=1：完全原汁原味由 @一千 AoI-Value 价值网络直接给回合与子决策打分，不融合 AI+、不改任何编码特征） */
export const nnBaseV1: Player = createAoiValuePlayer(
    "nnBase",
    "NN-Base (λ=1)：完全原汁原味使用 AoI-Value 价值网络直接搜回合（无 AI+ 融合、无特征干预，适用 4 人基础地图）",
    getDefaultNeuralBundle,
    null,
    OFFICIAL_ENHANCED_TUNED,
    PURE_AOI_VALUE_BLEND,
);

/** 带 BP 兜底表的 NN-Base */
export function nnBaseBp(table: BpTable): Player {
    return createAoiValuePlayer(
        "nnBaseBp",
        "NN-Base (λ=1)：完全原汁原味 AoI-Value 直接搜回合（带 BP 胜率兜底表）",
        getDefaultNeuralBundle,
        table,
        OFFICIAL_ENHANCED_TUNED,
        PURE_AOI_VALUE_BLEND,
    );
}

/**
 * NN-Base + 船扩补丁（2026-12-26）：网络原样不动，只在它给出的基线上加一层显式的船扩 / 解锁估值 Δ，
 * 并挡掉"地图上一艘船都没有还去点船只移动"这种白扔主行动的走法。
 * 1 艘帆船按玩家口径算 4.5 分（见 aoiValue/shipsValue.ts 的 SHIP_PATCH_VALUE）。
 * 没开船扩 / 没开过去与未来的局，Δ 恒为 0，行为和 nnBase 完全一样。
 */
export const nnBaseShipsV1: Player = createAoiValuePlayer(
    "nnBaseShips",
    "NN-Base + 船扩补丁 (λ=1)：同一套 AoI-Value 网络，额外给船 / 贸易标记 / 箱 / 船厂 / 解锁估值（1 船 = 4.5 分）",
    getDefaultNeuralBundle,
    null,
    OFFICIAL_ENHANCED_TUNED,
    { ...PURE_AOI_VALUE_BLEND, shipPatch: true },
);

/** 带 BP 兜底表的 NN-Base + 船扩补丁 */
export function nnBaseShipsBp(table: BpTable): Player {
    return createAoiValuePlayer(
        "nnBaseShipsBp",
        "NN-Base + 船扩补丁 (λ=1)（带 BP 胜率兜底表）",
        getDefaultNeuralBundle,
        table,
        OFFICIAL_ENHANCED_TUNED,
        { ...PURE_AOI_VALUE_BLEND, shipPatch: true },
    );
}

/** NN-Exp（《过去与未来》扩展残差价值网络 ResTower + 原子 unlockPlans + DraftNetExp/PlacementNetExp，纯基础零遗忘） */
export const nnExpV1: Player = createNnExpPlayer(
    "nnExp",
    "NN-Exp：基于 NN-Base 扩展训练的《过去与未来》残差价值网络 + 原子解锁规划 + 扩展轮抽/落位（纯基础零遗忘）",
);

/** 带 BP 兜底表的 NN-Exp */
export function nnExpBp(table: BpTable): Player {
    return createNnExpPlayer(
        "nnExpBp",
        "NN-Exp：《过去与未来》扩展残差价值网络（带 BP 胜率兜底表）",
        table,
    );
}

/** 线上房间里的 AI 电脑用哪一个（不管开局，speed.ts 量速度用它）。换成更强的版本改这里和 serverAi */
export const SERVER_AI: Player = turnAheadV1;
/** 线上房间里的 AI+ 用哪一个（M9-7）。speed.ts --ai turnAheadPlus 量它 */
export const SERVER_AI_PLUS: Player = turnAheadPlusV1;
/** 线上房间里的 AI Pro 用哪一个。speed.ts --ai turnAheadPro 量它 */
export const SERVER_AI_PRO: Player = turnAheadProV1;
/** 线上房间里的 NN 用哪一个。speed.ts --ai nn 量它 */
export const SERVER_AI_NN: Player = nnV1;
/** 线上房间与本地试玩的 NN-Base（baseLambda=1）：开了船扩的局自动切到船扩补丁版，未开船扩的局 100% 保持原版 nnBase */
function withAutoShipsPatch(basePlayer: Player, shipsPlayer: Player): Player {
    return {
        name: basePlayer.name,
        description: basePlayer.description,
        placesOwnSetup: basePlayer.placesOwnSetup,
        pick(state, seat, moves, random) {
            return (shipsOf(state) ? shipsPlayer : basePlayer).pick(state, seat, moves, random);
        },
    };
}

/** 线上房间里的 NN-Base（baseLambda=1）用哪一个。speed.ts --ai nnBase 量它 */
export const SERVER_AI_NN_BASE: Player = withAutoShipsPatch(nnBaseV1, nnBaseShipsV1);
/** 线上房间里的 NN-Exp（《过去与未来》扩展残差网络；船扩局自动安全切到船扩补丁版） */
export const SERVER_AI_NN_EXP: Player = withAutoShipsPatch(nnExpV1, nnBaseShipsV1);

/** 外置双权重之一：fast-v14（AI-35 Iter 0150，策略+价值宏动作网络 + MaxN-PUCT 树搜索） */
export const fastV14V1: Player = createExternalAoiAiPlayer({
    variant: "fastV14",
    name: "fastV14",
    description: "fast-v14：外置纯神经宏动作策略+价值网络与 MaxN-PUCT 搜索（基础强于 AI+，扩展「过去与未来」强于 AI+ 与 NN-Base；不支持的变体自动回退 NN-Base）",
    fallback: SERVER_AI_NN_BASE,
});

/** 带 BP 兜底表的 fast-v14 */
export function fastV14Bp(table: BpTable): Player {
    return createExternalAoiAiPlayer({
        variant: "fastV14",
        name: "fastV14Bp",
        description: "fast-v14：外置纯神经宏动作策略+价值网络与 MaxN-PUCT 搜索（不支持的变体自动回退 NN-Base）",
        fallback: withAutoShipsPatch(nnBaseBp(table), nnBaseShipsBp(table)),
    });
}

/** 外置双权重之二：vnext-v3（AI-37 Iter 0005，实验性语义张量 Afterstate TD(λ) 价值集成架构） */
export const vnextV3V1: Player = createExternalAoiAiPlayer({
    variant: "vnextV3",
    name: "vnextV3",
    description: "vnext-v3（实验性架构）：外置变长语义集合编码 Afterstate TD(λ) 价值网络（不支持的变体自动回退 NN-Base）",
    fallback: SERVER_AI_NN_BASE,
});

/** 带 BP 兜底表的 vnext-v3 */
export function vnextV3Bp(table: BpTable): Player {
    return createExternalAoiAiPlayer({
        variant: "vnextV3",
        name: "vnextV3Bp",
        description: "vnext-v3（实验性架构）：外置变长语义集合编码 Afterstate TD(λ) 价值网络（不支持的变体自动回退 NN-Base）",
        fallback: withAutoShipsPatch(nnBaseBp(table), nnBaseShipsBp(table)),
    });
}

/** 线上房间里的 fast-v14 用哪一个 */
export const SERVER_AI_FAST_V14: Player = fastV14V1;
/** 线上房间里的 vnext-v3（实验）用哪一个 */
export const SERVER_AI_VNEXT_V3: Player = vnextV3V1;

/** 线上房间里的 AI 电脑：有 BP 数据就开局按 BP 选，没有就随机选（M9-4）。M9-6 起换成看完整个回合的 */
export function serverAi(table: BpTable | null): Player {
    return table === null ? SERVER_AI : turnAheadBp(table);
}

/** 线上房间里的 AI+（M9-7）：和 AI 电脑一样，只是权重换成调出来的 */
export function serverAiPlus(table: BpTable | null): Player {
    return table === null ? SERVER_AI_PLUS : turnAheadPlusBp(table);
}

/** 线上房间里的 AI Pro：若 bgaNeural.json 尚未就绪则自动平滑回退到 AI+ / BP */
export function serverAiPro(table: BpTable | null): Player {
    return table === null ? SERVER_AI_PRO : turnAheadProBp(table);
}

/** 线上房间里的 NN（AoI-Value 价值网络融合 + DraftNet/PlacementNet 开局与落位） */
export function serverAiNn(table: BpTable | null): Player {
    return table === null ? SERVER_AI_NN : nnBp(table);
}

/** 线上房间里的 NN-Base（baseLambda=1，原汁原味 AoI-Value 直接搜回合 + DraftNet/PlacementNet 开局与落位；船扩局自动启用船扩补丁） */
export function serverAiNnBase(table: BpTable | null): Player {
    return table === null ? SERVER_AI_NN_BASE : withAutoShipsPatch(nnBaseBp(table), nnBaseShipsBp(table));
}

/** 线上房间里的 NN-Exp（《过去与未来》扩展残差价值网络 + 原子 unlockPlans + DraftNetExp/PlacementNetExp；船扩局自动切船扩补丁） */
export function serverAiNnExp(table: BpTable | null): Player {
    return table === null ? SERVER_AI_NN_EXP : withAutoShipsPatch(nnExpBp(table), nnBaseShipsBp(table));
}

/** 线上房间里的 fast-v14（外置纯神经宏动作网络 + MaxN-PUCT；未支持变体平滑回退 NN-Base） */
export function serverAiFastV14(table: BpTable | null): Player {
    return table === null ? SERVER_AI_FAST_V14 : fastV14Bp(table);
}

/** 线上房间里的 vnext-v3（外置实验性语义张量 Afterstate 价值网络；未支持变体平滑回退 NN-Base） */
export function serverAiVnextV3(table: BpTable | null): Player {
    return table === null ? SERVER_AI_VNEXT_V3 : vnextV3Bp(table);
}

const registry = new Map<string, Player>([
    [randomPlayer.name, randomPlayer],
    [onePlyV1.name, onePlyV1],
    [turnAheadV1.name, turnAheadV1],
    [turnAheadPlusV1.name, turnAheadPlusV1],
    [turnAheadProV1.name, turnAheadProV1],
    [nnV1.name, nnV1],
    [nnBaseV1.name, nnBaseV1],
    [nnBaseShipsV1.name, nnBaseShipsV1],
    [nnExpV1.name, nnExpV1],
    [fastV14V1.name, fastV14V1],
    [vnextV3V1.name, vnextV3V1],
]);

/** 现在能拿来对打的电脑 */
export const PLAYERS: ReadonlyMap<string, Player> = registry;

/** 登记一个电脑（评测脚本读到 BP 数据以后登记 onePlyBp）。同名的换掉 */
export function registerPlayer(player: Player): void {
    registry.set(player.name, player);
}

/** 按名字取；没有这个名字就抛错，错误信息里列出有哪些 */
export function playerByName(name: string): Player {
    const player = registry.get(name);
    if (player === undefined) throw new Error(`没有叫 ${name} 的电脑。有这些：${[...registry.keys()].join("、")}`);
    return player;
}
