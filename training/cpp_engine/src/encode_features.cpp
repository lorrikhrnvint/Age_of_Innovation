// C++20 极速特征编码器（与 TS schema.ts / AoI-Value encode.ts / draftFeatures.ts / placeFeatures.ts 逐位对齐，误差 < 1e-5）
#include "engine_internal.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <vector>

namespace aoi {

namespace {

using namespace detail;

inline float clamp_f(double v, double lo = -10.0, double hi = 10.0) {
    if (!std::isfinite(v)) return 0.0f;
    return static_cast<float>(v < lo ? lo : (v > hi ? hi : v));
}

// AoI-Value 内部编号映射表（严格对应 packages/bot/src/aoiValue/adapter.ts）
constexpr int8_t AOI_VAL_FAC_ID[NUM_FACTIONS] = {
    2,  // blessed
    0,  // felines
    3,  // goblins
    4,  // illusionists
    1,  // inventors
    5,  // lizards
    7,  // moles
    6,  // monks
    8,  // navigators
    9,  // omar
    10, // philosophers
    11, // psychics
    -1, -1, -1, -1, -1, -1, // expansion 6
};

constexpr int8_t AOI_VAL_COMP_ID[NUM_COMPETENCIES] = {
    2,  // incomeBookPower
    3,  // bonusToolVpCoins
    11, // passLowestScience
    0,  // incomeToolLevel
    4,  // bonusSpades
    10, // tower
    1,  // incomeVpCoins
    8,  // passCityVp
    9,  // borderWorkshopVp
    6,  // actionPower4
    7,  // scholarVp
    5,  // annexes
    -1, -1, -1, -1, -1, // expansion 5
};

constexpr int8_t AOI_VAL_INNOV_ID[NUM_INNOVATIONS] = {
    16, // palace
    5,  // colleges
    12, // workshop
    8,  // libraries
    11, // steel
    14, // school
    15, // university
    17, // monument
    13, // guild
    0,  // deusExMachina
    1,  // tradingRoutes
    2,  // professors
    9,  // communications
    3,  // architecture
    10, // steamPower
    7,  // leagueOfCities
    6,  // sewerage
    4,  // census
    -1, -1, -1, // expansion 3
};

// EVENTS = ["w", "g", "s", "big", "dig", "sci", "city", "tech", "inno", "edge"] (0..9)
struct AoiTileSpec {
    uint8_t ev;
    uint8_t pts;
    uint8_t disc;
    uint8_t thresh;
};

constexpr AoiTileSpec AOI_TILES[12] = {
    {0, 2, 1, 3}, // workshopLaw
    {0, 2, 0, 3}, // workshopBanking
    {1, 3, 1, 3}, // guildLaw
    {1, 3, 3, 4}, // guildMedicine
    {2, 4, 0, 1}, // schoolBanking
    {3, 5, 3, 2}, // bigMedicine
    {3, 5, 0, 2}, // bigBanking
    {4, 2, 2, 1}, // spadeEngineering
    {5, 1, 3, 3}, // levelMedicine
    {6, 5, 2, 4}, // cityEngineering
    {7, 3, 2, 3}, // trackEngineering
    {8, 5, 1, 2}, // innovationLaw
};

void get_aoi_final_extra(uint8_t frs_id, int& out_ev, int& out_pts) {
    switch (frs_id) {
        case FRS_GUILD:           out_ev = 1; out_pts = 3; break; // "g", 3
        case FRS_BORDER_WORKSHOP: out_ev = 9; out_pts = 3; break; // "edge", 3
        case FRS_SCHOOL:          out_ev = 2; out_pts = 4; break; // "s", 4
        case FRS_WORKSHOP:        out_ev = 0; out_pts = 2; break; // "w", 2
        default:                  out_ev = 0; out_pts = 2; break;
    }
}

double compute_city_progress(const FastState& s, uint8_t seat) {
    Bit81 free_mask{};
    Bit81 tmp = s.seat_struct[seat];
    while (tmp.any()) {
        int hx = tmp.pop_lsb();
        if (s.city_id[hx] < 0) free_mask.set(hx);
    }
    if (free_mask.empty()) return 0.0;
    Bit81 visited{};
    double best = 0.0;
    Bit81 iter = free_mask;
    while (iter.any()) {
        int start = iter.pop_lsb();
        if (visited.test(start)) continue;
        int pwr = 0;
        int cnt = 0;
        Bit81 frontier = Bit81::single(start);
        visited.set(start);
        while (frontier.any()) {
            int cur = frontier.pop_lsb();
            pwr += hex_structure_power(s, cur);
            cnt += (s.struct_flags[cur] & STRUCT_FLAG_ANNEX) ? 2 : 1;
            Bit81 nbs = (G_TOPO.adj_land[cur] | seat_bridge_neighbors(s, seat, cur)) & free_mask & (~visited);
            visited |= nbs;
            frontier |= nbs;
        }
        double prog = std::min({1.0, pwr / 7.0, cnt / 4.0});
        if (prog > best) best = prog;
    }
    return best;
}

int count_area_components(const FastState& s, uint8_t seat) {
    Bit81 buildings = s.seat_struct[seat];
    if (buildings.empty()) return 0;
    Bit81 nodes = buildings | s.seat_chrono[seat];
    const FastPlayer& p = s.players[seat];
    int sail = std::min(4, std::max(0, sailing_value(p)));
    bool fly = (active_palace(p) == 9);
    bool tun = (p.faction == FAC_MOLES);

    Bit81 visited{};
    int comps = 0;
    Bit81 iter = nodes;
    while (iter.any()) {
        int start = iter.pop_lsb();
        if (visited.test(start)) continue;
        bool has_b = false;
        Bit81 frontier = Bit81::single(start);
        visited.set(start);
        while (frontier.any()) {
            int cur = frontier.pop_lsb();
            if (buildings.test(cur)) has_b = true;
            Bit81 reach = G_TOPO.sail_reach[sail][cur] | seat_bridge_neighbors(s, seat, cur);
            if (fly) reach |= G_TOPO.flight_mask[cur];
            if (tun) reach |= G_TOPO.tunnel_mask[cur];
            Bit81 nxt = reach & nodes & (~visited);
            visited |= nxt;
            frontier |= nxt;
        }
        if (has_b) comps++;
    }
    return comps;
}

double bundle_value_est(const ResourceBundle& b) {
    int books = b.gray_books + b.books[0] + b.books[1] + b.books[2] + b.books[3];
    return b.coins + b.tools * 2.0 + b.power * 0.5 + b.scholars * 3.5 + books * 2.5 + b.vp * 1.2;
}

// ---------------- AoI-Value 前 392 维精确复刻 (encode.ts) ----------------

struct AvBuilding {
    int8_t owner = -1; // -1 = none
    uint8_t stype = STRUCT_NONE;
    bool neutral = false;
    bool annex = false;
    bool city = false;
};

struct AvPlayer {
    int8_t f = -1;
    int vp = 0;
    int tools = 0;
    int coins = 0;
    int sch = 0;
    int magic[3] = {};
    int science[4] = {};
    int books[4] = {};
    int sail = 0;
    int terraform = 0;
    uint8_t used_mask = 0; // bit0=p, bit1=b, bit2=k, bit3=f, bit4=i0, bit5=i2
    int keys = 0;
    int num_cities = 0;
    int8_t inv[3] = {-1, -1, -1};
    int num_inv = 0;
    int8_t skills[12] = {};
    int num_skills = 0;
    int palace = 0; // 1..17 or 0
    bool palace_built = false;
    int annex = 0;
    int plan = 0;   // 1..17 or 0
    uint8_t home = 0;
    int8_t bonus = -1; // 0..9 or -1
    int deployed = 0;
};

inline bool av_has_skill(const AvPlayer& p, int k) {
    for (int i = 0; i < p.num_skills; ++i) if (p.skills[i] == k) return true;
    return false;
}
inline bool av_owns_inv(const AvPlayer& p, int k) {
    for (int i = 0; i < p.num_inv; ++i) if (p.inv[i] == k) return true;
    return false;
}
inline int av_strength(const AvBuilding& b) {
    return structure_base_power(b.stype) + (b.annex ? 1 : 0);
}

void av_ranked(const int* list, int n, const int* prizes, int n_prizes, int* out) {
    for (int idx = 0; idx < n; ++idx) {
        int x = list[idx];
        if (x == 0) { out[idx] = 0; continue; }
        int first = 0, eq = 0;
        for (int j = 0; j < n; ++j) {
            if (list[j] > x) first++;
            else if (list[j] == x) eq++;
        }
        int psum = 0;
        for (int k = first; k < first + eq && k < n_prizes; ++k) psum += prizes[k];
        out[idx] = psum / eq;
    }
}

void encode_aoi_value_392_internal(
    const FastState& s,
    uint8_t seat,
    bool patch_opp_chrono,
    float* out_392,
    int& out_round,
    float& out_vp
) {
    int n_ps = s.player_count;
    AvBuilding bmap[NUM_LAND]{};
    for (int hx = 0; hx < NUM_LAND; ++hx) {
        if (s.struct_type[hx] != STRUCT_NONE) {
            bmap[hx] = {
                s.struct_owner[hx],
                s.struct_type[hx],
                (s.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) != 0,
                (s.struct_flags[hx] & STRUCT_FLAG_ANNEX) != 0,
                s.city_id[hx] >= 0,
            };
        } else if (patch_opp_chrono && s.chrono_owner[hx] >= 0 && s.chrono_owner[hx] != static_cast<int8_t>(seat)) {
            bmap[hx] = {s.chrono_owner[hx], STRUCT_WORKSHOP, true, false, true};
        }
    }

    AvPlayer ps[MAX_PLAYERS]{};
    for (int i = 0; i < n_ps; ++i) {
        const FastPlayer& fp = s.players[i];
        AvPlayer& ap = ps[i];
        ap.f = AOI_VAL_FAC_ID[fp.faction];
        ap.vp = fp.vp;
        ap.tools = fp.tools;
        ap.coins = fp.coins;
        ap.sch = fp.scholars;
        ap.magic[0] = fp.power[0];
        ap.magic[1] = fp.power[1];
        ap.magic[2] = fp.power[2];
        for (int d = 0; d < 4; ++d) {
            ap.science[d] = fp.science[d];
            ap.books[d] = fp.books[d];
        }
        ap.sail = sailing_value(fp);
        ap.terraform = fp.terraforming;

        uint8_t um = 0;
        if ((fp.specials_used_mask >> SPEC_PALACE) & 1u) um |= (1u << 0);
        for (int bid = 0; bid < NUM_BONUSES; ++bid) {
            if ((fp.specials_used_mask >> (SPEC_BONUS_BASE + bid)) & 1u) um |= (1u << 1);
        }
        if ((fp.specials_used_mask >> SPEC_COMP_POWER4) & 1u) um |= (1u << 2);
        if ((fp.specials_used_mask >> SPEC_FACTION) & 1u) um |= (1u << 3);
        if ((fp.specials_used_mask >> SPEC_INNOV_DEUS) & 1u) um |= (1u << 4);
        if ((fp.specials_used_mask >> SPEC_INNOV_PROF) & 1u) um |= (1u << 5);
        ap.used_mask = um;

        ap.keys = fp.keys;
        ap.num_cities = fp.num_city_tiles;
        ap.num_inv = fp.num_innovations;
        for (int k = 0; k < fp.num_innovations; ++k) ap.inv[k] = AOI_VAL_INNOV_ID[fp.innovations[k]];
        ap.num_skills = fp.num_competencies;
        for (int k = 0; k < fp.num_competencies; ++k) ap.skills[k] = AOI_VAL_COMP_ID[fp.competencies[k]];

        int built_pal = active_palace(fp);
        ap.palace_built = (built_pal != 0) || (fp.buildings_left[STRUCT_PALACE] == 0);
        ap.palace = (built_pal >= 1 && built_pal <= 17) ? built_pal : 0;
        ap.plan = (built_pal == 0 && fp.palace_tile >= 1 && fp.palace_tile <= 17) ? fp.palace_tile : 0;
        ap.annex = fp.annexes;
        ap.home = fp.home_terrain;
        ap.bonus = (fp.bonus_tile >= 0 && fp.bonus_tile <= 9) ? fp.bonus_tile : -1;
        ap.deployed = std::max(0, std::min(7, 7 - static_cast<int>(fp.scholars_in_supply) - static_cast<int>(fp.scholars)));
    }

    // 共享使用与书本行动、展示区创新板
    uint8_t shared_p_used = s.board.power_used_mask; // bits 0..5
    uint8_t shared_b_used = static_cast<uint8_t>(s.board.book_used_mask & 0x3Fu); // 基础 0..5
    int shared_used_cnt = __builtin_popcount(shared_p_used) + __builtin_popcount(shared_b_used);
    uint8_t base_ba_on_board = 0;
    for (int i = 0; i < 3; ++i) {
        if (s.board.book_actions[i] < 6) base_ba_on_board |= (1u << s.board.book_actions[i]);
    }

    struct ShelfItem { int8_t id; uint8_t disc_mask; };
    ShelfItem shelf[12];
    int n_shelf = 0;
    for (int i = 0; i < s.board.num_innov_display; ++i) {
        const auto& sp = s.board.innov_display[i];
        if (sp.taken_by >= 0) continue;
        uint8_t dm = 0;
        for (int d = 0; d < 4; ++d) if (sp.books[d] >= 2) dm |= (1u << d);
        shelf[n_shelf++] = {AOI_VAL_INNOV_ID[sp.tile], dm};
    }

    int passed_cnt = (s.next_order_len > 0) ? s.next_order_len : [&]() {
        int c = 0;
        for (int i = 0; i < n_ps; ++i) if (s.players[i].passed) c++;
        return c;
    }();

    int max_pool_coins = 0;
    for (int i = 0; i < s.board.num_bonus_tiles; ++i) {
        if (s.board.bonus_tiles[i].coins > max_pool_coins) max_pool_coins = s.board.bonus_tiles[i].coins;
    }

    // 邻接与分组辅助（零堆分配栈数组实现，消除多线程 malloc 锁竞争，与 encode.ts 数值 100% 恒等）
    struct FlatGroup {
        uint8_t nodes[NUM_LAND];
        int len = 0;
    };
    auto av_adj = [&](int a, int b) -> bool {
        return hexes_adjacent_with_bridges(s, a, b);
    };
    auto av_groups = [&](int p_idx, bool is_final, FlatGroup out_grps[32]) -> int {
        int n_grps = 0;
        const AvPlayer& p = ps[p_idx];
        bool in_left[NUM_LAND] = {};
        int own_list[NUM_LAND];
        int n_own_list = 0;
        for (int hx = 0; hx < NUM_LAND; ++hx) {
            if (bmap[hx].owner == p_idx) {
                in_left[hx] = true;
                own_list[n_own_list++] = hx;
            }
        }
        for (int oi = 0; oi < n_own_list; ++oi) {
            int start = own_list[oi];
            if (!in_left[start] || n_grps >= 32) continue;
            FlatGroup& grp = out_grps[n_grps++];
            grp.len = 0;
            grp.nodes[grp.len++] = static_cast<uint8_t>(start);
            in_left[start] = false;
            for (int gi = 0; gi < grp.len; ++gi) {
                int a = grp.nodes[gi];
                for (int bi = 0; bi < n_own_list; ++bi) {
                    int b = own_list[bi];
                    if (!in_left[b]) continue;
                    bool linked = false;
                    if (!is_final) {
                        linked = av_adj(a, b);
                    } else {
                        linked = av_adj(a, b)
                            || (G_TOPO.bga_sail_steps[a][b] <= p.sail)
                            || (p.f == 7 && G_TOPO.bga_cell_dist[a][b] == 2)
                            || (p.palace == 9 && G_TOPO.bga_cell_dist[a][b] <= 3);
                    }
                    if (linked) {
                        grp.nodes[grp.len++] = static_cast<uint8_t>(b);
                        in_left[b] = false;
                    }
                }
            }
        }
        return n_grps;
    };

    // standingAll
    int sizes[MAX_PLAYERS] = {};
    for (int i = 0; i < n_ps; ++i) {
        FlatGroup fg[32];
        int n_fg = av_groups(i, true, fg);
        int mx = 0;
        for (int gi = 0; gi < n_fg; ++gi) if (fg[gi].len > mx) mx = fg[gi].len;
        sizes[i] = mx;
    }
    static constexpr int PRIZE_AREA[3] = {18, 12, 6};
    static constexpr int PRIZE_SCI[3] = {8, 4, 2};
    int areas[MAX_PLAYERS] = {};
    av_ranked(sizes, n_ps, PRIZE_AREA, 3, areas);

    int sci_stand[MAX_PLAYERS] = {};
    for (int d = 0; d < 4; ++d) {
        int col[MAX_PLAYERS] = {};
        int rcol[MAX_PLAYERS] = {};
        for (int i = 0; i < n_ps; ++i) col[i] = ps[i].science[d];
        av_ranked(col, n_ps, PRIZE_SCI, 3, rcol);
        for (int i = 0; i < n_ps; ++i) sci_stand[i] += rcol[i];
    }

    // 开始编码 seat 的 392 维
    const AvPlayer& p = ps[seat];
    int r = s.round;
    int future = 6 - r;
    int idx = 0;
    auto push = [&](double v) { out_392[idx++] = static_cast<float>(v); };

    int own[NUM_LAND];
    int n_own = 0;
    for (int hx = 0; hx < NUM_LAND; ++hx) if (bmap[hx].owner == seat) own[n_own++] = hx;
    FlatGroup blocs[32];
    int n_blocs = av_groups(seat, false, blocs);

    auto count_b = [&](uint8_t st, bool supply) {
        int c = 0;
        for (int oi = 0; oi < n_own; ++oi) {
            int hx = own[oi];
            if (bmap[hx].stype == st && (!supply || !bmap[hx].neutral)) c++;
        }
        return c;
    };

    // income(s, p) & scienceIncome(p)
    static constexpr int GUILD_MAGIC_TBL[5] = {0, 1, 2, 4, 6};
    static constexpr int BONUS_COIN_TBL[10] = {0, 0, 0, 0, 0, 0, 0, 4, 2, 6};
    static constexpr int PAL_MAGIC_TBL[18] = {0, 5, 0, 2, 2, 4, 2, 4, 2, 0, 0, 0, 8, 0, 6, 6, 2, 2};
    int w_sup = count_b(STRUCT_WORKSHOP, true);
    int g_sup = count_b(STRUCT_GUILD, true);
    int b_id = p.bonus;
    int h_id = p.palace;

    int inc_tools = 1 + w_sup - (w_sup >= 5 ? 1 : 0)
        + ((b_id == 3 || b_id == 6) ? (b_id == 6 ? 2 : 1) : 0)
        + ((h_id == 8 || h_id == 11) ? 1 : 0)
        + (av_has_skill(p, 0) ? 1 : 0)
        + 3 * (av_owns_inv(p, 12) ? 1 : 0);
    int inc_coins = 2 * g_sup
        + (p.home == TERR_MOUNTAIN ? (2 + (g_sup > 0 ? 1 : 0)) : 0)
        + (p.f == 9 ? 2 : 0)
        + ((b_id >= 0 && b_id < 10) ? BONUS_COIN_TBL[b_id] : 0)
        + (h_id == 8 ? 2 : (h_id == 10 ? 6 : 0))
        + 2 * (av_has_skill(p, 1) ? 1 : 0)
        + 2 * (av_has_skill(p, 10) ? 1 : 0)
        + 5 * (av_owns_inv(p, 13) ? 1 : 0);
    int inc_magic = GUILD_MAGIC_TBL[std::min(4, std::max(0, g_sup))]
        + (p.f == 9 ? 2 : 0)
        + (b_id == 2 ? 3 : (b_id == 8 ? 4 : 0))
        + ((h_id >= 0 && h_id < 18) ? PAL_MAGIC_TBL[h_id] : 0)
        + (av_has_skill(p, 2) ? 1 : 0)
        + 2 * (av_has_skill(p, 10) ? 1 : 0)
        + 4 * (av_owns_inv(p, 16) ? 1 : 0);
    int inc_sch = count_b(STRUCT_SCHOOL, true) + count_b(STRUCT_UNIVERSITY, true)
        + (b_id == 1 ? 1 : 0) + (h_id == 9 ? 1 : 0);
    int inc_book = ((b_id == 4 || b_id == 5) ? 1 : 0) + ((h_id == 6 || h_id == 16) ? 1 : 0) + (av_has_skill(p, 2) ? 1 : 0);
    int inc_pts = 3 * (av_has_skill(p, 1) ? 1 : 0) + 2 * (av_owns_inv(p, 15) ? 1 : 0);

    int sci_inc_coins = p.science[0] >= 9 ? 3 : 0;
    int sci_inc_magic = p.science[1] >= 9 ? 6 : 0;
    int sci_inc_tools = p.science[2] >= 9 ? 1 : 0;
    int sci_inc_pts   = p.science[3] >= 9 ? 3 : 0;

    int magic_sum = p.magic[0] + p.magic[1] + p.magic[2];
    int books_sum = p.books[0] + p.books[1] + p.books[2] + p.books[3];
    int sci_min = std::min({p.science[0], p.science[1], p.science[2], p.science[3]});
    int sci_max = std::max({p.science[0], p.science[1], p.science[2], p.science[3]});
    int sci_sum = p.science[0] + p.science[1] + p.science[2] + p.science[3];
    int sci_9p = (p.science[0] >= 9) + (p.science[1] >= 9) + (p.science[2] >= 9) + (p.science[3] >= 9);

    int turn_order_idx = seat;
    for (int i = 0; i < n_ps; ++i) if (s.turn_order[i] == seat) { turn_order_idx = i; break; }
    int own_bridges_cnt = count_own_bridges(s, seat);

    // [0..29]
    push(r / 6.0);
    push(p.tools / 6.0);
    push(p.coins / 12.0);
    push(p.sch / 3.0);
    push(p.magic[0] / 6.0);
    push(p.magic[1] / 6.0);
    push(p.magic[2] / 6.0);
    push(magic_sum / 8.0);
    push(p.books[0] / 3.0);
    push(p.books[1] / 3.0);
    push(p.books[2] / 3.0);
    push(p.books[3] / 3.0);
    push(books_sum / 5.0);
    push(p.keys / 3.0);
    push(p.sail / 3.0);
    push(p.terraform / 2.0);
    push(p.annex / 2.0);
    push(p.deployed / 5.0);
    push(p.num_cities / 3.0);
    push(p.num_skills / 5.0);
    push(p.num_inv / 3.0);
    push(p.palace_built ? 1.0 : 0.0);
    push(p.science[0] / 10.0);
    push(p.science[1] / 10.0);
    push(p.science[2] / 10.0);
    push(p.science[3] / 10.0);
    push(sci_min / 7.0);
    push(sci_max / 10.0);
    push(sci_sum / 32.0);
    push(sci_9p / 3.0);
    push(areas[seat] / 18.0); // idx 30? Wait: let's check exact index:
    // 0:r, 1:tools, 2:coins, 3:sch, 4..6:magic, 7:sum(magic), 8..11:books, 12:sum(books),
    // 13:keys, 14:sail, 15:terr, 16:annex, 17:deployed, 18:cities, 19:skills, 20:inv, 21:hasPal,
    // 22..25:levels(4) -> Wait: in encode.ts:
    // 0:r, 1:tools, 2:coins, 3:sch, 4,5,6:magic, 7:sum(magic), 8,9,10,11:books, 12:sum(books),
    // 13:keys, 14:sail, 15:terr, 16:annex, 17:deployed, 18:cities, 19:skills, 20:inv, 21:hasPal,
    // 22,23,24,25:levels! 26:min, 27:max, 28:sum, 29:9+, 30:me.area/18, 31:me.size/12!
    push(sizes[seat] / 12.0);
    push(sci_stand[seat] / 20.0);
    push(n_own / 12.0);
    push(n_blocs / 5.0);
    push(turn_order_idx / std::max(1.0, n_ps - 1.0));
    push(own_bridges_cnt / 3.0);

    // ["w", "g", "s", "p", "u", "m", "t"]
    push(count_b(STRUCT_WORKSHOP, false) / 5.0);
    push(count_b(STRUCT_GUILD, false) / 3.0);
    push(count_b(STRUCT_SCHOOL, false) / 3.0);
    push(count_b(STRUCT_PALACE, false) / 1.0);
    push(count_b(STRUCT_UNIVERSITY, false) / 1.0);
    push(count_b(STRUCT_MONUMENT, false) / 1.0);
    push(count_b(STRUCT_TOWER, false) / 1.0);

    // ["tools", "coins", "sch", "magic", "book", "points"]
    push(((inc_tools + sci_inc_tools) * future) / 20.0);
    push(((inc_coins + sci_inc_coins) * future) / 20.0);
    push((inc_sch * future) / 20.0);
    push(((inc_magic + sci_inc_magic) * future) / 20.0);
    push((inc_book * future) / 20.0);
    push(((inc_pts + sci_inc_pts) * future) / 20.0);

    int sk7 = av_has_skill(p, 7) ? 1 : 0;
    int sk8 = av_has_skill(p, 8) ? 1 : 0;
    int sk11 = av_has_skill(p, 11) ? 1 : 0;
    push(((inc_sch * sk7 + p.num_cities * sk8) * future) / 10.0);
    push((sci_min * sk11 * future) / 20.0);
    push(sk8 * p.num_cities * 0.4);
    push((sci_min * sk11) / 6.0);
    push((p.sch * sk7) / 3.0);
    push(b_id == 1 ? p.sch / 2.0 : 0.0);

    // progress toward towns
    double progress[32];
    int n_progress = 0;
    for (int bi = 0; bi < n_blocs; ++bi) {
        const auto& g = blocs[bi];
        bool in_city = false;
        for (int zi = 0; zi < g.len; ++zi) if (bmap[g.nodes[zi]].city) { in_city = true; break; }
        if (in_city) continue;
        int pwr = 0;
        int sz = g.len;
        bool has_m = false, has_u = false;
        Bit81 room{};
        for (int zi = 0; zi < g.len; ++zi) {
            int z = g.nodes[zi];
            pwr += av_strength(bmap[z]);
            if (bmap[z].annex) sz++;
            if (bmap[z].stype == STRUCT_MONUMENT) has_m = true;
            if (bmap[z].stype == STRUCT_UNIVERSITY) has_u = true;
            Bit81 nbs = G_TOPO.adj_land[z];
            while (nbs.any()) {
                int j = nbs.pop_lsb();
                if (bmap[j].owner >= 0) continue;
                bool touches_own_city = false;
                Bit81 jn = G_TOPO.adj_land[j];
                while (jn.any()) {
                    int b2 = jn.pop_lsb();
                    if (bmap[b2].owner == seat && bmap[b2].city) { touches_own_city = true; break; }
                }
                if (!touches_own_city) room.set(j);
            }
        }
        int need = has_m ? 2 : (has_u ? 3 : 4);
        int gap = std::max(0, need - sz) + std::max(0, (h_id == 8 ? 6 : 7) - pwr);
        progress[n_progress++] = (11.0 - gap + std::min(room.count(), 3)) / 12.0;
    }
    std::sort(progress, progress + n_progress, std::greater<double>());
    for (int k = 0; k < 3; ++k) push(k < n_progress ? progress[k] : 0.0);

    int near_cnt[4] = {};
    int ways_cnt[4] = {};
    for (int z = 0; z < NUM_LAND; ++z) {
        if (bmap[z].owner >= 0) continue;
        int d = terrain_distance(s.terrain[z], p.home);
        bool is_near = false;
        bool is_way = false;
        for (int oi = 0; oi < n_own; ++oi) {
            int j = own[oi];
            if (!is_near && av_adj(j, z)) is_near = true;
            if (!is_way && (
                G_TOPO.bga_sail_steps[j][z] <= p.sail + (b_id == 0 ? 1 : 0)
                || (p.f == 7 && G_TOPO.bga_cell_dist[j][z] == 2)
                || (h_id == 9 && G_TOPO.bga_cell_dist[j][z] <= 3)
            )) {
                is_way = true;
            }
        }
        if (is_near) near_cnt[d]++;
        if (is_way) ways_cnt[d]++;
    }
    for (int d = 0; d < 4; ++d) push(std::min(near_cnt[d], 12) / 8.0);
    for (int d = 0; d < 4; ++d) push(std::min(ways_cnt[d], 12) / 8.0);

    // categorical indicators
    for (int j = 0; j < 6; ++j) push(j == (r - 1) ? 1.0 : 0.0);
    for (int j = 0; j < 12; ++j) push(j == p.f ? 1.0 : 0.0);
    for (int j = 0; j < 7; ++j) push(j == p.home ? 1.0 : 0.0);
    int pal_or_plan = (h_id != 0) ? h_id : (p.plan != 0 ? p.plan : -1);
    for (int j = 0; j < 17; ++j) push(j == pal_or_plan ? 1.0 : 0.0); // 注意 encode.ts line 448: j = 0..16 与 palace 1..17 比较！
    for (int j = 0; j < 10; ++j) push(j == b_id ? 1.0 : 0.0);
    int cur_rs = s.board.round_scores[r - 1];
    int nxt_rs = (r < 6) ? s.board.round_scores[r] : -1;
    for (int j = 0; j < 12; ++j) push(j == cur_rs ? 1.0 : 0.0);
    for (int j = 0; j < 12; ++j) push(j == nxt_rs ? 1.0 : 0.0);

    for (int id = 0; id < 12; ++id) push(av_has_skill(p, id) ? 1.0 : 0.0);
    for (int id = 0; id < 18; ++id) push(av_owns_inv(p, id) ? 1.0 : 0.0);
    for (int id = 0; id < 18; ++id) {
        bool on_shelf = false;
        for (int si = 0; si < n_shelf; ++si) if (shelf[si].id == id) { on_shelf = true; break; }
        push(on_shelf ? 1.0 : 0.0);
    }

    // opportunities()
    int left = 6 - r;
    int cnt_p = count_b(STRUCT_PALACE, false);
    int cnt_u = count_b(STRUCT_UNIVERSITY, false);
    int cnt_s = count_b(STRUCT_SCHOOL, false);
    int cnt_g = count_b(STRUCT_GUILD, false);
    int sk9 = av_has_skill(p, 9) ? 1 : 0;

    int liq_coins = p.magic[2] + (p.magic[1] / 2);
    int pass_vp = (b_id == 3 ? 4 * (cnt_p + cnt_u) : 0)
        + (h_id == 7 ? 3 * cnt_s : 0)
        + (av_owns_inv(p, 1) ? 2 * cnt_g : 0)
        + 2 * p.num_cities * sk8
        + (sk11 ? sci_min : 0);

    int shelf_afford_cnt = 0;
    for (int si = 0; si < n_shelf; ++si) {
        bool ok = true;
        for (int d = 0; d < 4; ++d) {
            if (((shelf[si].disc_mask >> d) & 1u) && p.books[d] < 2) { ok = false; break; }
        }
        if (ok) shelf_afford_cnt++;
    }

    bool h_in_spec_set = (h_id == 1 || h_id == 2 || h_id == 4 || h_id == 9 || h_id == 13);
    int avail_sch = std::max(0, 7 - p.deployed - p.sch);

    push(pass_vp / 12.0);
    push((pass_vp * left) / 70.0);
    push(!p.palace_built ? 1.0 : 0.0);
    push(((p.palace_built ? 1 : 0) * left) / 5.0);
    push(((p.palace_built ? 1 : 0) * left * (h_in_spec_set ? 1 : 0)) / 5.0);
    push(p.keys > 0 ? 1.0 : 0.0);
    push(avail_sch / 6.0);
    push(liq_coins / 6.0);
    push((magic_sum * left) / 48.0);
    push(std::min<double>(p.tools, (p.coins + liq_coins) / 2.0) / 5.0);
    push(std::min(books_sum, 5) / 5.0);
    push(books_sum >= 5 + p.num_inv ? 1.0 : 0.0);
    push(shelf_afford_cnt / 4.0);
    push((p.sch * (2 * sk7 + 2 * (b_id == 1 ? 1 : 0))) / 8.0);
    push((p.terraform * left) / 8.0);
    push(p.sail == 0 ? 1.0 : 0.0);
    push(((p.sail > 0 ? 1 : 0) * left) / 5.0);
    push((left * std::min(4, w_sup)) / 20.0);
    push((p.num_cities * left) / 8.0);
    push((sk9 * left) / 5.0);
    push(h_id == 7 ? (cnt_s * left) / 12.0 : 0.0);
    push(passed_cnt / std::max(1.0, n_ps - 1.0));
    push(shared_used_cnt / 8.0);
    push(max_pool_coins / 4.0);

    for (int bit = 0; bit < 6; ++bit) push(((p.used_mask >> bit) & 1u) ? 1.0 : 0.0);

    int fin_ev = 0, fin_pts = 2;
    get_aoi_final_extra(s.board.final_round_score, fin_ev, fin_pts);
    const auto& cur_tile = AOI_TILES[cur_rs];
    for (int ev = 0; ev < 10; ++ev) {
        int v = (cur_tile.ev == ev ? cur_tile.pts : 0) + (r == 6 && fin_ev == ev ? fin_pts : 0);
        push(v / 5.0);
    }

    for (int d = 0; d < 4; ++d) {
        int lv = p.science[d];
        int max_all = 0;
        for (int pi = 0; pi < n_ps; ++pi) if (ps[pi].science[d] > max_all) max_all = ps[pi].science[d];
        push(lv >= 9 ? 1.0 : 0.0);
        push((lv == 7 && p.keys == 0) ? 1.0 : 0.0);
        push(lv == 12 ? 1.0 : 0.0);
        push(((lv >= 9 ? 1 : 0) * left) / 5.0);
        push(p.books[d] / 3.0);
        push(p.books[d] >= 2 ? 1.0 : 0.0);
        push((lv > 0 && lv == max_all) ? 1.0 : 0.0);
    }

    for (int q = 0; q < 12; ++q) {
        int z = -1;
        for (int ri = 0; ri < 6; ++ri) if (s.board.round_scores[ri] == q) { z = ri; break; }
        if (z >= r - 1 && z < 5) {
            int d = AOI_TILES[q].disc;
            int thr = AOI_TILES[q].thresh;
            int times = (p.science[d] + 3 * (p.f == 2 ? 1 : 0)) / thr;
            push(times / (z == r - 1 ? 4.0 : 8.0));
        } else {
            push(0.0);
        }
    }

    int open_c[4] = {};
    int edges_c[4] = {};
    int blocked_c = 0;
    int flexible_cnt = 0;
    for (int oi = 0; oi < n_own; ++oi) if (!bmap[own[oi]].city) flexible_cnt++;

    for (int z = 0; z < NUM_LAND; ++z) {
        if (bmap[z].owner >= 0) continue;
        bool far = false;
        for (int oi = 0; oi < n_own; ++oi) {
            int k = own[oi];
            if (G_TOPO.bga_sail_steps[k][z] <= p.sail + (b_id == 0 ? 1 : 0)
                || (p.f == 7 && G_TOPO.bga_cell_dist[k][z] == 2)
                || (h_id == 9 && G_TOPO.bga_cell_dist[k][z] <= 3)) {
                far = true;
                break;
            }
        }
        if (!far) continue;
        int c = terrain_distance(s.terrain[z], p.home);
        if (G_TOPO.border_mask.test(z)) edges_c[c]++;
        bool near_own_city = false;
        bool near_own_any = false;
        Bit81 nbs = G_TOPO.adj_land[z];
        while (nbs.any()) {
            int k = nbs.pop_lsb();
            if (bmap[k].owner == seat) {
                near_own_any = true;
                if (bmap[k].city) near_own_city = true;
            }
        }
        if (near_own_city) {
            if (c <= 1) blocked_c++;
        } else if (near_own_any) {
            open_c[c]++;
        }
    }

    int deficits[4] = {};
    for (int bi = 0; bi < n_blocs; ++bi) {
        const auto& g = blocs[bi];
        if (bmap[g.nodes[0]].city) continue;
        bool has_m = false, has_u = false;
        int annex_c = 0, pwr = 0;
        for (int zi = 0; zi < g.len; ++zi) {
            int z = g.nodes[zi];
            if (bmap[z].stype == STRUCT_MONUMENT) has_m = true;
            if (bmap[z].stype == STRUCT_UNIVERSITY) has_u = true;
            if (bmap[z].annex) annex_c++;
            pwr += av_strength(bmap[z]);
        }
        int need = has_m ? 2 : (has_u ? 3 : 4);
        int gap = std::max(0, need - g.len - annex_c) + std::max(0, (h_id == 8 ? 6 : 7) - pwr);
        deficits[std::min(3, std::max(0, gap - 1))]++;
    }

    int cheap_cnt = 0;
    int cheap_noncity_cnt = 0;
    for (int oi = 0; oi < n_own; ++oi) {
        int z = own[oi];
        if (bmap[z].stype != STRUCT_WORKSHOP || bmap[z].neutral) continue;
        bool touches_opp = false;
        Bit81 nbs = G_TOPO.adj_land[z];
        while (nbs.any()) {
            int k = nbs.pop_lsb();
            if (bmap[k].owner >= 0 && bmap[k].owner != seat) { touches_opp = true; break; }
        }
        if (touches_opp) {
            cheap_cnt++;
            if (!bmap[z].city) cheap_noncity_cnt++;
        }
    }

    for (int d = 0; d < 4; ++d) push(std::min(open_c[d], 8) / 4.0);
    for (int d = 0; d < 4; ++d) push(std::min(edges_c[d], 8) / 4.0);
    for (int d = 0; d < 4; ++d) push(deficits[d]);
    push(blocked_c / 6.0);
    push(cheap_cnt / 4.0);
    push(flexible_cnt / 6.0);
    push(cheap_noncity_cnt / 3.0);
    push((sk9 * (edges_c[0] + edges_c[1])) / 5.0);

    // vector()
    int sc_sup = count_b(STRUCT_SCHOOL, true);
    int u_sup = count_b(STRUCT_UNIVERSITY, true);
    int liquid = p.magic[2] + (p.magic[1] / 2);
    double eff_coins = p.coins + 0.65 * liquid;
    double eff_tools = p.tools + p.sch * 0.6;
    auto spare = [&](int bit) -> int { return ((p.used_mask >> bit) & 1u) ? 0 : 1; };

    push((b_id == 4 ? 1 : 0) * spare(1));
    push((b_id == 6 ? 1 : 0) * spare(1));
    push(((p.f == 10 || p.f == 11) ? 1 : 0) * spare(3));
    push((av_has_skill(p, 6) ? 1 : 0) * spare(2));
    push((av_owns_inv(p, 0) ? 1 : 0) * spare(4));
    push((av_owns_inv(p, 2) ? 1 : 0) * spare(5));

    int pal_usable = spare(0);
    static constexpr int PAL_ACT_IDS[6] = {1, 2, 3, 4, 6, 13};
    for (int k = 0; k < 6; ++k) push((h_id == PAL_ACT_IDS[k] ? 1 : 0) * pal_usable);

    double sch_val = p.sch * (2 * sk7 + 2 * (b_id == 1 ? 1 : 0));
    bool mobile = (h_id == 9 || p.f == 7);
    int need_books = (p.num_inv >= 3) ? 0 : (5 + ((p.home == TERR_WASTELAND && p.num_inv == 1) ? 0 : p.num_inv));
    int can_buy = (need_books > 0 && books_sum >= need_books && shelf_afford_cnt > 0) ? 1 : 0;
    int extra_cash = (p.palace_built || cnt_p > 0) ? 0 : 5;

    push(sch_val / 12.0);
    push(liquid >= 4 ? 1.0 : 0.0);
    push(liquid >= 6 ? 1.0 : 0.0);
    push((p.magic[0] + p.magic[1]) == 0 ? 1.0 : 0.0);
    push(eff_coins / 12.0);
    push(eff_tools / 6.0);
    push(can_buy);
    push(can_buy * (eff_coins >= extra_cash ? 1 : 0));
    push(std::max(0, need_books - books_sum) / 6.0);
    push(std::min(1.0, books_sum / std::max(1.0, static_cast<double>(need_books))));
    push(p.annex / 2.0);
    push(sci_min / 8.0);
    push((inc_tools + sci_inc_tools) / 8.0);
    push((inc_coins + sci_inc_coins) / 12.0);
    push((inc_magic + sci_inc_magic) / 10.0);
    for (int d = 0; d < 4; ++d) push(std::min(1.0, std::max(0.0, (p.science[d] - 5.0) / 4.0)));

    int range = p.sail + (b_id == 0 ? 1 : 0);
    int rate = std::max(1, 3 - p.terraform);
    double usable_land = 0, coast = 0, border = 0, alone = 0, hop = 0, sites = 0, near_opp = 0;
    int cost_map[NUM_LAND] = {};

    for (int z = 0; z < NUM_LAND; ++z) {
        if (bmap[z].owner >= 0) continue;
        bool route = false;
        if (mobile) {
            for (int oi = 0; oi < n_own; ++oi) {
                int k = own[oi];
                if ((p.f == 7 && G_TOPO.bga_cell_dist[k][z] == 2) || (h_id == 9 && G_TOPO.bga_cell_dist[k][z] <= 3)) {
                    route = true;
                    break;
                }
            }
        }
        if (!route) {
            bool in_s = false;
            for (int oi = 0; oi < n_own; ++oi) {
                int k = own[oi];
                if (G_TOPO.bga_sail_steps[k][z] <= range || G_TOPO.adj_land[k].test(z)) { in_s = true; break; }
            }
            if (!in_s) continue;
        }
        int d = terrain_distance(s.terrain[z], p.home);
        cost_map[z] = d * rate + 1;
        double factor = 1.0 / cost_map[z];
        usable_land += factor;
        if (G_TOPO.riverside_mask.test(z)) coast += factor;
        if (G_TOPO.border_mask.test(z)) border += factor;

        int own_nb = 0;
        bool any_own_city = false;
        bool any_opp = false;
        Bit81 nbs = G_TOPO.adj_land[z];
        while (nbs.any()) {
            int q = nbs.pop_lsb();
            if (bmap[q].owner == seat) {
                own_nb++;
                if (bmap[q].city) any_own_city = true;
            } else if (bmap[q].owner >= 0) {
                any_opp = true;
            }
        }
        if (own_nb == 0) {
            alone += factor;
            if (route) hop += factor;
        } else if (!any_own_city) {
            sites += factor;
        }
        if (any_opp) near_opp += factor;
    }

    double towns[32];
    int n_towns = 0;
    for (int bi = 0; bi < n_blocs; ++bi) {
        const auto& group = blocs[bi];
        bool in_city = false;
        for (int zi = 0; zi < group.len; ++zi) if (bmap[group.nodes[zi]].city) { in_city = true; break; }
        if (in_city) continue;
        bool has_m = false, has_u = false;
        int sz = group.len;
        int pwr = 0;
        Bit81 adj_mask{};
        for (int zi = 0; zi < group.len; ++zi) {
            int z = group.nodes[zi];
            if (bmap[z].stype == STRUCT_MONUMENT) has_m = true;
            if (bmap[z].stype == STRUCT_UNIVERSITY) has_u = true;
            if (bmap[z].annex) sz++;
            pwr += av_strength(bmap[z]);
            Bit81 nbs = G_TOPO.adj_land[z];
            while (nbs.any()) {
                int q = nbs.pop_lsb();
                if (cost_map[q] <= 0) continue;
                bool touches_own_city = false;
                Bit81 qn = G_TOPO.adj_land[q];
                while (qn.any()) {
                    int a = qn.pop_lsb();
                    if (bmap[a].owner == seat && bmap[a].city) { touches_own_city = true; break; }
                }
                if (!touches_own_city) adj_mask.set(q);
            }
        }
        int avail[NUM_LAND];
        int n_avail = 0;
        while (adj_mask.any()) avail[n_avail++] = cost_map[adj_mask.pop_lsb()];
        std::sort(avail, avail + n_avail);

        int want = has_m ? 2 : (has_u ? 3 : 4);
        int places = std::max(0, want - sz - p.annex);
        int pwr_need = std::max(0, (h_id == 8 ? 6 : 7) - pwr - places - p.annex);
        int req_sum = 0;
        for (int k = 0; k < std::min(places, n_avail); ++k) req_sum += avail[k];
        int required = req_sum + 2 * pwr_need + std::max(0, places - n_avail) * 5;
        towns[n_towns++] = 1.0 / (1.0 + required / 4.0);
    }
    std::sort(towns, towns + n_towns, std::greater<double>());

    double live = std::max(0.0, std::min({usable_land, std::max(0.0, 9.0 - w_sup), eff_tools, eff_coins / 2.0}));
    double border_bonus = sk9 ? std::min(border, live) : 0.0;
    double jumps = mobile ? std::min(hop, eff_tools + (h_id == 9 ? p.sch : 0)) : 0.0;
    double closeness = 0.0;
    for (int k = 0; k < std::min(3, n_towns); ++k) closeness += towns[k] * towns[k];

    for (int k = 0; k < 3; ++k) push(k < n_towns ? towns[k] : 0.0);
    push(closeness);
    double ten_vals[10] = {usable_land, coast, border, alone, hop, sites, near_opp, live, border_bonus, jumps};
    for (int k = 0; k < 10; ++k) push(std::min(10.0, ten_vals[k]) / 5.0);
    push((std::min(coast, live) * ((b_id == 0 ? 1 : 0) + (p.f == 8 ? 1 : 0))) / 5.0);
    push((std::min(sc_sup, 3) * (h_id == 7 ? 1 : 0)) / 3.0);
    push((std::min(4, w_sup) * ((b_id == 2 || h_id == 13) ? 1 : 0)) / 4.0);
    push(((left + 1) * (sk7 * inc_sch + sk8 * p.num_cities)) / 10.0);
    push((p.terraform * (left + 1)) / 8.0);

    double chances[10] = {
        live,
        std::min({static_cast<double>(w_sup), eff_tools / 2.0, eff_coins / 3.0}),
        std::min({g_sup + w_sup * 0.5, eff_tools / 3.0, eff_coins / 5.0}),
        ((g_sup > 0 && !p.palace_built) || (sc_sup > 0 && u_sup == 0)) ? 1.0 : 0.0,
        eff_tools / rate,
        static_cast<double>(p.sch + 1),
        closeness,
        std::min<double>(p.sch, std::max(0, 5 - p.terraform - p.sail)),
        static_cast<double>(can_buy),
        std::min(live, border),
    };

    for (int j = 0; j < 10; ++j) {
        int seq[6] = {};
        for (int rn = 0; rn < 6; ++rn) {
            const auto& t = AOI_TILES[s.board.round_scores[rn]];
            seq[rn] = (t.ev == j ? t.pts : 0) + (rn == 5 && fin_ev == j ? fin_pts : 0);
        }
        int sum_after = 0;
        for (int rn = r; rn < 6; ++rn) sum_after += seq[rn];
        push((seq[r - 1] * chances[j]) / 10.0);
        push((r < 6 ? seq[r] : 0) / 5.0);
        push(sum_after / 8.0);
    }

    for (int d = 0; d < 4; ++d) {
        int lv = p.science[d];
        int best_opp = 0;
        for (int pi = 0; pi < n_ps; ++pi) {
            if (pi != seat && ps[pi].science[d] > best_opp) best_opp = ps[pi].science[d];
        }
        push((lv - best_opp) / 10.0);
        push((lv >= 7 && p.keys == 0 && lv < 8) ? 1.0 : 0.0);
        push(((lv >= 9 ? 1 : 0) * left) / 5.0);
    }

    for (int n = 0; n < 6; ++n) {
        int p_on = ((shared_p_used >> n) & 1u) ? 0 : 1;
        int b_on = (((shared_b_used >> n) & 1u) ? 0 : 1) * (((base_ba_on_board >> n) & 1u) ? 1 : 0);
        push(p_on);
        push(b_on);
    }

    out_round = r;
    out_vp = static_cast<float>(p.vp);
}

} // namespace

// ---------------- 跨轮快进与投影 (adapter.ts) ----------------

FastState settle_pending_opponent_leeches(const FastState& state, uint8_t exclude_seat) {
    if (state.phase != PHASE_ACTIONS || state.num_pending == 0) return state;
    if (state.pending[0].kind != DEC_LEECH || state.pending[0].seat == exclude_seat) return state;

    FastState s = state;
    int guard = 0;
    while (s.phase == PHASE_ACTIONS && s.num_pending > 0 && guard++ < 16) {
        const FastDecision& d = s.pending[0];
        if (d.kind != DEC_LEECH || d.seat == exclude_seat) break;
        const FastPlayer& opp = s.players[d.seat];
        bool accept = false;
        if (d.aux == 0) {
            accept = true;
        } else if (s.round < LAST_ROUND) {
            accept = (s.round <= 4) || (!opp.passed) || (d.aux <= 2);
        } else {
            accept = (!opp.passed) && (d.aux <= 2);
        }
        FastMove m{};
        m.kind = MV_DECIDE;
        m.dec_kind = DEC_LEECH;
        m.pending_idx = 0;
        if (accept) m.flags = MVF_ACCEPT;
        apply_move_inplace(s, d.seat, m);
    }
    return s;
}

FastState fast_forward_to_actions(const FastState& state) {
    if (state.phase != PHASE_SCIENCE_BONUS && state.phase != PHASE_INCOME) return state;
    FastState s = state;
    auto_advance(s);
    int guard = 0;
    while ((s.phase == PHASE_SCIENCE_BONUS || s.phase == PHASE_INCOME) && guard++ < 64) {
        if (s.num_pending == 0) {
            Phase old_p = s.phase;
            uint8_t old_r = s.round;
            auto_advance(s);
            if (s.phase == old_p && s.round == old_r && s.num_pending == 0) break;
            continue;
        }
        const FastDecision& d = s.pending[0];
        uint8_t p_seat = d.seat;
        const FastPlayer& p = s.players[p_seat];
        FastMove m{};
        m.kind = MV_DECIDE;
        m.dec_kind = d.kind;
        m.pending_idx = 0;

        if (d.kind == DEC_BOOK_COLOR) {
            int counts[4] = {p.books[0], p.books[1], p.books[2], p.books[3]};
            for (int k = 0; k < d.count; ++k) {
                int best_d = 0;
                for (int disc = 1; disc < 4; ++disc) {
                    if (counts[disc] < counts[best_d]) best_d = disc;
                }
                counts[best_d]++;
                m.books[best_d]++;
            }
        } else if (d.kind == DEC_SCIENCE_LEVELS) {
            bool has_lowest = player_has_comp(p, COMP_PASS_LOWEST_SCIENCE);
            int best_disc = -1;
            int best_sc = -999999;
            for (int disc = 0; disc < 4; ++disc) {
                int lv = p.science[disc];
                // science_cap
                int cap = SCIENCE_MAX;
                if (lv <= SCIENCE_KEY_THRESHOLD) {
                    int ku = 0;
                    for (int od = 0; od < 4; ++od) if (od != disc && p.science[od] > SCIENCE_KEY_THRESHOLD) ku++;
                    if (ku >= p.keys) cap = SCIENCE_KEY_THRESHOLD;
                }
                if (s.board.level12[disc] >= 0 && s.board.level12[disc] != p_seat) cap = std::min(cap, SCIENCE_MAX - 1);
                if (lv >= cap) continue;
                int sc = has_lowest ? -lv : (lv < 9 ? lv : lv - 2);
                if (sc > best_sc) { best_sc = sc; best_disc = disc; }
            }
            if (best_disc >= 0) m.a = static_cast<int8_t>(best_disc);
            else m.flags = MVF_SKIP;
        } else if (d.kind == DEC_SCIENCE_KEY) {
            m.flags = MVF_ACCEPT;
        } else if (d.kind == DEC_SPADES) {
            int best_hex = -1;
            int best_dist = 99;
            if (d.count > 0) {
                Bit81 reach = compute_reach_mask(s, p_seat);
                for (int li = 0; li < NUM_LAND; ++li) {
                    int hx = G_TOPO.lex_order[li];
                    if (!reach.test(hx)) continue;
                    if (s.struct_type[hx] != STRUCT_NONE) continue;
                    if (s.chrono_owner[hx] >= 0 && s.chrono_owner[hx] != p_seat) continue;
                    if (d.first_hex >= 0 && hx == d.first_hex) continue;
                    int dist = terrain_distance(s.terrain[hx], p.home_terrain);
                    if (dist >= 1 && dist < best_dist) {
                        best_dist = dist;
                        best_hex = hx;
                        if (dist <= d.count) break;
                    }
                }
            }
            if (best_hex >= 0) m.a = static_cast<int8_t>(best_hex);
            else m.flags = MVF_SKIP;
        } else {
            FastMove legals[64];
            int nl = get_legal_moves(s, p_seat, legals, 64);
            if (nl == 0) break;
            m = legals[0];
        }
        apply_move_inplace(s, p_seat, m);
    }
    return s;
}

FastState project_passed_to_next_round(const FastState& state) {
    if (state.phase == PHASE_SCIENCE_BONUS || state.phase == PHASE_INCOME) {
        return fast_forward_to_actions(state);
    }
    if (state.phase != PHASE_ACTIONS || state.round < 1 || state.round >= LAST_ROUND) {
        return state;
    }
    FastState all_p = state;
    all_p.num_pending = 0;
    all_p.turn = {};
    auto has_in_next = [&](uint8_t st) {
        for (int i = 0; i < all_p.next_order_len; ++i) if (all_p.next_order[i] == st) return true;
        return false;
    };
    for (int i = 0; i < all_p.player_count; ++i) {
        uint8_t st = all_p.turn_order[i];
        if (!has_in_next(st)) all_p.next_order[all_p.next_order_len++] = st;
    }
    for (int i = 0; i < all_p.player_count; ++i) {
        if (!has_in_next(static_cast<uint8_t>(i))) all_p.next_order[all_p.next_order_len++] = static_cast<uint8_t>(i);
        all_p.players[i].passed = true;
    }
    auto_advance(all_p);
    return fast_forward_to_actions(all_p);
}

// ---------------- 512 维价值编码 (schema.ts encodeValue512) ----------------

bool encode_value_512(const FastState& raw_state, uint8_t seat, float* out_512, int& out_round, float& out_vp) {
    FastState s = (raw_state.phase == PHASE_SCIENCE_BONUS || raw_state.phase == PHASE_INCOME)
        ? fast_forward_to_actions(raw_state)
        : raw_state;
    if (!s.players_ready || s.round < 1 || s.round > LAST_ROUND || s.phase == PHASE_SETUP || s.phase == PHASE_ENDED) {
        return false;
    }
    std::memset(out_512, 0, sizeof(float) * 512);
    bool is_exp = (s.flags & FLAG_EXPANSION) != 0;

    encode_aoi_value_392_internal(s, seat, is_exp, out_512, out_round, out_vp);
    if (!is_exp) return true;

    // 覆盖 idx 30? 等等！检查 encode.ts 中 me.area / 18 与 me.size / 12 的真实下标！
    // 仔细数 encode.ts position() 开头数组元素个数：
    // 0: r/6
    // 1: p.tools/6
    // 2: p.coins/12
    // 3: p.sch/3
    // 4,5,6: p.magic (3)
    // 7: sum(p.magic)/8
    // 8,9,10,11: p.books (4)
    // 12: sum(p.books)/5
    // 13: p.keys/3
    // 14: p.sail/3
    // 15: p.terraform/2
    // 16: p.annex/2
    // 17: s.deployed[i]/5
    // 18: p.cities.length/3
    // 19: p.skills.length/5
    // 20: p.inv.length/3
    // 21: Number(hasPalace)
    // 22,23,24,25: levels (4)
    // 26: min(levels)/7
    // 27: max(levels)/10
    // 28: sum(levels)/32
    // 29: levels>=9 / 3
    // 30: me.area / 18
    // 31: me.size / 12
    // 注意！在 schema.ts line 128-129 中写的是 buf[24] = myAreaPrize / 18; buf[25] = mySize / 12; —— 与 schema.ts 保持逐位完全一致！
    int areas[MAX_PLAYERS] = {};
    for (int i = 0; i < s.player_count; ++i) areas[i] = largest_area(s, static_cast<uint8_t>(i));
    int my_size = areas[seat];
    int my_area_prize = 0;
    if (my_size > 0) {
        int higher = 0, tied = 0;
        for (int i = 0; i < s.player_count; ++i) {
            if (areas[i] > my_size) higher++;
            else if (areas[i] == my_size) tied++;
        }
        static constexpr int PRIZES[3] = {18, 12, 6};
        int psum = 0;
        for (int k = higher; k < std::min(3, higher + tied); ++k) psum += PRIZES[k];
        my_area_prize = psum / tied;
    }
    out_512[24] = static_cast<float>(my_area_prize / 18.0);
    out_512[25] = static_cast<float>(my_size / 12.0);

    // ---------------- 后 120 维 [392..511] ----------------
    int idx = 392;
    auto put = [&](double v) { out_512[idx++] = clamp_f(v); };

    const FastPlayer& p = s.players[seat];
    int r = s.round;
    int rounds_left = std::max(0, LAST_ROUND - r);

    // A. [392..404] (13)
    put(1.0);
    for (int fid = 12; fid < 18; ++fid) put(p.faction == fid ? 1.0 : 0.0);
    for (int fid = 12; fid < 18; ++fid) {
        bool opp_has = false;
        for (int op = 0; op < s.player_count; ++op) {
            if (op != seat && s.players[op].faction == fid) { opp_has = true; break; }
        }
        put(opp_has ? 1.0 : 0.0);
    }

    // B. [405..416] (12)
    int built_pal = active_palace(p);
    for (int pid = 18; pid <= 20; ++pid) put((built_pal == 0 && p.palace_tile == pid) ? 1.0 : 0.0);
    for (int pid = 18; pid <= 20; ++pid) put(built_pal == pid ? 1.0 : 0.0);
    for (int bid = 10; bid <= 12; ++bid) put(p.bonus_tile == bid ? 1.0 : 0.0);
    for (int bid = 10; bid <= 12; ++bid) {
        int found_coins = -1;
        for (int i = 0; i < s.board.num_bonus_tiles; ++i) {
            if (s.board.bonus_tiles[i].id == bid) { found_coins = s.board.bonus_tiles[i].coins; break; }
        }
        put(found_coins >= 0 ? (1.0 + found_coins * 0.25) / 2.5 : 0.0);
    }

    // C. [417..437] (21)
    for (uint8_t cid = 12; cid <= 16; ++cid) put(player_has_comp(p, cid) ? 1.0 : 0.0);
    for (uint8_t cid = 12; cid <= 16; ++cid) put((s.board.comp_left[cid] > 0 && !player_has_comp(p, cid)) ? 1.0 : 0.0);
    for (uint8_t cid = 12; cid <= 16; ++cid) {
        bool is_out = false;
        for (int i = 0; i < s.board.num_comp_out; ++i) if (s.board.comp_out[i] == cid) { is_out = true; break; }
        put(is_out ? 1.0 : 0.0);
    }
    for (uint8_t iid = 18; iid <= 20; ++iid) put(player_has_innov(p, iid) ? 1.0 : 0.0);
    for (uint8_t iid = 18; iid <= 20; ++iid) {
        bool avail = false;
        for (int i = 0; i < s.board.num_innov_display; ++i) {
            if (s.board.innov_display[i].tile == iid && s.board.innov_display[i].taken_by < 0) { avail = true; break; }
        }
        put(avail ? 1.0 : 0.0);
    }

    // D. [438..447] (10)
    for (uint8_t ba = 6; ba <= 8; ++ba) {
        bool on_b = (s.board.book_actions[0] == ba || s.board.book_actions[1] == ba || s.board.book_actions[2] == ba);
        put(on_b ? 1.0 : 0.0);
    }
    for (uint8_t ba = 6; ba <= 8; ++ba) {
        bool on_b = (s.board.book_actions[0] == ba || s.board.book_actions[1] == ba || s.board.book_actions[2] == ba);
        bool used = ((s.board.book_used_mask >> ba) & 1u) != 0;
        put((on_b && !used) ? 1.0 : 0.0);
    }
    int my_ct_unlock = 0;
    for (int i = 0; i < p.num_city_tiles; ++i) if (p.city_tiles[i] == CT_UNLOCK) my_ct_unlock++;
    put(my_ct_unlock / 2.0);
    put(s.board.city_tiles_left[CT_UNLOCK] / 3.0);

    int own_br_cnt = 0;
    bool has_white_br = false;
    for (int i = 0; i < s.num_bridges; ++i) {
        if (s.bridges[i].owner == seat) {
            own_br_cnt++;
            if (s.bridges[i].neutral) has_white_br = true;
        }
    }
    int br_city_pwr = player_has_innov(p, INNOV_PONTE_VECCHIO) ? 1 : 0;
    put(has_white_br ? 1.0 : 0.0);
    put((br_city_pwr * own_br_cnt) / 4.0);

    // E. [448..467] (20)
    int my_chr_cnt = s.seat_chrono[seat].count();
    int opp_chr_cnt = 0;
    int total_sp_res = 0;
    int zero_sp_chr = 0;
    Bit81 mc = s.seat_chrono[seat];
    while (mc.any()) {
        int hx = mc.pop_lsb();
        int d = terrain_distance(s.terrain[hx], p.home_terrain);
        total_sp_res += d;
        if (d == 0) zero_sp_chr++;
    }
    int area_no_chr = my_size;
    if (my_chr_cnt > 0 && s.seat_struct[seat].any()) {
        FastState tmp_s = s;
        tmp_s.seat_chrono[seat] = {};
        for (int hx = 0; hx < NUM_LAND; ++hx) if (tmp_s.chrono_owner[hx] == seat) tmp_s.chrono_owner[hx] = -1;
        area_no_chr = largest_area(tmp_s, seat);
    }
    int chr_area_gain = std::max(0, my_size - area_no_chr);

    int opp_block_near = 0;
    int opp_block_home = 0;
    Bit81 my_reach = compute_reach_mask(s, seat);
    for (int op = 0; op < s.player_count; ++op) {
        if (op == seat) continue;
        opp_chr_cnt += s.seat_chrono[op].count();
        Bit81 oc = s.seat_chrono[op];
        while (oc.any()) {
            int ohx = oc.pop_lsb();
            if (my_reach.test(ohx)) {
                int d = terrain_distance(s.terrain[ohx], p.home_terrain);
                if (d <= 1) opp_block_near++;
                if (d == 0) opp_block_home++;
            }
        }
    }
    int chr_left = CHRONO_TOTAL - (my_chr_cnt + opp_chr_cnt);
    bool has_chr_src = (p.bonus_tile == BON_TIME_TRAVEL) && (((p.specials_used_mask >> (static_cast<int>(SPEC_BONUS_BASE) + static_cast<int>(BON_TIME_TRAVEL))) & 1u) == 0);
    bool can_place_chr = (chr_left > 0 && p.scholars_in_supply > 0);
    int sp_rate = tools_per_spade(p);

    put(my_chr_cnt / 3.0);
    put(my_chr_cnt > 0 ? 1.0 : 0.0);
    put((my_chr_cnt * 5.0) / 15.0);
    put((r == LAST_ROUND && p.passed) ? (my_chr_cnt * 5.0) / 15.0 : 0.0);
    put(zero_sp_chr / 2.0);
    put(total_sp_res / 6.0);
    put((total_sp_res * sp_rate) / 15.0);
    put(my_chr_cnt > 0 ? std::min(1.0, static_cast<double>(p.tools) / std::max(1, total_sp_res * sp_rate)) : 1.0);
    put((my_chr_cnt * (7 - r)) / 12.0);
    put(chr_area_gain / 6.0);
    put(opp_chr_cnt / 4.0);
    put(opp_block_near / 3.0);
    put(opp_block_home / 2.0);
    put(chr_left / 9.0);
    put(p.scholars_in_supply / 7.0);
    put(has_chr_src ? 1.0 : 0.0);
    put((has_chr_src && can_place_chr) ? 1.0 : 0.0);
    put(p.buildings_left[STRUCT_WORKSHOP] / 9.0);
    put((my_chr_cnt > 0 && p.buildings_left[STRUCT_WORKSHOP] == 0) ? 1.0 : 0.0);
    put(count_area_components(s, seat) / 4.0);

    // F. [468..481] (14)
    int tot_opp_unl = 0;
    int max_opp_unl = 0;
    for (int op = 0; op < s.player_count; ++op) {
        if (op == seat) continue;
        tot_opp_unl += s.players[op].unlocks;
        if (s.players[op].unlocks > max_opp_unl) max_opp_unl = s.players[op].unlocks;
    }
    int unl_left = UNLOCKS_TOTAL - (p.unlocks + tot_opp_unl);
    int liq_pwr = p.power[2] + (p.power[1] / 2);
    int tot_books = p.books[0] + p.books[1] + p.books[2] + p.books[3];
    int used_pa_cnt = __builtin_popcount(s.board.power_used_mask);
    int used_ba_cnt = __builtin_popcount(s.board.book_used_mask);
    int used_sp_cnt = __builtin_popcount(p.specials_used_mask);

    bool pa_sp2 = ((s.board.power_used_mask >> PA_SPADE2) & 1u) != 0;
    bool pa_sp1 = ((s.board.power_used_mask >> PA_SPADE1) & 1u) != 0;
    bool pa_c7  = ((s.board.power_used_mask >> PA_COINS7) & 1u) != 0;
    bool pa_t2  = ((s.board.power_used_mask >> PA_TOOLS2) & 1u) != 0;

    bool can_re_sp = p.unlocks > 0 && ((pa_sp2 && liq_pwr >= 6) || (pa_sp1 && liq_pwr >= 4));
    bool can_re_ct = p.unlocks > 0 && ((pa_c7 || pa_t2) && liq_pwr >= 4);
    bool can_re_bk = p.unlocks > 0 && used_ba_cnt > 0 && tot_books >= 1;
    bool can_re_own = p.unlocks > 0 && used_sp_cnt > 0;

    put(p.unlocks / 3.0);
    put(p.unlocks > 0 ? 1.0 : 0.0);
    put(p.unlocks >= 2 ? 1.0 : 0.0);
    put(tot_opp_unl / 6.0);
    put(max_opp_unl / 3.0);
    put(unl_left / 9.0);
    put((s.turn.active && s.turn.seat == seat && s.turn.unlock_used) ? 1.0 : 0.0);
    put(used_pa_cnt / 6.0);
    put(used_ba_cnt / 3.0);
    put(used_sp_cnt / 3.0);
    put(can_re_sp ? 1.0 : 0.0);
    put(can_re_ct ? 1.0 : 0.0);
    put(can_re_bk ? 1.0 : 0.0);
    put(can_re_own ? 1.0 : 0.0);

    // G. [482..501] (20)
    for (int slot = 0; slot < 3; ++slot) {
        int8_t ft = p.has_futurist ? p.futurist_income[slot] : FINC_NONE;
        put(ft == FINC_TOOLS ? 1.0 : 0.0);
        put(ft == FINC_BOOKS ? 1.0 : 0.0);
    }
    for (int slot = 0; slot < 3; ++slot) {
        put((p.has_futurist && p.futurist_income[slot] == FINC_UNLOCK) ? 1.0 : 0.0);
    }
    put(!p.has_futurist ? 0.0 : (p.futurist_p30 == FP30_COINS ? 1.0 : (p.futurist_p30 == FP30_CHRONO ? -1.0 : 0.0)));
    put((p.has_futurist && p.futurist_p30 != FP30_NONE) ? std::max(0, 30 - static_cast<int>(p.vp)) / 10.0 : 0.0);
    put(!p.has_futurist ? 0.0 : (p.futurist_p40 == FP40_TOOLS ? 1.0 : (p.futurist_p40 == FP40_LEVELS ? -1.0 : 0.0)));

    int lib_cnt = __builtin_popcount(p.libellas_mask);
    for (int lt = 0; lt < 4; ++lt) put(((p.libellas_mask >> lt) & 1u) ? 1.0 : 0.0);
    int sch_left_upg = p.buildings_left[STRUCT_SCHOOL] + p.buildings_left[STRUCT_UNIVERSITY];
    put(std::min(lib_cnt, sch_left_upg) / 4.0);

    put(p.faction == FAC_RIVERGUARDS ? own_br_cnt / 3.0 : 0.0);
    put(p.faction == FAC_ARISTOCRATS ? (p.buildings_left[STRUCT_PALACE] + p.buildings_left[STRUCT_UNIVERSITY]) / 2.0 : 0.0);
    put(p.faction == FAC_MECHAS ? std::min(3, tot_books) / 3.0 : 0.0);

    // H. [502..511] (10)
    ResourceBundle true_inc = compute_player_income(s, seat);
    double true_inc_val = true_inc.coins + true_inc.tools * 2.0 + true_inc.power * 0.5
        + true_inc.scholars * 3.5 + true_inc.gray_books * 2.5 + true_inc.vp * 1.2;
    put((true_inc_val * rounds_left) / 80.0);

    int my_ws = 0, my_gd = 0, tot_b_pwr = 0;
    Bit81 sm = s.seat_struct[seat];
    while (sm.any()) {
        int hx = sm.pop_lsb();
        if (s.struct_type[hx] == STRUCT_WORKSHOP) my_ws++;
        else if (s.struct_type[hx] == STRUCT_GUILD) my_gd++;
        tot_b_pwr += hex_structure_power(s, hx);
    }
    int exp_pass_vp = (built_pal == 19 ? 3 * p.num_city_tiles : 0)
        + (p.bonus_tile == BON_BRIDGE_PASS ? 3 * own_br_cnt : 0)
        + (p.bonus_tile == BON_WORKSHOP_PASS ? my_ws : 0);
    put(exp_pass_vp / 15.0);

    int largest_cluster = 0;
    if (s.seat_struct[seat].any()) {
        Bit81 vis{};
        Bit81 it = s.seat_struct[seat];
        while (it.any()) {
            int st = it.pop_lsb();
            if (vis.test(st)) continue;
            int sz = 0;
            Bit81 fr = Bit81::single(st);
            vis.set(st);
            while (fr.any()) {
                int cur = fr.pop_lsb();
                sz++;
                Bit81 nbs = (G_TOPO.adj_land[cur] | seat_bridge_neighbors(s, seat, cur)) & s.seat_struct[seat] & (~vis);
                vis |= nbs;
                fr |= nbs;
            }
            if (sz > largest_cluster) largest_cluster = sz;
        }
    }
    int metro_vp = largest_cluster >= 8 ? 24 : (largest_cluster == 7 ? 18 : (largest_cluster == 6 ? 12 : 0));
    put(largest_cluster / 10.0);
    put(metro_vp / 24.0);
    put(tot_b_pwr / 24.0);

    int tot_sci = p.science[0] + p.science[1] + p.science[2] + p.science[3];
    put(built_pal == 18 ? (48.0 - tot_sci) / 36.0 : 0.0);
    bool ag_avail = player_has_comp(p, COMP_ACTION_GUILD_VP_COINS) && (((p.specials_used_mask >> SPEC_COMP_GUILD_VP) & 1u) == 0);
    put(ag_avail ? my_gd / 4.0 : 0.0);

    auto eval_future_fit = [&](int tr) -> double {
        if (tr > LAST_ROUND) return 0.0;
        uint8_t rsid = s.board.round_scores[tr - 1];
        const auto& at = AOI_TILES[rsid];
        double fit = 0.0;
        if (at.ev == 0 || at.ev == 4) fit = p.buildings_left[STRUCT_WORKSHOP] / 9.0;
        else if (at.ev == 1) fit = (my_ws > 0 && p.buildings_left[STRUCT_GUILD] > 0) ? std::min(1.0, my_ws / 3.0) : 0.0;
        else if (at.ev == 2) fit = (my_gd > 0 && p.buildings_left[STRUCT_SCHOOL] > 0) ? std::min(1.0, my_gd / 2.0) : 0.0;
        else if (at.ev == 3) fit = (p.buildings_left[STRUCT_PALACE] + p.buildings_left[STRUCT_UNIVERSITY]) / 2.0;
        else if (at.ev == 6) fit = compute_city_progress(s, seat);
        else if (at.ev == 8) fit = std::min(1.0, tot_books / 5.0) * (p.num_innovations < 3 ? 1.0 : 0.0);
        else if (at.ev == 5) fit = (p.scholars + true_inc.scholars) / 3.0;
        else if (at.ev == 7) fit = (5.0 - p.sailing - p.terraforming) / 5.0;
        if (tr == LAST_ROUND) {
            uint8_t frs = s.board.final_round_score;
            if (frs == FRS_GUILD && my_ws > 0) fit += 0.3;
            else if (frs == FRS_SCHOOL && my_gd > 0) fit += 0.3;
            else if ((frs == FRS_WORKSHOP || frs == FRS_BORDER_WORKSHOP) && p.buildings_left[STRUCT_WORKSHOP] > 0) fit += 0.3;
        }
        return fit * (at.pts / 5.0);
    };
    put(eval_future_fit(r + 1));
    put(eval_future_fit(r + 2));

    double next_sci_b = 0.0;
    if (r < LAST_ROUND) {
        int sb_sp = 0;
        ResourceBundle sb = compute_round_science_bonus(s, seat, r, sb_sp);
        next_sci_b = (sb.coins + sb.tools * 2.0 + sb.power * 0.5 + sb.scholars * 3.5 + sb_sp * 2.5) / 12.0;
    }
    put(next_sci_b);

    return true;
}

// ---------------- 96 维坐标无关动作增量先验编码 (schema.ts encodeActionPrior96) ----------------

void encode_action_prior_96(
    const FastState& before,
    uint8_t seat,
    const FastMove& action,
    const FastState& after,
    bool used_unlock,
    bool used_convert,
    float* out_96
) {
    std::memset(out_96, 0, sizeof(float) * 96);
    int idx = 0;
    auto put = [&](double v) { out_96[idx++] = clamp_f(v); };

    const FastPlayer& p0 = before.players[seat];
    const FastPlayer& p1 = after.players[seat];
    int r = std::max(1, std::min(LAST_ROUND, static_cast<int>(before.round ? before.round : 1)));

    // 1. [0..7] (8)
    int active_pl = 0;
    for (int i = 0; i < before.player_count; ++i) if (!before.players[i].passed) active_pl++;
    put(r / 6.0);
    put((LAST_ROUND - r) / 6.0);
    put(active_pl / std::max(1.0, static_cast<double>(before.player_count)));
    put(used_unlock ? 1.0 : 0.0);
    put(used_convert ? 1.0 : 0.0);
    put(before.num_pending > 0 ? 1.0 : 0.0);
    put((before.flags & FLAG_EXPANSION) ? 1.0 : 0.0);
    put(p0.unlocks / 3.0);

    // 2. [8..35] (28)
    MoveKind mk = action.kind;
    put((mk == MV_TERRAFORM_BUILD && (action.flags & MVF_BUILD)) ? 1.0 : 0.0);
    put((mk == MV_TERRAFORM_BUILD && !(action.flags & MVF_BUILD)) ? 1.0 : 0.0);
    put((mk == MV_TERRAFORM_BUILD && (action.flags & MVF_FLIGHT)) ? 1.0 : 0.0);
    put((mk == MV_TERRAFORM_BUILD && (action.flags & MVF_TUNNEL)) ? 1.0 : 0.0);
    put((mk == MV_UPGRADE && action.b == STRUCT_GUILD) ? 1.0 : 0.0);
    put((mk == MV_UPGRADE && action.b == STRUCT_SCHOOL) ? 1.0 : 0.0);
    put((mk == MV_UPGRADE && action.b == STRUCT_PALACE) ? 1.0 : 0.0);
    put((mk == MV_UPGRADE && action.b == STRUCT_UNIVERSITY) ? 1.0 : 0.0);
    put((mk == MV_ADVANCE_TRACK && action.a == 0) ? 1.0 : 0.0);
    put((mk == MV_ADVANCE_TRACK && action.a == 1) ? 1.0 : 0.0);
    put((mk == MV_SEND_SCHOLAR && action.b == 0) ? 1.0 : 0.0);
    put((mk == MV_SEND_SCHOLAR && action.b > 0 && action.b < 4) ? 1.0 : 0.0);
    put((mk == MV_SEND_SCHOLAR && action.b == 4) ? 1.0 : 0.0);
    for (int pa = 0; pa < 6; ++pa) put((mk == MV_POWER_ACTION && action.a == pa) ? 1.0 : 0.0);
    put(mk == MV_BOOK_ACTION ? 1.0 : 0.0);
    put((mk == MV_BOOK_ACTION && (action.a == BA_FREE_GUILD || action.a == BA_FREE_WORKSHOP || action.a == BA_SPADE3)) ? 1.0 : 0.0);
    put(mk == MV_DEVELOP_INNOVATION ? 1.0 : 0.0);
    put(mk == MV_SPECIAL_ACTION ? 1.0 : 0.0);
    put((mk == MV_SPECIAL_ACTION && action.a == SPEC_PALACE) ? 1.0 : 0.0);
    put((mk == MV_TOOL_BRIDGE || mk == MV_RIVER_CITY) ? 1.0 : 0.0);
    put(mk == MV_PLACE_ANNEX ? 1.0 : 0.0);
    put(mk == MV_PASS ? 1.0 : 0.0);
    put(mk == MV_DECIDE ? 1.0 : 0.0);

    // 3. 目标格局部几何 [36..51] (16)
    int target_hex = -1;
    if (mk == MV_TERRAFORM_BUILD || mk == MV_UPGRADE || mk == MV_PLACE_ANNEX || mk == MV_TOOL_BRIDGE) {
        target_hex = action.a;
    } else if (mk == MV_BOOK_ACTION && (action.flags & MVF_HAS_HEX)) {
        target_hex = action.b;
    } else if (mk == MV_SPECIAL_ACTION && (action.flags & MVF_HAS_HEX)) {
        target_hex = action.b;
    } else if (mk == MV_DECIDE && !(action.flags & MVF_SKIP)) {
        if (action.dec_kind == DEC_INITIAL_WORKSHOP || action.dec_kind == DEC_SPADES
            || action.dec_kind == DEC_NEUTRAL_BUILDING || action.dec_kind == DEC_PLACE_BUILDING
            || action.dec_kind == DEC_CHRONO || action.dec_kind == DEC_UPGRADE_WORKSHOP) {
            target_hex = action.a;
        }
    }

    if (target_hex >= 0 && target_hex < NUM_LAND) {
        bool is_riv = G_TOPO.riverside_mask.test(target_hex);
        bool is_brd = G_TOPO.border_mask.test(target_hex);
        int adj_own = 0, adj_opp = 0, adj_opp_pwr = 0, adj_emp_home = 0, adj_emp_1sp = 0;
        Bit81 nbs = G_TOPO.adj_land[target_hex];
        while (nbs.any()) {
            int nb = nbs.pop_lsb();
            if (before.struct_type[nb] != STRUCT_NONE) {
                if (before.struct_owner[nb] == seat) adj_own++;
                else {
                    adj_opp++;
                    adj_opp_pwr += hex_structure_power(before, nb);
                }
            } else if (before.chrono_owner[nb] < 0 || before.chrono_owner[nb] == seat) {
                int td = terrain_distance(before.terrain[nb], p0.home_terrain);
                if (td == 0) adj_emp_home++;
                else if (td == 1) adj_emp_1sp++;
            }
        }
        bool resolves_chr = (before.chrono_owner[target_hex] == seat && after.chrono_owner[target_hex] < 0);
        int dist_b = terrain_distance(before.terrain[target_hex], p0.home_terrain);
        put(1.0);
        put(is_riv ? 1.0 : 0.0);
        put(is_brd ? 1.0 : 0.0);
        put(dist_b / 3.0);
        put(adj_own / 4.0);
        put(adj_own > 0 ? 1.0 : 0.0);
        put(adj_opp / 4.0);
        put(adj_opp > 0 ? 1.0 : 0.0);
        put(adj_opp_pwr / 8.0);
        put(adj_emp_home / 3.0);
        put(adj_emp_1sp / 4.0);
        put(resolves_chr ? 1.0 : 0.0);
        put((is_riv && (p0.bonus_tile == BON_RIVER_WORKSHOP || p0.faction == FAC_NAVIGATORS)) ? 1.0 : 0.0);
        put((is_brd && player_has_comp(p0, COMP_BORDER_WORKSHOP_VP)) ? 1.0 : 0.0);
        put((after.city_id[target_hex] >= 0 && before.city_id[target_hex] < 0) ? 1.0 : 0.0);
        put((after.chrono_owner[target_hex] == seat && before.chrono_owner[target_hex] != seat) ? 1.0 : 0.0);
    } else {
        for (int k = 0; k < 16; ++k) put(0.0);
    }

    // 4. Δ(after - before) [52..79] (28)
    int b0_bk = p0.books[0] + p0.books[1] + p0.books[2] + p0.books[3];
    int b1_bk = p1.books[0] + p1.books[1] + p1.books[2] + p1.books[3];
    double pow0 = p0.power[2] + 0.5 * p0.power[1];
    double pow1 = p1.power[2] + 0.5 * p1.power[1];
    int sci0 = p0.science[0] + p0.science[1] + p0.science[2] + p0.science[3];
    int sci1 = p1.science[0] + p1.science[1] + p1.science[2] + p1.science[3];

    auto inc_val = [](const ResourceBundle& inc) {
        return inc.coins + inc.tools * 2.0 + inc.power * 0.5 + inc.scholars * 3.5 + inc.gray_books * 2.5 + inc.vp * 1.2;
    };
    double d_inc = inc_val(compute_player_income(after, seat)) - inc_val(compute_player_income(before, seat));
    int area0 = largest_area(before, seat);
    int area1 = largest_area(after, seat);
    double cp0 = compute_city_progress(before, seat);
    double cp1 = compute_city_progress(after, seat);

    put((p1.vp - p0.vp) / 12.0);
    put((p1.coins - p0.coins) / 10.0);
    put((p1.tools - p0.tools) / 6.0);
    put((static_cast<int>(p1.scholars) - static_cast<int>(p0.scholars)) / 3.0);
    put((b1_bk - b0_bk) / 4.0);
    put((pow1 - pow0) / 8.0);
    put((static_cast<int>(p1.unlocks) - static_cast<int>(p0.unlocks)) / 2.0);
    put((sci1 - sci0) / 4.0);
    put((static_cast<int>(p1.keys) - static_cast<int>(p0.keys)) / 2.0);
    put(static_cast<int>(p1.sailing) - static_cast<int>(p0.sailing));
    put(static_cast<int>(p1.terraforming) - static_cast<int>(p0.terraforming));
    put(d_inc / 8.0);
    put((d_inc * (LAST_ROUND - r)) / 24.0);
    put((area1 - area0) / 4.0);
    put(cp1 - cp0);
    put(static_cast<int>(p1.num_city_tiles) - static_cast<int>(p0.num_city_tiles));
    put(static_cast<int>(p1.num_innovations) - static_cast<int>(p0.num_innovations));
    put(static_cast<int>(p1.num_competencies) - static_cast<int>(p0.num_competencies));
    put((active_palace(p1) != 0 ? 1 : 0) - (active_palace(p0) != 0 ? 1 : 0));
    put((static_cast<int>(p0.buildings_left[STRUCT_WORKSHOP]) - static_cast<int>(p1.buildings_left[STRUCT_WORKSHOP])) / 2.0);
    put((static_cast<int>(p0.buildings_left[STRUCT_GUILD]) - static_cast<int>(p1.buildings_left[STRUCT_GUILD])) / 2.0);
    put((static_cast<int>(p0.buildings_left[STRUCT_SCHOOL]) - static_cast<int>(p1.buildings_left[STRUCT_SCHOOL])) / 2.0);
    put((p1.passed && !p0.passed) ? 1.0 : 0.0);

    int pass_ord_idx = -1;
    for (int i = 0; i < after.next_order_len; ++i) if (after.next_order[i] == seat) { pass_ord_idx = i; break; }
    put((p1.passed && pass_ord_idx >= 0) ? (4.0 - pass_ord_idx) / 4.0 : 0.0);

    int pass_tile_coins = 0;
    if (mk == MV_PASS && action.a != BON_NONE) {
        for (int i = 0; i < before.board.num_bonus_tiles; ++i) {
            if (before.board.bonus_tiles[i].id == action.a) { pass_tile_coins = before.board.bonus_tiles[i].coins; break; }
        }
    }
    put(pass_tile_coins / 4.0);

    int s9_0 = 0, s9_1 = 0, s12_0 = 0, s12_1 = 0;
    for (int d = 0; d < 4; ++d) {
        if (p0.science[d] >= 9) s9_0++;
        if (p1.science[d] >= 9) s9_1++;
        if (p0.science[d] >= 12) s12_0++;
        if (p1.science[d] >= 12) s12_1++;
    }
    put(s9_1 - s9_0);
    put(s12_1 - s12_0);
    double active_res = p0.coins * 0.4 + p0.tools * 1.2 + p0.scholars * 2.0 + b0_bk * 1.5 + pow0 * 0.4;
    put(mk == MV_PASS ? active_res / 25.0 : 0.0);

    // 5. 竞争紧迫度 [80..95] (16)
    int act_opps = 0, opp_p4 = 0, opp_p6 = 0, opp_b2 = 0, opp_b5 = 0, opp_sch = 0;
    for (int op = 0; op < before.player_count; ++op) {
        if (op == seat || before.players[op].passed) continue;
        act_opps++;
        const FastPlayer& q = before.players[op];
        int lp = q.power[2] + (q.power[1] / 2);
        int qb = q.books[0] + q.books[1] + q.books[2] + q.books[3];
        if (lp >= 4) opp_p4++;
        if (lp >= 6) opp_p6++;
        if (qb >= 2) opp_b2++;
        if (qb >= 5) opp_b5++;
        if (q.scholars >= 1) opp_sch++;
    }
    bool is_shared = (mk == MV_POWER_ACTION || mk == MV_BOOK_ACTION || mk == MV_DEVELOP_INNOVATION || (mk == MV_SEND_SCHOLAR && action.b == 0));
    put(act_opps / 3.0);
    put(is_shared ? 1.0 : 0.0);
    put(mk == MV_POWER_ACTION ? opp_p4 / 3.0 : 0.0);
    put((mk == MV_POWER_ACTION && action.a == PA_SPADE2) ? opp_p6 / 3.0 : 0.0);
    put(mk == MV_BOOK_ACTION ? opp_b2 / 3.0 : 0.0);
    put(mk == MV_DEVELOP_INNOVATION ? opp_b5 / 3.0 : 0.0);
    put((mk == MV_SEND_SCHOLAR && action.b == 0) ? opp_sch / 3.0 : 0.0);

    uint8_t cur_rs = before.board.round_scores[r - 1];
    put(AOI_TILES[cur_rs].pts / 5.0);

    FinalBreakdown now_sc[MAX_PLAYERS];
    compute_final_scores(before, now_sc);
    put(now_sc[seat].total / 120.0);
    put(p0.coins / 15.0);
    put(p0.tools / 8.0);
    put(p0.scholars / 4.0);
    put(b0_bk / 6.0);
    put(pow0 / 12.0);
    put(area0 / 14.0);
    put(cp0);
}

// ---------------- 232 维开局轮抽与未来人摆法特征 (draftFeatures.ts + schema.ts) ----------------

void encode_draft_exp_232(const FastState& state, uint8_t seat, const FastMove& move, float* out_232) {
    std::memset(out_232, 0, sizeof(float) * 232);
    int idx = 0;
    auto put = [&](double v) { out_232[idx++] = clamp_f(v); };

    int n_players = state.player_count;
    bool has_dr = state.board.has_draft;
    const FastDraft& dr = state.board.draft;

    int fac = -1, plan = -1, pal = 0, bon = -1;
    if (has_dr) {
        fac = dr.picks[seat].faction;
        plan = dr.picks[seat].planning;
        pal = dr.picks[seat].palace_tile;
        bon = dr.picks[seat].bonus_tile;
    }
    if (state.players_ready) {
        const FastPlayer& p = state.players[seat];
        if (fac < 0) fac = p.faction;
        if (plan < 0) plan = p.home_terrain;
        if (pal == 0) pal = p.palace_tile;
        if (bon < 0) bon = p.bonus_tile;
    }

    int picked_cat = 4; // 0=fac, 1=plan, 2=pal, 3=bon, 4=set
    bool is_fut_setup = false;
    int8_t fut_inc[3] = {-1, -1, -1};
    int8_t fut_30 = -1, fut_40 = -1;

    if (move.kind == MV_DECIDE) {
        if (move.dec_kind == DEC_DRAFT_PICK) {
            if (move.b == DCAT_FACTION) { picked_cat = 0; fac = move.aux; }
            else if (move.b == DCAT_PLANNING) { picked_cat = 1; plan = move.aux; }
            else if (move.b == DCAT_PALACE) { picked_cat = 2; pal = move.aux; }
            else if (move.b == DCAT_BONUS) { picked_cat = 3; bon = move.aux; }
        } else if (move.dec_kind == DEC_PICK_SET) {
            picked_cat = 4;
            const auto& st = state.board.setup_sets[move.aux];
            fac = st.faction;
            plan = st.planning;
            bon = st.bonus_tile;
        } else if (move.dec_kind == DEC_PALACE_TILE) {
            picked_cat = 2;
            pal = move.aux;
        } else if (move.dec_kind == DEC_FUTURIST_SETUP) {
            is_fut_setup = true;
            fut_inc[0] = static_cast<int8_t>(move.books[0]);
            fut_inc[1] = static_cast<int8_t>(move.books[1]);
            fut_inc[2] = static_cast<int8_t>(move.books[2]);
            fut_30 = move.a;
            fut_40 = move.b;
        }
    }

    int bon_coins = 0;
    if (bon >= 0) {
        for (int i = 0; i < state.board.num_bonus_tiles; ++i) {
            if (state.board.bonus_tiles[i].id == bon) { bon_coins = state.board.bonus_tiles[i].coins; break; }
        }
    }

    // 1. [0..15] (16)
    int total_picked = 0;
    if (has_dr) {
        for (int i = 0; i < n_players; ++i) {
            const auto& pk = dr.picks[i];
            if (pk.faction >= 0) total_picked++;
            if (pk.planning >= 0) total_picked++;
            if (pk.palace_tile > 0) total_picked++;
            if (pk.bonus_tile >= 0) total_picked++;
        }
    }
    put(total_picked / std::max(1.0, n_players * 4.0));
    put(seat / std::max(1.0, n_players - 1.0));
    put(n_players / 5.0);
    put(state.phase == PHASE_SETUP ? 1.0 : 0.0);
    put(picked_cat == 0 ? 1.0 : 0.0);
    put(picked_cat == 1 ? 1.0 : 0.0);
    put(picked_cat == 2 ? 1.0 : 0.0);
    put(picked_cat == 3 ? 1.0 : 0.0);
    put(picked_cat == 4 ? 1.0 : 0.0);
    put(fac >= 0 ? 1.0 : 0.0);
    put(plan >= 0 ? 1.0 : 0.0);
    put(pal > 0 ? 1.0 : 0.0);
    put(bon >= 0 ? 1.0 : 0.0);
    put((has_dr && dr.picks[seat].faction >= 0) ? 1.0 : 0.0);
    put((has_dr && dr.picks[seat].planning >= 0) ? 1.0 : 0.0);
    put((has_dr && dr.picks[seat].palace_tile > 0) ? 1.0 : 0.0);

    // 2. 6 轮计分板 × 7 + 终局 4 = 46 维 [16..61]
    for (int r = 0; r < 6; ++r) {
        uint8_t rsid = state.board.round_scores[r];
        const auto& t = AOI_TILES[rsid];
        put(t.ev == 0 ? t.pts / 5.0 : 0.0); // workshop
        put(t.ev == 1 ? t.pts / 5.0 : 0.0); // guild
        put(t.ev == 2 ? t.pts / 5.0 : 0.0); // school
        put(t.ev == 3 ? t.pts / 5.0 : 0.0); // bigBuilding
        put(t.ev == 4 ? t.pts / 5.0 : 0.0); // spade
        put(t.ev == 7 ? t.pts / 5.0 : 0.0); // track (note: base roundScores have no "scholar" action)
        put((t.disc + 1.0) / 4.0);
    }
    for (int fid = 0; fid < 4; ++fid) put(state.board.final_round_score == fid ? 1.0 : 0.0);

    // 3. 书本行动 (6) + 创新板 (18) + 能力板 (12) = 36 维 [62..97]
    for (int ba = 0; ba < 6; ++ba) {
        bool on_b = (state.board.book_actions[0] == ba || state.board.book_actions[1] == ba || state.board.book_actions[2] == ba);
        put(on_b ? 1.0 : 0.0);
    }
    for (int iid = 0; iid < 18; ++iid) {
        bool on_b = false;
        for (int i = 0; i < state.board.num_innov_display; ++i) if (state.board.innov_display[i].tile == iid) { on_b = true; break; }
        put(on_b ? 1.0 : 0.0);
    }
    for (int cid = 0; cid < 12; ++cid) {
        bool on_b = false;
        for (int d = 0; d < 4; ++d) for (int r = 0; r < 3; ++r) if (state.board.comp_grid[d][r] == cid) on_b = true;
        put(on_b ? 1.0 : 0.0);
    }

    // 4.1 派系 ID (13) + 连续属性 (9) = 22 [98..119]
    bool fac_off = (fac >= 0 && fac < 12);
    for (int fid = 0; fid < 12; ++fid) put((fac_off && fac == fid) ? 1.0 : 0.0);
    put((fac >= 0 && !fac_off) ? 1.0 : 0.0);

    if (fac >= 0) {
        // 严格对齐 draftFeatures.ts lines 171-180 的默认回退值 (coins ?? 15, tools ?? 3, power ?? 7)
        static constexpr int F_START_SCI[18] = {4, 2, 2, 2, 0, 2, 2, 1, 3, 2, 2, 2, 2, 2, 2, 2, 0, 2};
        double fc = 15.0;
        double ft = (fac == FAC_GOBLINS || fac == FAC_PSYCHICS) ? 1.0 : 3.0;
        double fp_inc = (fac == FAC_ARISTOCRATS ? 4.0 : 7.0) + (fac == FAC_OMAR ? (2.0 + 2.0 * 0.5) * 1.5 : 0.0);
        put(fc / 20.0);
        put(ft / 6.0);
        put(fp_inc / 16.0);
        put(F_START_SCI[fac] / 4.0);
        put((fac == FAC_PHILOSOPHERS || fac == FAC_PSYCHICS) ? 1.0 : 0.0);
        put(fac == FAC_MOLES ? 1.0 : 0.0);
        put(fac == FAC_NAVIGATORS ? 1.0 : 0.0);
        put(fac == FAC_GOBLINS ? 1.0 : 0.0);
        put((fac == FAC_PHILOSOPHERS || fac == FAC_INVENTORS) ? 1.0 : 0.0);
    } else {
        for (int k = 0; k < 9; ++k) put(0.0);
    }

    // 4.2 规划板/地形 (7 + 5 = 12) [120..131]
    for (int pid = 0; pid < 7; ++pid) put(plan == pid ? 1.0 : 0.0);
    if (plan >= 0) {
        int home_cnt = 0, home_riv = 0, d1_cnt = 0;
        for (int hx = 0; hx < NUM_LAND; ++hx) {
            int d = terrain_distance(state.terrain[hx], static_cast<uint8_t>(plan));
            if (d == 0) {
                home_cnt++;
                if (G_TOPO.riverside_mask.test(hx)) home_riv++;
            } else if (d == 1) {
                d1_cnt++;
            }
        }
        // dispBonus: bundleValue(disp.start) - 21 + startSpades*2.5 + dispSci*2.5 + startSailing*3
        double bv_start = 15.0 + ((plan == TERR_WASTELAND ? 4 : 3) * 2.0)
            + (plan == TERR_SWAMP ? 3.5 : 0.0) + (plan == TERR_WASTELAND ? 2.5 : 0.0);
        double disp_bonus = (bv_start - 21.0)
            + (plan == TERR_DESERT ? 2.5 : 0.0)
            + (plan == TERR_FOREST ? 4 * 2.5 : 0.0)
            + (plan == TERR_LAKE ? 3.0 : 0.0);
        put(home_cnt / 14.0);
        put(home_cnt > 0 ? static_cast<double>(home_riv) / home_cnt : 0.0);
        put(d1_cnt / 24.0);
        put(disp_bonus / 10.0);
        put((plan == TERR_DESERT || plan == TERR_LAKE) ? 1.0 : 0.0);
    } else {
        for (int k = 0; k < 5; ++k) put(0.0);
    }

    // 4.3 宫殿 (18 + 5 = 23) [132..154]
    bool pal_off = (pal >= 1 && pal <= 17);
    for (int pid = 1; pid <= 17; ++pid) put((pal_off && pal == pid) ? 1.0 : 0.0);
    put((pal > 0 && !pal_off) ? 1.0 : 0.0);
    if (pal > 0) {
        ResourceBundle pinc{};
        switch (pal) {
            case 1: pinc.power = 5; break;
            case 3: case 4: case 17: pinc.power = 2; break;
            case 5: case 7: pinc.power = 4; break;
            case 6: case 16: case 19: pinc.power = 2; pinc.gray_books = 1; break;
            case 8: pinc.coins = 2; pinc.power = 2; pinc.tools = 1; break;
            case 9: pinc.scholars = 1; break;
            case 10: pinc.coins = 6; break;
            case 11: pinc.tools = 1; break;
            case 12: pinc.power = 8; break;
            case 14: case 15: pinc.power = 6; break;
            case 18: pinc.power = 4; pinc.scholars = 1; break;
            case 20: pinc.power = 4; pinc.coins = 4; break;
        }
        ResourceBundle pbon{};
        if (pal == 10) { pbon.power = 12; pbon.gray_books = 2; }
        else if (pal == 17) { pbon.vp = 10; }
        else if (pal == 20) { pbon.scholars = 1; }
        bool has_sp = (pal == 1 || pal == 2 || pal == 3 || pal == 4 || pal == 6 || pal == 13);
        bool has_ps = (pal == 7);
        bool has_geo = (pal == 8 || pal == 9 || pal == 14);
        put(bundle_value_est(pinc) / 10.0);
        put(bundle_value_est(pbon) / 12.0);
        put(has_sp ? 1.0 : 0.0);
        put(has_ps ? 1.0 : 0.0);
        put(has_geo ? 1.0 : 0.0);
    } else {
        for (int k = 0; k < 5; ++k) put(0.0);
    }

    // 4.4 奖励板 (11 + 5 = 16) [155..170]
    bool bon_off = (bon >= 0 && bon < 10);
    for (int bid = 0; bid < 10; ++bid) put((bon_off && bon == bid) ? 1.0 : 0.0);
    put((bon >= 0 && !bon_off) ? 1.0 : 0.0);
    if (bon >= 0) {
        ResourceBundle binc{};
        switch (bon) {
            case BON_SCHOLAR_SEND: binc.scholars = 1; break;
            case BON_GUILD_BUILD: binc.power = 3; break;
            case BON_BIG_BUILDINGS_PASS: binc.tools = 1; break;
            case BON_SPADE_ACTION: case BON_BRIDGE_ACTION: binc.gray_books = 1; break;
            case BON_LEVEL_ACTION: binc.tools = 2; break;
            case BON_SCHOOLS_PASS: binc.coins = 4; break;
            case BON_POWER4_COINS2: binc.power = 4; binc.coins = 2; break;
            case BON_COINS6: binc.coins = 6; break;
            case BON_TIME_TRAVEL: binc.power = 4; break;
            case BON_BRIDGE_PASS: binc.coins = 3; break;
        }
        bool b_sp = (bon == BON_SPADE_ACTION || bon == BON_BRIDGE_ACTION || bon == BON_LEVEL_ACTION || bon == BON_TIME_TRAVEL);
        bool b_ps = (bon == BON_BIG_BUILDINGS_PASS || bon == BON_SCHOOLS_PASS || bon == BON_WORKSHOP_PASS);
        bool b_ac = (bon == BON_RIVER_WORKSHOP || bon == BON_SCHOLAR_SEND || bon == BON_GUILD_BUILD);
        put(bundle_value_est(binc) / 10.0);
        put(b_sp ? 1.0 : 0.0);
        put(b_ps ? 1.0 : 0.0);
        put(b_ac ? 1.0 : 0.0);
        put(bon_coins / 4.0);
    } else {
        for (int k = 0; k < 5; ++k) put(0.0);
    }

    // 5. 剩余池与对手竞争 (9 维) [171..179]
    put(has_dr ? dr.num_faction / 6.0 : 0.0);
    put(has_dr ? dr.num_planning / 7.0 : 0.0);
    put(has_dr ? dr.num_palace / 6.0 : 0.0);
    put(has_dr ? dr.num_bonus / 8.0 : 0.0);

    int opp_d1 = 0, opp_d2 = 0, opp_pf = 0, opp_pp = 0, opp_pb = 0;
    if (has_dr) {
        for (int s_idx = 0; s_idx < n_players; ++s_idx) {
            if (s_idx == seat) continue;
            const auto& pk = dr.picks[s_idx];
            if (pk.faction >= 0) opp_pf++;
            if (pk.palace_tile > 0) opp_pp++;
            if (pk.bonus_tile >= 0) opp_pb++;
            if (plan >= 0 && pk.planning >= 0) {
                int td = terrain_distance(static_cast<uint8_t>(plan), static_cast<uint8_t>(pk.planning));
                if (td == 1) opp_d1++;
                else if (td == 2) opp_d2++;
            }
        }
    } else if (state.players_ready) {
        for (int s_idx = 0; s_idx < n_players; ++s_idx) {
            if (s_idx == seat) continue;
            if (plan >= 0) {
                int td = terrain_distance(static_cast<uint8_t>(plan), state.players[s_idx].home_terrain);
                if (td == 1) opp_d1++;
                else if (td == 2) opp_d2++;
            }
        }
    }
    put(opp_d1 / 2.0);
    put(opp_d2 / 2.0);
    put(opp_pf / std::max(1.0, n_players - 1.0));
    put(opp_pp / std::max(1.0, n_players - 1.0));
    put(opp_pb / std::max(1.0, n_players - 1.0));

    // ---------------- 扩展专属后 52 维 [180..231] ----------------
    put((state.flags & FLAG_EXPANSION) ? 1.0 : 0.0);
    for (int fid = 12; fid < 18; ++fid) put(fac == fid ? 1.0 : 0.0);
    for (int pid = 18; pid <= 20; ++pid) put(pal == pid ? 1.0 : 0.0);
    for (int bid = 10; bid <= 12; ++bid) put(bon == bid ? 1.0 : 0.0);

    for (uint8_t ba = 6; ba <= 8; ++ba) {
        bool on_b = (state.board.book_actions[0] == ba || state.board.book_actions[1] == ba || state.board.book_actions[2] == ba);
        put(on_b ? 1.0 : 0.0);
    }
    for (uint8_t iid = 18; iid <= 20; ++iid) {
        bool on_b = false;
        for (int i = 0; i < state.board.num_innov_display; ++i) if (state.board.innov_display[i].tile == iid) { on_b = true; break; }
        put(on_b ? 1.0 : 0.0);
    }
    for (uint8_t cid = 12; cid <= 16; ++cid) {
        bool on_b = false;
        for (int d = 0; d < 4; ++d) for (int r = 0; r < 3; ++r) if (state.board.comp_grid[d][r] == cid) on_b = true;
        put(on_b ? 1.0 : 0.0);
    }
    put(state.board.num_comp_out / 5.0);

    uint32_t opp_fac_m = 0;
    uint32_t opp_pal_m = 0;
    if (has_dr) {
        for (int s_idx = 0; s_idx < n_players; ++s_idx) {
            if (s_idx == seat) continue;
            if (dr.picks[s_idx].faction >= 0) opp_fac_m |= (1u << dr.picks[s_idx].faction);
            if (dr.picks[s_idx].palace_tile >= 1) opp_pal_m |= (1u << dr.picks[s_idx].palace_tile);
        }
    }
    for (int fid = 12; fid < 18; ++fid) put(((opp_fac_m >> fid) & 1u) ? 1.0 : 0.0);
    for (int pid = 18; pid <= 20; ++pid) put(((opp_pal_m >> pid) & 1u) ? 1.0 : 0.0);

    put(is_fut_setup ? 1.0 : 0.0);
    for (int slot = 0; slot < 3; ++slot) {
        put(fut_inc[slot] == FINC_TOOLS ? 1.0 : 0.0);
        put(fut_inc[slot] == FINC_BOOKS ? 1.0 : 0.0);
        put(fut_inc[slot] == FINC_UNLOCK ? 1.0 : 0.0);
    }
    put(fut_30 == FP30_COINS ? 1.0 : 0.0);
    put(fut_30 == FP30_CHRONO ? 1.0 : 0.0);
    put(fut_40 == FP40_TOOLS ? 1.0 : 0.0);
    put(fut_40 == FP40_LEVELS ? 1.0 : 0.0);

    uint8_t r2_ev = AOI_TILES[state.board.round_scores[1]].ev;
    bool r2_tool_act = (r2_ev == 0 || r2_ev == 1 || r2_ev == 4);
    bool has_free_ws_ba = (state.board.book_actions[0] == BA_FREE_WORKSHOP
        || state.board.book_actions[1] == BA_FREE_WORKSHOP
        || state.board.book_actions[2] == BA_FREE_WORKSHOP);
    put((is_fut_setup && fut_inc[0] == FINC_TOOLS && r2_tool_act) ? 1.0 : 0.0);
    put((is_fut_setup && fut_inc[0] == FINC_BOOKS && has_free_ws_ba) ? 1.0 : 0.0);
    put((is_fut_setup && fut_40 == FP40_LEVELS && pal == 18) ? 1.0 : 0.0);
    put((fac == FAC_RIVERGUARDS && bon == BON_BRIDGE_PASS) ? 1.0 : 0.0);
}

// ---------------- 80 维建筑与时间旅行落位特征 (placeFeatures.ts + schema.ts) ----------------

void encode_place_exp_80(const FastState& state, uint8_t seat, const FastMove& move, float* out_80) {
    std::memset(out_80, 0, sizeof(float) * 80);
    if (!state.players_ready || move.kind != MV_DECIDE || (move.flags & MVF_SKIP)) return;

    bool is_chrono = (move.dec_kind == DEC_CHRONO);
    int hex = -1;
    uint8_t structure = STRUCT_WORKSHOP;
    if (is_chrono) {
        hex = move.a;
        structure = STRUCT_WORKSHOP;
    } else if (move.dec_kind == DEC_INITIAL_WORKSHOP) {
        hex = move.a;
        structure = (move.b == STRUCT_TOWER) ? STRUCT_TOWER : STRUCT_WORKSHOP;
    } else if (move.dec_kind == DEC_PLACE_BUILDING) {
        hex = move.a;
        structure = state.pending[move.pending_idx].aux;
    } else {
        return;
    }
    if (hex < 0 || hex >= NUM_LAND) return;

    int idx = 0;
    auto put = [&](double v) { out_80[idx++] = clamp_f(v); };

    const FastPlayer& p = state.players[seat];
    int n_players = state.player_count;
    Bit81 own_mask = state.seat_struct[seat];
    Bit81 opp_mask = state.occ_mask & (~own_mask);
    int own_cnt = own_mask.count();
    int opp_cnt = opp_mask.count();

    // 1. [0..9] (10)
    put(state.phase == PHASE_SETUP ? 1.0 : 0.0);
    put(own_cnt / 3.0);
    put(own_cnt >= 1 ? 1.0 : 0.0);
    put(opp_cnt / std::max(1.0, (n_players - 1) * 2.0));
    put(n_players / 5.0);
    put(structure == STRUCT_WORKSHOP ? 1.0 : 0.0);
    put(structure == STRUCT_TOWER ? 1.0 : 0.0);
    put(structure == STRUCT_UNIVERSITY ? 1.0 : 0.0);
    put(structure == STRUCT_GUILD ? 1.0 : 0.0);
    put(state.round / 6.0);

    // 2. [10..23] (14)
    bool riverside = G_TOPO.riverside_mask.test(hex);
    bool is_border = G_TOPO.border_mask.test(hex);
    put(riverside ? 1.0 : 0.0);
    put(G_TOPO.river_nb_cnt[hex] / 4.0);
    put(is_border ? 1.0 : 0.0);
    put(G_TOPO.land_nb_cnt[hex] / 6.0);

    Bit81 br_nbs = seat_bridge_neighbors(state, seat, hex);
    Bit81 reach0 = G_TOPO.sail_reach[0][hex] | br_nbs; reach0.reset(hex);
    Bit81 reach1 = G_TOPO.sail_reach[1][hex] | br_nbs; reach1.reset(hex);
    Bit81 reach2 = G_TOPO.sail_reach[2][hex] | br_nbs; reach2.reset(hex);
    Bit81 reach3 = G_TOPO.sail_reach[3][hex] | br_nbs; reach3.reset(hex);

    put(reach0.count() / 6.0);
    put(reach1.count() / 16.0);
    put(reach2.count() / 28.0);
    put(reach3.count() / 40.5); // max(20, 81 * 0.5) = 40.5

    Bit81 empty_all = ~state.occ_mask;
    Bit81 empty0 = reach0 & empty_all;
    Bit81 empty1 = reach1 & empty_all;
    Bit81 empty2 = reach2 & empty_all;
    put(empty0.count() / 6.0);
    put(empty1.count() / 14.0);
    put(empty2.count() / 24.0);

    int home_in_1 = 0, home_in_2 = 0, riv_emp_1 = 0;
    {
        Bit81 t = empty1;
        while (t.any()) {
            int h = t.pop_lsb();
            if (state.terrain[h] == p.home_terrain) home_in_1++;
            if (G_TOPO.riverside_mask.test(h)) riv_emp_1++;
        }
        t = empty2;
        while (t.any()) {
            int h = t.pop_lsb();
            if (state.terrain[h] == p.home_terrain) home_in_2++;
        }
    }
    put(home_in_1 / 4.0);
    put(home_in_2 / 6.0);
    put(riv_emp_1 / 10.0);

    // 3. [24..33] (10)
    int sp0[4] = {}, sp1[4] = {};
    int best3[3] = {3, 3, 3};
    {
        Bit81 t = empty0;
        while (t.any()) sp0[terrain_distance(state.terrain[t.pop_lsb()], p.home_terrain)]++;
        t = empty1;
        while (t.any()) {
            int d = terrain_distance(state.terrain[t.pop_lsb()], p.home_terrain);
            sp1[d]++;
            if (d < best3[2]) {
                best3[2] = d;
                if (best3[2] < best3[1]) std::swap(best3[2], best3[1]);
                if (best3[1] < best3[0]) std::swap(best3[1], best3[0]);
            }
        }
    }
    put(sp0[0] / 3.0);
    put(sp0[1] / 4.0);
    put(sp0[2] / 4.0);
    put(sp0[3] / 3.0);
    put(sp1[0] / 4.0);
    put(sp1[1] / 6.0);
    put(sp1[2] / 6.0);
    put(sp1[3] / 4.0);
    int near3_sp = best3[0] + best3[1] + best3[2];
    put(near3_sp / 9.0);
    put((near3_sp * tools_per_spade(p)) / 27.0);

    // 4. [34..39] (6)
    if (own_cnt == 0) {
        put(0.0); put(0.0); put(0.0); put(0.0);
        put(empty1.count() / 14.0);
        put(0.0);
    } else {
        bool touch0 = (own_mask & reach0).any();
        bool touch1 = (own_mask & reach1).any();
        bool touch2 = (own_mask & reach2).any();

        Bit81 before_r1{};
        int min_gdist = 8;
        Bit81 t = own_mask;
        while (t.any()) {
            int oh = t.pop_lsb();
            before_r1 |= G_TOPO.sail_reach[1][oh] | seat_bridge_neighbors(state, seat, oh);
            if (G_TOPO.full_graph_dist[hex][oh] < min_gdist) min_gdist = G_TOPO.full_graph_dist[hex][oh];
        }
        Bit81 b_emp = before_r1 & empty_all;
        Bit81 a_emp = (before_r1 | reach1) & empty_all;
        a_emp.reset(hex);
        int net_new = a_emp.count() - b_emp.count();

        put(touch0 ? 1.0 : 0.0);
        put(touch1 ? 1.0 : 0.0);
        put(touch2 ? 1.0 : 0.0);
        put(min_gdist / 8.0);
        put(net_new / 14.0);
        put((!touch1 && touch2) ? 1.0 : 0.0);
    }

    // 5. [40..47] (8)
    int adj_opp_cnt = (opp_mask & reach0).count();
    int r1_opp_cnt = (opp_mask & (~reach0) & reach1).count();
    uint8_t adj_opp_seats = 0;
    {
        Bit81 t = opp_mask & reach0;
        while (t.any()) adj_opp_seats |= (1u << state.struct_owner[t.pop_lsb()]);
    }
    uint8_t opp_homes_mask = 0;
    for (int op = 0; op < n_players; ++op) {
        if (op != seat) opp_homes_mask |= (1u << state.players[op].home_terrain);
    }
    int adj_opp_home_emp = 0, r1_opp_home_emp = 0, opp_d1_emp0 = 0;
    {
        Bit81 t = empty0;
        while (t.any()) {
            int h = t.pop_lsb();
            uint8_t tr = state.terrain[h];
            if ((opp_homes_mask >> tr) & 1u) adj_opp_home_emp++;
            for (int op = 0; op < n_players; ++op) {
                if (op != seat && terrain_distance(tr, state.players[op].home_terrain) == 1) {
                    opp_d1_emp0++;
                    break;
                }
            }
        }
        t = empty1;
        while (t.any()) {
            if ((opp_homes_mask >> state.terrain[t.pop_lsb()]) & 1u) r1_opp_home_emp++;
        }
    }
    put(adj_opp_cnt / 3.0);
    put(adj_opp_cnt > 0 ? 1.0 : 0.0);
    put(__builtin_popcount(adj_opp_seats) / std::max(1.0, n_players - 1.0));
    put(r1_opp_cnt / 6.0);
    put(adj_opp_home_emp / 3.0);
    put(r1_opp_home_emp / 8.0);
    put(opp_d1_emp0 / 4.0);
    put((adj_opp_cnt == 0 && r1_opp_cnt == 0) ? 1.0 : 0.0);

    // 6. [48..67] (20)
    bool has_border_comp = false;
    for (int d = 0; d < 4; ++d) for (int r = 0; r < 3; ++r) {
        if (state.board.comp_grid[d][r] == COMP_BORDER_WORKSHOP_VP) has_border_comp = true;
    }
    uint8_t r1_ev = AOI_TILES[state.board.round_scores[0]].ev;
    uint8_t r2_ev = AOI_TILES[state.board.round_scores[1]].ev;

    put(((p.faction == FAC_NAVIGATORS || p.bonus_tile == BON_RIVER_WORKSHOP) && riverside) ? 1.0 : 0.0);
    put(p.faction == FAC_MOLES ? 1.0 : 0.0);
    put(p.palace_tile == 9 ? 1.0 : 0.0);
    put((p.palace_tile == 14 && riverside) ? 1.0 : 0.0);
    put((is_border && has_border_comp) ? 1.0 : 0.0);
    put((r1_ev == 1 && adj_opp_cnt > 0) ? 1.0 : 0.0);
    put((r1_ev == 0 || r1_ev == 4) ? 1.0 : 0.0);
    put((r2_ev == 1 || r2_ev == 2) ? 1.0 : 0.0);

    bool fac_off = (p.faction < 12);
    for (int fid = 0; fid < 12; ++fid) put((fac_off && p.faction == fid) ? 1.0 : 0.0);

    // ---------------- 扩展专属后 12 维 [68..79] ----------------
    int dist = terrain_distance(state.terrain[hex], p.home_terrain);
    int sail_eff = std::max(1, std::min(4, sailing_value(p)));
    Bit81 origins = state.seat_struct[seat] | state.seat_chrono[seat];
    Bit81 reach_bef{};
    {
        Bit81 t = origins;
        while (t.any()) {
            int oh = t.pop_lsb();
            reach_bef |= G_TOPO.sail_reach[sail_eff][oh] | seat_bridge_neighbors(state, seat, oh);
        }
    }
    Bit81 reach_aft = reach_bef | G_TOPO.sail_reach[sail_eff][hex] | seat_bridge_neighbors(state, seat, hex);
    Bit81 new_r = reach_aft & (~reach_bef) & empty_all;
    int new_home = 0;
    while (new_r.any()) {
        if (state.terrain[new_r.pop_lsb()] == p.home_terrain) new_home++;
    }

    put(is_chrono ? 1.0 : 0.0);
    put(dist / 3.0);
    put(dist == 0 ? 1.0 : 0.0);
    put(new_home / 4.0);
    put((p.faction == FAC_RIVERGUARDS && riverside) ? 1.0 : 0.0);
    put((LAST_ROUND - (state.round ? state.round : 1)) / 6.0);
    for (int fid = 12; fid < 18; ++fid) put(p.faction == fid ? 1.0 : 0.0);
}

} // namespace aoi
