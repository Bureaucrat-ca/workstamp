// The demo workspace: one made-up contractor's month of work, the same every time, for
// screenshots, marketing images and demonstrations (tests/demo/seed.mjs puts it in a fake
// server). Never real clients, people or session logs: Acme Systems, Northwind Labs, Globex
// Partners and the contractor's own projects are invented. A full month: software work,
// proposals, research and analysis, and meetings added by hand.
//
// demo(month, { through }): for "YYYY-MM", up to the day `through` (1 to 31, default the whole
// month), in local time:
//   sessions  recorded sessions: { agent, id, folder, client, start (ISO), minutes, files, summary }
//             client null: one session nobody assigned yet
//   manual    work added by hand (meetings, reviews): { client, date, hours, description }
//   clients   { name: { rate, currency, billable } } (Personal projects: not billable, no rate)
// Days off, weekends and uneven days are part of the month; no two sessions overlap except one
// pair (a Codex session run beside a Claude Code one), as happens.

export const CLIENTS = {
  "Acme Systems": { rate: 160, currency: "CAD", email: "ap@acme.example", billable: true },
  "Northwind Labs": { rate: 140, currency: "CAD", billable: true },
  "Globex Partners": { rate: 150, currency: "CAD", billable: true },
  "Personal projects": { billable: false },
};
// Each client's work happens in its own folder (the recorder knows sessions by folder).
export const FOLDERS = { "Acme Systems": "acme-systems", "Northwind Labs": "northwind-labs", "Globex Partners": "globex-partners", "Personal projects": "side-projects", unassigned: "scratch" };

const A = "Acme Systems", N = "Northwind Labs", G = "Globex Partners", P = "Personal projects", CC = "claude-code", CX = "codex";
// [day (1: the month's first Monday), agent, client, "HH:MM", minutes, summary]
const SESSIONS = [
  [1, CC, A, "08:45", 150, "Analyzed customer requirements for the self-serve portal"],
  [1, CC, A, "13:00", 120, "Implemented authentication middleware"],
  [1, CX, G, "15:30", 75, "Researched integration alternatives for the CRM sync"],
  [2, CC, N, "09:00", 165, "Refactored the payment integration"],
  [2, CC, N, "13:15", 105, "Added retries to the payment webhook handler"],
  [2, CC, G, "15:30", 90, "Prepared a financial analysis of the licensing options"],
  [3, CC, G, "08:30", 120, "Prepared a technical proposal for the data platform"],
  [3, CX, A, "10:45", 95, "Added refresh-token rotation to the authentication middleware"],
  [3, CC, A, "13:30", 140, "Investigated intermittent API timeouts"],
  [4, CC, N, "09:15", 150, "Added integration tests for webhook delivery"],
  [4, CC, N, "13:00", 90, "Reviewed project documentation for the billing service"],
  [4, CC, A, "15:00", 75, "Raised the connection pool limit and added timeout metrics"],
  [5, CC, A, "09:00", 120, "Automated a reporting workflow for monthly usage"],
  [5, CX, G, "11:15", 60, "Built the cost model export"],
  [6, CC, P, "10:15", 75, "Upgraded the static site generator"],
  [8, CC, A, "09:00", 130, "Implemented customer export functionality"],
  [8, CX, A, "09:40", 50, "Generated sample files for the export tests"],
  [8, CC, A, "13:00", 90, "Added streaming to the customer export"],
  [8, CC, G, "15:00", 105, "Reviewed project documentation for the analytics rollout"],
  [9, CC, N, "08:50", 180, "Reviewed the database migration strategy"],
  [9, CC, N, "13:00", 120, "Wrote the migration for split billing addresses"],
  [9, CX, G, "15:30", 70, "Researched data warehouse pricing"],
  [10, CC, G, "09:00", 150, "Prepared a financial analysis of support costs"],
  [10, CC, A, "13:00", 100, "Fixed time zones in the export file names"],
  [10, CX, N, "15:00", 90, "Ran the billing-address migration on staging"],
  [11, CC, A, "08:30", 160, "Implemented role-based access to reports"],
  [11, CC, N, "13:30", 120, "Added integration tests for refunds"],
  [11, CX, G, "15:45", 100, "Researched reporting tool alternatives"],
  [12, CC, A, "09:10", 75, "Documented the export endpoint"],
  [12, CC, G, "10:45", 140, "Prepared a technical proposal for the reporting dashboard"],
  [12, CC, N, "14:00", 120, "Added webhook signature checks"],
  [13, CC, P, "20:30", 95, "Rewrote the photo backup script"],
  [15, CC, A, "09:00", 140, "Analyzed customer requirements for audit logging"],
  [15, CC, G, "13:00", 120, "Automated a reporting workflow for the finance team"],
  [15, CC, null, "16:30", 35, "Tried a new test runner"],
  [16, CX, N, "09:10", 180, "Moved invoices to the new payment provider"],
  [16, CC, N, "13:30", 90, "Fixed duplicate webhook deliveries"],
  [16, CC, A, "15:15", 80, "Reviewed the export pull request"],
  [17, CC, A, "08:45", 110, "Investigated slow report queries"],
  [17, CC, A, "13:00", 140, "Added indexes and paginated the reports API"],
  [17, CX, G, "15:30", 90, "Prepared a financial analysis of hosting costs"],
  [18, CC, G, "09:00", 165, "Researched integration alternatives for the billing system"],
  [18, CX, N, "13:15", 120, "Built the payment reconciliation report"],
  [19, CC, A, "10:00", 70, "Upgraded the API framework"],
  [19, CC, N, "11:30", 90, "Reviewed project documentation for the API partners"],
  [19, CC, G, "13:30", 120, "Revised the data platform proposal"],
  [22, CC, N, "09:00", 150, "Built the refund report"],
  [22, CC, A, "13:00", 120, "Fixed the failing nightly export"],
  [22, CX, G, "15:15", 90, "Prepared a financial analysis of the migration budget"],
  [23, CX, A, "09:15", 140, "Implemented audit logging for admin actions"],
  [23, CC, A, "13:40", 110, "Added audit log search"],
  [23, CC, G, "15:45", 60, "Revised the reporting dashboard proposal"],
  [24, CC, N, "08:40", 165, "Automated a reporting workflow for payment disputes"],
  [24, CC, A, "13:00", 90, "Added alerts for failed exports"],
  [25, CC, G, "09:00", 120, "Prepared a technical proposal for the CRM integration"],
  [25, CC, N, "11:15", 105, "Reviewed project documentation for the release"],
  [25, CX, A, "14:00", 100, "Implemented password reset with signed links"],
  [26, CC, A, "09:30", 90, "Prepared the release notes for the customer portal"],
  [26, CC, N, "11:15", 60, "Fixed rounding in the refund report"],
  [26, CC, G, "13:00", 90, "Prepared the quarterly cost summary"],
  [27, CC, P, "10:00", 60, "Automated the photo library backups"],
];
// [day, client, hours, description]
const MANUAL = [
  [1, A, 1, "Weekly project planning"],
  [3, G, 1, "Client consultation"],
  [5, N, 1.5, "Client architecture review"],
  [8, A, 1, "Weekly project planning"],
  [10, G, 1, "Client consultation"],
  [11, N, 0.75, "Call about the payment provider migration"],
  [15, A, 1, "Weekly project planning"],
  [17, G, 1.5, "Client consultation"],
  [19, N, 2, "Client architecture review"],
  [22, A, 1, "Weekly project planning"],
  [24, G, 1, "Client consultation"],
  [26, N, 1, "Sprint review"],
];

const pad = (n) => String(n).padStart(2, "0");
const daysIn = (month) => { const [y, m] = month.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const FILES = { [A]: ["src/auth/middleware.ts", "src/export/customers.ts", "src/reports/api.ts"], [N]: ["src/payments/provider.ts", "src/webhooks/deliver.ts", "db/migrations/0042_billing.sql"], [G]: ["proposals/data-platform.md", "analysis/costs.csv", "research/integrations.md"], [P]: ["scripts/backup.sh", "site/build.mjs"], null: ["notes.md"] };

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
