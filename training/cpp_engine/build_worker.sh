#!/usr/bin/env bash
# 编译独立的 C++20 NN-Exp Gumbel-64 常驻推理进程 (packages/bot/native/aoi_exp_worker)
# 同时兼容 macOS (clang++) 与 Ubuntu Linux (g++ / clang++)，零 node-gyp / Python 依赖。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
OUT_DIR="$REPO_ROOT/packages/bot/native"
OUT_BIN="$OUT_DIR/aoi_exp_worker"

mkdir -p "$OUT_DIR"

CXX=""
if [ "$(uname -s)" = "Darwin" ]; then
    if [ -x /Library/Developer/CommandLineTools/usr/bin/clang++ ]; then
        CXX=/Library/Developer/CommandLineTools/usr/bin/clang++
    elif command -v clang++ >/dev/null 2>&1; then
        CXX=clang++
    fi
else
    if command -v g++ >/dev/null 2>&1; then
        CXX=g++
    elif command -v clang++ >/dev/null 2>&1; then
        CXX=clang++
    fi
fi

if [ -z "$CXX" ]; then
    echo "[build_worker] No C++20 compiler (g++/clang++) found; skipping native worker build." >&2
    exit 1
fi

ARCH="$(uname -m)"
FLAGS=(-std=c++2a -O3 -DNDEBUG -pthread "-I$SCRIPT_DIR/include")

if [ "$(uname -s)" = "Darwin" ]; then
    SDK=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk
    if [ -d "$SDK" ]; then
        FLAGS+=(-isysroot "$SDK")
    fi
    if [ "$ARCH" = "x86_64" ]; then
        FLAGS+=(-mavx2 -mfma)
    fi
else
    if [ "$ARCH" = "x86_64" ]; then
        # 优先检测宿主机是否支持 AVX2/FMA，避免老虚拟机报 SIGILL
        if grep -qE '\bavx2\b' /proc/cpuinfo 2>/dev/null && grep -qE '\bfma\b' /proc/cpuinfo 2>/dev/null; then
            FLAGS+=(-mavx2 -mfma)
        fi
    fi
fi

SRCS=(
    "$SCRIPT_DIR/src/topo_and_tables.cpp"
    "$SCRIPT_DIR/src/engine_setup.cpp"
    "$SCRIPT_DIR/src/engine_play.cpp"
    "$SCRIPT_DIR/src/encode_features.cpp"
    "$SCRIPT_DIR/src/encode_hex_graph.cpp"
    "$SCRIPT_DIR/src/simd_nn.cpp"
    "$SCRIPT_DIR/src/hex_gnn_nn.cpp"
    "$SCRIPT_DIR/src/gumbel_mcts.cpp"
    "$SCRIPT_DIR/src/worker_main.cpp"
)

echo "[build_worker] Compiling $OUT_BIN with $CXX (${ARCH})..."
OBJ_DIR="$(mktemp -d)"
trap 'rm -rf "$OBJ_DIR"' EXIT
OBJS=()
idx=0
for src in "${SRCS[@]}"; do
    obj="$OBJ_DIR/${idx}_$(basename "${src%.cpp}").o"
    "$CXX" "${FLAGS[@]}" -c "$src" -o "$obj"
    OBJS+=("$obj")
    idx=$((idx + 1))
done
"$CXX" "${FLAGS[@]}" "${OBJS[@]}" -o "$OUT_BIN"
chmod 755 "$OUT_BIN"
echo "[build_worker] Built: $OUT_BIN ($(du -h "$OUT_BIN" | cut -f1))"
