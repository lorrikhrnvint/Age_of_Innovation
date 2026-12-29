// 船厂面板（船扩"帆船与贸易"）：开局就在桌面上，贴在每位玩家的规划板左边、和规划板一样高。
// 图里已经画好了四块：左边 0~15 的箱子轨、上半部分的船运提示（6 项箱子兑换）、
// 中间木色的船厂技能板块放置区、下面橙色的"船只移动"特殊行动。
// 这一版做的是第二部分：把图上印的 6 项兑换做成真能点的按钮（叠在每一格上，用百分比定位）。
//
// 图的原尺寸 827 × 2102。下面两列三行的格子在图上量的（像素），换算成占图宽 / 图高的百分比：
//   兑换表外框：x 178 ~ 777，y 656 ~ 1006；两列以 x = 512 分开，三行各 116 高
//   图上第 1 行左边是 6 箱、右边是 12 箱；第 2 行 4 箱 / 5 箱；第 3 行 2 箱 / 3 箱
//
// 图的地址直接写：素材目录里的图都是 webp，这一张是原样的 png，没走 assets.ts 的 assetUrl。
import { useContext } from "react";
import {
    SHIP_EXCHANGES, SHIP_MOVE_SOURCE, SHIP_SKILL_SOURCE, shipSkillDef, shipSteps,
    type Move, type PlayerState, type RuleError, type ShipOption, type ShipSkillId,
} from "@aoi/engine/aoi";
import { PlayContext, type PlayCtx } from "./specials.tsx";
import { assetUrl, reportMissing } from "./assets.ts";
import { TERRAIN_COLOR } from "./colors.ts";
import { pieceSprite } from "./pieces.tsx";
import { reasonText } from "./labels.ts";
import { ShipSkillArt } from "./shipSkillArt.tsx";

const PANEL_URL = "/game-assets/board/shipsPanel.png";
const PANEL_W = 827, PANEL_H = 2102;

/** 兑换表外框（图上的像素） */
const TABLE = { x0: 178, x1: 777, y0: 656, y1: 1006 };
/** 图上印的两列分界线在 x=512，比正中（477.5）偏右，左列会宽出一截；按钮按正中平分，六块一样宽 */
const COL_MID = (TABLE.x0 + TABLE.x1) / 2;
const ROWS = 3;

/** 一格在上面用百分比写好的区域（左、上、宽、高，都是 0~1） */
interface Hot {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** 兑换表里第 col 列（0 左 1 右）、第 row 行（0~2）那一格，四周各留一点边，别压到格线 */
function cell(col: 0 | 1, row: number): Hot {
    const x0 = col === 0 ? TABLE.x0 : COL_MID;
    const x1 = col === 0 ? COL_MID : TABLE.x1;
    const rowH = (TABLE.y1 - TABLE.y0) / ROWS;
    const y0 = TABLE.y0 + row * rowH;
    const pad = 6;
    return {
        left: (x0 + pad) / PANEL_W,
        top: (y0 + pad) / PANEL_H,
        width: (x1 - x0 - pad * 2) / PANEL_W,
        height: (rowH - pad * 2) / PANEL_H,
    };
}

/** 6 项各自在图上的哪一格 */
const SPOTS: Record<ShipOption, Hot> = {
    1: cell(0, 2), // 2 箱 → 4 点能量
    2: cell(1, 2), // 3 箱 → 1 工具 + 1 门学科前进 1 级
    3: cell(0, 1), // 4 箱 → 拿掉一处船只移动上的叉（81 版起不再给帆船，新图上这一格也只画了带叉的八边形）
    4: cell(1, 1), // 5 箱 → 1 把铲子 + 1 本书
    5: cell(0, 0), // 6 箱 → 1 学者 + 6 金币
    6: cell(1, 0), // 12 箱 → 1 块能力板块
};

/** 6 项按面板上从上到下、从左到右的顺序排（只是渲染顺序，跟按钮位置无关） */
const SHIP_ORDER: ShipOption[] = [5, 6, 4, 3, 1, 2];

/**
 * 80 版及更早的存档里，第 3 项（4 箱）还是二选一：拿 1 艘帆船、拿掉船厂面板下方那个叉。
 * 这一格拆成左右两半各一个热区（只在老存档里出现；81 版起整格只有一个热区）
 */
function halfCell(side: "ship" | "clearX"): Hot {
    const full = SPOTS[3];
    return side === "ship"
        ? { ...full, width: full.width / 2 }
        : { ...full, left: full.left + full.width / 2, width: full.width / 2 };
}

/**
 * 左边那条箱子轨：16 格，最上面是 15、最下面是 0。下面是每格中心的图上 y（在图上量的）：
 * 15 在 90，之后每格往下约 127.6，最后两格有点挤，所以是实测值不是公式算的
 */
const TRACK_Y = [90, 217.5, 344.5, 472.5, 600.5, 728, 855, 983, 1109.5, 1238.5, 1364.5, 1495.5, 1620, 1754.5, 1875.5, 2004];
/** 木块中心摆在这一列（图上的 x）：摆在这一格箱子的正中间（格子从左数 25~165） */
const TRACK_X = 92;
/**
 * 大小照规划板上航行轨 / 改造轨那颗标记来：那颗标记其实也是这张木头方块图（pieces.tsx 的 Disc 把整张图缩到
 * 2r/0.29，r=19，所以方块本体宽 38、高 47 个图上像素），占板高的 47/734 ≈ 6.4%。
 * 面板和规划板一样高，所以木块本体也要占面板高的 6.4%：2102 × 6.4% ≈ 134 图上像素。
 * 方块本体在整张图里占 0.36 高、0.29 宽 → 134 / 0.36 ≈ 374
 */
const CUBE_SIZE = 374;
const CUBE_IN_IMAGE = { x: 0.498, y: 0.535 };

/** 箱子是 c 个时，木块摆在哪一格（15 在最上面，所以用 15 - c 查表） */
function cubeAt(c: number) {
    const n = Math.max(0, Math.min(15, c));
    const y = TRACK_Y[15 - n];
    return {
        left: `${((TRACK_X - CUBE_IN_IMAGE.x * CUBE_SIZE) / PANEL_W) * 100}%`,
        top: `${((y - CUBE_IN_IMAGE.y * CUBE_SIZE) / PANEL_H) * 100}%`,
        width: `${(CUBE_SIZE / PANEL_W) * 100}%`,
        height: `${(CUBE_SIZE / PANEL_H) * 100}%`,
    };
}

/** 百分比写到 style 里 */
function box(h: Hot) {
    return {
        left: `${h.left * 100}%`,
        top: `${h.top * 100}%`,
        width: `${h.width * 100}%`,
        height: `${h.height * 100}%`,
    };
}

/**
 * 船坞棋子：摆在面板中间右边那一大块空着的木纹区里（图上 x 410~775、y 1035~1745 是空白的技能板块放置区），
 * 居中摆，别压到左边的深蓝条和箱子轨。
 *
 * 多大？照规划板上的建筑棋子来：规划板是 1400 个单位宽，大学棋子 131、宫殿（要塞）141，
 * 也就是占板宽 9.4% / 10.1%。面板宽是规划板宽的 827/2102 ÷ 1400/734 ≈ 20.6%，
 * 所以同一个棋子摆到面板上，要占面板宽的 9.4% / 20.6% ≈ 45% —— 图上 827 × 45% ≈ 375。
 * 这样它在屏幕上和大学、要塞那两个棋子一样大（实测都是 65 上下 px）。
 * 木纹区宽 365，所以取 340，左右各留一点，不贴边框。
 *
 * 船坞的图现在和官方棋子一样是 256×256 的画布（船坞只占中间 187 宽、底边 y=198，比大学 156 略大一圈，
 * 因为地图上 156 看着偏小，按 120% 放大过，见 assets 里的 recanvas），
 * 所以图要比棋子大一圈：340 ÷ (187/256) ≈ 465，再按船坞在画布上的中心（50%, 44%）对准面板上的位置。
 */
const DOCK_CENTER = { x: 292, y: 1430 };
/** 船坞未建时摆在左边深蓝区（x 185~405）的白色船坞剪影上；建到地图上以后移走，露出底下剪影 */
const DOCK_SIZE = Math.round(215 / (187 / 256));
/** 船坞在 256 画布上的中心（量各色船坞图的内容包围盒：x 恒为 50%，底边 198、高约 170 → y 约 44%） */
const DOCK_ANCHOR = { x: 0.5, y: 0.44 };

function dockBox() {
    const size = DOCK_SIZE;
    const cx = DOCK_CENTER.x;
    const cy = DOCK_CENTER.y;
    return box({
        left: (cx - size * DOCK_ANCHOR.x) / PANEL_W,
        top: (cy - size * DOCK_ANCHOR.y) / PANEL_H,
        width: size / PANEL_W,
        height: size / PANEL_H,
    });
}

/**
 * 船厂技能板块放置区：图上 x 410~775、y 1035~1745 的那块空木纹。
 * 牌的图是 343×709（比 365×710 略窄一圈），按高度撑满、左右居中，四周留一点边。
 */
const TILE_AREA = { x0: 410, x1: 775, y0: 1035, y1: 1745 };
const TILE_INSET = 6;

function tileBox(): Hot {
    const w = TILE_AREA.x1 - TILE_AREA.x0 - TILE_INSET * 2;
    const h = TILE_AREA.y1 - TILE_AREA.y0 - TILE_INSET * 2;
    // 牌的比例 343:709，宽高都得装进去，取能装下的那个（这里宽度先到顶，高度还剩一点点）
    const width = Math.min(w, (h * 343) / 709);
    const height = (width * 709) / 343;
    return {
        left: (TILE_AREA.x0 + TILE_INSET + (w - width) / 2) / PANEL_W,
        top: (TILE_AREA.y0 + TILE_INSET + (h - height) / 2) / PANEL_H,
        width: width / PANEL_W,
        height: height / PANEL_H,
    };
}

/**
 * 牌上的特殊行动热区：牌最上面那个橙色八边形徽章。
 * 按 10 块牌的原图（343×709）实测外框定位：
 *   - 01 / 06 / 07 / 08：八边形中心在 y = 25.1%
 *   - 02 / 03 / 04 / 05 / 09 / 10：八边形中心在 y = 20.4%
 * 横向中心统一在 x = 50.2%，正八边形宽度占牌宽 76.4%（高度按 343/709 折算为 37.0%）。
 * 规则：只有造了船厂才能做，占一个主行动，每个大轮一次（过去与未来扩展下用过后可花解锁拿掉叉）。
 */
const TILE_RATIO = 343 / 709;
const SKILL_BADGE_LOW = new Set<ShipSkillId>(["01", "06", "07", "08"]);
const SKILL_BADGE_W = 0.764;
const SKILL_BADGE_H = SKILL_BADGE_W * TILE_RATIO;
const SKILL_OCT_POINTS = "29.3,3 70.7,3 97,29.3 97,70.7 70.7,97 29.3,97 3,70.7 3,29.3";

function badgeBox(id: ShipSkillId): Hot {
    const t = tileBox();
    const cx = 0.502;
    const cy = SKILL_BADGE_LOW.has(id) ? 0.251 : 0.204;
    return {
        left: t.left + t.width * (cx - SKILL_BADGE_W / 2),
        top: t.top + t.height * (cy - SKILL_BADGE_H / 2),
        width: t.width * SKILL_BADGE_W,
        height: t.height * SKILL_BADGE_H,
    };
}

function skillXBox(id: ShipSkillId) {
    const b = badgeBox(id);
    const side = b.width * PANEL_W * 0.68;
    return {
        left: `${(b.left + b.width / 2) * 100}%`,
        top: `${(b.top + b.height / 2) * 100}%`,
        width: `${(side / PANEL_W) * 100}%`,
        height: `${(side / PANEL_H) * 100}%`,
        transform: "translate(-50%, -50%)",
    };
}

/** 船厂技能板块特殊行动的状态（桌面八边形热区与手机端侧栏共用） */
function shipSkillActionState(p: PlayerState | undefined, ctx: PlayCtx) {
    const def = shipSkillDef(p);
    if (p === undefined || def === undefined || p.shipSkill === undefined) return null;
    const move: Move = { t: "specialAction", source: SHIP_SKILL_SOURCE };
    // 注意不能写 ctx.check?.(move) ?? "no-ship-skill"：validateMove 返回 null 表示可执行，?? 会把 null 误判成错误
    const error: RuleError | null = ctx.check ? ctx.check(move) : "no-ship-skill";
    const built = p.buildingsLeft.shipyard === 0;
    const used = (p.specialsUsed ?? []).includes(SHIP_SKILL_SOURCE);
    const unlock = used
        ? ctx.legal.find((m) => m.t === "unlock" && m.space.kind === "special" && m.space.source === SHIP_SKILL_SOURCE)
        : undefined;
    const canUse = error === null;
    const canUnlock = !canUse && unlock !== undefined;
    const clickable = canUse || canUnlock;
    const why = canUse ? null
        : !built ? "还没有船厂：先把行会升级成船厂（4 工具 6 金币）"
            : used ? "这一轮已经做过了"
                : error === "wrong-phase" ? "版图上还没有码头或沿河船厂，无法获得帆船"
                    : error === "limit-reached" ? "版图上的帆船已满（或供应堆无船），无法再获得新帆船"
                        : error === "insufficient-resources" ? (def.dropLevels !== undefined ? `没有哪门学科够降 ${def.dropLevels} 级` : "手上的资源（工具、金币、学者、书）不够")
                            : error === "action-taken" ? "这一轮已经做过一次特殊行动了"
                                : reasonText(error);
    const actionText = def.text.split("；")[0];
    const tip = canUnlock
        ? `${actionText}（本轮已用）：点一下花 1 个解锁拿掉叉，这回合就能再做`
        : why === null
            ? `${actionText}（占主行动，每轮一次；点一下执行）`
            : `${actionText} —— ${why}`;
    return { def, move, unlock, built, used, canUse, canUnlock, clickable, why, actionText, tip };
}

export function ShipPanel({ p, compact = false, ownerName }: { p?: PlayerState; compact?: boolean; ownerName?: string }) {
    const ctx = useContext(PlayContext);
    const mine = p !== undefined && ctx.seat === p.seat && ctx.send !== undefined && ctx.check !== undefined;
    // 81 版及更早的存档：第 3 项还列得出 pick（拿船 / 拿船厂那个叉），那一格要按老的左右两半画
    const legacy = mine && ctx.legal.some((m) => m.t === "shipExchange" && m.option === 3 && m.pick !== undefined);
    const boxes = p?.boxes ?? 0;
    const def = shipSkillDef(p);
    const skillUsed = p !== undefined && (p.specialsUsed ?? []).includes(SHIP_SKILL_SOURCE);
    const moveUsed = p !== undefined && (p.specialsUsed ?? []).includes(SHIP_MOVE_SOURCE);
    return (
        <div className="ships-dock-card">
            <div className={compact ? "ships-panel ships-panel-compact" : "ships-panel"} aria-label="船厂面板（帆船与贸易）">
                <img
                    className="ships-panel-img"
                    src={PANEL_URL}
                    alt="船厂面板：左边 0 到 15 的箱子轨、上半部分 6 项箱子兑换、中间船厂技能板块放置区、下面船只移动特殊行动"
                    draggable={false}
                    onError={(event) => {
                        reportMissing(PANEL_URL);
                        // 图没放进去时不要把桌面撑坏：整块收起来，留一句话
                        event.currentTarget.parentElement?.classList.add("ships-panel-missing");
                    }}
                />
                {/* 船厂技能板块：开局挑的那一块挂在木纹区里（牌上不写字，只看图）；牌上的特殊行动只有造了船厂才能做 */}
                {p?.shipSkill !== undefined && def !== undefined && (
                    <>
                        <ShipSkillArt id={p.shipSkill} className="ships-skill-tile" style={box(tileBox())} title={def.text} />
                        {skillUsed && (
                            <img
                                className="ship-move-x" src={assetUrl("marker", "x")} alt="本轮已用"
                                title="船厂技能板块上的特殊行动这一轮已经做过了" draggable={false}
                                style={skillXBox(p.shipSkill)}
                            />
                        )}
                        {mine && <ShipSkillHot p={p} />}
                    </>
                )}
                {/* 左边那条箱子轨：木块摆在"现在有几箱"那一格上（0 ~ 15） */}
                {p !== undefined && (
                    <img
                        className="ships-cube" style={cubeAt(boxes)} src={pieceSprite("cube", TERRAIN_COLOR[p.homeTerrain])}
                        alt={`箱子 ${boxes}（0 到 15）`} title={`箱子 ${boxes}（0 到 15）`} draggable={false}
                    />
                )}
                {/* 轨道顶上的小牌：写上现在有几箱（数字 + 前面的"箱子"两个字），木块压住的数字看不清时看这里 */}
                {p !== undefined && (
                    <span className="ships-count" title={`箱子 ${boxes}（0 到 15）`}>
                        <i>箱子</i><b>{boxes}</b>
                    </span>
                )}
                {/* 船坞棋子：未建时摆在左边深蓝区的白色船坞剪影上（4 工具 6 金币上方）；升到地图上以后从面板移走 */}
                {p !== undefined && p.buildingsLeft.shipyard > 0 && (
                    <img
                        className="ships-dock" style={dockBox()} src={pieceSprite("shipyard", TERRAIN_COLOR[p.homeTerrain])}
                        alt="未建的船厂" title="船厂（还剩 1 座）：把沿河行会升级成船厂（4 工具 6 金币，算 3 点能量），建成后触发右边技能板块 1x 奖励并解锁特殊行动"
                    />
                )}
                {mine && SHIP_ORDER.filter((option) => !(legacy && option === 3)).map((option) => (
                    <ShipHot key={option} option={option} p={p!} check={ctx.check!} send={ctx.send!} />
                ))}
                {/* 81 版及更早的存档：第 3 项还是二选一，左半边拿帆船、右半边拿掉船厂那个叉 */}
                {mine && legacy && (
                    <>
                        <ShipPickHot side="ship" check={ctx.check!} send={ctx.send!} />
                        <ShipPickHot side="clearX" check={ctx.check!} send={ctx.send!} />
                    </>
                )}
                {mine && <ShipMoveHot p={p!} />}
                {moveUsed && (
                    <img
                        className="ship-move-x" src={assetUrl("marker", "x")} alt="本轮已用"
                        title="船只移动这一轮已经做过了（可以在下一回合主行动前用 4 箱兑换拿掉这个叉）" draggable={false}
                        style={X_BOX}
                    />
                )}
            </div>
            {p !== undefined && <ShipMobileMeta p={p} ownerName={ownerName} mine={mine} />}
        </div>
    );
}

/** 竖屏手机端显示的侧边信息栏（桌面端与横屏/平板隐藏）：弥补触屏无悬停提示的问题，展示状态、技能说明与快捷操作 */
function ShipMobileMeta({ p, ownerName, mine }: { p: PlayerState; ownerName?: string; mine: boolean }) {
    const ctx = useContext(PlayContext);
    const skill = shipSkillActionState(p, ctx);
    const built = p.buildingsLeft.shipyard === 0;
    const boxes = p.boxes ?? 0;
    const shipsOnMap = Object.keys(p.shipPos ?? {}).length;
    const moveActive = mine && ctx.legal.some((m) => m.t === "shipMoveEnd");
    const moveCan = mine && (moveActive || ctx.legal.some((m) => m.t === "shipMoveStart" || m.t === "shipMove"));
    const moveUsed = (p.specialsUsed ?? []).includes(SHIP_MOVE_SOURCE);
    const moveUnlock = mine && moveUsed
        ? ctx.legal.find((m) => m.t === "unlock" && m.space.kind === "special" && m.space.source === SHIP_MOVE_SOURCE)
        : undefined;
    return (
        <div className="ships-mobile-meta" aria-label="航运面板信息">
            <div className="ships-mm-head">
                <strong>{ownerName ? `${ownerName} · 航运面板` : "航运面板"}</strong>
                <span className="ships-mm-stats">
                    <span>箱子 <b className="num">{boxes}</b>/15</span>
                    <span>船厂 <b>{built ? "已建" : "未建"}</b></span>
                    <span>海上船 <b className="num">{shipsOnMap}</b></span>
                </span>
            </div>
            {skill !== null && (
                <div className="ships-mm-sec">
                    <div className="ships-mm-label">
                        <span>船厂技能板块 {skill.def.id}</span>
                        {skill.used && <em>本轮已用</em>}
                    </div>
                    <ul className="ships-mm-rules">
                        {skill.def.text.split("；").map((line, i) => <li key={i}>{line}</li>)}
                    </ul>
                    {mine && (
                        skill.clickable ? (
                            <button
                                type="button"
                                className="btn btn-primary ships-mm-btn"
                                onClick={() => {
                                    if (skill.canUnlock && skill.unlock !== undefined) ctx.send?.(skill.unlock);
                                    else if (skill.canUse) ctx.send?.(skill.move);
                                }}
                            >
                                {skill.canUnlock ? "花 1 解锁拿掉叉" : "执行技能特殊行动"}
                            </button>
                        ) : (
                            <p className="ships-mm-why">{skill.why}</p>
                        )
                    )}
                </div>
            )}
            {mine && (
                <div className="ships-mm-sec">
                    {moveCan ? (
                        <button
                            type="button"
                            className="btn ships-mm-btn"
                            onClick={() => {
                                if (moveActive) ctx.send?.({ t: "shipMoveEnd" });
                                else ctx.pickShipMove?.();
                            }}
                        >
                            {moveActive ? "结束船只移动" : `船只移动（航行 ${shipSteps(p, false)} 格）`}
                        </button>
                    ) : moveUnlock !== undefined ? (
                        <button
                            type="button"
                            className="btn btn-primary ships-mm-btn"
                            onClick={() => ctx.send?.(moveUnlock)}
                        >
                            花 1 解锁拿掉船只移动的叉
                        </button>
                    ) : (
                        <p className="ships-mm-why">
                            {moveUsed ? "船只移动本轮已用（可用 4 箱或 1 解锁拿掉叉）" : "船只移动：主行动已用完"}
                        </p>
                    )}
                </div>
            )}
            <p className="ships-mm-hint">点击左侧面板可直接兑换箱子、触发技能或移动帆船</p>
        </div>
    );
}

/**
 * 船厂技能板块上的特殊行动（牌最上面那个橙色八边形）：能做时亮起脉冲金边，点按有按下反馈并直接执行；
 * 本轮已用且手上有解锁（过去与未来扩展）时，直接点按可花 1 个解锁拿掉叉。
 */
function ShipSkillHot({ p }: { p: PlayerState }) {
    const ctx = useContext(PlayContext);
    const skill = shipSkillActionState(p, ctx);
    if (skill === null || p.shipSkill === undefined) return null;
    const cls = skill.canUse
        ? "ship-skill-hot ship-skill-hot-ready"
        : skill.canUnlock
            ? "ship-skill-hot ship-skill-hot-unlock"
            : skill.used
                ? "ship-skill-hot ship-skill-hot-off ship-skill-hot-used"
                : "ship-skill-hot ship-skill-hot-off";
    return (
        <button
            type="button"
            className={cls}
            style={box(badgeBox(p.shipSkill))}
            title={skill.tip}
            aria-label={skill.tip}
            disabled={!skill.clickable}
            onClick={(e) => {
                e.stopPropagation();
                if (skill.canUnlock && skill.unlock !== undefined) ctx.send?.(skill.unlock);
                else if (skill.canUse) ctx.send?.(skill.move);
            }}
        >
            <svg className="ship-skill-oct" viewBox="0 0 100 100" aria-hidden="true">
                <polygon points={SKILL_OCT_POINTS} />
            </svg>
        </button>
    );
}

/**
 * 面板最下面那条橙色区域（图上 y 1755~2090）：船厂的特殊行动"船只移动"。
 * 点一下打开行动列表的"船只移动"（先选哪艘船、再选挪到哪）；正在挪的时候变成"结束船只移动"。
 * 规则：橙色八边形特殊行动，占掉这个回合的主行动，每个大轮只能做一次（叉一轮清一次）；
 * 版图上一艘船都没有也能点（点完直接结束）。它和创新板块 25 那块、额外公共行动条 4 能量那格是
 * 三个不同的按钮，各有各的叉、互不阻挡——同一个大轮里换到自己下个回合可以再做另一处。
 *
 * 这一条不做任何看得见的框：橙色区和上面的"船只移动"几个字是图上印好的，
 * 只盖一块透明的热区在那儿，鼠标停上去才亮一点（说明写在 title 里）。
 * 热区左边从 x=178 起——左边那根箱子轨占到 x=165，橙色带原本横跨到 x=20，
 * 以前会把箱子轨最下面两格压在下面，点轨道变成点这个行动。
 */
const ORANGE_BAND = { left: 20, right: 807, top: 1755, bottom: 2090 };
const MOVE_SPOT: Hot = {
    left: 178 / PANEL_W,
    top: ORANGE_BAND.top / PANEL_H,
    width: (ORANGE_BAND.right - 178) / PANEL_W,
    height: (ORANGE_BAND.bottom - ORANGE_BAND.top) / PANEL_H,
};

function ShipMoveHot({ p }: { p: PlayerState }) {
    const ctx = useContext(PlayContext);
    const active = ctx.legal.some((m) => m.t === "shipMoveEnd");
    const start = ctx.legal.some((m) => m.t === "shipMoveStart");
    const can = active || start || ctx.legal.some((m) => m.t === "shipMove");
    const ships = Object.keys(p.shipPos ?? {}).length;
    // 这一轮已经做过这个八边形了：面板下方盖一个叉（拿掉的方法：4 箱兑换或花 1 个解锁标记直接点击）
    const used = p.specialsUsed.includes(SHIP_MOVE_SOURCE);
    const unlock = used
        ? ctx.legal.find((m) => m.t === "unlock" && m.space.kind === "special" && m.space.source === SHIP_MOVE_SOURCE)
        : undefined;
    const canUnlock = !can && unlock !== undefined;
    const clickable = can || canUnlock;
    // 不要求先造好船厂：造不造船厂都能做这一次船只移动（船厂只影响牌上的特殊行动）
    const title = active
        ? "结束船只移动：停在别人建筑上的船换成本人的贸易标记"
        : canUnlock
            ? "船只移动（本轮已用）：点一下花 1 个解锁拿掉叉，这回合就能再做"
            : can
                ? `船只移动（占这个回合的主行动，每个大轮一次）：挪自己在地图上的帆船${ships > 0 ? `（现在地图上 ${ships} 艘）` : "（现在地图上一艘都没有，点下去直接结束也行）"}；每艘最多挪 ${shipSteps(p, false)} 格，可以付 1 点能量多挪 1 格`
                : used
                    ? "船只移动：这一轮已经做过了（4 箱或 1 解锁可以拿掉这个叉）"
                    : "船只移动：这个回合的主行动已经用掉了，等下一个回合";
    const cls = can
        ? "ship-move-hot"
        : canUnlock
            ? "ship-move-hot ship-move-hot-unlock"
            : "ship-move-hot ship-move-hot-off";
    return (
        <button
            type="button" className={cls} style={box(MOVE_SPOT)}
            title={title} aria-label={title} disabled={!clickable}
            onClick={(e) => {
                e.stopPropagation();
                if (canUnlock && unlock !== undefined) {
                    ctx.send?.(unlock);
                } else if (active) {
                    ctx.send?.({ t: "shipMoveEnd" });
                } else {
                    // 点一下先发 shipMoveStart（占掉这个回合的主行动、盖船厂这块的叉），再打开行动列表一艘一艘挪
                    ctx.pickShipMove?.();
                }
            }}
        />
    );
}

/** 盖在面板下方橙色区中间的那个叉：橙色带高的一半左右，居中在整条橙色带上（不受热区左边界影响） */
const X_SIDE = (ORANGE_BAND.bottom - ORANGE_BAND.top) * 0.5;
const X_BOX = {
    left: `${(((ORANGE_BAND.left + ORANGE_BAND.right) / 2) / PANEL_W) * 100}%`,
    top: `${((((ORANGE_BAND.top + ORANGE_BAND.bottom) / 2)) / PANEL_H) * 100}%`,
    width: `${(X_SIDE / PANEL_W) * 100}%`,
    height: `${(X_SIDE / PANEL_H) * 100}%`,
    transform: "translate(-50%, -50%)",
};

/**
 * 80 版及更早的存档：第 3 项（4 箱）其中一种做法。左边拿 1 艘帆船（接着去码头旁边的河里选一格下水），
 * 右边拿掉船厂面板下方"船只移动"上的叉。做不了的时候鼠标停上去说为什么
 */
function ShipPickHot({ side, check, send }: {
    side: "ship" | "clearX";
    check: (move: Move) => RuleError | null;
    send: (move: Move) => void;
}) {
    const move: Move = { t: "shipExchange", option: 3, pick: side };
    const error = check(move);
    const what = side === "ship" ? "拿 1 艘帆船（去码头旁边的河里下水）" : "拿掉船只移动上的叉";
    const reason = error === null ? null
        // 引擎对"这个做法现在做不了"只回 bad-move，这里换成看得懂的话
        : error === "bad-move"
            ? side === "ship" ? "现在拿不到帆船（供应堆里没有船，或者还没有码头、码头旁边没有河格）" : "船只移动这一轮还没做过，没有叉可拿"
            : reasonText(error);
    const tip = reason === null
        ? `船厂兑换第 3 项（4 箱）${side === "ship" ? "左半边" : "右半边"}：${what}（不占用主行动，每回合一次）`
        : `船厂兑换第 3 项（4 箱）：${what} —— ${reason}`;
    return (
        <button
            type="button" className={error === null ? "ship-hot ship-hot-half" : "ship-hot ship-hot-half ship-hot-off"} style={box(halfCell(side))}
            title={tip} aria-label={tip} disabled={error !== null}
            onClick={(e) => { e.stopPropagation(); send(move); }}
        />
    );
}

/** 一格兑换按钮：能换就点一下换了；不能换就变暗，鼠标停上去说为什么 */function ShipHot({ option, p, check, send }: {
    option: ShipOption; p: PlayerState;
    check: (move: Move) => RuleError | null;
    send: (move: Move) => void;
}) {
    const def = SHIP_EXCHANGES[option];
    // 第 3 项（4 箱）81 版起不再给帆船、也不写 pick：点下去排一个决策，让玩家挑拿掉哪一处"船只移动"上的叉
    const move: Move = { t: "shipExchange", option };
    const error = check(move);
    const title = `船厂兑换：${def.boxes} 箱 → ${def.text}`;
    const tip = error === null
        ? option === 3
            ? `${title}（船厂面板下方那块 / 回合奖励「船只+移动」/ 25 号创新板块，哪一处戴着叉就能拿哪一处；额外公共行动那格 4 能量的拿不掉。主行动前使用，每回合一次）`
            : option === 4
                ? `${title}（主行动前使用，每回合一次；使用这把铲子直接消耗本回合主行动）`
                : `${title}（主行动前使用，不占用主行动，每回合一次）`
        : `${title}：${reasonText(error)}（现在 ${p.boxes ?? 0} 箱）`;
    return (
        <button
            type="button" className={error === null ? "ship-hot" : "ship-hot ship-hot-off"} style={box(SPOTS[option])}
            title={tip} aria-label={tip} disabled={error !== null}
            onClick={(e) => { e.stopPropagation(); send(move); }}
        />
    );
}
