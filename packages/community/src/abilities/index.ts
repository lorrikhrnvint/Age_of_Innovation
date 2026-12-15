// 这个文件是 scripts/gen-index.mjs 生成的，不要手改。加了、删了能力文件以后跑 npm run gen。
// 引用这个文件，这个目录里的能力就登记进能力清单了（src/index.ts 引用了它）。
import { KIT, type AbilityFile } from "./kit.js";
import { registerAbility } from "./register.js";
import bookColorGain from "./bookColorGain.js";
import scholarExtra from "./scholarExtra.js";
import scienceDropPower from "./scienceDropPower.js";
import scienceIncomeNow from "./scienceIncomeNow.js";
import scienceShift from "./scienceShift.js";
import scienceSwap from "./scienceSwap.js";
import scienceTrade from "./scienceTrade.js";
import spadesByScience from "./spadesByScience.js";

/** 这个包里的全部能力文件交出来的能力，按文件名排序 */
export const ABILITY_FILES: readonly AbilityFile[] = [bookColorGain, scholarExtra, scienceDropPower, scienceIncomeNow, scienceShift, scienceSwap, scienceTrade, spadesByScience].map((file) => file(KIT));

for (const file of ABILITY_FILES) registerAbility(file);
