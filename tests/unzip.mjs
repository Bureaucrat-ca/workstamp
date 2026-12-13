// Reads the files in a .xlsx (a zip), like `unzip -p`, without unzip (not on Windows).
import { inflateRawSync } from "node:zlib";

// The text of the named entry, or of every entry in order when no name is given.
export function unzipText(buf, name) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  let at = buf.readUInt32LE(end + 16);
  const out = [];
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n; i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30), note = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const file = buf.toString("utf8", at + 46, at + 46 + nameLen);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const body = buf.subarray(start, start + size);
    if (!name || file === name) out.push((method === 8 ? inflateRawSync(body) : body).toString("utf8"));
    at += 46 + nameLen + extra + note;
  }
  return out.join("");
}
