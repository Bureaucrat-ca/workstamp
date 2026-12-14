// Is a new client's name really new? Typed in conversation, "acme" or "Acme Corp" usually means
// the client Acme the account already has. sameName: the existing name differing only in case or
// spacing; nearNames: existing names within 2 edits (fewer than the shorter name's length, so two
// short names aren't near just for being short) or one containing the other (3 letters or more).
const norm = (s) => String(s).trim().replace(/\s+/g, " ").toLowerCase();

export function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

export const sameName = (name, existing) => existing.find((e) => norm(e) === norm(name)) ?? null;

export function nearNames(name, existing) {
  const n = norm(name);
  return existing.filter((e) => {
    const x = norm(e);
    if (x === n) return false;
    const short = Math.min(x.length, n.length);
    const d = editDistance(x, n);
    return (d <= 2 && d < short) || (short >= 3 && (x.includes(n) || n.includes(x)));
  });
}
