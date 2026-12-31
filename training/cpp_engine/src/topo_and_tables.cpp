#include "../include/aoi_engine.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <mutex>
#include <string>
#include <vector>

namespace aoi {

TopoTables G_TOPO;

namespace {

constexpr const char* AOI_BASE_ROWS[9] = {
    "F~LSPWM~LSPD~",
    "M~~FLFD~FML~S",
    "WLS~MPS~~W~~W",
    "DMW~DW~S~~PMF",
    "PFPD~~~FMLWDP",
    "S~~~LM~DP~SLW",
    "L~PS~FP~~~~~~",
    "~DL~WSDWSLFS~",
    "FMW~DMPLFMWDP",
};

// encode.ts 使用的陆地掩码行（用于严格复刻 BGA / AoI-Value 内部坐标距离）
constexpr const char* AOI_VALUE_ROWS[9] = {
    "#.#####.####.",
    "#..####.###.#",
    "###.###..#..#",
    "###.##.#..###",
    "####...######",
    "#...##.##.###",
    "#.##.##......",
    "..##.########.",
    "###.#########",
};

constexpr const char* FACTION_NAMES[NUM_FACTIONS] = {
    "blessed", "felines", "goblins", "illusionists", "inventors", "lizards",
    "moles", "monks", "navigators", "omar", "philosophers", "psychics",
    "aristocrats", "mechas", "urbaneers", "riverguards", "libellas", "futurists",
};

constexpr const char* TERRAIN_NAMES[NUM_TERRAINS] = {
    "desert", "plains", "swamp", "lake", "forest", "mountain", "wasteland",
};

constexpr const char* BONUS_NAMES[NUM_BONUSES] = {
    "riverWorkshop", "scholarSend", "guildBuild", "bigBuildingsPass", "spadeAction",
    "bridgeAction", "levelAction", "schoolsPass", "power4coins2", "coins6",
    "timeTravelAction", "bridgePass", "workshopPass",
};

constexpr const char* COMP_NAMES[NUM_COMPETENCIES] = {
    "incomeBookPower", "bonusToolVpCoins", "passLowestScience", "incomeToolLevel",
    "bonusSpades", "tower", "incomeVpCoins", "passCityVp",
    "borderWorkshopVp", "actionPower4", "scholarVp", "annexes",
    "bookUnlock", "timeTravelPowerTool", "cityVpBook", "sailingTool", "actionGuildVpCoins",
};

constexpr const char* INNOV_NAMES[NUM_INNOVATIONS] = {
    "palace", "colleges", "workshop", "libraries", "steel", "school",
    "university", "monument", "guild", "deusExMachina", "tradingRoutes", "professors",
    "communications", "architecture", "steamPower", "leagueOfCities", "sewerage", "census",
    "ponteVecchio", "metropolis", "constitution",
};

constexpr const char* BOOK_ACT_NAMES[NUM_BOOK_ACTIONS] = {
    "power5", "levels2", "coins6", "freeGuild", "guildVp", "spade3",
    "scholar1", "workshopVp", "freeWorkshop",
};

constexpr const char* POWER_ACT_NAMES[NUM_POWER_ACTIONS] = {
    "bridge", "scholar", "tools2", "coins7", "spade1", "spade2",
};

constexpr const char* CITY_TILE_NAMES[NUM_CITY_TILES] = {
    "tools", "spades", "books", "coins", "levels", "power", "scholar", "unlock",
};

uint8_t char_to_terrain(char ch) {
    switch (ch) {
        case 'D': return TERR_DESERT;
        case 'P': return TERR_PLAINS;
        case 'S': return TERR_SWAMP;
        case 'L': return TERR_LAKE;
        case 'F': return TERR_FOREST;
        case 'M': return TERR_MOUNTAIN;
        case 'W': return TERR_WASTELAND;
        default: return 0;
    }
}

struct CellCoord {
    int row;
    int col;
    bool river;
    int land_idx;  // -1 if river
    int river_idx; // -1 if land
};

std::vector<std::pair<int, int>> around_rc(int r, int c) {
    static const int EVEN_DIRS[6][2] = {{0, -1}, {0, 1}, {-1, -1}, {-1, 0}, {1, -1}, {1, 0}};
    static const int ODD_DIRS[6][2]  = {{0, -1}, {0, 1}, {-1, 0}, {-1, 1}, {1, 0}, {1, 1}};
    const auto& dirs = (r % 2 == 0) ? EVEN_DIRS : ODD_DIRS;
    std::vector<std::pair<int, int>> res;
    res.reserve(6);
    for (int i = 0; i < 6; ++i) res.emplace_back(r + dirs[i][0], c + dirs[i][1]);
    return res;
}

std::once_flag g_init_once;

} // namespace

void init_tables() {
    std::call_once(g_init_once, []() {
        std::memset(&G_TOPO, 0, sizeof(TopoTables));

        // 1. 解析 9x13 全图格子（81 陆地 + 36 河流 = 117 格）
        CellCoord grid[9][13]{};
        std::vector<CellCoord> all_cells;
        int land_cnt = 0;
        int river_cnt = 0;

        for (int r = 0; r < 9; ++r) {
            int row_land_num = 0;
            for (int c = 0; c < 13; ++c) {
                char ch = AOI_BASE_ROWS[r][c];
                std::string eid;
                eid.push_back(static_cast<char>('A' + r));
                eid += std::to_string(c + 1);

                if (ch == '~') {
                    grid[r][c] = {r, c, true, -1, river_cnt};
                    std::strncpy(G_TOPO.river_eng_id[river_cnt], eid.c_str(), 4);
                    all_cells.push_back(grid[r][c]);
                    river_cnt++;
                } else {
                    row_land_num++;
                    std::string bid;
                    bid.push_back(static_cast<char>('A' + r));
                    bid += std::to_string(row_land_num);

                    grid[r][c] = {r, c, false, land_cnt, -1};
                    std::strncpy(G_TOPO.eng_id[land_cnt], eid.c_str(), 4);
                    std::strncpy(G_TOPO.bga_id[land_cnt], bid.c_str(), 4);
                    G_TOPO.init_terrain[land_cnt] = char_to_terrain(ch);
                    all_cells.push_back(grid[r][c]);
                    land_cnt++;
                }
            }
        }

        // 按 eng_id 的 ASCII 字典序排好 lex_order（对齐 JS Object.keys(hexes).sort()）
        for (int i = 0; i < NUM_LAND; ++i) G_TOPO.lex_order[i] = static_cast<uint8_t>(i);
        std::sort(G_TOPO.lex_order, G_TOPO.lex_order + NUM_LAND, [](uint8_t a, uint8_t b) {
            return std::strcmp(G_TOPO.eng_id[a], G_TOPO.eng_id[b]) < 0;
        });

        auto in_bounds = [](int r, int c) { return r >= 0 && r < 9 && c >= 0 && c < 13; };

        // 2. 邻接关系、临河、边缘格与河流邻接陆地掩码
        std::pair<int, int> land_rc[NUM_LAND];
        for (const auto& cell : all_cells) {
            if (!cell.river) land_rc[cell.land_idx] = {cell.row, cell.col};
        }

        for (int i = 0; i < NUM_LAND; ++i) {
            auto [r, c] = land_rc[i];
            int total_nb = 0;
            int riv_nb = 0;
            int lnd_nb = 0;
            bool has_riv = false;
            for (auto [nr, nc] : around_rc(r, c)) {
                if (!in_bounds(nr, nc)) continue;
                total_nb++;
                const auto& nb = grid[nr][nc];
                if (nb.river) {
                    has_riv = true;
                    riv_nb++;
                    G_TOPO.river_adj_land[nb.river_idx].set(i);
                } else {
                    lnd_nb++;
                    G_TOPO.adj_land[i].set(nb.land_idx);
                }
            }
            G_TOPO.river_nb_cnt[i] = static_cast<uint8_t>(riv_nb);
            G_TOPO.land_nb_cnt[i] = static_cast<uint8_t>(lnd_nb);
            if (has_riv) G_TOPO.riverside_mask.set(i);
            if (total_nb < 6) G_TOPO.border_mask.set(i);
        }

        // 2b. 全图 (陆地+河流) 最短步数（上限 8，对齐 placeFeatures.ts BFS）
        for (int from = 0; from < NUM_LAND; ++from) {
            int dist_grid[9][13];
            for (int r = 0; r < 9; ++r) for (int c = 0; c < 13; ++c) dist_grid[r][c] = 99;
            auto [fr, fc] = land_rc[from];
            dist_grid[fr][fc] = 0;
            std::vector<std::pair<int, int>> q = {{fr, fc}};
            for (size_t qi = 0; qi < q.size(); ++qi) {
                auto [cr, cc] = q[qi];
                int nd = dist_grid[cr][cc] + 1;
                for (auto [nr, nc] : around_rc(cr, cc)) {
                    if (!in_bounds(nr, nc) || dist_grid[nr][nc] <= nd) continue;
                    dist_grid[nr][nc] = nd;
                    q.emplace_back(nr, nc);
                }
            }
            for (int to = 0; to < NUM_LAND; ++to) {
                auto [tr, tc] = land_rc[to];
                G_TOPO.full_graph_dist[from][to] = static_cast<uint8_t>(std::min(8, dist_grid[tr][tc]));
            }
        }

        // 3. 航行 0..4 级跨河可达掩码（严格对应 map.ts reachFrom）
        for (int s = 0; s <= 4; ++s) {
            for (int from = 0; from < NUM_LAND; ++from) {
                bool seen_river[9][13]{};
                std::vector<std::pair<int, int>> frontier = {land_rc[from]};
                Bit81 found{};
                for (int depth = 0; depth <= s && !frontier.empty(); ++depth) {
                    std::vector<std::pair<int, int>> next_f;
                    for (auto [cr, cc] : frontier) {
                        for (auto [nr, nc] : around_rc(cr, cc)) {
                            if (!in_bounds(nr, nc)) continue;
                            const auto& nb = grid[nr][nc];
                            if (nb.river) {
                                if (!seen_river[nr][nc]) {
                                    seen_river[nr][nc] = true;
                                    next_f.emplace_back(nr, nc);
                                }
                            } else if (nb.land_idx != from) {
                                found.set(nb.land_idx);
                            }
                        }
                    }
                    frontier = std::move(next_f);
                }
                G_TOPO.sail_reach[s][from] = found;
            }
        }

        // 4. 飞行 (1..3 步陆地格) 与 隧道 (恰好 2 步且非 1 步陆地格)
        for (int from = 0; from < NUM_LAND; ++from) {
            // Flight: 3-step BFS on full map
            bool seen[9][13]{};
            auto [fr, fc] = land_rc[from];
            seen[fr][fc] = true;
            std::vector<std::pair<int, int>> frontier = {{fr, fc}};
            for (int step = 0; step < 3; ++step) {
                std::vector<std::pair<int, int>> next_f;
                for (auto [cr, cc] : frontier) {
                    for (auto [nr, nc] : around_rc(cr, cc)) {
                        if (!in_bounds(nr, nc) || seen[nr][nc]) continue;
                        seen[nr][nc] = true;
                        next_f.emplace_back(nr, nc);
                        if (!grid[nr][nc].river) G_TOPO.flight_mask[from].set(grid[nr][nc].land_idx);
                    }
                }
                frontier = std::move(next_f);
            }

            // Tunnel: neighbors of neighbors excluding direct neighbors & self
            std::vector<std::pair<int, int>> near1;
            for (auto [nr, nc] : around_rc(fr, fc)) {
                if (in_bounds(nr, nc)) near1.emplace_back(nr, nc);
            }
            for (auto [mr, mc] : near1) {
                for (auto [nr, nc] : around_rc(mr, mc)) {
                    if (!in_bounds(nr, nc)) continue;
                    if (nr == fr && nc == fc) continue;
                    bool in_near1 = false;
                    for (auto [ar, ac] : near1) {
                        if (ar == nr && ac == nc) { in_near1 = true; break; }
                    }
                    if (!in_near1 && !grid[nr][nc].river) {
                        G_TOPO.tunnel_mask[from].set(grid[nr][nc].land_idx);
                    }
                }
            }
        }

        // 5. 建桥位置（严格对应 map.ts computeBridgeSpots）
        for (int from = 0; from < NUM_LAND; ++from) {
            auto mine = around_rc(land_rc[from].first, land_rc[from].second);
            for (int to = 0; to < NUM_LAND; ++to) {
                if (to == from) continue;
                auto [tr, tc] = land_rc[to];
                bool is_adj = false;
                for (auto [mr, mc] : mine) {
                    if (mr == tr && mc == tc) { is_adj = true; break; }
                }
                if (is_adj) continue;
                auto theirs = around_rc(tr, tc);
                std::vector<std::pair<int, int>> common;
                for (auto p : theirs) {
                    for (auto m : mine) {
                        if (p == m) { common.push_back(p); break; }
                    }
                }
                if (common.size() != 2) continue;
                int on_map = 0;
                int river_on_map = 0;
                for (auto [cr, cc] : common) {
                    if (in_bounds(cr, cc)) {
                        on_map++;
                        if (grid[cr][cc].river) river_on_map++;
                    }
                }
                bool ok_river = (on_map == 2 && river_on_map == 2) || (on_map == 1 && river_on_map == 1);
                bool ok_overland = (on_map == 2) || (on_map == 1 && river_on_map == 1);
                if (ok_river) G_TOPO.bridge_river_adj[from].set(to);
                if (ok_overland) G_TOPO.bridge_overland_adj[from].set(to);
            }
        }

        // 6. AoI-Value BGA 几何距离表（与 encode.ts buildBaseTopo 100% 一致）
        struct BgaCell {
            int r;
            double x;
            bool river;
            int land_idx;
            std::vector<int> near;
        };
        std::vector<BgaCell> bcells;
        int b_land = 0;
        for (int r = 0; r < 9; ++r) {
            const char* row_str = AOI_VALUE_ROWS[r];
            int len = static_cast<int>(std::strlen(row_str));
            for (int idx = 0; idx < len; ++idx) {
                int c = idx - (r == 7 ? 1 : 0);
                bool is_riv = (row_str[idx] == '.');
                int li = is_riv ? -1 : b_land++;
                bcells.push_back({r, c + (r % 2) * 0.5, is_riv, li, {}});
            }
        }
        auto bga_dist = [&](int i, int j) -> double {
            double dy = std::abs(bcells[i].r - bcells[j].r);
            return std::max(dy, std::abs(bcells[i].x - bcells[j].x) + dy / 2.0);
        };
        int nbcells = static_cast<int>(bcells.size());
        std::vector<int> land_to_bcell(NUM_LAND, 0);
        for (int i = 0; i < nbcells; ++i) {
            if (!bcells[i].river) land_to_bcell[bcells[i].land_idx] = i;
            for (int j = 0; j < nbcells; ++j) {
                if (std::abs(bga_dist(i, j) - 1.0) < 1e-6) bcells[i].near.push_back(j);
            }
        }
        for (int a = 0; a < NUM_LAND; ++a) {
            for (int b = 0; b < NUM_LAND; ++b) {
                G_TOPO.bga_cell_dist[a][b] = static_cast<uint8_t>(std::llround(bga_dist(land_to_bcell[a], land_to_bcell[b])));
                G_TOPO.bga_sail_steps[a][b] = 99;
            }
            int start_bc = land_to_bcell[a];
            std::vector<int> frontier = {start_bc};
            std::vector<bool> seen_riv(nbcells, false);
            for (int n = 0; n <= 4; ++n) {
                std::vector<int> next_f;
                for (int f : frontier) {
                    for (int k : bcells[f].near) {
                        if (!bcells[k].river) {
                            int lb = bcells[k].land_idx;
                            if (lb != a && G_TOPO.bga_sail_steps[a][lb] == 99) {
                                G_TOPO.bga_sail_steps[a][lb] = static_cast<uint8_t>(n);
                            }
                        } else if (!seen_riv[k]) {
                            seen_riv[k] = true;
                            next_f.push_back(k);
                        }
                    }
                }
                frontier = std::move(next_f);
            }
        }

        G_TOPO.initialized = true;
    });
}

int hex_from_eng_id(const char* id) {
    for (int i = 0; i < NUM_LAND; ++i) {
        if (std::strcmp(G_TOPO.eng_id[i], id) == 0) return i;
    }
    return -1;
}

int river_from_eng_id(const char* id) {
    for (int i = 0; i < NUM_RIVERS; ++i) {
        if (std::strcmp(G_TOPO.river_eng_id[i], id) == 0) return i;
    }
    return -1;
}

const char* faction_name(uint8_t id) { return id < NUM_FACTIONS ? FACTION_NAMES[id] : "unknown"; }
int faction_from_name(const char* name) {
    for (int i = 0; i < NUM_FACTIONS; ++i) if (std::strcmp(FACTION_NAMES[i], name) == 0) return i;
    return -1;
}

const char* terrain_name(uint8_t id) { return id < NUM_TERRAINS ? TERRAIN_NAMES[id] : "unknown"; }
int terrain_from_name(const char* name) {
    for (int i = 0; i < NUM_TERRAINS; ++i) if (std::strcmp(TERRAIN_NAMES[i], name) == 0) return i;
    return -1;
}

const char* bonus_name(int8_t id) { return (id >= 0 && id < NUM_BONUSES) ? BONUS_NAMES[id] : "null"; }
const char* competency_name(uint8_t id) { return id < NUM_COMPETENCIES ? COMP_NAMES[id] : "unknown"; }
const char* innovation_name(uint8_t id) { return id < NUM_INNOVATIONS ? INNOV_NAMES[id] : "unknown"; }
const char* book_action_name(uint8_t id) { return id < NUM_BOOK_ACTIONS ? BOOK_ACT_NAMES[id] : "unknown"; }
const char* power_action_name(uint8_t id) { return id < NUM_POWER_ACTIONS ? POWER_ACT_NAMES[id] : "unknown"; }
const char* city_tile_name(uint8_t id) { return id < NUM_CITY_TILES ? CITY_TILE_NAMES[id] : "unknown"; }

} // namespace aoi
