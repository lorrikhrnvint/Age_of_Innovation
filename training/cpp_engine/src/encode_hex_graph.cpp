// AOIW-v2 全图 81 格多关系动态图特征编码器（与 JAX 训练严格共享，误差 < 1e-6）
#include "../include/aoi_hex_gnn.hpp"
#include "engine_internal.hpp"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace aoi {

namespace {

using namespace detail;

inline float clamp_f(float v, float lo = -10.0f, float hi = 10.0f) noexcept {
    if (!std::isfinite(v)) return 0.0f;
    return v < lo ? lo : (v > hi ? hi : v);
}

// 计算某玩家当前一步可达的空陆地格掩码（直邻 + 已建桥 + 当前航行跨河 + 鼹鼠挖洞/飞行）
Bit81 compute_seat_reachable_empty(const FastState& s, uint8_t seat) noexcept {
    const FastPlayer& p = s.players[seat];
    Bit81 own = s.seat_struct[seat];
    if (own.empty()) {
        // 尚无建筑时全空地皆可达
        return (~s.occ_mask) & Bit81{~0ULL, Bit81::HI_MASK};
    }

    int sail = reach_range(p);
    if (sail > 4) sail = 4;
    if (sail < 0) sail = 0;

    bool can_tunnel = (p.faction == FAC_MOLES) || (active_palace(p) == 9);
    bool can_flight = (p.faction == FAC_LIBELLAS) || (active_palace(p) == 9);

    Bit81 reach{};
    Bit81 tmp = own;
    while (tmp.any()) {
        int h = tmp.pop_lsb();
        reach |= G_TOPO.adj_land[h];
        if (sail > 0) reach |= G_TOPO.sail_reach[sail][h];
        if (can_tunnel) reach |= G_TOPO.tunnel_mask[h];
        if (can_flight) reach |= G_TOPO.flight_mask[h];
    }
    for (int bi = 0; bi < s.num_bridges; ++bi) {
        const auto& br = s.bridges[bi];
        if (br.owner == seat || br.neutral) {
            if (own.test(br.a)) reach.set(br.b);
            if (own.test(br.b)) reach.set(br.a);
        }
    }
    // 仅保留未被占据的空陆地格
    return reach & (~s.occ_mask);
}

} // namespace

int extract_move_target_hex(const FastMove& mv) noexcept {
    switch (mv.kind) {
        case MV_TERRAFORM_BUILD:
        case MV_UPGRADE:
        case MV_PLACE_ANNEX:
            return (mv.a >= 0 && mv.a < NUM_LAND) ? static_cast<int>(mv.a) : -1;
        case MV_TOOL_BRIDGE:
            return (mv.b >= 0 && mv.b < NUM_LAND) ? static_cast<int>(mv.b)
                 : ((mv.a >= 0 && mv.a < NUM_LAND) ? static_cast<int>(mv.a) : -1);
        case MV_DECIDE:
            if (mv.dec_kind == DEC_INITIAL_WORKSHOP || mv.dec_kind == DEC_SPADES
                || mv.dec_kind == DEC_PLACE_BUILDING || mv.dec_kind == DEC_NEUTRAL_BUILDING
                || mv.dec_kind == DEC_CHRONO || mv.dec_kind == DEC_UPGRADE_WORKSHOP) {
                return (mv.a >= 0 && mv.a < NUM_LAND) ? static_cast<int>(mv.a) : -1;
            }
            if (mv.dec_kind == DEC_BRIDGE) {
                return (mv.b >= 0 && mv.b < NUM_LAND) ? static_cast<int>(mv.b)
                     : ((mv.a >= 0 && mv.a < NUM_LAND) ? static_cast<int>(mv.a) : -1);
            }
            return -1;
        default:
            return -1;
    }
}

bool encode_hex_graph_state(
    const FastState& raw_state,
    const NeuralModel& base_model,
    HexGraphEncoded& out_enc
) {
    init_tables();
    std::memset(&out_enc, 0, sizeof(HexGraphEncoded));
    if (!raw_state.players_ready || raw_state.player_count != 4) return false;

    FastState s = (raw_state.phase == PHASE_SCIENCE_BONUS || raw_state.phase == PHASE_INCOME)
        ? fast_forward_to_actions(raw_state)
        : raw_state;
    if (s.phase != PHASE_ACTIONS || s.round < 1 || s.round > LAST_ROUND) return false;

    out_enc.round = static_cast<int>(s.round);
    out_enc.is_expansion = (s.flags & FLAG_EXPANSION) != 0;

    // 1. 预计算 4 座位可达空地与每格已建桥梁度
    Bit81 reach_empty[MAX_PLAYERS]{};
    for (uint8_t p_i = 0; p_i < 4; ++p_i) {
        reach_empty[p_i] = compute_seat_reachable_empty(s, p_i);
        out_enc.cur_vp[p_i] = static_cast<float>(s.players[p_i].vp);
    }

    uint8_t bridge_deg[NUM_LAND] = {};
    for (int bi = 0; bi < s.num_bridges; ++bi) {
        int a = s.bridges[bi].a;
        int b = s.bridges[bi].b;
        if (a >= 0 && a < NUM_LAND && b >= 0 && b < NUM_LAND) {
            bridge_deg[a]++;
            bridge_deg[b]++;
            out_enc.dyn_adj[0][a].set(b);
            out_enc.dyn_adj[0][b].set(a);
        }
    }

    // 2. 动态跨河/挖洞/飞行可达边（通道 3：所有已占据格按其持有者实时航行等级 + 鼹鼠挖洞 + 蜻蜓/宫殿#9 飞行向外连出的对称边）
    for (uint8_t p_i = 0; p_i < 4; ++p_i) {
        const FastPlayer& fp = s.players[p_i];
        int sail = reach_range(fp);
        if (sail > 4) sail = 4;
        if (sail < 0) sail = 0;
        bool can_tunnel = (fp.faction == FAC_MOLES) || (active_palace(fp) == 9);
        bool can_flight = (fp.faction == FAC_LIBELLAS) || (active_palace(fp) == 9);
        if (sail <= 0 && !can_tunnel && !can_flight) continue;

        Bit81 own = s.seat_struct[p_i];
        while (own.any()) {
            int u = own.pop_lsb();
            Bit81 dsts{};
            if (sail > 0) dsts |= G_TOPO.sail_reach[sail][u];
            if (can_tunnel) dsts |= G_TOPO.tunnel_mask[u];
            if (can_flight) dsts |= G_TOPO.flight_mask[u];
            out_enc.dyn_adj[1][u] |= dsts;
            while (dsts.any()) {
                int v = dsts.pop_lsb();
                out_enc.dyn_adj[1][v].set(u);
            }
        }
    }

    // 3. 编码 81 格节点特征 [81, 40]
    for (int h = 0; h < NUM_LAND; ++h) {
        float* f = out_enc.hex_feat + h * HEX_NODE_DIM;
        uint8_t terr = s.terrain[h];
        if (terr < NUM_TERRAINS) f[terr] = 1.0f;                    // [0..6]

        uint8_t st = s.struct_type[h];
        if (st < 8) f[7 + st] = 1.0f;                               // [7..14]

        int8_t own = s.struct_owner[h];
        if (own >= 0 && own < 4) f[15 + own] = 1.0f;                // [15..18]
        if (s.struct_flags[h] & STRUCT_FLAG_NEUTRAL) f[19] = 1.0f;  // [19]
        if (s.struct_flags[h] & STRUCT_FLAG_ANNEX)   f[20] = 1.0f;  // [20]
        if (s.city_id[h] >= 0)                       f[21] = 1.0f;  // [21]

        int8_t cho = s.chrono_owner[h];
        if (cho >= 0 && cho < 4) f[22 + cho] = 1.0f;                // [22..25]

        f[26] = G_TOPO.riverside_mask.test(h) ? 1.0f : 0.0f;
        f[27] = G_TOPO.border_mask.test(h) ? 1.0f : 0.0f;
        f[28] = static_cast<float>(G_TOPO.land_nb_cnt[h]) / 6.0f;
        f[29] = static_cast<float>(G_TOPO.river_nb_cnt[h]) / 6.0f;

        bool occupied = (st != STRUCT_NONE);
        for (int p_i = 0; p_i < 4; ++p_i) {
            f[30 + p_i] = occupied
                ? 0.0f
                : static_cast<float>(terrain_distance(terr, s.players[p_i].home_terrain)) / 3.0f;
            f[34 + p_i] = reach_empty[p_i].test(h) ? 1.0f : 0.0f;
        }
        f[38] = static_cast<float>(hex_structure_power(s, h)) / 4.0f;
        f[39] = std::min(1.0f, static_cast<float>(bridge_deg[h]) / 3.0f);
    }

    // 4. 编码 4 人玩家特征 [4, 144]（零压缩无损编码所有资源/建筑/派系/宫殿/能力/创新/未来人）
    for (uint8_t p_i = 0; p_i < 4; ++p_i) {
        const FastPlayer& p = s.players[p_i];
        float* pf = out_enc.player_feat + p_i * HEX_PLAYER_DIM;
        int k = 0;
        pf[k++] = clamp_f(static_cast<float>(p.vp - 20) / 100.0f);
        pf[k++] = clamp_f(static_cast<float>(p.coins) / 25.0f);
        pf[k++] = clamp_f(static_cast<float>(p.tools) / 10.0f);
        pf[k++] = static_cast<float>(p.scholars) / 5.0f;
        pf[k++] = static_cast<float>(p.scholars_in_supply) / 7.0f;
        for (int d = 0; d < 4; ++d) pf[k++] = static_cast<float>(p.books[d]) / 6.0f;
        for (int b = 0; b < 3; ++b) pf[k++] = static_cast<float>(p.power[b]) / 12.0f;
        pf[k++] = static_cast<float>(p.bridges_left) / 3.0f;
        pf[k++] = static_cast<float>(sailing_value(p)) / 4.0f;
        pf[k++] = static_cast<float>(p.terraforming) / 2.0f;
        for (int d = 0; d < 4; ++d) pf[k++] = static_cast<float>(p.science[d]) / 12.0f;
        pf[k++] = static_cast<float>(p.keys) / 4.0f;
        for (int st_i = 1; st_i <= 5; ++st_i) pf[k++] = static_cast<float>(p.buildings_left[st_i]) / 9.0f;
        pf[k++] = (p.buildings_left[STRUCT_PALACE] == 0) ? 1.0f : 0.0f;
        pf[k++] = static_cast<float>(p.annexes) / 3.0f;
        pf[k++] = static_cast<float>(p.unlocks) / 4.0f;
        pf[k++] = p.passed ? 1.0f : 0.0f;
        pf[k++] = static_cast<float>(largest_area(s, p_i)) / 18.0f;
        pf[k++] = static_cast<float>(p.num_city_tiles) / 4.0f;
        pf[k++] = static_cast<float>(p.num_innovations) / 3.0f;
        pf[k++] = static_cast<float>(p.num_competencies) / 6.0f;
        pf[k++] = static_cast<float>(s.seat_chrono[p_i].count()) / 4.0f;
        // 顺位信息 (turn_order 4d + next_order 1d) -> 33 + 5 = 38
        for (int o = 0; o < 4; ++o) pf[k++] = (s.turn_order[o] == p_i) ? 1.0f : 0.0f;
        float next_ord_f = 0.0f;
        for (int o = 0; o < s.next_order_len; ++o) {
            if (s.next_order[o] == p_i) next_ord_f = static_cast<float>(4 - o) / 4.0f;
        }
        pf[k++] = next_ord_f;
        // 蜻蜓人 4 块特技状态 (4d) -> 42
        for (int lb = 0; lb < 4; ++lb) pf[k++] = ((p.libellas_mask >> lb) & 1u) ? 1.0f : 0.0f;
        // 未来人状态 (3d) -> 45
        pf[k++] = p.has_futurist ? 1.0f : 0.0f;
        pf[k++] = (p.futurist_p30 != FP30_NONE) ? (static_cast<float>(p.futurist_p30 + 1) / 3.0f) : 0.0f;
        pf[k++] = (p.futurist_p40 != FP40_NONE) ? (static_cast<float>(p.futurist_p40 + 1) / 4.0f) : 0.0f;

        // 派系 one-hot (18d: 45..62)
        if (p.faction < NUM_FACTIONS) pf[45 + p.faction] = 1.0f;
        // 家园地形 one-hot (7d: 63..69)
        if (p.home_terrain < NUM_TERRAINS) pf[63 + p.home_terrain] = 1.0f;
        // 宫殿 one-hot (20d: 70..89, palace_tile 1..20)
        if (p.palace_tile >= 1 && p.palace_tile <= 20) pf[70 + (p.palace_tile - 1)] = 1.0f;
        // 当前奖励板 one-hot (13d: 90..102)
        if (p.bonus_tile >= 0 && p.bonus_tile < NUM_BONUSES) pf[90 + p.bonus_tile] = 1.0f;
        // 已持有能力板 multi-hot (17d: 103..119)
        for (int ci = 0; ci < p.num_competencies; ++ci) {
            uint8_t cid = p.competencies[ci];
            if (cid < NUM_COMPETENCIES) pf[103 + cid] = 1.0f;
        }
        // 已持有创新板 multi-hot (21d: 120..140)
        for (int ii = 0; ii < p.num_innovations; ++ii) {
            uint8_t iid = p.innovations[ii];
            if (iid < NUM_INNOVATIONS) pf[120 + iid] = 1.0f;
        }
        // 剩余 3 维 [141..143]：总建筑已建数/18、总书本数/12、剩余总魔力容量/24
        int built_cnt = s.seat_struct[p_i].count();
        int book_sum = p.books[0] + p.books[1] + p.books[2] + p.books[3];
        pf[141] = static_cast<float>(built_cnt) / 18.0f;
        pf[142] = static_cast<float>(book_sum) / 12.0f;
        pf[143] = static_cast<float>(power_capacity(p.power)) / 24.0f;
    }

    // 5. 编码全局公共上下文 [64]
    {
        float* gf = out_enc.global_feat;
        if (s.round >= 1 && s.round <= 6) gf[s.round - 1] = 1.0f;          // [0..5]
        gf[6] = out_enc.is_expansion ? 1.0f : 0.0f;                         // [6]
        gf[7] = static_cast<float>(LAST_ROUND - s.round) / 5.0f;            // [7]
        int active_cnt = 0;
        for (int p_i = 0; p_i < 4; ++p_i) if (!s.players[p_i].passed) active_cnt++;
        gf[8] = static_cast<float>(active_cnt) / 4.0f;                      // [8]
        // 魔力行动已用掩码 [9..14]
        for (int pa = 0; pa < 6; ++pa) gf[9 + pa] = ((s.board.power_used_mask >> pa) & 1u) ? 1.0f : 0.0f;
        // 书本行动可用 & 已用 [15..32]
        for (int ba = 0; ba < NUM_BOOK_ACTIONS; ++ba) {
            bool on_board = false;
            for (int sl = 0; sl < 3; ++sl) if (s.board.book_actions[sl] == ba) on_board = true;
            gf[15 + ba] = on_board ? 1.0f : 0.0f;
            gf[24 + ba] = ((s.board.book_used_mask >> ba) & 1u) ? 1.0f : 0.0f;
        }
        // 当轮与后续轮计分板 ID（归一化）[33..38]
        for (int r = 0; r < 6; ++r) {
            gf[33 + r] = (r + 1 >= s.round) ? (static_cast<float>(s.board.round_scores[r] + 1) / 16.0f) : 0.0f;
        }
        // 终局区域计分板 one-hot [39..42]
        if (s.board.final_round_score < 4) gf[39 + s.board.final_round_score] = 1.0f;
        // 学科最高格 12 级占领状态 [43..46]
        for (int d = 0; d < 4; ++d) gf[43 + d] = (s.board.level12[d] >= 0) ? 1.0f : 0.0f;
        // 学科 4x4 学者槽位占用 [47..62]
        for (int d = 0; d < 4; ++d) {
            for (int sp = 0; sp < 4; ++sp) {
                gf[47 + d * 4 + sp] = (s.board.scholar_spaces[d][sp] >= 0) ? 1.0f : 0.0f;
            }
        }
        // 剩余城市板块总数 [63]
        int city_left = 0;
        for (int ct = 0; ct < NUM_CITY_TILES; ++ct) city_left += s.board.city_tiles_left[ct];
        gf[63] = static_cast<float>(city_left) / 24.0f;

        // [64..84] (21d)：公共创新板展示区当前仍可购买的板块 (taken_by < 0)
        for (int i = 0; i < s.board.num_innov_display; ++i) {
            const auto& sp = s.board.innov_display[i];
            if (sp.taken_by < 0 && sp.tile < NUM_INNOVATIONS) {
                gf[64 + sp.tile] = 1.0f;
            }
        }
        // [85..101] (17d)：公共能力板剩余份数 (/4.0)
        for (int cid = 0; cid < NUM_COMPETENCIES; ++cid) {
            gf[85 + cid] = std::min(1.0f, static_cast<float>(s.board.comp_left[cid]) / 4.0f);
        }
        // [102..114] (13d)：在场可选奖励板及其板载累积金币 (不在场=0, 在场0金=0.4, 每+1金 +0.1 上限1.0)
        for (int bi = 0; bi < s.board.num_bonus_tiles; ++bi) {
            uint8_t bid = s.board.bonus_tiles[bi].id;
            if (bid < NUM_BONUSES) {
                int cns = std::min(6, static_cast<int>(s.board.bonus_tiles[bi].coins));
                gf[102 + bid] = 0.4f + 0.1f * static_cast<float>(cns);
            }
        }
        // [115..127] (13d)：剩余可用宫殿池（扩展宫殿 #18/#19/#20 在池状态 + 总剩余数）与全局棋盘密度
        gf[115] = static_cast<float>(s.board.num_palaces_avail) / 8.0f;
        for (int pi = 0; pi < s.board.num_palaces_avail; ++pi) {
            uint8_t pid = s.board.palaces_avail[pi];
            if (pid == 18) gf[116] = 1.0f;
            else if (pid == 19) gf[117] = 1.0f;
            else if (pid == 20) gf[118] = 1.0f;
        }
        gf[119] = static_cast<float>(s.occ_mask.count()) / 81.0f;
        gf[120] = static_cast<float>(s.num_bridges) / 12.0f;
        gf[121] = static_cast<float>(s.num_cities) / 12.0f;
        gf[122] = static_cast<float>(s.next_order_len) / 4.0f;
        int tot_chr = 0;
        for (int p_i = 0; p_i < 4; ++p_i) tot_chr += s.seat_chrono[p_i].count();
        gf[123] = static_cast<float>(tot_chr) / 9.0f;
        for (int ct = 0; ct < 4; ++ct) {
            gf[124 + ct] = static_cast<float>(s.board.city_tiles_left[ct]) / 3.0f;
        }
    }

    // 6. 复用冻结原版 AoI-Value (td50 + td52) 为 4 个座位计算基准预测分与 224d 隐层表征
    //    严格对齐 gumbel_mcts.cpp：未 Pass 座位在当前轮 s 上计算，已 Pass 座位才投射到下一轮 proj（R6 已 Pass 取实时终局分）！
    bool any_passed = false;
    for (int p_i = 0; p_i < 4; ++p_i) if (s.players[p_i].passed) any_passed = true;

    FastState proj{};
    bool has_proj = false;
    FinalBreakdown r6_fb[MAX_PLAYERS]{};
    if (any_passed) {
        if (s.round < LAST_ROUND) {
            proj = project_passed_to_next_round(s);
            has_proj = true;
        } else {
            compute_final_scores(s, r6_fb);
        }
    }

    auto eval_td_on = [&](const FastState& st_eval, uint8_t p_i, float& out_v, float* out_h224) -> bool {
        alignas(32) float f512[512];
        int r_i = 1;
        float vp_i = 20.0f;
        if (!encode_value_512(st_eval, p_i, f512, r_i, vp_i)) return false;
        float raw50 = base_model.td50.forward(f512, out_h224);
        float raw52 = base_model.td52.forward(f512, out_h224 + 112);
        int ridx = std::max(0, std::min(5, r_i - 1));
        float p50 = 20.0f * raw50 + base_model.td50.offset[ridx];
        float p52 = 20.0f * raw52 + base_model.td52.offset[ridx];
        out_v = vp_i + 0.5f * (p50 + p52);
        return true;
    };

    for (uint8_t p_i = 0; p_i < 4; ++p_i) {
        float* h_dst = out_enc.td_base_h + p_i * HEX_TD_HID_DIM;
        if (!s.players[p_i].passed) {
            if (!eval_td_on(s, p_i, out_enc.td_base_v[p_i], h_dst)) {
                out_enc.td_base_v[p_i] = static_cast<float>(s.players[p_i].vp);
            }
        } else if (s.round >= LAST_ROUND) {
            float dummy_v = 0.0f;
            eval_td_on(s, p_i, dummy_v, h_dst);
            out_enc.td_base_v[p_i] = static_cast<float>(r6_fb[p_i].total);
        } else if (has_proj && proj.phase == PHASE_ENDED) {
            float dummy_v = 0.0f;
            eval_td_on(s, p_i, dummy_v, h_dst);
            out_enc.td_base_v[p_i] = static_cast<float>(proj.final_scores[p_i].total);
        } else {
            if (!eval_td_on(proj, p_i, out_enc.td_base_v[p_i], h_dst)) {
                out_enc.td_base_v[p_i] = static_cast<float>(proj.players[p_i].vp);
            }
        }
    }

    out_enc.valid = true;
    return true;
}

} // namespace aoi
