// 独立 C++20 常驻异步推理子进程 (aoi_exp_worker)：
//  - 启动时一次性加载 AOIW v1/v2 权重文件（HexGNN-V2 ~7.2 MB，常驻内存，零重复加载开销）
//  - 通过 stdin/stdout 行协议接收 Node.js 传来的紧凑整数 GameState 快照，反序列化为 FastState（< 0.05ms）
//  - 运行跨轮次 4 人 Max^n Gumbel MCTS（默认 Gumbel-64）并返回规范化动作签名
#include "../include/aoi_engine.hpp"
#include "../include/aoi_search.hpp"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>

namespace {

struct IntReader {
    const char* p = nullptr;
    bool ok = true;

    explicit IntReader(const char* s) : p(s) {}

    long long next_ll() {
        if (!ok || !p) { ok = false; return 0; }
        while (*p == ' ' || *p == '\t') ++p;
        if (*p == '\0' || *p == '\n' || *p == '\r') { ok = false; return 0; }
        char* end = nullptr;
        long long v = std::strtoll(p, &end, 10);
        if (end == p) { ok = false; return 0; }
        p = end;
        return v;
    }

    int next_i() { return static_cast<int>(next_ll()); }
    uint8_t next_u8() { return static_cast<uint8_t>(next_ll()); }
    int8_t next_i8() { return static_cast<int8_t>(next_ll()); }
    uint16_t next_u16() { return static_cast<uint16_t>(next_ll()); }
    int16_t next_i16() { return static_cast<int16_t>(next_ll()); }
    uint32_t next_u32() { return static_cast<uint32_t>(next_ll()); }
};

bool deserialize_fast_state(IntReader& rd, aoi::FastState& s) {
    s = aoi::FastState{};
    int proto = rd.next_i();
    if (!rd.ok || proto != 1) return false;

    s.version = rd.next_u32();
    s.next_group_id = rd.next_u16();
    s.round = rd.next_u8();
    s.phase = static_cast<aoi::Phase>(rd.next_u8());
    s.player_count = rd.next_u8();
    s.setup_kind = static_cast<aoi::SetupKind>(rd.next_u8());
    s.flags = rd.next_u8();
    s.players_ready = (rd.next_i() != 0);
    s.next_order_len = rd.next_u8();
    for (int i = 0; i < aoi::MAX_PLAYERS; ++i) s.turn_order[i] = rd.next_u8();
    for (int i = 0; i < aoi::MAX_PLAYERS; ++i) s.next_order[i] = rd.next_u8();

    if (!rd.ok || s.player_count < 2 || s.player_count > aoi::MAX_PLAYERS) return false;

    // 81 land hexes
    s.occ_mask = {};
    for (int i = 0; i < aoi::MAX_PLAYERS; ++i) {
        s.seat_struct[i] = {};
        s.seat_chrono[i] = {};
    }
    for (int h = 0; h < aoi::NUM_LAND; ++h) {
        s.terrain[h] = rd.next_u8();
        s.struct_type[h] = rd.next_u8();
        s.struct_owner[h] = rd.next_i8();
        s.struct_flags[h] = rd.next_u8();
        s.city_id[h] = rd.next_i8();
        s.chrono_owner[h] = rd.next_i8();
        if (s.struct_type[h] != aoi::STRUCT_NONE) {
            s.occ_mask.set(h);
            if (s.struct_owner[h] >= 0 && s.struct_owner[h] < aoi::MAX_PLAYERS) {
                s.seat_struct[s.struct_owner[h]].set(h);
            }
        }
        if (s.chrono_owner[h] >= 0 && s.chrono_owner[h] < aoi::MAX_PLAYERS) {
            s.seat_chrono[s.chrono_owner[h]].set(h);
        }
    }

    // Bridges
    int nb = rd.next_i();
    if (!rd.ok || nb < 0 || nb > aoi::MAX_BRIDGES) return false;
    s.num_bridges = static_cast<uint8_t>(nb);
    for (int i = 0; i < nb; ++i) {
        s.bridges[i].owner = rd.next_u8();
        s.bridges[i].a = rd.next_u8();
        s.bridges[i].b = rd.next_u8();
        s.bridges[i].neutral = rd.next_u8();
    }

    // Cities
    int nc = rd.next_i();
    if (!rd.ok || nc < 0 || nc > aoi::MAX_CITIES) return false;
    s.num_cities = static_cast<uint8_t>(nc);
    for (int i = 0; i < nc; ++i) {
        s.cities[i].owner = rd.next_u8();
        s.cities[i].tile = rd.next_i8();
        s.cities[i].river_idx = rd.next_i8();
        s.cities[i].hex_mask = {};
        int nh = rd.next_i();
        if (!rd.ok || nh < 0 || nh > aoi::NUM_LAND) return false;
        for (int k = 0; k < nh; ++k) {
            int hx = rd.next_i();
            if (hx >= 0 && hx < aoi::NUM_LAND) s.cities[i].hex_mask.set(hx);
        }
    }

    // Board
    int nss = rd.next_i();
    if (!rd.ok || nss < 0 || nss > 7) return false;
    s.board.num_setup_sets = static_cast<uint8_t>(nss);
    for (int i = 0; i < nss; ++i) {
        s.board.setup_sets[i].planning = rd.next_u8();
        s.board.setup_sets[i].faction = rd.next_u8();
        s.board.setup_sets[i].bonus_tile = rd.next_u8();
        s.board.setup_sets[i].taken_by = rd.next_i8();
    }
    s.board.has_draft = (rd.next_i() != 0);
    if (s.board.has_draft) {
        int np = rd.next_i();
        if (np < 0 || np > 7) return false;
        s.board.draft.num_planning = static_cast<uint8_t>(np);
        for (int i = 0; i < np; ++i) s.board.draft.planning[i] = rd.next_u8();

        int nf = rd.next_i();
        if (nf < 0 || nf > 18) return false;
        s.board.draft.num_faction = static_cast<uint8_t>(nf);
        for (int i = 0; i < nf; ++i) s.board.draft.faction[i] = rd.next_u8();

        int nbo = rd.next_i();
        if (nbo < 0 || nbo > 13) return false;
        s.board.draft.num_bonus = static_cast<uint8_t>(nbo);
        for (int i = 0; i < nbo; ++i) s.board.draft.bonus_tile[i] = rd.next_u8();

        int npal = rd.next_i();
        if (npal < 0 || npal > 20) return false;
        s.board.draft.num_palace = static_cast<uint8_t>(npal);
        for (int i = 0; i < npal; ++i) s.board.draft.palace_tile[i] = rd.next_u8();

        for (int p = 0; p < aoi::MAX_PLAYERS; ++p) {
            s.board.draft.picks[p].planning = rd.next_i8();
            s.board.draft.picks[p].faction = rd.next_i8();
            s.board.draft.picks[p].bonus_tile = rd.next_i8();
            s.board.draft.picks[p].palace_tile = rd.next_i8();
            s.board.draft.fac_pick_turn[p] = rd.next_u8();
            s.board.draft.pal_pick_turn[p] = rd.next_u8();
        }
    }

    s.board.power_used_mask = rd.next_u8();
    for (int i = 0; i < 3; ++i) s.board.book_actions[i] = rd.next_u8();
    s.board.book_used_mask = rd.next_u16();
    for (int d = 0; d < 4; ++d) {
        for (int sp = 0; sp < 4; ++sp) s.board.scholar_spaces[d][sp] = rd.next_i8();
    }
    for (int d = 0; d < 4; ++d) s.board.level12[d] = rd.next_i8();
    for (int r = 0; r < 6; ++r) s.board.round_scores[r] = rd.next_u8();
    s.board.final_round_score = rd.next_u8();

    int nbt = rd.next_i();
    if (!rd.ok || nbt < 0 || nbt > 13) return false;
    s.board.num_bonus_tiles = static_cast<uint8_t>(nbt);
    for (int i = 0; i < nbt; ++i) {
        s.board.bonus_tiles[i].id = rd.next_u8();
        s.board.bonus_tiles[i].coins = rd.next_u8();
    }

    int nid = rd.next_i();
    if (!rd.ok || nid < 0 || nid > 12) return false;
    s.board.num_innov_display = static_cast<uint8_t>(nid);
    for (int i = 0; i < nid; ++i) {
        s.board.innov_display[i].tile = rd.next_u8();
        for (int k = 0; k < 5; ++k) s.board.innov_display[i].books[k] = rd.next_u8();
        s.board.innov_display[i].taken_by = rd.next_i8();
    }

    for (int d = 0; d < 4; ++d) {
        for (int k = 0; k < 3; ++k) s.board.comp_grid[d][k] = rd.next_u8();
    }
    for (int c = 0; c < aoi::NUM_COMPETENCIES; ++c) s.board.comp_left[c] = rd.next_u8();

    int nco = rd.next_i();
    if (!rd.ok || nco < 0 || nco > 5) return false;
    s.board.num_comp_out = static_cast<uint8_t>(nco);
    for (int i = 0; i < nco; ++i) s.board.comp_out[i] = rd.next_u8();

    int npa = rd.next_i();
    if (!rd.ok || npa < 0 || npa > 8) return false;
    s.board.num_palaces_avail = static_cast<uint8_t>(npa);
    for (int i = 0; i < npa; ++i) s.board.palaces_avail[i] = rd.next_u8();

    for (int c = 0; c < aoi::NUM_CITY_TILES; ++c) s.board.city_tiles_left[c] = rd.next_u8();

    // Players
    for (int i = 0; i < aoi::MAX_PLAYERS; ++i) {
        aoi::FastPlayer& p = s.players[i];
        p.seat = rd.next_u8();
        p.faction = rd.next_u8();
        p.planning = rd.next_u8();
        p.home_terrain = rd.next_u8();
        p.vp = rd.next_i16();
        p.coins = rd.next_i16();
        p.tools = rd.next_i16();
        p.scholars = rd.next_u8();
        p.scholars_in_supply = rd.next_u8();
        for (int d = 0; d < 4; ++d) p.books[d] = rd.next_u8();
        for (int b = 0; b < 3; ++b) p.power[b] = rd.next_u8();
        p.bridges_left = rd.next_u8();
        p.sailing = rd.next_u8();
        p.terraforming = rd.next_u8();
        for (int d = 0; d < 4; ++d) p.science[d] = rd.next_u8();
        p.keys = rd.next_u8();
        p.buildings_left[0] = 0;
        for (int st = 1; st <= 5; ++st) p.buildings_left[st] = rd.next_u8();
        p.palace_tile = rd.next_u8();

        int nin = rd.next_i();
        if (!rd.ok || nin < 0 || nin > 3) return false;
        p.num_innovations = static_cast<uint8_t>(nin);
        for (int k = 0; k < nin; ++k) p.innovations[k] = rd.next_u8();

        int ncm = rd.next_i();
        if (!rd.ok || ncm < 0 || ncm > 12) return false;
        p.num_competencies = static_cast<uint8_t>(ncm);
        for (int k = 0; k < ncm; ++k) p.competencies[k] = rd.next_u8();

        int nct = rd.next_i();
        if (!rd.ok || nct < 0 || nct > 12) return false;
        p.num_city_tiles = static_cast<uint8_t>(nct);
        for (int k = 0; k < nct; ++k) p.city_tiles[k] = rd.next_u8();

        p.bonus_tile = rd.next_i8();
        p.specials_used_mask = rd.next_u32();
        p.annexes = rd.next_u8();
        p.unlocks = rd.next_u8();
        p.libellas_mask = rd.next_u8();
        p.has_futurist = (rd.next_i() != 0);
        for (int k = 0; k < 3; ++k) p.futurist_income[k] = rd.next_i8();
        p.futurist_p30 = rd.next_i8();
        p.futurist_p40 = rd.next_i8();
        p.passed = (rd.next_i() != 0);
    }

    // Turn
    s.turn.active = (rd.next_i() != 0);
    s.turn.seat = rd.next_u8();
    s.turn.main_done = (rd.next_i() != 0);
    s.turn.unlock_used = (rd.next_i() != 0);
    int nbu = rd.next_i();
    if (!rd.ok || nbu < 0 || nbu > 12) return false;
    s.turn.num_built = static_cast<uint8_t>(nbu);
    for (int i = 0; i < nbu; ++i) {
        s.turn.built_hexes[i] = rd.next_u8();
        s.turn.built_bridges[i] = rd.next_u8();
    }

    // Pending
    int npend = rd.next_i();
    if (!rd.ok || npend < 0 || npend > aoi::MAX_PENDING) return false;
    s.num_pending = static_cast<uint8_t>(npend);
    for (int i = 0; i < npend; ++i) {
        auto& d = s.pending[i];
        d.kind = static_cast<aoi::DecisionKind>(rd.next_u8());
        d.seat = rd.next_u8();
        d.count = rd.next_u8();
        d.aux = rd.next_u8();
        d.first_hex = rd.next_i8();
        d.dflags = rd.next_u8();
        d.pack_part = rd.next_u8();
        d.group_id = rd.next_u16();
        d.options_mask = rd.next_u32();
    }

    return rd.ok;
}

} // namespace

int main(int argc, char** argv) {
    if (argc < 2) {
        std::fprintf(stderr, "Usage: %s <model.bin>\n", argv[0]);
        return 1;
    }

    aoi::init_tables();
    aoi::NeuralModel model;
    std::string err;
    if (!model.load_from_file(argv[1], &err)) {
        std::fprintf(stderr, "Failed to load model %s: %s\n", argv[1], err.c_str());
        return 2;
    }

    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    std::cout << "READY gen=" << model.generation
              << " hexGnn=" << (model.has_hex_gnn() ? 1 : 0)
              << " gateBase=" << model.res_gate_base
              << " scaleExp=" << model.res_scale_exp << "\n"
              << std::flush;

    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        if (line == "QUIT") break;
        if (line == "PING") {
            std::cout << "PONG\n" << std::flush;
            continue;
        }

        if (line.rfind("PICK ", 0) == 0) {
            IntReader rd(line.c_str() + 5);
            long long req_id = rd.next_ll();
            int mode_int = rd.next_i();
            int seat = rd.next_i();
            int opp_w_x1000 = rd.next_i();
            uint32_t rng_seed = rd.next_u32();

            aoi::FastState st{};
            if (!deserialize_fast_state(rd, st)) {
                std::cout << "ERR " << req_id << " deserialize_failed\n" << std::flush;
                continue;
            }
            if (seat < 0 || seat >= st.player_count) {
                std::cout << "ERR " << req_id << " bad_seat\n" << std::flush;
                continue;
            }

            aoi::AgentConfig cfg{};
            cfg.mode = static_cast<aoi::SearchMode>(mode_int);
            cfg.is_legacy_nn_base = false;
            cfg.opp_weight = static_cast<float>(opp_w_x1000) / 1000.0f;
            cfg.gumbel_scale = 0.0f;

            uint32_t rng = (rng_seed == 0) ? 1u : rng_seed;
            uint8_t span = 0;

            auto t0 = std::chrono::steady_clock::now();
            aoi::FastMove mv = aoi::pick_agent_move(st, static_cast<uint8_t>(seat), model, cfg, rng, &span);
            std::string sig = aoi::canonical_move_signature(st, mv);
            auto us = std::chrono::duration_cast<std::chrono::microseconds>(
                std::chrono::steady_clock::now() - t0
            ).count();

            std::cout << "OK " << req_id << " " << us << " " << static_cast<int>(span) << " " << sig << "\n" << std::flush;
        } else if (line.rfind("PICK_TOPK ", 0) == 0) {
            IntReader rd(line.c_str() + 10);
            long long req_id = rd.next_ll();
            int mode_int = rd.next_i();
            int seat = rd.next_i();
            int opp_w_x1000 = rd.next_i();
            uint32_t rng_seed = rd.next_u32();
            int max_k = rd.next_i();
            if (max_k < 1) max_k = 1;
            if (max_k > 16) max_k = 16;

            aoi::FastState st{};
            if (!deserialize_fast_state(rd, st)) {
                std::cout << "ERR " << req_id << " deserialize_failed\n" << std::flush;
                continue;
            }
            if (seat < 0 || seat >= st.player_count) {
                std::cout << "ERR " << req_id << " bad_seat\n" << std::flush;
                continue;
            }

            aoi::AgentConfig cfg{};
            cfg.mode = static_cast<aoi::SearchMode>(mode_int);
            cfg.is_legacy_nn_base = false;
            cfg.opp_weight = static_cast<float>(opp_w_x1000) / 1000.0f;
            cfg.gumbel_scale = 0.0f;

            uint32_t rng = (rng_seed == 0) ? 1u : rng_seed;
            uint8_t span = 0;
            aoi::RankedMove ranked[16];

            auto t0 = std::chrono::steady_clock::now();
            int n_out = aoi::pick_agent_moves_ranked(st, static_cast<uint8_t>(seat), model, cfg, rng, ranked, max_k, &span);
            auto us = std::chrono::duration_cast<std::chrono::microseconds>(
                std::chrono::steady_clock::now() - t0
            ).count();

            std::cout << "OKK " << req_id << " " << us << " " << static_cast<int>(span) << " " << n_out;
            for (int i = 0; i < n_out; ++i) {
                std::string sig = aoi::canonical_move_signature(st, ranked[i].move);
                long long q_x1000 = static_cast<long long>(ranked[i].q * 1000.0f);
                std::cout << "\t" << sig << "|" << q_x1000;
            }
            std::cout << "\n" << std::flush;
        } else if (line.rfind("EVAL_BATCH ", 0) == 0) {
            size_t first_tab = line.find('\t');
            std::string header = (first_tab == std::string::npos) ? line.substr(11) : line.substr(11, first_tab - 11);
            IntReader hrd(header.c_str());
            long long req_id = hrd.next_ll();
            int seat = hrd.next_i();
            int opp_w_x1000 = hrd.next_i();
            int count = hrd.next_i();
            if (!hrd.ok || count < 0 || count > 256) {
                std::cout << "ERR " << req_id << " bad_batch_header\n" << std::flush;
                continue;
            }

            aoi::AgentConfig cfg{};
            cfg.mode = aoi::SEARCH_ONE_TURN;
            cfg.is_legacy_nn_base = false;
            cfg.opp_weight = static_cast<float>(opp_w_x1000) / 1000.0f;
            cfg.gumbel_scale = 0.0f;

            auto t0 = std::chrono::steady_clock::now();
            std::vector<long long> vals;
            vals.reserve(static_cast<size_t>(count));

            size_t pos = (first_tab == std::string::npos) ? line.size() : (first_tab + 1);
            for (int i = 0; i < count; ++i) {
                size_t next_tab = line.find('\t', pos);
                std::string seg = (pos >= line.size())
                    ? std::string()
                    : ((next_tab == std::string::npos) ? line.substr(pos) : line.substr(pos, next_tab - pos));
                pos = (next_tab == std::string::npos) ? line.size() : (next_tab + 1);

                IntReader srd(seg.c_str());
                aoi::FastState st{};
                if (seg.empty() || !deserialize_fast_state(srd, st) || seat < 0 || seat >= st.player_count) {
                    vals.push_back(-999999000LL);
                    continue;
                }
                float sc[aoi::MAX_PLAYERS] = {};
                float rel_q = 0.0f;
                if (!aoi::evaluate_state_vector(st, static_cast<uint8_t>(seat), model, cfg, sc, &rel_q)) {
                    vals.push_back(-999999000LL);
                    continue;
                }
                vals.push_back(static_cast<long long>(rel_q * 1000.0f));
            }

            auto us = std::chrono::duration_cast<std::chrono::microseconds>(
                std::chrono::steady_clock::now() - t0
            ).count();

            std::cout << "EOK " << req_id << " " << us;
            for (long long v : vals) std::cout << " " << v;
            std::cout << "\n" << std::flush;
        } else if (line.rfind("VERIFY ", 0) == 0) {
            IntReader rd(line.c_str() + 7);
            long long req_id = rd.next_ll();
            int seat = rd.next_i();
            aoi::FastState st{};
            if (!deserialize_fast_state(rd, st)) {
                std::cout << "ERR " << req_id << " deserialize_failed\n" << std::flush;
                continue;
            }
            aoi::FastMove legals[512];
            int n_leg = aoi::get_legal_moves(st, static_cast<uint8_t>(seat), legals, 512);
            uint32_t cs = aoi::compute_state_checksum(st);
            int val_x1000 = 0;
            if (st.phase == aoi::PHASE_ACTIONS) {
                alignas(32) float f512[512];
                int r = 0;
                float vp = 0.0f;
                if (aoi::encode_value_512(st, static_cast<uint8_t>(seat), f512, r, vp)) {
                    bool is_exp = (st.flags & aoi::FLAG_EXPANSION) != 0;
                    float pred = model.predict_seat_total_vp(f512, r, vp, is_exp, false);
                    val_x1000 = static_cast<int>(pred * 1000.0f);
                }
            }
            std::cout << "VOK " << req_id << " " << cs << " " << n_leg << " " << val_x1000;
            for (int i = 0; i < n_leg; ++i) {
                std::cout << "\t" << aoi::canonical_move_signature(st, legals[i]);
            }
            std::cout << "\n" << std::flush;
        } else {
            std::cout << "ERR 0 unknown_cmd\n" << std::flush;
        }
    }
    return 0;
}
