#!/usr/bin/env python3
"""零外部依赖跨平台构建脚本（支持 macOS CommandLineTools 与 Colab Linux g++/clang++）。"""
import glob
import os
import platform
import shutil
import subprocess
import sys


def build_shared_lib(force: bool = False) -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    build_dir = os.path.join(here, "build")
    os.makedirs(build_dir, exist_ok=True)

    sys_name = platform.system().lower()
    ext = ".dylib" if sys_name == "darwin" else ".so"
    out_lib = os.path.join(build_dir, "libaoi_fast" + ext)

    sources = sorted(
        p for p in glob.glob(os.path.join(here, "src", "*.cpp"))
        if os.path.basename(p) != "worker_main.cpp"
    )
    headers = sorted(glob.glob(os.path.join(here, "include", "*.hpp"))) + sorted(
        glob.glob(os.path.join(here, "src", "*.hpp"))
    )
    if not sources:
        raise RuntimeError("No C++ source files found in training/cpp_engine/src")

    if not force and os.path.exists(out_lib):
        lib_mtime = os.path.getmtime(out_lib)
        newest_src = max(os.path.getmtime(p) for p in (sources + headers))
        if lib_mtime >= newest_src:
            return out_lib

    if sys_name == "darwin":
        clt_clang = "/Library/Developer/CommandLineTools/usr/bin/clang++"
        sdk_path = "/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk"
        cxx = clt_clang if os.path.exists(clt_clang) else (shutil.which("clang++") or "clang++")
        cmd = [cxx, "-std=c++2a", "-O3", "-DNDEBUG", "-shared", "-fPIC", "-pthread"]
        if os.path.exists(sdk_path):
            cmd.extend(["-isysroot", sdk_path])
        if platform.machine() in ("x86_64", "amd64"):
            cmd.extend(["-mavx2", "-mfma"])
    else:
        cxx = os.environ.get("CXX") or shutil.which("g++") or shutil.which("clang++") or "g++"
        cmd = [cxx, "-std=c++20", "-O3", "-DNDEBUG", "-shared", "-fPIC", "-pthread", "-march=native"]

    cmd.extend(["-I", os.path.join(here, "include")])
    cmd.extend(sources)
    cmd.extend(["-o", out_lib])

    print("[build.py] Compiling:", " ".join(cmd))
    subprocess.run(cmd, check=True)
    print("[build.py] Built:", out_lib)
    return out_lib


if __name__ == "__main__":
    force_flag = "--force" in sys.argv
    build_shared_lib(force=force_flag)
