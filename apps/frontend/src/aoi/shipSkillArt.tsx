// 船厂技能板块（船扩）的图：10 块，素材在 public/game-assets/shipSkill/01.webp ~ 10.webp
// 原图 343×709，这里放的是 2 倍（686×1418）。
// 开局挑牌（SetupPanel）和船厂面板上挂着的那一块（ShipPanel）都用这一张图。
import type { CSSProperties } from "react";
import type { ShipSkillId } from "@aoi/engine/aoi";

/** 一块牌的图地址 */
export function shipSkillUrl(id: ShipSkillId): string {
    return `/game-assets/shipSkill/${id}.webp`;
}

/** 一块牌的图（不传 style 时宽度撑满父元素） */
export function ShipSkillArt({ id, className, style, title }: { id: ShipSkillId; className?: string; style?: CSSProperties; title?: string }) {
    return (
        <img
            className={className === undefined ? "ship-skill-art" : `ship-skill-art ${className}`}
            style={style}
            src={shipSkillUrl(id)} alt={`船厂技能板块 ${id}`} title={title} draggable={false}
        />
    );
}
