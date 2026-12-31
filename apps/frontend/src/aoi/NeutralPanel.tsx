import { LAST_ROUND, secondFinalValue, type GameState, type Seat } from "@aoi/engine/aoi";
import { TERRAIN_COLOR } from "./colors.ts";
import { SECOND_FINAL_LABEL } from "./labels.ts";
import { boardBox, mapCanvasKind, mapGeometryOf } from "./mapView.ts";
import { Art } from "./pieces.tsx";

/** 小地图（版图 1~3 人那一面）左上角印着放双人局区域计分板块的格子（底图像素） */
const SMALL_MAP_SLOT = { x: 175, y: 74.5, w: 58, h: 58.5 };

/** 这张地图上有没有放区域计分板块的格子（有的话中立派系的区域计分板块摆在地图上，不另外显示） */
export function mapHasAreaSlot(state: GameState): boolean {
    return mapCanvasKind(mapGeometryOf(state.options)) === "aoi-small";
}

/**
 * 双人局区域计分板块上的数字：第 6 轮开始以后才看得到，之前（还背面朝上）是 null。
 * 联网时服务器在第 6 轮之前根本不发这个数字；本地试玩时浏览器里有，这里也不给看
 */
export function shownArea(state: GameState): number | null {
    const neutral = state.board.neutral;
    return neutral !== null && state.round >= LAST_ROUND ? neutral.area : null;
}

/**
 * 双人局的中立派系：第 6 轮开始、区域计分板块翻开以后，在学科板下面摆出这块板块（之前不显示）。
 * 它的学科标记和学者在学科板上看得到，这里不再写说明
 */
export function NeutralPanel({ state }: { state: GameState }) {
    const area = shownArea(state);
    if (area === null || mapHasAreaSlot(state)) return null;
    return (
        <section className="supply neutral" aria-label="中立派系（双人局）">
            <h3 className="supply-title">中立派系</h3>
            <div className="areatile" title={`中立派系的区域计分板块：最大区域算 ${area} 座，终局和你们一起排名（自己不得分）`}>
                <span>区域</span>
                <b className="num">{area}</b>
            </div>
        </section>
    );
}


/**
 * 小地图上的中立派系：区域计分板块摆在地图左上角印好的格子里（叠在地图上，Table 里放在 .map-wrap 里面）。
 * 第 6 轮之前板块背面朝上，格子上还是图上印的"2 人"标记
 */
export function NeutralSlot({ state }: { state: GameState }) {
    if (state.board.neutral === null || !mapHasAreaSlot(state)) return null;
    const area = shownArea(state);
    const box = boardBox(SMALL_MAP_SLOT.x, SMALL_MAP_SLOT.y, SMALL_MAP_SLOT.w, SMALL_MAP_SLOT.h);
    if (area === null) {
        return <div className="neutral-slot neutral-slot-back" style={box} title="中立派系（双人局）的区域计分板块：第 6 轮开始时翻开" />;
    }
    return (
        <div className="neutral-slot" style={box} title={`中立派系的区域计分板块：最大区域算 ${area} 座，终局和你们一起排名（自己不得分）`}>
            <b className="num">{area}</b>
        </div>
    );
}

/**
 * 船扩可选的第 2 终局计分板（第二大链）：开局开启后一直面朝上摆在学科板下面，
 * 展示本局抽到的板块图、规则简述与当前各玩家实时进度。
 */
export function SecondFinalPanel({ state, name }: { state: GameState; name: (seat: Seat) => string }) {
    const tile = state.board.secondFinalScore ?? null;
    if (tile === null) return null;
    const info = SECOND_FINAL_LABEL[tile];
    const rows = state.players
        .map((p) => ({
            seat: p.seat,
            color: TERRAIN_COLOR[p.homeTerrain],
            value: secondFinalValue(state, p.seat, tile),
        }))
        .sort((a, b) => b.value - a.value || a.seat - b.seat);
    return (
        <section className="supply second-final" aria-label={`第 2 终局计分：${info.name}`} title={info.text}>
            <div className="second-final-art">
                <Art kind="secondFinal" id={tile} alt={`第 2 终局计分：${info.name} — ${info.text}`} />
            </div>
            <div className="second-final-body">
                <div className="second-final-head">
                    <span className="supply-title">第 2 终局计分</span>
                    <b>{info.name}</b>
                </div>
                <p className="second-final-desc">{info.short}</p>
                {rows.length > 0 && (
                    <ul className="second-final-standings">
                        {rows.map((r) => (
                            <li key={r.seat}>
                                <i className="second-final-dot" style={{ background: r.color }} aria-hidden />
                                <span>{name(r.seat)}</span>
                                <b className="num">{r.value} {info.unit}</b>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </section>
    );
}
