# Project Status — V Sales Command Center

_Last updated: 2026-12-16 · Current phase: **Phase 3 complete**, Phase 4 next_

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 Foundation | Assessment, architecture, database, auth, permissions, design system, navigation, Command Center | ✅ Done |
| 2 Core operations | CRM & leads, employee management, client management | ✅ Done |
| 3 Sales operations | Campaigns, appointments, pipeline board, deals, targets | ✅ Done |
| 4 Financial operations | Revenue, commission engine, payments, expenses, P&L, FX | ⏭ Next |
| 5 Analytics | Performance centre, leaderboards, reports, comparisons | Planned |
| 6 AI & automation | AI assistant (DB tool calls), automation engine, notifications, summaries, integrations API | Planned |
| 7 Production | Security testing, performance, mobile polish, error monitoring, deployment | Planned |

## Completed features (implemented and tested)

- **Repository assessment**: repo was empty (README only); greenfield stack chosen (see Technical decisions).
- **Database**: full relational schema for all 23 requested entity types plus sessions, teams, contacts, invoices, settings and integration credentials. FKs, indexes, CHECK constraints, append-only audit trigger. See docs/DATABASE.md.
- **Authentication**: email + password sign-in, bcrypt, hashed DB sessions, 12h sliding expiry, sign-out, account lockout (5 attempts / 15 min), per-IP rate limit, enumeration-safe errors, audit of every auth event.
- **Permissions**: 7 roles (Founder, Administrator, Sales Manager, Appointment Setter, Sales Closer, Operations, Client), 29 permissions stored in the DB, row-level data scopes (ALL / TEAM / OWN / CLIENT) enforced in server queries, role hierarchy for account management.
- **Users & Access** (Executive Office → System): list users, create users (staff get an employee profile automatically; client logins are linked to one client), enable / disable (kills sessions), lockout indicator.
- **Audit Log** page with filtering and pagination.
- **Design system**: black / charcoal / white / electric-blue tokens, Button, Input, Select, Card, Stat, Badge, PageHeader, Empty state; collapsible sidebar (remembers state), mobile drawer, top bar with notifications badge and sign-out.
- **Navigation**: all 9 departments + Command Center + Client Portal + System, filtered per permission.
- **Command Center dashboard**, all from live DB queries, scoped per role, with period picker (today / week / month / quarter / year / all):
  - Business: total, monthly, weekly revenue; expenses; net profit; active clients; active campaigns; employees.
  - Sales: total / new / qualified leads; appointments booked / completed / no-shows; deals closed; sales value; conversion rates; pipeline chart.
  - Finances: expected / approved / outstanding / paid commissions; outstanding client payments; 6-month revenue vs expenses chart.
  - Employees: top closers, top setters, per-employee activity table, active targets with actuals, outstanding/overdue tasks.
  - Activity feed: new clients, leads, employees, appointments, deals, payments, unread notifications.
- **Clients sales reporting** (Department 04, live): sales by client (leads, appointments, sales, close rate, sales value, agency revenue, outstanding, top closer) with period picker; client detail page showing who made how many sales for that client (closed, value, close rate, appointments set, sales set up), monthly sales trend, campaigns, recent sales, contacts. Scoped per role; finance columns only with `finance.view`.
- **CRM & Leads** (Department 03, Phase 2): lead list with pipeline-stage tabs, search (name, email, phone, company), owner / campaign filters, sorting, pagination and a "Follow-ups due" view; create and edit leads; lead page with contact details, pipeline stage changes (Lost requires a reason), assignment (with a notification to the new owner), activity logging (call, email, WhatsApp, SMS, meeting, note), follow-up reminder in agency time, and full history. Duplicate detection on normalised email and phone across the whole agency (blocked unless confirmed). CSV import (up to 2 MB / 5,000 rows, loose header matching, comma or semicolon) that skips duplicates against the database and within the file and reports invalid rows. All actions are permission- and row-scope-checked on the server and audited.
- **Sales Operations** (Department 02, Phase 2): team directory with search and filters (position, team, status), open leads and deals set / closed this month; add employees without a login; employee profile with stats, login status, direct reports, campaigns; edit profile, manager (reporting loops blocked), team, status (terminating also disables the login and ends sessions); team create / edit.
- **Client cards**: the Clients page shows each client as a card with their profile picture / logo, the owner's name and surname, status, sales, sales value, close rate and top closer (a table view is still available). Pictures are uploaded on the client's manage page (PNG, JPEG or WebP up to 1 MB, checked by file signature, stored in the database and served only to users who may see that client).
- **Client management** (Phase 2): create clients, edit profile, contacts (primary contact, add / edit / remove, removal kept in the audit log), contracts (status, dates, document link, terms), client commission agreements (percentage, fixed, tiered with validated bands). Agreement terms are immutable once created; end one and add a new one to change terms.
- **Campaigns** (Department 05, Phase 3): comparison table across campaigns (leads, qualified, appointments, attended, deals, lead → deal rate, sales value, agency revenue, linked costs for finance users) with status tabs and a period picker; create and edit campaigns (client fixed after creation, objective, dates, budget, goals for leads / appointments / deals / sales value); campaign page with goal progress, 6-month sales chart, who made the sales (closed / set), lead sources and team management (add / remove members, members are notified). Someone without agency-wide access who creates a campaign is added to it so it stays visible to them. All figures respect the viewer's data scope.
- **Appointments** (Sales desk, Phase 3): book from a lead's page (time in agency time, closer, duration, https meeting link, notes); booking moves the lead to Appointment booked (never backwards) and notifies the closer. Agenda grouped by day with Upcoming / Needs outcome / Past views and an "Only mine" filter. Appointment page: record attended / no-show (only once the call has started) or cancelled; attended moves the lead to Appointment attended. Rescheduling keeps the original as Rescheduled and creates a new appointment. Concurrent updates are guarded.
- **Pipeline board** (Sales desk, Phase 3): kanban by lead stage with counts and estimated value per column, filters by campaign and owner. Move cards by drag and drop or with each card's "Move to" menu (works on touch and keyboard). Moving to Lost asks for a reason; moving to Won opens Record a sale for users who can record deals. Moves use the same server action as the lead page (scope, history, audit).
- **Deals** (Sales desk, Phase 3): record a sale from a lead (sale value, currency, close date, setter and closer credit). Agency revenue is calculated from the client's active agreement (percentage of sale value, fixed fee in the same currency, or marginal tiers) and can be overridden; it can't exceed the sale value. The lead becomes Won and the sale starts as Pending confirmation. Workflow: Pending → Confirmed / Cancelled, Confirmed → Refunded / Cancelled, with a reason for cancellations and refunds. Closers can cancel their own pending sale but only managers and admins can confirm or refund. Figures are editable only while pending. Cancelling or refunding voids unpaid commissions and is refused if a commission was already paid. Deal list with status tabs, search, period, totals; deal page with commissions (scoped) and history from the audit log.
- **Targets** (Sales desk, Phase 3): targets for a person, team, campaign or the whole agency, on any of 7 metrics and 5 period lengths. Progress is computed live from deals, appointments and activities (never typed in), with pace (on track / behind / hit / missed). Current / upcoming / past views. Created and removed by users with employee management (audited); everyone with performance access sees the targets in their scope.
- **Accounts**: change your own password (signs out other devices); administrators can set a new password for staff from Users & Access. The owner account cannot be disabled, terminated or have its password set by others.
- **Executive Office** page: system-wide counts, failed sign-ins (24h), department delivery status, latest system events.
- **Client Portal**: client users see only their own company, campaigns and results.
- **Notifications** page with mark-all-read.
- **Department pages 02–09**: show live record counts and the module scope; no mock data, no dead buttons.
- **Seeds**: idempotent baseline seed; optional demo seed for empty dev databases.
- **Sandbox**: one-click GitHub Codespaces sandbox (own Postgres + demo data + role logins), `npm run sandbox:setup`, hosted-sandbox mode gated by `ALLOW_DEMO_SEED=true`. See docs/SANDBOX.md.
- **CI**: GitHub Actions runs lint, typecheck, unit + DB tests against Postgres, and build.

## In development

- Nothing in progress. Phase 4 (financial operations) starts next.

## Outstanding (next phases)

- Phase 4: commission engine (percentage / fixed / tiered, splits, overrides, PENDING→PAID workflow UI), invoices, payments, expenses, P&L, forecasts, FX rates.
- Phase 5–7 as per roadmap.
- Self-service forgot-password by email (needs an email provider); admins can set passwords meanwhile.
- Follow-up reminders are shown in the CRM; push / email reminders come with the automation engine (Phase 6).
- Employee commission agreements (setter / closer / override) are managed with the commission engine in Phase 4.
- Two-factor authentication — Phase 7.
- Appointment calendar sync (Google / Outlook) and reminders: integrations in Phase 6. `Appointment.externalEventId` is ready for it.
- Commission records are generated from confirmed deals by the Phase 4 commission engine; clawbacks for paid commissions on refunded deals are Phase 4 too.

## Known bugs / limitations

- Multi-currency totals are not converted; non-base-currency amounts are shown separately as "not converted".
- Login rate limiting per IP is in-memory (per server instance). DB account lockout is the durable control. Move to Redis/Upstash if running many instances.
- `PerformanceRecord` rollups are not yet produced (automation engine is Phase 6); the dashboard computes from source tables directly.
- Sliding session expiry extends the DB session but not the cookie's expiry until the next sign-in (max 12 h cookie).

## Database changes

| Date | Migration | Change |
|---|---|---|
| 2026-12-15 | `20261215060529_init` | Initial schema (see docs/DATABASE.md) |
| 2026-12-15 | none | Phase 2 needed no schema change (all tables existed). Config: Server Actions body limit raised to 3 MB for CSV imports. |
| 2026-12-16 | none | Phase 3 needed no schema change (Campaign, Appointment, Opportunity, Deal and Target existed). |
| 2026-12-15 | `20261215131916_client_owner_and_logo` | Additive: `Client.ownerFirstName`, `ownerLastName`, `logo` (bytea), `logoMimeType`, `logoUpdatedAt`, with a CHECK allowing only PNG/JPEG/WebP up to 1 MB. No data changed. |

## Technical decisions

| Decision | Reason |
|---|---|
| Next.js 16 + TypeScript, one app for UI and backend | Fewer moving parts, free Vercel hosting, server components keep data server-side |
| PostgreSQL + Prisma 6 (stable) | Relational integrity, transactions, mature migrations; Prisma 8 is still RC |
| Own session auth instead of Auth.js / Clerk | Full control of RBAC, lockout and audit; no per-user cost |
| Permissions in DB, defaults in code | Customisable later without a deploy; code is the single source of defaults |
| Row-level scope helpers, fail-closed | Prevents data leaks between reps, teams and clients |
| Cache Components disabled | All pages are per-user and must show live numbers |
| `Deal` = sale (no separate Sales table) | Avoid duplicate data |
| Cash-basis revenue (payments received) | Dashboard revenue is money actually in the bank |
| Pages return 404 for missing permission | Don't reveal what exists |
| Demo seed only on empty, non-production DBs | Real data is never mixed with fiction |
| Tiered client agreements are marginal (like tax brackets) | Matches the schema definition; avoids cliff effects at band edges |
| A rescheduled appointment stays as a record | Show-rate and setter history stay truthful; the new time is a new row |
| Closers can't confirm or refund their own sales | Separation of duties: confirmation unlocks commissions |
| Deal figures lock once confirmed | Commissions and reports never change under people's feet |

## Testing status

| Suite | Result |
|---|---|
| Unit (permissions, scope rules, role hierarchy, navigation, passwords, sessions, lockout, rate limit, encryption, timezone periods, formatting, lead normalisation / CSV / tiers, sales-ops rules: stage advance, deal workflow, agency revenue, target periods and pace) | Passing |
| DB integration on real Postgres (constraints, audit, dashboard and client numbers, Phase 2 actions, Phase 3 actions: campaigns, members, booking, outcomes, reschedule, pipeline scope, deals and revenue suggestion, confirmation rules, refunds and commission voiding, campaign metrics, targets and visibility) | Passing |
| Total | 100 tests in 11 files |
| Browser (Playwright, production build): Phase 3 flows as admin (campaign create + member, lead → book → reschedule → record sale → confirm, pipeline menu and drag moves, target create), setter and closer restrictions (404s, no confirm button), mobile overflow on all new pages | 35 / 35 checks passing (manual script, not yet in CI) |
| Lint / typecheck / production build | Passing |

## Next development tasks

1. Commission engine: generate setter / closer / override commissions from confirmed deals using employee agreements; PENDING → VERIFIED → APPROVED → PAYABLE → PAID with a recorded payment.
2. Invoices to clients and incoming payments (cash-basis revenue).
3. Expenses (linked to campaigns), P&L, forecasts.
4. Exchange rates for multi-currency reporting.
