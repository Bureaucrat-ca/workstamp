# Renders the real timesheet.xlsx cells as a spreadsheet-like HTML page (for a preview image).
import sys, html, openpyxl
wb = openpyxl.load_workbook(sys.argv[1]); ws = wb["Timesheet"]
rows = [r for r in ws.iter_rows(values_only=True)]
keep = [0, 3, 5, 6, 7, 9]  # Date, Session, Work, Recorded h, Billable h, Amount
letters = "ABCDEFGHIJ"
def fmt(v, i):
    if v is None: return ""
    if isinstance(v, (int, float)) and i in (6, 7): return f"{v:.2f}"
    if isinstance(v, (int, float)) and i == 9: return f"{v:,.2f}"
    return html.escape(str(v))
out = ['<!doctype html><meta charset=utf-8><style>body{margin:0;font:13px/1.3 Arial,sans-serif;background:#fff;width:680px}',
 '.tabs{display:flex;gap:0;background:#f3f3f3;border-bottom:1px solid #d0d0d0;font-size:12px}.tabs span{padding:6px 14px;border-right:1px solid #d0d0d0}.tabs .on{background:#fff;font-weight:bold;color:#20583d}',
 'table{border-collapse:collapse;width:100%;table-layout:fixed}td,th{border:1px solid #dadada;padding:5px 6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}th{background:#f3f3f3;color:#666;font-weight:normal;font-size:11px}',
 'td.h{font-weight:bold;background:#fafafa}td.n{text-align:right}tr.t td{font-weight:bold}.rn{width:26px;text-align:center}</style>',
 '<table><colgroup><col style="width:26px"><col style="width:82px"><col style="width:76px"><col><col style="width:96px"><col style="width:90px"><col style="width:70px"></colgroup>',
 '<tr><th class=rn></th>' + "".join(f"<th>{letters[i]}</th>" for i in keep) + "</tr>"]
for n, r in enumerate(rows, 1):
    cls = ' class=t' if r[0] == 'Total' else ''
    cells = []
    for i in keep:
        c = 'h' if n == 1 else ('n' if i in (6, 7, 9) else '')
        cells.append(f'<td class="{c}">{fmt(r[i], i)}</td>')
    out.append(f'<tr{cls}><th class=rn>{n}</th>' + "".join(cells) + "</tr>")
out.append('</table><div class=tabs><span class=on>Timesheet</span><span>About</span></div>')
open(sys.argv[2], "w").write("\n".join(out))
