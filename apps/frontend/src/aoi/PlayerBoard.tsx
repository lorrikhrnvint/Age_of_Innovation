import {
    BUILDINGS_TOTAL, DISCIPLINES, LAST_ROUND, MARKS_TOTAL, PLANNING_DISPLAYS, TERRAIN_WHEEL, TOOLS_PER_SPADE, addBundles, bonusTileDef, bonusTilesOf, competencyDef, extraPalaceTilesOf, palaceIncomeLevels,
    type BuildingType, type CompetencyId, type Discipline, type Move, type PlayerState, type ResourceBundle, type SetupOptions, type Terrain,
} from "@aoi/engine/aoi";
import { stashedBuildingsOf } from "@aoi/community";
import { useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatedNumber, usePrevious } from "./anim.tsx";
import { PalaceActionHotSvg, PlayContext, SpecialHot, SpecialHotSvg, UsedX, UsedXSvg, specialUsed } from "./specials.tsx";
import { TERRAIN_COLOR } from "./colors.ts";
import { assetUrl, bonusArt, competencyArt, factionArt, innovationArt, palaceArt, reportMissing } from "./assets.ts";
import { CUSTOM_BOARD } from "./customFactions.ts";
import { describeBundle, factionTitle, factionVersionTag, innovationTitle, palaceTitle } from "./describe.ts";
import { AnyBookIcon, BookIcon, CoinIcon, KeyIcon, PowerIcon, ToolIcon } from "./icons.tsx";
import { BOOK_NAME, CITY_TILE_LABEL, LIBELLAS_TILE_LABEL, competencyLabel, STRUCTURE_NAME, TERRAIN_NAME, bonusTileLabel, factionName, reasonText } from "./labels.ts";
import { AnnexIcon, Art, BridgeIcon, Disc, FactionToken, Piece, Scholar, ScholarIcon, pieceSprite } from "./pieces.tsx";

// 规划板的图是 1400 × 734 像素，7 块规划板的排法一样。下面的坐标都是在图上量的，
// 叠在图上的 SVG 用同样的坐标系（viewBox），所以图怎么缩放，棋子都摆在对的地方。
const W = 1400, H = 734;

/**
 * 每种建筑在规划板上的格子（从左到右）。建出去第 k 座，就空出第 k 格、露出下面印的收入；
 * 所以还剩 n 座时，木头建筑摆在最右边的 n 格里（和引擎 PLANNING_DISPLAYS 的说明一致）。
 * 船厂（船扩）规划板上没有印格子：它的棋子摆在船厂面板上（见 ShipPanel），每人只有 1 座
 */
type BoardBuilding = Exclude<BuildingType, "shipyard">;
const SLOTS: Record<BoardBuilding, { x: number; y: number }[]> = {
    workshop: [170, 233, 296, 358, 420, 485, 548, 610, 672].map((x) => ({ x, y: 662 })),
    guild: [127, 185, 247, 307].map((x) => ({ x, y: 556 })),
    school: [492, 580, 665].map((x) => ({ x, y: 552 })),
    university: [{ x: 583, y: 414 }],
    // 宫殿站在宫殿板块上，盖住板块上印的收入；建出去以后板块整块露出来
    palace: [{ x: 160, y: 432 }],
};
const PIECE_SCALE: Record<BoardBuilding, number> = { workshop: 1.9, guild: 2, school: 2.4, university: 2.6, palace: 2.8 };

/** 宫殿板块放在宫殿那一行的大空格里 */
const PALACE_TILE = { x: 97, y: 372, w: 265, h: 125 };
/** 规划板最右边放创新板块的 3 格，从下往上（研发的第 1、2、3 块）。格子上印着放这一格要另付几本书，板块放上去就盖住了 */
const INNOVATION_SLOTS = [526, 294, 62].map((y) => ({ x: 1137, y, w: 238, h: 145 }));
/**
 * 航行轨：第 0~3 级（左上那一列，从下往上），标记放在每级左边印奖励的小方格上（起点那格是空的）。
 * 湖泊的航行轨从 1 级开始，最下面那格是 1 级（见 trackY）；
 * 改造轨：第 0~2 级（每铲 3、2、1 个工具），同样放在每级左边的奖励格上
 */
const SAILING_X = 61;
const SAILING_Y = [238, 183, 128, 74];
const TERRAFORMING_X = 521;
const TERRAFORMING_Y = [226, 166, 106];

/**
 * 轨道上 level 级的标记摆在哪（x, y）。普通等级在规划板轨道上；
 * 超过规划板上限时（如航铲宫殿 4 级航行 / 3 级改造），放在宫殿板块右侧对应格子上
 */
function trackPos(p: PlayerState, track: "sailing" | "terraforming", level: number): { x: number; y: number } | undefined {
    const ys = track === "sailing" ? SAILING_Y : TERRAFORMING_Y;
    const start = track === "sailing" ? PLANNING_DISPLAYS[p.planning].startSailing : 0;
    const y = ys[level - start];
    if (y !== undefined) return { x: track === "sailing" ? SAILING_X : TERRAFORMING_X, y };
    if (p.palaceTile !== null && p.buildingsLeft.palace === 0) {
        // 宫殿板块图（400 × 195）以 xMidYMid meet 居中摆在 PALACE_TILE 内
        const aspect = 400 / 195;
        const w = Math.min(PALACE_TILE.w, PALACE_TILE.h * aspect), h = w / aspect;
        const x0 = PALACE_TILE.x + (PALACE_TILE.w - w) / 2, y0 = PALACE_TILE.y + (PALACE_TILE.h - h) / 2;
        if (track === "sailing" && level === 4) return { x: x0 + w * 0.692, y: y0 + h * 0.195 };
        if (track === "terraforming" && level === 3) return { x: x0 + w * 0.685, y: y0 + h * 0.61 };
    }
    return undefined;
}
/** 能量碗 I、II、III 的中心 */
const BOWLS = [{ x: 858, y: 626 }, { x: 855, y: 440 }, { x: 1036, y: 530 }];
/**
 * 派系板（图是 520 × 352，缩小到 0.865 倍）照实物摆：盖住能量区上方那块竖着的羊皮纸和右边的木头，
 * 右边缘对齐板子上的接缝（x = 1115）；左上角的派系名字和右上角印的初始资源（3 工具、15 金币）排在同一行，
 * 初始资源露在派系板右上角透明的那一块里
 */
const FACTION_AREA = { x: 665, y: 21, w: 450, h: 305 };
/**
 * 自制派系的图留下的部分：最上面一栏右边那一块（名字栏右边）不要，露出玩家板上印的初始资源，见 customFactions.ts 的 CUSTOM_BOARD。
 * 现画好的派系板这一块本来就是透明的；还没画好、先用原图的那一会儿，靠这个裁掉
 */
const FACTION_NOTCHED = (() => {
    const { x, y, w, h } = FACTION_AREA;
    const left = x + w * CUSTOM_BOARD.nameWidth, top = y + h * CUSTOM_BOARD.topStrip;
    return `${x},${y} ${left},${y} ${left},${top} ${x + w},${top} ${x + w},${y + h} ${x},${y + h}`;
})();
/**
 * 女帝（DIY）的第二块宫殿板块：压在派系板（角色板）左下角，盖住角色板那一块。
 * 图是 400 × 195，按派系板宽度的 45% 摆，底边贴着派系板的下边
 */
const SECOND_PALACE = (() => {
    const w = FACTION_AREA.w * 0.45, h = w / (400 / 195);
    return { x: FACTION_AREA.x, y: FACTION_AREA.y + FACTION_AREA.h - h, w, h };
})();

/**
 * 治安官（DIY）的地形环：规划板左上那个转盘，7 个地形的位置。
 * 家园地形在上方正中间（画得大一圈），其余按引擎的 TERRAIN_WHEEL 顺序从它开始顺时针排。
 * 圆心和半径是在 1400 × 734 的规划板图上量的
 */
const WHEEL = { x: 331, y: 197, r: 120 };
/** 某个地形在转盘上的位置：家园地形在上方，从它开始顺时针数 */
function wheelPos(home: Terrain, where: Terrain): { x: number; y: number } {
    const n = TERRAIN_WHEEL.length;
    const k = (TERRAIN_WHEEL.indexOf(where) - TERRAIN_WHEEL.indexOf(home) + n) % n;
    const a = (k * 2 * Math.PI) / n;
    return { x: WHEEL.x + WHEEL.r * Math.sin(a), y: WHEEL.y - WHEEL.r * Math.cos(a) };
}
/** 利爪族的白色能量豆现在在哪个碗（1/2/3，记在玩家的 ext.clawWhite 里；没有这个能力就是 undefined） */
function whiteBeanBowl(p: PlayerState): number | undefined {
    const raw = p.ext?.clawWhite;
    const n = typeof raw === "number" ? raw : Number(raw);
    return n === 1 || n === 2 || n === 3 ? n : undefined;
}
/** 治安官还剩几颗魔力豆、放在哪些地形上（记在玩家的 ext.sheriffBeans 里） */
function sheriffBeansOf(p: PlayerState): { where: Terrain; n: number }[] {
    const raw = p.ext?.sheriffBeans;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
    const out: { where: Terrain; n: number }[] = [];
    for (const where of TERRAIN_WHEEL) {
        const n = (raw as Record<string, number>)[where];
        if (typeof n === "number" && n > 0) out.push({ where, n });
    }
    return out;
}
/** 一颗魔力豆（紫豆）：治安官放在地形环上的标记，只是标记、不是资源 */
function Bean({ x, y, r, title }: { x: number; y: number; r: number; title: string }) {
    return (
        <g className="pboard-bean">
            <title>{title}</title>
            <ellipse cx={x + r * 0.08} cy={y + r * 0.22} rx={r} ry={r * 0.7} fill="rgba(0,0,0,.4)" />
            <ellipse cx={x} cy={y + r * 0.12} rx={r} ry={r * 0.7} fill="#4B2A72" stroke="#21102F" strokeWidth={r * 0.14} />
            <ellipse cx={x} cy={y - r * 0.1} rx={r} ry={r * 0.7} fill="#7B4DB0" stroke="#21102F" strokeWidth={r * 0.14} />
            <ellipse cx={x - r * 0.3} cy={y - r * 0.26} rx={r * 0.42} ry={r * 0.18} fill="#C9A9EC" opacity=".55" />
        </g>
    );
}
/**
 * 女巫（DIY）：升级时换下来的建筑摆在自己角色板左上那个空框里（最多 4 座，2 乘 2）。
 * 框在角色卡上是 20~185 × 152~320（卡 750 × 508），按角色板的比例换算过来
 */
const STASH_SPOTS = (() => {
    const fx = 0.027, fy = 0.30, fw = 0.22, fh = 0.33;
    const out: { x: number; y: number }[] = [];
    for (const j of [0.29, 0.72]) for (const i of [0.29, 0.72]) {
        out.push({
            x: FACTION_AREA.x + FACTION_AREA.w * (fx + fw * i),
            y: FACTION_AREA.y + FACTION_AREA.h * (fy + fh * j),
        });
    }
    return out;
})();
/** 女巫角色板上放着哪几座建筑（按工坊、行会、学校排，最多 4 座） */
function stashedOf(p: PlayerState): BuildingType[] {
    const raw = stashedBuildingsOf(p);
    const out: BuildingType[] = [];
    for (const one of ["workshop", "guild", "school"] as BuildingType[]) {
        for (let i = 0; i < (raw[one] ?? 0); i += 1) out.push(one);
    }
    return out;
}
/**
 * 护宝人（DIY）：锁进藏宝库里的东西摆在自己角色板上那个空框里。
 * 框在角色卡上是 25~185 × 95~185（卡 750 × 508），按角色板的比例换算过来
 */
const VAULT_BOX = (() => {
    const fx = 0.033, fy = 0.187, fw = 0.214, fh = 0.177;
    return {
        x: FACTION_AREA.x + FACTION_AREA.w * fx,
        y: FACTION_AREA.y + FACTION_AREA.h * fy,
        w: FACTION_AREA.w * fw,
        h: FACTION_AREA.h * fh,
    };
})();
/** 藏宝库里现在有什么（记在玩家的 ext.treasureVault 里） */
function vaultOf(p: PlayerState): { coins: number; tools: number; scholars: number; books: Partial<Record<Discipline, number>> } | null {
    const raw = p.ext?.treasureVault;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const s = raw as Record<string, unknown>;
    const num = (v: unknown) => Math.max(0, Math.floor(Number(v ?? 0) || 0));
    const booksRaw = typeof s.books === "object" && s.books !== null && !Array.isArray(s.books) ? s.books as Record<string, unknown> : {};
    const books: Partial<Record<Discipline, number>> = {};
    for (const d of DISCIPLINES) {
        const n = num(booksRaw[d]);
        if (n > 0) books[d] = n;
    }
    const out = { coins: num(s.coins), tools: num(s.tools), scholars: num(s.scholars), books };
    const total = out.coins + out.tools + out.scholars + DISCIPLINES.reduce((sum, d) => sum + (books[d] ?? 0), 0);
    return total === 0 ? null : out;
}
/** 藏宝库里有什么，写成一句话 */
function describeVault(vault: { coins: number; tools: number; scholars: number; books: Partial<Record<Discipline, number>> }): string {    const parts: string[] = [];
    if (vault.coins > 0) parts.push(`${vault.coins} 金币`);
    if (vault.tools > 0) parts.push(`${vault.tools} 工具`);
    for (const d of DISCIPLINES) {
        const n = vault.books[d] ?? 0;
        if (n > 0) parts.push(`${n} 本${BOOK_NAME[d]}书`);
    }
    if (vault.scholars > 0) parts.push(`${vault.scholars} 学者`);
    return parts.join("、");
}
/** 变形怪（DIY）：天赋的塔放在地形环上自己原生地形那一格（记在 ext.shapeshifter.terrain 里）。不是变形怪就是 null */
function shapeshifterTerrain(p: PlayerState): Terrain | null {
    const raw = p.ext?.shapeshifter;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
    const terrain = (raw as Record<string, unknown>).terrain;
    return typeof terrain === "string" && (TERRAIN_WHEEL as readonly string[]).includes(terrain) ? terrain as Terrain : null;
}

/** 地质学家（DIY）：地形环上摆了 X 片的那几种地形（记在 ext.geologist.ring 里）。不是地质学家就是空 */
function geologistRing(p: PlayerState): Terrain[] {
    const raw = p.ext?.geologist;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return [];
    const list = (raw as Record<string, unknown>).ring;
    if (!Array.isArray(list)) return [];
    return list.filter((one): one is Terrain => typeof one === "string" && (TERRAIN_WHEEL as readonly string[]).includes(one));
}

interface Props {
    p: PlayerState;
    name: string;
    isMe: boolean;
    /** 这局的开局设置：派系板的图、派系名后面写的"哪一版"、派系能力的说明都照这个派系这局用的版本来 */
    options: SetupOptions;
    /** 下一轮收入阶段拿的（PlayerList 的 nextIncome：没 pass 时不算手上这块回合奖励板块） */
    income: ResourceBundle;
    /** 收入说明里补的一句（PlayerList 的 bonusTileNote） */
    incomeNote: string;
    /** 这一轮轮末的科学奖励（PlayerList 的 roundBonus）；第 6 轮、开局时是 null */
    bonus: ResourceBundle | null;
    /** 当前是第几轮（第 6 轮没有下一轮收入，全部写 0） */
    round: number;
    /** 下一轮收入阶段拿到的帆船数（PlayerList 的 nextIncomeShips；帆船不在资源包里，要单独传） */
    ships: number;
}

/**
 * 下面的玩家板：这位玩家的规划板，派系板压在能量区上方。
 * 还没建的建筑、能量碗里的能量、航行轨和改造轨的标记、宫殿板块、研发了的创新板块摆在板子上；
 * 板子右边两栏：当前拥有（资源、板块、附楼）和供应区（还没拿到的学者、还没建的桥，蜻蜓人还没拿的专属能力板块）。
 * 分数和收入在左边的玩家卡片上
 */
export function PlayerBoard({ p, name, isMe, options, income, incomeNote, bonus, round, ships }: Props) {
    const color = TERRAIN_COLOR[p.homeTerrain];
    const bg = assetUrl("planning", p.planning);
    const notchClip = useId();
    const libellas = p.libellasTiles ?? [];
    const pieces = (Object.keys(SLOTS) as BoardBuilding[]).flatMap((b) => {
        const built = BUILDINGS_TOTAL[b] - p.buildingsLeft[b];
        return SLOTS[b].map((pos, i) => ({ b, pos, i, onBoard: i >= built }));
    });

    return (
        <section className="pboard" aria-label={`${name}的规划板`} style={{ ["--seat" as string]: color }}>
            <p className="pboard-caption">
                <FactionToken faction={p.faction} name={factionName(p.faction)} color={color} size={30} />
                <strong>{name}</strong>{isMe && <em>你</em>}
                <span>的规划板（{factionName(p.faction)}{factionVersionTag(p.faction, options)}，家园地形{TERRAIN_NAME[p.homeTerrain]}）</span>
            </p>
            {/* 规划板独占这一块（船扩的航运面板放大摆在地图和右侧学科栏之间，见 Table.tsx） */}
            <div className="pboard-pair solo">
                <svg className="pboard-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={boardSummary(p)}>
                <image href={bg} x={0} y={0} width={W} height={H} onError={() => reportMissing(bg)} />

                {p.palaceTile !== null && (
                    <g>
                        <title>{palaceTitle(p.palaceTile, options)}</title>
                        <image href={assetUrl(palaceArt(options, p.palaceTile), p.palaceTile)} {...xywh(PALACE_TILE)} preserveAspectRatio="xMidYMid meet" />
                        {specialUsed(p, palaceArt(options, p.palaceTile), p.palaceTile)
                            && <UsedXSvg kind={palaceArt(options, p.palaceTile)} id={p.palaceTile} box={PALACE_TILE} />}
                        <SpecialHotSvg p={p} kind={palaceArt(options, p.palaceTile)} id={p.palaceTile} box={PALACE_TILE} />
                        <PalaceActionHotSvg p={p} kind={palaceArt(options, p.palaceTile)} id={p.palaceTile} box={PALACE_TILE} />
                    </g>
                )}

                {p.innovations.map((tile, i) => (
                    <g key={tile}>
                        <title>{innovationTitle(tile, options)}</title>
                        <image href={assetUrl(innovationArt(options, tile), tile)} {...xywh(INNOVATION_SLOTS[i])} preserveAspectRatio="xMidYMid meet" className="pboard-innov" />
                        {specialUsed(p, innovationArt(options, tile), tile) && <UsedXSvg kind={innovationArt(options, tile)} id={tile} box={INNOVATION_SLOTS[i]} />}
                        <SpecialHotSvg p={p} kind={innovationArt(options, tile)} id={tile} box={INNOVATION_SLOTS[i]} />
                    </g>
                ))}

                <g>
                    <title>{factionTitle(p.faction, options)}</title>
                    {p.faction.startsWith("u-") ? (
                        // 自制派系：铺满这块地方（长宽比对不上时从中间裁，slice），名字栏右边那一块裁掉。阴影加在外面这一层上，不然会跟着一起被裁掉
                        <g className="pboard-faction">
                            <clipPath id={notchClip}><polygon points={FACTION_NOTCHED} /></clipPath>
                            <image href={assetUrl(factionArt(options, p.faction), p.faction)} {...xywh(FACTION_AREA)} preserveAspectRatio="xMidYMid slice" clipPath={`url(#${notchClip})`} />
                        </g>
                    ) : (
                        <image href={assetUrl(factionArt(options, p.faction), p.faction)} {...xywh(FACTION_AREA)} preserveAspectRatio="xMidYMid meet" className="pboard-faction" />
                    )}
                    {specialUsed(p, factionArt(options, p.faction), p.faction)
                        && <UsedXSvg kind={factionArt(options, p.faction)} id={p.faction} box={FACTION_AREA} />}
                    <SpecialHotSvg p={p} kind={factionArt(options, p.faction)} id={p.faction} box={FACTION_AREA} />
                </g>

                {/* 治安官（DIY）：地形环上还没用掉的魔力豆（规划板底图按 p.planning 印地形环） */}
                {sheriffBeansOf(p).map(({ where, n }) => {
                    const pos = wheelPos(p.planning, where);
                    return Array.from({ length: n }, (_, i) => (
                        <Bean
                            key={`sheriff-${where}-${i}`}
                            x={pos.x + (n > 1 ? (i - (n - 1) / 2) * 15 : 0)}
                            y={pos.y + 2}
                            r={11}
                            title={`治安官放在${TERRAIN_NAME[where]}上的魔力豆：建出宫殿 / 学校 / 大学（升级成的也算）时可以移除 1 颗，拿这种地形的东西`}
                        />
                    ));
                })}

                {/* 地质学家（DIY）：地形环上摆了 X 片的那几格画一个小叉（只是标记，不表示版图上的东西） */}
                {geologistRing(p).map((where) => {
                    const pos = wheelPos(p.planning, where);
                    return (
                        <g key={`geologist-${where}`} className="pboard-geologist-x">
                            <title>{`地质学家放在${TERRAIN_NAME[where]}上的 X 片：拿到的铲子换成在环上放 / 取 X；放满 7 个会整圈拿走`}</title>
                            <path
                                d={`M${pos.x - 7} ${pos.y - 7} L${pos.x + 7} ${pos.y + 7} M${pos.x + 7} ${pos.y - 7} L${pos.x - 7} ${pos.y + 7}`}
                                stroke="#b3261e"
                                strokeWidth={3}
                                strokeLinecap="round"
                                fill="none"
                            />
                        </g>
                    );
                })}

                {/* 变形怪（DIY）：地形环上自己的原生地形那一格放 1 座塔（底图按 p.planning 固定，换原生地形时塔会挪到新位置） */}
                {(() => {
                    const terrain = shapeshifterTerrain(p);
                    if (terrain === null) return null;
                    const pos = wheelPos(p.planning, terrain);
                    return (
                        <g className="pboard-shift-tower">
                            <title>{`变形怪的塔：现在指着${TERRAIN_NAME[terrain]}（原生地形）。八边形特殊行动：付 3 能量可以把它换成另一种原生地形`}</title>
                            <Piece type="tower" color={color} x={pos.x} y={pos.y + 4} scale={0.8} look="board" />
                        </g>
                    );
                })()}

                {/* 女巫（DIY）：升级时换下来、放在自己角色板上的建筑（最多 4 座，攒到 4 座可以换 1 个奖励） */}
                {(() => {
                    const stash = stashedOf(p);
                    if (stash.length === 0) return null;
                    const kinds = stash.reduce<Record<string, number>>((acc, one) => ({ ...acc, [one]: (acc[one] ?? 0) + 1 }), {});
                    const text = Object.entries(kinds).map(([one, n]) => `${STRUCTURE_NAME[one as BuildingType]}${n > 1 ? `×${n}` : ""}`).join("、");
                    return (
                        <g className="pboard-stash">
                            <title>{`角色板上的建筑：${text}。这些建筑不能再建出去，攒到 4 座时可以换 1 个奖励`}</title>
                            {stash.slice(0, 4).map((one, i) => (
                                <Piece key={i} type={one} color={color} x={STASH_SPOTS[i].x} y={STASH_SPOTS[i].y} scale={0.9} look="board" />
                            ))}
                        </g>
                    );
                })()}

                {/* 护宝人（DIY）：锁进藏宝库里的东西（金币、工具、书、学者都摆在角色板那个空框里） */}
                {(() => {
                    const vault = vaultOf(p);
                    if (vault === null) return null;
                    const y1 = VAULT_BOX.y + VAULT_BOX.h * 0.26, y2 = VAULT_BOX.y + VAULT_BOX.h * 0.66;
                    const books = DISCIPLINES.filter((d) => (vault.books[d] ?? 0) > 0);
                    /** 小图标后面的数量 */
                    const count = (x: number, y: number, n: number) => (
                        <text x={x + 12} y={y + 5} className="pboard-vault-count">{n}</text>
                    );
                    let x = VAULT_BOX.x + 14;
                    return (
                        <g className="pboard-vault">
                            <title>{`藏宝库：${describeVault(vault)}。跳过行动之后取回，取回时翻倍`}</title>
                            {vault.coins > 0 && (
                                <g>
                                    <circle cx={x} cy={y1} r={7} fill="#D7A538" stroke="#7A5512" strokeWidth={1.4} />
                                    <circle cx={x} cy={y1} r={4.2} fill="#E9C25A" />
                                    {count(x, y1, vault.coins)}
                                </g>
                            )}
                            {vault.coins > 0 && (x += 26)}
                            {vault.tools > 0 && (
                                <g>
                                    <path d={`M${x} ${y1 - 8}l7 3.6v7.2l-7 3.6-7-3.6v-7.2z`} fill="#E4E0D6" stroke="#6E6A60" strokeWidth={1.2} strokeLinejoin="round" />
                                    {count(x, y1, vault.tools)}
                                </g>
                            )}
                            {vault.tools > 0 && (x += 26)}
                            {vault.scholars > 0 && (
                                <g>
                                    <Scholar color={color} x={x} y={y1 + 6} h={13} />
                                    {count(x, y1, vault.scholars)}
                                </g>
                            )}
                            {books.map((d, i) => {
                                const bx = VAULT_BOX.x + 12 + i * 22;
                                return (
                                    <g key={d}>
                                        <image href={assetUrl("book", d)} x={bx - 7} y={y2 - 8} width={14} height={14} preserveAspectRatio="xMidYMid meet" />
                                        {count(bx, y2, vault.books[d] ?? 0)}
                                    </g>
                                );
                            })}
                        </g>
                    );
                })()}

                {/* 女帝（DIY）：第二块宫殿板块压在角色板左下角；宫殿建好以后它的八边形也能点（和宫殿板块上的一样，各盖各的叉） */}
                {(() => {
                    const secondPalace = extraPalaceTilesOf(p)[0];
                    if (secondPalace === undefined) return null;
                    return (
                        <g>
                            <title>{`女帝的第二块宫殿板块：${palaceTitle(secondPalace, options)}`}</title>
                            <image href={assetUrl(palaceArt(options, secondPalace), secondPalace)} {...xywh(SECOND_PALACE)} preserveAspectRatio="xMidYMid meet" />
                            {specialUsed(p, palaceArt(options, secondPalace), secondPalace)
                                && <UsedXSvg kind={palaceArt(options, secondPalace)} id={secondPalace} box={SECOND_PALACE} />}
                            <SpecialHotSvg p={p} kind={palaceArt(options, secondPalace)} id={secondPalace} box={SECOND_PALACE} />
                            <PalaceActionHotSvg p={p} kind={palaceArt(options, secondPalace)} id={secondPalace} box={SECOND_PALACE} />
                        </g>
                    );
                })()}

                {/* 两条轨道上的标记：放在每级左边那一格（升到这一级拿的奖励）上；超过上限的（如航铲宫殿满级）放在宫殿板块上 */}
                {(() => {
                    const sp = trackPos(p, "sailing", p.sailing) ?? { x: SAILING_X, y: SAILING_Y[SAILING_Y.length - 1] };
                    const tp = trackPos(p, "terraforming", p.terraforming) ?? { x: TERRAFORMING_X, y: TERRAFORMING_Y[TERRAFORMING_Y.length - 1] };
                    const tps = TOOLS_PER_SPADE[Math.min(p.terraforming, TOOLS_PER_SPADE.length - 1)];
                    return (
                        <>
                            <g>
                                <title>{`航行轨 ${p.sailing} 级`}</title>
                                <Disc color={color} x={sp.x} y={sp.y} r={19} />
                            </g>
                            <g>
                                <title>{`改造轨 ${p.terraforming} 级：每铲 ${tps} 个工具${p.terraforming >= 3 ? "（1 工具换 1 铲额外 +2 金币）" : ""}`}</title>
                                <Disc color={color} x={tp.x} y={tp.y} r={19} />
                            </g>
                        </>
                    );
                })()}
                <TrackStep p={p} color={color} track="sailing" />
                <TrackStep p={p} color={color} track="terraforming" />

                {/* 能量碗：碗里的每个紫色圆片是一个能量，旁边写数量；利爪族的白色能量豆画成白色的一颗 */}
                {p.power.map((n, k) => {
                    const white = whiteBeanBowl(p) === k + 1 && n > 0 ? n - 1 : -1;
                    return (
                    <g key={k} className="pboard-bowl">
                        <title>{`碗 ${["I", "II", "III"][k]}：${n} 个能量${white >= 0 ? "（其中 1 颗是白色能量豆）" : ""}`}</title>
                        {tokenSpots(n).map((t, i) => (
                            <g key={i}>
                                <ellipse cx={BOWLS[k].x + t.x + 1.5} cy={BOWLS[k].y + t.y + 3} rx={11} ry={10} fill="rgba(0,0,0,.4)" />
                                {i === white
                                    ? (
                                        <g className="pboard-bean-white">
                                            <circle cx={BOWLS[k].x + t.x} cy={BOWLS[k].y + t.y} r={11} fill="#F7F4EA" stroke="#2A1540" strokeWidth={2} />
                                            <circle cx={BOWLS[k].x + t.x} cy={BOWLS[k].y + t.y} r={11} fill="none" stroke="#C9C2A5" strokeWidth={1.2} />
                                        </g>
                                    )
                                    : <circle cx={BOWLS[k].x + t.x} cy={BOWLS[k].y + t.y} r={11} fill="#7B4DB0" stroke="#2A1540" strokeWidth={2} />}
                            </g>
                        ))}
                        <text x={BOWLS[k].x} y={BOWLS[k].y + 74}>{n}</text>
                    </g>
                    );
                })}

                {/* 能量变了：紫色小球沿弧线从一个碗飞到另一个碗 */}
                <PowerFlow seat={p.seat} power={p.power} />

                {/* 还没建的建筑 */}
                {/* 鼠标停在建筑上：建筑往上浮起来，露出格子上印的收入（建出这一座以后每轮多拿的） */}
                {pieces.filter((x) => x.onBoard).map(({ b, pos, i }) => {
                    const gain = PLANNING_DISPLAYS[p.planning].income[b]?.[i];
                    const gainText = gain ? describeBundle(gain) : "无";
                    const tip = b === "palace"
                        ? "建出宫殿以后，宫殿板块上的收入开始生效"
                        : gainText === "无" ? "这一格没有印收入" : `建出这一座，每轮收入 +${gainText}`;
                    return (
                        <g key={`${b}-${i}`} className="pboard-piece">
                            <title>{`${STRUCTURE_NAME[b]}（还剩 ${p.buildingsLeft[b]} 座）：${tip}`}</title>
                            <Piece type={b} color={color} x={pos.x} y={pos.y} scale={PIECE_SCALE[b]} look="board" />
                        </g>
                    );
                })}
            </svg>
            </div>

            {/* 当前拥有：手上的资源、拿到的板块、还没放出去的附楼 */}
            <div className="pboard-stack">
                <Income p={p} color={color} base={income} note={incomeNote} bonus={bonus} options={options} round={round} ships={ships} />
                <Owned p={p} color={color} options={options} />
            </div>

            {/* 供应区：还没拿到的学者、还没建的桥、帆船、贸易标记、蜻蜓人还没拿的专属能力板块 */}
            <div className="pboard-zone pboard-supply" aria-label="供应区">
                <h4 className="pboard-zone-title">供应区</h4>
                <span className="pboard-pile" title={`供应区里的学者：${p.scholarsInSupply} 个（还没拿到）`} aria-label={`供应区里的学者 ${p.scholarsInSupply} 个`}>
                    {Array.from({ length: p.scholarsInSupply }, (_, i) => <ScholarIcon key={i} color={color} size={18} />)}
                </span>
                <span className="pboard-pile" title={`还没建的桥：${p.bridges} 座`} aria-label={`还没建的桥 ${p.bridges} 座`}>
                    {Array.from({ length: p.bridges }, (_, i) => <BridgeIcon key={i} color={color} size={26} />)}
                </span>
                {/* 船扩：还没下水的帆船（开局 3 艘，和学者、桥梁一起放在供应区） */}
                {(p.ships ?? 0) > 0 && (
                    <span className="pboard-pile" title={`供应区里的帆船：${p.ships} 艘（还没下水）`} aria-label={`供应区里的帆船 ${p.ships} 艘`}>
                        {Array.from({ length: p.ships ?? 0 }, (_, i) => (
                            <img key={i} className="supply-ship" src={pieceSprite("ship", color)} alt="" draggable={false} />
                        ))}
                    </span>
                )}
                {/* 船扩：还没放到别人建筑上的贸易标记（放下一个少一个，最多 15 个） */}
                {(p.marks ?? 0) > 0 && (
                    <span
                        className="pboard-pile supply-marks"
                        title={`供应区里的贸易标记：${p.marks} 个（放到别人的建筑上做交易，一栋楼每家一个，最多 ${MARKS_TOTAL} 个）`}
                        aria-label={`供应区里的贸易标记 ${p.marks} 个`}
                    >
                        <img className="supply-mark" src={pieceSprite("mark", color)} alt="" draggable={false} />
                        <b className="supply-mark-count">×{p.marks}</b>
                    </span>
                )}
                {/* 蜻蜓人（过去与未来扩展）：还没拿的专属能力板块。每拿一块普通能力板块，再从这里选一块 */}
                {libellas.length > 0 && (
                    <span
                        className="pboard-pile supply-special"
                        title={`蜻蜓人还没拿的专属能力板块：${libellas.map((t) => LIBELLAS_TILE_LABEL[t].short).join(" / ")}。每拿一块普通能力板块，再从这里选一块`}
                        aria-label={`蜻蜓人的专属能力板块还有 ${libellas.length} 块`}
                    >
                        {libellas.map((t) => <Art key={t} kind="token" id={LIBELLAS_TILE_LABEL[t].art} alt={LIBELLAS_TILE_LABEL[t].short} />)}
                    </span>
                )}
                {p.scholarsInSupply === 0 && p.bridges === 0 && (p.ships ?? 0) === 0 && (p.marks ?? 0) === 0 && libellas.length === 0 && <span className="pboard-empty">空了</span>}
            </div>
        </section>
    );
}

/**
 * 收入：下一轮收入阶段拿的（建筑、宫殿、能力板块等；还没 pass 时不算手上这块回合奖励板块）加上这一轮轮末的科学奖励，
 * 和左边玩家卡片上的"收入"一样算。
 * 鼠标停上去看分开的两部分
 */
function Income({ p, color, base, note, bonus, options, round, ships }: {
    p: PlayerState; color: string; base: ResourceBundle; note: string; bonus: ResourceBundle | null; options: SetupOptions; round: number;
    /** 下一轮收入阶段拿到的帆船数（PlayerList 的 nextIncomeShips：还没 pass 时手上这块不算） */
    ships: number;
}) {
    const lastRound = round >= LAST_ROUND;
    const income = lastRound ? {} : bonus ? addBundles(base, bonus) : base;
    const title = lastRound
        ? "第 6 轮是最后一轮，没有下一轮收入"
        : bonus
            ? `收入 = 下一轮收入阶段拿的 ${describeBundle(base)} + 本轮轮末科学奖励 ${describeBundle(bonus)}${note}`
            : `下一轮收入阶段拿的：${describeBundle(base)}${note}`;
    // 书：四种颜色的分开写；任选颜色的（能力板块、宫殿板块、轮末科学奖励常给这种）用灰白的书。一本都没有时写"书 +0"
    const books = DISCIPLINES.filter((d) => (income.books?.[d] ?? 0) > 0);
    const anyBooks = income.books?.gray ?? 0;
    // 能力板块、回合奖励板块"工坊"（过去与未来扩展）"收入时任选学科前进 1 级"：不在资源里，单独数；第 6 轮没有下一轮收入
    const levels = lastRound ? 0 : p.competencies.reduce((sum, c) => sum + (competencyDef(c)?.incomeLevels ?? 0), 0)
        + bonusTilesOf(p).reduce((sum, t) => sum + (bonusTileDef(t, options).incomeLevels ?? 0), 0);
    // 宫殿板块 11 的 DIY 版：收入时一门学科前进 2 级（同一门）；第 6 轮没有下一轮收入
    const palaceLevels = lastRound ? 0 : palaceIncomeLevels(p, options);
    const hasExtra = (income.vp ?? 0) > 0 || levels > 0 || palaceLevels > 0 || (income.spades ?? 0) > 0 || ships > 0;
    return (
        <div className="pboard-zone pboard-income" aria-label="收入" title={title}>
            <h4 className="pboard-zone-title">收入</h4>
            <div className="income-lines">
                <div className="income-row">
                    <span title="工具"><ToolIcon size={15} /><b className="num">+{income.tools ?? 0}</b></span>
                    <span title="金币"><CoinIcon size={15} /><b className="num">+{income.coins ?? 0}</b></span>
                    <span title="学者"><ScholarIcon color={color} size={15} /><b className="num">+{income.scholars ?? 0}</b></span>
                    <span title="能量"><PowerIcon size={15} /><b className="num">+{income.power ?? 0}</b></span>
                    {books.map((d) => (
                        <span key={d} title={`${BOOK_NAME[d]}书`}><BookIcon color={d} /><b className="num">+{income.books![d]}</b></span>
                    ))}
                    {(anyBooks > 0 || books.length === 0) && (
                        <span className={anyBooks === 0 ? "income-none" : undefined} title="任选颜色的书（拿到时选颜色）">
                            <AnyBookIcon /><b className="num">+{anyBooks}</b>
                        </span>
                    )}
                </div>
                {hasExtra && (
                    <div className="income-row income-row-extra">
                        {(income.vp ?? 0) > 0 && <span title="分数"><em>分</em><b className="num">+{income.vp}</b></span>}
                        {levels > 0 && <span title="能力板块：收入时任选一门学科前进 1 级"><em>学科</em><b className="num">+{levels}</b></span>}
                        {palaceLevels > 0 && (
                            <span title={`宫殿板块：收入时一门学科前进 ${palaceLevels} 级`}><em>同一门学科</em><b className="num">+{palaceLevels}</b></span>
                        )}
                        {(income.spades ?? 0) > 0 && <span title="免费铲子（轮末科学奖励）"><em>铲</em><b className="num">+{income.spades}</b></span>}
                        {ships > 0 && (
                            <span title="收入时拿到帆船：获得时按通常规则放到码头标记相邻的水格上">
                                <img className="income-ship" src={pieceSprite("ship", color)} alt="帆船" draggable={false} /><b className="num">+{ships}</b>
                            </span>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * 当前拥有：能量碗、工具、金币、手上的学者、钥匙、四色书；回合奖励板块、能力板块、城市板块；手上的附楼。
 * 和右边的供应区（还没拿到手的）分开放
 */
function Owned({ p, color, options }: { p: PlayerState; color: string; options: SetupOptions }) {
    const ctx = useContext(PlayContext);
    // 轮到这位玩家（看的是自己的板子）时，资源旁边出现转换的小按钮（含本回合回应待决策期间）
    const conv = ctx.check !== undefined && (ctx.convertSeat ?? ctx.seat) === p.seat;
    return (
        <div className="pboard-zone pboard-owned" aria-label="当前拥有">
            <h4 className="pboard-zone-title">当前拥有</h4>
            <div className="owned-top">
                {bonusTilesOf(p).map((tile, idx) => (
                    <span
                        key={`${tile}-${idx}`}
                        className="special-host owned-bonus"
                        title={`回合奖励板块${idx > 0 ? "（额外）" : ""}：${bonusTileLabel(tile, options).text}`}
                    >
                        <Art kind={bonusArt(options, tile)} id={tile} alt={`回合奖励板块：${bonusTileLabel(tile, options).text}`} />
                        {specialUsed(p, bonusArt(options, tile), tile) && <UsedX kind={bonusArt(options, tile)} id={tile} />}
                        <SpecialHot p={p} kind={bonusArt(options, tile)} id={tile} />
                    </span>
                ))}
                <div className="owned-res">
                    <span className="owned-power" title={`能量碗 I / II / III：${p.power.join(" / ")}（碗 III 里的能量可以用）`}>
                        <PowerIcon size={20} />
                        <b className="num"><AnimatedNumber value={p.power[0]} /></b>
                        <b className="num"><AnimatedNumber value={p.power[1]} /></b>
                        <b className="num owned-power-ready"><AnimatedNumber value={p.power[2]} /></b>
                        <i>可用 {p.power[2]}</i>
                    </span>
                    {conv && <PowerConversions p={p} />}
                    {/* 工具在前、金币在后：和上面"收入"那一栏的顺序一样 */}
                    <span title="工具" className="conv-host"><ToolIcon size={20} /><b className="num"><AnimatedNumber value={p.tools} /></b>
                        {conv && <ConvChip move={{ t: "convert", conversion: "toolToCoin", times: 1 }} label="1 工具 → 1 金币" to={<CoinIcon size={12} />} hover />}
                    </span>
                    <span title="金币"><CoinIcon size={20} /><b className="num"><AnimatedNumber value={p.coins} /></b></span>
                    <span title="手上的学者" className="conv-host"><ScholarIcon color={color} size={20} /><b className="num"><AnimatedNumber value={p.scholars} /></b>
                        {conv && <ConvChip move={{ t: "convert", conversion: "scholarToTool", times: 1 }} label="1 学者 → 1 工具" to={<ToolIcon size={12} />} hover />}
                    </span>
                    <span title="城市钥匙"><KeyIcon size={20} /><b className="num"><AnimatedNumber value={p.keys} /></b></span>
                    {DISCIPLINES.map((d) => (
                        <span key={d} className={(p.books[d] === 0 ? "owned-none " : "") + "conv-host"} title={`${BOOK_NAME[d]}书`}>
                            <BookIcon color={d} /><b className="num"><AnimatedNumber value={p.books[d]} /></b>
                            {conv && p.books[d] > 0 && <ConvChip move={{ t: "convert", conversion: "bookToCoin", times: 1, color: d }} label={`1 本${BOOK_NAME[d]}书 → 1 金币`} to={<CoinIcon size={12} />} hover />}
                        </span>
                    ))}
                </div>
            </div>
            {(p.competencies.length > 0 || (Array.isArray(p.ext?.coveredCompetencies) && p.ext.coveredCompetencies.length > 0) || p.cityTiles.length > 0 || p.annexes > 0 || p.unlocks > 0) && (
                <ul className="owned-tiles" aria-label="能力板块、城市板块和附楼">
                    {p.competencies.map((c) => (
                        <li key={c} className="special-host owned-comp">
                            <Art kind={competencyArt(options, c)} id={c} alt={`能力板块：${competencyLabel(c, options).text}`} />
                            {specialUsed(p, competencyArt(options, c), c) && <UsedX kind={competencyArt(options, c)} id={c} />}
                            <SpecialHot p={p} kind={competencyArt(options, c)} id={c} />
                        </li>
                    ))}
                    {Array.isArray(p.ext?.coveredCompetencies) && (p.ext.coveredCompetencies as CompetencyId[]).map((c) => (
                        <li key={`cov-${c}`} className="owned-comp" style={{ opacity: 0.42, filter: "grayscale(0.75)" }} title={`已被盖FAV宫殿覆盖（失去收入与持续效果，但仍不可再次拿取）：${competencyLabel(c, options).text}`}>
                            <Art kind={competencyArt(options, c)} id={c} alt={`已覆盖的能力板块：${competencyLabel(c, options).text}`} />
                        </li>
                    ))}
                    {p.cityTiles.map((c, k) => (
                        <li key={`city-${k}`} className="owned-city">
                            <Art kind="cityTile" id={c} alt={`城市板块：${CITY_TILE_LABEL[c] ?? c}`} />
                        </li>
                    ))}
                    {p.annexes > 0 && (
                        <li className="pboard-pile owned-annex" title={`手上的附楼：${p.annexes} 个。点地图上自己的建筑放附楼（用一次主行动）`} aria-label={`手上的附楼 ${p.annexes} 个`}>
                            {Array.from({ length: p.annexes }, (_, i) => <AnnexIcon key={i} size={34} />)}
                        </li>
                    )}
                    {/* 解锁（过去与未来扩展）：一个一个摆出来 */}
                    {p.unlocks > 0 && (
                        <li
                            className="pboard-pile owned-unlock"
                            title={`手上的解锁：${p.unlocks} 个。轮到自己、做主行动之前，可以用 1 个拿掉一个行动格上的叉（盖着叉的行动格会亮）`}
                            aria-label={`手上的解锁 ${p.unlocks} 个`}
                        >
                            {Array.from({ length: p.unlocks }, (_, i) => <Art key={i} kind="token" id="unlock" alt="" className="owned-unlock-token" />)}
                        </li>
                    )}
                </ul>
            )}
        </div>
    );
}

/**
 * 轨道的下一格：轮到这位玩家、引擎允许推进时，下一级的奖励格上亮一个亮圈、放一个半透明的标记，点一下就推进
 */
function TrackStep({ p, color, track }: { p: PlayerState; color: string; track: "sailing" | "terraforming" }) {
    const ctx = useContext(PlayContext);
    const send = ctx.send;
    const level = track === "sailing" ? p.sailing : p.terraforming;
    const move = ctx.legal.find((m) => m.t === "advanceTrack" && m.track === track);
    const pos = trackPos(p, track, level + 1);
    if (send === undefined || ctx.seat !== p.seat || move === undefined || pos === undefined) return null;
    const display = PLANNING_DISPLAYS[p.planning];
    const cost = describeBundle(track === "sailing" ? display.sailingCost : display.terraformingCost);
    const nextTps = TOOLS_PER_SPADE[Math.min(level + 1, TOOLS_PER_SPADE.length - 1)];
    const title = track === "sailing"
        ? `推进航行轨到 ${level + 1} 级：付 ${cost}`
        : `推进改造轨到 ${level + 1} 级（每铲 ${nextTps} 个工具）：付 ${cost}`;
    const run = () => send(move);
    return (
        <g
            className="track-step" role="button" tabIndex={0} aria-label={title} onClick={run}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); run(); } }}
        >
            <title>{title}</title>
            <g className="track-step-ghost"><Disc color={color} x={pos.x} y={pos.y} r={19} /></g>
            <circle cx={pos.x} cy={pos.y} r={27} />
        </g>
    );
}

/**
 * 一个转换小按钮：点一下换一次；按住 Shift 点，换到不能再换为止。
 * hover：平时藏着，鼠标停在那个资源上才出现（工具、学者、书）
 */
function ConvChip({ move, label, from, to, hover = false, plain = false }: {
    move: Move; label: string; from?: ReactNode; to: ReactNode; hover?: boolean;
    /** 不画"→"（牺牲能量就写"牺牲"两个字） */
    plain?: boolean;
}) {
    const { check, send } = useContext(PlayContext);
    if (check === undefined || send === undefined) return null;
    const error = check(move);
    const most = () => {
        if (move.t !== "convert" && move.t !== "sacrificePower") return move;
        for (let n = 20; n > 1; n--) if (check({ ...move, times: n }) === null) return { ...move, times: n };
        return move;
    };
    const tip = error === null ? `${label}（按住 Shift 点：换到不能再换）` : `${label}：${reasonText(error)}`;
    return (
        <button
            type="button" className={hover ? "conv conv-hover" : "conv"} disabled={error !== null} title={tip} aria-label={label}
            onClick={(e) => { e.stopPropagation(); send(e.shiftKey ? most() : move); }}
        >
            {from}{!plain && <i>→</i>}{to}
        </button>
    );
}

/** 能量那一行下面：碗 III 的能量换金币、工具、学者、书，还有牺牲能量 */
function PowerConversions({ p }: { p: PlayerState }) {
    const [pickBook, setPickBook] = useState(false);
    const { check, send } = useContext(PlayContext);
    // 选书颜色的小弹层：点到别处、局面变了（能量变了）就收起
    const bookRef = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!pickBook) return;
        const close = (e: PointerEvent) => { if (!bookRef.current?.contains(e.target as Node)) setPickBook(false); };
        document.addEventListener("pointerdown", close);
        return () => document.removeEventListener("pointerdown", close);
    }, [pickBook]);
    useEffect(() => setPickBook(false), [p.power]);
    return (
        <span className="conv-row">
            <ConvChip move={{ t: "sacrificePower", times: 1 }} label="牺牲 1 次：碗 II 里 2 个能量，1 个移出游戏、1 个进碗 III" to={<em>牺牲</em>} plain />
            <ConvChip move={{ t: "convert", conversion: "power1ToCoin", times: 1 }} label="1 能量 → 1 金币" from={<em>1</em>} to={<CoinIcon size={12} />} />
            <ConvChip move={{ t: "convert", conversion: "power3ToTool", times: 1 }} label="3 能量 → 1 工具" from={<em>3</em>} to={<ToolIcon size={12} />} />
            <ConvChip move={{ t: "convert", conversion: "power5ToScholar", times: 1 }} label="5 能量 → 1 学者" from={<em>5</em>} to={<ScholarIcon color={TERRAIN_COLOR[p.homeTerrain]} size={12} />} />
            <span className="conv-book" ref={bookRef}>
                <button
                    type="button" className="conv" title="5 能量 → 1 本书（再选颜色）" aria-label="5 能量换 1 本书"
                    disabled={check?.({ t: "convert", conversion: "power5ToBook", times: 1, color: "banking" }) !== null}
                    onClick={() => setPickBook(!pickBook)}
                ><em>5</em><i>→</i><AnyBookIcon /></button>
                {pickBook && send && (
                    <span className="conv-pop" role="dialog" aria-label="换哪种颜色的书">
                        {DISCIPLINES.map((d) => (
                            <button key={d} type="button" title={`换 1 本${BOOK_NAME[d]}书`} onClick={() => { setPickBook(false); send({ t: "convert", conversion: "power5ToBook", times: 1, color: d }); }}>
                                <BookIcon color={d} />
                            </button>
                        ))}
                    </span>
                )}
            </span>
        </span>
    );
}

function xywh(r: { x: number; y: number; w: number; h: number }) {
    return { x: r.x, y: r.y, width: r.w, height: r.h };
}

/** n 个能量圆片在碗里的位置（相对碗心）：一行最多 5 个，从上往下摆，整体居中 */
function tokenSpots(n: number): { x: number; y: number }[] {
    const perRow = 5, step = 25;
    const rows = Math.ceil(n / perRow);
    return Array.from({ length: n }, (_, i) => {
        const row = Math.floor(i / perRow), inRow = Math.min(perRow, n - row * perRow);
        return { x: ((i % perRow) - (inRow - 1) / 2) * step, y: (row - (rows - 1) / 2) * step - 6 };
    });
}

/** 给读屏软件的一句话 */
function boardSummary(p: PlayerState): string {
    const left = (Object.keys(SLOTS) as BoardBuilding[]).map((b) => `${STRUCTURE_NAME[b]}剩 ${p.buildingsLeft[b]}`).join("，");
    const yard = p.buildingsLeft.shipyard === 0 ? "船厂已建" : "船厂还没建";
    return `${left}；${yard}；能量碗 ${p.power.join(" / ")}；航行 ${p.sailing} 级，改造 ${p.terraforming} 级；创新板块 ${p.innovations.length} 块`;
}

/** 一个飞着的能量球：从哪个碗到哪个碗、第几个（越往后出发越晚） */
interface Orb { from: number; to: number; k: number }

/**
 * 能量在碗之间移动的动画。比较上一次和这一次三个碗里的数量，推出大概怎么走的：
 *   碗 I 少了 n 个 → n 个球从 I 飞到 II；碗 III 多了 n 个 → n 个球从 II 飞到 III；
 *   碗 III 少了 n 个（花掉了）→ n 个球从 III 飞回 I。
 * 只是示意，不追求和规则一一对应；一次最多飞 6 个。换了查看的人不播
 */
function PowerFlow({ seat, power }: { seat: number; power: readonly [number, number, number] }) {
    const prev = usePrevious({ seat, power });
    const [flight, setFlight] = useState<{ orbs: Orb[]; key: number } | null>(null);

    useEffect(() => {
        if (!prev || prev.seat !== seat || prev.power === power) return;
        const [a0, , a2] = prev.power, [b0, , b2] = power;
        const orbs: Orb[] = [];
        const add = (from: number, to: number, n: number) => {
            for (let i = 0; i < Math.min(n, 6); i++) orbs.push({ from, to, k: orbs.length });
        };
        add(0, 1, a0 - b0);
        if (b2 > a2) add(1, 2, b2 - a2);
        if (b2 < a2) add(2, 0, a2 - b2);
        if (orbs.length === 0) return;
        setFlight({ orbs, key: performance.now() });
        // 最后一个球落地以后把它们拿掉
        const t = setTimeout(() => setFlight(null), 700 + orbs.length * 70);
        return () => clearTimeout(t);
    }, [seat, power]);

    if (flight === null) return null;
    return (
        <g className="power-flow" aria-hidden>
            {flight.orbs.map(({ from, to, k }) => {
                const a = BOWLS[from], b = BOWLS[to];
                // 弧线：中点往上抬，几个球错开一点，不叠成一个
                const mx = (a.x + b.x) / 2 + (k % 3 - 1) * 14, my = Math.min(a.y, b.y) - 110 - (k % 2) * 20;
                const path = `M${a.x} ${a.y} Q${mx} ${my} ${b.x} ${b.y}`;
                return <PowerOrb key={`${flight.key}-${k}`} path={path} delay={k * 0.07} />;
            })}
        </g>
    );
}

/** 一个能量球：放上去的时候开始沿 path 飞（SVG 自带的动画 SMIL；begin="indefinite" 表示等我们叫它开始） */
function PowerOrb({ path, delay }: { path: string; delay: number }) {
    const move = useRef<SVGAnimateMotionElement>(null);
    const fade = useRef<SVGAnimateElement>(null);
    useEffect(() => {
        move.current?.beginElementAt(delay);
        fade.current?.beginElementAt(delay);
    }, [delay]);
    return (
        <circle r={13} fill="#9A6BE0" stroke="#2A1540" strokeWidth={2} opacity={0}>
            <animateMotion ref={move} path={path} dur="0.55s" begin="indefinite" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines="0.4 0 0.2 1" />
            <animate ref={fade} attributeName="opacity" values="0;1;1;0" keyTimes="0;0.15;0.8;1" dur="0.6s" begin="indefinite" fill="freeze" />
        </circle>
    );
}
