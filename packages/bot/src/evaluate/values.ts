// 把一份资源折成分
import type { ResourceBundle } from "@aoi/engine/aoi";
import type { ResourceValues } from "./weights.js";

export function valueOf(b: ResourceBundle, v: ResourceValues): number {
    const books = Object.values(b.books ?? {}).reduce((sum: number, n) => sum + (n ?? 0), 0);
    return (b.coins ?? 0) * v.coins
        + (b.tools ?? 0) * v.tools
        + (b.scholars ?? 0) * v.scholars
        + books * v.books
        + (b.vp ?? 0) * v.vp
        + (b.spades ?? 0) * v.spades
        + (b.power ?? 0) * v.powerGain
        + (b.unlocks ?? 0) * v.unlocks;
}
