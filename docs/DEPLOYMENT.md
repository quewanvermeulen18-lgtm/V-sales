# Deploying V Sales Command Center (Vercel + Neon)

Hosting decision (2026-12-17): the app runs on **Vercel**, the database on **Neon** (serverless Postgres).
Both have free tiers. Read "Costs and plan limits" before going live.

## 1. Costs and plan limits (check before launch)

| Service | Free tier | What to watch |
|---|---|---|
| Vercel Hobby | Free | Vercel's terms limit Hobby to **personal, non-commercial** use. A live agency tool is commercial use, so the real deployment should go on **Vercel Pro** (paid, per team member). Check [vercel.com/pricing](https://vercel.com/pricing). Hobby is fine for a private trial. Hobby cron jobs run at most once a day, at a time Vercel picks within the scheduled hour. |
| Neon Free | Free | Small storage cap per project and a monthly compute allowance; the database sleeps when idle (first request after a pause takes about a second). Point-in-time restore is short on Free. Check [neon.com/pricing](https://neon.com/pricing). |
| GitHub Actions | Free for this repo | Runs the 15-minute automation scheduler (`.github/workflows/automation-cron.yml`). |

No other paid service is used: sign-in, two-step codes, the error log, notifications and the scheduler are all built in.

## 2. Create the database (Neon)

1. Create a Neon project. Region: **AWS Europe (Frankfurt)**, the closest to South Africa.
2. In **Connection details**, copy two strings:
   - the **pooled** string (host contains `-pooler`). Add `&pgbouncer=true&connection_limit=1` at the end. This is `DATABASE_URL`.
   - the **direct** string (no `-pooler`). This is `DIRECT_URL`, used only for migrations.
3. Leave the default `neondb_owner` role; don't share the strings anywhere but Vercel's environment settings.

## 3. Create the app (Vercel)

1. **Add New → Project**, import `quewanvermeulen18-lgtm/V-sales`. Framework: Next.js (auto-detected).
2. The build command is picked up from `package.json` (`vercel-build` → `scripts/vercel-build.sh`): it runs `prisma migrate deploy` on production builds and then `next build`. Migrations are additive and never reset data.
3. Region: `vercel.json` pins functions to `fra1` (Frankfurt), next to the database.
4. Set the environment variables below for **Production** (and Preview if you use previews with a separate Neon branch).

| Variable | Value |
|---|---|
| `DATABASE_URL` | Neon pooled string + `&pgbouncer=true&connection_limit=1` |
| `DIRECT_URL` | Neon direct string |
| `OWNER_PASSWORD` | The owner account's password. Only here, never in Git. |
| `INTEGRATION_ENCRYPTION_KEY` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Encrypts two-step secrets and integration credentials. **Keep a copy in a password manager**: if it is lost, everyone has to set up two-step sign-in again. |
| `CRON_SECRET` | `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"` |
| `AGENCY_TIMEZONE` | `Africa/Johannesburg` |
| `BASE_CURRENCY` | e.g. `ZAR` or `USD` |
| `TRUSTED_PROXY_HOPS` | `1` (default). Only change if another proxy sits in front of Vercel. |

Do **not** set `ALLOW_DEMO_SEED` or `TEST_DATABASE_URL` in production.

5. Deploy. The first production build creates all tables.

## 4. First run

**Easiest (no terminal):** in Vercel → Settings → Environment Variables add `SEED_ON_DEPLOY` = `true` for Production, then redeploy. Every production build then runs the seed after migrations, using `DIRECT_URL` and `OWNER_PASSWORD` from Vercel. It is idempotent and never overwrites an existing password, so it can stay on (it also picks up new permissions in later releases).

**Or** run it once from your computer with the production strings (in a terminal, not committed):

```bash
DATABASE_URL="<Neon direct string>" OWNER_PASSWORD="<owner password>" npm run db:seed
```

This creates the roles and permissions and the owner account. It does not create demo data.
Then sign in at `https://<your-app>.vercel.app/login` with the owner email, open **Your account** and turn on **two-step sign-in**. Save the recovery codes.

Re-run `npm run db:seed` after any release that adds permissions (the PR description says when). It is safe to run repeatedly.

## 5. Scheduler

- **Daily jobs** (summaries, overdue tasks, targets, commissions waiting): `vercel.json` calls `/api/cron/automation` daily at 04:00 UTC (06:00 in Johannesburg). Vercel sends `Authorization: Bearer $CRON_SECRET` automatically.
- **15-minute jobs** (follow-up reminders, missing appointment outcomes): add two repository secrets in GitHub → Settings → Secrets → Actions: `APP_URL` (`https://<your-app>.vercel.app`, no trailing slash) and `CRON_SECRET` (same value). The included workflow then runs every 15 minutes.
- Runs are idempotent: calling the endpoint twice never sends duplicate notifications.

## 6. Custom domain (optional)

Vercel → Project → Settings → Domains. HTTPS is automatic. HSTS is already sent by the app.

## 7. Backups

- Neon keeps a restore window (length depends on the plan). Restoring creates a branch at a past point in time.
- Also take your own weekly export, kept off Neon:

```bash
pg_dump "<Neon direct string>" --format=custom --file="vsales-$(date +%F).dump"
```

Restore into a fresh database with `pg_restore --no-owner --dbname "<target>" vsales-YYYY-MM-DD.dump`.
Test a restore once before launch.

## 8. Monitoring

- **Health**: `GET /api/health` returns `{"status":"ok"}` (503 when the database is unreachable). Point a free uptime checker at it.
- **Errors**: System → **Error Log** lists server errors grouped with counts (pages, actions, API, automation jobs). Nothing is sent to an outside service. Query strings, headers and form data are never stored.
- **Audit**: System → Audit Log records sign-ins, two-step changes, money operations and account changes.
- **Vercel logs**: Project → Logs, for anything before the app starts (build errors, crashes).

## 9. Security settings already in place

- Every page sends a per-request nonce **Content-Security-Policy** (no inline or third-party scripts), plus HSTS, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy and a permissions policy.
- Passwords: bcrypt, 12+ characters, lockout after repeated failures, rate-limited sign-in.
- Two-step sign-in (TOTP authenticator apps) with one-time recovery codes; admins can reset it for staff who lost their phone (audited, owner excluded).
- Sessions: HTTP-only, `Secure`, `SameSite=Lax` cookies, hashed in the database, 12-hour lifetime.
- Permissions are checked on the server for every page, action and API call.
- API keys and the cron secret are stored only as hashes / env vars.

## 10. Go-live checklist

- [ ] Vercel plan matches use (Pro for commercial use)
- [ ] All environment variables set for Production; `INTEGRATION_ENCRYPTION_KEY` saved in a password manager
- [ ] Production build succeeded and `/api/health` says ok
- [ ] `npm run db:seed` run once; owner can sign in
- [ ] Owner has two-step sign-in on; recovery codes stored safely
- [ ] Staff accounts created under System → Users & Access, each told to turn on two-step sign-in
- [ ] GitHub secrets `APP_URL` and `CRON_SECRET` added; first scheduler run green in GitHub Actions
- [ ] Automation Centre shows recent runs
- [ ] Uptime check on `/api/health`
- [ ] A `pg_dump` backup taken and a test restore done
- [ ] Demo data **not** present (no `@demo.vsales.test` users)
