import { schema, SchemaType, t } from "@colyseus/schema";

export const PlayerMeta = schema({
    nickname: t.string().default(""),
    seat: t.uint8().default(0),
    connected: t.boolean().default(true),
    bot: t.boolean().default(false),     // 电脑玩家（房主加的）
    ai: t.boolean().default(false),      // 电脑是 AI 电脑（M9-3）；false 是随机电脑。AI 电脑不能开下面两个开关
    plus: t.boolean().default(false),    // AI 电脑是 AI+（M9-7，调出来的权重）；只在 ai 时为 true
    nn: t.boolean().default(false),      // AI 电脑是 NN（AoI-Value 价值网络 + AI+ 融合，自主摆初始工坊，仅限 4 人基础地图）；只在 ai 时为 true
    nnBase: t.boolean().default(false),  // AI 电脑是 NN-Base（baseLambda=1 纯原味 AoI-Value 直接搜回合，自主摆初始工坊，仅限 4 人基础地图）；只在 ai 时为 true
    nnExp: t.boolean().default(false),   // AI 电脑是 NN-Exp（全图 HexGNN-V2 + Gumbel-64 搜索）；只在 ai 时为 true
    fastV14: t.boolean().default(false), // AI 电脑是 fast-v14（外置纯神经宏动作策略+价值网络与 MaxN-PUCT 搜索）；只在 ai 时为 true
    vnextV3: t.boolean().default(false), // AI 电脑是 vnext-v3（外置实验性语义张量 Afterstate 价值架构）；只在 ai 时为 true
    // 电脑的开关和强度（房主开局前定，开局时写进开局设置的 bots）。真人的这三项没用
    freeResources: t.boolean().default(false),   // 无视资源
    freeTracks: t.boolean().default(false),      // 无视航行轨 / 改造轨
    strength: t.string().default("mid"),         // 强度："low" | "mid" | "high"，开了无视资源才有用
    // 真人超时后被房主指派 AI 接替的状态（空字符串 = 未被接替）
    aiTakeover: t.string().default(""),          // "" | "random" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14" | "vnextV3"
    aiTakeoverMode: t.string().default(""),      // "" | "turn"（仅本次行动） | "continuous"（持续接替）
    // 真人自己开启的“自动替我走”托管状态（持久化到本局，掉线/刷新后依然自动代打，直到本人关闭或切换）
    autoPlay: t.string().default(""),            // "" | "random" | "ai" | "plus" | "nn" | "nnBase" | "nnExp" | "fastV14" | "vnextV3"
});

export type PlayerMeta = SchemaType<typeof PlayerMeta>;

/** 旁观的人（M8-4）：不占座位，只能看 */
export const SpectatorMeta = schema({
    nickname: t.string().default(""),
});

export type SpectatorMeta = SchemaType<typeof SpectatorMeta>;

export const RoomMeta = schema({
    players: t.map(PlayerMeta),  // key = sessionId
    phase: t.string().default("waiting"),    // "waiting" | "playing" | "ended"
    hostSessionId: t.string().default(""),
    activeSeat: t.int8().default(-1),    // -1 = 没人在行动
    version: t.uint32().default(0),
    botSpeed: t.string().default("normal"),  // 电脑走得多快："slow" | "normal" | "fast"（房主开局时选）
    allowSpectate: t.boolean().default(true),   // 允许旁观（M8-4）：房主在开局设置里选，开局以后也能改。关了只有管理员能看
    openRoom: t.boolean().default(false),       // 是否已开放到首页「等待中的对局」：默认关闭，房主点击「开放房间等待玩家加入」后开启
    maxPlayers: t.uint8().default(5),           // 开局设置里的目标人数（2~5），开局前由房主同步
    setupSummary: t.string().default(""),       // 等待中房间的开局设置摘要 JSON（供非房主玩家预览）
    createdAt: t.string().default(""),          // 等待房间创建时间（ISO UTC）
    expiresAt: t.string().default(""),          // 等待房间 1 周超时弃局截止时间（ISO UTC）
    timeoutReminder: t.boolean().default(true), // 开局设置：是否开启超时提醒（默认开启）
    timeoutMinutes: t.uint16().default(3),      // 开局设置：超时提醒时间（分钟，默认 3 分钟）
    turnStartedAt: t.float64().default(0),      // 当前等待人类玩家行动/决策开始的时间戳（ms，服务器时钟）；0 表示不计时
    turnTimedOut: t.boolean().default(false),   // 当前行动玩家是否已超过提醒时间
    timedOutSeat: t.int8().default(-1),         // 当前已超时的座位号；-1 表示无人超时
    hotSourceCode: t.string().default(""),      // 从哪一局热局重放创建的房间（空字符串表示普通房间）
    spectators: t.map(SpectatorMeta),   // 旁观的人，key = sessionId
});

export type RoomMeta = SchemaType<typeof RoomMeta>;
