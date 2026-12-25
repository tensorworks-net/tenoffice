# Cuts parts out of fonts with HarfBuzz. Reads a line of JSON for each font from standard input:
#   {"file": "...", "index": 0, "features": ["kern", ...], "pieces": [{"out": "...", "characters": [32, ...]}]}
import json
import sys

import uharfbuzz as hb

# Without subroutines a PostScript font is larger, and smaller when it is compressed.
FLAGS = hb.SubsetFlags.NO_HINTING | hb.SubsetFlags.NOTDEF_OUTLINE | hb.SubsetFlags.DESUBROUTINIZE
# For text that runs down, which is drawn without them, and axes of variable fonts.
USELESS = ["BASE", "VORG", "vhea", "vmtx", "STAT"]


def tag(name):
    return int.from_bytes(name.encode(), "big")


for line in sys.stdin:
    font = json.loads(line)
    face = hb.Face(hb.Blob.from_file_path(font["file"]), font["index"])
    # Much faster for many parts of one font.
    face = hb.subset_preprocess(face)
    for piece in font["pieces"]:
        wanted = hb.SubsetInput()
        wanted.flags = FLAGS
        wanted.pin_all_axes_to_default(face)
        wanted.sets(hb.SubsetInputSets.UNICODE).update(piece["characters"])
        wanted.sets(hb.SubsetInputSets.DROP_TABLE_TAG).update(tag(name) for name in USELESS)
        features = wanted.sets(hb.SubsetInputSets.LAYOUT_FEATURE_TAG)
        features.clear()
        features.update(tag(name) for name in font["features"])
        with open(piece["out"], "wb") as out:
            out.write(hb.subset(face, wanted).blob.data)
    print(font["file"], flush=True)
