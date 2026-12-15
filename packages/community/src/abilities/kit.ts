// 能力文件（M7-5）用的工具箱，和能力文件的格式。
//
// 能力文件：一项能力一个文件，放在这个目录里，文件名就是这项能力的名字（scienceSwap.js）。
//  - 是浏览器能直接运行的 JS（类型写在注释里），不引用（import）任何别的文件；
//  - export default 一个函数，参数是工具箱 kit，返回这项能力（AbilityFile）：清单里的那一行 + 照参数生成能力的代码；
//  - 要用的东西都从 kit 里拿。
// 这样仓库里的文件和网页上传的文件是同一种东西：上传的文件通过了检查，原样放进这个目录就行（scripts/gen-index.mjs 自动登记）。
//
// 三条规矩（load.ts 会查文件里的字样）：
//  1. 结果只由传进来的局面决定：不读时间、不用随机数。这样存档才能重放
//  2. 自己的数据只记在玩家身上的 ext 里（kit.ext）
//  3. 不引用别的文件，不碰网页和网络
//
// 工具箱只加不改：别人照着它写了文件，改了名字、换了参数他们的文件就坏了。要改只能加新的，旧的留着。加了东西 KIT_VERSION 加 1。
import * as engine from "@aoi/engine/aoi";
import type { GameState, Json, PlayerState, Seat } from "@aoi/engine/aoi";
import { describeEffect2, describeGain, effect2Of, giveEffect2, isEmptyEffect2 } from "../bricks/effects.js";
import type { ModulePart } from "../bricks/part.js";
import { DISCIPLINE_LABEL, canRise, crossedDown, lowerScience } from "../bricks/scienceDown.js";
import { common, head, markUsed, used } from "../bricks/special.js";
import { GAIN_MAX, effect2Params, emptyEffect2, toEngineBundle, type CategoryKey, type CodeItem, type ParamSpec, type Params } from "../catalog/index.js";

// 能力文件的注释里写类型时用得着的几样，从这一个文件就能拿到：import("./kit.js").Params
export type { Effect2 } from "../bricks/effects.js";
export type { ModulePart, PartAction, PartDecision } from "../bricks/part.js";
export type { ParamSpec, ParamValue, Params, RecordBundle } from "../catalog/index.js";

export const KIT_VERSION = 1;

/** 一个能力文件交出来的东西：清单里的一项（和 catalog/index.ts 里 "code" 项写的一样），加上归哪一类、它的代码 */
export interface AbilityFile {
    /** 名字：派系记录里写的就是它。和文件名一样（去掉 .js）；小写字母开头，只用字母和数字；整个清单里不能重复；定了就不能改 */
    key: string;
    /** 表单里这一项的那句话 */
    label: string;
    /** 出自哪个派系（"御灵者（DIY）"） */
    from: string;
    /** 表单里放在哪一类（catalog/index.ts 的 ABILITY_CATEGORIES） */
    category: CategoryKey;
    /** 参数：表单照它画，服务器照它校验 */
    params: ParamSpec[];
    /** 这一项单独的要求（参数各自的范围另外查）。不满足返回一句话 */
    check?: CodeItem["check"];
    /** 占不占"派系特殊行动"那一个位置（一个派系只能有一项占） */
    usesSpecial?: CodeItem["usesSpecial"];
    /** 一个派系最多能选几次 */
    repeat?: CodeItem["repeat"];
    /** 表单里成组出现的参数 */
    groups?: CodeItem["groups"];
    /** 规整记录时把用不着的参数摆成固定的值 */
    tidy?: CodeItem["tidy"];
    /** 照填的参数生成这项能力：能力说明、改数、每一步做完以后、专属行动、专属决定…… */
    brick(params: Params): ModulePart;
}

/** 工具箱 */
export interface Kit {
    /** 工具箱的版本：加了东西就加 1 */
    version: number;
    /** 引擎公开的全部函数和常数（@aoi/engine/aoi）：学科前进、给资源、学科板上的数…… */
    engine: typeof engine;
    /** 学科（bricks/scienceDown.ts） */
    science: {
        /** 在一门学科上降几级（最低到 0）。降级只走它：从 12 级降下来要把 12 级的位置空出来 */
        lower: typeof lowerScience;
        /** 从 from 级降到 to 级，往下越过了哪几个能量格 */
        crossedDown: typeof crossedDown;
        /** 这门学科现在还升得动吗 */
        canRise: typeof canRise;
        /** 四门学科的名字 */
        label: typeof DISCIPLINE_LABEL;
    };
    /**
     * 一份"效果"（M7-4 的效果 v2；bricks/effects.ts）：一份资源、几个附楼、任选学科前进几次、一门学科前进几级、几把免费铲子、拿一块能力板块。
     * 用法：参数表里放 ...kit.effect.params("get", "得到：")，生成能力时 kit.effect.of(params, "get") 取出来，到时候 kit.effect.give 给出去
     */
    effect: {
        /** 参数表里的一份效果（6 个参数）。prefix 是参数名字的前缀（"get" → getGain、getLevels……），label 是表单上每个参数前面的字 */
        params: typeof effect2Params;
        /** 填的参数里这一份效果是不是什么都没填（check 里用） */
        isEmptyParams: typeof emptyEffect2;
        /** 从填的参数里取出这一份效果 */
        of: typeof effect2Of;
        /** 取出来的效果是不是什么都没有 */
        isEmpty: typeof isEmptyEffect2;
        /** 把效果给出去：资源马上加；学科、铲子、能力板块排成决定。id 是决定编号的前缀，同一步里不能重复 */
        give: typeof giveEffect2;
        /** 效果写成一句话："2 工具、一门学科前进 3 级" */
        describe: typeof describeEffect2;
        /** 一份资源写成"3 金币、1 工具" */
        describeGain: typeof describeGain;
        /** 记录里的一份资源（书是"任选颜色"的）→ 引擎的写法 */
        toEngineBundle: typeof toEngineBundle;
        /** "得到一份资源"每样最多几个（清单里别的项用的上限） */
        gainMax: typeof GAIN_MAX;
    };
    /** 派系特殊行动（派系板上的八边形，每轮一次；bricks/special.ts）。占八边形的能力：usesSpecial 返回 true，生成的那一部分带上 common */
    special: {
        /** 这一轮做过了没有 */
        used: typeof used;
        /** 记上（true）或清掉（false）"这一轮做过了" */
        mark: typeof markUsed;
        /** 每轮开始清掉"做过了"、玩家卡片上的一行 */
        common: typeof common;
        /** 能力说明的开头："派系特殊行动（每轮一次）"，不算主行动的会写明 */
        head: typeof head;
    };
    /** 在玩家身上记这项能力自己的数据。key 用自己这项能力的名字开头，免得和别的能力撞上 */
    ext: {
        get(player: PlayerState, key: string): Json | undefined;
        set(state: GameState, seat: Seat, key: string, value: Json): GameState;
    };
}

/** 能力文件 export default 的那个函数 */
export type AbilityModule = (kit: Kit) => AbilityFile;

export const KIT: Kit = Object.freeze({
    version: KIT_VERSION,
    engine,
    science: Object.freeze({ lower: lowerScience, crossedDown, canRise, label: DISCIPLINE_LABEL }),
    effect: Object.freeze({
        params: effect2Params, isEmptyParams: emptyEffect2, of: effect2Of, isEmpty: isEmptyEffect2, give: giveEffect2,
        describe: describeEffect2, describeGain, toEngineBundle, gainMax: GAIN_MAX,
    }),
    special: Object.freeze({ used, mark: markUsed, common, head }),
    ext: Object.freeze({
        get: (player: PlayerState, key: string): Json | undefined => player.ext?.[key],
        set: (state: GameState, seat: Seat, key: string, value: Json): GameState =>
            ({ ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ext: { ...p.ext, [key]: value } } : p)) }),
    }),
});
