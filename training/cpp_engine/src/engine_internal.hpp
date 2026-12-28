#pragma once
// C++20 规则引擎内部共享常量与辅助函数声明
#include "../include/aoi_engine.hpp"

namespace aoi::detail {

struct ResourceBundle {
    int16_t coins = 0;
    int16_t tools = 0;
    int16_t scholars = 0;
    int16_t vp = 0;
    int16_t power = 0;
    int8_t books[4] = {0, 0, 0, 0};
    int8_t gray_books = 0;
    int8_t spades = 0;
    int8_t unlocks = 0;
};

// PRNG（严格对齐 rng.ts FNV-1a + mulberry32）
uint32_t seed_from_string(const char* str);
double next_random(uint32_t& rng);
int random_int(uint32_t& rng, int n);

template <typename T>
void fisher_yates_shuffle(T* arr, int n, uint32_t& rng) {
    for (int i = n - 1; i > 0; --i) {
        int j = random_int(rng, i + 1);
        T tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
    }
}

// 能量碗与资源收支
inline int power_capacity(const uint8_t bowls[3]) {
    return static_cast<int>(bowls[0]) * 2 + static_cast<int>(bowls[1]);
}
void gain_power(uint8_t bowls[3], int n);
bool spend_power(uint8_t bowls[3], int n);
bool sacrifice_power(uint8_t bowls[3], int times);
bool compute_leech_offer(int offered, const uint8_t bowls[3], int vp, int& out_power, int& out_vp_cost);

// 返回产生的任选颜色书本数 (gray_books)
int gain_resources(FastPlayer& p, const ResourceBundle& b);
bool can_pay_resources(const FastPlayer& p, const ResourceBundle& b);
bool pay_resources(FastPlayer& p, const ResourceBundle& b);

// 地形距离与改造步进
inline int terrain_distance(uint8_t a, uint8_t b) {
    int d = (a >= b) ? (a - b) : (b - a);
    return d <= 3 ? d : (7 - d);
}
inline uint8_t terraform_toward(uint8_t from, uint8_t home, int steps) {
    if (steps <= 0 || from == home) return from;
    int dist = terrain_distance(from, home);
    if (steps >= dist) return home;
    int cw = (home + 7 - from) % 7;
    if (cw <= 3) return static_cast<uint8_t>((from + steps) % 7);
    return static_cast<uint8_t>((from + 7 - steps) % 7);
}
inline int tools_per_spade(const FastPlayer& p) {
    static constexpr int RATES[3] = {3, 2, 1};
    int lv = p.terraforming < 2 ? p.terraforming : 2;
    return RATES[lv];
}

// 建筑属性
inline int structure_base_power(uint8_t stype) {
    static constexpr int PWR[8] = {0, 1, 2, 2, 3, 3, 2, 4}; // None, W, G, S, P, U, T, M
    return stype < 8 ? PWR[stype] : 0;
}
inline int hex_structure_power(const FastState& s, int hex) {
    uint8_t st = s.struct_type[hex];
    if (st == STRUCT_NONE) return 0;
    return structure_base_power(st) + ((s.struct_flags[hex] & STRUCT_FLAG_ANNEX) ? 1 : 0);
}
inline int active_palace(const FastPlayer& p) {
    return (p.palace_tile != 0 && p.buildings_left[STRUCT_PALACE] == 0) ? p.palace_tile : 0;
}
inline bool player_has_comp(const FastPlayer& p, uint8_t cid) {
    for (int i = 0; i < p.num_competencies; ++i) if (p.competencies[i] == cid) return true;
    return false;
}
inline bool player_has_innov(const FastPlayer& p, uint8_t iid) {
    for (int i = 0; i < p.num_innovations; ++i) if (p.innovations[i] == iid) return true;
    return false;
}
inline int sailing_value(const FastPlayer& p) {
    return p.sailing + (player_has_comp(p, COMP_SAILING_TOOL) ? 1 : 0);
}
inline int reach_range(const FastPlayer& p) {
    return sailing_value(p) + ((p.bonus_tile == BON_RIVER_WORKSHOP && !p.passed) ? 1 : 0);
}

// 位棋盘可达性与邻接查询
inline int count_own_bridges(const FastState& s, uint8_t seat) {
    int c = 0;
    for (int i = 0; i < s.num_bridges; ++i) if (s.bridges[i].owner == seat) c++;
    return c;
}
Bit81 seat_bridge_neighbors(const FastState& s, uint8_t seat, int hex, int max_bridges = -1);
Bit81 all_bridge_neighbors(const FastState& s, int hex, int max_bridges = -1);
bool hexes_adjacent_with_bridges(const FastState& s, int a, int b, int max_bridges = -1);
bool seat_hexes_adjacent(const FastState& s, uint8_t seat, int a, int b);
Bit81 compute_reach_mask(const FastState& s, uint8_t seat, int extra_range = 0);
bool is_in_reach(const FastState& s, uint8_t seat, int hex, int extra_range = 0);

// 队列操作
void push_pending_front(FastState& s, const FastDecision& d);
void push_pending_back(FastState& s, const FastDecision& d);
void pop_pending_front(FastState& s);
void insert_pending_at(FastState& s, int idx, const FastDecision& d);

// 收入、学科与自动推进（跨文件共用）
ResourceBundle compute_player_income(const FastState& s, uint8_t seat);
ResourceBundle compute_round_science_bonus(const FastState& s, uint8_t seat, int round, int& out_spades);
void auto_advance(FastState& s);

} // namespace aoi::detail
