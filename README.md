# V Sales — Sales Agency Command Center

The central operating system for the V Sales agency: management, sales, clients,
employees, leads, campaigns, finances, commissions, analytics, AI and automation
in one platform.

**Status:** Phase 1 (Foundation) complete. See [PROJECT_STATUS.md](PROJECT_STATUS.md).

## Stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js 16 (App Router) + TypeScript | One codebase for UI and server; server components keep data and secrets on the server |
| Database | PostgreSQL 16 + Prisma 6 | Relational integrity, transactions for money, free hosting tiers (Neon / Supabase) |
| Auth | Own session auth (bcrypt + hashed DB sessions) | Full control over roles, lockout and audit; no per-seat auth vendor cost |
| UI | Tailwind CSS 4, lucide icons, Recharts | Lightweight, consistent design tokens |
| Validation | Zod | Every server action validates its input |
| Tests | Vitest (unit + real-Postgres integration) and Playwright smoke checks | |

Docs: [Architecture & security](docs/ARCHITECTURE.md) · [Database](docs/DATABASE.md) · [Metric definitions](docs/METRICS.md)

## Try it: sandbox

Open a private sandbox with demo data in one click: see [docs/SANDBOX.md](docs/SANDBOX.md)
([Create codespace](https://codespaces.new/quewanvermeulen18-lgtm/V-sales?quickstart=1)).

## Run locally

Requirements: Node 22+, PostgreSQL 14+.

```bash
cp .env.example .env            # fill DATABASE_URL, founder email/password, encryption key
npm install
npm run db:migrate              # create tables
npm run db:seed                 # roles, permissions and your founder account
npm run dev                     # http://localhost:3000
```

Optional, **development databases only**: `npm run db:seed:demo` fills an empty
database with a fictional agency (demo logins use `@demo.vsales.test`). It refuses
to run in production or on a database that already has leads.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js dev server / production build / production server |
| `npm run lint` / `typecheck` | ESLint / TypeScript |
| `npm test` | Unit tests. Set `TEST_DATABASE_URL` to a disposable DB to also run database integration tests |
| `npm run db:migrate` | Create & apply a migration in development |
| `npm run db:deploy` | Apply migrations in production |
| `npm run db:seed` | Idempotent: sync roles/permissions, create first founder |
| `npm run db:seed:demo` | Demo data for an empty dev database |
| `npm run sandbox:setup` | Migrate + seed + demo data (if empty). Requires `ALLOW_DEMO_SEED=true`; sandbox databases only |

## Deploy (free / low-cost path)

1. Create a Postgres database on **Neon** or **Supabase** (free tier) and copy its connection string.
2. Import this repo into **Vercel**. Set environment variables from `.env.example`
   (`DATABASE_URL`, `INTEGRATION_ENCRYPTION_KEY`, `AGENCY_TIMEZONE`, `BASE_CURRENCY`).
3. Build command: `npx prisma migrate deploy && npm run build`.
4. Run `npm run db:seed` once against the production database with `OWNER_PASSWORD` set. This creates
   the owner account (quewanvermeulen18@gmail.com, Founder, full access). `SEED_FOUNDER_*` is optional;
   if used,
   sign in, change the password, then remove `SEED_FOUNDER_PASSWORD` from the environment.

Any Node host (Railway, Render, Fly.io, a VPS with Docker) works the same way.
