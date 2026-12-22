#!/usr/bin/env bash
# Build used by Vercel (package.json "vercel-build").
# 1. Resolves the database strings: DATABASE_URL / DIRECT_URL when valid, else the
#    variables Vercel's Neon integration adds (POSTGRES_PRISMA_URL,
#    DATABASE_URL_UNPOOLED, ...). See src/lib/db-url.ts.
# 2. Applies pending database migrations (additive, never resets data) over the
#    direct connection (Neon's pooled connection can't run migrations).
# 3. Runs the baseline seed (roles, permissions, owner account). It is idempotent
#    and never overwrites an existing password. Set SEED_ON_DEPLOY=false to skip.
#    A seed failure is reported but doesn't block the deploy.
# 4. Builds the app.
set -euo pipefail
npx prisma generate
eval "$(npx tsx scripts/resolve-db-env.ts)"
if [ "${VERCEL_ENV:-}" = "production" ] || [ "${RUN_MIGRATIONS:-}" = "true" ]; then
  if [ -z "${DIRECT_URL:-}" ]; then
    echo "No database connection string found. Connect a Neon database in Vercel → Storage." >&2
    exit 1
  fi
  DATABASE_URL="$DIRECT_URL" npx prisma migrate deploy
  if [ "${SEED_ON_DEPLOY:-true}" != "false" ]; then
    DATABASE_URL="$DIRECT_URL" npm run db:seed || echo "WARNING: seed failed (see above); the app is still deployed." >&2
  fi
else
  echo "Preview build: skipping migrations (set RUN_MIGRATIONS=true to run them)."
fi
npx next build
