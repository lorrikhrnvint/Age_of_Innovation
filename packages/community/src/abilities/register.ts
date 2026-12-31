// 把一个能力文件交出来的能力登记进能力清单（M7-5）：清单里多一项（表单、服务器的校验照它来），代码进积木表。
// 仓库里的文件由 index.ts（scripts/gen-index.mjs 生成）在这个包被引用时登记。
// 网页上试跑的能力（第 4 步）在上传的人自己的浏览器里登记，带"试跑"的标记：
//  - 名字不能和清单里已有的（v0~v2 的、仓库里能力文件的）一样；同一个试跑的名字再登记一次是换新版
//  - 可以拿掉（unregisterAbility）；仓库里的拿不掉
//  - 服务器上没有这回事：服务器只引用仓库里的文件，记录里写了试跑的名字它不认识，会拒绝
import { addBrick, removeBrick } from "../bricks/index.js";
import { addCatalogItem, catalogItem, removeCatalogItem } from "../catalog/index.js";
import type { AbilityFile } from "./kit.js";
import { abilityProblems } from "./load.js";

/** 现在登记着的试跑能力的名字 */
const TRIAL = new Set<string>();

/**
 * 登记一项能力。不合格（load.ts 的 abilityProblems）、和清单里原来写的项重名都会抛错。
 * trial：这是网页上试跑的能力，和清单里已有的（不是试跑的）重名也抛错
 */
export function registerAbility(file: AbilityFile, options: { trial?: boolean } = {}): void {
    const problems = abilityProblems(file);
    if (problems.length > 0) throw new Error(`能力文件“${String((file as { key?: unknown } | null)?.key)}”不合格：${problems.join("；")}`);
    const trial = options.trial === true;
    if (trial && catalogItem(file.key) !== undefined && !TRIAL.has(file.key)) throw new Error(`清单里已经有“${file.key}”这一项，试跑的能力要换一个名字`);
    const { brick, category, ...item } = file;
    addCatalogItem({ kind: "code", group: category === "opening" ? "opening" : "ability", ...item }, category);
    addBrick(file.key, brick);
    if (trial) TRIAL.add(file.key);
    else TRIAL.delete(file.key);
}

/** 把一项试跑的能力拿掉。不是试跑的（清单里原来的、仓库里的）不动，返回 false */
export function unregisterAbility(key: string): boolean {
    if (!TRIAL.has(key)) return false;
    removeCatalogItem(key);
    removeBrick(key);
    TRIAL.delete(key);
    return true;
}

/** 这一项是不是试跑的能力（表单上带"试跑"的标记，用了它的派系不能存到服务器上） */
export const isTrialAbility = (key: string): boolean => TRIAL.has(key);

/** 现在登记着哪些试跑的能力（按名字排） */
export const trialAbilityKeys = (): string[] => [...TRIAL].sort();
