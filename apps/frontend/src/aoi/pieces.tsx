// 桌面上的"实物"：扫描图（Art）和木头棋子。
// 棋子（建筑、学者、方块）是 3D 模型渲染的图（tools/assets/render_pieces.py）；桥还是用 SVG 画的木条。
import { useId } from "react";
import { factionModule, type FactionId, type StructureType } from "@aoi/engine/aoi";
import { TERRAIN_COLOR, shade } from "./colors.ts";
import { assetUrl, factionPortrait, reportMissing, useMissingAssets, type AssetKind } from "./assets.ts";

interface ArtProps {
    kind: AssetKind;
    id: string | number;
    /** 图片的文字说明：读屏软件读这个，鼠标悬停也显示 */
    alt: string;
    className?: string;
}

/** 一张扫描图。找不到时记下来，Table 顶上会提示运行生成素材的脚本 */
export function Art({ kind, id, alt, className }: ArtProps) {
    const url = assetUrl(kind, id);
    return (
        <img
            className={className ? `art ${className}` : "art"}
            src={url} alt={alt} title={alt} draggable={false}
            onError={() => reportMissing(url)}
        />
    );
}

interface PieceProps {
    type: StructureType;
    /** 玩家色；中立建筑不传 */
    color?: string;
    x: number;
    y: number;
    /** 1 = 原始大小 */
    scale?: number;
    /** 地图上加一圈白边（建筑总是建在同色的家园地形上，不描边分不出来）；规划板上只要影子 */
    look?: "map" | "board";
}

// 棋子是 tools/assets/render_pieces.py 用 素材/Models 里的 3D 模型渲染的图（256 × 256），
// 所有图用同一个相机：棋子底面中心都在图上 SPRITE_ANCHOR 这一点；整张图对应 2.8 个"模型单位"（地图上一格宽 3）
const SPRITE_ANCHOR = { x: 0.5, y: 0.6194 };
const SPRITE_SPAN = 2.8;
/** 一个模型单位 = 多少 SVG 单位（地图上和以前手画的棋子差不多大） */
const UNIT = 18;

/** 玩家色 → 图片文件名里的颜色（家园地形）；中立和认不出的颜色用浅色木头 */
function colorKey(color?: string): string {
    if (color === undefined) return "neutral";
    for (const [t, c] of Object.entries(TERRAIN_COLOR)) if (c.toLowerCase() === color.toLowerCase()) return t;
    return "neutral";
}

/** 棋子图的种类：建筑 + 学者、方块、标记、附楼 + 船扩的船坞、帆船、贸易标记（盾牌宝箱徽章） */
type SpriteKind = StructureType | "scholar" | "cube" | "marker" | "annex" | "shipyard" | "ship" | "mark";

export function pieceSprite(kind: SpriteKind, color?: string): string {
    return `/game-assets/piece/${kind}-${colorKey(color)}.png`;
}

/**
 * 棋子的白边和影子：SVG 滤镜，Table 里放一份，地图、规划板上的棋子用 filter="url(#…)" 引用。
 * 滤镜的粗细按引用它的那张图自己的坐标算，所以地图（一格 69 个单位）和规划板（1400 宽）各要一个
 */
export function PieceFilters() {
    return (
        <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
            <defs>
                <filter id="piece-map" x="-30%" y="-30%" width="160%" height="160%">
                    {/* 把图的不透明部分往外扩一点、涂白，垫在下面就是白边 */}
                    <feMorphology in="SourceAlpha" operator="dilate" radius="0.9" result="grow" />
                    <feFlood floodColor="#FFFFFF" floodOpacity="0.85" />
                    <feComposite in2="grow" operator="in" result="outline" />
                    {/* 影子：模糊、往右下挪一点、涂黑 */}
                    <feGaussianBlur in="SourceAlpha" stdDeviation="1.6" result="blur" />
                    <feOffset in="blur" dx="1.2" dy="2.4" result="moved" />
                    <feFlood floodColor="#000000" floodOpacity="0.6" />
                    <feComposite in2="moved" operator="in" result="shadow" />
                    <feMerge><feMergeNode in="shadow" /><feMergeNode in="outline" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
                <filter id="piece-board" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur in="SourceAlpha" stdDeviation="4" result="blur" />
                    <feOffset in="blur" dx="4" dy="7" result="moved" />
                    <feFlood floodColor="#000000" floodOpacity="0.55" />
                    <feComposite in2="moved" operator="in" result="shadow" />
                    <feMerge><feMergeNode in="shadow" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
            </defs>
        </svg>
    );
}

/** 一座建筑（用在 SVG 里）：底面中心落在 (x, y + 9 × scale) */
export function Piece({ type, color, x, y, scale = 1, look = "map" }: PieceProps) {
    const w = SPRITE_SPAN * UNIT * scale;
    const by = y + 9 * scale;
    return (
        <g className="piece" filter={`url(#piece-${look})`}>
            {/* 贴着地面的一小片影子，让棋子"站"在格子上 */}
            <ellipse cx={x + 1.5 * scale} cy={by + 0.5 * scale} rx={9 * scale} ry={3 * scale} fill="rgba(0,0,0,.45)" />
            <image href={pieceSprite(type, color)} x={x - w * SPRITE_ANCHOR.x} y={by - w * SPRITE_ANCHOR.y} width={w} height={w} />
        </g>
    );
}

/**
 * 轨道标记（学科轨、航行轨、改造轨、展示区上的木头方块，用在 SVG 里）：(x, y) 是方块的中心，r 是大约的半宽。
 * 方块在图上占 29% 宽，中心在图上 (50%, 53.7%)
 */
export function Disc({ color, x, y, r }: { color: string; x: number; y: number; r: number }) {
    const w = (2 * r) / 0.29;
    // 位置写在 transform 里（不写在 x、y 上）：换了一级时 CSS 能让它平滑地挪过去
    return (
        <image
            className="disc" href={pieceSprite("cube", color)} width={w} height={w}
            style={{ transform: `translate(${(x - w * 0.5).toFixed(1)}px, ${(y - w * 0.537).toFixed(1)}px)` }}
        />
    );
}

/** 学者：小木人（用在 SVG 里）。(x, y) 是底边中点，h 是大约的高度。小木人在图上占 46% 高 */
export function Scholar({ color, x, y, h }: { color: string; x: number; y: number; h: number }) {
    const w = h / 0.465;
    return <image className="scholar" href={pieceSprite("scholar", color)} x={x - w * SPRITE_ANCHOR.x} y={y - w * 0.73} width={w} height={w} />;
}

/**
 * 不在 SVG 里、单独摆在页面上的小棋子：一个 size × size 的方块，背景是棋子图，放大到棋子正好填满。
 * fit 是棋子在图上占的比例（宽或高里大的那个），cy 是棋子中心在图上的高度
 */
function SpriteIcon({ kind, color, size, fit, cy }: { kind: SpriteKind; color?: string; size: number; fit: number; cy: number }) {
    const s = size / fit;
    return (
        <span
            className="piece-icon" aria-hidden
            style={{
                display: "inline-block", flex: "none", width: size, height: size,
                backgroundImage: `url(${pieceSprite(kind, color)})`,
                backgroundSize: `${s}px ${s}px`,
                backgroundPosition: `${size / 2 - s * 0.5}px ${size / 2 - s * cy}px`,
                backgroundRepeat: "no-repeat",
            }}
        />
    );
}

export function ScholarIcon({ color, size = 18 }: { color: string; size?: number }) {
    return <SpriteIcon kind="scholar" color={color} size={size} fit={0.465} cy={0.498} />;
}

/**
 * 人物在派系板图上的位置（占图宽、图高的比例）：头像把这一点放在圆心。
 * 基础派系的人物大约都在 52%、50%；扩展的几个人物靠左、靠上一点，单独写
 */
const FACTION_FOCUS: Record<string, [number, number]> = {
    aristocrats: [0.45, 0.4], mechas: [0.53, 0.45], urbaneers: [0.5, 0.45], riverguards: [0.42, 0.45],
    futurists: [0.58, 0.55],
};
/** 人物大约的位置。登记的派系（民间派系）写在模块的 text.avatar 里；都没写就是 null，用默认的 52%、50% */
function ownFocus(faction: string): [number, number] | null {
    if (FACTION_FOCUS[faction] !== undefined) return FACTION_FOCUS[faction];
    const avatar = factionModule(faction as FactionId)?.text.avatar;
    return avatar === undefined ? null : [avatar.x, avatar.y];
}
function factionFocus(faction: string): [number, number] {
    return ownFocus(faction) ?? [0.52, 0.5];
}

/**
 * 派系头像（用在 SVG 里）：圆片里放派系板中间的人物，外面一圈玩家色。
 * 展示区上标"这块被谁拿了"用。裁法和下面的 FactionToken 一样
 */
export function FactionBadge({ faction, color, cx, cy, r }: { faction: string; color: string; cx: number; cy: number; r: number }) {
    const clip = useId();
    const d = 2 * r, url = factionPortrait(faction);
    const [fx, fy] = factionFocus(faction);
    const w = 2.3 * d, h = w * 352 / 520;
    return (
        <g className="faction-badge">
            <clipPath id={clip}><circle cx={cx} cy={cy} r={r} /></clipPath>
            <circle cx={cx + r * 0.08} cy={cy + r * 0.14} r={r * 1.12} fill="rgba(0,0,0,.45)" />
            <circle cx={cx} cy={cy} r={r} fill="#2A2620" />
            <image href={url} clipPath={`url(#${clip})`} x={cx - fx * w} y={cy - fy * h} width={w} height={h}
                preserveAspectRatio="none" onError={() => reportMissing(url)} />
            <circle cx={cx} cy={cy} r={r} fill="none" stroke={color} strokeWidth={r * 0.16} />
            <circle cx={cx} cy={cy} r={r * 1.08} fill="none" stroke="#FFFFFF" strokeWidth={r * 0.06} />
        </g>
    );
}

/**
 * 派系头像：从派系板的图（520 × 352）中间裁出人物，放进一个圆片里。
 * 图放大到圆片宽度的 2.3 倍，再挪到人物（大约在图的 52%、50% 处）正好在圆心
 */
export function FactionToken({ faction, name, color, size = 28 }: { faction: string; name: string; color: string; size?: number }) {
    // 自制派系的图取不到时会换成占位图：看着这个数，换了就重画
    useMissingAssets((s) => s.swapped);
    const url = factionPortrait(faction);
    // 图宽是圆片的 230%，高是 230% × 352 / 520；把人物那一点挪到圆心
    const [fx, fy] = factionFocus(faction);
    const focus = ownFocus(faction) === null ? undefined
        : { left: `${-(fx * 230 - 50)}%`, top: `${-(fy * 230 * 352 / 520 - 50)}%` };
    return (
        <span className="ftoken" style={{ width: size, height: size, ["--seat" as string]: color }} title={name}>
            <img src={url} alt={name} draggable={false} style={focus} onError={() => reportMissing(url)} />
        </span>
    );
}

/** 木头方块：回合奖励板块上标记"这块是谁的" */
export function CubeIcon({ color, size = 20 }: { color: string; size?: number }) {
    return <SpriteIcon kind="cube" color={color} size={size} fit={0.363} cy={0.537} />;
}

/** 附楼：紫色楔形块（手上还没放出去的）。附楼是中立的，谁的都一个颜色 */
export function AnnexIcon({ size = 22 }: { size?: number }) {
    return <SpriteIcon kind="annex" size={size} fit={0.32} cy={0.564} />;
}

/** 地图上建筑旁边的附楼（用在 SVG 里）：底面中心落在 (x, y)，scale 和 Piece 的一样 */
export function Annex({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
    const w = SPRITE_SPAN * UNIT * scale;
    return (
        <g className="piece annex" filter="url(#piece-map)">
            <image href={pieceSprite("annex")} x={x - w * SPRITE_ANCHOR.x} y={y - w * SPRITE_ANCHOR.y} width={w} height={w} />
        </g>
    );
}

/** 桥：一根木条 */
export function BridgeIcon({ color, size = 40 }: { color: string; size?: number }) {
    return (
        <svg width={size} height={size * 0.45} viewBox="0 0 40 18" aria-hidden className="piece-icon">
            <path d="M3 11l30-6 5 3-30 6z" fill="rgba(0,0,0,.3)" transform="translate(1 2)" />
            <path d="M2 8l30-6 5 3-30 6z" fill={shade(color, -0.25)} stroke="rgba(0,0,0,.6)" strokeWidth=".8" strokeLinejoin="round" />
            <path d="M2 8l5 3v4l-5-3z" fill={shade(color, 0.3)} stroke="rgba(0,0,0,.6)" strokeWidth=".8" strokeLinejoin="round" />
            <path d="M7 11l30-6v4L7 15z" fill={color} stroke="rgba(0,0,0,.6)" strokeWidth=".8" strokeLinejoin="round" />
        </svg>
    );
}
