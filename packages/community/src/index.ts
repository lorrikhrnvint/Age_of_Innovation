// 民间派系、DIY 宫殿与社区板块扩展的入口。引擎不认识这个包；用它的地方（后端、前端、测试）启动时调一次 registerCommunity()。
// 这个包只从 @aoi/engine/aoi 这一个入口引用引擎的东西。
import { registerFaction, registerPalace } from "@aoi/engine/aoi";
import { COMMUNITY_FACTIONS } from "./factions/index.js";
import { COMMUNITY_PALACES } from "./palaces/index.js";
import { registerRebuildTiles } from "./tiles/index.js";

/** 把这个包里的民间派系、DIY 宫殿和社区板块扩展都登记进引擎。可以重复调 */
export function registerCommunity(): void {
    for (const module of COMMUNITY_FACTIONS) registerFaction(module.def.id, module);
    for (const module of COMMUNITY_PALACES) registerPalace(module.id, module);
    registerRebuildTiles();
}

export { COMMUNITY_FACTIONS, COMMUNITY_PALACES };
export * from "./palaces/index.js";
export * from "./tiles/index.js";
export * from "./accept/index.js";
// 派系工坊（M7-2）：派系记录、能力清单、解释器
export * from "./catalog/index.js";
export * from "./record/index.js";
export * from "./bricks/index.js";
// 野牛族、熔岩族的记录（M7-3）：服务器搬家用
export * from "./builtin.js";
// 能力文件（M7-5）：工具箱、检查和加载、登记、拼派系来试（网页上传的能力用）。最后一行把 src/abilities/ 里的能力登记进能力清单
export * from "./abilities/kit.js";
export * from "./abilities/load.js";
export * from "./abilities/register.js";
export * from "./abilities/trial.js";
export * from "./abilities/help.js";
export * from "./abilities/index.js";
export * from "./overlays.js";
// 地图工坊（DIY 地图）：数据结构、校验体检、精选河道模板、BGA 风格大创随机地图生成器
export * from "./maps/index.js";
