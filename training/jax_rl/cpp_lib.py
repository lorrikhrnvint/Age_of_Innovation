"""C++20 libaoi_fast 共享库的零拷贝 ctypes 封装（跨轮次 Gumbel MCTS 自对弈 + 多维双盲评测台）。"""
from __future__ import annotations

import ctypes
import os
import sys
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
CPP_ENGINE_DIR = os.path.join(REPO_ROOT, "training", "cpp_engine")
if CPP_ENGINE_DIR not in sys.path:
    sys.path.insert(0, CPP_ENGINE_DIR)
import build as cpp_build  # noqa: E402

SEARCH_ONE_TURN = 0
SEARCH_GUMBEL_64 = 1
SEARCH_GUMBEL_128 = 2
SEARCH_GUMBEL_256 = 3
SEARCH_GUMBEL_16 = 4
SEARCH_GUMBEL_32 = 5

SEARCH_MODE_MAP: Dict[str, int] = {
    "one_turn": SEARCH_ONE_TURN,
    "1turn": SEARCH_ONE_TURN,
    "gumbel16": SEARCH_GUMBEL_16,
    "gumbel32": SEARCH_GUMBEL_32,
    "gumbel64": SEARCH_GUMBEL_64,
    "gumbel128": SEARCH_GUMBEL_128,
    "gumbel256": SEARCH_GUMBEL_256,
}


class CSeatRecord(ctypes.Structure):
    """严格对齐 aoi_search.hpp 中的 aoi::SeatRecord POD 结构（48 字节）。"""

    _fields_ = [
        ("seed_idx", ctypes.c_int32),
        ("game_idx", ctypes.c_int32),
        ("seat", ctypes.c_uint8),
        ("is_candidate", ctypes.c_uint8),
        ("table_type", ctypes.c_uint8),
        ("is_expansion", ctypes.c_uint8),
        ("faction", ctypes.c_uint8),
        ("home_terrain", ctypes.c_uint8),
        ("palace_tile", ctypes.c_uint8),
        ("palace_built", ctypes.c_uint8),
        ("palace_build_round", ctypes.c_uint8),
        ("start_order", ctypes.c_uint8),
        ("draft_pick_fac", ctypes.c_uint8),
        ("draft_pick_pal", ctypes.c_uint8),
        ("total_vp", ctypes.c_int16),
        ("game_vp", ctypes.c_int16),
        ("area_vp", ctypes.c_int16),
        ("science_vp", ctypes.c_int16),
        ("resource_vp", ctypes.c_int16),
        ("chrono_vp", ctypes.c_int16),
        ("largest_area_size", ctypes.c_uint8),
        ("science_sum", ctypes.c_uint8),
        ("num_cities", ctypes.c_uint8),
        ("num_innovations", ctypes.c_uint8),
        ("num_competencies", ctypes.c_uint8),
        ("num_bridges", ctypes.c_uint8),
        ("rank_share_x12", ctypes.c_uint8),
        ("unlocks_gained", ctypes.c_uint8),
        ("unlocks_used", ctypes.c_uint8),
        ("chronos_placed", ctypes.c_uint8),
        ("chronos_unresolved", ctypes.c_uint8),
        ("first_pass_rounds", ctypes.c_uint8),
        ("max_search_round_span", ctypes.c_uint8),
        ("pad_", ctypes.c_uint8),
    ]


SEAT_RECORD_DTYPE = np.dtype(
    [
        ("seed_idx", "<i4"),
        ("game_idx", "<i4"),
        ("seat", "u1"),
        ("is_candidate", "u1"),
        ("table_type", "u1"),
        ("is_expansion", "u1"),
        ("faction", "u1"),
        ("home_terrain", "u1"),
        ("palace_tile", "u1"),
        ("palace_built", "u1"),
        ("palace_build_round", "u1"),
        ("start_order", "u1"),
        ("draft_pick_fac", "u1"),
        ("draft_pick_pal", "u1"),
        ("total_vp", "<i2"),
        ("game_vp", "<i2"),
        ("area_vp", "<i2"),
        ("science_vp", "<i2"),
        ("resource_vp", "<i2"),
        ("chrono_vp", "<i2"),
        ("largest_area_size", "u1"),
        ("science_sum", "u1"),
        ("num_cities", "u1"),
        ("num_innovations", "u1"),
        ("num_competencies", "u1"),
        ("num_bridges", "u1"),
        ("rank_share_x12", "u1"),
        ("unlocks_gained", "u1"),
        ("unlocks_used", "u1"),
        ("chronos_placed", "u1"),
        ("chronos_unresolved", "u1"),
        ("first_pass_rounds", "u1"),
        ("max_search_round_span", "u1"),
        ("pad_", "u1"),
    ],
    align=True,
)


class CSelfPlayOutput(ctypes.Structure):
    """严格对齐 aoi_search.hpp 中的 aoi::SelfPlayOutput。"""

    _fields_ = [
        ("max_val", ctypes.c_int),
        ("num_val", ctypes.c_int),
        ("val_feat", ctypes.POINTER(ctypes.c_float)),
        ("val_meta", ctypes.POINTER(ctypes.c_float)),
        ("val_bd", ctypes.POINTER(ctypes.c_float)),
        ("val_ms", ctypes.POINTER(ctypes.c_float)),
        ("max_pri", ctypes.c_int),
        ("num_pri", ctypes.c_int),
        ("pri_feat", ctypes.POINTER(ctypes.c_float)),
        ("pri_probs", ctypes.POINTER(ctypes.c_float)),
        ("pri_valid", ctypes.POINTER(ctypes.c_int32)),
        ("max_draft", ctypes.c_int),
        ("num_draft", ctypes.c_int),
        ("draft_feat", ctypes.POINTER(ctypes.c_float)),
        ("draft_target", ctypes.POINTER(ctypes.c_float)),
        ("max_place", ctypes.c_int),
        ("num_place", ctypes.c_int),
        ("place_feat", ctypes.POINTER(ctypes.c_float)),
        ("place_target", ctypes.POINTER(ctypes.c_float)),
    ]


class CHexDatasetOutput(ctypes.Structure):
    """严格对齐 aoi_hex_gnn.hpp 中的 aoi::HexDatasetOutput。"""

    _fields_ = [
        ("max_boards", ctypes.c_int),
        ("num_boards", ctypes.c_int),
        ("hex_feat", ctypes.POINTER(ctypes.c_float)),
        ("dyn_bits", ctypes.POINTER(ctypes.c_uint64)),
        ("player_feat", ctypes.POINTER(ctypes.c_float)),
        ("global_feat", ctypes.POINTER(ctypes.c_float)),
        ("td_base_v", ctypes.POINTER(ctypes.c_float)),
        ("td_base_h", ctypes.POINTER(ctypes.c_float)),
        ("seat_meta", ctypes.POINTER(ctypes.c_float)),
        ("seat_bd", ctypes.POINTER(ctypes.c_float)),
        ("seat_ms", ctypes.POINTER(ctypes.c_float)),
        ("max_pri", ctypes.c_int),
        ("num_pri", ctypes.c_int),
        ("pri_board_idx", ctypes.POINTER(ctypes.c_int32)),
        ("pri_seat", ctypes.POINTER(ctypes.c_uint8)),
        ("pri_feat96", ctypes.POINTER(ctypes.c_float)),
        ("pri_target_hex", ctypes.POINTER(ctypes.c_int8)),
        ("pri_probs", ctypes.POINTER(ctypes.c_float)),
        ("pri_valid", ctypes.POINTER(ctypes.c_int32)),
    ]


_LIB_SINGLETON: Optional[ctypes.CDLL] = None


def get_aoi_lib(force_rebuild: bool = False) -> ctypes.CDLL:
    global _LIB_SINGLETON
    if _LIB_SINGLETON is not None and not force_rebuild:
        return _LIB_SINGLETON

    lib_path = cpp_build.build_shared_lib(force=force_rebuild)
    lib = ctypes.CDLL(lib_path)

    lib.aoi_state_size.restype = ctypes.c_int
    lib.aoi_seat_record_size.restype = ctypes.c_int
    lib.aoi_selfplay_output_size.restype = ctypes.c_int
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
    lib.aoi_encode_draft_232_by_sig.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_char_p,
        ctypes.POINTER(ctypes.c_float),
    ]
    lib.aoi_encode_draft_232_by_sig.restype = ctypes.c_int
    lib.aoi_encode_place_80_by_sig.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_char_p,
        ctypes.POINTER(ctypes.c_float),
    ]
    lib.aoi_encode_place_80_by_sig.restype = ctypes.c_int

    lib.aoi_model_load.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int]
    lib.aoi_model_load.restype = ctypes.c_void_p
    lib.aoi_model_free.argtypes = [ctypes.c_void_p]
    lib.aoi_model_free.restype = None

    lib.aoi_model_predict_value.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_float),
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_int,
        ctypes.c_int,
    ]
    lib.aoi_model_predict_value.restype = ctypes.c_float
    lib.aoi_model_predict_prior.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_float)]
    lib.aoi_model_predict_prior.restype = ctypes.c_float
    lib.aoi_model_predict_draft.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_float)]
    lib.aoi_model_predict_draft.restype = ctypes.c_float
    lib.aoi_model_predict_place.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_float)]
    lib.aoi_model_predict_place.restype = ctypes.c_float

    lib.aoi_pick_agent_move_sig.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_float,
        ctypes.c_uint32,
        ctypes.c_char_p,
        ctypes.c_int,
        ctypes.POINTER(ctypes.c_int),
    ]
    lib.aoi_pick_agent_move_sig.restype = ctypes.c_int

    lib.aoi_run_arena.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_void_p,
    ]
    lib.aoi_run_arena.restype = ctypes.c_int

    lib.aoi_run_selfplay.argtypes = [
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_float,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_int,
        ctypes.POINTER(CSelfPlayOutput),
        ctypes.c_void_p,
    ]
    lib.aoi_run_selfplay.restype = ctypes.c_int

    lib.aoi_hex_dataset_output_size.restype = ctypes.c_int
    lib.aoi_model_has_hex_gnn.argtypes = [ctypes.c_void_p]
    lib.aoi_model_has_hex_gnn.restype = ctypes.c_int
    lib.aoi_get_static_hex_topo.argtypes = [
        ctypes.POINTER(ctypes.c_uint64),
        ctypes.POINTER(ctypes.c_uint64),
    ]
    lib.aoi_get_static_hex_topo.restype = None
    lib.aoi_encode_hex_graph.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_uint64),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_int),
        ctypes.POINTER(ctypes.c_int),
    ]
    lib.aoi_encode_hex_graph.restype = ctypes.c_int
    lib.aoi_hex_gnn_eval_encoded.argtypes = [
        ctypes.c_void_p,
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_uint64),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_float),
        ctypes.POINTER(ctypes.c_float),
        ctypes.c_int,
        ctypes.POINTER(ctypes.c_float),
        ctypes.c_int,
        ctypes.POINTER(ctypes.c_float),
        ctypes.c_int,
        ctypes.POINTER(ctypes.c_float),
    ]
    lib.aoi_hex_gnn_eval_encoded.restype = ctypes.c_int
    lib.aoi_run_hex_dataset_games.argtypes = [
        ctypes.c_void_p,
        ctypes.c_void_p,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_float,
        ctypes.c_float,
        ctypes.c_int,
        ctypes.POINTER(CHexDatasetOutput),
    ]
    lib.aoi_run_hex_dataset_games.restype = ctypes.c_int

    lib.aoi_init()
    c_rec_size = lib.aoi_seat_record_size()
    if c_rec_size != ctypes.sizeof(CSeatRecord) or c_rec_size != SEAT_RECORD_DTYPE.itemsize:
        raise RuntimeError(
            f"SeatRecord ABI size mismatch: cpp={c_rec_size}, ctypes={ctypes.sizeof(CSeatRecord)}, "
            f"dtype={SEAT_RECORD_DTYPE.itemsize}"
        )
    c_sp_size = lib.aoi_selfplay_output_size()
    if c_sp_size != ctypes.sizeof(CSelfPlayOutput):
        raise RuntimeError(
            f"SelfPlayOutput ABI size mismatch: cpp={c_sp_size}, ctypes={ctypes.sizeof(CSelfPlayOutput)}"
        )
    c_hx_size = lib.aoi_hex_dataset_output_size()
    if c_hx_size != ctypes.sizeof(CHexDatasetOutput):
        raise RuntimeError(
            f"HexDatasetOutput ABI size mismatch: cpp={c_hx_size}, ctypes={ctypes.sizeof(CHexDatasetOutput)}"
        )

    _LIB_SINGLETON = lib
    return lib


class CppNeuralModel:
    """RAII 包装 C++ aoi::NeuralModel 句柄。"""

    def __init__(self, path: str, lib: Optional[ctypes.CDLL] = None):
        self._lib = lib or get_aoi_lib()
        self.path = os.path.abspath(path)
        err_buf = ctypes.create_string_buffer(512)
        ptr = self._lib.aoi_model_load(self.path.encode("utf-8"), err_buf, 512)
        if not ptr:
            msg = err_buf.value.decode("utf-8", errors="replace")
            raise RuntimeError(f"Failed loading AOIW model '{self.path}': {msg}")
        self.ptr = ctypes.c_void_p(ptr)

    def close(self) -> None:
        if getattr(self, "ptr", None) and self.ptr.value:
            self._lib.aoi_model_free(self.ptr)
            self.ptr = ctypes.c_void_p(0)

    def __enter__(self) -> "CppNeuralModel":
        return self

    def __exit__(self, exc_type: Any, exc_val: Any, exc_tb: Any) -> None:
        self.close()

    def __del__(self) -> None:
        self.close()

    def predict_value(
        self,
        x512: np.ndarray,
        round_num: int,
        vp: float,
        is_expansion: bool,
        force_base: bool = False,
    ) -> float:
        arr = np.ascontiguousarray(x512, dtype=np.float32)
        if arr.size != 512:
            raise ValueError(f"Expected 512d vector, got {arr.shape}")
        return float(
            self._lib.aoi_model_predict_value(
                self.ptr,
                arr.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
                int(round_num),
                float(vp),
                1 if is_expansion else 0,
                1 if force_base else 0,
            )
        )

    def predict_prior(self, x96: np.ndarray) -> float:
        arr = np.ascontiguousarray(x96, dtype=np.float32)
        return float(
            self._lib.aoi_model_predict_prior(self.ptr, arr.ctypes.data_as(ctypes.POINTER(ctypes.c_float)))
        )

    def predict_draft(self, x232: np.ndarray) -> float:
        arr = np.ascontiguousarray(x232, dtype=np.float32)
        return float(
            self._lib.aoi_model_predict_draft(self.ptr, arr.ctypes.data_as(ctypes.POINTER(ctypes.c_float)))
        )

    def predict_place(self, x80: np.ndarray) -> float:
        arr = np.ascontiguousarray(x80, dtype=np.float32)
        return float(
            self._lib.aoi_model_predict_place(self.ptr, arr.ctypes.data_as(ctypes.POINTER(ctypes.c_float)))
        )


def parse_search_mode(mode: str | int) -> int:
    if isinstance(mode, int):
        return mode
    key = mode.strip().lower()
    if key not in SEARCH_MODE_MAP:
        raise ValueError(f"Unknown search mode '{mode}', expected one of {list(SEARCH_MODE_MAP.keys())}")
    return SEARCH_MODE_MAP[key]


def run_arena_cpp(
    candidate_model_path: str,
    baseline_model_path: str,
    num_seeds: int,
    expansion: bool = True,
    candidate_mode: str | int = SEARCH_GUMBEL_64,
    candidate_legacy: bool = False,
    candidate_opp_weight: float = 0.28,
    baseline_mode: str | int = SEARCH_ONE_TURN,
    baseline_legacy: bool = True,
    baseline_opp_weight: float = 0.0,
    seed_offset: int = 0,
    num_threads: int = 0,
) -> np.ndarray:
    """运行多线程 C++20 双盲换座评测（每 seed 8 局 = 4×(1A+3B) + 4×(3A+1B)），零拷贝返回 SeatRecord 结构化数组。"""
    lib = get_aoi_lib()
    if num_threads <= 0:
        num_threads = max(1, os.cpu_count() or 4)
    total_games = int(num_seeds) * 8
    records = np.zeros(total_games * 4, dtype=SEAT_RECORD_DTYPE)

    c_mode = parse_search_mode(candidate_mode)
    b_mode = parse_search_mode(baseline_mode)

    with CppNeuralModel(candidate_model_path, lib) as cand_m, CppNeuralModel(baseline_model_path, lib) as base_m:
        lib.aoi_run_arena(
            cand_m.ptr,
            c_mode,
            1 if candidate_legacy else 0,
            float(candidate_opp_weight),
            base_m.ptr,
            b_mode,
            1 if baseline_legacy else 0,
            float(baseline_opp_weight),
            int(num_seeds),
            int(seed_offset),
            1 if expansion else 0,
            int(num_threads),
            records.ctypes.data_as(ctypes.c_void_p),
        )
    return records


def run_selfplay_cpp(
    model_path: str,
    num_games: int,
    search_mode: str | int = SEARCH_GUMBEL_64,
    opp_weight: float = 0.28,
    gumbel_scale: float = 1.0,
    seed_offset: int = 0,
    expansion_ratio: float = 0.70,
    num_threads: int = 0,
) -> Tuple[Dict[str, np.ndarray], np.ndarray]:
    """多线程 C++20 跨轮次 Gumbel MCTS 自对弈，零拷贝返回训练批次字典与对局 SeatRecord 统计数组。"""
    lib = get_aoi_lib()
    if num_threads <= 0:
        num_threads = max(1, os.cpu_count() or 4)

    # 每局 4 人约 240~290 条 value 快照、90~130 条 root Gumbel 策略样本、16 条轮抽、16 条落位
    max_val = max(512, int(num_games) * 340)
    max_pri = max(256, int(num_games) * 180)
    max_draft = max(128, int(num_games) * 32)
    max_place = max(128, int(num_games) * 36)

    val_feat = np.zeros((max_val, 512), dtype=np.float32)
    val_meta = np.zeros((max_val, 6), dtype=np.float32)
    val_bd = np.zeros((max_val, 5), dtype=np.float32)
    val_ms = np.zeros((max_val, 10), dtype=np.float32)

    pri_feat = np.zeros((max_pri, 8, 96), dtype=np.float32)
    pri_probs = np.zeros((max_pri, 8), dtype=np.float32)
    pri_valid = np.zeros((max_pri,), dtype=np.int32)

    draft_feat = np.zeros((max_draft, 232), dtype=np.float32)
    draft_target = np.zeros((max_draft,), dtype=np.float32)

    place_feat = np.zeros((max_place, 80), dtype=np.float32)
    place_target = np.zeros((max_place,), dtype=np.float32)

    records = np.zeros(int(num_games) * 4, dtype=SEAT_RECORD_DTYPE)

    sp_out = CSelfPlayOutput()
    sp_out.max_val = max_val
    sp_out.num_val = 0
    sp_out.val_feat = val_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.val_meta = val_meta.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.val_bd = val_bd.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.val_ms = val_ms.ctypes.data_as(ctypes.POINTER(ctypes.c_float))

    sp_out.max_pri = max_pri
    sp_out.num_pri = 0
    sp_out.pri_feat = pri_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.pri_probs = pri_probs.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.pri_valid = pri_valid.ctypes.data_as(ctypes.POINTER(ctypes.c_int32))

    sp_out.max_draft = max_draft
    sp_out.num_draft = 0
    sp_out.draft_feat = draft_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.draft_target = draft_target.ctypes.data_as(ctypes.POINTER(ctypes.c_float))

    sp_out.max_place = max_place
    sp_out.num_place = 0
    sp_out.place_feat = place_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    sp_out.place_target = place_target.ctypes.data_as(ctypes.POINTER(ctypes.c_float))

    mode_int = parse_search_mode(search_mode)
    with CppNeuralModel(model_path, lib) as mdl:
        lib.aoi_run_selfplay(
            mdl.ptr,
            mode_int,
            float(opp_weight),
            float(gumbel_scale),
            int(num_games),
            int(seed_offset),
            float(expansion_ratio),
            int(num_threads),
            ctypes.byref(sp_out),
            records.ctypes.data_as(ctypes.c_void_p),
        )

    nv = int(sp_out.num_val)
    np_cnt = int(sp_out.num_pri)
    nd = int(sp_out.num_draft)
    npl = int(sp_out.num_place)

    batch = {
        "val_feat": val_feat[:nv].copy(),
        "val_meta": val_meta[:nv].copy(),
        "val_bd": val_bd[:nv].copy(),
        "val_ms": val_ms[:nv].copy(),
        "pri_feat": pri_feat[:np_cnt].copy(),
        "pri_probs": pri_probs[:np_cnt].copy(),
        "pri_valid": pri_valid[:np_cnt].copy(),
        "draft_feat": draft_feat[:nd].copy(),
        "draft_target": draft_target[:nd].copy(),
        "place_feat": place_feat[:npl].copy(),
        "place_target": place_target[:npl].copy(),
    }
    return batch, records


def get_static_hex_topo_cpp() -> Tuple[np.ndarray, np.ndarray]:
    """返回 C++ 预计算的 81 格静态邻接 Bit81: (land_bits[81, 2], bridge_pot_bits[81, 2]) uint64。"""
    lib = get_aoi_lib()
    land = np.zeros((81, 2), dtype=np.uint64)
    bpot = np.zeros((81, 2), dtype=np.uint64)
    lib.aoi_get_static_hex_topo(
        land.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64)),
        bpot.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64)),
    )
    return land, bpot


def eval_hex_gnn_encoded_cpp(
    model: CppNeuralModel,
    hex_feat: np.ndarray,
    dyn_bits: np.ndarray,
    player_feat: np.ndarray,
    global_feat: np.ndarray,
    td_base_v: np.ndarray,
    td_base_h: np.ndarray,
    is_expansion: bool,
    prior_seat: int = 0,
    feat96: Optional[np.ndarray] = None,
    target_hex: int = -1,
) -> Tuple[np.ndarray, float]:
    """在 C++20 SIMD 引擎上直接前向评测单个已编码盘面的 AOIW-v2 Hex-GNN（用于 Python-C++ 数值等价单测）。"""
    lib = model._lib
    hf = np.ascontiguousarray(hex_feat, dtype=np.float32)
    db = np.ascontiguousarray(dyn_bits, dtype=np.uint64)
    pf = np.ascontiguousarray(player_feat, dtype=np.float32)
    gf = np.ascontiguousarray(global_feat, dtype=np.float32)
    tv = np.ascontiguousarray(td_base_v, dtype=np.float32)
    th = np.ascontiguousarray(td_base_h, dtype=np.float32)
    out_sc = np.zeros((4,), dtype=np.float32)
    out_pri = ctypes.c_float(0.0)
    f96_arr = np.ascontiguousarray(feat96, dtype=np.float32) if feat96 is not None else None
    f96_ptr = f96_arr.ctypes.data_as(ctypes.POINTER(ctypes.c_float)) if f96_arr is not None else None
    ok = lib.aoi_hex_gnn_eval_encoded(
        model.ptr,
        hf.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        db.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64)),
        pf.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        gf.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        tv.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        th.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        1 if is_expansion else 0,
        out_sc.ctypes.data_as(ctypes.POINTER(ctypes.c_float)),
        int(prior_seat),
        f96_ptr,
        int(target_hex),
        ctypes.byref(out_pri),
    )
    if not ok:
        raise RuntimeError("Model does not have AOIW-v2 Hex-GNN loaded")
    return out_sc, float(out_pri.value)


def run_hex_dataset_cpp(
    teacher_model_path: str,
    base_model_path: str,
    num_games: int,
    teacher_mode: str = "gumbel128",
    seed_offset: int = 0,
    expansion_ratio: float = 0.55,
    mixed_table_ratio: float = 0.30,
    num_threads: int = 0,
) -> Dict[str, np.ndarray]:
    """多线程 C++20 导出全图 81 格动态图 + 4 人状态 + TD/Q_root + 空间先验离线训练批次。"""
    lib = get_aoi_lib()
    if num_threads <= 0:
        num_threads = max(1, os.cpu_count() or 4)

    max_boards = max(512, int(num_games) * 160)
    max_pri = max(512, int(num_games) * 150)

    hex_feat = np.zeros((max_boards, 81, 40), dtype=np.float32)
    dyn_bits = np.zeros((max_boards, 2, 81, 2), dtype=np.uint64)
    player_feat = np.zeros((max_boards, 4, 160), dtype=np.float32)
    global_feat = np.zeros((max_boards, 128), dtype=np.float32)
    td_base_v = np.zeros((max_boards, 4), dtype=np.float32)
    td_base_h = np.zeros((max_boards, 4, 224), dtype=np.float32)
    seat_meta = np.zeros((max_boards, 4, 6), dtype=np.float32)
    seat_bd = np.zeros((max_boards, 4, 5), dtype=np.float32)
    seat_ms = np.zeros((max_boards, 4, 10), dtype=np.float32)

    pri_board_idx = np.zeros((max_pri,), dtype=np.int32)
    pri_seat = np.zeros((max_pri,), dtype=np.uint8)
    pri_feat96 = np.zeros((max_pri, 8, 96), dtype=np.float32)
    pri_target_hex = np.zeros((max_pri, 8), dtype=np.int8)
    pri_probs = np.zeros((max_pri, 8), dtype=np.float32)
    pri_valid = np.zeros((max_pri,), dtype=np.int32)

    out_buf = CHexDatasetOutput()
    out_buf.max_boards = max_boards
    out_buf.num_boards = 0
    out_buf.hex_feat = hex_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.dyn_bits = dyn_bits.ctypes.data_as(ctypes.POINTER(ctypes.c_uint64))
    out_buf.player_feat = player_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.global_feat = global_feat.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.td_base_v = td_base_v.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.td_base_h = td_base_h.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.seat_meta = seat_meta.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.seat_bd = seat_bd.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.seat_ms = seat_ms.ctypes.data_as(ctypes.POINTER(ctypes.c_float))

    out_buf.max_pri = max_pri
    out_buf.num_pri = 0
    out_buf.pri_board_idx = pri_board_idx.ctypes.data_as(ctypes.POINTER(ctypes.c_int32))
    out_buf.pri_seat = pri_seat.ctypes.data_as(ctypes.POINTER(ctypes.c_uint8))
    out_buf.pri_feat96 = pri_feat96.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.pri_target_hex = pri_target_hex.ctypes.data_as(ctypes.POINTER(ctypes.c_int8))
    out_buf.pri_probs = pri_probs.ctypes.data_as(ctypes.POINTER(ctypes.c_float))
    out_buf.pri_valid = pri_valid.ctypes.data_as(ctypes.POINTER(ctypes.c_int32))

    mode_int = parse_search_mode(teacher_mode)
    with CppNeuralModel(teacher_model_path, lib) as tm, CppNeuralModel(base_model_path, lib) as bm:
        lib.aoi_run_hex_dataset_games(
            tm.ptr,
            bm.ptr,
            mode_int,
            int(num_games),
            int(seed_offset),
            float(expansion_ratio),
            float(mixed_table_ratio),
            int(num_threads),
            ctypes.byref(out_buf),
        )

    nb = int(out_buf.num_boards)
    np_cnt = int(out_buf.num_pri)
    if nb >= max_boards or np_cnt >= max_pri:
        raise RuntimeError(
            f"HexDatasetOutput buffer saturated (boards={nb}/{max_boards}, pri={np_cnt}/{max_pri}); increase buffer multiplier!"
        )
    return {
        "hex_feat": hex_feat[:nb].copy(),
        "dyn_bits": dyn_bits[:nb].copy(),
        "player_feat": player_feat[:nb].copy(),
        "global_feat": global_feat[:nb].copy(),
        "td_base_v": td_base_v[:nb].copy(),
        "td_base_h": td_base_h[:nb].copy(),
        "seat_meta": seat_meta[:nb].copy(),
        "seat_bd": seat_bd[:nb].copy(),
        "seat_ms": seat_ms[:nb].copy(),
        "pri_board_idx": pri_board_idx[:np_cnt].copy(),
        "pri_seat": pri_seat[:np_cnt].copy(),
        "pri_feat96": pri_feat96[:np_cnt].copy(),
        "pri_target_hex": pri_target_hex[:np_cnt].copy(),
        "pri_probs": pri_probs[:np_cnt].copy(),
        "pri_valid": pri_valid[:np_cnt].copy(),
    }
