// 评测脚本读 BP 数据（M9-4）：apps/frontend/public/game-assets/bp-data.json（tools/assets/make_bp_data.py 生成的，不进 git）。
// 读到了就登记 onePlyBp、turnAheadBp、turnAheadPlusBp（开局按 BP 选的 AI 电脑）；读不到就不登记，用到它时会报"没有叫 onePlyBp 的电脑"
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildBpTable, nnBaseBp, nnBp, onePlyBp, registerPlayer, turnAheadBp, turnAheadPlusBp, turnAheadProBp, type BpData } from "../src/index.ts";

export const BP_FILE = fileURLToPath(new URL("../../../apps/frontend/public/game-assets/bp-data.json", import.meta.url));

export function registerBpPlayers(): boolean {
    if (!existsSync(BP_FILE)) return false;
    const { table } = buildBpTable(JSON.parse(readFileSync(BP_FILE, "utf8")) as BpData);
    registerPlayer(onePlyBp(table));
    registerPlayer(turnAheadBp(table));
    registerPlayer(turnAheadPlusBp(table));
    registerPlayer(turnAheadProBp(table));
    registerPlayer(nnBp(table));
    registerPlayer(nnBaseBp(table));
    return true;
}
