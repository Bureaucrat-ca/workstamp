# Rewrites the shared header and footer on every site page (the site has no build step).
import re, sys, pathlib
SITE = pathlib.Path("/home/nprimeau/projects/workstub/site")
LOGO = '<svg viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#20583d"/><path d="M10 13 Q10 9 14 9 H43 L54 20 V53 L50.33 56.6 L46.67 53 L43.00 56.6 L39.33 53 L35.67 56.6 L32.00 53 L28.33 56.6 L24.67 53 L21.00 56.6 L17.33 53 L13.67 56.6 L10.00 53 Z" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/><rect x="14" y="13" width="36" height="22" rx="3" fill="#20583d"/><path d="M21.5 18.5 L25.8 29.5 L32 21.8 L38.2 29.5 L42.5 18.5" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M43 9 L54 20 H46.5 Q43 20 43 16.5 Z" fill="#f5c542" stroke="#f5c542" stroke-width="1.2" stroke-linejoin="round"/><rect x="15" y="39.5" width="34" height="3.4" rx="1.7" fill="#20583d"/><rect x="15" y="45.5" width="20" height="3.4" rx="1.7" fill="#20583d"/></svg>'
GH = "https://github.com/bureaucrat-ca/workstub"
DOTS = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>'
def header(cur):
    a = lambda href, text, cls="": f'<a{f" class={chr(34)}{cls}{chr(34)}" if cls else ""} href="{href}"{" aria-current=" + chr(34) + "page" + chr(34) if href == cur else ""}>{text}</a>'
    return f'''<a class="skip" href="#main">Skip to content</a>
<header class="site-h"><div class="wrap">
  <a class="brand" href="/" aria-label="Workstub, home">{LOGO}Workstub</a>
  <nav aria-label="Main">{a("/app", "App")}{a("/docs", "Docs")}{a("/#pricing", "Pricing")}{a(GH, "GitHub", "wide")}</nav>
  <a class="btn btn-primary cta" href="/account" data-track="trial_click">Start free trial</a>
  <details class="more"><summary aria-label="More links">{DOTS}</summary><div class="more-menu"><a href="{GH}">GitHub</a><a href="/account" data-track="trial_click">Start free trial</a></div></details>
</div></header>'''
FOOTER = f'''<footer class="site-f"><div class="wrap">
  <div><a class="brand" href="/" aria-label="Workstub, home">{LOGO}Workstub</a><p>Timesheets and invoices from your coding sessions. Open source (MIT), published by Bureaucrat Inc.</p></div>
  <nav aria-label="Site">
    <div><b>Product</b><a href="/docs">Documentation</a><a href="/#pricing">Pricing</a><a href="/app">App</a><a href="/verify">Verify a document</a></div>
    <div><b>Open source</b><a href="{GH}">GitHub</a><a href="{GH}/releases">Releases</a><a href="{GH}/issues">Report a bug</a></div>
    <div><b>Company</b><a href="/account">Account</a><a href="/contact">Contact</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="#" data-consent>Analytics</a></div>
  </nav>
</div></footer>'''
PAGES = {"index.html": "/", "docs.html": "/docs", "account.html": "/account", "app.html": "/app", "verify.html": "/verify", "contact.html": "/contact", "privacy.html": "/privacy", "terms.html": "/terms"}
for name, cur in PAGES.items():
    p = SITE / name; s = p.read_text()
    s = re.sub(r'(<a class="skip"[^\n]*\n)?<header class="site-h">.*?</header>', lambda m: header(cur), s, count=1, flags=re.S)
    s = re.sub(r'<footer class="site-f">.*?</footer>', lambda m: FOOTER, s, count=1, flags=re.S)
    s = re.sub(r'<main class="', '<main id="main" class="', s, count=1) if 'id="main"' not in s else s
    p.write_text(s)
    print(name, 'ok')
