"""Namecheap for workstamp.dev: check, buy, email forwarding, DNS. Never prints keys.

Run: uv run --with httpx --with boto3 --with pydantic python scripts/namecheap.py <command>
  check                  is workstamp.dev available, and at what price (premium or not)
  buy --yes              register it (1 year), contacts copied from an existing domain
  forwarding             show email forwarding
  forward                support@ → ALERT_EMAIL (Namecheap mail forwarding, like the other domains)
  hosts                  show DNS records
  vercel                 point the apex and www at Vercel, keeping every other record
  dkim                   add the SES DKIM CNAMEs from the Orbitless stack outputs

setHosts replaces every record and resets mail routing unless EmailType is carried across,
so DNS changes here always fetch the current set first (same rule as Nimbus scripts/gsc.py).
"""

import argparse
import re
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).parent))
from sync_env_secrets import parse_env  # noqa: E402

SLD, TLD = "workstamp", "dev"
DOMAIN = f"{SLD}.{TLD}"
CONTACTS_FROM = "luckylynx.ca"  # an existing registration whose contacts we reuse
env = parse_env((Path(__file__).parent.parent / ".env").read_text())


def call(command: str, extra: dict | None = None) -> str:
    ip = httpx.get("https://api.ipify.org", timeout=15).text.strip()
    params = {
        "ApiUser": env["NAMECHEAP_USER"], "ApiKey": env["NAMECHEAP_API_KEY"], "UserName": env["NAMECHEAP_USER"],
        "ClientIp": ip, "Command": command, **(extra or {}),
    }
    xml = httpx.get("https://api.namecheap.com/xml.response", params=params, timeout=60).text
    errors = re.findall(r'<Error Number="\d+">([^<]+)</Error>', xml)
    if errors:
        sys.exit(f"Namecheap {command}: {'; '.join(errors)}")
    return xml


def attrs(xml: str, tag: str) -> list[dict[str, str]]:
    return [dict(re.findall(r'(\w+)="([^"]*)"', a)) for a in re.findall(rf"<{tag}\s+([^>]*?)/?>", xml, re.I)]


def check() -> None:
    result = attrs(call("namecheap.domains.check", {"DomainList": DOMAIN}), "DomainCheckResult")[0]
    print(f"{DOMAIN}: available={result.get('Available')} premium={result.get('IsPremiumName')}"
          f" premium_price={result.get('PremiumRegistrationPrice') or '-'}")
    prices = attrs(call("namecheap.users.getPricing", {"ProductType": "DOMAIN", "ActionName": "REGISTER", "ProductName": TLD}), "Price")
    yearly = [p for p in prices if p.get("Duration") in {"1", "2"}]
    for p in yearly:
        print(f"  .{TLD} {p.get('Duration')} year(s): {p.get('YourPrice') or p.get('Price')} {p.get('Currency')}")


def contacts() -> dict[str, str]:
    xml = call("namecheap.domains.getContacts", {"DomainName": CONTACTS_FROM})
    out: dict[str, str] = {}
    for role in ("Registrant", "Tech", "Admin", "AuxBilling"):
        block = re.search(rf"<{role}[^>]*>([\s\S]*?)</{role}>", xml)
        fields = dict(re.findall(r"<(\w+)>([^<]*)</\1>", block.group(1))) if block else {}
        for field in ("FirstName", "LastName", "Address1", "City", "StateProvince", "PostalCode", "Country", "Phone", "EmailAddress"):
            out[f"{role}{field}"] = fields.get(field, "")
    return out


def buy() -> None:
    xml = call("namecheap.domains.create", {"DomainName": DOMAIN, "Years": "1", "AddFreeWhoisguard": "yes", "WGEnabled": "yes", **contacts()})
    result = attrs(xml, "DomainCreateResult")[0]
    print(f"{DOMAIN}: registered={result.get('Registered')} charged={result.get('ChargedAmount')}")


def forwarding() -> None:
    xml = call("namecheap.domains.dns.getEmailForwarding", {"DomainName": DOMAIN})
    for box, to in re.findall(r'<Forward[^>]*mailbox="([^"]+)">([^<]+)</Forward>', xml):
        print(f"  {box}@{DOMAIN} → {'ALERT_EMAIL' if to == env.get('ALERT_EMAIL') else 'another address'}")


def forward() -> None:
    to = env["ALERT_EMAIL"]
    params = {"DomainName": DOMAIN}
    for i, box in enumerate(("support",), 1):
        params[f"MailBox{i}"] = box
        params[f"ForwardTo{i}"] = to
    call("namecheap.domains.dns.setEmailForwarding", params)
    print("forwarding set: support@ → ALERT_EMAIL")


def hosts() -> tuple[list[dict[str, str]], str]:
    xml = call("namecheap.domains.dns.getHosts", {"SLD": SLD, "TLD": TLD})
    email_type = (re.search(r'<DomainDNSGetHostsResult[^>]*EmailType="([^"]*)"', xml) or [None, ""])[1]
    return attrs(xml, "host"), email_type


def set_hosts(records: list[dict[str, str]], email_type: str) -> None:
    params = {"SLD": SLD, "TLD": TLD}
    if email_type:
        params["EmailType"] = email_type  # keep mail forwarding on
    for i, h in enumerate(records, 1):
        params |= {f"HostName{i}": h["Name"], f"RecordType{i}": h["Type"], f"Address{i}": h["Address"], f"TTL{i}": h.get("TTL", "1800")}
        if h["Type"] == "MX":
            params[f"MXPref{i}"] = h.get("MXPref", "10")
    call("namecheap.domains.dns.setHosts", params)


def vercel() -> None:
    current, email_type = hosts()
    keep = [h for h in current if h.get("Name") not in {"@", "www"} or h.get("Type") not in {"A", "CNAME", "URL", "URL301", "ALIAS"}]
    # Vercel's recommended apex addresses (GET /v6/domains/<domain>/config, rank 1).
    records = [*keep, *({"Name": "@", "Type": "A", "Address": ip, "TTL": "1800"} for ip in ("216.150.1.1", "216.150.16.1")),
               {"Name": "www", "Type": "CNAME", "Address": "cname.vercel-dns.com.", "TTL": "1800"}]
    set_hosts(records, email_type or "FWD")
    print("DNS: @ → Vercel A record, www → Vercel CNAME; other records and mail forwarding kept")


def dkim() -> None:
    import boto3
    tokens = boto3.client("sesv2", region_name="ca-central-1").get_email_identity(EmailIdentity=DOMAIN)["DkimAttributes"]["Tokens"]
    wanted = [{"Name": f"{t}._domainkey", "Type": "CNAME", "Address": f"{t}.dkim.amazonses.com.", "TTL": "1800"} for t in tokens]
    current, email_type = hosts()
    names = {w["Name"] for w in wanted}
    set_hosts([h for h in current if h.get("Name") not in names] + wanted, email_type or "FWD")
    print("DKIM: 3 CNAMEs set for SES; other records and mail forwarding kept")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=["check", "buy", "forwarding", "forward", "hosts", "vercel", "dkim"])
    p.add_argument("--yes", action="store_true", help="confirm a purchase")
    args = p.parse_args()
    if args.command == "buy" and not args.yes:
        sys.exit("Buying costs money: run again with --yes.")
    if args.command == "hosts":
        records, email_type = hosts()
        print(f"EmailType={email_type}")
        for h in records:
            print(f"  {h.get('Type'):6} {h.get('Name'):12} {h.get('Address')}")
        return
    {"check": check, "buy": buy, "forwarding": forwarding, "forward": forward, "vercel": vercel, "dkim": dkim}[args.command]()


if __name__ == "__main__":
    main()
