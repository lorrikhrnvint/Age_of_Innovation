import {
    EXTRA_COMPETENCY_REWARD,
    type CompetencyId, type GameState, type Move, type Seat,
} from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import { assetUrl, competencyArt, reportMissing } from "./assets.ts";
import { DISCIPLINE_NAME, competencyLabel } from "./labels.ts";
import { FactionBadge } from "./pieces.tsx";

// 船扩：能力板块展示板下面再贴一块额外底版（老存档没有这一块，不画）。
// 图是 3269 × 562 像素的扫描，4 格并排，每格左边印着一门学科和这一门的 2 本书，右边是空白的证书纸面。
// 坐标都是在原图上量的；整块贴在展示板下面，宽度和展示板一样铺满，看起来是同一块板子再接一段
const W = 3269, H = 562;
/** 4 格的米色纸面（左右边），顺序和 DISCIPLINES 一样 */
const PANEL = [[121, 701], [942, 1523], [1765, 2345], [2586, 3167]];
/** 纸面的上下边 */
const PAPER_Y = [67, 449];
/** 板块卡片摆在这一格里：左边让开印着的学科圈和 2 本书 */
const TILE_X_OFF = 185, TILE_Y_OFF = 15, TILE_H = 352;
/** 能力板块的图是 260 × 251 */
const TILE_W = TILE_H * (260 / 251);

interface Props {
    state: GameState;
    name: (seat: Seat) => string;
    /** 等这个人选能力板块：底版上能选的那几张会亮，点一下就选 */
    choosing: { id: string; options: CompetencyId[]; extra?: { levels: number; books: number }; plain?: boolean } | null;
    send?: (move: Move) => void;
}

/** 额外能力板块底版：4 格各摆一种这局没上展示区的能力板块，拿这一格得左边界学科的 1 级 + 2 本书 */
export function ExtraCompetencyBoard({ state, name, choosing, send }: Props) {
    const slots = state.board.extraCompetencySlots ?? [];
    // 72 版及更早的对局没有这块底版
    if (slots.length === 0) return null;
    const bg = assetUrl("board", "extraCompetency");
    return (
        <section className="display" aria-label="额外能力板块底版">
            <svg viewBox={`0 0 ${W} ${H}`} className="display-svg">
                <image href={bg} x={0} y={0} width={W} height={H} onError={() => reportMissing(bg)} />
                {slots.map((slot, i) => {
                    const [x1] = PANEL[i] ?? PANEL[PANEL.length - 1];
                    const x = x1 + TILE_X_OFF, y = PAPER_Y[0] + TILE_Y_OFF, w = TILE_W, h = TILE_H;
                    const left = state.board.competenciesLeft[slot.tile] ?? 0;
                    const reward = EXTRA_COMPETENCY_REWARD;
                    const lv = choosing?.plain === true ? 0 : reward.levels + (choosing?.extra?.levels ?? 0);
                    const bk = choosing?.plain === true ? 0 : reward.books + (choosing?.extra?.books ?? 0);
                    const rewardText = choosing?.plain === true ? "这一块不拿学科和书" : `${DISCIPLINE_NAME[slot.discipline]} +${lv} 级、+${bk} 本书`;
                    const text = `${competencyLabel(slot.tile, state.options).text}。拿这一格：${rewardText}。还剩 ${left} 张`;
                    const owners = state.players.filter((p) => p.competencies.includes(slot.tile));
                    const can = choosing !== null && send !== undefined && choosing.options.includes(slot.tile) && left > 0;
                    const url = assetUrl(competencyArt(state.options, slot.tile), slot.tile);
                    return (
                        <g
                            key={slot.tile}
                            className={can ? "comp comp-can" : "comp"}
                            role={can ? "button" : undefined}
                            tabIndex={can ? 0 : undefined}
                            aria-label={can ? `选这张：${text}` : undefined}
                            onClick={can ? () => send!({ t: "decide", id: choosing!.id, choice: { kind: "competency", tile: slot.tile } }) : undefined}
                        >
                            <title>{left > 0 ? text : `${competencyLabel(slot.tile, state.options).text}：这一格已经拿完了`}</title>
                            {left > 1 && <rect x={x + 16} y={y + 14} width={w} height={h} rx={24} fill="#5C4A33" />}
                            {left > 2 && <rect x={x + 8} y={y + 7} width={w} height={h} rx={24} fill="#8A7353" />}
                            {/* 拿完了：板块留在原处，压暗 */}
                            <g className={left > 0 ? undefined : "comp-gone"}>
                                <image href={url} x={x} y={y} width={w} height={h} onError={() => reportMissing(url)} />
                            </g>
                            {left > 0 && (
                                <g className="comp-count">
                                    <circle cx={x + w - 10} cy={y + 22} r={58} />
                                    <text x={x + w - 10} y={y + 22}>{left}</text>
                                </g>
                            )}
                            {can && <rect className="comp-ring" x={x - 14} y={y - 14} width={w + 28} height={h + 28} rx={32} />}
                            {/* 已经拿了这张的人：派系头像压在板块右下角，多人往左排 */}
                            {owners.map((p, k) => (
                                <g key={p.seat}>
                                    <title>{`${name(p.seat)}拿了这张`}</title>
                                    <FactionBadge faction={p.faction} color={TERRAIN_COLOR[p.homeTerrain]} cx={x + w - 70 - k * 170} cy={y + h - 72} r={80} />
                                </g>
                            ))}
                        </g>
                    );
                })}
            </svg>
        </section>
    );
}
