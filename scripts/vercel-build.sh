#!/usr/bin/env bash
# Build used by Vercel (package.json "vercel-build").
# 1. Applies pending database migrations (additive, never resets data).
#    Neon's pooled connection can't run migrations, so DIRECT_URL (Neon's
#    direct, non-pooled connection string) is used when it is set.
# 2. Builds the app.
set -euo pipefail
npx prisma generate
if [ "${VERCEL_ENV:-}" = "production" ] || [ "${RUN_MIGRATIONS:-}" = "true" ]; then
  DATABASE_URL="${DIRECT_URL:-$DATABASE_URL}" npx prisma migrate deploy
else
  echo "Preview build: skipping migrations (set RUN_MIGRATIONS=true to run them)."
fi
npx next build
