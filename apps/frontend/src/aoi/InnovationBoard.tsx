import {
    DISCIPLINES, innovationCost,
    type GameState, type InnovationId, type InnovationSpace, type Seat,
} from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import { assetUrl, innovationArt, reportMissing } from "./assets.ts";
import { innovationBooksText, innovationTitle } from "./describe.ts";
import { FactionBadge } from "./pieces.tsx";

// 展示板的图是 3282 × 4082 像素，上半部分是创新板块。坐标都是在原图上量的：
//  - y 0 ~ 1040：2、4 人局拼在最上面的那一段（两格各跨两列）。3、5 人局不画
//  - y 1040 ~ 2522：基本的一段，每门学科一列印着 2 格，最下面印着这一列的费用。
//    费用那一条在扫描图上有一点点斜，下边框整条都要画进来（到 2522），只画到 2490 的话下边框左边露一点、右边没有，看着是斜的。
//    能力板块那一段（DisplayBoard）从 2522 接着往下画，两段紧挨着放，拼起来是一整块板子
// 每列几格看人数（2 / 3 / 4 / 5 人 1 / 2 / 2 / 3 格）。图上每列印着 2 行，基本那一段在 SPLIT 处分开（两边都是光柱子，接得上）：
//  - 5 人局每列 3 格：把第 2 行那一条（ROW_BAND）多接一份
//  - 2 人局每列 1 格：第 2 行那一条不画
const W = 3282, H = 4082;
const STRADDLE = { from: 0, to: 1040 };
const BASE = { from: 1040, to: 2522 };
const SPLIT = 1640;
const ROW_BAND = { from: 1640, to: 2220 };
/** 一格的大小（板块图是 663 × 404） */
const TILE_W = 663, TILE_H = 404;
/** 基本那一段：每一列格子的左边，顺序和 DISCIPLINES 一样；两行格子的上边 */
const COLUMN_X = [95, 915, 1745, 2570];
const BASE_ROW_Y = [1152, 1732];
/** 跨两列的两格：左上角 */
const STRADDLE_XY = [{ x: 498, y: 253 }, { x: 2143, y: 248 }];

/** 一格是不是跨两列（2、4 人局最上面那两格）：指定了两门学科 */
function isStraddle(space: InnovationSpace): boolean {
    return DISCIPLINES.filter((d) => (space.books[d] ?? 0) > 0).length === 2;
}

interface Placed {
    space: InnovationSpace;
    x: number;
    y: number;
}

/** 原图上 [from, to) 这一段画到 y 处 */
interface Part {
    from: number;
    to: number;
    y: number;
}

/**
 * 算出每一格画在哪、展示板的图分哪几段画，以及整张图有多高。从上到下：
 * 跨两列的那一段（2、4 人局才有）→ 基本那一段（每列 1~3 格，按书费里的学科放进那一列，从上往下）
 */
function layout(display: InnovationSpace[]): { placed: Placed[]; parts: Part[]; height: number } {
    const straddles = display.filter(isStraddle);
    const columns = DISCIPLINES.map((d) => display.filter((s) => !isStraddle(s) && (s.books[d] ?? 0) > 0));
    const rows = Math.max(...columns.map((c) => c.length));
    const parts: Part[] = [];
    const rowY: number[] = [];
    let y = 0;
    const add = (from: number, to: number) => {
        parts.push({ from, to, y });
        y += to - from;
    };
    if (straddles.length > 0) add(STRADDLE.from, STRADDLE.to);
    rowY.push(y + BASE_ROW_Y[0] - BASE.from);
    add(BASE.from, SPLIT);
    for (let i = 2; i < rows; i++) {
        rowY.push(y + BASE_ROW_Y[1] - ROW_BAND.from);
        add(ROW_BAND.from, ROW_BAND.to);
    }
    if (rows >= 2) {
        rowY.push(y + BASE_ROW_Y[1] - SPLIT);
        add(SPLIT, BASE.to);
    } else {
        add(ROW_BAND.to, BASE.to); // 2 人局每列 1 格：第 2 行不画，直接接上费用
    }

    const placed: Placed[] = straddles.map((space, i) => ({ space, ...STRADDLE_XY[i] }));
    columns.forEach((spaces, col) => {
        spaces.forEach((space, row) => placed.push({ space, x: COLUMN_X[col], y: rowY[row] }));
    });
    return { placed, parts, height: y };
}

/**
 * 熊猫人多摆出来的那一块（extra：开局额外抽的一块带中立建筑的创新板块）画在展示板最上面：
 * 在底版里面、和底版顶部对齐，占一整条，不和任何一格重叠
 */
const EXTRA_BAND = { height: TILE_H + 260, fill: "#F0E1ED", stroke: "#B9A7B6" };

interface Props {
    state: GameState;
    name: (seat: Seat) => string;
    /** 现在操作的人（看研发要付多少）；只读预览时不传 */
    actor?: Seat | null;
    /** 能研发的板块：亮起来，点一下就选它（接着在提示条上选付哪几本书） */
    picking: { tiles: InnovationId[]; selected: InnovationId | null; onPick: (tile: InnovationId) => void } | null;
}

/** 创新展示区：开局按人数摆好的创新板块。被拿走的格子空出来，放一个拿走它的人的颜色 */
export function InnovationBoard({ state, name, actor = null, picking }: Props) {
    const display = state.board.innovationDisplay;
    const extra = display.find((s) => s.extra === true);
    // 熊猫人那一块不按学科列摆，单独画在最上面那一条
    const { placed, parts, height } = layout(display.filter((s) => s.extra !== true));
    const shift = extra === undefined ? 0 : EXTRA_BAND.height;
    const bg = assetUrl("board", "display");
    const me = actor === null ? undefined : state.players[actor];

    /** 原图上 [from, to) 这一段画到 y 处 */
    const part = (from: number, to: number, y: number) => (
        <svg x={0} y={y} width={W} height={to - from} viewBox={`0 ${from} ${W} ${to - from}`}>
            <image href={bg} x={0} y={0} width={W} height={H} onError={() => reportMissing(bg)} />
        </svg>
    );

    /** 一块创新板块：能研发就亮框、能点；被拿走的画成灰暗的加研发者头像 */
    const tileAt = (space: InnovationSpace, x: number, y: number, key: string) => {
        const { tile, takenBy } = space;
        if (takenBy !== null) {
            const owner = state.players[takenBy];
            const color = owner ? TERRAIN_COLOR[owner.homeTerrain] : "#888888";
            const url = assetUrl(innovationArt(state.options, tile), tile);
            return (
                <g key={key} className="innov-taken">
                    <title>{`${name(takenBy)}研发了：${innovationTitle(tile, state.options)}`}</title>
                    <image href={url} x={x} y={y} width={TILE_W} height={TILE_H} onError={() => reportMissing(url)} />
                    <rect x={x} y={y} width={TILE_W} height={TILE_H} rx={18} fill="rgba(11,16,24,.62)" />
                    {owner && <FactionBadge faction={owner.faction} color={color} cx={x + TILE_W / 2} cy={y + TILE_H * 0.42} r={110} />}
                    <text className="innov-taken-name" x={x + TILE_W / 2} y={y + TILE_H * 0.9}>{name(takenBy)}</text>
                </g>
            );
        }
        const cost = me === undefined ? null : innovationCost(me, space, state.hexes);
        const costText = cost === null ? innovationBooksText(space.books) : innovationBooksText(cost.books)
            + (cost.coins > 0 ? `，另付 ${cost.coins} 金币（还没有宫殿）` : "");
        const text = `${innovationTitle(tile, state.options)}。研发：${costText}`;
        const can = picking !== null && picking.tiles.includes(tile);
        const picked = picking?.selected === tile;
        const url = assetUrl(innovationArt(state.options, tile), tile);
        return (
            <g
                key={key}
                className={can ? "innov innov-can" : "innov"}
                role={can ? "button" : undefined}
                tabIndex={can ? 0 : undefined}
                aria-label={can ? `研发：${text}` : undefined}
                onClick={can ? () => picking!.onPick(tile) : undefined}
                onKeyDown={can ? (e) => { if (e.key === "Enter" || e.key === " ") picking!.onPick(tile); } : undefined}
            >
                <title>{text}</title>
                <image href={url} x={x} y={y} width={TILE_W} height={TILE_H} onError={() => reportMissing(url)} />
                {(can || picked) && (
                    <rect className={picked ? "comp-ring innov-picked" : "comp-ring"} x={x - 14} y={y - 14} width={TILE_W + 28} height={TILE_H + 28} rx={24} />
                )}
            </g>
        );
    };

    return (
        <section className="display" aria-label="创新板块">
            <svg viewBox={`0 0 ${W} ${height + shift}`} className="display-svg">
                {parts.map((p, i) => <g key={i}>{part(p.from, p.to, p.y + shift)}</g>)}

                {extra !== undefined && (
                    <g>
                        <rect x={0} y={0} width={W} height={EXTRA_BAND.height} fill={EXTRA_BAND.fill} />
                        <rect x={5} y={5} width={W - 10} height={EXTRA_BAND.height - 10} rx={26} fill="none" stroke={EXTRA_BAND.stroke} strokeWidth={10} />
                    </g>
                )}
                {extra !== undefined && tileAt(extra, (W - TILE_W) / 2, 90, "extra")}
                {extra !== undefined && (
                    <text x={W / 2} y={EXTRA_BAND.height - 100} className="innov-extra-note">
                        熊猫人多摆的 1 块：所有玩家都能研发，费用写在这一格上
                    </text>
                )}

                {placed.map(({ space, x, y }) => tileAt(space, x, y + shift, space.tile))}
            </svg>
        </section>
    );
}
