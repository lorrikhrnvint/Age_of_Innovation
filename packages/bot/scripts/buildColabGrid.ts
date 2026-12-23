// 将 colabGridAoiValue.ts 连同引擎、AoI-Value 权重、DraftNet/PlacementNet 权重及 BP 表一键打包为 Colab 自包含单文件
// 运行：npm run build-colab-grid -w packages/bot
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const req = createRequire(import.meta.url);
const esbuild = req("esbuild");

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.resolve(here, "./colabGridAoiValue.ts");
const outDir = path.resolve(here, "../runs/aoi-value-colab");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, "aoi_value_grid_colab.mjs");

esbuild.buildSync({
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile: outFile,
    banner: {
        js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);',
    },
});

const sizeMb = (fs.statSync(outFile).size / (1024 * 1024)).toFixed(2);
console.log(`✅ Colab 自包含高并发寻优包已生成：${outFile} (${sizeMb} MB)`);
console.log(`📓 配套 Colab Notebook：${path.resolve(here, "../train/colab_grid_aoi_value.ipynb")}`);
