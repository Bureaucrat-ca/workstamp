// A fake server holding the demo workspace, up until stopped (Ctrl-C), for screenshots and
// demonstrations:
//   WORKSTUB_DEV=1 sh scripts/with-tmp.sh node tests/demo/serve.mjs [YYYY-MM] [through-day]
// Default: this month up to today. Prints the app's address and writes a Playwright storage state
// (DEMO_STATE, if set) signed in as the demo contractor.
import { writeFileSync } from "node:fs";
import { siteSessionOf, startServer, user } from "../blackbox/harness.mjs";
import { seedDemo } from "./seed.mjs";

const now = new Date(), pad = (n) => String(n).padStart(2, "0");
const month = process.argv[2] || `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
const through = Number(process.argv[3]) || (process.argv[2] ? 31 : now.getDate());
const server = await startServer(), u = user(server);
await seedDemo(server, u, { month, through });
const session = await siteSessionOf(server, u);
if (process.env.DEMO_STATE) writeFileSync(process.env.DEMO_STATE, JSON.stringify({ cookies: [], origins: [{ origin: server.url, localStorage: [{ name: "ws-session", value: session }, { name: "ws-consent", value: "no" }] }] }));
console.log(`demo ${month} through ${through}: ${server.url}/app`);
const stop = () => { server.stop(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
setInterval(() => {}, 1 << 30);
