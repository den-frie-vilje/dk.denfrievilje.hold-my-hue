"""Renders Smartkontakten.dk's FUGA switch from an exact model, in Blender.

    /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \\
        -P tools/render_switch.py -- <out.png> product|wall [draft]

Both render the switch face on, on a transparent background with its shadow on the wall, wide
enough that the whole shadow is in the picture: `product` under neutral light, for the driver
image on white; `wall` under warm light from the left, for setting into the store's room picture.
They are 2000 px square, RGBA; a third argument makes a small, fast draft.

The model, in millimetres: LK FUGA's slim frame, 50 mm square (Schneider Electric datasheet
AAK580D6810) and 8.5 mm deep, around the switch's keys. The rest is measured on Smartkontakten.dk's
front photo of the switch in that frame (product 5700002228901, 11.6 px to the mm): the frame's
visible face flat and about 2.0 mm wide, its corners rounded at 3.5 mm; a 0.65 mm gap between frame and
keys and 0.5 mm gaps between the plates, dark down to the switch's body; keys 44.6 mm square, cut
into a top key, a narrow blank strip and a bottom key at 0.395 and 0.611 of their height, the two
keys' corners rounded at 1.3 mm and the strip's at 0.4 mm. The keys' faces are each a section of
a shallow horizontal cylinder, flat from side to side and curved only from top to bottom; the
strip is flat (the side view, Hvid-Blank-uden-ramme-med-skygge).
"""

import math
import sys
from itertools import pairwise
from pathlib import Path

import bmesh
import bpy

MM = 0.001
FRAME, DEPTH, FRAME_CORNER = 50.0, 8.5, 3.5
KEYS, GAP_FRAME, GAP_PLATES = 44.6, 0.65, 0.5
BANDS = (0.395, 0.611)
KEY_CORNER, STRIP_CORNER = 1.3, 0.4
FRAME_EDGE = 0.5  # the frame's face is flat, level with the keys' edges, rounded at its outer edge
CYLINDER = 80.0  # the radius of the keys' faces: a 17.2 mm key rises 0.46 mm in its middle
PLATE_DEPTH = 3.0
# stops, per view; set so the keys' white renders as the photo's, 229
EXPOSURE = {'product': -2.78, 'wall': -2.78}
EDGE_SOFTNESS = 0.3  # moulded edges, rounded in the shading rather than the geometry
# LK FUGA's up and down symbols, printed on both keys, measured on Smartkontakten.dk's front photo
# with them (product 5745000433216, 11.56 px to the mm). Up: a chevron 4.9 mm wide and 4.1 mm tall,
# its legs 0.65 mm across measured level and 31 degrees off upright, cut level at the foot, with a
# 0.35 mm bar standing 1.6 mm up from the foot in its middle. Down: the same chevron upside down,
# with a ring 1.46 mm across, 0.3 mm thick, its centre 0.8 mm below the top. Up sits 6.1 mm in from
# a key's left edge, down 6.6 mm in from its right (centre to edge), at 0.476 of the top key's
# height and 0.508 of the bottom key's, from the top. The print is a warm grey, 0.22 of the white.
SYMBOL_HEIGHT, LEG_SLOPE, LEG_WIDTH = 4.07, 0.6, 0.65
BAR_WIDTH, BAR_HEIGHT = 0.35, 1.6
RING_OUTER, RING_INNER, RING_DROP = 0.73, 0.43, 0.8
UP_INSET, DOWN_INSET = 6.06, 6.57
SYMBOL_HEIGHTS = {'top': 0.476, 'bottom': 0.508}
PRINT = (0.13, 0.124, 0.117)
# silkscreen ink is a thin layer on the plastic: a little glossier, a few hundredths of a millimetre
# thick, its edge spread a little
INK_ROUGHNESS, INK_THICKNESS, INK_SPREAD = 0.30, 0.02, 0.02
# Lauritz Knudsen's own symbols in the mid position, from Unikkontakt's key designer, each as it
# shows the symbol: printed on a key, or on a tile of its gallery, 117 grey on a lighter ground.
# Each is printed centred on its key, its ink MID_SYMBOL_HEIGHT tall, smaller than the designer's
# own 9 to 11.5 mm.
LK_SYMBOLS = Path(__file__).resolve().parent.parent / 'art' / 'sources' / 'lk'
MID_SYMBOLS = {'top': 'fan', 'bottom': 'speaker'}
MID_SYMBOL_HEIGHT = 7.0
PREVIEW_INK_GREY = 117


def rounded_outline(x0: float, y0: float, x1: float, y1: float, r: float, segments: int = 12):
    """The points of a rounded rectangle in the plane, counter-clockwise from its right side."""
    points = []
    corners = (
        (x1 - r, y1 - r, 0),
        (x0 + r, y1 - r, 90),
        (x0 + r, y0 + r, 180),
        (x1 - r, y0 + r, 270),
    )
    for cx, cy, start in corners:
        for i in range(segments + 1):
            angle = math.radians(start + 90 * i / segments)
            points.append((cx + r * math.cos(angle), cy + r * math.sin(angle)))
    return points


def link(name: str, bm: bmesh.types.BMesh) -> bpy.types.Object:
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    for polygon in mesh.polygons:
        polygon.use_smooth = True
    # folds sharper than 30 degrees stay sharp, so a flat face is shaded flat right to its edge,
    # while the frame's round and the keys' cylinders stay smooth
    mesh.set_sharp_from_angle(angle=math.radians(30))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def bands(rings, bm: bmesh.types.BMesh) -> None:
    """Faces between each pair of rings of the same length."""
    for a, b in pairwise(rings):
        for i in range(len(a)):
            j = (i + 1) % len(a)
            bm.faces.new((a[i], a[j], b[j], b[i]))


def frame() -> bpy.types.Object:
    """The frame: its flat face from the gap around the keys, a round at its outer edge, its sides."""
    bm = bmesh.new()
    half_in = KEYS / 2 + GAP_FRAME
    corner_in = KEY_CORNER + GAP_FRAME

    def ring(half: float, corner: float, z: float):
        outline = rounded_outline(-half, -half, half, half, corner)
        return [bm.verts.new((x * MM, y * MM, z * MM)) for x, y in outline]

    bands(
        [
            ring(half_in, corner_in, -DEPTH),
            ring(half_in, corner_in, 0),
            # the round, a quarter circle from the flat face down to the side
            *(
                ring(
                    FRAME / 2 - FRAME_EDGE + FRAME_EDGE * math.sin(angle),
                    FRAME_CORNER - FRAME_EDGE + FRAME_EDGE * math.sin(angle),
                    -FRAME_EDGE + FRAME_EDGE * math.cos(angle),
                )
                for angle in (math.radians(90 * i / 6) for i in range(7))
            ),
            ring(FRAME / 2, FRAME_CORNER, -DEPTH),
        ],
        bm,
    )
    return link('frame', bm)


def body() -> bpy.types.Object:
    """The switch's dark body, which the gaps look down on."""
    bm = bmesh.new()
    half = KEYS / 2 + GAP_FRAME
    corners = ((-half, -half), (half, -half), (half, half), (-half, half))
    bm.faces.new([bm.verts.new((x * MM, y * MM, -PLATE_DEPTH * MM)) for x, y in corners])
    return link('body', bm)


def plate(bottom: float, top: float, corner: float, curved: bool) -> bpy.types.Object:
    """One plate: its outline with rounded corners, its face curved from top to bottom if `curved`."""
    height = top - bottom
    middle = (top + bottom) / 2
    rise = CYLINDER - math.sqrt(CYLINDER**2 - (height / 2) ** 2) if curved else 0

    def face(y: float) -> float:
        # flush with the frame's inner edge along the plate's edges, `rise` above it in its middle
        return math.sqrt(CYLINDER**2 - (y - middle) ** 2) - CYLINDER + rise if curved else 0.0

    def span(y: float) -> tuple[float, float]:
        """Where the outline crosses the height y, from left to right."""
        dy = max(bottom + corner - y, y - (top - corner), 0)
        dx = corner - math.sqrt(max(corner**2 - dy**2, 0))
        return -KEYS / 2 + dx, KEYS / 2 - dx

    bm = bmesh.new()
    outline = rounded_outline(-KEYS / 2, bottom, KEYS / 2, top, corner)
    top_ring = [bm.verts.new((x * MM, y * MM, face(y) * MM)) for x, y in outline]
    back_ring = [bm.verts.new((x * MM, y * MM, -PLATE_DEPTH * MM)) for x, y in outline]
    bands([top_ring, back_ring], bm)
    bm.faces.new(list(reversed(back_ring)))
    # the face: strips across the plate, so it bends only from top to bottom, their ends on the
    # outline's own points
    rows = sorted({y for _, y in outline} | {bottom + height * i / 64 for i in range(1, 64)})
    strips = []
    for y in rows:
        left, right = span(y)
        z = face(y) * MM
        strips.append((bm.verts.new((left * MM, y * MM, z)), bm.verts.new((right * MM, y * MM, z))))
    for (a, b), (c, d) in pairwise(strips):
        bm.faces.new((a, b, d, c))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.01 * MM)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=0.001 * MM)
    return link('plate', bm)


def material(name: str, colour, roughness: float) -> bpy.types.Material:
    """Moulded plastic, its edges rounded in the shading."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = nodes['Principled BSDF']
    shader.inputs['Base Color'].default_value = (*colour, 1)
    shader.inputs['Roughness'].default_value = roughness
    bevel = nodes.new('ShaderNodeBevel')
    bevel.inputs['Radius'].default_value = EDGE_SOFTNESS * MM
    mat.node_tree.links.new(bevel.outputs['Normal'], shader.inputs['Normal'])
    return mat


def mid_symbol(name: str, height: float, size: int, rows: int):
    """How much of each pixel across a key one of LK's symbols covers, centred on the key."""
    import numpy as np

    preview = bpy.data.images.load(str(LK_SYMBOLS / f'{name}.png'))
    preview.colorspace_settings.name = 'Non-Color'  # the file's own values, not linear light
    w, h = preview.size
    pixels = np.empty(w * h * 4, dtype=np.float32)
    preview.pixels.foreach_get(pixels)
    grey = pixels.reshape(h, w, 4)[::-1, :, :3].mean(axis=2) * 255  # top row first
    # the ground: the key or the tile, lighter than the symbol and darker than the page around it
    ground = np.median(grey[(grey > 180) & (grey < 250)])
    ink = np.clip((ground - grey) / (ground - PREVIEW_INK_GREY), 0, 1)
    # the symbol's own box, a few pixels wide, keeps the ground's shaded edges out
    ys, xs = np.nonzero(ink > 0.5)
    box = np.zeros_like(ink, dtype=bool)
    box[max(ys.min() - 4, 0) : ys.max() + 5, max(xs.min() - 4, 0) : xs.max() + 5] = True
    ink = np.where(box, ink, 0)
    mm = MID_SYMBOL_HEIGHT / (ys.max() + 1 - ys.min())  # millimetres to the preview's pixel
    centre_x, centre_y = (xs.min() + xs.max() + 1) / 2, (ys.min() + ys.max() + 1) / 2

    # each pixel's middle on the key, in the preview's pixels, where a pixel i spans i to i + 1
    x = centre_x + ((np.arange(size) + 0.5) / size * KEYS - KEYS / 2) / mm - 0.5
    y = centre_y + ((np.arange(rows) + 0.5) / rows * height - height / 2) / mm - 0.5
    x, y = np.meshgrid(np.clip(x, 0, w - 1), np.clip(y, 0, h - 1))
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    x1, y1 = np.minimum(x0 + 1, w - 1), np.minimum(y0 + 1, h - 1)
    tx, ty = x - x0, y - y0
    coverage = (ink[y0, x0] * (1 - tx) + ink[y0, x1] * tx) * (1 - ty) + (
        ink[y1, x0] * (1 - tx) + ink[y1, x1] * tx
    ) * ty
    # a preview's pixel spans `across` of this texture's: sharpen its edge back to about one pixel,
    # as the up and down symbols' edges are
    across = mm * size / KEYS
    half = min(0.5, 0.5 / across)
    t = np.clip((coverage - 0.5 + half) / (2 * half), 0, 1)
    return t * t * (3 - 2 * t)


def marks_image(height: float, at: float, symbol: str | None, size: int = 2048) -> bpy.types.Image:
    """LK FUGA's up symbol at a key's left and its down symbol at its right, as an image across
    the key; `at` is where their middles sit, as a share of the key's height from its top. With
    `symbol`, one of LK's symbols is printed in the middle too."""
    import numpy as np

    half_h = SYMBOL_HEIGHT / 2
    reach = LEG_SLOPE * SYMBOL_HEIGHT  # how far a leg's foot lies out from the apex
    up_x, down_x = -KEYS / 2 + UP_INSET, KEYS / 2 - DOWN_INSET
    middle = height / 2 - at * height  # from the key's centre, y upwards

    def chevron(cx: float, flip: int):
        """The chevron's outline: apex up for flip 1, down for -1."""
        apex, foot = middle + flip * half_h, middle - flip * half_h
        inner_apex = apex - flip * LEG_WIDTH / LEG_SLOPE
        return [
            (cx, apex),
            (cx - reach, foot),
            (cx - reach + LEG_WIDTH, foot),
            (cx, inner_apex),
            (cx + reach - LEG_WIDTH, foot),
            (cx + reach, foot),
        ]

    foot_up = middle - half_h
    bar = [
        (up_x - BAR_WIDTH / 2, foot_up),
        (up_x + BAR_WIDTH / 2, foot_up),
        (up_x + BAR_WIDTH / 2, foot_up + BAR_HEIGHT),
        (up_x - BAR_WIDTH / 2, foot_up + BAR_HEIGHT),
    ]
    ring_centre = (down_x, middle + half_h - RING_DROP)

    rows = round(size * height / KEYS)
    sub = 4  # samples per pixel each way, for smooth edges
    xs = (np.arange(size * sub) + 0.5) / (size * sub) * KEYS - KEYS / 2
    ys = height / 2 - (np.arange(rows * sub) + 0.5) / (rows * sub) * height
    x, y = np.meshgrid(xs, ys)

    def inside(polygon):
        hit = np.zeros(x.shape, dtype=bool)
        for (ax, ay), (bx, by) in zip(polygon, polygon[1:] + polygon[:1]):
            crosses = (ay > y) != (by > y)
            at_x = ax + (y - ay) * (bx - ax) / np.where(by == ay, 1e-9, by - ay)
            hit ^= crosses & (x < at_x)
        return hit

    distance = np.hypot(x - ring_centre[0], y - ring_centre[1])
    ink = (
        inside(chevron(up_x, 1))
        | inside(bar)
        | inside(chevron(down_x, -1))
        | ((distance <= RING_OUTER) & (distance >= RING_INNER))
    )
    coverage = ink.reshape(rows, sub, size, sub).mean(axis=(1, 3))
    if symbol is not None:
        coverage = np.maximum(coverage, mid_symbol(symbol, height, size, rows))
    # the ink spreads a little at its edge: soften it over INK_SPREAD, here about one pixel
    spread = max(1, round(INK_SPREAD / (KEYS / size)))
    for axis in (0, 1):
        for _ in range(spread):
            coverage = (np.roll(coverage, 1, axis) + 2 * coverage + np.roll(coverage, -1, axis)) / 4
    image = bpy.data.images.new('marks', size, rows, alpha=True)
    rgba = np.zeros((rows, size, 4), dtype=np.float32)
    # Blender's images run from the bottom row up
    rgba[..., 3] = coverage[::-1]
    image.pixels.foreach_set(rgba.ravel())
    return image


def printed(
    white: bpy.types.Material, bottom: float, top: float, at: float, symbol: str | None
) -> bpy.types.Material:
    """The white plastic with the up and down marks, and LK's `symbol` if one, printed across a
    key between two heights."""
    mat = white.copy()
    tree = mat.node_tree
    nodes, links = tree.nodes, tree.links
    coordinates = nodes.new('ShaderNodeTexCoord')
    mapping = nodes.new('ShaderNodeMapping')
    # object coordinates, in metres, to the image's 0 to 1 across the key
    mapping.inputs['Scale'].default_value = (1 / (KEYS * MM), 1 / ((top - bottom) * MM), 1)
    mapping.inputs['Location'].default_value = (0.5, -bottom / (top - bottom), 0)
    texture = nodes.new('ShaderNodeTexImage')
    texture.image = marks_image(top - bottom, at, symbol)
    texture.extension = 'CLIP'
    mix = nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'

    # the Mix node has a socket of each type under the same name; take the colour ones
    def socket(sockets, identifier):
        return next(item for item in sockets if item.identifier == identifier)

    base = tuple(nodes['Principled BSDF'].inputs['Base Color'].default_value)
    socket(mix.inputs, 'A_Color').default_value = base
    socket(mix.inputs, 'B_Color').default_value = (*PRINT, 1)
    links.new(coordinates.outputs['Object'], mapping.inputs['Vector'])
    links.new(mapping.outputs['Vector'], texture.inputs['Vector'])
    links.new(texture.outputs['Alpha'], socket(mix.inputs, 'Factor_Float'))
    links.new(socket(mix.outputs, 'Result_Color'), nodes['Principled BSDF'].inputs['Base Color'])

    shader = nodes['Principled BSDF']
    # the ink's own sheen: the plastic's roughness where there is no ink, the ink's where there is
    roughness = nodes.new('ShaderNodeMath')
    roughness.operation = 'MULTIPLY_ADD'
    roughness.inputs[1].default_value = INK_ROUGHNESS - shader.inputs['Roughness'].default_value
    roughness.inputs[2].default_value = shader.inputs['Roughness'].default_value
    links.new(texture.outputs['Alpha'], roughness.inputs[0])
    links.new(roughness.outputs['Value'], shader.inputs['Roughness'])
    # and its thickness, on top of the moulded edges' rounding
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = INK_THICKNESS * MM
    links.new(texture.outputs['Alpha'], bump.inputs['Height'])
    links.new(nodes['Bevel'].outputs['Normal'], bump.inputs['Normal'])
    links.new(bump.outputs['Normal'], shader.inputs['Normal'])
    return mat


def build() -> None:
    white = material('white plastic', (0.86, 0.86, 0.84), 0.42)
    dark = material('dark body', (0.02, 0.02, 0.02), 0.6)
    split_low = -KEYS / 2 + KEYS * (1 - BANDS[1])
    split_high = -KEYS / 2 + KEYS * (1 - BANDS[0])
    half = GAP_PLATES / 2
    keys = {
        'top': (split_high + half, KEYS / 2),
        'bottom': (-KEYS / 2, split_low - half),
    }
    for name, (bottom, top) in keys.items():
        key = plate(bottom, top, KEY_CORNER, curved=True)
        key.data.materials.append(
            printed(white, bottom, top, SYMBOL_HEIGHTS[name], MID_SYMBOLS.get(name))
        )
    plate(split_low + half, split_high - half, STRIP_CORNER, curved=False).data.materials.append(
        white
    )
    frame().data.materials.append(white)
    body().data.materials.append(dark)
    # the wall the switch sits on, which only catches its shadow
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, -DEPTH * MM))
    bpy.context.object.is_shadow_catcher = True


def light(kind: str) -> None:
    world = bpy.data.worlds.new('world')
    bpy.context.scene.world = world
    world.use_nodes = True
    background = world.node_tree.nodes['Background']
    # a large light high in front, so the switch's shadow stays short and close, as on a wall
    if kind == 'product':
        background.inputs['Color'].default_value = (1, 1, 1, 1)
        background.inputs['Strength'].default_value = 0.25
        location, size, energy, colour = (-0.08, 0.12, 0.30), 0.35, 9, (1, 1, 1)
    else:
        # warm, from the left, where the fire is in the room behind
        background.inputs['Color'].default_value = (1.0, 0.82, 0.62, 1)
        background.inputs['Strength'].default_value = 0.3
        location, size, energy, colour = (-0.16, 0.06, 0.30), 0.4, 14, (1.0, 0.72, 0.45)
    bpy.ops.object.light_add(type='AREA', location=location)
    key = bpy.context.object
    key.data.size = size
    key.data.energy = energy
    key.data.color = colour
    key.rotation_euler = (-key.location).to_track_quat('-Z', 'Y').to_euler()


def camera() -> None:
    bpy.ops.object.camera_add(location=(0, 0, 0.3))
    cam = bpy.context.object
    # 36 mm across at 0.3 m is 90 mm of wall: the switch, and its shadow, which ends within 11 mm
    cam.data.lens = 120
    bpy.context.scene.camera = cam


def render(out: str, kind: str, size: int, samples: int) -> None:
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    preferences = bpy.context.preferences.addons['cycles'].preferences
    preferences.compute_device_type = 'METAL'
    preferences.get_devices()
    for device in preferences.devices:
        device.use = True
    scene.cycles.device = 'GPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    # Standard, not AgX: AgX squeezes white and the print's grey together as no photo does
    scene.view_settings.view_transform = 'Standard'
    scene.view_settings.exposure = EXPOSURE[kind]
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)


def main() -> None:
    out, kind, *draft = sys.argv[sys.argv.index('--') + 1 :]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build()
    light(kind)
    camera()
    render(out, kind, 1000 if draft else 2000, 64 if draft else 512)


if __name__ == '__main__':
    main()
