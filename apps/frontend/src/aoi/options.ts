// "现在能做什么"：把可能的指令一条条列出来，交给引擎的 validateMove 判断行不行。
// 前端自己不写任何规则：费用用引擎的函数算，能不能做由 validateMove 说了算。
// 引擎还没实现的指令，validateMove 会返回 "bad-move"，界面上就显示"引擎还没实现"。
import {
    BUILD_WORKSHOP_COST, DISCIPLINES, LAST_ROUND,
    SCHOLAR_SPACE_LEVELS, SHIP_SKILL_SOURCE, UPGRADE_FROM,
    activePalace, activePalaceModule, addBundles, bonusTileDef, bonusTilesOf, bookActionCost, buildSpadeDiscount, hasOutpost, palaceActions, palaceChoices, palaceModified, palaceModule, palaceTileDef, palaceTilesOf, applyMove, competencyHasSpecial, innovationDef, bridgeOptions, canPlaceSetupTower, canPlaceSetupWorkshop, factionActions, factionChoices, factionOf, isHexLocked, modified, nextSetupPiece, paidSpadesBreakdown, setupPieceChoices, flightReward, hasOccupiedSpecial, neutralBuildingCost, powerActionCost, registeredPowerActions, scienceBonusOf, shipSkillDef, spadeCost, spadesBuildCost,
    terrainDistance, terraformToward, tunnelTools, upgradeCost, validateFlight, validateMove, validateTunnel, factionModule, isStacked, stackedUpgradeTargets, shipsNextTo, scaleBundle,
    rebuildOf, shipsOf, canOutpostHere,
    shipNextTo, shipReach, shipStepCost, shipTargets, shipsOnMap,
    type BookActionId, type BookPayment, type Decision, type Discipline, type GameState, type HexId, type MapGeometry,
    type Move, type PlayerState, type PowerActionId, type ResourceBundle, type RuleError, type Seat, type Terrain,
} from "@aoi/engine/aoi";
import {
    STRUCTURE_NAME, TERRAIN_NAME, bonusSpecialLabel, bonusTileLabel, bookActionLabel, competencyLabel, innovationLabel, palaceEffect, palaceName, powerActionLabel,
} from "./labels.ts";
import { describeBundle } from "./describe.ts";

/** 现在该谁操作：队列里有待决策就是第一个决策的人，否则是当前回合的人；都没有返回 null */
export function actingSeat(state: GameState): Seat | null {
    if (state.pending.length > 0) return state.pending[0].seat;
    return state.turn?.seat ?? null;
}

/** 一个可以点的选项：按钮上的字、对应的指令、要付什么，以及引擎说能不能做 */
export interface Choice {
    label: string;
    move: Move;
    cost: ResourceBundle;
    /** null 表示可以做；否则是引擎给的原因 */
    error: RuleError | null;
}

function choice(state: GameState, seat: Seat, label: string, move: Move, cost: ResourceBundle = {}): Choice {
    return { label, move, cost, error: validateMove(state, seat, move) };
}

/** 能升级成的建筑：UPGRADE_FROM 的键 */
const UPGRADE_TARGETS = Object.keys(UPGRADE_FROM) as (keyof typeof UPGRADE_FROM)[];

/**
 * 船厂特殊行动"船只移动"（船扩）：这一艘船现在能落到哪几格，每格一个按钮。
 * 一艘船可以分几步走：按"这次已经走了几格"算剩下的免费额度，
 * 免费额度用完以后每多走 1 格付 1 点能量（能量够就一直走，直到自己停下）
 */
export function shipMoveChoices(state: GameState, seat: Seat, ship: number, hexName: (id: HexId) => string = (id) => id): Choice[] {
    const p = state.players[seat];
    if (p === undefined) return [];
    const reach = shipReach(state, seat, ship);
    if (reach.finished) return [];
    return shipTargets(state, seat, ship).flatMap((target) => {
        const where = `${hexName(target.hex)}${target.trade ? "（上岸交易）" : ""}`;
        const steps = target.steps > 1 ? `走 ${target.steps} 格` : "走 1 格";
        const cost = shipStepCost(reach, target.steps);
        if (cost === 0) return [choice(state, seat, `移到 ${where} · ${steps}`, { t: "shipMove", ship, to: target.hex })];
        return [choice(state, seat, `付 ${cost} 能量移到 ${where} · ${steps}`, { t: "shipMove", ship, to: target.hex, power: true }, { power: cost })];
    });
}

/** 船只移动时一艘船还能免费走到哪几格、要付能量才能到哪几格（地图上分别打浅黄光、浅白光） */
export function shipMoveTargets(state: GameState, seat: Seat, ship: number): { free: HexId[]; power: HexId[] } {
    const reach = shipReach(state, seat, ship);
    if (state.players[seat] === undefined || reach.finished) return { free: [], power: [] };
    const free: HexId[] = [];
    const power: HexId[] = [];
    for (const target of shipTargets(state, seat, ship)) {
        const cost = shipStepCost(reach, target.steps);
        if (cost === 0) free.push(target.hex);
        else if (cost <= reach.power) power.push(target.hex);
    }
    return { free, power };
}

/** 地图上现在有几艘自己的船（船号 + 在哪一格） */
export function myShips(state: GameState, seat: Seat): { ship: number; hex: HexId }[] {
    const p = state.players[seat];
    return p === undefined ? [] : shipsOnMap(p);
}

/**
 * 点了地图上的一个格子以后，seat 在这里能做的事：
 *  - 待决策是"放初始工坊""用免费铲子""建桥""放中立建筑"时：在这一格回应决策
 *  - 自己的回合：空地可以改造（改几铲都行）、改完可以建工坊；自己的建筑可以升级、放附楼；
 *    鼹鼠还可以挖隧道过去改造，在这一格和别的格子之间付 1 工具建桥
 * hexName 把引擎编号换成版图上印的名字，用在"和某格之间建桥"这种按钮上
 */
export function hexChoices(state: GameState, seat: Seat, hex: HexId, hexName: (id: HexId) => string = (id) => id): Choice[] {
    const h = state.hexes[hex];
    const p = state.players[seat];
    if (p === undefined) return [];

    const d = state.pending[0];
    if (d !== undefined) {
        if (d.seat !== seat) return [];
        if (d.kind === "faction") {
            // 民间派系的专属决策：模块列出来的选项里，对着这一格的那几个（支持河流格，如机械师放塔）
            return factionChoices(state, d)
                .filter((c) => c.hex === hex)
                .map((c) => choice(state, seat, c.label, { t: "decide", id: d.id, choice: { kind: "faction", value: c.value } }));
        }
        if (d.kind === "palace") {
            return palaceChoices(state, d)
                .filter((c) => c.hex === hex)
                .map((c) => choice(state, seat, c.label, { t: "decide", id: d.id, choice: { kind: "palace", value: c.value } }));
        }
        if (d.kind === "shipPlace") {
            // 船扩：新拿到的帆船放到码头旁边哪一个河流格
            if (!d.options.includes(hex)) return [];
            return [choice(state, seat, "这艘帆船在这里下水", { t: "decide", id: d.id, choice: { kind: "shipPlace", hex } })];
        }
        if (h === undefined) return [];
        if (d.kind === "initialWorkshop") {
            // 奥马尔一共放 3 次（2 座工坊、1 座中立塔），每次自己选放哪个；工坊放完了就只能放塔，塔放过了就只能放工坊
            const result: Choice[] = [];
            // 民间派系开局放的可能不是工坊（看它的摆放单）；摆放单里还没放的有两种以上（圣禽族，M7-4）就每种一个按钮
            if (canPlaceSetupWorkshop(state, seat)) {
                const pieces = setupPieceChoices(state, seat);
                if (pieces.length >= 2) {
                    for (const structure of pieces) result.push(choice(state, seat, `在这里放初始${STRUCTURE_NAME[structure]}`, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex, structure } }));
                } else {
                    // 只剩一种：不是工坊的写上是什么（日志照着写；不写就是工坊，和以前的指令一样）
                    const piece = nextSetupPiece(state, seat);
                    result.push(choice(state, seat, `在这里放初始${STRUCTURE_NAME[piece]}`, { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex, ...(piece === "workshop" ? {} : { structure: piece }) } }));
                }
            }
            if (canPlaceSetupTower(state, seat)) result.push(choice(state, seat, "在这里放中立塔", { t: "decide", id: d.id, choice: { kind: "initialWorkshop", hex, structure: "tower" } }));
            return result;
        }
        if (d.kind === "spades") return spadeChoices(state, seat, hex, d);
        if (d.kind === "neutralBuilding") {
            const distance = terrainDistance(h.terrain, p.homeTerrain);
            const what = `中立${STRUCTURE_NAME[d.structure]}`;
            const base = [choice(state, seat,
                distance === 0 ? `在这里放${what}` : `改成${TERRAIN_NAME[p.homeTerrain]}（买 ${distance} 铲），放${what}`,
                { t: "decide", id: d.id, choice: { kind: "neutralBuilding", hex } },
                h.structure === null ? neutralBuildingCost(state, seat, hex) : {})];
            // 行动阶段：够不着的格子可以飞过去（宫殿板块 9）、挖隧道过去（鼹鼠）
            if (state.phase !== "actions" || h.structure !== null) return base;
            return [...base, ...flightChoices(state, seat, hex, base), ...tunnelChoices(state, seat, hex, base)];
        }
        if (d.kind === "upgradeWorkshop") {
            // 城市规划师组成城市：免费把一座工坊升成行会。只在自己的工坊上给按钮；DIY 版自己的学校也给（降成行会并得分）
            const move: Move = { t: "decide", id: d.id, choice: { kind: "upgradeWorkshop", hex } };
            if (h.structure?.owner !== seat) return [];
            if (h.structure.type === "school" && d.schoolVp !== undefined) return [choice(state, seat, `学校降成行会${d.schoolVp > 0 ? `（+${d.schoolVp} 分）` : "（不得分）"}`, move)];
            if (h.structure.type !== "workshop") return [];
            return [choice(state, seat, "免费升级成行会", move)];
        }
        if (d.kind === "chrono") {
            return [choice(state, seat, "在这里放时间旅行板块（供应区的 1 个学者放上去）", { t: "decide", id: d.id, choice: { kind: "chrono", hex } })];
        }
        if (d.kind === "travelMark") {
            // 拆城扩 35 时间旅行：时间旅行标记放到这一格（validateMove 会筛掉不能放的）
            return [choice(state, seat, "时间旅行标记放在这一格（以后在这格建工坊得 1 金币、1 本书）", { t: "decide", id: d.id, choice: { kind: "travelMark", hex } })];
        }
        if (d.kind === "dock") {
            // 船扩：码头标记放到自己哪一座临河建筑下面
            if (!d.options.includes(hex)) return [];
            return [choice(state, seat, "码头标记放在这座临河建筑下面", { t: "decide", id: d.id, choice: { kind: "dock", hex } })];
        }
        if (d.kind === "placeBuilding") {
            const what = `${d.neutral === true ? "中立" : ""}${d.double === true ? " 2 座" : ""}${STRUCTURE_NAME[d.structure]}`;
            return [choice(state, seat, `在这里放${what}`, { t: "decide", id: d.id, choice: { kind: "placeBuilding", hex } })];
        }
        if (d.kind === "bridge") {
            return bridgeOptions(state, seat, d.overLand === true)
                .filter((o) => o.a === hex || o.b === hex)
                .map((o) => choice(state, seat, `和 ${hexName(o.a === hex ? o.b : o.a)} 之间建桥`,
                    { t: "decide", id: d.id, choice: { kind: "bridge", a: o.a, b: o.b } }));
        }
        return [];
    }
    if (state.turn?.seat !== seat) return [];
    // 河流格（h === undefined）仍可对应派系行动 / 宫殿行动（如机械师移塔、武僧放豆）
    return [
        ...(h === undefined ? [] : turnHexChoices(state, seat, hex, hexName)),
        ...factionActionChoices(state, seat).filter((c) => c.hex === hex),
        ...palaceActionChoices(state, seat).filter((c) => c.hex === hex),
    ];
}

/**
 * 一个专属行动的一种选法（民间派系）：label 是"行动：选法"，hex 是这种选法对着哪一格（没有就是 undefined）。
 * 对着格子的选法，按钮上会再加上那一格在地图上的名字（引擎里的格子编号和地图上印的不一样，模块不用、也不该自己写格子编号）；
 * 只是"选哪一格"的选法，模块可以把 label 留空
 */
export interface FactionActionChoice extends Choice {
    hex?: HexId;
    /** 主行动还是自由行动 */
    main: boolean;
}

/** 民间派系现在能做的专属行动，每种选法一项：模块列出来的（factionActions），能不能做由引擎说了算 */
export function factionActionChoices(state: GameState, seat: Seat): FactionActionChoice[] {
    return factionActions(state, seat).flatMap((a) => {
        if (a.options === undefined) return [{ ...choice(state, seat, a.label, { t: "factionAction", action: a.action }), main: a.main }];
        return a.options.map((o) => ({
            ...choice(state, seat, o.label === "" ? a.label : `${a.label}：${o.label}`, { t: "factionAction", action: a.action, args: o.args }),
            main: a.main, ...(o.hex === undefined ? {} : { hex: o.hex }),
        }));
    });
}

/** 登记的 DIY 宫殿现在能做的专属行动，每种选法一项 */
export function palaceActionChoices(state: GameState, seat: Seat): FactionActionChoice[] {
    return palaceActions(state, seat).flatMap((a) => {
        if (a.options === undefined) return [{ ...choice(state, seat, a.label, { t: "palaceAction", action: a.action }), main: a.main }];
        return a.options.map((o) => ({
            ...choice(state, seat, o.label === "" ? a.label : `${a.label}：${o.label}`, { t: "palaceAction", action: a.action, args: o.args }),
            main: a.main, ...(o.hex === undefined ? {} : { hex: o.hex }),
        }));
    });
}

/** 自己的回合里，在这一格能做的事（民间派系的专属行动另算，见 hexChoices） */
function turnHexChoices(state: GameState, seat: Seat, hex: HexId, hexName: (id: HexId) => string): Choice[] {
    const h = state.hexes[hex];
    const p = state.players[seat];

    // 别人的时间旅行板块（过去与未来扩展）或领域封锁（无量空处）：不能改造、建造，只剩鼹鼠建桥
    if (h.structure === null && ((h.chrono !== undefined && h.chrono !== seat) || isHexLocked(state, hex))) return toolBridgeChoices(state, seat, hex, hexName);
    if (h.structure === null) {
        const distance = terrainDistance(h.terrain, p.homeTerrain);
        const discount = buildSpadeDiscount(state, p, hex, true);
        const buildSpades = Math.max(0, distance - discount);
        const coinPrice = palaceModified("coinSpadePrice", p, null, { state, player: p });
        const result: Choice[] = [];
        for (let spades = 1; spades <= distance; spades++) {
            const after = terraformToward(h.terrain, p.homeTerrain, spades);
            const maxCs = coinPrice !== null ? spades : 0;
            for (let cs = 0; cs <= maxCs; cs++) {
                const bd = paidSpadesBreakdown(state, p, spades, cs);
                if (bd === null) continue;
                const tag = cs > 0 ? `（其中 ${cs} 铲用 ${cs * coinPrice!} 金币买）` : "";
                result.push(choice(state, seat, `改造 ${spades} 铲，变成${TERRAIN_NAME[after]}${tag}`,
                    { t: "terraformAndBuild", hex, spades, build: false, ...(cs > 0 ? { coinSpades: cs } : {}) }, bd.cost));
            }
        }
        const maxBuildCs = coinPrice !== null ? buildSpades : 0;
        const hasShip = shipNextTo(state, seat, hex) !== null;
        // 双筑人：一格一次放两座工坊（付两份建造费用；飞工坊/船只这类减费只减第一座，第二座照付，
        // 第二座付了钱还能再用另一艘相邻的船殖民）
        const stacked = factionModule(p.faction)?.stackedBuild === true && (p.buildingsLeft.workshop ?? 0) >= 2;
        const nearShips = stacked ? shipsNextTo(state, seat, hex).length : 0;
        for (let cs = 0; cs <= maxBuildCs; cs++) {
            const bd = paidSpadesBreakdown(state, p, buildSpades, cs);
            if (bd === null) continue;
            const discountTag = discount > 0 && distance > 0 ? `（减 ${Math.min(distance, discount)} 铲）` : "";
            const coinTag = cs > 0 ? `（其中 ${cs} 铲用 ${cs * coinPrice!} 金币买）` : "";
            const baseLabel = buildSpades === 0 ? `建工坊${discountTag}` : `改造 ${buildSpades} 铲并建工坊${discountTag}${coinTag}`;
            result.push(choice(state, seat, baseLabel,
                { t: "terraformAndBuild", hex, spades: buildSpades, build: true, ...(cs > 0 ? { coinSpades: cs } : {}) },
                addBundles(bd.cost, BUILD_WORKSHOP_COST)));
            // 船扩：这一格旁边有自己的帆船时，还可以退掉一艘船，把工坊的 1 工具、2 金币免掉
            if (hasShip) {
                result.push(choice(state, seat,
                    `${baseLabel}：退 1 艘帆船，免掉工坊的 1 工具、2 金币（建完可选失 1 分换 1 箱）`,
                    { t: "terraformAndBuild", hex, spades: buildSpades, build: true, shipPay: true, ...(cs > 0 ? { coinSpades: cs } : {}) },
                    bd.cost));
            }
            if (!stacked) continue;
            const twice = addBundles(bd.cost, scaleBundle(BUILD_WORKSHOP_COST, 2));
            const dense = buildSpades === 0 ? `建 2 座工坊${discountTag}` : `改造 ${buildSpades} 铲并建 2 座工坊${discountTag}${coinTag}`;
            result.push(choice(state, seat, dense, { t: "terraformAndBuild", hex, spades: buildSpades, build: true, double: true, ...(cs > 0 ? { coinSpades: cs } : {}) }, twice));
            if (nearShips >= 1) {
                result.push(choice(state, seat, `${dense}：退 1 艘帆船，免掉第一座的 1 工具、2 金币（第二座照付）`,
                    { t: "terraformAndBuild", hex, spades: buildSpades, build: true, double: true, shipPay: true, ...(cs > 0 ? { coinSpades: cs } : {}) },
                    addBundles(bd.cost, BUILD_WORKSHOP_COST)));
            }
            if (nearShips >= 2) {
                result.push(choice(state, seat, `${dense}：退 2 艘帆船，两座的 1 工具、2 金币都免掉`,
                    { t: "terraformAndBuild", hex, spades: buildSpades, build: true, double: true, shipPay: true, shipPay2: true, ...(cs > 0 ? { coinSpades: cs } : {}) },
                    bd.cost));
            }
        }
        return [...result, ...flightChoices(state, seat, hex, result), ...tunnelChoices(state, seat, hex, result), ...toolBridgeChoices(state, seat, hex, hexName)];
    }
    if (h.structure.owner !== seat) {
        // 探险家（DIY）：建工坊时可以把工坊当成"别人那一格的第二座建筑"放上去（不付铲子、不改地形，付 1 工具 2 金币）
        const result: Choice[] = [];
        if (factionModule(p.faction)?.outpostBuild === true && canOutpostHere(state, seat, hex)) {
            result.push(choice(state, seat, "在这里建外派工坊（当这一格的第二座；不付铲子、不改地形）",
                { t: "terraformAndBuild", hex, spades: 0, build: true, outpost: true }, BUILD_WORKSHOP_COST));
        }
        return [...result, ...toolBridgeChoices(state, seat, hex, hexName)];
    }
    const result: Choice[] = [];
    if (!h.structure.neutral) {
        const from = h.structure.type;
        // 双筑人：一格两座同类建筑只能两座一起升（一次付两座的钱）；探险家外派工坊在第二座时不挡主建筑单升
        if (isStacked(h) && !hasOutpost(h) && factionModule(p.faction)?.stackedUpgrade === true) {
            for (const [to, second] of stackedUpgradeTargets(state, seat, hex)) {
                const two = to === second ? `2 座${STRUCTURE_NAME[to]}` : `1 ${STRUCTURE_NAME[to]} + 1 ${STRUCTURE_NAME[second]}`;
                result.push(choice(state, seat, `两座一起升级成 ${two}`, { t: "upgrade", hex, to, second }, upgradeCost(state, seat, hex, to, second)));
            }
        } else {
            // 能升成什么问引擎（M7-4）：官方路线以外，民间派系可以改（造物师的学校升宫殿、行会不能升宫殿）；没开船扩时不列船厂
            for (const to of UPGRADE_TARGETS.filter((t) => (t !== "shipyard" || shipsOf(state)) && modified("canUpgrade", p, UPGRADE_FROM[t] === from, { state, player: p, hex, from, to: t }))) {
                result.push(choice(state, seat, `升级成${STRUCTURE_NAME[to]}`, { t: "upgrade", hex, to }, upgradeCost(state, seat, hex, to)));
            }
        }
    }
    // 手上有附楼才给这个按钮，免得每座建筑都多一个灰按钮
    if (p.annexes > 0 && !h.structure.annex) {
        result.push(choice(state, seat, `放附楼（手上还有 ${p.annexes} 个）`, { t: "placeAnnex", hex }));
    }
    // 宫殿板块 3、4 的特殊行动对一座建筑做（支持女帝第二块宫殿板块）：只在对得上的建筑上给按钮
    for (const palace of palaceTilesOf(p)) {
        const building = palaceTileDef(palace, state.options).special?.building;
        const target = building === "downgradeSchool" ? "school" : building === "upgradeWorkshop" ? "workshop" : null;
        if (target !== null && h.structure.type === target && !h.structure.neutral) {
            result.push(choice(state, seat, `宫殿特殊行动：${palaceEffect(palace, state.options).replace(/^特殊行动：/, "")}`,
                { t: "specialAction", source: `palace:${palace}`, hex }));
        }
    }
    return [...result, ...toolBridgeChoices(state, seat, hex, hexName)];
}

/**
 * 鼹鼠：能挖隧道到 hex 的话，每个选项再加一个"挖隧道过去"的版本（多付 1 工具，得分）。
 * 挨着自己建筑的、隔得太远的不列；工具不够的照样列出来（按钮变灰，写着原因）
 */
function tunnelChoices(state: GameState, seat: Seat, hex: HexId, base: Choice[]): Choice[] {
    const tunnel = factionOf(state, seat).tunnel;
    if (tunnel === undefined || validateTunnel(state, seat, hex) !== null) return [];
    const vp = tunnel.vp[state.options.playerCount] ?? 0;
    const levels = tunnel.levels > 0 ? `，学科前进 ${tunnel.levels} 级` : "";
    const dig = (m: Move): Move => {
        if (m.t === "terraformAndBuild") return { ...m, tunnel: true };
        if (m.t === "decide" && m.choice.kind === "spades" && !("skip" in m.choice)) return { ...m, choice: { ...m.choice, tunnel: true } };
        if (m.t === "decide" && m.choice.kind === "neutralBuilding" && !("skip" in m.choice)) return { ...m, choice: { ...m.choice, tunnel: true } };
        return m;
    };
    return base.map((c) => choice(state, seat, `挖隧道过去，${c.label}（付 ${tunnelTools(state, seat)} 工具，得 ${vp} 分${levels}）`,
        dig(c.move), addBundles(c.cost, { tools: tunnelTools(state, seat) })));
}

/** 鼹鼠：主行动"付 1 工具建桥"，hex 是桥的一头（桥可以跨过陆地格）。不是鼹鼠的返回空 */
function toolBridgeChoices(state: GameState, seat: Seat, hex: HexId, hexName: (id: HexId) => string): Choice[] {
    if (factionOf(state, seat).toolBridge !== true) return [];
    return bridgeOptions(state, seat, true, true)
        .filter((o) => o.a === hex || o.b === hex)
        .map((o) => choice(state, seat, `付 1 工具，和 ${hexName(o.a === hex ? o.b : o.a)} 之间建桥`, { t: "toolBridge", a: o.a, b: o.b }, { tools: 1 }));
}

/**
 * 宫殿板块 9：能飞到 hex 的话，每个选项再加一个"飞过去"的版本（多付 1 学者，得 5 分；DIY 版 3 分、学科前进 1 级）。
 * 相邻的格子不用飞、太远的飞不到，这两种不列；只是学者不够的照样列出来（按钮变灰，写着原因）
 */
function flightChoices(state: GameState, seat: Seat, hex: HexId, base: Choice[]): Choice[] {
    const reward = flightReward(state.players[seat], state.options);
    const error = validateFlight(state, seat, hex);
    if (reward === null || (error !== null && error !== "insufficient-resources")) return [];
    const gain = `得 ${reward.vp} 分${reward.levels > 0 ? `，任选一门学科前进 ${reward.levels} 级` : ""}`;
    const fly = (m: Move): Move => {
        if (m.t === "terraformAndBuild") return { ...m, flight: true };
        if (m.t === "decide" && m.choice.kind === "spades" && !("skip" in m.choice)) return { ...m, choice: { ...m.choice, flight: true } };
        if (m.t === "decide" && m.choice.kind === "neutralBuilding" && !("skip" in m.choice)) return { ...m, choice: { ...m.choice, flight: true } };
        return m;
    };
    return base.map((c) => choice(state, seat, `飞过去，${c.label}（付 1 学者，${gain}）`, fly(c.move), addBundles(c.cost, { scholars: 1 })));
}

/**
 * 免费铲子用在 hex 的两种做法：只改造（只用免费铲子，能改多少改多少），改到家园地形再建工坊（铲子不够用工具补）。
 * 按钮上写清楚会变成什么地形、会不会剩铲子。这次改造并建造还没飞过的话，再加上飞过去的版本。
 * 顺序（不管铲子从哪来）：这一格改成家园地形了，多的才能用到下一格；多的铲子只能改造，不能买铲子；
 * 行动阶段的铲子：第一格有多的铲子时这一步不给"并建工坊"，多的都用完以后在第一格上给"建工坊"
 */
function spadeChoices(state: GameState, seat: Seat, hex: HexId, d: Extract<Decision, { kind: "spades" }>): Choice[] {
    const { id, spades, canBuild } = d;
    const p = state.players[seat];
    const h = state.hexes[hex];
    const distance = terrainDistance(h.terrain, p.homeTerrain);
    const move: Move = { t: "decide", id, choice: { kind: "spades", hex, build: false } };
    const free = d.freeWorkshop === true; // 蜥蜴组成城市以后的那一次：建工坊不花钱
    // 双筑人：同一格可以一次放两座（第二座照付 1 工具 2 金币；旁边有船时第二座也能用船抵）
    const stacked = factionModule(p.faction)?.stackedBuild === true && (p.buildingsLeft.workshop ?? 0) >= 2;
    const shipsHere = stacked ? shipsNextTo(state, seat, hex).length : 0;
    const extra = d.firstHex !== undefined; // 第一格已经改成家园地形了：现在用的是多的铲子，或者只剩建不建
    if (extra && spades === 0) {
        // 铲子都用完了：只能在第一格建工坊（不建的按钮在提示栏里）；旁边有自己的帆船时也可退船免掉工坊花费
        if (hex !== d.firstHex) return [];
        const hasShip = !free && shipNextTo(state, seat, hex) !== null;
        return [
            choice(state, seat, "建工坊", { t: "decide", id, choice: { kind: "spades", hex, build: true } }, free ? {} : BUILD_WORKSHOP_COST),
            ...(hasShip ? [choice(state, seat,
                "建工坊：退 1 艘帆船，免掉工坊的 1 工具、2 金币（建完可选失 1 分换 1 箱）",
                { t: "decide", id, choice: { kind: "spades", hex, build: true, shipPay: true } })] : []),
            ...(stacked ? [
                choice(state, seat, "建 2 座工坊（第二座付 1 工具 2 金币）",
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true } },
                    addBundles(free ? {} : BUILD_WORKSHOP_COST, BUILD_WORKSHOP_COST)),
                ...(hasShip ? [choice(state, seat, "建 2 座工坊：第一座退 1 艘帆船抵费（第二座照付）",
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay: true } },
                    BUILD_WORKSHOP_COST)] : []),
                ...(free && shipsHere >= 1 ? [choice(state, seat, "建 2 座工坊：第二座退 1 艘帆船抵费",
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay2: true } })] : []),
                ...(hasShip && shipsHere >= 2 ? [choice(state, seat, "建 2 座工坊：退 2 艘帆船，两座都免掉 1 工具 2 金币",
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay: true, shipPay2: true } })] : []),
            ] : []),
        ];
    }
    const discount = buildSpadeDiscount(state, p, hex, true);
    const buildNeeded = Math.max(0, distance - discount);
    if (distance === 0 || (spades === 0 && free && buildNeeded === 0)) {
        // 蜥蜴的免费工坊（或边缘免铲减到 0 铲）：可以直接建在家园地形或免铲格上；铲子还没用的话，等于放弃铲子
        if (!free) return [choice(state, seat, "这里已经是家园地形，铲子用不上", move)];
        // 二选一的另一样（anyHome，蜥蜴 DIY@洛瑞）：不用铲子，工坊放到任意一个空的家园地形格上，够不着的也行
        const label = d.anyHome === true ? (spades > 0 ? "不用免费铲子，把工坊放在这里（不花钱，不用在范围内）" : "把工坊放在这里（不花钱，不用在范围内）")
            : spades > 0 ? "放弃免费铲子，在这里建免费工坊（不花钱）" : "建免费工坊（不花钱）";
        return [
            choice(state, seat, label, { t: "decide", id, choice: { kind: "spades", hex, build: true } }),
            ...(stacked ? [
                choice(state, seat, `${label}，同格再放 1 座（第二座付 1 工具 2 金币）`,
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true } }, BUILD_WORKSHOP_COST),
                ...(shipsHere >= 1 ? [choice(state, seat, `${label}，同格再放 1 座：第二座退 1 艘帆船抵费`,
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay2: true } })] : []),
            ] : []),
        ];
    }
    const topUp = d.topUp === true;
    if (spades === 0 && !topUp) return []; // 蜥蜴的铲子已经用掉（或者放弃）了，免费工坊只能建在家园地形或免铲格上
    const most = Math.min(spades, distance);
    // 这一格改成家园地形了，多的才能用到下一格，不然作废
    const leftText = (used: number) => {
        const left = spades - used;
        if (left <= 0) return "";
        if (used < distance) return `，剩 ${left} 把作废`;
        // 行动阶段的铲子的第一格：多的铲子用完以后，再决定这里建不建工坊
        return !extra && canBuild ? `，剩 ${left} 把下一格用（用完再决定这里建不建工坊）` : `，剩 ${left} 把下一格用`;
    };
    const rest = leftText(most);
    // 只改造：用 1 把、2 把……最多用到"剩下的"和"还差的"里小的那个；用满的那一项就是不填 use 的写法
    const result: Choice[] = [];
    for (let k = 1; k <= most; k++) {
        const after = terraformToward(h.terrain, p.homeTerrain, k);
        const m: Move = k === most ? move : { t: "decide", id, choice: { kind: "spades", hex, build: false, use: k } };
        result.push(choice(state, seat, `只改造 ${k} 铲：变成${TERRAIN_NAME[after]}${leftText(k)}`, m));
    }
    const coinPrice = palaceModified("coinSpadePrice", p, null, { state, player: p });
    // 付工具/金币直接改成家园地形、不建工坊：免费铲子不够时才有意义；开局、轮末学科奖励的铲子及拆城 1 书补铲建工坊不行
    if (canBuild && distance > spades && !extra && !topUp) {
        const paid = distance - spades;
        const maxCs = coinPrice !== null ? paid : 0;
        for (let cs = 0; cs <= maxCs; cs++) {
            const bd = paidSpadesBreakdown(state, p, paid, cs);
            if (bd === null) continue;
            const tag = cs > 0 ? `（其中 ${cs} 铲用 ${cs * coinPrice!} 金币买）` : "";
            result.push(choice(state, seat, `付工具改成${TERRAIN_NAME[p.homeTerrain]}，不建工坊（另买 ${paid} 铲）${tag}`,
                { t: "decide", id, choice: { kind: "spades", hex, build: false, toHome: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                bd.cost));
        }
    }
    // 有多的铲子时先不能建（用完再问；边D减铲建工坊可直接建）；多的铲子用在别的格子时也不能建
    if (canBuild && !extra && (distance >= spades || discount > 0)) {
        const bought = Math.max(0, buildNeeded - spades);
        const maxCs = coinPrice !== null ? bought : 0;
        const discountTag = discount > 0 && distance > 0 ? `（减 ${Math.min(distance, discount)} 铲）` : "";
        const hasShip = !free && shipNextTo(state, seat, hex) !== null;
        for (let cs = 0; cs <= maxCs; cs++) {
            const bd = paidSpadesBreakdown(state, p, bought, cs);
            if (bd === null) continue;
            const coinTag = cs > 0 ? `（其中 ${cs} 铲用 ${cs * coinPrice!} 金币买）` : "";
            const cost = addBundles(bd.cost, free ? {} : BUILD_WORKSHOP_COST);
            const baseLabel = `改成${TERRAIN_NAME[p.homeTerrain]}并建工坊${free ? "（工坊不花钱）" : ""}${discountTag}${bought > 0 ? `（另买 ${bought} 铲）` : ""}${coinTag}${rest}`;
            result.push(choice(state, seat, baseLabel,
                { t: "decide", id, choice: { kind: "spades", hex, build: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                cost));
            if (hasShip) {
                result.push(choice(state, seat,
                    `${baseLabel}：退 1 艘帆船，免掉工坊的 1 工具、2 金币（建完可选失 1 分换 1 箱）`,
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, shipPay: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                    bd.cost));
            }
            if (!stacked) continue;
            const two = addBundles(free ? {} : BUILD_WORKSHOP_COST, BUILD_WORKSHOP_COST);
            result.push(choice(state, seat, `${baseLabel}，同格再放 1 座（第二座付 1 工具 2 金币）`,
                { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                addBundles(bd.cost, two)));
            if (hasShip) {
                result.push(choice(state, seat, `${baseLabel}，同格再放 1 座：第一座退 1 艘帆船抵费（第二座照付）`,
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                    addBundles(bd.cost, BUILD_WORKSHOP_COST)));
            }
            if (free && shipsHere >= 1) {
                result.push(choice(state, seat, `${baseLabel}，同格再放 1 座：第二座退 1 艘帆船抵费`,
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay2: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                    bd.cost));
            }
            if (hasShip && shipsHere >= 2) {
                result.push(choice(state, seat, `${baseLabel}，同格再放 1 座：退 2 艘帆船，两座都免掉工坊花费`,
                    { t: "decide", id, choice: { kind: "spades", hex, build: true, double: true, shipPay: true, shipPay2: true, ...(cs > 0 ? { coinSpades: cs } : {}) } },
                    bd.cost));
            }
        }
    }
    // 开局、轮末科学奖励给的铲子不能挖隧道，挖过一次以后剩下的铲子也不能再挖，引擎会说不行，这里就不列了
    const tunnel = state.phase === "actions" && d.tunneled !== true ? tunnelChoices(state, seat, hex, result) : [];
    return d.flown === true ? [...result, ...tunnel] : [...result, ...flightChoices(state, seat, hex, result), ...tunnel];
}

/** 待决策是"放初始工坊""用免费铲子""建桥""放中立建筑""放建筑""放时间旅行板块""放码头标记""帆船下水"时，地图上哪些格子可以点 */
export function decisionTargets(state: GameState, geo: MapGeometry, seat: Seat): Set<HexId> {
    const d = state.pending[0];
    const targets = new Set<HexId>();
    if (d === undefined || d.seat !== seat || !["initialWorkshop", "spades", "bridge", "neutralBuilding", "placeBuilding", "chrono", "travelMark", "upgradeWorkshop", "faction", "palace", "dock", "shipPlace"].includes(d.kind)) return targets;
    // 船扩：帆船下水只能放在码头旁边的河流格上，而河流格不在 state.hexes 里（hexChoices 第一句拿不到格子就返回空），
    // 走下面的循环永远亮不起来，所以这里直接照着决策给的选项点亮框
    if (d.kind === "shipPlace") {
        for (const hex of d.options) if (geo.byId[hex]?.river === true) targets.add(hex);
        return targets;
    }
    for (const h of geo.hexes) {
        // 帆船下水点就是河流格，派系/宫殿专属决策也可能指向河流格（如机械师开局放塔）
        if (h.river && d.kind !== "faction" && d.kind !== "palace") continue;
        if (hexChoices(state, seat, h.id).some((c) => c.error === null)) targets.add(h.id);
    }
    return targets;
}

/** 6 个能量行动，按游戏板上的顺序 */
export const POWER_ACTIONS: PowerActionId[] = ["bridge", "scholar", "tools2", "coins7", "spade1", "spade2"];

/**
 * 船扩：主版图下面新加的 3 个公共行动（花 4 能量）。规则和上面 6 个一样（一格一轮一次、用过的盖 X），
 * 只是画在版图外面，所以单独一排按钮（ExtraActions.tsx），不叠在底图上
 */
export const EXTRA_POWER_ACTIONS: PowerActionId[] = ["bridge4", "ship4", "shipMove4"];

/** 这一局版图外面那一排公共行动是哪 3 个：开拆城就是拆城池已登记的那 3 个，否则船扩那 3 个（都没有就空） */
export function extraPowerActions(state: Pick<GameState, "options" | "contractVersion">): PowerActionId[] {
    if (rebuildOf(state)) return registeredPowerActions("rebuild");
    return shipsOf(state) ? EXTRA_POWER_ACTIONS : [];
}

/**
 * 能量行动：每个一个选项，花多少能量（魔术师少花 1 个）。
 * 魔术师、机械人（DIY）这一格这轮已经有人做过的话，再加一个"派系特殊行动：照样做"的选项。
 * 能改用金币付的派系（通灵者 pyc）：上面每一个选项后面再跟一个"用金币付"的（move.pay 是 "coins"）；别的派系没有
 */
export function powerActionChoices(state: GameState, seat: Seat): Choice[] {
    const result: Choice[] = [];
    const payCoins = canPayPowerActionWithCoins(state, seat);
    const add = (label: string, move: Extract<Move, { t: "powerAction" }>, power: number) => {
        result.push(choice(state, seat, label, move, { power }));
        if (payCoins) result.push(choice(state, seat, `${label}（用金币付）`, { ...move, pay: "coins" }, { coins: power }));
    };
    for (const id of [...POWER_ACTIONS, ...extraPowerActions(state)]) {
        const power = powerActionCost(state, seat, id).power;
        add(powerActionLabel(id), { t: "powerAction", id }, power);
        if (hasOccupiedSpecial(state, seat, "power") && state.board.powerActionsUsed.includes(id)) {
            add(`${powerActionLabel(id)}（派系特殊行动：已经有人做过也能做）`, { t: "powerAction", id, occupied: true }, power);
        }
    }
    return result;
}

/** seat 的派系做能量行动能不能改用金币付（通灵者 pyc） */
export function canPayPowerActionWithCoins(state: GameState, seat: Seat): boolean {
    return state.players[seat] !== undefined && factionOf(state, seat).powerActionCoins === true;
}

/**
 * 能量不够做 move 时，先牺牲几次能量就够了（每次：碗 II 里 2 个能量，1 个移出游戏、1 个进碗 III）。
 * 返回要连着发的指令：本来就能做是 [move]；牺牲 n 次以后能做是 [牺牲 n 次, move]；怎么都做不了是 null
 */
export function withSacrifice(state: GameState, seat: Seat, move: Move): Move[] | null {
    if (validateMove(state, seat, move) === null) return [move];
    const p = state.players[seat];
    if (p === undefined) return null;
    for (let times = 1; times * 2 <= p.power[1]; times++) {
        const sacrifice: Move = { t: "sacrificePower", times };
        if (validateMove(state, seat, sacrifice) !== null) return null;
        if (validateMove(applyMove(state, seat, sacrifice).state, seat, move) === null) return [sacrifice, move];
    }
    return null;
}

/** 一个能量行动的做法：要连着发的指令（先牺牲 times 次能量再做，或者直接做） */
export interface PowerPlan {
    move: Extract<Move, { t: "powerAction" }>;
    plan: Move[];
    /** 先牺牲几次能量（0：碗 III 本来就够） */
    times: number;
}

/**
 * 现在能做的能量行动，包括牺牲几次能量以后才够的。
 * 魔术师（DIY）"已经有人做过也能做"的那种也在里面（move.occupied 为真）；
 * 用金币付的（move.pay 是 "coins"，通灵者 pyc）也在里面，金币够才有（牺牲能量帮不上忙）
 */
export function powerPlans(state: GameState, seat: Seat): PowerPlan[] {
    const out: PowerPlan[] = [];
    for (const c of powerActionChoices(state, seat)) {
        if (c.move.t !== "powerAction") continue;
        const plan = c.move.pay === "coins" ? (c.error === null ? [c.move] : null) : withSacrifice(state, seat, c.move);
        if (plan === null) continue;
        out.push({ move: c.move, plan, times: plan[0].t === "sacrificePower" ? plan[0].times : 0 });
    }
    return out;
}

/** 能量行动按钮下面那行小字：付 n 金币，或者花 n 能量（先牺牲几次） */
export function powerPayText(cost: number, pay: "coins" | undefined, times: number): string {
    return pay === "coins" ? `付 ${cost} 金币` : `花 ${cost} 能量${times > 0 ? `，先牺牲 ${times} 次` : ""}`;
}

/** 牺牲 n 次能量的说明（碗 II 里 2n 个：n 个移出游戏、n 个进碗 III） */
export function sacrificeText(times: number): string {
    return `先自动牺牲 ${times} 次能量（碗 II 里 ${times * 2} 个：${times} 个移出游戏、${times} 个进碗 III）`;
}

/**
 * 付 n 本书的一种默认付法：先从手上最多的颜色付，这样剩下的颜色更平均。书不够返回 null。
 * 只是给界面一个起点，玩家可以自己改
 */
export function autoBooks(p: PlayerState, n: number): BookPayment | null {
    const pay: Record<Discipline, number> = { banking: 0, law: 0, engineering: 0, medicine: 0 };
    for (let i = 0; i < n; i++) {
        const best = DISCIPLINES.filter((x) => p.books[x] - pay[x] > 0)
            .sort((a, b) => (p.books[b] - pay[b]) - (p.books[a] - pay[a]))[0];
        if (best === undefined) return null;
        pay[best]++;
    }
    return Object.fromEntries(DISCIPLINES.filter((x) => pay[x] > 0).map((x) => [x, pay[x]]));
}

/**
 * 书本行动：本局翻开的每一个一个选项，用默认付法问引擎。书不够时问引擎用"全付银行书"，拿到不够的原因。
 * 这轮已经有人做过的：机械人（DIY）用派系特殊行动照样能做（occupied）
 */
export function bookActionChoices(state: GameState, seat: Seat): Choice[] {
    const p = state.players[seat];
    return state.board.bookActions.map((id: BookActionId) => {
        const cost = bookActionCost(id) ?? 0;
        const books = autoBooks(p, cost) ?? { banking: cost };
        const occupied = bookOccupied(state, seat, id);
        const label = `${bookActionLabel(id, state.options)}${occupied ? "（派系特殊行动：已经有人做过也能做）" : ""}`;
        return choice(state, seat, label, { t: "bookAction", id, books, ...(occupied ? { occupied } : {}) }, { books: { gray: cost } });
    });
}

/** 这个书本行动这轮已经有人做过，seat 有机械人（DIY）"做有人做过的行动"的派系特殊行动：做它要写 occupied */
export function bookOccupied(state: GameState, seat: Seat, id: BookActionId): boolean {
    return state.board.bookActionsUsed.includes(id) && hasOccupiedSpecial(state, seat, "book");
}

/** 特殊行动：派系板、回合奖励板块、能力板块、宫殿板块、创新板块上的 */
export function specialActionChoices(state: GameState, seat: Seat): Choice[] {
    const p = state.players[seat];
    if (p === undefined) return [];
    const result: Choice[] = [];
    const faction = factionOf(state, seat).special;
    if (faction !== undefined) {
        const free = faction.freeAction === true ? "，不算主行动" : "";
        result.push(choice(state, seat, `派系板：获得 ${describeBundle(faction.gain)}${free}`, { t: "specialAction", source: "faction" }));
    }
    // 圣者 pyc：立刻拿学科奖励。第 1~5 轮一个按钮（这一轮的），第 6 轮第 1~5 轮各一个；按钮上写按现在的学科等级能拿到什么
    const bonusAction = factionOf(state, seat).scienceBonusAction;
    if (bonusAction !== undefined) {
        const rounds = state.round === LAST_ROUND ? [1, 2, 3, 4, 5] : [state.round];
        for (const round of rounds) {
            if (round < 1) continue;
            const { gain, spades } = scienceBonusOf(state, seat, round, bonusAction.levels);
            const what = describeBundle(spades > 0 ? { ...gain, spades } : gain) || "按现在的学科等级什么都拿不到";
            const move: Move = state.round === LAST_ROUND ? { t: "specialAction", source: "faction", round } : { t: "specialAction", source: "faction" };
            result.push(choice(state, seat, `派系板：拿第 ${round} 轮的学科奖励（${what}）`, move));
        }
    }
    for (const tile of new Set(bonusTilesOf(p))) {
        const label = bonusSpecialLabel(tile, state.options);
        if (label !== undefined) {
            result.push(choice(state, seat, label, { t: "specialAction", source: `bonus:${tile}` }));
        }
    }
    for (const c of p.competencies) {
        if (!competencyHasSpecial(c)) continue;
        const label = competencyLabel(c, state.options);
        result.push(choice(state, seat, `能力板块「${label.short}」：${label.text.replace(/^特殊行动：/, "")}`,
            { t: "specialAction", source: `competency:${c}` }));
    }
    // 宫殿板块的特殊行动（支持女帝第二块宫殿板块）。3、4 要选一座建筑，在地图上点那座建筑做（hexChoices），这里不列
    for (const palace of palaceTilesOf(p)) {
        const palaceMod = palaceModule(palace);
        const palaceSpecial = palaceTileDef(palace, state.options).special;
        if (palaceMod?.special !== undefined) {
            const text = palaceEffect(palace, state.options).replace(/^.*特殊行动：/, "").replace(/；.*$/, "");
            result.push(choice(state, seat, `${palaceName(palace)}：${text}`, { t: "specialAction", source: `palace:${palace}` }));
        } else if (palaceSpecial?.orSailing !== undefined) {
            // 二选一（宫殿板块 2 的 DIY 版）：两个按钮
            const source = `palace:${palace}`;
            result.push(
                choice(state, seat, `宫殿板块 #${palace}：一次改造并建造，带 ${palaceSpecial.spades ?? 0} 把免费铲子`, { t: "specialAction", source, pick: "spades" }),
                choice(state, seat, `宫殿板块 #${palace}：航行轨免费前进 ${palaceSpecial.orSailing} 格（照常拿奖励）`, { t: "specialAction", source, pick: "sailing" }),
            );
        } else if (palaceSpecial !== undefined && palaceSpecial.building === undefined) {
            const text = palaceEffect(palace, state.options).replace(/^特殊行动：/, "").replace(/；.*$/, "");
            result.push(choice(state, seat, `${palaceName(palace)}：${text}`, { t: "specialAction", source: `palace:${palace}` }));
        }
    }
    for (const i of p.innovations) {
        if (innovationDef(i, state.options).special === undefined) continue;
        const label = innovationLabel(i, state.options);
        const text = label.text.replace(/^.*特殊行动：/, "");
        result.push(choice(state, seat, `创新板块「${label.name}」：${text}`, { t: "specialAction", source: `innovation:${i}` }));
    }
    const skillDef = shipSkillDef(p);
    if (skillDef !== undefined && p.buildingsLeft.shipyard === 0) {
        const text = skillDef.text.replace(/^特殊行动：/, "").split("；")[0];
        result.push(choice(state, seat, `船厂技能板块 ${skillDef.id}：${text}`, { t: "specialAction", source: SHIP_SKILL_SOURCE }));
    }
    return result;
}

/** pass 的选项：第 1~5 轮从场上拿一块回合奖励板块（连同上面的金币）；第 6 轮只有一个不拿板块的选项 */
export function passChoices(state: GameState, seat: Seat): Choice[] {
    if (state.round === LAST_ROUND) return [choice(state, seat, "结束本轮（最后一轮，不拿板块）", { t: "pass", bonusTile: null })];
    return state.board.bonusTiles.map((t) => choice(state, seat,
        `「${bonusTileLabel(t.id, state.options).short}」${t.coins > 0 ? ` +${t.coins} 金币` : ""}`,
        { t: "pass", bonusTile: t.id }));
}

/** 一门学科能派学者的选项：放到 4 个学者格里的某一格（格子被占了引擎会说 space-occupied），或者退回供应区 */
export function scholarChoices(state: GameState, seat: Seat, d: Discipline): Choice[] {
    const result = SCHOLAR_SPACE_LEVELS.map((levels, space) =>
        choice(state, seat, `第 ${space + 1} 格 +${levels} 级`, { t: "sendScholar", discipline: d, space }));
    result.push(choice(state, seat, "退回 +1 级", { t: "sendScholar", discipline: d, space: "return" }));
    return result;
}

/** 改造的预览：从现在的地形开始，每多一铲变成什么，直到变成家园地形 */
export function terraformSteps(from: Terrain, home: Terrain): Terrain[] {
    const steps = [from];
    for (let s = 1; s <= terrainDistance(from, home); s++) steps.push(terraformToward(from, home, s));
    return steps;
}
