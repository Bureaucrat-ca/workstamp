// The recorder's secret stripping (hooks/record.awk: redact), for what the helper shows from a
// chat (workstub chat). The same rules, step for step, so text is redacted the way the recorder
// redacts paths and programs: tests/redact.test.mjs holds it to record.awk's bytes. A change to
// the rules goes in record.awk (and record.ps1) first, then here.
//
// awk runs with LC_ALL=C: letters are ASCII only, so lowercasing here is ASCII only too.
const lower = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase());
const R = "[redacted]";

export function redact(s) {
  s = keyblocks(String(s));
  s = rx(s, /(sk|rk|pk)_(live|test)_[A-Za-z0-9]+/, 16); // Stripe
  s = rx(s, /sk-[A-Za-z0-9_-]+/, 19); // OpenAI, Anthropic style
  s = rx(s, /gh[pousr]_[A-Za-z0-9]+/, 24); // GitHub
  s = rx(s, /github_pat_[A-Za-z0-9_]+/, 31);
  s = rx(s, /AKIA[0-9A-Z]+/, 20); // AWS access key id
  s = rx(s, /xox[abposr]-[A-Za-z0-9-]+/, 14); // Slack
  s = rx(s, /xapp-[A-Za-z0-9-]+/, 20); // Slack app-level
  s = rx(s, /glpat-[A-Za-z0-9_-]+/, 26); // GitLab
  s = rx(s, /hf_[A-Za-z0-9]+/, 23); // Hugging Face
  s = rx(s, /AIza[0-9A-Za-z_-]+/, 34); // Google
  s = rx(s, /eyJ[A-Za-z0-9_-]+[.][A-Za-z0-9_-]+[.][A-Za-z0-9_-]+/, 30); // JWT
  s = rx(s, /[a-z][a-z0-9+.-]*:\/\/[^ \t\n:/@]+:[^ \t\n@]+@/, 0, true); // credentials in URLs
  s = bearer(s);
  s = assign(s);
  s = slashkeys(s);
  return blobs(s);
}

// Replaces every match of re at least min characters long (on the lowercased text if ci).
function rx(s, re, min, ci = false) {
  let out = "";
  for (;;) {
    const m = re.exec(ci ? lower(s) : s);
    if (!m) break;
    if (m[0].length >= min) { out += s.slice(0, m.index) + R; s = s.slice(m.index + m[0].length); }
    else { out += s.slice(0, m.index + 1); s = s.slice(m.index + 1); }
  }
  return out + s;
}

function keyblocks(s) {
  for (let a; (a = /-----BEGIN [A-Z ]*PRIVATE KEY-----/.exec(s));) {
    const rest = s.slice(a.index + a[0].length);
    const e = /-----END [A-Z ]*PRIVATE KEY-----/.exec(rest);
    if (!e) break;
    s = s.slice(0, a.index) + R + rest.slice(e.index + e[0].length);
  }
  return s;
}

// "Bearer <token>": the word stays, the token goes.
function bearer(s) {
  let out = "";
  for (let m; (m = /(bearer|basic)[ \t]+[A-Za-z0-9._~+/=-]+/.exec(lower(s)));) {
    const t = s.slice(m.index, m.index + m[0].length);
    const k = /^[A-Za-z]+[ \t]+/.exec(t)[0].length, tok = t.slice(k);
    out += s.slice(0, m.index) + (tok.length >= 12 && tok !== R ? t.slice(0, k) + R : t);
    s = s.slice(m.index + t.length);
  }
  return out + s;
}

// NAME=value, NAME: value or --name value, where the name looks secret.
function assign(s) {
  let out = "";
  for (let m; (m = /[a-z0-9_.-]*(secret|token|passwd|password|api[_-]?key|auth|credential|private[_-]?key)[a-z0-9_.-]*/.exec(lower(s)));) {
    const upto = m.index + m[0].length;
    let rest = s.slice(upto);
    const sm = /^[ \t]*[=:][ \t]*/.exec(rest) || /^[ \t]+/.exec(rest);
    if (!sm) { out += s.slice(0, upto); s = rest; continue; }
    const sep = sm[0];
    rest = rest.slice(sep.length);
    const q = rest[0];
    let v = "", e;
    if ((q === "'" || q === '"') && (e = rest.indexOf(q, 1)) > 0) v = rest.slice(0, e + 1);
    else v = /^[^ \t\n"'&|;]+/.exec(rest)?.[0] ?? "";
    out += s.slice(0, upto) + sep + (v === "" || v === R ? v : R);
    s = rest.slice(v.length);
  }
  return out + s;
}

// Long unbroken runs of mixed letters and digits are random tokens. Slugs and file names break
// into short parts at "-" or "_", and are kept.
function blobs(s) {
  let out = "";
  for (let m; (m = /[A-Za-z0-9+_-]+=?=?/.exec(s));) {
    out += s.slice(0, m.index) + (m[0].length >= 32 && random(m[0]) ? R : m[0]);
    s = s.slice(m.index + m[0].length);
  }
  return out + s;
}

// AWS secret access keys: 40 random characters that can hold "/" and "+" (record.awk: slashkeys).
function slashkeys(s) {
  let out = "";
  for (let m; (m = /[A-Za-z0-9+/]+/.exec(s));) {
    out += s.slice(0, m.index);
    s = s.slice(m.index + m[0].length);
    out += m[0].length >= 40 ? awskeys(m[0]) : m[0];
  }
  return out + s;
}

function awskeys(r) {
  const n = r.length;
  for (let i = 0; i + 40 <= n; i++) {
    if (i > 0 && r[i - 1] !== "/") continue;
    const c = r.slice(i, i + 40);
    if (c[0] === "/" || c[39] === "/") continue;
    if (i + 40 < n && r[i + 40] !== "/") continue;
    if (!/[/+]/.test(c) || !/[A-Z]/.test(c) || !/[a-z]/.test(c) || !/[0-9]/.test(c)) continue;
    if (!random(c.replace(/[/+]/g, ""))) continue;
    return r.slice(0, i) + R + awskeys(r.slice(i + 40));
  }
  return r;
}

function random(m) {
  m = m.replace(/=+$/, "");
  let best = "";
  for (const p of m.split(/[-_]/)) if (p.length > best.length) best = p;
  const len = best.length;
  if (len < 24 || !/[0-9]/.test(best) || !/[A-Za-z]/.test(best)) return false;
  const cnt = new Map();
  for (const c of best) cnt.set(c, (cnt.get(c) || 0) + 1);
  let h = 0;
  for (const n of cnt.values()) h -= (n / len) * Math.log(n / len) / Math.log(2);
  return h > 3.6;
}
