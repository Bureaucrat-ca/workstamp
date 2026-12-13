"""Create (or find) the Workstamp GA4 property, its web stream, and the funnel's key events.

Idempotent: running it again changes nothing. Uses the shared service account (GSC_SA_KEY),
which needs Editor on the Google Analytics account.

Run: uv run --with httpx --with google-auth --with requests --with python-dotenv python scripts/ga4_setup.py
     [--list] to only show what the service account can see.
Prints the measurement id (G-...) to put in site/analytics.js.
"""

import argparse
import json
import os
import sys

import httpx
from dotenv import load_dotenv
from google.auth.transport.requests import Request
from google.oauth2 import service_account

load_dotenv()
BASE = "https://analyticsadmin.googleapis.com/v1beta"
SCOPES = ["https://www.googleapis.com/auth/analytics.edit"]
NAME = "Workstamp"
SITE = "https://workstamp.dev"
# The funnel steps worth counting as conversions (see site/analytics.js).
KEY_EVENTS = ["install_click", "sign_in", "checkout_start", "plan_active"]


def token() -> str:
    raw = os.environ.get("GSC_SA_KEY", "")
    if not raw:
        sys.exit("GSC_SA_KEY not set")
    creds = service_account.Credentials.from_service_account_info(json.loads(raw), scopes=SCOPES)
    creds.refresh(Request())
    return str(creds.token)


def check(r: httpx.Response, what: str) -> dict:
    if r.status_code >= 300:
        sys.exit(f"{what} failed {r.status_code}: {r.text[:400]}")
    return r.json()


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--list", action="store_true")
    args = p.parse_args()
    with httpx.Client(headers={"Authorization": f"Bearer {token()}"}, timeout=30) as c:
        summaries = check(c.get(f"{BASE}/accountSummaries"), "accountSummaries").get("accountSummaries", [])
        if args.list or not summaries:
            for a in summaries:
                print(a["account"], a.get("displayName"), [pp.get("displayName") for pp in a.get("propertySummaries", [])])
            if not summaries:
                sys.exit("The service account sees no Google Analytics accounts.")
            return
        account = summaries[0]["account"]
        prop = next((pp["property"] for a in summaries for pp in a.get("propertySummaries", []) if pp.get("displayName") == NAME), None)
        if not prop:
            prop = check(c.post(f"{BASE}/properties", json={
                "parent": account, "displayName": NAME, "timeZone": "America/Toronto", "currencyCode": "USD",
                "industryCategory": "TECHNOLOGY",
            }), "create property")["name"]
            print("created", prop)
        streams = check(c.get(f"{BASE}/{prop}/dataStreams"), "list streams").get("dataStreams", [])
        stream = next((s for s in streams if s.get("type") == "WEB_DATA_STREAM"), None)
        if not stream:
            stream = check(c.post(f"{BASE}/{prop}/dataStreams", json={
                "type": "WEB_DATA_STREAM", "displayName": NAME, "webStreamData": {"defaultUri": SITE},
            }), "create stream")
        have = {e.get("eventName") for e in check(c.get(f"{BASE}/{prop}/keyEvents"), "list key events").get("keyEvents", [])}
        for name in KEY_EVENTS:
            if name not in have:
                check(c.post(f"{BASE}/{prop}/keyEvents", json={"eventName": name, "countingMethod": "ONCE_PER_EVENT"}), f"key event {name}")
        print("property", prop)
        print("GA4_MEASUREMENT_ID=" + stream["webStreamData"]["measurementId"])


if __name__ == "__main__":
    main()
