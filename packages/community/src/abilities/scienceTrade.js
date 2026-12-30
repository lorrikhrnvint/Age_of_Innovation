// @ts-check
// 能力文件：行动：学科降级，换……（一个派系可以选好几次，每一次是行动菜单里单独的一个行动）。
// 元素祭司（《DIY种族202612_1.pdf》第 4 页）：作为一个主要行动，你可以下降 1 个学科的 6 级来将 1 个工坊升级为公会，
// 或者下降 4 个学科各 1 级来提升 1 级航海科技。
//  - 怎么降：一门学科降几级（选降哪一门），或者四门学科各降几级
//  - 换什么：一份"效果"（资源、附楼、学科、免费铲子、能力板块），外加三样：免费把自己的一座工坊升成行会、航行轨免费前进、改造轨免费前进
//  - 工坊升行会：不付工具和金币；别的和普通升级一样（邻居吸能、回合计分板块的分、可能组成城市），用的是引擎现成的决定。
//    版图上没有自己的工坊、或者规划板上没有行会了，这个行动不能做
//  - 轨道前进：不付学者和金币，那一格印的奖励照常拿。轨道到顶了，这个行动不能做
//  - 默认算主行动；可以填成自由行动、每轮最多几次
//  - 不占派系板上的八边形
// 同一个派系选几次时，"怎么降、降几级"不能一样（行动的名字照它起：scienceTradeOne6、scienceTradeEach1）。

/** @typedef {import("@aoi/engine/aoi").Discipline} Discipline */
/** @typedef {import("@aoi/engine/aoi").GameState} GameState */
/** @typedef {import("@aoi/engine/aoi").Seat} Seat */

/**
 * @param {import("./kit.js").Kit} kit
 * @returns {import("./kit.js").AbilityFile}
 */
export default function ability(kit) {
    const { DISCIPLINES, advanceTrackFree, trackRewards, upgradeWorkshopOptions } = kit.engine;
    const { lower, label } = kit.science;
    /** @param {import("./kit.js").Params} p */
    const nameOf = (p) => `scienceTrade${p.how === "each" ? "Each" : "One"}${Number(p.levels)}`;
    return {
        key: "scienceTrade",
        label: "行动：学科降级，换……（可以选好几次）",
        from: "元素祭司（DIY）",
        category: "science",
        params: [
            { key: "how", label: "怎么降", kind: "pick", options: [{ value: "one", label: "一门学科降" }, { value: "each", label: "四门学科各降" }], default: "one" },
            { key: "levels", label: "降几级", kind: "int", min: 1, max: 8, default: 3 },
            ...kit.effect.params("get", "换："),
            { key: "guild", label: "换：免费把自己的一座工坊升成行会", kind: "bool" },
            { key: "sailing", label: "换：航行轨免费前进几格", kind: "int", min: 0, max: 1, default: 0 },
            { key: "terraforming", label: "换：改造轨免费前进几格", kind: "int", min: 0, max: 1, default: 0 },
            { key: "free", label: "不算主行动（自由行动）", kind: "bool" },
            { key: "perRound", label: "每轮最多几次（0 是不限）", kind: "int", min: 0, max: 3, default: 0 },
        ],
        check: (p) => {
            if (kit.effect.isEmptyParams(p, "get") && p.guild !== true && Number(p.sailing) === 0 && Number(p.terraforming) === 0) return "至少要换一样东西";
            // 换回来的学科级数必须少于降下去的级数：不然这一次能自己把级数补回来，不管是不是自由行动都能一直做下去（准入测试会走到 6000 步还没结束）
            const back = kit.effect.of(p, "get");
            const cost = p.how === "each" ? 4 * Number(p.levels) : Number(p.levels);
            if (back.levels + back.oneLevels >= cost) return `换回来的学科级数（${back.levels + back.oneLevels}）要少于降下去的级数（${cost}），不然能一直做`;
            return null;
        },
        repeat: {
            max: 3,
            label: "同一种降法（怎么降、降几级都一样）",
            sameAs: (p) => nameOf(p),
            order: (p) => (p.how === "each" ? 100 : 0) + Number(p.levels),
        },
        brick(params) {
            const each = params.how === "each";
            const levels = Number(params.levels);
            const effect = kit.effect.of(params, "get");
            const guild = params.guild === true;
            const sailing = Number(params.sailing);
            const terraforming = Number(params.terraforming);
            const main = params.free !== true;
            const perRound = Number(params.perRound);
            const name = nameOf(params);
            /** 这一轮做过几次，记在玩家身上 */
            const COUNT = `${name}Count`;
            /** @param {import("@aoi/engine/aoi").PlayerState} player */
            const countOf = (player) => Number(kit.ext.get(player, COUNT) ?? 0);

            const reward = [
                ...(kit.effect.isEmpty(effect) ? [] : [kit.effect.describe(effect)]),
                ...(guild ? ["免费把自己的一座工坊升成行会"] : []),
                ...(sailing > 0 ? [`航行轨免费前进 ${sailing} 格`] : []),
                ...(terraforming > 0 ? [`改造轨免费前进 ${terraforming} 格`] : []),
            ].join("、");
            const cost = each ? `四门学科各降 ${levels} 级` : `一门学科降 ${levels} 级`;
            const kind = `${main ? "主行动" : "自由行动"}${perRound > 0 ? `，每轮最多 ${perRound} 次` : ""}`;

            /**
             * 换的东西现在给不给得了：要升行会就得有工坊可升；要推轨道就得还没到顶
             * @param {GameState} state @param {Seat} seat
             */
            const canGive = (state, seat) => {
                const player = state.players[seat];
                if (guild && upgradeWorkshopOptions(state, seat).length === 0) return false;
                if (sailing > 0 && player.sailing >= trackRewards(player, "sailing").length - 1) return false;
                if (terraforming > 0 && player.terraforming >= trackRewards(player, "terraforming").length - 1) return false;
                return true;
            };

            return {
                lines: [`行动（${kind}）：${cost}，换${reward}`],
                ...(perRound > 0 ? {
                    roundStart: (state, seat) => (countOf(state.players[seat]) > 0 ? { state: kit.ext.set(state, seat, COUNT, 0), events: [] } : { state, events: [] }),
                    status: (player) => [{ label: "学科降级换", value: `${each ? "四门各" : ""}降 ${levels} 级：这一轮还能做 ${Math.max(0, perRound - countOf(player))} 次` }],
                } : {}),
                actions: {
                    [name]: {
                        list: (state, seat) => {
                            const player = state.players[seat];
                            if (perRound > 0 && countOf(player) >= perRound) return null;
                            if (!canGive(state, seat)) return null;
                            const enough = DISCIPLINES.filter((d) => player.science[d] >= levels);
                            if (each) return enough.length === DISCIPLINES.length ? { label: `${cost}，换${reward}`, main } : null;
                            if (enough.length === 0) return null;
                            // 行动菜单上每种选法写成"一门学科降 6 级，换……：降银行"
                            return { label: `${cost}，换${reward}`, main, options: enough.map((d) => ({ args: d, label: `降${label[d]}` })) };
                        },
                        apply: (state, seat, args) => {
                            /** @type {import("@aoi/engine/aoi").GameEvent[]} */
                            const events = [];
                            let next = state;
                            for (const d of each ? DISCIPLINES : [/** @type {Discipline} */ (args)]) {
                                const lowered = lower(next, seat, d, levels);
                                next = lowered.state;
                                events.push(...lowered.events);
                            }
                            if (perRound > 0) next = kit.ext.set(next, seat, COUNT, countOf(next.players[seat]) + 1);
                            const id = `brick-${state.version}-${name}`;
                            const given = kit.effect.give(next, seat, effect, id);
                            next = given.state;
                            events.push(...given.events);
                            for (const [track, steps] of /** @type {const} */ ([["sailing", sailing], ["terraforming", terraforming]])) {
                                if (steps === 0) continue;
                                const moved = advanceTrackFree(next, seat, track, steps, `${id}-${track}`);
                                next = moved.state;
                                events.push(...moved.events);
                            }
                            // 工坊升行会：引擎现成的决定（选哪一座；和普通升级一样吸能、算分、组城）
                            if (guild) next = { ...next, pending: [{ id: `${id}-guild`, seat, kind: "upgradeWorkshop" }, ...next.pending] };
                            return { state: next, events };
                        },
                    },
                },
            };
        },
    };
}
