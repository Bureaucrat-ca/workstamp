# Stills from the demo's last frame (cast-frames.mjs --scale 2): the whole answer, and the status line.
#   uv run --with pillow python tools/brand/still.py <frames dir> <out dir>
import json, sys, pathlib
from PIL import Image
d = pathlib.Path(sys.argv[1]); out = pathlib.Path(sys.argv[2])
last = Image.open(d / json.loads((d / "frames.json").read_text())[-1]["file"]).convert("RGB")
w, h = last.size
last.save(out / "demo-answer.png", optimize=True)
# The bottom rows: the prompt box and, under it, Workstub's status line (each row is 1/33 of the terminal).
row = (h - 2 * 36) / 33
last.crop((0, round(h - 36 - row * 5.3), round(w * 0.7), h)).save(out / "statusline.png", optimize=True)
