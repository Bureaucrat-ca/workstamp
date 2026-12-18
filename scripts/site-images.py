# /// script
# dependencies = ["pillow>=11.3"]
# ///
"""The site's pictures of the app, from the PNGs tests/demo/shots.mjs takes: the hero's parts
put together, then AVIF and WebP at each width the page asks for, in site/img/<name>-<width>.<ext>.

    uv run scripts/site-images.py <dir of PNGs>
"""
import sys
from pathlib import Path

from PIL import Image

WIDTHS = {"hero-desktop": [1000, 1500, None], "hero-phone": [600, None], "overview-week": [1200, None]}
# The hero: the app's parts one under the other, as on the page they come from.
STACKS = {"hero-desktop": ["hero-sum-desktop", "hero-cal-desktop"], "hero-phone": ["hero-sum-phone", "hero-cal-phone", "hero-day-phone"]}
OUT = Path(__file__).resolve().parent.parent / "site" / "img"


# Each part comes with 12 px of the app's background around it (24 at 2x); parts overlap by half
# of that, so they sit 12 px apart, as one screen.
OVERLAP = 12


def stack(src: Path, parts: list[str]) -> Image.Image:
    ims = [Image.open(src / f"{p}.png").convert("RGB") for p in parts]
    bg = ims[0].getpixel((1, 1))  # the app's background, around each part
    out = Image.new("RGB", (max(i.width for i in ims), sum(i.height for i in ims) - OVERLAP * (len(ims) - 1)), bg)
    y = 0
    for im in ims:
        out.paste(im, ((out.width - im.width) // 2, y))
        y += im.height - OVERLAP
    return out


def main(src: Path) -> None:
    OUT.mkdir(exist_ok=True)
    for old in OUT.glob("*"):
        old.unlink()
    for name, widths in WIDTHS.items():
        im = stack(src, STACKS[name]) if name in STACKS else Image.open(src / f"{name}.png").convert("RGB")
        for w in widths:
            w = w or im.width
            x = im if w >= im.width else im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
            x.save(OUT / f"{name}-{x.width}.avif", quality=62, speed=4)
            x.save(OUT / f"{name}-{x.width}.webp", quality=84, method=6)
            print(f"{name}-{x.width}: {x.width}x{x.height}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
