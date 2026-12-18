// 调权重（M9-7）：tune.py 问"要调几个系数、哪几个的初值是拍脑袋定的"，打一行 JSON
import { TUNE_PARAMS } from "../src/index.ts";

console.log(JSON.stringify({ names: TUNE_PARAMS.map((p) => p.name), wide: TUNE_PARAMS.map((p) => p.wide === true) }));
