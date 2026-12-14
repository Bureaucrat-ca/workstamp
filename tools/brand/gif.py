# Assembles the frames cast-frames.mjs wrote into an animated GIF.
#   uv run --with pillow python tools/brand/gif.py <frames dir> <out.gif> [width]
import json, sys, pathlib
from PIL import Image
d = pathlib.Path(sys.argv[1]); out = sys.argv[2]; width = int(sys.argv[3]) if len(sys.argv) > 3 else 0
frames = json.loads((d / "frames.json").read_text())
ims = []
for f in frames:
    im = Image.open(d / f["file"]).convert("RGB")
    if width and im.width != width: im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    ims.append(im)
# Start at the first frame with something on it (the terminal opens blank).
blank = lambda im: im.getcolors(2) is not None  # at most two colors
while len(ims) > 1 and blank(ims[0]):
    ims.pop(0); frames.pop(0)
# One palette for every frame, from the last (fullest) one: no flicker, smaller file.
pal = ims[-1].quantize(colors=64, method=Image.MEDIANCUT)
q = [im.quantize(palette=pal, dither=Image.NONE) for im in ims]
q[0].save(out, save_all=True, append_images=q[1:], duration=[round(f["ms"]) for f in frames], loop=0, optimize=True, disposal=1)
print(out, pathlib.Path(out).stat().st_size, "bytes")
