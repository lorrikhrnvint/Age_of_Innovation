#!/usr/bin/env python3
"""从 @月海 的「大创造时代BP模拟器.html」里把统计数字读出来，给 AI 电脑开局选东西用（M9-4）。

只要名字和数字（出场数、拿第 1 名的比例），不要图。写到
apps/frontend/public/game-assets/bp-data.json：和 bp-simulator.html 放一起，不进 git，
部署时跟着贴图传上去（./tools/deploy/upload-assets.sh）。游戏服务器启动时读它，读不到 AI 电脑就随机选。

月海发了新版：覆盖 素材/ 里的原文件，再跑一次这个脚本，再传一次贴图（不用重新部署）。

用法（在仓库根目录运行）：
    python3 tools/assets/make_bp_data.py
不用装别的库。原文件不在的话，读 game-assets/bp-simulator.html（make_bp_simulator.py 生成的那一份，数据是一样的）。
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
SOURCES = [
    ROOT / "素材" / "大创造时代BP模拟器.html",
    ROOT / "apps" / "frontend" / "public" / "game-assets" / "bp-simulator.html",
]
OUT = ROOT / "apps" / "frontend" / "public" / "game-assets" / "bp-data.json"
CATS = ["palace", "race", "bon", "color"]
WIN = "胜率(第1名率)"


def read_page_data(html: str) -> dict:
    start = html.index("window.PAGE_DATA = ") + len("window.PAGE_DATA = ")
    data, _ = json.JSONDecoder().raw_decode(html[start:])
    return data


def main() -> None:
    src = next((p for p in SOURCES if p.exists()), None)
    if src is None:
        sys.exit("找不到 BP 模拟器：先把月海的原文件放进 素材/大创造时代BP模拟器.html")
    data = read_page_data(src.read_text(encoding="utf-8"))
    meta = data["meta"]
    games = re.search(r"(\d+)\s*局", meta.get("caliber", ""))
    out = {
        "source": "@月海 的 BP 模拟器：" + meta.get("caliber", ""),
        "generated": meta.get("generated", ""),
        "games": int(games.group(1)) if games else 0,
        # 每一类每个选项：名字、出场几次、拿第 1 名的比例
        "cats": {
            c: [{"key": it["key"], "count": it["count"], "win": it["win"]} for it in data["cats"][c]]
            for c in CATS
        },
        # 规划板颜色按"这一局拿掉了哪种颜色"分开统计：colorWithout[拿掉的][颜色]
        "colorWithout": {
            banned: {k: {"count": v["count"], "win": v[WIN]} for k, v in row.items()}
            for banned, row in data["colorScen"].items()
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    n = sum(len(v) for v in out["cats"].values())
    print(f"BP 数据：{n} 个选项、{out['games']} 局（{src.relative_to(ROOT)}）→ {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
