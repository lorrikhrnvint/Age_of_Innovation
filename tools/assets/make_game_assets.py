#!/usr/bin/env python3
"""把 素材/Images 文件夹里的扫描图裁剪、缩小，放进前端能读到的 apps/frontend/public/game-assets/。
（下面说的"Images"都是指 素材/Images；以前放在仓库根目录的 Images 也还认。城市板块用 素材/城市.png 或 素材/Images/城市.png。）
地图和学科板用的是 Images/贴图/ 里的两张贴图。创新板块有两套：扫描图是基础版（innovation），
Images/贴图/创新/ 里的是 DIY 版（innovationDiy，开了 DIY 开关时用，见 make_skins）。
"DIY@洛瑞"（以前叫"DIY 平衡"）版的派系板从开局工具（大创造时代开局工具*.html，放在 Images、Images/贴图 或仓库根目录都行）里取（见 make_diy_factions）。
DIY 改过的宫殿板块、能力板块、回合奖励板块、书本行动的图也从开局工具里取，存成 palaceDiy 等（见 make_diy_tiles）。
民间派系的派系板从 素材/民间派系/ 里的整页图上裁（factionCommunity，见 make_community_factions）。
"DIY@pyc"版的派系板从 素材/DIY官方种族修改202612/ 里的整页图上裁（factionPyc，见 make_pyc_factions）。

这些图是官方美术，只在你自己电脑上用：素材 和 game-assets 都写在 .gitignore 里，
不会被提交，也不会被部署出去。前端完全靠这些图来画桌面，没有它们页面上会出现
"缺少素材"的提示，所以第一次运行网页之前、以及每次更新了这个脚本之后，都要运行一次。

用法（在仓库根目录运行）：
    python3 tools/assets/make_game_assets.py
需要 Pillow（pip install pillow）。重复运行没关系，会覆盖旧的图。
"""
from __future__ import annotations

import base64
import io
import json
import math
import os
from pathlib import Path
import re
import sys
from typing import Callable

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageOps, features

ROOT = Path(__file__).resolve().parents[2]
# 扫描图的文件夹：默认是 素材/Images（以前放在仓库根目录的 Images，也认）；设置环境变量 AOI_IMAGES 可以换成别的地方
SRC = Path(os.environ.get("AOI_IMAGES") or next((p for p in (ROOT / "素材" / "Images", ROOT / "Images") if p.is_dir()), ROOT / "素材" / "Images"))
OUT = ROOT / "apps" / "frontend" / "public" / "game-assets"

# Images 里的文件名很长（从 Steam 创意工坊下载时自动起的），最后 8 个字符已经不会重复，
# 所以这里只记"文件名末尾"。注释里的"图 N"是文件名排序后的序号。
# 格式：种类 -> [(前端用的编号, 文件名末尾), ...]
ASSETS: dict[str, list[tuple[str, str]]] = {
    "faction": [
        ("omar", "3205FDD1.png"),  # 图 1
        ("inventors", "33CA0C91.png"),  # 图 2
        ("goblins", "03EAFDE6.png"),  # 图 3
        ("navigators", "E902C7DC.png"),  # 图 4
        ("felines", "07C1730A.png"),  # 图 5
        ("monks", "75D13A61.png"),  # 图 6
        ("blessed", "582186C0.png"),  # 图 7
        ("psychics", "667E172A.png"),  # 图 8
        ("lizards", "27F58C7E.png"),  # 图 9
        ("moles", "D63B3823.png"),  # 图 10
        ("philosophers", "BC6F2320.png"),  # 图 11
        ("illusionists", "7681D376.png"),  # 图 12
    ],
    "competency": [
        ("incomeBookPower", "FD85C4D4.png"),  # 图 14
        ("bonusToolVpCoins", "0E9AE9A8.png"),  # 图 15
        ("passLowestScience", "CB3B8F1C.png"),  # 图 16
        ("incomeToolLevel", "6C3B406A.png"),  # 图 17
        ("bonusSpades", "6F4E5435.png"),  # 图 18
        ("tower", "A5BD038E.png"),  # 图 19
        ("incomeVpCoins", "F09C0AD6.png"),  # 图 20
        ("passCityVp", "986F8922.png"),  # 图 21
        ("borderWorkshopVp", "9D5F80CA.png"),  # 图 22
        ("actionPower4", "4DFE68BC.png"),  # 图 23
        ("scholarVp", "78418210.png"),  # 图 24
        ("annexes", "103C3E4F.png"),  # 图 25
    ],
    "planning": [
        ("lake", "25292F3A.jpg"),  # 图 27
        ("wasteland", "9BCC4F33.jpg"),  # 图 28
        ("plains", "1E3D3AC5.jpg"),  # 图 29
        ("desert", "3550AE3C.jpg"),  # 图 30
        ("mountain", "440AD65D.jpg"),  # 图 31
        ("swamp", "C9242FC9.jpg"),  # 图 32
        ("forest", "905CCA08.jpg"),  # 图 147
    ],
    "palace": [
        ("1", "BAE68C2D.png"),  # 图 52
        ("2", "96B0E97B.png"),  # 图 53
        ("3", "A46161DE.png"),  # 图 54
        ("4", "5C6A016C.png"),  # 图 55
        ("5", "C0E1FF98.png"),  # 图 56
        ("6", "BF1AAD6C.png"),  # 图 57
        ("7", "42D71DBF.png"),  # 图 58
        ("8", "75FF5D70.png"),  # 图 59
        ("9", "1195ABD2.png"),  # 图 60
        ("10", "D3C18E22.png"),  # 图 61
        ("11", "784C8316.png"),  # 图 62
        ("12", "10A1D893.png"),  # 图 63
        ("13", "9037255D.png"),  # 图 64
        ("14", "D653AFCB.png"),  # 图 65
        ("15", "E54B2895.png"),  # 图 66
        ("16", "8C04E38E.png"),  # 图 67
        ("17", "BFB6044B.png"),  # 图 68
    ],
    "bookAction": [
        ("guildVp", "C22A87BA.png"),  # 图 69
        ("power5", "9279A4F6.png"),  # 图 70
        ("freeGuild", "7E3B0FA4.png"),  # 图 71
        ("levels2", "CAAE9B0B.png"),  # 图 72
        ("spade3", "EAE1E296.png"),  # 图 73
        ("coins6", "FC4CCAAB.png"),  # 图 74
    ],
    "bonus": [
        ("schoolsPass", "ED4911E2.png"),  # 图 75
        ("guildBuild", "F57FF421.png"),  # 图 76
        ("riverWorkshop", "2FE67AAB.png"),  # 图 77
        ("scholarSend", "A7BE3528.png"),  # 图 78
        ("levelAction", "1070F64E.png"),  # 图 79
        ("bigBuildingsPass", "15FDB342.png"),  # 图 80
        ("spadeAction", "E7613629.png"),  # 图 81
        ("bridgeAction", "43083EB9.png"),  # 图 82
        ("coins6", "69434014.png"),  # 图 83
        ("power4coins2", "BAA3A315.png"),  # 图 84
    ],
    # 回合计分板块：左半边是行动分，右半边是轮末的科学奖励。编号和引擎的 RoundScoreId 一样
    "roundScore": [
        ("workshopBanking", "FDA358BA.png"),  # 图 105
        ("workshopLaw", "A2948321.png"),  # 图 106
        ("levelMedicine", "8CD50A5B.png"),  # 图 107
        ("guildLaw", "A4E96AD5.png"),  # 图 108
        ("guildMedicine", "F711ACC5.png"),  # 图 109
        ("schoolBanking", "21BD6B86.png"),  # 图 110
        ("innovationLaw", "32300C8D.png"),  # 图 111
        ("cityEngineering", "C508DAE6.png"),  # 图 112
        ("spadeEngineering", "B64700F7.png"),  # 图 113
        ("trackEngineering", "E5C9930B.png"),  # 图 114
        ("bigBanking", "BF51DB29.png"),  # 图 115
        ("bigMedicine", "17B87210.png"),  # 图 116
        ("back", "A11119FC.png"),  # 图 121：背面（还不知道是哪一块时用）
    ],
    # 终局回合计分板块：盖在第 6 轮板块的右半边
    "finalRound": [
        ("guild", "7F7C001A.png"),  # 图 117：行会 3 分
        ("borderWorkshop", "0E6CE3BC.png"),  # 图 118：版图边缘的工坊 3 分
        ("school", "5D3661F3.png"),  # 图 119：学校 4 分
        ("workshop", "8141FCD0.png"),  # 图 120：工坊 2 分
    ],
    "marker": [
        ("x", "812D5338.png"),  # 图 146：行动格"本轮已用"的标记
    ],
    # 4 种颜色的书
    "book": [
        ("law", "E2A4CCA3.png"),  # 图 141
        ("engineering", "779C1204.png"),  # 图 142
        ("medicine", "E7342838.png"),  # 图 143
        ("banking", "9793414A.png"),  # 图 144
    ],
    "board": [
        ("display", "C3CDCF92.jpg"),  # 创新板块和能力板块的展示板
        ("terrainWheel", "B65E983.png"),  # 地形转换圈：7 种地形围成一圈，相邻一格 = 1 铲
    ],
    # 18 种创新板块，顺序和引擎的 INNOVATION_IDS 一样。这些扫描图是基础版（不开"DIY 平衡"时用），
    # DIY 版在 Images/贴图/创新/ 里，另存成 innovationDiy（见 make_skins）；注释里是扫描图上印的名字
    "innovation": [
        ("palace", "BE2B9C54.png"),  # 图 85：宫殿
        ("colleges", "FC321702.png"),  # 图 86：学院
        ("workshop", "AB5DAE1F.png"),  # 图 87：车间
        ("libraries", "E4A29F6E.png"),  # 图 88：图书馆
        ("steel", "150B4614.png"),  # 图 89：钢架桥
        ("school", "B9130935.png"),  # 图 90：学校
        ("university", "754AE70C.png"),  # 图 91：大学
        ("monument", "1703908D.png"),  # 图 92：纪念碑
        ("guild", "C8A447B7.png"),  # 图 93：公会
        ("deusExMachina", "08481F17.png"),  # 图 94：扭转乾坤
        ("tradingRoutes", "D6589E25.png"),  # 图 95：贸易之路
        ("professors", "3F968437.png"),  # 图 96：教授
        ("communications", "C4F84D37.png"),  # 图 97：通讯系统
        ("architecture", "C2232622.png"),  # 图 98：建筑学
        ("steamPower", "709E60D0.png"),  # 图 99：蒸汽动力
        ("leagueOfCities", "B403C969.png"),  # 图 100：城市联盟
        ("sewerage", "C3C84A8C.png"),  # 图 101：排水系统
        ("census", "310B78C0.png"),  # 图 102：人口普查
    ],
}

# 每种图缩到多大（像素）：(最大宽度, 最大高度)。网页上显示得比这小，留一点余量给高分屏
MAX_SIZE: dict[str, tuple[int, int]] = {
    "faction": (520, 520),
    "factionDiy": (750, 750),
    "factionEnhanced": (520, 520),
    "factionCommunity": (750, 750),
    "factionPyc": (750, 750),
    "competency": (260, 260),
    "planning": (1400, 1400),
    "palace": (400, 400),
    "bookAction": (320, 320),
    "bonus": (240, 640),
    "roundScore": (360, 200),
    "roundScoreShip": (360, 200),
    "finalRound": (190, 200),
    "marker": (96, 96),
    "book": (96, 96),
    "board": (2400, 1410),
    "terrain": (214, 248),
    "powerAction": (380, 200),
    "cityTile": (220, 200),
    "innovation": (332, 202),
    "innovationDiy": (332, 202),
    "palaceDiy": (400, 400),
    "competencyDiy": (260, 260),
    "bonusDiy": (240, 640),
    "bonusShip": (240, 640),
    "bookActionDiy": (320, 320),
    "brand": (840, 700),
    "planningCard": (300, 440),
    "token": (400, 400),
    "shipSkill": (686, 1418),
    "secondFinal": (500, 600),
}


def find(suffix: str) -> Path | None:
    matches = [p for p in SRC.iterdir() if p.name.endswith(suffix)]
    return matches[0] if len(matches) == 1 else None


def shrink(kind: str, img: Image.Image) -> Image.Image:
    img.thumbnail(MAX_SIZE[kind], Image.Resampling.LANCZOS)
    return img


# ---------- 从大图（图集）里裁出来的 ----------

# 图 122 是一张图集：左上角是回合轨，下面一排是行动格。书本行动的图本身就带着格子，这里只裁 6 个能量行动格
ATLAS_TRACKS = "A0A3BF4B.png"

# 能量行动格的左边缘（图 122 里，y 在 1900~2105 之间），顺序和引擎的 PowerActionId 一样
POWER_SLOTS = {"bridge": 1347, "scholar": 1772, "tools2": 2194, "coins7": 2606, "spade1": 3026, "spade2": 3434}

HEX_R = 124  # 地形图（214 × 248）里，六边形中心到顶点的距离


def hex_mask(size: tuple[int, int], r: float) -> Image.Image:
    """尖顶六边形的蒙版：六边形里面是 255，外面是 0"""
    w, h = size
    cx, cy = w / 2, h / 2
    pts = [(cx, cy - r), (cx + r * 0.866, cy - r / 2), (cx + r * 0.866, cy + r / 2),
           (cx, cy + r), (cx - r * 0.866, cy + r / 2), (cx - r * 0.866, cy - r / 2)]
    mask = Image.new("L", size, 0)
    ImageDraw.Draw(mask).polygon(pts, fill=255)
    return mask


def crop_trim(img: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    """裁下一块，再去掉四周透明的边"""
    part = img.crop(box)
    bbox = part.getchannel("A").getbbox()
    return part.crop(bbox) if bbox else part


def city_front(img: Image.Image) -> Image.Image:
    """
    城市板块的扫描图是白底，右上是正面、左下是背面。
    先把和左边缘连通的白色当成背景，再从正面中间往外"灌水"，只留正面那一块
    """
    img = img.convert("RGBA")
    near_white = img.convert("L").point(lambda v: 255 if v >= 238 else 0)
    ImageDraw.floodfill(near_white, (0, img.height // 3), 128)
    solid = near_white.point(lambda v: 0 if v == 128 else 255)
    ImageDraw.floodfill(solid, (360, 180), 128)
    tile = solid.point(lambda v: 255 if v == 128 else 0)
    img.putalpha(tile)
    return img.crop(tile.getbbox())


# 城市板块：5 种有扫描图；"5 分 2 本书""8 分 1 学者"两种没有图，用相同分数的板块改出来
CITY_SCANS = {
    "power": "169332BA.png", "levels": "96DCCADC.png", "coins": "46514C95.png",
    "tools": "8D417BB5.png", "spades": "1C950641.png",
}


def cover(tile: Image.Image, box: tuple[int, int, int, int]) -> Image.Image:
    """用板块中间的底色（浅色的纸）盖住一块，盖掉原来画的奖励。边缘稍微虚一点，看不出补过"""
    w, h = tile.size
    light = [p for x in range(w // 4, 3 * w // 4, 3) for y in range(h // 4, 3 * h // 4, 3)
             if min((p := tile.getpixel((x, y)))[:3]) > 200]
    color = tuple(sorted(c[i] for c in light)[len(light) // 2] for i in range(3)) + (255,)
    mask = Image.new("L", tile.size, 0)
    ImageDraw.Draw(mask).ellipse(box, fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(3))
    tile = tile.copy()
    tile.paste(Image.new("RGBA", tile.size, color), (0, 0), mask)
    return tile


def book_cover(img: Image.Image) -> Image.Image:
    """书的扫描图左边是封面，右边是两条书脊，只留封面"""
    alpha = img.getchannel("A")
    w, h = img.size
    for x in range(w // 8, w):
        if sum(1 for y in range(0, h, 8) if alpha.getpixel((x, y)) > 20) < h / 16:
            return img.crop((0, 0, x, h))
    return img


def gray_book(size: int) -> Image.Image | None:
    src = find("9793414A.png")
    if src is None:
        return None
    with Image.open(src) as b:
        book = book_cover(b.convert("RGBA"))
    alpha = book.getchannel("A")
    book = ImageOps.grayscale(book).convert("RGBA")
    book.putalpha(alpha)
    book.thumbnail((size, size), Image.Resampling.LANCZOS)
    return book


def scholar_figure(size: int) -> Image.Image:
    """学者：深色的小木人（和地图、学科板上画的学者一样）"""
    s = size
    fig = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(fig)
    edge = (240, 232, 214, 255)
    body = (58, 52, 64, 255)
    d.ellipse((s * 0.32, s * 0.06, s * 0.68, s * 0.42), fill=body, outline=edge, width=max(2, s // 28))
    d.polygon([(s * 0.5, s * 0.36), (s * 0.84, s * 0.94), (s * 0.16, s * 0.94)], fill=body, outline=edge)
    return fig


# 城市.png：7 种城市板块（新版的图）摆在木桌上的截图（606 × 310），每种一叠。放在 素材/ 或 素材/Images/ 里都行。
# 只取每叠最上面那一块（正面）：下面是那一块六边形的中心（截图里的像素）和中心到顶点的距离。
CITY_SHEET_CANDIDATES = [ROOT / "素材" / "城市.png", ROOT / "素材" / "Images" / "城市.png"]
CITY_SHEET = next((p for p in CITY_SHEET_CANDIDATES if p.exists()), CITY_SHEET_CANDIDATES[0])
CITY_SHEET_CENTERS = {
    "scholar": (82, 83.5), "levels": (232, 83.5), "tools": (384, 84), "power": (535, 84),
    "coins": (149, 242), "books": (304, 242), "spades": (455.5, 242),
}
CITY_SHEET_R = 51

# 船扩的两块城市板块：外面给的成品图（六边形已经切好、透明底），城片09 = 5 分 航行 +1，城片10 = 3 分 2 艘帆船
SHIPS_DIR = ROOT / "素材" / "船扩内容"
CITY_SHIP_EXPANSION = {"sailing": "城片09.png", "ships": "城片10.png"}


def make_city_tiles_from_sheet(save: Callable[[str, str, Image.Image], None]) -> None:
    """从 素材/城市.png 裁 7 块：按六边形切下最上面那块，去掉木桌、下面叠着的几块和影子"""
    up = 4  # 先放大 4 倍再切，六边形的边才不会有锯齿
    with Image.open(CITY_SHEET) as img:
        sheet = img.convert("RGBA").resize((img.width * up, img.height * up), Image.Resampling.LANCZOS)
    r = CITY_SHEET_R * up
    w, h = round(r * 0.866 * 2) + 4, round(r * 2) + 4
    for tile_id, (cx, cy) in CITY_SHEET_CENTERS.items():
        x0, y0 = round(cx * up - w / 2), round(cy * up - h / 2)
        part = sheet.crop((x0, y0, x0 + w, y0 + h))
        part.putalpha(ImageChops.multiply(part.getchannel("A"), hex_mask((w, h), r)))
        # 缩到原来的 2 倍大小：网页上显示得更小，2 倍留给高分屏
        save("cityTile", tile_id, part.resize((w // 2, h // 2), Image.Resampling.LANCZOS))


def make_city_tiles(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    # 船扩的两块城市板块是成品图（已经切好的六边形、透明底）：城片09 = 5 分 航行 +1、城片10 = 3 分 2 艘帆船
    for tile_id, name in CITY_SHIP_EXPANSION.items():
        direct = SHIPS_DIR / name
        src = direct if direct.is_file() else find(name)
        if src is None:
            if SHIPS_DIR.is_dir():
                missing.append(f"cityTile/{tile_id}（文件名以 {name} 结尾）")
            continue
        with Image.open(src) as img:
            save("cityTile", tile_id, img.convert("RGBA"))
    # 有 素材/城市.png 就用它（7 种都有，而且是新版的图）；没有才用 Images 里的扫描图拼
    if CITY_SHEET.exists():
        make_city_tiles_from_sheet(save)
        return
    fronts: dict[str, Image.Image] = {}
    for tile_id, suffix in CITY_SCANS.items():
        src = find(suffix)
        if src is None:
            missing.append(f"cityTile/{tile_id}（文件名以 {suffix} 结尾）")
            continue
        with Image.open(src) as img:
            fronts[tile_id] = city_front(img)
        save("cityTile", tile_id, fronts[tile_id].copy())
    # "5 分 2 本书"：拿"5 分 2 把铲子"，把铲子换成 2 本任选颜色的书（灰色）
    book = gray_book(84)
    if "spades" in fronts and book is not None:
        t = cover(fronts["spades"], (34, 108, 170, 238))
        t.alpha_composite(book, (52, 112))
        t.alpha_composite(book, (104, 128))
        save("cityTile", "books", t)
    else:
        missing.append("cityTile/books（要用到 spades 城市板块和银行书的图）")
    # "8 分 1 学者"：拿"8 分 8 能量"，把能量换成 1 个学者
    if "power" in fronts:
        t = cover(fronts["power"], (60, 110, 180, 238))
        t.alpha_composite(scholar_figure(88), (76, 134))
        save("cityTile", "scholar", t)
    else:
        missing.append("cityTile/scholar（要用到 power 城市板块的图）")


def make_crops(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    src = find(ATLAS_TRACKS)
    if src is None:
        missing.append(f"图集 122（文件名以 {ATLAS_TRACKS} 结尾）：回合轨、行动格")
    else:
        with Image.open(src) as img:
            atlas = img.convert("RGBA")
        save("board", "roundTrack", crop_trim(atlas, (0, 0, 416, 1865)))
        for action_id, x in POWER_SLOTS.items():
            save("powerAction", action_id, crop_trim(atlas, (x - 8, 1896, x + 390, 2110)))



# ---------- 贴图（Images/贴图/ 里的）：地图、学科板、新版创新板块 ----------

SKIN_DIR = SRC / "贴图"
SKIN_MAP = "地图.png"        # 1570 × 972：左边是回合轨，下面一排是书本行动和能量行动，中间是地图
SKIN_MAP_SMALL = "小地图.png"  # 版图背面（1~3 人那一面），也是 1570 × 972，排法和上面一样
SKIN_SCIENCE = "学科板.png"  # 616 × 968
SKIN_INNOVATION_DIR = SKIN_DIR / "创新"  # DIY 版创新板块，一块一张，文件名是引擎里的编号：census.png、palace.png……
# 地图贴图连左边的回合轨、下面一排行动格一起用，只裁掉四周不属于版图的一小圈（最左边一条别的界面、上面一条细边）
MAP_CROP = (14, 4, 1566, 972)
# 在地图贴图（裁之前）上量的格子：A1 的中心、左右相邻两格的距离、上下相邻两行的距离、中心到上下顶点的距离。
# 图上的六边形比正六边形扁一点（高只有 96%），所以上下的距离和左右的不成比例
MAP_A1 = (259.5, 106.0)
MAP_COL, MAP_ROW, MAP_RV = 99.9, 83.0, 55.5
# 改造以后的地形图：每种地形挑地图上的一格裁下来（行、列从 0 数，列连河流一起数，和引擎一样）
SKIN_TERRAIN_HEXES = {
    "lake": (2, 1), "swamp": (2, 2), "mountain": (3, 1), "wasteland": (3, 2),
    "desert": (3, 4), "forest": (4, 1), "plains": (4, 2),
}


def skin_terrain(img: Image.Image, row: int, col: int) -> Image.Image:
    """从地图贴图上裁下一格，盖掉格子上部印的编号，拉成和别的地形图一样的正六边形"""
    cx = MAP_A1[0] + MAP_COL * (col + 0.5 * (row % 2))
    cy = MAP_A1[1] + MAP_ROW * row
    part = img.crop((round(cx - MAP_COL / 2), round(cy - MAP_RV), round(cx + MAP_COL / 2), round(cy + MAP_RV)))
    w, h = part.size
    # 编号是白字黑边，印在格子中心往上 38 像素的地方。先找出那一小块里很白的点
    # （红、蓝都很高；格子的奶油色边框蓝色低一些，不会被选中），往外扩几个像素把黑边也包进去
    r, _, b, _ = part.split()
    white = ImageChops.multiply(Image.eval(r, lambda v: 255 if v > 235 else 0), Image.eval(b, lambda v: 255 if v > 235 else 0))
    near = Image.new("L", (w, h), 0)
    ImageDraw.Draw(near).rectangle((w / 2 - 22, h / 2 - 49, w / 2 + 22, h / 2 - 27), fill=255)
    mask = ImageChops.multiply(white, near).filter(ImageFilter.MaxFilter(7)).filter(ImageFilter.GaussianBlur(1))
    # 这些点换成正下方 26 像素处的图案（同一种地形，看不出来）
    donor = Image.new("RGBA", (w, h))
    donor.paste(part, (0, -26))
    part = Image.composite(donor, part, mask)
    part = part.resize((214, 248), Image.Resampling.LANCZOS)
    part.putalpha(hex_mask(part.size, HEX_R))
    return part


def make_skins(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    path = SKIN_DIR / SKIN_MAP
    if not path.is_file():
        missing.append(f"贴图/{SKIN_MAP}：地图")
    else:
        with Image.open(path) as img:
            board = img.convert("RGBA")
        save("board", "map", board.crop(MAP_CROP))

    path = SKIN_DIR / SKIN_MAP_SMALL
    if not path.is_file():
        missing.append(f"贴图/{SKIN_MAP_SMALL}：小地图")
    else:
        with Image.open(path) as img:
            save("board", "mapSmall", img.convert("RGBA").resize((1570, 972), Image.Resampling.LANCZOS).crop(MAP_CROP))
        for terrain, (row, col) in SKIN_TERRAIN_HEXES.items():
            save("terrain", terrain, skin_terrain(board, row, col))

    path = SKIN_DIR / SKIN_SCIENCE
    if not path.is_file():
        missing.append(f"贴图/{SKIN_SCIENCE}：学科板")
    else:
        with Image.open(path) as img:
            save("board", "science", img.convert("RGBA"))

    # DIY 版创新板块（开了"DIY 平衡"时用）：另存成 innovationDiy，不盖掉基础版
    for asset_id, _ in ASSETS["innovation"]:
        path = SKIN_INNOVATION_DIR / f"{asset_id}.png"
        if path.is_file():
            with Image.open(path) as img:
                save("innovationDiy", asset_id, img.convert("RGBA"))
        else:
            missing.append(f"贴图/创新/{asset_id}.png：DIY 版创新板块")


# ---------- "DIY 平衡"版的派系板：从开局工具（一个 html 文件，图片都嵌在里面）里取 ----------

TOOL_HTML = "大创造时代开局工具*.html"
# 工具里 <script type="application/json" id="faction-art-sources"> 存着派系板的图（data: 网址）
TOOL_ART_ID = "faction-art-sources"
# sheet-one（3000 × 2121）上 9 个基础派系、2 个扩展派系的派系板：(左, 上, 宽, 高)，照工具里的 factionCardFrames
DIY_FACTION_FRAMES = {
    "illusionists": (750, 0, 750, 424),
    "omar": (1500, 0, 750, 424),
    "monks": (0, 424, 750, 425),
    "goblins": (750, 424, 750, 425),
    "felines": (0, 850, 750, 422),
    "blessed": (750, 850, 750, 422),
    "navigators": (0, 1272, 750, 425),
    "moles": (750, 1272, 750, 425),
    "lizards": (0, 1697, 750, 424),
    # 过去与未来扩展里 DIY 改过的 2 个（"DIY 平衡"补全第 3 步；另外 4 个扩展派系没改，用官方图）
    "mechas": (0, 0, 750, 424),
    "urbaneers": (750, 1697, 750, 424),
}
# 这 3 个派系板各是一整张图
DIY_FACTION_WHOLE = ["inventors", "philosophers", "psychics"]
# 通灵者：工具在派系板上的"5"那里盖了一块重画的"6"（DIY 是 6 能量）。
# 从 psychics-six 上取的一块（照工具：139, 504, 68 × 80 里取宽高比 54:66 的中间部分），
# 贴到通灵者派系板上的位置（占整张图宽、高的比例）
PSYCHICS_SIX_BOX = (139.0, 504.0, 68.0, 80.0)
PSYCHICS_SIX_RATIO = 54 / 66
PSYCHICS_SIX_AT = (0.09237, 0.48873, 0.04337, 0.07829)


def find_tool_html() -> Path | None:
    for folder in (SRC, SKIN_DIR, ROOT):
        if folder.is_dir():
            matches = sorted(folder.glob(TOOL_HTML))
            if matches:
                return matches[0]
    return None


def read_tool_art(path: Path, art_id: str = TOOL_ART_ID) -> dict[str, Image.Image]:
    text = path.read_text(encoding="utf-8")
    m = re.search(r'<script type="application/json" id="' + art_id + r'">(.*?)</script>', text, re.S)
    if m is None:
        return {}
    art: dict[str, Image.Image] = {}
    for key, item in json.loads(m.group(1)).items():
        data = item["data"].split(",", 1)[1]
        art[key] = Image.open(io.BytesIO(base64.b64decode(data))).convert("RGBA")
    return art


def feather(size: tuple[int, int], fx: float, fy: float) -> Image.Image:
    """边上渐隐的遮罩：左右各 fx、上下各 fy（占宽、高的比例）从透明渐变到不透明"""
    w, h = size
    mask = Image.new("L", size, 0)
    px = mask.load()
    for x in range(w):
        ax = min(1.0, min(x + 0.5, w - x - 0.5) / max(1.0, w * fx))
        for y in range(h):
            ay = min(1.0, min(y + 0.5, h - y - 0.5) / max(1.0, h * fy))
            px[x, y] = round(255 * ax * ay)
    return mask


def psychics_six(board: Image.Image, six: Image.Image) -> Image.Image:
    x, y, w, h = PSYCHICS_SIX_BOX
    cw = min(w, h * PSYCHICS_SIX_RATIO)
    ch = cw / PSYCHICS_SIX_RATIO
    left, top = x + (w - cw) / 2, y + (h - ch) / 2
    patch = six.crop((round(left), round(top), round(left + cw), round(top + ch)))
    ax, ay, aw, ah = PSYCHICS_SIX_AT
    size = (round(board.width * aw), round(board.height * ah))
    patch = patch.resize(size, Image.Resampling.LANCZOS)
    board = board.copy()
    board.paste(patch, (round(board.width * ax), round(board.height * ay)), feather(size, 0.10, 0.09))
    return board


# 规划板的小卡片（轮抽开局时用）：素材/地形N.png 是截图，卡片外面有一圈蓝框、米色桌面和阴影
PLANNING_CARDS = {1: "swamp", 2: "lake", 3: "wasteland", 4: "desert", 5: "plains", 6: "forest", 7: "mountain"}
CARD_W, CARD_H = 150, 220   # 截图里卡片的大小


def make_planning_cards(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    """找出截图里木头颜色的那一块（就是卡片），裁成同样大小，切掉圆角外面的背景"""
    import numpy as np
    for n, terrain in PLANNING_CARDS.items():
        # 以前放在 素材/ 下面，Images 挪进 素材 以后在 素材/Images/ 下面：两处都找
        src = next((p for p in (ROOT / "素材" / f"地形{n}.png", SRC / f"地形{n}.png") if p.is_file()), SRC / f"地形{n}.png")
        if not src.is_file():
            missing.append(f"planningCard/{terrain}（素材/地形{n}.png）")
            continue
        with Image.open(src) as img:
            img = img.convert("RGBA")
        a = np.asarray(img.convert("RGB")).astype(int)
        r, g, b = a[..., 0], a[..., 1], a[..., 2]
        wood = (r > g) & (g >= b - 5) & (r - b > 20) & (r < 175) & (r > 40)
        x0 = int(np.where(wood.mean(0) > 0.35)[0].min())
        y0 = int(np.where(wood[:, x0 + 2:x0 + 12].mean(1) > 0.6)[0].min())
        card = img.crop((x0, y0, x0 + CARD_W, y0 + CARD_H))
        mask = Image.new("L", card.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, CARD_W - 1, CARD_H - 1), radius=9, fill=255)
        card.putalpha(mask)
        save("planningCard", terrain, card.resize((CARD_W * 2, CARD_H * 2), Image.Resampling.LANCZOS))


def make_brand(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    """首页、导航栏用的两张图：开局工具里的盒装封面（box）和圆形小图标（cover）"""
    path = find_tool_html()
    if path is None:
        missing.append(f"{TOOL_HTML}：首页的盒装封面")
        return
    art = read_tool_art(path, "layout-art-sources")
    for key in ("box", "cover"):
        if key in art:
            save("brand", key, art[key])
        else:
            missing.append(f"开局工具里的 {key}：首页的盒装封面 / 图标")


# 带名字栏的派系板（官方的、开局工具里整张的那 3 块）宽高比是 750 × 508
FACTION_BOARD_RATIO = 750 / 508


def pad_faction_header(img: Image.Image) -> Image.Image:
    """开局工具图集里裁出来的 DIY 派系板没有顶上的名字栏（750 × 422），比别的派系板扁。
    顶上补一条透明的空白，补成和带名字栏的一样高，板子本身就和别的派系板对在同一个位置（桌面、选派系、图鉴都是）"""
    height = round(img.width / FACTION_BOARD_RATIO)
    if img.height >= height:
        return img
    out = Image.new("RGBA", (img.width, height), (0, 0, 0, 0))
    out.paste(img, (0, height - img.height))
    return out


def make_diy_factions(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    path = find_tool_html()
    if path is None:
        missing.append(f"{TOOL_HTML}：DIY 平衡版的派系板（开局工具，放在 Images 文件夹里）")
        return
    art = read_tool_art(path)
    sheet = art.get("sheet-one")
    for faction, (x, y, w, h) in DIY_FACTION_FRAMES.items():
        if sheet is None:
            missing.append(f"开局工具里的 sheet-one：DIY 派系板 {faction}")
            continue
        save("factionDiy", faction, pad_faction_header(sheet.crop((x, y, x + w, y + h))))
    for faction in DIY_FACTION_WHOLE:
        if faction not in art:
            missing.append(f"开局工具里的 {faction}：DIY 派系板")
            continue
        img = art[faction]
        if faction == "psychics" and "psychics-six" in art:
            img = psychics_six(img, art["psychics-six"])
        save("factionDiy", faction, img)


# ---------- 民间派系：派系板从 PDF 的整页图上裁 ----------
# 《大创造时代 DIY 派系》那份 PDF 每页 6 块派系板（3 行 2 列）。把要用的那一页渲染成图（300 dpi，2480 × 3508），
# 放在 素材/民间派系/第N页.jpg（N 从 1 数起），这里裁出一块，存成 factionCommunity/<派系编号>.webp。
# 现在只裁代码里已经做出来的两个派系；别的派系以后用编辑器录入（连图一起上传），不走这个脚本
COMMUNITY_DIR = ROOT / "素材" / "民间派系"
# 一页上 2 列的左右边、3 行的上下边（像素，每页都一样）。一块 = 名字栏 + 板子本体
COMMUNITY_COLS = [(2, 1237), (1242, 2476)]
COMMUNITY_ROWS = [(118, 949), (1205, 2036), (2323, 3154)]
COMMUNITY_PAGE_SIZE = (2480, 3508)
# 派系编号 -> (第几页, 第几行, 第几列)，都从 1 数起
COMMUNITY_FACTIONS: dict[str, tuple[int, int, int]] = {
    "c-bison": (2, 3, 1),  # 野牛族
    "c-lava": (3, 3, 2),  # 熔岩族
}
# 名字栏只占左边不到一半，它右边是纸的白底：从这一列往右、这一行往上的白色改成透明（比例，和官方派系板一样右上角是空的）
COMMUNITY_CORNER = (0.455, 0.16)


def clear_corner(img: Image.Image) -> Image.Image:
    """把右上角（名字栏右边）那块纸的白底改成透明：从右上角往里"倒"，只倒掉连着的、接近白色的地方，不会碰到板子上的浅色"""
    img = img.convert("RGBA")
    left, bottom = round(img.width * COMMUNITY_CORNER[0]), round(img.height * COMMUNITY_CORNER[1])
    corner = img.crop((left, 0, img.width, bottom))
    seed = (corner.width - 1, 0)
    if min(corner.getpixel(seed)[:3]) < 235:
        return img  # 右上角不是白的：这张图不是这种版式，不动它
    ImageDraw.floodfill(corner, seed, (0, 0, 0, 0), thresh=40)
    # 透明和不透明交界的地方留着一圈白边，再往里收 1 个像素
    alpha = corner.getchannel("A").filter(ImageFilter.MinFilter(3))
    corner.putalpha(alpha)
    out = img.copy()
    out.paste(corner, (left, 0))
    return out


def make_community_factions(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    for faction, (page, row, col) in COMMUNITY_FACTIONS.items():
        src = COMMUNITY_DIR / f"第{page}页.jpg"
        if not src.is_file():
            missing.append(f"{src.relative_to(ROOT)}：民间派系 {faction} 的派系板")
            continue
        with Image.open(src) as sheet:
            sheet = sheet.convert("RGB")
            # 渲染的分辨率不一样也能裁：按这一页实际的大小等比例换算
            sx, sy = sheet.width / COMMUNITY_PAGE_SIZE[0], sheet.height / COMMUNITY_PAGE_SIZE[1]
            (x0, x1), (y0, y1) = COMMUNITY_COLS[col - 1], COMMUNITY_ROWS[row - 1]
            board = sheet.crop((round(x0 * sx), round(y0 * sy), round(x1 * sx), round(y1 * sy)))
        save("factionCommunity", faction, clear_corner(board))


# ---------- DIY@pyc：派系板从《DIY官方种族修改202612》的整页图上裁 ----------
# 这份 PDF 两页，每页就是一张图（2480 × 3508），3 行 2 列，版式和民间派系那份一样：行列的边、右上角白底怎么去，用的都是上面那一套
# （COMMUNITY_COLS / COMMUNITY_ROWS / clear_corner）。两页的图放在 素材/DIY官方种族修改202612/第N页.jpg（N 从 1 数起），
# 这里裁出 12 块，存成 factionPyc/<派系编号>.webp。12 块都裁；引擎里还没做到的派系，界面暂时不用它的图
PYC_DIR = ROOT / "素材" / "DIY官方种族修改202612"
# 派系编号 -> (第几页, 第几行, 第几列)，都从 1 数起。PDF 上的名字：天佑者 = 圣者，猫人 = 猫人族，幻术师 = 魔术师，蜥蜴人 = 蜥蜴，建筑师 = 城市规划师
PYC_FACTIONS: dict[str, tuple[int, int, int]] = {
    "psychics": (1, 1, 1), "monks": (1, 1, 2),  # 通灵者、僧侣
    "navigators": (1, 2, 1), "blessed": (1, 2, 2),  # 航海家、圣者
    "goblins": (1, 3, 1), "omar": (1, 3, 2),  # 哥布林、奥马尔
    "felines": (2, 1, 1), "illusionists": (2, 1, 2),  # 猫人族、魔术师
    "lizards": (2, 2, 1), "mechas": (2, 2, 2),  # 蜥蜴、机械人
    "urbaneers": (2, 3, 1), "riverguards": (2, 3, 2),  # 城市规划师、河流守卫
}


def make_pyc_factions(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    for faction, (page, row, col) in PYC_FACTIONS.items():
        src = PYC_DIR / f"第{page}页.jpg"
        if not src.is_file():
            missing.append(f"{src.relative_to(ROOT)}：DIY@pyc 的派系板 {faction}")
            continue
        with Image.open(src) as sheet:
            sheet = sheet.convert("RGB")
            # 渲染的分辨率不一样也能裁：按这一页实际的大小等比例换算
            sx, sy = sheet.width / COMMUNITY_PAGE_SIZE[0], sheet.height / COMMUNITY_PAGE_SIZE[1]
            (x0, x1), (y0, y1) = COMMUNITY_COLS[col - 1], COMMUNITY_ROWS[row - 1]
            board = sheet.crop((round(x0 * sx), round(y0 * sy), round(x1 * sx), round(y1 * sy)))
        save("factionPyc", faction, clear_corner(board))


# ---------- 派系强化包：官方素材-种族修正.pdf 里改过的 3 块派系板 ----------
# PDF 先渲染成图（300 dpi），只裁派系板本体（不含德文名字栏），放在 素材/expansions/种族修正/<派系>.png。
# 这里把它缩放后贴到官方派系板名字栏下面，名字栏还用中文版的，大小、位置和官方派系板完全一样
ENHANCED_DIR = ROOT / "素材" / "expansions" / "种族修正"
ENHANCED_FACTIONS = ["moles", "navigators", "illusionists"]
# 官方派系板（520 × 352）上，名字栏下面的板子本体从第 58 行开始
FACTION_BODY_TOP = 58 / 352


def make_enhanced_factions(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    suffixes = dict(ASSETS["faction"])
    for faction in ENHANCED_FACTIONS:
        body_path = ENHANCED_DIR / f"{faction}.png"
        src = find(suffixes[faction])
        if not body_path.is_file() or src is None:
            missing.append(f"素材/expansions/种族修正/{faction}.png：派系强化包的派系板")
            continue
        with Image.open(src) as official, Image.open(body_path) as body:
            board = official.convert("RGBA")
            top = round(board.height * FACTION_BODY_TOP)
            board.paste(body.convert("RGBA").resize((board.width, board.height - top), Image.Resampling.LANCZOS), (0, top))
            save("factionEnhanced", faction, board)


# ---------- 过去与未来扩展 ----------
# 派系板：素材/expansions/扩展种族.jpg，2 列 3 行，每块顶上带名字（和基础派系板一样）。
# 蜻蜓人、未来人的专属板块：素材/expansions/大创扩高清：A3尺寸.png（官方扩展的整张配件图，白底）。
# 其余（宫殿、创新、能力、回合奖励、书本行动、城市板块、时间旅行、解锁、白桥）：开局工具里"未来与过去"那一组的单张图。
EXPANSION_DIR = ROOT / "素材" / "expansions"
EXPANSION_FACTIONS = "扩展种族.jpg"
EXPANSION_SHEET = "大创扩高清：A3尺寸.png"
# 扩展种族.jpg 里的格子：列的左右边、行的上下边（中间是 3 像素左右的白缝）
EXPANSION_FACTION_COLS = [(1, 1239), (1242, 2480)]
EXPANSION_FACTION_ROWS = [(1, 842), (846, 1686), (1688, 2531)]
EXPANSION_FACTION_GRID = [["aristocrats", "libellas"], ["riverguards", "mechas"], ["futurists", "urbaneers"]]
# A3 配件图里的位置（x, y, 宽, 高）
EXPANSION_SHEET_CROPS = {
    "libellasToolCoins": (2604, 18, 384, 372),
    "libellasToolUnlock": (2604, 396, 384, 366),
    "libellasScholar": (2604, 774, 384, 366),
    "libellasPowerBridge": (2604, 1152, 384, 366),
    "futuristIncomeBooks": (2268, 2580, 336, 342),
    "futuristIncomeUnlock": (2484, 2862, 342, 342),
    "futuristIncomeTools": (2262, 3150, 336, 342),
    "futuristProfit": (4452, 1596, 462, 900),
}
# 开局工具里的单张图 → (图片种类, 这边的 id)
EXPANSION_TOOL_ART = {
    "palace-art-sources": {"p18": ("palace", "18"), "p19": ("palace", "19"), "p20": ("palace", "20")},
    "innovation-art-sources": {"ponte": ("innovation", "ponteVecchio"), "metropolis": ("innovation", "metropolis"), "constitution": ("innovation", "constitution")},
    "fav-art-sources": {
        "favlock": ("competency", "bookUnlock"), "favnewcity": ("competency", "cityVpBook"), "favprojection": ("competency", "timeTravelPowerTool"),
        "favreach": ("competency", "sailingTool"), "favtp": ("competency", "actionGuildVpCoins"),
    },
    "bon-art-sources": {"bridgepass": ("bonus", "bridgePass"), "workpass": ("bonus", "workshopPass"), "projection": ("bonus", "timeTravelAction")},
    "book-art-sources": {"bookscholar": ("bookAction", "scholar1"), "bookworkscore": ("bookAction", "workshopVp"), "bookfly": ("bookAction", "freeWorkshop")},
    "supplement-art-sources": {
        "townunlock": ("cityTile", "unlock"), "timemarker": ("token", "timeTravel"), "unlockmarker": ("token", "unlock"), "pontereward": ("token", "whiteBridge"),
    },
}


# 扩展的板块图（开局工具里的）和基础的尺寸差一点。统一成基础的尺寸，桌面上摆在一起一样大，
# 特殊行动八边形的位置也能按同一个比例算（前端 specials.tsx 的 ASPECT）
BASE_SIZE = {"bonus": (239, 640), "bonusShip": (239, 640), "competency": (260, 251), "palace": (400, 195), "bookAction": (320, 164)}
# "DIY 平衡"版的板块图也统一成基础的尺寸：开没开开关，桌面上的板块一样大
BASE_SIZE.update({f"{kind}Diy": size for kind, size in list(BASE_SIZE.items())})


def pad_to_aspect(img: Image.Image, aspect: float) -> Image.Image:
    """左右补透明边，让宽 / 高等于 aspect（本来就够宽的不动）"""
    width = round(img.height * aspect)
    if img.width >= width:
        return img
    canvas = Image.new("RGBA", (width, img.height), (0, 0, 0, 0))
    canvas.paste(img.convert("RGBA"), ((width - img.width) // 2, 0))
    return canvas


def to_base_size(kind: str, img: Image.Image) -> Image.Image:
    """
    统一成基础板块的尺寸：比例差得不多（6% 以内）直接缩放过去，看不出变形；
    差得多的（扩展的回合奖励板块窄了 16%）左右补透明边，不拉变形
    """
    if kind not in BASE_SIZE:
        return img
    w, h = BASE_SIZE[kind]
    ratio = (img.width / img.height) / (w / h)
    if abs(ratio - 1) > 0.06:
        img = pad_to_aspect(img, w / h)
    return img.resize((w, h), Image.Resampling.LANCZOS)


def split_profit(img: Image.Image) -> dict[str, Image.Image]:
    """把未来人利润板块的拼图切成 4 张：futuristProfit30coins、40levels、30chrono、40tools（下面一排转 180°）"""
    w, h = img.width // 2, img.height // 2
    return {
        "futuristProfit30coins": img.crop((0, 0, w, h)),
        "futuristProfit40levels": img.crop((w, 0, 2 * w, h)),
        "futuristProfit30chrono": img.crop((0, h, w, 2 * h)).rotate(180),
        "futuristProfit40tools": img.crop((w, h, 2 * w, 2 * h)).rotate(180),
    }


def make_expansion(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    Image.MAX_IMAGE_PIXELS = None   # A3 配件图有 1700 多万像素，超过 Pillow 默认的警告线
    path = EXPANSION_DIR / EXPANSION_FACTIONS
    if path.is_file():
        with Image.open(path) as sheet:
            sheet = sheet.convert("RGBA")
            for r, (top, bottom) in enumerate(EXPANSION_FACTION_ROWS):
                for c, (left, right) in enumerate(EXPANSION_FACTION_COLS):
                    save("faction", EXPANSION_FACTION_GRID[r][c], sheet.crop((left, top, right, bottom)))
    else:
        missing.append(f"素材/expansions/{EXPANSION_FACTIONS}：扩展派系板")

    path = EXPANSION_DIR / EXPANSION_SHEET
    if path.is_file():
        with Image.open(path) as sheet:
            sheet = sheet.convert("RGBA")
            for asset_id, (x, y, w, h) in EXPANSION_SHEET_CROPS.items():
                img = sheet.crop((x, y, x + w, y + h))
                if asset_id.startswith("futuristIncome"):
                    # 收入板块是圆的：四角的白底挖掉
                    mask = Image.new("L", img.size, 0)
                    ImageDraw.Draw(mask).ellipse((3, 3, img.width - 4, img.height - 4), fill=255)
                    img.putalpha(mask)
                if asset_id == "futuristProfit":
                    # 两块利润板块的正反面拼在一张图上：上面一排是 30 分（4 金币）、40 分（学科 4 级），
                    # 下面一排倒着印的是它们的背面：30 分（时间旅行）、40 分（3 工具）。切成 4 张，下面的转正
                    for part_id, part in split_profit(img).items():
                        save("token", part_id, part)
                save("token", asset_id, img)
    else:
        missing.append(f"素材/expansions/{EXPANSION_SHEET}：蜻蜓人、未来人的专属板块")

    tool = find_tool_html()
    if tool is None:
        missing.append(f"{TOOL_HTML}：过去与未来扩展的宫殿、创新、能力等板块（开局工具）")
        return
    for art_id, items in EXPANSION_TOOL_ART.items():
        art = read_tool_art(tool, art_id)
        for key, (kind, asset_id) in items.items():
            if key not in art:
                missing.append(f"开局工具里的 {key}：扩展的 {kind}/{asset_id}")
                continue
            save(kind, asset_id, to_base_size(kind, art[key]))


# ---------- "DIY 平衡"改过的板块：开局工具里的单张图（工具里画的就是 DIY 版） ----------
# 只取改过的：开局工具里宫殿大图下面写着"无修改"的、能力板块等和官方一样的，开了开关也用官方的图。
# 引擎里还没做的那几块，图先生成好；前端只在引擎有 DIY 数值的时候才换图（assets.ts 的 tileArt）
DIY_TILE_ART = {
    "palace-art-sources": {
        f"p{n}": ("palaceDiy", str(n)) for n in (1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 15)
    },
    "fav-art-sources": {"favpower": ("competencyDiy", "actionPower4")},
    "bon-art-sources": {"powercash": ("bonusDiy", "power4coins2")},
    "book-art-sources": {"bookcash": ("bookActionDiy", "coins6"), "booktpscore": ("bookActionDiy", "guildVp")},
}


def make_diy_tiles(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    tool = find_tool_html()
    if tool is None:
        missing.append(f"{TOOL_HTML}：DIY 平衡版的宫殿、能力、回合奖励板块和书本行动（开局工具）")
        return
    for art_id, items in DIY_TILE_ART.items():
        art = read_tool_art(tool, art_id)
        for key, (kind, asset_id) in items.items():
            if key not in art:
                missing.append(f"开局工具里的 {key}：DIY 平衡版的 {kind}/{asset_id}")
                continue
            save(kind, asset_id, to_base_size(kind, art[key]))


# ---------- DIY 宫殿（《DIY宫殿能力板等202612.pdf》第 1 页，21 块，编号 21~41） ----------
# PDF 第 1 页是 2480 × 3508 的整页图（7 行 3 列，每块 695 × 329）。
# 优先读 素材/DIY宫殿能力板等202612/第1页.jpg；没有则直接从 PDF 内嵌的 JPEG 流里取第 1 页（索引 7），存成 palace/21.webp ~ 41.webp。
DIY_PALACE_PDF = ROOT / "素材" / "DIY宫殿能力板等202612.pdf"
DIY_PALACE_PAGE_IMG = ROOT / "素材" / "DIY宫殿能力板等202612" / "第1页.jpg"
DIY_PALACE_PAGE_SIZE = (2480, 3508)
DIY_PALACE_COLS = [(59, 754), (893, 1588), (1725, 2420)]
DIY_PALACE_ROWS = [(59, 388), (505, 834), (950, 1279), (1400, 1729), (1873, 2202), (2352, 2681), (2897, 3226)]


def read_diy_palace_page() -> Image.Image | None:
    if DIY_PALACE_PAGE_IMG.is_file():
        with Image.open(DIY_PALACE_PAGE_IMG) as img:
            return img.convert("RGBA")
    if not DIY_PALACE_PDF.is_file():
        return None
    data = DIY_PALACE_PDF.read_bytes()
    pos, jpegs = 0, []
    while True:
        s = data.find(b"\xff\xd8\xff", pos)
        if s == -1:
            break
        es = data.find(b"endstream", s)
        if es == -1:
            break
        try:
            im = Image.open(io.BytesIO(data[s:es]))
            im.load()
            jpegs.append(im)
        except Exception:
            pass
        pos = es + 9
    if len(jpegs) < 8:
        return None
    return jpegs[7].convert("RGBA")


def recolor_shipyard_river(img: Image.Image) -> Image.Image:
    """把船扩面板里船坞那一栏的近黑深蓝底 (#001E29) 换成和地图河流一致的青蓝河水底色，
    避免深色棋子（尤其是沼泽黑色船坞）叠在黑底上看不清。保留栏内所有图标与描边抗锯齿。"""
    out = img.convert("RGBA")
    w, h = out.size
    x0, y0 = round(206 * w / 827), round(1057 * h / 2102)
    x1, y1 = round(402 * w / 827), round(1753 * h / 2102)
    rw, rh = x1 - x0, y1 - y0
    if rw <= 0 or rh <= 0:
        return out

    px = out.load()
    # 第一遍：定位原底色 #001E29 = RGB(0, 30, 41) 的像素，并用连通域过滤掉数字 4/6 描边里的零星深蓝噪点
    cand = [[False] * rw for _ in range(rh)]
    for dy in range(rh):
        y = y0 + dy
        row = cand[dy]
        for dx in range(rw):
            r, g, b, a = px[x0 + dx, y]
            if a > 200 and r <= 14 and 20 <= g <= 44 and 30 <= b <= 56 and (b - r) >= 26 and (g - r) >= 16:
                row[dx] = True

    bg = [[False] * rw for _ in range(rh)]
    seen = [[False] * rw for _ in range(rh)]
    for sy in range(rh):
        for sx in range(rw):
            if not cand[sy][sx] or seen[sy][sx]:
                continue
            comp: list[tuple[int, int]] = []
            stack = [(sx, sy)]
            seen[sy][sx] = True
            while stack:
                cx, cy = stack.pop()
                comp.append((cx, cy))
                for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                    if 0 <= nx < rw and 0 <= ny < rh and cand[ny][nx] and not seen[ny][nx]:
                        seen[ny][nx] = True
                        stack.append((nx, ny))
            if len(comp) >= 30:
                for cx, cy in comp:
                    bg[cy][cx] = True

    # 第二遍：替换底色并在 2px 边缘做线性去底换色（避免图标白边/黑边留下深蓝锯齿）
    for dy in range(rh):
        y = y0 + dy
        for dx in range(rw):
            x = x0 + dx
            r, g, b, a = px[x, y]
            if a == 0:
                continue
            is_bg = bg[dy][dx]
            if not is_bg:
                near = False
                for ny in range(max(0, dy - 2), min(rh, dy + 3)):
                    nrow = bg[ny]
                    for nx in range(max(0, dx - 2), min(rw, dx + 3)):
                        if nrow[nx]:
                            near = True
                            break
                    if near:
                        break
                if not near:
                    continue

            # 地图河流中位色约为 RGB(74, 149, 156) (#4A959C)：河心略亮、两岸略深，带轻微水波纹
            u = abs(2.0 * dx / rw - 1.0)
            wave = math.sin(dy * 0.045 + math.sin(dx * 0.05) * 1.4) * 3.0 + math.sin(dy * 0.11 - dx * 0.03) * 1.5
            tr = 80.0 - 18.0 * u * u + wave
            tg = 160.0 - 28.0 * u * u + wave * 1.1
            tb = 166.0 - 25.0 * u * u + wave

            if is_bg:
                px[x, y] = (max(0, min(255, round(tr))), max(0, min(255, round(tg))), max(0, min(255, round(tb))), a)
            elif g > r and b > g and r < 245:
                w_bg = min(1.0 - r / 255.0, (g - r) / 28.0, (b - r) / 38.0)
                if w_bg > 0.02:
                    nr = max(0, min(255, round(r + w_bg * tr)))
                    ng = max(0, min(255, round(g + w_bg * (tg - 30.0))))
                    nb = max(0, min(255, round(b + w_bg * (tb - 41.0))))
                    px[x, y] = (nr, ng, nb, a)
    return out


def make_ships_expansion(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    """从 素材/船扩内容/ 生成船扩的全部面板、船厂技能、创新、能力、奖励、计分与公共行动图（目录不存在时跳过）"""
    if not SHIPS_DIR.is_dir():
        return
    made_png = OUT / "board"
    made_png.mkdir(parents=True, exist_ok=True)
    panel_src = SHIPS_DIR / "船扩面板.png"
    if panel_src.is_file():
        with Image.open(panel_src) as img:
            recolor_shipyard_river(img).save(made_png / "shipsPanel.png", "PNG", optimize=True)
    else:
        missing.append("board/shipsPanel.png（素材/船扩内容/船扩面板.png）")

    webp_items: list[tuple[str, str, str]] = [
        ("board", "extraCompetency", "创新板块能力版块面板下方额外版块槽.png"),
        ("bookAction", "shipMove2", "新的书本行动/1Beachshipmoving2.png"),
        ("bookAction", "tradeMarkVp", "新的书本行动/2Beachtrademark1vp.png"),
        ("bookAction", "shipPlusAnnex", "新的书本行动/3Bship+sidebuilding.png"),
        ("innovation", "dockyard", "新的创新板块/船坞.png"),
        ("innovation", "landmark", "新的创新板块/地标.png"),
        ("innovation", "tradeLeague", "新的创新板块/贸易联盟.png"),
        ("innovation", "tradeFleet", "新的创新板块/贸易船队.png"),
        ("innovation", "smallExemption", "新的创新板块/小额豁免.png"),
        ("competency", "shipColonise", "新的能力板块/colonise3vp.png"),
        ("competency", "shipPassBig", "新的能力板块/PASS_eachbigbuilding2vp.png"),
        ("competency", "shipSpecial", "新的能力板块/specialmove_ship.png"),
        ("competency", "shipGoodsPort", "新的能力板块/ship+3Goods+Port.png"),
        ("competency", "shipPublicCoins", "新的能力板块/Publicmove_2c.png"),
        ("competency", "shipTradeScore", "新的能力板块/trade2vp.png"),
        ("competency", "shipPassTrade", "新的能力板块/PASS_trademarkvp.png"),
        ("bonus", "tradeMarkScholar", "新的跳过板块/PASS3贸1信.png"),
        ("bonus", "competencyBook", "新的跳过板块/每FAV1书.png"),
        ("bonus", "guildTools", "新的跳过板块/每TP1工人+3pw.png"),
        ("bonus", "tradeMarkScore", "新的跳过板块/每贸1vp.png"),
        ("bonus", "coloniseScore", "新的跳过板块/每殖3vp.png"),
        ("bonus", "cityShip", "新的跳过板块/图层 2.png"),
        ("bonus", "shipMoveBonus", "新的跳过板块/走船1船.png"),
        ("bonusShip", "bigBuildingsPass", "要替换的板块/PASS每个大建4vp(替换原有的每个大建4vp).png"),
        ("roundScore", "coloniseMedicine", "新的大轮次计分板块/4医学1船：每次殖民3分(新增轮次计分板块).png"),
        ("roundScore", "cityLaw", "新的大轮次计分板块/4法律学1船：每次起城5分(新增轮次计分板块).png"),
        ("roundScore", "tradeMarkEngineering", "新的大轮次计分板块/6工程学1航行等级：每次贸易2分(新增轮次计分板块).png"),
        ("roundScore", "tradeMarkBanking", "新的大轮次计分板块/6经济学1航行等级：每次贸易2分(新增轮次计分板块).png"),
        ("roundScoreShip", "bigMedicine", "要替换的板块/2医学1工具：替换原大建计分板块.png"),
        ("roundScoreShip", "bigBanking", "要替换的板块/2经济学1工具：替换原大建计分板块.png"),
        ("finalRound", "bigBuilding", "新的大轮次计分板块/每次大建5分(新增最终轮次计分板块).png"),
        ("finalRound", "tradeMark", "新的大轮次计分板块/每次贸易2分(新增最终轮次计分板块).png"),
    ]
    for i in range(1, 11):
        code = f"{i:02d}"
        webp_items.append(("shipSkill", code, f"船厂技能板块/{code}sy.png"))

    for kind, asset_id, rel in webp_items:
        p = SHIPS_DIR / rel
        if not p.is_file():
            missing.append(f"{kind}/{asset_id}（素材/船扩内容/{rel}）")
            continue
        with Image.open(p) as img:
            rgba = img.convert("RGBA")
            save(kind, asset_id, to_base_size(kind, rgba) if kind in ("bonus", "bonusShip") else rgba)

    extra_bar = SHIPS_DIR / "新的额外公共按钮.png"
    if extra_bar.is_file():
        with Image.open(extra_bar) as img:
            bar = img.convert("RGBA")
            # 整条额外公共行动板件（原图 2302 × 427）不走 powerAction 单格 380px 缩略图上限，保持清晰度
            pa_dir = OUT / "powerAction"
            pa_dir.mkdir(parents=True, exist_ok=True)
            bar_copy = bar.copy()
            bar_copy.thumbnail((2302, 427), Image.Resampling.LANCZOS)
            bar_copy.save(pa_dir / "extraPublic.webp", "WEBP", quality=86, method=6)
            sx = bar.width / 2302.0
            for action_id, (x0, x1) in [("bridge4", (76, 675)), ("ship4", (818, 1382)), ("shipMove4", (1525, 2232))]:
                save("powerAction", action_id, crop_trim(bar, (round(x0 * sx), 0, round(x1 * sx), bar.height)))
    else:
        missing.append("powerAction/extraPublic（素材/船扩内容/新的额外公共按钮.png）")


def make_diy_palaces(save: Callable[[str, str, Image.Image], None], missing: list[str]) -> None:
    sheet = read_diy_palace_page()
    if sheet is None:
        missing.append(f"{DIY_PALACE_PDF.relative_to(ROOT)}：DIY 宫殿（21~41）")
        return
    sx, sy = sheet.width / DIY_PALACE_PAGE_SIZE[0], sheet.height / DIY_PALACE_PAGE_SIZE[1]
    tile_id = 21
    for y0, y1 in DIY_PALACE_ROWS:
        for x0, x1 in DIY_PALACE_COLS:
            part = sheet.crop((round(x0 * sx), round(y0 * sy), round(x1 * sx), round(y1 * sy)))
            save("palace", str(tile_id), to_base_size("palace", part))
            tile_id += 1


def main() -> int:
    if not SRC.is_dir():
        print(f"找不到 {SRC}，请把扫描图放在 素材/Images 文件夹里")
        return 1
    if not features.check("webp"):
        print("这个 Pillow 不支持 webp，请升级：pip install -U pillow")
        return 1
    made = 0
    missing: list[str] = []

    def save(kind: str, asset_id: str, img: Image.Image) -> None:
        nonlocal made
        folder = OUT / kind
        folder.mkdir(parents=True, exist_ok=True)
        shrink(kind, img).save(folder / f"{asset_id}.webp", "WEBP", quality=86, method=6)
        made += 1

    for kind, items in ASSETS.items():
        for asset_id, suffix in items:
            src = find(suffix)
            if src is None:
                missing.append(f"{kind}/{asset_id}（文件名以 {suffix} 结尾）")
                continue
            with Image.open(src) as img:
                img = img.convert("RGBA")
                if kind == "planning":
                    # 规划板的扫描图上半张是正面，下半张是空白，只留上半张
                    img = img.crop((0, 0, img.width, img.height // 2))
                if kind == "book":
                    img = book_cover(img)
                save(kind, asset_id, img)
    make_crops(save, missing)
    make_city_tiles(save, missing)
    make_skins(save, missing)
    make_diy_factions(save, missing)
    make_enhanced_factions(save, missing)
    make_community_factions(save, missing)
    make_pyc_factions(save, missing)
    make_brand(save, missing)
    make_planning_cards(save, missing)
    make_expansion(save, missing)
    make_diy_tiles(save, missing)
    make_diy_palaces(save, missing)
    make_ships_expansion(save, missing)

    print(f"生成了 {made} 张图，放在 {OUT.relative_to(ROOT)}")
    for m in missing:
        print("  没找到：", m)
    return 0 if not missing else 2


if __name__ == "__main__":
    sys.exit(main())
