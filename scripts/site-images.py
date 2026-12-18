# /// script
# dependencies = ["pillow>=11.3"]
# ///
"""The site's pictures of the app, from the PNGs tests/demo/shots.mjs takes: AVIF and WebP at
each width the page asks for, in site/img/<name>-<width>.<ext>.

    uv run scripts/site-images.py <dir of PNGs>
"""
import sys
from pathlib import Path

from PIL import Image

WIDTHS = {"worklog-desktop": [1200, 1800, None], "worklog-phone": [600, None], "overview-week": [1200, None]}
OUT = Path(__file__).resolve().parent.parent / "site" / "img"


def main(src: Path) -> None:
    OUT.mkdir(exist_ok=True)
    for name, widths in WIDTHS.items():
        im = Image.open(src / f"{name}.png").convert("RGB")
        for w in widths:
            w = w or im.width
            x = im if w >= im.width else im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
            x.save(OUT / f"{name}-{x.width}.avif", quality=62, speed=4)
            x.save(OUT / f"{name}-{x.width}.webp", quality=84, method=6)
            print(f"{name}-{x.width}: {x.width}x{x.height}")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
