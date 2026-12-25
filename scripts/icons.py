#!/usr/bin/env python3
"""Makes the desktop app's icon font: the Lucide icons it uses, with T3 Code's stroke of 1.75.

    python3 scripts/icons.py icons.json scripts/logos.json desktop/fonts/Icons.ttf desktop/sign.blood

The first file is from the npm package @iconify-json/lucide, the second has the shapes T3 Code draws for
providers and forges. It needs the Python packages fonttools and skia-python. Only a change to what is
listed here needs a new font.
"""
import json
import re
import sys

import skia
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.basePen import BasePen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.reverseContourPen import ReverseContourPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.svgLib.path import parse_path

NAMES = """
alarm-clock alarm-clock-off archive arrow-down arrow-left arrow-right arrow-up arrow-up-down
arrow-up-right blocks bot brain bug calendar-clock check check-check chevron-down chevron-left
chevron-right chevron-up chevrons-down-up chevrons-up-down circle circle-alert circle-check
circle-dashed circle-help circle-stop circle-x clipboard clock cloud coins columns-2 command
copy corner-down-left corner-down-right diff download ellipsis ellipsis-vertical external-link
eye eye-off file file-code file-diff file-image file-plus file-search file-text files folder
folder-git folder-git-2 folder-open folder-plus folder-search funnel gauge git-branch git-commit-horizontal
git-compare git-fork git-merge git-pull-request git-pull-request-closed git-pull-request-draft
globe hammer hash history house image inbox info key-round keyboard laptop layers link list
list-checks list-filter list-todo list-tree loader loader-circle lock lock-open log-out
maximize-2 menu message-circle message-square message-square-plus messages-square mic minimize-2 minus monitor moon
network octagon-x package palette panel-bottom panel-left panel-left-close panel-right
paperclip pause pen-line pencil pin pin-off play plug plus power quote refresh-cw
rotate-ccw rotate-cw save scroll-text search send server settings settings-2 share
shield shield-alert shield-check sliders-horizontal sparkles square square-arrow-out-up-right square-pen
square-split-horizontal square-terminal sun tag target terminal text-wrap timer trash-2 triangle-alert undo-2
unplug user user-round users wifi wifi-off wrench x zap
chart-no-axes-column cloud-download cloud-upload git-branch-plus list-plus shield-off square-menu circle-dot-dashed
message-circle-question-mark shield-question-mark corner-up-right redo-2 reply eraser monitor-up smartphone arrow-right-left
chart-column book-open square-check
""".split()

# T3 Code's filled signs: a shape, the lines cut out of it, and the lines beside it.
DISC = '<circle cx="12" cy="12" r="10"/>'
SHIELD = '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>'
PERSON = '<circle cx="10" cy="8" r="4"/><path d="M2 21a8 8 0 0 1 12-6.9V21z"/>'
FILLED = {
    "check-filled": (DISC, "m7.5 12 3 3 6-6", ""),
    "alert-filled": (DISC, "M12 7v5.5M12 16.5h.01", ""),
    "help-filled": (DISC, "M9.1 9a3 3 0 0 1 5.82 1c0 2-2.91 3-2.91 3M12 17h.01", ""),
    "shield-filled": (SHIELD, "M12 8v4M12 16h.01", ""),
    "user-alert-filled": (PERSON, "", "M20 13v4.5M20 21h.01"),
    "alarm-filled": ('<circle cx="12" cy="13" r="8"/>', "M12 9.5V13l2.25 2", "M5 3 2 6m20 0-3-3"),
}

SIZE = 1200
STROKE = 1.75
FIRST = 0xE000


def drawn(tag, at):
    """The line of one SVG element."""
    number = lambda key: float(at.get(key, 0))
    path = skia.Path()
    if tag == "path":
        parse_path(at["d"], Pen(path))
    elif tag in ("circle", "ellipse"):
        rx, ry = number("r") or number("rx"), number("r") or number("ry")
        path.addOval(skia.Rect.MakeLTRB(number("cx") - rx, number("cy") - ry, number("cx") + rx, number("cy") + ry))
    elif tag == "rect":
        corner = number("rx") or number("ry")
        path.addRoundRect(skia.Rect.MakeXYWH(number("x"), number("y"), number("width"), number("height")), corner, corner)
    elif tag == "line":
        path.moveTo(number("x1"), number("y1"))
        path.lineTo(number("x2"), number("y2"))
    else:
        points = [float(each) for each in re.split(r"[\s,]+", at["points"].strip())]
        path.moveTo(points[0], points[1])
        for i in range(2, len(points), 2):
            path.lineTo(points[i], points[i + 1])
        if tag == "polygon":
            path.close()
    return path


class Pen(BasePen):
    """Draws what fontTools reads from an SVG path in a Skia path."""

    def __init__(self, path):
        super().__init__(None)
        self.path = path

    def _moveTo(self, p):
        self.path.moveTo(*p)

    def _lineTo(self, p):
        self.path.lineTo(*p)

    def _curveToOne(self, a, b, c):
        self.path.cubicTo(*a, *b, *c)

    def _closePath(self):
        self.path.close()


def stroked(line, width):
    paint = skia.Paint(Style=skia.Paint.kStroke_Style, StrokeWidth=width, StrokeCap=skia.Paint.kRound_Cap, StrokeJoin=skia.Paint.kRound_Join)
    out = skia.Path()
    paint.getFillPath(line, out, None, 100.0)
    return out


def lines(body):
    for tag, rest in re.findall(r"<(path|circle|rect|line|ellipse|polyline|polygon)\b([^>]*)>", body):
        yield drawn(tag, dict(re.findall(r'([\w-]+)="([^"]*)"', rest)))


def join(a, b):
    return skia.Op(a, b, skia.PathOp.kUnion_PathOp)


def outline(body):
    """An icon as one filled path, on Lucide's grid of 24 by 24."""
    whole = skia.Path()
    for line in lines(body):
        whole = join(whole, stroked(line, STROKE))
    return skia.Simplify(whole)


def filled(shape, cut, beside):
    whole = skia.Path()
    for line in lines(shape):
        whole = join(whole, join(line, stroked(line, 2)))
    if cut:
        whole = skia.Op(whole, stroked(drawn("path", {"d": cut}), 2.5), skia.PathOp.kDifference_PathOp)
    if beside:
        whole = join(whole, stroked(drawn("path", {"d": beside}), 2))
    return skia.Simplify(whole)


def logo(shape):
    """A logo in the middle of the same grid."""
    x, y, width, height = shape["box"]
    scale = 24 / max(width, height)
    whole = skia.Path()
    for d in shape["paths"]:
        path = drawn("path", {"d": d})
        path.setFillType(skia.PathFillType.kEvenOdd if shape["evenodd"] else skia.PathFillType.kWinding)
        whole = join(whole, path)
    whole = skia.Simplify(whole)
    whole.transform(skia.Matrix().setScale(scale, scale).preTranslate(-x - width / 2, -y - height / 2).postTranslate(12, 12))
    return whole


def contours(path):
    """The closed lines of a path, each as the calls that draw it, and as points along it."""
    scale = SIZE / 24.0
    at = lambda p: (p.x() * scale, SIZE - p.y() * scale)
    between = lambda a, b, k: (a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k)
    out = []
    steps = skia.Path.Iter(path, True)
    while True:
        verb, points = steps.next()
        places = [at(p) for p in points]
        if verb == skia.Path.kDone_Verb:
            return [each for each in out if len(each[1]) > 2]
        if verb == skia.Path.kMove_Verb:
            out.append(([("moveTo", places[:1])], places[:1]))
            continue
        calls, line = out[-1]
        if verb == skia.Path.kLine_Verb:
            calls.append(("lineTo", places[1:]))
        elif verb == skia.Path.kQuad_Verb:
            calls.append(("qCurveTo", places[1:]))
            line.append(between(between(places[0], places[1], 0.5), between(places[1], places[2], 0.5), 0.5))
        elif verb == skia.Path.kConic_Verb:
            weight = steps.conicWeight()
            k = 4 * weight / (3 * (1 + weight))
            a, b = between(places[0], places[1], k), between(places[2], places[1], k)
            calls.append(("curveTo", [a, b, places[2]]))
            line.append(tuple((p + 3 * q + 3 * r + t) / 8 for p, q, r, t in zip(places[0], a, b, places[2])))
        elif verb == skia.Path.kCubic_Verb:
            calls.append(("curveTo", places[1:]))
            line.append(tuple((p + 3 * q + 3 * r + t) / 8 for p, q, r, t in zip(*places)))
        elif verb == skia.Path.kClose_Verb:
            calls.append(("closePath", []))
            continue
        line.append(places[-1])


def area(line):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(line, line[1:] + line[:1])) / 2


def holds(line, point):
    """Whether a point is inside a closed line."""
    x, y = point
    inside = False
    for a, b in zip(line, line[1:] + line[:1]):
        if (a[1] > y) != (b[1] > y) and x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]:
            inside = not inside
    return inside


def glyph(path):
    """Fonts fill by the direction of an outline, so a hole has to go the other way round."""
    pen = TTGlyphPen(None)
    found = contours(path)
    for calls, line in found:
        depth = sum(holds(other, line[0]) for _, other in found if other is not line)
        clockwise = area(line) < 0
        curves = Cu2QuPen(pen, 0.6)
        target = curves if clockwise == (depth % 2 == 0) else ReverseContourPen(curves)
        for name, points in calls:
            getattr(target, name)(*points)
    return pen.glyph()


def main(source, logos, font, blood):
    known = json.load(open(source))
    icons, aliases = known["icons"], known.get("aliases", {})
    shapes = {name: outline((icons.get(name) or icons[aliases[name]["parent"]])["body"]) for name in NAMES}
    shapes.update({name: filled(*parts) for name, parts in FILLED.items()})
    shapes.update({f"logo-{name}": logo(shape) for name, shape in json.load(open(logos)).items()})
    glyphs = {".notdef": TTGlyphPen(None).glyph()}
    glyphs.update({name: glyph(shape) for name, shape in shapes.items()})
    places = {name: FIRST + i for i, name in enumerate(shapes)}
    builder = FontBuilder(SIZE, isTTF=True)
    builder.setupGlyphOrder(list(glyphs))
    builder.setupCharacterMap({at: name for name, at in places.items()})
    builder.setupGlyf(glyphs)
    builder.setupHorizontalMetrics({name: (SIZE, getattr(each, "xMin", 0)) for name, each in glyphs.items()})
    builder.setupHorizontalHeader(ascent=SIZE, descent=0)
    builder.setupNameTable({"familyName": "T3 Desk Icons", "styleName": "Regular", "licenseDescription": "ISC and MIT, from Lucide and T3 Code"})
    builder.setupOS2(sTypoAscender=SIZE, sTypoDescender=0, sTypoLineGap=0, usWinAscent=SIZE, usWinDescent=0)
    builder.setupPost()
    builder.font["head"].created = builder.font["head"].modified = 0
    builder.save(font)
    with open(blood, "w") as out:
        out.write("/// The icons in fonts/Icons.ttf. scripts/icons.py writes this file.\nnamespace sign\n\n")
        for name, at in places.items():
            out.write(f'pub const {name.upper().replace("-", "_")}: str = "\\u{{{at:x}}}"\n')


if __name__ == "__main__":
    main(*sys.argv[1:5])
