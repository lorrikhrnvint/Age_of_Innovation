#pragma once
#include "aoi_types.hpp"
#include <string>
#include <vector>

namespace aoi {

// 初始化静态地图拓扑与编码查找表（幂等，线程安全）
void init_tables();

// 名称 <-> 编号双向映射辅助（供差分测试与评测报表生成使用）
int hex_from_eng_id(const char* id);
int river_from_eng_id(const char* id);
const char* faction_name(uint8_t id);
int faction_from_name(const char* name);
const char* terrain_name(uint8_t id);
int terrain_from_name(const char* name);
const char* bonus_name(int8_t id);
const char* competency_name(uint8_t id);
const char* innovation_name(uint8_t id);
const char* book_action_name(uint8_t id);
const char* power_action_name(uint8_t id);
const char* city_tile_name(uint8_t id);

// 开局与核心状态转移
FastState create_game(
    uint8_t player_count,
    SetupKind setup_kind,
    bool draft_all,
    bool enhanced,
    bool expansion,
    const char* seed_str
);

// 获取当前必须操作的座位（无操作/已结束返回 -1）
int acting_seat(const FastState& state);

// 直接将 seat 当前所有合法动作写入定长缓冲区（返回合法动作条数，上限 512）
int get_legal_moves(const FastState& state, uint8_t seat, FastMove* out_moves, int max_moves = 512);

// 执行合法动作（原地修改或返回新副本）
void apply_move_inplace(FastState& state, uint8_t seat, const FastMove& move);
inline FastState apply_move(const FastState& state, uint8_t seat, const FastMove& move) {
    FastState next = state;
    apply_move_inplace(next, seat, move);
    return next;
}

// 计分与地图连通度辅助
int largest_area(const FastState& state, uint8_t seat);
void compute_final_scores(const FastState& state, FinalBreakdown out_scores[MAX_PLAYERS]);
int16_t resource_coin_value(const FastPlayer& p);

// 差分测试校验：与 TS exportParityFixtures.ts 100% 对齐的状态哈希与规范化动作签名
uint32_t compute_state_checksum(const FastState& state);
std::string canonical_move_signature(const FastState& state, const FastMove& move);

// 特征编码（与 TS schema.ts 逐位对齐，误差 < 1e-5）
FastState fast_forward_to_actions(const FastState& state);
FastState project_passed_to_next_round(const FastState& state);
FastState settle_pending_opponent_leeches(const FastState& state, uint8_t exclude_seat);

// 返回 {round, vp}，并将 512 维特征写入 out_512
bool encode_value_512(const FastState& raw_state, uint8_t seat, float* out_512, int& out_round, float& out_vp);
void encode_action_prior_96(
    const FastState& before,
    uint8_t seat,
    const FastMove& action,
    const FastState& after,
    bool used_unlock,
    bool used_convert,
    float* out_96
);
void encode_draft_exp_232(const FastState& state, uint8_t seat, const FastMove& move, float* out_232);
void encode_place_exp_80(const FastState& state, uint8_t seat, const FastMove& move, float* out_80);

} // namespace aoi
