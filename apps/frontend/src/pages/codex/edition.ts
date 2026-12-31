// 组件图鉴上面那排"官方基础 / DIY@洛瑞 / DIY@pyc / 官方扩展 / 船扩 / 民间"：现在看的是哪一套。
// "diy" 是"DIY@洛瑞"那一套（以前叫"DIY 平衡"，记在浏览器里的名字没改），"pyc" 是"DIY@pyc"那一套
// "ships" 是船扩（Sails & Trade）：它不是官方扩展，夹在"官方扩展"和"民间"之间单独一条，点进去只看船扩的全部配件
// 记在浏览器里（localStorage），下次打开图鉴还是上次选的那套
import { create } from "zustand";

export type CodexEdition = "base" | "diy" | "pyc" | "diyPalaces" | "expansion" | "ships" | "rebuild" | "community";

export const EDITIONS: { id: CodexEdition; label: string; credit?: string; note: string }[] = [
    { id: "base", label: "官方基础", note: "基础游戏，官方规则（含派系强化包）" },
    { id: "expansion", label: "官方扩展", note: "官方基础 + 过去与未来扩展的新组件" },
    { id: "diy", label: "DIY@洛瑞", note: "派系用 DIY@洛瑞 版（以前叫“DIY 平衡”，含过去与未来的机械人、城市规划师）；创新板块，和改过的宫殿板块、能力板块、回合奖励板块、书本行动用 DIY 版；其余同官方基础" },
    { id: "pyc", label: "DIY@pyc", note: "派系用 DIY@pyc 版（《DIY官方种族修改202612》；还没做完，没做到的显示官方版）；板块和“DIY@洛瑞”那一套是同一份；其余同官方基础" },
    { id: "diyPalaces", label: "DIY 宫殿", credit: "来自@pyc", note: "出自《DIY宫殿能力板等202612》第 1 页的 21 块 DIY 宫殿板块（来自@pyc）。在开局设置里打开「DIY 宫殿」并勾选后加入本局宫殿随机池" },
    { id: "ships", label: "船扩", credit: "来自@pyc", note: "船扩（帆船与贸易，来自@pyc）的全部配件：船厂技能板块 10 块、创新板块 22~26、7 种能力板块、3 个书本行动、回合计分与终局板块、7 块回合奖励、2 种城市板块、3 个各 4 能量的公共行动。开局设置里开了「船扩」才进这一局" },
    { id: "rebuild", label: "拆城与重建", credit: "来自@pyc", note: "自制扩展《拆城与重建》（来自@pyc）的全部配件：创新板块 27~35（前哨、水路运输、科学交流、灯塔、迁都、经贸合作、三线建设、城市建设、时间旅行）、回合奖励板块 21~27（7 块）、能力板块 25~31（7 块）、书本行动 13~21（9 个）、主版图下面的 3 个公共行动。开局设置里开了「拆城与重建」才进这一局；它和船扩互斥，而且必须和过去与未来扩展一起开" },
    { id: "community", label: "民间", note: "玩家自己设计的民间派系。在开局设置里勾上的才会进随机池" },
];

const KEY = "aoi.codexEdition";

function load(): CodexEdition {
    try {
        const v = localStorage.getItem(KEY);
        if (EDITIONS.some((e) => e.id === v)) return v as CodexEdition;
    } catch { /* 隐私模式之类读不了，就用默认的 */ }
    return "base";
}

export const useCodexEdition = create<{ edition: CodexEdition }>(() => ({ edition: load() }));

export function setCodexEdition(edition: CodexEdition) {
    useCodexEdition.setState({ edition });
    try { localStorage.setItem(KEY, edition); } catch { /* 存不了也没关系 */ }
}
