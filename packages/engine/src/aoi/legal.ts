// 列出某位玩家现在能做的所有指令。做法很笨但不会错：把"可能的指令"都列出来，再一条条问 validateMove。
// 用处：前端高亮能点的东西；测试里的随机对局机器人。
//  - 有人在等决定时，只有那个人能回应；同一个人连在一起的几个决定并列，每一个的选项都列（decide.ts 的 decisionGroup）
//  - 自由行动（转换、牺牲能量）只列"做 1 次"的；隔河组城每格能用的河一条
//  - 书本行动、研发创新、选书的颜色列出所有付法 / 分法
import { BUILD_WORKSHOP_COST, DISCIPLINES, LAST_ROUND, UPGRADE_FROM, allPowerActionIds, bookActionCost } from "./constants.js";
import { innovationDef } from "./content/innovations.js";
import { palaceTileDef } from "./content/palaceTiles.js";
import { palaceTilesOf } from "./palace.js";
import { CONVERSIONS } from "./convert.js";
import { canOutpostHere, canBuildHere, buildSpadeDiscount } from "./build.js";
import { stackedUpgradeTargets } from "./upgrade.js";
import { bridgeOptions } from "./bridge.js";
import { factionOf, swapTowerOptions, upgradeWorkshopOptions } from "./faction.js";
import { futuristSetups } from "./futurist.js";
import { riverCityOptions } from "./city.js";
import { canSingleUpgradeHex, isStacked } from "./stack.js";
import { competencyHasSpecial } from "./specialActions.js";
import { chronoOptions, occupiedError } from "./chrono.js";
import { travelMarkOptions } from "./rebuild.js";
import { decisionGroup, focusDecision } from "./decide.js";
import { bonusTilesOf, factionActions, factionChoices, factionModule, isHexLocked } from "./extension.js";
import { palaceActions, palaceChoices, palaceModified, palaceModule } from "./palaceExtension.js";
import { canPlaceSetupTower, canPlaceSetupWorkshop, defaultCustomBonusTilesChoice, defaultCustomSetupChoice, setupPieceChoices } from "./setup.js";
import { innovationCost, innovationCostVariants } from "./innovation.js";
import { innovationBookDiscountOf } from "./content/bonusTiles.js";
import { validateMove } from "./move.js";
import { SHIP_OPTION_IDS, clearXOnly, shipExchangePicks, shipMoveXSources } from "./shipyard.js";
import { payPower } from "./power.js";
import { shipNextTo, shipReach, shipStepCost, shipTargets, shipsNextTo, shipsOnMap, validateShipMoveStart } from "./ships.js";
import { bookPayChoices, SHIP_SKILL_SOURCE, validateShipSkillAction } from "./shipSkills.js";
import { terrainDistance } from "./terrain.js";
import { isInReach } from "./reach.js";
import { payResources } from "./resources.js";
import {
    CONTRACT_VERSION,
    type BookPayment, type BuildingType, type ConversionId, type Decision, type Discipline, type GameState, type HexId, type Move, type PowerActionId, type Seat,
} from "./types.js";

const UPGRADE_TO = Object.keys(UPGRADE_FROM) as (keyof typeof UPGRADE_FROM)[];
const CONVERSION_IDS = Object.keys(CONVERSIONS) as ConversionId[];
/** 这两种转换要说明书的颜色 */
const NEEDS_COLOR: ConversionId[] = ["power5ToBook", "bookToCoin"];

/** seat 现在能做的所有指令（每一条 validateMove 都返回 null） */
export function getLegalMoves(state: GameState, seat: Seat): Move[] {
    if (state.phase === "ended") return [];
    const group = decisionGroup(state);
    let candidates: Move[];
    if (state.pending.length > 0) {
        // 同一个人的几个决策并列：每一个的选项都列出来（各自先挪到队列最前面再列）
        candidates = group[0].seat === seat ? group.flatMap((d) => decisionMoves(focusDecision(state, d.id)!, d)) : [];
    } else {
        candidates = state.turn?.seat === seat ? turnMoves(state, seat) : [];
    }
    return candidates.filter((m) => validateMove(state, seat, m) === null);
}

/** 把 total 本书分到 4 种颜色上的所有分法；limit 是每种颜色最多几本（不传就不限） */
export function bookSplits(total: number, limit?: Record<Discipline, number>): BookPayment[] {
    const result: BookPayment[] = [];
    const walk = (i: number, left: number, books: BookPayment) => {
        if (i === DISCIPLINES.length - 1) {
            const d = DISCIPLINES[i];
            if (limit === undefined || left <= limit[d]) result.push(left > 0 ? { ...books, [d]: left } : books);
            return;
        }
        const d = DISCIPLINES[i];
        const max = limit === undefined ? left : Math.min(left, limit[d]);
        for (let n = 0; n <= max; n++) walk(i + 1, left - n, n > 0 ? { ...books, [d]: n } : books);
    };
    walk(0, total, {});
    return result;
}

/** 所有陆地格 */
function landHexes(state: GameState): HexId[] {
    return Object.keys(state.hexes);
}

/** 回应第一个决定的所有可能 */
function decisionMoves(state: GameState, d: Decision): Move[] {
    const decide = (choice: Extract<Move, { t: "decide" }>["choice"]): Move => ({ t: "decide", id: d.id, choice });
    switch (d.kind) {
        case "customSetup":
            return [decide(defaultCustomSetupChoice(state))];
        case "customBonusTiles":
            return [decide(defaultCustomBonusTilesChoice(state))];
        case "pickSet":
            return d.options.map((set) => decide({ kind: "pickSet", set }));
        case "draftPick":
            return d.options.map((item) => decide({ kind: "draftPick", item }));
        case "shipSkill":
            return d.options.map((tile) => decide({ kind: "shipSkill", tile }));
        case "initialWorkshop": {
            // 登记的派系摆放单里还没放的有两种以上建筑（圣禽族，M7-4）：每种都列，写明放哪种；只有一种时不写
            const choices = setupPieceChoices(state, d.seat);
            const pieces: (BuildingType | undefined)[] = choices.length >= 2 ? choices : [undefined];
            return [
                ...(canPlaceSetupWorkshop(state, d.seat)
                    ? landHexes(state).flatMap((hex) => pieces.map((structure) => decide({ kind: "initialWorkshop", hex, ...(structure === undefined ? {} : { structure }) })))
                    : []),
                // 奥马尔：这一次也可以放中立塔
                ...(canPlaceSetupTower(state, d.seat) ? landHexes(state).map((hex) => decide({ kind: "initialWorkshop", hex, structure: "tower" })) : []),
            ];
        }
        case "leech":
            return [decide({ kind: "leech", accept: true }), decide({ kind: "leech", accept: false })];
        case "tradeBox":
            return [decide({ kind: "tradeBox", accept: true }), decide({ kind: "tradeBox", accept: false })];
        case "shipPayBox":
            return [decide({ kind: "shipPayBox", accept: true }), decide({ kind: "shipPayBox", accept: false })];
        case "spades": {
            const p = state.players[d.seat];
            const canCoinSpade = palaceModified("coinSpadePrice", p, null, { state, player: p }) !== null;
            // 每一格：只改造（用完能用的 / 只用 1、2…把）、付工具/金币改到家园地形、改到家园地形并建工坊（旁边有船时可退船抵费）；各有走过去、飞过去、挖过去
            return [
                ...landHexes(state).flatMap((hex) => {
                    const distance = terrainDistance(state.hexes[hex].terrain, p.homeTerrain);
                    const paidBuild = Math.max(0, distance - d.spades);
                    const hasShip = d.freeWorkshop !== true && shipNextTo(state, d.seat, hex) !== null;
                    // 双筑人：同一格一次放两座工坊（第二座照付；免费工坊这条路上第一座免费，第二座可用另一艘船抵）
                    const stacked = factionModule(p.faction)?.stackedBuild === true && p.buildingsLeft.workshop >= 2;
                    const shipsHere = stacked ? shipsNextTo(state, d.seat, hex).length : 0;
                    const hows: { build: boolean; use?: number; toHome?: boolean; coinSpades?: number; shipPay?: boolean; double?: boolean; shipPay2?: boolean }[] = [
                        { build: false }, { build: true }, { build: false, toHome: true },
                        ...(hasShip ? [{ build: true, shipPay: true }] : []),
                        ...Array.from({ length: Math.max(0, d.spades - 1) }, (_, i) => ({ build: false, use: i + 1 })),
                    ];
                    if (stacked) {
                        hows.push({ build: true, double: true });
                        if (hasShip) hows.push({ build: true, double: true, shipPay: true });
                        if (d.freeWorkshop === true && shipsHere >= 1) hows.push({ build: true, double: true, shipPay2: true });
                        if (hasShip && shipsHere >= 2) hows.push({ build: true, double: true, shipPay: true, shipPay2: true });
                    }
                    if (canCoinSpade && paidBuild > 0) {
                        for (let cs = 1; cs <= paidBuild; cs++) {
                            hows.push({ build: true, coinSpades: cs }, { build: false, toHome: true, coinSpades: cs });
                            if (hasShip) hows.push({ build: true, coinSpades: cs, shipPay: true });
                            if (stacked) {
                                hows.push({ build: true, double: true, coinSpades: cs });
                                if (hasShip) hows.push({ build: true, double: true, coinSpades: cs, shipPay: true });
                                if (d.freeWorkshop === true && shipsHere >= 1) hows.push({ build: true, double: true, coinSpades: cs, shipPay2: true });
                                if (hasShip && shipsHere >= 2) hows.push({ build: true, double: true, coinSpades: cs, shipPay: true, shipPay2: true });
                            }
                        }
                    }
                    return hows.flatMap((how) => [
                        decide({ kind: "spades", hex, ...how }),
                        decide({ kind: "spades", hex, ...how, flight: true }),
                        decide({ kind: "spades", hex, ...how, tunnel: true }),
                    ]);
                }),
                decide({ kind: "spades", skip: true }),
            ];
        }
        case "bridge":
            return [
                ...bridgeOptions(state, d.seat, d.overLand === true).map(({ a, b }) => decide({ kind: "bridge", a, b })),
                decide({ kind: "bridge", skip: true }),
            ];
        case "scienceLevels":
            return [
                ...DISCIPLINES.map((discipline) => decide({ kind: "scienceLevels", discipline })),
                decide({ kind: "scienceLevels", skip: true }),
            ];
        case "scienceKey":
            return [
                decide({ kind: "scienceKey", useKey: true }),
                decide({ kind: "scienceKey", useKey: false }),
            ];
        case "bookColor":
            return bookSplits(d.count).map((books) => decide({ kind: "bookColor", books }));
        case "competency":
            return d.options.map((tile) => decide({ kind: "competency", tile }));
        case "palaceTile":
            return d.options.map((tile) => decide({ kind: "palaceTile", tile }));
        case "cityTile":
            return d.options.map((tile) => decide({ kind: "cityTile", tile }));
        case "neutralBuilding":
            return [
                // 每一格：走过去、飞过去（宫殿板块 9）、挖隧道过去（鼹鼠）
                ...landHexes(state).flatMap((hex) => [
                    decide({ kind: "neutralBuilding", hex }),
                    decide({ kind: "neutralBuilding", hex, flight: true }),
                    decide({ kind: "neutralBuilding", hex, tunnel: true }),
                ]),
                decide({ kind: "neutralBuilding", skip: true }),
            ];
        case "placeBuilding":
            return [
                ...landHexes(state).map((hex) => decide({ kind: "placeBuilding", hex })),
                decide({ kind: "placeBuilding", skip: true }),
            ];
        case "split":
            return Array.from({ length: d.count + 1 }, (_, first) => decide({ kind: "split", first }));
        case "swapTower":
            return [
                ...swapTowerOptions(state, d.seat).map(({ tower, guild }) => decide({ kind: "swapTower", tower, guild })),
                decide({ kind: "swapTower", skip: true }),
            ];
        case "libellasTile":
            return d.options.map((tile) => decide({ kind: "libellasTile", tile }));
        case "futuristSetup":
            return futuristSetups().map((s) => decide({ kind: "futuristSetup", ...s }));
        case "upgradeWorkshop":
            return [
                ...upgradeWorkshopOptions(state, d.seat, d.schoolVp !== undefined).map((hex) => decide({ kind: "upgradeWorkshop", hex })),
                decide({ kind: "upgradeWorkshop", skip: true }),
            ];
        case "chrono":
            return [
                ...chronoOptions(state, d.seat).map((hex) => decide({ kind: "chrono", hex })),
                decide({ kind: "chrono", skip: true }), // 有能放的格子时 validateMove 会把它筛掉
            ];
        case "travelMark":
            return [
                ...travelMarkOptions(state, d.seat).map((hex) => decide({ kind: "travelMark", hex })),
                decide({ kind: "travelMark", skip: true }), // 有能放的格子时 validateMove 会把它筛掉
            ];
        case "cityTileCopy":
            return d.options.map((tile) => decide({ kind: "cityTileCopy", tile }));
        case "bonusSwap":
            return d.options.map((tile) => decide({ kind: "bonusSwap", tile }));
        case "order":
            return d.steps.map((_, first) => decide({ kind: "order", first }));
        case "trackStep":
            return [decide({ kind: "trackStep" })];
        case "scienceThree": {
            // 3 门各不相同的学科：4 门里取 3 门的全部组合（按学科顺序排）
            const combos: Discipline[][] = [];
            for (let a = 0; a < DISCIPLINES.length; a++) {
                for (let b = a + 1; b < DISCIPLINES.length; b++) {
                    for (let c = b + 1; c < DISCIPLINES.length; c++) combos.push([DISCIPLINES[a], DISCIPLINES[b], DISCIPLINES[c]]);
                }
            }
            return combos.map((triple) => decide({ kind: "scienceThree", disciplines: triple as [Discipline, Discipline, Discipline] }));
        }
        case "faction":
            return factionChoices(state, d).map((c) => decide({ kind: "faction", value: c.value }));
        case "dock":
            return d.options.map((hex) => decide({ kind: "dock", hex }));
        case "shipPlace":
            return d.options.map((hex) => decide({ kind: "shipPlace", hex }));
        case "clearShipMoveX":
            // 船扩 82 版起：4 箱拿掉一处"船只移动"上的叉，戴着叉的那几处各一个
            return d.options.map((source) => decide({ kind: "clearShipMoveX", source }));
        case "bookPay":
            // 船扩：09 号牌付书（颜色自己挑）——把够付的各种分法都列出来
            return bookPayChoices(state.players[d.seat], d.count).map((books) => decide({ kind: "bookPay", books }));
        case "scienceDrop":
            return d.options.map((discipline) => decide({ kind: "scienceDrop", discipline }));
        case "scienceSwap":
            // 船扩创新板块 28：把能对调的每一组列出来，另外可以放弃
            return [
                ...d.options.map(([a, b]) => decide({ kind: "scienceSwap", a, b })),
                decide({ kind: "scienceSwap", skip: true }),
            ];
        case "swapBuilding":
            // 船扩创新板块 30：把能对调的每一组列出来，另外可以放弃
            return [
                ...d.options.map(([a, b]) => decide({ kind: "swapBuilding", a, b })),
                decide({ kind: "swapBuilding", skip: true }),
            ];
        case "palace":
            return palaceChoices(state, d).map((c) => decide({ kind: "palace", value: c.value }));
        default: {
            const unhandled: never = d;
            throw new Error(`没处理的决定：${JSON.stringify(unhandled)}`);
        }
    }
}

/** 自由转换与牺牲魔力（每次 1 下） */
function freeConversionMoves(): Move[] {
    const moves: Move[] = [];
    for (const conversion of CONVERSION_IDS) {
        if (NEEDS_COLOR.includes(conversion)) {
            for (const color of DISCIPLINES) moves.push({ t: "convert", conversion, times: 1, color });
        } else {
            moves.push({ t: "convert", conversion, times: 1 });
        }
    }
    moves.push({ t: "sacrificePower", times: 1 });
    return moves;
}

/** 移动帆船进行中（shipMoveActive）的挪船与结束结算指令 */
function activeShipMoves(state: GameState, seat: Seat): Move[] {
    const p = state.players[seat];
    const moves: Move[] = [{ t: "shipMoveEnd" }];
    // 每艘船按"还能走几格"算：一次点一格、也可以一次跨几格；
    // 超过免费额度的每步付 1 点能量（能量够就一直走，所以按每一格各列一条 power 变体）
    for (const s of shipsOnMap(p)) {
        const reach = shipReach(state, seat, s.ship);
        if (reach.finished) continue;
        for (const target of shipTargets(state, seat, s.ship)) {
            const cost = shipStepCost(reach, target.steps);
            if (cost === 0) moves.push({ t: "shipMove", ship: s.ship, to: target.hex });
            else if (payPower(p, cost) !== null) moves.push({ t: "shipMove", ship: s.ship, to: target.hex, power: true });
        }
    }
    return moves;
}

/** 轮到 seat、没有人在等决定时，所有可能的指令 */
function turnMoves(state: GameState, seat: Seat): Move[] {
    if (state.turn!.shipMoveActive === true && (state.contractVersion ?? CONTRACT_VERSION) >= 84) {
        return [...activeShipMoves(state, seat), ...freeConversionMoves()];
    }
    const p = state.players[seat];
    const moves: Move[] = [];

    // 改造并建造：每个空的陆地格，改 1 铲、2 铲……一直到改成家园地形；改好了可以顺带建工坊。
    // 每一种都再列一条飞过去的（宫殿板块 9）、一条挖隧道过去的（鼹鼠）
    const canCoinSpade = palaceModified("coinSpadePrice", p, null, { state, player: p }) !== null;
    // 双筑人：一格两座建筑，建工坊时可以一次放两座
    const stackedBuild = factionModule(state.players[seat].faction)?.stackedBuild === true;
    // 探险家（DIY）：建工坊时也可以挑一格"已经有别人一座建筑"的地形格，把自己的工坊当第二座放上去
    const outpostBuild = factionModule(state.players[seat].faction)?.outpostBuild === true;
    // 小人族（DIY）：改造并建造时可以在"自己只有 1 座建筑"的那一格再盖 1 座工坊（这一格变两座）
    const secondWorkshop = factionModule(state.players[seat].faction)?.secondWorkshop === true;
    for (const hex of landHexes(state)) {
        const h = state.hexes[hex];
        // 外派工坊：这一格里已经有别人的建筑，所以放在 occupiedError 之前看
        if (outpostBuild && p.buildingsLeft.workshop > 0 && canOutpostHere(state, seat, hex)
            && isInReach(state, seat, hex) && payResources(p, BUILD_WORKSHOP_COST) !== null) {
            moves.push({ t: "terraformAndBuild", hex, spades: 0, build: true, outpost: true });
        }
        // 同一格再盖一座：自己一座建筑、还没有第二座的格子（连"退 1 艘帆船抵费"的殖民一起列出来）
        if (secondWorkshop && p.buildingsLeft.workshop > 0 && h.structure !== null && h.structure.owner === seat
            && h.structure.neutral !== true && h.structure.outpost !== true && h.second === undefined
            && !isHexLocked(state, hex) && canBuildHere(state, p, hex, "workshop")) {
            if (payResources(p, BUILD_WORKSHOP_COST) !== null) moves.push({ t: "terraformAndBuild", hex, spades: 0, build: true, stack: true });
            if (shipNextTo(state, seat, hex) !== null) moves.push({ t: "terraformAndBuild", hex, spades: 0, build: true, stack: true, shipPay: true });
        }
        if (occupiedError(state, seat, hex) !== null) continue;
        const distance = terrainDistance(h.terrain, p.homeTerrain);
        const buildDiscount = buildSpadeDiscount(state, p, hex, true);
        const buildSpades = Math.max(0, distance - buildDiscount);
        const hasShip = shipNextTo(state, seat, hex) !== null;
        const pushWays = (spades: number, build: boolean) => {
            const maxCs = canCoinSpade ? spades : 0;
            for (let cs = 0; cs <= maxCs; cs++) {
                const extra = cs > 0 ? { coinSpades: cs } : {};
                moves.push({ t: "terraformAndBuild", hex, spades, build, ...extra });
                moves.push({ t: "terraformAndBuild", hex, spades, build, flight: true, ...extra });
                moves.push({ t: "terraformAndBuild", hex, spades, build, tunnel: true, ...extra });
                // 船扩：这一格旁边有自己的帆船时，还可以退掉一艘船，把工坊的花费（1 工具、2 金币）免掉（连飞/挖隧道也支持）
                if (build && hasShip) {
                    moves.push({ t: "terraformAndBuild", hex, spades, build: true, shipPay: true, ...extra });
                    moves.push({ t: "terraformAndBuild", hex, spades, build: true, flight: true, shipPay: true, ...extra });
                    moves.push({ t: "terraformAndBuild", hex, spades, build: true, tunnel: true, shipPay: true, ...extra });
                }
                // 双筑人：一格一次建两座工坊（双份工坊的钱；退船抵费的话第二座要另付，旁边还有船才能也抵掉）
                if (build && stackedBuild && p.buildingsLeft.workshop >= 2) {
                    moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, ...extra });
                    moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, flight: true, ...extra });
                    moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, tunnel: true, ...extra });
                    if (hasShip) {
                        moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, shipPay: true, ...extra });
                        moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, shipPay: true, flight: true, ...extra });
                        moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, shipPay: true, tunnel: true, ...extra });
                        if (shipsNextTo(state, seat, hex).length >= 2) {
                            moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, shipPay: true, shipPay2: true, ...extra });
                            moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, shipPay: true, shipPay2: true, flight: true, ...extra });
                            moves.push({ t: "terraformAndBuild", hex, spades, build: true, double: true, shipPay: true, shipPay2: true, tunnel: true, ...extra });
                        }
                    }
                }
            }
        };
        for (let spades = 1; spades <= distance; spades++) pushWays(spades, false);
        pushWays(buildSpades, true);
    }
    // 升级：自己的每座建筑，升成每一种。拆过的格子（改造家）永久不能升级，不列；
    // 双筑人一格两座同类建筑的格子列"两座一起升"（工坊两座 → 两个行会、行会两座 → 两个学校 / 学校 + 宫殿）
    for (const hex of landHexes(state)) {
        const h = state.hexes[hex];
        if (h.structure?.owner !== seat) continue;
        if (!canSingleUpgradeHex(h)) {
            for (const [to, second] of stackedUpgradeTargets(state, seat, hex)) moves.push({ t: "upgrade", hex, to, second });
            continue;
        }
        for (const to of UPGRADE_TO) moves.push({ t: "upgrade", hex, to });
    }
    moves.push({ t: "advanceTrack", track: "sailing" }, { t: "advanceTrack", track: "terraforming" });
    for (const discipline of DISCIPLINES) {
        for (const space of [0, 1, 2, 3, "return"] as const) moves.push({ t: "sendScholar", discipline, space });
    }
    // 能量行动改用金币付（通灵者 pyc）：有这个能力的派系才多列这两条，别的派系列出来的和以前一样
    const payCoins = factionOf(state, seat).powerActionCoins === true;
    for (const id of allPowerActionIds()) {
        moves.push({ t: "powerAction", id });
        moves.push({ t: "powerAction", id, occupied: true }); // 魔术师、机械人（DIY）的特殊行动
        if (payCoins) moves.push({ t: "powerAction", id, pay: "coins" }, { t: "powerAction", id, occupied: true, pay: "coins" });
    }
    // 书本行动：每一种付法；"免费升行会"再配上每个工坊，或者不升。
    // 拆过的格子（改造家）不能升，但双筑人一格两座工坊能两座一起升，探险家外派工坊也不挡原主人升
    const canStackedUpgrade = factionModule(p.faction)?.stackedUpgrade === true;
    const workshops = landHexes(state).filter((hex) => {
        const h = state.hexes[hex];
        if (h.structure?.owner !== seat || h.structure.type !== "workshop") return false;
        if (canSingleUpgradeHex(h)) return true;
        return canStackedUpgrade && isStacked(h) && h.second?.owner === seat && h.second.type === "workshop" && !h.second.neutral;
    });
    // 开了"无视资源"的电脑不用真的付书：只列一种付法就够了（手上一本都没有也能做）
    const splits = (total: number) => (p.free?.resources === true ? bookSplits(total).slice(0, 1) : bookSplits(total, p.books));
    // 这轮已经有人做过的：机械人（DIY）的派系特殊行动照样能做（occupied）
    for (const id of state.board.bookActions) {
        const occupied = state.board.bookActionsUsed.includes(id) ? { occupied: true } : {};
        const cost = bookActionCost(id);
        if (cost === undefined) continue;
        for (const books of splits(cost)) {
            moves.push({ t: "bookAction", id, books, ...occupied });
            if (id === "freeGuild") for (const hex of workshops) moves.push({ t: "bookAction", id, books, hex, ...occupied });
        }
    }
    // 研发创新：展示区上每一块，每一种付法（拆城扩 27：拿着那块回合奖励板块时还能少付 1 本）
    for (const space of state.board.innovationDisplay) {
        if (space.takenBy !== null) continue;
        const cost = innovationCost(p, space, state.hexes).books;
        const total = Object.values(cost).reduce((sum, n) => sum + n, 0);
        if (p.free?.resources === true) {
            // 不用真的付：指定颜色的照数写，任选的那几本算在第一种指定的颜色上（没有指定颜色就算银行）
            const { gray = 0, ...colored } = cost;
            const first = (Object.keys(colored)[0] ?? "banking") as Discipline;
            const books = { ...colored, [first]: ((colored as BookPayment)[first] ?? 0) + gray } as BookPayment;
            moves.push({ t: "developInnovation", tile: space.tile, books });
            continue;
        }
        const totals = new Set<number>([total]);
        for (const variant of innovationCostVariants(cost, innovationBookDiscountOf(p, state.options))) {
            totals.add(Object.values(variant).reduce((sum, n) => sum + n, 0));
        }
        for (const n of totals) {
            for (const books of bookSplits(n, p.books)) moves.push({ t: "developInnovation", tile: space.tile, books });
        }
    }
    for (const tile of new Set(bonusTilesOf(p))) moves.push({ t: "specialAction", source: `bonus:${tile}` });
    moves.push({ t: "specialAction", source: "faction" });
    // 圣者 pyc 第 6 轮：拿第 1~5 轮里哪一轮的学科奖励，各列一条（没有这项能力的派系不多列）
    if (state.round === LAST_ROUND && factionOf(state, seat).scienceBonusAction !== undefined) {
        for (let round = 1; round < LAST_ROUND; round++) moves.push({ t: "specialAction", source: "faction", round });
    }
    for (const c of p.competencies) {
        if (competencyHasSpecial(c)) moves.push({ t: "specialAction", source: `competency:${c}` });
    }
    for (const i of p.innovations) {
        if (innovationDef(i, state.options).special !== undefined) moves.push({ t: "specialAction", source: `innovation:${i}` });
    }
    // 宫殿板块的特殊行动；3、4 对自己的每座建筑各列一条（4 还可以不填 hex，放弃升级）。
    // 女帝两块宫殿板块各自列自己的特殊行动
    for (const palace of palaceTilesOf(p)) {
        const special = palaceTileDef(palace, state.options).special;
        if (palaceModule(palace)?.special !== undefined) {
            moves.push({ t: "specialAction", source: `palace:${palace}` });
        } else if (special !== undefined) {
            const source = `palace:${palace}`;
            if (special.orSailing !== undefined) {
                // 二选一（宫殿板块 2 的 DIY 版）：两种选法各一条
                moves.push({ t: "specialAction", source, pick: "spades" }, { t: "specialAction", source, pick: "sailing" });
            } else if (special.building !== "downgradeSchool") moves.push({ t: "specialAction", source });
            if (special.building !== undefined) {
                for (const hex of landHexes(state)) {
                    const h = state.hexes[hex];
                    if (h.structure?.owner !== seat) continue;
                    // 宫殿板块 3、4 要升 / 降这一格的建筑，拆过的格子（或外派工坊本身）做不了，不列；外派工坊不挡主建筑
                    if (!canSingleUpgradeHex(h)) continue;
                    moves.push({ t: "specialAction", source, hex });
                }
            }
        }
    }
    // 鼹鼠付工具建桥：能架的每一座（可以跨过陆地格）
    for (const { a, b } of bridgeOptions(state, seat, true, true)) moves.push({ t: "toolBridge", a, b });
    // 放附楼：自己的每座建筑
    for (const hex of landHexes(state)) {
        if (state.hexes[hex].structure?.owner === seat) moves.push({ t: "placeAnnex", hex });
    }
    if (state.round === LAST_ROUND) {
        moves.push({ t: "pass", bonusTile: null });
    } else {
        for (const t of state.board.bonusTiles) moves.push({ t: "pass", bonusTile: t.id });
    }
    moves.push({ t: "endTurn" });
    // 自由行动：各做 1 次
    moves.push(...freeConversionMoves());
    // 船厂兑换（船扩）：回合开始时、做主行动之前，6 项里能做的都列出来（每回合最多 1 次）。
    // 第 3 项（4 箱）：82 版起只拿掉"船只移动"上的叉；81 版及更早还是二选一：拿船 / 拿掉船厂面板那个叉
    if (state.turn!.shipExchangeUsed !== true && !state.turn!.mainActionDone) {
        for (const option of SHIP_OPTION_IDS) {
            if (option !== 3) {
                moves.push({ t: "shipExchange", option });
                continue;
            }
            if (clearXOnly(state)) {
                if (shipMoveXSources(state, seat).length > 0) moves.push({ t: "shipExchange", option: 3 });
                continue;
            }
            for (const pick of shipExchangePicks(state, seat)) {
                moves.push({ t: "shipExchange", option: 3, pick });
            }
        }
    }
    // 船厂特殊行动"船只移动"（船扩）：八边形玩法——先 shipMoveStart（占主行动、盖叉），再一艘一艘挪
    if (state.turn!.shipMoveActive === true) {
        moves.push(...activeShipMoves(state, seat));
    } else if (validateShipMoveStart(state, seat) === null) {
        moves.push({ t: "shipMoveStart" });
    }
    // 船厂技能板块上印的特殊行动（船扩）：建好船厂、这一轮没用过、付得起这一块牌的代价时才列
    if (validateShipSkillAction(state, seat) === null) moves.push({ t: "specialAction", source: SHIP_SKILL_SOURCE });
    for (const river of riverCityOptions(state, seat)) moves.push({ t: "riverCity", river });
    // 解锁（过去与未来扩展）：盖着叉的能量行动、书本行动、自己用过的特殊行动
    if (p.unlocks > 0) {
        for (const id of state.board.powerActionsUsed) moves.push({ t: "unlock", space: { kind: "power", id } });
        for (const id of state.board.bookActionsUsed) moves.push({ t: "unlock", space: { kind: "book", id } });
        for (const source of p.specialsUsed) moves.push({ t: "unlock", space: { kind: "special", source } });
    }
    // 登记的派系（M7-1）和登记的宫殿的专属行动：模块列出来的每一种选法
    // 占主行动的专属行动（main: true）主行动做完以后就不再列出来，否则电脑会一直刷这个不要钱的动作
    for (const a of factionActions(state, seat)) {
        if (a.main === true && state.turn?.mainActionDone === true) continue;
        if (a.options === undefined) moves.push({ t: "factionAction", action: a.action });
        else for (const o of a.options) moves.push({ t: "factionAction", action: a.action, args: o.args });
    }
    for (const a of palaceActions(state, seat)) {
        if (a.options === undefined) moves.push({ t: "palaceAction", action: a.action });
        else for (const o of a.options) moves.push({ t: "palaceAction", action: a.action, args: o.args });
    }
    return moves;
}

