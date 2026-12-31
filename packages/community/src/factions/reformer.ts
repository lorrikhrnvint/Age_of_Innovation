// 改造家（民间派系，出自《DIY种族202612》第 1 页"改造家"）。每处不确定的规则都按"秋源 12-17 定的"处理。
//  - 开局：工程 2 级（派系板上两个棕色圆点）
//  - 主行动：把自己的一座非中立建筑拆成两座，两座留在同一格
//      宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊
//  - 两座在同一格（HexState.second），这一格永久不能再拆分、升级、降级
//  - 两座各算 1 座建筑：组城、按建筑数算分、终局连片都算两座；吸能时这一格算一块地
//    （引擎里：city.ts 的 isCityGroup、final.ts 的 largestArea、leech.ts、palace.ts 的 pass 奖励）
//  - 拆分算 2 次建造行动（12-30 定的）：发两条"建成"事件、建造记录记两次，邻居可以吸 2 次能量
//  - 大学拆成学校时排"选能力板块"（和升级成学校一样）
//  - 规划板上没有要拆出来的那种建筑时不能拆（工坊 9、学校 3、行会 4、大学 1、宫殿 1）
//  - 拆掉的建筑放回规划板：以后再建一座宫殿，还能再拿一次建宫殿的奖励
// 拆分建筑已做成能力清单项（src/abilities/splitBuilding.js），派系也已搬进派系工坊（src/builtin.ts）；
// 这里的代码版留着只给带 c-reformer 的老对局重放用，两边一模一样由 test/builtin.test.ts 的对照测试守着。
import type { BuildingType, FactionModule, GameState, HexId, Seat, Structure, StructureType } from "@aoi/engine/aoi";
import { competencyOptions } from "@aoi/engine/aoi";

/** 一种建筑拆成哪两座。键是拆之前的那种建筑 */
const SPLITS: Partial<Record<StructureType, readonly [BuildingType, BuildingType]>> = {
    palace: ["guild", "guild"],
    university: ["school", "workshop"],
    school: ["guild", "workshop"],
    guild: ["workshop", "workshop"],
};

const NAME: Record<string, string> = {
    workshop: "工坊",
    guild: "行会",
    school: "学校",
    university: "大学",
    palace: "宫殿",
};

/** 规划板上还有没有这两座。两座可能是同一种，所以要各自数够 */
function hasSupply(state: GameState, seat: Seat, a: BuildingType, b: BuildingType): boolean {
    const left = state.players[seat].buildingsLeft;
    if (a === b) return left[a] >= 2;
    return left[a] >= 1 && left[b] >= 1;
}

/** 这一格能不能拆：自己的、不是中立的、在拆分表里、还没拆过、规划板上有两座 */
function splitPair(state: GameState, seat: Seat, hex: HexId): readonly [BuildingType, BuildingType] | null {
    const h = state.hexes[hex];
    if (h === undefined || h.structure === null || h.second !== undefined) return null;
    const s = h.structure;
    if (s.owner !== seat || s.neutral) return null;
    const pair = SPLITS[s.type];
    if (pair === undefined) return null;
    return hasSupply(state, seat, pair[0], pair[1]) ? pair : null;
}

/** 现在可以拆的格子，按格子编号排 */
function splittableHexes(state: GameState, seat: Seat): HexId[] {
    return Object.keys(state.hexes).filter((hex) => splitPair(state, seat, hex) !== null).sort();
}

const reformer: FactionModule = {
    def: {
        id: "c-reformer",
        start: {},
        startScience: { engineering: 2 },
        scienceChoices: 0,
        startAnnexes: 0,
    },
    text: {
        name: "改造家",
        lines: [
            "主行动：把你的一座宫殿/大学/学校/行会拆成两座，两座留在同一格",
            "宫殿 → 2 行会；大学 → 1 学校 1 工坊；学校 → 1 行会 1 工坊；行会 → 2 工坊",
            "拆过的格子永久不能再拆分、升级、降级",
            "拆分算 2 次建造行动：邻居可以吸 2 次能量；大学拆成学校时拿一块能力板块",
            "两座各算 1 座建筑（组城、按建筑数算分、终局连片都算两座）；吸能时这一格算一块地",
        ],
    },
    actions: (state, seat) => {
        const options = splittableHexes(state, seat).map((hex) => {
            const from = state.hexes[hex].structure!.type;
            const [a, b] = SPLITS[from]!;
            return { args: { hex }, label: `${hex}：${NAME[from]} → ${NAME[a]} + ${NAME[b]}`, hex };
        });
        return options.length === 0 ? [] : [{ action: "split", label: "拆开一座建筑", main: true, options }];
    },
    applyAction: (state, seat, action, args) => {
        if (action !== "split") throw new Error(`改造家没有这个行动：${action}`);
        const hex = String((args as { hex: string }).hex);
        const pair = splitPair(state, seat, hex);
        if (pair === null) throw new Error(`这一格不能拆：${hex}`);
        const [a, b] = pair;
        const h = state.hexes[hex];
        // splitPair 成立就说明这座一定在拆分表里，也就是这 5 种建筑之一
        const from = h.structure!.type as BuildingType;
        const p = state.players[seat];
        // 旧建筑回规划板，两座新的从规划板上拿走（两座可能是同一种，要分两次减）
        const buildingsLeft = { ...p.buildingsLeft };
        buildingsLeft[from] += 1;
        buildingsLeft[a] -= 1;
        buildingsLeft[b] -= 1;
        const first: Structure = { ...h.structure!, type: a, city: h.structure!.city };
        const second: Structure = { owner: seat, type: b, neutral: false, annex: false, city: h.structure!.city };
        // 拆分算 2 次建造（99 版起）：发两条"建成"事件、建造记录记两次，邻居可以吸 2 次能量；
        // 98 版及更早的老存档保留 1 次建造/1 次吸能以兼容回放
        const twoBuilds = (state.contractVersion ?? 99) >= 99;
        const turn = state.turn === null ? null : { ...state.turn, builtHexes: twoBuilds ? [...state.turn.builtHexes, hex, hex] : [...state.turn.builtHexes, hex] };
        const next: GameState = {
            ...state,
            hexes: { ...state.hexes, [hex]: { ...h, structure: first, second } },
            players: state.players.map((q) => (q.seat === seat ? { ...q, buildingsLeft } : q)),
            turn,
        };
        const events = [
            { type: "built" as const, seat, hex, structure: a },
            ...(twoBuilds ? [{ type: "built" as const, seat, hex, structure: b }] : []),
            { type: "faction" as const, seat, text: `在 ${hex} 拆开${NAME[from]} → ${NAME[a]} + ${NAME[b]}` },
        ];
        // 大学拆出学校：和升级成学校一样，选一张能力板块（插在队列最前面，马上选）
        if (a === "school" || b === "school") {
            const options = competencyOptions(next, seat);
            if (options.length === 0) return { state: next, events };
            const decision = { id: `competency-${state.version}`, seat, kind: "competency" as const, options };
            return { state: { ...next, pending: [decision, ...next.pending] }, events };
        }
        return { state: next, events };
    },
};

export default reformer;
