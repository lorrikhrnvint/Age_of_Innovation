// BGA 日志重放器：将 logs/*.txt 逐动重放到 @aoi/engine，并校验终局 4 人总分与日志头部是否 100% 一致。
import {
    activePalace, applyMove, bonusTileDef, CITY_MIN_BUILDINGS, CITY_MIN_POWER, cityBridgePower,
    decisionGroup, finalScores, findCityCandidate, getLegalMoves, groupHexes, hexesInReach,
    incomeOf, isAdjacent, largestArea, MAPS, neighbors, palaceTileDef, parseMap, reachRange,
    riverCityOptions, STRUCTURE_POWER, structurePower, validateMove,
    type BookPayment, type BuildingType, type CityTileId, type CompetencyId, type ConversionId,
    type Decision, type Discipline, type GameState, type HexId, type HexState, type InnovationId,
    type Move, type PowerActionId, type Seat,
} from "@aoi/engine/aoi";

const BASE_GEO = parseMap(MAPS["aoi-base"]);
import { bgaHexToEngine } from "./coordMap.js";
import { initStateFromHeader, parseBgaHeader, type BgaLogHeader } from "./initFromLog.js";
import {
    BUILDING_BY_NAME, COMPETENCY_BY_TEXT, DISCIPLINE_BY_NAME, lookupFaction,
    lookupInnovation, lookupTerrain,
} from "./nameDict.js";

export interface RecordedStep {
    seat: Seat;
    move: Move;
    /** 走这一步之前的局面（可选，导出数据集时用） */
    stateBefore?: GameState;
}

export interface ReplayResult {
    ok: boolean;
    tableId: string;
    reason?: string;
    lineNumber?: number;
    lineText?: string;
    expectedScores?: number[];
    actualScores?: number[];
    stepsCount: number;
    cancelsHandled: number;
    /** 仅在 recordSteps=true 且 ok=true 时返回 */
    steps?: RecordedStep[];
    finalState?: GameState;
    header?: BgaLogHeader;
}

interface ParsedLine {
    text: string;
    lineNo: number;
    actionNo: number;
}

function tokenizeBody(body: string): ParsedLine[] {
    const out: ParsedLine[] = [];
    let actionNo = 0;
    const rawLines = body.split("\n");
    for (let i = 0; i < rawLines.length; i++) {
        const s = rawLines[i].trim();
        if (!s) continue;
        const am = /^行动\s+(\d+)\s*:/.exec(s);
        if (am) {
            actionNo = Number(am[1]);
            continue;
        }
        if (/^\d{4}\/\d{2}\/\d{2}/.test(s) || /^\d{2}:\d{2}:\d{2}$/.test(s)) continue;
        if (s.startsWith("~ 最终计分") || s.startsWith("~ 科学计分") || s.startsWith("~ 区域计分") || s.startsWith("结束游戏") || s.startsWith("End of game")) break;
        if (s.startsWith("奖励按下一轮") || s.startsWith("~ 你已决定")) continue;
        out.push({ text: s, lineNo: i + 1, actionNo });
    }
    return out;
}

function parseBookPayment(str: string): BookPayment {
    const books: BookPayment = {};
    for (const m of str.matchAll(/\[(\d+)(火书|水书|土书|气书)\]/g)) {
        const d = DISCIPLINE_BY_NAME[m[2]];
        if (d) books[d] = (books[d] ?? 0) + Number(m[1]);
    }
    return books;
}

function parsePowerActionId(line: string): PowerActionId | null {
    if (line.includes("建造1座桥梁") || line.includes("建造桥梁")) return "bridge";
    if (line.includes("获得[1学者]") || line.includes("获得 [1学者]") || line.includes("获得1个学者")) return "scholar";
    if (line.includes("获得 [2工人]") || line.includes("获得[2工人]") || line.includes("获得2个工人")) return "tools2";
    if (line.includes("获得 [7钱]") || line.includes("获得[7钱]") || line.includes("获得7钱") || line.includes("获得7金币")) return "coins7";
    if (line.includes("获得 [1铲]") || line.includes("获得[1铲]") || line.includes("获得1铲") || line.includes("获得1把铲子")) return "spade1";
    if (line.includes("获得 [2铲]") || line.includes("获得[2铲]") || line.includes("获得2铲") || line.includes("获得2把铲子")) return "spade2";
    return null;
}

/** 解析单行资源转换，支持 BGA 把多个转换合并成一行（如 "花费：[3魔力][1学者]获得：[2工人]"） */
function parseConversions(costStr: string, gainStr: string): Array<{ conversion: ConversionId; times: number; color?: Discipline }> {
    const out: Array<{ conversion: ConversionId; times: number; color?: Discipline }> = [];
    let cPower = Number(/(\d+)魔力/.exec(costStr)?.[1] ?? 0);
    let cScholar = Number(/(\d+)学者/.exec(costStr)?.[1] ?? 0);
    let cTool = Number(/(\d+)工人/.exec(costStr)?.[1] ?? 0);
    const cBooks: Array<{ color: Discipline; count: number }> = [];
    for (const m of costStr.matchAll(/(\d+)(火书|水书|土书|气书)/g)) {
        const color = DISCIPLINE_BY_NAME[m[2]];
        if (color) cBooks.push({ color, count: Number(m[1]) });
    }

    let gCoin = Number(/(\d+)钱/.exec(gainStr)?.[1] ?? 0);
    let gTool = Number(/(\d+)工人/.exec(gainStr)?.[1] ?? 0);
    let gScholar = Number(/(\d+)学者/.exec(gainStr)?.[1] ?? 0);
    const gBooks: Array<{ color: Discipline; count: number }> = [];
    for (const m of gainStr.matchAll(/(\d+)(火书|水书|土书|气书)/g)) {
        const color = DISCIPLINE_BY_NAME[m[2]];
        if (color) gBooks.push({ color, count: Number(m[1]) });
    }

    for (const gb of gBooks) {
        if (cPower >= gb.count * 5) {
            out.push({ conversion: "power5ToBook", times: gb.count, color: gb.color });
            cPower -= gb.count * 5;
        }
    }
    if (gScholar > 0 && cPower >= gScholar * 5) {
        out.push({ conversion: "power5ToScholar", times: gScholar });
        cPower -= gScholar * 5;
    }
    if (gTool > 0 && cScholar > 0) {
        const n = Math.min(gTool, cScholar);
        out.push({ conversion: "scholarToTool", times: n });
        gTool -= n;
        cScholar -= n;
    }
    if (gTool > 0 && cPower >= 3) {
        const n = Math.min(gTool, Math.floor(cPower / 3));
        out.push({ conversion: "power3ToTool", times: n });
        gTool -= n;
        cPower -= n * 3;
    }
    for (const cb of cBooks) {
        if (gCoin > 0) {
            const n = Math.min(cb.count, gCoin);
            out.push({ conversion: "bookToCoin", times: n, color: cb.color });
            gCoin -= n;
        }
    }
    if (gCoin > 0 && cTool > 0) {
        const n = Math.min(gCoin, cTool);
        out.push({ conversion: "toolToCoin", times: n });
        gCoin -= n;
        cTool -= n;
    }
    if (gCoin > 0 && cPower > 0) {
        const n = Math.min(gCoin, cPower);
        out.push({ conversion: "power1ToCoin", times: n });
        gCoin -= n;
        cPower -= n;
    }
    return out;
}

function matchPlayer(line: string, sortedNames: string[], seatByName: Map<string, Seat>): { seat: Seat; rest: string } | null {
    for (const name of sortedNames) {
        if (line.startsWith(name)) {
            const rest = line.slice(name.length);
            // 防止名字前缀误撞（例如 "a" 和 "abc"）：由于 sortedNames 已按长度降序排，且 BGA 日志紧跟中文/空格
            if (rest.length === 0 || !/^[A-Za-z0-9_-]/.test(rest[0])) {
                return { seat: seatByName.get(name)!, rest: rest.trimStart() };
            }
        }
    }
    return null;
}

function findCompFromLookahead(
    lines: ParsedLine[],
    idx: number,
    state: GameState,
    playerName: string,
    d: Extract<Decision, { kind: "competency" }>,
): CompetencyId | null {
    const opts = new Set(d.options);
    // 只看同一个玩家（或紧随的 gains）接下来的 1~5 行，防止误吃到其他玩家的铲子/塔
    const window: string[] = [];
    for (let k = idx + 1; k < Math.min(lines.length, idx + 8); k++) {
        const txt = lines[k].text;
        if (txt.startsWith("~")) break;
        if (txt.startsWith(playerName)) {
            const r = txt.slice(playerName.length).trimStart();
            if (r.startsWith("拒绝执行资源转换") || r.startsWith("跳过")) break;
            window.push(txt);
        } else if (window.length > 0 && !txt.includes("通过建筑获得") && !txt.includes("拒绝通过建筑获得")) {
            break;
        }
    }

    // 1. 优先用明确标出"（能力板块）"的列和获得书本数精准匹配档位：
    // 注意：学科等级提升可能被 7 级（缺钥匙）或 11/12 级（登顶/封顶）截断（例如 row 0 的 3 级只升了 1 或 2 级），
    // 但能力板块赠送的书本数（row 0 = 0书，row 1 = 1书，row 2 = 2书）绝不会被截断！
    let col: Discipline | null = null;
    let lvGain: number | null = null;
    let bookGain = 0;
    for (const t of window) {
        const m = /在(Banking|Law|Engineering|Medicine)学科提升\[(\d+)[^\]]+\]级（能力板块）/.exec(t);
        if (m) {
            col = DISCIPLINE_BY_NAME[m[1]];
            lvGain = Number(m[2]);
            break;
        }
    }
    for (const t of window) {
        const m2 = /获得\[(\d+)(火书|水书|土书|气书)\]（能力板块）/.exec(t);
        if (m2) {
            if (col === null) col = DISCIPLINE_BY_NAME[m2[2]];
            bookGain = Number(m2[1]);
            break;
        }
    }
    if (col !== null) {
        const candByBooks = state.board.competencyGrid[col][bookGain];
        if (candByBooks && opts.has(candByBooks)) return candByBooks;
        if (lvGain !== null) {
            const candByLv = state.board.competencyGrid[col][3 - lvGain];
            if (candByLv && opts.has(candByLv)) return candByLv;
        }
        const inCol = state.board.competencyGrid[col].filter((c) => opts.has(c));
        if (inCol.length === 1) return inCol[0];
    }

    // 2. 没有列提示时（例如所选列已满 11/12 级且为 0 书档位），用本回合唯一立即效果反推（排除"起始奖励"免费铲以免误伤发明家开局选板）
    if (window.some((t) => t.includes("gains [5VP]") && t.includes("Competency")) && opts.has("bonusToolVpCoins")) return "bonusToolVpCoins";
    if (window.some((t) => (t.includes("建造1个中立建筑") || t.includes("放置1个灯塔")) && !t.includes("起始奖励")) && opts.has("tower")) return "tower";
    if (window.some((t) => t.includes("附楼") || t.includes("附属建筑")) && opts.has("annexes")) return "annexes";
    if (window.some((t) => (t.includes("改造1个地形格") || t.includes("暂时拒绝建造")) && !t.includes("起始奖励")) && opts.has("bonusSpades")) return "bonusSpades";

    // 3. 用该玩家后续的跳过得分 / 边缘工坊 / 派遣学者 / 4魔力行动反推（特别是第 6 轮或无学科提升回显的被动板块）
    const p = state.players[d.seat];
    const cityVp = (p?.cityTiles.length ?? 0) * 2;
    const minSci = p ? Math.min(p.science.banking, p.science.law, p.science.engineering, p.science.medicine) : -1;
    let afterPass = false;
    let passCompVps: number[] = [];
    for (let k = idx + 1; k < Math.min(lines.length, idx + 200); k++) {
        const txt = lines[k].text;
        if (!txt.startsWith(playerName)) continue;
        const rest = txt.slice(playerName.length).trimStart();
        if (!afterPass) {
            if (rest.includes("gains [3VP] (Competency Tile)") && opts.has("borderWorkshopVp")) return "borderWorkshopVp";
            if (rest.includes("gains [2VP] (Competency Tile)") && opts.has("scholarVp")) return "scholarVp";
            if (rest.includes("获得[4魔力]（能力板块）") && opts.has("actionPower4")) return "actionPower4";
            if (rest.startsWith("跳过")) {
                afterPass = true;
            }
        } else {
            const vm = /gains \[(\d+)VP\] \(Competency Tile\)/.exec(rest);
            if (vm) passCompVps.push(Number(vm[1]));
            if (rest.includes("跳过") || rest.includes("(Income Phase)")) break;
        }
    }
    if (passCompVps.length > 0) {
        if (opts.has("passCityVp") && cityVp > 0 && passCompVps.includes(cityVp) && (p?.cityTiles.length ?? 0) > 0) {
            if (!(opts.has("passLowestScience") && minSci === cityVp)) return "passCityVp";
        }
        if (opts.has("passLowestScience") && minSci >= 0 && passCompVps.includes(minSci)) {
            if (!(opts.has("passCityVp") && minSci === cityVp)) return "passLowestScience";
        }
    }

    return null;
}

function findCityTileFromLine(line: string, opts: CityTileId[]): CityTileId | null {
    const set = new Set(opts);
    if (line.includes("[4VP]") && set.has("tools")) return "tools";
    if (line.includes("[5VP]") && line.includes("铲") && set.has("spades")) return "spades";
    if (line.includes("[5VP]") && !line.includes("铲") && (line.includes("[2]") || line.includes("书")) && set.has("books")) return "books";
    if (line.includes("[5VP]") && set.has("spades")) return "spades";
    if (line.includes("[6VP]") && set.has("coins")) return "coins";
    if (line.includes("[7VP]") && set.has("levels")) return "levels";
    if (line.includes("[8VP]") && line.includes("学者") && set.has("scholar")) return "scholar";
    if (line.includes("[8VP]") && line.includes("魔力") && set.has("power")) return "power";
    return null;
}

function parseBookActionId(rest: string): "power5" | "levels2" | "coins6" | "freeGuild" | "guildVp" | "spade3" | null {
    if (rest.includes("移动5点魔力") || rest.includes("获得[5魔力]")) return "power5";
    if (rest.includes("学科等级") || rest.includes("教轨]")) return "levels2";
    if (rest.includes("获得[6钱]")) return "coins6";
    if (rest.includes("升级至1个公会")) return "freeGuild";
    if (rest.includes("每有1个公会")) return "guildVp";
    if (rest.includes("获得[3铲]") || rest.includes("3铲")) return "spade3";
    return null;
}

export function replayBgaLog(rawText: string, options: { recordSteps?: boolean } = {}): ReplayResult {
    let header: BgaLogHeader;
    try {
        header = parseBgaHeader(rawText);
    } catch (e) {
        const tid = /Table ID:\s*(\d+)/.exec(rawText)?.[1] ?? "unknown";
        return { ok: false, tableId: tid, reason: `header: ${(e as Error).message}`, stepsCount: 0, cancelsHandled: 0 };
    }

    if (/\n\d+\n从魔力盘II至魔力盘III/.test(header.body) || /\ngains \n\d+\n/.test(header.body)) {
        return { ok: false, tableId: header.tableId, reason: "stripped-icons", stepsCount: 0, cancelsHandled: 0 };
    }

    let init;
    try {
        init = initStateFromHeader(header);
    } catch (e) {
        return { ok: false, tableId: header.tableId, reason: `init: ${(e as Error).message}`, stepsCount: 0, cancelsHandled: 0 };
    }

    let state: GameState = init.state;
    const { seatByName, expectedScores } = init;
    const sortedNames = [...seatByName.keys()].sort((a, b) => b.length - a.length);
    const lines = tokenizeBody(header.body);

    // 提取 BGA 在 "~ 区域计分 ~" 之后自动替玩家执行的魔力盘 II 牺牲次数（引擎终局只计碗 III，需在第 6 轮 pass 前用合法 sacrificePower 对齐）
    const endgameSacrificeBySeat = [0, 0, 0, 0];
    let inEndgameSection = false;
    for (const rawLine of header.body.split("\n")) {
        const s = rawLine.trim();
        if (s.startsWith("~ 最终计分") || s.startsWith("~ 科学计分") || s.startsWith("~ 区域计分")) {
            inEndgameSection = true;
            continue;
        }
        if (!inEndgameSection) continue;
        if (s.startsWith("结束游戏") || s.startsWith("End of game")) break;
        if (s.includes("已牺牲魔力盘II中的")) {
            const mm = matchPlayer(s, sortedNames, seatByName);
            const pm = /\[(\d+)魔力\]/.exec(s);
            if (mm && pm) {
                endgameSacrificeBySeat[mm.seat] += Number(pm[1]);
            }
        }
    }

    // 提前收集本局所有明确打印出来的格号（避免无格号的 "建造1个中立建筑" 误占未来别人要建造/改造的格子）
    // 同时收集：触发建立城市的目标格（cityTriggerHexes）、以及后续邻接吸能事件（leechHexes / leechEvents）
    const futureHexCounts = new Map<HexId, number>();
    const cityTriggerHexes = new Map<Seat, Set<HexId>>();
    const leechHexes = new Map<HexId, Set<Seat>>();
    const leechEvents: Array<{ idx: number; hex: HexId; seat: Seat; requiredPower: number; capped: boolean }> = [];
    const cappedRecentBySeat = new Map<Seat, number>();
    const lastBuildHexBySeat = new Map<Seat, HexId>();
    for (let li = 0; li < lines.length; li++) {
        const pl = lines[li];
        if (pl.text.includes("通过建筑获得的魔力从")) {
            const cm = matchPlayer(pl.text, sortedNames, seatByName);
            if (cm) cappedRecentBySeat.set(cm.seat, li);
            continue;
        }
        if (pl.text.includes("通过建筑获得") || pl.text.includes("拒绝通过建筑获得")) {
            const hm = /\[([A-I]\d+)\]/.exec(pl.text);
            const lm = matchPlayer(pl.text, sortedNames, seatByName);
            if (hm && lm) {
                try {
                    const hx = bgaHexToEngine(hm[1]);
                    let s = leechHexes.get(hx);
                    if (!s) { s = new Set(); leechHexes.set(hx, s); }
                    s.add(lm.seat);
                    if (!lm.rest.startsWith("拒绝通过建筑获得")) {
                        const vpM = /支付\[(\d+)VP\]/.exec(lm.rest);
                        const pwM = /获得\[(\d+)魔力\]/.exec(lm.rest);
                        const nextTxt = lines[li + 1]?.text ?? "";
                        const nextCap = nextTxt.startsWith(init.names[lm.seat]) && nextTxt.includes("通过建筑获得的魔力从");
                        const prevCapIdx = cappedRecentBySeat.get(lm.seat);
                        const capped = nextCap || (prevCapIdx !== undefined && li - prevCapIdx <= 3);
                        const requiredPower = vpM ? Number(vpM[1]) + 1 : Number(pwM?.[1] ?? 1);
                        leechEvents.push({ idx: li, hex: hx, seat: lm.seat, requiredPower, capped });
                    }
                } catch {
                    // 忽略非地图格号
                }
            }
            continue;
        }
        const mm = matchPlayer(pl.text, sortedNames, seatByName);
        if (mm && (mm.rest.includes("改造1个地形格") || mm.rest.includes("建造1个工坊") || mm.rest.includes("升级至1个"))) {
            const hm = /\[([A-I]\d+)\]/.exec(mm.rest);
            if (hm) {
                try {
                    lastBuildHexBySeat.set(mm.seat, bgaHexToEngine(hm[1]));
                } catch {
                    // 忽略非地图格号
                }
            }
        }
        if (mm && (mm.rest.includes("建立1个城市") || mm.rest.includes("将1个城市板块置于一旁"))) {
            const prevHex = lastBuildHexBySeat.get(mm.seat);
            if (prevHex) {
                let s = cityTriggerHexes.get(mm.seat);
                if (!s) { s = new Set(); cityTriggerHexes.set(mm.seat, s); }
                s.add(prevHex);
            }
        }
        for (const m of pl.text.matchAll(/\[([A-I]\d+)\]/g)) {
            try {
                const hx = bgaHexToEngine(m[1]);
                futureHexCounts.set(hx, (futureHexCounts.get(hx) ?? 0) + 1);
            } catch {
                // 忽略非地图格号
            }
        }
    }

    const record = options.recordSteps === true;
    const steps: RecordedStep[] = [];
    let cancelsHandled = 0;

    // 吸能决策在 BGA 日志里可能异步交错，按 (seat, hex) 缓存等待引擎轮到时消耗（0 VP 的 1 魔力自动吸能引擎不建待办决策）
    const queuedLeeches: Array<{ seat: Seat; hex: HexId | null; accept: boolean }> = [];
    // 前瞻提前消费掉的异步吸能行下标（避免之后再重复消费）
    const consumedLines = new Set<number>();
    // 开局奖励 / 收入阶段选择（选书颜色按 1 本原子拆分以同时支持合并与拆分、学科前进、开局能力板、开局铲子）在 BGA 日志里顺序与引擎略有差异，按座位队列缓冲
    const queuedBooks: Array<{ seat: Seat; color: Discipline }> = [];
    const queuedLevels: Array<{ seat: Seat; discipline: Discipline }> = [];
    const queuedSpades: Array<{ seat: Seat; hex: HexId; build: boolean; flight?: boolean; tunnel?: boolean }> = [];
    const queuedComps: Array<{ seat: Seat; tile: CompetencyId }> = [];

    // 撤回快照：记录每个回合开始（或每次主行动前）的状态与 steps 长度
    const actionSnapshots: Array<{ actionNo: number; state: GameState; stepsLen: number; leechLen: number }> = [];
    let lastActionNo = -1;

    const tryStep = (seat: Seat, move: Move): string | null => {
        const err = validateMove(state, seat, move);
        if (err !== null) return err;
        const before = record ? state : undefined;
        state = applyMove(state, seat, move).state;
        if (record) steps.push({ seat, move, stateBefore: before });
        return null;
    };

    const flushQueued = () => {
        let progress = true;
        while (progress && state.pending.length > 0) {
            progress = false;
            const grp = decisionGroup(state);
            for (const d0 of grp) {
                if (d0.kind === "leech") {
                    const dHex = d0.id.split("-")[2];
                    const qi = queuedLeeches.findIndex((q) => q.seat === d0.seat && (q.hex === null || q.hex === dHex));
                    if (qi !== -1) {
                        const item = queuedLeeches.splice(qi, 1)[0];
                        if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "leech", accept: item.accept } }) === null) {
                            progress = true;
                            break;
                        }
                    }
                } else if (d0.kind === "bookColor") {
                    const idxs: number[] = [];
                    const combined: BookPayment = {};
                    for (let q = 0; q < queuedBooks.length && idxs.length < d0.count; q++) {
                        if (queuedBooks[q].seat !== d0.seat) continue;
                        const d = queuedBooks[q].color;
                        combined[d] = (combined[d] ?? 0) + 1;
                        idxs.push(q);
                    }
                    if (idxs.length === d0.count && tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "bookColor", books: combined } }) === null) {
                        for (let j = idxs.length - 1; j >= 0; j--) queuedBooks.splice(idxs[j], 1);
                        progress = true;
                        break;
                    }
                } else if (d0.kind === "scienceLevels") {
                    const qi = queuedLevels.findIndex((q) => q.seat === d0.seat);
                    if (qi !== -1) {
                        const item = queuedLevels[qi];
                        if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "scienceLevels", discipline: item.discipline } }) === null) {
                            queuedLevels.splice(qi, 1);
                            progress = true;
                            break;
                        }
                    }
                    // 若该玩家四门学科均已满级或卡在 7 级无钥匙，BGA 不会打印任何升轨行，引擎唯一合法回应是 skip:true，直接自动跳过
                    const legalSci = getLegalMoves(state, d0.seat).filter(
                        (m): m is Extract<Move, { t: "decide" }> => m.t === "decide" && m.id === d0.id,
                    );
                    if (legalSci.length === 1 && "skip" in legalSci[0].choice) {
                        if (tryStep(d0.seat, legalSci[0]) === null) {
                            progress = true;
                            break;
                        }
                    }
                } else if (d0.kind === "competency") {
                    const qi = queuedComps.findIndex((q) => q.seat === d0.seat);
                    if (qi !== -1) {
                        const item = queuedComps[qi];
                        if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "competency", tile: item.tile } }) === null) {
                            queuedComps.splice(qi, 1);
                            progress = true;
                            break;
                        }
                    }
                } else if (d0.kind === "spades") {
                    const qi = queuedSpades.findIndex((q) => q.seat === d0.seat);
                    if (qi !== -1) {
                        const item = queuedSpades[qi];
                        const choice = {
                            kind: "spades" as const,
                            hex: item.hex,
                            build: item.build,
                            ...(item.flight ? { flight: true } : {}),
                            ...(item.tunnel ? { tunnel: true } : {}),
                        };
                        if (tryStep(d0.seat, { t: "decide", id: d0.id, choice }) === null) {
                            queuedSpades.splice(qi, 1);
                            progress = true;
                            break;
                        }
                    }
                }
            }
        }
    };

    const flushLeeches = flushQueued;

    /**
     * 若引擎卡在某位玩家的异步吸能上，向前最多扫描 30 行寻找该玩家的实际吸能回应并提前消费
     * （保持与真实 BGA 日志 100% 一致，同时解开异步交错死锁）
     */
    const resolvePendingLeechesAhead = (fromIdx: number) => {
        let guard = 0;
        while (guard++ < 16 && state.pending.length > 0 && state.pending[0].kind === "leech") {
            flushQueued();
            if (state.pending.length === 0 || state.pending[0].kind !== "leech") break;
            const d0 = state.pending[0];
            const dHex = d0.id.split("-")[2];
            const targetName = init.names[d0.seat];
            let foundIdx = -1;
            let accept = false;
            for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 120); k++) {
                if (consumedLines.has(k)) continue;
                const nt = lines[k].text;
                if (nt.startsWith(targetName)) {
                    const nrest = nt.slice(targetName.length).trimStart();
                    if (nrest.includes("通过建筑获得的魔力从")) {
                        continue;
                    }
                    const hm = /\[([A-I]\d+)\]/.exec(nrest);
                    const lineHex = hm ? (() => { try { return bgaHexToEngine(hm[1]); } catch { return null; } })() : null;
                    if (lineHex !== null && dHex && lineHex !== dHex) {
                        continue;
                    }
                    // 若格号未明确命中当前待办 dHex，则绝不用 0 VP（无 "支付["）的 1 魔力自动吸能去消费付费吸能；但若格号精确等于 dHex（BGA 魔力碗满截断至 1 魔力，引擎仍有余量发起了询问），允许消费为 accept:true
                    if (nrest.includes("通过建筑获得") && !nrest.includes("支付[") && !nrest.startsWith("拒绝") && !(lineHex !== null && lineHex === dHex)) {
                        continue;
                    }
                    if (nrest.includes("拒绝通过建筑获得魔力")) {
                        foundIdx = k;
                        accept = false;
                        break;
                    }
                    if (nrest.includes("通过建筑获得")) {
                        foundIdx = k;
                        accept = true;
                        break;
                    }
                }
            }
            if (foundIdx === -1) {
                // 若后续 120 行内完全没有该玩家在此格的吸能日志（如匿名桥/中立建筑邻接偏差产生的幻影吸能，或 BGA 碗满至 0 自动略过），自动按拒绝处理，保持资源与分数零偏移
                if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "leech", accept: false } }) !== null) break;
                continue;
            }
            consumedLines.add(foundIdx);
            if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "leech", accept } }) !== null) break;
        }
    };

    /** 检测某条改造/建造行是否触发了鼹鼠挖隧道（当轮次计分板奖励铲子分时，"(Tunneling)" 可能出现在紧随的 i+1..i+3 得分回显行中） */
    const hasTunnelEcho = (lineIdx: number, pName: string): boolean => {
        const cur = lines[lineIdx]?.text ?? "";
        if (cur.includes("(Tunneling)")) return true;
        for (let k = lineIdx + 1; k <= Math.min(lines.length - 1, lineIdx + 3); k++) {
            const nt = lines[k].text;
            if (!nt.startsWith(pName)) break;
            const nr = nt.slice(pName.length).trimStart();
            if (!nr.startsWith("gains [")) break;
            if (nr.includes("(Tunneling)")) return true;
        }
        return false;
    };

    /** 模拟 updateCities 第一步：与既有城市（city !== null）直接相邻或桥连的未建城建筑会被自动吞并进旧城，不能再用来建新城 */
    const absorbIntoCitiesForSeat = (seat: Seat, hxMap: Record<HexId, HexState>, bList: GameState["bridges"]): Record<HexId, HexState> => {
        const allOwned = (Object.keys(hxMap) as HexId[]).filter((id) => hxMap[id].structure?.owner === seat);
        const grps = groupHexes(allOwned, (x, y) => isAdjacent(BASE_GEO, bList, x, y));
        let out: Record<HexId, HexState> | null = null;
        for (const g of grps) {
            const cid = g.map((id) => hxMap[id].structure?.city ?? null).find((c) => c !== null) ?? null;
            if (cid === null) continue;
            for (const id of g) {
                const s = hxMap[id].structure;
                if (s && s.city === null) {
                    if (!out) out = { ...hxMap };
                    out[id] = { ...out[id], structure: { ...s, city: cid } };
                }
            }
        }
        return out ?? hxMap;
    };

    interface CityCheckpoint {
        preHexes: Record<HexId, HexState>;
        atHexes: Record<HexId, HexState>;
        isRiver: boolean;
        hadBridgeBefore: boolean;
    }

    /**
     * 扫描某位玩家从 fromIdx 直至终局的所有带明确坐标 [HEX] 的建造/升级/放附楼与建城事件，构建最多 3 个建城检查点：
     * - preHexes：触发该次建城的最后一步建造/升级之前的棋盘快照（此时绝不可提前成城，否则回放必崩！）
     * - atHexes：触发该次建城时的棋盘快照（若此前无桥不能成城、加桥/放中立建筑后能成城，则精准命中该座桥/中立建筑）
     * - tailNoCityHexes：若后续再无任何建城事件，则一直到终局的快照都绝不可意外成城
     */
    const buildCityProjection = (
        seat: Seat,
        baseHexes: Record<HexId, HexState>,
        fromIdx: number,
    ): { checkpoints: CityCheckpoint[]; tailNoCityHexes: Record<HexId, HexState> | null } => {
        const playerName = init.names[seat];
        const checkpoints: CityCheckpoint[] = [];
        let curHexes: Record<HexId, HexState> = { ...baseHexes };
        let preTriggerHexes: Record<HexId, HexState> = { ...baseHexes };
        let sawBridge = false;
        let mutatedSinceLastCity = false;
        for (let k = fromIdx; k < lines.length; k++) {
            const nt = lines[k].text;
            if (!nt.startsWith(playerName)) continue;
            const nrest = nt.slice(playerName.length).trimStart();
            if (nrest.includes("builds a Bridge") || nrest.includes("建造1座桥梁") || nrest.includes("建造桥梁")) {
                sawBridge = true;
                continue;
            }
            const isRiver = nrest.includes("在1个河流格上建立1个城市");
            if (isRiver || nrest.includes("建立1个城市") || nrest.includes("将1个城市板块置于一旁")) {
                checkpoints.push({
                    preHexes: { ...preTriggerHexes },
                    atHexes: { ...curHexes },
                    isRiver,
                    hadBridgeBefore: sawBridge,
                });
                mutatedSinceLastCity = false;
                preTriggerHexes = { ...curHexes };
                if (checkpoints.length >= 3) break;
                continue;
            }
            const hm = /\[([A-I]\d+)\]/.exec(nrest);
            if (!hm) continue;
            let hx: HexId;
            try {
                hx = bgaHexToEngine(hm[1]);
            } catch {
                continue;
            }
            const cur = curHexes[hx];
            if (!cur) continue;
            if ((nrest.includes("建造1个工坊") && nrest.includes("以[")) || nrest.startsWith("放置1个工坊")) {
                if (!cur.structure) {
                    preTriggerHexes = { ...curHexes };
                    curHexes = { ...curHexes, [hx]: { ...cur, structure: { owner: seat, type: "workshop", neutral: false, annex: false, city: null } } };
                    mutatedSinceLastCity = true;
                }
            } else if (nrest.includes("免费放置1个公会")) {
                if (!cur.structure) {
                    preTriggerHexes = { ...curHexes };
                    curHexes = { ...curHexes, [hx]: { ...cur, structure: { owner: seat, type: "guild", neutral: false, annex: false, city: null } } };
                    mutatedSinceLastCity = true;
                }
            } else if (nrest.includes("升级至1个")) {
                const bm = /升级至1个(公会|行会|学校|宫殿|大学)/.exec(nrest);
                if (bm && cur.structure?.owner === seat) {
                    preTriggerHexes = { ...curHexes };
                    const toType = BUILDING_BY_NAME[bm[1]] as BuildingType;
                    curHexes = { ...curHexes, [hx]: { ...cur, structure: { ...cur.structure, type: toType } } };
                    mutatedSinceLastCity = true;
                }
            } else if (nrest.startsWith("放置1个附属建筑") || nrest.startsWith("放置1个附楼")) {
                if (cur.structure?.owner === seat) {
                    preTriggerHexes = { ...curHexes };
                    curHexes = { ...curHexes, [hx]: { ...cur, structure: { ...cur.structure, annex: true } } };
                    mutatedSinceLastCity = true;
                }
            }
        }
        const tailNoCityHexes = checkpoints.length === 0 && mutatedSinceLastCity ? curHexes : null;
        return { checkpoints, tailNoCityHexes };
    };

    /** 在给定的多检查点投影上评估某组自有桥列表：检查是否提前误触建城，以及首次促成未来哪座建城 */
    const scoreCityProjection = (
        seat: Seat,
        proj: { checkpoints: CityCheckpoint[]; tailNoCityHexes: Record<HexId, HexState> | null },
        bBefore: GameState["bridges"],
        bAfter: GameState["bridges"],
    ): number => {
        const pSeat = state.players[seat];
        const pal = pSeat ? activePalace(pSeat) : null;
        const minCityPw = (pal !== null ? palaceTileDef(pal, state.options).cityPower : undefined) ?? CITY_MIN_POWER;
        const bridgeCityPw = pSeat ? cityBridgePower(state, seat) : 0;

        let deltaScore = 0;

        // 1. 严禁提前误触建城（无论是第 1 个建城事件触发前 preHexes，还是后续全程无建城的 tailNoCityHexes）
        const noCitySnap = proj.checkpoints.length > 0 ? proj.checkpoints[0].preHexes : proj.tailNoCityHexes;
        if (noCitySnap) {
            const absBefore = absorbIntoCitiesForSeat(seat, noCitySnap, bBefore);
            const absAfter = absorbIntoCitiesForSeat(seat, noCitySnap, bAfter);
            const premBefore = findCityCandidate(BASE_GEO, absBefore, bBefore, seat, minCityPw, bridgeCityPw, CITY_MIN_BUILDINGS) !== null;
            const premAfter = findCityCandidate(BASE_GEO, absAfter, bAfter, seat, minCityPw, bridgeCityPw, CITY_MIN_BUILDINGS) !== null;
            if (!premBefore && premAfter) {
                deltaScore -= 45000;
            }
        }

        if (proj.checkpoints.length === 0) return deltaScore;

        // 2. 逐个检查点推进（若第 1 座城无需本桥已自然成立，把第 1 座城打上 city 标记继续看第 2/3 座城，解决提前抢桥铺第 2/3 城）
        const citiedBefore = new Map<HexId, number>();
        const citiedAfter = new Map<HexId, number>();
        const applyCitied = (hxMap: Record<HexId, HexState>, citied: Map<HexId, number>): Record<HexId, HexState> => {
            if (citied.size === 0) return hxMap;
            const copy = { ...hxMap };
            for (const [id, cid] of citied.entries()) {
                const s = copy[id]?.structure;
                if (s && s.owner === seat && s.city === null) {
                    copy[id] = { ...copy[id], structure: { ...s, city: cid } };
                }
            }
            return copy;
        };

        let awardedCityEnable = false;
        for (let ci = 0; ci < proj.checkpoints.length; ci++) {
            const cp = proj.checkpoints[ci];
            const absBefore = absorbIntoCitiesForSeat(seat, applyCitied(cp.atHexes, citiedBefore), bBefore);
            const absAfter = absorbIntoCitiesForSeat(seat, applyCitied(cp.atHexes, bBefore === bAfter ? citiedBefore : citiedAfter), bAfter);

            if (cp.isRiver && pal === 14) {
                const rBefore = riverCityOptions({ ...state, phase: "actions", hexes: absBefore, bridges: bBefore }, seat);
                const rAfter = riverCityOptions({ ...state, phase: "actions", hexes: absAfter, bridges: bAfter }, seat);
                if (!awardedCityEnable && rAfter.length > rBefore.length) {
                    deltaScore += cp.hadBridgeBefore ? 4500 : 18000;
                    awardedCityEnable = true;
                } else if (rBefore.length > 0 && rAfter.length === 0) {
                    deltaScore -= 35000;
                }
            } else {
                const candBefore = findCityCandidate(BASE_GEO, absBefore, bBefore, seat, minCityPw, bridgeCityPw, CITY_MIN_BUILDINGS);
                const candAfter = findCityCandidate(BASE_GEO, absAfter, bAfter, seat, minCityPw, bridgeCityPw, CITY_MIN_BUILDINGS);
                if (!awardedCityEnable && candBefore === null && candAfter !== null) {
                    deltaScore += cp.hadBridgeBefore ? 4500 : 18000;
                    awardedCityEnable = true;
                } else if (candBefore !== null && candAfter === null) {
                    // 该候选桥/中立建筑把后续本应独立成城的建筑提前吞并进了旧城，导致后续第 ci 座城市无法成立！
                    deltaScore -= 35000;
                }
                if (ci === 0) {
                    const maxFreePw = (hxMap: Record<HexId, HexState>, bList: GameState["bridges"]) => {
                        const freeIds = (Object.keys(hxMap) as HexId[]).filter((id) => {
                            const s = hxMap[id].structure;
                            return s !== null && s.owner === seat && s.city === null;
                        });
                        let mp = 0;
                        let fc = freeIds.length;
                        for (const g of groupHexes(freeIds, (x, y) => isAdjacent(BASE_GEO, bList, x, y))) {
                            const pw = g.reduce((acc, id) => acc + (hxMap[id].structure ? structurePower(hxMap[id].structure!, state) : 0), 0);
                            if (pw > mp) mp = pw;
                        }
                        return { mp, fc };
                    };
                    const stBefore = maxFreePw(absBefore, bBefore);
                    const stAfter = maxFreePw(absAfter, bAfter);
                    if (stAfter.mp > stBefore.mp) {
                        deltaScore += (Math.min(minCityPw, stAfter.mp) - Math.min(minCityPw, stBefore.mp)) * 450;
                    }
                    if (stAfter.fc < stBefore.fc && candAfter === null) {
                        deltaScore -= (stBefore.fc - stAfter.fc) * 4500;
                    }
                }
                if (candBefore) for (const h of candBefore) citiedBefore.set(h, 90 + ci);
                if (candAfter) for (const h of candAfter) citiedAfter.set(h, 90 + ci);
            }
        }

        return deltaScore;
    };

    /** 判断某位玩家在当前日志行之后（严格同一回合内）、下一次建造/升级/造桥前，是否紧跟着成立了城市 */
    const hasImmediateCityAfter = (seat: Seat, fromIdx: number): boolean => {
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 12); k++) {
            const nt = lines[k].text;
            if (nt.startsWith("~")) return false;
            const mm = matchPlayer(nt, sortedNames, seatByName);
            if (!mm) continue;
            if (mm.seat !== seat) {
                if (mm.rest.includes("通过建筑获得") || mm.rest.includes("拒绝通过建筑获得") || mm.rest.includes("时间王牌")) continue;
                return false;
            }
            const nrest = mm.rest;
            if (nrest.includes("建立1个城市") || nrest.includes("将1个城市板块置于一旁")) return true;
            if (nrest.includes("改造1个地形格") || nrest.includes("建造1个工坊") || nrest.includes("升级至1个") || nrest.includes("建造1座桥梁") || nrest.includes("builds a Bridge") || nrest.startsWith("跳过")) {
                return false;
            }
        }
        return false;
    };

    /** 通用桥候选打分器：同时供 decide bridge 与鼹鼠人 toolBridge 共用 */
    const pickBestBridgeFromCandidates = <T extends Move>(
        seat: Seat,
        candidates: T[],
        endpointsOf: (m: T) => { a: HexId; b: HexId } | null,
        fromIdx: number,
    ): T => {
        if (candidates.length <= 1) return candidates[0];
        const playerName = init.names[seat];
        const immediateCity = hasImmediateCityAfter(seat, fromIdx);
        const cityHexes = cityTriggerHexes.get(seat) ?? new Set<HexId>();
        const targetRank = new Map<HexId, number>();
        const mustReachBeforeNextBridge = new Map<HexId, number>();
        let rank = 0;
        let beforeNextReachChange = true;
        for (let k = fromIdx; k < lines.length; k++) {
            const nt = lines[k].text;
            if (!nt.startsWith(playerName)) continue;
            const nrest = nt.slice(playerName.length).trimStart();
            if (
                nrest.includes("builds a Bridge") ||
                nrest.includes("建造1座桥梁") ||
                nrest.includes("建造桥梁") ||
                nrest.includes("提升航行科技轨道")
            ) {
                beforeNextReachChange = false;
            }
            if (
                nrest.includes("改造1个地形格") ||
                nrest.includes("建造1个工坊") ||
                nrest.includes("放置1个工坊") ||
                nrest.includes("升级至1个") ||
                nrest.startsWith("放置1个附属建筑") ||
                nrest.startsWith("放置1个附楼")
            ) {
                const hm = /\[([A-I]\d+)\]/.exec(nrest);
                if (hm) {
                    try {
                        const target = bgaHexToEngine(hm[1]);
                        const curRank = targetRank.get(target);
                        const r = curRank ?? rank++;
                        if (curRank === undefined) targetRank.set(target, r);
                        const isEmptyBuild =
                            nrest.includes("改造1个地形格") ||
                            (nrest.includes("建造1个工坊") && nrest.includes("以[")) ||
                            nrest.startsWith("放置1个工坊");
                        const usedFlightOrTunnel =
                            nrest.includes("(Flight)") ||
                            (nrest.includes("[1学者]") && (nrest.includes("改造1个地形格") || nrest.includes("建造1个工坊"))) ||
                            hasTunnelEcho(k, playerName);
                        if (beforeNextReachChange && isEmptyBuild && !usedFlightOrTunnel && !mustReachBeforeNextBridge.has(target)) {
                            mustReachBeforeNextBridge.set(target, r);
                        }
                    } catch {
                        // 忽略
                    }
                }
            }
        }

        const ownedHexes = (Object.keys(state.hexes) as HexId[]).filter((hx) => {
            const st = state.hexes[hx].structure;
            return st !== null && st.owner === seat;
        });
        const ownedSet = new Set(ownedHexes);
        const compsBefore = groupHexes(ownedHexes, (x, y) => isAdjacent(BASE_GEO, state.bridges, x, y));
        const compOf = new Map<HexId, number>();
        compsBefore.forEach((comp, idx) => comp.forEach((h) => compOf.set(h, idx)));

        const structPowerOf = (hx: HexId, owner: Seat): number => {
            const st = state.hexes[hx]?.structure;
            if (!st || st.owner !== owner) return 0;
            const base = st.type === "workshop" ? 1 : (st.type === "guild" || st.type === "school" || st.type === "tower") ? 2 : 3;
            return base + (st.annex ? 1 : 0);
        };
        const adjPowerWith = (bridgesList: GameState["bridges"], targetHex: HexId, owner: Seat): number => {
            let sum = 0;
            for (const hx of Object.keys(state.hexes) as HexId[]) {
                if (hx === targetHex) continue;
                const pw = structPowerOf(hx, owner);
                if (pw > 0 && isAdjacent(BASE_GEO, bridgesList, hx, targetHex)) sum += pw;
            }
            return sum;
        };

        // 2b. 检查同轮我方为拿"[3钱]相邻对手折扣"升级公会所需的跨河邻接桥，以及对手拿"[3钱]"公会折扣所需的桥
        const hasAdjOpponent = (bList: GameState["bridges"], gHex: HexId, who: Seat, extraStructHexes?: Map<HexId, Seat>): boolean => {
            for (const hx of Object.keys(state.hexes) as HexId[]) {
                if (hx === gHex) continue;
                const owner = state.hexes[hx].structure?.owner ?? extraStructHexes?.get(hx);
                if (owner !== undefined && owner !== who && isAdjacent(BASE_GEO, bList, gHex, hx)) {
                    return true;
                }
            }
            return false;
        };
        const needDiscountForSeat: HexId[] = [];
        const needDiscountForOpp: Array<{ hex: HexId; opp: Seat }> = [];
        const projOwners = new Map<HexId, Seat>();
        let seatBuiltAnotherBridge = false;
        for (let k = fromIdx; k < lines.length; k++) {
            const nt = lines[k].text;
            const mm = matchPlayer(nt, sortedNames, seatByName);
            if (!mm) continue;
            const nr = mm.rest;
            if (mm.seat === seat && (nr.includes("builds a Bridge") || nr.includes("建造1座桥梁") || nr.includes("建造桥梁"))) {
                seatBuiltAnotherBridge = true;
            }
            const hm = /\[([A-I]\d+)\]/.exec(nr);
            if (!hm) continue;
            let hx: HexId;
            try {
                hx = bgaHexToEngine(hm[1]);
            } catch {
                continue;
            }
            if (nr.includes("以[2工人][3钱]将1个工坊升级至1个公会")) {
                if (mm.seat === seat && !seatBuiltAnotherBridge) {
                    if (!hasAdjOpponent(state.bridges, hx, seat, projOwners)) {
                        needDiscountForSeat.push(hx);
                    }
                } else if (mm.seat !== seat) {
                    if (!hasAdjOpponent(state.bridges, hx, mm.seat, projOwners)) {
                        needDiscountForOpp.push({ hex: hx, opp: mm.seat });
                    }
                }
            }
            if ((nr.includes("建造1个工坊") && nr.includes("以[")) || nr.startsWith("放置1个") || nr.includes("免费放置1个公会")) {
                if (!state.hexes[hx]?.structure && !projOwners.has(hx)) {
                    projOwners.set(hx, mm.seat);
                }
            }
        }
        const pSeat = state.players[seat];
        const reach = pSeat ? reachRange(pSeat) : 0;
        const ownBridgesBefore = state.bridges.filter((x) => x.owner === seat);
        const reachBefore = new Set(hexesInReach(BASE_GEO, ownedHexes, reach, ownBridgesBefore));
        const freeCountNow = ownedHexes.filter((hx) => state.hexes[hx].structure?.city === null).length;
        const cityProj = !immediateCity ? buildCityProjection(seat, state.hexes, fromIdx) : null;

        let bestMove: T = candidates[0];
        let bestScore = -Infinity;
        for (const m of candidates) {
            const ep = endpointsOf(m);
            if (!ep) continue;
            const { a, b } = ep;
            let score = 0;
            let createsCity = false;
            try {
                const ns = applyMove(state, seat, m).state;
                createsCity = ns.pending.some((p) => p.kind === "cityTile" && p.seat === seat);
                if (immediateCity && createsCity) score += 200000;
                else if (immediateCity && !createsCity) score -= 200000;
                else if (!immediateCity && createsCity) score -= 200000;
                if (!immediateCity && !createsCity) {
                    const freeAfterNow = ownedHexes.filter((hx) => ns.hexes[hx].structure?.city === null).length;
                    if (freeAfterNow < freeCountNow) {
                        score -= (freeCountNow - freeAfterNow) * 3500;
                    }
                }
            } catch {
                // 忽略
            }
            const bridgesAfter = [...state.bridges, { a, b, owner: seat }];
            const ownBridgesAfter = [...ownBridgesBefore, { a, b, owner: seat }];
            if (cityProj) {
                score += scoreCityProjection(seat, cityProj, ownBridgesBefore, ownBridgesAfter);
            }
            for (const gHx of needDiscountForSeat) {
                if (hasAdjOpponent(bridgesAfter, gHx, seat, projOwners)) {
                    score += 55000;
                }
            }
            for (const item of needDiscountForOpp) {
                if (hasAdjOpponent(bridgesAfter, item.hex, item.opp, projOwners)) {
                    score += 22000;
                }
            }
            const reachAfter = new Set(hexesInReach(BASE_GEO, ownedHexes, reach, ownBridgesAfter));
            for (const [mHex, rnk] of mustReachBeforeNextBridge.entries()) {
                if (!reachBefore.has(mHex) && reachAfter.has(mHex)) {
                    score += rnk === 0 ? 40000 : Math.max(12000, 24000 - rnk * 3000);
                }
            }
            for (const [tHex, rnk] of targetRank.entries()) {
                if (!reachBefore.has(tHex) && reachAfter.has(tHex)) {
                    score += Math.max(1500, 6000 - rnk * 600);
                }
            }
            for (const ev of leechEvents) {
                if (ev.idx <= fromIdx || ev.capped) continue;
                if (ev.hex !== a && ev.hex !== b) continue;
                const beforePw = adjPowerWith(state.bridges, ev.hex, ev.seat);
                const afterPw = adjPowerWith(bridgesAfter, ev.hex, ev.seat);
                if (afterPw > ev.requiredPower && beforePw <= ev.requiredPower) {
                    score -= 700;
                } else if (beforePw < ev.requiredPower && afterPw === ev.requiredPower) {
                    score += 900;
                }
            }
            const ca = compOf.get(a);
            const cb = compOf.get(b);
            const aInCity = (state.hexes[a]?.structure?.owner === seat && state.hexes[a]?.structure?.city !== null);
            const bInCity = (state.hexes[b]?.structure?.owner === seat && state.hexes[b]?.structure?.city !== null);
            if (ca !== undefined && cb !== undefined && ca !== cb && !(aInCity !== bInCity)) {
                score += 600;
                if (cityHexes.has(a) || cityHexes.has(b)) score += 400;
            }
            const ra = targetRank.get(a);
            const rb = targetRank.get(b);
            if (ra !== undefined) score += Math.max(20, 220 - ra * 15);
            if (rb !== undefined) score += Math.max(20, 220 - rb * 15);
            if ((ra !== undefined && ownedSet.has(b)) || (rb !== undefined && ownedSet.has(a))) score += 120;
            if (cityHexes.has(a) || cityHexes.has(b)) score += 100;
            if (ownedSet.has(a) && ownedSet.has(b)) score += 60;
            if (score > bestScore) {
                bestScore = score;
                bestMove = m;
            }
        }
        return bestMove;
    };

    /** 结合城市成立线索、连通分量与后续建造/改造目标格，为未打印端点的 bridge 决策挑最合理的合法桥 */
    const pickBestBridgeMove = (dBridge: Extract<Decision, { kind: "bridge" }>, fromIdx: number): Move => {
        const seat = dBridge.seat;
        const legal = getLegalMoves(state, seat).filter(
            (m): m is Extract<Move, { t: "decide" }> =>
                m.t === "decide" && m.id === dBridge.id && m.choice.kind === "bridge" && !("skip" in m.choice),
        );
        if (legal.length === 0) return { t: "decide", id: dBridge.id, choice: { kind: "bridge", skip: true } };
        return pickBestBridgeFromCandidates(
            seat,
            legal,
            (m) => (m.choice.kind === "bridge" && !("skip" in m.choice) ? { a: m.choice.a, b: m.choice.b } : null),
            fromIdx,
        );
    };

    /** 为未打印格号的 neutralBuilding 决策挑最合理的合法格（零工具改造优先、紧随吸能精确命中、命中紧随成立城市、避开未来空地建造格） */
    const pickBestNeutralBuildingMove = (d0: Extract<Decision, { kind: "neutralBuilding" }>, fromIdx: number): Move => {
        const seat = d0.seat;
        const legal = getLegalMoves(state, seat).filter(
            (m): m is Extract<Move, { t: "decide" }> =>
                m.t === "decide" && m.id === d0.id && m.choice.kind === "neutralBuilding" && !("skip" in m.choice),
        );
        if (legal.length === 0) return { t: "decide", id: d0.id, choice: { kind: "neutralBuilding", skip: true } };
        if (legal.length === 1) return legal[0];

        // 走到无坐标的 "建造1个中立建筑" 时，说明日志没有前置付工人铲地行，玩家支付的是 0 工人 / 0 学者（直接放空家园地形格）
        const homeTerrain = state.players[seat]?.homeTerrain;
        const zeroCost = legal.filter(
            (m) =>
                m.choice.kind === "neutralBuilding" &&
                !("skip" in m.choice) &&
                !m.choice.flight &&
                !m.choice.tunnel &&
                state.hexes[m.choice.hex]?.terrain === homeTerrain,
        );
        const pool = zeroCost.length > 0 ? zeroCost : legal;
        if (pool.length === 1) return pool[0];

        // 1. 紧随其后的邻居吸能行（在任何下一次建造/改造/升级之前）会直接打印出本次中立建筑落下的精确格号 [HEX]！
        const exactLeechHexes = new Set<HexId>();
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 12); k++) {
            const nt = lines[k].text;
            if (nt.startsWith("~")) break;
            if (
                nt.includes("改造1个地形格") ||
                nt.includes("建造1个工坊") ||
                nt.includes("放置1个") ||
                nt.includes("升级至1个") ||
                nt.includes("建造1个中立建筑")
            ) {
                break;
            }
            if (nt.includes("通过建筑获得") || nt.includes("拒绝通过建筑获得")) {
                const hm = /\[([A-I]\d+)\]/.exec(nt);
                if (hm) {
                    try {
                        exactLeechHexes.add(bgaHexToEngine(hm[1]));
                    } catch {
                        // 忽略
                    }
                }
            }
        }

        // 2. 仅统计当前行之后（k >= fromIdx）明确在空地上改造或新建建筑的格子，绝不误把吸能回显或过去已发生的行算作冲突
        const futureEmptyBuildHexes = new Set<HexId>();
        for (let k = fromIdx; k < lines.length; k++) {
            const nt = lines[k].text;
            if (
                nt.includes("改造1个地形格") ||
                (nt.includes("建造1个工坊") && nt.includes("以[")) ||
                nt.startsWith("放置1个") ||
                nt.includes("放置1个工坊") ||
                nt.includes("免费放置1个公会")
            ) {
                const hm = /\[([A-I]\d+)\]/.exec(nt);
                if (hm) {
                    try {
                        futureEmptyBuildHexes.add(bgaHexToEngine(hm[1]));
                    } catch {
                        // 忽略
                    }
                }
            }
        }

        // 2b. 反推本中立建筑的因果邻接证据：
        // (a) seat 本人后续在 [L_HEX] 发生吸能/拒吸，但截至该行 seat 没有任何显式坐标建筑与 [L_HEX] 相邻；
        // (b) 对手 opp 后续在 [G_HEX] 以 [3钱] 折扣升级公会，但截至该行 [G_HEX] 周围没有任何非 opp 的显式坐标建筑相邻。
        const unexplainedOwnLeechTargets = new Set<HexId>();
        const unexplainedOppGuildTargets = new Set<HexId>();
        {
            const knownOwners = new Map<HexId, Seat>();
            for (const id of Object.keys(state.hexes) as HexId[]) {
                const st = state.hexes[id].structure;
                if (st) knownOwners.set(id, st.owner);
            }
            const knownBridges = [...state.bridges];
            for (let k = fromIdx; k < lines.length; k++) {
                const nt = lines[k].text;
                const mm = matchPlayer(nt, sortedNames, seatByName);
                if (!mm) continue;
                const nr = mm.rest;
                const hm = /\[([A-I]\d+)\]/.exec(nr);
                if (!hm) continue;
                let hx: HexId;
                try {
                    hx = bgaHexToEngine(hm[1]);
                } catch {
                    continue;
                }
                if (mm.seat === seat && (nr.includes("通过建筑获得") || nr.includes("拒绝通过建筑获得"))) {
                    let hasKnownAdj = false;
                    for (const [oid, own] of knownOwners.entries()) {
                        if (own === seat && oid !== hx && isAdjacent(BASE_GEO, knownBridges, oid, hx)) {
                            hasKnownAdj = true;
                            break;
                        }
                    }
                    if (!hasKnownAdj) unexplainedOwnLeechTargets.add(hx);
                    continue;
                }
                if (mm.seat !== seat && nr.includes("以[2工人][3钱]将1个工坊升级至1个公会")) {
                    let hasKnownOppAdj = false;
                    for (const [oid, own] of knownOwners.entries()) {
                        if (own !== mm.seat && oid !== hx && isAdjacent(BASE_GEO, knownBridges, oid, hx)) {
                            hasKnownOppAdj = true;
                            break;
                        }
                    }
                    if (!hasKnownOppAdj) unexplainedOppGuildTargets.add(hx);
                }
                if (
                    nr.includes("改造1个地形格") ||
                    (nr.includes("建造1个工坊") && nr.includes("以[")) ||
                    nr.startsWith("放置1个") ||
                    nr.includes("免费放置1个公会")
                ) {
                    if (
                        (nr.includes("建造1个工坊") && nr.includes("以[")) ||
                        nr.startsWith("放置1个") ||
                        nr.includes("免费放置1个公会")
                    ) {
                        if (!knownOwners.has(hx)) knownOwners.set(hx, mm.seat);
                    }
                }
            }
        }
        const immediateCity = hasImmediateCityAfter(seat, fromIdx);
        const cityHexes = cityTriggerHexes.get(seat) ?? new Set<HexId>();
        const areaBefore = largestArea(state, seat);
        const neutralPw = STRUCTURE_POWER[d0.structure] ?? 1;
        const ownBridges = state.bridges.filter((x) => x.owner === seat);
        const baseProj = !immediateCity ? buildCityProjection(seat, state.hexes, fromIdx) : null;
        const baseProjScore = baseProj ? scoreCityProjection(seat, baseProj, ownBridges, ownBridges) : 0;
        let bestMove: Move = pool[0];
        let bestScore = -Infinity;
        for (const m of pool) {
            if (m.choice.kind !== "neutralBuilding" || "skip" in m.choice) continue;
            const hx = m.choice.hex;
            let score = 0;
            if (exactLeechHexes.has(hx)) score += 80000;
            for (const lHx of unexplainedOwnLeechTargets) {
                if (lHx !== hx && isAdjacent(BASE_GEO, state.bridges, hx, lHx)) score += 65000;
            }
            for (const gHx of unexplainedOppGuildTargets) {
                if (gHx !== hx && isAdjacent(BASE_GEO, state.bridges, hx, gHx)) score += 55000;
            }
            try {
                const ns = applyMove(state, seat, m).state;
                const createsCity = ns.pending.some((p) => p.kind === "cityTile" && p.seat === seat);
                if (immediateCity && createsCity) score += 200000;
                else if (immediateCity && !createsCity) score -= 200000;
                else if (!immediateCity && createsCity) score -= 200000;
                if (!immediateCity && !createsCity) {
                    // 避免把高能量中立建筑（纪念碑4/大学3/学校2/灯塔2）紧贴既有城市白白吞进旧城，优先与未成城的自由建筑组团
                    if (ns.hexes[hx]?.structure?.city !== null) {
                        score -= 2200 * neutralPw;
                    } else {
                        const touchesFreeOwn = (Object.keys(state.hexes) as HexId[]).some((other) => {
                            const st = state.hexes[other].structure;
                            return st !== null && st.owner === seat && st.city === null && isAdjacent(BASE_GEO, ownBridges, hx, other);
                        });
                        if (touchesFreeOwn) score += 450 * neutralPw;
                    }
                    const candProj = buildCityProjection(seat, ns.hexes, fromIdx);
                    score += scoreCityProjection(seat, candProj, ownBridges, ownBridges) - baseProjScore;
                }
                const areaGain = largestArea(ns, seat) - areaBefore;
                if (areaGain > 0) score += areaGain * 300;
            } catch {
                // 忽略
            }
            if (futureEmptyBuildHexes.has(hx)) score -= 4000;
            const adj = neighbors(BASE_GEO, hx);
            if (adj.some((n) => state.hexes[n]?.structure?.owner === seat)) score += 120;
            if (adj.some((n) => cityHexes.has(n))) score += 80;
            if (adj.some((n) => leechHexes.has(n))) score += 40;
            if (score > bestScore) {
                bestScore = score;
                bestMove = m;
            }
        }
        return bestMove;
    };

    /** 若引擎停在 bookColor 决策（如宫殿15的2本书或宫殿10的2本书），向前最多 40 行寻找同一玩家的对应选书行（支持合并多条及拆分多本书合并行）并提前消费 */
    const resolvePendingBooksAhead = (fromIdx: number) => {
        let guard = 0;
        while (guard++ < 6 && state.pending.length > 0 && state.pending[0].kind === "bookColor") {
            flushQueued();
            if (state.pending.length === 0 || state.pending[0].kind !== "bookColor") break;
            const d0 = state.pending[0];
            const targetName = init.names[d0.seat];
            const atoms: Discipline[] = [];
            const matchedIdxs: number[] = [];
            for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 45); k++) {
                if (consumedLines.has(k)) continue;
                const nt = lines[k].text;
                if (!nt.startsWith(targetName)) continue;
                const nrest = nt.slice(targetName.length).trimStart();
                if (!nrest.startsWith("获得[") || !/书\]/.test(nrest) || nrest.includes("（能力板块）")) continue;
                const b = parseBookPayment(nrest);
                const lineAtoms: Discipline[] = [];
                for (const [disc, cnt] of Object.entries(b)) {
                    for (let c = 0; c < (cnt ?? 0); c++) lineAtoms.push(disc as Discipline);
                }
                if (lineAtoms.length > 0) {
                    atoms.push(...lineAtoms);
                    matchedIdxs.push(k);
                    if (atoms.length >= d0.count) break;
                }
            }
            if (atoms.length < d0.count) break;
            const combined: BookPayment = {};
            for (let a = 0; a < d0.count; a++) {
                const col = atoms[a];
                combined[col] = (combined[col] ?? 0) + 1;
            }
            for (const idx of matchedIdxs) consumedLines.add(idx);
            if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "bookColor", books: combined } }) !== null) break;
            for (let a = d0.count; a < atoms.length; a++) {
                queuedBooks.push({ seat: d0.seat, color: atoms[a] });
            }
            flushQueued();
        }
    };

    /**
     * BGA 的 pass 日志通常只写"选择1个奖励板"不印编号。
     * 通过比对下一轮该玩家的 "(Income Phase)" 收入差值 + 下一轮是否使用 "（奖励板块）" 特殊行动，精确反推玩家实际拿的奖励板块！
     */
    const inferPassBonusTile = (seat: Seat, fromIdx: number, legal: Array<Extract<Move, { t: "pass" }>>): Extract<Move, { t: "pass" }> => {
        if (legal.length <= 1) return legal[0];
        const playerName = init.names[seat];
        // 1. 若紧随日志里直接写了编号，直接用；同时提取该奖励板块上累积的金币数（"选择1个奖励板块并获得[X钱]" -> X，无"获得[" -> 0）
        let loggedTileCoins: number | null = null;
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 8); k++) {
            const nt = lines[k].text;
            if (nt.startsWith(playerName)) {
                const nr = nt.slice(playerName.length).trimStart();
                if (nr.includes("选择1个奖励板")) {
                    const coinM = /获得\[(\d+)钱\]/.exec(nr);
                    loggedTileCoins = coinM ? Number(coinM[1]) : 0;
                    const cm = /奖励板块?\s*(\d+)/.exec(nr);
                    if (cm) {
                        const bonusMap = [
                            "", "riverWorkshop", "scholarSend", "guildBuild", "bigBuildingsPass",
                            "spadeAction", "bridgeAction", "levelAction", "schoolsPass", "power4coins2", "coins6",
                        ];
                        const bid = bonusMap[Number(cm[1])];
                        const hit = legal.find((m) => m.bonusTile === bid);
                        if (hit) return hit;
                    }
                    break;
                }
            }
        }
        const coinsMatched = loggedTileCoins !== null
            ? legal.filter((m) => (state.board.bonusTiles.find((t) => t.id === m.bonusTile)?.coins ?? -1) === loggedTileCoins)
            : [];
        if (coinsMatched.length === 1) return coinsMatched[0];
        const pool = coinsMatched.length > 0 ? coinsMatched : legal;
        // 2. 查下一轮收入阶段是否有该玩家的 "(Income Phase)" 行并精确比对收入差值 + 后续动作特征
        let sawNextIncome = false;
        let sawIncomeBook = false;
        let loggedIncome: { coins: number; tools: number; power: number; scholars: number; books: number } | null = null;
        let sawBonusSpade = false;
        let sawBonusBridge = false;
        let sawBonusLevel = false;
        let sawBonusGuildVp = false;
        let sawBonusRiverVp = false;
        let sawBonusScholarVp = false;
        let sawBigBuildingsPassVp = false;
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 650); k++) {
            const nt = lines[k].text;
            if (!nt.startsWith(playerName)) continue;
            const nrest = nt.slice(playerName.length).trimStart();
            if (!sawNextIncome && nrest.includes("(Income Phase)")) {
                sawNextIncome = true;
                const coins = Number(/\[(\d+)钱\]/.exec(nrest)?.[1] ?? 0);
                const tools = Number(/\[(\d+)工人\]/.exec(nrest)?.[1] ?? 0);
                const power = Number(/\[(\d+)魔力\]/.exec(nrest)?.[1] ?? 0);
                const scholars = Number(/\[(\d+)学者\]/.exec(nrest)?.[1] ?? 0);
                const books = Number(/\[(\d+)\]/.exec(nrest)?.[1] ?? 0);
                loggedIncome = { coins, tools, power, scholars, books };
                continue;
            }
            if (nrest.includes("(Income Phase)")) continue;
            if (!sawNextIncome) {
                if (nrest.includes("（收入阶段）") && /书\]/.test(nrest)) sawIncomeBook = true;
                continue;
            }
            if (nrest.includes("（收入阶段）") && /书\]/.test(nrest)) sawIncomeBook = true;
            if (nrest.includes("改造1个地形格") && nrest.includes("（奖励板块）")) sawBonusSpade = true;
            if (nrest.includes("builds a Bridge")) sawBonusBridge = true;
            if (nrest.includes("提升") && nrest.includes("（奖励板块）")) sawBonusLevel = true;
            if (nrest.includes("gains [3VP] (Bonus Card)")) sawBonusGuildVp = true;
            if (nrest.includes("gains [2VP] (Bonus Card)")) {
                let prevAct = "";
                for (let pIdx = k - 1; pIdx >= Math.max(fromIdx, k - 6); pIdx--) {
                    if (lines[pIdx].text.startsWith(playerName)) {
                        const pr = lines[pIdx].text.slice(playerName.length).trimStart();
                        if (!pr.startsWith("gains [") && !pr.startsWith("在")) {
                            prevAct = pr;
                            break;
                        }
                    }
                }
                if (prevAct.includes("派遣1个学者")) sawBonusScholarVp = true;
                else if (prevAct.includes("工坊")) sawBonusRiverVp = true;
            }
            if (nrest.startsWith("跳过")) {
                for (let m = k + 1; m < Math.min(lines.length, k + 6); m++) {
                    const mt = lines[m].text;
                    if (!mt.startsWith(playerName)) continue;
                    if (/gains \[(4|8|12)VP\] \(Bonus Card\)/.test(mt)) sawBigBuildingsPassVp = true;
                }
                break;
            }
        }
        const byId = (id: string) => pool.find((m) => m.bonusTile === id) ?? legal.find((m) => m.bonusTile === id);
        if (sawBonusSpade && byId("spadeAction")) return byId("spadeAction")!;
        if (sawBonusLevel && byId("levelAction")) return byId("levelAction")!;
        if (sawBonusGuildVp && byId("guildBuild")) return byId("guildBuild")!;
        if (sawBonusScholarVp && byId("scholarSend")) return byId("scholarSend")!;
        if (sawBonusRiverVp && byId("riverWorkshop")) return byId("riverWorkshop")!;
        if (sawBonusBridge && byId("bridgeAction")) return byId("bridgeAction")!;
        if (sawBigBuildingsPassVp && byId("bigBuildingsPass")) return byId("bigBuildingsPass")!;
        if (loggedIncome !== null) {
            const pNoBonus = { ...state.players[seat], bonusTile: null };
            const base = incomeOf(pNoBonus, state.options, state.bridges, state.hexes);
            const diff = {
                coins: loggedIncome.coins - (base.coins ?? 0),
                tools: loggedIncome.tools - (base.tools ?? 0),
                power: loggedIncome.power - (base.power ?? 0),
                scholars: loggedIncome.scholars - (base.scholars ?? 0),
                books: loggedIncome.books - (base.books?.gray ?? 0),
            };
            const matchInc = (list: Array<Extract<Move, { t: "pass" }>>, allowCappedPower: boolean) =>
                list.filter((m) => {
                    if (!m.bonusTile) return false;
                    const bInc = bonusTileDef(m.bonusTile, state.options).income;
                    const pwOk = allowCappedPower
                        ? (base.power ?? 0) + (bInc.power ?? 0) >= loggedIncome!.power
                        : (bInc.power ?? 0) === diff.power;
                    return (
                        (bInc.coins ?? 0) === diff.coins &&
                        (bInc.tools ?? 0) === diff.tools &&
                        pwOk &&
                        (bInc.scholars ?? 0) === diff.scholars &&
                        (bInc.books?.gray ?? 0) === diff.books
                    );
                });
            const exact =
                (matchInc(pool, false).length > 0 ? matchInc(pool, false) : null) ??
                (matchInc(pool, true).length > 0 ? matchInc(pool, true) : null) ??
                (matchInc(legal, false).length > 0 ? matchInc(legal, false) : null) ??
                matchInc(legal, true);
            if (exact.length === 1) return exact[0];
            if (exact.length > 1) {
                if (sawIncomeBook) {
                    return exact.find((m) => m.bonusTile === "spadeAction") ?? exact.find((m) => m.bonusTile === "bridgeAction") ?? exact[0];
                }
                if (sawBonusRiverVp && exact.find((m) => m.bonusTile === "riverWorkshop")) return exact.find((m) => m.bonusTile === "riverWorkshop")!;
                return exact[0];
            }
        }
        if (sawIncomeBook) {
            return pool.find((m) => m.bonusTile === "spadeAction") ?? pool.find((m) => m.bonusTile === "bridgeAction") ?? byId("spadeAction") ?? byId("bridgeAction") ?? pool[0];
        }
        if (sawBonusRiverVp && byId("riverWorkshop")) return byId("riverWorkshop")!;
        if (sawBonusScholarVp && byId("scholarSend")) return byId("scholarSend")!;
        // 没有收入书时，优先在金币数匹配池 pool 中排除需要选书的 spadeAction / bridgeAction，同时避开同轮后续 pass 玩家明确使用/唯一锁定的版面奖励板
        const reservedByLaterPassers = new Set<string>();
        const boardTileIds = new Set(state.board.bonusTiles.map((t) => t.id));
        const laterSeats = new Set<Seat>();
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 260); k++) {
            const nt = lines[k].text;
            if (nt.startsWith("~ 科学奖励") || nt.startsWith("~ 清理阶段") || nt.startsWith("~ 收入阶段")) break;
            const mm = matchPlayer(nt, sortedNames, seatByName);
            if (!mm || mm.seat === seat) continue;
            if (mm.rest.startsWith("跳过")) laterSeats.add(mm.seat);
        }
        for (const lSeat of laterSeats) {
            const lName = init.names[lSeat];
            let lSawInc = false;
            for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 700); k++) {
                const nt = lines[k].text;
                if (!nt.startsWith(lName)) continue;
                const lr = nt.slice(lName.length).trimStart();
                if (!lSawInc) {
                    if (lr.includes("(Income Phase)")) {
                        lSawInc = true;
                        const lc = Number(/\[(\d+)钱\]/.exec(lr)?.[1] ?? 0);
                        const lt = Number(/\[(\d+)工人\]/.exec(lr)?.[1] ?? 0);
                        const lpw = Number(/\[(\d+)魔力\]/.exec(lr)?.[1] ?? 0);
                        const ls = Number(/\[(\d+)学者\]/.exec(lr)?.[1] ?? 0);
                        const lb = Number(/\[(\d+)\]/.exec(lr)?.[1] ?? 0);
                        const lpNoBonus = { ...state.players[lSeat], bonusTile: null };
                        const lBase = incomeOf(lpNoBonus, state.options, state.bridges, state.hexes);
                        const cands = [...boardTileIds].filter((bid) => {
                            const bInc = bonusTileDef(bid, state.options).income;
                            return (
                                (bInc.coins ?? 0) === lc - (lBase.coins ?? 0) &&
                                (bInc.tools ?? 0) === lt - (lBase.tools ?? 0) &&
                                (lBase.power ?? 0) + (bInc.power ?? 0) >= lpw &&
                                (bInc.scholars ?? 0) === ls - (lBase.scholars ?? 0) &&
                                (bInc.books?.gray ?? 0) === lb - (lBase.books?.gray ?? 0)
                            );
                        });
                        if (cands.length === 1) reservedByLaterPassers.add(cands[0]);
                    }
                    continue;
                }
                if (lr.includes("改造1个地形格") && lr.includes("（奖励板块）") && boardTileIds.has("spadeAction")) reservedByLaterPassers.add("spadeAction");
                if (lr.includes("提升") && lr.includes("（奖励板块）") && boardTileIds.has("levelAction")) reservedByLaterPassers.add("levelAction");
                if (lr.includes("gains [3VP] (Bonus Card)") && boardTileIds.has("guildBuild")) reservedByLaterPassers.add("guildBuild");
                if (lr.startsWith("跳过")) {
                    for (let m = k + 1; m < Math.min(lines.length, k + 6); m++) {
                        if (lines[m].text.startsWith(lName) && /gains \[(4|8|12)VP\] \(Bonus Card\)/.test(lines[m].text) && boardTileIds.has("bigBuildingsPass")) {
                            reservedByLaterPassers.add("bigBuildingsPass");
                        }
                    }
                    break;
                }
            }
        }
        const noBook = pool.filter((m) => m.bonusTile !== "spadeAction" && m.bonusTile !== "bridgeAction");
        const unreservedNoBook = noBook.filter((m) => !m.bonusTile || !reservedByLaterPassers.has(m.bonusTile));
        const unreservedPool = pool.filter((m) => !m.bonusTile || !reservedByLaterPassers.has(m.bonusTile));
        return unreservedNoBook[0] ?? noBook[0] ?? unreservedPool[0] ?? pool[0];
    };

    /** 若引擎停在 cityTile 决策（BGA 允许在领城市板块前做一次转换/爆能），向前最多 12 行寻找同一玩家的"建立1个城市"并提前消费 */
    const resolvePendingCityAhead = (fromIdx: number) => {
        if (state.pending.length === 0 || state.pending[0].kind !== "cityTile") return;
        const d0 = state.pending[0];
        const targetName = init.names[d0.seat];
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 12); k++) {
            if (consumedLines.has(k)) continue;
            const nt = lines[k].text;
            if (!nt.startsWith(targetName)) continue;
            const nrest = nt.slice(targetName.length).trimStart();
            if (nrest.includes("建立1个城市") || nrest.includes("将1个城市板块置于一旁")) {
                const nextLine = lines[k + 1]?.text ?? "";
                const tile = findCityTileFromLine(nextLine, d0.options);
                if (tile && tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "cityTile", tile } }) === null) {
                    if (tile === "levels") skipCityLevelsBySeat[d0.seat] += 4;
                    consumedLines.add(k);
                    flushQueued();
                }
                break;
            }
        }
    };

    /** 若引擎停在 competency 决策（BGA 允许升级学校/大学后先做一次转换再挑能力板块），向前最多 12 行寻找同一玩家的"获得1个能力板块"并提前消费 */
    const resolvePendingCompetencyAhead = (fromIdx: number) => {
        if (state.pending.length === 0 || state.pending[0].kind !== "competency") return;
        const d0 = state.pending[0];
        const targetName = init.names[d0.seat];
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 12); k++) {
            if (consumedLines.has(k)) continue;
            const nt = lines[k].text;
            if (!nt.startsWith(targetName)) continue;
            const nrest = nt.slice(targetName.length).trimStart();
            if (nrest.includes("获得1个能力板块（宫殿板块）")) continue;
            if (nrest.startsWith("获得1个能力板块")) {
                const tile = findCompFromLookahead(lines, k, state, targetName, d0);
                if (tile && tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "competency", tile } }) === null) {
                    consumedLines.add(k);
                    flushQueued();
                }
                break;
            }
        }
    };

    /** 若引擎停在 scienceLevels 决策（如猫人建城奖励前先爆能/转换，或建筑学创新板块剩余满级/锁7级点数未印日志），向前寻找同一玩家的本回合升轨行并提前消费或跳过封顶余量 */
    const resolvePendingScienceAhead = (fromIdx: number) => {
        let guard = 0;
        while (guard++ < 8 && state.pending.length > 0) {
            flushQueued();
            const grp = decisionGroup(state);
            const d0 = grp.find((d): d is Extract<Decision, { kind: "scienceLevels" }> => d.kind === "scienceLevels");
            if (!d0) break;
            const targetName = init.names[d0.seat];
            let matched = false;
            let sawTurnEnd = false;
            for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 20); k++) {
                if (consumedLines.has(k)) continue;
                const nt = lines[k].text;
                if (nt.startsWith("~")) { sawTurnEnd = true; break; }
                const mm = matchPlayer(nt, sortedNames, seatByName);
                if (!mm) continue;
                if (mm.seat !== d0.seat) {
                    if (mm.rest.includes("通过建筑获得") || mm.rest.includes("拒绝通过建筑获得") || mm.rest.includes("时间王牌")) continue;
                    sawTurnEnd = true;
                    break;
                }
                const nrest = mm.rest;
                if (nrest.startsWith("拒绝执行资源转换") || nrest.startsWith("跳过")) {
                    sawTurnEnd = true;
                    break;
                }
                if (nrest.startsWith("拒绝获得收益")) {
                    if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "scienceLevels", skip: true } }) === null) {
                        consumedLines.add(k);
                        matched = true;
                    }
                    break;
                }
                if (!nrest.startsWith("在") || !nrest.includes("学科提升") || nrest.includes("能力板块") || nrest.includes("奖励板块")) continue;
                if (skipCityLevelsBySeat[d0.seat] > 0 && /\[1[^\]]*\]级/.test(nrest)) {
                    skipCityLevelsBySeat[d0.seat] -= 1;
                    consumedLines.add(k);
                    continue;
                }
                const dm = /在(Banking|Law|Engineering|Medicine)学科提升/.exec(nrest);
                if (dm) {
                    const disc = DISCIPLINE_BY_NAME[dm[1]];
                    if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "scienceLevels", discipline: disc } }) === null) {
                        consumedLines.add(k);
                        matched = true;
                    }
                    break;
                }
            }
            if (!matched && sawTurnEnd) {
                if (tryStep(d0.seat, { t: "decide", id: d0.id, choice: { kind: "scienceLevels", skip: true } }) === null) {
                    matched = true;
                }
            }
            if (!matched) break;
        }
    };

    /**
     * BGA 允许玩家在同回合产生待办决策（免费铲建工坊、建城领 [8魔力]/[2铲] 板、拿能力板放中立建筑、或链式双铲）期间穿插爆能与资源转换，
     * 但引擎要求 pending 为空才能执行转换。
     * 在即将发起该回合动作 mainMove（此时 pending 为空）前，收集本回合窗口内所有"后面还紧跟着待办决策结算行"的转换，按最长合法前缀提前执行。
     */
    const preRunSpadeConversions = (seat: Seat, fromIdx: number, mainMove: Move, _requireSpadePattern = false) => {
        if (state.pending.length > 0) return;
        const playerName = init.names[seat];
        const ownHex = mainMove.t === "terraformAndBuild" ? mainMove.hex : null;

        const mainMoveGrantsSpades =
            (mainMove.t === "powerAction" && (mainMove.id === "spade1" || mainMove.id === "spade2")) ||
            (mainMove.t === "bookAction" && mainMove.id === "spade3") ||
            (mainMove.t === "specialAction" &&
                (mainMove.source === "bonus:spadeAction" ||
                    mainMove.source === "palace:2" ||
                    mainMove.source === "innovation:deusExMachina"));

        // 扫描当前玩家在"严格同一回合内"的后续日志窗口：一旦出现其他玩家的非吸能行动，当前回合立即结束，严禁越界偷跑下一回合的转换！
        const turnWindow: Array<{ idx: number; nrest: string; isPendingFollowup: boolean }> = [];
        let sawTerraformInTurn = mainMoveGrantsSpades;
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 30); k++) {
            if (consumedLines.has(k)) continue;
            const nt = lines[k].text;
            if (nt.startsWith("~")) break;
            const mm = matchPlayer(nt, sortedNames, seatByName);
            if (!mm) continue;
            if (mm.seat !== seat) {
                if (
                    mm.rest.includes("通过建筑获得") ||
                    mm.rest.includes("拒绝通过建筑获得") ||
                    mm.rest.includes("时间王牌")
                ) {
                    continue;
                }
                break;
            }
            const nrest = mm.rest;
            if (
                nrest.startsWith("跳过") ||
                nrest.includes("升级至1个") ||
                nrest.includes("购买1个创新") ||
                nrest.includes("派遣1个学者") ||
                nrest.includes("魔力行动") ||
                nrest.includes("书行动") ||
                nrest.includes("提升航行科技轨道") ||
                nrest.includes("提升铲子科技轨道") ||
                nrest.includes("(Palace Action)") ||
                nrest.includes("（宫殿行动）") ||
                nrest.includes("（鼹鼠人特殊行动）") ||
                nrest.startsWith("放置1个附属建筑") ||
                nrest.startsWith("放置1个附楼") ||
                nrest.includes("(Psychics ability)") ||
                nrest.includes("(Philosophers ability)")
            ) {
                break;
            }
            if (nrest.includes("改造1个地形格")) {
                sawTerraformInTurn = true;
            }
            let isOwnBuildEcho = false;
            if (ownHex && (nrest.includes("建造1个工坊") || nrest.startsWith("放置1个工坊"))) {
                const hm = /\[([A-I]\d+)\]/.exec(nrest);
                if (hm) {
                    try {
                        if (bgaHexToEngine(hm[1]) === ownHex) isOwnBuildEcho = true;
                    } catch {
                        // 忽略
                    }
                }
            }
            const isWorkshopFollowup =
                !isOwnBuildEcho &&
                (nrest.startsWith("放置1个工坊") || (sawTerraformInTurn && nrest.includes("建造1个工坊")));
            const isPendingFollowup =
                isWorkshopFollowup ||
                (nrest.includes("建造1个中立建筑") && !nrest.includes("拒绝建造")) ||
                nrest.includes("建立1个城市") ||
                nrest.includes("将1个城市板块置于一旁") ||
                (nrest.startsWith("获得1个能力板块") && !nrest.includes("（宫殿板块）"));
            turnWindow.push({ idx: k, nrest, isPendingFollowup });
        }

        // 只挑选"在它之后同一回合内仍有待办结算行（isPendingFollowup）"的爆能/转换（真正位于回合末尾的转换留到 pending 清空后自然执行）
        const groups: Array<{ moves: Move[]; lineIdxs: number[] }> = [];
        let pendingSacMoves: Move[] = [];
        let pendingSacLines: number[] = [];
        for (let w = 0; w < turnWindow.length; w++) {
            const hasFollowupAfter = turnWindow.slice(w + 1).some((x) => x.isPendingFollowup);
            if (!hasFollowupAfter) break;
            const { idx: k, nrest } = turnWindow[w];
            if (nrest.includes("已牺牲魔力盘II中的")) {
                const pm = /\[(\d+)魔力\]/.exec(nrest);
                if (!pm) break;
                pendingSacMoves.push({ t: "sacrificePower", times: Number(pm[1]) });
                pendingSacLines.push(k);
            } else if (nrest.startsWith("进行一些资源转换。花费：")) {
                const [cp, gp] = nrest.slice("进行一些资源转换。花费：".length).split("获得：");
                if (!cp || !gp) break;
                const cvs = parseConversions(cp, gp);
                if (cvs.length === 0) break;
                const convMoves: Move[] = [...pendingSacMoves, ...cvs.map((c): Move => ({ t: "convert", ...c }))];
                const convLines = [...pendingSacLines, k];
                pendingSacMoves = [];
                pendingSacLines = [];
                groups.push({ moves: convMoves, lineIdxs: convLines });
            }
        }
        if (pendingSacMoves.length > 0) {
            groups.push({ moves: pendingSacMoves, lineIdxs: pendingSacLines });
        }
        if (groups.length === 0) return;

        let bestHypoMoves: Move[] = [];
        let bestHypoLines: number[] = [];
        let hypo = state;
        const accMoves: Move[] = [];
        const accLines: number[] = [];
        let ok = true;
        for (const g of groups) {
            for (const m of g.moves) {
                if (validateMove(hypo, seat, m) !== null) { ok = false; break; }
                hypo = applyMove(hypo, seat, m).state;
                accMoves.push(m);
            }
            if (!ok) break;
            accLines.push(...g.lineIdxs);
            if (validateMove(hypo, seat, mainMove) === null) {
                bestHypoMoves = [...accMoves];
                bestHypoLines = [...accLines];
            }
        }
        for (const m of bestHypoMoves) tryStep(seat, m);
        for (const k of bestHypoLines) consumedLines.add(k);
    };

    /**
     * BGA 在邻居结算完吸能后，还会给当前回合玩家第二次"回合末资源转换"窗口，而引擎在 endTurn 时即发起吸能并切到下家。
     * 由于邻居吸能绝不会改变当前回合玩家自己的资源，可在 endTurn 前提前把紧随吸能之后的本玩家转换执行掉。
     */
    const preRunPostLeechConversions = (turnSeat: Seat, fromIdx: number) => {
        const turnName = init.names[turnSeat];
        for (let k = fromIdx; k < Math.min(lines.length, fromIdx + 14); k++) {
            if (consumedLines.has(k)) continue;
            const nt = lines[k].text;
            if (nt.startsWith("~")) break;
            const mm = matchPlayer(nt, sortedNames, seatByName);
            if (!mm) continue;
            if (mm.seat !== turnSeat) {
                if (mm.rest.includes("通过建筑获得") || mm.rest.includes("拒绝通过建筑获得")) continue;
                break;
            }
            if (mm.rest.startsWith("拒绝执行资源转换") || mm.rest.startsWith("gains [")) continue;
            if (mm.rest.includes("已牺牲魔力盘II中的")) {
                const pm = /\[(\d+)魔力\]/.exec(mm.rest);
                if (pm && tryStep(turnSeat, { t: "sacrificePower", times: Number(pm[1]) }) === null) {
                    consumedLines.add(k);
                    continue;
                }
                break;
            }
            if (mm.rest.startsWith("进行一些资源转换。花费：")) {
                const [cp, gp] = mm.rest.slice("进行一些资源转换。花费：".length).split("获得：");
                if (cp && gp) {
                    const cvs = parseConversions(cp, gp);
                    let allOk = cvs.length > 0;
                    for (const c of cvs) {
                        if (tryStep(turnSeat, { t: "convert", ...c }) !== null) allOk = false;
                    }
                    if (allOk) {
                        consumedLines.add(k);
                        continue;
                    }
                }
                break;
            }
            break;
        }
    };

    const ensureEndTurn = (fromIdx?: number, allowSkipSpades = false) => {
        flushQueued();
        if (fromIdx !== undefined) {
            resolvePendingLeechesAhead(fromIdx);
            resolvePendingBooksAhead(fromIdx);
        }
        if (allowSkipSpades && state.phase === "actions") {
            let guard = 0;
            while (guard++ < 6 && state.pending.length > 0) {
                const d = state.pending[0];
                if (d.kind === "spades") {
                    tryStep(d.seat, { t: "decide", id: d.id, choice: { kind: "spades", skip: true } });
                } else if (d.kind === "neutralBuilding") {
                    tryStep(d.seat, { t: "decide", id: d.id, choice: { kind: "neutralBuilding", skip: true } });
                } else if (d.kind === "bridge" && fromIdx !== undefined) {
                    const bm = pickBestBridgeMove(d, fromIdx);
                    tryStep(d.seat, bm);
                } else if (d.kind === "scienceLevels" && !queuedLevels.some((q) => q.seat === d.seat)) {
                    if (tryStep(d.seat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", skip: true } }) !== null) break;
                } else if (d.kind === "bookColor" && fromIdx !== undefined) {
                    resolvePendingBooksAhead(fromIdx);
                    if (state.pending[0]?.kind === "bookColor") break;
                } else {
                    break;
                }
                flushQueued();
                if (fromIdx !== undefined) resolvePendingLeechesAhead(fromIdx);
            }
        }
        if (state.phase === "actions" && state.pending.length === 0 && state.turn?.mainActionDone) {
            skipCityLevelsBySeat[state.turn.seat] = 0;
            if (fromIdx !== undefined) preRunPostLeechConversions(state.turn.seat, fromIdx);
            tryStep(state.turn.seat, { t: "endTurn" });
            flushQueued();
            if (fromIdx !== undefined) {
                resolvePendingLeechesAhead(fromIdx);
                resolvePendingBooksAhead(fromIdx);
            }
        }
    };

    const decideOf = <K extends Decision["kind"]>(seat: Seat, kind: K): Extract<Decision, { kind: K }> | null => {
        const grp = decisionGroup(state);
        return grp.find((d): d is Extract<Decision, { kind: K }> => d.seat === seat && d.kind === kind) ?? null;
    };

    const fail = (reason: string, line?: ParsedLine): ReplayResult => ({
        ok: false,
        tableId: header.tableId,
        reason: `${reason} [phase=${state.phase}, r=${state.round}, p0=${state.pending[0] ? `${state.pending[0].kind}@${state.pending[0].seat}` : "none"}, q=${queuedComps.length}/${queuedBooks.length}/${queuedLevels.length}/${queuedSpades.length}]`,
        lineNumber: line?.lineNo,
        lineText: line?.text,
        expectedScores,
        stepsCount: steps.length,
        cancelsHandled,
        ...(record ? { steps, finalState: state, header } : {}),
    });

    // 跳过"以某些学科具有更多影响力开始"后面紧跟的同一玩家学科回显行，避免污染 queuedLevels
    let skipStartScienceSeat: Seat | null = null;
    // 领取 [7VP] 城市板块 (levels) 时引擎自动四科+1，跳过 BGA 紧接着打印的 4 条 +1 回显行
    const skipCityLevelsBySeat = [0, 0, 0, 0];
    // 刚从 income 阶段进入 actions 阶段时清空残留队列（每轮一次）
    let prevPhase: string = state.phase;
    let lastMovedHexBySeat = new Map<Seat, HexId>();

    for (let i = 0; i < lines.length; i++) {
        if (consumedLines.has(i)) continue;
        const ln = lines[i];
        const t = ln.text;

        if (t.startsWith("~")) {
            if (t.startsWith("~ 行动阶段") && state.phase === "income") {
                flushQueued();
                resolvePendingBooksAhead(i + 1);
                let guard = 0;
                while (guard++ < 8 && state.phase === "income" && state.pending.length > 0) {
                    const d = state.pending[0];
                    if (d.kind === "scienceLevels" && !queuedLevels.some((q) => q.seat === d.seat)) {
                        if (tryStep(d.seat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", skip: true } }) === null) {
                            flushQueued();
                            continue;
                        }
                    }
                    if (d.kind === "spades" && !queuedSpades.some((q) => q.seat === d.seat)) {
                        if (tryStep(d.seat, { t: "decide", id: d.id, choice: { kind: "spades", skip: true } }) === null) {
                            flushQueued();
                            continue;
                        }
                    }
                    break;
                }
            } else {
                ensureEndTurn(i, false);
            }
            continue;
        }

        if (prevPhase === "income" && state.phase === "actions") {
            queuedBooks.length = 0;
            queuedLevels.length = 0;
            queuedComps.length = 0;
            queuedSpades.length = 0;
            queuedLeeches.length = 0;
            skipStartScienceSeat = null;
        }
        prevPhase = state.phase;

        if (ln.actionNo !== lastActionNo) {
            lastActionNo = ln.actionNo;
            if (!t.includes("取消了他的行动")) {
                actionSnapshots.push({
                    actionNo: ln.actionNo,
                    state,
                    stepsLen: steps.length,
                    leechLen: queuedLeeches.length,
                });
                if (actionSnapshots.length > 40) actionSnapshots.shift();
            }
        }

        // 必须先识别 "以某些学科具有更多影响力开始"（含"起始奖励"），再跳过其后的同玩家学科回显行，避免污染 Round 1 incomeToolLevel
        const earlyMatch = matchPlayer(t, sortedNames, seatByName);
        if (earlyMatch) {
            if (earlyMatch.rest.includes("以某些学科具有更多影响力开始")) {
                skipStartScienceSeat = earlyMatch.seat;
                continue;
            }
            if (skipStartScienceSeat === earlyMatch.seat && earlyMatch.rest.startsWith("在") && earlyMatch.rest.includes("学科提升")) {
                continue;
            }
            if (skipStartScienceSeat !== null && skipStartScienceSeat !== earlyMatch.seat) {
                skipStartScienceSeat = null;
            }
        }

        // 跳过纯信息/结算回显行（保留 Psychics/Philosophers 特殊行动、Bonus Card 特殊行动、以及起始奖励选书！）
        if (
            t.includes("已被随机选择为起始玩家") ||
            (t.includes("选择") && t.includes("种族，以[20VP]")) ||
            t.includes("以魔力盘I中") ||
            (t.includes("起始奖励") && !/获得\[\d+(火书|水书|土书|气书)\]/.test(t)) ||
            (t.includes("gains [") && (
                t.includes("(Scoring Tile)") || t.includes("(Income Phase)") ||
                t.includes("(Competency Tile)") ||
                t.includes("(Palace Tile)") ||
                (t.includes("(Innovation Tile)") && !t.includes("[1铲]") && !(t.includes("[3VP]") && t.includes("[1学者]"))) ||
                t.includes("(Goblins ability)") || t.includes("(Navigators") ||
                t.includes("(Illusionists ability)") || t.includes("(Tunneling)") ||
                t.includes("(Science Bonuses)") || t.includes("(Sailing Track") ||
                t.includes("(Terraforming Track") || t.includes("(Book Action)") ||
                t.includes("Resource") || t.includes("资源计分")
            ))
        ) {
            continue;
        }

        // 处理以 "由于12级已被占据，" 开头的封顶提示行（包含宫殿6号行动、奖励板块升轨行动、城市板块四科+1回显及满级选科）
        if (t.startsWith("由于12级已被占据，")) {
            const capMatch = matchPlayer(t.slice("由于12级已被占据，".length), sortedNames, seatByName);
            if (capMatch) {
                const { seat: cSeat, rest: cRest } = capMatch;
                const pName = init.names[cSeat];
                const nextTxt = lines[i + 1]?.text ?? "";
                if (cRest.includes("(Palace action)")) {
                    if (nextTxt.startsWith(pName) && nextTxt.includes("（宫殿行动）")) continue;
                    if (state.phase === "actions" && state.players[cSeat]?.palaceTile === 6) {
                        ensureEndTurn(i, true);
                        if (tryStep(cSeat, { t: "specialAction", source: "palace:6" }) === null) {
                            const d = decideOf(cSeat, "scienceLevels");
                            if (d) tryStep(cSeat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", skip: true } });
                            flushQueued();
                        }
                    }
                    continue;
                }
                if (cRest.includes("(Bonus card action)")) {
                    if (nextTxt.startsWith(pName) && nextTxt.includes("（奖励板块）")) continue;
                    if (state.phase === "actions" && state.players[cSeat]?.bonusTile === "levelAction") {
                        ensureEndTurn(i, true);
                        if (tryStep(cSeat, { t: "specialAction", source: "bonus:levelAction" }) === null) {
                            const d = decideOf(cSeat, "scienceLevels");
                            if (d) tryStep(cSeat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", skip: true } });
                            flushQueued();
                        }
                    }
                    continue;
                }
                if (!cRest.includes("(")) {
                    if (skipCityLevelsBySeat[cSeat] > 0) {
                        skipCityLevelsBySeat[cSeat] -= 1;
                        continue;
                    }
                    const prevTxt = lines[i - 1]?.text ?? "";
                    const fromSendScholar = prevTxt.startsWith(pName) && prevTxt.includes("派遣1个学者");
                    const hasNextBoost = nextTxt.startsWith(pName) && nextTxt.includes("学科提升");
                    if (!fromSendScholar && !hasNextBoost) {
                        const d = decideOf(cSeat, "scienceLevels");
                        if (d) {
                            tryStep(cSeat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", skip: true } });
                            flushQueued();
                            continue;
                        }
                        if (state.phase === "income" && state.pending.some((p) => p.seat === cSeat && p.kind === "scienceLevels")) {
                            const p = state.players[cSeat];
                            const cappedDisc = (["banking", "law", "engineering", "medicine"] as Discipline[]).find(
                                (disc) => p.science[disc] === 11 && state.board.level12[disc] !== null && state.board.level12[disc] !== cSeat,
                            );
                            if (cappedDisc) {
                                queuedLevels.push({ seat: cSeat, discipline: cappedDisc });
                                flushQueued();
                                continue;
                            }
                        }
                    }
                }
            }
            continue;
        }

        const matched = matchPlayer(t, sortedNames, seatByName);
        if (!matched) continue;
        const { seat, rest } = matched;

        // 一旦该玩家开始执行非 [7VP] 城市板块四科+1 紧随回显的任何其他动作，立即清零残留的 skipCityLevelsBySeat（防止因某科满12级或锁7级少印回显而误吞后续真实升轨决策）
        if (skipCityLevelsBySeat[seat] > 0 && !(rest.startsWith("在") && rest.includes("学科提升")) && !rest.startsWith("gains [")) {
            skipCityLevelsBySeat[seat] = 0;
        }

        // 开局"以某些学科具有更多影响力开始"后的学科回显行直接跳过
        if (rest.includes("以某些学科具有更多影响力开始")) {
            skipStartScienceSeat = seat;
            continue;
        }
        if (skipStartScienceSeat === seat && rest.startsWith("在") && rest.includes("学科提升")) {
            continue;
        }
        if (skipStartScienceSeat !== null && skipStartScienceSeat !== seat) {
            skipStartScienceSeat = null;
        }

        // 1. 取消行动 -> 只有当确实是同一玩家刚做了未提交的步骤（state.version > turnStartVersion）时才回滚，避免误回滚其他玩家的吸能
        if (rest.startsWith("取消了他的行动")) {
            cancelsHandled += 1;
            continue;
        }

        // 2. 吸能（可异步到达；跳过 "通过建筑获得的魔力从[X]被限制至[Y]" 与 0 VP 的 1 魔力自动吸能）
        if (rest.includes("通过建筑获得的魔力从")) {
            continue;
        }
        if (rest.includes("通过建筑获得") || rest.includes("拒绝通过建筑获得魔力")) {
            const accept = !rest.startsWith("拒绝通过建筑获得魔力");
            // 0 VP（无 "支付["）的 1 魔力吸能在引擎里已自动入账、不建 pending 决策，切勿塞进 queuedLeeches 污染后续拒绝吸能
            if (accept && !rest.includes("支付[")) {
                continue;
            }
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            const hex = hm ? (() => { try { return bgaHexToEngine(hm[1]); } catch { return null; } })() : null;
            queuedLeeches.push({ seat, hex, accept });
            flushLeeches();
            continue;
        }

        // 3. 拒绝执行资源转换 -> 结束回合（不要提前替本回合的玩家消费/跳过尚未出现的宫殿选书、铲子或桥；若中立灯塔无合法空位未打印建造行则自动跳过）
        if (rest.startsWith("拒绝执行资源转换")) {
            flushQueued();
            resolvePendingLeechesAhead(i + 1);
            if (state.pending.length > 0 && state.pending[0].kind === "neutralBuilding" && state.pending[0].seat === seat) {
                let hasFutureNeutral = false;
                const pName = init.names[seat];
                for (let k = i + 1; k < Math.min(lines.length, i + 8); k++) {
                    const nt = lines[k].text;
                    if (nt.startsWith(pName) && nt.includes("建造1个中立建筑")) { hasFutureNeutral = true; break; }
                }
                if (!hasFutureNeutral) {
                    tryStep(seat, { t: "decide", id: state.pending[0].id, choice: { kind: "neutralBuilding", skip: true } });
                    flushQueued();
                }
            }
            if (state.phase === "actions" && state.pending.length === 0 && state.turn?.mainActionDone && state.turn.seat === seat) {
                preRunPostLeechConversions(seat, i + 1);
                tryStep(seat, { t: "endTurn" });
                flushQueued();
                resolvePendingLeechesAhead(i + 1);
            }
            continue;
        }

        // 3b. 特殊行动（通灵者/哲学家/奖励板块/能力板块/宫殿板块/创新板块/鼹鼠造桥）
        if (rest.includes("（鼹鼠人特殊行动）") && rest.includes("桥梁")) {
            ensureEndTurn(i, true);
            const legal = getLegalMoves(state, seat).filter(
                (m): m is Extract<Move, { t: "toolBridge" }> => m.t === "toolBridge",
            );
            if (legal.length > 0) {
                const chosen = pickBestBridgeFromCandidates(seat, legal, (m) => ({ a: m.a, b: m.b }), i + 1);
                preRunSpadeConversions(seat, i + 1, chosen);
                const err = tryStep(seat, chosen);
                if (err) return fail(`moles bridge: ${err}`, ln);
                continue;
            }
            return fail("moles bridge: no-legal-move", ln);
        }
        if (rest.includes("免费放置1个公会（宫殿板块）")) {
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            const dPlace = decideOf(seat, "placeBuilding");
            if (hm && dPlace) {
                const hex = bgaHexToEngine(hm[1]);
                tryStep(seat, { t: "decide", id: dPlace.id, choice: { kind: "placeBuilding", hex } });
                flushQueued();
                continue;
            }
        }
        if (rest.includes("将1个学校降级至公会")) {
            ensureEndTurn(i, true);
            const p = state.players[seat];
            if (p?.palaceTile === 3) {
                const hm = /\[([A-I]\d+)\]/.exec(rest) ?? /\[([A-I]\d+)\]/.exec(lines[i + 1]?.text ?? "");
                if (hm) {
                    const hex = bgaHexToEngine(hm[1]);
                    const err = tryStep(seat, { t: "specialAction", source: "palace:3", hex });
                    if (err === null) continue;
                }
                const legalP3 = getLegalMoves(state, seat).filter(
                    (m): m is Extract<Move, { t: "specialAction" }> => m.t === "specialAction" && m.source === "palace:3",
                );
                if (legalP3.length === 1) {
                    if (tryStep(seat, legalP3[0]) === null) continue;
                } else if (legalP3.length > 1) {
                    let chosen = legalP3[0];
                    for (let k = i + 1; k < Math.min(lines.length, i + 80); k++) {
                        const nt = lines[k].text;
                        if (nt.includes("通过建筑获得") || (nt.startsWith(init.names[seat]) && nt.includes("将1个公会升级至1个学校"))) {
                            const m2 = /\[([A-I]\d+)\]/.exec(nt);
                            if (m2) {
                                const hx = bgaHexToEngine(m2[1]);
                                const hit = legalP3.find((m) => m.hex === hx);
                                if (hit) { chosen = hit; break; }
                            }
                        }
                    }
                    if (tryStep(seat, chosen) === null) continue;
                }
            }
        }
        // 3b-extra. 放置附属建筑 / 能力板块 4 魔力行动 / 创新板块特殊行动（教授、机械神）/ 中文宫殿行动（如宫殿 6 号 +2 级）
        if (rest.startsWith("放置1个附属建筑") || rest.startsWith("放置1个附楼")) {
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            if (hm) {
                ensureEndTurn(i, true);
                const hex = bgaHexToEngine(hm[1]);
                const annexMove: Move = { t: "placeAnnex", hex };
                preRunSpadeConversions(seat, i + 1, annexMove);
                const err = tryStep(seat, annexMove);
                if (err) return fail(`placeAnnex: ${err}`, ln);
                continue;
            }
        }
        if ((rest.includes("(Competency Action)") && rest.includes("[4魔力]")) || rest.includes("获得[4魔力]（能力板块）")) {
            ensureEndTurn(i, true);
            const err = tryStep(seat, { t: "specialAction", source: "competency:actionPower4" });
            if (err) return fail(`competency actionPower4: ${err}`, ln);
            continue;
        }
        if (rest.includes("(Innovation Tile)") && rest.includes("[3VP]") && rest.includes("[1学者]")) {
            ensureEndTurn(i, true);
            const err = tryStep(seat, { t: "specialAction", source: "innovation:professors" });
            if (err) return fail(`innovation professors: ${err}`, ln);
            continue;
        }
        if (rest.includes("(Innovation Tile)") && rest.includes("[1铲]")) {
            ensureEndTurn(i, true);
            const move: Move = { t: "specialAction", source: "innovation:deusExMachina" };
            preRunSpadeConversions(seat, i + 1, move);
            const err = tryStep(seat, move);
            if (err) return fail(`innovation deusExMachina: ${err}`, ln);
            flushQueued();
            continue;
        }
        if (rest.includes("（宫殿行动）")) {
            const p = state.players[seat];
            if (state.phase === "actions" && p?.palaceTile !== null && p?.palaceTile !== undefined) {
                ensureEndTurn(i, true);
                const move: Move = { t: "specialAction", source: `palace:${p.palaceTile}` };
                if (p.palaceTile === 2) preRunSpadeConversions(seat, i + 1, move);
                const err = tryStep(seat, move);
                if (err === null) {
                    const dm = /在(Banking|Law|Engineering|Medicine)学科提升/.exec(rest);
                    if (dm) {
                        const disc = DISCIPLINE_BY_NAME[dm[1]];
                        const d = decideOf(seat, "scienceLevels");
                        if (d) tryStep(seat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline: disc } });
                    }
                    flushQueued();
                    continue;
                }
            }
        }
        if (rest.includes("(Psychics ability)")) {
            ensureEndTurn(i, true);
            const err = tryStep(seat, { t: "specialAction", source: "faction" });
            if (err) return fail(`psychics special: ${err}`, ln);
            continue;
        }
        if (rest.includes("(Philosophers ability)") || (rest.includes("（哲学家能力）") && rest.includes("获得[1]（哲学家能力）"))) {
            ensureEndTurn(i, true);
            const err = tryStep(seat, { t: "specialAction", source: "faction" });
            if (err) return fail(`philosophers special: ${err}`, ln);
            continue;
        }
        // 哲学家拿能力板块时引擎自动发放同列颜色书、无 bookColor 决策，必须跳过以免污染 queuedBooks！
        if (rest.includes("（哲学家能力）")) {
            continue;
        }
        if (rest.includes("gains [") && rest.includes("(Bonus Card)")) {
            const p = state.players[seat];
            if (
                state.phase === "actions" &&
                state.turn?.seat === seat &&
                !state.turn.mainActionDone &&
                p?.bonusTile &&
                (p.bonusTile === "spadeAction" || p.bonusTile === "bridgeAction" || p.bonusTile === "levelAction")
            ) {
                const bMove: Move = { t: "specialAction", source: `bonus:${p.bonusTile}` };
                if (p.bonusTile === "spadeAction") preRunSpadeConversions(seat, i + 1, bMove);
                const err = tryStep(seat, bMove);
                if (err === null) {
                    flushQueued();
                    continue;
                }
            }
            continue;
        }
        if (rest.includes("提升") && rest.includes("（奖励板块）")) {
            const p = state.players[seat];
            if (state.phase === "actions" && p?.bonusTile === "levelAction") {
                ensureEndTurn(i, true);
                const err = tryStep(seat, { t: "specialAction", source: "bonus:levelAction" });
                if (err === null) {
                    const dm = /在(Banking|Law|Engineering|Medicine)学科提升/.exec(rest);
                    if (dm) {
                        const d = decideOf(seat, "scienceLevels");
                        if (d) tryStep(seat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline: DISCIPLINE_BY_NAME[dm[1]] } });
                    }
                    flushQueued();
                    continue;
                }
            }
        }
        // 3c. (Palace Action) 宫殿特殊行动（1/2/6/13；宫殿3号由紧随的"将1个学校降级至公会"带坐标处理）
        if (rest.includes("(Palace Action)")) {
            const p = state.players[seat];
            if (p?.palaceTile === 3) continue;
            if (state.phase === "actions" && p?.palaceTile !== null && p?.palaceTile !== undefined) {
                ensureEndTurn(i, true);
                const palMove: Move = { t: "specialAction", source: `palace:${p.palaceTile}` };
                if (p.palaceTile === 2) preRunSpadeConversions(seat, i + 1, palMove);
                const err = tryStep(seat, palMove);
                if (err === null) {
                    flushQueued();
                    continue;
                }
            }
        }
        // 3d. 拒绝获得收益 / 拒绝建造1个中立建筑（如宫殿15放弃第2座桥、四科满级放弃升轨、放弃建造中立建筑或铲子）
        if (rest.startsWith("拒绝获得收益") || rest.startsWith("拒绝建造1个中立建筑") || rest.includes("拒绝建造1个中立建筑")) {
            const dNeutral = decideOf(seat, "neutralBuilding");
            if (rest.includes("拒绝建造1个中立建筑") && dNeutral) {
                tryStep(seat, { t: "decide", id: dNeutral.id, choice: { kind: "neutralBuilding", skip: true } });
                flushQueued();
                continue;
            }
            const dBridge = decideOf(seat, "bridge");
            const dSci = decideOf(seat, "scienceLevels");
            const dSpade = decideOf(seat, "spades");
            if (dBridge) {
                tryStep(seat, { t: "decide", id: dBridge.id, choice: { kind: "bridge", skip: true } });
            } else if (dSci) {
                tryStep(seat, { t: "decide", id: dSci.id, choice: { kind: "scienceLevels", skip: true } });
                // BGA 单条 "拒绝获得收益" 可一次性放弃同批次全部剩余学科等级（如第 6 轮 schoolsPass 多所学校全部满级/锁 7 级）
                const pName = init.names[seat];
                let hasMoreSciLines = false;
                for (let k = i + 1; k < Math.min(lines.length, i + 8); k++) {
                    const nt = lines[k].text;
                    if (!nt.startsWith(pName)) continue;
                    const nr = nt.slice(pName.length).trimStart();
                    if (nr.startsWith("在") && nr.includes("学科提升")) { hasMoreSciLines = true; break; }
                    if (nr.startsWith("拒绝获得收益")) { hasMoreSciLines = true; break; }
                    break;
                }
                if (!hasMoreSciLines) {
                    let guardSci = 0;
                    while (guardSci++ < 6) {
                        const dNext = decideOf(seat, "scienceLevels");
                        if (!dNext) break;
                        if (tryStep(seat, { t: "decide", id: dNext.id, choice: { kind: "scienceLevels", skip: true } }) !== null) break;
                    }
                }
            } else if (dNeutral) {
                tryStep(seat, { t: "decide", id: dNeutral.id, choice: { kind: "neutralBuilding", skip: true } });
            } else if (dSpade) {
                tryStep(seat, { t: "decide", id: dSpade.id, choice: { kind: "spades", skip: true } });
            }
            flushQueued();
            continue;
        }
        if (
            (rest.includes("builds a Bridge") || rest.includes("建造1座桥梁")) &&
            !rest.includes("（魔力行动）") &&
            !rest.includes("（鼹鼠人特殊行动）") &&
            !rest.includes("魔力行动")
        ) {
            let dBridge = decideOf(seat, "bridge");
            if (!dBridge && state.phase === "actions" && state.players[seat]?.bonusTile === "bridgeAction") {
                ensureEndTurn(i, true);
                if (tryStep(seat, { t: "specialAction", source: "bonus:bridgeAction" }) === null) {
                    dBridge = decideOf(seat, "bridge");
                }
            }
            if (dBridge) {
                const err = tryStep(seat, pickBestBridgeMove(dBridge, i + 1));
                if (err === null) {
                    // 若是宫殿15的2座桥，且接下来紧跟着的不是第2座桥而是铲子/选书，提前放弃第2座桥以解锁并行包
                    const dBridge2 = state.pending.find(
                        (p): p is Extract<Decision, { kind: "bridge" }> =>
                            p.kind === "bridge" && p.seat === seat && p.pack?.part === "bridges",
                    );
                    if (dBridge2) {
                        let secondBridgeIdx = -1;
                        const playerName = init.names[seat];
                        for (let k = i + 1; k < Math.min(lines.length, i + 18); k++) {
                            if (consumedLines.has(k)) continue;
                            const nt = lines[k].text;
                            if (nt.startsWith("~")) break;
                            const mm2 = matchPlayer(nt, sortedNames, seatByName);
                            if (!mm2) continue;
                            if (mm2.seat !== seat) {
                                if (mm2.rest.includes("通过建筑获得") || mm2.rest.includes("拒绝通过建筑获得") || mm2.rest.includes("时间王牌")) continue;
                                break;
                            }
                            const nrest = mm2.rest;
                            if (nrest.includes("拒绝执行资源转换") || nrest.startsWith("跳过")) break;
                            if (nrest.includes("builds a Bridge") || nrest.includes("建造1座桥梁")) {
                                secondBridgeIdx = k;
                                break;
                            }
                        }
                        if (secondBridgeIdx !== -1) {
                            tryStep(seat, pickBestBridgeMove(dBridge2, secondBridgeIdx + 1));
                            consumedLines.add(secondBridgeIdx);
                        } else {
                            tryStep(seat, { t: "decide", id: dBridge2.id, choice: { kind: "bridge", skip: true } });
                        }
                    }
                    flushQueued();
                    continue;
                }
            }
            continue;
        }

        flushLeeches();

        // 4. 轮抽阶段
        if (state.phase === "setup" && state.pending[0]?.kind === "draftPick") {
            const d = state.pending[0];
            if (rest.startsWith("选取地形")) {
                const terr = lookupTerrain(rest.slice("选取地形".length).replace(/。$/, ""));
                const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: { category: "planning", id: terr } } });
                if (err) return fail(`draftPick planning: ${err}`, ln);
                continue;
            }
            if (rest.startsWith("选取种族")) {
                const fac = lookupFaction(rest.slice("选取种族".length).replace(/。$/, ""));
                const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: { category: "faction", id: fac } } });
                if (err) return fail(`draftPick faction: ${err}`, ln);
                continue;
            }
            if (rest.startsWith("选取宫殿")) {
                const num = Number(/(\d+)/.exec(rest)?.[1]);
                const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: { category: "palaceTile", id: num } } });
                if (err) return fail(`draftPick palace: ${err}`, ln);
                continue;
            }
            if (rest.startsWith("选取轮次奖励板块")) {
                const cls = Number(/(\d+)/.exec(rest)?.[1]);
                const bonusMap = [
                    "", "riverWorkshop", "scholarSend", "guildBuild", "bigBuildingsPass",
                    "spadeAction", "bridgeAction", "levelAction", "schoolsPass", "power4coins2", "coins6",
                ] as const;
                const bid = bonusMap[cls];
                if (!bid) return fail(`unknown bonus class ${cls}`, ln);
                const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "draftPick", item: { category: "bonusTile", id: bid } } });
                if (err) return fail(`draftPick bonus: ${err}`, ln);
                continue;
            }
        }

        // 5. 初始建筑放置 / 中立建筑 / 任意家园放置
        if (
            !rest.includes("拒绝建造") && (
                rest.startsWith("放置1个工坊") || rest.startsWith("放置1个灯塔") || rest.startsWith("放置1个大学") ||
                rest.startsWith("放置1个公会") || rest.startsWith("放置1个学校") || rest.startsWith("放置1个宫殿") ||
                rest.startsWith("放置1个纪念碑") || rest.startsWith("放置1个中立") || rest.includes("建造1个中立建筑")
            )
        ) {
            let hm = /\[([A-I]\d+)\]/.exec(rest);
            if (!hm && lines[i + 1]?.text.includes(init.names[seat])) {
                hm = /\[([A-I]\d+)\]/.exec(lines[i + 1].text);
            }
            const d0 = state.pending[0];
            if (hm) {
                const hex = bgaHexToEngine(hm[1]);
                if (d0?.kind === "initialWorkshop") {
                    const isTower = rest.includes("灯塔");
                    const err = tryStep(seat, { t: "decide", id: d0.id, choice: isTower ? { kind: "initialWorkshop", hex, structure: "tower" } : { kind: "initialWorkshop", hex } });
                    if (err) return fail(`initialWorkshop: ${err}`, ln);
                    continue;
                }
                if (d0?.kind === "placeBuilding") {
                    const err = tryStep(seat, { t: "decide", id: d0.id, choice: { kind: "placeBuilding", hex } });
                    if (err) return fail(`placeBuilding: ${err}`, ln);
                    continue;
                }
                if (d0?.kind === "neutralBuilding") {
                    const err = tryStep(seat, { t: "decide", id: d0.id, choice: { kind: "neutralBuilding", hex } });
                    if (err) return fail(`neutralBuilding: ${err}`, ln);
                    continue;
                }
                const dSpadeFree =
                    decisionGroup(state).find(
                        (d): d is Extract<Decision, { kind: "spades" }> => d.seat === seat && d.kind === "spades" && d.freeWorkshop === true,
                    ) ?? decideOf(seat, "spades");
                if (rest.startsWith("放置1个工坊") && dSpadeFree) {
                    if (state.hexes[hex]?.structure?.owner === seat && state.hexes[hex]?.structure?.type === "workshop") {
                        lastMovedHexBySeat.set(seat, hex);
                        continue;
                    }
                    // 蜥蜴人建城奖励：BGA 允许先"放置1个工坊 [hex]"再用赠送的 1 把免费铲"花费[1铲]改造1个地形格 [hex2]"；
                    // 引擎在空家园格先 build:true 会作废剩余的 1 铲，因此在同回合内把紧随的 1 铲改造提前到放免费工坊之前执行（终态 100% 等价）
                    if (dSpadeFree.freeWorkshop === true && dSpadeFree.spades >= 1) {
                        const pName = init.names[seat];
                        let kSpade = -1;
                        let spadeHex: HexId | null = null;
                        let spadeIsHome = true;
                        let spadeFlight = false;
                        let spadeTunnel = false;
                        for (let k = i + 1; k < Math.min(lines.length, i + 16); k++) {
                            if (consumedLines.has(k)) continue;
                            const nt = lines[k].text;
                            if (nt.startsWith("~")) break;
                            const mmS = matchPlayer(nt, sortedNames, seatByName);
                            if (!mmS) continue;
                            if (mmS.seat !== seat) {
                                if (mmS.rest.includes("通过建筑获得") || mmS.rest.includes("拒绝通过建筑获得") || mmS.rest.includes("时间王牌")) continue;
                                break;
                            }
                            const nr = mmS.rest;
                            if (nr.startsWith("拒绝执行资源转换") || nr.startsWith("gains [")) continue;
                            if (nr.includes("改造1个地形格") && !nr.includes("工人]→")) {
                                const m2 = /\[([A-I]\d+)\]/.exec(nr);
                                const sp2 = Number(/\[(\d+)铲\]/.exec(nr)?.[1] ?? 1);
                                if (m2 && sp2 <= dSpadeFree.spades) {
                                    kSpade = k;
                                    spadeHex = bgaHexToEngine(m2[1]);
                                    const tm2 = /改造1个地形格\[[^\]]+\]→\[([^\]]+)\]/.exec(nr);
                                    spadeIsHome = tm2 ? lookupTerrain(tm2[1]) === state.players[seat]?.homeTerrain : true;
                                    spadeFlight = nr.includes("(Flight)") || (nr.includes("[1学者]") && nr.includes("改造1个地形格"));
                                    spadeTunnel = hasTunnelEcho(k, pName);
                                }
                                break;
                            }
                            break;
                        }
                        if (kSpade !== -1 && spadeHex !== null) {
                            const legalFirst = getLegalMoves(state, seat).filter(
                                (m): m is Extract<Move, { t: "decide" }> =>
                                    m.t === "decide" && m.id === dSpadeFree.id && m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.hex === spadeHex && m.choice.build === false,
                            );
                            const preferFirst =
                                legalFirst.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && Boolean(m.choice.flight) === spadeFlight && Boolean(m.choice.tunnel) === spadeTunnel && (spadeIsHome ? !("use" in m.choice && m.choice.use !== undefined) : ("use" in m.choice && m.choice.use === 1))) ??
                                legalFirst.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && Boolean(m.choice.flight) === spadeFlight && Boolean(m.choice.tunnel) === spadeTunnel) ??
                                legalFirst[0];
                            if (preferFirst && tryStep(seat, preferFirst) === null) {
                                consumedLines.add(kSpade);
                                const dRest =
                                    decisionGroup(state).find(
                                        (d): d is Extract<Decision, { kind: "spades" }> => d.seat === seat && d.kind === "spades" && d.freeWorkshop === true,
                                    ) ?? decideOf(seat, "spades");
                                if (dRest && tryStep(seat, { t: "decide", id: dRest.id, choice: { kind: "spades", hex, build: true } }) === null) {
                                    lastMovedHexBySeat.set(seat, hex);
                                    flushQueued();
                                    continue;
                                }
                            }
                        }
                    }
                    const err = tryStep(seat, { t: "decide", id: dSpadeFree.id, choice: { kind: "spades", hex, build: true } });
                    if (err === null) {
                        lastMovedHexBySeat.set(seat, hex);
                        flushQueued();
                        continue;
                    }
                }
            } else if (rest.includes("建造1个中立建筑") && d0?.kind === "neutralBuilding" && d0.seat === seat) {
                // BGA 的 "建造1个中立建筑" 不打印格号：优先命中紧随的城市成立，同时避开本局后续日志里明确会被使用的格号
                const chosen = pickBestNeutralBuildingMove(d0, i + 1);
                const err = tryStep(seat, chosen);
                if (err === null) {
                    flushQueued();
                    continue;
                }
            }
        }

        // 6. 爆能与资源转换
        if (rest.includes("已牺牲魔力盘II中的")) {
            if (state.turn?.mainActionDone && state.turn.seat !== seat) {
                ensureEndTurn(i, true);
            } else {
                resolvePendingLeechesAhead(i);
                resolvePendingCityAhead(i);
                resolvePendingCompetencyAhead(i);
                resolvePendingScienceAhead(i);
                resolvePendingBooksAhead(i);
            }
            const m = /\[(\d+)魔力\]/.exec(rest);
            if (!m) return fail("sacrificePower missing count", ln);
            const err = tryStep(seat, { t: "sacrificePower", times: Number(m[1]) });
            if (err) return fail(`sacrificePower(${m[1]}, bowls=${state.players[seat]?.power.join(",")}): ${err}`, ln);
            continue;
        }
        if (rest.startsWith("进行一些资源转换。花费：")) {
            if (state.turn?.mainActionDone && state.turn.seat !== seat) {
                ensureEndTurn(i, true);
            } else {
                resolvePendingLeechesAhead(i);
                resolvePendingCityAhead(i);
                resolvePendingCompetencyAhead(i);
                resolvePendingScienceAhead(i);
                resolvePendingBooksAhead(i);
            }
            const [costPart, gainPart] = rest.slice("进行一些资源转换。花费：".length).split("获得：");
            if (costPart && gainPart) {
                const convs = parseConversions(costPart, gainPart);
                for (const conv of convs) {
                    const err = tryStep(seat, { t: "convert", ...conv });
                    if (err) return fail(`convert ${conv.conversion}: ${err}`, ln);
                }
                if (convs.length > 0) continue;
            }
        }

        // 7. 获得书（决策 bookColor；支持单行多本书原子拆分）
        if (rest.startsWith("获得[") && /书\]/.test(rest)) {
            const books = parseBookPayment(rest);
            if (Object.keys(books).length > 0 && !rest.includes("（能力板块）")) {
                const d = decideOf(seat, "bookColor");
                const total = Object.values(books).reduce((a, b) => a + (b ?? 0), 0);
                if (d && total === d.count) {
                    const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "bookColor", books } });
                    if (err === null) {
                        flushQueued();
                        continue;
                    }
                }
                for (const [disc, cnt] of Object.entries(books)) {
                    for (let c = 0; c < (cnt ?? 0); c++) queuedBooks.push({ seat, color: disc as Discipline });
                }
                flushQueued();
                continue;
            }
        }

        // 8. 学科提升（决策 scienceLevels；必须先排除能力板块/宫殿板块/创新板块/奖励板块自动触发的学科提升回显行，防止误消费待选的 scienceLevels！）
        if (rest.startsWith("在") && rest.includes("学科提升")) {
            if (
                rest.includes("（能力板块）") ||
                rest.includes("（宫殿板块）") ||
                rest.includes("（创新板块）") ||
                rest.includes("（奖励板块）") ||
                rest.includes("（起始奖励）")
            ) {
                continue;
            }
            if (skipCityLevelsBySeat[seat] > 0 && /\[1[^\]]*\]级/.test(rest)) {
                skipCityLevelsBySeat[seat] -= 1;
                continue;
            }
            const dm = /在(Banking|Law|Engineering|Medicine)学科提升/.exec(rest);
            if (dm) {
                const disc = DISCIPLINE_BY_NAME[dm[1]];
                const lvM = /提升\[(\d+)[^\]]*\]级/.exec(rest);
                const loggedLv = lvM ? Number(lvM[1]) : 1;
                const d = decideOf(seat, "scienceLevels");
                if (d) {
                    const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "scienceLevels", discipline: disc } });
                    if (err === null) {
                        let rem = loggedLv - d.levels;
                        while (rem > 0) {
                            const dn = decideOf(seat, "scienceLevels");
                            if (!dn || dn.levels > rem) break;
                            if (tryStep(seat, { t: "decide", id: dn.id, choice: { kind: "scienceLevels", discipline: disc } }) !== null) break;
                            rem -= dn.levels;
                        }
                        flushQueued();
                        continue;
                    }
                } else if (state.phase === "income" || state.pending.some((p) => p.seat === seat && p.kind === "scienceLevels")) {
                    for (let c = 0; c < loggedLv; c++) queuedLevels.push({ seat, discipline: disc });
                    flushQueued();
                    continue;
                }
            }
            continue;
        }

        // 9. 选能力板块（前瞻消歧；跳过宫殿 5/10 触发提示行 "获得1个能力板块（宫殿板块）"，由紧随的实际挑选行处理）
        if (rest.includes("获得1个能力板块（宫殿板块）")) {
            continue;
        }
        if (rest.startsWith("获得1个能力板块")) {
            const playerName = init.names[seat];
            const d = decideOf(seat, "competency");
            if (d) {
                const tile = findCompFromLookahead(lines, i, state, playerName, d);
                if (!tile) return fail("无法消歧能力板块", ln);
                const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "competency", tile } });
                if (err) return fail(`competency: ${err}`, ln);
                flushQueued();
                continue;
            }
            if (state.phase === "income") {
                const fakeD = state.pending.find((p): p is Extract<Decision, { kind: "competency" }> => p.seat === seat && p.kind === "competency");
                if (fakeD) {
                    const tile = findCompFromLookahead(lines, i, state, playerName, fakeD);
                    if (tile) {
                        queuedComps.push({ seat, tile });
                        flushQueued();
                        continue;
                    }
                }
            }
        }

        // 10. 城市板块（含猫人等派系使用的"将1个城市板块置于一旁"、宫殿14"在1个河流格上建立1个城市（宫殿能力）"）
        if (rest.includes("建立1个城市") || rest.includes("将1个城市板块置于一旁")) {
            if (rest.includes("在1个河流格上建立1个城市") && !decideOf(seat, "cityTile")) {
                resolvePendingLeechesAhead(i);
                resolvePendingBooksAhead(i);
                const riverMoves = getLegalMoves(state, seat).filter(
                    (m): m is Extract<Move, { t: "riverCity" }> => m.t === "riverCity",
                );
                if (riverMoves.length > 0) {
                    const lastHx = lastMovedHexBySeat.get(seat);
                    const pickRiver = (lastHx ? riverMoves.find((rm) => neighbors(BASE_GEO, rm.river).includes(lastHx)) : undefined) ?? riverMoves[0];
                    tryStep(seat, pickRiver);
                }
            }
            const d = decideOf(seat, "cityTile");
            if (d) {
                const nextLine = lines[i + 1]?.text ?? "";
                const tile = findCityTileFromLine(nextLine, d.options);
                if (!tile) return fail(`无法消歧城市板块: ${nextLine}`, ln);
                const err = tryStep(seat, { t: "decide", id: d.id, choice: { kind: "cityTile", tile } });
                if (err) return fail(`cityTile: ${err}`, ln);
                if (tile === "levels") skipCityLevelsBySeat[seat] += 4;
                flushQueued();
                continue;
            }
        }

        // 11. 魔力行动（含魔术师占用魔力行动 "执行“...”魔力行动"）
        if (rest.includes("魔力行动") && rest.startsWith("花费[")) {
            ensureEndTurn(i, true);
            const id = parsePowerActionId(rest);
            if (!id) return fail("未知魔力行动", ln);
            const occupied = state.board.powerActionsUsed.includes(id);
            const paMove: Move = occupied ? { t: "powerAction", id, occupied: true } : { t: "powerAction", id };
            if (id === "spade1" || id === "spade2") preRunSpadeConversions(seat, i + 1, paMove);
            const err = tryStep(seat, paMove);
            if (err) return fail(`powerAction ${id}: ${err}`, ln);
            if (id === "bridge") {
                const dBridge = decideOf(seat, "bridge");
                if (dBridge) tryStep(seat, pickBestBridgeMove(dBridge, i + 1));
            }
            continue;
        }

        // 12. 书本行动（含无括号写法：以使用“每有1个公会就获得2分”书行动）
        if (rest.includes("书行动") && (rest.startsWith("花费[") || rest.startsWith("支付["))) {
            ensureEndTurn(i, true);
            const books = parseBookPayment(rest);
            const id = parseBookActionId(rest);
            if (!id) return fail("未知书本行动", ln);
            let hex: HexId | undefined;
            if (id === "freeGuild") {
                const nl = lines[i + 1]?.text ?? "";
                const hm = /\[([A-I]\d+)\]/.exec(nl);
                if (hm) hex = bgaHexToEngine(hm[1]);
            }
            const baMove: Move = { t: "bookAction", id, books, ...(hex ? { hex } : {}) };
            if (id === "spade3" || id === "freeGuild") preRunSpadeConversions(seat, i + 1, baMove);
            const err = tryStep(seat, baMove);
            if (err) return fail(`bookAction ${id}: ${err}`, ln);
            continue;
        }

        // 13. 研发创新板块
        if (rest.includes("购买1个创新板块")) {
            ensureEndTurn(i, true);
            const books = parseBookPayment(rest);
            const nl = lines[i + 1]?.text ?? "";
            const im = /获得创新板块:\s*(.+?)\s*\(/.exec(nl);
            if (!im) return fail(`创新板块行解析失败: ${nl}`, ln);
            const tile: InnovationId = lookupInnovation(im[1]);
            const devMove: Move = { t: "developInnovation", tile, books };
            if (tile === "workshop" || tile === "guild" || tile === "school" || tile === "palace" || tile === "university" || tile === "monument") {
                preRunSpadeConversions(seat, i + 1, devMove, false);
            }
            const err = tryStep(seat, devMove);
            if (err) {
                const p = state.players[seat];
                return fail(`developInnovation ${tile}(need=${JSON.stringify(books)}, have=${JSON.stringify(p?.books)}, c=${p?.coins}, pal=${p?.buildingsLeft.palace}): ${err}`, ln);
            }
            continue;
        }

        // 14. 派遣学者
        if (rest.startsWith("派遣1个学者到")) {
            ensureEndTurn(i, true);
            const dm = /派遣1个学者到(银行|法律|工程|医学)学科/.exec(rest);
            if (!dm) return fail("未知学者学科", ln);
            const discipline = DISCIPLINE_BY_NAME[dm[1]];
            if (rest.includes("返还到自己的供应区")) {
                const err = tryStep(seat, { t: "sendScholar", discipline, space: "return" });
                if (err) return fail(`sendScholar return: ${err}`, ln);
                continue;
            }
            const legal = getLegalMoves(state, seat).filter(
                (m): m is Extract<Move, { t: "sendScholar" }> => m.t === "sendScholar" && m.discipline === discipline && typeof m.space === "number",
            );
            // 从紧接着的提升行推断 3 / 2 级
            const nl = lines[i + 1]?.text ?? "";
            const lm = /提升\[(\d+)[^\]]+\]级/.exec(nl);
            const targetLv = lm ? Number(lm[1]) : 2;
            const pick = legal.find((m) => (m.space === 0 && targetLv === 3) || (m.space !== 0 && targetLv === 2)) ?? legal[0];
            if (!pick) return fail(`无合法 sendScholar ${discipline}`, ln);
            const err = tryStep(seat, pick);
            if (err) return fail(`sendScholar: ${err}`, ln);
            continue;
        }

        // 15. 推进航行 / 改造轨（跳过宫殿板块14、创新板块蒸汽动力自动赠送的轨道提升）
        if (rest.includes("提升航行科技轨道")) {
            if (rest.includes("（宫殿板块）") || rest.includes("（创新板块）")) continue;
            ensureEndTurn(i, true);
            const err = tryStep(seat, { t: "advanceTrack", track: "sailing" });
            if (err) return fail(`advanceTrack sailing: ${err}`, ln);
            continue;
        }
        if (rest.includes("提升铲子科技轨道")) {
            if (rest.includes("（宫殿板块）") || rest.includes("（创新板块）")) continue;
            ensureEndTurn(i, true);
            const err = tryStep(seat, { t: "advanceTrack", track: "terraforming" });
            if (err) return fail(`advanceTrack terraforming: ${err}`, ln);
            continue;
        }

        // 16. 改造地形 / 建造工坊
        if (rest.includes("改造1个地形格")) {
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            if (!hm) return fail("terraform missing hex", ln);
            const bgaHex = hm[1];
            const hex = bgaHexToEngine(bgaHex);
            resolvePendingLeechesAhead(i);
            resolvePendingBooksAhead(i);
            // 若当前有待选的 bridge（如宫殿15的2桥+2铲+2书），先放桥再找 spades
            while (state.pending.length > 0 && state.pending[0].kind === "bridge" && state.pending[0].seat === seat) {
                tryStep(seat, pickBestBridgeMove(state.pending[0], i));
            }
            const spadeGroup = decisionGroup(state).filter(
                (d): d is Extract<Decision, { kind: "spades" }> => d.seat === seat && d.kind === "spades",
            );
            const flight = rest.includes("(Flight)") || (rest.includes("[1学者]") && rest.includes("改造1个地形格"));
            const playerName = init.names[seat];
            const tunnel = hasTunnelEcho(i, playerName);
            // 若当前处于中立建筑触发的 neutralBuilding 待办决策，仅在本次确系付工人买铲（无免费 dSpade 可用）时才与"建造1个中立建筑"合并扣费放置
            if (state.pending[0]?.kind === "neutralBuilding" && state.pending[0].seat === seat && (spadeGroup.length === 0 || /工人\]→/.test(rest))) {
                let kNeutral = -1;
                for (let k = i + 1; k < Math.min(lines.length, i + 7); k++) {
                    if (consumedLines.has(k)) continue;
                    if (lines[k].text.startsWith(playerName) && lines[k].text.includes("建造1个中立建筑")) {
                        kNeutral = k;
                        break;
                    }
                }
                if (kNeutral !== -1) {
                    const nbErr = tryStep(seat, {
                        t: "decide",
                        id: state.pending[0].id,
                        choice: {
                            kind: "neutralBuilding",
                            hex,
                            ...(flight ? { flight: true } : {}),
                            ...(tunnel ? { tunnel: true } : {}),
                        },
                    });
                    if (nbErr === null) {
                        consumedLines.add(kNeutral);
                        lastMovedHexBySeat.set(seat, hex);
                        flushQueued();
                        continue;
                    }
                }
            }
            // 前瞻本回合内后续行（严禁越过其他玩家的非吸能行动跨到下一回合！），区分付费建工坊与蜥蜴人免费放工坊
            let paidBuildHere = false;
            let freeBuildHere = false;
            const preConvertLines: number[] = [];
            for (let k = i + 1; k < Math.min(lines.length, i + 16); k++) {
                if (consumedLines.has(k)) continue;
                const nt = lines[k].text;
                if (nt.startsWith("~")) break;
                const mm = matchPlayer(nt, sortedNames, seatByName);
                if (!mm) continue;
                if (mm.seat !== seat) {
                    if (mm.rest.includes("通过建筑获得") || mm.rest.includes("拒绝通过建筑获得") || mm.rest.includes("时间王牌")) continue;
                    break;
                }
                const nrest = mm.rest;
                if (nrest.includes("已牺牲魔力盘II中的") || nrest.startsWith("进行一些资源转换。花费：")) {
                    preConvertLines.push(k);
                    continue;
                }
                if (nrest.includes("建造1个工坊") && nrest.includes("以[")) {
                    if (nrest.includes(`[${bgaHex}]`)) paidBuildHere = true;
                    break;
                }
                if (nrest.startsWith("放置1个工坊")) {
                    if (nrest.includes(`[${bgaHex}]`)) freeBuildHere = true;
                    break;
                }
                if (
                    nrest.includes("拒绝执行资源转换") ||
                    nrest.includes("暂时拒绝建造") ||
                    nrest.startsWith("跳过") ||
                    nrest.includes("升级至1个") ||
                    nrest.includes("购买1个创新") ||
                    nrest.includes("派遣1个学者") ||
                    nrest.includes("魔力行动") ||
                    nrest.includes("书行动")
                ) {
                    break;
                }
            }
            const spmCurForPick = /\[(\d+)铲\]/.exec(rest);
            const spadesUsedForPick = spmCurForPick ? Number(spmCurForPick[1]) : 1;
            const dSpade =
                (spadeGroup.length > 1
                    ? (freeBuildHere
                        ? spadeGroup.find((d) => d.freeWorkshop === true && d.spades >= spadesUsedForPick)
                        : paidBuildHere
                            ? spadeGroup.find((d) => !d.freeWorkshop)
                            : spadeGroup.find((d) => d.spades === spadesUsedForPick))
                    : undefined) ??
                spadeGroup[0] ??
                null;
            const builtHere = dSpade ? (dSpade.freeWorkshop ? freeBuildHere : paidBuildHere) : (paidBuildHere || freeBuildHere);
            if (builtHere && preConvertLines.length > 0) {
                for (const pk of preConvertLines) {
                    const pnrest = lines[pk].text.slice(playerName.length).trimStart();
                    if (pnrest.includes("已牺牲魔力盘II中的")) {
                        const pm = /\[(\d+)魔力\]/.exec(pnrest);
                        if (pm && tryStep(seat, { t: "sacrificePower", times: Number(pm[1]) }) === null) {
                            consumedLines.add(pk);
                        }
                    } else if (pnrest.startsWith("进行一些资源转换。花费：")) {
                        const [cp, gp] = pnrest.slice("进行一些资源转换。花费：".length).split("获得：");
                        if (cp && gp) {
                            const cvs = parseConversions(cp, gp);
                            let allOk = cvs.length > 0;
                            for (const c of cvs) {
                                if (tryStep(seat, { t: "convert", ...c }) !== null) allOk = false;
                            }
                            if (allOk) consumedLines.add(pk);
                        }
                    }
                }
            }
            if (dSpade) {
                const spmCur = /\[(\d+)铲\]/.exec(rest);
                const spadesUsed = spmCur ? Number(spmCur[1]) : 1;
                const toTerrM = /改造1个地形格\[[^\]]+\]→\[([^\]]+)\]/.exec(rest);
                const isHomeTarget = toTerrM ? lookupTerrain(toTerrM[1]) === state.players[seat]?.homeTerrain : true;
                // 若玩家这次是第 1 格改造、且后面有多余铲子并选择在"第 2/3 格"建工坊，提前把目标格挪到第一位执行（终态完全一致）
                if (dSpade.firstHex === undefined && dSpade.spades > 1 && dSpade.canBuild && isHomeTarget && !builtHere) {
                    const batch: Array<{ lineIdx: number; bgaHex: string; hex: HexId; flight: boolean; tunnel: boolean; isHome: boolean; spadesUsed: number }> = [
                        { lineIdx: i, bgaHex, hex, flight, tunnel, isHome: isHomeTarget, spadesUsed },
                    ];
                    let targetIdx = -1;
                    let buildLineIdx = -1;
                    for (let k = i + 1; k < Math.min(lines.length, i + 18); k++) {
                        const nt = lines[k].text;
                        if (nt.startsWith("~")) break;
                        const mmB = matchPlayer(nt, sortedNames, seatByName);
                        if (!mmB) continue;
                        if (mmB.seat !== seat) {
                            if (mmB.rest.includes("通过建筑获得") || mmB.rest.includes("拒绝通过建筑获得") || mmB.rest.includes("时间王牌")) continue;
                            break;
                        }
                        const nrest = mmB.rest;
                        if (nrest.includes("拒绝执行资源转换") || nrest.includes("暂时拒绝建造")) break;
                        if (nrest.includes("改造1个地形格")) {
                            const m2 = /\[([A-I]\d+)\]/.exec(nrest);
                            if (m2) {
                                const tm2 = /改造1个地形格\[[^\]]+\]→\[([^\]]+)\]/.exec(nrest);
                                const sp2 = /\[(\d+)铲\]/.exec(nrest);
                                batch.push({
                                    lineIdx: k,
                                    bgaHex: m2[1],
                                    hex: bgaHexToEngine(m2[1]),
                                    flight: nrest.includes("(Flight)") || (nrest.includes("[1学者]") && nrest.includes("改造1个地形格")),
                                    tunnel: hasTunnelEcho(k, playerName),
                                    isHome: tm2 ? lookupTerrain(tm2[1]) === state.players[seat]?.homeTerrain : true,
                                    spadesUsed: sp2 ? Number(sp2[1]) : 1,
                                });
                            }
                        } else if (
                            dSpade.freeWorkshop
                                ? nrest.startsWith("放置1个工坊")
                                : (nrest.includes("建造1个工坊") && nrest.includes("以["))
                        ) {
                            const m2 = /\[([A-I]\d+)\]/.exec(nrest);
                            if (m2) {
                                targetIdx = batch.findIndex((b) => b.bgaHex === m2[1]);
                                buildLineIdx = k;
                            }
                            break;
                        }
                    }
                    if (targetIdx > 0 && batch[targetIdx].isHome) {
                        const ordered = [batch[targetIdx], ...batch.filter((_, idx) => idx !== targetIdx)];
                        // 先在副本状态上预演整组重排，只有全部合法时才真正落子并标记 consumedLines，防止目标格不可达时误吞行号
                        let simState = state;
                        const plannedMoves: Move[] = [];
                        let simOk = true;
                        for (const item of ordered) {
                            const ds = decisionGroup(simState).find(
                                (d): d is Extract<Decision, { kind: "spades" }> => d.seat === seat && d.kind === "spades",
                            );
                            if (!ds) { simOk = false; break; }
                            const legalSpades = getLegalMoves(simState, seat).filter(
                                (m): m is Extract<Move, { t: "decide" }> =>
                                    m.t === "decide" && m.id === ds.id && m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.hex === item.hex,
                            );
                            const matchUse = (m: Extract<Move, { t: "decide" }>) => {
                                if (m.choice.kind !== "spades" || "skip" in m.choice) return false;
                                const u = "use" in m.choice ? m.choice.use : undefined;
                                return item.isHome ? u === undefined : u === item.spadesUsed;
                            };
                            const prefer =
                                legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === false && Boolean(m.choice.flight) === item.flight && Boolean(m.choice.tunnel) === item.tunnel && matchUse(m)) ??
                                legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === false && Boolean(m.choice.flight) === item.flight && Boolean(m.choice.tunnel) === item.tunnel) ??
                                legalSpades[0];
                            if (!prefer || validateMove(simState, seat, prefer) !== null) { simOk = false; break; }
                            simState = applyMove(simState, seat, prefer).state;
                            plannedMoves.push(prefer);
                        }
                        if (simOk) {
                            for (let bi = 1; bi < batch.length; bi++) consumedLines.add(batch[bi].lineIdx);
                            for (let mi = 0; mi < plannedMoves.length; mi++) {
                                tryStep(seat, plannedMoves[mi]);
                                lastMovedHexBySeat.set(seat, ordered[mi].hex);
                            }
                            const dsAfter = decideOf(seat, "spades");
                            if (dsAfter && dsAfter.spades === 0 && dsAfter.firstHex === ordered[0].hex && dsAfter.canBuild) {
                                if (tryStep(seat, { t: "decide", id: dsAfter.id, choice: { kind: "spades", hex: ordered[0].hex, build: true } }) === null) {
                                    if (buildLineIdx !== -1) consumedLines.add(buildLineIdx);
                                    lastMovedHexBySeat.set(seat, ordered[0].hex);
                                }
                            }
                            flushQueued();
                            continue;
                        }
                    }
                }
                const legalSpades = getLegalMoves(state, seat).filter(
                    (m): m is Extract<Move, { t: "decide" }> =>
                        m.t === "decide" && m.id === dSpade.id && m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.hex === hex,
                );
                const paidExtraToolsForHome = isHomeTarget && !(dSpade.canBuild && builtHere) && (spadesUsed > dSpade.spades || /工人\]→\[\d+铲\]/.test(rest) || (!tunnel && /铲\]\s*\+\s*\[\d+工人\]/.test(rest)));
                const matchUse = (m: Extract<Move, { t: "decide" }>) => {
                    if (m.choice.kind !== "spades" || "skip" in m.choice) return false;
                    const u = "use" in m.choice ? m.choice.use : undefined;
                    const th = Boolean("toHome" in m.choice && m.choice.toHome);
                    if (!isHomeTarget) return u === spadesUsed && !th;
                    if (paidExtraToolsForHome) return th;
                    return u === undefined && !th;
                };
                // 若有多个合法项（例如先改再决定建不建、或部分铲 use:N），优先精确匹配 builtHere 与 use:N
                const prefer =
                    legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === (dSpade.canBuild && builtHere) && Boolean(m.choice.flight) === flight && Boolean(m.choice.tunnel) === tunnel && matchUse(m)) ??
                    legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === false && Boolean(m.choice.flight) === flight && Boolean(m.choice.tunnel) === tunnel && matchUse(m)) ??
                    legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === (dSpade.canBuild && builtHere) && Boolean(m.choice.flight) === flight && Boolean(m.choice.tunnel) === tunnel) ??
                    legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === false && Boolean(m.choice.flight) === flight && Boolean(m.choice.tunnel) === tunnel) ??
                    legalSpades[0];
                if (!prefer) {
                    return fail(`decide spades: invalid-choice (no legal move for ${hex})`, ln);
                }
                const err = tryStep(seat, prefer);
                if (err) return fail(`decide spades: ${err}`, ln);
                lastMovedHexBySeat.set(seat, hex);
                flushQueued();
                continue;
            }
            if (state.phase === "income") {
                queuedSpades.push({ seat, hex, build: false, ...(flight ? { flight: true } : {}), ...(tunnel ? { tunnel: true } : {}) });
                flushQueued();
                continue;
            }
            // 若日志标注（奖励板块）但未先触发 bonus:spadeAction，则先自动补发
            if (rest.includes("（奖励板块）") && state.phase === "actions" && state.players[seat]?.bonusTile === "spadeAction") {
                ensureEndTurn(i, true);
                const se = tryStep(seat, { t: "specialAction", source: "bonus:spadeAction" });
                if (se === null) {
                    const ds = decideOf(seat, "spades");
                    if (ds) {
                        const legalSpades = getLegalMoves(state, seat).filter(
                            (m): m is Extract<Move, { t: "decide" }> =>
                                m.t === "decide" && m.id === ds.id && m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.hex === hex,
                        );
                        const prefer =
                            legalSpades.find((m) => m.choice.kind === "spades" && !("skip" in m.choice) && m.choice.build === (ds.canBuild && builtHere)) ??
                            legalSpades[0];
                        if (prefer && tryStep(seat, prefer) === null) {
                            flushQueued();
                            continue;
                        }
                    }
                }
            }
            ensureEndTurn(i, true);
            const spm = /\[(\d+)铲\]/.exec(rest);
            const spades = spm ? Number(spm[1]) : 1;
            const tbMove: Move = {
                t: "terraformAndBuild", hex, spades, build: builtHere,
                ...(flight ? { flight: true } : {}), ...(tunnel ? { tunnel: true } : {}),
            };
            preRunSpadeConversions(seat, i + 1, tbMove, true);
            const err = tryStep(seat, tbMove);
            if (err) return fail(`terraformAndBuild: ${err}`, ln);
            lastMovedHexBySeat.set(seat, hex);
            continue;
        }

        // 16b. 建造工坊：若先前的改造已用掉并包含 build:true，则忽略重复的建造行
        if (rest.includes("建造1个工坊") && rest.includes("以[")) {
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            if (!hm) return fail("build workshop missing hex", ln);
            const hex = bgaHexToEngine(hm[1]);
            // 如果这一格已经是自己的工坊（刚才改造时已合并建造），直接跳过重复日志
            if (state.hexes[hex]?.structure?.owner === seat && state.hexes[hex]?.structure?.type === "workshop") {
                lastMovedHexBySeat.set(seat, hex);
                continue;
            }
            const dSpade = decideOf(seat, "spades");
            if (dSpade) {
                const err = tryStep(seat, { t: "decide", id: dSpade.id, choice: { kind: "spades", hex, build: true } });
                if (err === null) {
                    lastMovedHexBySeat.set(seat, hex);
                    continue;
                }
            }
            ensureEndTurn(i, true);
            const flight = rest.includes("(Flight)") || (rest.includes("[1学者]") && rest.includes("建造1个工坊"));
            const tunnel = hasTunnelEcho(i, init.names[seat]);
            const bwMove: Move = {
                t: "terraformAndBuild", hex, spades: 0, build: true,
                ...(flight ? { flight: true } : {}),
                ...(tunnel ? { tunnel: true } : {}),
            };
            preRunSpadeConversions(seat, i + 1, bwMove, true);
            const err = tryStep(seat, bwMove);
            if (err === null) {
                lastMovedHexBySeat.set(seat, hex);
                continue;
            }
            return fail(`build workshop ${hex}(t=${state.players[seat]?.tools}, c=${state.players[seat]?.coins}, turn=${state.turn?.seat}): ${err}`, ln);
        }

        if (rest.startsWith("暂时拒绝建造1个工坊")) {
            const dSpade = decideOf(seat, "spades");
            if (dSpade) {
                tryStep(seat, { t: "decide", id: dSpade.id, choice: { kind: "spades", skip: true } });
            }
            continue;
        }

        // 17. 升级建筑（区分宫殿4号免费升公会特殊行动）
        if (rest.includes("免费升级至1个公会（宫殿能力）")) {
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            if (hm) {
                ensureEndTurn(i, true);
                const hex = bgaHexToEngine(hm[1]);
                const p4Move: Move = { t: "specialAction", source: "palace:4", hex };
                preRunSpadeConversions(seat, i + 1, p4Move);
                const err = tryStep(seat, p4Move);
                if (err === null) continue;
            }
        }
        if (rest.includes("升级至1个") && !rest.includes("（书行动）") && !rest.includes("（宫殿能力）")) {
            const hm = /\[([A-I]\d+)\]/.exec(rest);
            const bm = /升级至1个(公会|行会|学校|宫殿|大学)/.exec(rest);
            if (hm && bm) {
                ensureEndTurn(i, true);
                const hex = bgaHexToEngine(hm[1]);
                const to = BUILDING_BY_NAME[bm[1]] as "guild" | "school" | "palace" | "university";
                const upMove: Move = { t: "upgrade", hex, to };
                preRunSpadeConversions(seat, i + 1, upMove, to !== "palace" || state.players[seat]?.palaceTile !== 15);
                const err = tryStep(seat, upMove);
                if (err) {
                    const p = state.players[seat];
                    return fail(`upgrade ${to}(${hex}, c=${p?.coins}, t=${p?.tools}, s=${p?.scholars}, bonus=${p?.bonusTile}, sci=${JSON.stringify(p?.science)}): ${err}`, ln);
                }
                continue;
            }
        }

        // 18. 跳过（pass）与选新奖励板（BGA 允许跳过选奖励板后继续做转换，引擎要求转换在 pass 前做）
        if (rest.startsWith("跳过")) {
            ensureEndTurn(i, true);
            const playerName = init.names[seat];
            for (let k = i + 1; k < Math.min(lines.length, i + 10); k++) {
                if (consumedLines.has(k)) continue;
                const nt = lines[k].text;
                if (!nt.startsWith(playerName)) continue;
                const nrest = nt.slice(playerName.length).trimStart();
                if (nrest.includes("拒绝执行资源转换")) break;
                if (nrest.includes("选择1个奖励板") || nrest.includes("(Bonus Card)") || nrest.includes("(Competency Tile)") || nrest.includes("(Palace Tile)")) continue;
                if (nrest.includes("已牺牲魔力盘II中的")) {
                    const pm = /\[(\d+)魔力\]/.exec(nrest);
                    if (pm && tryStep(seat, { t: "sacrificePower", times: Number(pm[1]) }) === null) consumedLines.add(k);
                } else if (nrest.startsWith("进行一些资源转换。花费：")) {
                    const [cp, gp] = nrest.slice("进行一些资源转换。花费：".length).split("获得：");
                    if (cp && gp) {
                        const cvs = parseConversions(cp, gp);
                        let allOk = cvs.length > 0;
                        for (const c of cvs) {
                            if (tryStep(seat, { t: "convert", ...c }) !== null) allOk = false;
                        }
                        if (allOk) consumedLines.add(k);
                    }
                } else {
                    break;
                }
            }
            if (state.round === 6) {
                const sac = Math.min(endgameSacrificeBySeat[seat], Math.floor((state.players[seat]?.power[1] ?? 0) / 2));
                if (sac > 0 && tryStep(seat, { t: "sacrificePower", times: sac }) === null) {
                    endgameSacrificeBySeat[seat] -= sac;
                }
                const err = tryStep(seat, { t: "pass", bonusTile: null });
                if (err) return fail(`pass r6: ${err}`, ln);
            } else {
                const legal = getLegalMoves(state, seat).filter((m): m is Extract<Move, { t: "pass" }> => m.t === "pass");
                if (legal.length === 0) {
                    return fail("pass: not-your-turn", ln);
                } else if (legal.length === 1) {
                    const err = tryStep(seat, legal[0]);
                    if (err) return fail(`pass: ${err}`, ln);
                } else {
                    const chosen = inferPassBonusTile(seat, i + 1, legal);
                    const err = tryStep(seat, chosen);
                    if (err) return fail(`pass: ${err}`, ln);
                }
            }
            flushQueued();
            if (state.phase === "actions" && state.pending.length === 0 && state.turn?.seat === seat && state.turn.mainActionDone) {
                tryStep(seat, { t: "endTurn" });
                flushQueued();
            }
            continue;
        }
    }

    flushLeeches();
    ensureEndTurn(lines.length, true);

    if (state.phase !== "ended") {
        return fail(`未到达终局（当前第 ${state.round} 轮，phase=${state.phase}，pending=${state.pending[0]?.kind ?? "none"}，passed=${state.players.filter((p) => p.passed).length}/4，turn=${state.turn?.seat ?? "none"}:${state.turn?.mainActionDone ?? false}）`);
    }

    // 引擎在进入 ended 阶段时已把终局计分（区域+学科+资源）累加进 p.vp，不可重复调用 finalScores(state)
    const actualScores = state.players.map((p) => p.vp);
    const mismatch = expectedScores.some((exp, s) => exp !== actualScores[s]);
    if (mismatch) {
        return {
            ok: false,
            tableId: header.tableId,
            reason: `终局分不一致: expected=[${expectedScores.join(",")}] actual=[${actualScores.join(",")}]`,
            expectedScores,
            actualScores,
            stepsCount: steps.length,
            cancelsHandled,
            ...(record ? { steps, finalState: state, header } : {}),
        };
    }

    return {
        ok: true,
        tableId: header.tableId,
        expectedScores,
        actualScores,
        stepsCount: steps.length,
        cancelsHandled,
        ...(record ? { steps, finalState: state, header } : {}),
    };
}
