// 导航栏上的几项。加一页、改顺序、改名字都在这里改。
// soon：还没做好的页面，导航栏上灰着、点不了
import type { Route } from "./router.ts";

export interface NavItem {
    label: string;
    route: Route;
    /** 现在在哪一页时这一项算"选中" */
    active: Route["name"][];
    soon?: boolean;
}

export const NAV_ITEMS: NavItem[] = [
    { label: "首页", route: { name: "home" }, active: ["home", "room"] },
    { label: "热局重放", route: { name: "hotGames" }, active: ["hotGames"] },
    { label: "数据统计", route: { name: "stats" }, active: ["stats"] },
    { label: "组件图鉴", route: { name: "codex", category: null, item: null }, active: ["codex"] },
    { label: "规则速查", route: { name: "rules", book: null, page: null }, active: ["rules"] },
    { label: "创意工坊", route: { name: "workshop" }, active: ["workshop"] },
    { label: "本地试玩", route: { name: "local" }, active: ["local"] },
    { label: "BP 模拟器", route: { name: "bp" }, active: ["bp"] },
];
