import {
    canGetShip, dockRiverHexes, POWER_ACTION_COST, powerActionCost, shipSlots, validateMove,
    type GameState, type Move, type PowerActionId, type Seat,
} from "@aoi/engine/aoi";
import type { CSSProperties } from "react";
import { POWER_ACTION_LABEL } from "./labels.ts";
import { extraPowerActions, powerPlans } from "./options.ts";
import { Art } from "./pieces.tsx";

/**
 * 两条板件，各画 3 个公共行动（整条图里从左到右三组"几能量 + 效果"）：
 *  - 船扩：powerAction/extraPublic.webp（原图 2302 × 427，三组边界 76~675、818~1382、1525~2232）
 *  - 拆城与重建：powerAction/extraPublicRebuild.webp（原图 1957 × 384，三组大致 60~625、705~1205、1350~1930）
 * 按钮就是盖在对应那一组上的透明热区：left / width 是这一组在整条图上的位置（%），x 是叉盖在哪（右边效果八边形的中心，%）。
 * 两套开关互斥，所以两排不会同时出现
 */
const EXTRA_SLOT: Record<string, { left: number; width: number; x: number }> = {
    // 船扩
    bridge4: { left: 3.3, width: 26.1, x: 74.8 },
    ship4: { left: 35.5, width: 24.6, x: 75 },
    shipMove4: { left: 66.3, width: 30.7, x: 68.5 },
    // 拆城与重建
    rebuildBridge4: { left: 3.0, width: 29.0, x: 23.2 },
    rebuildSailing6: { left: 36.0, width: 25.6, x: 55.2 },
    rebuildCompetency6: { left: 69.0, width: 29.7, x: 86.9 },
};

/** 一条板件：用哪张原图、管哪 3 个公共行动 */
interface Strip {
    art: string;
    alt: string;
    ids: PowerActionId[];
}

const STRIPS: Strip[] = [
    { art: "extraPublic", alt: "额外公共行动：花 4 点能量建一座桥 / 获得 1 艘帆船 / 做一次船只移动", ids: ["bridge4", "ship4", "shipMove4"] },
    {
        art: "extraPublicRebuild",
        alt: "拆城与重建的公共行动：花 4 点能量建一座桥（可以是陆桥）/ 花 6 点能量航海科技 +1 / 花 6 点能量并退还 1 个学者拿一块能力板",
        ids: ["rebuildBridge4", "rebuildSailing6", "rebuildCompetency6"],
    },
];

interface Props {
    state: GameState;
    /** 能操作的人：轮到 TA、还没做主行动、没有人在等决定时才传，否则为 null（只是显示） */
    actor: Seat | null;
    send?: (move: Move) => void;
    /** 连着发几条（先牺牲能量、再做这个公共行动） */
    sendSeq?: (moves: Move[]) => void;
}

/**
 * 船扩：主版图下面新加的 3 个公共行动（花 4 能量）。
 * 规则和版图上的 6 个能量行动一样：一格一轮一次，用过的盖叉；魔术师少花 1 能量照旧，能牺牲几次能量凑够的也能点。
 * 这三块是画在版图外面的，所以单独一排；整条板件用一张原图，三个透明热区各管一组。
 * 按钮不画边框：能做的亮米白框、右上角挂"−牺牲次数"（和版图上的能量行动同一套），
 * 鼠标移上去只亮那一组；做不了的那一组压暗
 */
export function ExtraActions({ state, actor, send, sendSeq }: Props) {
    const plans = actor !== null ? powerPlans(state, actor) : [];    /** 这个公共行动现在能做的做法：优先不带派系特殊行动的能量付法，其次魔术师/机械人重复踩格（occupied），最后通灵者 pyc 金币付法 */
    const plan = (id: PowerActionId) => plans.find((p) => p.move.id === id && p.move.pay === undefined && p.move.occupied !== true)
        ?? plans.find((p) => p.move.id === id && p.move.pay === undefined)
        ?? plans.find((p) => p.move.id === id && p.move.pay === "coins" && p.move.occupied !== true)
        ?? plans.find((p) => p.move.id === id && p.move.pay === "coins");
    /** 花几个能量（魔术师少 1 个） */
    const cost = (id: PowerActionId) => (actor === null ? POWER_ACTION_COST[id] : powerActionCost(state, actor, id).power);
    /**
     * 4 能量那一格现在真的能把船放下吗：要有码头（或临河船厂）、码头旁边有河格、供应堆里有船、还有空船位。
     * 放不下也允许做（能量照花、船拿不到），所以只用来在悬停提示里提醒一句，不影响按钮能不能点
     */
    const canSailNow = (seat: Seat) => {
        const p = state.players[seat];
        const free = Math.max(0, shipSlots(p) - Object.keys(p.shipPos ?? {}).length);
        return canGetShip(state, seat) && dockRiverHexes(state, seat).length > 0 && (p.ships ?? 0) > 0 && free > 0;
    };
    /**
     * 鼠标悬停的提示。
     * 4 能量做一次船只移动那一格只说清"几能量做什么"，别的解释一概不写；
     * 另外两格第一行先说这个行动要花几点能量、要不要从碗 II 牺牲能量（牺牲几点），第二行才是这个行动本身做什么 / 现在能不能点
     */
    const hint = (id: PowerActionId) => {
        const costNow = cost(id);
        if (id === "shipMove4") return `${costNow} 能量：${POWER_ACTION_LABEL[id]}`;
        const p = plan(id);
        const times = p?.times ?? 0;
        // 第一行：花费 + 牺牲。能算清牺牲几次就说清楚；做不了就说做不了
        const payLine = state.board.powerActionsUsed.includes(id)
            ? `要花 ${costNow} 点能量（这一轮已经用过了，下一轮才能再用）`
            : actor === null
                ? `花费 ${costNow} 点能量`
                : p === undefined
                    ? `要花 ${costNow} 点能量：碗 III 不够，碗 II 也牺牲不出这么多`
                    : times > 0
                        ? `要花 ${costNow} 点能量：碗 III 不够，要从碗 II 牺牲 ${times * 2} 点能量（${times} 次，每次碗 II 拿 2 点、1 点进碗 III、1 点移出游戏）`
                        : `要花 ${costNow} 点能量（碗 III 里的够，不用牺牲碗 II）`;
        // 第二行：这个行动是什么（牺牲的事第一行已经说清楚了，这里不重复）
        const whatLine = POWER_ACTION_LABEL[id];
        // 4 能量拿船：现在一艘也放不下时提醒一句——照样能点，只是白花这 4 点能量
        const noShip = id === "ship4" && actor !== null && !canSailNow(actor)
            ? "\n现在放不下船（没有码头 / 码头旁边没有空的河格 / 供应堆里没船 / 船位满了）：照样能点，只是这 4 点能量白花，船拿不到"
            : "";
        return `${payLine}\n${whatLine}${noShip}`;
    };

    // 这一局版图外面那一排是哪 3 个（开拆城是拆城那 3 个，否则船扩那 3 个）；那条板件才画
    const ids = new Set(extraPowerActions(state).map(String));
    const strips = STRIPS.filter((strip) => strip.ids.some((id) => ids.has(id)));

    return (
        <>
            {strips.map((strip) => (
                <div className="extrarow" key={strip.art} aria-label="主版图下面的公共行动">
                    <div className="extra-board">
                        <Art kind="powerAction" id={strip.art} alt={strip.alt} />
                        {strip.ids.map((id) => {
                    const used = state.board.powerActionsUsed.includes(id);
                    const p = plan(id);
                    const unlockMove: Move = { t: "unlock", space: { kind: "power", id } };
                    const canUnlock = used && p === undefined && actor !== null && send !== undefined && validateMove(state, actor, unlockMove) === null;
                    const ok = (p !== undefined && (send !== undefined || sendSeq !== undefined)) || canUnlock;
                    // 碗 III 不够、先牺牲几次能量就够：和版图上的能量行动一样，右上角标"−n"
                    const times = p?.times ?? 0;
                    const slot = EXTRA_SLOT[id];
                    const title = canUnlock
                        ? `${POWER_ACTION_LABEL[id]}（本轮已用：点一下花 1 个解锁拿掉叉）`
                        : p?.move.occupied === true
                            ? `${hint(id)}\n（派系特殊行动：这一格已经有人做过也能做）`
                            : p?.move.pay === "coins"
                                ? `付 ${cost(id)} 金币：${POWER_ACTION_LABEL[id]}`
                                : hint(id);
                    return (
                        <button
                            key={id}
                            type="button"
                            className={"extra-slot" + (ok ? " extra-ready" : "")}
                            disabled={!ok}
                            aria-label={POWER_ACTION_LABEL[id]}
                            title={title}
                            style={{ left: `${slot.left}%`, width: `${slot.width}%`, "--x": `${slot.x}%` } as CSSProperties}
                            onClick={() => {
                                if (canUnlock) {
                                    send?.(unlockMove);
                                    return;
                                }
                                if (p === undefined) return;
                                if (p.times > 0) sendSeq?.(p.plan);
                                else send?.(p.move);
                            }}
                        >
                            {used && <Art kind="marker" id="x" alt="本轮已用" className="extra-x" />}
                            {ok && p !== undefined && times > 0 && <span className="slot-badge">{`−${times}`}</span>}
                        </button>
                    );
                        })}
                    </div>
                </div>
            ))}
        </>
    );
}
