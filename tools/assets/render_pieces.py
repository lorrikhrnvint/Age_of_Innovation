#!/usr/bin/env python3
"""把 素材/Models 里的 3D 棋子模型（Tabletop Simulator 的 .obj）渲染成图片，
放进 apps/frontend/public/game-assets/piece/，地图、规划板、学科板上的木头棋子都用这些图。

每种棋子 × 8 种颜色（7 种家园地形 + 中立），一张 256 × 256 的透明 PNG，文件名是"种类-颜色.png"。
附楼（紫色楔形块）没有模型，在这里用几个三角形拼出来，只有一张 annex-neutral.png。
所有图用同一个相机、同一个比例：模型的底面中心都落在图上同一个点（ANCHOR），前端按这个点摆。

这里自己写了一个很小的渲染器（只用 numpy 和 Pillow），不用装 3D 软件：
  1. 读 .obj 的顶点和三角形，缩放到规定的大小，底面中心挪到原点
  2. 正交相机从左前上方看过去（仰角 42°），把每个三角形投影到图上
  3. 逐个三角形"涂色"：近的盖住远的（深度缓冲，z-buffer）；每个面按朝向算光照，再叠一层木纹
  4. 先画 4 倍大，再缩小，边缘就不会有锯齿

用法（在仓库根目录运行）：
    python3 tools/assets/render_pieces.py
需要 numpy 和 Pillow。模型和生成的图都不提交（素材/ 和 game-assets/ 在 .gitignore 里）。
"""
from __future__ import annotations

import math
from pathlib import Path
import sys

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / "素材" / "Models"
OUT = ROOT / "apps" / "frontend" / "public" / "game-assets" / "piece"

# 种类 -> (模型文件名末尾, 最长的一边有多长)。长度的单位：地图上一格宽 3
PIECES: dict[str, tuple[str, float]] = {
    "workshop": ("EB0F3E.obj", 1.05),
    "guild": ("B1351B.obj", 1.35),
    "school": ("535686.obj", 1.15),
    "university": ("C1B642.obj", 1.5),
    "palace": ("581D4B.obj", 1.5),
    "monument": ("4CAB23.obj", 1.45),
    "tower": ("31DC85.obj", 1.45),
    "scholar": ("HmcSEh.obj", 1.1),
    "marker": ("390895.obj", 0.95),  # 状态标记
    "cube": ("E9B96C.obj", 0.62),  # 轨道标记
}

# 没有模型、在这里直接拼出来的棋子：种类 -> 颜色（只出一种颜色，文件名照样是"种类-neutral.png"）
ANNEX_COLOR = "#8048D0"  # 附楼：紫色楔形块（中立的，谁拿到都一样）

# 棋子的颜色：比地形色（colors.ts 的 TERRAIN_COLOR）更鲜艳，和地图、规划板上印的画面分得开
COLORS: dict[str, str] = {
    "desert": "#FFC414",
    "plains": "#6B3A1C",  # 深巧克力棕：原来的橙棕（#B9531A）打上光以后和荒地的红色分不太开
    "swamp": "#1C1C21",
    "lake": "#1A7BE6",
    "forest": "#12A03C",
    "mountain": "#6E7B8C",  # 石板灰：比山地格子深，也和中立的米白、学科板上浅色的医学塔分得开
    "wasteland": "#EE2418",
    "neutral": "#F1E8D4",
}

SIZE = 256  # 输出图的边长（像素）
SS = 4  # 先画几倍大
HALF = 1.4  # 图的一半对应多长：整张图是 2.8 × 2.8
LOOK = np.array([0.0, 0.45, 0.0])  # 相机看的点
ELEVATION, AZIMUTH = math.radians(42), math.radians(-22)

# 光：上方的天光 + 左上的主光 + 右后方一点冷色的轮廓光（和 three.js 里试出来的样稿一样）
SKY, GROUND = np.array([1.0, 1.0, 1.0]), np.array([0.19, 0.19, 0.22])
KEY_DIR, KEY = np.array([-3.0, 6.0, 4.0]), 1.0
RIM_DIR, RIM = np.array([4.0, 2.0, -3.0]), np.array([0.55, 0.62, 0.72])


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def linear_to_srgb(c: np.ndarray) -> np.ndarray:
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def unit(v: np.ndarray) -> np.ndarray:
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


def load_obj(path: Path) -> np.ndarray:
    """读 .obj，返回所有三角形：形状 (三角形数, 3 个顶点, xyz)。多边形按扇形拆成三角形"""
    verts: list[list[float]] = []
    tris: list[tuple[int, int, int]] = []
    for line in path.read_text(errors="ignore").splitlines():
        if line.startswith("v "):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("f "):
            # 每个顶点写成 "v/vt/vn"，只要第一个数；负数表示"倒数第几个"
            idx = [int(p.split("/")[0]) for p in line.split()[1:]]
            idx = [i - 1 if i > 0 else len(verts) + i for i in idx]
            for k in range(1, len(idx) - 1):
                tris.append((idx[0], idx[k], idx[k + 1]))
    return np.array(verts)[np.array(tris)]


def normalize(tris: np.ndarray, longest: float) -> np.ndarray:
    """缩放到最长边 = longest，底面中心挪到原点"""
    lo, hi = tris.reshape(-1, 3).min(0), tris.reshape(-1, 3).max(0)
    tris = tris * (longest / (hi - lo).max())
    lo, hi = tris.reshape(-1, 3).min(0), tris.reshape(-1, 3).max(0)
    return tris - np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])


def camera() -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """正交相机：位置、朝前、朝右、朝上三个方向"""
    pos = LOOK + 10 * np.array([math.sin(AZIMUTH) * math.cos(ELEVATION), math.sin(ELEVATION), math.cos(AZIMUTH) * math.cos(ELEVATION)])
    fwd = unit(LOOK - pos)
    right = unit(np.cross(fwd, [0.0, 1.0, 0.0]))
    up = np.cross(right, fwd)
    return pos, fwd, right, up


def anchor() -> tuple[float, float]:
    """原点（棋子底面中心）在图上的位置，0~1。前端 pieces.tsx 的 SPRITE_ANCHOR 要和这个一样"""
    _, _, right, up = camera()
    p = -LOOK
    return (p @ right / HALF + 1) / 2, (1 - p @ up / HALF) / 2


def render(tris: np.ndarray, color: str) -> Image.Image:
    n = SIZE * SS
    pos, fwd, right, up = camera()
    rel = tris - LOOK
    sx = (rel @ right / HALF + 1) / 2 * n  # 屏幕坐标（像素）
    sy = (1 - rel @ up / HALF) / 2 * n
    depth = (tris - pos) @ fwd  # 离相机多远

    # 每个面的朝向（法线）。模型里有的面是反着绕的，统一翻成朝向相机的一面
    normals = unit(np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0]))
    normals[(normals @ fwd) > 0] *= -1

    # 每个面的光照（平涂：一个面一个亮度），在线性颜色空间里算
    albedo = srgb_to_linear(np.array([int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]))
    hemi = GROUND + (SKY - GROUND) * ((normals[:, 1:2] + 1) / 2)
    key = KEY * np.clip(normals @ unit(KEY_DIR), 0, None)[:, None]
    rim = RIM * np.clip(normals @ unit(RIM_DIR), 0, None)[:, None]
    diffuse = albedo * (0.34 * hemi + key + 0.25 * rim)
    # 清漆：主光的一点高光（Blinn-Phong），再加一层朝上的面反射的天光（黑色棋子也看得出形状）
    half = unit(unit(KEY_DIR) - fwd)
    spec = 0.3 * np.clip(normals @ half, 0, None) ** 30 + 0.012 * (normals[:, 1] + 1) / 2

    rgb = np.zeros((n, n, 3))
    zbuf = np.full((n, n), np.inf)
    for t in range(len(tris)):
        x, y, z = sx[t], sy[t], depth[t]
        x0, x1 = max(int(x.min()), 0), min(int(x.max()) + 1, n - 1)
        y0, y1 = max(int(y.min()), 0), min(int(y.max()) + 1, n - 1)
        if x0 > x1 or y0 > y1:
            continue
        px, py = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        # 重心坐标：像素在三角形里面时三个都 ≥ 0
        d = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2])
        if abs(d) < 1e-9:
            continue
        w0 = ((y[1] - y[2]) * (px - x[2]) + (x[2] - x[1]) * (py - y[2])) / d
        w1 = ((y[2] - y[0]) * (px - x[2]) + (x[0] - x[2]) * (py - y[2])) / d
        w2 = 1 - w0 - w1
        inside = (w0 >= -1e-6) & (w1 >= -1e-6) & (w2 >= -1e-6)
        if not inside.any():
            continue
        pz = w0 * z[0] + w1 * z[1] + w2 * z[2]
        win = zbuf[y0:y1 + 1, x0:x1 + 1]
        draw = inside & (pz < win)
        if not draw.any():
            continue
        win[draw] = pz[draw]
        # 木纹：按这个点在模型上的位置，沿高度方向一圈圈的纹路
        p = w0[..., None] * tris[t, 0] + w1[..., None] * tris[t, 1] + w2[..., None] * tris[t, 2]
        g = np.sin(p[..., 1] * 55 + np.sin(p[..., 0] * 7 + p[..., 2] * 5) * 2.5)
        g2 = np.sin(p[..., 1] * 13 + p[..., 0] * 3)
        grain = (0.95 + 0.035 * g + 0.02 * g2)[..., None]
        rgb[y0:y1 + 1, x0:x1 + 1][draw] = (diffuse[t] * grain + spec[t])[draw]

    alpha = np.isfinite(zbuf).astype(float)
    img = np.dstack([linear_to_srgb(rgb) * 255, alpha * 255]).astype(np.uint8)
    return Image.fromarray(img, "RGBA").resize((SIZE, SIZE), Image.Resampling.LANCZOS)


def extrude_xy(poly: list[tuple[float, float]], thickness: float, z_center: float = 0.0) -> np.ndarray:
    """把逆时针 2D 轮廓 (x, y) 沿 z 轴挤出成闭合 3D 木头网格（用扇形/耳切拆面，兼容轻微凹多边形）"""
    z0, z1 = z_center - thickness / 2, z_center + thickness / 2
    n = len(poly)
    tris: list[tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]] = []
    # 侧面一圈
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        a, b = (x0, y0, z0), (x1, y1, z0)
        c, d = (x1, y1, z1), (x0, y0, z1)
        tris.append((a, b, c))
        tris.append((a, c, d))
    # 前后面：耳切三角化，支持凹多边形（船帆、H 型船坞）
    idx = list(range(n))

    def cross2(o: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    def in_tri(p: tuple[float, float], a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]) -> bool:
        c1, c2, c3 = cross2(a, b, p), cross2(b, c, p), cross2(c, a, p)
        return (c1 >= -1e-9 and c2 >= -1e-9 and c3 >= -1e-9) or (c1 <= 1e-9 and c2 <= 1e-9 and c3 <= 1e-9)

    area = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n))
    ccw = area > 0
    guard = 0
    while len(idx) > 3 and guard < n * n:
        guard += 1
        cut = False
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            p0, p1, p2 = poly[i0], poly[i1], poly[i2]
            turn = cross2(p0, p1, p2)
            if (turn <= 1e-9) if ccw else (turn >= -1e-9):
                continue
            if any(in_tri(poly[j], p0, p1, p2) for j in idx if j not in (i0, i1, i2)):
                continue
            tris.append(((p0[0], p0[1], z1), (p1[0], p1[1], z1), (p2[0], p2[1], z1)))
            tris.append(((p0[0], p0[1], z0), (p2[0], p2[1], z0), (p1[0], p1[1], z0)))
            idx.pop(k)
            cut = True
            break
        if not cut:
            break
    if len(idx) == 3:
        p0, p1, p2 = poly[idx[0]], poly[idx[1]], poly[idx[2]]
        tris.append(((p0[0], p0[1], z1), (p1[0], p1[1], z1), (p2[0], p2[1], z1)))
        tris.append(((p0[0], p0[1], z0), (p2[0], p2[1], z0), (p1[0], p1[1], z0)))
    return np.array(tris, dtype=float)


def rotate_y(tris: np.ndarray, yaw_deg: float) -> np.ndarray:
    t = math.radians(yaw_deg)
    turn = np.array([[math.cos(t), 0, math.sin(t)], [0, 1, 0], [-math.sin(t), 0, math.cos(t)]])
    return tris @ turn.T


def box_mesh(x0: float, x1: float, y0: float, y1: float, z0: float, z1: float) -> np.ndarray:
    """长方体木块（6 个面 12 个三角形）"""
    p = [
        (x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
        (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1),
    ]
    quads = [
        (0, 1, 2, 3), (4, 5, 6, 7), (0, 1, 5, 4),
        (2, 3, 7, 6), (0, 3, 7, 4), (1, 2, 6, 5),
    ]
    tris = []
    for a, b, c, d in quads:
        tris.append((p[a], p[b], p[c]))
        tris.append((p[a], p[c], p[d]))
    return np.array(tris, dtype=float)


def shipyard_mesh() -> np.ndarray:
    """船扩船厂棋子：照船扩面板上的 H 型木头剪影——两侧双码头栈桥 + 中间带船坞开口的横梁"""
    # 沿 x-z 平面平铺再竖直挤出 y（高 0.58），H 型带两端船坞凹槽
    h_poly = [
        (-0.62, -0.54), (-0.18, -0.54), (-0.18, -0.22), (0.18, -0.22), (0.18, -0.54), (0.62, -0.54),
        (0.62, 0.54), (0.18, 0.54), (0.18, 0.22), (-0.18, 0.22), (-0.18, 0.54), (-0.62, 0.54),
    ]
    raw = extrude_xy(h_poly, thickness=0.58, z_center=0.29)
    # 把 extrude_xy 的 (x, y, z) 换成 (x, z, y) 让挤出方向朝上（y 轴）
    base = np.stack([raw[..., 0], raw[..., 2], raw[..., 1]], axis=-1)
    # 中间横梁上方加一层略高的船坞顶棚，立体感更接近宫殿/大学
    roof = box_mesh(-0.28, 0.28, 0.58, 0.80, -0.22, 0.22)
    return normalize(rotate_y(np.concatenate([base, roof], axis=0), 18), 1.68)


def ship_mesh() -> np.ndarray:
    """船扩帆船木头米宝：照城片10 / 船扩面板图标——梯形船体 + 挺拔斜切主帆"""
    hull_and_sail = [
        (-0.46, 0.00), (0.48, 0.00), (0.62, 0.34), (0.24, 0.34),
        (0.32, 0.92), (0.04, 1.24), (-0.18, 0.34), (-0.60, 0.34),
    ]
    tris = extrude_xy(hull_and_sail, thickness=0.34)
    return normalize(rotate_y(tris, -18), 1.55)


def mark_mesh() -> np.ndarray:
    """船扩贸易标记：木质盾牌徽章（正面带凸起小浮雕边），裁成 141:189 比例"""
    shield = [
        (0.00, 0.00), (0.34, 0.26), (0.48, 0.64), (0.48, 1.18),
        (0.00, 1.26), (-0.48, 1.18), (-0.48, 0.64), (-0.34, 0.26),
    ]
    body = extrude_xy(shield, thickness=0.20, z_center=0.0)
    # 正面中间一块小方形木箱浮雕，让人一眼认出是贸易标记
    crate = box_mesh(-0.22, 0.22, 0.44, 0.86, 0.08, 0.17)
    tris = np.concatenate([body, crate], axis=0)
    # 稍微向后仰一点，让正交相机（仰角 42°）看盾牌正面更清楚
    tilt = math.radians(-24)
    rx = np.array([[1, 0, 0], [0, math.cos(tilt), -math.sin(tilt)], [0, math.sin(tilt), math.cos(tilt)]])
    return normalize(rotate_y(tris @ rx.T, 12), 1.45)


def fit_sprite(img: Image.Image, target_w: int, target_h: int, pad: int = 8) -> Image.Image:
    """把渲染好的透明 PNG 紧裁并居中放进 target_w × target_h 画布，避免小图标留白过多"""
    bbox = img.getbbox()
    if bbox is None:
        return img.resize((target_w, target_h), Image.Resampling.LANCZOS)
    cropped = img.crop(bbox)
    max_w, max_h = target_w - pad * 2, target_h - pad * 2
    scale = min(max_w / cropped.width, max_h / cropped.height)
    nw, nh = max(1, round(cropped.width * scale)), max(1, round(cropped.height * scale))
    resized = cropped.resize((nw, nh), Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", (target_w, target_h), (0, 0, 0, 0))
    canvas.paste(resized, ((target_w - nw) // 2, (target_h - nh) // 2), resized)
    return canvas


def wedge(length: float = 0.7, depth: float = 0.5, height: float = 0.42, yaw: float = -100) -> np.ndarray:
    """楔形块（附楼）：底面是长方形，后边高、前边贴地，两头是直角三角形。
    再绕竖直方向转 yaw 度，让一头的三角形和斜面都朝着相机，一眼看得出是楔形"""
    x, z = length / 2, depth / 2
    a, b, c, d = (-x, 0, -z), (x, 0, -z), (x, 0, z), (-x, 0, z)  # 底面四个角（后左、后右、前右、前左）
    e, f = (-x, height, -z), (x, height, -z)  # 后面那条高的棱
    quads = [(a, b, c, d), (a, b, f, e), (e, f, c, d)]  # 底面、后面、斜面
    tris = [(q[0], q[1], q[2]) for q in quads] + [(q[0], q[2], q[3]) for q in quads]
    tris += [(a, d, e), (b, c, f)]  # 左右两个三角形
    t = math.radians(yaw)
    turn = np.array([[math.cos(t), 0, math.sin(t)], [0, 1, 0], [-math.sin(t), 0, math.cos(t)]])
    return np.array(tris, dtype=float) @ turn.T


def find_model(suffix: str) -> Path | None:
    matches = [p for p in MODELS.glob("*.obj") if p.name.endswith(suffix)]
    return matches[0] if len(matches) == 1 else None


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    # 附楼不用模型，先画出来
    render(wedge(), ANNEX_COLOR).save(OUT / "annex-neutral.png", optimize=True)
    made = 1
    print("  annex：楔形块")
    # 船扩的 3 种棋子（船厂 / 帆船 / 贸易标记）：没有 .obj 模型，用同一套 3D 木头渲染器生成 8 种颜色
    yard_tris = shipyard_mesh()
    ship_tris = ship_mesh()
    mark_tris = mark_mesh()
    for color_id, color in COLORS.items():
        render(yard_tris, color).save(OUT / f"shipyard-{color_id}.png", optimize=True)
        fit_sprite(render(ship_tris, color), 224, 250, pad=8).save(OUT / f"ship-{color_id}.png", optimize=True)
        fit_sprite(render(mark_tris, color), 212, 284, pad=8).save(OUT / f"mark-{color_id}.png", optimize=True)
        made += 3
    print(f"  shipyard / ship / mark：各 8 色（{len(yard_tris)} / {len(ship_tris)} / {len(mark_tris)} 个三角形）")
    if not MODELS.is_dir():
        print(f"找不到模型文件夹 {MODELS.relative_to(ROOT)}", file=sys.stderr)
        return 1
    missing = []
    for kind, (suffix, longest) in PIECES.items():
        path = find_model(suffix)
        if path is None:
            missing.append(f"{kind}（文件名以 {suffix} 结尾）")
            continue
        tris = normalize(load_obj(path), longest)
        for color_id, color in COLORS.items():
            render(tris, color).save(OUT / f"{kind}-{color_id}.png", optimize=True)
            made += 1
        print(f"  {kind}：{len(tris)} 个三角形")
    ax, ay = anchor()
    print(f"生成了 {made} 张图，放在 {OUT.relative_to(ROOT)}（底面中心在图上 {ax:.4f}, {ay:.4f}）")
    if missing:
        print("缺少这些模型：\n  " + "\n  ".join(missing), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
