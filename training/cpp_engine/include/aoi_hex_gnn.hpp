#pragma once
// AOIW-v2：全图感受野 81 格多关系 Hex-GNN + 4 人 Cross-Attention + 一盘一算 4 座联出 + 父节点嵌入缓存
#include "aoi_engine.hpp"
#include "aoi_search.hpp"
#include <cstdint>
#include <string>
#include <vector>

namespace aoi {

// ---------------- AOIW-v2 固定架构维度常量（C++ 与 JAX 逐位对齐） ----------------
constexpr int HEX_NODE_DIM = 40;
constexpr int HEX_EDGE_CHANNELS = 4;      // 0=A_land(静), 1=A_bridge_pot(静), 2=A_built_bridge(动), 3=A_sail_tunnel_flight(动)
constexpr int HEX_PLAYER_DIM = 160;       // 含显式时间旅行消标记铲数/工具缺口/工坊死锁(10d) + 实时收入/排行/跨轮投射状态
constexpr int HEX_GLOBAL_DIM = 128;       // 含完整公共创新板(21) + 能力板(17) + 在场奖励板及金币(13) + 宫殿池/全局统计
constexpr int HEX_TD_HID_DIM = 224;       // h50(112) + h52(112)

constexpr int HEX_GNN_DIM = 80;
constexpr int HEX_GNN_LAYERS = 5;
constexpr int HEX_GNN_FFN_DIM = 160;      // 2 * HEX_GNN_DIM

constexpr int HEX_POOL_DIM = 240;         // own_mean(80) + reach_max(80) + global_mean(80)
constexpr int HEX_TOKEN_IN_DIM = HEX_POOL_DIM + HEX_PLAYER_DIM + HEX_GLOBAL_DIM + HEX_TD_HID_DIM; // 752
constexpr int HEX_ATTN_DIM = 192;
constexpr int HEX_ATTN_HEADS = 4;
constexpr int HEX_ATTN_LAYERS = 3;
constexpr int HEX_ATTN_FFN_DIM = 384;

constexpr int HEX_VAL_HEAD_HID = 64;
constexpr int HEX_PRIOR_PPROJ_DIM = 32;
constexpr int HEX_PRIOR_IN_DIM = 96 + HEX_GNN_DIM + HEX_PRIOR_PPROJ_DIM; // 208
constexpr int HEX_PRIOR_HID_DIM = 128;

// 一盘一算编码结果（POD 栈结构，单盘面只编码 1 次，同时覆盖全部 4 个座位！）
struct HexGraphEncoded {
    float hex_feat[NUM_LAND * HEX_NODE_DIM] = {};       // [81, 40]
    Bit81 dyn_adj[2][NUM_LAND] = {};                    // [0]=A_built_bridge, [1]=A_sail_tunnel_flight
    float player_feat[MAX_PLAYERS * HEX_PLAYER_DIM] = {}; // [4, 160]
    float global_feat[HEX_GLOBAL_DIM] = {};             // [128]
    float td_base_v[MAX_PLAYERS] = {};                  // 冻结 td50+td52 基准预测分 [4]
    float td_base_h[MAX_PLAYERS * HEX_TD_HID_DIM] = {}; // 冻结 [h50, h52] [4, 224]
    int round = 1;
    float cur_vp[MAX_PLAYERS] = {};
    bool is_expansion = false;
    bool valid = false;
};

// 父节点缓存：MCTS 展开或根节点筛选时缓存一次 GNN 节点嵌入与 4 人 token，供 30+ 候选动作 O(1) 空间先验复用！
struct HexBoardCache {
    bool valid = false;
    float hex_emb[NUM_LAND * HEX_GNN_DIM] = {};        // [81, 80]
    float player_tok[MAX_PLAYERS * HEX_ATTN_DIM] = {}; // [4, 192]
    float scores_4[MAX_PLAYERS] = {};                  // [4]
};

// ---------------- AOIW-v2 神经网络权重结构 ----------------

struct HexGnnBlockWeights {
    LinearWeights msg_fc;    // [80, 5*80=400]
    LayerNormWeights msg_ln; // [80]
    LinearWeights ffn_fc1;   // [160, 80]
    LinearWeights ffn_fc2;   // [80, 160]
    LayerNormWeights ffn_ln; // [80]
};

struct PlayerAttnBlockWeights {
    LayerNormWeights ln1;    // [192] (Pre-LN Transformer)
    LinearWeights qkv_fc;    // [576, 192]
    LinearWeights out_fc;    // [192, 192]
    LayerNormWeights ln2;    // [192]
    LinearWeights ffn_fc1;   // [384, 192]
    LinearWeights ffn_fc2;   // [192, 384]
};

struct HexGnnModel {
    bool loaded = false;
    float res_gate_base = 0.50f;
    float res_scale_exp = 1.00f;

    // 81 格节点 Stem + 5 层多关系残差 Hex-GNN
    LinearWeights hex_stem_fc;    // [80, 40]
    LayerNormWeights hex_stem_ln; // [80]
    HexGnnBlockWeights gnn_blocks[HEX_GNN_LAYERS];

    // 4 人 Token Stem + 3 层 Multi-Head Cross-Attention + 最终 LN
    LinearWeights tok_stem_fc;    // [192, 672]
    LayerNormWeights tok_stem_ln; // [192]
    PlayerAttnBlockWeights attn_blocks[HEX_ATTN_LAYERS];
    LayerNormWeights tok_final_ln; // [192]

    // 共享 4 座联合价值残差头: 192 -> 64 (LN+SiLU) -> 1
    LinearWeights val_fc0;        // [64, 192]
    LayerNormWeights val_ln0;     // [64]
    LinearWeights val_head;       // [1, 64]

    // 空间先验头 (复用父节点 HexBoardCache): p_proj(192->32) + [feat96, H[hex], p_proj] (208->128->1)
    bool has_spatial_prior = false;
    LinearWeights sp_pproj_fc;    // [32, 192]
    LinearWeights sp_fc0;         // [128, 208]
    LayerNormWeights sp_ln0;      // [128]
    LinearWeights sp_head;        // [1, 128]

    // 一盘一算 4 座联出：同时输出 4 人总分预测，并可选填满 HexBoardCache 供后续 ActionPrior O(1) 查表！
    void forward_board(
        const HexGraphEncoded& enc,
        float out_scores_4[MAX_PLAYERS],
        HexBoardCache* out_cache = nullptr
    ) const noexcept;

    // 空间动作先验 O(1) 查表打分（target_hex 为 0..80，非棋盘动作传 -1）
    float predict_spatial_prior(
        const HexBoardCache& cache,
        uint8_t seat,
        const float* feat96,
        int target_hex
    ) const noexcept;
};

// ---------------- 离线数据集导出缓冲（POD 指针，零拷贝回传 Python） ----------------

struct HexDatasetOutput {
    int max_boards = 0;
    int num_boards = 0;
    float* hex_feat = nullptr;      // [max_boards, 81, 40]
    uint64_t* dyn_bits = nullptr;   // [max_boards, 2, 81, 2] (lo, hi)
    float* player_feat = nullptr;   // [max_boards, 4, 160]
    float* global_feat = nullptr;   // [max_boards, 128]
    float* td_base_v = nullptr;     // [max_boards, 4]
    float* td_base_h = nullptr;     // [max_boards, 4, 224]
    float* seat_meta = nullptr;     // [max_boards, 4, 6]: round, cur_vp, is_exp, weight, val_target, final_tot
    float* seat_bd = nullptr;       // [max_boards, 4, 5]
    float* seat_ms = nullptr;       // [max_boards, 4, 10]

    int max_pri = 0;
    int num_pri = 0;
    int32_t* pri_board_idx = nullptr; // [max_pri] -> 指向对应父盘面下标 0..num_boards-1
    uint8_t* pri_seat = nullptr;      // [max_pri]
    float* pri_feat96 = nullptr;      // [max_pri, 8, 96]
    int8_t* pri_target_hex = nullptr; // [max_pri, 8] (-1 或 0..80)
    float* pri_probs = nullptr;       // [max_pri, 8]
    int32_t* pri_valid = nullptr;     // [max_pri]
};

// ---------------- 函数声明 ----------------

// 编码完整 81 格动态图 + 4 人状态 + 冻结 td50/td52 基线（单盘面只编码一次！）
bool encode_hex_graph_state(
    const FastState& raw_state,
    const NeuralModel& base_model,
    HexGraphEncoded& out_enc
);

// 从主行动提取目标棋盘格（0..80），非棋盘行动（如 Pass/升轨/派学者）返回 -1
int extract_move_target_hex(const FastMove& mv) noexcept;

// 多线程生成多样化 Step 2A 离线数据集（支持强强自对弈 + 混桌非对称探索局）
int run_hex_dataset_games(
    const NeuralModel& teacher_model,
    const NeuralModel& base_model,
    SearchMode teacher_mode,
    int num_games,
    int seed_offset,
    float expansion_ratio,
    float mixed_table_ratio,
    int num_threads,
    HexDatasetOutput& out_buf
);

} // namespace aoi
