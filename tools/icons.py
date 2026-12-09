"""Draws the app and driver icons and renders a preview, as Samsung TV Local's tools/icons.py does.

    python3 -m venv .venv && .venv/bin/pip install pillow fonttools skia-pathops
    .venv/bin/python tools/icons.py

Writes assets/icon.svg and drivers/switch/assets/icon.svg, art/build/icons-preview.png, which shows
both icons as Homey does, large and small: the app icon white on the brand colour and the colour on
white, the driver icon black on white and white on dark, as in dark mode; and art/build/preview.html,
the same in a browser with the store images. Rasterising uses macOS `sips`.

Both icons draw Smartkontakten.dk's FUGA switch. The frame is LK FUGA's slim one: 50 mm around a
45 mm insert (Schneider Electric datasheet AAK580D6810, LK leaflet 019D759022), so the keys are 0.9
of the frame's width, with slightly rounded corners. The keys' bands and their up and down marks are
measured on the product photo in Smartkontakten.dk's datasheet (v3.3, page 1): a top key, a narrow
blank strip and a bottom key at 0.395 and 0.611 of the keys' height. Nothing is traced from the photo.

The app icon is drawn positive: the switch's surfaces are solid, and every line on it (the gap
around the keys, the gaps between them, the marks and the two Lucide icons) is cut out of them, so
it still reads when Homey shows the icon as one colour. The driver icon is a line drawing in the
perspective of Homey's own four-button controller icon.
"""

import math
import re
import subprocess
from pathlib import Path
from xml.etree import ElementTree

import pathops
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.svgLib.path import parse_path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / 'art' / 'sources'
BUILD = ROOT / 'art' / 'build'
BRAND = (0x5F, 0x75, 0x63, 255)  # a deep, dusty green; white on it is 5.0:1
WHITE, BLACK, DARK = (255, 255, 255, 255), (0, 0, 0, 255), (24, 24, 24, 255)
# each icon's colours as Homey shows it, foreground on background: the app icon on the brand colour,
# the driver icon black, or white in dark mode
COLOURS = [[(WHITE, BRAND), (BRAND, WHITE)], [(BLACK, WHITE), (WHITE, DARK)]]
CANVAS = 960

# Athom's handmade icons draw a 40 px outline and 20 px detail lines (measured on their 960 canvas
# by Samsung TV Local's tools/icons.py).
OUTER, INNER = 40, 20
EDGE = 10  # the closest the ink may come to the canvas edge

# the switch, as shares of its frame: the keys' inset, their bands, the corner radii
FIELD = 45 / 50
FIELD_INSET = (1 - FIELD) / 2
TOP_KEY_END, STRIP_END = 0.395, 0.611
FIELD_RADIUS = 0.035
FRAME_RADIUS = 0.04
# the up and down marks the switch's keys carry (measured on the same photo, on its bottom key):
# centred in the key's height, their centres 0.146 of the key's width in from each side, 0.105 of
# its width wide and 22/26 as tall as wide
MARK_INSET, MARK_WIDTH, MARK_ASPECT = 0.146, 0.105, 22 / 26

# the Lucide icons' ink on their 24-unit grid, their 2-unit stroke included: left, top, right, bottom
THERMOMETER = (7, 1, 17, 23)
VOLUME = (1, 3.2, 23, 20.8)


def lucide(name: str) -> list[str]:
    """The path data of one Lucide icon, on its 24-unit grid."""
    return re.findall(r'<path d="([^"]+)"', (SOURCES / 'lucide' / f'{name}.svg').read_text())


def outline(d: str, transform: tuple[float, ...] | None = None) -> pathops.Path:
    """SVG path data as a path, moved and scaled by `transform` (a, b, c, d, e, f) if given."""
    path = pathops.Path()
    parse_path(d, path.getPen())
    path.convertConicsToQuads()
    return path.transform(*transform) if transform else path


def stroked(path: pathops.Path, width: float = INNER) -> pathops.Path:
    """The area a line along the path covers, with round ends and joins."""
    path.stroke(width, pathops.LineCap.ROUND_CAP, pathops.LineJoin.ROUND_JOIN, 4)
    # the boolean operations take quadratic curves, not the conic ones arcs and strokes make
    path.convertConicsToQuads()
    return path


def rounded(x0: float, y0: float, x1: float, y1: float, r: float) -> str:
    """A rounded rectangle as SVG path data."""
    return (
        f'M{x0 + r},{y0} H{x1 - r} A{r},{r} 0 0 1 {x1},{y0 + r} V{y1 - r} '
        f'A{r},{r} 0 0 1 {x1 - r},{y1} H{x0 + r} A{r},{r} 0 0 1 {x0},{y1 - r} V{y0 + r} '
        f'A{r},{r} 0 0 1 {x0 + r},{y0} Z'
    )


def polyline(points) -> str:
    return 'M' + ' L'.join(f'{x:.2f},{y:.2f}' for x, y in points)


def glyph_cut(name: str, centre: tuple[float, float], height: float, box) -> list[pathops.Path]:
    """A Lucide icon's lines, INNER px wide, its ink `height` px tall, centred on `centre`.

    `box` is the icon's ink extent on Lucide's grid, stroke included: (left, top, right, bottom).
    """
    left, top, right, bottom = box
    k = height / (bottom - top)
    x = centre[0] - (left + right) / 2 * k
    y = centre[1] - (top + bottom) / 2 * k
    return [stroked(outline(d, (k, 0, 0, k, x, y))) for d in lucide(name)]


def marks_cut(keys0: float, keys1: float, middle: float) -> list[pathops.Path]:
    """The up mark at a key's left and the down mark at its right, as the switch prints them."""
    keys = keys1 - keys0
    half_width = keys * MARK_WIDTH / 2
    half_height = half_width * MARK_ASPECT
    up_x, down_x = keys0 + keys * MARK_INSET, keys1 - keys * MARK_INSET
    up = [
        (up_x - half_width, middle + half_height),
        (up_x, middle - half_height),
        (up_x + half_width, middle + half_height),
    ]
    down = [
        (down_x - half_width, middle - half_height),
        (down_x, middle + half_height),
        (down_x + half_width, middle - half_height),
    ]
    return [stroked(outline(polyline(up))), stroked(outline(polyline(down)))]


def rounded_rect(x0: float, y0: float, x1: float, y1: float, r: float, steps: int = 8):
    """The corners of a rounded rectangle as a polyline, clockwise from the top left."""
    points = []
    for cx, cy, start in (
        (x1 - r, y0 + r, -90),
        (x1 - r, y1 - r, 0),
        (x0 + r, y1 - r, 90),
        (x0 + r, y0 + r, 180),
    ):
        for i in range(steps + 1):
            angle = math.radians(start + 90 * i / steps)
            points.append((cx + r * math.cos(angle), cy + r * math.sin(angle)))
    return points


def path(points, closed: bool, weight: int) -> str:
    d = 'M' + ' L'.join(f'{x:.1f},{y:.1f}' for x, y in points) + (' Z' if closed else '')
    return f'<path d="{d}" stroke-width="{weight}"/>'


def app_icon() -> str:
    """The switch from the front, solid, a thermometer on its top key and a speaker on its bottom."""
    e0, e1 = EDGE, CANVAS - EDGE
    size = e1 - e0
    frame = size * FIELD_INSET  # the frame's width, out to the gap around the keys
    gap0, gap1 = e0 + frame + INNER / 2, e1 - frame - INNER / 2  # the gap's centre line
    keys0, keys1 = e0 + frame + INNER, e1 - frame - INNER
    keys = keys1 - keys0
    top_split, strip_split = keys0 + keys * TOP_KEY_END, keys0 + keys * STRIP_END
    radius = keys * FIELD_RADIUS
    top_centre = (CANVAS / 2, (keys0 + top_split - INNER / 2) / 2)
    bottom_centre = (CANVAS / 2, (strip_split + INNER / 2 + keys1) / 2)
    glyph_height = (top_split - INNER / 2 - keys0) * 0.6
    cuts = [
        stroked(outline(rounded(gap0, gap0, gap1, gap1, radius + INNER / 2))),
        stroked(outline(f'M{gap0},{top_split} H{gap1} M{gap0},{strip_split} H{gap1}')),
        *glyph_cut('thermometer', top_centre, glyph_height, THERMOMETER),
        *glyph_cut('volume-2', bottom_centre, glyph_height * 17.6 / 22, VOLUME),
        *marks_cut(keys0, keys1, top_centre[1]),
        *marks_cut(keys0, keys1, bottom_centre[1]),
    ]
    shape = outline(rounded(e0, e0, e1, e1, size * FRAME_RADIUS))
    for cut in cuts:
        shape = pathops.op(shape, cut, pathops.PathOp.DIFFERENCE)
    shape.convertConicsToQuads()
    pen = SVGPathPen(None, ntos=lambda value: f'{value:.1f}'.rstrip('0').rstrip('.'))
    shape.draw(pen)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {CANVAS} {CANVAS}" width="{CANVAS}" height="{CANVAS}">
  <path d="{pen.getCommands()}" fill="#000"/>
</svg>
"""


# The front face of Homey's own four-button controller icon (node-homey-lib
# assets/device/icons/controller-quadruple.svg, GPL-3.0, copied to art/sources/homey): the corners
# its face line runs along, clockwise from the top left, on the 960 canvas.
HOMEY_CONTROLLER_FACE = ((154.29, 28.28), (848.76, 81.0), (848.76, 860.4), (154.29, 925.9))


def homography(corners):
    """The projective map from the unit square onto four corners, clockwise from the top left."""
    (x0, y0), (x1, y1), (x2, y2), (x3, y3) = corners
    dx1, dx2, dy1, dy2 = x1 - x2, x3 - x2, y1 - y2, y3 - y2
    sx, sy = x0 - x1 + x2 - x3, y0 - y1 + y2 - y3
    det = dx1 * dy2 - dx2 * dy1
    g = (sx * dy2 - dx2 * sy) / det
    h = (dx1 * sy - sx * dy1) / det
    a, b, c = x1 - x0 + g * x1, x3 - x0 + h * x3, x0
    d, e, f = y1 - y0 + g * y1, y3 - y0 + h * y3, y0

    def to_canvas(u: float, v: float) -> tuple[float, float]:
        w = g * u + h * v + 1
        return (a * u + b * v + c) / w, (d * u + e * v + f) / w

    return to_canvas


def driver_icon() -> str:
    """The switch, plain, in the perspective of Homey's own four-button controller icon."""
    source = (SOURCES / 'homey' / 'controller-quadruple.svg').read_text()
    # its outline, side included, and its face line, as Athom drew them
    outline, face_line = re.findall(r'<path d="([^"]+)"', source)[:2]
    face = homography(HOMEY_CONTROLLER_FACE)
    i0, i1 = FIELD_INSET, 1 - FIELD_INSET

    def field(u: float, v: float) -> tuple[float, float]:
        return face(i0 + (i1 - i0) * u, i0 + (i1 - i0) * v)

    keys = [field(u, v) for u, v in rounded_rect(0, 0, 1, 1, FIELD_RADIUS)]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {CANVAS} {CANVAS}" width="{CANVAS}" height="{CANVAS}">
  <g fill="none" stroke="#000" stroke-linecap="round" stroke-linejoin="round">
    <path d="{outline}" stroke-width="{OUTER}"/>
    <path d="{face_line}" stroke-width="{INNER}"/>
    {path(keys, True, INNER)}
    {path([field(0, TOP_KEY_END), field(1, TOP_KEY_END)], False, INNER)}
    {path([field(0, STRIP_END), field(1, STRIP_END)], False, INNER)}
  </g>
</svg>
'''


def rasterise(svg: Path, size: int) -> Image.Image:
    png = BUILD / f'{svg.parent.parent.name}-{svg.stem}-{size}.png'  # both icons are icon.svg
    subprocess.run(
        ['sips', '-s', 'format', 'png', '-z', str(size), str(size), str(svg), '--out', str(png)],
        check=True,
        capture_output=True,
    )
    return Image.open(png).convert('RGBA')


def preview(icons: list[Path]) -> None:
    def tile(icon: Path, size: int, foreground: tuple, background: tuple) -> Image.Image:
        mask = rasterise(icon, CANVAS).split()[3].resize((size, size), Image.LANCZOS)
        out = Image.new('RGBA', (size, size), background)
        out.paste(Image.new('RGBA', (size, size), foreground), (0, 0), mask)
        return out

    sheet = Image.new('RGBA', (1040, 560), (244, 242, 238, 255))
    for column, (icon, colours) in enumerate(zip(icons, COLOURS)):
        x = 20 + column * 520
        for row, (foreground, background) in enumerate(colours):
            y = 20 + row * 260
            sheet.paste(tile(icon, 240, foreground, background), (x, y))
            sheet.paste(tile(icon, 64, foreground, background), (x + 260, y))
            sheet.paste(tile(icon, 32, foreground, background), (x + 260, y + 80))
    sheet.save(BUILD / 'icons-preview.png')


def preview_page(icons: list[Path]) -> None:
    """art/build/preview.html: the icons as Homey shows them, sharp at every size, and the images."""
    brand = '#{:02X}{:02X}{:02X}'.format(*BRAND[:3])

    def inline(icon: Path) -> str:
        svg = re.sub(r'<!--.*?-->', '', icon.read_text(), flags=re.DOTALL)
        return (
            svg.replace('stroke="#000"', 'stroke="currentColor"')
            .replace('fill="#000"', 'fill="currentColor"')
            .replace(f' width="{CANVAS}" height="{CANVAS}"', '')
        )

    def css(colour: tuple) -> str:
        return '#{:02X}{:02X}{:02X}'.format(*colour[:3])

    def tiles(icon: Path, colours) -> str:
        return ''.join(
            f'<div class="tile" style="width:{size}px;height:{size}px;color:{css(fg)};'
            f'background:{css(bg)}">{inline(icon)}</div>'
            for fg, bg in colours
            for size in (240, 64, 32)
        )

    sources = ROOT / 'art' / 'sources' / 'generated'
    generated = ''.join(
        f'<img src="../sources/generated/{path.relative_to(sources).as_posix()}" width="300">'
        for path in [
            *sorted((sources / 'earlier').glob('*.png')),
            sources / 'switch-product.png',
            sources / 'living-room.png',
        ]
    )
    (
        BUILD / 'preview.html'
    ).write_text(f"""<!doctype html><meta charset="utf-8"><title>Hold my Hue art</title>
<style>
body{{margin:0;padding:32px;background:#f4f2ee;color:#1f1d1a;font:15px/1.5 system-ui,sans-serif}}
h2{{font-size:15px;margin:32px 0 8px}} .row{{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}}
.tile{{display:flex;border-radius:12px;overflow:hidden}} .tile svg{{width:100%;height:100%}}
img{{max-width:100%;border-radius:8px;display:block}}
.cut{{background:repeating-conic-gradient(#ddd 0 25%,#fff 0 50%) 0 0/24px 24px}}
</style>
<p>The icons as Homey shows them, at 240, 64 and 32 px.</p>
<h2>App icon: white on the brand colour ({brand}), and the colour on white</h2><div class="row">{tiles(icons[0], COLOURS[0])}</div>
<h2>Driver icon: black, and white in dark mode</h2><div class="row">{tiles(icons[1], COLOURS[1])}</div>
<h2>App image</h2><img src="../../assets/images/xlarge.jpg" width="1000">
<h2>Its parts: the generated room, and the switch rendered from the front</h2>
<div class="row"><img src="../sources/generated/living-room.png" width="600"><img class="cut" src="switch-wall.png" width="400"></div>
<h2>Driver image</h2><img src="../../drivers/switch/assets/images/xlarge.jpg" width="500">
<h2>Its part: the switch rendered face on</h2>
<img class="cut" src="switch-product.png" width="500">
<h2>Every image from Figma's image model, oldest first</h2>
<p>The room in use is the last one; the switches were replaced by the Blender renders.</p>
<div class="row">{generated}</div>
""")


def main() -> None:
    BUILD.mkdir(parents=True, exist_ok=True)
    # the ISC licence asks for its notice in every copy, and art/ does not ship with the app
    licence = (SOURCES / 'lucide' / 'LICENSE').read_text().split('\n---\n')[0].strip()
    app = app_icon().replace(
        '>',
        ">\n<!-- Smartkontakten.dk's FUGA switch, redrawn. The thermometer and the speaker are "
        f'thermometer and volume-2 from Lucide 1.87.0:\n{licence}\n-->',
        1,
    )
    driver = driver_icon().replace(
        '>',
        ">\n<!-- The outline and face are Homey's own controller-quadruple icon (node-homey-lib, "
        'GPL-3.0). -->',
        1,
    )
    targets = {
        ROOT / 'assets' / 'icon.svg': app,
        ROOT / 'drivers' / 'switch' / 'assets' / 'icon.svg': driver,
    }
    for target, svg in targets.items():
        ElementTree.fromstring(svg)  # an icon that is not well-formed XML shows nothing in Homey
        target.write_text(svg)
    preview(list(targets))
    preview_page(list(targets))
    print(
        'wrote',
        *[str(target.relative_to(ROOT)) for target in targets],
        'and art/build/icons-preview.png, art/build/preview.html',
    )


if __name__ == '__main__':
    main()
