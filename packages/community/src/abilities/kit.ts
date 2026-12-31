// 能力文件（M7-5）用的工具箱，和能力文件的格式。
//
// 能力文件：一项能力一个文件，放在这个目录里，文件名就是这项能力的名字（scienceSwap.js）。
//  - 是浏览器能直接运行的 JS，不引用（import）任何别的文件；类型可以写在注释里，不写也行
//    （仓库的类型检查只查第一行写了 // @ts-check 的，网站自己的几个文件都写了；投稿的多半没写，12-18）；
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
import type { Applied, GameState, Json, PlayerState, ResourceBundle, Seat } from "@aoi/engine/aoi";
import { clustersOf, detachFromCity, settleDecision, syncStackedCities, unmarkHexes } from "../bricks/citySplit.js";
import { describeEffect2, describeGain, effect2Of, giveEffect2, isEmptyEffect2 } from "../bricks/effects.js";
import type { ModulePart } from "../bricks/part.js";
import { DISCIPLINE_LABEL, canRise, crossedDown, lowerScience } from "../bricks/scienceDown.js";
import { common, head, markUsed, used } from "../bricks/special.js";
import {
    BUNDLE_KEYS, GAIN_MAX, effect2Params, emptyEffect2, toEngineBundle,
    type CategoryKey, type CodeItem, type ParamSpec, type Params, type RecordBundle,
} from "../catalog/index.js";

// 能力文件的注释里写类型时用得着的几样，从这一个文件就能拿到：import("./kit.js").Params
export type { Effect2 } from "../bricks/effects.js";
export type { ModulePart, PartAction, PartDecision } from "../bricks/part.js";
export type { ParamSpec, ParamValue, Params, RecordBundle } from "../catalog/index.js";

/**
 * 工具箱的版本。
 *  1（M7-5）：engine、science、effect、special、ext
 *  2（12-16）：加了 give（给一份资源）、pay（付一份资源）
 *  3：加了 city（城市拆簇与重整辅助函数）
 */
export const KIT_VERSION = 3;

/** kit.pay 付的一份资源：和引擎付费用的写法一样，书要写明颜色（{ books: { law: 1 } }），铲子不能付 */
export type PayBundle = Omit<ResourceBundle, "spades">;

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
    /** 兼容老存档/历史回放的旧复合积木：照常校验与运行，但不在工坊“添加清单”里展示 */
    legacy?: boolean;
    /** 照填的参数生成这项能力：能力说明、改数、每一步做完以后、专属行动、专属决定…… */
    brick(params: Params): ModulePart;
}

/** 工具箱 */
export interface Kit {
    /** 工具箱的版本：加了东西就加 1 */
    version: number;
    /**
     * 给 seat 一份资源（第 2 版）：kit.give(state, seat, { coins: 2, vp: 1 }, 编号)。返回 { state, events }，可以直接 return。
     * 书写数字，是任选颜色的（排一个让玩家选颜色的决定）。编号是决定编号的前缀，同一步里不能重复：`brick-${state.version}-自己的名字`。
     * 写错了（不认识的资源名、不是 0 以上的整数、没写编号）当场报一句看得懂的话
     */
    give(state: GameState, seat: Seat, gain: RecordBundle, id: string): Applied;
    /**
     * 让 seat 付一份资源（第 2 版）：kit.pay(state, seat, { coins: 3 })。付不起返回 null（什么都没动），所以也用它来问“付不付得起”；
     * 付得起返回 { state, events }：付完以后的局面，和日志里“付了什么”的那一条。接着做别的要从返回的 state 接着改，最后把它的 events 带上。
     * 书要写明颜色（{ books: { law: 1 } }）。开了“无视资源”的电脑不付金币、工具、能量、书，所以自由行动光有花费不够，还要有次数限制
     */
    pay(state: GameState, seat: Seat, cost: PayBundle): Applied | null;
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
    /** 城市拆簇与重整（第 3 版；bricks/citySplit.ts）：移塔、拆桥、搬建筑、收工坊时共用 */
    city: {
        /** 把城市剩下的格子按当前连通性（桥、虚拟桥、可选宫殿 14 隔河格）拆成连通簇 */
        clusters: typeof clustersOf;
        /** 清掉若干格子上的城市标记（建筑保留，跳过探险家外派工坊 outpost） */
        unmark: typeof unmarkHexes;
        /** 一格两座（排除外派工坊）时对齐两座建筑的城市编号 */
        syncStacked: typeof syncStackedCities;
        /** 从城市移除部分格子并判断是否需要排拆簇决策 */
        detach: typeof detachFromCity;
        /** 生成"挑一簇留在这座城里，其余脱开城市并重整"的专属决策处理器 */
        settleDecision: typeof settleDecision;
    };
    /** 在玩家身上记这项能力自己的数据。key 用自己这项能力的名字开头，免得和别的能力撞上 */
    ext: {
        get(player: PlayerState, key: string): Json | undefined;
        set(state: GameState, seat: Seat, key: string, value: Json): GameState;
    };
}

/** 能力文件 export default 的那个函数 */
export type AbilityModule = (kit: Kit) => AbilityFile;

// ---------- give、pay（第 2 版） ----------
// 写错的地方当场报出来，不悄悄当成没写：资源名拼错了（coin）要是只当没这一样，能力就“什么都没发生”，写的人很难查。
// 报的话以 "kit.give：" "kit.pay：" 开头，help.ts 照这几个字认。

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;
const shown = (v: unknown): string => (v === undefined ? "没写" : JSON.stringify(v) ?? String(v));

/** 一份资源的名字、个数写得对不对（书另外查）。返回去掉了 0 的那几样 */
function amounts(who: string, bundle: unknown): Record<string, number> {
    if (typeof bundle !== "object" || bundle === null || Array.isArray(bundle)) throw new Error(`${who}：一份资源要写成 { coins: 2, tools: 1 } 这样，现在是 ${shown(bundle)}`);
    const out: Record<string, number> = {};
    for (const [key, n] of Object.entries(bundle)) {
        if (!(BUNDLE_KEYS as readonly string[]).includes(key)) throw new Error(`${who}：一份资源里不认识“${key}”，能写的是 ${BUNDLE_KEYS.join("、")}`);
        if (key === "books") continue;
        if (!isCount(n)) throw new Error(`${who}：${key} 要是 0 以上的整数，现在是 ${shown(n)}`);
        if (n > 0) out[key] = n;
    }
    return out;
}

function playerAt(who: string, state: GameState, seat: Seat): PlayerState {
    const player = state?.players?.[seat];
    if (player === undefined) throw new Error(`${who}：前两样要写 state 和 seat（局面，和给谁、谁付），现在找不到座位 ${shown(seat)} 的玩家`);
    return player;
}

function give(state: GameState, seat: Seat, gain: RecordBundle, id: string): Applied {
    const who = "kit.give";
    playerAt(who, state, seat);
    const clean: RecordBundle = amounts(who, gain);
    const books = (gain as { books?: unknown }).books;
    if (books !== undefined) {
        if (!isCount(books)) throw new Error(`${who}：books 写数字（几本任选颜色的书，玩家自己挑颜色），现在是 ${shown(books)}`);
        if (books > 0) clean.books = books;
    }
    if (typeof id !== "string" || id === "") throw new Error(`${who}：第四样要写编号，比如 \`brick-\${state.version}-自己的名字\`（同一步里给两次的，编号要不一样）`);
    return giveEffect2(state, seat, { gain: clean, annexes: 0, levels: 0, oneLevels: 0, spades: 0, competency: "none" }, id);
}

function pay(state: GameState, seat: Seat, cost: PayBundle): Applied | null {
    const who = "kit.pay";
    const player = playerAt(who, state, seat);
    const bundle: ResourceBundle = amounts(who, cost);
    const books = (cost as { books?: unknown }).books;
    if (books !== undefined) {
        if (typeof books !== "object" || books === null || Array.isArray(books)) throw new Error(`${who}：付书要写明颜色，比如 { books: { law: 1 } }（${engine.DISCIPLINES.join("、")}），现在是 ${shown(books)}`);
        const colors: Partial<Record<engine.Discipline, number>> = {};
        for (const [color, n] of Object.entries(books)) {
            if (!(engine.DISCIPLINES as readonly string[]).includes(color)) throw new Error(`${who}：书的颜色不认识“${color}”，能写的是 ${engine.DISCIPLINES.join("、")}`);
            if (!isCount(n)) throw new Error(`${who}：books.${color} 要是 0 以上的整数，现在是 ${shown(n)}`);
            if (n > 0) colors[color as engine.Discipline] = n;
        }
        if (Object.keys(colors).length > 0) bundle.books = colors;
    }
    const paid = engine.payResources(player, bundle);
    if (paid === null) return null;
    return {
        state: { ...state, players: state.players.map((p) => (p.seat === seat ? paid : p)) },
        events: Object.keys(bundle).length === 0 ? [] : [{ type: "resources", seat, delta: engine.negateBundle(bundle), reason: "faction" }],
    };
}

export const KIT: Kit = Object.freeze({
    version: KIT_VERSION,
    give,
    pay,
    engine,
    science: Object.freeze({ lower: lowerScience, crossedDown, canRise, label: DISCIPLINE_LABEL }),
    effect: Object.freeze({
        params: effect2Params, isEmptyParams: emptyEffect2, of: effect2Of, isEmpty: isEmptyEffect2, give: giveEffect2,
        describe: describeEffect2, describeGain, toEngineBundle, gainMax: GAIN_MAX,
    }),
    special: Object.freeze({ used, mark: markUsed, common, head }),
    city: Object.freeze({ clusters: clustersOf, unmark: unmarkHexes, syncStacked: syncStackedCities, detach: detachFromCity, settleDecision }),
    ext: Object.freeze({
        get: (player: PlayerState, key: string): Json | undefined => player.ext?.[key],
        set: (state: GameState, seat: Seat, key: string, value: Json): GameState =>
            ({ ...state, players: state.players.map((p) => (p.seat === seat ? { ...p, ext: { ...p.ext, [key]: value } } : p)) }),
    }),
});
