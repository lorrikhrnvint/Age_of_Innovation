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
    nnExp: t.boolean().default(false),   // AI 电脑是 NN-Exp（《过去与未来》扩展残差价值网络 ResTower + 原子 unlockPlans）；只在 ai 时为 true
    // 电脑的开关和强度（房主开局前定，开局时写进开局设置的 bots）。真人的这三项没用
    freeResources: t.boolean().default(false),   // 无视资源
    freeTracks: t.boolean().default(false),      // 无视航行轨 / 改造轨
    strength: t.string().default("mid"),         // 强度："low" | "mid" | "high"，开了无视资源才有用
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
    spectators: t.map(SpectatorMeta),   // 旁观的人，key = sessionId
});

export type RoomMeta = SchemaType<typeof RoomMeta>;
