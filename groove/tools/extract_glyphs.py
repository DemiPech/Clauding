"""Extrait de Bravura.otf les seuls glyphes utiles a la partition.

Usage : python3 extract_glyphs.py Bravura.otf > ../app/src/main/assets/www/js/glyphs.js
(necessite fonttools). Echelle : 1 interligne de portee = 10 unites, y vers le bas.
"""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

GLYPHS = {
    "head": 0xE0A4, "headX": 0xE0A9, "headCircleX": 0xE0B3, "headDiamond": 0xE0DB,
    "headTriangle": 0xE0BE, "parenL": 0xE0F5, "parenR": 0xE0F6,
    "flag8": 0xE240, "flag16": 0xE242, "flag32": 0xE244,
    "rest1": 0xE4E3, "rest2": 0xE4E4, "rest4": 0xE4E5, "rest8": 0xE4E6, "rest16": 0xE4E7, "rest32": 0xE4E8,
    "clef": 0xE069, "accent": 0xE4A0, "open": 0xE614, "closed": 0xE5E5,
    "tremolo": 0xE222, "dot": 0xE1E7, "tuplet3": 0xE883, "tuplet6": 0xE886,
    **{f"time{i}": 0xE080 + i for i in range(10)},
}
S = 0.04
font = TTFont(sys.argv[1])
glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
fmt = lambda v: ("%.2f" % v).rstrip("0").rstrip(".") or "0"
print("// Genere par tools/extract_glyphs.py depuis la police Bravura (Steinberg),")
print("// sous licence SIL OFL 1.1 : voir OFL.txt. Ne pas modifier a la main.")
print("// [trace SVG, x min, x max, y min, y max], 1 interligne = 10 unites.")
print("export const GLYPHS = {")
for name, code in GLYPHS.items():
    g = glyphs[cmap[code]]
    pen = SVGPathPen(glyphs, ntos=fmt)
    g.draw(TransformPen(pen, (S, 0, 0, -S, 0, 0)))
    b = BoundsPen(glyphs)
    g.draw(b)
    x0, y0, x1, y1 = b.bounds
    box = ", ".join(fmt(v) for v in (x0 * S, x1 * S, -y1 * S, -y0 * S))
    print(f"  {name}: ['{pen.getCommands()}', {box}],")
print("};")
