# Project Status — V Sales Command Center

_Last updated: 2026-12-23 · Current phase: **Phase 7 complete** (all roadmap phases delivered)_

## Roadmap

| Phase | Scope | Status |
|---|---|---|
| 1 Foundation | Assessment, architecture, database, auth, permissions, design system, navigation, Command Center | ✅ Done |
| 2 Core operations | CRM & leads, employee management, client management | ✅ Done |
| 3 Sales operations | Campaigns, appointments, pipeline board, deals, targets | ✅ Done |
| 4 Financial operations | Revenue, commission engine, payments, expenses, P&L, FX | ✅ Done |
| 5 Analytics | Performance centre, leaderboards, reports, comparisons | ✅ Done |
| 6 Automation & integrations | Automation engine, notifications, daily/weekly summaries, integrations API (the AI assistant was dropped at the owner's request) | ✅ Done |
| 7 Production | Security review, two-step sign-in, error monitoring, performance, mobile polish, deployment guide (Vercel + Neon) | ✅ Done |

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
- **Commission engine** (Financial Centre, Phase 4): confirming a sale creates PENDING commission records from the staff agreements in force on the close date: the setter's and closer's, plus a manager override for each of their managers who isn't credited on the sale. Percentage, fixed (same currency only) and marginal tiered terms, on sale value or agency revenue. Missing agreements are reported in the confirmation message, never silently skipped; "Check for missing commissions" on a confirmed sale adds any record that's missing without changing existing ones.
- **Commission workflow**: Pending → Verified (managers for their team, operations) → Approved (admins, founder) → Payable (founder) → Paid, single or bulk. Nobody moves their own commission forward, and the verifier can't also approve. Paid is only reachable through a payout: one OUTGOING payment per person and currency that marks exactly those records paid in the same transaction (database CHECK still blocks PAID without a payment). Unpaid commissions can be voided with a reason. Setters and closers see only their own records.
- **Staff commission agreements**: add setter / closer / manager-override agreements (percentage, fixed, tiered), end them; terms are immutable and overlapping agreements for the same person and role are refused.
- **Invoices and client payments**: create invoices from a confirmed sale (agency revenue filled in, one live invoice per sale) or for other fees, numbered INV-YYYY-0001; draft → sent; record payments (row-locked so payments recorded at the same time can't overpay), status Part paid / Paid / Overdue (overdue shown from the due date automatically); void only without payments. Invoice page with payments and audit history.
- **Expenses**: record and edit (before/after kept in the audit log), categories, links to a campaign or client, totals per category and period.
- **Exchange rates**: manual rates per currency and date; reports convert with the latest rate on or before each amount's date and list anything without a rate separately (never guessed). Stored amounts are never converted.
- **Financial Centre overview**: cash received, expenses, commission paid out and net profit for the chosen period; outstanding and overdue invoices; 6-month profit-and-loss chart with net per month; revenue by client and by campaign; commissions by stage; next-30-days view (invoices falling due, approved and payable commission) labelled as expected.
- **Clawbacks** (decided by the founder 2026-12-17): refunding or cancelling a sale whose commission was already paid now goes through; the paid amount becomes a clawback that is deducted automatically from that person's next payouts in the same currency (oldest first, row-locked, never over-recovered; a payout fully offset is recorded as a zero payment). Shown on the Commissions page and in the payout queue (gross, deduction, net).
- **Performance Centre** (Department 07, Phase 5): KPI tiles (calls, appointments set, show rate, deals, close rate, agency revenue) compared like-for-like with the same stretch of the previous period; closer leaderboard (calls held, deals, close rate, sales value, revenue) and setter leaderboard (calls, leads contacted, appointments set, show rate, deals set); lead funnel by furthest stage reached; team comparison; campaign comparison (leads, appointments, show rate, deals, lead → deal, money). Filters by period, team and campaign. Money converted with the Financial Centre's exchange rates; anything without a rate is listed, not guessed. Scoped: setters and closers see only themselves, managers their team.
- **Two-step sign-in** (Phase 7): optional per user on Your account. Authenticator-app codes (RFC 6238, QR code or manual key), 10 one-time recovery codes (stored hashed, shown once), replay protection, a 5-minute / 5-attempt second step, turning it off needs password + code. Admins can reset it for staff (role hierarchy; never the owner or themselves). All steps audited. The secret is encrypted with `INTEGRATION_ENCRYPTION_KEY`.
- **Error Log** (System → Error Log, Phase 7): server errors from pages, actions, API routes and automation jobs, grouped with counts, first / last seen, stack trace, "mark resolved" (reopens if it happens again). Built in, no outside service; query strings, headers and form data are never stored.
- **Security hardening** (Phase 7): per-request nonce Content-Security-Policy on every page; client IP for rate limits read from `X-Real-IP` / the trusted end of `X-Forwarded-For` (no longer spoofable); npm audit clean (overrides for two vulnerable Prisma CLI dependencies); dashboard mobile overflow fixed.
- **Deployment** (Phase 7): docs/DEPLOYMENT.md (Vercel + Neon setup, env vars, scheduler, backups, monitoring, go-live checklist), `vercel.json` (Frankfurt region, daily cron 06:00 Johannesburg), `vercel-build` runs migrations on production builds.
- **Automation Centre** (Department 08, Phase 6): 12 built-in automations with an on/off switch, "Run now", 30-day run counts and a run history (with errors). New lead, booking and sale-confirmed alerts; follow-up reminders; missing call-outcome reminders; overdue tasks; commissions waiting 3+ days for their step (per scope, never one's own); missed targets; daily summary to founders/admins; weekly summary (managers get their team's); daily performance records; optional auto-assignment of unowned campaign leads to the least-loaded setter (off by default). Runs are idempotent and failed runs retry. Scheduler endpoint `/api/cron/automation` (secret-protected) plus a free GitHub Actions workflow. See docs/AUTOMATION.md.
- **Integrations API** (System → Integrations, founder only): scoped, revocable, expiring API keys (shown once, stored hashed); `POST /api/v1/leads` (with duplicate detection and new-lead automations), `GET /api/v1/leads`, `/deals`, `/summary`; 120 requests per minute per key; every API-created lead audited.
- **AI section removed** at the owner's request (page, menu item and `ai.use` permission). Automation is now department 08.
- **Scorecards** (/performance/[person]): one person's KPIs vs the previous period, 6-month trend chart and table, and the funnel of leads they own. Linked from the leaderboards and the employee profile.
- **Report export**: CSV of the per-person report for the chosen period and filters (scoped like the page, formula-safe, logged in the audit log).
- **Client fees** (Financial Centre → Monthly fees): client agreements can carry a monthly fee and a fee per meeting held, on top of commission. Once a month ends, each agreement's fees are worked out (monthly fee pro-rated by day, attended appointments only) and drafted as an invoice, one live invoice per agreement and month. Agreements with fees can't overlap or be reopened.
- **Offer Calculator** (Sales desk, finance users): estimates client cost, team pay, agency margin and break-even for a price; the numbers can be saved as the standard offer.
- **Reply speed** (Performance Centre): share of API enquiries answered within 5 minutes, median first reply and unanswered count.
- **Accounts**: change your own password (signs out other devices); administrators can set a new password for staff from Users & Access. The owner account cannot be disabled, terminated or have its password set by others.
- **Executive Office** page: system-wide counts, failed sign-ins (24h), department delivery status, latest system events.
- **Client Portal**: client users see only their own company, campaigns and results.
- **Notifications** page with mark-all-read.
- **Department pages 02–08**: show live record counts and the module scope; no mock data, no dead buttons.
- **Seeds**: idempotent baseline seed; optional demo seed for empty dev databases.
- **Sandbox**: one-click GitHub Codespaces sandbox (own Postgres + demo data + role logins), `npm run sandbox:setup`, hosted-sandbox mode gated by `ALLOW_DEMO_SEED=true`. See docs/SANDBOX.md.
- **CI**: GitHub Actions runs lint, typecheck, unit + DB tests against Postgres, and build.

## In development

- Nothing in progress. The app is ready to deploy (docs/DEPLOYMENT.md).

## Outstanding (next phases)

- Email / WhatsApp delivery of notifications and summaries (in-app only for now; needs an email or WhatsApp provider).
- Outbound webhooks (push events to other tools) and calendar sync are not built yet; the inbound API covers lead capture.
- Agreed cover hours for reply speed (it is counted around the clock for now) and a do-not-contact flag for people who opt out.
- Self-service forgot-password by email (needs an email provider); admins can set passwords meanwhile.
- Follow-up reminders are in-app notifications (automation engine); email / WhatsApp delivery needs a provider.
- Invoice email delivery and PDF export (needs an email provider; integrations phase). "Mark as sent" records the status only.
- Making two-step sign-in compulsory per role (currently each person turns it on).
- Appointment calendar sync (Google / Outlook) is not built yet. `Appointment.externalEventId` is ready for it.
- Leaderboards follow data scope, so setters and closers only see their own row. An agency-wide "rank only" view for reps is possible if wanted.
- Daily and weekly summaries arrive as in-app notifications; sending them by email needs an email provider.
- Automatic exchange-rate feeds (manual entry for now; a free feed can be added in the integrations phase).

## Known bugs / limitations

- The Command Center dashboard still totals only the base currency (with others listed separately); the Financial Centre converts with the manual exchange rates.
- Login rate limiting per IP is in-memory (per server instance). DB account lockout is the durable control. Move to Redis/Upstash if running many instances. The integrations API rate limit (120/min per key) is in-memory too.
- `PerformanceRecord` rollups are written daily by the automation engine; dashboards still compute from source tables directly (the rollup is a history cache).
- Sliding session expiry extends the DB session but not the cookie's expiry until the next sign-in (max 12 h cookie).

## Database changes

| Date | Migration | Change |
|---|---|---|
| 2026-12-15 | `20261215060529_init` | Initial schema (see docs/DATABASE.md) |
| 2026-12-15 | none | Phase 2 needed no schema change (all tables existed). Config: Server Actions body limit raised to 3 MB for CSV imports. |
| 2026-12-16 | none | Phase 3 needed no schema change (Campaign, Appointment, Opportunity, Deal and Target existed). |
| 2026-12-16 | `20261216210736_exchange_rates` | Additive: new `ExchangeRate` table (currency, rate to base, effective date, unique per currency and date, CHECK rate > 0 and ISO code). No existing data changed. Demo seed expense categories now use fixed keys (SOFTWARE, ADVERTISING, CONTRACTORS); older free-text categories still display as typed. |
| 2026-12-17 | `20261217194822_commission_clawbacks` | Additive: `CommissionClawback` and `ClawbackDeduction` tables with CHECKs (positive amounts, never over-recovered). The payment CHECK now also allows a zero OUTGOING payment (a payout fully offset by clawbacks). No existing data changed. |
| 2026-12-17 | `20261217201500_automation_and_api_keys` | Additive: `AutomationRule.key` (unique, built-in automation id), `AutomationLog.dedupeKey` (unique per rule; makes runs idempotent), new `ApiKey` table (hashed key, scopes, expiry, revocation). No existing data changed. |
| 2026-12-17 | `20261217204000_two_factor_and_error_log` | Additive: `User.totpSecret` (encrypted), `totpEnabledAt`, `totpLastStep`, `recoveryCodes` (hashes); new `LoginChallenge` (second sign-in step, CHECK attempts ≥ 0) and `ErrorEvent` (grouped server errors, CHECK count ≥ 1) tables. No existing data changed. |
| 2026-12-22 | `20261222230000_client_fees` | Additive: `CommissionAgreement.monthlyFee`, `meetingFee` (CLIENT party only, CHECK > 0); `Invoice.agreementId`, `billingMonth` with a partial unique index (one non-void invoice per agreement and month). No existing data changed. |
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
| Commissions use the agreement in force on the close date, records start PENDING | Reproducible amounts; a human checks every record before money moves |
| Separation of duties in the commission workflow | No one advances their own money; verify and approve are different people |
| Payouts pay everything payable per person and currency in one payment | The payment always equals the records it settles |
| Manual exchange rates, conversion only at report time | No paid FX service; stored amounts stay as transacted |
| Clawbacks recovered from future payouts, paid records stay PAID | The money really went out; history stays true and the recovery is traceable per payment |
| Like-for-like period comparison | "This month so far" vs the same number of days last month, so early-month numbers aren't unfairly compared to a full month |
| Performance computed from source tables at request time | Always matches the underlying records; rollups can come later for speed |
| Vercel + Neon hosting (owner's choice) | Free tiers to start; Vercel Pro needed for commercial use (Hobby is non-commercial) |
| Built-in TOTP two-step sign-in, no SMS | Free, works offline, not vulnerable to SIM swaps |
| Built-in error log instead of Sentry | No cost, no customer data leaves the app; Sentry can be added later |
| `style-src 'unsafe-inline'` in the CSP | Charts and progress bars use inline style attributes; scripts stay nonce-only |

## Testing status

| Suite | Result |
|---|---|
| Unit (permissions, scope rules, role hierarchy, navigation, passwords, sessions, lockout, rate limit, encryption, timezone periods, formatting, lead normalisation / CSV / tiers, sales-ops rules: stage advance, deal workflow, agency revenue, target periods and pace) | Passing |
| DB integration on real Postgres (constraints, audit, dashboard and client numbers, Phase 2 actions, Phase 3 actions: campaigns, members, booking, outcomes, reschedule, pipeline scope, deals and revenue suggestion, confirmation rules, refunds and commission voiding, campaign metrics, targets and visibility) | Passing |
| DB integration, Phase 4 (agreements and overlaps, commission generation incl. overrides and idempotency, scope, separation of duties, payable permission, payout, void rules, invoice numbering / duplicates / overpayment incl. concurrent payments / draft and void rules, expenses audit, FX and overview totals) | Passing |
| Clawbacks (refund creates clawback, payout deducts and records a zero payment when fully offset, over-recovery blocked); Phase 5 (per-person metrics from source rows, refunded deals excluded, FX conversion, manager / setter scope, team and campaign filters, CSV export scope and audit) | Passing |
| Phase 6 (automation catalogue, calendar helpers, API key generation / parsing; run-once de-duplication and retry, disabled rules, new-lead alerts, auto-assign, follow-up and missing-outcome sweeps, daily figures with FX, performance rollup, permission checks, API auth / scopes / validation / duplicates / pagination / revocation, summary endpoint, cron secret) | Passing |
| Phase 7 (TOTP RFC test vectors, drift window, replay, recovery codes, client IP parsing, CSP, error grouping; DB: setup / wrong code / enable, password-only sign-in blocked, verify with code, replay refused, 5-attempt lock, expiry, recovery code once, admin reset permissions + hierarchy + sessions ended, disable needs password + code, error grouping / query-string stripping / resolve permission / reopen) | Passing |
| Client fees, offer calculator, reply speed (month edges in agency time, pro-rating, attended meetings only, concurrent drafting, void and replace, permissions) | Passing |
| Total | 209 tests in 23 files |
| Browser (Playwright, production build): Phase 3 flows as admin (campaign create + member, lead → book → reschedule → record sale → confirm, pipeline menu and drag moves, target create), setter and closer restrictions (404s, no confirm button), mobile overflow on all new pages | 35 / 35 checks passing (manual script, not yet in CI) |
| Browser (Playwright, production build): Phase 4 as founder (overview, payout with confirmation, invoice from a sale + partial payment, expense, FX rate, agreement form), setter (only own commissions, no invoices), manager bulk verify, mobile overflow, no console errors | 27 / 27 checks passing |
| Browser (Playwright, production build): Phase 5 as founder (leaderboards, funnel, comparisons, CSV download, team filter, scorecard, executive Live badge), setter (own data only, no team filter, other scorecards 404), mobile overflow | All passing |
| Browser (Playwright, production build): Phase 6 as founder (no AI in menu, /ai 404, Automation page, switch off/on, run now, filtered history, create key shown once, API create lead / summary / wrong scope 403 / revoked 401, notifications), setter 404 on Automation and Integrations, mobile overflow, no page errors | 22 / 22 checks passing |
| Browser (Playwright, production build): Phase 7: CSP header + no CSP violations on main pages, charts hydrate, Error Log page and menu, 2-step setup (QR, wrong code, 10 codes), sign-in needs code, wrong code shows tries left, recovery code works once, admin reset; mobile overflow on all 24 main pages (dashboard fixed) | 26 / 26 checks passing |
| Lint / typecheck / production build | Passing |

## Next development tasks

1. Deploy following docs/DEPLOYMENT.md and run the go-live checklist.
2. Email / WhatsApp delivery for notifications, summaries and invoices (needs a provider; to be discussed for cost).
3. Optional: compulsory two-step sign-in for chosen roles; outbound webhooks; calendar sync.
