"""首页标题用的思源宋体子集（apps/frontend/src/styles/fonts/noto-serif-sc-{700,900}-home.woff2）。

整套思源宋体太大，首页只用到几个固定的标题，所以只留这几个字，每个字重大约 6 KB。
首页标题改了字、多了新字时重新跑一遍；没跑的话，新字会落到系统宋体上，不会出错，只是字形不一样。

用法（在仓库根目录）：
    pip install fonttools brotli
    npm install --no-save @fontsource/noto-serif-sc
    python3 tools/fonts/subset-home.py
"""
import re
from pathlib import Path

from fontTools import subset
from fontTools.merge import Merger
from fontTools.ttLib import TTFont

# 首页上用这个字体的字：大标题、开房间的框、下面几块的小标题（我的对局、等待中的对局、正在进行中的对局、更新公告等）
TEXT = "大创造时代开一个房间更新回到测试群正在进行的对局我旁观等待中公告往期"

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "node_modules/@fontsource/noto-serif-sc"
OUT = ROOT / "apps/frontend/src/styles/fonts"
TMP = ROOT / "node_modules/.cache/subset-home"


def ranges(spec: str):
    for part in spec.split(","):
        a, _, b = part.strip()[2:].partition("-")
        yield int(a, 16), int(b or a, 16)


def main():
    TMP.mkdir(parents=True, exist_ok=True)
    for weight in (700, 900):
        css = (SRC / f"{weight}.css").read_text()
        # fontsource 把字体按 unicode-range 切成很多小块：找出含这些字的块，各自裁剪，再拼成一个文件
        need: dict[str, set[str]] = {}
        for file, spec in re.findall(r"src: url\(\./files/([^)]+\.woff2)\).*?unicode-range: ([^;]+);", css, re.S):
            for lo, hi in ranges(spec):
                for ch in TEXT:
                    if lo <= ord(ch) <= hi:
                        need.setdefault(file, set()).add(ch)
        parts = []
        for i, (file, chars) in enumerate(need.items()):
            font = TTFont(SRC / "files" / file)
            options = subset.Options()
            options.layout_features = ["*"]
            sub = subset.Subsetter(options)
            sub.populate(text="".join(chars))
            sub.subset(font)
            font.flavor = None
            path = TMP / f"{weight}-{i}.ttf"
            font.save(path)
            parts.append(str(path))
        merged = Merger().merge(parts)
        merged.flavor = "woff2"
        out = OUT / f"noto-serif-sc-{weight}-home.woff2"
        merged.save(out)
        print(f"{out.relative_to(ROOT)}: {out.stat().st_size} 字节")


if __name__ == "__main__":
    main()
