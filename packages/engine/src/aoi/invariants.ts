// 不变量：不管怎么走，每一步之后都必须成立的事（M7-1 从 test/aoi/random.test.ts 挪过来）。
// 用处：随机对局测试；登记的派系的准入测试（packages/community）。引擎自己打牌的时候不调用它。
import { BRIDGES_TOTAL, BUILDINGS_TOTAL, CHRONO_TOTAL, DISCIPLINES, SCHOLARS_TOTAL, SCIENCE_MAX, UNLOCKS_TOTAL } from "./constants.js";
import { chronoLeft } from "./chrono.js";
import {
    SHIP_BONUS_TILE_IDS, SHIP_BOOK_ACTION_IDS, SHIP_CITY_TILE_IDS, SHIP_COMPETENCY_IDS, SHIP_INNOVATION_IDS,
} from "./content/index.js";
import { FINAL_ROUND_SCORE_IDS_SHIP_LEGACY, ROUND_SCORE_IDS_SHIP_V84 } from "./content/roundScores.js";
import { modified } from "./extension.js";
import { rebuildOf, shipsOf } from "./rules.js";
import { structuresOn } from "./stack.js";
import { unlocksLeft } from "./unlock.js";
import type { BuildingType, GameState } from "./types.js";

const BUILDINGS = Object.keys(BUILDINGS_TOTAL) as BuildingType[];

/** 检查这个局面；返回不成立的那几条，一条一句话。都成立返回空数组 */
export function invariantErrors(state: GameState): string[] {
    const errors: string[] = [];
    const check = (ok: boolean, text: string) => {
        if (!ok) errors.push(text);
    };
    // 队列里的每一项都得是一个决策（排进去一个空的，游戏就卡住了）
    if (state.pending.some((d) => d === null || d === undefined)) return ["队列里有空的决策"];
    // 回应决策是按编号找的（同一个人的几个决策并列，可以挑着做），队列里不能有两个编号一样的
    const pendingIds = state.pending.map((d) => d.id);
    check(new Set(pendingIds).size === pendingIds.length, `队列里有编号一样的决策：${pendingIds.join("、")}`);
    // 城市编号不能重复
    const cityIds = state.cities.map((c) => c.id);
    check(new Set(cityIds).size === cityIds.length, `城市列表里有重复编号：${cityIds.join("、")}`);
    for (const p of state.players) {
        const who = `座位 ${p.seat}`;
        for (const [name, n] of Object.entries({ coins: p.coins, tools: p.tools, scholars: p.scholars, keys: p.keys, vp: p.vp })) {
            check(n >= 0, `${who} 的 ${name} 是负数`);
        }
        for (const d of DISCIPLINES) {
            check(p.books[d] >= 0, `${who} 的书是负数`);
            check(p.science[d] >= 0 && p.science[d] <= SCIENCE_MAX, `${who} 的学科等级超出范围`);
        }
        check(p.power.every((n) => n >= 0), `${who} 的能量碗是负数`);

        // 建筑：规划板上剩下的 + 地图上的 + 角色板上的（女巫）+ 派系钩子额外计入的 = 总数
        for (const b of BUILDINGS) {
            const onMap = Object.values(state.hexes)
                .flatMap((h) => structuresOn(h))
                .filter((s) => s.owner === p.seat && s.type === b && !s.neutral).length;
            const onStash = p.stashed?.[b] ?? 0;
            const onExtra = modified("extraBuildings", p, 0, { state, player: p, type: b });
            check(p.buildingsLeft[b] >= 0, `${who} 的规划板 ${b} 是负数`);
            check(onStash >= 0, `${who} 角色板上的 ${b} 是负数`);
            check(onExtra >= 0, `${who} 派系额外计入的 ${b} 是负数`);
            check(p.buildingsLeft[b] + onMap + onStash + onExtra === BUILDINGS_TOTAL[b], `${who} 的${b}数不对`);
        }
        check(p.scholarsInSupply >= 0, `${who} 供应区的学者是负数`);
        check((p.lockedScholars ?? 0) >= 0, `${who} 藏宝库锁住的学者是负数`);
        // 学者：手上 + 供应区 + 学科板上 + 时间旅行板块上 + 间隔格上的（占卜师）+ 永久附楼上 + 藏在藏宝库里的（护宝人）+ 派系钩子额外计入的 = 7
        const onBoard = DISCIPLINES.reduce((n, d) => n + state.board.scholarSpaces[d].filter((s) => s === p.seat).length, 0);
        const onChrono = Object.values(state.hexes).filter((h) => h.chrono === p.seat).length;
        const onSeer = Object.values(state.hexes).filter((h) => h.seer === p.seat).length;
        const onScholarAnnex = Object.values(state.hexes)
            .flatMap((h) => structuresOn(h))
            .filter((s) => s.owner === p.seat && s.scholarAnnex === true).length;
        const onExtraScholars = modified("extraScholars", p, 0, { state, player: p });
        check(onExtraScholars >= 0, `${who} 派系额外计入的学者是负数`);
        const scholarSum = p.scholars + p.scholarsInSupply + (p.lockedScholars ?? 0) + onBoard + onChrono + onSeer + onScholarAnnex + onExtraScholars;
        check(scholarSum === SCHOLARS_TOTAL,
            `${who} 的学者数不对（手上 ${p.scholars} + 供应区 ${p.scholarsInSupply} + 锁住 ${p.lockedScholars ?? 0} + 学科格 ${onBoard} + 时间旅行 ${onChrono} + 占卜 ${onSeer} + 附楼 ${onScholarAnnex} + 额外 ${onExtraScholars} = ${scholarSum}，应该是 ${SCHOLARS_TOTAL}）`);
        // 桥：手上 + 地图上的木桥 = 3（白桥不占名额）
        const bridges = state.bridges.filter((b) => b.owner === p.seat && b.neutral !== true).length;
        check(p.bridges + bridges === BRIDGES_TOTAL, `${who} 的桥数不对`);
    }
    // 解锁（扩展）：大家手上的加起来不超过 9 个，谁手上都不是负数
    check(unlocksLeft(state) >= 0, `解锁超过 ${UNLOCKS_TOTAL} 个`);
    for (const p of state.players) check(p.unlocks >= 0, `座位 ${p.seat} 的解锁是负数`);
    // 时间旅行（扩展）：版图上不超过 9 个；放着时间旅行板块的格子上没有建筑
    check(chronoLeft(state) >= 0, `时间旅行板块超过 ${CHRONO_TOTAL} 个`);
    for (const [id, h] of Object.entries(state.hexes)) {
        if (h.chrono !== undefined) check(h.structure === null, `${id} 上同时有时间旅行板块和建筑`);
        if (h.seer !== undefined) check(h.structure === null && h.chrono === undefined && h.travel === undefined, `${id} 上同时有占卜师学者与建筑/时间标记`);
        if (h.structure?.outpost === true) check(h.structure.city === null, `${id} 上的外派工坊挂进了城市（它不该进城市）`);
        // 拆过的格子（改造家）：两座一定是同一个人的、同属一座城市。
        // 例外是探险家的外派工坊（outpost）：它坐在别人建筑的同一格上，主人和城市都跟主建筑不一样
        if (h.second !== undefined) {
            check(h.structure !== null, `${id} 上有第二座建筑，第一座却是空的`);
            if (h.second.outpost === true) {
                check(h.second.city === null, `${id} 上的外派工坊挂进了城市（它不该进城市）`);
                check(h.structure !== null && h.second.owner !== h.structure.owner, `${id} 上的外派工坊和主建筑是同一个人`);
            } else {
                check(h.structure !== null && h.second.owner === h.structure.owner, `${id} 上两座建筑不是同一个人的`);
                check(h.structure !== null && h.second.city === h.structure.city, `${id} 上两座建筑不在同一座城市里`);
            }
            // 一格最多一个附楼：拆出来的第二座不挂附楼（秋源 12-18 定）
            check(h.second.annex === false, `${id} 上的第二座建筑挂了附楼（一格只能有一个附楼）`);
        }
    }
    // 每门学科 12 级最多一个人
    for (const d of DISCIPLINES) {
        check(state.players.filter((p) => p.science[d] === SCIENCE_MAX).length <= 1, `${d} 有两个人 12 级`);
    }
    // 船扩关着的局（options.ships 写了 false）：任何一处船扩内容都不该出现
    if (!shipsOf(state)) {
        check((state.board.shipSkills ?? []).length === 0, "没开船扩却翻开了船厂技能板块");
        check(!state.board.innovationDisplay.some((s) => (SHIP_INNOVATION_IDS as readonly string[]).includes(s.tile)), "没开船扩却摆出了船扩的创新板块");
        check(!state.board.bonusTiles.some((t) => (SHIP_BONUS_TILE_IDS as readonly string[]).includes(t.id)), "没开船扩却摆出了船扩的回合奖励板块");
        check(!state.board.bookActions.some((id) => (SHIP_BOOK_ACTION_IDS as readonly string[]).includes(id)), "没开船扩却摆出了船扩的书本行动");
        check(!state.board.roundScores.some((id) => ROUND_SCORE_IDS_SHIP_V84.includes(id)), "没开船扩却摆出了船扩的回合计分板块");
        check(!FINAL_ROUND_SCORE_IDS_SHIP_LEGACY.includes(state.board.finalRoundScore), "没开船扩却摆出了船扩的终局板块");
        if (!rebuildOf(state)) {
            check(state.board.secondFinalScore === undefined || state.board.secondFinalScore === null, "没开船扩/拆城却摆出了第 2 终局计分板块");
        } else {
            check(state.board.secondFinalScore !== "tradeMarks", "拆城与重建未开船扩，不应摆出贸易标记第 2 终局计分板块");
        }
        check((state.board.extraCompetencySlots ?? []).length === 0, "没开船扩却有额外能力底版");
        check(
            DISCIPLINES.every((d) => state.board.competencyGrid[d].every((id) => !(SHIP_COMPETENCY_IDS as readonly string[]).includes(id))),
            "没开船扩却摆出了船扩的能力板块",
        );
        check(
            !Object.entries(state.board.competenciesLeft).some(([id, n]) => (n ?? 0) > 0
                && (SHIP_COMPETENCY_IDS as readonly string[]).includes(id)),
            "没开船扩却有船扩能力板块的张数",
        );
        check(
            !Object.entries(state.board.cityTilesLeft).some(([id, n]) => (n ?? 0) > 0
                && (SHIP_CITY_TILE_IDS as readonly string[]).includes(id)),
            "没开船扩却有船扩的城市板块",
        );
        for (const p of state.players) {
            check((p.ships ?? 0) === 0, `座位 ${p.seat} 没开船扩却有帆船`);
            check((p.marks ?? 0) === 0, `座位 ${p.seat} 没开船扩却有贸易标记`);
            check((p.boxes ?? 0) === 0, `座位 ${p.seat} 没开船扩却有箱子`);
            check(Object.keys(p.shipPos ?? {}).length === 0, `座位 ${p.seat} 没开船扩却把船摆到了版图上`);
            check(p.shipSkill === undefined, `座位 ${p.seat} 没开船扩却有船厂技能板块`);
        }
        const shipyards = Object.values(state.hexes).flatMap((h) => structuresOn(h)).filter((s) => s.type === "shipyard");
        check(shipyards.length === 0, "没开船扩却出现了船厂建筑");
        // 码头标记、放船这两类决策也是船扩的东西
        check(!state.pending.some((d) => d.kind === "dock" || d.kind === "shipPlace"), "没开船扩却在问码头标记、放帆船的事");
        for (const p of state.players) {
            check((p.dock === undefined) && (p.docks ?? []).length === 0, `座位 ${p.seat} 没开船扩却压着码头标记`);
            check((p.pendingDocks ?? 0) === 0, `座位 ${p.seat} 没开船扩却欠着码头标记`);
        }
    }
    return errors;
}
