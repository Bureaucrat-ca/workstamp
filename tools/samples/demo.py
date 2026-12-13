# Builds the homepage demo panels from the real command output in the fixtures folder.
# Usage: demo.py <fixtures> <site/index.html>  (replaces what is between the demo markers)
import json, sys, html, re, pathlib
F = pathlib.Path(sys.argv[1]); INDEX = pathlib.Path(sys.argv[2])
e = html.escape
hours = json.load(open(F / "hours.json"))
log = json.load(open(F / "log.json"))
def term(name, label):
    out = []
    for line in (F / f"{name}.txt").read_text().rstrip("\n").split("\n"):
        if line.startswith("$ "): out.append(f'<span class="ps">$</span> <span class="cm">{e(line[2:])}</span>')
        else: out.append(e(line))
    return (f'<details class="raw"><summary>Show the command and its output</summary>'
            f'<pre class="term" tabindex="0" aria-label="Terminal: {e(label)}">' + "\n".join(out) + '</pre></details>')
def hm(h):
    m = round(h * 60); return f"{m // 60}h {m % 60:02d}m"
day = lambda d: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][int(d[5:7]) - 1] + " " + str(int(d[8:10]))
ents = {x["date"]: x for x in hours["entries"]}
assign_steps = (F / "step-assign.txt").read_text()
cart = log["sessions"][0]["session"]
sessions_after = []
for s in log["sessions"]:
    d = s["start"][:10]
    x = next(v for v in hours["entries"] if v.get("short") == s["session"])
    sessions_after.append(x)
def panel(i, key, title, ask, result, body, raw):
    return f'''<div role="tabpanel" id="demo-{key}" aria-labelledby="dt-{key}" class="demo-panel">
      <div class="ask"><span class="eyebrow">You ask your agent</span><q>{ask}</q></div>
      <div class="result"><p class="done"><svg class="i" aria-hidden="true"><use href="#i-check"/></svg><span>{result}</span></p>{body}</div>
      {raw}
    </div>'''
# 1. Assign: the sessions as `workstub log` shows them after the choice.
rows = "".join(f'<tr><td class="nw">{day(x["date"])}</td><td>{e(x["description"])}</td><td class="n opt">{hm(x["recorded"])}</td><td class="nw">{e(x["client"])}{" <span class=tag>auto</span>" if x["clientHow"] == "auto" else ""}</td></tr>' for x in sessions_after[:5])
more = len(sessions_after) - 5
t1 = f'<div class="scroll"><table class="sheet"><thead><tr><th>Date</th><th>Work</th><th class="n opt">Active</th><th>Client</th></tr></thead><tbody>{rows}</tbody></table></div><p class="foot">{more} more sessions, all <i>auto</i>. {e(re.search(r"^(\d+ sessions · \S+ \S+ active)", assign_steps, re.M).group(1))}.</p>'
p1 = panel(0, "assign", "Assign a client", "That session was for Alderbrook.", f"{cart} is for Alderbrook. Later sessions in the same folder follow it (<i>auto</i>).", t1, term("step-assign", "assign a client"))
# 2. Add a meeting.
m = ents["2026-11-20"]
t2 = f'<div class="scroll"><table class="sheet"><thead><tr><th>Date</th><th>Work</th><th>Client</th><th class="n">Billed</th></tr></thead><tbody><tr class="hl"><td class="nw">{day(m["date"])}</td><td>{e(m["description"])} <span class="tag">added by hand</span></td><td>{e(m["client"])}</td><td class="n">{m["hours"]:.2f}</td></tr></tbody></table></div>'
p2 = panel(1, "add", "Add a meeting", "Add a one-hour planning call with Alderbrook on November 20, about the holiday sale.", "Added to Alderbrook's November.", t2, term("step-add", "add a meeting"))
# 3. Edit hours: recorded vs billed for the month.
rows = []
for x in hours["entries"]:
    changed = bool(x["edited"]) or not x["billable"]
    rec = hm(x["recorded"]) if x["kind"] == "recorded" else "by hand"
    billed = f'{x["hours"] if x["billable"] else 0:.2f}'
    rows.append(f'<tr{" class=hl" if changed else ""}><td class="nw">{day(x["date"])}</td><td>{e(x["description"])}{" <span class=tag>not billed, changed by you</span>" if changed else ""}</td><td class="n opt">{rec}</td><td class="n">{billed}</td></tr>')
billable = sum(x["hours"] for x in hours["entries"] if x["billable"])
t3 = f'<div class="scroll"><table class="sheet"><thead><tr><th>Date</th><th>Work</th><th class="n opt">Recorded</th><th class="n">Billed</th></tr></thead><tbody>{"".join(rows)}</tbody><tfoot><tr><td></td><td>{len(hours["entries"])} entries, at CAD 120.00 an hour</td><td class="opt"></td><td class="n">{billable:.2f} h</td></tr></tfoot></table></div><p class="foot">CAD {hours["amount"]:,.2f} before tax. The recorded time is kept; only what&#8217;s billed changes.</p>'
p3 = panel(2, "edit", "Change billed hours", "Don't bill the README tidy-up.", "Left off the bill. Recorded time kept.", t3, term("step-edit", "change billed hours"))
# 4. Make documents: the files, which are the samples below.
files = [("timesheet-Alderbrook-2026-11-01.xlsx", "/samples/timesheet.xlsx", "XLSX"), ("report-Alderbrook-2026-11-01.pdf", "/samples/work-report.pdf", "PDF"), ("invoice-2026-0001.pdf", "/samples/invoice.pdf", "PDF")]
lis = "".join(f'<li><span class="t{" x" if t == "XLSX" else ""}" aria-hidden="true">{t}</span><a href="{h}">{n}</a></li>' for n, h, t in files)
t4 = f'<ul class="made">{lis}<li><span class="t j" aria-hidden="true">JSON</span><span>invoice-2026-0001.json</span><span class="muted small">for <code>workstub verify</code></span></li></ul><p class="foot">With Professional, add <code>--send me</code> or <code>--send client</code> to email them.</p>'
p4 = panel(3, "make", "Make documents", "Make Alderbrook's timesheet, report and invoice for November.", "Three documents, written to <code>~/Workstub/Alderbrook/</code>.", t4, term("step-make", "make documents"))
tabs = "".join(f'<button type="button" role="tab" id="dt-{k}" aria-controls="demo-{k}" aria-selected="{"true" if i == 0 else "false"}">{t}</button>' for i, (k, t) in enumerate([("assign", "Assign a client"), ("add", "Add a meeting"), ("edit", "Change hours"), ("make", "Make documents")]))
block = f'''<!-- demo:start (made by demo.py from real command output) -->
  <div class="tabs pills" role="tablist" aria-label="Example">{tabs}</div>
  <div class="demo">
    {p1}
    {p2}
    {p3}
    {p4}
  </div>
  <!-- demo:end -->'''
s = INDEX.read_text()
s = re.sub(r"<!-- demo:start.*?<!-- demo:end -->", lambda _: block, s, flags=re.S)
INDEX.write_text(s)
print("demo written")
