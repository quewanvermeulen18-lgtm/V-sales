# Sandbox

A sandbox is a throwaway copy of the Command Center with its **own database** full
of fictional demo data, so you can click through every role safely. Nothing in a
sandbox touches real data, and nothing real should ever be entered into one.

## Option A — GitHub Codespaces (recommended, nothing to install)

1. Open **[Create codespace](https://codespaces.new/quewanvermeulen18-lgtm/V-sales?quickstart=1)**
   (until PR #1 is merged, pick branch `claude/project-thread-fkhlpm` on that page).
2. Wait for setup (first time takes a few minutes): it installs packages, starts a
   private PostgreSQL database, creates the tables, and loads the demo agency.
3. The app starts automatically and opens in a browser tab ("Command Center", port 3000).
   If it doesn't, open the **Ports** tab and click the globe icon next to port 3000.

Codespaces are private to your GitHub account. Personal accounts get a free monthly
allowance ([GitHub billing docs](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces));
stop the codespace when you're done so it doesn't use your hours
(github.com/codespaces → ⋯ → Stop). Deleting the codespace deletes the sandbox data.

## Sandbox logins

| Role | Email | Password |
|---|---|---|
| Founder | founder@sandbox.test | `SandboxFounder!2026` |
| Administrator | ava.admin@demo.vsales.test | `DemoPassw0rd!2026` |
| Sales manager | marcus.reed@demo.vsales.test | `DemoPassw0rd!2026` |
| Appointment setter | sipho.ndlovu@demo.vsales.test | `DemoPassw0rd!2026` |
| Sales closer | grace.mokoena@demo.vsales.test | `DemoPassw0rd!2026` |
| Operations | nadia.petersen@demo.vsales.test | `DemoPassw0rd!2026` |
| Client (Demo Apex Coaching) | client@demo.vsales.test | `DemoPassw0rd!2026` |

These passwords are public by design. They exist only in sandboxes.

## What to try

- Sign in as each role and compare the Command Center: the founder sees the whole
  agency, the manager sees the team, the setter sees only their own records, the
  client lands on the Client Portal and can't open internal pages.
- Switch the period (today / week / month / quarter / year / all time).
- Executive Office → Users & Access: create a user, disable one, then check the Audit Log.
- Enter a wrong password 5 times to see the account lockout.
- Collapse the sidebar, or open it on a phone-sized window.

## Reset the sandbox

In the codespace terminal:

```bash
npx prisma migrate reset --force --skip-seed && npm run sandbox:setup
```

This wipes **only the sandbox database** inside the codespace.

## Option B — Hosted sandbox URL (shareable)

For a permanent link you can share, deploy a second Vercel project from this repo
pointing at a **separate** free Neon/Supabase database (never the production one):

- Environment variables: everything in `.env.example`, plus `ALLOW_DEMO_SEED=true`
  and sandbox founder credentials.
- Build command: `npm run sandbox:setup && npm run build`.

`ALLOW_DEMO_SEED=true` is the only way demo data can be loaded on a production
build. Never set it on the real deployment.
