# Automation Centre and integrations API

## Automations

Built-in automations are defined in `src/lib/automation.ts` (catalogue) and
`src/server/automation/engine.ts` (behaviour). Each has a row in
`AutomationRule` (matched by `key`) holding its on/off switch and last run, and
every run is written to `AutomationLog`. Founders/admins manage them at
**Automation** (department 08), permission `automation.manage`.

| Automation | When | What it does |
|---|---|---|
| Auto-assign new leads (off by default) | New lead | Unowned lead on a campaign goes to the active setter on that campaign with the fewest open leads |
| New lead alert | New lead (form, import, API) | Notifies the lead's owner (not the person who created it) |
| Follow-up reminders | Scheduler | Notifies the owner when a follow-up time arrives, once per follow-up |
| Appointment booked alert | Booking | Notifies the closer |
| Missing appointment outcome | Scheduler | 1 h after a call should have ended with no outcome, asks setter and closer to record it |
| Sale confirmed alert | Sale confirmed | Notifies setter and closer, with their pending commission |
| Overdue task reminders | Daily | One notification per person with overdue tasks |
| Commissions waiting for review | Daily | Tells each person with the verify / approve / pay permission how many commissions in their scope waited 3+ days (never their own) |
| Missed target alerts | Daily | When a target period ended below target: the person and their manager (team: team manager; agency/campaign: founders and admins) |
| Daily summary | Daily | Yesterday's leads, appointments, attended/no-shows, sales and cash received, to founders and admins |
| Weekly summary | Mondays | Last week's totals plus top closer and setter; managers get their team's version |
| Daily performance records | Daily | Writes yesterday's `PerformanceRecord` per sales person |

Rules:

- Everything is counted from records. Amounts in a currency without an exchange
  rate are listed separately, never converted by guesswork.
- A run with a de-duplication key (e.g. one follow-up, one day) happens at most
  once; a failed run releases its key and is retried on the next scheduler run.
- Event automations never block the action that fired them; failures are logged.
- Sweeps only look back 7 days, so switching a rule on doesn't send old reminders.
- Daily jobs wait until 06:00 agency time (`AGENCY_TIMEZONE`).

## Scheduler

`GET /api/cron/automation` with `Authorization: Bearer $CRON_SECRET` runs the
sweeps and (once per day) the daily/weekly jobs. Call it every 15 minutes with
any of:

- **GitHub Actions** (free, included): `.github/workflows/automation-cron.yml`.
  Add repository secrets `APP_URL` and `CRON_SECRET`.
- **Vercel Cron**: Vercel sends the `CRON_SECRET` header itself. The free plan
  only allows daily cron jobs, which is enough for summaries but makes
  reminders daily too.
- Any external cron service (e.g. cron-job.org, free).

Without a scheduler, event alerts still work and "Run now" on the Automation
page runs the rest by hand.

## Integrations API

Founders manage keys at **System → Integrations** (`integrations.manage`).
Keys look like `vsk_…`, are shown once, and only their SHA-256 hash is stored.
Each key has scopes, an optional expiry, and can be revoked. 120 requests per
minute per key (per server instance).

| Method | Path | Scope |
|---|---|---|
| POST | `/api/v1/leads` | `leads:write` |
| GET | `/api/v1/leads?since&status&limit&cursor` | `leads:read` |
| GET | `/api/v1/deals?since&status&limit&cursor` | `deals:read` |
| GET | `/api/v1/summary?period=month` | `reports:read` |

`POST /api/v1/leads` takes JSON `{ fullName, email?, phone?, company?, source?,
estimatedValue?, currency?, campaignId?, notes?, allowDuplicate? }` (email or
phone required). Duplicates by email/phone return `409` with `existingId`.
Created leads are audited (`api.lead.create`) and run the new-lead automations.
Errors: `401` bad/revoked/expired key, `403` missing scope, `422` invalid body,
`429` rate limited.
