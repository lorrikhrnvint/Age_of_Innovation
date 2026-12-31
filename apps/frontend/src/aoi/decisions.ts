// 同一个人的几个待决定并列（引擎的 decisionRun / decisionGroup）：界面上并排几个按钮，点哪个先做哪个。
// 这里管三件事：按钮上写什么（来源：做什么）、哪几个决定合成一个按钮、记住操作的人选了哪个。
import { allCompetencyIds, decisionBusy, decisionGroup, focusDecision, type Decision, type GameState } from "@aoi/engine/aoi";
import { DISCIPLINE_NAME, REWARD_PACKAGE_LABEL, STRUCTURE_NAME } from "./labels.ts";

/**
 * 这个决定是哪里来的：城市板块、能力板块、创新板块、宫殿板块、派系能力、学科奖励、收入。
 * 从决定的编号前缀认（引擎的编号按来源起名：city-、palace-、innovation-、faction-、science-、income-、能力板块的编号……）；
 * 认不出来的（行动给的铲子、吸能等）返回 null，按钮上只写做什么
 */
export function decisionSource(d: Decision): string | null {
    const id = d.id;
    // "选城市板块""选宫殿板块"本身就说清楚了，不用再写来源
    if (id.startsWith("city-")) return d.kind === "cityTile" ? null : "城市板块";
    if (id.startsWith("palaceTile-")) return null;
    // 宫殿板块 11 直接给城市板块，算组成了一座城市：跟着给的派系组城奖励，编号是 palace-第几步-city-……
    if (/^palace-\d+-city-/.test(id)) return "派系能力";
    if (id.startsWith("palace-")) return "宫殿板块";
    if (id.startsWith("innovation-")) return "创新板块";
    if (id.startsWith("faction-") || id.startsWith("futurist-") || id.startsWith("swapTower-")) return "派系能力";
    if (id.startsWith("science-")) return "学科奖励";
    if (id.startsWith("income-")) return "收入";
    if (allCompetencyIds().some((c) => id.startsWith(`${c}-`))) return "能力板块";
    return null;
}

/** 做什么，几个字 */
function what(d: Decision): string {
    switch (d.kind) {
        case "spades":
            // 第一格已经改成家园地形了：多的铲子用在别的格子；都用完了，只剩要不要在第一格建工坊
            if (d.firstHex !== undefined) return d.spades === 0 ? "第一格建不建工坊" : `多的 ${d.spades} 把铲子`;
            if (d.spades === 0) return d.topUp === true ? "免费建工坊（可用工具补铲）" : "免费建工坊";
            // 二选一（蜥蜴 DIY@洛瑞 组成城市）：也可以不用铲子，把工坊放到任意一个空的家园地形格上
            if (d.anyHome === true && d.canBuild) return `${d.spades} 把免费铲子 + 免费工坊，或任意家园地形放工坊`;
            return `${d.spades} 把免费铲子${d.freeWorkshop === true ? " + 免费工坊" : ""}`;
        case "bridge": return d.neutral === true ? "建白桥" : d.overLand === true ? "建桥（可以架在陆地上）" : "建桥";
        case "scienceLevels": return `学科前进 ${d.levels} 级`;
        case "scienceKey": return `${DISCIPLINE_NAME[d.discipline]}是否用钥匙`;
        case "competency":
            // 带 plain 的那一块不给那一格的学科和书，和普通"选能力板块"效果不同，不合成一个"还剩 2 次"按钮，并列展示让玩家自己选先拿哪块
            return d.plain === true ? "选能力板块（这一块不拿那一格的学科和书）"
                : d.extra === undefined ? "选能力板块"
                : `选能力板块（那一格多 +${d.extra.levels} 级、+${d.extra.books} 书）`;
        case "palaceTile": return "选宫殿板块";
        case "cityTile": return "选城市板块";
        case "bookColor": return `${d.count} 本书选颜色`;
        case "bookPay": return `付 ${d.count} 本书（自己挑颜色）`; // 船扩：09 号牌
        case "scienceDrop": return `学科降 ${d.levels} 级`; // 船扩：10 号牌
        case "scienceSwap": return "两门学科对调"; // 船扩创新板块 28
        case "swapBuilding": return "要塞和工坊换位置"; // 船扩创新板块 30
        case "neutralBuilding": return `放中立${STRUCTURE_NAME[d.structure]}`;
        case "placeBuilding": return `放${d.neutral === true ? "中立" : ""}${STRUCTURE_NAME[d.structure]}`;
        case "swapTower": return "塔和行会对调";
        case "split": return d.id.endsWith("-pass-neutral") ? `${d.count} 座中立建筑各挑一样` : `${d.count} 份奖励各挑一样`;
        case "upgradeWorkshop": return "免费升行会";
        case "libellasTile": return "选专属能力板块";
        case "chrono": return "放时间旅行板块";
        case "travelMark": return "放时间旅行标记"; // 拆城与重建 35
        case "cityTileCopy": return d.minus !== undefined ? `挑一张城市板块领「分数减 ${d.minus}」和资源` : "挑一张城市板块再领一次"; // 拆城与重建 34 / 书行动 19
        case "bonusSwap": return "换一块回合奖励板块"; // 拆城扩 27
        case "order": return "先做哪一件"; // 拆城扩 书行动 16、21
        case "trackStep": return "航行轨前进 1 级（照常拿奖励）"; // 拆城扩 书行动 21
        case "scienceThree": return "3 门各不相同的学科各前进 1 级"; // 拆城扩 书行动 20
        case "leech": return `吸 ${d.power} 能量`;
        case "tradeBox": return "被贸易：-1 分换 1 箱";
        case "shipPayBox": return "用船抵费：-1 分换 1 箱";
        case "customSetup": return "自主开局设置";
        case "customBonusTiles": return "自主设置剩余回合奖励板";
        case "pickSet": return "选开局组合";
        case "draftPick": return "轮抽";
        case "shipSkill": return "选船厂技能板块"; // 船扩：开局按行动顺序各挑一块
        case "initialWorkshop": return "放初始工坊";
        case "futuristSetup": return "未来人开局";
        case "faction": return "派系能力"; // 登记的派系（M7-1）的专属决策
        case "dock": return "放码头标记"; // 船扩：开局把码头放到一座临河建筑下面
        case "shipPlace": return "帆船下水"; // 船扩：新船放到码头旁边的哪一格河
        case "clearShipMoveX": return "拿掉哪一处船只移动上的叉"; // 船扩 82 版起：4 箱改成只拿叉
        case "palace": return "宫殿能力"; // 登记的 DIY 宫殿的专属决策
    }
}

/**
 * 粗的分类：来源 + 种类（+ 宫殿板块 15 的哪一份 + 选能力板块带不带 plain/extra）。
 * 做完一个决定以后，同一类里还有剩下的（没用完的铲子、下一次学科前进、第 2 座桥），界面接着停在这一类上
 */
export function decisionKey(d: Decision): string {
    const variant = d.kind === "competency"
        ? d.plain === true ? "plain" : d.extra !== undefined ? `extra:${d.extra.levels}:${d.extra.books}` : ""
        : d.kind === "scienceKey" ? d.discipline : "";
    return `${decisionSource(d) ?? ""}|${d.kind}|${d.pack?.part ?? ""}|${variant}`;
}

/** 操作的人点了哪个决定：编号，和它的粗分类（编号没了以后按分类找接着做的那个） */
export interface DecisionFocus {
    id: string;
    key: string;
}

/**
 * 把操作的人选中的决定挪到队列最前面以后的局面（只是换了排队的顺序）。
 * 桌面上各块都只看队列第一个，照这个局面画，地图高亮、学科板、板块区、行动面板就都跟着选中的决定走。
 * 没选、选的那个已经做完了而且同一类里没有剩下的：默认做第一个能做的
 * （队列第一个可能正好是灰的：有一件事做到一半，它要等；刷新页面、别人看的时候也是这样）
 */
export function focusedState(state: GameState, focus: DecisionFocus | null): GameState {
    const open = decisionGroup(state);
    const chosen = focus === null ? undefined : open.find((d) => d.id === focus.id) ?? open.find((d) => decisionKey(d) === focus.key);
    const target = chosen ?? open[0];
    return (target && focusDecision(state, target.id)) ?? state;
}

/** 行动面板顶上的一个按钮：一个决定，或者来源相同、内容一样的几个决定 */
export interface DecisionTab {
    key: string;
    label: string;
    /** 点了以后先做哪一个（合在一起的几个里的第一个） */
    first: Decision;
    /** 现在选中的就是它 */
    active: boolean;
    /** 现在不能做：有别的事做到一半（用到一半的铲子、宫殿板块 15 开始了的那一份、做了一次的几次学科前进） */
    locked: boolean;
    /** 不能做的原因，鼠标停上去显示 */
    lockedHint?: string;
}

/** 灰按钮上的原因：blocker 是做到一半的那件事（引擎的 decisionBusy），做完或放弃之前别的都不能做 */
function lockedHint(blocker: Decision): string {
    if (blocker.kind === "scienceKey") return `先决定${DISCIPLINE_NAME[blocker.discipline]}是否使用钥匙前进`;
    if (blocker.pack !== undefined) return `先把「${REWARD_PACKAGE_LABEL[blocker.pack.part]}」做完（或者放弃）`;
    if (blocker.kind === "spades") return "先把正在用的这次免费铲子整个做完（多的铲子用完或者放弃，建不建工坊也定了）";
    return `先把剩下的「${what(blocker)}」做完（或者放弃）`;
}

/**
 * 把并列的决定排成按钮。run 是同一个人连在一起的那几个（引擎的 decisionRun），open 是里面现在能做的（decisionGroup），
 * current 是现在选中的（队列第一个）。来源相同、内容一样的合成一个按钮，写上还剩几次
 */
export function decisionTabs(run: Decision[], open: Decision[], current: Decision): DecisionTab[] {
    const groups: { key: string; list: Decision[] }[] = [];
    for (const d of run) {
        const key = `${decisionKey(d)}|${what(d)}`;
        const group = groups.find((g) => g.key === key);
        if (group) group.list.push(d);
        else groups.push({ key, list: [d] });
    }
    return groups.map(({ key, list }) => {
        const first = list.find((d) => open.includes(d)) ?? list[0];
        const source = decisionSource(first);
        const n = list.length;
        const text = first.kind === "bridge"
            ? `${first.pack?.started === true ? "再建" : "建"} ${n} 座${first.neutral === true ? "白" : ""}桥`
            : n > 1 ? `${what(first)}（还剩 ${n} 次）` : what(first);
        const locked = !list.some((d) => open.includes(d));
        const blocker = locked ? run.find((d) => !list.includes(d) && decisionBusy(d)) : undefined;
        return {
            key,
            label: source === null ? text : `${source}：${text}`,
            first,
            active: list.includes(current),
            locked,
            lockedHint: blocker ? lockedHint(blocker) : undefined,
        };
    });
}
