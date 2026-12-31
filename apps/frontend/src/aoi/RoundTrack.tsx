import { FUTURIST_INCOME_ROUNDS, type GameState } from "@aoi/engine/aoi";
import { FINAL_ROUND_LABEL, FUTURIST_INCOME_LABEL, PHASE_NAME, roundScoreLabel } from "./labels.ts";
import { roundScoreAssetId } from "./assets.ts";
import type { CSSProperties } from "react";
import { boardBox, mapCanvasKind, mapGeometryOf } from "./mapView.ts";
import { Art } from "./pieces.tsx";

/**
 * 回合轨上 6 个格子在底图上的位置（底图像素），在图上量的：从上往下是第 6 轮到第 1 轮。
 * x、top 是第 6 轮那格的左上角，pitch 是上下相邻两格隔多少；终局回合计分板块盖住第 6 轮那格的右半边（从 finalX 开始）。
 * 小地图（版图另一面）的格子大一点、排得松一点
 */
const SLOTS: Record<string, { x: number; top: number; pitch: number; w: number; h: number; finalX: number; finalW: number }> = {
    "aoi-base": { x: 13.5, top: 297.5, pitch: 93.7, w: 157.5, h: 82.5, finalX: 92, finalW: 79 },
    "aoi-small": { x: 15.5, top: 301.5, pitch: 95.6, w: 159.5, h: 84, finalX: 95, finalW: 80 },
};

function slotBox(mapId: string, round: number, finalHalf = false) {
    const s = SLOTS[mapId] ?? SLOTS["aoi-base"];
    const top = s.top + (6 - round) * s.pitch;
    return finalHalf ? boardBox(s.finalX, top, s.finalW, s.h) : boardBox(s.x, top, s.w, s.h);
}

/** 未来人的收入板块（圆的）在底图上的直径（底图像素），比回合计分板块那一格矮一点 */
const INCOME_TILE = 58;

/**
 * 未来人的收入板块摆在哪：竖着对齐那一轮的格子中间，贴在格子左边、压住格子左边缘一点点。
 * 回合轨就在底图最左边，格子左边只剩一条窄边，板块会伸到地图外面一点；
 * 最多伸出去 9px（地图和左边栏之间的空隙是 10px），不压到左边栏
 */
function incomeTileBox(mapId: string, round: number): CSSProperties {
    const s = SLOTS[mapId] ?? SLOTS["aoi-base"];
    const box = boardBox(s.x - INCOME_TILE * 0.68, s.top + (6 - round) * s.pitch + (s.h - INCOME_TILE) / 2, INCOME_TILE, INCOME_TILE);
    return { ...box, left: `max(-9px, ${box.left})` };
}

/**
 * 回合轨：底图左边那一条。最上面的终局计分说明是图上画好的；
 * 6 个格子里摆上这一局的回合计分板块（每局随机，盖住图上原来的），现在是第几轮就亮哪一格。
 * 未来人（过去与未来扩展）的 3 块收入板块摆在第 2、4、6 轮那一格的左边，那一轮收入拿完就没有了。
 * 整个叠在地图上（Table 里放在 .map-wrap 里面）
 */
export function RoundTrack({ state }: { state: GameState }) {
    const finalId = state.board.finalRoundScore;
    const futurist = state.players.find((p) => p?.futurist !== undefined)?.futurist;
    const canvasId = mapCanvasKind(mapGeometryOf(state.options));
    return (
        <div className="roundtrack" aria-label="回合轨">
            <p className="roundtrack-now" style={boardBox(6, 2, 172, 34)}>
                {state.round === 0 ? (
                    <span className="roundtrack-round">开局</span>
                ) : (
                    <>
                        <span className="roundtrack-round">第 {state.round} 轮</span>
                        <span>{PHASE_NAME[state.phase]}</span>
                    </>
                )}
            </p>
            {state.board.roundScores.map((id, i) => {
                const round = i + 1;
                const label = roundScoreLabel(id, state.options);
                const text = label ? `第 ${round} 轮：${label.action}；轮末 ${label.science}` : `第 ${round} 轮的回合计分板块`;
                const cls = "roundtile" + (round === state.round ? " roundtile-now" : round < state.round ? " roundtile-past" : "");
                return (
                    <div key={round} className={cls} style={slotBox(canvasId, round)} title={text}>
                        <Art kind="roundScore" id={label ? roundScoreAssetId(state.options, id) : "back"} alt={text} />
                    </div>
                );
            })}
            {futurist?.income.map((t, i) => {
                if (t === null) return null;
                const round = FUTURIST_INCOME_ROUNDS[i];
                const text = `未来人的收入板块：第 ${round} 轮收入时多拿 ${FUTURIST_INCOME_LABEL[t].short}`;
                return (
                    <div key={round} className="roundtrack-income" style={incomeTileBox(canvasId, round)} title={text}>
                        <Art kind="token" id={FUTURIST_INCOME_LABEL[t].art} alt={text} />
                    </div>
                );
            })}
            <div className="roundtile roundtile-final" style={slotBox(canvasId, 6, true)} title={FINAL_ROUND_LABEL[finalId]}>
                <Art kind="finalRound" id={finalId} alt={FINAL_ROUND_LABEL[finalId]} />
            </div>
        </div>
    );
}
