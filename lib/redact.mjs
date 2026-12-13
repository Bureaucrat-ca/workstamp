// Secret stripping. Runs on every string before it is written. Errs on the side of removing.
const PATTERNS = [
  /\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}/g, // Stripe
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI, Anthropic, OpenRouter style
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g, // AWS access key id
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g, // Slack
  /\bAIza[0-9A-Za-z_-]{30,}/g, // Google API key
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:[^\s@/]+@/gi, // credentials in URLs
];

// NAME=value or --flag value where the name looks secret.
const ASSIGN = /\b([A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|api[_-]?key|auth|credential|private[_-]?key)[A-Za-z0-9_.-]*)(\s*[=:]\s*|\s+)("[^"]*"|'[^']*'|[^\s"'&|;]+)/gi;
const BEARER = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
// Long high-entropy runs (hex or base64-ish) not caught above. No "/" in the run, so paths are
// judged one segment at a time.
const BLOB = /[A-Za-z0-9+_-]{32,}={0,2}/g;

const entropy = (s) => {
  const n = {};
  for (const c of s) n[c] = (n[c] || 0) + 1;
  return -Object.values(n).reduce((a, k) => a + (k / s.length) * Math.log2(k / s.length), 0);
};

// Random tokens are long unbroken runs of mixed letters and digits. Slugs, ids and file names
// break into short parts at "-" or "_", and are kept.
const looksRandom = (m) => {
  const longest = m.split(/[-_]/).reduce((a, p) => (p.length > a.length ? p : a), "");
  return longest.length >= 24 && /[0-9]/.test(longest) && /[A-Za-z]/.test(longest) && entropy(longest) > 3.6;
};

export function redact(text) {
  if (typeof text !== "string") return text;
  let out = text;
  for (const p of PATTERNS) out = out.replace(p, "[redacted]");
  out = out.replace(BEARER, (_, kind) => `${kind} [redacted]`);
  out = out.replace(ASSIGN, (m, name, sep, value) => (value === "[redacted]" ? m : `${name}${sep}[redacted]`));
  out = out.replace(BLOB, (m) => (looksRandom(m) ? "[redacted]" : m));
  return out;
}
