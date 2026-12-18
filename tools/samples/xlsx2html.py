# Renders the real timesheet.xlsx cells as a spreadsheet-like HTML page (for a preview image):
# the header block, the green header row, the entries and the totals, as a spreadsheet app shows them.
import sys, html, datetime, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); ws = wb["Timesheet"]
# The columns shown, found by their header (row 6), so the preview follows the timesheet's layout.
SHOWN = ["Date", "Start", "End", "Description", "Recorded h", "Billable h", "Amount"]
heads = [c.value for c in ws[6]]
keep = [heads.index(h) for h in SHOWN]
letters = "ABCDEFGHIJKLMNOP"
num = {heads.index(h) for h in ("Recorded h", "Billable h", "Amount")}
def fmt(c):
    v = c.value
    if v is None: return ""
    if isinstance(v, datetime.datetime): return v.strftime("%Y-%m-%d")
    if isinstance(v, datetime.time): return v.strftime("%H:%M")
    if isinstance(v, str) and v.startswith("="): v = "{:,.2f}".format(sum(ws.cell(r, c.column).value or 0 for r in range(7, c.row)))
    if isinstance(v, (int, float)): return "{:,.2f}".format(v) if "0.00" in c.number_format else str(v)
    return html.escape(str(v))
out = ['<!doctype html><meta charset=utf-8><style>body{margin:0;font:13px/1.3 Arial,sans-serif;background:#fff;width:680px}',
 '.tabs{display:flex;background:#f3f3f3;border-top:1px solid #d0d0d0;font-size:12px}.tabs span{padding:6px 14px;border-right:1px solid #d0d0d0}.tabs .on{background:#fff;font-weight:bold;color:#20583d}',
 'table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #e3e3e3;padding:5px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}th{background:#f3f3f3;color:#666;font-weight:normal;font-size:11px}',
 'td.n{text-align:right}tr.title td{font-size:17px;font-weight:bold;color:#20583d;border-color:transparent}td.l{color:#6a6a64}tr.head td{background:#20583d;color:#fff;font-weight:bold}tr.t td{font-weight:bold;background:#eef3f0;border-top:1px solid #20583d}.rn{width:26px;text-align:center}</style>',
 '<table><colgroup><col style="width:26px"><col style="width:84px"><col style="width:50px"><col style="width:50px"><col><col style="width:84px"><col style="width:76px"><col style="width:78px"></colgroup>',
 '<tr><th class=rn></th>' + "".join(f"<th>{letters[i]}</th>" for i in keep) + "</tr>"]
for n, row in enumerate(ws.iter_rows(), 1):
    cls = "title" if n == 1 else "head" if n == 6 else "t" if row[0].value == "Total" else ""
    cells = []
    if n <= 5:  # the title and header block: text runs over the empty cells beside it
        lab = fmt(row[0]) if row[0] is not None else ""
        val = fmt(row[1]) if len(row) > 1 and row[1] is not None else ""
        cells = [f'<td class="{"l" if n > 1 else ""}" colspan={1 if n > 1 else 7} style="overflow:visible">{lab}</td>'] + ([f'<td colspan=6>{val}</td>'] if n > 1 else [])
        out.append(f'<tr class="{cls}"><th class=rn>{n}</th>' + "".join(cells) + "</tr>")
        continue
    for i in keep:
        c = row[i] if i < len(row) else None
        v = fmt(c) if c is not None else ""
        k = "n" if i in num and n > 6 else ""
        cells.append(f'<td class="{k}">{v}</td>')
    out.append(f'<tr class="{cls}"><th class=rn>{n}</th>' + "".join(cells) + "</tr>")
out.append('</table><div class=tabs><span class=on>Timesheet</span><span>About</span></div>')
open(sys.argv[2], "w").write("\n".join(out))
