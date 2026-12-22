// 电脑玩家包的入口。后端只从这里拿东西。
// M9-1：评测台。M9-2 起加 AI 电脑。M9-6：看完整个回合。M9-7：调权重
export * from "./random.js";
export * from "./player.js";
export * from "./players.js";
export * from "./arena/playGame.js";
export * from "./arena/pairing.js";
export * from "./arena/verdict.js";
export * from "./arena/match.js";
export * from "./evaluate/weights.js";
export * from "./evaluate/values.js";
export * from "./evaluate/longTerm.js";
export * from "./evaluate/potential.js";
export * from "./evaluate/roundAhead.js";
export * from "./evaluate/expansion.js";
export * from "./evaluate/evaluate.js";
export * from "./search/onePly.js";
export * from "./search/turn.js";
export * from "./search/convertPlan.js";
export * from "./search/turnAhead.js";
export * from "./tune/params.js";
export * from "./tune/evalSeed.js";
export * from "./weights/index.js";
export * from "./setup/bpData.js";
export * from "./setup/bpRates.js";
export * from "./setup/bpPick.js";
export * from "./features/index.js";
export * from "./model/index.js";
