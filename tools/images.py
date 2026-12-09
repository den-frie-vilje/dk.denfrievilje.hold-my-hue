"""Makes the store images, in Homey's sizes, from the switch's renders and the generated room.

    .venv/bin/python tools/images.py

Needs Pillow, and the two renders tools/render_switch.py makes in art/build: switch-product.png and
switch-wall.png. The room, art/sources/generated/living-room.png, was made with Figma's image model,
as Samsung TV Local's store image was: a living room lit by its fire, with a speaker, and a bare
stretch of wall in the foreground. The switch is set into that wall with the wall's own light and
tone, measured on the picture. Writes assets/images and drivers/switch/assets/images, as JPEG.
"""

import random
from pathlib import Path

from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
BUILD = ROOT / 'art' / 'build'
GENERATED = ROOT / 'art' / 'sources' / 'generated'

# Homey's App Store guidelines, 1.4.1: the app image is 10:7, a driver image square
APP_SIZES = {'small': (250, 175), 'large': (500, 350), 'xlarge': (1000, 700)}
DRIVER_SIZES = {'small': (75, 75), 'large': (500, 500), 'xlarge': (1000, 1000)}

# where the switch goes on the room's wall, as shares of the room picture, and how wide it is there:
# the bare wall runs from 0.62 of the width to the right edge
SWITCH_CENTRE = (0.81, 0.43)
SWITCH_WIDTH = 0.16
# white plastic against a pale painted wall in the same light: how much more light it gives back
WHITE_OVER_WALL = 1.25
WALL_GRAIN = 3.6  # the spread of the wall's pixel values in a flat patch, measured
# the renders' denoiser leaves scattered alpha up to 10 of 255 far from any shadow; up to this is empty
ALPHA_FLOOR = 12
# how much of the rendered shadow on the wall is kept
SHADOW = 0.5


def clean(render: Image.Image) -> Image.Image:
    """The render with its stray near-transparent pixels made transparent and its shadow toned down,
    cut to what remains."""
    alpha = render.getchannel('A').point(lambda value: 0 if value <= ALPHA_FLOOR else value)
    # the switch is opaque, its antialiased edge one pixel round it; all else is its shadow
    switch = alpha.point(lambda value: 255 if value > 250 else 0).filter(ImageFilter.MaxFilter(3))
    alpha = Image.composite(alpha, alpha.point(lambda value: round(value * SHADOW)), switch)
    render.putalpha(alpha)
    return render.crop(alpha.getbbox())


def to_linear(value: float) -> float:
    value /= 255
    return value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4


def to_srgb(value: float) -> int:
    value = value * 12.92 if value <= 0.0031308 else 1.055 * value ** (1 / 2.4) - 0.055
    return max(0, min(255, round(value * 255)))


def mean_colour(image: Image.Image, box: tuple[int, int, int, int]) -> tuple[float, float, float]:
    pixels = list(image.crop(box).get_flattened_data())
    return tuple(sum(pixel[i] for pixel in pixels) / len(pixels) for i in range(3))


def set_into_room(room: Image.Image, switch: Image.Image) -> Image.Image:
    """The switch on the room's wall, toned to the light that falls on the wall where it hangs."""
    width, height = room.size
    switch = clean(switch)
    # sized and placed by the switch itself, its shadow around it
    body = switch.getchannel('A').point(lambda value: 255 if value > 250 else 0).getbbox()
    scale = width * SWITCH_WIDTH / (body[2] - body[0])
    switch = switch.resize(
        (round(switch.width * scale), round(switch.height * scale)), Image.LANCZOS
    )
    body = tuple(round(edge * scale) for edge in body)
    size = body[2] - body[0]
    left = round(width * SWITCH_CENTRE[0] - (body[0] + body[2]) / 2)
    top = round(height * SWITCH_CENTRE[1] - (body[1] + body[3]) / 2)

    # the wall's colour just left and right of the switch, and the switch's own white
    wall = mean_colour(
        room,
        (left + body[0] - size // 3, top + body[1], left + body[0] - size // 6, top + body[3]),
    )
    wall_right = mean_colour(
        room,
        (
            left + body[2] + size // 6,
            top + body[1],
            left + body[2] + size // 3,
            top + body[3],
        ),
    )
    target = [to_linear((a + b) / 2) * WHITE_OVER_WALL for a, b in zip(wall, wall_right)]
    opaque = [pixel for pixel in switch.get_flattened_data() if pixel[3] > 250]
    white = sorted(opaque, key=sum)[len(opaque) // 2]
    gain = [target[i] / to_linear(white[i]) for i in range(3)]

    # tone every pixel in linear light, add the wall's grain, and soften it as much as the wall
    noise = random.Random(7)
    toned = Image.new('RGBA', switch.size)
    toned.putdata(
        [
            (
                *(
                    to_srgb(to_linear(pixel[i]) * gain[i]) + round(noise.gauss(0, WALL_GRAIN))
                    for i in range(3)
                ),
                pixel[3],
            )
            for pixel in switch.get_flattened_data()
        ]
    )
    toned = toned.filter(ImageFilter.GaussianBlur(0.6))
    out = room.convert('RGBA')
    out.alpha_composite(toned, (left, top))
    return out.convert('RGB')


def cut(source: Image.Image, ratio: float, keep_right: bool) -> Image.Image:
    """The largest piece of the source in the given width to height, against its right edge if asked."""
    width, height = source.size
    if width / height > ratio:
        new_width = round(height * ratio)
        left = width - new_width if keep_right else (width - new_width) // 2
        return source.crop((left, 0, left + new_width, height))
    new_height = round(width / ratio)
    top = (height - new_height) // 2
    return source.crop((0, top, width, top + new_height))


def on_white(render: Image.Image, fill: float = 0.68) -> Image.Image:
    """The render on white, square, the switch and its shadow filling `fill` of the width."""
    render = clean(render)
    side = round(max(render.size) / fill)
    out = Image.new('RGBA', (side, side), (255, 255, 255, 255))
    out.alpha_composite(render, ((side - render.width) // 2, (side - render.height) // 2))
    return out.convert('RGB')


def write(image: Image.Image, folder: Path, sizes: dict[str, tuple[int, int]]) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    for name, size in sizes.items():
        image.resize(size, Image.LANCZOS).save(folder / f'{name}.jpg', quality=90)


def main() -> None:
    room = Image.open(GENERATED / 'living-room.png').convert('RGB')
    room = set_into_room(room, Image.open(BUILD / 'switch-wall.png').convert('RGBA'))
    # the wall and the switch stand at the right, so the cut keeps the right edge
    write(cut(room, 10 / 7, keep_right=True), ROOT / 'assets' / 'images', APP_SIZES)
    product = on_white(Image.open(BUILD / 'switch-product.png').convert('RGBA'))
    write(product, ROOT / 'drivers' / 'switch' / 'assets' / 'images', DRIVER_SIZES)
    print('wrote assets/images and drivers/switch/assets/images')


if __name__ == '__main__':
    main()
