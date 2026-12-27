#!/usr/bin/env python3
"""把 素材/规则 里的规则书 PDF 一页一页转成图片，放进 apps/frontend/public/game-assets/rules/，给"规则速查"页用。

规则书也是官方的东西，和别的贴图一样只在自己电脑上用：game-assets 写在 .gitignore 里，不会被提交。
每本书一个文件夹，每页一张 01.jpg、02.jpg……，另外写一个 rules/books.json 记着有哪几本、每页多大，
页面按它来显示。换了 PDF（比如以后有了正式的中文扩展规则书）改下面 BOOKS 里的文件名，再跑一次就行。

用法（在仓库根目录运行）：
    python3 tools/assets/make_rule_pages.py
需要 poppler 里的 pdftoppm（Mac：brew install poppler）和 Pillow（pip install pillow）。重复运行没关系，会覆盖旧的图。
"""
from __future__ import annotations

import glob
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "素材" / "规则"
OUT = ROOT / "apps" / "frontend" / "public" / "game-assets" / "rules"
WIDTH = 1400        # 每页的宽（像素）：网页上最宽显示 900 左右，留一点给高分屏和放大
QUALITY = 72        # JPEG 质量
DPI = 300           # 先按这个分辨率渲染，裁掉白边以后再缩到 WIDTH（扫描版那一页在纸上很小，200 不够）

# id：网址和文件夹名；pdf：素材/规则 里的文件（可以写通配符）；title / note：页签上显示的字
BOOKS = [
    {"id": "base", "pdf": "httpcloud3steamusercontentcomugc2138706377*.PDF", "title": "基础规则", "note": "官方中文规则书（扫描版）"},
    {"id": "future-past-zh", "pdf": "大创扩展中文规则书机翻.pdf", "title": "扩展规则 · 中文", "note": "过去与未来 · 德文官方规则书的机器翻译，个别词不准"},
    {"id": "future-past-en", "pdf": "大创扩展英文规则书.pdf", "title": "扩展规则 · 英文", "note": "Future & Past · 官方英文规则书"},
    {"id": "ships", "pdf": "DIY船扩*.pdf", "title": "船扩规则 · 帆船与贸易", "note": "DIY 船扩（帆船与贸易）中文规则书"},
]


def find_pdf(pattern: str) -> Path | None:
    hits = sorted(glob.glob(str(SRC / pattern)))
    return Path(hits[0]) if hits else None


def trim(image: Image.Image) -> Image.Image:
    """裁掉四周的白边：扫描版规则书是一张横着的白纸中间放一页，不裁的话字小得看不清"""
    gray = image.convert("L")
    # 比 235 暗的才算内容（扫描的白纸不是纯白，有一点灰）
    mask = gray.point(lambda v: 255 if v < 235 else 0)
    box = mask.getbbox()
    if box is None:
        return image
    pad = 12
    left, top, right, bottom = box
    box = (max(left - pad, 0), max(top - pad, 0), min(right + pad, image.width), min(bottom + pad, image.height))
    # 白边很少的（正常的 PDF 页）就不裁，免得把页边的装饰切掉
    if (box[2] - box[0]) * (box[3] - box[1]) > 0.92 * image.width * image.height:
        return image
    return image.crop(box)


SWIFT_RENDER = r"""
import Foundation
import PDFKit
import AppKit

let args = CommandLine.arguments
let pdfURL = URL(fileURLWithPath: args[1])
let outDir = URL(fileURLWithPath: args[2])
let dpi = CGFloat(Double(args[3]) ?? 300.0)
guard let doc = PDFDocument(url: pdfURL) else {
    fputs("Failed to open PDF\n", stderr)
    exit(1)
}
let scale = dpi / 72.0
for i in 0..<doc.pageCount {
    guard let page = doc.page(at: i) else { continue }
    let rect = page.bounds(for: .mediaBox)
    let w = max(1, Int(round(rect.width * scale)))
    let h = max(1, Int(round(rect.height * scale)))
    guard let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
    ) else { continue }
    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.current = ctx
    let cg = ctx.cgContext
    cg.setFillColor(NSColor.white.cgColor)
    cg.fill(CGRect(x: 0, y: 0, width: w, height: h))
    cg.scaleBy(x: scale, y: scale)
    page.draw(with: .mediaBox, to: cg)
    NSGraphicsContext.restoreGraphicsState()
    if let data = rep.representation(using: .png, properties: [:]) {
        let name = String(format: "p-%03d.png", i + 1)
        try data.write(to: outDir.appendingPathComponent(name))
    }
}
"""


def render_pdf(pdf: Path, out_dir: Path) -> list[Path]:
    """把 PDF 每页渲染为 PNG（优先 pdftoppm，其次 Ghostscript gs，最后回退到 Mac 系统 PDFKit）"""
    if shutil.which("pdftoppm") is not None:
        subprocess.run(["pdftoppm", "-png", "-r", str(DPI), str(pdf), str(out_dir / "p")], check=True)
        return sorted(out_dir.glob("p-*.png"))
    if shutil.which("gs") is not None:
        subprocess.run(
            ["gs", "-q", "-dSAFER", "-dBATCH", "-dNOPAUSE", "-sDEVICE=png16m", f"-r{DPI}", f"-sOutputFile={out_dir / 'p-%03d.png'}", str(pdf)],
            check=True,
        )
        return sorted(out_dir.glob("p-*.png"))
    if sys.platform == "darwin" and shutil.which("swift") is not None:
        script = out_dir / "render.swift"
        script.write_text(SWIFT_RENDER, encoding="utf-8")
        subprocess.run(["swift", str(script), str(pdf), str(out_dir), str(DPI)], check=True)
        return sorted(out_dir.glob("p-*.png"))
    raise RuntimeError("找不到 pdftoppm 或 gs（Mac：brew install poppler）")


def main() -> int:
    if (
        shutil.which("pdftoppm") is None
        and shutil.which("gs") is None
        and not (sys.platform == "darwin" and shutil.which("swift") is not None)
    ):
        print("找不到 pdftoppm 或 gs。先装 poppler（Mac：brew install poppler），再运行一次。")
        return 1
    only = set(sys.argv[1:])
    OUT.mkdir(parents=True, exist_ok=True)
    books_json = OUT / "books.json"
    existing: dict[str, dict] = {}
    if only and books_json.is_file():
        for entry in json.loads(books_json.read_text(encoding="utf-8")):
            existing[entry["id"]] = entry
    made = []
    for book in BOOKS:
        if only and book["id"] not in only:
            if book["id"] in existing:
                made.append(existing[book["id"]])
            continue
        pdf = find_pdf(book["pdf"])
        if pdf is None:
            print(f"跳过 {book['title']}：素材/规则 里找不到 {book['pdf']}")
            continue
        folder = OUT / book["id"]
        folder.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory() as tmp:
            pages = render_pdf(pdf, Path(tmp))
            for n, page in enumerate(pages, start=1):
                image = trim(Image.open(page).convert("RGB"))
                if image.width > WIDTH:
                    image = image.resize((WIDTH, round(image.height * WIDTH / image.width)), Image.LANCZOS)
                image.save(folder / f"{n:02d}.jpg", quality=QUALITY, optimize=True, progressive=True)
        # 换成页数更少的 PDF 时，多出来的旧页删掉
        for old in folder.glob("*.jpg"):
            if not old.stem.isdigit() or int(old.stem) > len(pages):
                old.unlink()
        sizes = [list(Image.open(folder / f"{n:02d}.jpg").size) for n in range(1, len(pages) + 1)]
        size = sum(p.stat().st_size for p in folder.glob("*.jpg"))
        print(f"{book['title']}：{len(pages)} 页，{size / 1e6:.1f} MB")
        made.append({"id": book["id"], "title": book["title"], "note": book["note"], "pages": len(pages), "sizes": sizes})
    books_json.write_text(json.dumps(made, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"写好了 {OUT.relative_to(ROOT)}/books.json")
    return 0


if __name__ == "__main__":
    sys.exit(main())
