// 《DIY宫殿能力板等202612》第 1 页 DIY 宫殿（深度机制类 9 块）：
// #21 SA、#30 点豆、#32 创新、#34 TP、#37 航铲、#38 钱铲、#39 盖FAV、#40 奖励板、#41 贴板
import {
    DISCIPLINES, FINAL_ROUND_SCORES, LAST_ROUND, ROUND_SCORE_TILES, addBundles, advanceScience, advanceTrackFree,
    bonusTileDef, competencyOptions, factionOf, gainResources, isHexLocked, isInReach, isStacked, negateBundle, occupiedError,
    payResources, spadeCost, structuresOn, swapTowerOptions, terrainDistance,
    type Applied, type BonusTileId, type CompetencyId, type Decision, type Discipline, type FactionChoice, type GameEvent,
    type GameState, type HexId, type PalaceModule, type PlayerState, type ResourceBundle, type Seat, type StructureType,
} from "@aoi/engine/aoi";

const DISC_ZH: Record<Discipline, string> = { banking: "银行", law: "法律", engineering: "工程", medicine: "医学" };
const STRUCT_ZH: Record<StructureType, string> = {
    workshop: "工坊", guild: "行会", school: "学校", university: "大学", palace: "宫殿", shipyard: "船厂", tower: "塔楼", monument: "纪念碑",
};
const COMP_ZH: Record<CompetencyId, string> = {
    incomeBookPower: "书与能量", bonusToolVpCoins: "1工具5分2金币", passLowestScience: "最低学科",
    incomeToolLevel: "工具与学科", bonusSpades: "2铲", tower: "塔楼", incomeVpCoins: "3分2金币",
    passCityVp: "城市pass", borderWorkshopVp: "边缘工坊", actionPower4: "4能量", scholarVp: "学者得分",
    annexes: "2附楼", bookUnlock: "书与解锁", timeTravelPowerTool: "时间旅行", cityVpBook: "建城",
    sailingTool: "航运", actionGuildVpCoins: "行会得分",
    shipColonise: "殖民得分", shipPassBig: "大建得分", shipSpecial: "帆船", shipGoodsPort: "箱子码头船",
    shipPublicCoins: "公共行动金币", shipTradeScore: "贸易得分", shipPassTrade: "贸易跳过分",
    // 拆城与重建扩展第二批
    rebuildButtonSpade: "按钮铲", rebuildFaith4: "+4信仰", rebuildBonusSwap: "换板块", rebuildExtraRoundScore: "额外得分",
    rebuildNearbyScore: "附近得分", rebuildSpadeSkip: "铲跳过分", rebuildSailingSkip: "航跳过分",
};
const BONUS_ZH: Record<BonusTileId, string> = {
    riverWorkshop: "河边工坊", scholarSend: "派学者", guildBuild: "建行会", bigBuildingsPass: "大建筑",
    spadeAction: "铲子", bridgeAction: "建桥", levelAction: "学科", schoolsPass: "学校",
    power4coins2: "能量和金币", coins6: "6金币", timeTravelAction: "时间旅行", bridgePass: "桥", workshopPass: "工坊",
    tradeMarkScholar: "跳过信仰+船", competencyBook: "能力板块得书", guildTools: "行会得工人",
    tradeMarkScore: "贸易标记得分", coloniseScore: "殖民得分", cityShip: "城市得船", shipMoveBonus: "船只+移动",
    // 拆城与重建扩展第二批
    rebuildGuildScore: "行会得分", rebuildBigBooks: "大建得书", rebuildSailingPass: "航行等级分", rebuildCityScore: "建城得分",
    rebuildSettlementPass: "聚落得分", rebuildPublicBean: "公共行动得豆", rebuildInnovationDiscount: "创新少书",
};

// ---------- 辅助：读写 PlayerState.ext（供前端展示与模块共用） ----------

/** #39 盖FAV宫殿已被覆盖的能力板块列表 */
export function coveredCompetenciesOf(p: PlayerState | undefined): CompetencyId[] {
    const raw = p?.ext?.coveredCompetencies;
    return Array.isArray(raw) ? (raw as CompetencyId[]) : [];
}

/** #40 奖励板宫殿当前的魔力标记锁定的奖励板信息 */
export function bonusLockOf(p: PlayerState | undefined): { tile: BonusTileId; untilRound: number } | null {
    const raw = p?.ext?.bonusLock;
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
    const obj = raw as { tile?: unknown; untilRound?: unknown };
    if (typeof obj.tile !== "string" || typeof obj.untilRound !== "number") return null;
    return { tile: obj.tile as BonusTileId, untilRound: obj.untilRound };
}

function setPlayerExt(state: GameState, seat: Seat, key: string, value: PlayerState["ext"] extends Record<string, infer V> | undefined ? V : never): GameState {
    return {
        ...state,
        players: state.players.map((p) => (p.seat === seat ? { ...p, ext: { ...(p.ext ?? {}), [key]: value } } : p)),
    };
}

// ---------- #21 SA宫殿 ----------

export const PALACE_21_SA: PalaceModule = {
    id: 21,
    def: { id: 21 },
    income: { power: 2, books: { gray: 1 } },
    text: {
        name: "SA宫殿",
        effect: "建宫殿时，在可达范围内的空地形上免费建造规划板上的 1 个大学（非原生地形可付工具买铲铲为原生地形后再建，可放弃；正常获得建大学奖励）",
        decisions: { saUniversity: "SA宫殿：选择可达范围内的空格免费建造大学（可付工具买铲，或放弃）" },
    },
    onBuilt(state, seat, id) {
        if (state.players[seat].buildingsLeft.university === 0) return { state, events: [] };
        const d: Decision = { id: `${id}-sa-uni`, seat, kind: "palace", key: "saUniversity" };
        return { state: { ...state, pending: [d, ...state.pending] }, events: [] };
    },
    choices(state, seat, d) {
        if (d.key !== "saUniversity") return [];
        const p = state.players[seat];
        const out: FactionChoice[] = [{ value: { skip: true }, label: "放弃建造大学" }];
        if (p.buildingsLeft.university === 0) return out;
        for (const hex of Object.keys(state.hexes).sort()) {
            if (occupiedError(state, seat, hex) !== null) continue;
            if (!isInReach(state, seat, hex)) continue;
            const distance = terrainDistance(state.hexes[hex].terrain, p.homeTerrain);
            const cost = spadeCost(p, distance);
            if (payResources(p, cost) === null) continue;
            const label = distance === 0
                ? `${hex}（直接建大学）`
                : `${hex}（买 ${distance} 铲，付 ${cost.tools ?? 0} 工具，建大学）`;
            out.push({ value: { hex }, label, hex });
        }
        return out;
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "saUniversity") return { state, events: [] };
        const v = value as { skip?: true; hex?: HexId };
        if (v.skip === true || v.hex === undefined) return { state, events: [] };
        const hex = v.hex;
        const p = state.players[seat];
        const h = state.hexes[hex];
        const distance = terrainDistance(h.terrain, p.homeTerrain);
        const cost = spadeCost(p, distance);
        const paid = payResources(p, cost)!;
        const player: PlayerState = {
            ...paid,
            buildingsLeft: { ...paid.buildingsLeft, university: paid.buildingsLeft.university - 1 },
        };
        const turn = state.turn !== null && state.turn.seat === seat
            ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
            : state.turn;
        const built: GameState = {
            ...state,
            hexes: {
                ...state.hexes,
                [hex]: { ...h, terrain: p.homeTerrain, structure: { owner: seat, type: "university", neutral: false, annex: false, city: null } },
            },
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            turn,
        };
        const nextPending: Decision[] = [];
        const compOpts = competencyOptions(built, seat);
        if (compOpts.length > 0) nextPending.push({ id: `${d.id}-competency`, seat, kind: "competency", options: compOpts });
        if (factionOf(built, seat).swapTowerOnUniversity === true && swapTowerOptions(built, seat).length > 0) {
            nextPending.push({ id: `${d.id}-swapTower`, seat, kind: "swapTower" });
        }
        const events: GameEvent[] = [];
        if (distance > 0) {
            events.push({ type: "terraformed", seat, hex, from: h.terrain, to: p.homeTerrain });
            events.push({ type: "resources", seat, delta: negateBundle(cost), reason: "terraform" });
        }
        events.push({ type: "built", seat, hex, structure: "university" });
        return { state: { ...built, pending: [...nextPending, ...built.pending] }, events };
    },
};

// ---------- #30 点豆宫殿 ----------

function queueScholarToBook(before: GameState, after: GameState, seat: Seat, id: string): Applied {
    const b = before.players[seat];
    const a = after.players[seat];
    if (b === undefined || a === undefined) return { state: after, events: [] };
    // 只有真正从个人供应区拿到学者（供应区数量减少）才触发；供应区为 0 时不会减少
    const gained = Math.min(b.scholarsInSupply - a.scholarsInSupply, a.scholars);
    if (gained <= 0) return { state: after, events: [] };
    const decision: Decision = { id, seat, kind: "palace", key: "scholarToBook", data: { count: gained } };
    return { state: { ...after, pending: [decision, ...after.pending] }, events: [] };
}

export const PALACE_30_DIANDOU: PalaceModule = {
    id: 30,
    def: { id: 30 },
    income: {},
    text: {
        name: "点豆宫殿",
        effect: "当你获得 1 个学者时（供应区有学者可拿），可改为获得 1 本任选颜色的书；主行动：将手上 1 个学者当作附楼永久放在自己无附楼的建筑上（不算派学者），并使任一门学科前进 3 级",
        decisions: { scholarToBook: "点豆宫殿：是否将刚获得的学者改为任选颜色的书" },
        actionSpot: { x: 0.47, y: 0.08, w: 0.49, h: 0.84 },
    },
    afterMove(state, seat, { before }) {
        return queueScholarToBook(before, state, seat, `palace-${state.version}-30-s2b`);
    },
    afterIncome(before, after, seat) {
        return queueScholarToBook(before, after, seat, `palace-income-${after.round}-${seat}-s2b`);
    },
    afterScienceBonus(before, after, seat) {
        return queueScholarToBook(before, after, seat, `palace-science-${after.round}-${seat}-s2b`);
    },
    actions(state, seat) {
        const p = state.players[seat];
        if (p.scholars < 1) return [];
        const options = Object.keys(state.hexes)
            .sort()
            .filter((hex) => {
                const s = state.hexes[hex].structure;
                return s !== null && s.owner === seat && !s.annex && !isHexLocked(state, hex);
            })
            .map((hex) => ({
                args: { hex },
                label: `${hex}（${STRUCT_ZH[state.hexes[hex].structure!.type]}）`,
                hex,
            }));
        if (options.length === 0) return [];
        return [{ action: "scholarAnnex", label: "用 1 学者当附楼（任一学科 +3 级）", main: true, options }];
    },
    applyAction(state, seat, action, args) {
        if (action !== "scholarAnnex") return { state, events: [] };
        const hex = (args as { hex: HexId }).hex;
        const h = state.hexes[hex];
        const p = state.players[seat];
        // 学者永久留在版图上，不回 scholarsInSupply
        const player: PlayerState = { ...p, scholars: p.scholars - 1 };
        const decision: Decision = { id: `palace-${state.version}-30-lvl`, seat, kind: "scienceLevels", levels: 3 };
        return {
            state: {
                ...state,
                hexes: {
                    ...state.hexes,
                    [hex]: { ...h, structure: { ...h.structure!, annex: true, scholarAnnex: true } },
                },
                players: state.players.map((q) => (q.seat === seat ? player : q)),
                pending: [decision, ...state.pending],
            },
            events: [
                { type: "annexPlaced", seat, hex },
                { type: "palace", seat, text: `在 ${hex} 用 1 个学者充当附楼（永久留在版图上）` },
            ],
        };
    },
    choices(state, seat, d) {
        if (d.key !== "scholarToBook") return [];
        const count = Number((d.data as { count?: number } | undefined)?.count ?? 1);
        const maxSwap = Math.min(count, state.players[seat].scholars);
        const out: FactionChoice[] = [];
        for (let swap = 0; swap <= maxSwap; swap++) {
            const label = swap === 0
                ? `保留 ${count} 个学者`
                : swap === count
                    ? `改为获得 ${swap} 本任选颜色的书`
                    : `保留 ${count - swap} 学者，${swap} 个改拿书`;
            out.push({ value: { swap }, label });
        }
        return out;
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "scholarToBook") return { state, events: [] };
        const swap = Number((value as { swap?: number }).swap ?? 0);
        if (swap <= 0) return { state, events: [] };
        const p = state.players[seat];
        const player: PlayerState = { ...p, scholars: p.scholars - swap, scholarsInSupply: p.scholarsInSupply + swap };
        const bookDecision: Decision = { id: `${d.id}-books`, seat, kind: "bookColor", count: swap };
        return {
            state: {
                ...state,
                players: state.players.map((q) => (q.seat === seat ? player : q)),
                pending: [bookDecision, ...state.pending],
            },
            events: [{ type: "palace", seat, text: `将 ${swap} 个学者改为 ${swap} 本任选颜色的书` }],
        };
    },
};

// ---------- #32 创新宫殿 ----------

export const PALACE_32_INNOVATION: PalaceModule = {
    id: 32,
    def: { id: 32 },
    income: {},
    text: {
        name: "创新宫殿",
        effect: "特殊行动：获得颜色相同的 1 学科与 1 本书；每当你获得创新板块时，额外获得 1 块能力板块（不拿左侧的学科与书，照常触发哲学家与蜻蜓人）",
        decisions: { sameColorLevelBook: "创新宫殿：选择一种颜色，获得该学科 1 级与同色 1 本书" },
        spot: { x: 0.228, y: 0.495, d: 0.364 },
    },
    special: {
        apply(state, seat, id) {
            const d: Decision = { id, seat, kind: "palace", key: "sameColorLevelBook" };
            return { state: { ...state, pending: [d, ...state.pending] }, events: [] };
        },
    },
    choices(_state, _seat, d) {
        if (d.key !== "sameColorLevelBook") return [];
        return DISCIPLINES.map((discipline) => ({
            value: { discipline },
            label: `${DISC_ZH[discipline]} +1 级、1 本${DISC_ZH[discipline]}书`,
        }));
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "sameColorLevelBook") return { state, events: [] };
        const discipline = (value as { discipline: Discipline }).discipline;
        const delta: ResourceBundle = { books: { [discipline]: 1 } };
        const gained = gainResources(state.players[seat], delta);
        const afterBook: GameState = {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? gained.player : q)),
        };
        const adv = advanceScience(afterBook, seat, discipline, 1);
        return {
            state: adv.state,
            events: [{ type: "resources", seat, delta, reason: "specialAction" }, ...adv.events],
        };
    },
    afterMove(state, seat, { events }) {
        const added: Decision[] = [];
        for (const [i, e] of events.entries()) {
            if (e.type !== "tileTaken" || e.seat !== seat || e.kind !== "innovation") continue;
            const options = competencyOptions(state, seat);
            if (options.length > 0) {
                added.push({ id: `palace-${state.version}-32-comp-${i}`, seat, kind: "competency", options, plain: true });
            }
        }
        if (added.length === 0) return { state, events: [] };
        return { state: { ...state, pending: [...added, ...state.pending] }, events: [] };
    },
};

// ---------- #34 TP宫殿 ----------

function eligibleTpSchools(state: GameState, seat: Seat): HexId[] {
    if (state.players[seat].buildingsLeft.guild === 0) return [];
    return Object.keys(state.hexes)
        .sort()
        .filter((hex) => {
            const h = state.hexes[hex];
            const s = h.structure;
            return s !== null && s.owner === seat && !s.neutral && s.type === "school" && !isStacked(h);
        });
}

export const PALACE_34_TP: PalaceModule = {
    id: 34,
    def: { id: 34 },
    income: {},
    text: {
        name: "TP宫殿",
        effect: "收入阶段，你在游戏版图每有 1 个行会就额外获得 1 能量、1 工具；建宫殿时可将当前任意数量的学校降级至行会（受规划板行会数量限制，算建造行会）",
        decisions: { tpDowngrade: "TP宫殿：选择要降级为行会的学校，或结束降级" },
    },
    extraIncome(player, _options, _bridges, hexes) {
        const guilds = Object.values(hexes)
            .flatMap((h) => structuresOn(h))
            .filter((s) => s.owner === player.seat && s.type === "guild").length;
        return guilds > 0 ? { power: guilds, tools: guilds } : {};
    },
    onBuilt(state, seat, id) {
        if (eligibleTpSchools(state, seat).length === 0) return { state, events: [] };
        const d: Decision = { id: `${id}-tp`, seat, kind: "palace", key: "tpDowngrade" };
        return { state: { ...state, pending: [d, ...state.pending] }, events: [] };
    },
    choices(state, seat, d) {
        if (d.key !== "tpDowngrade") return [];
        return [
            { value: { skip: true }, label: "结束降级" },
            ...eligibleTpSchools(state, seat).map((hex) => ({
                value: { hex },
                label: `将 ${hex} 的学校降级为行会`,
                hex,
            })),
        ];
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "tpDowngrade") return { state, events: [] };
        const v = value as { skip?: true; hex?: HexId };
        if (v.skip === true || v.hex === undefined) return { state, events: [] };
        const hex = v.hex;
        const h = state.hexes[hex];
        const p = state.players[seat];
        const left = p.buildingsLeft;
        const player: PlayerState = {
            ...p,
            buildingsLeft: { ...left, guild: left.guild - 1, school: left.school + 1 },
        };
        const turn = state.turn !== null && state.turn.seat === seat
            ? { ...state.turn, builtHexes: [...state.turn.builtHexes, hex] }
            : state.turn;
        let after: GameState = {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, structure: { ...h.structure!, type: "guild" } } },
            players: state.players.map((q) => (q.seat === seat ? player : q)),
            turn,
        };
        if (eligibleTpSchools(after, seat).length > 0) {
            const nextId = `${d.id}-n`;
            after = { ...after, pending: [{ id: nextId, seat, kind: "palace", key: "tpDowngrade" }, ...after.pending] };
        }
        return { state: after, events: [{ type: "downgraded", seat, hex, from: "school", to: "guild" }] };
    },
};

// ---------- #37 航铲宫殿 ----------

export const PALACE_37_TRACKS: PalaceModule = {
    id: 37,
    def: { id: 37 },
    income: { tools: 1 },
    text: {
        name: "航铲宫殿",
        effect: "建宫殿时免费提升 1 级航行轨与 1 级改造轨；航行轨与改造轨上限各高 1 级：升至满级航行（4 级）得 2 本任选书并可跨 4 格河；升至满级改造（3 级）得 2 本任选书，且用 1 工具换 1 铲时额外得 2 金币",
    },
    onBuilt(state, seat, id) {
        const sailed = advanceTrackFree(state, seat, "sailing", 1, `${id}-sailing`);
        const dug = advanceTrackFree(sailed.state, seat, "terraforming", 1, `${id}-terraforming`);
        return { state: dug.state, events: [...sailed.events, ...dug.events] };
    },
    modify: {
        trackRewards(base) {
            return [...base, { books: { gray: 2 } }];
        },
        boughtSpadeGain(base, { player, toolSpades }) {
            return player.terraforming >= 3 && toolSpades > 0 ? addBundles(base, { coins: 2 * toolSpades }) : base;
        },
    },
};

// ---------- #38 钱铲宫殿 ----------

export const PALACE_38_COIN_SPADE: PalaceModule = {
    id: 38,
    def: { id: 38 },
    income: {},
    text: {
        name: "钱铲宫殿",
        effect: "特殊行动：根据全图行会数量（含中立行会）得金币，自己每个 2 金币、他人每个 1 金币；买铲时可自由选择用 3 金币换 1 铲（可与工具混付），每换 1 铲额外得 1 能量、1 分",
        spot: { x: 0.23, y: 0.503, d: 0.364 },
    },
    special: {
        apply(state, seat) {
            let own = 0;
            let other = 0;
            for (const h of Object.values(state.hexes)) {
                for (const s of structuresOn(h)) {
                    if (s.type !== "guild") continue;
                    if (s.owner === seat) own += 1;
                    else other += 1;
                }
            }
            const coins = own * 2 + other;
            if (coins === 0) return { state, events: [] };
            const gained = gainResources(state.players[seat], { coins });
            return {
                state: { ...state, players: state.players.map((q) => (q.seat === seat ? gained.player : q)) },
                events: [{ type: "resources", seat, delta: { coins }, reason: "specialAction" }],
            };
        },
    },
    modify: {
        coinSpadePrice() {
            return 3;
        },
        boughtSpadeGain(base, { coinSpades }) {
            return coinSpades > 0 ? addBundles(base, { power: coinSpades, vp: coinSpades }) : base;
        },
    },
};

// ---------- #39 盖FAV宫殿 ----------

export const PALACE_39_COVER_FAV: PalaceModule = {
    id: 39,
    def: { id: 39 },
    income: { power: 2 },
    text: {
        name: "盖FAV宫殿",
        effect: "特殊行动：获得 1 块新能力板块（不拿左侧学科与书，照常触发哲学家与蜻蜓人）并覆盖 1 块已有能力板块；被覆盖板块失去收入与持续效果但仍不可再拿；若无能力板块则不可执行",
        decisions: { coverCompetency: "盖FAV宫殿：选择 1 块已有能力板块覆盖，随后拿取 1 块新能力板块" },
        spot: { x: 0.754, y: 0.487, d: 0.361 },
    },
    special: {
        canUse(state, seat) {
            return state.players[seat].competencies.length > 0 && competencyOptions(state, seat).length > 0;
        },
        apply(state, seat, id) {
            const d: Decision = { id, seat, kind: "palace", key: "coverCompetency" };
            return { state: { ...state, pending: [d, ...state.pending] }, events: [] };
        },
    },
    choices(state, seat, d) {
        if (d.key !== "coverCompetency") return [];
        return state.players[seat].competencies.map((tile) => ({
            value: { tile },
            label: `覆盖「${COMP_ZH[tile] ?? tile}」`,
        }));
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "coverCompetency") return { state, events: [] };
        const tile = (value as { tile: CompetencyId }).tile;
        const p = state.players[seat];
        const covered = [...coveredCompetenciesOf(p), tile];
        const player: PlayerState = {
            ...p,
            competencies: p.competencies.filter((c) => c !== tile),
            ext: { ...(p.ext ?? {}), coveredCompetencies: covered },
        };
        const afterCover: GameState = {
            ...state,
            players: state.players.map((q) => (q.seat === seat ? player : q)),
        };
        const options = competencyOptions(afterCover, seat);
        const take: Decision[] = options.length > 0
            ? [{ id: `${d.id}-take`, seat, kind: "competency", options, plain: true }]
            : [];
        return {
            state: { ...afterCover, pending: [...take, ...afterCover.pending] },
            events: [{ type: "palace", seat, text: `覆盖能力板块「${COMP_ZH[tile] ?? tile}」` }],
        };
    },
    modify: {
        blockedCompetencies(base, { player }) {
            const covered = coveredCompetenciesOf(player);
            return covered.length === 0 ? base : [...base, ...covered];
        },
    },
    status(player) {
        const covered = coveredCompetenciesOf(player);
        return covered.length === 0 ? [] : [{ label: "已覆盖能力板块", value: covered.map((c) => COMP_ZH[c] ?? c).join("、") }];
    },
};

// ---------- #40 奖励板宫殿 ----------

function activeBonusLock(p: PlayerState, round: number): BonusTileId | null {
    const lock = bonusLockOf(p);
    return lock !== null && lock.untilRound >= round ? lock.tile : null;
}

export const PALACE_40_BONUS_SWAP: PalaceModule = {
    id: 40,
    def: { id: 40 },
    income: {},
    text: {
        name: "奖励板宫殿",
        effect: "特殊行动：与场上无魔力标记的回合奖励板块交换，拿取板上积攒的金币，结算交还板块的 pass 奖励并获得拿取板块的收入；pass 时在交还板块上放 1 个魔力标记（下轮结束或他人拿取后移除，仅限制自己特殊行动）",
        decisions: { swapBonusTile: "奖励板宫殿：选择场上 1 块无魔力标记的回合奖励板块交换" },
        spot: { x: 0.228, y: 0.503, d: 0.364 },
    },
    special: {
        canUse(state, seat) {
            const p = state.players[seat];
            if (p.bonusTile === null) return false;
            const locked = activeBonusLock(p, state.round);
            return state.board.bonusTiles.some((t) => t.id !== locked);
        },
        apply(state, seat, id) {
            const d: Decision = { id, seat, kind: "palace", key: "swapBonusTile" };
            return { state: { ...state, pending: [d, ...state.pending] }, events: [] };
        },
    },
    choices(state, seat, d) {
        if (d.key !== "swapBonusTile") return [];
        const locked = activeBonusLock(state.players[seat], state.round);
        return state.board.bonusTiles
            .filter((t) => t.id !== locked)
            .map((t) => ({ value: { tile: t.id }, label: `换取「${BONUS_ZH[t.id] ?? t.id}」${t.coins > 0 ? `（含 ${t.coins} 金币）` : ""}` }));
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "swapBonusTile") return { state, events: [] };
        const newTile = (value as { tile: BonusTileId }).tile;
        const p = state.players[seat];
        const oldTile = p.bonusTile!;
        let player = p;
        const events: GameEvent[] = [];
        const nextPending: Decision[] = [];

        // 1. 结算交还奖励板的 pass 奖励
        const oldDef = bonusTileDef(oldTile, state.options);
        if (oldDef.pass !== undefined) {
            const count = Object.values(state.hexes)
                .flatMap((h) => structuresOn(h))
                .filter((s) => s.owner === seat && oldDef.pass!.buildings.some((t) => t === s.type)).length;
            if (oldDef.pass.vp > 0 && count > 0) {
                const vp = oldDef.pass.vp * count;
                player = { ...player, vp: player.vp + vp };
                events.push({ type: "resources", seat, delta: { vp }, reason: "pass" });
            }
            for (let i = 0; i < count * oldDef.pass.levels; i++) {
                nextPending.push({ id: `${d.id}-pass-lvl-${i}`, seat, kind: "scienceLevels", levels: 1 });
            }
        }
        const bridgeVp = oldDef.passBridgeVp ?? 0;
        if (bridgeVp > 0) {
            const bridges = state.bridges.filter((b) => b.owner === seat).length;
            if (bridges > 0) {
                const vp = bridgeVp * bridges;
                player = { ...player, vp: player.vp + vp };
                events.push({ type: "resources", seat, delta: { vp }, reason: "pass" });
            }
        }

        // 2. 交换奖励板并拿取板上积攒的金币
        const picked = state.board.bonusTiles.find((t) => t.id === newTile);
        const boardCoins = picked?.coins ?? 0;
        const tiles = [...state.board.bonusTiles.filter((t) => t.id !== newTile), { id: oldTile, coins: 0 }];
        player = { ...player, bonusTile: newTile, coins: player.coins + boardCoins };
        events.push({ type: "tileTaken", seat, tile: newTile, kind: "bonus" });
        if (boardCoins > 0) events.push({ type: "resources", seat, delta: { coins: boardCoins }, reason: "bonusTile" });

        // 3. 获得拿取奖励板的收入
        const newDef = bonusTileDef(newTile, state.options);
        if (Object.keys(newDef.income).length > 0) {
            const gained = gainResources(player, newDef.income);
            player = gained.player;
            events.push({ type: "resources", seat, delta: newDef.income, reason: "palaceAction" });
            if (gained.bookChoices > 0) {
                nextPending.push({ id: `${d.id}-books`, seat, kind: "bookColor", count: gained.bookChoices });
            }
        }
        for (let i = 0; i < (newDef.incomeLevels ?? 0); i++) {
            nextPending.push({ id: `${d.id}-inc-lvl-${i}`, seat, kind: "scienceLevels", levels: 1 });
        }

        return {
            state: {
                ...state,
                players: state.players.map((q) => (q.seat === seat ? player : q)),
                board: { ...state.board, bonusTiles: tiles },
                pending: [...nextPending, ...state.pending],
            },
            events,
        };
    },
    afterMove(state, seat, { before, actor, move, events }) {
        // 自己 pass 时（第 1~5 轮）在交还的奖励板上放 1 个魔力标记，持续到下轮结束
        if (actor === seat && move.t === "pass" && before.round < LAST_ROUND) {
            const returned = before.players[seat]?.bonusTile;
            if (returned !== null && returned !== undefined) {
                return { state: setPlayerExt(state, seat, "bonusLock", { tile: returned, untilRound: before.round + 1 }), events: [] };
            }
        }
        // 其他玩家拿走带标记的奖励板后，移除标记
        const lock = bonusLockOf(state.players[seat]);
        if (lock !== null && actor !== seat && events.some((e) => e.type === "tileTaken" && e.kind === "bonus" && e.seat !== seat && e.tile === lock.tile)) {
            return { state: setPlayerExt(state, seat, "bonusLock", null), events: [] };
        }
        return { state, events: [] };
    },
    roundStart(state, seat) {
        const lock = bonusLockOf(state.players[seat]);
        if (lock !== null && state.round > lock.untilRound) {
            return { state: setPlayerExt(state, seat, "bonusLock", null), events: [] };
        }
        return { state, events: [] };
    },
    status(player) {
        const lock = bonusLockOf(player);
        return lock === null ? [] : [{ label: "魔力标记锁定奖励板", value: `${BONUS_ZH[lock.tile] ?? lock.tile}（至第 ${lock.untilRound} 轮末）` }];
    },
};

// ---------- #41 贴板宫殿 ----------

export const PALACE_41_ROUND_SCORE: PalaceModule = {
    id: 41,
    def: { id: 41 },
    income: {},
    text: {
        name: "贴板宫殿",
        effect: "特殊行动：由你决定从能量碗 I 与碗 II 共移动至多 5 个指示物至碗 III；按当前轮与下一轮计分板得分（第 5 轮含终局第 6 轮板；第 6 轮按第 6 轮 + 第 1 轮 + 终局第 6 轮板，若第 1 轮为用铲 2 分在第 6 轮只给 1 分）",
        decisions: { movePowerToBowl3: "贴板宫殿：选择从碗 I 与碗 II 分别移动多少个指示物至碗 III（合计至多 5 个）" },
        spot: { x: 0.228, y: 0.497, d: 0.364 },
    },
    special: {
        apply(state, seat, id) {
            const d: Decision = { id, seat, kind: "palace", key: "movePowerToBowl3" };
            return { state: { ...state, pending: [d, ...state.pending] }, events: [] };
        },
    },
    choices(state, seat, d) {
        if (d.key !== "movePowerToBowl3") return [];
        const [b1, b2] = state.players[seat].power;
        const max1 = Math.min(5, b1);
        const pairs: { from1: number; from2: number }[] = [];
        for (let from1 = max1; from1 >= 0; from1--) {
            const max2 = Math.min(5 - from1, b2);
            for (let from2 = max2; from2 >= 0; from2--) {
                if (from1 === 0 && from2 === 0 && b1 + b2 > 0) continue;
                pairs.push({ from1, from2 });
            }
        }
        // 按移动总数从大到小、同总数下优先多移碗 I 排序
        pairs.sort((a, b) => (b.from1 + b.from2) - (a.from1 + a.from2) || b.from1 - a.from1);
        return pairs.map(({ from1, from2 }) => ({
            value: { from1, from2 },
            label: from1 + from2 === 0
                ? "不移动（碗 I、II 均无指示物）"
                : `碗 I 移 ${from1} 个、碗 II 移 ${from2} 个 → 碗 III +${from1 + from2}`,
        }));
    },
    applyChoice(state, seat, d, value) {
        if (d.key !== "movePowerToBowl3") return { state, events: [] };
        const { from1, from2 } = value as { from1: number; from2: number };
        const p = state.players[seat];
        const [b1, b2, b3] = p.power;
        const player: PlayerState = { ...p, power: [b1 - from1, b2 - from2, b3 + from1 + from2] };
        return {
            state: { ...state, players: state.players.map((q) => (q.seat === seat ? player : q)) },
            events: [{ type: "palace", seat, text: `从碗 I 移 ${from1} 个、碗 II 移 ${from2} 个能量指示物至碗 III` }],
        };
    },
    extraActionVp(state, _seat, done) {
        const round = state.round;
        if (round >= 1 && round <= 4) {
            const nextTile = ROUND_SCORE_TILES[state.board.roundScores[round]];
            return (done[nextTile.action] ?? 0) * nextTile.vp;
        }
        if (round === 5) {
            const r6 = ROUND_SCORE_TILES[state.board.roundScores[5]];
            const fin = FINAL_ROUND_SCORES[state.board.finalRoundScore];
            return (done[r6.action] ?? 0) * r6.vp + (done[fin.action] ?? 0) * fin.vp;
        }
        if (round === LAST_ROUND) {
            const r1Id = state.board.roundScores[0];
            const r1 = ROUND_SCORE_TILES[r1Id];
            const vp = r1Id === "spadeEngineering" ? 1 : r1.vp;
            return (done[r1.action] ?? 0) * vp;
        }
        return 0;
    },
};
