// 《DIY宫殿能力板等202612》第 1 页 DIY 宫殿（基础/触发/修正类 12 块）：
// #22 出城、#23 桥PASS、#24 女巫、#25 D信、#26 D PASS、#27 铲D、#28 流萤、#29 白建、#31 兑换、#33 边D、#35 钥匙、#36 吸魔
import {
    DISCIPLINES, SCIENCE_INCOME, SCIENCE_INCOME_LEVEL, addBundles, advanceScience, canBuildHere, gainResources, geometryOf, isBorder, occupiedError, structuresOn,
    type Decision, type GameEvent, type GameState, type PalaceModule, type ResourceBundle,
} from "@aoi/engine/aoi";

/** #22 出城宫殿：收入 4 能量；每建立 1 个城市额外得 5 分、2 金币、1 学者 */
export const PALACE_22_CITY: PalaceModule = {
    id: 22,
    def: { id: 22 },
    income: { power: 4 },
    text: {
        name: "出城宫殿",
        effect: "每建立 1 个城市额外获得 5 分、2 金币、1 学者",
    },
    afterMove(state, seat, { events }) {
        let next = state;
        const out: GameEvent[] = [];
        for (const e of events) {
            if (e.type !== "cityFounded" || e.seat !== seat) continue;
            const p = next.players[seat];
            const scholars = p.scholarsInSupply > 0 ? 1 : 0;
            const delta: ResourceBundle = { vp: 5, coins: 2, ...(scholars > 0 ? { scholars } : {}) };
            const gained = gainResources(p, delta);
            next = { ...next, players: next.players.map((q) => (q.seat === seat ? gained.player : q)) };
            out.push({ type: "resources", seat, delta, reason: "palaceBonus" });
        }
        return { state: next, events: out };
    },
};

/** #23 桥PASS宫殿：收入 6 能量；pass 时，版图上自己每有 1 座两端都有建筑（任意玩家）的桥得 3 分 */
export const PALACE_23_BRIDGE_PASS: PalaceModule = {
    id: 23,
    def: { id: 23 },
    income: { power: 6 },
    text: {
        name: "桥PASS宫殿",
        effect: "pass 时，版图上每有 1 座两端都有建筑的桥（任意玩家的建筑都算）得 3 分",
    },
    passVp(state, seat) {
        const count = state.bridges.filter(
            (b) => b.owner === seat && state.hexes[b.a]?.structure !== null && state.hexes[b.b]?.structure !== null,
        ).length;
        return count * 3;
    },
};

/** #24 女巫宫殿：收入任选 1 门学科前进 2 级；特殊行动：空降 1 个工坊至任意空家园地形格 */
export const PALACE_24_WITCH: PalaceModule = {
    id: 24,
    def: { id: 24, incomeLevels: 2 },
    income: {},
    text: {
        name: "女巫宫殿",
        effect: "收入：任选一门学科前进 2 级；特殊行动：空降 1 个工坊至你的任意空家园地形格",
        spot: { x: 0.751, y: 0.492, d: 0.361 },
    },
    special: {
        canUse(state, seat) {
            const p = state.players[seat];
            if (p.buildingsLeft.workshop <= 0) return false;
            return Object.keys(state.hexes).some((hex) =>
                state.hexes[hex].terrain === p.homeTerrain
                && occupiedError(state, seat, hex) === null
                && canBuildHere(state, p, hex, "workshop"));
        },
        apply(state, seat, id) {
            const decision: Decision = { id, seat, kind: "placeBuilding", structure: "workshop" };
            return { state: { ...state, pending: [decision, ...state.pending] }, events: [] };
        },
    },
};

/** #25 D信宫殿：建宫殿免费升 1 级航行轨；每建造 1 个工坊得 2 能量、任选 1 学科前进 1 级 */
export const PALACE_25_WORKSHOP_SCIENCE: PalaceModule = {
    id: 25,
    def: { id: 25, freeSailing: 1 },
    income: {},
    text: {
        name: "D信宫殿",
        effect: "建宫殿时免费提升 1 级航行轨；每当你建造工坊时，获得 2 能量、任选 1 门学科前进 1 级",
    },
    afterMove(state, seat, { before, events }) {
        if (before.phase === "setup") return { state, events: [] };
        let next = state;
        const out: GameEvent[] = [];
        const added: Decision[] = [];
        for (const [i, e] of events.entries()) {
            if (e.type !== "built" || e.seat !== seat || e.structure !== "workshop") continue;
            const gained = gainResources(next.players[seat], { power: 2 });
            next = { ...next, players: next.players.map((q) => (q.seat === seat ? gained.player : q)) };
            out.push({ type: "resources", seat, delta: { power: 2 }, reason: "palaceAction" });
            added.push({ id: `palace-${state.version}-25-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }
        if (added.length === 0) return { state: next, events: out };
        return { state: { ...next, pending: [...added, ...next.pending] }, events: out };
    },
};

/** #26 D PASS宫殿：收入 8 能量；pass 时每有 1 个工坊得 1 分 */
export const PALACE_26_WORKSHOP_PASS: PalaceModule = {
    id: 26,
    def: { id: 26, pass: { building: "workshop", vp: 1 } },
    income: { power: 8 },
    text: {
        name: "D PASS宫殿",
        effect: "pass 时，每有 1 个工坊得 1 分",
    },
};

/** #27 铲D宫殿：收入 2 能量；特殊行动：先得 1 铲，再免费建 1 工坊（可在不同格） */
export const PALACE_27_SPADE_WORKSHOP: PalaceModule = {
    id: 27,
    def: { id: 27 },
    income: { power: 2 },
    text: {
        name: "铲D宫殿",
        effect: "特殊行动：先获得 1 铲，再免费建造 1 个工坊（可以在不同的格子）",
        spot: { x: 0.756, y: 0.49, d: 0.361 },
    },
    special: {
        apply(state, seat, id) {
            const decision: Decision = { id, seat, kind: "spades", spades: 1, canBuild: true, freeWorkshop: true };
            return { state: { ...state, pending: [decision, ...state.pending] }, events: [] };
        },
    },
};

/** #28 流萤宫殿：建宫殿得 2 书并空降 1 工坊至任意空家园地形格；每建造 1 个行会得 1 铲（行动阶段铲子） */
export const PALACE_28_FIREFLY: PalaceModule = {
    id: 28,
    def: { id: 28, bonus: { books: { gray: 2 } } },
    income: {},
    text: {
        name: "流萤宫殿",
        effect: "建宫殿时获得 2 本任选颜色的书并空降 1 个工坊至任意空家园地形格；每当你建造行会时，获得 1 把行动阶段铲子",
    },
    onBuilt(state, seat, id) {
        const decision: Decision = { id: `${id}-workshop`, seat, kind: "placeBuilding", structure: "workshop" };
        return { state: { ...state, pending: [decision, ...state.pending] }, events: [] };
    },
    afterMove(state, seat, { events }) {
        if (state.phase !== "actions") return { state, events: [] };
        const added: Decision[] = [];
        for (const [i, e] of events.entries()) {
            if (!("seat" in e) || e.seat !== seat) continue;
            const isGuild = (e.type === "upgraded" && e.to === "guild")
                || (e.type === "downgraded" && e.to === "guild")
                || (e.type === "built" && e.structure === "guild");
            if (!isGuild) continue;
            added.push({ id: `palace-${state.version}-28-${i}`, seat, kind: "spades", spades: 1, canBuild: true });
        }
        if (added.length === 0) return { state, events: [] };
        return { state: { ...state, pending: [...added, ...state.pending] }, events: [] };
    },
};

/** #29 白建宫殿：特殊行动：获得 1 铲、1 任选书；pass 时版图上自己每有 1 个中立建筑得 2 分 */
export const PALACE_29_NEUTRAL: PalaceModule = {
    id: 29,
    def: { id: 29, special: { gain: { books: { gray: 1 } }, spades: 1 } },
    income: {},
    text: {
        name: "白建宫殿",
        effect: "特殊行动：获得 1 铲、1 本任选颜色的书；pass 时，版图上每有 1 个自己的中立建筑得 2 分",
        spot: { x: 0.228, y: 0.495, d: 0.364 },
    },
    passVp(state, seat) {
        const count = Object.values(state.hexes)
            .flatMap((h) => structuresOn(h))
            .filter((s) => s.owner === seat && s.neutral).length;
        return count * 2;
    },
};

/** #31 兑换宫殿：建宫殿得 2 解锁；每次执行书本行动得 5 能量，每次执行能量行动得 1 任选书 */
export const PALACE_31_EXCHANGE: PalaceModule = {
    id: 31,
    def: { id: 31, bonus: { unlocks: 2 } },
    income: {},
    text: {
        name: "兑换宫殿",
        effect: "建宫殿时获得 2 个解锁标记；每次执行书本行动时获得 5 能量；每次执行能量行动时获得 1 本任选颜色的书",
    },
    afterMove(state, seat, { actor, move }) {
        if (actor !== seat) return { state, events: [] };
        if (move.t === "bookAction") {
            const gained = gainResources(state.players[seat], { power: 5 });
            return {
                state: { ...state, players: state.players.map((q) => (q.seat === seat ? gained.player : q)) },
                events: [{ type: "resources", seat, delta: { power: 5 }, reason: "palaceAction" }],
            };
        }
        if (move.t === "powerAction") {
            const delta: ResourceBundle = { books: { gray: 1 } };
            const gained = gainResources(state.players[seat], delta);
            const decision: Decision = { id: `palace-${state.version}-31-book`, seat, kind: "bookColor", count: 1 };
            return {
                state: {
                    ...state,
                    players: state.players.map((q) => (q.seat === seat ? gained.player : q)),
                    pending: [decision, ...state.pending],
                },
                events: [{ type: "resources", seat, delta, reason: "palaceAction" }],
            };
        }
        return { state, events: [] };
    },
};

/** #33 边D宫殿：收入 2 能量、2 金币；边缘格建工坊少花 1 铲（最低 0 铲，不算使用铲子）并得 3 分 */
export const PALACE_33_BORDER_WORKSHOP: PalaceModule = {
    id: 33,
    def: { id: 33, action: { action: "borderWorkshop", vp: 3 } },
    income: { power: 2, coins: 2 },
    text: {
        name: "边D宫殿",
        effect: "建造边缘格工坊时少花 1 铲（至多降至 0 铲，减免的 1 铲不算使用铲子）并得 3 分；免费铲子建边缘格工坊时需求同样减 1；若通过此方式少花铲子，必须立即在此处建造工坊",
    },
    modify: {
        buildSpadeDiscount(base, { state, hex, build }) {
            return build && isBorder(geometryOf(state), hex) ? base + 1 : base;
        },
    },
};

/** #35 钥匙宫殿：收入阶段学科板（9 级+）收入翻倍；建宫殿得 1 钥匙（不计城市计分项）、2 书、4 学科各 +2 级 */
export const PALACE_35_KEY: PalaceModule = {
    id: 35,
    def: { id: 35 },
    income: {},
    text: {
        name: "钥匙宫殿",
        effect: "收入阶段你在学科板上获得的收入翻倍（9 级及以上）；建宫殿时获得 1 把钥匙（不计算关于城市的计分项）、2 本任选颜色的书、4 门学科各前进 2 级",
    },
    extraIncome(player) {
        let extra: ResourceBundle = {};
        for (const d of DISCIPLINES) {
            if (player.science[d] >= SCIENCE_INCOME_LEVEL) extra = addBundles(extra, SCIENCE_INCOME[d]);
        }
        return extra;
    },
    onBuilt(state, seat, id) {
        const p = state.players[seat];
        const books: ResourceBundle = { books: { gray: 2 } };
        const gained = gainResources({ ...p, keys: p.keys + 1 }, books);
        const bookDecision: Decision = { id: `${id}-books`, seat, kind: "bookColor", count: 2 };
        let after: GameState = {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? gained.player : q)),
            pending: [bookDecision, ...state.pending],
        };
        const events: GameEvent[] = [
            { type: "palace", seat, text: "获得 1 把钥匙（不计城市计分项）" },
            { type: "resources", seat, delta: books, reason: "palaceBonus" },
        ];
        for (const d of DISCIPLINES) {
            const adv = advanceScience(after, seat, d, 2);
            after = adv.state;
            events.push(...adv.events);
        }
        return { state: after, events };
    },
    afterMove(state, seat, { events }) {
        // 收入阶段中途升到 9 级补发的学科收入（science.ts 的 lateIncome）也要翻倍
        if (state.phase !== "income" || state.turn === null) return { state, events: [] };
        let next = state;
        const out: GameEvent[] = [];
        for (const e of events) {
            if (e.type !== "resources" || e.seat !== seat || e.reason !== "scienceIncome") continue;
            const gained = gainResources(next.players[seat], e.delta);
            next = { ...next, players: next.players.map((q) => (q.seat === seat ? gained.player : q)) };
            out.push({ type: "resources", seat, delta: e.delta, reason: "palaceBonus" });
        }
        return { state: next, events: out };
    },
};

/** #36 吸魔宫殿：建宫殿得 2 铲、10 分；吸能按 2 格范围（桥两边算 1 步）总能量值计算，且少扣 2 分 */
export const PALACE_36_LEECH: PalaceModule = {
    id: 36,
    def: { id: 36, bonus: { vp: 10 }, buildSpades: 2 },
    income: {},
    text: {
        name: "吸魔宫殿",
        effect: "建宫殿时获得 2 铲与 10 分；通过建筑吸能时按 2 格范围内全部自己建筑算总能量值（桥不算 1 步，桥两边的建筑算 1 步相邻），吸能比常规少扣 2 分（吸 3 扣 0，吸 4 扣 1…）",
    },
    modify: {
        leechParams(base) {
            return { range: Math.max(base.range, 2), discount: base.discount + 2 };
        },
    },
};
