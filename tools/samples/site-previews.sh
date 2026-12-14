#!/bin/sh
# The homepage's preview images (site/samples/preview/*.webp) from site/samples: the PDFs' first
# pages, and the timesheet drawn as a spreadsheet (xlsx2html.py), 680 px wide.
set -e
R=$(cd "$(dirname "$0")/../.." && pwd); S=$R/site/samples; T=$(mktemp -d)
pdftoppm -png -f 1 -l 1 -scale-to-x 680 -scale-to-y 880 "$S/work-report.pdf" "$T/work-report"
pdftoppm -png -f 1 -l 1 -scale-to-x 680 -scale-to-y 880 "$S/invoice.pdf" "$T/invoice"
uv run -q --with openpyxl python "$R/tools/samples/xlsx2html.py" "$S/timesheet.xlsx" "$T/timesheet.html"
(cd "$R" && node -e 'const { chromium } = require("playwright"); (async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 680, height: 415 } }); await p.goto("file://" + process.argv[1]); await p.screenshot({ path: process.argv[2] }); await b.close(); })();' "$T/timesheet.html" "$T/timesheet.png")
uv run -q --with pillow python -c '
import sys; from PIL import Image
t, s = sys.argv[1], sys.argv[2]
for n, src in (("work-report", "work-report-1.png"), ("invoice", "invoice-1.png"), ("timesheet", "timesheet.png")):
    Image.open(f"{t}/{src}").convert("RGB").save(f"{s}/preview/{n}.webp", quality=82)
' "$T" "$S"
rm -rf "$T"
