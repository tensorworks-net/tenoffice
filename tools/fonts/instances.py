# Makes plain fonts of the variable ones in a directory: a regular and a bold of each, and removes those. The other axes
# stay where the font has them by itself. What a document can ask for is no more than that.
import os
import sys
from concurrent.futures import ProcessPoolExecutor

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ITALIC, BOLD, REGULAR = 1 << 0, 1 << 5, 1 << 6
OTHER_NAMES = (16, 17, 21, 22, 25)  # of the family with all its weights


def plain(path):
    for weight in (400, 700):
        font = TTFont(path, recalcTimestamp=False)
        names, axes = font["name"], {axis.axisTag: axis for axis in font["fvar"].axes}
        family = names.getDebugName(16) or names.getDebugName(1)
        is_italic, is_bold = "-Italic[" in os.path.basename(path), weight == 700
        if "wght" not in axes or axes["wght"].maxValue < weight or axes["wght"].minValue > weight:
            raise ValueError(f"{path} has no weight {weight}")
        font = instantiateVariableFont(font, {tag: weight if tag == "wght" else axis.defaultValue for tag, axis in axes.items()})
        names, style = font["name"], {(0, 0): "Regular", (1, 0): "Bold", (0, 1): "Italic", (1, 1): "Bold Italic"}[is_bold, is_italic]
        for number in OTHER_NAMES:
            names.removeNames(nameID=number)
        said = {1: family, 2: style, 4: f"{family} {style}", 6: f"{family}-{style}".replace(" ", "")}
        for number, text in said.items():
            names.removeNames(nameID=number)
            names.setName(text, number, 3, 1, 0x409)
        os2, head = font["OS/2"], font["head"]
        os2.usWeightClass = weight
        os2.fsSelection = os2.fsSelection & ~(ITALIC | BOLD | REGULAR) | (ITALIC if is_italic else 0) | (BOLD if is_bold else 0) | (0 if is_italic or is_bold else REGULAR)
        head.macStyle = (1 if is_bold else 0) | (2 if is_italic else 0)
        font.save(os.path.join(os.path.dirname(path), f"{said[6]}.ttf"))
    os.remove(path)


if __name__ == "__main__":
    with ProcessPoolExecutor(4) as pool:
        for path in pool.map(plain, [entry.path for entry in os.scandir(sys.argv[1]) if entry.name.endswith("].ttf")]):
            pass
