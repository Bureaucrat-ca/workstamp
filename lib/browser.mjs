// Opening the sign-in page in the browser. The URL is passed as one argument to a program that
// opens it, never through a shell: cmd.exe (`cmd /c start "" <url>`) splits at & and runs what
// follows as commands, and the sign-in URL has & between its parameters.
import { spawn } from "node:child_process";

// [program, args] for this platform, or null for anything but an http(s) URL.
export function browserCommand(platform, url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) || !/^https?:\/\//i.test(url)) return null;
  if (platform === "win32") return ["rundll32.exe", ["url.dll,FileProtocolHandler", url]];
  if (platform === "darwin") return ["open", [url]];
  return ["xdg-open", [url]];
}

export function openBrowser(url) {
  const c = browserCommand(process.platform, url);
  if (!c) return;
  try { spawn(c[0], c[1], { stdio: "ignore", detached: true, shell: false, windowsHide: true }).on("error", () => {}).unref(); } catch {}
}
