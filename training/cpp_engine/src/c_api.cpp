// C-ABI 导出接口（供 Python ctypes 零拷贝调用，包含差分校验、神经网络加载、跨轮次 Gumbel 搜索、评测台与多线程自对弈）
#include "../include/aoi_engine.hpp"
#include "../include/aoi_search.hpp"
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

} // extern "C"
