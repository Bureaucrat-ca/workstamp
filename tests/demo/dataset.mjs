// The demo workspace: one made-up contractor's month of work, the same every time, for
// screenshots, marketing images and demonstrations (tests/demo/seed.mjs puts it in a fake
// server). Never real clients, people or session logs: Acme Systems, Northwind Labs and the
// contractor's own projects are invented.
//
// demo(month, { through }): for "YYYY-MM", up to the day `through` (1 to 31, default the whole
// month), in local time:
//   sessions  recorded coding sessions: { agent, id, folder, client, start (ISO), minutes, files, summary }
//             client null: one session nobody assigned yet
//   manual    work added by hand (meetings, reviews): { client, date, hours, description }
//   clients   { name: { rate, currency, billable } } (Personal projects: not billable, no rate)
// Days off, weekends and uneven days are part of the month; no two sessions overlap except one
// pair (a Codex session run beside a Claude Code one), as happens.

export const CLIENTS = {
  "Acme Systems": { rate: 140, currency: "CAD", email: "ap@acme.example", billable: true },
  "Northwind Labs": { rate: 120, currency: "CAD", billable: true },
  "Personal projects": { billable: false },
};
// Each client's work happens in its own folder (the recorder knows sessions by folder).
export const FOLDERS = { "Acme Systems": "acme-systems", "Northwind Labs": "northwind-labs", "Personal projects": "side-projects", unassigned: "scratch" };

const A = "Acme Systems", N = "Northwind Labs", P = "Personal projects", CC = "claude-code", CX = "codex";
// [day (1: the month's first Monday), agent, client, "HH:MM", minutes, summary]
const SESSIONS = [
  [1, CC, A, "09:05", 110, "Implemented authentication middleware"],
  [1, CC, A, "13:20", 85, "Added refresh-token rotation to the authentication middleware"],
  [2, CX, N, "10:00", 150, "Refactored the payment integration"],
  [2, CC, N, "14:10", 60, "Added retries to the payment webhook handler"],
  [3, CC, A, "08:40", 95, "Investigated intermittent API timeouts"],
  [3, CC, A, "11:00", 70, "Raised the connection pool limit and added timeout metrics"],
  [4, CC, N, "09:30", 120, "Added integration tests for webhook delivery"],
  [6, CC, P, "10:15", 75, "Upgraded the static site generator"],
  [8, CC, A, "09:00", 130, "Implemented customer export functionality"],
  [8, CX, A, "09:40", 50, "Generated CSV fixtures for the export tests"],
  [8, CC, A, "14:00", 90, "Added streaming to the customer export"],
  [9, CC, N, "09:20", 165, "Reviewed database migration strategy"],
  [10, CC, A, "10:00", 80, "Fixed time zones in the export file names"],
  [10, CX, N, "13:30", 120, "Wrote the migration for split billing addresses"],
  [11, CC, N, "08:50", 140, "Ran the billing-address migration on staging"],
  [11, CC, A, "15:00", 45, "Reviewed the export pull request"],
  [12, CC, A, "09:10", 60, "Documented the export endpoint"],
  [13, CC, P, "20:30", 95, "Rewrote the photo backup script"],
  [15, CC, A, "09:00", 120, "Implemented role-based access to reports"],
  [15, CC, null, "16:30", 35, "Tried a new test runner"],
  [16, CX, N, "10:10", 180, "Moved invoices to the new payment provider"],
  [16, CC, N, "15:00", 75, "Added integration tests for refunds"],
  [17, CC, A, "08:45", 100, "Investigated slow report queries"],
  [17, CC, A, "13:15", 140, "Added indexes and paginated the reports API"],
  [18, CC, N, "09:30", 95, "Fixed duplicate webhook deliveries"],
  [19, CC, A, "10:00", 70, "Upgraded the API framework"],
  [22, CC, N, "09:00", 150, "Built the payment reconciliation report"],
  [22, CC, A, "14:00", 60, "Fixed the failing nightly export"],
  [23, CX, A, "09:15", 120, "Implemented audit logging for admin actions"],
  [23, CC, A, "13:40", 100, "Added audit log search"],
];
// [day, client, hours, description]
const MANUAL = [
  [1, A, 1, "Weekly project planning"],
  [5, N, 1.5, "Client architecture review"],
  [8, A, 1, "Weekly project planning"],
  [12, N, 0.75, "Call about the payment provider migration"],
  [15, A, 1, "Weekly project planning"],
  [19, N, 2, "Client architecture review"],
  [22, A, 1, "Weekly project planning"],
];

const pad = (n) => String(n).padStart(2, "0");
const daysIn = (month) => { const [y, m] = month.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const FILES = { [A]: ["src/auth/middleware.ts", "src/export/customers.ts", "src/reports/api.ts"], [N]: ["src/payments/provider.ts", "src/webhooks/deliver.ts", "db/migrations/0042_billing.sql"], [P]: ["scripts/backup.sh", "site/build.mjs"], null: ["notes.md"] };

// Day 1 of the lists is the month's first Monday, so weekends fall on weekends in any month;
// days past the month's end, or past `through`, are left out.
export function demo(month, { through = 31 } = {}) {
  const [y, m] = month.split("-").map(Number), last = Math.min(through, daysIn(month));
  const monday = 1 + ((8 - new Date(y, m - 1, 1).getDay()) % 7);
  const dateOf = (d) => monday + d - 1;
  const sessions = SESSIONS.filter(([d]) => dateOf(d) <= last).map(([d, agent, client, hm, minutes, summary], i) => {
    const [h, mi] = hm.split(":").map(Number);
    return { agent, id: `demo-${month}-${pad(i + 1)}`, folder: FOLDERS[client ?? "unassigned"], client, start: new Date(y, m - 1, dateOf(d), h, mi).toISOString(), minutes, files: FILES[client], summary };
  });
  const manual = MANUAL.filter(([d]) => dateOf(d) <= last).map(([d, client, hours, description]) => ({ client, date: `${month}-${pad(dateOf(d))}`, hours, description }));
  return { month, sessions, manual, clients: CLIENTS };
}
