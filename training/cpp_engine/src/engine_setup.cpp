#include "engine_internal.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <string>

namespace aoi::detail {

uint32_t seed_from_string(const char* str) {
    uint32_t h = 2166136261u;
    for (const unsigned char* p = reinterpret_cast<const unsigned char*>(str); *p != 0; ++p) {
        h ^= static_cast<uint32_t>(*p);
        h *= 16777619u;
    }
    return h;
}

double next_random(uint32_t& rng) {
    uint32_t next = rng + 0x6d2b79f5u;
    rng = next;
    uint32_t t = next;
    t = (t ^ (t >> 15)) * (t | 1u);
    t ^= t + ((t ^ (t >> 7)) * (t | 61u));
    uint32_t out = (t ^ (t >> 14));
    return static_cast<double>(out) / 4294967296.0;
}

int random_int(uint32_t& rng, int n) {
    double r = next_random(rng);
    return static_cast<int>(std::floor(r * static_cast<double>(n)));
}

void gain_power(uint8_t bowls[3], int n) {
    int gained = 0;
    while (gained < n) {
        if (bowls[0] > 0) { bowls[0]--; bowls[1]++; }
        else if (bowls[1] > 0) { bowls[1]--; bowls[2]++; }
        else break;
        gained++;
    }
}

bool spend_power(uint8_t bowls[3], int n) {
    if (n <= 0) return true;
    if (bowls[2] < n) return false;
    bowls[0] = static_cast<uint8_t>(bowls[0] + n);
    bowls[2] = static_cast<uint8_t>(bowls[2] - n);
    return true;
}

bool sacrifice_power(uint8_t bowls[3], int times) {
    if (times <= 0) return false;
    if (bowls[1] < times * 2) return false;
    bowls[1] = static_cast<uint8_t>(bowls[1] - times * 2);
    bowls[2] = static_cast<uint8_t>(bowls[2] + times);
    return true;
}

bool compute_leech_offer(int offered, const uint8_t bowls[3], int vp, int& out_power, int& out_vp_cost) {
    int pwr = std::min(offered, power_capacity(bowls));
    if (pwr <= 0) return false;
    int cost = std::max(0, pwr - 1);
    if (cost > vp) {
        cost = std::max(0, vp);
        pwr = std::min(pwr, cost + 1);
    }
    if (pwr <= 0) return false;
    out_power = pwr;
    out_vp_cost = cost;
    return true;
}

int gain_resources(FastPlayer& p, const ResourceBundle& b) {
    p.coins = static_cast<int16_t>(p.coins + b.coins);
    p.tools = static_cast<int16_t>(p.tools + b.tools);
    p.vp = static_cast<int16_t>(p.vp + b.vp);
    int sch = std::min<int>(b.scholars, p.scholars_in_supply);
    if (sch > 0) {
        p.scholars = static_cast<uint8_t>(p.scholars + sch);
        p.scholars_in_supply = static_cast<uint8_t>(p.scholars_in_supply - sch);
    }
    if (b.unlocks > 0) {
        p.unlocks = static_cast<uint8_t>(p.unlocks + b.unlocks);
        p.unlocks_gained_cnt = static_cast<uint8_t>(p.unlocks_gained_cnt + b.unlocks);
    }
    if (b.power > 0) gain_power(p.power, b.power);
    for (int d = 0; d < 4; ++d) {
        if (b.books[d] != 0) p.books[d] = static_cast<uint8_t>(p.books[d] + b.books[d]);
    }
    return b.gray_books;
}

bool can_pay_resources(const FastPlayer& p, const ResourceBundle& b) {
    if (p.coins < b.coins || p.tools < b.tools || p.vp < b.vp || p.scholars < b.scholars || p.unlocks < b.unlocks) {
        return false;
    }
    if (p.power[2] < b.power) return false;
    for (int d = 0; d < 4; ++d) {
        if (p.books[d] < b.books[d]) return false;
    }
    return true;
}

bool pay_resources(FastPlayer& p, const ResourceBundle& b) {
    if (!can_pay_resources(p, b)) return false;
    p.coins = static_cast<int16_t>(p.coins - b.coins);
    p.tools = static_cast<int16_t>(p.tools - b.tools);
    p.vp = static_cast<int16_t>(p.vp - b.vp);
    p.scholars = static_cast<uint8_t>(p.scholars - b.scholars);
    p.scholars_in_supply = static_cast<uint8_t>(p.scholars_in_supply + b.scholars);
    p.unlocks = static_cast<uint8_t>(p.unlocks - b.unlocks);
    spend_power(p.power, b.power);
    for (int d = 0; d < 4; ++d) {
        p.books[d] = static_cast<uint8_t>(p.books[d] - b.books[d]);
    }
    return true;
}

void push_pending_front(FastState& s, const FastDecision& d) {
    if (s.num_pending >= MAX_PENDING) return;
    for (int i = s.num_pending; i > 0; --i) s.pending[i] = s.pending[i - 1];
    s.pending[0] = d;
    s.num_pending++;
}

void push_pending_back(FastState& s, const FastDecision& d) {
    if (s.num_pending >= MAX_PENDING) return;
    s.pending[s.num_pending++] = d;
}

void pop_pending_front(FastState& s) {
    if (s.num_pending == 0) return;
    for (int i = 0; i + 1 < s.num_pending; ++i) s.pending[i] = s.pending[i + 1];
    s.num_pending--;
}

void insert_pending_at(FastState& s, int idx, const FastDecision& d) {
    if (s.num_pending >= MAX_PENDING) return;
    if (idx < 0) idx = 0;
    if (idx > s.num_pending) idx = s.num_pending;
    for (int i = s.num_pending; i > idx; --i) s.pending[i] = s.pending[i - 1];
    s.pending[idx] = d;
    s.num_pending++;
}

Bit81 seat_bridge_neighbors(const FastState& s, uint8_t seat, int hex, int max_bridges) {
    Bit81 res{};
    int lim = (max_bridges < 0 || max_bridges > s.num_bridges) ? s.num_bridges : max_bridges;
    for (int i = 0; i < lim; ++i) {
        if (s.bridges[i].owner != seat) continue;
        if (s.bridges[i].a == hex) res.set(s.bridges[i].b);
        else if (s.bridges[i].b == hex) res.set(s.bridges[i].a);
    }
    return res;
}

Bit81 all_bridge_neighbors(const FastState& s, int hex, int max_bridges) {
    Bit81 res{};
    int lim = (max_bridges < 0 || max_bridges > s.num_bridges) ? s.num_bridges : max_bridges;
    for (int i = 0; i < lim; ++i) {
        if (s.bridges[i].a == hex) res.set(s.bridges[i].b);
        else if (s.bridges[i].b == hex) res.set(s.bridges[i].a);
    }
    return res;
}

bool hexes_adjacent_with_bridges(const FastState& s, int a, int b, int max_bridges) {
    if (G_TOPO.adj_land[a].test(b)) return true;
    int lim = (max_bridges < 0 || max_bridges > s.num_bridges) ? s.num_bridges : max_bridges;
    for (int i = 0; i < lim; ++i) {
        if ((s.bridges[i].a == a && s.bridges[i].b == b) || (s.bridges[i].a == b && s.bridges[i].b == a)) {
            return true;
        }
    }
    return false;
}

bool seat_hexes_adjacent(const FastState& s, uint8_t seat, int a, int b) {
    if (G_TOPO.adj_land[a].test(b)) return true;
    for (int i = 0; i < s.num_bridges; ++i) {
        if (s.bridges[i].owner != seat) continue;
        if ((s.bridges[i].a == a && s.bridges[i].b == b) || (s.bridges[i].a == b && s.bridges[i].b == a)) {
            return true;
        }
    }
    return false;
}

Bit81 compute_reach_mask(const FastState& s, uint8_t seat, int extra_range) {
    int range = std::min(4, std::max(0, reach_range(s.players[seat]) + extra_range));
    Bit81 origins = s.seat_struct[seat] | s.seat_chrono[seat];
    Bit81 reach{};
    Bit81 tmp = origins;
    while (tmp.any()) {
        int h = tmp.pop_lsb();
        reach |= G_TOPO.sail_reach[range][h];
        reach |= seat_bridge_neighbors(s, seat, h);
    }
    return reach;
}

bool is_in_reach(const FastState& s, uint8_t seat, int hex, int extra_range) {
    if (s.chrono_owner[hex] == static_cast<int8_t>(seat)) return true;
    return compute_reach_mask(s, seat, extra_range).test(hex);
}

} // namespace aoi::detail

namespace aoi {

namespace {

using namespace detail;

// 回合计分板块学科与动作属性（与 content/roundScores.ts 严格一致）
struct RoundScoreStatic {
    uint8_t action_kind; // 0=workshop, 1=guild, 2=school, 3=bigBuilding, 4=spade, 5=level, 6=city, 7=track, 8=innovation
    uint8_t vp;
    uint8_t disc;
    uint8_t per;
};

constexpr RoundScoreStatic RS_TABLE[12] = {
    {0, 2, DISC_LAW,         3}, // workshopLaw
    {0, 2, DISC_BANKING,     3}, // workshopBanking
    {1, 3, DISC_LAW,         3}, // guildLaw
    {1, 3, DISC_MEDICINE,    4}, // guildMedicine
    {2, 4, DISC_BANKING,     1}, // schoolBanking
    {3, 5, DISC_MEDICINE,    2}, // bigMedicine
    {3, 5, DISC_BANKING,     2}, // bigBanking
    {4, 2, DISC_ENGINEERING, 1}, // spadeEngineering
    {5, 1, DISC_MEDICINE,    3}, // levelMedicine
    {6, 5, DISC_ENGINEERING, 4}, // cityEngineering
    {7, 3, DISC_ENGINEERING, 3}, // trackEngineering
    {8, 5, DISC_LAW,         2}, // innovationLaw
};

bool fits_round(uint8_t rs_id, int round_1idx, const int8_t placed[6]) {
    const auto& tile = RS_TABLE[rs_id];
    if (round_1idx >= 5 && tile.action_kind == 4) return false; // spade not in R5/R6
    if (round_1idx <= 5) {
        int same = 0;
        for (int i = 0; i < 5; ++i) {
            if (placed[i] >= 0 && RS_TABLE[placed[i]].disc == tile.disc) same++;
        }
        if (same >= 2) return false;
    }
    return true;
}

void pick_round_scores(const uint8_t* shuffled, int n, uint8_t out_rounds[6]) {
    std::vector<uint8_t> rest(shuffled, shuffled + n);
    int8_t placed[6] = {-1, -1, -1, -1, -1, -1};
    for (int r = 6; r >= 1; --r) {
        int pick_idx = 0;
        for (int i = 0; i < static_cast<int>(rest.size()); ++i) {
            if (fits_round(rest[i], r, placed)) { pick_idx = i; break; }
        }
        placed[r - 1] = static_cast<int8_t>(rest[pick_idx]);
        rest.erase(rest.begin() + pick_idx);
    }
    for (int i = 0; i < 6; ++i) out_rounds[i] = static_cast<uint8_t>(placed[i]);
}

uint8_t pick_final_round_score(const uint8_t* shuffled, int n, uint8_t r6_id) {
    uint8_t r6_act = RS_TABLE[r6_id].action_kind;
    for (int i = 0; i < n; ++i) {
        uint8_t fid = shuffled[i];
        bool conflict = false;
        if (fid == FRS_GUILD && r6_act == 1) conflict = true;
        if ((fid == FRS_BORDER_WORKSHOP || fid == FRS_WORKSHOP) && r6_act == 0) conflict = true;
        if (fid == FRS_SCHOOL && r6_act == 2) conflict = true;
        if (!conflict) return fid;
    }
    return shuffled[0];
}

} // namespace

FastState create_game(
    uint8_t player_count,
    SetupKind setup_kind,
    bool draft_all,
    bool enhanced,
    bool expansion,
    const char* seed_str
) {
    init_tables();
    FastState s{};
    s.player_count = player_count;
    s.setup_kind = setup_kind;
    s.flags = (enhanced ? FLAG_ENHANCED : 0) | (expansion ? FLAG_EXPANSION : 0) | (draft_all ? FLAG_DRAFT_ALL : 0);
    s.round = 0;
    s.phase = PHASE_SETUP;
    s.version = 0;
    s.next_group_id = 1;

    for (int h = 0; h < NUM_LAND; ++h) {
        s.terrain[h] = G_TOPO.init_terrain[h];
        s.struct_type[h] = STRUCT_NONE;
        s.struct_owner[h] = -1;
        s.struct_flags[h] = 0;
        s.city_id[h] = -1;
        s.chrono_owner[h] = -1;
    }
    for (int d = 0; d < 4; ++d) {
        s.board.level12[d] = -1;
        for (int k = 0; k < 4; ++k) s.board.scholar_spaces[d][k] = -1;
    }

    uint32_t rng = seed_from_string(seed_str);
    auto take_vec = [&](const std::vector<uint8_t>& items) {
        std::vector<uint8_t> cp = items;
        fisher_yates_shuffle(cp.data(), static_cast<int>(cp.size()), rng);
        return cp;
    };

    int start = random_int(rng, player_count);
    for (int i = 0; i < player_count; ++i) {
        s.turn_order[i] = static_cast<uint8_t>((start + i) % player_count);
    }

    // 池子构造（严格对齐 setup.ts CONTRACT_VERSION = 86, ships = false）
    std::vector<uint8_t> other_palaces;
    for (int pid = 1; pid <= 16; ++pid) other_palaces.push_back(static_cast<uint8_t>(pid));
    if (expansion) {
        other_palaces.push_back(18);
        other_palaces.push_back(19);
        other_palaces.push_back(20);
    }

    std::vector<uint8_t> fac_pool;
    for (int fid = 0; fid < (expansion ? 18 : 12); ++fid) fac_pool.push_back(static_cast<uint8_t>(fid));

    std::vector<uint8_t> bon_pool;
    for (int bid = 0; bid < (expansion ? 13 : 10); ++bid) bon_pool.push_back(static_cast<uint8_t>(bid));

    std::vector<uint8_t> plan_pool = {0, 1, 2, 3, 4, 5, 6};

    if (setup_kind == SETUP_SETS) {
        auto factions = take_vec(fac_pool);
        auto bonuses = take_vec(bon_pool);
        s.board.num_setup_sets = 7;
        for (int i = 0; i < 7; ++i) {
            s.board.setup_sets[i] = {static_cast<uint8_t>(i), factions[i], bonuses[i], -1};
        }
        s.board.num_bonus_tiles = 3;
        for (int i = 0; i < 3; ++i) {
            s.board.bonus_tiles[i] = {bonuses[7 + i], 1};
        }
        auto pal_shuf = take_vec(other_palaces);
        s.board.palaces_avail[0] = 17;
        for (int i = 0; i < player_count + 1; ++i) {
            s.board.palaces_avail[1 + i] = pal_shuf[i];
        }
        s.board.num_palaces_avail = static_cast<uint8_t>(player_count + 2);
        s.board.has_draft = false;
    } else {
        s.board.has_draft = true;
        auto lay = [&](const std::vector<uint8_t>& ids, int count, uint8_t* dst, uint8_t& out_len) {
            if (draft_all) {
                out_len = static_cast<uint8_t>(ids.size());
                for (size_t i = 0; i < ids.size(); ++i) dst[i] = ids[i];
            } else {
                auto shuf = take_vec(ids);
                out_len = static_cast<uint8_t>(std::min<int>(count, static_cast<int>(shuf.size())));
                for (int i = 0; i < out_len; ++i) dst[i] = shuf[i];
            }
        };
        lay(plan_pool, 6, s.board.draft.planning, s.board.draft.num_planning);
        lay(fac_pool, player_count + 1, s.board.draft.faction, s.board.draft.num_faction);
        lay(bon_pool, player_count + 3, s.board.draft.bonus_tile, s.board.draft.num_bonus);
        lay(other_palaces, player_count + 1, s.board.draft.palace_tile, s.board.draft.num_palace);
        for (int i = 0; i < player_count; ++i) {
            s.board.draft.picks[i] = {-1, -1, -1, 0};
        }
    }

    std::string seed_s(seed_str);

    // 书本行动：先消耗主 rng (legacyBookPool)，再用 seed#book 独立洗
    std::vector<uint8_t> book_ids;
    for (int i = 0; i < (expansion ? 9 : 6); ++i) book_ids.push_back(static_cast<uint8_t>(i));
    (void)take_vec(book_ids);
    {
        uint32_t brng = seed_from_string((seed_s + "#book").c_str());
        auto bshuf = book_ids;
        fisher_yates_shuffle(bshuf.data(), static_cast<int>(bshuf.size()), brng);
        for (int i = 0; i < 3; ++i) s.board.book_actions[i] = bshuf[i];
    }

    // 回合计分板块：先消耗主 rng，再用 seed#roundScore 独立洗
    std::vector<uint8_t> rs_ids = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11};
    {
        auto legacy_rs = take_vec(rs_ids);
        uint8_t dummy[6];
        pick_round_scores(legacy_rs.data(), 12, dummy);

        uint32_t rrng = seed_from_string((seed_s + "#roundScore").c_str());
        auto rshuf = rs_ids;
        fisher_yates_shuffle(rshuf.data(), 12, rrng);
        pick_round_scores(rshuf.data(), 12, s.board.round_scores);
    }

    // 终局计分板块：先消耗主 rng，再用 seed#finalRound 独立洗
    std::vector<uint8_t> frs_ids = {0, 1, 2, 3};
    (void)take_vec(frs_ids);
    {
        uint32_t frng = seed_from_string((seed_s + "#finalRound").c_str());
        auto fshuf = frs_ids;
        fisher_yates_shuffle(fshuf.data(), 4, frng);
        s.board.final_round_score = pick_final_round_score(fshuf.data(), 4, s.board.round_scores[5]);
    }

    // 能力板块：先消耗主 rng，再用 seed#competency 独立洗
    std::vector<uint8_t> comp_ids;
    for (int i = 0; i < (expansion ? 17 : 12); ++i) comp_ids.push_back(static_cast<uint8_t>(i));
    (void)take_vec(comp_ids);
    {
        uint32_t crng = seed_from_string((seed_s + "#competency").c_str());
        auto cshuf = comp_ids;
        fisher_yates_shuffle(cshuf.data(), static_cast<int>(cshuf.size()), crng);
        for (int d = 0; d < 4; ++d) {
            for (int row = 0; row < 3; ++row) {
                uint8_t cid = cshuf[d * 3 + row];
                s.board.comp_grid[d][row] = cid;
                s.board.comp_left[cid] = COMPETENCY_COPIES;
            }
        }
        s.board.num_comp_out = 0;
        for (size_t i = 12; i < cshuf.size(); ++i) {
            s.board.comp_out[s.board.num_comp_out++] = cshuf[i];
            s.board.comp_left[cshuf[i]] = 0;
        }
    }

    // 创新板块：主 rng 最后一次抽
    std::vector<uint8_t> innov_ids;
    for (int i = 0; i < (expansion ? 21 : 18); ++i) innov_ids.push_back(static_cast<uint8_t>(i));
    auto ishuf = take_vec(innov_ids);
    {
        int idx = 0;
        if (player_count == 2 || player_count == 4) {
            s.board.innov_display[idx++] = {ishuf[0], {2, 2, 0, 0, 1}, -1};
            s.board.innov_display[idx++] = {ishuf[1], {0, 0, 2, 2, 1}, -1};
        }
        int rows = (player_count == 2) ? 1 : (player_count == 5 ? 3 : 2);
        for (int d = 0; d < 4; ++d) {
            for (int r = 0; r < rows; ++r) {
                FastInnovSpace sp{};
                sp.tile = ishuf[idx];
                sp.books[d] = 2;
                sp.books[4] = 3;
                sp.taken_by = -1;
                s.board.innov_display[idx++] = sp;
            }
        }
        s.board.num_innov_display = static_cast<uint8_t>(idx);
    }

    for (int i = 0; i < 7; ++i) s.board.city_tiles_left[i] = CITY_TILE_COPIES;
    s.board.city_tiles_left[CT_UNLOCK] = expansion ? CITY_TILE_COPIES : 0;

    s.rng = rng;

    // 初始待决策
    if (setup_kind == SETUP_SETS) {
        FastDecision d{};
        d.kind = DEC_PICK_SET;
        d.seat = s.turn_order[player_count - 1]; // 逆时针第一个
        d.options_mask = (1u << 7) - 1;
        s.pending[0] = d;
        s.num_pending = 1;
    } else {
        FastDecision d{};
        d.kind = DEC_DRAFT_PICK;
        d.seat = (setup_kind == SETUP_DRAFT_SNAKE) ? s.turn_order[0] : s.turn_order[player_count - 1];
        s.pending[0] = d;
        s.num_pending = 1;
    }
    return s;
}

} // namespace aoi
