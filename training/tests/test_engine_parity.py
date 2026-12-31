#!/usr/bin/env python3
"""C++20 规则引擎与 TS @aoi/engine 逐帧 100% 规则与 512d 特征编码差分校验测试。"""
import ctypes
import json
import os
import sys
import time
import unittest

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, os.path.join(REPO_ROOT, "training", "cpp_engine"))
import build as cpp_build  # noqa: E402


def load_aoi_lib():
    lib_path = cpp_build.build_shared_lib(force=False)
    lib = ctypes.CDLL(lib_path)
    lib.aoi_state_size.restype = ctypes.c_int
    lib.aoi_init.restype = None
    lib.aoi_create_game.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_char_p,
    ]
    lib.aoi_acting_seat.argtypes = [ctypes.c_void_p]
    lib.aoi_acting_seat.restype = ctypes.c_int
    lib.aoi_phase.argtypes = [ctypes.c_void_p]
    lib.aoi_phase.restype = ctypes.c_int
    lib.aoi_round.argtypes = [ctypes.c_void_p]
    lib.aoi_round.restype = ctypes.c_int
    lib.aoi_state_checksum.argtypes = [ctypes.c_void_p]
    lib.aoi_state_checksum.restype = ctypes.c_uint32
    lib.aoi_legal_count.argtypes = [ctypes.c_void_p, ctypes.c_int]
    lib.aoi_legal_count.restype = ctypes.c_int
    lib.aoi_get_legal_sigs.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_int]
    lib.aoi_get_legal_sigs.restype = ctypes.c_int
    lib.aoi_apply_move_by_sig.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_char_p]
    lib.aoi_apply_move_by_sig.restype = ctypes.c_int
    lib.aoi_get_final_scores.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int16)]
    lib.aoi_encode_value_512.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_int),
        ctypes.POINTER(ctypes.c_float),
    ]
    lib.aoi_encode_value_512.restype = ctypes.c_int
    lib.aoi_init()
    return lib


def verify_fixtures_file(fixtures_path: str) -> dict:
    lib = load_aoi_lib()
    state_size = lib.aoi_state_size()
    state_buf = ctypes.create_string_buffer(state_size)
    sigs_buf = ctypes.create_string_buffer(65536)
    feat_buf = (ctypes.c_float * 512)()
    c_round = ctypes.c_int(0)
    c_vp = ctypes.c_float(0.0)
    final_buf = (ctypes.c_int16 * 24)()

    games_checked = 0
    steps_checked = 0
    feat_checks = 0
    max_feat_err = 0.0
    t0 = time.time()

    with open(fixtures_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            g_idx = rec["gameIdx"]
            seed = rec["seed"]
            opts = rec["options"]
            sm = opts["setupMode"]
            if sm["kind"] == "sets":
                setup_kind = 0
                draft_all = 0
            else:
                setup_kind = 1 if sm.get("order") == "snake" else 2
                draft_all = 1 if sm.get("all") is True else 0
            enhanced = 1 if opts.get("enhanced") is True else 0
            expansion = 1 if opts.get("expansion") is True else 0

            lib.aoi_create_game(
                state_buf,
                int(opts["playerCount"]),
                setup_kind,
                draft_all,
                enhanced,
                expansion,
                seed.encode("utf-8"),
            )

            cs0 = lib.aoi_state_checksum(state_buf)
            if cs0 != rec["initChecksum"]:
                raise AssertionError(
                    f"Game {g_idx} ({seed}) initChecksum mismatch: cpp={cs0} vs ts={rec['initChecksum']}"
                )

            fc = rec.get("featCheck")
            for step_i, st in enumerate(rec["steps"]):
                seat = int(st["seat"])
                act_seat = lib.aoi_acting_seat(state_buf)
                if act_seat != seat:
                    raise AssertionError(
                        f"Game {g_idx} ({seed}) step {step_i}: acting_seat cpp={act_seat} vs ts={seat}"
                    )

                if fc is not None and fc["step"] == step_i:
                    ok = lib.aoi_encode_value_512(
                        state_buf, int(fc["seat"]), feat_buf, ctypes.byref(c_round), ctypes.byref(c_vp)
                    )
                    if ok != 1 or c_round.value != fc["round"] or abs(c_vp.value - fc["vp"]) > 1e-4:
                        raise AssertionError(
                            f"Game {g_idx} ({seed}) step {step_i}: encode_value_512 meta mismatch "
                            f"(ok={ok}, r={c_round.value}/{fc['round']}, vp={c_vp.value}/{fc['vp']})"
                        )
                    ts_vec = fc["vec"]
                    for di in range(512):
                        err = abs(float(feat_buf[di]) - float(ts_vec[di]))
                        if err > max_feat_err:
                            max_feat_err = err
                        if err > 1e-5:
                            raise AssertionError(
                                f"Game {g_idx} ({seed}) step {step_i} dim {di}: "
                                f"cpp={feat_buf[di]:.6f} vs ts={ts_vec[di]:.6f} (err={err:.2e})"
                            )
                    feat_checks += 1

                if "legalSigs" in st:
                    n_leg = lib.aoi_get_legal_sigs(state_buf, seat, sigs_buf, 65536)
                    if n_leg < 0:
                        raise RuntimeError("sigs_buf overflow")
                    raw_str = sigs_buf.value.decode("utf-8")
                    cpp_sigs = sorted(raw_str.split("\n")) if raw_str else []
                    ts_sigs = st["legalSigs"]
                    if cpp_sigs != ts_sigs:
                        only_cpp = [x for x in cpp_sigs if x not in ts_sigs][:10]
                        only_ts = [x for x in ts_sigs if x not in cpp_sigs][:10]
                        raise AssertionError(
                            f"Game {g_idx} ({seed}) step {step_i} (seat={seat}, exp={expansion}): "
                            f"legalSigs mismatch (cpp={len(cpp_sigs)} vs ts={len(ts_sigs)})\n"
                            f"  only_cpp={only_cpp}\n  only_ts={only_ts}"
                        )
                else:
                    n_leg = lib.aoi_legal_count(state_buf, seat)
                    if n_leg != st["nLegal"]:
                        n_leg2 = lib.aoi_get_legal_sigs(state_buf, seat, sigs_buf, 65536)
                        cpp_sigs = sorted(sigs_buf.value.decode("utf-8").split("\n")) if n_leg2 > 0 else []
                        raise AssertionError(
                            f"Game {g_idx} ({seed}) step {step_i} (seat={seat}): "
                            f"nLegal cpp={n_leg} vs ts={st['nLegal']} (chosen={st['sig']}, sample_cpp={cpp_sigs[:8]})"
                        )

                rc = lib.aoi_apply_move_by_sig(state_buf, seat, st["sig"].encode("utf-8"))
                if rc != 0:
                    lib.aoi_get_legal_sigs(state_buf, seat, sigs_buf, 65536)
                    cpp_sigs = sorted(sigs_buf.value.decode("utf-8").split("\n"))
                    raise AssertionError(
                        f"Game {g_idx} ({seed}) step {step_i}: chosen sig '{st['sig']}' not found in C++ legals: {cpp_sigs[:12]}"
                    )

                cs = lib.aoi_state_checksum(state_buf)
                if cs != st["cs"]:
                    raise AssertionError(
                        f"Game {g_idx} ({seed}) step {step_i} after '{st['sig']}': "
                        f"checksum cpp={cs} vs ts={st['cs']} (phase={lib.aoi_phase(state_buf)}, round={lib.aoi_round(state_buf)})"
                    )
                steps_checked += 1

            if lib.aoi_phase(state_buf) != 4:
                raise AssertionError(f"Game {g_idx} ({seed}) did not end in PHASE_ENDED")

            lib.aoi_get_final_scores(state_buf, final_buf)
            for p_i, ts_fs in enumerate(rec["finalScores"]):
                bd = ts_fs["breakdown"]
                exp_tuple = (
                    int(ts_fs["total"]),
                    int(bd["game"]),
                    int(bd["area"]),
                    int(bd["science"]),
                    int(bd["resources"]),
                    int(bd.get("chrono", 0)),
                )
                cpp_tuple = tuple(int(final_buf[p_i * 6 + k]) for k in range(6))
                if cpp_tuple != exp_tuple:
                    raise AssertionError(
                        f"Game {g_idx} ({seed}) seat {p_i} finalScores mismatch: cpp={cpp_tuple} vs ts={exp_tuple}"
                    )
            games_checked += 1

    elapsed = time.time() - t0
    return {
        "games": games_checked,
        "steps": steps_checked,
        "feat_checks": feat_checks,
        "max_feat_err": max_feat_err,
        "elapsed_sec": elapsed,
    }


class TestEngineParity(unittest.TestCase):
    def test_parity_fixtures(self):
        full_path = os.path.join(REPO_ROOT, "training", "data", "parity_fixtures.jsonl")
        smoke_path = os.path.join(REPO_ROOT, "training", "data", "parity_smoke.jsonl")
        target = full_path if os.path.exists(full_path) else smoke_path
        self.assertTrue(os.path.exists(target), f"Missing parity fixture file: {target}")
        res = verify_fixtures_file(target)
        print(
            f"\n[Parity OK] games={res['games']}, steps={res['steps']}, "
            f"feat_checks={res['feat_checks']}, max_feat_err={res['max_feat_err']:.2e}, "
            f"time={res['elapsed_sec']:.2f}s ({res['steps'] / max(1e-6, res['elapsed_sec']):.0f} steps/s)"
        )
        self.assertGreater(res["games"], 0)
        self.assertLessEqual(res["max_feat_err"], 1e-5)


if __name__ == "__main__":
    if "--fixtures" in sys.argv:
        idx = sys.argv.index("--fixtures")
        res = verify_fixtures_file(sys.argv[idx + 1])
        print(
            f"[Parity OK] games={res['games']}, steps={res['steps']}, "
            f"feat_checks={res['feat_checks']}, max_feat_err={res['max_feat_err']:.2e}, "
            f"time={res['elapsed_sec']:.2f}s ({res['steps'] / max(1e-6, res['elapsed_sec']):.0f} steps/s)"
        )
    else:
        unittest.main()
