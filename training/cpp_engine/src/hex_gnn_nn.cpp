// AOIW-v2 全图 81 格多关系 Hex-GNN + 4 人 Cross-Attention 的 C++20 AVX2/FMA 极速推理引擎
// 严格遵循两条低延迟准则：
//   1. 一盘一算、4 座联出 (Board-Once 4-Seat Joint Head)：单盘面只跑 1 次 GNN + Attention，同时输出 4 家终局总分；
//   2. 父节点嵌入缓存 (HexBoardCache)：缓存 [81, 80] 格子嵌入与 [4, 192] 玩家 token，供候选动作 O(1) 空间先验复用。
#include "../include/aoi_hex_gnn.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>

#if defined(__AVX2__)
#include <immintrin.h>
#endif

namespace aoi {

namespace {

inline float hsum256_ps(
#if defined(__AVX2__)
    __m256 v
#else
    float v
#endif
) noexcept {
#if defined(__AVX2__)
    __m128 lo = _mm256_castps256_ps128(v);
    __m128 hi = _mm256_extractf128_ps(v, 1);
    __m128 s4 = _mm_add_ps(lo, hi);
    __m128 sh = _mm_movehdup_ps(s4);
    __m128 s2 = _mm_add_ps(s4, sh);
    sh = _mm_movehl_ps(sh, s2);
    s2 = _mm_add_ss(s2, sh);
    return _mm_cvtss_f32(s2);
#else
    return v;
#endif
}

inline float dot_f32_hex(const float* __restrict a, const float* __restrict b, int n) noexcept {
    int i = 0;
#if defined(__AVX2__)
    __m256 acc0 = _mm256_setzero_ps();
    __m256 acc1 = _mm256_setzero_ps();
    for (; i + 16 <= n; i += 16) {
        __m256 va0 = _mm256_loadu_ps(a + i);
        __m256 vb0 = _mm256_loadu_ps(b + i);
        __m256 va1 = _mm256_loadu_ps(a + i + 8);
        __m256 vb1 = _mm256_loadu_ps(b + i + 8);
#if defined(__FMA__)
        acc0 = _mm256_fmadd_ps(va0, vb0, acc0);
        acc1 = _mm256_fmadd_ps(va1, vb1, acc1);
#else
        acc0 = _mm256_add_ps(acc0, _mm256_mul_ps(va0, vb0));
        acc1 = _mm256_add_ps(acc1, _mm256_mul_ps(va1, vb1));
#endif
    }
    acc0 = _mm256_add_ps(acc0, acc1);
    for (; i + 8 <= n; i += 8) {
        __m256 va = _mm256_loadu_ps(a + i);
        __m256 vb = _mm256_loadu_ps(b + i);
#if defined(__FMA__)
        acc0 = _mm256_fmadd_ps(va, vb, acc0);
#else
        acc0 = _mm256_add_ps(acc0, _mm256_mul_ps(va, vb));
#endif
    }
    float total = hsum256_ps(acc0);
#else
    float s0 = 0.0f, s1 = 0.0f, s2 = 0.0f, s3 = 0.0f;
    for (; i + 4 <= n; i += 4) {
        s0 += a[i] * b[i];
        s1 += a[i + 1] * b[i + 1];
        s2 += a[i + 2] * b[i + 2];
        s3 += a[i + 3] * b[i + 3];
    }
    float total = (s0 + s1) + (s2 + s3);
#endif
    for (; i < n; ++i) total += a[i] * b[i];
    return total;
}

// 4 行复用权重寄存器的批量线性层：Out[M, N] = X[M, K] @ W[N, K]^T + bias[N]
void linear_batch_f32(
    const LinearWeights& fc,
    int M,
    const float* __restrict X,
    float* __restrict Out
) noexcept {
    const int N = fc.out_dim;
    const int K = fc.in_dim;
    const float* W = fc.weight.data();
    const float* B = fc.bias.data();

    int m = 0;
#if defined(__AVX2__)
    for (; m + 4 <= M; m += 4) {
        const float* x0 = X + (m + 0) * K;
        const float* x1 = X + (m + 1) * K;
        const float* x2 = X + (m + 2) * K;
        const float* x3 = X + (m + 3) * K;
        float* o0 = Out + (m + 0) * N;
        float* o1 = Out + (m + 1) * N;
        float* o2 = Out + (m + 2) * N;
        float* o3 = Out + (m + 3) * N;

        for (int n = 0; n < N; ++n) {
            const float* wn = W + n * K;
            __m256 a0 = _mm256_setzero_ps();
            __m256 a1 = _mm256_setzero_ps();
            __m256 a2 = _mm256_setzero_ps();
            __m256 a3 = _mm256_setzero_ps();
            int k = 0;
            for (; k + 8 <= K; k += 8) {
                __m256 vw = _mm256_loadu_ps(wn + k);
#if defined(__FMA__)
                a0 = _mm256_fmadd_ps(_mm256_loadu_ps(x0 + k), vw, a0);
                a1 = _mm256_fmadd_ps(_mm256_loadu_ps(x1 + k), vw, a1);
                a2 = _mm256_fmadd_ps(_mm256_loadu_ps(x2 + k), vw, a2);
                a3 = _mm256_fmadd_ps(_mm256_loadu_ps(x3 + k), vw, a3);
#else
                a0 = _mm256_add_ps(a0, _mm256_mul_ps(_mm256_loadu_ps(x0 + k), vw));
                a1 = _mm256_add_ps(a1, _mm256_mul_ps(_mm256_loadu_ps(x1 + k), vw));
                a2 = _mm256_add_ps(a2, _mm256_mul_ps(_mm256_loadu_ps(x2 + k), vw));
                a3 = _mm256_add_ps(a3, _mm256_mul_ps(_mm256_loadu_ps(x3 + k), vw));
#endif
            }
            float s0 = B[n] + hsum256_ps(a0);
            float s1 = B[n] + hsum256_ps(a1);
            float s2 = B[n] + hsum256_ps(a2);
            float s3 = B[n] + hsum256_ps(a3);
            for (; k < K; ++k) {
                float wv = wn[k];
                s0 += x0[k] * wv;
                s1 += x1[k] * wv;
                s2 += x2[k] * wv;
                s3 += x3[k] * wv;
            }
            o0[n] = s0;
            o1[n] = s1;
            o2[n] = s2;
            o3[n] = s3;
        }
    }
#endif
    for (; m < M; ++m) {
        const float* xm = X + m * K;
        float* om = Out + m * N;
        for (int n = 0; n < N; ++n) {
            om[n] = B[n] + dot_f32_hex(W + n * K, xm, K);
        }
    }
}

inline void layernorm_row(const LayerNormWeights& ln, const float* __restrict in, float* __restrict out, bool apply_silu) noexcept {
    const int d = ln.dim;
    float sum = 0.0f;
    for (int i = 0; i < d; ++i) sum += in[i];
    float mean = sum / static_cast<float>(d);
    float vsum = 0.0f;
    for (int i = 0; i < d; ++i) {
        float diff = in[i] - mean;
        vsum += diff * diff;
    }
    float inv_std = 1.0f / std::sqrt(vsum / static_cast<float>(d) + ln.eps);
    const float* gw = ln.weight.data();
    const float* gb = ln.bias.data();
    if (apply_silu) {
        for (int i = 0; i < d; ++i) {
            float v = (in[i] - mean) * inv_std * gw[i] + gb[i];
            out[i] = v / (1.0f + std::exp(-v));
        }
    } else {
        for (int i = 0; i < d; ++i) {
            out[i] = (in[i] - mean) * inv_std * gw[i] + gb[i];
        }
    }
}

inline void silu_inplace_vec(float* __restrict x, int n) noexcept {
    for (int i = 0; i < n; ++i) {
        float v = x[i];
        x[i] = v / (1.0f + std::exp(-v));
    }
}

// 稀疏邻接聚合：dst[u, 0..D-1] = mean_{v in adj[u]} H[v, 0..D-1]（SIMD 向量累加）
inline void aggregate_adj_channel(
    const Bit81 adj[NUM_LAND],
    const float* __restrict H,
    int D,
    float* __restrict dst_cat,
    int cat_stride,
    int ch_offset
) noexcept {
    for (int u = 0; u < NUM_LAND; ++u) {
        float* dst = dst_cat + u * cat_stride + ch_offset;
        Bit81 nb = adj[u];
        if (nb.empty()) {
            std::memset(dst, 0, sizeof(float) * D);
            continue;
        }
        int deg = 0;
        std::memset(dst, 0, sizeof(float) * D);
        while (nb.any()) {
            int v = nb.pop_lsb();
            const float* hv = H + v * D;
            int d = 0;
#if defined(__AVX2__)
            for (; d + 8 <= D; d += 8) {
                __m256 va = _mm256_loadu_ps(dst + d);
                __m256 vb = _mm256_loadu_ps(hv + d);
                _mm256_storeu_ps(dst + d, _mm256_add_ps(va, vb));
            }
#endif
            for (; d < D; ++d) dst[d] += hv[d];
            deg++;
        }
        float inv_deg = 1.0f / static_cast<float>(deg);
        int d = 0;
#if defined(__AVX2__)
        __m256 vscale = _mm256_set1_ps(inv_deg);
        for (; d + 8 <= D; d += 8) {
            _mm256_storeu_ps(dst + d, _mm256_mul_ps(_mm256_loadu_ps(dst + d), vscale));
        }
#endif
        for (; d < D; ++d) dst[d] *= inv_deg;
    }
}

} // namespace

void HexGnnModel::forward_board(
    const HexGraphEncoded& enc,
    float out_scores_4[MAX_PLAYERS],
    HexBoardCache* out_cache
) const noexcept {
    if (!loaded || !enc.valid) {
        for (int s = 0; s < MAX_PLAYERS; ++s) out_scores_4[s] = enc.td_base_v[s];
        if (out_cache) out_cache->valid = false;
        return;
    }

    // 1. Hex Stem: [81, 40] -> [81, 80] (LN + SiLU)
    alignas(32) float H[NUM_LAND * HEX_GNN_DIM];
    linear_batch_f32(hex_stem_fc, NUM_LAND, enc.hex_feat, H);
    for (int u = 0; u < NUM_LAND; ++u) {
        layernorm_row(hex_stem_ln, H + u * HEX_GNN_DIM, H + u * HEX_GNN_DIM, true);
    }

    // 2. 5 层多关系残差 Hex-GNN（4 类边通道：静态陆地邻接 + 静态可建桥河道 + 动态已建桥 + 动态实时航行跨河）
    constexpr int CAT_DIM = 5 * HEX_GNN_DIM; // 400
    alignas(32) float cat_buf[NUM_LAND * CAT_DIM];
    alignas(32) float msg_out[NUM_LAND * HEX_GNN_DIM];
    alignas(32) float ffn_mid[NUM_LAND * HEX_GNN_FFN_DIM];
    alignas(32) float ffn_out[NUM_LAND * HEX_GNN_DIM];

    for (int l = 0; l < HEX_GNN_LAYERS; ++l) {
        const auto& blk = gnn_blocks[l];
        for (int u = 0; u < NUM_LAND; ++u) {
            std::memcpy(cat_buf + u * CAT_DIM, H + u * HEX_GNN_DIM, sizeof(float) * HEX_GNN_DIM);
        }
        aggregate_adj_channel(G_TOPO.adj_land, H, HEX_GNN_DIM, cat_buf, CAT_DIM, 1 * HEX_GNN_DIM);
        aggregate_adj_channel(G_TOPO.bridge_river_adj, H, HEX_GNN_DIM, cat_buf, CAT_DIM, 2 * HEX_GNN_DIM);
        aggregate_adj_channel(enc.dyn_adj[0], H, HEX_GNN_DIM, cat_buf, CAT_DIM, 3 * HEX_GNN_DIM);
        aggregate_adj_channel(enc.dyn_adj[1], H, HEX_GNN_DIM, cat_buf, CAT_DIM, 4 * HEX_GNN_DIM);

        linear_batch_f32(blk.msg_fc, NUM_LAND, cat_buf, msg_out);
        for (int u = 0; u < NUM_LAND; ++u) {
            layernorm_row(blk.msg_ln, msg_out + u * HEX_GNN_DIM, msg_out + u * HEX_GNN_DIM, true);
            float* hu = H + u * HEX_GNN_DIM;
            const float* mu = msg_out + u * HEX_GNN_DIM;
            for (int d = 0; d < HEX_GNN_DIM; ++d) hu[d] += mu[d];
        }

        linear_batch_f32(blk.ffn_fc1, NUM_LAND, H, ffn_mid);
        silu_inplace_vec(ffn_mid, NUM_LAND * HEX_GNN_FFN_DIM);
        linear_batch_f32(blk.ffn_fc2, NUM_LAND, ffn_mid, ffn_out);
        for (int u = 0; u < NUM_LAND; ++u) {
            float* hu = H + u * HEX_GNN_DIM;
            const float* fu = ffn_out + u * HEX_GNN_DIM;
            for (int d = 0; d < HEX_GNN_DIM; ++d) hu[d] += fu[d];
            layernorm_row(blk.ffn_ln, hu, hu, false);
        }
    }

    // 3. 按 4 个座位空间池化：[own_mean(80), reach_max(80), global_mean(80)] + player(144) + global(64) + td_h(224) = 672
    alignas(32) float global_mean[HEX_GNN_DIM];
    std::memset(global_mean, 0, sizeof(global_mean));
    for (int u = 0; u < NUM_LAND; ++u) {
        const float* hu = H + u * HEX_GNN_DIM;
        for (int d = 0; d < HEX_GNN_DIM; ++d) global_mean[d] += hu[d];
    }
    const float inv_81 = 1.0f / static_cast<float>(NUM_LAND);
    for (int d = 0; d < HEX_GNN_DIM; ++d) global_mean[d] *= inv_81;

    alignas(32) float tok_in[MAX_PLAYERS * HEX_TOKEN_IN_DIM];
    for (int s = 0; s < MAX_PLAYERS; ++s) {
        float* dst = tok_in + s * HEX_TOKEN_IN_DIM;
        float* own_m = dst;
        float* reach_mx = dst + HEX_GNN_DIM;
        float* glb_m = dst + 2 * HEX_GNN_DIM;

        std::memset(own_m, 0, sizeof(float) * HEX_GNN_DIM);
        int own_cnt = 0;
        int reach_cnt = 0;
        for (int d = 0; d < HEX_GNN_DIM; ++d) reach_mx[d] = -1e30f;

        for (int u = 0; u < NUM_LAND; ++u) {
            const float* hf = enc.hex_feat + u * HEX_NODE_DIM;
            const float* hu = H + u * HEX_GNN_DIM;
            if (hf[15 + s] > 0.5f) {
                for (int d = 0; d < HEX_GNN_DIM; ++d) own_m[d] += hu[d];
                own_cnt++;
            }
            if (hf[34 + s] > 0.5f) {
                for (int d = 0; d < HEX_GNN_DIM; ++d) {
                    if (hu[d] > reach_mx[d]) reach_mx[d] = hu[d];
                }
                reach_cnt++;
            }
        }
        if (own_cnt > 0) {
            float inv_o = 1.0f / static_cast<float>(own_cnt);
            for (int d = 0; d < HEX_GNN_DIM; ++d) own_m[d] *= inv_o;
        }
        if (reach_cnt == 0) {
            std::memset(reach_mx, 0, sizeof(float) * HEX_GNN_DIM);
        }
        std::memcpy(glb_m, global_mean, sizeof(float) * HEX_GNN_DIM);
        std::memcpy(dst + HEX_POOL_DIM, enc.player_feat + s * HEX_PLAYER_DIM, sizeof(float) * HEX_PLAYER_DIM);
        std::memcpy(dst + HEX_POOL_DIM + HEX_PLAYER_DIM, enc.global_feat, sizeof(float) * HEX_GLOBAL_DIM);
        std::memcpy(dst + HEX_POOL_DIM + HEX_PLAYER_DIM + HEX_GLOBAL_DIM, enc.td_base_h + s * HEX_TD_HID_DIM, sizeof(float) * HEX_TD_HID_DIM);
    }

    // 4. 4 人 Token Stem + 3 层 Pre-LN Multi-Head Cross-Attention (4 heads x 48 = 192)
    alignas(32) float X[MAX_PLAYERS * HEX_ATTN_DIM];
    linear_batch_f32(tok_stem_fc, MAX_PLAYERS, tok_in, X);
    for (int s = 0; s < MAX_PLAYERS; ++s) {
        layernorm_row(tok_stem_ln, X + s * HEX_ATTN_DIM, X + s * HEX_ATTN_DIM, true);
    }

    constexpr int HEAD_DIM = HEX_ATTN_DIM / HEX_ATTN_HEADS; // 48
    const float inv_sqrt_hd = 1.0f / std::sqrt(static_cast<float>(HEAD_DIM));
    alignas(32) float xn[MAX_PLAYERS * HEX_ATTN_DIM];
    alignas(32) float qkv[MAX_PLAYERS * 3 * HEX_ATTN_DIM];
    alignas(32) float attn_ctx[MAX_PLAYERS * HEX_ATTN_DIM];
    alignas(32) float attn_out[MAX_PLAYERS * HEX_ATTN_DIM];
    alignas(32) float p_ffn_mid[MAX_PLAYERS * HEX_ATTN_FFN_DIM];
    alignas(32) float p_ffn_out[MAX_PLAYERS * HEX_ATTN_DIM];

    for (int l = 0; l < HEX_ATTN_LAYERS; ++l) {
        const auto& ab = attn_blocks[l];
        for (int s = 0; s < MAX_PLAYERS; ++s) {
            layernorm_row(ab.ln1, X + s * HEX_ATTN_DIM, xn + s * HEX_ATTN_DIM, false);
        }
        linear_batch_f32(ab.qkv_fc, MAX_PLAYERS, xn, qkv);

        for (int hd = 0; hd < HEX_ATTN_HEADS; ++hd) {
            int ho = hd * HEAD_DIM;
            for (int i = 0; i < MAX_PLAYERS; ++i) {
                const float* qi = qkv + i * (3 * HEX_ATTN_DIM) + ho;
                float logits[MAX_PLAYERS];
                float max_l = -1e30f;
                for (int j = 0; j < MAX_PLAYERS; ++j) {
                    const float* kj = qkv + j * (3 * HEX_ATTN_DIM) + HEX_ATTN_DIM + ho;
                    float sc = dot_f32_hex(qi, kj, HEAD_DIM) * inv_sqrt_hd;
                    logits[j] = sc;
                    if (sc > max_l) max_l = sc;
                }
                float w[MAX_PLAYERS];
                float wsum = 0.0f;
                for (int j = 0; j < MAX_PLAYERS; ++j) {
                    w[j] = std::exp(logits[j] - max_l);
                    wsum += w[j];
                }
                float inv_ws = 1.0f / std::max(1e-8f, wsum);
                for (int j = 0; j < MAX_PLAYERS; ++j) w[j] *= inv_ws;

                float* oi = attn_ctx + i * HEX_ATTN_DIM + ho;
                std::memset(oi, 0, sizeof(float) * HEAD_DIM);
                for (int j = 0; j < MAX_PLAYERS; ++j) {
                    const float* vj = qkv + j * (3 * HEX_ATTN_DIM) + 2 * HEX_ATTN_DIM + ho;
                    float wj = w[j];
                    for (int d = 0; d < HEAD_DIM; ++d) oi[d] += wj * vj[d];
                }
            }
        }
        linear_batch_f32(ab.out_fc, MAX_PLAYERS, attn_ctx, attn_out);
        for (int i = 0; i < MAX_PLAYERS * HEX_ATTN_DIM; ++i) X[i] += attn_out[i];

        for (int s = 0; s < MAX_PLAYERS; ++s) {
            layernorm_row(ab.ln2, X + s * HEX_ATTN_DIM, xn + s * HEX_ATTN_DIM, false);
        }
        linear_batch_f32(ab.ffn_fc1, MAX_PLAYERS, xn, p_ffn_mid);
        silu_inplace_vec(p_ffn_mid, MAX_PLAYERS * HEX_ATTN_FFN_DIM);
        linear_batch_f32(ab.ffn_fc2, MAX_PLAYERS, p_ffn_mid, p_ffn_out);
        for (int i = 0; i < MAX_PLAYERS * HEX_ATTN_DIM; ++i) X[i] += p_ffn_out[i];
    }

    alignas(32) float P[MAX_PLAYERS * HEX_ATTN_DIM];
    for (int s = 0; s < MAX_PLAYERS; ++s) {
        layernorm_row(tok_final_ln, X + s * HEX_ATTN_DIM, P + s * HEX_ATTN_DIM, false);
    }

    // 5. 共享 4 座联合价值残差头：192 -> 64 (LN+SiLU) -> 1，叠加冻结 td50+td52
    alignas(32) float vh[MAX_PLAYERS * HEX_VAL_HEAD_HID];
    alignas(32) float vraw[MAX_PLAYERS];
    linear_batch_f32(val_fc0, MAX_PLAYERS, P, vh);
    for (int s = 0; s < MAX_PLAYERS; ++s) {
        layernorm_row(val_ln0, vh + s * HEX_VAL_HEAD_HID, vh + s * HEX_VAL_HEAD_HID, true);
    }
    linear_batch_f32(val_head, MAX_PLAYERS, vh, vraw);

    float gate = enc.is_expansion ? res_scale_exp : res_gate_base;
    const bool is_r6 = (enc.global_feat[5] > 0.5f);
    for (int s = 0; s < MAX_PLAYERS; ++s) {
        // 第 6 轮已 Pass 座位的 td_base_v 已是精确终局总分 compute_final_scores，严禁再叠加残差诱导 R6 提前空过！
        const bool r6_passed = is_r6 && (enc.player_feat[s * HEX_PLAYER_DIM + 28] > 0.5f);
        if (r6_passed) {
            out_scores_4[s] = enc.td_base_v[s];
        } else {
            float delta_vp = 65.0f * std::tanh((20.0f * vraw[s]) / 65.0f);
            out_scores_4[s] = enc.td_base_v[s] + gate * delta_vp;
        }
    }

    // 6. 可选写入父节点缓存（供 MCTS 候选动作 O(1) 空间先验查表！）
    if (out_cache) {
        out_cache->valid = true;
        std::memcpy(out_cache->hex_emb, H, sizeof(H));
        std::memcpy(out_cache->player_tok, P, sizeof(P));
        std::memcpy(out_cache->scores_4, out_scores_4, sizeof(float) * MAX_PLAYERS);
    }
}

float HexGnnModel::predict_spatial_prior(
    const HexBoardCache& cache,
    uint8_t seat,
    const float* feat96,
    int target_hex
) const noexcept {
    if (!loaded || !has_spatial_prior || !cache.valid || seat >= MAX_PLAYERS) return 0.0f;

    alignas(32) float p_proj[HEX_PRIOR_PPROJ_DIM];
    const float* ps = cache.player_tok + seat * HEX_ATTN_DIM;
    for (int r = 0; r < HEX_PRIOR_PPROJ_DIM; ++r) {
        p_proj[r] = sp_pproj_fc.bias[r] + dot_f32_hex(sp_pproj_fc.weight.data() + r * HEX_ATTN_DIM, ps, HEX_ATTN_DIM);
    }

    alignas(32) float in208[HEX_PRIOR_IN_DIM];
    std::memcpy(in208, feat96, sizeof(float) * 96);
    if (target_hex >= 0 && target_hex < NUM_LAND) {
        std::memcpy(in208 + 96, cache.hex_emb + target_hex * HEX_GNN_DIM, sizeof(float) * HEX_GNN_DIM);
    } else {
        std::memset(in208 + 96, 0, sizeof(float) * HEX_GNN_DIM);
    }
    std::memcpy(in208 + 96 + HEX_GNN_DIM, p_proj, sizeof(float) * HEX_PRIOR_PPROJ_DIM);

    alignas(32) float h0[HEX_PRIOR_HID_DIM];
    for (int r = 0; r < HEX_PRIOR_HID_DIM; ++r) {
        h0[r] = sp_fc0.bias[r] + dot_f32_hex(sp_fc0.weight.data() + r * HEX_PRIOR_IN_DIM, in208, HEX_PRIOR_IN_DIM);
    }
    layernorm_row(sp_ln0, h0, h0, true);
    return sp_head.bias[0] + dot_f32_hex(sp_head.weight.data(), h0, HEX_PRIOR_HID_DIM);
}

} // namespace aoi
