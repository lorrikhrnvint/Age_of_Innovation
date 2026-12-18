// 生成两张登记表。加了、删了文件以后跑一遍：npm run gen -w packages/community（跑测试、类型检查之前会自动跑）。
//  - src/factions/index.ts：扫 src/factions/ 里的派系文件。
//    规矩：一个派系一个文件；文件名是编号去掉开头的 "c-"（c-lava → lava.ts）；文件里 export default 一个 FactionModule。
//  - src/abilities/index.ts（M7-5）：扫 src/abilities/ 里的能力文件（.js）。
//    规矩：一项能力一个文件；文件名就是这项能力的名字（scienceSwap.js）；文件里 export default 一个函数，写法见 src/abilities/kit.ts。
//    类型检查（12-18）：能力文件默认不做类型检查（tsconfig 里 checkJs 是 false），第一行写了 // @ts-check 的才照严格模式查。
//    投稿的文件多半照模板或者让 AI 写的，没有类型注释，从它推出来的类型对不上 AbilityFile；所以登记表里一律当成 AbilityFactory，
//    交出来的东西对不对由 registerAbility 运行时查（abilityProblems），和网页上传时查的是同一套。
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../src/factions");
const names = readdirSync(dir)
    .filter((file) => file.endsWith(".ts") && file !== "index.ts")
    .map((file) => file.slice(0, -3))
    .sort();
for (const name of names) {
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name)) throw new Error(`派系文件名只能用小写字母、数字、连字符：${name}.ts`);
}
/** 文件名 → 引用时用的名字：twin-elves → twinElves */
const ident = (name) => name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());

const text = [
    "// 这个文件是 scripts/gen-index.mjs 生成的，不要手改。加了、删了派系文件以后跑 npm run gen。",
    'import type { FactionModule } from "@aoi/engine/aoi";',
    ...names.map((name) => `import ${ident(name)} from "./${name}.js";`),
    "",
    "/** 这个包里的全部派系，按文件名排序 */",
    `export const COMMUNITY_FACTIONS: readonly FactionModule[] = [${names.map(ident).join(", ")}];`,
    "",
].join("\n");

/** 内容变了才写（没变就不动文件，免得每次跑测试都改一下修改时间） */
function write(target, content, what) {
    if (existsSync(target) && readFileSync(target, "utf8") === content) return;
    writeFileSync(target, content);
    console.log(`登记表已更新：${what}`);
}
write(join(dir, "index.ts"), text, `${names.length} 个派系`);

// ---------- 能力文件 ----------

const abilityDir = join(dirname(fileURLToPath(import.meta.url)), "../src/abilities");
const abilities = readdirSync(abilityDir)
    .filter((file) => file.endsWith(".js"))
    .map((file) => file.slice(0, -3))
    .sort();
for (const name of abilities) {
    if (!/^[a-z][A-Za-z0-9]{1,39}$/.test(name)) throw new Error(`能力文件名要用小写字母开头，只用字母和数字：${name}.js`);
}
const abilityText = [
    "// 这个文件是 scripts/gen-index.mjs 生成的，不要手改。加了、删了能力文件以后跑 npm run gen。",
    "// 引用这个文件，这个目录里的能力就登记进能力清单了（src/index.ts 引用了它）。",
    'import { KIT, type AbilityFile, type Kit } from "./kit.js";',
    'import { registerAbility } from "./register.js";',
    ...abilities.map((name) => `import ${name} from "./${name}.js";`),
    "",
    "/**",
    " * 能力文件 export default 的那个函数。文件是 JS，有的没写类型注释（投稿的多半没写），推出来的类型对不上，这里一律当成这个类型。",
    " * 交出来的东西对不对，下面 registerAbility 运行时会查",
    " */",
    "type AbilityFactory = (kit: Kit) => AbilityFile;",
    `const FACTORIES = [${abilities.join(", ")}] as unknown as readonly AbilityFactory[];`,
    "",
    "/** 这个包里的全部能力文件交出来的能力，按文件名排序 */",
    "export const ABILITY_FILES: readonly AbilityFile[] = FACTORIES.map((file) => file(KIT));",
    "",
    "for (const file of ABILITY_FILES) registerAbility(file);",
    "",
].join("\n");
write(join(abilityDir, "index.ts"), abilityText, `${abilities.length} 个能力文件`);
