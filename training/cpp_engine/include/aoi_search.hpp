#pragma once
// C++20 L2 缓存内 SIMD 神经网络推理、宏回合生成（含 unlockPlans + convertPlans）与跨轮次 4 人 Max^n Gumbel MCTS
#include "aoi_engine.hpp"
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace aoi {

// ---------------- L2 缓存常驻轻量神经网络权重包 (AOIW v1) ----------------

struct LinearWeights {
    int out_dim = 0;
    int in_dim = 0;
    std::vector<float> weight; // [out_dim, in_dim] row-major
    std::vector<float> bias;   // [out_dim]
};

struct LayerNormWeights {
    int dim = 0;
    float eps = 1e-5f;
    std::vector<float> weight;
    std::vector<float> bias;
};

struct MlpBlockWeights {
    LinearWeights fc;
    bool has_ln = false;
    LayerNormWeights ln;
};

struct StandardizedMlp {
    int in_dim = 0;
    std::vector<float> mean;
    std::vector<float> inv_std;
    std::vector<MlpBlockWeights> blocks;
    LinearWeights head;

    float forward_scalar(const float* x) const noexcept;
};

struct TdSubNet {
    float offset[6] = {};
    LinearWeights fc0; // 392 -> 192 (td50) or 256 (td52)
    LinearWeights fc1; // -> 112
    LinearWeights fc2; // 112 -> 1

    // 返回输出标量，并将倒数第二层 112d ReLU 隐层激活写入 out_h112（供 ResTower 复用）
    float forward(const float* x392, float* out_h112) const noexcept;
};

struct HexGnnModel;

struct NeuralModel {
    int generation = 0;
    float res_gate_base = 0.0f;
    float res_scale_exp = 1.0f;
    float v1_res_gate_base = 0.05f;
    float v1_res_scale_exp = 0.35f;

    TdSubNet td50;
    TdSubNet td52;

    // ResTower: 736 (= 512 + 112 + 112) -> 256 (LN+SiLU) -> 128 (LN+SiLU) -> 1
    bool has_res = false;
    LinearWeights res_fc0;
    LayerNormWeights res_ln0;
    LinearWeights res_fc1;
    LayerNormWeights res_ln1;
    LinearWeights res_head;

    // ActionPriorMLP: 96 -> 64 (LN+SiLU) -> 1
    bool has_prior = false;
    LinearWeights prior_fc0;
    LayerNormWeights prior_ln0;
    LinearWeights prior_head;

    // DraftNetExp (232d) & PlacementNetExp (80d)
    bool has_draft = false;
    StandardizedMlp draft_net;
    bool has_place = false;
    StandardizedMlp place_net;

    // AOIW-v2: 81 格全图感受野多关系 Hex-GNN + 4 人 Cross-Attention（向后兼容 AOIW-v1）
    std::shared_ptr<HexGnnModel> hex_gnn;
    bool has_hex_gnn() const noexcept;

    bool load_from_file(const char* path, std::string* out_err = nullptr);

    // 预测单座位终局总分：V_base(392d) + gate * 20 * ResTower([x512, h50, h52])
    float predict_seat_total_vp(
        const float* x512,
        int round,
        float current_vp,
        bool is_expansion,
        bool force_base_only = false,
        bool use_v1_gates = false
    ) const noexcept;
    float predict_action_prior_logit(const float* x96) const noexcept;
};

// ---------------- 搜索配置与评测遥测记录 ----------------

enum SearchMode : uint8_t {
    SEARCH_ONE_TURN = 0,
    SEARCH_GUMBEL_64 = 1,
    SEARCH_GUMBEL_128 = 2,
    SEARCH_GUMBEL_256 = 3,
    SEARCH_GUMBEL_16 = 4,
    SEARCH_GUMBEL_32 = 5,
};

struct AgentConfig {
    SearchMode mode = SEARCH_ONE_TURN;
    bool is_legacy_nn_base = false; // true = 严格复刻冻结 NN-Base (opp_weight=0, 不花 unlock, 原始 392d)
    bool fast_512_only = false;     // true = AOIW-v2 回合内子决策收尾与根粗筛复用 0.018ms 512d V1 ResTower
    float opp_weight = 0.28f;
    float gumbel_scale = 0.0f;      // 自对弈设为 1.0，评测台设为 0.0
    float prior_scale = 1.0f;
    float c_visit = 50.0f;
    float c_scale = 1.0f;
};

// 单局单座位全维度评测结果（POD 定长结构，供 C++ -> Python 零拷贝回传）
struct SeatRecord {
    int32_t seed_idx = 0;
    int32_t game_idx = 0;
    uint8_t seat = 0;
    uint8_t is_candidate = 0; // 1 = Candidate A, 0 = Baseline B
    uint8_t table_type = 0;   // 1 = 1A+3B, 3 = 3A+1B, 2 = 2A+2B
    uint8_t is_expansion = 0;

    uint8_t faction = 0;
    uint8_t home_terrain = 0;
    uint8_t palace_tile = 0;       // 1..20 (0=none)
    uint8_t palace_built = 0;      // 0 or 1
    uint8_t palace_build_round = 0;// 0=未建, 1..6=建成轮次
    uint8_t start_order = 0;       // 第 1 轮顺位 1..4
    uint8_t draft_pick_fac = 0;    // 轮抽第几手拿派系 1..16
    uint8_t draft_pick_pal = 0;    // 轮抽第几手拿宫殿 1..16

    int16_t total_vp = 0;
    int16_t game_vp = 0;
    int16_t area_vp = 0;
    int16_t science_vp = 0;
    int16_t resource_vp = 0;
    int16_t chrono_vp = 0;

    uint8_t largest_area_size = 0;
    uint8_t science_sum = 0;
    uint8_t num_cities = 0;
    uint8_t num_innovations = 0;
    uint8_t num_competencies = 0;
    uint8_t num_bridges = 0;

    uint8_t rank_share_x12 = 0;    // 独赢第1=12, 2人并列=6, 3人并列=4, 4人并列=3
    uint8_t unlocks_gained = 0;
    uint8_t unlocks_used = 0;
    uint8_t chronos_placed = 0;
    uint8_t chronos_unresolved = 0;
    uint8_t first_pass_rounds = 0; // R1..R5 抢到下轮一顺位次数 (0..5)
    uint8_t max_search_round_span = 0; // MCTS 跨出当前轮次的最大轮次跨度
    uint8_t pad_ = 0;
};

// 自对弈批量采样输出缓冲（预分配指针，多线程各自写独立分片后汇总）
struct SelfPlayOutput {
    int max_val = 0;
    int num_val = 0;
    float* val_feat = nullptr;      // [max_val, 512]
    float* val_meta = nullptr;      // [max_val, 6]: round, cur_vp, is_exp, weight, td_target, final_total
    float* val_bd = nullptr;        // [max_val, 5]: (game-vp)/20, area/18, sci/24, res/10, chrono/15
    float* val_ms = nullptr;        // [max_val, 10]: R+1 (5d), R+2 (5d) [inc/25, pal, cities/4, innovs/3, chr_resolved]

    int max_pri = 0;
    int num_pri = 0;
    float* pri_feat = nullptr;      // [max_pri, 8, 96]
    float* pri_probs = nullptr;     // [max_pri, 8]
    int32_t* pri_valid = nullptr;   // [max_pri]

    int max_draft = 0;
    int num_draft = 0;
    float* draft_feat = nullptr;    // [max_draft, 232]
    float* draft_target = nullptr;  // [max_draft]

    int max_place = 0;
    int num_place = 0;
    float* place_feat = nullptr;    // [max_place, 80]
    float* place_target = nullptr;  // [max_place]
};

struct RankedMove {
    FastMove move{};
    float q = 0.0f;
};

// 顶层决策与批量并行对局 API
FastMove pick_agent_move(
    const FastState& state,
    uint8_t seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    uint32_t& rng,
    uint8_t* out_round_span = nullptr
);

// 返回按质量从高到低排序的 Top-K 合法候选动作及其相对估值（供近似 G64 过滤与 DIY 专属动作 PK）
int pick_agent_moves_ranked(
    const FastState& state,
    uint8_t seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    uint32_t& rng,
    RankedMove* out_ranked,
    int max_k,
    uint8_t* out_round_span = nullptr
);

// 直接用当前权重（HexGNN-V2 / ResTower）评估给定局面对 perspective_seat 的 4 席预测分与相对价值
bool evaluate_state_vector(
    const FastState& state,
    uint8_t perspective_seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    float out_scores[MAX_PLAYERS],
    float* out_relative_q = nullptr
);

// 运行 Arena 双盲换座评测（每个 seed 跑 8 局：4 局 1A+3B + 4 局 3A+1B），多线程无锁并行
int run_arena_schedule(
    const NeuralModel& candidate_model,
    const AgentConfig& candidate_cfg,
    const NeuralModel& baseline_model,
    const AgentConfig& baseline_cfg,
    int num_seeds,
    int seed_offset,
    bool expansion,
    int num_threads,
    SeatRecord* out_records // 容量至少 num_seeds * 8 * 4
);

// 多线程自对弈数据生成（支持混合 expansion_ratio 比例的扩展局与基础防遗忘局）
int run_selfplay_games(
    const NeuralModel& model,
    const AgentConfig& cfg,
    int num_games,
    int seed_offset,
    float expansion_ratio,
    int num_threads,
    SelfPlayOutput& out_buf,
    SeatRecord* optional_records = nullptr // 若非空，容量至少 num_games * 4
);

} // namespace aoi
