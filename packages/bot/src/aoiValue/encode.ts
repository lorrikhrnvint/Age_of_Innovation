// AoI Value 392 维特征编码器（纯 TS 移植版，与 AoI-Value encode.mjs 严格数值对齐，并对扩展/DIY 越界做安全防护）
// Adapted from AoI Value by @一千 (Kry4ta1)
// Required Notice: Copyright (c) 2026 Kry4ta1 (https://github.com/Kry4ta1/AoI-Value)
// Code License: PolyForm Noncommercial License 1.0.0
import { MAPS } from "@aoi/engine/aoi";
import type { AoiValueInput } from "./predict.js";

export type AoiTerrainChar = "D" | "P" | "S" | "L" | "F" | "M" | "W";
export type AoiBuildingChar = "w" | "g" | "s" | "p" | "u" | "t" | "m";
export type AoiEventKey = "w" | "g" | "s" | "big" | "dig" | "sci" | "city" | "tech" | "inno" | "edge";

export interface AoiValuePlayer {
    i: number;
    f: number;
    vp: number;
    tools: number;
    coins: number;
    sch: number;
    magic: [number, number, number];
    science: [number, number, number, number];
    books: [number, number, number, number];
    sail: number;
    terraform: number;
    used: string[];
    keys: number;
    cities: number[];
    inv: number[];
    skills: number[];
    palace: number;
    /** 扩展宫殿板（18~20）建出时 palace 置 0 防编号越界，palaceBuilt 仍保留已建宫殿标记 */
    palaceBuilt?: boolean;
    annex: number;
    plan?: number;
    home: AoiTerrainChar;
    bonus: number;
}

export interface AoiValueBuilding {
    i: number;
    t: AoiBuildingChar;
    neutral: boolean;
    annex: boolean;
    city: boolean;
}

export interface AoiValueBridge {
    a: string;
    b: string;
    i: number;
}

export type AoiValueMapId = "aoi-base" | "aoi-small";

export interface AoiValueBoard {
    mapId?: AoiValueMapId;
    round: number;
    phase: "action";
    ps: AoiValuePlayer[];
    order: number[];
    passed: number[];
    rounds: number[];
    extra: [AoiEventKey, number];
    bridges: AoiValueBridge[];
    used: string[];
    b: Record<string, AoiValueBuilding>;
    terrain: Record<string, AoiTerrainChar>;
    pool: { id: number; coins: number }[];
    shelf: { id: number; disc: number[]; row?: number }[];
    bookActions: number[];
    deployed: number[];
}

const ROWS = [
    "#.#####.####.",
    "#..####.###.#",
    "###.###..#..#",
    "###.##.#..###",
    "####...######",
    "#...##.##.###",
    "#.##.##......",
    "..##.########.",
    "###.#########",
] as const;

const WHEEL = "DPSLFMW";
const FORCE: Record<AoiBuildingChar, number> = { w: 1, g: 2, s: 2, p: 3, u: 3, t: 2, m: 4 };
const EVENTS: readonly AoiEventKey[] = ["w", "g", "s", "big", "dig", "sci", "city", "tech", "inno", "edge"];

// [event, points, discipline, round-end reward threshold]
const TILES: readonly [AoiEventKey, number, number, number][] = [
    ["w", 2, 1, 3],
    ["w", 2, 0, 3],
    ["g", 3, 1, 3],
    ["g", 3, 3, 4],
    ["s", 4, 0, 1],
    ["big", 5, 3, 2],
    ["big", 5, 0, 2],
    ["dig", 2, 2, 1],
    ["sci", 1, 3, 3],
    ["city", 5, 2, 4],
    ["tech", 3, 2, 3],
    ["inno", 5, 1, 2],
];

const SEQUENCE = [1, 2, 3, 4, 5, 6] as const;
const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);

interface CellGeo {
    id: string;
    r: number;
    x: number;
    near: string[];
    coast: boolean;
    border: boolean;
}

interface MapTopo {
    cells: Record<string, CellGeo>;
    land: readonly string[];
    sails: Record<string, Record<string, number>>;
}

function cellDistance(cells: Record<string, CellGeo>, a: string, b: string): number {
    const A = cells[a];
    const B = cells[b];
    const dy = Math.abs(A.r - B.r);
    return Math.max(dy, Math.abs(A.x - B.x) + dy / 2);
}

function finalizeTopo(cells: Record<string, CellGeo>, land: string[]): MapTopo {
    for (const cell of Object.values(cells)) {
        const { id } = cell;
        cell.near = Object.keys(cells).filter((k) => cellDistance(cells, id, k) === 1);
        cell.coast = cell.near.some((k) => k[0] === "~");
        cell.border = cell.near.length < 6;
    }
    const sails: Record<string, Record<string, number>> = {};
    for (const a of land) {
        const depths: Record<string, number> = {};
        sails[a] = depths;
        let frontier = [a];
        const seen = new Set<string>();
        for (let n = 0; n <= 4; n++) {
            const next: string[] = [];
            for (const f of frontier) {
                for (const k of cells[f].near) {
                    if (k[0] !== "~") {
                        if (k !== a && depths[k] === undefined) depths[k] = n;
                    } else if (!seen.has(k)) {
                        seen.add(k);
                        next.push(k);
                    }
                }
            }
            frontier = next;
        }
    }
    return { cells, land, sails };
}

function buildBaseTopo(): MapTopo {
    const cells: Record<string, CellGeo> = {};
    const land: string[] = [];
    for (const [r, row] of ROWS.entries()) {
        let n = 0;
        for (const [index, t] of [...row].entries()) {
            const c = index - Number(r === 7);
            const id = t === "." ? `~${r}-${c}` : `${"ABCDEFGHI"[r]}${++n}`;
            cells[id] = { id, r, x: c + (r % 2) * 0.5, near: [], coast: false, border: false };
            if (t !== ".") land.push(id);
        }
    }
    return finalizeTopo(cells, land);
}

function buildSmallTopo(): MapTopo {
    const cells: Record<string, CellGeo> = {};
    const land: string[] = [];
    const rows = MAPS["aoi-small"].rows;
    for (const [r, row] of rows.entries()) {
        let n = 0;
        for (const [c, ch] of [...row].entries()) {
            if (ch === ".") continue; // 版图外：不是格子
            const isRiver = ch === "~";
            const id = isRiver ? `~${r}-${c}` : `${"ABCDEFGHI"[r]}${++n}`;
            cells[id] = { id, r, x: c + (r % 2) * 0.5, near: [], coast: false, border: false };
            if (!isRiver) land.push(id);
        }
    }
    return finalizeTopo(cells, land);
}

const BASE_TOPO = buildBaseTopo();
const SMALL_TOPO = buildSmallTopo();
const TOPO_BY_MAP: Record<AoiValueMapId, MapTopo> = {
    "aoi-base": BASE_TOPO,
    "aoi-small": SMALL_TOPO,
};

function topoOf(s: AoiValueBoard): MapTopo {
    return TOPO_BY_MAP[s.mapId ?? "aoi-base"] ?? BASE_TOPO;
}

export const AOI_VALUE_LAND: readonly string[] = BASE_TOPO.land;

function terrainDistance(t: string, home: string): number {
    const d = Math.abs(WHEEL.indexOf(t) - WHEEL.indexOf(home));
    return Math.min(d, 7 - d);
}

const COSTS: Record<AoiTerrainChar, Record<AoiTerrainChar, number>> = Object.fromEntries(
    [...WHEEL].map((t) => [t, Object.fromEntries([...WHEEL].map((h) => [h, terrainDistance(t, h)]))]),
) as Record<AoiTerrainChar, Record<AoiTerrainChar, number>>;

const has = (p: AoiValuePlayer, k: number): number => Number(p.skills.includes(k));
const owns = (p: AoiValuePlayer, k: number): number => Number(p.inv.includes(k));
const available = (s: AoiValueBoard, p: AoiValuePlayer): number => Math.max(0, 7 - s.deployed[p.i] - p.sch);
const adjacent = (s: AoiValueBoard, topo: MapTopo, a: string, b: string): boolean =>
    topo.cells[a].near.includes(b) || s.bridges.some((r) => (r.a === a && r.b === b) || (r.b === a && r.a === b));
const buildingsOf = (s: AoiValueBoard, p: AoiValuePlayer): string[] =>
    Object.keys(s.b).filter((k) => s.b[k].i === p.i);
const countBuildings = (s: AoiValueBoard, p: AoiValuePlayer, t: AoiBuildingChar, supply = false): number =>
    buildingsOf(s, p).filter((k) => s.b[k].t === t && (!supply || !s.b[k].neutral)).length;
const strength = (b: AoiValueBuilding): number => FORCE[b.t] + (b.annex ? 1 : 0);

function reach(s: AoiValueBoard, topo: MapTopo, p: AoiValuePlayer, a: string, b: string): boolean {
    return adjacent(s, topo, a, b) || (topo.sails[a][b] ?? 99) <= p.sail;
}

function groups(s: AoiValueBoard, topo: MapTopo, p: AoiValuePlayer, isFinal = false): string[][] {
    const left = new Set(buildingsOf(s, p));
    const out: string[][] = [];
    while (left.size > 0) {
        const first = left.values().next().value as string;
        const group = [first];
        left.delete(first);
        for (const a of group) {
            for (const b of [...left]) {
                const linked = isFinal
                    ? reach(s, topo, p, a, b) ||
                      (p.f === 7 && cellDistance(topo.cells, a, b) === 2) ||
                      (p.palace === 9 && cellDistance(topo.cells, a, b) <= 3)
                    : adjacent(s, topo, a, b);
                if (linked) {
                    group.push(b);
                    left.delete(b);
                }
            }
        }
        out.push(group);
    }
    return out;
}

function ranked(list: readonly number[], prizes: readonly number[]): number[] {
    return list.map((x) => {
        if (!x) return 0;
        const first = list.filter((v) => v > x).length;
        const n = list.filter((v) => v === x).length;
        return Math.floor(sum(prizes.slice(first, first + n)) / n);
    });
}

function standingAll(s: AoiValueBoard, topo: MapTopo): { area: number; size: number; science: number }[] {
    const sizes = s.ps.map((p) => Math.max(0, ...groups(s, topo, p, true).map((g) => g.length)));
    const areas = ranked(sizes, [18, 12, 6]);
    const sciByDisc = [0, 1, 2, 3].map((d) => ranked(s.ps.map((p) => p.science[d]), [8, 4, 2]));
    return s.ps.map((_, i) => ({
        area: areas[i],
        size: sizes[i],
        science: sciByDisc[0][i] + sciByDisc[1][i] + sciByDisc[2][i] + sciByDisc[3][i],
    }));
}

function standing(s: AoiValueBoard, topo: MapTopo, i: number): { area: number; size: number; science: number } {
    return standingAll(s, topo)[i];
}

const GUILD_MAGIC_TABLE = [0, 1, 2, 4, 6] as const;
const BONUS_COIN_TABLE = [0, 0, 0, 0, 0, 0, 0, 4, 2, 6] as const;
const PALACE_MAGIC_TABLE = [0, 5, 0, 2, 2, 4, 2, 4, 2, 0, 0, 0, 8, 0, 6, 6, 2, 2] as const;

function income(s: AoiValueBoard, p: AoiValuePlayer) {
    const w = countBuildings(s, p, "w", true);
    const g = countBuildings(s, p, "g", true);
    const b = p.bonus;
    const h = p.palace;
    const tools =
        1 +
        w -
        (w >= 5 ? 1 : 0) +
        Number(b === 3 || b === 6) * (b === 6 ? 2 : 1) +
        Number(h === 8 || h === 11) +
        has(p, 0) +
        3 * owns(p, 12);
    const coins =
        2 * g +
        (p.home === "M" ? 2 + Number(g > 0) : 0) +
        (p.f === 9 ? 2 : 0) +
        (BONUS_COIN_TABLE[b] ?? 0) +
        (h === 8 ? 2 : h === 10 ? 6 : 0) +
        2 * has(p, 1) +
        2 * has(p, 10) +
        5 * owns(p, 13);
    const magic =
        (GUILD_MAGIC_TABLE[Math.min(4, Math.max(0, g))] ?? 0) +
        (p.f === 9 ? 2 : 0) +
        (b === 2 ? 3 : b === 8 ? 4 : 0) +
        (PALACE_MAGIC_TABLE[h] ?? 0) +
        has(p, 2) +
        2 * has(p, 10) +
        4 * owns(p, 16);
    const sch = countBuildings(s, p, "s", true) + countBuildings(s, p, "u", true) + Number(b === 1) + Number(h === 9);
    const book = Number(b === 4 || b === 5) + Number(h === 6 || h === 16) + has(p, 2);
    return { tools, coins, magic, sch, book, points: 3 * has(p, 1) + 2 * owns(p, 15) };
}

function scienceIncome(p: AoiValuePlayer) {
    const [bank, law, engineering, medicine] = p.science;
    return {
        coins: bank >= 9 ? 3 : 0,
        magic: law >= 9 ? 6 : 0,
        tools: engineering >= 9 ? 1 : 0,
        points: medicine >= 9 ? 3 : 0,
    };
}

function position(
    s: AoiValueBoard,
    topo: MapTopo,
    i: number,
    preStanding?: { area: number; size: number; science: number },
): number[] {
    const { cells, sails } = topo;
    const p = s.ps[i];
    const r = s.round;
    const own = buildingsOf(s, p);
    const blocs = groups(s, topo, p);
    const base = income(s, p);
    const extra = scienceIncome(p);
    const levels = p.science;
    const me = preStanding ?? standing(s, topo, i);
    const w = Number(p.skills.includes(7));
    const future = 6 - r;
    const hasPalace = p.palaceBuilt ?? Boolean(p.palace);
    const turnOrderIdx = s.order.indexOf(i);

    const x: number[] = [
        r / 6,
        p.tools / 6,
        p.coins / 12,
        p.sch / 3,
        ...p.magic.map((z) => z / 6),
        sum(p.magic) / 8,
        ...p.books.map((z) => z / 3),
        sum(p.books) / 5,
        p.keys / 3,
        p.sail / 3,
        p.terraform / 2,
        p.annex / 2,
        s.deployed[i] / 5,
        p.cities.length / 3,
        p.skills.length / 5,
        p.inv.length / 3,
        Number(hasPalace),
        ...levels.map((z) => z / 10),
        Math.min(...levels) / 7,
        Math.max(...levels) / 10,
        sum(levels) / 32,
        levels.filter((z) => z >= 9).length / 3,
        me.area / 18,
        me.size / 12,
        me.science / 20,
        own.length / 12,
        blocs.length / 5,
        (turnOrderIdx >= 0 ? turnOrderIdx : i) / Math.max(1, s.ps.length - 1),
        s.bridges.filter((b) => b.i === i).length / 3,
    ];

    for (const k of ["w", "g", "s", "p", "u", "m", "t"] as const) {
        x.push(own.filter((z) => s.b[z].t === k).length / (k === "w" ? 5 : k === "s" || k === "g" ? 3 : 1));
    }
    for (const k of ["tools", "coins", "sch", "magic", "book", "points"] as const) {
        const bVal = base[k] || 0;
        const eVal = k in extra ? (extra[k as keyof typeof extra] || 0) : 0;
        x.push(((bVal + eVal) * future) / 20);
    }
    const sk8 = Number(p.skills.includes(8));
    const sk11 = Number(p.skills.includes(11));
    x.push(
        ((base.sch * w + p.cities.length * sk8) * future) / 10,
        (Math.min(...levels) * sk11 * future) / 20,
        sk8 * p.cities.length * 0.4,
        (Math.min(...levels) * sk11) / 6,
        (p.sch * w) / 3,
        p.bonus === 1 ? p.sch / 2 : 0,
    );

    // 56..66: progress toward towns and reachable terrain.
    const progress: number[] = [];
    for (const g of blocs) {
        if (g.some((z) => s.b[z].city)) continue;
        const power = sum(g.map((z) => strength(s.b[z])));
        const size = g.length + g.filter((z) => s.b[z].annex).length;
        const need = g.some((z) => s.b[z].t === "m") ? 2 : g.some((z) => s.b[z].t === "u") ? 3 : 4;
        const gap = Math.max(0, need - size) + Math.max(0, (p.palace === 8 ? 6 : 7) - power);
        const room = new Set(
            g.flatMap((z) =>
                cells[z].near.filter(
                    (j) => s.terrain[j] && !s.b[j] && !cells[j].near.some((b) => s.b[b]?.i === i && s.b[b].city),
                ),
            ),
        );
        progress.push((11 - gap + Math.min(room.size, 3)) / 12);
    }
    x.push(...progress.sort((a, b) => b - a).concat([0, 0, 0]).slice(0, 3));

    const near = [0, 0, 0, 0];
    const ways = [0, 0, 0, 0];
    for (const z in s.terrain) {
        if (!s.b[z]) {
            const d = COSTS[s.terrain[z]][p.home];
            if (own.some((j) => adjacent(s, topo, j, z))) near[d]++;
            if (
                own.some(
                    (j) =>
                        (sails[j][z] ?? 99) <= p.sail + Number(p.bonus === 0) ||
                        (p.f === 7 && cellDistance(cells, j, z) === 2) ||
                        (p.palace === 9 && cellDistance(cells, j, z) <= 3),
                )
            ) {
                ways[d]++;
            }
        }
    }
    for (const v of [...near, ...ways]) x.push(Math.min(v, 12) / 8);

    // 67..190: categorical indicators and available inventions.
    for (const [n, id] of [
        [6, r - 1],
        [12, p.f],
        [7, WHEEL.indexOf(p.home)],
        [17, p.palace || p.plan || -1],
        [10, p.bonus],
        [12, s.rounds[r - 1] ?? -1],
        [12, s.rounds[r] ?? -1],
    ] as const) {
        for (let j = 0; j < n; j++) x.push(Number(j === id));
    }
    for (let id = 0; id < 12; id++) x.push(Number(p.skills.includes(id)));
    for (let id = 0; id < 18; id++) x.push(Number(p.inv.includes(id)));
    for (let id = 0; id < 18; id++) x.push(Number(s.shelf.some((o) => o.id === id)));
    return x;
}

function opportunities(
    s: AoiValueBoard,
    topo: MapTopo,
    i: number,
    preStanding?: { area: number; size: number; science: number },
): number[] {
    const { cells, sails, land } = topo;
    const p = s.ps[i];
    const r = s.round;
    const left = 6 - r;
    const x = position(s, topo, i, preStanding);
    const own = buildingsOf(s, p);
    const w = own.filter((z) => s.b[z].t === "w" && !s.b[z].neutral);
    const cnt = (t: AoiBuildingChar) => own.filter((z) => s.b[z].t === t).length;
    const sk = (id: number) => Number(p.skills.includes(id));
    const hasInv = (id: number) => Number(p.inv.includes(id));
    const bonus = p.bonus;
    const h = p.palace;
    const hasPalace = p.palaceBuilt ?? Boolean(h);
    const books = sum(p.books);
    const [a, b, c] = p.magic;
    const coins = c + Math.floor(b / 2);
    const pass =
        (bonus === 3 ? 4 * (cnt("p") + cnt("u")) : 0) +
        (h === 7 ? 3 * cnt("s") : 0) +
        (hasInv(1) ? 2 * cnt("g") : 0) +
        2 * p.cities.length * sk(8) +
        (sk(11) ? Math.min(...p.science) : 0);

    x.push(
        pass / 12,
        (pass * left) / 70,
        Number(!hasPalace),
        (Number(hasPalace) * left) / 5,
        (Number(hasPalace) * (6 - r) * Number([1, 2, 4, 9, 13].includes(h))) / 5,
        p.keys > 0 ? 1 : 0,
        available(s, p) / 6,
        coins / 6,
        ((a + b + c) * left) / 48,
        Math.min(p.tools, (p.coins + coins) / 2) / 5,
        Math.min(books, 5) / 5,
        Number(books >= 5 + p.inv.length),
        s.shelf.filter((o) => o.disc.every((d) => p.books[d] >= 2)).length / 4,
        (p.sch * (2 * sk(7) + 2 * Number(bonus === 1))) / 8,
        (p.terraform * left) / 8,
        Number(!p.sail),
        (Number(p.sail > 0) * left) / 5,
        (left * Math.min(4, w.length)) / 20,
        (p.cities.length * left) / 8,
        (sk(9) * left) / 5,
        h === 7 ? (cnt("s") * left) / 12 : 0,
        s.passed.length / Math.max(1, s.ps.length - 1),
        s.used.length / 8,
        s.pool.reduce((q, y) => Math.max(q, y.coins), 0) / 4,
    );
    for (const key of ["p", "b", "k", "f", "i0", "i2"]) x.push(Number(p.used.includes(key)));
    const curRoundTile = TILES[s.rounds[r - 1]] ?? ["w", 0, 0, 1];
    for (const k of EVENTS) {
        const [type, v] = curRoundTile;
        x.push(((type === k ? v : 0) + (r === 6 && s.extra[0] === k ? s.extra[1] : 0)) / 5);
    }
    // 231..270: science competition and forthcoming rewards.
    for (const d of [0, 1, 2, 3]) {
        const level = p.science[d];
        x.push(
            level >= 9 ? 1 : 0,
            Number(level === 7 && !p.keys),
            Number(level === 12),
            (Number(level >= 9) * left) / 5,
            p.books[d] / 3,
            Number(p.books[d] >= 2),
            Number(level > 0 && level === Math.max(...s.ps.map((t) => t.science[d]))),
        );
    }
    for (let q = 0; q < 12; q++) {
        const [, , d, threshold] = TILES[q];
        const z = s.rounds.indexOf(q);
        x.push(
            z >= r - 1 && z < 5
                ? Math.floor((p.science[d] + 3 * Number(p.f === 2)) / threshold) / (z === r - 1 ? 4 : 8)
                : 0,
        );
    }
    // 271..287: expansion, town deficits and workshop adjacency.
    const open = [0, 0, 0, 0];
    const edges = [0, 0, 0, 0];
    let blocked = 0;
    const flexible = own.filter((z) => !s.b[z].city);
    for (const z of land) {
        if (s.b[z]) continue;
        const far = own.some(
            (k) =>
                (sails[k][z] ?? 99) <= p.sail + Number(bonus === 0) ||
                (p.f === 7 && cellDistance(cells, k, z) === 2) ||
                (h === 9 && cellDistance(cells, k, z) <= 3),
        );
        if (!far) continue;
        const c = COSTS[s.terrain[z]][p.home];
        const near = cells[z].near;
        if (cells[z].border) edges[c]++;
        if (near.some((k) => s.b[k]?.i === i && s.b[k].city)) blocked += Number(c <= 1);
        else if (near.some((k) => s.b[k]?.i === i)) open[c]++;
    }
    const deficits = [0, 0, 0, 0];
    for (const g of groups(s, topo, p)) {
        if (s.b[g[0]].city) continue;
        const need = g.some((z) => s.b[z].t === "m") ? 2 : g.some((z) => s.b[z].t === "u") ? 3 : 4;
        const gap =
            Math.max(0, need - g.length - g.filter((k) => s.b[k].annex).length) +
            Math.max(0, (h === 8 ? 6 : 7) - sum(g.map((z) => strength(s.b[z]))));
        deficits[Math.min(3, Math.max(0, gap - 1))]++;
    }
    const cheap = w.filter((z) => cells[z].near.some((k) => s.b[k] && s.b[k].i !== i));
    x.push(
        ...open.map((n) => Math.min(n, 8) / 4),
        ...edges.map((n) => Math.min(n, 8) / 4),
        ...deficits,
        blocked / 6,
        cheap.length / 4,
        flexible.length / 6,
        cheap.filter((k) => !s.b[k].city).length / 3,
        (sk(9) * (edges[0] + edges[1])) / 5,
    );
    return x;
}

function vector(
    s: AoiValueBoard,
    topo: MapTopo,
    i: number,
    preStanding?: { area: number; size: number; science: number },
    prePrize?: readonly (readonly number[])[],
): number[] {
    const { cells, sails, land } = topo;
    const p = s.ps[i];
    const x = opportunities(s, topo, i, preStanding);
    const own = buildingsOf(s, p);
    const r = s.round;
    const left = 6 - r;
    const b = p.bonus;
    const h = p.palace;
    const hasPalace = p.palaceBuilt ?? Boolean(h);
    const f = p.f;
    const sk = (k: number) => Number(p.skills.includes(k));
    const inv = (k: number) => Number(p.inv.includes(k));
    const c = (k: AoiBuildingChar) => own.filter((z) => s.b[z].t === k && !s.b[z].neutral).length;
    const w = c("w");
    const g = c("g");
    const sc = c("s");
    const u = c("u");
    const books = sum(p.books);
    const cities = p.cities.length;
    const future = income(s, p);
    const sci = scienceIncome(p);
    const [low, mid, power] = p.magic;
    const liquid = power + Math.floor(mid / 2);
    const coins = p.coins + 0.65 * liquid;
    const tools = p.tools + p.sch * 0.6;
    const spare = (k: string) => Number(!p.used.includes(k));
    const free = [
        Number(b === 4) * spare("b"),
        Number(b === 6) * spare("b"),
        Number(f === 10 || f === 11) * spare("f"),
        sk(6) * spare("k"),
        inv(0) * spare("i0"),
        inv(2) * spare("i2"),
    ];
    const usable = spare("p");
    const pal = [1, 2, 3, 4, 6, 13].map((n) => Number(h === n) * usable);
    const sch = p.sch * (2 * sk(7) + 2 * Number(b === 1));
    const mobile = h === 9 || f === 7;
    const need = p.inv.length >= 3 ? 0 : 5 + (p.home === "W" && p.inv.length === 1 ? 0 : p.inv.length);
    const affordable = s.shelf.filter((a) => a.disc.every((d) => p.books[d] >= 2));
    const canBuy = Number(Boolean(need) && books >= need && affordable.length > 0);
    const extraCash = hasPalace || own.some((z) => s.b[z].t === "p") ? 0 : 5;
    const nextScience = p.science.map((z) => Math.min(1, Math.max(0, z - 5) / 4));

    x.push(
        ...free,
        ...pal,
        sch / 12,
        Number(liquid >= 4),
        Number(liquid >= 6),
        Number(low + mid === 0),
        coins / 12,
        tools / 6,
        canBuy,
        canBuy * Number(coins >= extraCash),
        Math.max(0, need - books) / 6,
        Math.min(1, books / Math.max(1, need)),
        p.annex / 2,
        Math.min(...p.science) / 8,
        (future.tools + sci.tools) / 8,
        (future.coins + sci.coins) / 12,
        (future.magic + sci.magic) / 10,
        ...nextScience,
    );

    // 319..337: effective reach and estimated cost of completing towns.
    const range = p.sail + Number(b === 0);
    const rate = Math.max(1, 3 - p.terraform);
    let usableLand = 0;
    let coast = 0;
    let border = 0;
    let alone = 0;
    let hop = 0;
    let sites = 0;
    let near = 0;
    const costMap: Record<string, number> = {};
    for (const z of land) {
        if (s.b[z]) continue;
        const route =
            mobile && own.some((k) => (f === 7 && cellDistance(cells, k, z) === 2) || (h === 9 && cellDistance(cells, k, z) <= 3));
        if (!route && !own.some((k) => (sails[k][z] ?? 99) <= range || cells[k].near.includes(z))) continue;
        const d = COSTS[s.terrain[z]][p.home];
        costMap[z] = d * rate + 1;
        const factor = 1 / costMap[z];
        usableLand += factor;
        if (cells[z].coast) coast += factor;
        if (cells[z].border) border += factor;
        const a = cells[z].near.filter((q) => s.b[q]?.i === i);
        if (!a.length) {
            alone += factor;
            if (route) hop += factor;
        } else if (a.every((q) => !s.b[q].city)) {
            sites += factor;
        }
        if (cells[z].near.some((q) => s.b[q] && s.b[q].i !== i)) near += factor;
    }
    const towns: number[] = [];
    for (const group of groups(s, topo, p)) {
        if (group.some((z) => s.b[z].city)) continue;
        const want = group.some((z) => s.b[z].t === "m") ? 2 : group.some((z) => s.b[z].t === "u") ? 3 : 4;
        const size = group.length + group.filter((z) => s.b[z].annex).length;
        const adj = [
            ...new Set(
                group.flatMap((z) =>
                    cells[z].near.filter((q) => costMap[q] && !cells[q].near.some((a) => s.b[a]?.i === i && s.b[a].city)),
                ),
            ),
        ];
        const avail = adj.map((q) => costMap[q]).sort((a, b2) => a - b2);
        const places = Math.max(0, want - size - p.annex);
        const pwr = Math.max(0, (h === 8 ? 6 : 7) - sum(group.map((z) => strength(s.b[z]))) - places - p.annex);
        const required = sum(avail.slice(0, places)) + 2 * pwr + Math.max(0, places - avail.length) * 5;
        towns.push(1 / (1 + required / 4));
    }
    towns.sort((a, b2) => b2 - a);
    const live = Math.max(0, Math.min(usableLand, Math.max(0, 9 - w), tools, coins / 2));
    const borderBonus = sk(9) ? Math.min(border, live) : 0;
    const jumps = mobile ? Math.min(hop, tools + (h === 9 ? p.sch : 0)) : 0;
    const closeness = towns.slice(0, 3).reduce((a, v) => a + v * v, 0);

    x.push(
        ...[...towns, 0, 0, 0].slice(0, 3),
        closeness,
        ...[usableLand, coast, border, alone, hop, sites, near, live, borderBonus, jumps].map(
            (z) => Math.min(10, z) / 5,
        ),
        (Math.min(coast, live) * (Number(b === 0) + Number(f === 8))) / 5,
        (Math.min(sc, 3) * Number(h === 7)) / 3,
        (Math.min(4, w) * Number(b === 2 || h === 13)) / 4,
        ((left + 1) * (sk(7) * future.sch + sk(8) * cities)) / 10,
        (p.terraform * (left + 1)) / 8,
    );

    // 338..391: scoring horizons, science gaps and shared actions.
    const prize = prePrize ?? EVENTS.map((k) =>
        SEQUENCE.map((n) => {
            const [ev, v] = TILES[s.rounds[n - 1]] ?? ["w", 0, 0, 1];
            return (ev === k ? v : 0) + (n === 6 && s.extra[0] === k ? s.extra[1] : 0);
        }),
    );
    const chances = [
        live,
        Math.min(w, tools / 2, coins / 3),
        Math.min(g + w * 0.5, tools / 3, coins / 5),
        Number((g > 0 && !hasPalace) || (sc > 0 && !u)),
        tools / rate,
        p.sch + 1,
        closeness,
        Math.min(p.sch, Math.max(0, 5 - p.terraform - p.sail)),
        canBuy,
        Math.min(live, border),
    ];
    for (let j = 0; j < EVENTS.length; j++) {
        const seq = prize[j];
        x.push((seq[r - 1] * chances[j]) / 10, (seq[r] || 0) / 5, sum(seq.slice(r)) / 8);
    }
    for (let d = 0; d < 4; d++) {
        const level = p.science[d];
        const best = Math.max(...s.ps.filter((q) => q.i !== i).map((q) => q.science[d]));
        x.push((level - best) / 10, Number(level >= 7 && !p.keys && level < 8), (Number(level >= 9) * left) / 5);
    }
    const on = (key: string) => Number(!s.used.includes(key));
    for (let n = 0; n < 6; n++) {
        x.push(on("p" + n), on("b" + n) * Number(s.bookActions.includes(n)));
    }
    return x;
}

/** 将 AoI-Value 局面结构编码为单座位的 392 维特征输入（支持 2~4 人局，大/小地图） */
export function encodeAoiValue(state: AoiValueBoard, seat = 0): AoiValueInput {
    const n = state?.ps?.length ?? 0;
    if (
        n < 2 ||
        n > 4 ||
        state.ps.some((p, i) => p.i !== i) ||
        state.phase !== "action" ||
        !Number.isInteger(state.round) ||
        state.round < 1 ||
        state.round > 6
    ) {
        throw new Error("Expected a 2-to-4-seat action-phase snapshot, rounds 1 through 6");
    }
    if (!Number.isInteger(seat) || seat < 0 || seat >= n) {
        throw new RangeError(`Seat must be between 0 and ${n - 1}`);
    }
    const topo = topoOf(state);
    if (!state.terrain || topo.land.some((k) => !Object.hasOwn(COSTS, state.terrain[k]))) {
        throw new Error(`Expected the complete ${topo.land.length}-land terrain map`);
    }
    const vp = state.ps[seat].vp;
    const features = vector(state, topo, seat);
    if (features.length !== 392 || !Number.isFinite(vp) || !features.every(Number.isFinite)) {
        throw new Error("Incomplete state or invalid feature vector");
    }
    return { round: state.round, vp, features };
}

/** 一次共享棋盘级排名与轮次奖励表，批量编码全部座位（2~4 人，大/小地图，与单座 encodeAoiValue 输出逐位完全一致） */
export function encodeAoiValueAllSeats(state: AoiValueBoard): AoiValueInput[] {
    const n = state?.ps?.length ?? 0;
    if (
        n < 2 ||
        n > 4 ||
        state.ps.some((p, i) => p.i !== i) ||
        state.phase !== "action" ||
        !Number.isInteger(state.round) ||
        state.round < 1 ||
        state.round > 6
    ) {
        throw new Error("Expected a 2-to-4-seat action-phase snapshot, rounds 1 through 6");
    }
    const topo = topoOf(state);
    if (!state.terrain || topo.land.some((k) => !Object.hasOwn(COSTS, state.terrain[k]))) {
        throw new Error(`Expected the complete ${topo.land.length}-land terrain map`);
    }
    const standings = standingAll(state, topo);
    const prize = EVENTS.map((k) =>
        SEQUENCE.map((n) => {
            const [ev, v] = TILES[state.rounds[n - 1]] ?? ["w", 0, 0, 1];
            return (ev === k ? v : 0) + (n === 6 && state.extra[0] === k ? state.extra[1] : 0);
        }),
    );
    return state.ps.map((_, seat): AoiValueInput => {
        const vp = state.ps[seat].vp;
        const features = vector(state, topo, seat, standings[seat], prize);
        if (features.length !== 392 || !Number.isFinite(vp) || !features.every(Number.isFinite)) {
            throw new Error("Incomplete state or invalid feature vector");
        }
        return { round: state.round, vp, features };
    });
}
