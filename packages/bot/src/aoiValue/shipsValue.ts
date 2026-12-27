// 船扩补丁：给「只认 392 维基础特征」的 AoI-Value 网络补上它看不见的那部分价值
//
// 为什么需要这一层：
//  - AoI-Value 的编码里没有帆船 / 贸易标记 / 箱子 / 船厂（encode.ts 的 AoiValuePlayer 只有工具、金币、学者、书……），
//    所以"拿一艘船、把船开一格、换成贸易标记"前后特征完全一样，网络打分一样，选哪个全看候选顺序；
//  - adapter 还得把船厂硬当成大学（shipyard → "u"）才编得进去，船扩的板块（回合计分 4 块、终局 1 块、
//    6 个公共行动、书本行动、能力板块、回合奖励、创新板块）干脆记成"不认识"。
// 结论：网络本身救不回来，只能在它给出的基线上加一个显式的船扩增量 Δ，并挡掉"白做"的船动作。
//
// 口径（玩家 2026-12-26 定）：1 艘帆船 = 4.5 分。其余按引擎里的真实兑换率折：
//  - 1 箱：6 箱换 1 学者 + 6 金币，约 1 分
//  - 1 个放下去的贸易标记：基础 1 分（"下一个建筑就多一点威胁"），再按手里能把它变成分的板块加价
//  - 船厂：3 分（= 升级门槛 4 工具 6 金币的回报起点），每多剩一轮再加 0.8（越早造越值）
//  - 船厂技能板块：1.5 分（只有造了船厂才用得上）
import {
    BOX_MAX, LAST_ROUND, MARKS_TOTAL, TRADE_BONUS, canGetShip, dockRiverHexes, expansionOf, geometryOf, neighbors, shipSlots, shipsOnMap, shipsOf, tradeBoxes,
    type GameState, type Move, type PlayerState, type Seat,
} from "@aoi/engine/aoi";

/** 船扩每一项值多少分（改这里就能调整策略口味） */
export const SHIP_PATCH_VALUE = {
    /** 1 艘帆船停在河上（已经能去贸易了）：玩家口径 4.5 分 */
    ship: 4.5,
    /**
     * 1 艘还躺在供应堆里的帆船。
     * 它要真变成 4.5 分，得先有码头旁的空河格、再花主行动开过去、再换成标记——实测按 4.5 记会让电脑
     * 拿「4 能量：获得 1 艘帆船」和 25 号板块送的船当纯赚，把资源全换成永远不下水的船（A/B 掉 11.7 分），
     * 所以这里只按"半成品"记 2 分。
     */
    shipSupply: 2.0,
    /** 1 个箱子 */
    box: 1.0,
    /** 1 个已经放到别人建筑上的贸易标记（不含板块加成） */
    mark: 1.0,
    /** 造出船厂：行会 4 工具 6 金币换来的第 6 种升级，本身不多给分，但它是换箱子 / 用技能的前提 */
    shipyard: 3.0,
    /** 船厂还剩下几轮能用来换箱子 / 做技能：每轮再加这么多 */
    shipyardPerRound: 0.8,
    /** 船厂技能板块（有船厂才用得上） */
    skill: 1.5,
    /** 船正停在别人的建筑上（这次行动结束就会换成标记）：再加这么多，推它去贸易 */
    standing: 2.0,
    /** 第三层：船停在河里、紧挨着别人的建筑（下一步就能开上去换标记）：加这么多，让它把船挪到有用的地方 */
    nearTarget: 1.0,
    /** 一个贸易标记最多按几分算（防止几个板块叠起来把它估到天上去） */
    markCap: 6.0,
} as const;

const V = SHIP_PATCH_VALUE;

/** 自己有没有船厂 */
export function hasShipyard(state: GameState, seat: Seat): boolean {
    for (const hex of Object.values(state.hexes)) {
        if (hex.structure?.owner === seat && hex.structure.type === "shipyard") return true;
    }
    return false;
}

/** 已经放到版图上的贸易标记有几个（自己那份一共 15 个，p.marks 是"还剩几个"） */
export function marksPlaced(p: PlayerState): number {
    return Math.max(0, MARKS_TOTAL - (p.marks ?? MARKS_TOTAL));
}

/**
 * 一个贸易标记按几分算：基础 1 分，再按手里能把它变成分的板块加价。
 *  - 能力板块「贸易得分」：大建筑 2 分 / 小建筑 1 分
 *  - 创新板块 26「小额豁免」：每个 3 分（只算压在小建筑上的，这里统一按 3 算，估价用）
 *  - 回合奖励板块「贸易标记得分」：每放一个 +2 分
 *  - 回合计分板块「贸易标记 +2」：轮末每放一个 +2 分
 */
export function markValuePerMark(state: GameState, p: PlayerState): number {
    let value = V.mark;
    if (p.competencies.includes("shipTradeScore")) value += 2;
    if (p.innovations.includes("smallExemption")) value += 3;
    if (p.bonusTile === "tradeMarkScore") value += 2;
    if (state.board.roundScores.includes("tradeMarkEngineering") || state.board.roundScores.includes("tradeMarkBanking")) {
        value += 2;
    }
    return Math.min(value, V.markCap);
}

/**
 * 网络看不见的那部分资产折成终局分：船 + 箱 + 已放的贸易标记 + 船厂（含剩余轮数）+ 技能板块 + 停在别人建筑上的船。
 * 只在开了船扩的局有意义；没开船扩返回 0。
 */
export function shipAssetValue(state: GameState, seat: Seat): number {
    if (!shipsOf(state)) return 0;
    const p = state.players[seat];
    if (p === undefined) return 0;
    const onMap = shipsOnMap(p);
    const supply = p.ships ?? 0;
    const markVal = markValuePerMark(state, p);
    let boxesLeft = Math.max(0, BOX_MAX - Math.min(p.boxes ?? 0, BOX_MAX));
    let value = V.shipSupply * supply;
    value += V.box * Math.min(p.boxes ?? 0, BOX_MAX);
    value += markVal * marksPlaced(p);
    // 船停在别人的建筑上：按结算成贸易标记后的真实预期收益（供应船 + 标记 + 实际未溢出箱子 + 略打折的贸易分）估值，
    // 既高于停在河里，又保证点 shipMoveEnd 真正结算后总估值不会倒挂下跌（杜绝贪心前瞻为逃避结算而在河里来回烧碗 III 能量）
    let nearTarget = 0;
    const geo = geometryOf(state);
    for (const s of onMap) {
        const structure = state.hexes[s.hex]?.structure;
        if (structure !== null && structure !== undefined && structure.owner !== seat) {
            const bonus = TRADE_BONUS[structure.type];
            const rawBoxes = bonus.boxes + tradeBoxes(p);
            const gainedBoxes = Math.min(boxesLeft, rawBoxes);
            boxesLeft -= gainedBoxes;
            value += V.shipSupply + markVal + V.box * gainedBoxes + 0.85 * bonus.vp;
            continue;
        }
        value += V.ship;
        // 第三层：船还在河里，但紧挨着还能放自己标记的别人建筑——下一步就能开上去贸易，位置本身有价值
        if ((p.marks ?? 0) > 0) {
            const touch = neighbors(geo, s.hex).some((n) => {
                const h = state.hexes[n];
                const o = h?.structure?.owner;
                return o !== null && o !== undefined && o !== seat && !(h?.marks ?? []).includes(seat);
            });
            if (touch) nearTarget += 1;
        }
    }
    value += V.nearTarget * nearTarget;
    if (hasShipyard(state, seat)) {
        const roundsLeft = Math.max(0, LAST_ROUND - state.round + 1);
        value += V.shipyard + V.shipyardPerRound * roundsLeft;
        if (p.shipSkill !== undefined) value += V.skill;
    }
    return value;
}

/**
 * 第一层：这个船动作是不是"肯定白做"——
 *  1. 地图上一艘自己的船都没有时点任何「船只移动」（船厂八边形、4 能量、1 书行动、奖励板、25 号创新板）只会白扔主行动/资源；
 *  2. 无法下水任何新船（无码头、无临河格、供应堆 0 船或船位已满）时点「只拿 1 艘帆船」的行动同样白花主行动/4 能量。
 */
export function isWastedShipMove(state: GameState, seat: Seat, moveOrType: Move | string): boolean {
    if (!shipsOf(state)) return false;
    const p = state.players[seat];
    if (p === undefined) return false;
    const onMap = shipsOnMap(p).length;
    if (typeof moveOrType === "string") {
        return moveOrType === "shipMoveStart" && onMap === 0;
    }
    const m = moveOrType;
    const isMoveShips = m.t === "shipMoveStart"
        || (m.t === "powerAction" && m.id === "shipMove4")
        || (m.t === "bookAction" && m.id === "shipMove2")
        || (m.t === "specialAction" && (m.source === "bonus:shipMoveBonus" || m.source === "innovation:tradeFleet"));
    if (isMoveShips) return onMap === 0;

    const isPureGainShip = (m.t === "powerAction" && m.id === "ship4")
        || (m.t === "specialAction" && (
            m.source === "competency:shipSpecial"
            || m.source === "innovation:dockyard"
            || m.source === "bonus:tradeMarkScore"
        ));
    if (isPureGainShip) {
        const canPlace = canGetShip(state, seat)
            && dockRiverHexes(state, seat).length > 0
            && (p.ships ?? 0) > 0
            && onMap < shipSlots(p);
        return !canPlace;
    }
    return false;
}

// ---------- 过去与未来扩展：网络同样看不见的那几项 ----------

/** 1 个解锁值几分：拿掉一个行动格上的叉 = 白捡一次行动，按 2.5 分算（和 1 个工具/6 金币的行动价对齐） */
export const UNLOCK_VALUE = 2.5;

/** 手上的解锁折分（没开过去与未来扩展的局是 0） */
export function unlockAssetValue(state: GameState, seat: Seat): number {
    if (!expansionOf(state)) return 0;
    const p = state.players[seat];
    if (p === undefined) return 0;
    return UNLOCK_VALUE * (p.unlocks ?? 0);
}

/**
 * 船扩补丁的总增量 Δ：网络看不见的资产（船 / 箱 / 标记 / 船厂 / 技能板块 / 解锁）折成终局分。
 * 只在开了对应扩展的局里加，基础局恒为 0，不会影响原来的判断。
 */
export function patchAssetValue(state: GameState, seat: Seat): number {
    return shipAssetValue(state, seat) + unlockAssetValue(state, seat);
}
