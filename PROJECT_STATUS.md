# Project Status — V Sales Command Center

_Last updated: 2026-12-15 · Current phase: **Phase 2 complete**, Phase 3 next_

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 Foundation | Assessment, architecture, database, auth, permissions, design system, navigation, Command Center | ✅ Done |
| 2 Core operations | CRM & leads, employee management, client management | ✅ Done |
| 3 Sales operations | Campaigns, appointments, pipeline board, deals, targets | ⏭ Next |
| 4 Financial operations | Revenue, commission engine, payments, expenses, P&L, FX | Planned |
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
- **Accounts**: change your own password (signs out other devices); administrators can set a new password for staff from Users & Access. The owner account cannot be disabled, terminated or have its password set by others.
- **Executive Office** page: system-wide counts, failed sign-ins (24h), department delivery status, latest system events.
- **Client Portal**: client users see only their own company, campaigns and results.
- **Notifications** page with mark-all-read.
- **Department pages 02–09**: show live record counts and the module scope; no mock data, no dead buttons.
- **Seeds**: idempotent baseline seed; optional demo seed for empty dev databases.
- **Sandbox**: one-click GitHub Codespaces sandbox (own Postgres + demo data + role logins), `npm run sandbox:setup`, hosted-sandbox mode gated by `ALLOW_DEMO_SEED=true`. See docs/SANDBOX.md.
- **CI**: GitHub Actions runs lint, typecheck, unit + DB tests against Postgres, and build.

## In development

- Nothing in progress. Phase 3 starts next.

## Outstanding (next phases)

- Phase 3: campaign dashboards & comparison, appointment calendar, pipeline board, deal capture, targets CRUD.
- Phase 4: commission engine (percentage / fixed / tiered, splits, overrides, PENDING→PAID workflow UI), invoices, payments, expenses, P&L, forecasts, FX rates.
- Phase 5–7 as per roadmap.
- Self-service forgot-password by email (needs an email provider); admins can set passwords meanwhile.
- Follow-up reminders are shown in the CRM; push / email reminders come with the automation engine (Phase 6).
- Employee commission agreements (setter / closer / override) are managed with the commission engine in Phase 4.
- Two-factor authentication — Phase 7.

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

## Testing status

| Suite | Result |
|---|---|
| Unit (permissions, scope rules, role hierarchy, navigation, passwords, sessions, lockout, rate limit, encryption, timezone periods, formatting) | 32 passing |
| DB integration on real Postgres (constraints, append-only audit, dashboard and client-sales numbers vs inserted rows, role isolation, client isolation) | 15 passing |
| Browser smoke (Playwright, production build): login success/failure, founder/setter/manager/client views, 404 on forbidden pages, client redirect to portal, create user, weak password rejected, disable user blocks login, audit entries, mobile nav, sign-out | Passing (manual script, not yet in CI) |
| Lint / typecheck / production build | Passing |

## Next development tasks

1. CRM: lead list with search/filter/sort, lead detail with activity timeline, create/edit, assign.
2. CSV bulk import with duplicate detection on normalised email/phone.
3. Employee profiles and teams (CRUD), targets.
4. Client create/edit forms: contacts, contracts, commission agreements.
5. Change-password page for all users.
