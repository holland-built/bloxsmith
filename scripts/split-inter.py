#!/usr/bin/env python3
# Needs Python with fontTools and brotli installed (pip install fonttools brotli).
"""Build the app's local variable fonts. Run from the repo root.
Inter supplies missing glyphs only. Preserve layout features and glyph names.
"""
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

SRC = "third_party/inter/InterVariable.woff2"
OUT = "ui/src/assets/fonts"

# Google Fonts' "latin" range, plus every non-ASCII character ui/src, the help
# text and the Go server put on screen (arrows, ≥, ≈, ▲▼, ✓, ✕ and so on).
LATIN = [
    (0x0000, 0x00FF), (0x0131, 0x0131), (0x0152, 0x0153), (0x02BB, 0x02BC),
    (0x02C6, 0x02C6), (0x02DA, 0x02DA), (0x02DC, 0x02DC), (0x0304, 0x0304),
    (0x0308, 0x0308), (0x0329, 0x0329), (0x0394, 0x0394), (0x2000, 0x206F),
    (0x20AC, 0x20AC), (0x2122, 0x2122), (0x2190, 0x21FF), (0x2212, 0x2215),
    (0x2248, 0x2248), (0x2260, 0x2265), (0x22EF, 0x22EF), (0x2318, 0x2318),
    (0x24D8, 0x24D8), (0x2500, 0x257F), (0x25A0, 0x25FF), (0x2603, 0x2603),
    (0x2699, 0x2699), (0x2713, 0x2715), (0x283F, 0x283F), (0xFEFF, 0xFEFF),
    (0xFFFD, 0xFFFD),
]


def ranges(cps):
    """Sorted code points as CSS unicode-range text."""
    out, cps = [], sorted(cps)
    i = 0
    while i < len(cps):
        j = i
        while j + 1 < len(cps) and cps[j + 1] == cps[j] + 1:
            j += 1
        a, b = cps[i], cps[j]
        out.append(f"U+{a:04X}" if a == b else f"U+{a:04X}-{b:04X}")
        i = j + 1
    return ", ".join(out)


def write(source, cps, name):
    opts = subset.Options()
    opts.flavor = "woff2"
    opts.layout_features = ["*"]
    opts.name_IDs = ["*"]
    opts.name_languages = ["*"]
    opts.name_legacy = True
    opts.notdef_outline = True
    opts.glyph_names = True
    opts.recalc_timestamp = False
    font = subset.load_font(source, opts)
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=cps)
    sub.subset(font)
    path = os.path.join(OUT, name)
    subset.save_font(font, path, opts)
    print(f"{path}: {os.path.getsize(path):,} bytes\n  unicode-range: {ranges(cps)}\n")


def main():
    os.makedirs(OUT, exist_ok=True)
    for family in ("Geist", "GeistMono"):
        source = f"third_party/geist/{family}-Variable.woff2"
        cmap = set(TTFont(source).getBestCmap())
        latin = {cp for cp in cmap if any(a <= cp <= b for a, b in LATIN)}
        write(source, latin, f"{family}-latin.woff2")
        write(source, cmap - latin, f"{family}-other.woff2")
        if family == "Geist":
            fallback = set(TTFont(SRC).getBestCmap()) - cmap
            symbols = {cp for cp in fallback if any(a <= cp <= b for a, b in LATIN)}
            write(SRC, symbols, "Inter-symbols.woff2")
            write(SRC, fallback - symbols, "Inter-other.woff2")


if __name__ == "__main__":
    sys.exit(main())
