// Node 24+ 原生 TypeScript 模块解析钩子：
// 在无 node_modules / tsx 的独立 Git Worktree 或沙盒环境中，直接将 @aoi/* 与相对 .js 导入解析到源码 .ts 文件。
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");

const ALIASES = new Map([
    ["@aoi/engine/aoi", path.join(repoRoot, "packages/engine/src/aoi/index.ts")],
    ["@aoi/community", path.join(repoRoot, "packages/community/src/index.ts")],
    ["@aoi/bot", path.join(repoRoot, "packages/bot/src/index.ts")],
]);

registerHooks({
    resolve(specifier, context, nextResolve) {
        const aliased = ALIASES.get(specifier);
        if (aliased !== undefined) {
            return { shortCircuit: true, url: pathToFileURL(aliased).href };
        }
        if (specifier.startsWith(".") && specifier.endsWith(".js") && context.parentURL?.startsWith("file:")) {
            const parentDir = path.dirname(fileURLToPath(context.parentURL));
            const tsCandidate = path.resolve(parentDir, specifier.slice(0, -3) + ".ts");
            if (existsSync(tsCandidate)) {
                return { shortCircuit: true, url: pathToFileURL(tsCandidate).href };
            }
        }
        return nextResolve(specifier, context);
    },
});
