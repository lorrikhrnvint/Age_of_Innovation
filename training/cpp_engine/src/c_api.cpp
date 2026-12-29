// C-ABI 导出接口（供 Python ctypes 零拷贝调用，包含差分校验、神经网络加载、跨轮次 Gumbel 搜索、评测台与多线程自对弈）
#include "../include/aoi_engine.hpp"
#include "../include/aoi_search.hpp"
#include "../include/aoi_hex_gnn.hpp"
#include <cstring>
#include <memory>
#include <string>
#include <vector>

extern "C" {

int aoi_state_size() {
    return static_cast<int>(sizeof(aoi::FastState));
}

int aoi_seat_record_size() {
    return static_cast<int>(sizeof(aoi::SeatRecord));
}

int aoi_selfplay_output_size() {
    return static_cast<int>(sizeof(aoi::SelfPlayOutput));
}

void aoi_init() {
    aoi::init_tables();
}

void aoi_create_game(
    aoi::FastState* out_state,
    int player_count,
    int setup_kind,
    int draft_all,
    int enhanced,
    int expansion,
    const char* seed_str
) {
    *out_state = aoi::create_game(
        static_cast<uint8_t>(player_count),
        static_cast<aoi::SetupKind>(setup_kind),
        draft_all != 0,
        enhanced != 0,
        expansion != 0,
        seed_str
    );
}

int aoi_acting_seat(const aoi::FastState* state) {
    return aoi::acting_seat(*state);
}

int aoi_phase(const aoi::FastState* state) {
    return static_cast<int>(state->phase);
}

int aoi_round(const aoi::FastState* state) {
    return static_cast<int>(state->round);
}

uint32_t aoi_state_checksum(const aoi::FastState* state) {
    return aoi::compute_state_checksum(*state);
}

int aoi_legal_count(const aoi::FastState* state, int seat) {
    aoi::FastMove moves[512];
    return aoi::get_legal_moves(*state, static_cast<uint8_t>(seat), moves, 512);
}

// 将当前合法动作的所有规范化签名以 '\n' 分隔写入 out_buf，返回合法动作数（若缓冲区不足返回 -1）
int aoi_get_legal_sigs(const aoi::FastState* state, int seat, char* out_buf, int buf_cap) {
    aoi::FastMove moves[512];
    int n = aoi::get_legal_moves(*state, static_cast<uint8_t>(seat), moves, 512);
    int pos = 0;
    for (int i = 0; i < n; ++i) {
        std::string sig = aoi::canonical_move_signature(*state, moves[i]);
        int len = static_cast<int>(sig.size());
        if (pos + len + 2 > buf_cap) return -1;
        if (i > 0) out_buf[pos++] = '\n';
        std::memcpy(out_buf + pos, sig.data(), len);
        pos += len;
    }
    if (buf_cap > 0) out_buf[pos] = '\0';
    return n;
}

// 按规范化签名匹配并执行合法动作；成功返回 0，未找到匹配签名返回 -1
int aoi_apply_move_by_sig(aoi::FastState* state, int seat, const char* target_sig) {
    aoi::FastMove moves[512];
    int n = aoi::get_legal_moves(*state, static_cast<uint8_t>(seat), moves, 512);
    for (int i = 0; i < n; ++i) {
        std::string sig = aoi::canonical_move_signature(*state, moves[i]);
        if (sig == target_sig) {
            aoi::apply_move_inplace(*state, static_cast<uint8_t>(seat), moves[i]);
            return 0;
        }
    }
    return -1;
}

// 提取终局五项分：写入 int16_t[4 * 6] = [total, game, area, science, resources, chrono] * 4
void aoi_get_final_scores(const aoi::FastState* state, int16_t* out_4x6) {
    aoi::FinalBreakdown sc[aoi::MAX_PLAYERS];
    if (state->phase == aoi::PHASE_ENDED) {
        for (int i = 0; i < aoi::MAX_PLAYERS; ++i) sc[i] = state->final_scores[i];
    } else {
        aoi::compute_final_scores(*state, sc);
    }
    for (int i = 0; i < aoi::MAX_PLAYERS; ++i) {
        out_4x6[i * 6 + 0] = sc[i].total;
        out_4x6[i * 6 + 1] = sc[i].game;
        out_4x6[i * 6 + 2] = sc[i].area;
        out_4x6[i * 6 + 3] = sc[i].science;
        out_4x6[i * 6 + 4] = sc[i].resources;
        out_4x6[i * 6 + 5] = sc[i].chrono;
    }
}

int aoi_encode_value_512(
    const aoi::FastState* state,
    int seat,
    float* out_512,
    int* out_round,
    float* out_vp
) {
    int r = 0;
    float vp = 0.0f;
    bool ok = aoi::encode_value_512(*state, static_cast<uint8_t>(seat), out_512, r, vp);
    if (out_round) *out_round = r;
    if (out_vp) *out_vp = vp;
    return ok ? 1 : 0;
}

int aoi_encode_draft_232_by_sig(
    const aoi::FastState* state,
    int seat,
    const char* target_sig,
    float* out_232
) {
    aoi::FastMove moves[512];
    int n = aoi::get_legal_moves(*state, static_cast<uint8_t>(seat), moves, 512);
    for (int i = 0; i < n; ++i) {
        if (aoi::canonical_move_signature(*state, moves[i]) == target_sig) {
            aoi::encode_draft_exp_232(*state, static_cast<uint8_t>(seat), moves[i], out_232);
            return 0;
        }
    }
    return -1;
}

int aoi_encode_place_80_by_sig(
    const aoi::FastState* state,
    int seat,
    const char* target_sig,
    float* out_80
) {
    aoi::FastMove moves[512];
    int n = aoi::get_legal_moves(*state, static_cast<uint8_t>(seat), moves, 512);
    for (int i = 0; i < n; ++i) {
        if (aoi::canonical_move_signature(*state, moves[i]) == target_sig) {
            aoi::encode_place_exp_80(*state, static_cast<uint8_t>(seat), moves[i], out_80);
            return 0;
        }
    }
    return -1;
}

// ---------------- 神经网络模型生命周期与单点前向推理 ----------------

aoi::NeuralModel* aoi_model_load(const char* path, char* err_buf, int err_cap) {
    aoi::init_tables();
    auto mdl = std::make_unique<aoi::NeuralModel>();
    std::string err;
    if (!mdl->load_from_file(path, &err)) {
        if (err_buf && err_cap > 0) {
            std::strncpy(err_buf, err.c_str(), static_cast<size_t>(err_cap - 1));
            err_buf[err_cap - 1] = '\0';
        }
        return nullptr;
    }
    return mdl.release();
}

void aoi_model_free(aoi::NeuralModel* m) {
    delete m;
}

float aoi_model_predict_value(
    const aoi::NeuralModel* m,
    const float* x512,
    int round,
    float vp,
    int is_exp,
    int force_base
) {
    return m->predict_seat_total_vp(x512, round, vp, is_exp != 0, force_base != 0);
}

float aoi_model_predict_prior(const aoi::NeuralModel* m, const float* x96) {
    return m->predict_action_prior_logit(x96);
}

float aoi_model_predict_draft(const aoi::NeuralModel* m, const float* x232) {
    return m->has_draft ? m->draft_net.forward_scalar(x232) : 0.0f;
}

float aoi_model_predict_place(const aoi::NeuralModel* m, const float* x80) {
    return m->has_place ? m->place_net.forward_scalar(x80) : 0.0f;
}

// ---------------- 搜索、多线程双盲评测台与多线程自对弈 ----------------

int aoi_pick_agent_move_sig(
    const aoi::FastState* st,
    int seat,
    const aoi::NeuralModel* m,
    int search_mode,
    int is_legacy_nn_base,
    float opp_weight,
    float gumbel_scale,
    uint32_t seed,
    char* out_sig,
    int sig_cap,
    int* out_round_span
) {
    aoi::AgentConfig cfg{};
    cfg.mode = static_cast<aoi::SearchMode>(search_mode);
    cfg.is_legacy_nn_base = (is_legacy_nn_base != 0);
    cfg.opp_weight = opp_weight;
    cfg.gumbel_scale = gumbel_scale;

    uint32_t rng = (seed == 0) ? 1u : seed;
    uint8_t span = 0;
    aoi::FastMove mv = aoi::pick_agent_move(*st, static_cast<uint8_t>(seat), *m, cfg, rng, &span);
    if (out_round_span) *out_round_span = static_cast<int>(span);

    std::string sig = aoi::canonical_move_signature(*st, mv);
    if (static_cast<int>(sig.size()) + 1 > sig_cap) return -1;
    std::memcpy(out_sig, sig.data(), sig.size());
    out_sig[sig.size()] = '\0';
    return 0;
}

int aoi_run_arena(
    const aoi::NeuralModel* cand_m,
    int cand_mode,
    int cand_legacy,
    float cand_opp_w,
    const aoi::NeuralModel* base_m,
    int base_mode,
    int base_legacy,
    float base_opp_w,
    int num_seeds,
    int seed_offset,
    int expansion,
    int num_threads,
    aoi::SeatRecord* out_records
) {
    aoi::AgentConfig c_cfg{};
    c_cfg.mode = static_cast<aoi::SearchMode>(cand_mode);
    c_cfg.is_legacy_nn_base = (cand_legacy != 0);
    c_cfg.opp_weight = cand_opp_w;
    c_cfg.gumbel_scale = 0.0f;

    aoi::AgentConfig b_cfg{};
    b_cfg.mode = static_cast<aoi::SearchMode>(base_mode);
    b_cfg.is_legacy_nn_base = (base_legacy != 0);
    b_cfg.opp_weight = base_opp_w;
    b_cfg.gumbel_scale = 0.0f;

    return aoi::run_arena_schedule(
        *cand_m,
        c_cfg,
        *base_m,
        b_cfg,
        num_seeds,
        seed_offset,
        expansion != 0,
        num_threads,
        out_records
    );
}

int aoi_run_selfplay(
    const aoi::NeuralModel* m,
    int search_mode,
    float opp_weight,
    float gumbel_scale,
    int num_games,
    int seed_offset,
    float expansion_ratio,
    int num_threads,
    aoi::SelfPlayOutput* out_buf,
    aoi::SeatRecord* opt_records
) {
    aoi::AgentConfig cfg{};
    cfg.mode = static_cast<aoi::SearchMode>(search_mode);
    cfg.is_legacy_nn_base = false;
    cfg.opp_weight = opp_weight;
    cfg.gumbel_scale = gumbel_scale;

    return aoi::run_selfplay_games(
        *m,
        cfg,
        num_games,
        seed_offset,
        expansion_ratio,
        num_threads,
        *out_buf,
        opt_records
    );
}

// ---------------- AOIW-v2 Hex-GNN C-ABI 导出接口 ----------------

int aoi_hex_dataset_output_size() {
    return static_cast<int>(sizeof(aoi::HexDatasetOutput));
}

int aoi_model_has_hex_gnn(const aoi::NeuralModel* m) {
    return (m && m->has_hex_gnn()) ? 1 : 0;
}

void aoi_get_static_hex_topo(uint64_t* out_land_81x2, uint64_t* out_bridge_pot_81x2) {
    aoi::init_tables();
    for (int h = 0; h < aoi::NUM_LAND; ++h) {
        out_land_81x2[h * 2 + 0] = aoi::G_TOPO.adj_land[h].lo;
        out_land_81x2[h * 2 + 1] = aoi::G_TOPO.adj_land[h].hi;
        out_bridge_pot_81x2[h * 2 + 0] = aoi::G_TOPO.bridge_river_adj[h].lo;
        out_bridge_pot_81x2[h * 2 + 1] = aoi::G_TOPO.bridge_river_adj[h].hi;
    }
}

int aoi_encode_hex_graph(
    const aoi::FastState* state,
    const aoi::NeuralModel* base_model,
    float* out_hex_81x40,
    uint64_t* out_dyn_2x81x2,
    float* out_player_4x144,
    float* out_global_128,
    float* out_td_v_4,
    float* out_td_h_4x224,
    int* out_round,
    int* out_is_exp
) {
    aoi::HexGraphEncoded enc{};
    if (!aoi::encode_hex_graph_state(*state, *base_model, enc)) return 0;
    std::memcpy(out_hex_81x40, enc.hex_feat, sizeof(enc.hex_feat));
    for (int ch = 0; ch < 2; ++ch) {
        for (int h = 0; h < aoi::NUM_LAND; ++h) {
            out_dyn_2x81x2[(ch * aoi::NUM_LAND + h) * 2 + 0] = enc.dyn_adj[ch][h].lo;
            out_dyn_2x81x2[(ch * aoi::NUM_LAND + h) * 2 + 1] = enc.dyn_adj[ch][h].hi;
        }
    }
    std::memcpy(out_player_4x144, enc.player_feat, sizeof(enc.player_feat));
    std::memcpy(out_global_128, enc.global_feat, sizeof(enc.global_feat));
    std::memcpy(out_td_v_4, enc.td_base_v, sizeof(enc.td_base_v));
    std::memcpy(out_td_h_4x224, enc.td_base_h, sizeof(enc.td_base_h));
    if (out_round) *out_round = enc.round;
    if (out_is_exp) *out_is_exp = enc.is_expansion ? 1 : 0;
    return 1;
}

int aoi_hex_gnn_eval_encoded(
    const aoi::NeuralModel* model,
    const float* hex_81x40,
    const uint64_t* dyn_2x81x2,
    const float* player_4x144,
    const float* global_128,
    const float* td_v_4,
    const float* td_h_4x224,
    int is_exp,
    float* out_scores_4,
    int prior_seat,
    const float* opt_feat96,
    int opt_target_hex,
    float* opt_out_prior_logit
) {
    if (!model || !model->has_hex_gnn()) return 0;
    aoi::HexGraphEncoded enc{};
    std::memcpy(enc.hex_feat, hex_81x40, sizeof(enc.hex_feat));
    for (int ch = 0; ch < 2; ++ch) {
        for (int h = 0; h < aoi::NUM_LAND; ++h) {
            enc.dyn_adj[ch][h].lo = dyn_2x81x2[(ch * aoi::NUM_LAND + h) * 2 + 0];
            enc.dyn_adj[ch][h].hi = dyn_2x81x2[(ch * aoi::NUM_LAND + h) * 2 + 1];
        }
    }
    std::memcpy(enc.player_feat, player_4x144, sizeof(enc.player_feat));
    std::memcpy(enc.global_feat, global_128, sizeof(enc.global_feat));
    std::memcpy(enc.td_base_v, td_v_4, sizeof(enc.td_base_v));
    std::memcpy(enc.td_base_h, td_h_4x224, sizeof(enc.td_base_h));
    enc.is_expansion = (is_exp != 0);
    enc.valid = true;

    aoi::HexBoardCache cache{};
    model->hex_gnn->forward_board(enc, out_scores_4, opt_feat96 ? &cache : nullptr);
    if (opt_feat96 && opt_out_prior_logit) {
        *opt_out_prior_logit = model->hex_gnn->predict_spatial_prior(
            cache, static_cast<uint8_t>(prior_seat), opt_feat96, opt_target_hex
        );
    }
    return 1;
}

int aoi_run_hex_dataset_games(
    const aoi::NeuralModel* teacher_m,
    const aoi::NeuralModel* base_m,
    int teacher_mode,
    int num_games,
    int seed_offset,
    float expansion_ratio,
    float mixed_table_ratio,
    int num_threads,
    aoi::HexDatasetOutput* out_buf
) {
    return aoi::run_hex_dataset_games(
        *teacher_m,
        *base_m,
        static_cast<aoi::SearchMode>(teacher_mode),
        num_games,
        seed_offset,
        expansion_ratio,
        mixed_table_ratio,
        num_threads,
        *out_buf
    );
}

} // extern "C"
