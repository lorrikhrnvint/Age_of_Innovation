// AI 电脑开局按 BP 数据选（M9-4）：游戏服务器启动时读一次 bp-data.json。
// 文件是 tools/assets/make_bp_data.py 从 @月海 的 BP 模拟器里读出来的，不进 git，和贴图放在一起：
//  - 服务器上：每个版本的 web/game-assets/ 链到共用的贴图目录（deploy.sh），upload-assets.sh 传上去
//  - 自己电脑上：apps/frontend/public/game-assets/
// 也可以用环境变量 AOI_BP_DATA 指定。读不到（没生成、没传）就返回 null：AI 电脑开局随机选，打一条日志，别的不受影响
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildBpTable, type BpData, type BpTable } from "@aoi/bot";

/** 仓库（服务器上是这个版本）的根目录：本文件在 apps/backend/src/ 下 */
const ROOT = new URL("../../../", import.meta.url);

export const BP_DATA_FILES: readonly string[] = [
    ...(process.env.AOI_BP_DATA ? [process.env.AOI_BP_DATA] : []),
    fileURLToPath(new URL("web/game-assets/bp-data.json", ROOT)),
    fileURLToPath(new URL("apps/frontend/public/game-assets/bp-data.json", ROOT)),
];

export function loadBpTable(files: readonly string[] = BP_DATA_FILES): BpTable | null {
    const file = files.find((f) => existsSync(f));
    if (file === undefined) {
        console.log("没有 BP 数据（bp-data.json）：AI 电脑开局随机选。生成：python3 tools/assets/make_bp_data.py，再传贴图");
        return null;
    }
    try {
        const data = JSON.parse(readFileSync(file, "utf8")) as BpData;
        const { table, unknown } = buildBpTable(data);
        console.log(`BP 数据：${data.games} 局（${data.generated}），AI 电脑开局按它选`);
        if (unknown.length > 0) console.warn(`BP 数据里有对不上的名字，跳过了：${unknown.join("、")}`);
        return table;
    } catch (e) {
        console.error(`BP 数据（${file}）读不了：AI 电脑开局随机选`, e);
        return null;
    }
}
