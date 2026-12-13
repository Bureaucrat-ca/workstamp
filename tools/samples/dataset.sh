#!/bin/sh
# Builds the one sample dataset (Maya Lindqvist, client Alderbrook, November 2026) and records
# every demo command's real output. Usage: dataset.sh <outdir>
set -e
R=/home/nprimeau/projects/workstub
OUT=$1; mkdir -p "$OUT"
H=$(mktemp -d -p /tmp/claude-1000/s/340954943585/scratchpad ws-home.XXXX)
export WORKSTUB_HOME=$H/home WORKSTUB_OUT=$H/Workstub WORKSTUB_DEV=1 WORKSTUB_API=http://127.0.0.1:9 TZ=America/Toronto
ws() { node $R/bin/workstub.mjs "$@"; }
W=$H/work/alderbrook-shop; mkdir -p $W
rec() { id=$1; st=$2; m=$3; shift 3; node $R/tests/sample.mjs "$id" $W "$st" "$m" "$@"; }
rec 7d1c0a2e-cart 2026-11-02T14:00:00-05:00 104 src/cart.js src/cart.test.js
rec 1b9e44f0-csv 2026-11-03T10:30:00-05:00 76 src/export/orders-csv.js src/export/orders-csv.test.js
rec 5a7f3c21-perf 2026-11-05T13:10:00-05:00 92 src/pages/product.js src/images.js
rec 0c2d8e19-stock 2026-11-09T09:00:00-05:00 133 src/sync/warehouse.js src/sync/warehouse.test.js src/jobs.js
rec 9e4b6d57-readme 2026-11-10T16:20:00-05:00 46 README.md
rec 3f8a1b6c-pickup 2026-11-12T11:00:00-05:00 61 src/checkout/pickup.js src/checkout/pickup.test.js
rec 6c0e9d42-refund 2026-11-17T14:40:00-05:00 88 src/refunds.js src/refunds.test.js
rec 2a5d7f83-gift 2026-11-19T10:00:00-05:00 119 src/checkout/discounts.js src/checkout/gift-cards.js
rec 8b3c2e64-email 2026-11-24T15:00:00-05:00 58 src/emails/order.js
echo "$H" > "$OUT/home.txt"
ws setup --name "Maya Lindqvist" --email maya@lindqvist.example --address "12 Harbour Street, Suite 4
Hamilton ON L8L 1A1" --currency CAD --due-days 30 --tax HST:13 --tax-id "GST/HST:812345678 RT0001" >/dev/null
ws client add Alderbrook --rate 120 --email billing@alderbrook.example --contact "Jordan Price" --address "Alderbrook Market Ltd.
400 King Street West
Toronto ON M5V 1K4" --timesheet month --report month --invoice month >/dev/null
ws log --since 2026-11-01 --json > "$OUT/log.json"

sid() { node -e 'const l=JSON.parse(require("fs").readFileSync(process.argv[1]));console.log(l.sessions.find(x=>x.id.endsWith("-"+process.argv[2])).session)' "$OUT/log.json" "$1"; }
CART=$(sid cart); README=$(sid readme)
ws summary $CART "Fixed cart totals rounding wrong for items sold by weight" >/dev/null
ws summary $(sid csv) "Added a CSV export of daily orders for the bookkeeper" >/dev/null
ws summary $(sid perf) "Product pages load about twice as fast on phones" >/dev/null
ws summary $(sid stock) "Stock levels sync from the warehouse every 15 minutes" >/dev/null
ws summary $README "Tidied the README after the export change" >/dev/null
ws summary $(sid pickup) "Customers can choose a pickup time at checkout" >/dev/null
ws summary $(sid refund) "Partial refunds no longer refund the shipping twice" >/dev/null
ws summary $(sid gift) "Gift cards can be used together with discount codes" >/dev/null
ws summary $(sid email) "Fixed order emails showing the wrong store hours" >/dev/null
# The demo: each step's command and its real output, as JSON for the page.
step() { name=$1; shift; { printf '$ workstub'; for a in "$@"; do case "$a" in *" "*) printf ' "%s"' "$a";; *) printf ' %s' "$a";; esac; done; printf '\n'; ws "$@" 2>&1 | sed "s#$H/Workstub#~/Workstub#g"; } >> "$OUT/$name.txt"; }
rm -f "$OUT"/step-*.txt
step step-assign assign $CART Alderbrook; echo >> "$OUT/step-assign.txt"
step step-assign log --since 2026-11-01
step step-add add --date 2026-11-20 --hours 1 --description "Planning call for the holiday sale" --client Alderbrook
step step-edit edit $README --not-billable; echo >> "$OUT/step-edit.txt"
step step-edit hours Alderbrook --period last
step step-make make Alderbrook all --period last
ws entries --from 2026-11-01 --to 2026-11-30 --client Alderbrook --json > "$OUT/entries.json"
ws hours Alderbrook --period last --json > "$OUT/hours.json"
cp "$H"/Workstub/Alderbrook/*/* "$OUT/"
