// 四个开局变体（M7-4 清单 v2 第 4、5 项 + 武僧 + 双筑人），都是开局摆放单（引擎 M7-4 的 setup.main / late）：
//  - lateWorkshop（混沌法师）：蛇形顺序里自己不放，所有人放完以后按行动顺序放一座工坊
//  - lateUniversity（武僧）：蛇形顺序里不放工坊（规划板上的工坊留着），所有人放完以后按行动顺序放一座大学
//  - guildSwap（圣禽族）：两次里一次放工坊、一次放行会，先放哪个自己挑
//  - stackedWorkshop（双筑人）：蛇形顺序里只放 2 座（少放 1 座），所有人放完以后挑 1 格原生地形格放 2 座工坊
import type { ModulePart } from "./part.js";

export const lateWorkshop = (): ModulePart => ({
    lines: ["开局：蛇形顺序里不放工坊，所有人放完以后再放一座工坊"],
    setup: { main: [], late: ["workshop"] },
});

export const lateUniversity = (): ModulePart => ({
    lines: ["开局：蛇形顺序里不放工坊（规划板上的工坊留着），所有人放完以后再放一座大学"],
    setup: { main: [], late: ["university"] },
});

export const guildSwap = (): ModulePart => ({
    lines: ["开局：放的两座里一座是工坊、一座是行会，先放哪座自己挑"],
    setup: { main: ["workshop", "guild"] },
});

/**
 * guildStart（蝶精灵）：开局两次都放行会（规划板上的工坊留着）
 * 放置时机和开局放工坊那两圈完全一样，只是把工坊换成了行会
 */
export const guildStart = (): ModulePart => ({
    lines: ["开局：不放工坊，两座放的都换成行会（放置时机和放工坊那两圈一样，规划板上的工坊留着）"],
    setup: { main: ["guild", "guild"] },
});

export const stackedWorkshop = (): ModulePart => ({
    lines: ["开局：蛇形顺序里放 2 座工坊（少放 1 座），所有人放完以后再挑 1 格原生地形格放 2 座工坊"],
    setup: { main: ["workshop", "workshop"] },
    // 所有人都放完以后（finishSetup 的 setupDone 钩子）：选一格原生地形格，同一格放两座工坊，按两座建造算
    setupDone: (state, seat) => ({
        ...state,
        pending: [...state.pending, { id: `stacked-workshop-${seat}-${state.version}`, seat, kind: "placeBuilding", structure: "workshop", double: true }],
    }),
});
