// 客户端发来的指令先过这一关：只检查"形状"对不对——该有的字段都在、类型对、编号是认识的。
// 合不合规则（轮没轮到你、资源够不够）是引擎 validateMove 的事。
//
// 为什么还要这一关：validateMove 相信传进来的一定是 Move。可客户端发来的可能是任何东西
// （少了字段、数字写成字符串、编号拼错），引擎读到 undefined 会算出奇怪的结果，甚至抛错。
// 先用 zod 把形状不对的挡在外面，引擎就只会看到真正的 Move。
import z from "zod";
import {
    ALL_BONUS_TILE_IDS, ALL_BOOK_ACTION_IDS, ALL_CITY_TILE_IDS, ALL_FACTION_IDS, COMMUNITY_FACTION_ID, CONVERSIONS, DISCIPLINES,
    EVERY_COMPETENCY_IDS, FINAL_ROUND_SCORE_IDS,
    FUTURIST_INCOME_IDS, FUTURIST_PROFIT30, FUTURIST_PROFIT40, LIBELLAS_TILE_IDS,
    ALL_INNOVATION_IDS, POWER_ACTION_COST, ROUND_SCORE_IDS, SECOND_FINAL_SCORE_IDS, TERRAIN_WHEEL, UPGRADE_FROM,
    bonusTileModule, bookActionModule, competencyModule, innovationModule, powerActionModule,
    type BonusTileId, type BookActionId, type CompetencyId, type ConversionId, type FactionId, type InnovationId,
    type Json, type Move, type PowerActionId,
} from "@aoi/engine/aoi";

const CONVERSION_IDS = Object.keys(CONVERSIONS) as ConversionId[];
const UPGRADE_TO = Object.keys(UPGRADE_FROM) as (keyof typeof UPGRADE_FROM)[];

const KnownInnovationId = z.custom<InnovationId>(
    (v) => typeof v === "string" && ((ALL_INNOVATION_IDS as readonly string[]).includes(v) || innovationModule(v) !== undefined),
);
const KnownCompetencyId = z.custom<CompetencyId>(
    (v) => typeof v === "string" && ((EVERY_COMPETENCY_IDS as readonly string[]).includes(v) || competencyModule(v) !== undefined),
);
const KnownBonusTileId = z.custom<BonusTileId>(
    (v) => typeof v === "string" && ((ALL_BONUS_TILE_IDS as readonly string[]).includes(v) || bonusTileModule(v) !== undefined),
);
const KnownBookActionId = z.custom<BookActionId>(
    (v) => typeof v === "string" && ((ALL_BOOK_ACTION_IDS as readonly string[]).includes(v) || bookActionModule(v) !== undefined),
);
const KnownPowerActionId = z.custom<PowerActionId>(
    (v) => typeof v === "string" && (Object.hasOwn(POWER_ACTION_COST, v) || powerActionModule(v) !== undefined),
);

const Discipline = z.enum(DISCIPLINES);
/** 格子编号：一个大写字母 + 1~2 位数字，比如 "E7"、"C12" */
const HexId = z.string().regex(/^[A-Z][1-9][0-9]?$/);
/** 做几次（转换、牺牲能量） */
const Times = z.number().int().min(1).max(100);
/** 付书 / 选书：每种颜色几本 */
const Books = z.partialRecord(Discipline, z.number().int().min(0).max(100));

/** 登记的派系（M7-1）的编号：c-（内置的民间派系）或 u-（玩家自己做的）开头，写法和引擎登记时检查的一样 */
const CommunityFactionId = z.custom<Exclude<FactionId, (typeof ALL_FACTION_IDS)[number]>>(
    (v) => typeof v === "string" && COMMUNITY_FACTION_ID.test(v),
);
/** 登记的派系的专属行动、专属决策带的数据：普通的 JSON，写成文本不超过 2000 个字符。合不合规则由引擎拿模块列出来的选项去比 */
const JsonValue: z.ZodType<Json> = z.lazy(() => z.union([z.null(), z.boolean(), z.number(), z.string(), z.array(JsonValue), z.record(z.string(), JsonValue)]));
const SmallJson = JsonValue.refine((v) => JSON.stringify(v).length <= 2000);

const DraftItem = z.discriminatedUnion("category", [
    z.object({ category: z.literal("planning"), id: z.enum(TERRAIN_WHEEL) }),
    z.object({ category: z.literal("faction"), id: z.union([z.enum(ALL_FACTION_IDS), CommunityFactionId]) }),
    z.object({ category: z.literal("bonusTile"), id: KnownBonusTileId }),
    z.object({ category: z.literal("palaceTile"), id: z.number().int() }),
    // 船扩：船厂技能板块也占一类轮抽项
    z.object({ category: z.literal("shipSkill"), id: z.enum(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]) }),
]);

/**
 * 回应决定的选择。同一种决定可能有两种写法（比如 spades 可以是"用在哪一格"或者"放弃"），
 * 所以用 z.union 一个个试，而不是按 kind 直接分
 */
const DecisionChoice = z.union([
    z.object({
        kind: z.literal("customSetup"),
        roundScores: z.array(z.enum(ROUND_SCORE_IDS)).length(6),
        finalRoundScore: z.enum(FINAL_ROUND_SCORE_IDS),
        secondFinalScore: z.enum(SECOND_FINAL_SCORE_IDS).nullable().optional(),
        innovations: z.array(KnownInnovationId).min(6).max(12),
        competencies: z.array(KnownCompetencyId).length(12),
        extraCompetencies: z.array(KnownCompetencyId).max(4).optional(),
        bookActions: z.array(KnownBookActionId).length(3),
    }),
    z.object({
        kind: z.literal("customBonusTiles"),
        bonusTiles: z.array(KnownBonusTileId).length(3),
    }),
    z.object({ kind: z.literal("pickSet"), set: z.number().int() }),
    // structure（M7-4）：这次放哪种（奥马尔的中立塔写 "tower"；圣禽族挑工坊还是行会）。tower 是老写法
    z.object({
        kind: z.literal("initialWorkshop"), hex: HexId,
        structure: z.enum(["workshop", "guild", "school", "university", "palace", "shipyard", "tower", "monument"]).optional(), tower: z.boolean().optional(),
    }),
    z.object({ kind: z.literal("leech"), accept: z.boolean() }),
    z.object({ kind: z.literal("tradeBox"), accept: z.boolean() }),
    z.object({ kind: z.literal("shipPayBox"), accept: z.boolean() }),
    z.object({
        kind: z.literal("spades"), hex: HexId, build: z.boolean(), flight: z.boolean().optional(), tunnel: z.boolean().optional(),
        use: z.number().int().min(1).max(7).optional(), toHome: z.boolean().optional(), coinSpades: z.number().int().min(0).max(7).optional(),
        shipPay: z.boolean().optional(), double: z.boolean().optional(), shipPay2: z.boolean().optional(),
    }),
    z.object({ kind: z.literal("spades"), skip: z.literal(true) }),
    z.object({ kind: z.literal("bridge"), a: HexId, b: HexId }),
    z.object({ kind: z.literal("bridge"), skip: z.literal(true) }),
    z.object({ kind: z.literal("scienceLevels"), discipline: Discipline }),
    z.object({ kind: z.literal("scienceLevels"), skip: z.literal(true) }),
    z.object({ kind: z.literal("scienceKey"), useKey: z.boolean() }),
    z.object({ kind: z.literal("bookColor"), books: Books }),
    // 船扩：09 号牌付书时自己挑颜色（本数要对得上，引擎里再核手上有没有）
    z.object({ kind: z.literal("bookPay"), books: Books }),
    // 船扩：10 号牌挑哪一门学科降 4 级
    z.object({ kind: z.literal("scienceDrop"), discipline: Discipline }),
    // 船扩创新板块 28 科学交流：两门不到 12 级的学科对调（哪两门行不行由引擎核）
    z.object({ kind: z.literal("scienceSwap"), a: Discipline, b: Discipline }),

    // 船扩创新板块 30 迁都：自己的要塞和工坊对调两格（哪两格行不行由引擎核）
    z.object({ kind: z.literal("swapBuilding"), a: HexId, b: HexId }),
    z.object({ kind: z.literal("swapBuilding"), skip: z.literal(true) }),
    z.object({ kind: z.literal("scienceSwap"), skip: z.literal(true) }),
    z.object({ kind: z.literal("draftPick"), item: DraftItem }),
    // 船扩：选船厂技能板块（01 ~ 10，台账见引擎的 shipSkills.ts）
    z.object({ kind: z.literal("shipSkill"), tile: z.enum(["01", "02", "03", "04", "05", "06", "07", "08", "09", "10"]) }),
    z.object({ kind: z.literal("competency"), tile: KnownCompetencyId }),
    z.object({ kind: z.literal("palaceTile"), tile: z.number().int() }),
    z.object({ kind: z.literal("cityTile"), tile: z.enum(ALL_CITY_TILE_IDS) }),
    z.object({ kind: z.literal("neutralBuilding"), hex: HexId, flight: z.boolean().optional(), tunnel: z.boolean().optional() }),
    z.object({ kind: z.literal("neutralBuilding"), skip: z.literal(true) }),
    z.object({ kind: z.literal("placeBuilding"), hex: HexId }),
    z.object({ kind: z.literal("placeBuilding"), skip: z.literal(true) }),
    z.object({ kind: z.literal("swapTower"), tower: HexId, guild: HexId }),
    z.object({ kind: z.literal("swapTower"), skip: z.literal(true) }),
    z.object({ kind: z.literal("split"), first: z.number().int().min(0).max(99) }), // 几份拿第一样（奥马尔 pyc pass 时）
    z.object({
        kind: z.literal("futuristSetup"),
        income: z.array(z.enum(FUTURIST_INCOME_IDS)).length(3),
        profit30: z.enum(FUTURIST_PROFIT30),
        profit40: z.enum(FUTURIST_PROFIT40),
    }),
    z.object({ kind: z.literal("libellasTile"), tile: z.enum(LIBELLAS_TILE_IDS) }),
    z.object({ kind: z.literal("upgradeWorkshop"), hex: HexId }),
    z.object({ kind: z.literal("upgradeWorkshop"), skip: z.literal(true) }),
    z.object({ kind: z.literal("chrono"), hex: HexId }),
    z.object({ kind: z.literal("chrono"), skip: z.literal(true) }),
    // 拆城与重建扩展：时间旅行标记放到哪一格、领哪一张自己城市板块的分数和资源
    z.object({ kind: z.literal("travelMark"), hex: HexId }),
    z.object({ kind: z.literal("travelMark"), skip: z.literal(true) }),
    z.object({ kind: z.literal("cityTileCopy"), tile: z.enum(ALL_CITY_TILE_IDS) }),
    // 拆城与重建扩展第二批：回合奖励板块交换、两件事先做哪件、只确认的轨道前进、三门学科各进一步
    z.object({ kind: z.literal("bonusSwap"), tile: KnownBonusTileId }),
    z.object({ kind: z.literal("order"), first: z.number().int().min(0).max(1) }),
    z.object({ kind: z.literal("trackStep") }),
    z.object({ kind: z.literal("scienceThree"), disciplines: z.tuple([Discipline, Discipline, Discipline]) }),
    z.object({ kind: z.literal("faction"), value: SmallJson }),
    z.object({ kind: z.literal("dock"), hex: HexId }),
    z.object({ kind: z.literal("shipPlace"), hex: HexId }),
    // 船扩 82 版起：4 箱拿掉一处"船只移动"上的叉（哪一处行不行由引擎核）
    z.object({ kind: z.literal("clearShipMoveX"), source: z.string().max(40) }),
    z.object({ kind: z.literal("palace"), value: SmallJson }),
]);

/** 解锁能拿掉叉的行动格（过去与未来扩展） */
const ActionSpace = z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("power"), id: KnownPowerActionId }),
    z.object({ kind: z.literal("book"), id: KnownBookActionId }),
    z.object({ kind: z.literal("special"), source: z.string().max(40) }),
]);

/** 一条指令。按 t 分成 18 种，和接口里的 Move 一一对应 */
export const MoveSchema = z.discriminatedUnion("t", [
    z.object({ t: z.literal("unlock"), space: ActionSpace }),
    z.object({ t: z.literal("convert"), conversion: z.enum(CONVERSION_IDS), times: Times, color: Discipline.optional() }),
    z.object({ t: z.literal("sacrificePower"), times: Times }),
    // 第 3 项（4 箱）：81 版起不再给帆船，不写 pick（拿到以后排 clearShipMoveX 决策挑哪一处叉）；
    // 80 版及更早的老存档还是二选一：pick "ship" 拿 1 艘船、"clearX" 拿掉船只移动上的叉
    z.object({
        t: z.literal("shipExchange"), option: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]),
        pick: z.union([z.literal("ship"), z.literal("clearX")]).optional(),
    }),
    // 开始船只移动（八边形玩法：先占主行动、盖叉，再一艘一艘挪）
    z.object({ t: z.literal("shipMoveStart") }),
    // 船厂特殊行动"船只移动"：挪哪一艘（0 起，25 号贸易船队加到 5 艘即 0~4）、落到哪一格、要不要付能量多走
    z.object({ t: z.literal("shipMove"), ship: z.number().int().min(0).max(9), to: HexId, power: z.boolean().optional() }),
    z.object({ t: z.literal("shipMoveEnd") }),
    z.object({ t: z.literal("riverCity"), river: HexId }),
    z.object({
        t: z.literal("terraformAndBuild"), hex: HexId, spades: z.number().int().min(0).max(7), build: z.boolean(),
        flight: z.boolean().optional(), tunnel: z.boolean().optional(), shipPay: z.boolean().optional(),
        coinSpades: z.number().int().min(0).max(7).optional(), double: z.boolean().optional(), shipPay2: z.boolean().optional(),
        outpost: z.literal(true).optional(), stack: z.literal(true).optional(),
    }),
    z.object({ t: z.literal("upgrade"), hex: HexId, to: z.enum(UPGRADE_TO), second: z.enum(["guild", "school", "palace"]).optional() }),
    z.object({ t: z.literal("advanceTrack"), track: z.enum(["sailing", "terraforming"]) }),
    z.object({ t: z.literal("sendScholar"), discipline: Discipline, space: z.union([z.number().int().min(0).max(3), z.literal("return")]) }),
    z.object({ t: z.literal("developInnovation"), tile: KnownInnovationId, books: Books }),
    // pay："coins" 是改用金币付（通灵者 pyc）；不写就是付能量
    z.object({ t: z.literal("powerAction"), id: KnownPowerActionId, occupied: z.boolean().optional(), pay: z.literal("coins").optional() }),
    z.object({ t: z.literal("bookAction"), id: KnownBookActionId, books: Books, hex: HexId.optional(), occupied: z.boolean().optional() }), // occupied：机械人（DIY）
    z.object({
        t: z.literal("specialAction"), source: z.string().max(40), hex: HexId.optional(),
        pick: z.enum(["spades", "sailing"]).optional(), // 二选一的特殊行动（宫殿板块 2 的 DIY 版）
        round: z.number().int().min(1).max(5).optional(), // 圣者 pyc 第 6 轮：拿第几轮的学科奖励
    }),
    z.object({ t: z.literal("placeAnnex"), hex: HexId }),
    z.object({ t: z.literal("toolBridge"), a: HexId, b: HexId }),
    z.object({ t: z.literal("pass"), bonusTile: KnownBonusTileId.nullable() }),
    z.object({ t: z.literal("endTurn") }),
    z.object({ t: z.literal("factionAction"), action: z.string().max(40), args: SmallJson.optional() }),
    z.object({ t: z.literal("palaceAction"), action: z.string().max(40), args: SmallJson.optional() }),
    z.object({ t: z.literal("decide"), id: z.string().max(80), choice: DecisionChoice }),
]);

// 下面两个函数不会被调用，只给类型检查看：
//  - 第一个说"通过 zod 检查的东西一定是 Move"
//  - 第二个说"每一种 Move 都能写成 zod 检查通过的样子"
// 两个方向都成立，说明这里写的和接口里的 Move 是同一个形状。
// 以后接口里的 Move 改了而这里没跟着改，npm run typecheck 会在这里报错。
type CheckedMove = z.infer<typeof MoveSchema>;
export function checkedIsMove(m: CheckedMove): Move {
    return m;
}
export function moveIsChecked(m: Move): CheckedMove {
    return m;
}