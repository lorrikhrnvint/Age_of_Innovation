// 这个文件是 scripts/gen-index.mjs 生成的，不要手改。加了、删了派系文件以后跑 npm run gen。
import type { FactionModule } from "@aoi/engine/aoi";
import bison from "./bison.js";
import lava from "./lava.js";
import reformer from "./reformer.js";

/** 这个包里的全部派系，按文件名排序 */
export const COMMUNITY_FACTIONS: readonly FactionModule[] = [bison, lava, reformer];
