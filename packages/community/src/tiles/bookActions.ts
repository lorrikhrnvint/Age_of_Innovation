// 拆城与重建扩展（DIY）：书本行动（编号 13 ~ 21，共 9 块）。
// 顺序必须保持固定：同种子洗牌决定性依赖登记顺序。
import {
    CONTRACT_VERSION, chronoDecision, freeWorkshopSpadesDecision, travelMarkDecision,
    type BookActionModule,
} from "@aoi/engine/aoi";

export const REBUILD_BOOK_ACTIONS: readonly BookActionModule[] = [
    {
        id: "rebuildScholarVp",
        pool: "rebuild",
        cost: 1,
        def: { perResidentScholar: { vp: 1 } },
        text: { label: "科学版图上每名常驻学者 1 分" },
    },
    {
        id: "rebuildFreeWorkshop",
        pool: "rebuild",
        cost: 1,
        def: {},
        text: { label: "免费建 1 座工坊，缺的铲子按改造等级付工具补" },
        apply(state, seat) {
            return {
                state: { ...state, pending: [...state.pending, freeWorkshopSpadesDecision(`workshop-${state.version}`, seat)] },
                events: [],
            };
        },
    },
    {
        id: "rebuildTrackVp",
        pool: "rebuild",
        cost: 2,
        def: { perTrackLevel: { sailing: { vp: 1, coins: 1 }, terraforming: { vp: 1, coins: 1 } } },
        text: { label: "每 1 级航海等级、每 1 级改造等级各 1 分、1 金币" },
    },
    {
        id: "rebuildBridgeSpade",
        pool: "rebuild",
        cost: 2,
        def: {},
        text: { label: "1 座桥和 1 把免费铲子，先做哪件自己定" },
        apply(state, seat) {
            return {
                state: { ...state, pending: [...state.pending, { id: `order-${state.version}`, seat, kind: "order", steps: ["bridge", { spade: 1 }] }] },
                events: [],
            };
        },
    },
    {
        id: "rebuildTravelPower",
        pool: "rebuild",
        cost: 2,
        def: { gain: { power: 4 } },
        text: { label: "1 个时间旅行板块（需放 1 名学者）、4 能量" },
        apply(state, seat) {
            const decision = (state.contractVersion ?? CONTRACT_VERSION) >= 106
                ? chronoDecision(`chrono-${state.version}`, seat)
                : travelMarkDecision(`travel-${state.version}`, seat);
            return {
                state: { ...state, pending: [...state.pending, decision] },
                events: [],
            };
        },
    },
    {
        id: "rebuildCoinAnnex",
        pool: "rebuild",
        cost: 2,
        def: { gain: { coins: 1 }, annexes: 1 },
        text: { label: "1 金币和 1 个侧楼" },
    },
    {
        id: "rebuildCityCopy",
        pool: "rebuild",
        cost: 3,
        def: {},
        text: { label: "选 1 张自己的城市板块，领上面的分数减 2 和它的资源（不拿钥匙）" },
        validate(state, seat) {
            return state.players[seat].cityTiles.length === 0 ? "limit-reached" : null;
        },
        apply(state, seat) {
            const p = state.players[seat];
            return {
                state: {
                    ...state,
                    pending: [...state.pending, { id: `cityCopy-${state.version}`, seat, kind: "cityTileCopy", options: [...p.cityTiles], minus: 2 }],
                },
                events: [],
            };
        },
    },
    {
        id: "rebuildToolThree",
        pool: "rebuild",
        cost: 2,
        def: { gain: { tools: 1 } },
        text: { label: "1 工具，3 门各不相同的学科各前进 1 级" },
        apply(state, seat) {
            return {
                state: { ...state, pending: [...state.pending, { id: `three-${state.version}`, seat, kind: "scienceThree", levels: 3 }] },
                events: [],
            };
        },
    },
    {
        id: "rebuildSailingSpade",
        pool: "rebuild",
        cost: 3,
        def: {},
        text: { label: "航行轨前进 1 级（照常拿奖励）和 1 把免费铲子，先做哪件自己定" },
        apply(state, seat) {
            return {
                state: { ...state, pending: [...state.pending, { id: `order-${state.version}`, seat, kind: "order", steps: [{ sailing: 1 }, { spade: 1 }] }] },
                events: [],
            };
        },
    },
];

export const REBUILD_BOOK_ACTION_IDS = REBUILD_BOOK_ACTIONS.map((m) => m.id);
