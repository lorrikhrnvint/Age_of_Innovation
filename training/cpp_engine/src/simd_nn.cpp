// C++20 L2 缓存常驻 SIMD (AVX2+FMA / 跨平台 4 路展开) 轻量神经网络加载与推理层
#include "../include/aoi_search.hpp"
#include "../include/aoi_hex_gnn.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>
#include <fstream>
#include <unordered_map>

#if defined(__AVX2__)
#include <immintrin.h>
#endif

namespace aoi {

namespace {

inline float dot_f32(const float* __restrict a, const float* __restrict b, int n) noexcept {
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
    __m128 lo = _mm256_castps256_ps128(acc0);
    __m128 hi = _mm256_extractf128_ps(acc0, 1);
    __m128 sum4 = _mm_add_ps(lo, hi);
    __m128 shuf = _mm_movehdup_ps(sum4);
    __m128 sums = _mm_add_ps(sum4, shuf);
    shuf = _mm_movehl_ps(shuf, sums);
    sums = _mm_add_ss(sums, shuf);
    float total = _mm_cvtss_f32(sums);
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

inline void linear_forward_raw(const LinearWeights& fc, const float* __restrict x, float* __restrict out) noexcept {
    const float* w = fc.weight.data();
    const float* b = fc.bias.data();
    int rows = fc.out_dim;
    int cols = fc.in_dim;
    for (int r = 0; r < rows; ++r) {
        out[r] = b[r] + dot_f32(w + r * cols, x, cols);
    }
}

inline void linear_relu_raw(const LinearWeights& fc, const float* __restrict x, float* __restrict out) noexcept {
    const float* w = fc.weight.data();
    const float* b = fc.bias.data();
    int rows = fc.out_dim;
    int cols = fc.in_dim;
    for (int r = 0; r < rows; ++r) {
        float v = b[r] + dot_f32(w + r * cols, x, cols);
        out[r] = v > 0.0f ? v : 0.0f;
    }
}

inline void layernorm_silu_inplace(const LayerNormWeights& ln, float* __restrict x) noexcept {
    int n = ln.dim;
    float sum = 0.0f;
    for (int i = 0; i < n; ++i) sum += x[i];
    float mean = sum / static_cast<float>(n);
    float vsum = 0.0f;
    for (int i = 0; i < n; ++i) {
        float d = x[i] - mean;
        vsum += d * d;
    }
    float inv_std = 1.0f / std::sqrt(vsum / static_cast<float>(n) + ln.eps);
    const float* gw = ln.weight.data();
    const float* gb = ln.bias.data();
    for (int i = 0; i < n; ++i) {
        float v = (x[i] - mean) * inv_std * gw[i] + gb[i];
        x[i] = v / (1.0f + std::exp(-v));
    }
}

inline void silu_only_inplace(float* __restrict x, int n) noexcept {
    for (int i = 0; i < n; ++i) {
        float v = x[i];
        x[i] = v / (1.0f + std::exp(-v));
    }
}

// ---------------- 极简无依赖 AOIW v1 JSON Header 解析器 ----------------

struct RawTensorEntry {
    std::string name;
    std::vector<int> shape;
    size_t offset_bytes = 0;
    size_t length_floats = 0;
    const float* ptr = nullptr;
};

void skip_ws(const std::string& s, size_t& i) {
    while (i < s.size() && (s[i] == ' ' || s[i] == '\t' || s[i] == '\r' || s[i] == '\n')) i++;
}

std::string parse_json_str(const std::string& s, size_t& i) {
    skip_ws(s, i);
    if (i >= s.size() || s[i] != '"') return "";
    i++;
    std::string out;
    while (i < s.size() && s[i] != '"') {
        if (s[i] == '\\' && i + 1 < s.size()) i++;
        out.push_back(s[i++]);
    }
    if (i < s.size() && s[i] == '"') i++;
    return out;
}

double parse_json_num(const std::string& s, size_t& i) {
    skip_ws(s, i);
    size_t start = i;
    while (i < s.size() && (std::isdigit(static_cast<unsigned char>(s[i])) || s[i] == '-' || s[i] == '+' || s[i] == '.' || s[i] == 'e' || s[i] == 'E')) {
        i++;
    }
    return start < i ? std::stod(s.substr(start, i - start)) : 0.0;
}

double find_meta_number(const std::string& json, const char* key, double fallback) {
    std::string pat = std::string("\"") + key + "\"";
    size_t pos = json.find(pat);
    if (pos == std::string::npos) return fallback;
    pos = json.find(':', pos + pat.size());
    if (pos == std::string::npos) return fallback;
    pos++;
    return parse_json_num(json, pos);
}

bool parse_aoiw_tensors(
    const std::string& header_json,
    const float* payload_base,
    size_t payload_floats,
    std::unordered_map<std::string, RawTensorEntry>& out_map
) {
    size_t tpos = header_json.find("\"tensors\"");
    if (tpos == std::string::npos) return false;
    size_t i = header_json.find('[', tpos);
    if (i == std::string::npos) return false;
    i++;

    while (i < header_json.size()) {
        skip_ws(header_json, i);
        if (i >= header_json.size() || header_json[i] == ']') break;
        if (header_json[i] == ',') { i++; continue; }
        if (header_json[i] != '{') return false;
        i++;

        RawTensorEntry ent{};
        while (i < header_json.size()) {
            skip_ws(header_json, i);
            if (header_json[i] == '}') { i++; break; }
            if (header_json[i] == ',') { i++; continue; }
            std::string k = parse_json_str(header_json, i);
            skip_ws(header_json, i);
            if (i < header_json.size() && header_json[i] == ':') i++;
            skip_ws(header_json, i);

            if (k == "name") {
                ent.name = parse_json_str(header_json, i);
            } else if (k == "offsetBytes") {
                ent.offset_bytes = static_cast<size_t>(parse_json_num(header_json, i));
            } else if (k == "lengthFloats") {
                ent.length_floats = static_cast<size_t>(parse_json_num(header_json, i));
            } else if (k == "shape") {
                if (header_json[i] == '[') {
                    i++;
                    while (i < header_json.size() && header_json[i] != ']') {
                        skip_ws(header_json, i);
                        if (header_json[i] == ',') { i++; continue; }
                        if (header_json[i] == ']') break;
                        ent.shape.push_back(static_cast<int>(parse_json_num(header_json, i)));
                    }
                    if (i < header_json.size() && header_json[i] == ']') i++;
                }
            } else {
                // skip unknown field value
                int depth = 0;
                while (i < header_json.size()) {
                    char c = header_json[i];
                    if (c == '[' || c == '{') depth++;
                    else if (c == ']' || c == '}') {
                        if (depth == 0) break;
                        depth--;
                    } else if (c == ',' && depth == 0) break;
                    i++;
                }
            }
        }
        size_t f_off = ent.offset_bytes / sizeof(float);
        if (f_off + ent.length_floats > payload_floats) return false;
        ent.ptr = payload_base + f_off;
        out_map[ent.name] = std::move(ent);
    }
    return true;
}

bool load_linear(const std::unordered_map<std::string, RawTensorEntry>& mp, const std::string& prefix, LinearWeights& out) {
    auto iw = mp.find(prefix + ".weight");
    auto ib = mp.find(prefix + ".bias");
    if (iw == mp.end() || ib == mp.end() || iw->second.shape.size() != 2 || ib->second.shape.size() != 1) return false;
    out.out_dim = iw->second.shape[0];
    out.in_dim = iw->second.shape[1];
    if (ib->second.shape[0] != out.out_dim) return false;
    out.weight.assign(iw->second.ptr, iw->second.ptr + iw->second.length_floats);
    out.bias.assign(ib->second.ptr, ib->second.ptr + ib->second.length_floats);
    return true;
}

bool load_ln(const std::unordered_map<std::string, RawTensorEntry>& mp, const std::string& prefix, LayerNormWeights& out) {
    auto iw = mp.find(prefix + ".weight");
    auto ib = mp.find(prefix + ".bias");
    if (iw == mp.end() || ib == mp.end() || iw->second.shape.size() != 1) return false;
    out.dim = iw->second.shape[0];
    out.eps = 1e-5f;
    out.weight.assign(iw->second.ptr, iw->second.ptr + iw->second.length_floats);
    out.bias.assign(ib->second.ptr, ib->second.ptr + ib->second.length_floats);
    return true;
}

bool load_std_mlp(const std::unordered_map<std::string, RawTensorEntry>& mp, const std::string& prefix, StandardizedMlp& out) {
    auto im = mp.find(prefix + ".input_mean");
    auto is = mp.find(prefix + ".input_std");
    if (im == mp.end() || is == mp.end() || im->second.shape.size() != 1) return false;
    out.in_dim = im->second.shape[0];
    out.mean.assign(im->second.ptr, im->second.ptr + out.in_dim);
    out.inv_std.resize(out.in_dim);
    for (int i = 0; i < out.in_dim; ++i) {
        float s = is->second.ptr[i];
        out.inv_std[i] = (s > 1e-6f) ? (1.0f / s) : 1.0f;
    }
    out.blocks.clear();
    for (int bi = 0; bi < 16; ++bi) {
        std::string bp = prefix + ".b" + std::to_string(bi);
        MlpBlockWeights blk{};
        if (!load_linear(mp, bp + ".fc", blk.fc)) break;
        blk.has_ln = load_ln(mp, bp + ".ln", blk.ln);
        out.blocks.push_back(std::move(blk));
    }
    if (out.blocks.empty()) return false;
    return load_linear(mp, prefix + ".head", out.head);
}

} // namespace

float TdSubNet::forward(const float* x392, float* out_h112) const noexcept {
    alignas(32) float h0[512]; // td50: 192, td52: 256
    alignas(32) float h1_local[128];
    float* h1 = out_h112 ? out_h112 : h1_local;

    linear_relu_raw(fc0, x392, h0);
    linear_relu_raw(fc1, h0, h1);
    return fc2.bias[0] + dot_f32(fc2.weight.data(), h1, fc2.in_dim);
}

float StandardizedMlp::forward_scalar(const float* x) const noexcept {
    alignas(32) float buf_a[512];
    alignas(32) float buf_b[512];
    for (int i = 0; i < in_dim; ++i) {
        buf_a[i] = (x[i] - mean[i]) * inv_std[i];
    }
    const float* cur = buf_a;
    float* nxt = buf_b;
    for (const auto& blk : blocks) {
        linear_forward_raw(blk.fc, cur, nxt);
        if (blk.has_ln) layernorm_silu_inplace(blk.ln, nxt);
        else silu_only_inplace(nxt, blk.fc.out_dim);
        cur = nxt;
        nxt = (cur == buf_a) ? buf_b : buf_a;
    }
    return head.bias[0] + dot_f32(head.weight.data(), cur, head.in_dim);
}

bool NeuralModel::load_from_file(const char* path, std::string* out_err) {
    std::ifstream ifs(path, std::ios::binary | std::ios::ate);
    if (!ifs) {
        if (out_err) *out_err = std::string("Cannot open AOIW file: ") + path;
        return false;
    }
    size_t fsize = static_cast<size_t>(ifs.tellg());
    if (fsize < 16) {
        if (out_err) *out_err = "AOIW file too small";
        return false;
    }
    ifs.seekg(0, std::ios::beg);
    std::vector<char> raw(fsize);
    if (!ifs.read(raw.data(), static_cast<std::streamsize>(fsize))) {
        if (out_err) *out_err = "Failed reading AOIW bytes";
        return false;
    }
    if (std::memcmp(raw.data(), "AOIW", 4) != 0) {
        if (out_err) *out_err = "Invalid AOIW magic";
        return false;
    }
    uint32_t ver = 0, hlen = 0;
    std::memcpy(&ver, raw.data() + 4, 4);
    std::memcpy(&hlen, raw.data() + 8, 4);
    if ((ver != 1 && ver != 2) || 12 + hlen > fsize) {
        if (out_err) *out_err = "Unsupported AOIW version or corrupt header length";
        return false;
    }

    std::string header_json(raw.data() + 12, hlen);
    size_t payload_offset = 12 + hlen;
    size_t payload_floats = (fsize - payload_offset) / sizeof(float);
    const float* payload_ptr = reinterpret_cast<const float*>(raw.data() + payload_offset);

    std::unordered_map<std::string, RawTensorEntry> mp;
    if (!parse_aoiw_tensors(header_json, payload_ptr, payload_floats, mp)) {
        if (out_err) *out_err = "Failed parsing AOIW tensor header JSON";
        return false;
    }

    generation = static_cast<int>(find_meta_number(header_json, "generation", 0.0));
    res_gate_base = static_cast<float>(find_meta_number(header_json, "resGateBase", 0.0));
    res_scale_exp = static_cast<float>(find_meta_number(header_json, "resScaleExp", 1.0));
    v1_res_gate_base = static_cast<float>(find_meta_number(header_json, "v1ResGateBase", 0.05));
    v1_res_scale_exp = static_cast<float>(find_meta_number(header_json, "v1ResScaleExp", 0.35));

    auto load_td = [&](const std::string& pfx, TdSubNet& dst) -> bool {
        auto ioff = mp.find(pfx + ".offset");
        if (ioff == mp.end() || ioff->second.length_floats < 6) return false;
        std::memcpy(dst.offset, ioff->second.ptr, sizeof(float) * 6);
        return load_linear(mp, pfx + ".fc0", dst.fc0)
            && load_linear(mp, pfx + ".fc1", dst.fc1)
            && load_linear(mp, pfx + ".fc2", dst.fc2);
    };

    if (!load_td("td50", td50) || !load_td("td52", td52)) {
        if (out_err) *out_err = "Missing td50 or td52 tensors in AOIW bundle";
        return false;
    }

    has_res = load_linear(mp, "res.fc0", res_fc0)
        && load_ln(mp, "res.ln0", res_ln0)
        && load_linear(mp, "res.fc1", res_fc1)
        && load_ln(mp, "res.ln1", res_ln1)
        && load_linear(mp, "res.head", res_head);

    has_prior = load_linear(mp, "prior.fc0", prior_fc0)
        && load_ln(mp, "prior.ln0", prior_ln0)
        && load_linear(mp, "prior.head", prior_head);

    has_draft = load_std_mlp(mp, "draft", draft_net);
    has_place = load_std_mlp(mp, "place", place_net);

    // 可选加载 AOIW-v2 Hex-GNN + 4 人 Cross-Attention 权重
    hex_gnn.reset();
    if (mp.find("hex.stem.fc.weight") != mp.end()) {
        auto hg = std::make_shared<HexGnnModel>();
        hg->res_gate_base = res_gate_base;
        hg->res_scale_exp = res_scale_exp;
        bool ok = load_linear(mp, "hex.stem.fc", hg->hex_stem_fc)
            && load_ln(mp, "hex.stem.ln", hg->hex_stem_ln);
        for (int l = 0; l < HEX_GNN_LAYERS && ok; ++l) {
            std::string p = "hex.b" + std::to_string(l);
            ok = ok
                && load_linear(mp, p + ".msg_fc", hg->gnn_blocks[l].msg_fc)
                && load_ln(mp, p + ".msg_ln", hg->gnn_blocks[l].msg_ln)
                && load_linear(mp, p + ".ffn_fc1", hg->gnn_blocks[l].ffn_fc1)
                && load_linear(mp, p + ".ffn_fc2", hg->gnn_blocks[l].ffn_fc2)
                && load_ln(mp, p + ".ffn_ln", hg->gnn_blocks[l].ffn_ln);
        }
        ok = ok
            && load_linear(mp, "tok.stem.fc", hg->tok_stem_fc)
            && load_ln(mp, "tok.stem.ln", hg->tok_stem_ln);
        for (int l = 0; l < HEX_ATTN_LAYERS && ok; ++l) {
            std::string p = "tok.b" + std::to_string(l);
            ok = ok
                && load_ln(mp, p + ".ln1", hg->attn_blocks[l].ln1)
                && load_linear(mp, p + ".qkv_fc", hg->attn_blocks[l].qkv_fc)
                && load_linear(mp, p + ".out_fc", hg->attn_blocks[l].out_fc)
                && load_ln(mp, p + ".ln2", hg->attn_blocks[l].ln2)
                && load_linear(mp, p + ".ffn_fc1", hg->attn_blocks[l].ffn_fc1)
                && load_linear(mp, p + ".ffn_fc2", hg->attn_blocks[l].ffn_fc2);
        }
        ok = ok
            && load_ln(mp, "tok.final_ln", hg->tok_final_ln)
            && load_linear(mp, "hval.fc0", hg->val_fc0)
            && load_ln(mp, "hval.ln0", hg->val_ln0)
            && load_linear(mp, "hval.head", hg->val_head);
        if (!ok) {
            if (out_err) *out_err = "Incomplete AOIW-v2 Hex-GNN tensors";
            return false;
        }
        hg->has_spatial_prior = load_linear(mp, "spri.pproj", hg->sp_pproj_fc)
            && load_linear(mp, "spri.fc0", hg->sp_fc0)
            && load_ln(mp, "spri.ln0", hg->sp_ln0)
            && load_linear(mp, "spri.head", hg->sp_head);
        hg->loaded = true;
        hex_gnn = std::move(hg);
    }
    return true;
}

bool NeuralModel::has_hex_gnn() const noexcept {
    return hex_gnn != nullptr && hex_gnn->loaded;
}

float NeuralModel::predict_seat_total_vp(
    const float* x512,
    int round,
    float current_vp,
    bool is_expansion,
    bool force_base_only,
    bool use_v1_gates
) const noexcept {
    int r_idx = std::max(0, std::min(5, round - 1));
    alignas(32) float h50[128];
    alignas(32) float h52[128];
    float raw50 = td50.forward(x512, h50);
    float raw52 = td52.forward(x512, h52);
    float r0 = 20.0f * raw50 + td50.offset[r_idx];
    float r1 = 20.0f * raw52 + td52.offset[r_idx];
    float base_pred = current_vp + 0.5f * (r0 + r1);

    if (force_base_only || !has_res) return base_pred;
    float gate = use_v1_gates
        ? (is_expansion ? v1_res_scale_exp : v1_res_gate_base)
        : (is_expansion ? res_scale_exp : res_gate_base);
    if (std::abs(gate) < 1e-8f) return base_pred;

    alignas(32) float res_in[768];
    std::memcpy(res_in, x512, sizeof(float) * 512);
    std::memcpy(res_in + 512, h50, sizeof(float) * 112);
    std::memcpy(res_in + 624, h52, sizeof(float) * 112);

    alignas(32) float r_h0[256];
    alignas(32) float r_h1[128];
    linear_forward_raw(res_fc0, res_in, r_h0);
    layernorm_silu_inplace(res_ln0, r_h0);
    linear_forward_raw(res_fc1, r_h0, r_h1);
    layernorm_silu_inplace(res_ln1, r_h1);
    float delta_raw = res_head.bias[0] + dot_f32(res_head.weight.data(), r_h1, res_head.in_dim);
    float delta_vp = std::max(-65.0f, std::min(65.0f, 20.0f * delta_raw));
    return base_pred + gate * delta_vp;
}

float NeuralModel::predict_action_prior_logit(const float* x96) const noexcept {
    if (!has_prior) return 0.0f;
    alignas(32) float h0[64];
    linear_forward_raw(prior_fc0, x96, h0);
    layernorm_silu_inplace(prior_ln0, h0);
    return prior_head.bias[0] + dot_f32(prior_head.weight.data(), h0, prior_head.in_dim);
}

} // namespace aoi
