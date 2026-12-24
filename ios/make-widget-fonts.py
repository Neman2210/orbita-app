"""Шрифт виджетов iPhone из того же пакета, что и шрифт приложения.

WidgetKit не читает woff2 и не склеивает наборы, поэтому из латиницы, кириллицы и казахских букв собираются
три обычных TTF. Запускать нужно только при смене пакета, инструменты в проект не входят:

    pip install fonttools brotli
    python ios/make-widget-fonts.py

Commissioner распространяется под SIL Open Font License 1.1 без зарезервированного имени: менять формат и
вкладывать в приложение можно, лицензия лежит рядом со шрифтами.
"""

from pathlib import Path
from shutil import copyfile
from tempfile import TemporaryDirectory

from fontTools.merge import Merger
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root = Path(__file__).resolve().parent.parent
source = root / "node_modules/@fontsource-variable/commissioner"
target = root / "ios/App/Widgets/Fonts"

weights = {"Regular": 400, "SemiBold": 600, "Bold": 700}
parts = ["cyrillic", "cyrillic-ext", "latin"]

for style, weight in weights.items():
    with TemporaryDirectory() as folder:
        files = []
        for part in parts:
            font = TTFont(source / f"files/commissioner-{part}-wght-normal.woff2", recalcTimestamp=False)
            font = instantiateVariableFont(font, {"wght": weight})
            for table in ("GlyphOrder", "STAT", "DSIG", "prep", "gasp"):
                if table in font:
                    del font[table]
            font.flavor = None
            files.append(f"{folder}/{part}.ttf")
            font.save(files[-1])
        merged = Merger().merge(files)
    names = merged["name"]
    keep = {0, 13, 14}
    names.names = [record for record in names.names if record.nameID in keep]
    # Имя 6 это PostScript: по нему шрифт находит Font.custom.
    for number, text in {
        1: "Commissioner" if style != "SemiBold" else "Commissioner SemiBold",
        2: style if style != "SemiBold" else "Regular",
        3: f"Orbita;Commissioner-{style}",
        4: f"Commissioner {style}",
        5: "Version 1.001",
        6: f"Commissioner-{style}",
        16: "Commissioner",
        17: style,
    }.items():
        names.setName(text, number, 3, 1, 0x409)
    merged["OS/2"].usWeightClass = weight
    merged["OS/2"].fsSelection = 0x20 if style == "Bold" else 0x40
    merged["head"].macStyle = 1 if style == "Bold" else 0
    merged.recalcTimestamp = False
    merged.save(target / f"Commissioner-{style}.ttf")

copyfile(source / "LICENSE", target / "OFL.txt")
