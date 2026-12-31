// C++20 极速规则引擎对局推进核心（100% 严格对齐 @aoi/engine：基础 + 官方强化包 + 过去与未来扩展，ships=false, diy=false）
#include "engine_internal.hpp"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <string>

namespace aoi {

namespace {

using namespace detail;

// ---------------- 静态规则常量表 ----------------

constexpr int POWER_ACT_COST[NUM_POWER_ACTIONS] = {3, 3, 4, 4, 4, 6}; // bridge, scholar, tools2, coins7, spade1, spade2
constexpr int BOOK_ACT_COST[NUM_BOOK_ACTIONS] = {
    1, 1, 2, 2, 2, 3, // power5, levels2, coins6, freeGuild, guildVp, spade3
    1, 2, 2,          // scholar1, workshopVp, freeWorkshop
};

constexpr int SCIENCE_POWER_GAIN[13] = {0, 0, 0, 1, 0, 2, 0, 2, 0, 0, 0, 0, 3}; // 3:+1, 5:+2, 7:+2, 12:+3
constexpr int SCHOLAR_SPACE_LV[4] = {3, 2, 2, 2};
constexpr int COMP_ROW_LV[3] = {3, 2, 1};
constexpr int COMP_ROW_BK[3] = {0, 1, 2};

enum ScoreActionKind : uint8_t {
    SA_NONE = 0,
    SA_WORKSHOP = 1,
    SA_RIVER_WORKSHOP = 2,
    SA_BORDER_WORKSHOP = 3,
    SA_GUILD = 4,
    SA_SCHOOL = 5,
    SA_BIG_BUILDING = 6,
    SA_SPADE = 7,
    SA_LEVEL = 8,
    SA_SCHOLAR = 9,
    SA_CITY = 10,
    SA_INNOVATION = 11,
    SA_TRACK = 12,
    NUM_SCORE_ACTIONS = 13,
};

struct RoundScoreDefC {
    ScoreActionKind action;
    uint8_t vp;
    uint8_t disc;
    uint8_t per;
    ResourceBundle reward;
};

RoundScoreDefC get_round_score_def(uint8_t rs_id) {
    ResourceBundle r{};
    switch (rs_id) {
        case RS_WORKSHOP_LAW:       r.scholars = 1;   return {SA_WORKSHOP,     2, DISC_LAW,         3, r};
        case RS_WORKSHOP_BANKING:   r.power = 4;      return {SA_WORKSHOP,     2, DISC_BANKING,     3, r};
        case RS_GUILD_LAW:          r.gray_books = 1; return {SA_GUILD,        3, DISC_LAW,         3, r};
        case RS_GUILD_MEDICINE:     r.spades = 1;     return {SA_GUILD,        3, DISC_MEDICINE,    4, r};
        case RS_SCHOOL_BANKING:     r.coins = 1;      return {SA_SCHOOL,       4, DISC_BANKING,     1, r};
        case RS_BIG_MEDICINE:       r.tools = 1;      return {SA_BIG_BUILDING, 5, DISC_MEDICINE,    2, r};
        case RS_BIG_BANKING:        r.tools = 1;      return {SA_BIG_BUILDING, 5, DISC_BANKING,     2, r};
        case RS_SPADE_ENGINEERING:  r.coins = 1;      return {SA_SPADE,        2, DISC_ENGINEERING, 1, r};
        case RS_LEVEL_MEDICINE:     r.gray_books = 1; return {SA_LEVEL,        1, DISC_MEDICINE,    3, r};
        case RS_CITY_ENGINEERING:   r.spades = 1;     return {SA_CITY,         5, DISC_ENGINEERING, 4, r};
        case RS_TRACK_ENGINEERING:  r.scholars = 1;   return {SA_TRACK,        3, DISC_ENGINEERING, 3, r};
        case RS_INNOVATION_LAW:     r.power = 3;      return {SA_INNOVATION,   5, DISC_LAW,         2, r};
        default:                                      return {SA_NONE,         0, DISC_BANKING,     1, r};
    }
}

void get_final_round_score_def(uint8_t frs_id, ScoreActionKind& out_act, int& out_vp) {
    switch (frs_id) {
        case FRS_GUILD:           out_act = SA_GUILD;           out_vp = 3; break;
        case FRS_BORDER_WORKSHOP: out_act = SA_BORDER_WORKSHOP; out_vp = 3; break;
        case FRS_SCHOOL:          out_act = SA_SCHOOL;          out_vp = 4; break;
        case FRS_WORKSHOP:        out_act = SA_WORKSHOP;        out_vp = 2; break;
        default:                  out_act = SA_NONE;            out_vp = 0; break;
    }
}

const char* struct_name(uint8_t st) {
    switch (st) {
        case STRUCT_WORKSHOP:   return "workshop";
        case STRUCT_GUILD:      return "guild";
        case STRUCT_SCHOOL:     return "school";
        case STRUCT_PALACE:     return "palace";
        case STRUCT_UNIVERSITY: return "university";
        case STRUCT_TOWER:      return "tower";
        case STRUCT_MONUMENT:   return "monument";
        default:                return "none";
    }
}

const char* disc_name(uint8_t d) {
    static constexpr const char* NAMES[4] = {"banking", "law", "engineering", "medicine"};
    return d < 4 ? NAMES[d] : "banking";
}

const char* conv_name(uint8_t cid) {
    static constexpr const char* NAMES[7] = {
        "power5ToScholar", "power5ToBook", "power3ToTool", "power1ToCoin",
        "scholarToTool", "toolToCoin", "bookToCoin",
    };
    return cid < 7 ? NAMES[cid] : "power1ToCoin";
}

const char* libellas_name(uint8_t lid) {
    static constexpr const char* NAMES[4] = {"toolUnlock", "toolCoins", "scholar", "powerBridge"};
    return lid < 4 ? NAMES[lid] : "toolUnlock";
}

const char* fut_inc_name(int8_t id) {
    static constexpr const char* NAMES[3] = {"tools", "books", "unlock"};
    return (id >= 0 && id < 3) ? NAMES[id] : "tools";
}

const char* phase_name(Phase ph) {
    switch (ph) {
        case PHASE_SETUP:         return "setup";
        case PHASE_INCOME:        return "income";
        case PHASE_ACTIONS:       return "actions";
        case PHASE_SCIENCE_BONUS: return "scienceBonus";
        case PHASE_ENDED:         return "ended";
        default:                  return "ended";
    }
}

const char* dec_kind_name(DecisionKind dk) {
    switch (dk) {
        case DEC_PICK_SET:         return "pickSet";
        case DEC_DRAFT_PICK:       return "draftPick";
        case DEC_FUTURIST_SETUP:   return "futuristSetup";
        case DEC_INITIAL_WORKSHOP: return "initialWorkshop";
        case DEC_LEECH:            return "leech";
        case DEC_SPADES:           return "spades";
        case DEC_BRIDGE:           return "bridge";
        case DEC_SCIENCE_LEVELS:   return "scienceLevels";
        case DEC_SCIENCE_KEY:      return "scienceKey";
        case DEC_BOOK_COLOR:       return "bookColor";
        case DEC_COMPETENCY:       return "competency";
        case DEC_PALACE_TILE:      return "palaceTile";
        case DEC_CITY_TILE:        return "cityTile";
        case DEC_NEUTRAL_BUILDING: return "neutralBuilding";
        case DEC_PLACE_BUILDING:   return "placeBuilding";
        case DEC_CHRONO:           return "chrono";
        case DEC_LIBELLAS_TILE:    return "libellasTile";
        case DEC_UPGRADE_WORKSHOP: return "upgradeWorkshop";
        default:                   return "none";
    }
}

std::string special_source_string(const FastPlayer& p, uint8_t spec_bit) {
    if (spec_bit == SPEC_FACTION) return "faction";
    if (spec_bit >= static_cast<int>(SPEC_BONUS_BASE) && spec_bit < static_cast<int>(SPEC_BONUS_BASE) + static_cast<int>(NUM_BONUSES)) {
        return std::string("bonus:") + bonus_name(static_cast<int8_t>(spec_bit - SPEC_BONUS_BASE));
    }
    if (spec_bit == SPEC_PALACE) {
        int pal = active_palace(p);
        return std::string("palace:") + std::to_string(pal > 0 ? pal : p.palace_tile);
    }
    if (spec_bit == SPEC_COMP_POWER4) return "competency:actionPower4";
    if (spec_bit == SPEC_COMP_GUILD_VP) return "competency:actionGuildVpCoins";
    if (spec_bit == SPEC_INNOV_DEUS) return "innovation:deusExMachina";
    if (spec_bit == SPEC_INNOV_PROF) return "innovation:professors";
    return "faction";
}

// ---------------- 步内轻量事件缓冲（严格对齐 move.ts 事件管道） ----------------

enum StepEventType : uint8_t {
    EV_TERRAFORMED = 0,
    EV_BUILT = 1,
    EV_UPGRADED = 2,
    EV_DOWNGRADED = 3,
    EV_BRIDGE_BUILT = 4,
    EV_ANNEX_PLACED = 5,
    EV_CITY_FOUNDED = 6,
    EV_TILE_COMPETENCY = 7,
    EV_TILE_CITY = 8,
    EV_TILE_INNOVATION = 9,
    EV_SCIENCE = 10,
    EV_SCHOLAR_SENT = 11,
    EV_TRACK = 12,
    EV_BOOK_ACTION_RES = 13,
};

struct StepEvent {
    StepEventType type;
    uint8_t seat;
    int8_t hex;       // or cityId for EV_CITY_FOUNDED
    uint8_t a;        // structure / to / tile / steps / levels / track_steps
};

struct EventBuf {
    StepEvent items[48];
    int len = 0;
    void push(StepEventType t, uint8_t seat, int8_t hex = -1, uint8_t a = 0) {
        if (len < 48) items[len++] = {t, seat, hex, a};
    }
};

inline void add_bundle(ResourceBundle& dst, const ResourceBundle& src) {
    dst.coins = static_cast<int16_t>(dst.coins + src.coins);
    dst.tools = static_cast<int16_t>(dst.tools + src.tools);
    dst.scholars = static_cast<int16_t>(dst.scholars + src.scholars);
    dst.vp = static_cast<int16_t>(dst.vp + src.vp);
    dst.power = static_cast<int16_t>(dst.power + src.power);
    for (int d = 0; d < 4; ++d) dst.books[d] = static_cast<int8_t>(dst.books[d] + src.books[d]);
    dst.gray_books = static_cast<int8_t>(dst.gray_books + src.gray_books);
    dst.spades = static_cast<int8_t>(dst.spades + src.spades);
    dst.unlocks = static_cast<int8_t>(dst.unlocks + src.unlocks);
}

// ---------------- 场地与版图状态查询辅助 ----------------

inline bool is_enhanced(const FastState& s) { return (s.flags & FLAG_ENHANCED) != 0; }
inline bool is_expansion(const FastState& s) { return (s.flags & FLAG_EXPANSION) != 0; }

inline void place_structure_on_map(FastState& s, int hex, uint8_t owner, uint8_t stype, uint8_t flags) {
    s.struct_type[hex] = stype;
    s.struct_owner[hex] = static_cast<int8_t>(owner);
    s.struct_flags[hex] = flags;
    s.city_id[hex] = -1;
    s.occ_mask.set(hex);
    s.seat_struct[owner].set(hex);
}

inline void record_turn_build(FastState& s, uint8_t seat, int hex) {
    if (s.turn.active && s.turn.seat == seat && s.turn.num_built < 12) {
        s.turn.built_hexes[s.turn.num_built] = static_cast<uint8_t>(hex);
        s.turn.built_bridges[s.turn.num_built] = 255; // 由收尾 record_builds 填入当前 num_bridges
        s.turn.num_built++;
    }
}

inline bool hex_occupied_for(const FastState& s, uint8_t seat, int hex) {
    if (s.struct_type[hex] != STRUCT_NONE) return true;
    if (s.chrono_owner[hex] >= 0 && s.chrono_owner[hex] != static_cast<int8_t>(seat)) return true;
    return false;
}

inline int chrono_left(const FastState& s) {
    int on_board = 0;
    for (int p = 0; p < s.player_count; ++p) on_board += s.seat_chrono[p].count();
    return CHRONO_TOTAL - on_board;
}

inline bool has_any_bridge_between(const FastState& s, int a, int b) {
    for (int i = 0; i < s.num_bridges; ++i) {
        if ((s.bridges[i].a == a && s.bridges[i].b == b) || (s.bridges[i].a == b && s.bridges[i].b == a)) return true;
    }
    return false;
}

inline int count_own_buildings_of(const FastState& s, uint8_t seat, uint8_t stype) {
    int c = 0;
    Bit81 m = s.seat_struct[seat];
    while (m.any()) {
        int hx = m.pop_lsb();
        if (s.struct_type[hx] == stype) c++;
    }
    return c;
}

inline bool can_fly(const FastPlayer& p) { return active_palace(p) == 9; }
inline bool has_tunnel(const FastPlayer& p) { return p.faction == FAC_MOLES; }

bool validate_flight_to(const FastState& s, uint8_t seat, int hex) {
    const FastPlayer& p = s.players[seat];
    if (!can_fly(p) || p.scholars < 1) return false;
    if (s.chrono_owner[hex] == static_cast<int8_t>(seat)) return false;
    Bit81 origins = s.seat_struct[seat] | s.seat_chrono[seat];
    Bit81 adj_any{};
    Bit81 fly_any{};
    Bit81 tmp = origins;
    while (tmp.any()) {
        int o = tmp.pop_lsb();
        adj_any |= G_TOPO.adj_land[o] | seat_bridge_neighbors(s, seat, o);
        fly_any |= G_TOPO.flight_mask[o];
    }
    if (adj_any.test(hex)) return false;
    return fly_any.test(hex);
}

bool validate_tunnel_to(const FastState& s, uint8_t seat, int hex) {
    const FastPlayer& p = s.players[seat];
    if (!has_tunnel(p)) return false;
    if (s.chrono_owner[hex] == static_cast<int8_t>(seat)) return false;
    Bit81 origins = s.seat_struct[seat] | s.seat_chrono[seat];
    Bit81 adj_any{};
    Bit81 tun_any{};
    Bit81 tmp = origins;
    while (tmp.any()) {
        int o = tmp.pop_lsb();
        adj_any |= G_TOPO.adj_land[o] | seat_bridge_neighbors(s, seat, o);
        tun_any |= G_TOPO.tunnel_mask[o];
    }
    if (adj_any.test(hex)) return false;
    return tun_any.test(hex);
}

inline int tunnel_vp(const FastState& s) {
    return is_enhanced(s) ? (2 + s.player_count) : 4;
}

inline void pay_flight_inplace(FastPlayer& p) {
    p.scholars--;
    p.scholars_in_supply++;
    p.vp = static_cast<int16_t>(p.vp + 5);
}

inline void pay_tunnel_inplace(const FastState& s, FastPlayer& p) {
    p.tools--;
    p.vp = static_cast<int16_t>(p.vp + tunnel_vp(s));
}

bool can_pay_with_spade_gain(const FastPlayer& p, int first_tools, int then_tools, int then_coins, int lend_coins) {
    if (p.tools >= first_tools + then_tools && p.coins >= then_coins) return true;
    if (p.tools < first_tools) return false;
    if (lend_coins <= 0) return false;
    int rem_tools = p.tools - first_tools;
    return rem_tools >= then_tools && (p.coins + lend_coins) >= then_coins;
}

void apply_pay_with_spade_gain(FastPlayer& p, int first_tools, int then_tools, int then_coins) {
    p.tools = static_cast<int16_t>(p.tools - first_tools - then_tools);
    p.coins = static_cast<int16_t>(p.coins - then_coins); // 哥布林借金币时可能短暂为负，随后 factionTriggers 立即补正
}

uint32_t competency_options_mask(const FastState& s, uint8_t seat) {
    const FastPlayer& p = s.players[seat];
    uint32_t mask = 0;
    for (int d = 0; d < 4; ++d) {
        for (int r = 0; r < 3; ++r) {
            uint8_t cid = s.board.comp_grid[d][r];
            if (s.board.comp_left[cid] > 0 && !player_has_comp(p, cid)) {
                mask |= (1u << cid);
            }
        }
    }
    return mask;
}

void find_competency_pos(const FastState& s, uint8_t cid, uint8_t& out_disc, int& out_row) {
    for (int d = 0; d < 4; ++d) {
        for (int r = 0; r < 3; ++r) {
            if (s.board.comp_grid[d][r] == cid) {
                out_disc = static_cast<uint8_t>(d);
                out_row = r;
                return;
            }
        }
    }
    out_disc = DISC_BANKING;
    out_row = 2;
}

uint32_t city_tile_options_mask(const FastState& s) {
    // 按 ALL_CITY_TILE_IDS 顺序过滤无船扩后的 8 种：0..7
    uint32_t mask = 0;
    for (int i = 0; i < NUM_CITY_TILES; ++i) {
        if (s.board.city_tiles_left[i] > 0) mask |= (1u << i);
    }
    return mask;
}

uint32_t palace_avail_options_mask(const FastState& s) {
    uint32_t mask = 0;
    for (int i = 0; i < s.board.num_palaces_avail; ++i) {
        uint8_t pid = s.board.palaces_avail[i];
        if (pid >= 1 && pid <= 20) mask |= (1u << (pid - 1));
    }
    return mask;
}

Bit81 chrono_options_mask(const FastState& s, uint8_t seat) {
    if (chrono_left(s) < 1 || s.players[seat].scholars_in_supply < 1) return {};
    Bit81 reach = compute_reach_mask(s, seat);
    Bit81 all_chronos{};
    for (int p = 0; p < s.player_count; ++p) all_chronos |= s.seat_chrono[p];
    return reach & (~s.occ_mask) & (~all_chronos);
}

// ---------------- 决策组与队列聚焦 (decide.ts decisionGroup / focusDecision) ----------------

inline bool spades_in_progress(const FastDecision& d) {
    return d.kind == DEC_SPADES && (d.first_hex >= 0 || d.count == 0);
}

inline bool decision_busy(const FastDecision& d) {
    return d.kind == DEC_SCIENCE_KEY
        || (d.dflags & DF_BEGUN) != 0
        || (d.dflags & DF_PACK_STARTED) != 0
        || spades_in_progress(d);
}

int get_decision_group_indices(const FastState& s, int out_indices[MAX_PENDING]) {
    if (s.num_pending == 0) return 0;
    if (s.phase == PHASE_SETUP) {
        out_indices[0] = 0;
        return 1;
    }
    uint8_t seat0 = s.pending[0].seat;
    int run_end = 1;
    while (run_end < s.num_pending && s.pending[run_end].seat == seat0) run_end++;

    int n_keys = 0;
    for (int i = 0; i < run_end; ++i) {
        if (s.pending[i].kind == DEC_SCIENCE_KEY) out_indices[n_keys++] = i;
    }
    if (n_keys > 0) return n_keys;

    int n_busy = 0;
    for (int i = 0; i < run_end; ++i) {
        if (decision_busy(s.pending[i])) out_indices[n_busy++] = i;
    }
    if (n_busy > 0) return n_busy;

    for (int i = 0; i < run_end; ++i) out_indices[i] = i;
    return run_end;
}

bool focus_decision_inplace(FastState& s, uint8_t idx) {
    int grp[MAX_PENDING];
    int n = get_decision_group_indices(s, grp);
    bool ok = false;
    for (int i = 0; i < n; ++i) if (grp[i] == idx) { ok = true; break; }
    if (!ok) return false;
    if (idx == 0) return true;
    FastDecision chosen = s.pending[idx];
    for (int i = idx; i > 0; --i) s.pending[i] = s.pending[i - 1];
    s.pending[0] = chosen;
    return true;
}

// ---------------- 学科前进与城市钥匙 (science.ts) ----------------

int science_cap(const FastState& s, uint8_t seat, uint8_t disc) {
    const FastPlayer& p = s.players[seat];
    if (p.science[disc] <= SCIENCE_KEY_THRESHOLD) {
        int keys_used = 0;
        for (int d = 0; d < 4; ++d) {
            if (d != disc && p.science[d] > SCIENCE_KEY_THRESHOLD) keys_used++;
        }
        if (keys_used >= p.keys) return SCIENCE_KEY_THRESHOLD;
    }
    int8_t owner12 = s.board.level12[disc];
    if (owner12 >= 0 && owner12 != static_cast<int8_t>(seat)) return SCIENCE_MAX - 1;
    return SCIENCE_MAX;
}

int lowest_science(const FastPlayer& p) {
    return std::min({p.science[0], p.science[1], p.science[2], p.science[3]});
}

void advance_science_inplace(FastState& s, uint8_t seat, uint8_t disc, int levels, bool use_key, bool is_pass, EventBuf& ev) {
    FastPlayer& p = s.players[seat];
    int from = p.science[disc];
    int cap = science_cap(s, seat, disc);
    int target = std::min(from + levels, cap);
    if (target <= from) return;

    bool needs_key = (!use_key && from <= SCIENCE_KEY_THRESHOLD && target > SCIENCE_KEY_THRESHOLD);
    int to = needs_key ? SCIENCE_KEY_THRESHOLD : target;
    int remaining = needs_key ? (from + levels - SCIENCE_KEY_THRESHOLD) : 0;

    if (to > from) {
        int pwr = 0;
        for (int lv = from + 1; lv <= to; ++lv) pwr += SCIENCE_POWER_GAIN[lv];
        int pal_vp = (active_palace(p) == 18) ? (to - from) : 0;
        p.science[disc] = static_cast<uint8_t>(to);
        if (pwr > 0) gain_power(p.power, pwr);
        if (pal_vp > 0) p.vp = static_cast<int16_t>(p.vp + pal_vp);

        if (s.phase == PHASE_INCOME && s.turn.active && from < SCIENCE_INCOME_LEVEL && to >= SCIENCE_INCOME_LEVEL) {
            if (disc == DISC_BANKING) p.coins = static_cast<int16_t>(p.coins + 3);
            else if (disc == DISC_LAW) gain_power(p.power, 6);
            else if (disc == DISC_ENGINEERING) p.tools = static_cast<int16_t>(p.tools + 1);
            else if (disc == DISC_MEDICINE) p.vp = static_cast<int16_t>(p.vp + 3);
        }
        if (to == SCIENCE_MAX) s.board.level12[disc] = static_cast<int8_t>(seat);
        ev.push(EV_SCIENCE, seat, -1, static_cast<uint8_t>(to - from));
    }

    if (needs_key) {
        FastDecision kd{};
        kd.kind = DEC_SCIENCE_KEY;
        kd.seat = seat;
        kd.aux = disc;
        kd.count = static_cast<uint8_t>(remaining);
        kd.dflags = is_pass ? DF_IS_PASS_LEVEL : 0;
        int ins = 0;
        while (ins < s.num_pending && s.pending[ins].kind == DEC_SCIENCE_KEY && s.pending[ins].seat == seat) ins++;
        insert_pending_at(s, ins, kd);
    }
}

void apply_pass_lowest_science_delta(FastPlayer& p, int before_min) {
    int after_min = lowest_science(p);
    if (after_min <= before_min) return;
    int tiles = player_has_comp(p, COMP_PASS_LOWEST_SCIENCE) ? 1 : 0;
    if (tiles > 0) p.vp = static_cast<int16_t>(p.vp + tiles * (after_min - before_min));
}

// ---------------- 轨道免费前进 (tracks.ts advanceTrackFree) ----------------

ResourceBundle get_track_reward(uint8_t planning, int track, int level) {
    ResourceBundle r{};
    if (track == 0) { // sailing
        if (planning == TERR_LAKE) {
            if (level == 2) r.vp = 3;
            else if (level == 3) r.gray_books = 2;
        } else {
            if (level == 1) r.vp = 2;
            else if (level == 2) r.gray_books = 2;
            else if (level == 3) r.vp = 4;
        }
    } else { // terraforming
        if (level == 1) r.gray_books = 2;
        else if (level == 2) r.vp = 6;
    }
    return r;
}

void advance_track_free_inplace(FastState& s, uint8_t seat, int track, int steps, EventBuf& ev) {
    FastPlayer& p = s.players[seat];
    int max_lv = (track == 0) ? 3 : 2;
    int cur = (track == 0) ? p.sailing : p.terraforming;
    int to = std::min(max_lv, cur + steps);
    if (to <= cur) return;
    if (track == 0) p.sailing = static_cast<uint8_t>(to);
    else p.terraforming = static_cast<uint8_t>(to);
    ev.push(EV_TRACK, seat, -1, static_cast<uint8_t>(to - cur));

    int books = 0;
    for (int lv = cur + 1; lv <= to; ++lv) {
        books += gain_resources(p, get_track_reward(p.planning, track, lv));
    }
    if (books > 0) {
        FastDecision bd{};
        bd.kind = DEC_BOOK_COLOR;
        bd.seat = seat;
        bd.count = static_cast<uint8_t>(books);
        push_pending_front(s, bd);
    }
}

// ---------------- 开局玩家创建与摆放流程 (setup.ts) ----------------

void init_single_player(FastState& s, uint8_t seat, uint8_t planning, uint8_t faction, int8_t bonus_tile, uint8_t palace_tile) {
    FastPlayer p{};
    p.seat = seat;
    p.faction = faction;
    p.planning = planning;
    p.home_terrain = planning;
    p.vp = STARTING_VP;
    p.scholars_in_supply = SCHOLARS_TOTAL;
    p.bridges_left = BRIDGES_TOTAL;
    p.buildings_left[1] = 9;
    p.buildings_left[2] = 4;
    p.buildings_left[3] = 3;
    p.buildings_left[4] = 1;
    p.buildings_left[5] = 1;
    p.palace_tile = palace_tile;
    p.bonus_tile = bonus_tile;

    if (planning == TERR_SWAMP) { p.power[0] = 3; p.power[1] = 9; p.power[2] = 0; }
    else if (planning == TERR_FOREST) { p.power[0] = 4; p.power[1] = 8; p.power[2] = 0; }
    else { p.power[0] = 5; p.power[1] = 7; p.power[2] = 0; }

    p.sailing = (planning == TERR_LAKE) ? 1 : 0;

    // 开局学科等级 = 规划板 + 派系
    if (planning == TERR_FOREST) {
        for (int d = 0; d < 4; ++d) p.science[d] += 1;
    }
    switch (faction) {
        case FAC_BLESSED:      for (int d = 0; d < 4; ++d) p.science[d] += 1; break;
        case FAC_FELINES:      p.science[DISC_BANKING] += 1; p.science[DISC_MEDICINE] += 1; break;
        case FAC_GOBLINS:      p.science[DISC_BANKING] += 1; p.science[DISC_ENGINEERING] += 1; break;
        case FAC_ILLUSIONISTS: p.science[DISC_MEDICINE] += 2; break;
        case FAC_MOLES:        p.science[DISC_ENGINEERING] += 2; break;
        case FAC_MONKS:        p.science[DISC_LAW] += 1; break;
        case FAC_NAVIGATORS:   p.science[DISC_LAW] += 3; break;
        case FAC_OMAR:         p.science[DISC_BANKING] += 1; p.science[DISC_ENGINEERING] += 1; break;
        case FAC_PHILOSOPHERS: p.science[DISC_BANKING] += 2; break;
        case FAC_PSYCHICS:     p.science[DISC_BANKING] += 1; p.science[DISC_MEDICINE] += 1; break;
        case FAC_ARISTOCRATS:  p.science[DISC_LAW] += 1; p.science[DISC_ENGINEERING] += 1; break;
        case FAC_MECHAS:       p.science[DISC_ENGINEERING] += 2; break;
        case FAC_URBANEERS:    p.science[DISC_BANKING] += 1; p.science[DISC_LAW] += 1; break;
        case FAC_RIVERGUARDS:  p.science[DISC_LAW] += 1; p.science[DISC_MEDICINE] += 1; break;
        case FAC_FUTURISTS:    p.science[DISC_LAW] += 1; p.science[DISC_MEDICINE] += 1; break;
        default: break;
    }

    if (faction == FAC_LIBELLAS) p.libellas_mask = 0x0Fu;

    // 规划板开局资源 + 派系开局资源 + 开局学科越过 3 级能量
    ResourceBundle start{};
    start.coins = 15;
    start.tools = (planning == TERR_WASTELAND) ? 4 : 3;
    if (planning == TERR_SWAMP) start.scholars = 1;
    if (faction == FAC_GOBLINS || faction == FAC_PSYCHICS) start.tools += 1;
    if (faction == FAC_ARISTOCRATS) start.power += 4;
    if (faction == FAC_MECHAS) start.unlocks += 1;

    for (int d = 0; d < 4; ++d) {
        for (int lv = 1; lv <= p.science[d]; ++lv) start.power = static_cast<int16_t>(start.power + SCIENCE_POWER_GAIN[lv]);
    }
    (void)gain_resources(p, start);
    s.players[seat] = p;
}

int build_initial_workshop_order(const FastState& s, uint8_t out_order[16]) {
    int n = 0;
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction != FAC_MONKS) out_order[n++] = seat;
    }
    for (int i = s.player_count - 1; i >= 0; --i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction != FAC_MONKS) out_order[n++] = seat;
    }
    return n;
}

int build_setup_placement_order(const FastState& s, uint8_t out_order[16]) {
    int n = build_initial_workshop_order(s, out_order);
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction == FAC_OMAR) out_order[n++] = seat;
    }
    return n;
}

bool setup_tower_placed(const FastState& s, uint8_t seat) {
    return count_own_buildings_of(s, seat, STRUCT_TOWER) > 0;
}

int workshops_placed_by(const FastState& s, uint8_t seat) {
    if (s.players[seat].faction == FAC_MONKS) return 0;
    return std::min(2, 9 - static_cast<int>(s.players[seat].buildings_left[STRUCT_WORKSHOP]));
}

bool can_place_setup_tower(const FastState& s, uint8_t seat) {
    return s.players[seat].faction == FAC_OMAR && !setup_tower_placed(s, seat);
}

bool can_place_setup_workshop(const FastState& s, uint8_t seat) {
    if (s.players[seat].faction == FAC_MONKS) return false;
    return workshops_placed_by(s, seat) < 2;
}

int placements_done(const FastState& s) {
    int total = 0;
    for (int seat = 0; seat < s.player_count; ++seat) {
        total += workshops_placed_by(s, static_cast<uint8_t>(seat));
        if (setup_tower_placed(s, static_cast<uint8_t>(seat))) total += 1;
    }
    return total;
}

void finish_setup(FastState& s) {
    s.num_pending = 0;
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction == FAC_FUTURISTS) {
            FastDecision d{};
            d.kind = DEC_CHRONO;
            d.seat = seat;
            push_pending_back(s, d);
        }
    }
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        const FastPlayer& p = s.players[seat];
        if (p.planning == TERR_WASTELAND) {
            FastDecision d{};
            d.kind = DEC_BOOK_COLOR;
            d.seat = seat;
            d.count = 1;
            push_pending_back(s, d);
        }
        if (p.faction == FAC_LIZARDS) {
            uint16_t gid = s.next_group_id++;
            for (int k = 0; k < 2; ++k) {
                FastDecision d{};
                d.kind = DEC_SCIENCE_LEVELS;
                d.seat = seat;
                d.count = 1;
                d.group_id = gid;
                push_pending_back(s, d);
            }
        }
        if (p.faction == FAC_INVENTORS || p.faction == FAC_MONKS) {
            FastDecision d{};
            d.kind = DEC_COMPETENCY;
            d.seat = seat;
            d.options_mask = competency_options_mask(s, seat);
            push_pending_back(s, d);
        }
        if (p.faction == FAC_RIVERGUARDS) {
            FastDecision d{};
            d.kind = DEC_BRIDGE;
            d.seat = seat;
            push_pending_back(s, d);
        }
        if (p.planning == TERR_DESERT) {
            FastDecision d{};
            d.kind = DEC_SPADES;
            d.seat = seat;
            d.count = 1;
            d.dflags = 0; // canBuild = false
            push_pending_back(s, d);
        }
    }
    s.round = 1;
    s.phase = PHASE_INCOME;
}

void continue_setup(FastState& s) {
    // 1. 奥马尔补放中立塔（一般已在放置顺序里放完）
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction == FAC_OMAR && !setup_tower_placed(s, seat)) {
            FastDecision d{};
            d.kind = DEC_PLACE_BUILDING;
            d.seat = seat;
            d.aux = STRUCT_TOWER;
            d.dflags = DF_NEUTRAL;
            s.pending[0] = d;
            s.num_pending = 1;
            return;
        }
    }
    // 2. 僧侣放初始大学
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction == FAC_MONKS && s.players[seat].buildings_left[STRUCT_UNIVERSITY] > 0) {
            FastDecision d{};
            d.kind = DEC_PLACE_BUILDING;
            d.seat = seat;
            d.aux = STRUCT_UNIVERSITY;
            s.pending[0] = d;
            s.num_pending = 1;
            return;
        }
    }
    finish_setup(s);
}

void advance_initial_workshops(FastState& s) {
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        if (s.players[seat].faction == FAC_FUTURISTS && !s.players[seat].has_futurist) {
            FastDecision d{};
            d.kind = DEC_FUTURIST_SETUP;
            d.seat = seat;
            s.pending[0] = d;
            s.num_pending = 1;
            return;
        }
    }
    uint8_t order[16];
    int n_ord = build_setup_placement_order(s, order);
    int k = placements_done(s);
    if (k < n_ord) {
        FastDecision d{};
        d.kind = DEC_INITIAL_WORKSHOP;
        d.seat = order[k];
        s.pending[0] = d;
        s.num_pending = 1;
        return;
    }
    continue_setup(s);
}

int draft_picks_made(const FastState& s) {
    int cnt = 0;
    for (int p = 0; p < s.player_count; ++p) {
        const auto& pk = s.board.draft.picks[p];
        if (pk.planning >= 0) cnt++;
        if (pk.faction >= 0) cnt++;
        if (pk.bonus_tile >= 0) cnt++;
        if (pk.palace_tile > 0) cnt++;
    }
    return cnt;
}

uint8_t draft_seat_at(const FastState& s, int k) {
    int n = s.player_count;
    int lap = k / n;
    int pos = k % n;
    bool forward_turn = (s.setup_kind == SETUP_DRAFT_SNAKE) ? (lap % 2 == 0) : (lap % 2 == 1);
    return forward_turn ? s.turn_order[pos] : s.turn_order[n - 1 - pos];
}

// ---------------- 城市结算与派系触发 (city.ts & faction.ts) ----------------

int city_bridge_power(const FastPlayer& p) {
    return player_has_innov(p, INNOV_PONTE_VECCHIO) ? 1 : 0;
}

int city_min_power(const FastPlayer& p) {
    return active_palace(p) == 8 ? 6 : CITY_MIN_POWER;
}

bool is_city_group(const FastState& s, uint8_t seat, Bit81 group_mask) {
    const FastPlayer& p = s.players[seat];
    int min_pwr = city_min_power(p);
    int br_pwr = city_bridge_power(p);

    int within_bridges = 0;
    for (int i = 0; i < s.num_bridges; ++i) {
        if (s.bridges[i].owner != seat) continue;
        if (group_mask.test(s.bridges[i].a) || group_mask.test(s.bridges[i].b)) within_bridges++;
    }

    int power = br_pwr * within_bridges;
    int count = 0;
    int required = CITY_MIN_BUILDINGS;
    Bit81 tmp = group_mask;
    while (tmp.any()) {
        int hx = tmp.pop_lsb();
        uint8_t st = s.struct_type[hx];
        power += hex_structure_power(s, hx);
        count += (s.struct_flags[hx] & STRUCT_FLAG_ANNEX) ? 2 : 1;
        if (st == STRUCT_UNIVERSITY) required = std::min(required, 3);
        if (st == STRUCT_MONUMENT) required = std::min(required, 2);
    }
    return power >= min_pwr && count >= required;
}

// 按 G_TOPO.lex_order 连通分量遍历，确保与 TS groupHexes 顺序 100% 一致
int extract_seat_components(const FastState& s, uint8_t seat, Bit81 subset_mask, Bit81 out_comps[24]) {
    Bit81 visited{};
    int n_comps = 0;
    for (int li = 0; li < NUM_LAND; ++li) {
        int start = G_TOPO.lex_order[li];
        if (!subset_mask.test(start) || visited.test(start)) continue;
        Bit81 comp{};
        Bit81 frontier = Bit81::single(start);
        visited.set(start);
        while (frontier.any()) {
            int cur = frontier.pop_lsb();
            comp.set(cur);
            Bit81 nbs = (G_TOPO.adj_land[cur] | seat_bridge_neighbors(s, seat, cur)) & subset_mask & (~visited);
            visited |= nbs;
            frontier |= nbs;
        }
        out_comps[n_comps++] = comp;
    }
    return n_comps;
}

void join_city_mask(FastState& s, Bit81 mask, int cid) {
    s.cities[cid].hex_mask |= mask;
    Bit81 tmp = mask;
    while (tmp.any()) {
        int hx = tmp.pop_lsb();
        s.city_id[hx] = static_cast<int8_t>(cid);
    }
}

void update_cities_for_seat(FastState& s, uint8_t seat, EventBuf& city_ev) {
    // 1. 相邻建筑并入已有城市
    Bit81 all_own = s.seat_struct[seat];
    Bit81 comps[24];
    int nc = extract_seat_components(s, seat, all_own, comps);
    for (int i = 0; i < nc; ++i) {
        int found_cid = -1;
        Bit81 joining{};
        for (int li = 0; li < NUM_LAND; ++li) {
            int hx = G_TOPO.lex_order[li];
            if (!comps[i].test(hx)) continue;
            if (s.city_id[hx] >= 0) {
                if (found_cid < 0) found_cid = s.city_id[hx];
            } else {
                joining.set(hx);
            }
        }
        if (found_cid >= 0 && joining.any()) {
            join_city_mask(s, joining, found_cid);
        }
    }

    // 2. 剩余自由建筑组成新城市
    FastDecision new_decs[8];
    int n_decs = 0;
    while (true) {
        Bit81 free_mask{};
        Bit81 tmp = s.seat_struct[seat];
        while (tmp.any()) {
            int hx = tmp.pop_lsb();
            if (s.city_id[hx] < 0) free_mask.set(hx);
        }
        if (free_mask.empty()) break;
        Bit81 fcomps[24];
        int nfc = extract_seat_components(s, seat, free_mask, fcomps);
        int pick = -1;
        for (int i = 0; i < nfc; ++i) {
            if (is_city_group(s, seat, fcomps[i])) { pick = i; break; }
        }
        if (pick < 0 || s.num_cities >= MAX_CITIES) break;

        int cid = s.num_cities++;
        s.cities[cid] = {seat, -1, -1, {}};
        join_city_mask(s, fcomps[pick], cid);
        city_ev.push(EV_CITY_FOUNDED, seat, static_cast<int8_t>(cid), 0);

        uint32_t opts = city_tile_options_mask(s);
        if (opts != 0 && n_decs < 8) {
            FastDecision d{};
            d.kind = DEC_CITY_TILE;
            d.seat = seat;
            d.aux = static_cast<uint8_t>(cid + 1);
            d.group_id = static_cast<uint16_t>(60000 + seat);
            d.options_mask = opts;
            new_decs[n_decs++] = d;
        }
    }
    for (int i = n_decs - 1; i >= 0; --i) {
        push_pending_front(s, new_decs[i]);
    }
}

Bit81 river_city_group(const FastState& s, uint8_t seat, int river_idx) {
    Bit81 free_mask{};
    Bit81 tmp = s.seat_struct[seat];
    while (tmp.any()) {
        int hx = tmp.pop_lsb();
        if (s.city_id[hx] < 0) free_mask.set(hx);
    }
    if (free_mask.empty()) return {};
    Bit81 around = G_TOPO.river_adj_land[river_idx];
    Bit81 comps[24];
    int nc = extract_seat_components(s, seat, free_mask, comps);
    Bit81 merged{};
    int touched = 0;
    for (int i = 0; i < nc; ++i) {
        if ((comps[i] & around).any()) {
            touched++;
            merged |= comps[i];
        }
    }
    return touched >= 2 ? merged : Bit81{};
}

uint64_t river_city_options_mask(const FastState& s, uint8_t seat) {
    if (s.phase != PHASE_ACTIONS || active_palace(s.players[seat]) != 14) return 0;
    uint64_t used_rivers = 0;
    for (int i = 0; i < s.num_cities; ++i) {
        if (s.cities[i].river_idx >= 0) used_rivers |= (1ULL << s.cities[i].river_idx);
    }
    uint64_t res = 0;
    for (int r = 0; r < NUM_RIVERS; ++r) {
        if ((used_rivers >> r) & 1ULL) continue;
        Bit81 grp = river_city_group(s, seat, r);
        if (grp.any() && is_city_group(s, seat, grp)) res |= (1ULL << r);
    }
    return res;
}

void faction_city_rewards_inplace(FastState& s, uint8_t seat, int city_id) {
    FastPlayer& p = s.players[seat];
    FastDecision decs[12];
    int nd = 0;

    // 1. 能力板 cityVpBook
    if (player_has_comp(p, COMP_CITY_VP_BOOK)) {
        p.vp = static_cast<int16_t>(p.vp + 4);
        FastDecision bd{};
        bd.kind = DEC_BOOK_COLOR;
        bd.seat = seat;
        bd.count = 1;
        decs[nd++] = bd;
    }

    // 2. 创新板老桥 ponteVecchio
    if (city_id >= 0 && city_id < s.num_cities && player_has_innov(p, INNOV_PONTE_VECCHIO)) {
        Bit81 cmask = s.cities[city_id].hex_mask;
        int n = 0;
        for (int i = 0; i < s.num_bridges; ++i) {
            if (s.bridges[i].owner == seat && (cmask.test(s.bridges[i].a) || cmask.test(s.bridges[i].b))) n++;
        }
        if (n > 0) {
            p.coins = static_cast<int16_t>(p.coins + 2 * n);
            uint16_t gid = (n > 1) ? s.next_group_id++ : 0;
            for (int k = 0; k < n && nd < 12; ++k) {
                FastDecision ld{};
                ld.kind = DEC_SCIENCE_LEVELS;
                ld.seat = seat;
                ld.count = 2;
                ld.group_id = gid;
                decs[nd++] = ld;
            }
        }
    }

    // 3. 派系组城能力（猫人族、蜥蜴、城市规划师）
    if (p.faction == FAC_FELINES) {
        uint16_t gid = s.next_group_id++;
        for (int i = 0; i < 3 && nd < 12; ++i) {
            FastDecision ld{};
            ld.kind = DEC_SCIENCE_LEVELS;
            ld.seat = seat;
            ld.count = 1;
            ld.group_id = gid;
            decs[nd++] = ld;
        }
        if (nd < 12) {
            FastDecision bd{};
            bd.kind = DEC_BOOK_COLOR;
            bd.seat = seat;
            bd.count = 1;
            decs[nd++] = bd;
        }
    } else if (p.faction == FAC_LIZARDS) {
        FastDecision sd{};
        sd.kind = DEC_SPADES;
        sd.seat = seat;
        sd.count = 1;
        sd.dflags = DF_CAN_BUILD | DF_FREE_WORKSHOP;
        decs[nd++] = sd;
    } else if (p.faction == FAC_URBANEERS) {
        gain_power(p.power, 3);
        FastDecision ud{};
        ud.kind = DEC_UPGRADE_WORKSHOP;
        ud.seat = seat;
        decs[nd++] = ud;
    }

    if (nd == 0) return;
    uint8_t target_aux = static_cast<uint8_t>(city_id + 1);
    int pos = -1;
    for (int i = 0; i < s.num_pending; ++i) {
        if (s.pending[i].kind == DEC_CITY_TILE && s.pending[i].aux == target_aux) {
            pos = i;
            break;
        }
    }
    int ins_at = pos + 1; // 找不到时 pos = -1 -> 插在 0（最前面）
    for (int i = 0; i < nd; ++i) {
        insert_pending_at(s, ins_at + i, decs[i]);
    }
}

void faction_triggers_inplace(FastState& s, const EventBuf& ev, Phase before_phase) {
    for (int i = 0; i < ev.len; ++i) {
        const auto& e = ev.items[i];
        FastPlayer& p = s.players[e.seat];
        if (e.type == EV_TERRAFORMED && p.faction == FAC_GOBLINS && e.a > 0) {
            p.coins = static_cast<int16_t>(p.coins + 2 * e.a);
        }
        if (e.type == EV_BUILT && e.a == STRUCT_WORKSHOP && p.faction == FAC_NAVIGATORS
            && before_phase != PHASE_SETUP && e.hex >= 0 && G_TOPO.riverside_mask.test(e.hex)) {
            p.vp = static_cast<int16_t>(p.vp + 2);
            if (is_enhanced(s)) p.coins = static_cast<int16_t>(p.coins + 1);
        }
        if (e.type == EV_TILE_COMPETENCY) {
            uint8_t disc = 0;
            int row = 0;
            find_competency_pos(s, e.a, disc, row);
            if (p.faction == FAC_LIBELLAS && p.libellas_mask != 0) {
                FastDecision ld{};
                ld.kind = DEC_LIBELLAS_TILE;
                ld.seat = e.seat;
                ld.aux = disc;
                ld.options_mask = p.libellas_mask;
                push_pending_front(s, ld);
            }
            if (p.faction == FAC_PHILOSOPHERS) {
                p.books[disc]++;
            }
        }
        if (e.type == EV_CITY_FOUNDED) {
            faction_city_rewards_inplace(s, e.seat, e.hex);
        }
        if ((e.type == EV_UPGRADED || e.type == EV_BUILT)
            && (e.a == STRUCT_PALACE || e.a == STRUCT_UNIVERSITY)
            && p.faction == FAC_ARISTOCRATS) {
            p.tools = static_cast<int16_t>(p.tools + 1);
            FastDecision sd{};
            sd.kind = DEC_SPADES;
            sd.seat = e.seat;
            sd.count = (s.player_count <= 2) ? 2 : 3;
            sd.dflags = DF_CAN_BUILD;
            push_pending_back(s, sd);
        }
        if (e.type == EV_BOOK_ACTION_RES && p.faction == FAC_MECHAS) {
            p.vp = static_cast<int16_t>(p.vp + 3);
            FastDecision ld{};
            ld.kind = DEC_SCIENCE_LEVELS;
            ld.seat = e.seat;
            ld.count = 1;
            push_pending_back(s, ld);
        }
    }
}

void refresh_pending_decisions_inplace(FastState& s) {
    // 1. refreshCompetencyDecisions
    int write = 0;
    for (int i = 0; i < s.num_pending; ++i) {
        FastDecision d = s.pending[i];
        if (d.kind == DEC_COMPETENCY) {
            d.options_mask &= competency_options_mask(s, d.seat);
            if (d.options_mask == 0) continue;
        }
        s.pending[write++] = d;
    }
    s.num_pending = static_cast<uint8_t>(write);

    // 2. refreshScienceKeyDecisions
    write = 0;
    for (int i = 0; i < s.num_pending; ++i) {
        const FastDecision& d = s.pending[i];
        if (d.kind == DEC_SCIENCE_KEY) {
            const FastPlayer& p = s.players[d.seat];
            bool keep = p.science[d.aux] <= SCIENCE_KEY_THRESHOLD
                && science_cap(s, d.seat, d.aux) > SCIENCE_KEY_THRESHOLD;
            if (!keep) continue;
        }
        s.pending[write++] = d;
    }
    s.num_pending = static_cast<uint8_t>(write);
}

void action_points_inplace(FastState& s, const EventBuf& ev) {
    if (s.phase != PHASE_ACTIONS) return;
    const auto rs = get_round_score_def(s.board.round_scores[s.round - 1]);
    ScoreActionKind fin_act = SA_NONE;
    int fin_vp = 0;
    if (s.round == LAST_ROUND) get_final_round_score_def(s.board.final_round_score, fin_act, fin_vp);

    for (int i = 0; i < ev.len; ++i) {
        const auto& e = ev.items[i];
        int done[NUM_SCORE_ACTIONS] = {};
        switch (e.type) {
            case EV_BUILT:
                if (e.a == STRUCT_WORKSHOP) {
                    done[SA_WORKSHOP] = 1;
                    if (e.hex >= 0 && G_TOPO.riverside_mask.test(e.hex)) done[SA_RIVER_WORKSHOP] = 1;
                    if (e.hex >= 0 && G_TOPO.border_mask.test(e.hex)) done[SA_BORDER_WORKSHOP] = 1;
                } else if (e.a == STRUCT_GUILD) done[SA_GUILD] = 1;
                else if (e.a == STRUCT_SCHOOL) done[SA_SCHOOL] = 1;
                else if (e.a == STRUCT_PALACE || e.a == STRUCT_UNIVERSITY) done[SA_BIG_BUILDING] = 1;
                break;
            case EV_UPGRADED:
            case EV_DOWNGRADED:
                if (e.a == STRUCT_GUILD) done[SA_GUILD] = 1;
                else if (e.a == STRUCT_SCHOOL) done[SA_SCHOOL] = 1;
                else if (e.a == STRUCT_PALACE || e.a == STRUCT_UNIVERSITY) done[SA_BIG_BUILDING] = 1;
                break;
            case EV_TERRAFORMED:
                done[SA_SPADE] = e.a;
                break;
            case EV_SCIENCE:
                done[SA_LEVEL] = e.a;
                break;
            case EV_SCHOLAR_SENT:
                done[SA_SCHOLAR] = 1;
                break;
            case EV_TRACK:
                done[SA_TRACK] = e.a;
                break;
            case EV_TILE_CITY:
                done[SA_CITY] = 1;
                break;
            case EV_TILE_INNOVATION:
                done[SA_INNOVATION] = 1;
                break;
            default:
                break;
        }

        FastPlayer& p = s.players[e.seat];
        int add = 0;
        if (rs.action != SA_NONE) add += done[rs.action] * rs.vp;
        if (fin_act != SA_NONE) add += done[fin_act] * fin_vp;

        if (p.bonus_tile == BON_RIVER_WORKSHOP) add += done[SA_RIVER_WORKSHOP] * 2;
        else if (p.bonus_tile == BON_SCHOLAR_SEND) add += done[SA_SCHOLAR] * 2;
        else if (p.bonus_tile == BON_GUILD_BUILD) add += done[SA_GUILD] * 3;

        int pal = active_palace(p);
        if (pal == 12) add += done[SA_WORKSHOP] * 2;
        else if (pal == 13) add += done[SA_GUILD] * 3;

        if (player_has_comp(p, COMP_BORDER_WORKSHOP_VP)) add += done[SA_BORDER_WORKSHOP] * 3;
        if (player_has_comp(p, COMP_SCHOLAR_VP)) add += done[SA_SCHOLAR] * 2;

        if (add > 0) p.vp = static_cast<int16_t>(p.vp + add);
    }
}

void futurist_profits_inplace(FastState& s) {
    if (s.phase == PHASE_ENDED || !s.players_ready) return;
    for (int seat = 0; seat < s.player_count; ++seat) {
        FastPlayer& p = s.players[seat];
        if (!p.has_futurist) continue;
        FastDecision decs[6];
        int nd = 0;
        if (p.futurist_p30 != FP30_NONE && p.vp >= 30) {
            if (p.futurist_p30 == FP30_COINS) p.coins = static_cast<int16_t>(p.coins + 4);
            else {
                FastDecision cd{};
                cd.kind = DEC_CHRONO;
                cd.seat = static_cast<uint8_t>(seat);
                decs[nd++] = cd;
            }
            p.futurist_p30 = FP30_NONE;
        }
        if (p.futurist_p40 != FP40_NONE && p.vp >= 40) {
            if (p.futurist_p40 == FP40_TOOLS) p.tools = static_cast<int16_t>(p.tools + 3);
            else {
                uint16_t gid = s.next_group_id++;
                for (int i = 0; i < 4; ++i) {
                    FastDecision ld{};
                    ld.kind = DEC_SCIENCE_LEVELS;
                    ld.seat = static_cast<uint8_t>(seat);
                    ld.count = 1;
                    ld.group_id = gid;
                    decs[nd++] = ld;
                }
            }
            p.futurist_p40 = FP40_NONE;
        }
        for (int i = nd - 1; i >= 0; --i) push_pending_front(s, decs[i]);
    }
}

// ---------------- 建宫殿、拿能力板、研发创新立刻生效奖励 ----------------

void apply_palace_bonus_inplace(FastState& s, uint8_t seat, EventBuf& ev) {
    FastPlayer& p = s.players[seat];
    int tile = active_palace(p);
    if (tile == 0) return;

    FastDecision decs[8];
    int nd = 0;

    if (tile == 10) {
        gain_power(p.power, 12);
        FastDecision bd{};
        bd.kind = DEC_BOOK_COLOR;
        bd.seat = seat;
        bd.count = 2;
        decs[nd++] = bd;
    } else if (tile == 17) {
        p.vp = static_cast<int16_t>(p.vp + 10);
    } else if (tile == 20) {
        ResourceBundle b{};
        b.scholars = 1;
        (void)gain_resources(p, b);
        uint16_t gid = s.next_group_id++;
        for (int i = 0; i < 4; ++i) {
            FastDecision ld{};
            ld.kind = DEC_SCIENCE_LEVELS;
            ld.seat = seat;
            ld.count = 1;
            ld.group_id = gid;
            decs[nd++] = ld;
        }
    } else if (tile == 5) {
        uint32_t opts = competency_options_mask(s, seat);
        if (opts != 0) {
            FastDecision cd{};
            cd.kind = DEC_COMPETENCY;
            cd.seat = seat;
            cd.options_mask = opts;
            decs[nd++] = cd;
        }
    } else if (tile == 11) {
        uint32_t opts = city_tile_options_mask(s);
        if (opts != 0) {
            FastDecision cd{};
            cd.kind = DEC_CITY_TILE;
            cd.seat = seat;
            cd.aux = 0; // cityId = -1 -> aux = 0
            cd.options_mask = opts;
            decs[nd++] = cd;
        }
    } else if (tile == 16) {
        FastDecision pd{};
        pd.kind = DEC_PLACE_BUILDING;
        pd.seat = seat;
        pd.aux = STRUCT_GUILD;
        decs[nd++] = pd;
    } else if (tile == 15) {
        uint16_t pack_id = s.next_group_id++;
        FastDecision d_sp{};
        d_sp.kind = DEC_SPADES;
        d_sp.seat = seat;
        d_sp.count = 2;
        d_sp.dflags = DF_CAN_BUILD;
        d_sp.group_id = pack_id;
        d_sp.pack_part = 1;
        decs[nd++] = d_sp;

        for (int k = 0; k < 2; ++k) {
            FastDecision d_br{};
            d_br.kind = DEC_BRIDGE;
            d_br.seat = seat;
            d_br.group_id = pack_id;
            d_br.pack_part = 2;
            decs[nd++] = d_br;
        }

        FastDecision d_bk{};
        d_bk.kind = DEC_BOOK_COLOR;
        d_bk.seat = seat;
        d_bk.count = 2;
        d_bk.group_id = pack_id;
        d_bk.pack_part = 3;
        decs[nd++] = d_bk;
    }

    for (int i = nd - 1; i >= 0; --i) push_pending_front(s, decs[i]);

    if (tile == 11) {
        faction_city_rewards_inplace(s, seat, -1);
    }
    if (tile == 14) {
        advance_track_free_inplace(s, seat, 0, 2, ev);
    }
}

void innovation_cost_of(const FastState& s, uint8_t seat, const FastInnovSpace& sp, uint8_t out_books[5], int& out_coins) {
    const FastPlayer& p = s.players[seat];
    int extra = 0;
    if (p.num_innovations == 1) extra = (p.planning == TERR_WASTELAND) ? 0 : 1;
    else if (p.num_innovations == 2) extra = 2;
    for (int d = 0; d < 4; ++d) out_books[d] = sp.books[d];
    out_books[4] = static_cast<uint8_t>(sp.books[4] + extra);

    bool has_pal = (p.buildings_left[STRUCT_PALACE] == 0) || (count_own_buildings_of(s, seat, STRUCT_PALACE) > 0);
    out_coins = has_pal ? 0 : INNOVATION_COINS_NO_PALACE;
}

int count_building_shapes(const FastState& s, uint8_t seat) {
    uint8_t mask = 0;
    Bit81 m = s.seat_struct[seat];
    while (m.any()) {
        int hx = m.pop_lsb();
        mask |= (1u << s.struct_type[hx]);
    }
    return __builtin_popcount(mask);
}

// 官方无 DIY (INNOVATIONS_BASE 优先于 INNOVATIONS) 创新板块即时点数
int innovation_immediate_vp(const FastState& s, uint8_t seat, uint8_t tile) {
    const FastPlayer& p = s.players[seat];
    switch (tile) {
        case INNOV_COLLEGES: // INNOVATIONS_BASE: 5 per school
            return 5 * count_own_buildings_of(s, seat, STRUCT_SCHOOL);
        case INNOV_LIBRARIES: {
            int lv[4] = {p.science[0], p.science[1], p.science[2], p.science[3]};
            std::sort(lv, lv + 4, std::greater<int>());
            return lv[0] + lv[1];
        }
        case INNOV_STEEL: { // INNOVATIONS_BASE: [[3,18],[2,12],[1,8]]
            Bit81 own = s.seat_struct[seat];
            int n = 0;
            for (int i = 0; i < s.num_bridges; ++i) {
                if (s.bridges[i].owner == seat && (own.test(s.bridges[i].a) || own.test(s.bridges[i].b))) n++;
            }
            return n >= 3 ? 18 : (n == 2 ? 12 : (n == 1 ? 8 : 0));
        }
        case INNOV_COMMUNICATIONS: { // INNOVATIONS_BASE: [[6,18],[5,12],[4,8]]
            Bit81 comps[24];
            int n = extract_seat_components(s, seat, s.seat_struct[seat], comps);
            return n >= 6 ? 18 : (n == 5 ? 12 : (n == 4 ? 8 : 0));
        }
        case INNOV_LEAGUE_OF_CITIES: // INNOVATIONS_BASE: 5 per cityTile
            return 5 * p.num_city_tiles;
        case INNOV_SEWERAGE:
            return 2 * count_own_buildings_of(s, seat, STRUCT_WORKSHOP);
        case INNOV_CENSUS: { // INNOVATIONS_BASE: [[11,18],[9,12],[7,8]]
            int n = s.seat_struct[seat].count();
            return n >= 11 ? 18 : (n >= 9 ? 12 : (n >= 7 ? 8 : 0));
        }
        case INNOV_METROPOLIS: { // [[8,24],[7,18],[6,12]]
            Bit81 comps[24];
            int nc = extract_seat_components(s, seat, s.seat_struct[seat], comps);
            int best = 0;
            for (int i = 0; i < nc; ++i) best = std::max(best, comps[i].count());
            return best >= 8 ? 24 : (best == 7 ? 18 : (best == 6 ? 12 : 0));
        }
        case INNOV_CONSTITUTION: {
            int pwr = 0;
            Bit81 m = s.seat_struct[seat];
            while (m.any()) pwr += hex_structure_power(s, m.pop_lsb());
            return pwr;
        }
        default:
            return 0;
    }
}

void apply_innovation_bonus_inplace(FastState& s, uint8_t seat, uint8_t tile, EventBuf& ev) {
    FastPlayer& p = s.players[seat];
    ResourceBundle gain{};
    gain.vp = static_cast<int16_t>(innovation_immediate_vp(s, seat, tile));
    if (tile == INNOV_MONUMENT) gain.vp = static_cast<int16_t>(gain.vp + 7);
    if (tile == INNOV_ARCHITECTURE) gain.vp = static_cast<int16_t>(gain.vp + 10);
    if (tile == INNOV_STEAM_POWER) gain.scholars = 1;
    if (tile == INNOV_DEUS_EX_MACHINA) gain.gray_books = 1; // INNOVATIONS_BASE: +1 gray book, 1 level each!

    int books = gain_resources(p, gain);
    FastDecision decs[10];
    int nd = 0;
    if (books > 0) {
        FastDecision bd{};
        bd.kind = DEC_BOOK_COLOR;
        bd.seat = seat;
        bd.count = static_cast<uint8_t>(books);
        decs[nd++] = bd;
    }
    if (tile == INNOV_PALACE) {
        p.power[2] = static_cast<uint8_t>(p.power[2] + 2); // INNOVATIONS_BASE: tokens = 2
    }

    uint8_t neutral_st = STRUCT_NONE;
    if (tile == INNOV_PALACE) neutral_st = STRUCT_PALACE;
    else if (tile == INNOV_WORKSHOP) neutral_st = STRUCT_WORKSHOP;
    else if (tile == INNOV_SCHOOL) neutral_st = STRUCT_SCHOOL;
    else if (tile == INNOV_UNIVERSITY) neutral_st = STRUCT_UNIVERSITY;
    else if (tile == INNOV_MONUMENT) neutral_st = STRUCT_MONUMENT;
    else if (tile == INNOV_GUILD) neutral_st = STRUCT_GUILD;

    if (neutral_st != STRUCT_NONE) {
        FastDecision ndec{};
        ndec.kind = DEC_NEUTRAL_BUILDING;
        ndec.seat = seat;
        ndec.aux = neutral_st;
        decs[nd++] = ndec;
    }
    if (tile == INNOV_PONTE_VECCHIO) {
        FastDecision bdec{};
        bdec.kind = DEC_BRIDGE;
        bdec.seat = seat;
        bdec.dflags = DF_NEUTRAL; // whiteBridge
        decs[nd++] = bdec;
    }
    if (tile == INNOV_SCHOOL) {
        uint32_t opts = competency_options_mask(s, seat);
        if (opts != 0) {
            FastDecision cdec{};
            cdec.kind = DEC_COMPETENCY;
            cdec.seat = seat;
            cdec.options_mask = opts;
            decs[nd++] = cdec;
        }
    }
    if (tile == INNOV_ARCHITECTURE) {
        int shapes = count_building_shapes(s, seat);
        uint16_t gid = (shapes > 1) ? s.next_group_id++ : 0;
        for (int i = 0; i < shapes && nd < 10; ++i) {
            FastDecision ldec{};
            ldec.kind = DEC_SCIENCE_LEVELS;
            ldec.seat = seat;
            ldec.count = 1;
            ldec.group_id = gid;
            decs[nd++] = ldec;
        }
    }

    for (int i = nd - 1; i >= 0; --i) push_pending_front(s, decs[i]);

    if (tile == INNOV_DEUS_EX_MACHINA) {
        for (uint8_t d = 0; d < 4; ++d) advance_science_inplace(s, seat, d, 1, false, false, ev);
    }
    if (tile == INNOV_STEAM_POWER) {
        advance_track_free_inplace(s, seat, 0, 1, ev);
        advance_track_free_inplace(s, seat, 1, 1, ev);
    }
}

// ---------------- 吸能结算 (leech.ts & endturn.ts) ----------------

void settle_leeches_for_seat(FastState& s, uint8_t seat) {
    FastPlayer& p = s.players[seat];
    for (bool again = true; again;) {
        again = false;
        FastDecision kept[MAX_PENDING];
        int nk = 0;
        for (int i = 0; i < s.num_pending; ++i) {
            FastDecision d = s.pending[i];
            if (d.kind != DEC_LEECH || d.seat != seat) {
                kept[nk++] = d;
                continue;
            }
            int pwr = 0, cost = 0;
            if (!compute_leech_offer(d.count, p.power, p.vp, pwr, cost)) continue;
            if (cost == 0) {
                gain_power(p.power, pwr);
                again = true;
                continue;
            }
            d.count = static_cast<uint8_t>(pwr);
            d.aux = static_cast<uint8_t>(cost);
            kept[nk++] = d;
        }
        for (int i = 0; i < nk; ++i) s.pending[i] = kept[i];
        s.num_pending = static_cast<uint8_t>(nk);
    }
}

void emit_leech_decisions_for_build(FastState& s, uint8_t builder, int hex, int max_bridges) {
    int totals[MAX_PLAYERS] = {0, 0, 0, 0};
    Bit81 adj = G_TOPO.adj_land[hex] | all_bridge_neighbors(s, hex, max_bridges);
    adj.reset(hex);
    while (adj.any()) {
        int nb = adj.pop_lsb();
        if (s.struct_type[nb] != STRUCT_NONE && s.struct_owner[nb] != static_cast<int8_t>(builder)) {
            totals[s.struct_owner[nb]] += hex_structure_power(s, nb);
        }
    }

    int start_idx = 0;
    for (int i = 0; i < s.player_count; ++i) {
        if (s.turn_order[i] == builder) { start_idx = i; break; }
    }
    for (int step = 1; step < s.player_count; ++step) {
        uint8_t seat = s.turn_order[(start_idx + step) % s.player_count];
        int offered = totals[seat];
        if (offered <= 0) continue;
        FastPlayer& p = s.players[seat];
        int pwr = 0, cost = 0;
        if (!compute_leech_offer(offered, p.power, p.vp, pwr, cost)) continue;
        if (cost == 0) {
            gain_power(p.power, pwr);
            settle_leeches_for_seat(s, seat);
        } else {
            FastDecision ld{};
            ld.kind = DEC_LEECH;
            ld.seat = seat;
            ld.count = static_cast<uint8_t>(pwr);
            ld.aux = static_cast<uint8_t>(cost);
            push_pending_back(s, ld);
        }
    }
}

int next_active_seat(const FastState& s, uint8_t cur_seat) {
    int start = 0;
    for (int i = 0; i < s.player_count; ++i) {
        if (s.turn_order[i] == cur_seat) { start = i; break; }
    }
    for (int step = 1; step <= s.player_count; ++step) {
        uint8_t nxt = s.turn_order[(start + step) % s.player_count];
        if (!s.players[nxt].passed) return nxt;
    }
    return -1;
}

// ---------------- 终局排名计分辅助 ----------------

void compute_rank_points(const int* values, int n, const int* prizes, int n_prizes, int min_val, int* out_pts) {
    for (int i = 0; i < n; ++i) out_pts[i] = 0;
    int idx[MAX_PLAYERS];
    int m = 0;
    for (int i = 0; i < n; ++i) {
        if (values[i] >= min_val) idx[m++] = i;
    }
    std::sort(idx, idx + m, [&](int a, int b) { return values[a] > values[b]; });
    int place = 0;
    while (place < m && place < n_prizes) {
        int val = values[idx[place]];
        int end = place + 1;
        while (end < m && values[idx[end]] == val) end++;
        int cnt = end - place;
        int pool = 0;
        for (int p = place; p < end && p < n_prizes; ++p) pool += prizes[p];
        int share = pool / cnt;
        for (int p = place; p < end; ++p) out_pts[idx[p]] = share;
        place = end;
    }
}

} // namespace

// ---------------- detail 跨模块实现：收入、科学奖励与轮次自动推进 ----------------

namespace detail {

ResourceBundle compute_player_income(const FastState& s, uint8_t seat) {
    const FastPlayer& p = s.players[seat];
    ResourceBundle tot{};

    // 1. 规划板基础收入 + 已建建筑暴露收入
    tot.tools = 1;
    if (p.planning == TERR_MOUNTAIN) tot.coins = 2;

    int w_built = 9 - p.buildings_left[STRUCT_WORKSHOP];
    for (int i = 0; i < w_built; ++i) {
        if (i != 4) tot.tools++;
    }
    int g_built = 4 - p.buildings_left[STRUCT_GUILD];
    for (int i = 0; i < g_built; ++i) {
        tot.power = static_cast<int16_t>(tot.power + (i < 2 ? 1 : 2));
        tot.coins = static_cast<int16_t>(tot.coins + ((p.planning == TERR_MOUNTAIN && i == 0) ? 3 : 2));
    }
    tot.scholars = static_cast<int16_t>((3 - p.buildings_left[STRUCT_SCHOOL]) + (1 - p.buildings_left[STRUCT_UNIVERSITY]));

    // 2. 已建宫殿收入
    int pal = active_palace(p);
    switch (pal) {
        case 1:  tot.power += 5; break;
        case 3:
        case 4:
        case 17: tot.power += 2; break;
        case 5:
        case 7:  tot.power += 4; break;
        case 6:
        case 16:
        case 19: tot.power += 2; tot.gray_books += 1; break;
        case 8:  tot.coins += 2; tot.power += 2; tot.tools += 1; break;
        case 9:  tot.scholars += 1; break;
        case 10: tot.coins += 6; break;
        case 11: tot.tools += 1; break;
        case 12: tot.power += 8; break;
        case 14:
        case 15: tot.power += 6; break;
        case 18: tot.power += 4; tot.scholars += 1; break;
        case 20: tot.power += 4; tot.coins += 4; break;
        default: break;
    }

    // 3. 回合奖励板块收入
    switch (p.bonus_tile) {
        case BON_SCHOLAR_SEND:     tot.scholars += 1; break;
        case BON_GUILD_BUILD:      tot.power += 3; break;
        case BON_BIG_BUILDINGS_PASS: tot.tools += 1; break;
        case BON_SPADE_ACTION:
        case BON_BRIDGE_ACTION:    tot.gray_books += 1; break;
        case BON_LEVEL_ACTION:     tot.tools += 2; break;
        case BON_SCHOOLS_PASS:     tot.coins += 4; break;
        case BON_POWER4_COINS2:    tot.power += 4; tot.coins += 2; break;
        case BON_COINS6:           tot.coins += 6; break;
        case BON_TIME_TRAVEL:      tot.power += 4; break;
        case BON_BRIDGE_PASS:      tot.coins += 3; break;
        default: break;
    }

    // 4. 学科 >= 9 级收入
    if (p.science[DISC_BANKING] >= SCIENCE_INCOME_LEVEL) tot.coins += 3;
    if (p.science[DISC_LAW] >= SCIENCE_INCOME_LEVEL) tot.power += 6;
    if (p.science[DISC_ENGINEERING] >= SCIENCE_INCOME_LEVEL) tot.tools += 1;
    if (p.science[DISC_MEDICINE] >= SCIENCE_INCOME_LEVEL) tot.vp += 3;

    // 5. 能力板块收入
    for (int i = 0; i < p.num_competencies; ++i) {
        switch (p.competencies[i]) {
            case COMP_INCOME_BOOK_POWER: tot.gray_books += 1; tot.power += 1; break;
            case COMP_INCOME_TOOL_LEVEL: tot.tools += 1; break;
            case COMP_TOWER:             tot.power += 2; tot.coins += 2; break;
            case COMP_INCOME_VP_COINS:   tot.vp += 3; tot.coins += 2; break;
            default: break;
        }
    }

    // 6. 创新板块收入（INNOVATIONS_BASE 数值！）
    for (int i = 0; i < p.num_innovations; ++i) {
        switch (p.innovations[i]) {
            case INNOV_PALACE:     tot.power += 4; break;
            case INNOV_WORKSHOP:   tot.tools += 3; break;
            case INNOV_UNIVERSITY: tot.vp += 2; break;
            case INNOV_GUILD:      tot.coins += 5; break;
            default: break;
        }
    }

    // 7. 派系收入（奥马尔、河流守卫）
    if (p.faction == FAC_OMAR) { tot.power += 2; tot.coins += 2; }
    if (p.faction == FAC_RIVERGUARDS) {
        tot.tools = static_cast<int16_t>(tot.tools + count_own_bridges(s, seat));
    }

    return tot;
}

ResourceBundle compute_round_science_bonus(const FastState& s, uint8_t seat, int round, int& out_spades) {
    out_spades = 0;
    ResourceBundle res{};
    if (round < 1 || round > LAST_ROUND) return res;
    const auto def = get_round_score_def(s.board.round_scores[round - 1]);
    int extra = (s.players[seat].faction == FAC_BLESSED) ? 3 : 0;
    int lv = s.players[seat].science[def.disc] + extra;
    int times = lv / def.per;
    if (times <= 0) return res;
    res.coins = static_cast<int16_t>(def.reward.coins * times);
    res.tools = static_cast<int16_t>(def.reward.tools * times);
    res.scholars = static_cast<int16_t>(def.reward.scholars * times);
    res.power = static_cast<int16_t>(def.reward.power * times);
    res.gray_books = static_cast<int8_t>(def.reward.gray_books * times);
    res.unlocks = static_cast<int8_t>(def.reward.unlocks * times);
    out_spades = def.reward.spades * times;
    return res;
}

void start_round_inplace(FastState& s) {
    for (int i = 0; i < s.player_count; ++i) {
        uint8_t seat = s.turn_order[i];
        FastPlayer& p = s.players[seat];
        ResourceBundle inc = compute_player_income(s, seat);

        // 未来人第 2、4、6 轮收入板块，拿完弃掉
        int fut_slot = (s.round == 2) ? 0 : (s.round == 4 ? 1 : (s.round == 6 ? 2 : -1));
        if (fut_slot >= 0 && p.has_futurist && p.futurist_income[fut_slot] != FINC_NONE) {
            int8_t ft = p.futurist_income[fut_slot];
            if (ft == FINC_TOOLS) inc.tools += 2;
            else if (ft == FINC_BOOKS) inc.gray_books += 2;
            else if (ft == FINC_UNLOCK) inc.unlocks += 1;
            p.futurist_income[fut_slot] = FINC_NONE;
        }

        int books = gain_resources(p, inc);
        if (books > 0) {
            FastDecision bd{};
            bd.kind = DEC_BOOK_COLOR;
            bd.seat = seat;
            bd.count = static_cast<uint8_t>(books);
            push_pending_back(s, bd);
        }
        for (int c = 0; c < p.num_competencies; ++c) {
            if (p.competencies[c] == COMP_INCOME_TOOL_LEVEL) {
                FastDecision ld{};
                ld.kind = DEC_SCIENCE_LEVELS;
                ld.seat = seat;
                ld.count = 1;
                push_pending_back(s, ld);
            }
        }
        if (p.bonus_tile == BON_WORKSHOP_PASS) {
            FastDecision ld{};
            ld.kind = DEC_SCIENCE_LEVELS;
            ld.seat = seat;
            ld.count = 1;
            push_pending_back(s, ld);
        }
    }
    s.turn = {};
    s.turn.active = true;
    s.turn.seat = s.turn_order[0];
    if (s.num_pending == 0) {
        s.phase = PHASE_ACTIONS;
    }
}

void end_game_inplace(FastState& s) {
    for (int i = 0; i < s.player_count; ++i) {
        int sac = s.players[i].power[1] / 2;
        if (sac > 0) sacrifice_power(s.players[i].power, sac);
    }
    compute_final_scores(s, s.final_scores);
    for (int i = 0; i < s.player_count; ++i) {
        s.players[i].vp = s.final_scores[i].total;
    }
    s.phase = PHASE_ENDED;
}

void end_actions_inplace(FastState& s) {
    if (s.round == LAST_ROUND) {
        end_game_inplace(s);
        return;
    }
    for (int i = 0; i < s.next_order_len; ++i) {
        uint8_t seat = s.next_order[i];
        int spades = 0;
        ResourceBundle gain = compute_round_science_bonus(s, seat, s.round, spades);
        int books = gain_resources(s.players[seat], gain);
        if (books > 0) {
            FastDecision bd{};
            bd.kind = DEC_BOOK_COLOR;
            bd.seat = seat;
            bd.count = static_cast<uint8_t>(books);
            push_pending_back(s, bd);
        }
        if (spades > 0) {
            FastDecision sd{};
            sd.kind = DEC_SPADES;
            sd.seat = seat;
            sd.count = static_cast<uint8_t>(spades);
            sd.dflags = 0; // canBuild = false
            push_pending_back(s, sd);
        }
    }
    s.phase = PHASE_SCIENCE_BONUS;
    for (int i = 0; i < s.player_count; ++i) s.players[i].specials_used_mask = 0;
    s.board.power_used_mask = 0;
    s.board.book_used_mask = 0;
    for (int i = 0; i < s.board.num_bonus_tiles; ++i) s.board.bonus_tiles[i].coins++;
}

void next_round_inplace(FastState& s) {
    s.round++;
    s.phase = PHASE_INCOME;
    for (int i = 0; i < s.player_count; ++i) {
        s.turn_order[i] = s.next_order[i];
        s.players[i].passed = false;
    }
    s.next_order_len = 0;
    s.turn = {};
}

void auto_advance(FastState& s) {
    while (s.num_pending == 0) {
        if (s.phase == PHASE_INCOME) {
            if (!s.turn.active) start_round_inplace(s);
            else s.phase = PHASE_ACTIONS;
        } else if (s.phase == PHASE_ACTIONS && !s.turn.active) {
            end_actions_inplace(s);
        } else if (s.phase == PHASE_SCIENCE_BONUS) {
            next_round_inplace(s);
        } else {
            break;
        }
    }
}

} // namespace detail

// ---------------- 公共接口实现 ----------------

int acting_seat(const FastState& state) {
    if (state.phase == PHASE_ENDED) return -1;
    if (state.num_pending > 0) return state.pending[0].seat;
    return state.turn.active ? state.turn.seat : -1;
}

int16_t resource_coin_value(const FastPlayer& p) {
    int books = p.books[0] + p.books[1] + p.books[2] + p.books[3];
    return static_cast<int16_t>(p.coins + p.tools + books + p.scholars + p.power[2]);
}

int largest_area(const FastState& state, uint8_t seat) {
    if (!state.players_ready) return 0;
    Bit81 buildings = state.seat_struct[seat];
    if (buildings.empty()) return 0;
    Bit81 nodes = buildings | state.seat_chrono[seat];
    const FastPlayer& p = state.players[seat];
    int sail = std::min(4, std::max(0, sailing_value(p)));
    bool fly = can_fly(p);
    bool tun = has_tunnel(p);

    Bit81 visited{};
    int best = 0;
    Bit81 iter = nodes;
    while (iter.any()) {
        int start = iter.pop_lsb();
        if (visited.test(start)) continue;
        int bcnt = 0;
        Bit81 frontier = Bit81::single(start);
        visited.set(start);
        while (frontier.any()) {
            int cur = frontier.pop_lsb();
            if (buildings.test(cur)) bcnt++;
            Bit81 reach = G_TOPO.sail_reach[sail][cur] | seat_bridge_neighbors(state, seat, cur);
            if (fly) reach |= G_TOPO.flight_mask[cur];
            if (tun) reach |= G_TOPO.tunnel_mask[cur];
            Bit81 nxt = reach & nodes & (~visited);
            visited |= nxt;
            frontier |= nxt;
        }
        if (bcnt > best) best = bcnt;
    }
    return best;
}

void compute_final_scores(const FastState& state, FinalBreakdown out_scores[MAX_PLAYERS]) {
    int n = state.player_count;
    int areas[MAX_PLAYERS] = {};
    int area_pts[MAX_PLAYERS] = {};
    static constexpr int AREA_PRIZES[3] = {18, 12, 6};
    static constexpr int SCI_PRIZES[3] = {8, 4, 2};

    for (int i = 0; i < n; ++i) areas[i] = largest_area(state, static_cast<uint8_t>(i));
    compute_rank_points(areas, n, AREA_PRIZES, 3, 1, area_pts);

    int sci_pts[MAX_PLAYERS] = {};
    for (int d = 0; d < 4; ++d) {
        int vals[MAX_PLAYERS] = {};
        int dpts[MAX_PLAYERS] = {};
        for (int i = 0; i < n; ++i) vals[i] = state.players[i].science[d];
        compute_rank_points(vals, n, SCI_PRIZES, 3, 1, dpts);
        for (int i = 0; i < n; ++i) sci_pts[i] += dpts[i];
    }

    bool exp = is_expansion(state);
    for (int i = 0; i < n; ++i) {
        const FastPlayer& p = state.players[i];
        int16_t game_vp = (state.phase == PHASE_ENDED && state.final_scores[i].total != 0)
            ? state.final_scores[i].game
            : p.vp;
        int16_t res_vp = static_cast<int16_t>(resource_coin_value(p) / 5);
        int16_t chr_vp = exp ? static_cast<int16_t>(-state.seat_chrono[i].count() * CHRONO_PENALTY) : 0;
        int16_t tot = static_cast<int16_t>(game_vp + area_pts[i] + sci_pts[i] + res_vp + chr_vp);
        out_scores[i] = {tot, game_vp, static_cast<int16_t>(area_pts[i]), static_cast<int16_t>(sci_pts[i]), res_vp, chr_vp};
    }
}

// ---------------- 合法动作枚举 (get_legal_moves) ----------------

namespace {

template <typename Fn>
void enum_book_splits(int total, const uint8_t limit[4], const uint8_t min_req[4], Fn&& emit) {
    uint8_t b[4] = {};
    int b0_min = min_req ? min_req[0] : 0;
    int b0_max = limit ? std::min(total, static_cast<int>(limit[0])) : total;
    for (int n0 = b0_min; n0 <= b0_max; ++n0) {
        b[0] = static_cast<uint8_t>(n0);
        int rem1 = total - n0;
        int b1_min = min_req ? min_req[1] : 0;
        int b1_max = limit ? std::min(rem1, static_cast<int>(limit[1])) : rem1;
        for (int n1 = b1_min; n1 <= b1_max; ++n1) {
            b[1] = static_cast<uint8_t>(n1);
            int rem2 = rem1 - n1;
            int b2_min = min_req ? min_req[2] : 0;
            int b2_max = limit ? std::min(rem2, static_cast<int>(limit[2])) : rem2;
            for (int n2 = b2_min; n2 <= b2_max; ++n2) {
                int n3 = rem2 - n2;
                int b3_min = min_req ? min_req[3] : 0;
                int b3_max = limit ? static_cast<int>(limit[3]) : n3;
                if (n3 >= b3_min && n3 <= b3_max) {
                    b[2] = static_cast<uint8_t>(n2);
                    b[3] = static_cast<uint8_t>(n3);
                    emit(b);
                }
            }
        }
    }
}

bool validate_spades_choice(const FastState& s, const FastDecision& d, uint8_t seat, int hex, bool build, bool flight, bool tunnel, int use_opt, bool to_home) {
    bool can_build = (d.dflags & DF_CAN_BUILD) != 0;
    if (build && !can_build) return false;
    const FastPlayer& p = s.players[seat];
    if (hex_occupied_for(s, seat, hex)) return false;

    int dist = terrain_distance(s.terrain[hex], p.home_terrain);
    bool last_build = (d.first_hex >= 0 && d.count == 0);
    if (last_build && (!build || hex != d.first_hex || flight || tunnel)) return false;

    bool free_ws = (d.dflags & DF_FREE_WORKSHOP) != 0;
    bool direct_ws = (dist == 0 && build && free_ws);
    if (dist == 0 && !last_build && !direct_ws) return false;
    if (d.count == 0 && dist > 0) return false;
    if (flight && tunnel) return false;

    if (!last_build) {
        if (d.first_hex < 0 && build && dist < d.count && !direct_ws) return false;
        if (d.first_hex >= 0 && (build || to_home)) return false;
    }
    if (use_opt > 0) {
        if (build || to_home) return false;
        if (use_opt > std::min<int>(d.count, dist)) return false;
    }
    if (to_home) {
        if (build || !can_build) return false;
    }

    if (tunnel) {
        if (s.phase != PHASE_ACTIONS || (d.dflags & DF_TUNNELED) != 0) return false;
        if (!validate_tunnel_to(s, seat, hex)) return false;
    } else if (flight) {
        if ((d.dflags & DF_FLOWN) != 0) return false;
        if (!validate_flight_to(s, seat, hex)) return false;
    } else if (!last_build && !is_in_reach(s, seat, hex)) {
        return false;
    }

    int tun_tools = tunnel ? 1 : 0;
    int rate = tools_per_spade(p);
    if (build) {
        if (p.buildings_left[STRUCT_WORKSHOP] == 0) return false;
        int paid_sp = std::max(0, dist - static_cast<int>(d.count));
        int first_tools = paid_sp * rate + tun_tools;
        int then_tools = free_ws ? 0 : 1;
        int then_coins = free_ws ? 0 : 2;
        int lend_coins = (p.faction == FAC_GOBLINS) ? (2 * dist) : 0;
        if (!can_pay_with_spade_gain(p, first_tools, then_tools, then_coins, lend_coins)) return false;
    } else if (to_home) {
        int paid_sp = std::max(0, dist - static_cast<int>(d.count));
        if (p.tools < paid_sp * rate + tun_tools) return false;
    } else {
        if (p.tools < tun_tools) return false;
    }
    return true;
}

void gen_decision_moves(const FastState& s, uint8_t seat, uint8_t pend_idx, FastMove* out, int& n_out, int max_moves) {
    const FastDecision& d = s.pending[pend_idx];
    auto push = [&](const FastMove& m) {
        if (n_out < max_moves) out[n_out++] = m;
    };
    auto base_dec = [&]() {
        FastMove m{};
        m.kind = MV_DECIDE;
        m.dec_kind = d.kind;
        m.pending_idx = pend_idx;
        return m;
    };

    switch (d.kind) {
        case DEC_PICK_SET: {
            for (int i = 0; i < 7; ++i) {
                if ((d.options_mask >> i) & 1u) {
                    FastMove m = base_dec();
                    m.aux = static_cast<int8_t>(i);
                    push(m);
                }
            }
            break;
        }
        case DEC_DRAFT_PICK: {
            const auto& dr = s.board.draft;
            const auto& pk = dr.picks[seat];
            if (pk.planning < 0) {
                for (int i = 0; i < dr.num_planning; ++i) {
                    FastMove m = base_dec();
                    m.b = DCAT_PLANNING;
                    m.aux = static_cast<int8_t>(dr.planning[i]);
                    push(m);
                }
            }
            if (pk.faction < 0) {
                for (int i = 0; i < dr.num_faction; ++i) {
                    FastMove m = base_dec();
                    m.b = DCAT_FACTION;
                    m.aux = static_cast<int8_t>(dr.faction[i]);
                    push(m);
                }
            }
            if (pk.bonus_tile < 0) {
                for (int i = 0; i < dr.num_bonus; ++i) {
                    FastMove m = base_dec();
                    m.b = DCAT_BONUS;
                    m.aux = static_cast<int8_t>(dr.bonus_tile[i]);
                    push(m);
                }
            }
            if (pk.palace_tile == 0) {
                for (int i = 0; i < dr.num_palace; ++i) {
                    FastMove m = base_dec();
                    m.b = DCAT_PALACE;
                    m.aux = static_cast<int8_t>(dr.palace_tile[i]);
                    push(m);
                }
            }
            break;
        }
        case DEC_FUTURIST_SETUP: {
            static constexpr uint8_t ORDERS[6][3] = {
                {0, 1, 2}, {0, 2, 1}, {1, 0, 2}, {1, 2, 0}, {2, 0, 1}, {2, 1, 0},
            };
            for (int o = 0; o < 6; ++o) {
                for (int p30 = 0; p30 < 2; ++p30) {
                    for (int p40 = 0; p40 < 2; ++p40) {
                        FastMove m = base_dec();
                        m.books[0] = ORDERS[o][0];
                        m.books[1] = ORDERS[o][1];
                        m.books[2] = ORDERS[o][2];
                        m.a = static_cast<int8_t>(p30);
                        m.b = static_cast<int8_t>(p40);
                        push(m);
                    }
                }
            }
            break;
        }
        case DEC_INITIAL_WORKSHOP: {
            uint8_t home = s.players[seat].home_terrain;
            if (can_place_setup_workshop(s, seat)) {
                for (int hx = 0; hx < NUM_LAND; ++hx) {
                    if (s.terrain[hx] == home && !hex_occupied_for(s, seat, hx)) {
                        FastMove m = base_dec();
                        m.a = static_cast<int8_t>(hx);
                        m.b = STRUCT_NONE;
                        push(m);
                    }
                }
            }
            if (can_place_setup_tower(s, seat)) {
                for (int hx = 0; hx < NUM_LAND; ++hx) {
                    if (s.terrain[hx] == home && !hex_occupied_for(s, seat, hx)) {
                        FastMove m = base_dec();
                        m.a = static_cast<int8_t>(hx);
                        m.b = STRUCT_TOWER;
                        push(m);
                    }
                }
            }
            break;
        }
        case DEC_LEECH: {
            FastMove m1 = base_dec(); m1.flags = MVF_ACCEPT; push(m1);
            FastMove m0 = base_dec(); m0.flags = 0;          push(m0);
            break;
        }
        case DEC_SPADES: {
            struct How { bool build; int use; bool to_home; };
            How hows[8];
            int nh = 0;
            hows[nh++] = {false, 0, false};
            hows[nh++] = {true,  0, false};
            hows[nh++] = {false, 0, true};
            for (int u = 1; u <= static_cast<int>(d.count) - 1 && nh < 8; ++u) {
                hows[nh++] = {false, u, false};
            }
            for (int hx = 0; hx < NUM_LAND; ++hx) {
                if (hex_occupied_for(s, seat, hx)) continue;
                for (int hi = 0; hi < nh; ++hi) {
                    const auto& h = hows[hi];
                    for (int mode = 0; mode < 3; ++mode) {
                        bool fl = (mode == 1);
                        bool tn = (mode == 2);
                        if (!validate_spades_choice(s, d, seat, hx, h.build, fl, tn, h.use, h.to_home)) continue;
                        FastMove m = base_dec();
                        m.a = static_cast<int8_t>(hx);
                        m.aux = static_cast<int8_t>(h.use);
                        if (h.build) m.flags |= MVF_BUILD;
                        if (fl) m.flags |= MVF_FLIGHT;
                        if (tn) m.flags |= MVF_TUNNEL;
                        if (h.to_home) m.flags |= MVF_TO_HOME;
                        push(m);
                    }
                }
            }
            FastMove sk = base_dec();
            sk.flags = MVF_SKIP;
            push(sk);
            break;
        }
        case DEC_BRIDGE: {
            bool is_white = (d.dflags & DF_NEUTRAL) != 0;
            if (is_white || s.players[seat].bridges_left > 0) {
                Bit81 own = s.seat_struct[seat] | s.seat_chrono[seat];
                Bit81 tmp = own;
                while (tmp.any()) {
                    int a = tmp.pop_lsb();
                    Bit81 spots = G_TOPO.bridge_river_adj[a];
                    while (spots.any()) {
                        int b = spots.pop_lsb();
                        if (own.test(b) && std::strcmp(G_TOPO.eng_id[b], G_TOPO.eng_id[a]) < 0) continue;
                        if (!has_any_bridge_between(s, a, b)) {
                            FastMove m = base_dec();
                            m.a = static_cast<int8_t>(a);
                            m.b = static_cast<int8_t>(b);
                            push(m);
                        }
                    }
                }
            }
            FastMove sk = base_dec();
            sk.flags = MVF_SKIP;
            push(sk);
            break;
        }
        case DEC_SCIENCE_LEVELS: {
            for (int disc = 0; disc < 4; ++disc) {
                FastMove m = base_dec();
                m.a = static_cast<int8_t>(disc);
                push(m);
            }
            FastMove sk = base_dec();
            sk.flags = MVF_SKIP;
            push(sk);
            break;
        }
        case DEC_SCIENCE_KEY: {
            FastMove m1 = base_dec(); m1.flags = MVF_ACCEPT; push(m1);
            FastMove m0 = base_dec(); m0.flags = 0;          push(m0);
            break;
        }
        case DEC_BOOK_COLOR: {
            enum_book_splits(d.count, nullptr, nullptr, [&](const uint8_t b[4]) {
                FastMove m = base_dec();
                std::memcpy(m.books, b, 4);
                push(m);
            });
            break;
        }
        case DEC_COMPETENCY: {
            // 按展示区列优先顺序枚举（与 competencyOptions 严格一致）
            for (int disc = 0; disc < 4; ++disc) {
                for (int r = 0; r < 3; ++r) {
                    uint8_t cid = s.board.comp_grid[disc][r];
                    if ((d.options_mask >> cid) & 1u) {
                        FastMove m = base_dec();
                        m.aux = static_cast<int8_t>(cid);
                        push(m);
                    }
                }
            }
            break;
        }
        case DEC_PALACE_TILE: {
            for (int i = 0; i < s.board.num_palaces_avail; ++i) {
                uint8_t pid = s.board.palaces_avail[i];
                if (pid >= 1 && pid <= 20 && ((d.options_mask >> (pid - 1)) & 1u)) {
                    FastMove m = base_dec();
                    m.aux = static_cast<int8_t>(pid);
                    push(m);
                }
            }
            break;
        }
        case DEC_CITY_TILE: {
            for (int cid = 0; cid < NUM_CITY_TILES; ++cid) {
                if (((d.options_mask >> cid) & 1u) && s.board.city_tiles_left[cid] > 0) {
                    FastMove m = base_dec();
                    m.aux = static_cast<int8_t>(cid);
                    push(m);
                }
            }
            break;
        }
        case DEC_NEUTRAL_BUILDING: {
            const FastPlayer& p = s.players[seat];
            int rate = tools_per_spade(p);
            Bit81 reach = compute_reach_mask(s, seat);
            for (int hx = 0; hx < NUM_LAND; ++hx) {
                if (hex_occupied_for(s, seat, hx)) continue;
                int base_tools = terrain_distance(s.terrain[hx], p.home_terrain) * rate;
                if (reach.test(hx) && p.tools >= base_tools) {
                    FastMove m = base_dec();
                    m.a = static_cast<int8_t>(hx);
                    push(m);
                }
                if (s.phase == PHASE_ACTIONS && p.tools >= base_tools && validate_flight_to(s, seat, hx)) {
                    FastMove m = base_dec();
                    m.a = static_cast<int8_t>(hx);
                    m.flags = MVF_FLIGHT;
                    push(m);
                }
                if (s.phase == PHASE_ACTIONS && p.tools >= base_tools + 1 && validate_tunnel_to(s, seat, hx)) {
                    FastMove m = base_dec();
                    m.a = static_cast<int8_t>(hx);
                    m.flags = MVF_TUNNEL;
                    push(m);
                }
            }
            FastMove sk = base_dec();
            sk.flags = MVF_SKIP;
            push(sk);
            break;
        }
        case DEC_PLACE_BUILDING: {
            const FastPlayer& p = s.players[seat];
            bool is_neut = (d.dflags & DF_NEUTRAL) != 0;
            if (is_neut || p.buildings_left[d.aux] > 0) {
                for (int hx = 0; hx < NUM_LAND; ++hx) {
                    if (s.terrain[hx] == p.home_terrain && !hex_occupied_for(s, seat, hx)) {
                        FastMove m = base_dec();
                        m.a = static_cast<int8_t>(hx);
                        push(m);
                    }
                }
            }
            if (s.phase != PHASE_SETUP) {
                FastMove sk = base_dec();
                sk.flags = MVF_SKIP;
                push(sk);
            }
            break;
        }
        case DEC_CHRONO: {
            Bit81 opts = chrono_options_mask(s, seat);
            if (opts.empty()) {
                FastMove sk = base_dec();
                sk.flags = MVF_SKIP;
                push(sk);
            } else {
                for (int li = 0; li < NUM_LAND; ++li) {
                    int hx = G_TOPO.lex_order[li];
                    if (opts.test(hx)) {
                        FastMove m = base_dec();
                        m.a = static_cast<int8_t>(hx);
                        push(m);
                    }
                }
            }
            break;
        }
        case DEC_LIBELLAS_TILE: {
            for (int lid = 0; lid < NUM_LIBELLAS_TILES; ++lid) {
                if ((s.players[seat].libellas_mask >> lid) & 1u) {
                    FastMove m = base_dec();
                    m.aux = static_cast<int8_t>(lid);
                    push(m);
                }
            }
            break;
        }
        case DEC_UPGRADE_WORKSHOP: {
            if (s.players[seat].buildings_left[STRUCT_GUILD] > 0) {
                for (int li = 0; li < NUM_LAND; ++li) {
                    int hx = G_TOPO.lex_order[li];
                    if (s.struct_owner[hx] == static_cast<int8_t>(seat)
                        && s.struct_type[hx] == STRUCT_WORKSHOP
                        && (s.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) == 0) {
                        FastMove m = base_dec();
                        m.a = static_cast<int8_t>(hx);
                        push(m);
                    }
                }
            }
            FastMove sk = base_dec();
            sk.flags = MVF_SKIP;
            push(sk);
            break;
        }
        default:
            break;
    }
}

void gen_turn_moves(const FastState& s, uint8_t seat, FastMove* out, int& n_out, int max_moves) {
    auto push = [&](const FastMove& m) {
        if (n_out < max_moves) out[n_out++] = m;
    };
    const FastPlayer& p = s.players[seat];

    if (!s.turn.main_done) {
        // 1. 改造并建造
        Bit81 reach = compute_reach_mask(s, seat);
        int rate = tools_per_spade(p);
        for (int hx = 0; hx < NUM_LAND; ++hx) {
            if (hex_occupied_for(s, seat, hx)) continue;
            int dist = terrain_distance(s.terrain[hx], p.home_terrain);
            bool in_r = reach.test(hx) || (s.chrono_owner[hx] == static_cast<int8_t>(seat));
            bool can_fl = validate_flight_to(s, seat, hx);
            bool can_tn = validate_tunnel_to(s, seat, hx);
            if (!in_r && !can_fl && !can_tn) continue;

            for (int sp = 1; sp <= dist; ++sp) {
                int sp_tools = sp * rate;
                if (in_r && p.tools >= sp_tools) {
                    FastMove m{}; m.kind = MV_TERRAFORM_BUILD; m.a = static_cast<int8_t>(hx); m.aux = static_cast<int8_t>(sp);
                    push(m);
                }
                if (can_fl && p.tools >= sp_tools) {
                    FastMove m{}; m.kind = MV_TERRAFORM_BUILD; m.a = static_cast<int8_t>(hx); m.aux = static_cast<int8_t>(sp); m.flags = MVF_FLIGHT;
                    push(m);
                }
                if (can_tn && p.tools >= sp_tools + 1) {
                    FastMove m{}; m.kind = MV_TERRAFORM_BUILD; m.a = static_cast<int8_t>(hx); m.aux = static_cast<int8_t>(sp); m.flags = MVF_TUNNEL;
                    push(m);
                }
            }
            if (p.buildings_left[STRUCT_WORKSHOP] > 0) {
                int sp_tools = dist * rate;
                int lend_coins = (p.faction == FAC_GOBLINS) ? (2 * dist) : 0;
                if (in_r && can_pay_with_spade_gain(p, sp_tools, 1, 2, lend_coins)) {
                    FastMove m{}; m.kind = MV_TERRAFORM_BUILD; m.a = static_cast<int8_t>(hx); m.aux = static_cast<int8_t>(dist); m.flags = MVF_BUILD;
                    push(m);
                }
                if (can_fl && can_pay_with_spade_gain(p, sp_tools, 1, 2, lend_coins)) {
                    FastMove m{}; m.kind = MV_TERRAFORM_BUILD; m.a = static_cast<int8_t>(hx); m.aux = static_cast<int8_t>(dist); m.flags = MVF_BUILD | MVF_FLIGHT;
                    push(m);
                }
                if (can_tn && can_pay_with_spade_gain(p, sp_tools + 1, 1, 2, lend_coins)) {
                    FastMove m{}; m.kind = MV_TERRAFORM_BUILD; m.a = static_cast<int8_t>(hx); m.aux = static_cast<int8_t>(dist); m.flags = MVF_BUILD | MVF_TUNNEL;
                    push(m);
                }
            }
        }

        // 2. 升级建筑
        Bit81 opp_structs = s.occ_mask & (~s.seat_struct[seat]);
        Bit81 own_m = s.seat_struct[seat];
        while (own_m.any()) {
            int hx = own_m.pop_lsb();
            if (s.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) continue;
            uint8_t st = s.struct_type[hx];
            if (st == STRUCT_WORKSHOP && p.buildings_left[STRUCT_GUILD] > 0) {
                Bit81 adj = G_TOPO.adj_land[hx] | all_bridge_neighbors(s, hx);
                bool has_opp = (adj & opp_structs).any();
                int req_coins = has_opp ? 3 : 6;
                if (p.tools >= 2 && p.coins >= req_coins) {
                    FastMove m{}; m.kind = MV_UPGRADE; m.a = static_cast<int8_t>(hx); m.b = STRUCT_GUILD;
                    push(m);
                }
            } else if (st == STRUCT_GUILD) {
                if (p.buildings_left[STRUCT_SCHOOL] > 0 && p.tools >= 3 && p.coins >= 5) {
                    FastMove m{}; m.kind = MV_UPGRADE; m.a = static_cast<int8_t>(hx); m.b = STRUCT_SCHOOL;
                    push(m);
                }
                if (p.buildings_left[STRUCT_PALACE] > 0 && p.tools >= 4 && p.coins >= 6) {
                    FastMove m{}; m.kind = MV_UPGRADE; m.a = static_cast<int8_t>(hx); m.b = STRUCT_PALACE;
                    push(m);
                }
            } else if (st == STRUCT_SCHOOL) {
                if (p.buildings_left[STRUCT_UNIVERSITY] > 0 && p.tools >= 5 && p.coins >= 8) {
                    FastMove m{}; m.kind = MV_UPGRADE; m.a = static_cast<int8_t>(hx); m.b = STRUCT_UNIVERSITY;
                    push(m);
                }
            }
        }

        // 3. 推进航行 / 改造轨
        if (p.sailing < 3 && p.coins >= 4 && p.scholars >= 1) {
            FastMove m{}; m.kind = MV_ADVANCE_TRACK; m.a = 0; push(m);
        }
        int terr_coins = (p.planning == TERR_PLAINS) ? 1 : 5;
        if (p.terraforming < 2 && p.coins >= terr_coins && p.tools >= 1 && p.scholars >= 1) {
            FastMove m{}; m.kind = MV_ADVANCE_TRACK; m.a = 1; push(m);
        }

        // 4. 派学者
        if (p.scholars >= 1) {
            for (int d = 0; d < 4; ++d) {
                for (int sp = 0; sp < 4; ++sp) {
                    if (s.board.scholar_spaces[d][sp] < 0) {
                        FastMove m{}; m.kind = MV_SEND_SCHOLAR; m.a = static_cast<int8_t>(d); m.b = static_cast<int8_t>(sp);
                        push(m);
                    }
                }
                FastMove mr{}; mr.kind = MV_SEND_SCHOLAR; mr.a = static_cast<int8_t>(d); mr.b = 4;
                push(mr);
            }
        }

        // 5. 能量行动
        int disc_pwr = (p.faction == FAC_ILLUSIONISTS) ? 1 : 0;
        for (int pa = 0; pa < NUM_POWER_ACTIONS; ++pa) {
            if ((s.board.power_used_mask >> pa) & 1u) continue;
            int cost = std::max(0, POWER_ACT_COST[pa] - disc_pwr);
            if (p.power[2] >= cost) {
                FastMove m{}; m.kind = MV_POWER_ACTION; m.a = static_cast<int8_t>(pa);
                push(m);
            }
        }

        // 6. 书本行动
        int total_books = p.books[0] + p.books[1] + p.books[2] + p.books[3];
        for (int bi = 0; bi < 3; ++bi) {
            uint8_t ba = s.board.book_actions[bi];
            if ((s.board.book_used_mask >> ba) & 1u) continue;
            int bcost = BOOK_ACT_COST[ba];
            if (total_books < bcost) continue;
            enum_book_splits(bcost, p.books, nullptr, [&](const uint8_t split[4]) {
                FastMove m{};
                m.kind = MV_BOOK_ACTION;
                m.a = static_cast<int8_t>(ba);
                std::memcpy(m.books, split, 4);
                push(m);
                if (ba == BA_FREE_GUILD && p.buildings_left[STRUCT_GUILD] > 0) {
                    Bit81 wm = s.seat_struct[seat];
                    while (wm.any()) {
                        int hx = wm.pop_lsb();
                        if (s.struct_type[hx] == STRUCT_WORKSHOP && (s.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) == 0) {
                            FastMove mh = m;
                            mh.b = static_cast<int8_t>(hx);
                            mh.flags |= MVF_HAS_HEX;
                            push(mh);
                        }
                    }
                }
            });
        }

        // 7. 研发创新
        if (p.num_innovations < MAX_INNOVATIONS) {
            for (int si = 0; si < s.board.num_innov_display; ++si) {
                const auto& sp = s.board.innov_display[si];
                if (sp.taken_by >= 0) continue;
                uint8_t req_books[5];
                int req_coins = 0;
                innovation_cost_of(s, seat, sp, req_books, req_coins);
                if (p.coins < req_coins) continue;
                int tot_req = req_books[0] + req_books[1] + req_books[2] + req_books[3] + req_books[4];
                if (total_books < tot_req) continue;
                if (p.books[0] < req_books[0] || p.books[1] < req_books[1] || p.books[2] < req_books[2] || p.books[3] < req_books[3]) continue;
                enum_book_splits(tot_req, p.books, req_books, [&](const uint8_t split[4]) {
                    FastMove m{};
                    m.kind = MV_DEVELOP_INNOVATION;
                    m.a = static_cast<int8_t>(sp.tile);
                    std::memcpy(m.books, split, 4);
                    push(m);
                });
            }
        }

        // 8. 特殊行动
        auto try_push_special = [&](uint8_t spec_bit) {
            if ((p.specials_used_mask >> spec_bit) & 1u) return;
            FastMove m{}; m.kind = MV_SPECIAL_ACTION; m.a = static_cast<int8_t>(spec_bit);
            push(m);
        };
        if (p.bonus_tile == BON_SPADE_ACTION || p.bonus_tile == BON_BRIDGE_ACTION
            || p.bonus_tile == BON_LEVEL_ACTION || p.bonus_tile == BON_TIME_TRAVEL) {
            try_push_special(static_cast<uint8_t>(SPEC_BONUS_BASE + p.bonus_tile));
        }
        if (p.faction == FAC_PHILOSOPHERS || p.faction == FAC_PSYCHICS) {
            try_push_special(SPEC_FACTION);
        }
        if (player_has_comp(p, COMP_ACTION_POWER4)) try_push_special(SPEC_COMP_POWER4);
        if (player_has_comp(p, COMP_ACTION_GUILD_VP_COINS)) try_push_special(SPEC_COMP_GUILD_VP);
        if (player_has_innov(p, INNOV_DEUS_EX_MACHINA)) try_push_special(SPEC_INNOV_DEUS);
        if (player_has_innov(p, INNOV_PROFESSORS)) try_push_special(SPEC_INNOV_PROF);

        int pal = active_palace(p);
        if (pal > 0 && ((p.specials_used_mask >> SPEC_PALACE) & 1u) == 0) {
            if (pal == 1 || pal == 2 || pal == 6 || pal == 13) {
                try_push_special(SPEC_PALACE);
            } else if (pal == 3) { // downgradeSchool：必须指定自己的非中立学校且还有行会库存
                if (p.buildings_left[STRUCT_GUILD] > 0) {
                    Bit81 sm = s.seat_struct[seat];
                    while (sm.any()) {
                        int hx = sm.pop_lsb();
                        if (s.struct_type[hx] == STRUCT_SCHOOL && (s.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) == 0) {
                            FastMove m{}; m.kind = MV_SPECIAL_ACTION; m.a = SPEC_PALACE; m.b = static_cast<int8_t>(hx); m.flags = MVF_HAS_HEX;
                            push(m);
                        }
                    }
                }
            } else if (pal == 4) { // upgradeWorkshop：可不填 hex，也可填自己的非中立工坊
                try_push_special(SPEC_PALACE);
                if (p.buildings_left[STRUCT_GUILD] > 0) {
                    Bit81 wm = s.seat_struct[seat];
                    while (wm.any()) {
                        int hx = wm.pop_lsb();
                        if (s.struct_type[hx] == STRUCT_WORKSHOP && (s.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) == 0) {
                            FastMove m{}; m.kind = MV_SPECIAL_ACTION; m.a = SPEC_PALACE; m.b = static_cast<int8_t>(hx); m.flags = MVF_HAS_HEX;
                            push(m);
                        }
                    }
                }
            }
        }

        // 9. 鼹鼠付 1 工具建桥 (overLand = true)
        if (p.faction == FAC_MOLES && p.bridges_left > 0 && p.tools >= 1) {
            Bit81 own = s.seat_struct[seat] | s.seat_chrono[seat];
            Bit81 tmp = own;
            while (tmp.any()) {
                int a = tmp.pop_lsb();
                Bit81 spots = G_TOPO.bridge_overland_adj[a];
                while (spots.any()) {
                    int b = spots.pop_lsb();
                    if (own.test(b) && std::strcmp(G_TOPO.eng_id[b], G_TOPO.eng_id[a]) < 0) continue;
                    if (!has_any_bridge_between(s, a, b)) {
                        FastMove m{}; m.kind = MV_TOOL_BRIDGE; m.a = static_cast<int8_t>(a); m.b = static_cast<int8_t>(b);
                        push(m);
                    }
                }
            }
        }

        // 10. 放附楼
        if (p.annexes > 0) {
            Bit81 am = s.seat_struct[seat];
            while (am.any()) {
                int hx = am.pop_lsb();
                if ((s.struct_flags[hx] & STRUCT_FLAG_ANNEX) == 0) {
                    FastMove m{}; m.kind = MV_PLACE_ANNEX; m.a = static_cast<int8_t>(hx);
                    push(m);
                }
            }
        }

        // 11. Pass
        if (s.round == LAST_ROUND) {
            FastMove m{}; m.kind = MV_PASS; m.a = BON_NONE; push(m);
        } else {
            for (int i = 0; i < s.board.num_bonus_tiles; ++i) {
                FastMove m{}; m.kind = MV_PASS; m.a = static_cast<int8_t>(s.board.bonus_tiles[i].id);
                push(m);
            }
        }

        // 12. 解锁 (unlock) —— 仅在未做主行动且本回合未用过解锁时合法
        if (p.unlocks > 0 && !s.turn.unlock_used) {
            for (int pa = 0; pa < NUM_POWER_ACTIONS; ++pa) {
                if ((s.board.power_used_mask >> pa) & 1u) {
                    FastMove m{}; m.kind = MV_UNLOCK; m.a = 0; m.b = static_cast<int8_t>(pa);
                    push(m);
                }
            }
            for (int bi = 0; bi < 3; ++bi) {
                uint8_t ba = s.board.book_actions[bi];
                if ((s.board.book_used_mask >> ba) & 1u) {
                    FastMove m{}; m.kind = MV_UNLOCK; m.a = 1; m.b = static_cast<int8_t>(ba);
                    push(m);
                }
            }
            for (int sb = 0; sb < NUM_SPECIAL_BITS; ++sb) {
                if ((p.specials_used_mask >> sb) & 1u) {
                    FastMove m{}; m.kind = MV_UNLOCK; m.a = 2; m.b = static_cast<int8_t>(sb);
                    push(m);
                }
            }
        }
    } else {
        // 已完成主行动：可以结束回合
        FastMove m{}; m.kind = MV_END_TURN; push(m);
    }

    // 13. 自由转换与牺牲能量（主行动前后均可做）
    if (p.power[2] >= 5 && p.scholars_in_supply >= 1) {
        FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_POWER5_TO_SCHOLAR; m.aux = 1; push(m);
    }
    if (p.power[2] >= 5) {
        for (int c = 0; c < 4; ++c) {
            FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_POWER5_TO_BOOK; m.b = static_cast<int8_t>(c); m.aux = 1;
            push(m);
        }
    }
    if (p.power[2] >= 3) {
        FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_POWER3_TO_TOOL; m.aux = 1; push(m);
    }
    if (p.power[2] >= 1) {
        FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_POWER1_TO_COIN; m.aux = 1; push(m);
    }
    if (p.scholars >= 1) {
        FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_SCHOLAR_TO_TOOL; m.aux = 1; push(m);
    }
    if (p.tools >= 1) {
        FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_TOOL_TO_COIN; m.aux = 1; push(m);
    }
    for (int c = 0; c < 4; ++c) {
        if (p.books[c] >= 1) {
            FastMove m{}; m.kind = MV_CONVERT; m.a = CONV_BOOK_TO_COIN; m.b = static_cast<int8_t>(c); m.aux = 1;
            push(m);
        }
    }
    if (p.power[1] >= 2) {
        FastMove m{}; m.kind = MV_SACRIFICE_POWER; m.aux = 1; push(m);
    }

    // 14. 宫殿 14 隔河组城（自由行动，主行动前后均可做）
    uint64_t rmask = river_city_options_mask(s, seat);
    while (rmask != 0) {
        int r = __builtin_ctzll(rmask);
        rmask &= (rmask - 1);
        FastMove m{}; m.kind = MV_RIVER_CITY; m.a = static_cast<int8_t>(r);
        push(m);
    }
}

} // namespace

int get_legal_moves(const FastState& state, uint8_t seat, FastMove* out_moves, int max_moves) {
    if (state.phase == PHASE_ENDED) return 0;
    int n_out = 0;
    if (state.num_pending > 0) {
        int grp[MAX_PENDING];
        int ng = get_decision_group_indices(state, grp);
        if (ng == 0 || state.pending[grp[0]].seat != seat) return 0;
        for (int i = 0; i < ng; ++i) {
            gen_decision_moves(state, seat, static_cast<uint8_t>(grp[i]), out_moves, n_out, max_moves);
        }
        return n_out;
    }
    if (!state.turn.active || state.turn.seat != seat) return 0;
    gen_turn_moves(state, seat, out_moves, n_out, max_moves);
    return n_out;
}

// ---------------- 核心状态转移 (apply_move_inplace) ----------------

void apply_move_inplace(FastState& s, uint8_t seat, const FastMove& move) {
    Phase before_phase = s.phase;
    uint8_t before_unlocks[MAX_PLAYERS] = {};
    int8_t before_chrono[NUM_LAND];
    for (int i = 0; i < s.player_count; ++i) before_unlocks[i] = s.players[i].unlocks;
    std::memcpy(before_chrono, s.chrono_owner, sizeof(before_chrono));

    FastDecision decided{};
    bool has_decided = false;
    if (move.kind == MV_DECIDE) {
        focus_decision_inplace(s, move.pending_idx);
        decided = s.pending[0];
        has_decided = true;
    }

    EventBuf ev{};
    FastPlayer& p = s.players[seat];

    switch (move.kind) {
        case MV_CONVERT: {
            int times = move.aux;
            switch (move.a) {
                case CONV_POWER5_TO_SCHOLAR:
                    spend_power(p.power, 5 * times);
                    p.scholars = static_cast<uint8_t>(p.scholars + times);
                    p.scholars_in_supply = static_cast<uint8_t>(p.scholars_in_supply - times);
                    break;
                case CONV_POWER5_TO_BOOK:
                    spend_power(p.power, 5 * times);
                    p.books[move.b] = static_cast<uint8_t>(p.books[move.b] + times);
                    break;
                case CONV_POWER3_TO_TOOL:
                    spend_power(p.power, 3 * times);
                    p.tools = static_cast<int16_t>(p.tools + times);
                    break;
                case CONV_POWER1_TO_COIN:
                    spend_power(p.power, 1 * times);
                    p.coins = static_cast<int16_t>(p.coins + times);
                    break;
                case CONV_SCHOLAR_TO_TOOL:
                    p.scholars = static_cast<uint8_t>(p.scholars - times);
                    p.scholars_in_supply = static_cast<uint8_t>(p.scholars_in_supply + times);
                    p.tools = static_cast<int16_t>(p.tools + times);
                    break;
                case CONV_TOOL_TO_COIN:
                    p.tools = static_cast<int16_t>(p.tools - times);
                    p.coins = static_cast<int16_t>(p.coins + times);
                    break;
                case CONV_BOOK_TO_COIN:
                    p.books[move.b] = static_cast<uint8_t>(p.books[move.b] - times);
                    p.coins = static_cast<int16_t>(p.coins + times);
                    break;
            }
            break;
        }
        case MV_SACRIFICE_POWER: {
            sacrifice_power(p.power, move.aux);
            break;
        }
        case MV_UNLOCK: {
            p.unlocks--;
            p.unlocks_used_cnt++;
            s.turn.unlock_used = true;
            if (move.a == 0) s.board.power_used_mask &= static_cast<uint8_t>(~(1u << move.b));
            else if (move.a == 1) s.board.book_used_mask &= static_cast<uint16_t>(~(1u << move.b));
            else if (move.a == 2) p.specials_used_mask &= ~(1u << move.b);
            break;
        }
        case MV_RIVER_CITY: {
            int r = move.a;
            Bit81 grp = river_city_group(s, seat, r);
            int cid = s.num_cities++;
            s.cities[cid] = {seat, -1, static_cast<int8_t>(r), {}};
            join_city_mask(s, grp, cid);
            ev.push(EV_CITY_FOUNDED, seat, static_cast<int8_t>(cid), 0);
            uint32_t opts = city_tile_options_mask(s);
            if (opts != 0) {
                FastDecision d{};
                d.kind = DEC_CITY_TILE;
                d.seat = seat;
                d.aux = static_cast<uint8_t>(cid + 1);
                d.group_id = static_cast<uint16_t>(60000 + seat);
                d.options_mask = opts;
                push_pending_front(s, d);
            }
            break;
        }
        case MV_TERRAFORM_BUILD: {
            int hx = move.a;
            int sp = move.aux;
            bool build = (move.flags & MVF_BUILD) != 0;
            bool fl = (move.flags & MVF_FLIGHT) != 0;
            bool tn = (move.flags & MVF_TUNNEL) != 0;
            if (fl) pay_flight_inplace(p);
            if (tn) pay_tunnel_inplace(s, p);
            int sp_tools = sp * tools_per_spade(p);
            apply_pay_with_spade_gain(p, sp_tools, build ? 1 : 0, build ? 2 : 0);

            uint8_t old_t = s.terrain[hx];
            uint8_t new_t = build ? p.home_terrain : terraform_toward(old_t, p.home_terrain, sp);
            s.terrain[hx] = new_t;
            if (new_t != old_t) ev.push(EV_TERRAFORMED, seat, static_cast<int8_t>(hx), static_cast<uint8_t>(sp));
            if (build) {
                p.buildings_left[STRUCT_WORKSHOP]--;
                place_structure_on_map(s, hx, seat, STRUCT_WORKSHOP, 0);
                record_turn_build(s, seat, hx);
                ev.push(EV_BUILT, seat, static_cast<int8_t>(hx), STRUCT_WORKSHOP);
            }
            s.turn.main_done = true;
            break;
        }
        case MV_UPGRADE: {
            int hx = move.a;
            uint8_t to = static_cast<uint8_t>(move.b);
            uint8_t from = s.struct_type[hx];
            int cost_t = 0, cost_c = 0;
            if (to == STRUCT_GUILD) {
                cost_t = 2;
                Bit81 adj = G_TOPO.adj_land[hx] | all_bridge_neighbors(s, hx);
                bool has_opp = (adj & s.occ_mask & (~s.seat_struct[seat])).any();
                cost_c = has_opp ? 3 : 6;
            } else if (to == STRUCT_SCHOOL) { cost_t = 3; cost_c = 5; }
            else if (to == STRUCT_PALACE) { cost_t = 4; cost_c = 6; }
            else if (to == STRUCT_UNIVERSITY) { cost_t = 5; cost_c = 8; }

            p.tools = static_cast<int16_t>(p.tools - cost_t);
            p.coins = static_cast<int16_t>(p.coins - cost_c);
            p.buildings_left[to]--;
            p.buildings_left[from]++;
            s.struct_type[hx] = to;
            record_turn_build(s, seat, hx);
            s.turn.main_done = true;
            ev.push(EV_UPGRADED, seat, static_cast<int8_t>(hx), to);

            if (to == STRUCT_PALACE) {
                if (p.palace_build_round == 0) p.palace_build_round = s.round;
                if (p.palace_tile == 0) {
                    FastDecision pd{};
                    pd.kind = DEC_PALACE_TILE;
                    pd.seat = seat;
                    pd.options_mask = palace_avail_options_mask(s);
                    push_pending_back(s, pd);
                } else {
                    apply_palace_bonus_inplace(s, seat, ev);
                }
            } else if (to == STRUCT_SCHOOL || to == STRUCT_UNIVERSITY) {
                uint32_t opts = competency_options_mask(s, seat);
                if (opts != 0) {
                    FastDecision cd{};
                    cd.kind = DEC_COMPETENCY;
                    cd.seat = seat;
                    cd.options_mask = opts;
                    push_pending_back(s, cd);
                }
            }
            break;
        }
        case MV_ADVANCE_TRACK: {
            int track = move.a;
            if (track == 0) {
                p.coins = static_cast<int16_t>(p.coins - 4);
                p.scholars--;
                p.scholars_in_supply++;
                p.sailing++;
                int books = gain_resources(p, get_track_reward(p.planning, 0, p.sailing));
                if (books > 0) {
                    FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = static_cast<uint8_t>(books);
                    push_pending_back(s, bd);
                }
            } else {
                int tc = (p.planning == TERR_PLAINS) ? 1 : 5;
                p.coins = static_cast<int16_t>(p.coins - tc);
                p.tools--;
                p.scholars--;
                p.scholars_in_supply++;
                p.terraforming++;
                int books = gain_resources(p, get_track_reward(p.planning, 1, p.terraforming));
                if (books > 0) {
                    FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = static_cast<uint8_t>(books);
                    push_pending_back(s, bd);
                }
            }
            ev.push(EV_TRACK, seat, -1, 1);
            s.turn.main_done = true;
            break;
        }
        case MV_SEND_SCHOLAR: {
            uint8_t disc = static_cast<uint8_t>(move.a);
            int sp = move.b;
            int lv = 1;
            p.scholars--;
            if (sp == 4) {
                p.scholars_in_supply++;
            } else {
                s.board.scholar_spaces[disc][sp] = static_cast<int8_t>(seat);
                lv = SCHOLAR_SPACE_LV[sp];
            }
            ev.push(EV_SCHOLAR_SENT, seat, -1, 1);
            advance_science_inplace(s, seat, disc, lv, false, false, ev);
            s.turn.main_done = true;
            break;
        }
        case MV_POWER_ACTION: {
            uint8_t pa = static_cast<uint8_t>(move.a);
            int disc_pwr = (p.faction == FAC_ILLUSIONISTS) ? 1 : 0;
            int cost = std::max(0, POWER_ACT_COST[pa] - disc_pwr);
            spend_power(p.power, cost);
            if (p.faction == FAC_ILLUSIONISTS) {
                int ivp = is_enhanced(s) ? (s.player_count <= 3 ? 1 : 2) : (s.player_count <= 4 ? 3 : 4);
                p.vp = static_cast<int16_t>(p.vp + ivp);
            }
            if (pa == PA_SCHOLAR && p.scholars_in_supply > 0) {
                p.scholars++;
                p.scholars_in_supply--;
            } else if (pa == PA_TOOLS2) {
                p.tools = static_cast<int16_t>(p.tools + 2);
            } else if (pa == PA_COINS7) {
                p.coins = static_cast<int16_t>(p.coins + 7);
            } else if (pa == PA_SPADE1 || pa == PA_SPADE2) {
                FastDecision sd{};
                sd.kind = DEC_SPADES;
                sd.seat = seat;
                sd.count = (pa == PA_SPADE1) ? 1 : 2;
                sd.dflags = DF_CAN_BUILD;
                push_pending_back(s, sd);
            } else if (pa == PA_BRIDGE) {
                FastDecision bd{};
                bd.kind = DEC_BRIDGE;
                bd.seat = seat;
                push_pending_back(s, bd);
            }
            s.board.power_used_mask |= static_cast<uint8_t>(1u << pa);
            s.turn.main_done = true;
            break;
        }
        case MV_BOOK_ACTION: {
            uint8_t ba = static_cast<uint8_t>(move.a);
            for (int d = 0; d < 4; ++d) p.books[d] = static_cast<uint8_t>(p.books[d] - move.books[d]);
            if (ba == BA_POWER5) gain_power(p.power, 5);
            else if (ba == BA_COINS6) p.coins = static_cast<int16_t>(p.coins + 6);
            else if (ba == BA_GUILD_VP) p.vp = static_cast<int16_t>(p.vp + 2 * count_own_buildings_of(s, seat, STRUCT_GUILD));
            else if (ba == BA_SCHOLAR1 && p.scholars_in_supply > 0) { p.scholars++; p.scholars_in_supply--; }
            else if (ba == BA_WORKSHOP_VP) p.vp = static_cast<int16_t>(p.vp + count_own_buildings_of(s, seat, STRUCT_WORKSHOP));
            else if (ba == BA_LEVELS2) {
                FastDecision ld{}; ld.kind = DEC_SCIENCE_LEVELS; ld.seat = seat; ld.count = 2;
                push_pending_back(s, ld);
            } else if (ba == BA_SPADE3) {
                FastDecision sd{}; sd.kind = DEC_SPADES; sd.seat = seat; sd.count = 3; sd.dflags = DF_CAN_BUILD;
                push_pending_back(s, sd);
            } else if (ba == BA_FREE_WORKSHOP) {
                FastDecision pd{}; pd.kind = DEC_PLACE_BUILDING; pd.seat = seat; pd.aux = STRUCT_WORKSHOP;
                push_pending_back(s, pd);
            } else if (ba == BA_FREE_GUILD && (move.flags & MVF_HAS_HEX)) {
                int hx = move.b;
                s.struct_type[hx] = STRUCT_GUILD;
                p.buildings_left[STRUCT_GUILD]--;
                p.buildings_left[STRUCT_WORKSHOP]++;
                record_turn_build(s, seat, hx);
                ev.push(EV_UPGRADED, seat, static_cast<int8_t>(hx), STRUCT_GUILD);
            }
            ev.push(EV_BOOK_ACTION_RES, seat, -1, ba);
            s.board.book_used_mask |= static_cast<uint16_t>(1u << ba);
            s.turn.main_done = true;
            break;
        }
        case MV_DEVELOP_INNOVATION: {
            uint8_t tile = static_cast<uint8_t>(move.a);
            int sp_idx = -1;
            for (int i = 0; i < s.board.num_innov_display; ++i) {
                if (s.board.innov_display[i].tile == tile && s.board.innov_display[i].taken_by < 0) {
                    sp_idx = i;
                    break;
                }
            }
            uint8_t req_books[5];
            int req_coins = 0;
            innovation_cost_of(s, seat, s.board.innov_display[sp_idx], req_books, req_coins);
            for (int d = 0; d < 4; ++d) p.books[d] = static_cast<uint8_t>(p.books[d] - move.books[d]);
            p.coins = static_cast<int16_t>(p.coins - req_coins);
            p.innovations[p.num_innovations++] = tile;
            s.board.innov_display[sp_idx].taken_by = static_cast<int8_t>(seat);
            s.turn.main_done = true;
            ev.push(EV_TILE_INNOVATION, seat, -1, tile);
            apply_innovation_bonus_inplace(s, seat, tile, ev);
            break;
        }
        case MV_SPECIAL_ACTION: {
            uint8_t sb = static_cast<uint8_t>(move.a);
            p.specials_used_mask |= (1u << sb);
            bool is_free = false;
            if (sb == SPEC_FACTION) {
                if (p.faction == FAC_PHILOSOPHERS) {
                    FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = 1;
                    push_pending_back(s, bd);
                } else if (p.faction == FAC_PSYCHICS) {
                    gain_power(p.power, 5);
                    is_free = true;
                }
            } else if (sb >= static_cast<int>(SPEC_BONUS_BASE) && sb < static_cast<int>(SPEC_BONUS_BASE) + static_cast<int>(NUM_BONUSES)) {
                int8_t bid = static_cast<int8_t>(sb - SPEC_BONUS_BASE);
                if (bid == BON_SPADE_ACTION) {
                    FastDecision sd{}; sd.kind = DEC_SPADES; sd.seat = seat; sd.count = 1; sd.dflags = DF_CAN_BUILD;
                    push_pending_back(s, sd);
                } else if (bid == BON_BRIDGE_ACTION) {
                    FastDecision bd{}; bd.kind = DEC_BRIDGE; bd.seat = seat;
                    push_pending_back(s, bd);
                } else if (bid == BON_LEVEL_ACTION) {
                    FastDecision ld{}; ld.kind = DEC_SCIENCE_LEVELS; ld.seat = seat; ld.count = 1;
                    push_pending_back(s, ld);
                } else if (bid == BON_TIME_TRAVEL) {
                    FastDecision cd{}; cd.kind = DEC_CHRONO; cd.seat = seat;
                    push_pending_back(s, cd);
                }
            } else if (sb == SPEC_COMP_POWER4) {
                gain_power(p.power, 4);
            } else if (sb == SPEC_COMP_GUILD_VP) {
                int g = count_own_buildings_of(s, seat, STRUCT_GUILD);
                if (g > 0) {
                    p.vp = static_cast<int16_t>(p.vp + g);
                    p.coins = static_cast<int16_t>(p.coins + g);
                }
            } else if (sb == SPEC_INNOV_DEUS) {
                FastDecision sd{}; sd.kind = DEC_SPADES; sd.seat = seat; sd.count = 1; sd.dflags = DF_CAN_BUILD;
                push_pending_back(s, sd);
            } else if (sb == SPEC_INNOV_PROF) {
                ResourceBundle b{}; b.scholars = 1; b.vp = 3;
                (void)gain_resources(p, b);
            } else if (sb == SPEC_PALACE) {
                int pal = active_palace(p);
                if (pal == 1) p.tools = static_cast<int16_t>(p.tools + 2);
                else if (pal == 2) {
                    FastDecision sd{}; sd.kind = DEC_SPADES; sd.seat = seat; sd.count = 2; sd.dflags = DF_CAN_BUILD;
                    push_pending_back(s, sd);
                } else if (pal == 6) {
                    FastDecision ld{}; ld.kind = DEC_SCIENCE_LEVELS; ld.seat = seat; ld.count = 2;
                    push_pending_back(s, ld);
                } else if (pal == 13) {
                    p.coins = static_cast<int16_t>(p.coins + 3);
                    FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = 1;
                    push_pending_back(s, bd);
                } else if (pal == 3 && (move.flags & MVF_HAS_HEX)) {
                    int hx = move.b;
                    s.struct_type[hx] = STRUCT_GUILD;
                    p.buildings_left[STRUCT_GUILD]--;
                    p.buildings_left[STRUCT_SCHOOL]++;
                    p.vp = static_cast<int16_t>(p.vp + 3);
                    p.tools = static_cast<int16_t>(p.tools + 1);
                    record_turn_build(s, seat, hx);
                    ev.push(EV_DOWNGRADED, seat, static_cast<int8_t>(hx), STRUCT_GUILD);
                } else if (pal == 4 && (move.flags & MVF_HAS_HEX)) {
                    int hx = move.b;
                    s.struct_type[hx] = STRUCT_GUILD;
                    p.buildings_left[STRUCT_GUILD]--;
                    p.buildings_left[STRUCT_WORKSHOP]++;
                    record_turn_build(s, seat, hx);
                    ev.push(EV_UPGRADED, seat, static_cast<int8_t>(hx), STRUCT_GUILD);
                }
            }
            if (!is_free) s.turn.main_done = true;
            break;
        }
        case MV_TOOL_BRIDGE: {
            p.tools--;
            p.bridges_left--;
            if (s.num_bridges < MAX_BRIDGES) {
                s.bridges[s.num_bridges++] = {seat, static_cast<uint8_t>(move.a), static_cast<uint8_t>(move.b), 0};
            }
            ev.push(EV_BRIDGE_BUILT, seat, move.a, static_cast<uint8_t>(move.b));
            s.turn.main_done = true;
            break;
        }
        case MV_PLACE_ANNEX: {
            int hx = move.a;
            s.struct_flags[hx] |= STRUCT_FLAG_ANNEX;
            p.annexes--;
            ev.push(EV_ANNEX_PLACED, seat, static_cast<int8_t>(hx), 0);
            s.turn.main_done = true;
            break;
        }
        case MV_PASS: {
            // 1. 回合奖励板块 pass 奖励
            if (p.bonus_tile == BON_BIG_BUILDINGS_PASS) {
                int bigs = count_own_buildings_of(s, seat, STRUCT_PALACE) + count_own_buildings_of(s, seat, STRUCT_UNIVERSITY);
                p.vp = static_cast<int16_t>(p.vp + 4 * bigs);
            } else if (p.bonus_tile == BON_SCHOOLS_PASS) {
                int schs = count_own_buildings_of(s, seat, STRUCT_SCHOOL);
                uint16_t gid = (schs > 1) ? s.next_group_id++ : 0;
                for (int i = 0; i < schs; ++i) {
                    FastDecision ld{};
                    ld.kind = DEC_SCIENCE_LEVELS;
                    ld.seat = seat;
                    ld.count = 1;
                    ld.dflags = DF_IS_PASS_LEVEL;
                    ld.group_id = gid;
                    push_pending_back(s, ld);
                }
            } else if (p.bonus_tile == BON_BRIDGE_PASS) {
                p.vp = static_cast<int16_t>(p.vp + 3 * count_own_bridges(s, seat));
            } else if (p.bonus_tile == BON_WORKSHOP_PASS) {
                p.vp = static_cast<int16_t>(p.vp + count_own_buildings_of(s, seat, STRUCT_WORKSHOP));
            }

            // 2. 能力板、宫殿、创新板 pass 奖励
            if (player_has_comp(p, COMP_PASS_LOWEST_SCIENCE)) {
                p.vp = static_cast<int16_t>(p.vp + lowest_science(p));
            }
            if (player_has_comp(p, COMP_PASS_CITY_VP)) {
                p.vp = static_cast<int16_t>(p.vp + 2 * p.num_city_tiles);
            }
            int pal = active_palace(p);
            if (pal == 7) p.vp = static_cast<int16_t>(p.vp + 3 * count_own_buildings_of(s, seat, STRUCT_SCHOOL));
            else if (pal == 19) p.vp = static_cast<int16_t>(p.vp + 3 * p.num_city_tiles);

            if (player_has_innov(p, INNOV_TRADING_ROUTES)) {
                // INNOVATIONS_BASE: 每座行会 2 分
                p.vp = static_cast<int16_t>(p.vp + 2 * count_own_buildings_of(s, seat, STRUCT_GUILD));
            }

            // 3. 交换回合奖励板块
            if (move.a != BON_NONE) {
                uint8_t new_bid = static_cast<uint8_t>(move.a);
                int8_t old_bid = p.bonus_tile;
                int found_idx = -1;
                uint8_t taken_coins = 0;
                for (int i = 0; i < s.board.num_bonus_tiles; ++i) {
                    if (s.board.bonus_tiles[i].id == new_bid) {
                        found_idx = i;
                        taken_coins = s.board.bonus_tiles[i].coins;
                        break;
                    }
                }
                if (found_idx >= 0) {
                    for (int i = found_idx; i + 1 < s.board.num_bonus_tiles; ++i) {
                        s.board.bonus_tiles[i] = s.board.bonus_tiles[i + 1];
                    }
                    s.board.num_bonus_tiles--;
                }
                if (old_bid != BON_NONE) {
                    s.board.bonus_tiles[s.board.num_bonus_tiles++] = {static_cast<uint8_t>(old_bid), 0};
                }
                p.bonus_tile = static_cast<int8_t>(new_bid);
                p.coins = static_cast<int16_t>(p.coins + taken_coins);
            }

            if (s.round == LAST_ROUND) {
                int sac = p.power[1] / 2;
                if (sac > 0) sacrifice_power(p.power, sac);
            }
            p.passed = true;
            s.next_order[s.next_order_len++] = seat;
            s.turn.main_done = true;
            break;
        }
        case MV_END_TURN: {
            FastTurn finished = s.turn;
            for (int i = 0; i < finished.num_built; ++i) {
                int lim = (finished.built_bridges[i] == 255) ? s.num_bridges : finished.built_bridges[i];
                emit_leech_decisions_for_build(s, seat, finished.built_hexes[i], lim);
            }
            int nxt = next_active_seat(s, seat);
            s.turn = {};
            if (nxt >= 0) {
                s.turn.active = true;
                s.turn.seat = static_cast<uint8_t>(nxt);
            }
            break;
        }
        case MV_DECIDE: {
            switch (decided.kind) {
                case DEC_PICK_SET: {
                    int set_id = move.aux;
                    s.board.setup_sets[set_id].taken_by = static_cast<int8_t>(seat);
                    int taken = 0;
                    uint32_t rem_mask = 0;
                    for (int i = 0; i < s.board.num_setup_sets; ++i) {
                        if (s.board.setup_sets[i].taken_by >= 0) taken++;
                        else rem_mask |= (1u << i);
                    }
                    if (taken < s.player_count) {
                        FastDecision nd{};
                        nd.kind = DEC_PICK_SET;
                        nd.seat = s.turn_order[s.player_count - 1 - taken];
                        nd.options_mask = rem_mask;
                        s.pending[0] = nd;
                        s.num_pending = 1;
                    } else {
                        for (int ps = 0; ps < s.player_count; ++ps) {
                            for (int i = 0; i < s.board.num_setup_sets; ++i) {
                                if (s.board.setup_sets[i].taken_by == ps) {
                                    const auto& st = s.board.setup_sets[i];
                                    init_single_player(s, static_cast<uint8_t>(ps), st.planning, st.faction, static_cast<int8_t>(st.bonus_tile), 0);
                                    break;
                                }
                            }
                        }
                        s.players_ready = true;
                        advance_initial_workshops(s);
                    }
                    break;
                }
                case DEC_DRAFT_PICK: {
                    auto& dr = s.board.draft;
                    int k_before = draft_picks_made(s);
                    uint8_t val = static_cast<uint8_t>(move.aux);
                    auto remove_from = [](uint8_t* arr, uint8_t& len, uint8_t v) {
                        int w = 0;
                        for (int i = 0; i < len; ++i) if (arr[i] != v) arr[w++] = arr[i];
                        len = static_cast<uint8_t>(w);
                    };
                    if (move.b == DCAT_PLANNING) {
                        dr.picks[seat].planning = static_cast<int8_t>(val);
                        remove_from(dr.planning, dr.num_planning, val);
                    } else if (move.b == DCAT_FACTION) {
                        dr.picks[seat].faction = static_cast<int8_t>(val);
                        dr.fac_pick_turn[seat] = static_cast<uint8_t>(k_before + 1);
                        remove_from(dr.faction, dr.num_faction, val);
                    } else if (move.b == DCAT_BONUS) {
                        dr.picks[seat].bonus_tile = static_cast<int8_t>(val);
                        remove_from(dr.bonus_tile, dr.num_bonus, val);
                    } else if (move.b == DCAT_PALACE) {
                        dr.picks[seat].palace_tile = static_cast<int8_t>(val);
                        dr.pal_pick_turn[seat] = static_cast<uint8_t>(k_before + 1);
                        remove_from(dr.palace_tile, dr.num_palace, val);
                    }

                    int k_after = k_before + 1;
                    if (k_after < s.player_count * 4) {
                        FastDecision nd{};
                        nd.kind = DEC_DRAFT_PICK;
                        nd.seat = draft_seat_at(s, k_after);
                        s.pending[0] = nd;
                        s.num_pending = 1;
                    } else {
                        for (int ps = 0; ps < s.player_count; ++ps) {
                            const auto& pk = dr.picks[ps];
                            init_single_player(
                                s, static_cast<uint8_t>(ps),
                                static_cast<uint8_t>(pk.planning),
                                static_cast<uint8_t>(pk.faction),
                                pk.bonus_tile,
                                static_cast<uint8_t>(pk.palace_tile)
                            );
                            s.players[ps].draft_pick_order_fac = dr.fac_pick_turn[ps];
                            s.players[ps].draft_pick_order_pal = dr.pal_pick_turn[ps];
                        }
                        if (dr.num_bonus > 3) {
                            fisher_yates_shuffle(dr.bonus_tile, dr.num_bonus, s.rng);
                            dr.num_bonus = 3;
                        }
                        s.board.num_bonus_tiles = dr.num_bonus;
                        for (int i = 0; i < dr.num_bonus; ++i) {
                            s.board.bonus_tiles[i] = {dr.bonus_tile[i], 1};
                        }
                        dr.num_bonus = 0;
                        s.players_ready = true;
                        advance_initial_workshops(s);
                    }
                    break;
                }
                case DEC_FUTURIST_SETUP: {
                    p.has_futurist = true;
                    p.futurist_income[0] = static_cast<int8_t>(move.books[0]);
                    p.futurist_income[1] = static_cast<int8_t>(move.books[1]);
                    p.futurist_income[2] = static_cast<int8_t>(move.books[2]);
                    p.futurist_p30 = move.a;
                    p.futurist_p40 = move.b;
                    advance_initial_workshops(s);
                    break;
                }
                case DEC_INITIAL_WORKSHOP: {
                    int hx = move.a;
                    if (move.b == STRUCT_TOWER) {
                        place_structure_on_map(s, hx, seat, STRUCT_TOWER, STRUCT_FLAG_NEUTRAL);
                        ev.push(EV_BUILT, seat, static_cast<int8_t>(hx), STRUCT_TOWER);
                    } else {
                        p.buildings_left[STRUCT_WORKSHOP]--;
                        place_structure_on_map(s, hx, seat, STRUCT_WORKSHOP, 0);
                        ev.push(EV_BUILT, seat, static_cast<int8_t>(hx), STRUCT_WORKSHOP);
                    }
                    advance_initial_workshops(s);
                    break;
                }
                case DEC_LEECH: {
                    pop_pending_front(s);
                    if (move.flags & MVF_ACCEPT) {
                        int pwr = 0, cost = 0;
                        if (compute_leech_offer(decided.count, p.power, p.vp, pwr, cost)) {
                            gain_power(p.power, pwr);
                            p.vp = static_cast<int16_t>(p.vp - cost);
                        }
                        settle_leeches_for_seat(s, seat);
                    }
                    break;
                }
                case DEC_SPADES: {
                    pop_pending_front(s);
                    if (move.flags & MVF_SKIP) {
                        bool can_build = (decided.dflags & DF_CAN_BUILD) != 0;
                        bool free_ws = (decided.dflags & DF_FREE_WORKSHOP) != 0;
                        if (decided.first_hex >= 0 && decided.count > 0 && can_build
                            && s.struct_type[decided.first_hex] == STRUCT_NONE
                            && p.buildings_left[STRUCT_WORKSHOP] > 0) {
                            FastDecision q = decided;
                            q.count = 0;
                            push_pending_front(s, q);
                        } else if (free_ws && decided.count > 0 && can_build) {
                            FastDecision q = decided;
                            q.count = 0;
                            push_pending_front(s, q);
                        }
                        break;
                    }
                    int hx = move.a;
                    bool build = (move.flags & MVF_BUILD) != 0;
                    bool fl = (move.flags & MVF_FLIGHT) != 0;
                    bool tn = (move.flags & MVF_TUNNEL) != 0;
                    bool to_home = (move.flags & MVF_TO_HOME) != 0;
                    int use_opt = move.aux;

                    int dist = terrain_distance(s.terrain[hx], p.home_terrain);
                    int steps = (build || to_home) ? dist : (use_opt > 0 ? use_opt : std::min<int>(decided.count, dist));
                    int used = std::min<int>(decided.count, steps);
                    uint8_t old_t = s.terrain[hx];
                    uint8_t new_t = build ? p.home_terrain : terraform_toward(old_t, p.home_terrain, steps);
                    s.terrain[hx] = new_t;
                    if (new_t != old_t) ev.push(EV_TERRAFORMED, seat, static_cast<int8_t>(hx), static_cast<uint8_t>(steps));

                    if (fl) pay_flight_inplace(p);
                    if (tn) pay_tunnel_inplace(s, p);

                    int rate = tools_per_spade(p);
                    bool free_ws = (decided.dflags & DF_FREE_WORKSHOP) != 0;
                    if (build) {
                        int paid_sp = std::max(0, dist - static_cast<int>(decided.count));
                        apply_pay_with_spade_gain(p, paid_sp * rate, free_ws ? 0 : 1, free_ws ? 0 : 2);
                        p.buildings_left[STRUCT_WORKSHOP]--;
                        place_structure_on_map(s, hx, seat, STRUCT_WORKSHOP, 0);
                        record_turn_build(s, seat, hx);
                        ev.push(EV_BUILT, seat, static_cast<int8_t>(hx), STRUCT_WORKSHOP);
                    } else if (to_home) {
                        int paid_sp = steps - used;
                        p.tools = static_cast<int16_t>(p.tools - paid_sp * rate);
                    }

                    int left = ((!build && steps < dist) || (build && dist == 0)) ? 0 : (decided.count - used);
                    int8_t first_hx = (decided.first_hex >= 0) ? decided.first_hex : (left > 0 ? static_cast<int8_t>(hx) : -1);
                    bool keep_ws = free_ws && !build;

                    FastDecision base = decided;
                    base.dflags &= ~DF_FREE_WORKSHOP;
                    base.first_hex = first_hx;
                    if (fl) base.dflags |= DF_FLOWN;
                    if (tn) base.dflags |= DF_TUNNELED;

                    if (left > 0 || keep_ws) {
                        base.count = static_cast<uint8_t>(left);
                        if (keep_ws) base.dflags |= DF_FREE_WORKSHOP;
                        push_pending_front(s, base);
                    } else if (!build && first_hx >= 0) {
                        bool empty = (first_hx == hx) || (s.struct_type[first_hx] == STRUCT_NONE);
                        if ((base.dflags & DF_CAN_BUILD) && empty && p.buildings_left[STRUCT_WORKSHOP] > 0) {
                            base.count = 0;
                            push_pending_front(s, base);
                        }
                    }
                    break;
                }
                case DEC_BRIDGE: {
                    pop_pending_front(s);
                    if (!(move.flags & MVF_SKIP)) {
                        bool is_white = (decided.dflags & DF_NEUTRAL) != 0;
                        if (!is_white) p.bridges_left--;
                        if (s.num_bridges < MAX_BRIDGES) {
                            s.bridges[s.num_bridges++] = {
                                seat, static_cast<uint8_t>(move.a), static_cast<uint8_t>(move.b),
                                static_cast<uint8_t>(is_white ? 1 : 0)
                            };
                        }
                        ev.push(EV_BRIDGE_BUILT, seat, move.a, static_cast<uint8_t>(move.b));
                    }
                    break;
                }
                case DEC_SCIENCE_LEVELS: {
                    pop_pending_front(s);
                    if (!(move.flags & MVF_SKIP)) {
                        bool is_pass = (decided.dflags & DF_IS_PASS_LEVEL) != 0;
                        int before_min = lowest_science(p);
                        advance_science_inplace(s, seat, static_cast<uint8_t>(move.a), decided.count, false, is_pass, ev);
                        if (is_pass) apply_pass_lowest_science_delta(p, before_min);
                    }
                    break;
                }
                case DEC_SCIENCE_KEY: {
                    pop_pending_front(s);
                    if (move.flags & MVF_ACCEPT) {
                        bool is_pass = (decided.dflags & DF_IS_PASS_LEVEL) != 0;
                        int before_min = lowest_science(p);
                        advance_science_inplace(s, seat, decided.aux, decided.count, true, is_pass, ev);
                        if (is_pass) apply_pass_lowest_science_delta(p, before_min);
                    }
                    break;
                }
                case DEC_BOOK_COLOR: {
                    pop_pending_front(s);
                    for (int d = 0; d < 4; ++d) p.books[d] = static_cast<uint8_t>(p.books[d] + move.books[d]);
                    break;
                }
                case DEC_COMPETENCY: {
                    pop_pending_front(s);
                    uint8_t cid = static_cast<uint8_t>(move.aux);
                    uint8_t disc = 0;
                    int row = 0;
                    find_competency_pos(s, cid, disc, row);
                    p.competencies[p.num_competencies++] = cid;
                    p.books[disc] = static_cast<uint8_t>(p.books[disc] + COMP_ROW_BK[row]);
                    s.board.comp_left[cid]--;
                    ev.push(EV_TILE_COMPETENCY, seat, -1, cid);

                    advance_science_inplace(s, seat, disc, COMP_ROW_LV[row], false, false, ev);

                    // competencyBonus
                    FastDecision extras[6];
                    int ne = 0;
                    int gray_books = 0;
                    if (cid == COMP_BONUS_TOOL_VP_COINS) { p.tools += 1; p.vp += 5; p.coins += 2; }
                    else if (cid == COMP_BONUS_SPADES) {
                        FastDecision sd{}; sd.kind = DEC_SPADES; sd.seat = seat; sd.count = 2;
                        sd.dflags = (s.phase == PHASE_ACTIONS) ? DF_CAN_BUILD : 0;
                        extras[ne++] = sd;
                    } else if (cid == COMP_TOWER) {
                        FastDecision nd{}; nd.kind = DEC_NEUTRAL_BUILDING; nd.seat = seat; nd.aux = STRUCT_TOWER;
                        extras[ne++] = nd;
                    } else if (cid == COMP_ANNEXES) {
                        p.annexes = static_cast<uint8_t>(p.annexes + 2);
                    } else if (cid == COMP_BOOK_UNLOCK) {
                        ResourceBundle b{}; b.unlocks = 1; b.gray_books = 1;
                        gray_books += gain_resources(p, b);
                    } else if (cid == COMP_TIME_TRAVEL_POWER_TOOL) {
                        gain_power(p.power, 6);
                        p.tools += 1;
                        FastDecision cd{}; cd.kind = DEC_CHRONO; cd.seat = seat;
                        extras[ne++] = cd;
                    } else if (cid == COMP_SAILING_TOOL) {
                        p.tools += 1;
                    }
                    if (gray_books > 0) {
                        FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = static_cast<uint8_t>(gray_books);
                        extras[ne++] = bd;
                    }
                    for (int i = ne - 1; i >= 0; --i) push_pending_front(s, extras[i]);

                    // cityRewardForPendingCities: 同一步里已组城但还没选 cityTile 的城市补发 cityVpBook 奖励
                    if (cid == COMP_CITY_VP_BOOK) {
                        int pend_cities = 0;
                        for (int i = 0; i < s.num_pending; ++i) {
                            if (s.pending[i].kind == DEC_CITY_TILE && s.pending[i].seat == seat) pend_cities++;
                        }
                        if (pend_cities > 0) {
                            p.vp = static_cast<int16_t>(p.vp + 4 * pend_cities);
                            for (int k = 0; k < pend_cities; ++k) {
                                FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = 1;
                                push_pending_front(s, bd);
                            }
                        }
                    }
                    break;
                }
                case DEC_PALACE_TILE: {
                    pop_pending_front(s);
                    uint8_t pid = static_cast<uint8_t>(move.aux);
                    p.palace_tile = pid;
                    int w = 0;
                    for (int i = 0; i < s.board.num_palaces_avail; ++i) {
                        if (s.board.palaces_avail[i] != pid) s.board.palaces_avail[w++] = s.board.palaces_avail[i];
                    }
                    s.board.num_palaces_avail = static_cast<uint8_t>(w);
                    apply_palace_bonus_inplace(s, seat, ev);
                    break;
                }
                case DEC_CITY_TILE: {
                    pop_pending_front(s);
                    uint8_t ct = static_cast<uint8_t>(move.aux);
                    ResourceBundle g{};
                    int sp_cnt = 0;
                    int lv_all = 0;
                    switch (ct) {
                        case CT_TOOLS:   g.vp = 4; g.tools = 3; break;
                        case CT_SPADES:  g.vp = 5; sp_cnt = 2; break;
                        case CT_BOOKS:   g.vp = 5; g.gray_books = 2; break;
                        case CT_COINS:   g.vp = 6; g.coins = 6; break;
                        case CT_LEVELS:  g.vp = 7; lv_all = 1; break;
                        case CT_POWER:   g.vp = 8; g.power = 8; break;
                        case CT_SCHOLAR: g.vp = 8; g.scholars = 1; break;
                        case CT_UNLOCK:  g.vp = 6; g.unlocks = 1; break;
                    }
                    int books = gain_resources(p, g);
                    p.keys++;
                    p.city_tiles[p.num_city_tiles++] = ct;
                    if (decided.aux > 0 && decided.aux - 1 < s.num_cities) {
                        s.cities[decided.aux - 1].tile = static_cast<int8_t>(ct);
                    }
                    s.board.city_tiles_left[ct]--;
                    ev.push(EV_TILE_CITY, seat, -1, ct);

                    if (books > 0) {
                        FastDecision bd{}; bd.kind = DEC_BOOK_COLOR; bd.seat = seat; bd.count = static_cast<uint8_t>(books);
                        push_pending_front(s, bd);
                    }
                    if (sp_cnt > 0) {
                        FastDecision sd{}; sd.kind = DEC_SPADES; sd.seat = seat; sd.count = static_cast<uint8_t>(sp_cnt); sd.dflags = DF_CAN_BUILD;
                        push_pending_front(s, sd);
                    }
                    if (lv_all > 0) {
                        for (uint8_t d = 0; d < 4; ++d) advance_science_inplace(s, seat, d, lv_all, false, false, ev);
                    }
                    break;
                }
                case DEC_NEUTRAL_BUILDING: {
                    pop_pending_front(s);
                    if (!(move.flags & MVF_SKIP)) {
                        int hx = move.a;
                        int dist = terrain_distance(s.terrain[hx], p.home_terrain);
                        p.tools = static_cast<int16_t>(p.tools - dist * tools_per_spade(p));
                        if (s.terrain[hx] != p.home_terrain) {
                            ev.push(EV_TERRAFORMED, seat, static_cast<int8_t>(hx), static_cast<uint8_t>(dist));
                            s.terrain[hx] = p.home_terrain;
                        }
                        if (move.flags & MVF_FLIGHT) pay_flight_inplace(p);
                        if (move.flags & MVF_TUNNEL) pay_tunnel_inplace(s, p);
                        place_structure_on_map(s, hx, seat, decided.aux, STRUCT_FLAG_NEUTRAL);
                        record_turn_build(s, seat, hx);
                        ev.push(EV_BUILT, seat, static_cast<int8_t>(hx), decided.aux);
                    }
                    break;
                }
                case DEC_PLACE_BUILDING: {
                    pop_pending_front(s);
                    if (!(move.flags & MVF_SKIP)) {
                        int hx = move.a;
                        bool is_neut = (decided.dflags & DF_NEUTRAL) != 0;
                        if (!is_neut) p.buildings_left[decided.aux]--;
                        place_structure_on_map(s, hx, seat, decided.aux, is_neut ? STRUCT_FLAG_NEUTRAL : 0);
                        record_turn_build(s, seat, hx);
                        ev.push(EV_BUILT, seat, static_cast<int8_t>(hx), decided.aux);
                        if (before_phase == PHASE_SETUP) continue_setup(s);
                    }
                    break;
                }
                case DEC_CHRONO: {
                    pop_pending_front(s);
                    if (!(move.flags & MVF_SKIP)) {
                        int hx = move.a;
                        s.chrono_owner[hx] = static_cast<int8_t>(seat);
                        s.seat_chrono[seat].set(hx);
                        p.scholars_in_supply--;
                        p.chronos_placed_cnt++;
                    }
                    break;
                }
                case DEC_LIBELLAS_TILE: {
                    pop_pending_front(s);
                    uint8_t lid = static_cast<uint8_t>(move.aux);
                    p.libellas_mask &= static_cast<uint8_t>(~(1u << lid));
                    if (lid == LIB_POWER_BRIDGE) {
                        FastDecision bd{}; bd.kind = DEC_BRIDGE; bd.seat = seat;
                        push_pending_front(s, bd);
                    }
                    advance_science_inplace(s, seat, decided.aux, 1, false, false, ev);
                    ResourceBundle g{};
                    g.books[decided.aux] = 1;
                    if (lid == LIB_TOOL_UNLOCK) { g.tools = 1; g.unlocks = 1; }
                    else if (lid == LIB_TOOL_COINS) { g.tools = 1; g.coins = 3; }
                    else if (lid == LIB_SCHOLAR) { g.scholars = 1; }
                    else if (lid == LIB_POWER_BRIDGE) { g.power = 4; }
                    (void)gain_resources(p, g);
                    break;
                }
                case DEC_UPGRADE_WORKSHOP: {
                    pop_pending_front(s);
                    if (!(move.flags & MVF_SKIP)) {
                        int hx = move.a;
                        s.struct_type[hx] = STRUCT_GUILD;
                        p.buildings_left[STRUCT_GUILD]--;
                        p.buildings_left[STRUCT_WORKSHOP]++;
                        record_turn_build(s, seat, hx);
                        ev.push(EV_UPGRADED, seat, static_cast<int8_t>(hx), STRUCT_GUILD);
                    }
                    break;
                }
                default:
                    break;
            }
            break;
        }
    }

    // ---- applyMove 统一后处理流水线（严格复刻 move.ts lines 140..167） ----

    // 0. resolveChronos：原先放着 chrono、这一步建了建筑的格子，移除 chrono，学者回手牌
    for (int hx = 0; hx < NUM_LAND; ++hx) {
        int8_t c_own = before_chrono[hx];
        if (c_own >= 0 && s.struct_type[hx] != STRUCT_NONE) {
            s.chrono_owner[hx] = -1;
            s.seat_chrono[c_own].reset(hx);
            s.players[c_own].scholars++;
        }
    }

    // 1. settleCities：按事件首次出现顺序为建造/升级/建桥/放附楼的玩家整理城市
    EventBuf city_ev{};
    if (s.players_ready) {
        uint8_t seen_mask = 0;
        for (int i = 0; i < ev.len; ++i) {
            const auto& e = ev.items[i];
            if (e.type == EV_BUILT || e.type == EV_UPGRADED || e.type == EV_BRIDGE_BUILT || e.type == EV_ANNEX_PLACED) {
                if (((seen_mask >> e.seat) & 1u) == 0) {
                    seen_mask |= static_cast<uint8_t>(1u << e.seat);
                    update_cities_for_seat(s, e.seat, city_ev);
                }
            }
        }
    }

    // 合并 result.events + cities.events
    EventBuf all_ev = ev;
    for (int i = 0; i < city_ev.len; ++i) {
        all_ev.push(city_ev.items[i].type, city_ev.items[i].seat, city_ev.items[i].hex, city_ev.items[i].a);
    }

    // 2. factionTriggers + refreshCompetencyDecisions + refreshScienceKeyDecisions
    if (s.players_ready) {
        faction_triggers_inplace(s, all_ev, before_phase);
        refresh_pending_decisions_inplace(s);
    }

    // 3. actionPoints（仅 PHASE_ACTIONS 算分）
    if (s.players_ready) {
        action_points_inplace(s, all_ev);
    }

    // 4. futuristProfits -> autoAdvance -> futuristProfits
    futurist_profits_inplace(s);
    auto_advance(s);
    futurist_profits_inplace(s);

    // 5. limitUnlocks（公共储备 9 个上限）
    if (s.players_ready) {
        int sum_u = 0;
        for (int i = 0; i < s.player_count; ++i) sum_u += s.players[i].unlocks;
        int extra = sum_u - UNLOCKS_TOTAL;
        if (extra > 0) {
            for (int i = 0; i < s.player_count && extra > 0; ++i) {
                int gained = static_cast<int>(s.players[i].unlocks) - static_cast<int>(before_unlocks[i]);
                int back = std::min(extra, std::max(0, gained));
                if (back > 0) {
                    s.players[i].unlocks = static_cast<uint8_t>(s.players[i].unlocks - back);
                    extra -= back;
                }
            }
        }
    }

    // 6. startPack & startBatch & terraformOnly
    if (has_decided) {
        if (decided.pack_part != 0) {
            for (int i = 0; i < s.num_pending; ++i) {
                if (s.pending[i].group_id == decided.group_id && s.pending[i].pack_part == decided.pack_part) {
                    s.pending[i].dflags |= DF_PACK_STARTED;
                }
            }
        }
        if (before_phase != PHASE_SETUP && decided.group_id != 0 && decided.pack_part == 0) {
            for (int i = 0; i < s.num_pending; ++i) {
                if (s.pending[i].seat == decided.seat && s.pending[i].kind == decided.kind
                    && s.pending[i].group_id == decided.group_id && s.pending[i].pack_part == 0) {
                    s.pending[i].dflags |= DF_BEGUN;
                }
            }
        }
    }
    for (int i = 0; i < s.num_pending; ++i) {
        if (s.pending[i].kind == DEC_SPADES && (s.pending[i].dflags & DF_CAN_BUILD)) {
            if (!s.turn.active || s.turn.seat != s.pending[i].seat) {
                s.pending[i].dflags &= ~DF_CAN_BUILD;
            }
        }
    }

    // 7. recordBuilds + version++
    if (s.turn.active) {
        for (int i = 0; i < s.turn.num_built; ++i) {
            if (s.turn.built_bridges[i] == 255) s.turn.built_bridges[i] = s.num_bridges;
        }
    }
    s.version++;
}

// ---------------- 差分校验哈希与规范化动作签名 ----------------

uint32_t compute_state_checksum(const FastState& state) {
    uint32_t h = 2166136261u;
    auto mix = [&](int32_t v) {
        h ^= static_cast<uint32_t>(v);
        h *= 16777619u;
    };
    auto mix_str = [&](const char* str) {
        for (const unsigned char* p = reinterpret_cast<const unsigned char*>(str); *p != 0; ++p) {
            mix(static_cast<int32_t>(*p));
        }
    };

    mix(state.round);
    mix_str(phase_name(state.phase));
    mix(state.player_count);
    for (int i = 0; i < state.player_count; ++i) mix(state.turn_order[i]);
    for (int i = 0; i < state.next_order_len; ++i) mix(state.next_order[i] + 10);
    mix(state.num_pending);
    if (state.num_pending > 0) {
        mix(state.pending[0].seat);
        mix_str(dec_kind_name(state.pending[0].kind));
    }

    if (state.players_ready) {
        for (int i = 0; i < state.player_count; ++i) {
            const FastPlayer& p = state.players[i];
            mix(p.vp);
            mix(p.coins);
            mix(p.tools);
            mix(p.scholars);
            mix(p.scholars_in_supply);
            mix(p.power[0]);
            mix(p.power[1]);
            mix(p.power[2]);
            for (int d = 0; d < 4; ++d) {
                mix(p.books[d]);
                mix(p.science[d]);
            }
            mix(p.keys);
            mix(p.sailing);
            mix(p.terraforming);
            mix(p.bridges_left);
            mix(p.annexes);
            mix(p.unlocks);
            mix(p.palace_tile);
            mix(p.passed ? 1 : 0);
            mix(p.buildings_left[STRUCT_WORKSHOP]);
            mix(p.buildings_left[STRUCT_GUILD]);
            mix(p.buildings_left[STRUCT_SCHOOL]);
            mix(p.buildings_left[STRUCT_PALACE]);
            mix(p.buildings_left[STRUCT_UNIVERSITY]);
            mix(p.num_city_tiles);
            mix(p.num_innovations);
            mix(p.num_competencies);
        }
    }

    for (int li = 0; li < NUM_LAND; ++li) {
        int hx = G_TOPO.lex_order[li];
        mix(static_cast<unsigned char>(terrain_name(state.terrain[hx])[0]));
        if (state.struct_type[hx] != STRUCT_NONE) {
            mix(state.struct_owner[hx] + 1);
            mix(static_cast<unsigned char>(struct_name(state.struct_type[hx])[0]));
            mix((state.struct_flags[hx] & STRUCT_FLAG_NEUTRAL) ? 1 : 0);
            mix((state.struct_flags[hx] & STRUCT_FLAG_ANNEX) ? 1 : 0);
            mix(state.city_id[hx] >= 0 ? 1 : 0);
        } else {
            mix(0);
        }
        mix(state.chrono_owner[hx] >= 0 ? (state.chrono_owner[hx] + 20) : 0);
    }

    mix(state.num_bridges);
    mix(__builtin_popcount(state.board.power_used_mask));
    mix(__builtin_popcount(state.board.book_used_mask));
    return h;
}

std::string canonical_move_signature(const FastState& state, const FastMove& move) {
    auto fmt_books = [](const uint8_t b[4]) {
        char buf[32];
        std::snprintf(buf, sizeof(buf), "b:%u,l:%u,e:%u,m:%u", b[0], b[1], b[2], b[3]);
        return std::string(buf);
    };
    auto ord_pair = [](int ha, int hb) {
        const char* sa = G_TOPO.eng_id[ha];
        const char* sb = G_TOPO.eng_id[hb];
        return std::strcmp(sa, sb) < 0 ? (std::string(sa) + "-" + sb) : (std::string(sb) + "-" + sa);
    };

    int seat = acting_seat(state);
    const FastPlayer& p = state.players[seat >= 0 ? seat : 0];

    switch (move.kind) {
        case MV_CONVERT: {
            std::string col = (move.b >= 0 && move.b < 4) ? disc_name(static_cast<uint8_t>(move.b)) : "-";
            return std::string("conv:") + conv_name(static_cast<uint8_t>(move.a)) + ":" + std::to_string(move.aux) + ":" + col;
        }
        case MV_SACRIFICE_POWER:
            return std::string("sac:") + std::to_string(move.aux);
        case MV_UNLOCK:
            if (move.a == 0) return std::string("unl:p:") + power_action_name(static_cast<uint8_t>(move.b));
            if (move.a == 1) return std::string("unl:b:") + book_action_name(static_cast<uint8_t>(move.b));
            return std::string("unl:s:") + special_source_string(p, static_cast<uint8_t>(move.b));
        case MV_RIVER_CITY:
            return std::string("rcity:") + G_TOPO.river_eng_id[move.a];
        case MV_TERRAFORM_BUILD: {
            char buf[64];
            std::snprintf(
                buf, sizeof(buf), "tb:%s:%d:%d:%d:%d",
                G_TOPO.eng_id[move.a], static_cast<int>(move.aux),
                (move.flags & MVF_BUILD) ? 1 : 0,
                (move.flags & MVF_FLIGHT) ? 1 : 0,
                (move.flags & MVF_TUNNEL) ? 1 : 0
            );
            return buf;
        }
        case MV_UPGRADE:
            return std::string("upg:") + G_TOPO.eng_id[move.a] + ":" + struct_name(static_cast<uint8_t>(move.b));
        case MV_ADVANCE_TRACK:
            return std::string("trk:") + (move.a == 0 ? "sailing" : "terraforming");
        case MV_SEND_SCHOLAR:
            return std::string("sch:") + disc_name(static_cast<uint8_t>(move.a)) + ":" + (move.b == 4 ? "return" : std::to_string(move.b));
        case MV_POWER_ACTION:
            return std::string("pa:") + power_action_name(static_cast<uint8_t>(move.a)) + ":" + ((move.flags & MVF_OCCUPIED) ? "1" : "0");
        case MV_BOOK_ACTION: {
            const char* hx = (move.flags & MVF_HAS_HEX) ? G_TOPO.eng_id[move.b] : "-";
            return std::string("ba:") + book_action_name(static_cast<uint8_t>(move.a)) + ":" + fmt_books(move.books)
                + ":" + hx + ":" + ((move.flags & MVF_OCCUPIED) ? "1" : "0");
        }
        case MV_DEVELOP_INNOVATION:
            return std::string("inn:") + innovation_name(static_cast<uint8_t>(move.a)) + ":" + fmt_books(move.books);
        case MV_SPECIAL_ACTION: {
            const char* hx = (move.flags & MVF_HAS_HEX) ? G_TOPO.eng_id[move.b] : "-";
            return std::string("sp:") + special_source_string(p, static_cast<uint8_t>(move.a)) + ":" + hx;
        }
        case MV_TOOL_BRIDGE:
            return std::string("tbr:") + ord_pair(move.a, move.b);
        case MV_PLACE_ANNEX:
            return std::string("anx:") + G_TOPO.eng_id[move.a];
        case MV_PASS:
            return std::string("pass:") + (move.a == BON_NONE ? "null" : bonus_name(move.a));
        case MV_END_TURN:
            return "end";
        case MV_DECIDE: {
            const FastDecision& d = state.pending[move.pending_idx];
            const char* ptag = (d.pack_part == 1) ? "@spades" : (d.pack_part == 2 ? "@bridges" : (d.pack_part == 3 ? "@books" : ""));
            std::string idx_sfx = (move.pending_idx > 0) ? ("#" + std::to_string(move.pending_idx)) : "";
            auto with_idx = [&](std::string base) -> std::string { return base + idx_sfx; };
            switch (d.kind) {
                case DEC_PICK_SET:
                    return with_idx(std::string("d:set:") + std::to_string(move.aux));
                case DEC_DRAFT_PICK: {
                    if (move.b == DCAT_PLANNING) return with_idx(std::string("d:draft:planning:") + terrain_name(static_cast<uint8_t>(move.aux)));
                    if (move.b == DCAT_FACTION) return with_idx(std::string("d:draft:faction:") + faction_name(static_cast<uint8_t>(move.aux)));
                    if (move.b == DCAT_BONUS) return with_idx(std::string("d:draft:bonusTile:") + bonus_name(move.aux));
                    return with_idx(std::string("d:draft:palaceTile:") + std::to_string(move.aux));
                }
                case DEC_FUTURIST_SETUP:
                    return with_idx(std::string("d:fut:") + fut_inc_name(static_cast<int8_t>(move.books[0])) + ","
                        + fut_inc_name(static_cast<int8_t>(move.books[1])) + ","
                        + fut_inc_name(static_cast<int8_t>(move.books[2])) + ":"
                        + (move.a == FP30_COINS ? "coins" : "chrono") + ":"
                        + (move.b == FP40_TOOLS ? "tools" : "levels"));
                case DEC_INITIAL_WORKSHOP:
                    return with_idx(std::string("d:init:") + G_TOPO.eng_id[move.a] + ":" + (move.b == STRUCT_TOWER ? "tower" : "workshop"));
                case DEC_LEECH:
                    return with_idx(std::string("d:leech:") + ((move.flags & MVF_ACCEPT) ? "1" : "0"));
                case DEC_SPADES: {
                    if (move.flags & MVF_SKIP) return with_idx(std::string("d:spades") + ptag + ":skip");
                    std::string ustr = move.aux > 0 ? std::to_string(move.aux) : "all";
                    return with_idx(std::string("d:spades") + ptag + ":" + G_TOPO.eng_id[move.a] + ":"
                        + ((move.flags & MVF_BUILD) ? "1" : "0") + ":"
                        + ((move.flags & MVF_FLIGHT) ? "1" : "0") + ":"
                        + ((move.flags & MVF_TUNNEL) ? "1" : "0") + ":"
                        + ustr + ":" + ((move.flags & MVF_TO_HOME) ? "1" : "0"));
                }
                case DEC_BRIDGE:
                    if (move.flags & MVF_SKIP) return with_idx(std::string("d:br") + ptag + ":skip");
                    return with_idx(std::string("d:br") + ptag + ":" + ord_pair(move.a, move.b));
                case DEC_SCIENCE_LEVELS:
                    if (move.flags & MVF_SKIP) return with_idx(std::string("d:lvl:") + std::to_string(d.count) + ":skip");
                    return with_idx(std::string("d:lvl:") + std::to_string(d.count) + ":" + disc_name(static_cast<uint8_t>(move.a)));
                case DEC_SCIENCE_KEY:
                    return with_idx(std::string("d:key:") + disc_name(d.aux) + ":" + ((move.flags & MVF_ACCEPT) ? "1" : "0"));
                case DEC_BOOK_COLOR:
                    return with_idx(std::string("d:bcol") + ptag + ":" + fmt_books(move.books));
                case DEC_COMPETENCY:
                    return with_idx(std::string("d:comp:") + competency_name(static_cast<uint8_t>(move.aux)));
                case DEC_PALACE_TILE:
                    return with_idx(std::string("d:pal:") + std::to_string(move.aux));
                case DEC_CITY_TILE:
                    return with_idx(std::string("d:city:") + city_tile_name(static_cast<uint8_t>(move.aux)));
                case DEC_NEUTRAL_BUILDING:
                    if (move.flags & MVF_SKIP) return with_idx("d:neut:skip");
                    return with_idx(std::string("d:neut:") + G_TOPO.eng_id[move.a] + ":"
                        + ((move.flags & MVF_FLIGHT) ? "1" : "0") + ":"
                        + ((move.flags & MVF_TUNNEL) ? "1" : "0"));
                case DEC_PLACE_BUILDING:
                    if (move.flags & MVF_SKIP) return with_idx("d:place:skip");
                    return with_idx(std::string("d:place:") + G_TOPO.eng_id[move.a]);
                case DEC_CHRONO:
                    if (move.flags & MVF_SKIP) return with_idx("d:chr:skip");
                    return with_idx(std::string("d:chr:") + G_TOPO.eng_id[move.a]);
                case DEC_LIBELLAS_TILE:
                    return with_idx(std::string("d:lib:") + libellas_name(static_cast<uint8_t>(move.aux)));
                case DEC_UPGRADE_WORKSHOP:
                    if (move.flags & MVF_SKIP) return with_idx("d:upgw:skip");
                    return with_idx(std::string("d:upgw:") + G_TOPO.eng_id[move.a]);
                default:
                    return with_idx("d:other");
            }
        }
    }
    return "other";
}

} // namespace aoi
