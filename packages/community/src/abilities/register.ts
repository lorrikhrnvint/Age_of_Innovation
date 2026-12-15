// 把一个能力文件交出来的能力登记进能力清单（M7-5）：清单里多一项（表单、服务器的校验照它来），代码进积木表。
// 仓库里的文件由 index.ts（scripts/gen-index.mjs 生成）在这个包被引用时登记；网页上试跑的能力在上传的人的浏览器里登记（第 4 步）。
import { addBrick } from "../bricks/index.js";
import { addCatalogItem } from "../catalog/index.js";
import type { AbilityFile } from "./kit.js";
import { abilityProblems } from "./load.js";

/** 登记一项能力。不合格（load.ts 的 abilityProblems）、和清单里原来写的项重名都会抛错 */
export function registerAbility(file: AbilityFile): void {
    const problems = abilityProblems(file);
    if (problems.length > 0) throw new Error(`能力文件“${String((file as { key?: unknown } | null)?.key)}”不合格：${problems.join("；")}`);
    const { brick, category, ...item } = file;
    addCatalogItem({ kind: "code", group: "ability", ...item }, category);
    addBrick(file.key, brick);
}
