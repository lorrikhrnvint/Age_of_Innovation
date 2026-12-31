// C++20 宏回合生成器（含 convertPlans + power5ToBook + unlockPlans）、跨轮次 4 人 Max^n Gumbel MCTS、多线程无锁自对弈与双盲评测调度器
#include "../include/aoi_search.hpp"
#include "../include/aoi_hex_gnn.hpp"
#include "engine_internal.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstring>
#include <mutex>
#include <numeric>
#include <string>
#include <thread>
#include <vector>

namespace aoi {

namespace {

using namespace detail;

constexpr int MAX_TURN_STEPS = 12;

inline bool is_free_move(MoveKind k) {
    return k == MV_CONVERT || k == MV_SACRIFICE_POWER || k == MV_UNLOCK;
}

inline bool my_turn_continues(const FastState& s, uint8_t seat, MoveKind last_kind) {
    if (last_kind == MV_END_TURN || s.phase != PHASE_ACTIONS) return false;
    if (s.num_pending > 0) return s.pending[0].seat == seat;
    return s.turn.active && s.turn.seat == seat;
}

inline bool moves_equal(const FastMove& a, const FastMove& b) {
    return a.kind == b.kind && a.dec_kind == b.dec_kind && a.flags == b.flags
        && a.a == b.a && a.b == b.b && a.aux == b.aux
        && std::memcmp(a.books, b.books, 4) == 0;
}

// 地图无关落位几何兜底（严格对齐 neuralSetup.ts heuristicPlacementScore）
float heuristic_placement_score(const float* f80) {
    return f80[10] * 1.4f
        + f80[48] * 2.5f
        + f80[15] * 2.0f
        + f80[19] * 1.8f
        + (f80[28] * 1.2f + f80[29] * 0.8f) * 1.5f
        - f80[32] * 1.6f
        + f80[38] * 2.6f
        + f80[41] * 2.2f
        + f80[40] * 0.6f
        - f80[47] * 2.0f;
}

double compute_income_scalar(const FastState& s, uint8_t seat) {
    ResourceBundle inc = compute_player_income(s, seat);
    int books = inc.gray_books + inc.books[0] + inc.books[1] + inc.books[2] + inc.books[3];
    return inc.coins + inc.tools * 2.0 + inc.power * 0.5 + inc.scholars * 3.5 + books * 2.5 + inc.vp * 1.2;
}

// ---------------- 4 座位终局分向量估值（严格对齐 hybrid.ts evaluateAoiValueRelative + ResTower） ----------------

bool evaluate_state_all_4(
    const FastState& raw_state,
    uint8_t perspective_seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    float out_scores[MAX_PLAYERS],
    HexBoardCache* out_cache = nullptr
) {
    if (out_cache) out_cache->valid = false;
    int n = raw_state.player_count;
    if (raw_state.phase == PHASE_ENDED) {
        for (int i = 0; i < n; ++i) out_scores[i] = static_cast<float>(raw_state.final_scores[i].total);
        return true;
    }
    FastState cur = (raw_state.phase == PHASE_SCIENCE_BONUS || raw_state.phase == PHASE_INCOME)
        ? fast_forward_to_actions(raw_state)
        : raw_state;
    if (cur.phase == PHASE_ENDED) {
        for (int i = 0; i < n; ++i) out_scores[i] = static_cast<float>(cur.final_scores[i].total);
        return true;
    }
    if (cur.phase != PHASE_ACTIONS) {
        FinalBreakdown fb[MAX_PLAYERS];
        compute_final_scores(cur, fb);
        for (int i = 0; i < n; ++i) out_scores[i] = static_cast<float>(fb[i].total);
        return true;
    }

    if (cfg.opp_weight > 0.0f && cur.num_pending > 0 && cur.pending[0].kind == DEC_LEECH && cur.pending[0].seat != perspective_seat) {
        cur = settle_pending_opponent_leeches(cur, perspective_seat);
    }

    bool is_exp = (cur.flags & FLAG_EXPANSION) != 0;
    bool force_base = cfg.is_legacy_nn_base;

    // AOIW-v2：一盘一算、4 座联出，同时可选填充父节点 HexBoardCache 供空间先验 O(1) 复用！
    if (!force_base && !cfg.fast_512_only && model.has_hex_gnn()) {
        HexGraphEncoded enc{};
        if (encode_hex_graph_state(cur, model, enc)) {
            model.hex_gnn->forward_board(enc, out_scores, out_cache);
            return true;
        }
    }

    const bool use_v1_gates = cfg.fast_512_only && model.has_hex_gnn();
    auto predict_on = [&](const FastState& st, uint8_t s_idx) -> float {
        alignas(32) float feat512[512];
        int r = 1;
        float vp = 0.0f;
        if (force_base && is_exp) {
            FastState unpatched = st;
            unpatched.flags &= static_cast<uint8_t>(~FLAG_EXPANSION);
            if (!encode_value_512(unpatched, s_idx, feat512, r, vp)) return static_cast<float>(st.players[s_idx].vp);
            return model.predict_seat_total_vp(feat512, r, vp, false, true, false);
        }
        if (!encode_value_512(st, s_idx, feat512, r, vp)) return static_cast<float>(st.players[s_idx].vp);
        return model.predict_seat_total_vp(feat512, r, vp, is_exp, force_base, use_v1_gates);
    };

    // opp_weight == 0 (纯 NN-Base) 时只需算 perspective_seat 单人，节省 75% 算力
    if (cfg.opp_weight == 0.0f && cfg.mode == SEARCH_ONE_TURN) {
        for (int i = 0; i < n; ++i) out_scores[i] = 0.0f;
        if (!cur.players[perspective_seat].passed) {
            out_scores[perspective_seat] = predict_on(cur, perspective_seat);
        } else if (cur.round >= LAST_ROUND) {
            FinalBreakdown fb[MAX_PLAYERS];
            compute_final_scores(cur, fb);
            out_scores[perspective_seat] = static_cast<float>(fb[perspective_seat].total);
        } else {
            FastState proj = project_passed_to_next_round(cur);
            if (proj.phase == PHASE_ENDED) out_scores[perspective_seat] = static_cast<float>(proj.final_scores[perspective_seat].total);
            else out_scores[perspective_seat] = predict_on(proj, perspective_seat);
        }
        return true;
    }

    bool any_passed = false;
    for (int i = 0; i < n; ++i) if (cur.players[i].passed) any_passed = true;

    FastState proj{};
    bool has_proj = false;
    FinalBreakdown r6_fb[MAX_PLAYERS]{};
    if (any_passed) {
        if (cur.round < LAST_ROUND) {
            proj = project_passed_to_next_round(cur);
            has_proj = true;
        } else {
            compute_final_scores(cur, r6_fb);
        }
    }

    for (int i = 0; i < n; ++i) {
        uint8_t si = static_cast<uint8_t>(i);
        if (!cur.players[i].passed) {
            out_scores[i] = predict_on(cur, si);
        } else if (cur.round >= LAST_ROUND) {
            out_scores[i] = static_cast<float>(r6_fb[i].total);
        } else if (has_proj && proj.phase == PHASE_ENDED) {
            out_scores[i] = static_cast<float>(proj.final_scores[i].total);
        } else {
            out_scores[i] = predict_on(proj, si);
        }
    }
    return true;
}

inline float relative_q_from_scores(const float scores[MAX_PLAYERS], uint8_t seat, float opp_weight, int n_players = 4) {
    float my = scores[seat];
    if (opp_weight == 0.0f || n_players <= 1) return my;
    float opp_sum = 0.0f;
    for (int i = 0; i < n_players; ++i) if (i != seat) opp_sum += scores[i];
    return my - opp_weight * (opp_sum / static_cast<float>(n_players - 1));
}

float evaluate_state_relative(const FastState& state, uint8_t seat, const NeuralModel& model, const AgentConfig& cfg) {
    float sc[MAX_PLAYERS];
    evaluate_state_all_4(state, seat, model, cfg, sc);
    return relative_q_from_scores(sc, seat, cfg.opp_weight, state.player_count);
}

// ---------------- 开局与落位神经网络选择器 (neuralSetup.ts + 扩展 futuristSetup) ----------------

bool try_pick_setup_move(
    const FastState& s,
    uint8_t seat,
    const FastMove* moves,
    int n_moves,
    const NeuralModel& model,
    const AgentConfig& cfg,
    uint32_t& rng,
    FastMove& out_picked
) {
    if (n_moves <= 0 || s.num_pending == 0) return false;
    DecisionKind dk = s.pending[0].kind;
    bool is_exp = (s.flags & FLAG_EXPANSION) != 0;
    float alpha = (!is_exp && s.player_count == 4) ? 1.0f : 0.65f;

    auto pick_best_scored = [&](const std::vector<int>& idxs, auto&& score_fn) -> FastMove {
        float best_val = -1e30f;
        std::vector<float> vals(idxs.size());
        for (size_t i = 0; i < idxs.size(); ++i) {
            float v = score_fn(moves[idxs[i]]);
            if (!std::isfinite(v)) v = -1e9f;
            vals[i] = v;
            if (v > best_val) best_val = v;
        }
        std::vector<int> tied;
        for (size_t i = 0; i < idxs.size(); ++i) {
            if (vals[i] >= best_val - 1e-6f) tied.push_back(idxs[i]);
        }
        int pick_i = (tied.size() == 1) ? tied[0] : tied[random_int(rng, static_cast<int>(tied.size()))];
        return moves[pick_i];
    };

    // 1. 建筑落位：initialWorkshop / placeBuilding
    if (dk == DEC_INITIAL_WORKSHOP || dk == DEC_PLACE_BUILDING) {
        if (s.phase != PHASE_SETUP) {
            if (!model.has_place) return false;
            if (cfg.is_legacy_nn_base && alpha < 0.99f) return false;
            // 非 legacy 局中 placeBuilding 交给回合搜索直接用 512d 价值网络精确评估组城/计分收益！
            if (!cfg.is_legacy_nn_base) return false;
        }
        std::vector<int> pidxs;
        for (int i = 0; i < n_moves; ++i) {
            if (moves[i].kind == MV_DECIDE && !(moves[i].flags & MVF_SKIP)) pidxs.push_back(i);
        }
        if (pidxs.empty()) return false;
        if (pidxs.size() == 1) { out_picked = moves[pidxs[0]]; return true; }

        out_picked = pick_best_scored(pidxs, [&](const FastMove& mv) -> float {
            alignas(32) float f80[80];
            encode_place_exp_80(s, seat, mv, f80);
            if (!model.has_place) return heuristic_placement_score(f80);
            float nn = model.place_net.forward_scalar(f80);
            if (cfg.is_legacy_nn_base && alpha < 0.99f) {
                return alpha * nn + (1.0f - alpha) * heuristic_placement_score(f80);
            }
            return nn;
        });
        return true;
    }

    // 2. 轮抽 / 选组 / 选宫殿 / 未来人 24 种开局设置
    if (dk == DEC_DRAFT_PICK || dk == DEC_PICK_SET || dk == DEC_PALACE_TILE || dk == DEC_FUTURIST_SETUP) {
        if (dk == DEC_FUTURIST_SETUP && cfg.is_legacy_nn_base) {
            out_picked = moves[random_int(rng, n_moves)];
            return true;
        }
        if (s.phase != PHASE_SETUP) {
            if (!model.has_draft) return false;
            if (cfg.is_legacy_nn_base && alpha < 0.99f) return false;
            if (!cfg.is_legacy_nn_base) return false; // 局中选宫殿直接交由回合价值网络按即时奖励精确算分
        }
        if (!model.has_draft) return false;
        std::vector<int> didxs(n_moves);
        std::iota(didxs.begin(), didxs.end(), 0);
        if (didxs.size() == 1) { out_picked = moves[0]; return true; }

        out_picked = pick_best_scored(didxs, [&](const FastMove& mv) -> float {
            alignas(32) float f232[232];
            encode_draft_exp_232(s, seat, mv, f232);
            return model.draft_net.forward_scalar(f232);
        });
        return true;
    }

    return false;
}

// ---------------- 回合内极速先验制导收尾 (fast_prior_finish_turn) 与精确价值收尾 (finish_turn_rollout) ----------------

// 零 512d 价值网络调用的微秒级子决策收尾（专供 MCTS 树内部展开前的候选预筛，彻底消除树内 O(M * Sub) 价值评估爆炸）
FastState fast_prior_finish_turn(
    const FastState& after_first,
    uint8_t seat,
    const FastMove& first_move,
    const NeuralModel& model
) {
    FastState s = after_first;
    FastMove last = first_move;
    for (int step = 0; step < MAX_TURN_STEPS && my_turn_continues(s, seat, last.kind); ++step) {
        FastMove raw_moves[512];
        int n_raw = get_legal_moves(s, seat, raw_moves, 512);
        FastMove non_free[512];
        int n_nf = 0;
        for (int i = 0; i < n_raw; ++i) {
            if (!is_free_move(raw_moves[i].kind)) non_free[n_nf++] = raw_moves[i];
        }
        if (n_nf == 0) break;
        if (n_nf == 1) {
            apply_move_inplace(s, seat, non_free[0]);
            last = non_free[0];
            continue;
        }
        float best_sc = -1e30f;
        int best_idx = 0;
        for (int i = 0; i < n_nf; ++i) {
            const FastMove& m = non_free[i];
            if (m.kind == MV_DECIDE && m.dec_kind == DEC_SPADES && ((m.flags & MVF_TO_HOME) || m.aux > 0)) {
                int dist = terrain_distance(s.terrain[m.a], s.players[seat].home_terrain);
                if (dist <= s.pending[m.pending_idx].count && !(m.flags & MVF_BUILD)) continue;
            }
            float sc = 0.0f;
            if (m.kind == MV_DECIDE && (m.dec_kind == DEC_CHRONO || m.dec_kind == DEC_PLACE_BUILDING)) {
                if (m.flags & MVF_SKIP) {
                    sc = -50.0f;
                } else {
                    alignas(32) float f80[80];
                    encode_place_exp_80(s, seat, m, f80);
                    sc = model.has_place ? model.place_net.forward_scalar(f80) : heuristic_placement_score(f80);
                }
            } else {
                FastState nxt = apply_move(s, seat, m);
                alignas(32) float f96[96];
                encode_action_prior_96(s, seat, m, nxt, false, false, f96);
                sc = model.predict_action_prior_logit(f96) + (nxt.players[seat].vp - s.players[seat].vp) * 0.30f;
                if (m.flags & MVF_BUILD) sc += 2.0f;
                if (m.flags & MVF_SKIP) sc -= 1.5f;
            }
            if (sc > best_sc) {
                best_sc = sc;
                best_idx = i;
            }
        }
        apply_move_inplace(s, seat, non_free[best_idx]);
        last = non_free[best_idx];
    }
    return s;
}

FastState finish_turn_rollout(
    const FastState& after_first,
    uint8_t seat,
    const FastMove& first_move,
    const NeuralModel& model,
    const AgentConfig& cfg,
    bool fast_tree_mode = false
) {
    if (fast_tree_mode && !cfg.is_legacy_nn_base) {
        return fast_prior_finish_turn(after_first, seat, first_move, model);
    }
    FastState s = after_first;
    FastMove last = first_move;
    uint32_t det_rng = 1;

    for (int step = 0; step < MAX_TURN_STEPS && my_turn_continues(s, seat, last.kind); ++step) {
        FastMove raw_moves[512];
        int n_raw = get_legal_moves(s, seat, raw_moves, 512);
        FastMove non_free[512];
        int n_nf = 0;
        for (int i = 0; i < n_raw; ++i) {
            if (!is_free_move(raw_moves[i].kind)) non_free[n_nf++] = raw_moves[i];
        }
        if (n_nf == 0) break;
        if (n_nf == 1) {
            apply_move_inplace(s, seat, non_free[0]);
            last = non_free[0];
            continue;
        }

        FastMove setup_sub{};
        if (try_pick_setup_move(s, seat, non_free, n_nf, model, cfg, det_rng, setup_sub)) {
            apply_move_inplace(s, seat, setup_sub);
            last = setup_sub;
            continue;
        }

        // 高分支子决策（如 3 把免费铲子 80+ 变体）：非 legacy 模式下先用 ActionPriorMLP / 建楼优先筛 Top-8，大幅加速！
        int eval_indices[512];
        int n_eval = n_nf;
        if (!cfg.is_legacy_nn_base && n_nf > 10) {
            constexpr int keep = 8;
            struct SubRank { int idx; float sc; };
            SubRank sr[512];
            int n_sr = 0;
            for (int i = 0; i < n_nf; ++i) {
                const FastMove& m = non_free[i];
                if (m.kind == MV_DECIDE && m.dec_kind == DEC_SPADES && ((m.flags & MVF_TO_HOME) || m.aux > 0)) {
                    int hx = m.a;
                    int dist = terrain_distance(s.terrain[hx], s.players[seat].home_terrain);
                    if (dist <= s.pending[m.pending_idx].count && !(m.flags & MVF_BUILD)) continue;
                }
                float sc = 0.0f;
                if (m.kind == MV_DECIDE && m.dec_kind == DEC_CHRONO && !(m.flags & MVF_SKIP) && model.has_place) {
                    alignas(32) float f80[80];
                    encode_place_exp_80(s, seat, m, f80);
                    sc = model.place_net.forward_scalar(f80);
                } else {
                    FastState nxt = apply_move(s, seat, m);
                    alignas(32) float f96[96];
                    encode_action_prior_96(s, seat, m, nxt, false, false, f96);
                    sc = model.predict_action_prior_logit(f96) + (nxt.players[seat].vp - s.players[seat].vp) * 0.25f;
                    if (m.flags & MVF_BUILD) sc += 1.5f;
                }
                sr[n_sr++] = {i, sc};
            }
            if (n_sr > keep) {
                std::partial_sort(sr, sr + keep, sr + n_sr, [](const SubRank& a, const SubRank& b) {
                    return a.sc > b.sc;
                });
                n_sr = keep;
            }
            n_eval = n_sr;
            for (int i = 0; i < n_eval; ++i) eval_indices[i] = sr[i].idx;
        } else {
            for (int i = 0; i < n_nf; ++i) eval_indices[i] = i;
        }

        float best_v = -1e30f;
        FastState best_s{};
        FastMove best_m{};
        bool found = false;
        // AOIW-v2 下回合内子决策收尾（挖铲/选书/选学科等）使用 0.018ms 512d V1 ResTower 极速完成，
        // 把 2.3ms 全图 Hex-GNN 算力 100% 留给完整宏回合终点与跨轮次 Gumbel 搜索树，消除每步数百次子决策 GNN 爆炸！
        AgentConfig sub_cfg = cfg;
        if (!cfg.is_legacy_nn_base && model.has_hex_gnn()) {
            sub_cfg.fast_512_only = true;
        }
        for (int ei = 0; ei < n_eval; ++ei) {
            const FastMove& m = non_free[eval_indices[ei]];
            FastState nxt = apply_move(s, seat, m);
            float v = evaluate_state_relative(nxt, seat, model, sub_cfg);
            if (!cfg.is_legacy_nn_base && m.kind == MV_DECIDE && m.dec_kind == DEC_CHRONO && !(m.flags & MVF_SKIP) && model.has_place) {
                alignas(32) float f80[80];
                encode_place_exp_80(s, seat, m, f80);
                v += 0.15f * model.place_net.forward_scalar(f80);
            }
            if (!found || v > best_v) {
                best_v = v;
                best_s = nxt;
                best_m = m;
                found = true;
            }
        }
        if (!found) break;
        s = best_s;
        last = best_m;
    }
    return s;
}

// ---------------- 资源缺口自动转换方案生成 (convertPlan.ts + 扩展 power5ToBook) ----------------

struct ConvPlan {
    FastMove steps[8];
    int num_steps = 0;
    FastMove action;
    FastState ready_state;
};

bool build_conversions_for_cost(
    const FastPlayer& p,
    int req_coins,
    int req_tools,
    int req_scholars,
    int req_power,
    FastMove out_steps[8],
    int& out_n
) {
    out_n = 0;
    int short_c = std::max(0, req_coins - static_cast<int>(p.coins));
    int short_t = std::max(0, req_tools - static_cast<int>(p.tools));
    int short_s = std::max(0, req_scholars - static_cast<int>(p.scholars));

    int spare_s = std::max(0, static_cast<int>(p.scholars) - req_scholars);
    int spare_t = std::max(0, static_cast<int>(p.tools) - req_tools);
    int spare_b[4] = {p.books[0], p.books[1], p.books[2], p.books[3]};

    int power_max = p.power[2] + (p.power[1] / 2);
    int pwr = req_power;
    FastMove convs[7];
    int nc = 0;
    auto push_conv = [&](uint8_t cid, int times, int8_t color = -1) {
        if (times > 0 && nc < 7) {
            FastMove m{};
            m.kind = MV_CONVERT;
            m.a = static_cast<int8_t>(cid);
            m.b = color;
            m.aux = static_cast<int8_t>(times);
            convs[nc++] = m;
        }
    };

    if (short_s > 0) {
        if (p.scholars_in_supply < short_s || pwr + 5 * short_s > power_max) return false;
        pwr += 5 * short_s;
        push_conv(CONV_POWER5_TO_SCHOLAR, short_s);
    }
    int t_by_p = std::min(short_t, (power_max - pwr) / 3);
    pwr += 3 * t_by_p;
    push_conv(CONV_POWER3_TO_TOOL, t_by_p);
    int t_by_s = short_t - t_by_p;
    if (t_by_s > spare_s) return false;
    spare_s -= t_by_s;
    push_conv(CONV_SCHOLAR_TO_TOOL, t_by_s);

    int c_by_p = std::min(short_c, power_max - pwr);
    pwr += c_by_p;
    push_conv(CONV_POWER1_TO_COIN, c_by_p);
    int c_left = short_c - c_by_p;
    int c_by_t = std::min(c_left, spare_t);
    spare_t -= c_by_t;
    c_left -= c_by_t;
    push_conv(CONV_TOOL_TO_COIN, c_by_t);

    int cols[4] = {0, 1, 2, 3};
    std::sort(cols, cols + 4, [&](int x, int y) { return spare_b[x] > spare_b[y]; });
    for (int ci = 0; ci < 4; ++ci) {
        int col = cols[ci];
        int n = std::min(c_left, spare_b[col]);
        c_left -= n;
        push_conv(CONV_BOOK_TO_COIN, n, static_cast<int8_t>(col));
    }
    if (c_left > 0) return false;

    int sac = std::max(0, pwr - static_cast<int>(p.power[2]));
    if (sac > 0) {
        FastMove sm{};
        sm.kind = MV_SACRIFICE_POWER;
        sm.aux = static_cast<int8_t>(sac);
        out_steps[out_n++] = sm;
    }
    for (int i = 0; i < nc && out_n < 8; ++i) out_steps[out_n++] = convs[i];
    return out_n > 0;
}

void generate_convert_plans(
    const FastState& state,
    uint8_t seat,
    const FastMove* legal_now,
    int n_legal_now,
    bool allow_power5_book,
    std::vector<ConvPlan>& out_plans
) {
    out_plans.clear();
    FastState rich = state;
    FastPlayer& rp = rich.players[seat];
    rp.coins = static_cast<int16_t>(rp.coins + 60);
    rp.tools = static_cast<int16_t>(rp.tools + 60);
    rp.scholars = static_cast<uint8_t>(rp.scholars + 60);
    rp.power[2] = static_cast<uint8_t>(rp.power[2] + 60);

    FastMove rich_moves[512];
    int n_rich = get_legal_moves(rich, seat, rich_moves, 512);
    const FastPlayer& p = state.players[seat];

    for (int i = 0; i < n_rich; ++i) {
        const FastMove& act = rich_moves[i];
        if (is_free_move(act.kind)) continue;
        // 转换昂贵资源仅考虑建工坊（跳过无建楼纯挖地噪声分支，大幅提速！）
        if (act.kind == MV_TERRAFORM_BUILD && !(act.flags & MVF_BUILD) && state.round < LAST_ROUND) continue;
        bool already = false;
        for (int j = 0; j < n_legal_now; ++j) {
            if (moves_equal(act, legal_now[j])) { already = true; break; }
        }
        if (already) continue;

        FastState after_rich = apply_move(rich, seat, act);
        int req_c = std::max(0, static_cast<int>(rp.coins) - static_cast<int>(after_rich.players[seat].coins));
        int req_t = std::max(0, static_cast<int>(rp.tools) - static_cast<int>(after_rich.players[seat].tools));
        int req_s = std::max(0, static_cast<int>(rp.scholars) - static_cast<int>(after_rich.players[seat].scholars));
        int req_p = std::max(0, static_cast<int>(rp.power[2]) - static_cast<int>(after_rich.players[seat].power[2]));

        FastMove steps[8];
        int ns = 0;
        if (!build_conversions_for_cost(p, req_c, req_t, req_s, req_p, steps, ns)) continue;

        FastState cur = state;
        for (int k = 0; k < ns; ++k) apply_move_inplace(cur, seat, steps[k]);

        // 在转换后真实局面上校验 act 确实合法
        FastMove check_legals[512];
        int n_chk = get_legal_moves(cur, seat, check_legals, 512);
        bool ok = false;
        for (int j = 0; j < n_chk; ++j) {
            if (moves_equal(act, check_legals[j])) { ok = true; break; }
        }
        if (ok) {
            ConvPlan cp{};
            std::memcpy(cp.steps, steps, sizeof(FastMove) * ns);
            // 将首步标准化为单步合法自由动作 (aux=1)，确保 pick_agent_move 返回值恒属于 get_legal_moves
            if (cp.steps[0].kind == MV_SACRIFICE_POWER || cp.steps[0].kind == MV_CONVERT) {
                cp.steps[0].aux = 1;
            }
            cp.num_steps = ns;
            cp.action = act;
            cp.ready_state = cur;
            out_plans.push_back(cp);
        }
    }

    // 扩展补强：差 1 本书做关键书本行动 / 研发创新时，支持 5 魔力换 1 书方案！
    if (allow_power5_book) {
        int power_max = p.power[2] + (p.power[1] / 2);
        if (power_max >= 5) {
            uint8_t try_colors_mask = 0;
            int min_b_col = 0;
            for (int d = 1; d < 4; ++d) if (p.books[d] < p.books[min_b_col]) min_b_col = d;
            try_colors_mask |= (1u << min_b_col);
            for (int si = 0; si < state.board.num_innov_display; ++si) {
                const auto& sp = state.board.innov_display[si];
                if (sp.taken_by >= 0) continue;
                for (int d = 0; d < 4; ++d) {
                    if (sp.books[d] > p.books[d] && sp.books[d] - p.books[d] == 1) {
                        try_colors_mask |= (1u << d);
                    }
                }
            }
            for (int d = 0; d < 4; ++d) {
                if (((try_colors_mask >> d) & 1u) == 0) continue;
                FastState cur = state;
                ConvPlan base_cp{};
                int sac = std::max(0, 5 - static_cast<int>(p.power[2]));
                if (sac > 0) {
                    FastMove sm{}; sm.kind = MV_SACRIFICE_POWER; sm.aux = static_cast<int8_t>(sac);
                    apply_move_inplace(cur, seat, sm);
                    sm.aux = 1; // 首步归范化为单步合法牺牲
                    base_cp.steps[base_cp.num_steps++] = sm;
                }
                FastMove cm{}; cm.kind = MV_CONVERT; cm.a = CONV_POWER5_TO_BOOK; cm.b = static_cast<int8_t>(d); cm.aux = 1;
                base_cp.steps[base_cp.num_steps++] = cm;
                apply_move_inplace(cur, seat, cm);

                FastMove after_b_moves[512];
                int n_ab = get_legal_moves(cur, seat, after_b_moves, 512);
                int added_for_col = 0;
                for (int j = 0; j < n_ab && added_for_col < 4; ++j) {
                    const FastMove& act = after_b_moves[j];
                    if (act.kind != MV_BOOK_ACTION && act.kind != MV_DEVELOP_INNOVATION) continue;
                    if (act.books[d] <= p.books[d]) continue;
                    ConvPlan cp = base_cp;
                    cp.action = act;
                    cp.ready_state = cur;
                    out_plans.push_back(cp);
                    added_for_col++;
                }
            }
        }
    }
}

// ---------------- 宏回合候选（直接动作 + convertPlans + unlockPlans） ----------------

struct MacroCandidate {
    FastMove first_move;
    FastMove main_action;
    bool used_unlock = false;
    bool used_convert = false;
    FastState end_state;
    float scores_4[MAX_PLAYERS] = {};
    float q_1turn = 0.0f;
    float prior_logit = 0.0f;
    float feat_96[96] = {};
};

void generate_macro_candidates(
    const FastState& state,
    uint8_t seat,
    const FastMove* legal_moves,
    int n_legal,
    const NeuralModel& model,
    const AgentConfig& cfg,
    bool fast_tree_mode,
    std::vector<MacroCandidate>& out_cands
) {
    out_cands.clear();
    out_cands.reserve(64);

    // 1. 直接非自由动作（线程本地复用缓冲，避免多线程大块堆分配在内核锁上排队）
    thread_local std::vector<FastMove> direct_raw;
    direct_raw.clear();
    direct_raw.reserve(n_legal);
    for (int i = 0; i < n_legal; ++i) {
        if (!is_free_move(legal_moves[i].kind)) direct_raw.push_back(legal_moves[i]);
    }
    if (direct_raw.empty()) {
        for (int i = 0; i < n_legal; ++i) direct_raw.push_back(legal_moves[i]);
    }

    // 同一书本行动 / 创新板块的不同付书颜色组合去重限流（树内保留 1 种，非 legacy 根节点保留最多 2 种，消除 16x 重复铲子展开）
    uint8_t book_act_cnt[NUM_BOOK_ACTIONS][NUM_LAND + 2] = {};
    uint8_t innov_cnt[NUM_INNOVATIONS] = {};
    int max_book_splits = cfg.is_legacy_nn_base ? 99 : (fast_tree_mode ? 1 : 2);

    for (const FastMove& mv : direct_raw) {
        if (!cfg.is_legacy_nn_base) {
            if (mv.kind == MV_BOOK_ACTION) {
                int h_slot = (mv.flags & MVF_HAS_HEX) ? (mv.b + 1) : 0;
                if (book_act_cnt[mv.a][h_slot] >= max_book_splits) continue;
                book_act_cnt[mv.a][h_slot]++;
            } else if (mv.kind == MV_DEVELOP_INNOVATION) {
                if (innov_cnt[mv.a] >= max_book_splits) continue;
                innov_cnt[mv.a]++;
            } else if (fast_tree_mode && mv.kind == MV_TERRAFORM_BUILD
                       && !(mv.flags & MVF_BUILD) && !(mv.flags & MVF_FLIGHT) && !(mv.flags & MVF_TUNNEL)) {
                if (state.players[seat].buildings_left[STRUCT_WORKSHOP] > 0 && state.round < 6) continue;
            }
        }
        FastState nxt = apply_move(state, seat, mv);
        FastState end_s = finish_turn_rollout(nxt, seat, mv, model, cfg, fast_tree_mode);
        MacroCandidate mc{};
        mc.first_move = mv;
        mc.main_action = mv;
        mc.used_unlock = false;
        mc.used_convert = false;
        mc.end_state = end_s;
        out_cands.push_back(mc);
    }

    // 2. 回合起点：convertPlans + unlockPlans
    if (state.phase == PHASE_ACTIONS && state.num_pending == 0 && state.turn.active && state.turn.seat == seat && !state.turn.main_done) {
        thread_local std::vector<ConvPlan> cplans;
        generate_convert_plans(state, seat, legal_moves, n_legal, !cfg.is_legacy_nn_base && !fast_tree_mode, cplans);
        int cap_cp = fast_tree_mode ? std::min<int>(8, static_cast<int>(cplans.size())) : static_cast<int>(cplans.size());
        for (int i = 0; i < cap_cp; ++i) {
            const auto& cp = cplans[i];
            FastState nxt = apply_move(cp.ready_state, seat, cp.action);
            FastState end_s = finish_turn_rollout(nxt, seat, cp.action, model, cfg, fast_tree_mode);
            MacroCandidate mc{};
            mc.first_move = cp.steps[0];
            mc.main_action = cp.action;
            mc.used_unlock = false;
            mc.used_convert = true;
            mc.end_state = end_s;
            out_cands.push_back(mc);
        }

        // 3. unlockPlans：原子评估 unlock(space) -> [optional convert] -> action(space) -> finish_turn！
        if (!cfg.is_legacy_nn_base && state.players[seat].unlocks > 0 && !state.turn.unlock_used) {
            for (int i = 0; i < n_legal; ++i) {
                const FastMove& umv = legal_moves[i];
                if (umv.kind != MV_UNLOCK) continue;

                FastState after_u = apply_move(state, seat, umv);
                FastMove u_legals[512];
                int n_ul = get_legal_moves(after_u, seat, u_legals, 512);

                auto matches_unlocked_space = [&](const FastMove& act) -> bool {
                    if (umv.a == 0) return act.kind == MV_POWER_ACTION && act.a == umv.b;
                    if (umv.a == 1) return act.kind == MV_BOOK_ACTION && act.a == umv.b;
                    if (umv.a == 2) return act.kind == MV_SPECIAL_ACTION && act.a == umv.b;
                    return false;
                };

                int emitted_for_u = 0;
                for (int j = 0; j < n_ul && emitted_for_u < 4; ++j) {
                    const FastMove& act = u_legals[j];
                    if (!matches_unlocked_space(act)) continue;
                    FastState nxt = apply_move(after_u, seat, act);
                    FastState end_s = finish_turn_rollout(nxt, seat, act, model, cfg, fast_tree_mode);
                    MacroCandidate mc{};
                    mc.first_move = umv;
                    mc.main_action = act;
                    mc.used_unlock = true;
                    mc.used_convert = false;
                    mc.end_state = end_s;
                    out_cands.push_back(mc);
                    emitted_for_u++;
                }

                // 若解锁后差一点能量/书本（如爆碗 II 能量做已解锁的 6 能量双铲！），配自动转换！
                if (emitted_for_u == 0) {
                    thread_local std::vector<ConvPlan> u_cplans;
                    generate_convert_plans(after_u, seat, u_legals, n_ul, !fast_tree_mode, u_cplans);
                    for (const auto& ucp : u_cplans) {
                        if (!matches_unlocked_space(ucp.action)) continue;
                        FastState nxt = apply_move(ucp.ready_state, seat, ucp.action);
                        FastState end_s = finish_turn_rollout(nxt, seat, ucp.action, model, cfg, fast_tree_mode);
                        MacroCandidate mc{};
                        mc.first_move = umv;
                        mc.main_action = ucp.action;
                        mc.used_unlock = true;
                        mc.used_convert = true;
                        mc.end_state = end_s;
                        out_cands.push_back(mc);
                        emitted_for_u++;
                        if (emitted_for_u >= 2) break;
                    }
                }
            }
        }
    }
}

// 第 6 轮收官 5:1 能量/资源清理（严格对齐 hybrid.ts lastRoundCleanupAoiValue）
bool try_last_round_cleanup(
    const FastState& state,
    uint8_t seat,
    const FastMove* legal_moves,
    int n_legal,
    FastMove& out_cleanup
) {
    if (state.round != LAST_ROUND) return false;
    auto cleanup_val = [&](const FastState& st) -> double {
        FinalBreakdown fb[MAX_PLAYERS];
        compute_final_scores(st, fb);
        int rv = resource_coin_value(st.players[seat]);
        return static_cast<double>(fb[seat].total) - (rv / 5) + (rv / 5.0);
    };
    double now_v = cleanup_val(state);
    double best_v = now_v + 1e-6;
    bool found = false;
    for (int i = 0; i < n_legal; ++i) {
        MoveKind k = legal_moves[i].kind;
        if (k != MV_CONVERT && k != MV_SACRIFICE_POWER) continue;
        FastState nxt = apply_move(state, seat, legal_moves[i]);
        double v = cleanup_val(nxt);
        if (v > best_v) {
            best_v = v;
            out_cleanup = legal_moves[i];
            found = true;
        }
    }
    return found;
}

// ---------------- 跨轮次 4 人 Max^n Gumbel Sequential Halving MCTS ----------------

struct MctsEdge {
    FastState next_state; // 已快进过跨轮次 scienceBonus/income 并结算前置吸能
    float prior_prob = 0.0f;
    int child_node = -1;
    int visits = 0;
    float value_sum[MAX_PLAYERS] = {};
};

struct MctsNode {
    FastState state;
    int acting = -1;
    bool terminal = false;
    bool expanded = false;
    bool has_cached_scores = false;
    float terminal_scores[MAX_PLAYERS] = {};
    float cached_scores[MAX_PLAYERS] = {};
    std::vector<MctsEdge> edges;
};

float sample_gumbel(uint32_t& rng) {
    double u = std::max(1e-7, std::min(1.0 - 1e-7, next_random(rng)));
    return static_cast<float>(-std::log(-std::log(u)));
}

FastState prepare_tree_state(const FastState& end_state, uint8_t prev_actor) {
    FastState s = end_state;
    if (s.phase == PHASE_ACTIONS && s.num_pending > 0 && s.pending[0].kind == DEC_LEECH) {
        s = settle_pending_opponent_leeches(s, prev_actor);
        // 若 prev_actor 自己也有吸能挂在队首，同样理性响应
        if (s.phase == PHASE_ACTIONS && s.num_pending > 0 && s.pending[0].kind == DEC_LEECH) {
            uint8_t other = static_cast<uint8_t>((prev_actor + 1) % s.player_count);
            s = settle_pending_opponent_leeches(s, other);
        }
    }
    if (s.phase == PHASE_SCIENCE_BONUS || s.phase == PHASE_INCOME) {
        s = fast_forward_to_actions(s);
    }
    return s;
}

void expand_tree_node(MctsNode& node, const NeuralModel& model, const AgentConfig& cfg) {
    node.expanded = true;
    if (node.state.phase == PHASE_ENDED) {
        node.terminal = true;
        for (int i = 0; i < node.state.player_count; ++i) {
            node.terminal_scores[i] = static_cast<float>(node.state.final_scores[i].total);
        }
        return;
    }
    int act = acting_seat(node.state);
    if (act < 0) {
        node.terminal = true;
        evaluate_state_all_4(node.state, 0, model, cfg, node.terminal_scores);
        return;
    }
    node.acting = act;

    FastMove legals[512];
    int n_leg = get_legal_moves(node.state, static_cast<uint8_t>(act), legals, 512);
    if (n_leg == 0) {
        node.terminal = true;
        evaluate_state_all_4(node.state, static_cast<uint8_t>(act), model, cfg, node.terminal_scores);
        return;
    }

    thread_local std::vector<MacroCandidate> cands;
    generate_macro_candidates(node.state, static_cast<uint8_t>(act), legals, n_leg, model, cfg, /*fast_tree_mode=*/true, cands);
    if (cands.empty()) {
        node.terminal = true;
        evaluate_state_all_4(node.state, static_cast<uint8_t>(act), model, cfg, node.terminal_scores);
        return;
    }

    // 用极速 ActionPriorMLP 或 AOIW-v2 父节点缓存空间先验 (O(1) 查表，绝不对候选子状态重跑 GNN！) 筛选 Top-6 对手应对分支
    // 同时将 node.state 的一次 GNN 估值直接缓存在 node.cached_scores，供外层 simulate_arm 零开销复用（砍掉 50% 树内 GNN 调用！）
    HexBoardCache parent_cache{};
    const bool use_sp_prior = !cfg.is_legacy_nn_base && model.has_hex_gnn() && model.hex_gnn->has_spatial_prior;
    if (use_sp_prior) {
        evaluate_state_all_4(node.state, static_cast<uint8_t>(act), model, cfg, node.cached_scores, &parent_cache);
        node.has_cached_scores = true;
    }
    for (auto& c : cands) {
        encode_action_prior_96(node.state, static_cast<uint8_t>(act), c.main_action, c.end_state, c.used_unlock, c.used_convert, c.feat_96);
        float d_vp = static_cast<float>(c.end_state.players[act].vp - node.state.players[act].vp);
        float p_logit = (use_sp_prior && parent_cache.valid)
            ? model.hex_gnn->predict_spatial_prior(parent_cache, static_cast<uint8_t>(act), c.feat_96, extract_move_target_hex(c.main_action))
            : model.predict_action_prior_logit(c.feat_96);
        c.prior_logit = cfg.prior_scale * p_logit + 0.08f * d_vp;
    }

    int best_pass_idx = -1;
    float best_pass_sc = -1e30f;
    for (int i = 0; i < static_cast<int>(cands.size()); ++i) {
        if (cands[i].main_action.kind == MV_PASS && cands[i].prior_logit > best_pass_sc) {
            best_pass_sc = cands[i].prior_logit;
            best_pass_idx = i;
        }
    }

    constexpr int MAX_TREE_BRANCH = 6;
    std::vector<int> order(cands.size());
    std::iota(order.begin(), order.end(), 0);
    if (static_cast<int>(order.size()) > MAX_TREE_BRANCH) {
        std::partial_sort(order.begin(), order.begin() + MAX_TREE_BRANCH, order.end(), [&](int a, int b) {
            return cands[a].prior_logit > cands[b].prior_logit;
        });
        order.resize(MAX_TREE_BRANCH);
        if (best_pass_idx >= 0 && std::find(order.begin(), order.end(), best_pass_idx) == order.end()) {
            order.back() = best_pass_idx;
        }
    }

    float max_l = -1e30f;
    for (int idx : order) if (cands[idx].prior_logit > max_l) max_l = cands[idx].prior_logit;
    float sum_exp = 0.0f;
    node.edges.resize(order.size());
    for (size_t i = 0; i < order.size(); ++i) {
        const auto& c = cands[order[i]];
        float w = std::exp(std::max(-15.0f, c.prior_logit - max_l));
        sum_exp += w;
        node.edges[i].next_state = prepare_tree_state(c.end_state, static_cast<uint8_t>(act));
        node.edges[i].prior_prob = w;
    }
    for (auto& e : node.edges) e.prior_prob /= std::max(1e-8f, sum_exp);
}

struct RootGumbelResult {
    int chosen_cand_idx = 0;
    int top_indices[8] = {};
    float improved_probs[8] = {};
    int num_top = 0;
    int ranked_cand_indices[8] = {};
    float ranked_q[8] = {};
    int num_ranked = 0;
    uint8_t max_round_span = 0;
    bool has_root_q = false;
    float root_q_4[MAX_PLAYERS] = {};
};

RootGumbelResult run_gumbel_root_search(
    const FastState& root_state,
    uint8_t root_seat,
    std::vector<MacroCandidate>& cands,
    const NeuralModel& model,
    const AgentConfig& cfg,
    int num_sims,
    uint32_t& rng
) {
    int M = static_cast<int>(cands.size());
    const bool use_hex = !cfg.is_legacy_nn_base && model.has_hex_gnn();
    HexBoardCache root_cache{};
    const bool use_sp_prior = use_hex && model.hex_gnn->has_spatial_prior;
    if (use_sp_prior) {
        float dummy_sc[MAX_PLAYERS];
        evaluate_state_all_4(root_state, root_seat, model, cfg, dummy_sc, &root_cache);
    }

    for (int i = 0; i < M; ++i) {
        encode_action_prior_96(root_state, root_seat, cands[i].main_action, cands[i].end_state, cands[i].used_unlock, cands[i].used_convert, cands[i].feat_96);
        cands[i].prior_logit = (use_sp_prior && root_cache.valid)
            ? model.hex_gnn->predict_spatial_prior(root_cache, root_seat, cands[i].feat_96, extract_move_target_hex(cands[i].main_action))
            : model.predict_action_prior_logit(cands[i].feat_96);
    }

    // 当使用 AOIW-v2 Hex-GNN 且根候选 M > 24 时，先用 O(1) 空间先验 + 0.018ms 扩展感知 512d V1 ResTower 粗筛 Top-24（保送最佳 Pass）
    constexpr int MAX_HEX_ROOT_EVAL = 24;
    std::vector<uint8_t> do_full_eval(M, 1);
    if (use_hex && M > MAX_HEX_ROOT_EVAL) {
        std::fill(do_full_eval.begin(), do_full_eval.end(), 0);
        AgentConfig fast_base_cfg = cfg;
        fast_base_cfg.fast_512_only = true;
        fast_base_cfg.mode = SEARCH_ONE_TURN;
        std::vector<float> pre_sc(M, -1e30f);
        int best_pass_pre = -1;
        float best_pass_pre_sc = -1e30f;
        for (int i = 0; i < M; ++i) {
            float b_sc4[MAX_PLAYERS] = {};
            evaluate_state_all_4(cands[i].end_state, root_seat, model, fast_base_cfg, b_sc4);
            float b_q = relative_q_from_scores(b_sc4, root_seat, cfg.opp_weight, root_state.player_count);
            pre_sc[i] = b_q + 0.8f * cfg.prior_scale * cands[i].prior_logit;
            if (cands[i].main_action.kind == MV_PASS && pre_sc[i] > best_pass_pre_sc) {
                best_pass_pre_sc = pre_sc[i];
                best_pass_pre = i;
            }
        }
        std::vector<int> pre_ord(M);
        std::iota(pre_ord.begin(), pre_ord.end(), 0);
        std::partial_sort(pre_ord.begin(), pre_ord.begin() + MAX_HEX_ROOT_EVAL, pre_ord.end(), [&](int a, int b) {
            return pre_sc[a] > pre_sc[b];
        });
        for (int k = 0; k < MAX_HEX_ROOT_EVAL; ++k) do_full_eval[pre_ord[k]] = 1;
        if (best_pass_pre >= 0) do_full_eval[best_pass_pre] = 1;
    }

    for (int i = 0; i < M; ++i) {
        if (do_full_eval[i]) {
            evaluate_state_all_4(cands[i].end_state, root_seat, model, cfg, cands[i].scores_4);
            cands[i].q_1turn = relative_q_from_scores(cands[i].scores_4, root_seat, cfg.opp_weight, root_state.player_count);
        } else {
            for (int p = 0; p < MAX_PLAYERS; ++p) cands[i].scores_4[p] = static_cast<float>(cands[i].end_state.players[p].vp);
            cands[i].q_1turn = -1e20f;
        }
    }

    // Hybrid Root 1-Turn Exact Value Screening -> Top-8（保送最优 Pass 候选参与跨轮次 PK）
    int best_pass = -1;
    float best_pass_q = -1e30f;
    for (int i = 0; i < M; ++i) {
        if (cands[i].main_action.kind == MV_PASS && cands[i].q_1turn > best_pass_q) {
            best_pass_q = cands[i].q_1turn;
            best_pass = i;
        }
    }

    std::vector<int> rank(M);
    std::iota(rank.begin(), rank.end(), 0);
    std::sort(rank.begin(), rank.end(), [&](int a, int b) {
        float sa = cands[a].q_1turn + 0.35f * cfg.prior_scale * cands[a].prior_logit;
        float sb = cands[b].q_1turn + 0.35f * cfg.prior_scale * cands[b].prior_logit;
        return sa > sb;
    });

    int K = std::min(8, M);
    rank.resize(K);
    if (best_pass >= 0 && root_state.round < LAST_ROUND && std::find(rank.begin(), rank.end(), best_pass) == rank.end()) {
        rank.back() = best_pass;
    }

    RootGumbelResult res{};
    res.num_top = K;
    for (int k = 0; k < K; ++k) res.top_indices[k] = rank[k];
    if (K == 1) {
        res.chosen_cand_idx = rank[0];
        res.improved_probs[0] = 1.0f;
        res.ranked_cand_indices[0] = rank[0];
        res.ranked_q[0] = cands[rank[0]].q_1turn;
        res.num_ranked = 1;
        res.has_root_q = true;
        for (int p = 0; p < MAX_PLAYERS; ++p) res.root_q_4[p] = cands[rank[0]].scores_4[p];
        return res;
    }

    // 构造根节点 K 条顶层边，并以精确 1-Turn 估值初始化 N=1 锚点（保证小模拟预算下严格单调不弱于 1-Turn！）
    thread_local std::vector<MctsNode> pool;
    pool.clear();
    pool.reserve(num_sims + K + 8);

    struct RootArm {
        int cand_idx = 0;
        int node_idx = -1;
        int visits = 1;
        float value_sum[MAX_PLAYERS] = {};
        float base_logit = 0.0f;
        float gumbel = 0.0f;
        bool active = true;
    };

    float max_q1 = -1e30f;
    for (int k = 0; k < K; ++k) if (cands[rank[k]].q_1turn > max_q1) max_q1 = cands[rank[k]].q_1turn;

    std::vector<RootArm> arms(K);
    for (int k = 0; k < K; ++k) {
        int ci = rank[k];
        arms[k].cand_idx = ci;
        arms[k].visits = 1;
        for (int p = 0; p < MAX_PLAYERS; ++p) arms[k].value_sum[p] = cands[ci].scores_4[p];
        // 将 1-Turn VP 差缩放到 logit 量纲（约 3.0 VP = 1 logit）叠加 ActionPriorMLP
        arms[k].base_logit = (cands[ci].q_1turn - max_q1) / 3.0f + 0.5f * cfg.prior_scale * cands[ci].prior_logit;
        arms[k].gumbel = (cfg.gumbel_scale > 0.0f) ? (cfg.gumbel_scale * sample_gumbel(rng)) : 0.0f;

        MctsNode child{};
        child.state = prepare_tree_state(cands[ci].end_state, root_seat);
        if (child.state.round > root_state.round) {
            uint8_t sp = static_cast<uint8_t>(child.state.round - root_state.round);
            if (sp > res.max_round_span) res.max_round_span = sp;
        }
        arms[k].node_idx = static_cast<int>(pool.size());
        pool.push_back(std::move(child));
    }

    float q_min = max_q1 - 6.0f;
    float q_max = max_q1;

    auto simulate_arm = [&](int arm_k) {
        int cur_idx = arms[arm_k].node_idx;
        struct PathStep { int node_idx; int edge_idx; };
        PathStep path[24];
        int depth = 0;

        float leaf_scores[MAX_PLAYERS] = {};
        while (depth < 20) {
            if (pool[cur_idx].state.round > root_state.round) {
                uint8_t sp = static_cast<uint8_t>(pool[cur_idx].state.round - root_state.round);
                if (sp > res.max_round_span) res.max_round_span = sp;
            }
            if (!pool[cur_idx].expanded) {
                expand_tree_node(pool[cur_idx], model, cfg);
                if (pool[cur_idx].terminal) {
                    std::memcpy(leaf_scores, pool[cur_idx].terminal_scores, sizeof(leaf_scores));
                } else if (pool[cur_idx].has_cached_scores) {
                    std::memcpy(leaf_scores, pool[cur_idx].cached_scores, sizeof(leaf_scores));
                } else {
                    evaluate_state_all_4(pool[cur_idx].state, static_cast<uint8_t>(pool[cur_idx].acting), model, cfg, leaf_scores);
                }
                break;
            }
            if (pool[cur_idx].terminal || pool[cur_idx].edges.empty()) {
                std::memcpy(leaf_scores, pool[cur_idx].terminal_scores, sizeof(leaf_scores));
                break;
            }

            // 4-Player Max^n PUCT 选择
            const MctsNode& nd = pool[cur_idx];
            uint8_t act_p = static_cast<uint8_t>(nd.acting);
            int sum_n = 0;
            float loc_min = 1e30f, loc_max = -1e30f;
            for (const auto& e : nd.edges) {
                sum_n += e.visits;
                if (e.visits > 0) {
                    float mean_sc[MAX_PLAYERS];
                    for (int p = 0; p < MAX_PLAYERS; ++p) mean_sc[p] = e.value_sum[p] / e.visits;
                    float q = relative_q_from_scores(mean_sc, act_p, cfg.opp_weight, nd.state.player_count);
                    if (q < loc_min) loc_min = q;
                    if (q > loc_max) loc_max = q;
                }
            }
            float denom = std::max(1.5f, loc_max - loc_min);
            float sqrt_total = std::sqrt(static_cast<float>(std::max(1, sum_n)));
            constexpr float C_PUCT = 1.35f;

            int best_e = 0;
            float best_ucb = -1e30f;
            for (int ei = 0; ei < static_cast<int>(nd.edges.size()); ++ei) {
                const auto& e = nd.edges[ei];
                float q_norm = 0.5f;
                if (e.visits > 0) {
                    float mean_sc[MAX_PLAYERS];
                    for (int p = 0; p < MAX_PLAYERS; ++p) mean_sc[p] = e.value_sum[p] / e.visits;
                    float q = relative_q_from_scores(mean_sc, act_p, cfg.opp_weight, nd.state.player_count);
                    q_norm = (q - loc_min) / denom;
                }
                float ucb = q_norm + C_PUCT * e.prior_prob * (sqrt_total / (1.0f + e.visits));
                if (ucb > best_ucb) {
                    best_ucb = ucb;
                    best_e = ei;
                }
            }

            path[depth++] = {cur_idx, best_e};
            if (pool[cur_idx].edges[best_e].child_node < 0) {
                MctsNode next_nd{};
                next_nd.state = pool[cur_idx].edges[best_e].next_state;
                int new_id = static_cast<int>(pool.size());
                pool[cur_idx].edges[best_e].child_node = new_id;
                pool.push_back(std::move(next_nd));
            }
            cur_idx = pool[cur_idx].edges[best_e].child_node;
        }
        if (depth >= 20) {
            evaluate_state_all_4(pool[cur_idx].state, root_seat, model, cfg, leaf_scores);
        }

        // 回传 4 人价值向量 (Max^n Backpropagation)
        for (int d = depth - 1; d >= 0; --d) {
            auto& edge = pool[path[d].node_idx].edges[path[d].edge_idx];
            edge.visits++;
            for (int p = 0; p < MAX_PLAYERS; ++p) edge.value_sum[p] += leaf_scores[p];
        }
        arms[arm_k].visits++;
        for (int p = 0; p < MAX_PLAYERS; ++p) arms[arm_k].value_sum[p] += leaf_scores[p];

        float mean_root[MAX_PLAYERS];
        for (int p = 0; p < MAX_PLAYERS; ++p) mean_root[p] = arms[arm_k].value_sum[p] / arms[arm_k].visits;
        float rq = relative_q_from_scores(mean_root, root_seat, cfg.opp_weight, root_state.player_count);
        if (rq < q_min) q_min = rq;
        if (rq > q_max) q_max = rq;
    };

    // Gumbel Sequential Halving 分阶段淘汰：K -> ceil(K/2) -> ... -> 1
    int active_cnt = K;
    int phases = 0;
    for (int t = K; t > 1; t = (t + 1) / 2) phases++;
    int sims_left = std::max(K, num_sims);

    for (int ph = 0; ph < phases && active_cnt > 1; ++ph) {
        int phases_rem = phases - ph;
        int budget_this_phase = std::max(active_cnt, sims_left / phases_rem);
        int per_arm = std::max(1, budget_this_phase / active_cnt);

        for (int k = 0; k < K; ++k) {
            if (!arms[k].active) continue;
            for (int s_i = 0; s_i < per_arm; ++s_i) simulate_arm(k);
            sims_left -= per_arm;
        }

        int max_n = 1;
        for (int k = 0; k < K; ++k) if (arms[k].visits > max_n) max_n = arms[k].visits;
        float q_span = std::max(2.0f, q_max - q_min);
        float sigma_coef = (cfg.c_visit + static_cast<float>(max_n)) * cfg.c_scale;

        auto arm_score = [&](int k) -> float {
            float mean_sc[MAX_PLAYERS];
            for (int p = 0; p < MAX_PLAYERS; ++p) mean_sc[p] = arms[k].value_sum[p] / arms[k].visits;
            float rq = relative_q_from_scores(mean_sc, root_seat, cfg.opp_weight, root_state.player_count);
            float q_norm = (rq - q_min) / q_span;
            return arms[k].gumbel + arms[k].base_logit + sigma_coef * q_norm;
        };

        std::vector<int> act_list;
        for (int k = 0; k < K; ++k) if (arms[k].active) act_list.push_back(k);
        std::sort(act_list.begin(), act_list.end(), [&](int a, int b) {
            return arm_score(a) > arm_score(b);
        });

        int keep = (ph == phases - 1) ? 1 : std::max(1, (active_cnt + 1) / 2);
        for (int i = keep; i < static_cast<int>(act_list.size()); ++i) {
            arms[act_list[i]].active = false;
        }
        active_cnt = keep;
    }

    // 计算赢家与 Completed Q 改进策略分布 \pi_Gumbel (供 ActionPriorMLP KL 蒸馏训练)
    int winner_k = 0;
    int max_n = 1;
    for (int k = 0; k < K; ++k) {
        if (arms[k].active) winner_k = k;
        if (arms[k].visits > max_n) max_n = arms[k].visits;
    }
    res.chosen_cand_idx = arms[winner_k].cand_idx;

    float q_span = std::max(2.0f, q_max - q_min);
    float sigma_coef = (cfg.c_visit + static_cast<float>(max_n)) * cfg.c_scale * 0.08f;
    float logits_imp[8];
    float max_li = -1e30f;
    for (int k = 0; k < K; ++k) {
        float mean_sc[MAX_PLAYERS];
        for (int p = 0; p < MAX_PLAYERS; ++p) mean_sc[p] = arms[k].value_sum[p] / arms[k].visits;
        float rq = relative_q_from_scores(mean_sc, root_seat, cfg.opp_weight, root_state.player_count);
        float q_norm = (rq - q_min) / q_span;
        logits_imp[k] = arms[k].base_logit + sigma_coef * q_norm;
        if (logits_imp[k] > max_li) max_li = logits_imp[k];
    }
    float sum_p = 0.0f;
    for (int k = 0; k < K; ++k) {
        res.improved_probs[k] = std::exp(std::max(-15.0f, logits_imp[k] - max_li));
        sum_p += res.improved_probs[k];
    }
    for (int k = 0; k < K; ++k) res.improved_probs[k] /= std::max(1e-8f, sum_p);

    // 按最终胜者优先 + 改进策略 logit 降序导出 Top-K 排序候选及其均 Q，供近似 G64 过滤与专属动作 PK
    int rk_ord[8];
    for (int k = 0; k < K; ++k) rk_ord[k] = k;
    std::sort(rk_ord, rk_ord + K, [&](int a, int b) {
        if (a == winner_k) return true;
        if (b == winner_k) return false;
        return logits_imp[a] > logits_imp[b];
    });
    res.num_ranked = K;
    for (int i = 0; i < K; ++i) {
        int k = rk_ord[i];
        float mean_sc[MAX_PLAYERS];
        for (int p = 0; p < MAX_PLAYERS; ++p) mean_sc[p] = arms[k].value_sum[p] / arms[k].visits;
        res.ranked_cand_indices[i] = arms[k].cand_idx;
        res.ranked_q[i] = relative_q_from_scores(mean_sc, root_seat, cfg.opp_weight, root_state.player_count);
    }

    // Gumbel MuZero 无偏根节点价值期望：Q_root(p) = \sum_k \pi_improved(k) * \bar{Q}_k(p)（消除 Gumbel 探索分支噪声）
    res.has_root_q = true;
    for (int p = 0; p < MAX_PLAYERS; ++p) res.root_q_4[p] = 0.0f;
    for (int k = 0; k < K; ++k) {
        float pk = res.improved_probs[k];
        float inv_v = 1.0f / static_cast<float>(std::max(1, arms[k].visits));
        for (int p = 0; p < MAX_PLAYERS; ++p) {
            res.root_q_4[p] += pk * (arms[k].value_sum[p] * inv_v);
        }
    }
    return res;
}

int sims_for_mode(SearchMode mode) {
    switch (mode) {
        case SEARCH_GUMBEL_16:  return 16;
        case SEARCH_GUMBEL_32:  return 32;
        case SEARCH_GUMBEL_64:  return 64;
        case SEARCH_GUMBEL_128: return 128;
        case SEARCH_GUMBEL_256: return 256;
        default:                return 0;
    }
}

void fill_seat_records_from_ended_game(
    const FastState& s,
    int32_t seed_idx,
    int32_t game_idx,
    const uint8_t is_cand[MAX_PLAYERS],
    uint8_t table_type,
    const uint8_t init_turn_order[MAX_PLAYERS],
    const uint8_t first_pass_cnt[MAX_PLAYERS],
    const uint8_t max_span_by_seat[MAX_PLAYERS],
    SeatRecord out_4[MAX_PLAYERS]
) {
    int n = s.player_count;
    int max_vp = -9999;
    for (int i = 0; i < n; ++i) {
        if (s.final_scores[i].total > max_vp) max_vp = s.final_scores[i].total;
    }
    int winners = 0;
    for (int i = 0; i < n; ++i) if (s.final_scores[i].total == max_vp) winners++;
    uint8_t win_share_x12 = static_cast<uint8_t>(winners > 0 ? (12 / winners) : 0);

    for (int i = 0; i < n; ++i) {
        const FastPlayer& p = s.players[i];
        const FinalBreakdown& fb = s.final_scores[i];
        SeatRecord rec{};
        rec.seed_idx = seed_idx;
        rec.game_idx = game_idx;
        rec.seat = static_cast<uint8_t>(i);
        rec.is_candidate = is_cand[i];
        rec.table_type = table_type;
        rec.is_expansion = (s.flags & FLAG_EXPANSION) ? 1 : 0;

        rec.faction = p.faction;
        rec.home_terrain = p.home_terrain;
        rec.palace_tile = p.palace_tile;
        rec.palace_built = (p.buildings_left[STRUCT_PALACE] == 0) ? 1 : 0;
        rec.palace_build_round = p.palace_build_round;

        uint8_t ord = 1;
        for (int k = 0; k < n; ++k) if (init_turn_order[k] == i) { ord = static_cast<uint8_t>(k + 1); break; }
        rec.start_order = ord;
        rec.draft_pick_fac = p.draft_pick_order_fac;
        rec.draft_pick_pal = p.draft_pick_order_pal;

        rec.total_vp = fb.total;
        rec.game_vp = fb.game;
        rec.area_vp = fb.area;
        rec.science_vp = fb.science;
        rec.resource_vp = fb.resources;
        rec.chrono_vp = fb.chrono;

        rec.largest_area_size = static_cast<uint8_t>(largest_area(s, static_cast<uint8_t>(i)));
        rec.science_sum = static_cast<uint8_t>(p.science[0] + p.science[1] + p.science[2] + p.science[3]);
        rec.num_cities = p.num_city_tiles;
        rec.num_innovations = p.num_innovations;
        rec.num_competencies = p.num_competencies;
        rec.num_bridges = static_cast<uint8_t>(count_own_bridges(s, static_cast<uint8_t>(i)));

        rec.rank_share_x12 = (fb.total == max_vp) ? win_share_x12 : 0;
        rec.unlocks_gained = p.unlocks_gained_cnt;
        rec.unlocks_used = p.unlocks_used_cnt;
        rec.chronos_placed = p.chronos_placed_cnt;
        rec.chronos_unresolved = static_cast<uint8_t>(s.seat_chrono[i].count());
        rec.first_pass_rounds = first_pass_cnt[i];
        rec.max_search_round_span = max_span_by_seat[i];
        out_4[i] = rec;
    }
}

} // namespace

// ---------------- 公共接口：单步决策、多线程评测台与自对弈生成 ----------------

FastMove pick_agent_move(
    const FastState& state,
    uint8_t seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    uint32_t& rng,
    uint8_t* out_round_span
) {
    if (out_round_span) *out_round_span = 0;
    FastMove legals[512];
    int n_leg = get_legal_moves(state, seat, legals, 512);
    if (n_leg <= 0) return FastMove{};
    if (n_leg == 1) return legals[0];

    FastMove setup_mv{};
    if (try_pick_setup_move(state, seat, legals, n_leg, model, cfg, rng, setup_mv)) {
        return setup_mv;
    }
    if (state.phase == PHASE_SETUP) {
        return legals[random_int(rng, n_leg)];
    }

    thread_local std::vector<MacroCandidate> cands;
    generate_macro_candidates(state, seat, legals, n_leg, model, cfg, /*fast_tree_mode=*/false, cands);
    if (cands.empty()) return legals[random_int(rng, n_leg)];
    if (cands.size() == 1) {
        if (cands[0].main_action.kind == MV_PASS || cands[0].main_action.kind == MV_END_TURN) {
            if (cands[0].main_action.kind == MV_PASS) {
                FastMove cleanup{};
                if (try_last_round_cleanup(state, seat, legals, n_leg, cleanup)) return cleanup;
            }
        }
        return cands[0].first_move;
    }

    int chosen_idx = 0;
    int n_sims = sims_for_mode(cfg.mode);
    // 仅在真正有多个主行动分支的行动阶段启动 Gumbel MCTS（单步吸能或过渡子决策直接 1-Turn 精确评估）
    bool use_mcts = (n_sims > 0 && state.phase == PHASE_ACTIONS && state.num_pending == 0 && cands.size() > 1);
    if (use_mcts) {
        RootGumbelResult gr = run_gumbel_root_search(state, seat, cands, model, cfg, n_sims, rng);
        chosen_idx = gr.chosen_cand_idx;
        if (out_round_span) *out_round_span = gr.max_round_span;
    } else {
        float best_q = -1e30f;
        std::vector<int> tied;
        for (int i = 0; i < static_cast<int>(cands.size()); ++i) {
            float q = evaluate_state_relative(cands[i].end_state, seat, model, cfg);
            if (!cfg.is_legacy_nn_base && cands[i].first_move.kind == MV_DECIDE
                && cands[i].first_move.dec_kind == DEC_CHRONO && !(cands[i].first_move.flags & MVF_SKIP) && model.has_place) {
                alignas(32) float f80[80];
                encode_place_exp_80(state, seat, cands[i].first_move, f80);
                q += 0.15f * model.place_net.forward_scalar(f80);
            }
            if (cfg.gumbel_scale > 0.0f) q += 0.15f * cfg.gumbel_scale * sample_gumbel(rng);
            cands[i].q_1turn = q;
            if (q > best_q) best_q = q;
        }
        for (int i = 0; i < static_cast<int>(cands.size()); ++i) {
            if (cands[i].q_1turn >= best_q - 1e-6f) tied.push_back(i);
        }
        chosen_idx = (tied.size() == 1) ? tied[0] : tied[random_int(rng, static_cast<int>(tied.size()))];
    }

    const auto& picked = cands[chosen_idx];
    if (picked.main_action.kind == MV_PASS) {
        FastMove cleanup{};
        if (try_last_round_cleanup(state, seat, legals, n_leg, cleanup)) return cleanup;
    }
    return picked.first_move;
}

bool evaluate_state_vector(
    const FastState& state,
    uint8_t perspective_seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    float out_scores[MAX_PLAYERS],
    float* out_relative_q
) {
    if (!evaluate_state_all_4(state, perspective_seat, model, cfg, out_scores)) return false;
    if (out_relative_q) {
        *out_relative_q = relative_q_from_scores(out_scores, perspective_seat, cfg.opp_weight, state.player_count);
    }
    return true;
}

int pick_agent_moves_ranked(
    const FastState& state,
    uint8_t seat,
    const NeuralModel& model,
    const AgentConfig& cfg,
    uint32_t& rng,
    RankedMove* out_ranked,
    int max_k,
    uint8_t* out_round_span
) {
    if (out_round_span) *out_round_span = 0;
    if (!out_ranked || max_k <= 0) return 0;
    FastMove legals[512];
    int n_leg = get_legal_moves(state, seat, legals, 512);
    if (n_leg <= 0) return 0;
    if (n_leg == 1) {
        out_ranked[0] = {legals[0], 0.0f};
        return 1;
    }

    auto push_unique = [&](int& count, const FastMove& mv, float q) {
        if (count >= max_k) return;
        for (int i = 0; i < count; ++i) {
            if (moves_equal(out_ranked[i].move, mv)) return;
        }
        out_ranked[count++] = {mv, q};
    };

    FastMove setup_mv{};
    if (try_pick_setup_move(state, seat, legals, n_leg, model, cfg, rng, setup_mv)) {
        int cnt = 0;
        push_unique(cnt, setup_mv, 0.0f);
        for (int i = 0; i < n_leg && cnt < max_k; ++i) push_unique(cnt, legals[i], -1.0f);
        return cnt;
    }
    if (state.phase == PHASE_SETUP) {
        int cnt = 0;
        push_unique(cnt, legals[random_int(rng, n_leg)], 0.0f);
        for (int i = 0; i < n_leg && cnt < max_k; ++i) push_unique(cnt, legals[i], -1.0f);
        return cnt;
    }

    thread_local std::vector<MacroCandidate> cands;
    generate_macro_candidates(state, seat, legals, n_leg, model, cfg, /*fast_tree_mode=*/false, cands);
    if (cands.empty()) {
        out_ranked[0] = {legals[random_int(rng, n_leg)], 0.0f};
        return 1;
    }

    auto resolve_first_move = [&](const MacroCandidate& c) -> FastMove {
        if (c.main_action.kind == MV_PASS) {
            FastMove cleanup{};
            if (try_last_round_cleanup(state, seat, legals, n_leg, cleanup)) return cleanup;
        }
        return c.first_move;
    };

    if (cands.size() == 1) {
        float q = evaluate_state_relative(cands[0].end_state, seat, model, cfg);
        out_ranked[0] = {resolve_first_move(cands[0]), q};
        return 1;
    }

    int cnt = 0;
    int n_sims = sims_for_mode(cfg.mode);
    bool use_mcts = (n_sims > 0 && state.phase == PHASE_ACTIONS && state.num_pending == 0 && cands.size() > 1);
    if (use_mcts) {
        RootGumbelResult gr = run_gumbel_root_search(state, seat, cands, model, cfg, n_sims, rng);
        if (out_round_span) *out_round_span = gr.max_round_span;
        for (int i = 0; i < gr.num_ranked && cnt < max_k; ++i) {
            const auto& c = cands[gr.ranked_cand_indices[i]];
            push_unique(cnt, resolve_first_move(c), gr.ranked_q[i]);
        }
    } else {
        for (int i = 0; i < static_cast<int>(cands.size()); ++i) {
            float q = evaluate_state_relative(cands[i].end_state, seat, model, cfg);
            if (!cfg.is_legacy_nn_base && cands[i].first_move.kind == MV_DECIDE
                && cands[i].first_move.dec_kind == DEC_CHRONO && !(cands[i].first_move.flags & MVF_SKIP) && model.has_place) {
                alignas(32) float f80[80];
                encode_place_exp_80(state, seat, cands[i].first_move, f80);
                q += 0.15f * model.place_net.forward_scalar(f80);
            }
            if (cfg.gumbel_scale > 0.0f) q += 0.15f * cfg.gumbel_scale * sample_gumbel(rng);
            cands[i].q_1turn = q;
        }
        std::vector<int> ord(cands.size());
        std::iota(ord.begin(), ord.end(), 0);
        std::stable_sort(ord.begin(), ord.end(), [&](int a, int b) {
            return cands[a].q_1turn > cands[b].q_1turn;
        });
        for (int idx : ord) {
            if (cnt >= max_k) break;
            push_unique(cnt, resolve_first_move(cands[idx]), cands[idx].q_1turn);
        }
    }
    return cnt;
}

int run_arena_schedule(
    const NeuralModel& candidate_model,
    const AgentConfig& candidate_cfg,
    const NeuralModel& baseline_model,
    const AgentConfig& baseline_cfg,
    int num_seeds,
    int seed_offset,
    bool expansion,
    int num_threads,
    SeatRecord* out_records
) {
    init_tables();
    int total_games = num_seeds * 8;
    if (total_games <= 0) return 0;

    int n_workers = std::max(1, std::min(num_threads, total_games));
    std::atomic<int> next_game{0};

    auto worker = [&]() {
        while (true) {
            int g = next_game.fetch_add(1, std::memory_order_relaxed);
            if (g >= total_games) break;

            int s_idx = seed_offset + (g / 8);
            int perm = g % 8; // 0..3: 1A+3B (A 在座位 perm), 4..7: 3A+1B (B 在座位 perm-4)
            uint8_t is_cand[MAX_PLAYERS] = {};
            uint8_t table_type = 1;
            if (perm < 4) {
                table_type = 1;
                is_cand[perm] = 1;
            } else {
                table_type = 3;
                for (int i = 0; i < 4; ++i) is_cand[i] = (i == (perm - 4)) ? 0 : 1;
            }

            std::string seed_str = "arena-seed-" + std::to_string(s_idx);
            FastState st = create_game(4, SETUP_DRAFT_REVERSE_SNAKE, false, true, expansion, seed_str.c_str());
            uint8_t init_order[MAX_PLAYERS];
            std::memcpy(init_order, st.turn_order, MAX_PLAYERS);

            uint32_t prng = seed_from_string((seed_str + "#p" + std::to_string(perm)).c_str());
            uint8_t first_pass_cnt[MAX_PLAYERS] = {};
            uint8_t max_span[MAX_PLAYERS] = {};
            uint8_t last_recorded_pass_round = 0;

            for (int step = 0; step < 2000 && st.phase != PHASE_ENDED; ++step) {
                int seat = acting_seat(st);
                if (seat < 0) break;
                const NeuralModel& mdl = is_cand[seat] ? candidate_model : baseline_model;
                const AgentConfig& acfg = is_cand[seat] ? candidate_cfg : baseline_cfg;

                uint8_t span = 0;
                FastMove mv = pick_agent_move(st, static_cast<uint8_t>(seat), mdl, acfg, prng, &span);
                if (span > max_span[seat]) max_span[seat] = span;

                uint8_t cur_r = st.round;
                apply_move_inplace(st, static_cast<uint8_t>(seat), mv);
                if (cur_r >= 1 && cur_r < LAST_ROUND && st.next_order_len == 1 && last_recorded_pass_round != cur_r) {
                    first_pass_cnt[st.next_order[0]]++;
                    last_recorded_pass_round = cur_r;
                }
            }

            fill_seat_records_from_ended_game(
                st, s_idx, g, is_cand, table_type, init_order, first_pass_cnt, max_span, out_records + g * 4
            );
        }
    };

    std::vector<std::thread> threads;
    threads.reserve(n_workers);
    for (int t = 0; t < n_workers; ++t) threads.emplace_back(worker);
    for (auto& th : threads) th.join();
    return total_games;
}

int run_selfplay_games(
    const NeuralModel& model,
    const AgentConfig& cfg,
    int num_games,
    int seed_offset,
    float expansion_ratio,
    int num_threads,
    SelfPlayOutput& out_buf,
    SeatRecord* optional_records
) {
    init_tables();
    if (num_games <= 0) return 0;

    int n_workers = std::max(1, std::min(num_threads, num_games));
    std::atomic<int> next_game{0};
    std::mutex merge_mtx;

    out_buf.num_val = 0;
    out_buf.num_pri = 0;
    out_buf.num_draft = 0;
    out_buf.num_place = 0;

    struct SnapEntry {
        uint8_t round = 0;
        bool is_round_start = false;
        FastState state{};
        bool has_q_root = false;
        float q_root_4[MAX_PLAYERS] = {};
    };
    struct PriSample {
        int valid_k;
        float feat[8][96];
        float probs[8];
    };
    struct VecSample232 { uint8_t seat; float feat[232]; };
    struct VecSample80  { uint8_t seat; float feat[80]; };

    auto worker = [&]() {
        while (true) {
            int g = next_game.fetch_add(1, std::memory_order_relaxed);
            if (g >= num_games) break;

            int s_idx = seed_offset + g;
            std::string seed_str = "sp-seed-" + std::to_string(s_idx);
            uint32_t prng = seed_from_string((seed_str + "#play").c_str());
            bool is_exp = ((g % 100) < static_cast<int>(std::round(expansion_ratio * 100.0f)));

            FastState st = create_game(4, SETUP_DRAFT_REVERSE_SNAKE, false, true, is_exp, seed_str.c_str());
            uint8_t init_order[MAX_PLAYERS];
            std::memcpy(init_order, st.turn_order, MAX_PLAYERS);

            std::vector<SnapEntry> snaps;
            snaps.reserve(128);
            FastState round_start_states[7]{};
            bool has_round_start[7] = {};

            std::vector<PriSample> game_pri;
            std::vector<VecSample232> game_draft;
            std::vector<VecSample80> game_place;

            uint8_t first_pass_cnt[MAX_PLAYERS] = {};
            uint8_t max_span[MAX_PLAYERS] = {};
            uint8_t last_pass_r = 0;
            int n_sims = sims_for_mode(cfg.mode);

            for (int step = 0; step < 2000 && st.phase != PHASE_ENDED; ++step) {
                int seat_i = acting_seat(st);
                if (seat_i < 0) break;
                uint8_t seat = static_cast<uint8_t>(seat_i);

                if (st.phase == PHASE_ACTIONS && st.round >= 1 && st.round <= 6 && !has_round_start[st.round]) {
                    has_round_start[st.round] = true;
                    round_start_states[st.round] = st;
                    snaps.push_back({st.round, true, st});
                }

                FastMove legals[512];
                int n_leg = get_legal_moves(st, seat, legals, 512);
                if (n_leg == 0) break;

                FastMove chosen{};
                if (n_leg == 1) {
                    chosen = legals[0];
                } else if (st.num_pending > 0 && (st.pending[0].kind == DEC_DRAFT_PICK || st.pending[0].kind == DEC_FUTURIST_SETUP)) {
                    // 轮抽与未来人摆法带 Gumbel 探索并收集 232d 样本
                    float best_s = -1e30f;
                    int best_k = 0;
                    for (int k = 0; k < n_leg; ++k) {
                        alignas(32) float f232[232];
                        encode_draft_exp_232(st, seat, legals[k], f232);
                        float sc = model.has_draft ? model.draft_net.forward_scalar(f232) : 0.0f;
                        if (cfg.gumbel_scale > 0.0f) sc += 0.20f * cfg.gumbel_scale * sample_gumbel(prng);
                        if (sc > best_s) { best_s = sc; best_k = k; }
                    }
                    chosen = legals[best_k];
                    VecSample232 vs{};
                    vs.seat = seat;
                    encode_draft_exp_232(st, seat, chosen, vs.feat);
                    game_draft.push_back(vs);
                } else if (st.num_pending > 0 && (st.pending[0].kind == DEC_INITIAL_WORKSHOP || st.pending[0].kind == DEC_CHRONO)) {
                    float best_s = -1e30f;
                    int best_k = 0;
                    for (int k = 0; k < n_leg; ++k) {
                        float sc = -1e9f;
                        if (!(legals[k].flags & MVF_SKIP)) {
                            alignas(32) float f80[80];
                            encode_place_exp_80(st, seat, legals[k], f80);
                            sc = model.has_place ? model.place_net.forward_scalar(f80) : heuristic_placement_score(f80);
                            if (st.pending[0].kind == DEC_CHRONO) {
                                FastState nxt = apply_move(st, seat, legals[k]);
                                sc = evaluate_state_relative(nxt, seat, model, cfg) + 0.20f * sc;
                            }
                            if (cfg.gumbel_scale > 0.0f) sc += 0.20f * cfg.gumbel_scale * sample_gumbel(prng);
                        }
                        if (sc > best_s) { best_s = sc; best_k = k; }
                    }
                    chosen = legals[best_k];
                    if (!(chosen.flags & MVF_SKIP)) {
                        VecSample80 vs{};
                        vs.seat = seat;
                        encode_place_exp_80(st, seat, chosen, vs.feat);
                        game_place.push_back(vs);
                    }
                } else if (n_sims > 0 && st.phase == PHASE_ACTIONS && st.num_pending == 0) {
                    thread_local std::vector<MacroCandidate> sp_cands;
                    std::vector<MacroCandidate>& cands = sp_cands;
                    generate_macro_candidates(st, seat, legals, n_leg, model, cfg, /*fast_tree_mode=*/false, cands);
                    if (cands.size() > 1) {
                        RootGumbelResult gr = run_gumbel_root_search(st, seat, cands, model, cfg, n_sims, prng);
                        if (gr.max_round_span > max_span[seat]) max_span[seat] = gr.max_round_span;

                        // 仅将根节点 4 人 Gumbel Q_root 附着到当前干净的回合起始快照上（不新增重复快照，避免 mid-turn 分布漂移）
                        if (gr.has_root_q && !st.turn.main_done && !snaps.empty()
                            && snaps.back().state.phase == PHASE_ACTIONS
                            && snaps.back().state.round == st.round
                            && !snaps.back().has_q_root) {
                            snaps.back().has_q_root = true;
                            std::memcpy(snaps.back().q_root_4, gr.root_q_4, sizeof(float) * MAX_PLAYERS);
                        }

                        PriSample ps{};
                        ps.valid_k = gr.num_top;
                        for (int k = 0; k < gr.num_top; ++k) {
                            std::memcpy(ps.feat[k], cands[gr.top_indices[k]].feat_96, sizeof(float) * 96);
                            ps.probs[k] = gr.improved_probs[k];
                        }
                        game_pri.push_back(ps);

                        const auto& picked = cands[gr.chosen_cand_idx];
                        chosen = picked.first_move;
                        if (picked.main_action.kind == MV_PASS) {
                            FastMove cleanup{};
                            if (try_last_round_cleanup(st, seat, legals, n_leg, cleanup)) chosen = cleanup;
                        }
                    } else {
                        chosen = cands.empty() ? legals[0] : cands[0].first_move;
                    }
                } else {
                    uint8_t sp = 0;
                    chosen = pick_agent_move(st, seat, model, cfg, prng, &sp);
                    if (sp > max_span[seat]) max_span[seat] = sp;
                }

                uint8_t cur_r = st.round;
                MoveKind mk = chosen.kind;
                apply_move_inplace(st, seat, chosen);
                if (cur_r >= 1 && cur_r < LAST_ROUND && st.next_order_len == 1 && last_pass_r != cur_r) {
                    first_pass_cnt[st.next_order[0]]++;
                    last_pass_r = cur_r;
                }
                if (mk == MV_END_TURN && st.phase == PHASE_ACTIONS) {
                    snaps.push_back({st.round, false, st});
                }
            }

            if (st.phase != PHASE_ENDED) continue;

            if (optional_records) {
                uint8_t all_cand[4] = {1, 1, 1, 1};
                fill_seat_records_from_ended_game(
                    st, s_idx, g, all_cand, 4, init_order, first_pass_cnt, max_span, optional_records + g * 4
                );
            }

            float table_mean = 0.25f * (
                st.final_scores[0].total + st.final_scores[1].total + st.final_scores[2].total + st.final_scores[3].total
            );

            // 为本局 4 个座位构建 TD(λ=0.85) 多步价值目标 + 5d 拆解 + 10d R+1/R+2 跨轮里程碑
            struct LocalValRow {
                float feat[512];
                float meta[6];
                float bd[5];
                float ms[10];
            };
            std::vector<LocalValRow> local_vals;
            local_vals.reserve(snaps.size() * 2);

            for (uint8_t s_i = 0; s_i < 4; ++s_i) {
                struct SeatSnap {
                    const SnapEntry* sn;
                    float feat[512];
                    int r;
                    float vp;
                    float v_net;
                };
                std::vector<SeatSnap> s_list;
                for (const auto& sn : snaps) {
                    if (sn.state.phase != PHASE_ACTIONS || sn.state.players[s_i].passed) continue;
                    SeatSnap item{};
                    item.sn = &sn;
                    if (!encode_value_512(sn.state, s_i, item.feat, item.r, item.vp)) continue;
                    item.v_net = model.predict_seat_total_vp(item.feat, item.r, item.vp, is_exp, false);
                    s_list.push_back(item);
                }
                if (s_list.empty()) continue;

                const FinalBreakdown& fb = st.final_scores[s_i];
                float final_tot = static_cast<float>(fb.total);
                float g_next = final_tot;
                constexpr float LAMBDA = 0.85f;

                auto safe_q_root = [&](const SnapEntry* sn, float cur_vp_val, float fallback_val) -> float {
                    if (!sn || !sn->has_q_root) return fallback_val;
                    float qv = sn->q_root_4[s_i];
                    if (!std::isfinite(qv)) return fallback_val;
                    float lo = cur_vp_val - 25.0f;
                    float hi = cur_vp_val + 240.0f;
                    return std::max(lo, std::min(hi, qv));
                };

                for (int t = static_cast<int>(s_list.size()) - 1; t >= 0; --t) {
                    const auto& cur_it = s_list[t];
                    float v_boot = (t + 1 < static_cast<int>(s_list.size())) ? s_list[t + 1].v_net : final_tot;
                    float g_now = (t + 1 == static_cast<int>(s_list.size()))
                        ? final_tot
                        : ((1.0f - LAMBDA) * v_boot + LAMBDA * g_next);
                    g_next = g_now;

                    // KataGo 轻度 Q_root 价值蒸馏：80% 真实终局锚定 TD(λ=0.85) + 20% 根节点搜索 Q_root（消除双重自举漂移）
                    float val_target = cur_it.sn->has_q_root
                        ? (0.80f * g_now + 0.20f * safe_q_root(cur_it.sn, cur_it.vp, g_now))
                        : g_now;

                    LocalValRow row{};
                    std::memcpy(row.feat, cur_it.feat, sizeof(float) * 512);
                    float w = (cur_it.sn->is_round_start ? 2.2f : 1.0f) * (is_exp ? 1.5f : 1.0f);
                    row.meta[0] = static_cast<float>(cur_it.r);
                    row.meta[1] = cur_it.vp;
                    row.meta[2] = is_exp ? 1.0f : 0.0f;
                    row.meta[3] = w;
                    row.meta[4] = val_target;
                    row.meta[5] = final_tot;

                    row.bd[0] = (static_cast<float>(fb.game) - cur_it.vp) / 20.0f;
                    row.bd[1] = fb.area / 18.0f;
                    row.bd[2] = fb.science / 24.0f;
                    row.bd[3] = fb.resources / 10.0f;
                    row.bd[4] = fb.chrono / 15.0f;

                    int cur_chr = cur_it.sn->state.seat_chrono[s_i].count();
                    for (int hz = 1; hz <= 2; ++hz) {
                        int tr = cur_it.r + hz;
                        const FastState& fst = (tr <= LAST_ROUND && has_round_start[tr]) ? round_start_states[tr] : st;
                        const FastPlayer& fp = fst.players[s_i];
                        float f_inc = static_cast<float>(compute_income_scalar(fst, s_i) / 25.0);
                        float f_pal = (fp.buildings_left[STRUCT_PALACE] == 0) ? 1.0f : 0.0f;
                        float f_cit = fp.num_city_tiles / 4.0f;
                        float f_inn = fp.num_innovations / 3.0f;
                        int f_chr = fst.seat_chrono[s_i].count();
                        float res_ratio = cur_chr > 0 ? std::max(0.0f, static_cast<float>(cur_chr - f_chr) / cur_chr) : 1.0f;
                        int base_o = (hz - 1) * 5;
                        row.ms[base_o + 0] = f_inc;
                        row.ms[base_o + 1] = f_pal;
                        row.ms[base_o + 2] = f_cit;
                        row.ms[base_o + 3] = f_inn;
                        row.ms[base_o + 4] = res_ratio;
                    }
                    local_vals.push_back(row);
                }
            }

            // 线程安全批量写回共享输出缓冲
            std::lock_guard<std::mutex> lk(merge_mtx);
            for (const auto& rv : local_vals) {
                if (out_buf.num_val >= out_buf.max_val) break;
                int vi = out_buf.num_val++;
                std::memcpy(out_buf.val_feat + static_cast<size_t>(vi) * 512, rv.feat, sizeof(float) * 512);
                std::memcpy(out_buf.val_meta + static_cast<size_t>(vi) * 6, rv.meta, sizeof(float) * 6);
                std::memcpy(out_buf.val_bd + static_cast<size_t>(vi) * 5, rv.bd, sizeof(float) * 5);
                std::memcpy(out_buf.val_ms + static_cast<size_t>(vi) * 10, rv.ms, sizeof(float) * 10);
            }
            for (const auto& ps : game_pri) {
                if (out_buf.num_pri >= out_buf.max_pri) break;
                int pi = out_buf.num_pri++;
                std::memcpy(out_buf.pri_feat + static_cast<size_t>(pi) * 8 * 96, ps.feat, sizeof(float) * 8 * 96);
                std::memcpy(out_buf.pri_probs + static_cast<size_t>(pi) * 8, ps.probs, sizeof(float) * 8);
                out_buf.pri_valid[pi] = ps.valid_k;
            }
            for (const auto& ds : game_draft) {
                if (out_buf.num_draft >= out_buf.max_draft) break;
                int di = out_buf.num_draft++;
                std::memcpy(out_buf.draft_feat + static_cast<size_t>(di) * 232, ds.feat, sizeof(float) * 232);
                float rel = std::max(-2.0f, std::min(2.0f, (st.final_scores[ds.seat].total - table_mean) / 15.0f));
                out_buf.draft_target[di] = rel;
            }
            for (const auto& pls : game_place) {
                if (out_buf.num_place >= out_buf.max_place) break;
                int pli = out_buf.num_place++;
                std::memcpy(out_buf.place_feat + static_cast<size_t>(pli) * 80, pls.feat, sizeof(float) * 80);
                float rel = std::max(-2.0f, std::min(2.0f, (st.final_scores[pls.seat].total - table_mean) / 15.0f));
                out_buf.place_target[pli] = rel;
            }
        }
    };

    std::vector<std::thread> threads;
    threads.reserve(n_workers);
    for (int t = 0; t < n_workers; ++t) threads.emplace_back(worker);
    for (auto& th : threads) th.join();
    return num_games;
}

// ---------------- Step 2A: 多线程全图 81 格动态图多样化离线数据集导出器 ----------------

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
) {
    init_tables();
    if (num_threads <= 0) {
        num_threads = std::max(1, static_cast<int>(std::thread::hardware_concurrency()));
    }
    int n_workers = std::min(num_threads, std::max(1, num_games));
    std::atomic<int> next_game{0};
    std::mutex merge_mtx;

    struct LocalBoardRec {
        HexGraphEncoded enc;
        bool is_round_start = false;
        bool has_q_root = false;
        float q_root_4[MAX_PLAYERS] = {};
        float v_teacher_4[MAX_PLAYERS] = {};
        float meta[MAX_PLAYERS][6] = {};
        float bd[MAX_PLAYERS][5] = {};
        float ms[MAX_PLAYERS][10] = {};
        uint8_t chr_cnt[MAX_PLAYERS] = {};
    };
    struct LocalPriRec {
        int local_board_idx = -1;
        uint8_t seat = 0;
        int valid_k = 0;
        float feat96[8][96] = {};
        int8_t target_hex[8] = {};
        float probs[8] = {};
    };

    auto worker = [&]() {
        thread_local std::vector<MacroCandidate> cands_buf;
        while (true) {
            int g = next_game.fetch_add(1, std::memory_order_relaxed);
            if (g >= num_games) break;

            int s_idx = seed_offset + g;
            std::string seed_str = "hexds-seed-" + std::to_string(s_idx);
            uint32_t prng = seed_from_string((seed_str + "#play").c_str());
            bool is_exp = ((g % 100) < static_cast<int>(std::round(expansion_ratio * 100.0f)));
            bool is_mixed = (((g * 37 + 13) % 100) < static_cast<int>(std::round(mixed_table_ratio * 100.0f)));

            // KataGo Forked Rollout 混桌机制：
            //   - 非混桌局 (r_switch = 1)：全程 4 座均为低噪主力老师，从 R1 起全程采样；
            //   - 混桌局 (r_switch ∈ {2,3,4,5,6})：在 round < r_switch 期间用混桌/高温探索走出多样化非对称真人感残局
            //     （特别是 r_switch=5/6 时由 NN-Base 与高温探索位带入未消时间旅行标记、工具紧缺的高压残局！），
            //     一旦进入 round >= r_switch，4 座全部切回主力老师最优收官并入库，既消除策略混淆又补齐终局 -5/-10VP 消标记罚分因果样本！
            const uint8_t r_switch = is_mixed ? static_cast<uint8_t>(2 + (g % 5)) : 1;

            AgentConfig teacher_play_cfg{};
            teacher_play_cfg.mode = teacher_mode;
            teacher_play_cfg.is_legacy_nn_base = false;
            teacher_play_cfg.opp_weight = 0.28f;
            teacher_play_cfg.gumbel_scale = 0.35f;

            AgentConfig mixed_cfg[MAX_PLAYERS]{};
            const NeuralModel* mixed_mdl[MAX_PLAYERS]{};
            for (int p = 0; p < MAX_PLAYERS; ++p) {
                mixed_mdl[p] = &teacher_model;
                mixed_cfg[p] = teacher_play_cfg;
            }
            if (is_mixed) {
                int leg_seat = (g + 1) % 4;
                int exp_seat = (g + 3) % 4;
                mixed_mdl[leg_seat] = &base_model;
                mixed_cfg[leg_seat].mode = SEARCH_ONE_TURN;
                mixed_cfg[leg_seat].is_legacy_nn_base = true;
                mixed_cfg[leg_seat].opp_weight = 0.0f;
                mixed_cfg[leg_seat].gumbel_scale = 0.0f;

                mixed_cfg[exp_seat].mode = SEARCH_GUMBEL_32;
                mixed_cfg[exp_seat].gumbel_scale = 1.45f;
            }

            FastState st = create_game(4, SETUP_DRAFT_REVERSE_SNAKE, false, true, is_exp, seed_str.c_str());
            FastState round_start_states[7]{};
            bool has_round_start[7] = {};
            std::vector<LocalBoardRec> boards;
            boards.reserve(96);
            std::vector<LocalPriRec> pris;
            pris.reserve(80);

            AgentConfig eval_cfg{};
            eval_cfg.mode = SEARCH_ONE_TURN;
            eval_cfg.is_legacy_nn_base = false;
            eval_cfg.opp_weight = 0.28f;

            auto push_board_snap = [&](const FastState& snap_s, bool is_rs) -> int {
                LocalBoardRec rec{};
                if (!encode_hex_graph_state(snap_s, base_model, rec.enc)) return -1;
                rec.is_round_start = is_rs;
                evaluate_state_all_4(snap_s, 0, teacher_model, eval_cfg, rec.v_teacher_4);
                for (int p = 0; p < 4; ++p) rec.chr_cnt[p] = static_cast<uint8_t>(snap_s.seat_chrono[p].count());
                int idx = static_cast<int>(boards.size());
                boards.push_back(std::move(rec));
                return idx;
            };

            int turn_counter = 0;
            for (int step = 0; step < 2000 && st.phase != PHASE_ENDED; ++step) {
                int seat_i = acting_seat(st);
                if (seat_i < 0) break;
                uint8_t seat = static_cast<uint8_t>(seat_i);

                const bool record_active = (st.round >= r_switch);
                if (st.phase == PHASE_ACTIONS && st.round >= 1 && st.round <= 6 && !has_round_start[st.round]) {
                    has_round_start[st.round] = true;
                    round_start_states[st.round] = st;
                    if (record_active) push_board_snap(st, true);
                }

                FastMove legals[512];
                int n_leg = get_legal_moves(st, seat, legals, 512);
                if (n_leg == 0) break;

                FastMove chosen{};
                const bool use_teacher_now = (!is_mixed) || (st.round >= r_switch);
                const AgentConfig& scfg = use_teacher_now ? teacher_play_cfg : mixed_cfg[seat];
                const NeuralModel& smdl = use_teacher_now ? teacher_model : *mixed_mdl[seat];
                int n_sims = sims_for_mode(scfg.mode);

                if (n_leg == 1) {
                    chosen = legals[0];
                } else if (st.phase == PHASE_ACTIONS && st.num_pending == 0 && !st.turn.main_done && n_sims > 0) {
                    generate_macro_candidates(st, seat, legals, n_leg, smdl, scfg, /*fast_tree_mode=*/false, cands_buf);
                    if (cands_buf.size() > 1) {
                        RootGumbelResult gr = run_gumbel_root_search(st, seat, cands_buf, smdl, scfg, n_sims, prng);
                        // R5/R6 场上存在未消时间旅行标记时加密到每 2 个主回合采样 1 次（其余每 3 个主回合），强化消标记临界决策监督
                        bool any_chr_late = false;
                        if (st.round >= 5) {
                            for (int cp = 0; cp < 4; ++cp) {
                                if (st.seat_chrono[cp].any()) { any_chr_late = true; break; }
                            }
                        }
                        const int sample_stride = any_chr_late ? 2 : 3;
                        bool keep_this = record_active && (
                            (!boards.empty() && boards.back().is_round_start && !boards.back().has_q_root
                             && boards.back().enc.round == st.round)
                            || (turn_counter % sample_stride == 0)
                        );
                        int b_idx = -1;
                        if (keep_this) {
                            if (!boards.empty() && boards.back().is_round_start && !boards.back().has_q_root
                                && boards.back().enc.round == st.round) {
                                b_idx = static_cast<int>(boards.size()) - 1;
                            } else {
                                b_idx = push_board_snap(st, false);
                            }
                            if (b_idx >= 0 && gr.has_root_q) {
                                boards[b_idx].has_q_root = true;
                                std::memcpy(boards[b_idx].q_root_4, gr.root_q_4, sizeof(float) * MAX_PLAYERS);
                            }
                            if (b_idx >= 0 && gr.num_top >= 2) {
                                LocalPriRec pr{};
                                pr.local_board_idx = b_idx;
                                pr.seat = seat;
                                pr.valid_k = gr.num_top;
                                for (int k = 0; k < gr.num_top; ++k) {
                                    int ci = gr.top_indices[k];
                                    std::memcpy(pr.feat96[k], cands_buf[ci].feat_96, sizeof(float) * 96);
                                    pr.target_hex[k] = static_cast<int8_t>(extract_move_target_hex(cands_buf[ci].main_action));
                                    pr.probs[k] = gr.improved_probs[k];
                                }
                                pris.push_back(pr);
                            }
                        }
                        const auto& picked = cands_buf[gr.chosen_cand_idx];
                        chosen = picked.first_move;
                        if (picked.main_action.kind == MV_PASS) {
                            FastMove cleanup{};
                            if (try_last_round_cleanup(st, seat, legals, n_leg, cleanup)) chosen = cleanup;
                        }
                    } else {
                        chosen = cands_buf.empty() ? legals[0] : cands_buf[0].first_move;
                    }
                } else {
                    chosen = pick_agent_move(st, seat, smdl, scfg, prng, nullptr);
                }

                MoveKind mk = chosen.kind;
                apply_move_inplace(st, seat, chosen);
                if (mk == MV_END_TURN && st.phase == PHASE_ACTIONS) {
                    turn_counter++;
                }
            }

            if (st.phase != PHASE_ENDED || boards.empty()) continue;

            // 为 4 个座位计算真实终局锚定 TD(λ=0.85) + 25% 无偏 Q_root 混合目标、5d 拆解与 10d 跨轮里程碑
            constexpr float LAMBDA = 0.85f;
            const int B = static_cast<int>(boards.size());
            for (int p = 0; p < 4; ++p) {
                const FinalBreakdown& fb = st.final_scores[p];
                float final_tot = static_cast<float>(fb.total);
                float g_next = final_tot;
                for (int t = B - 1; t >= 0; --t) {
                    auto& br = boards[t];
                    float v_boot = (t + 1 < B) ? boards[t + 1].v_teacher_4[p] : final_tot;
                    float g_now = (t + 1 == B) ? final_tot : ((1.0f - LAMBDA) * v_boot + LAMBDA * g_next);
                    g_next = g_now;

                    float val_tgt = g_now;
                    if (br.has_q_root && std::isfinite(br.q_root_4[p])) {
                        float qv = std::max(br.enc.cur_vp[p] - 25.0f, std::min(br.enc.cur_vp[p] + 240.0f, br.q_root_4[p]));
                        val_tgt = 0.75f * g_now + 0.25f * qv;
                    }
                    float w = (br.is_round_start ? 2.0f : 1.0f) * (is_exp ? 1.3f : 1.0f);
                    br.meta[p][0] = static_cast<float>(br.enc.round);
                    br.meta[p][1] = br.enc.cur_vp[p];
                    br.meta[p][2] = is_exp ? 1.0f : 0.0f;
                    br.meta[p][3] = w;
                    br.meta[p][4] = val_tgt;
                    br.meta[p][5] = final_tot;

                    br.bd[p][0] = (static_cast<float>(fb.game) - br.enc.cur_vp[p]) / 20.0f;
                    br.bd[p][1] = fb.area / 18.0f;
                    br.bd[p][2] = fb.science / 24.0f;
                    br.bd[p][3] = fb.resources / 10.0f;
                    br.bd[p][4] = fb.chrono / 15.0f;

                    int cur_chr = br.chr_cnt[p];
                    for (int hz = 1; hz <= 2; ++hz) {
                        int tr = br.enc.round + hz;
                        const FastState& fst = (tr <= LAST_ROUND && has_round_start[tr]) ? round_start_states[tr] : st;
                        const FastPlayer& fp = fst.players[p];
                        int f_chr = fst.seat_chrono[p].count();
                        float res_ratio = cur_chr > 0 ? std::max(0.0f, static_cast<float>(cur_chr - f_chr) / cur_chr) : 1.0f;
                        int bo = (hz - 1) * 5;
                        br.ms[p][bo + 0] = static_cast<float>(compute_income_scalar(fst, static_cast<uint8_t>(p)) / 25.0);
                        br.ms[p][bo + 1] = (fp.buildings_left[STRUCT_PALACE] == 0) ? 1.0f : 0.0f;
                        br.ms[p][bo + 2] = fp.num_city_tiles / 4.0f;
                        br.ms[p][bo + 3] = fp.num_innovations / 3.0f;
                        br.ms[p][bo + 4] = res_ratio;
                    }
                }
            }

            // 线程安全批量写回共享输出缓冲
            std::lock_guard<std::mutex> lk(merge_mtx);
            int base_bi = out_buf.num_boards;
            int write_b = std::min(B, out_buf.max_boards - base_bi);
            for (int t = 0; t < write_b; ++t) {
                int gi = out_buf.num_boards++;
                const auto& br = boards[t];
                std::memcpy(out_buf.hex_feat + static_cast<size_t>(gi) * NUM_LAND * HEX_NODE_DIM, br.enc.hex_feat, sizeof(br.enc.hex_feat));
                uint64_t* db = out_buf.dyn_bits + static_cast<size_t>(gi) * 2 * NUM_LAND * 2;
                for (int ch = 0; ch < 2; ++ch) {
                    for (int h = 0; h < NUM_LAND; ++h) {
                        db[(ch * NUM_LAND + h) * 2 + 0] = br.enc.dyn_adj[ch][h].lo;
                        db[(ch * NUM_LAND + h) * 2 + 1] = br.enc.dyn_adj[ch][h].hi;
                    }
                }
                std::memcpy(out_buf.player_feat + static_cast<size_t>(gi) * MAX_PLAYERS * HEX_PLAYER_DIM, br.enc.player_feat, sizeof(br.enc.player_feat));
                std::memcpy(out_buf.global_feat + static_cast<size_t>(gi) * HEX_GLOBAL_DIM, br.enc.global_feat, sizeof(br.enc.global_feat));
                std::memcpy(out_buf.td_base_v + static_cast<size_t>(gi) * MAX_PLAYERS, br.enc.td_base_v, sizeof(br.enc.td_base_v));
                std::memcpy(out_buf.td_base_h + static_cast<size_t>(gi) * MAX_PLAYERS * HEX_TD_HID_DIM, br.enc.td_base_h, sizeof(br.enc.td_base_h));
                std::memcpy(out_buf.seat_meta + static_cast<size_t>(gi) * MAX_PLAYERS * 6, br.meta, sizeof(br.meta));
                std::memcpy(out_buf.seat_bd + static_cast<size_t>(gi) * MAX_PLAYERS * 5, br.bd, sizeof(br.bd));
                std::memcpy(out_buf.seat_ms + static_cast<size_t>(gi) * MAX_PLAYERS * 10, br.ms, sizeof(br.ms));
            }
            for (const auto& pr : pris) {
                if (pr.local_board_idx < 0 || pr.local_board_idx >= write_b) continue;
                if (out_buf.num_pri >= out_buf.max_pri) break;
                int pi = out_buf.num_pri++;
                out_buf.pri_board_idx[pi] = base_bi + pr.local_board_idx;
                out_buf.pri_seat[pi] = pr.seat;
                std::memcpy(out_buf.pri_feat96 + static_cast<size_t>(pi) * 8 * 96, pr.feat96, sizeof(pr.feat96));
                std::memcpy(out_buf.pri_target_hex + static_cast<size_t>(pi) * 8, pr.target_hex, sizeof(pr.target_hex));
                std::memcpy(out_buf.pri_probs + static_cast<size_t>(pi) * 8, pr.probs, sizeof(pr.probs));
                out_buf.pri_valid[pi] = pr.valid_k;
            }
        }
    };

    std::vector<std::thread> threads;
    threads.reserve(n_workers);
    for (int t = 0; t < n_workers; ++t) threads.emplace_back(worker);
    for (auto& th : threads) th.join();
    return num_games;
}

} // namespace aoi
