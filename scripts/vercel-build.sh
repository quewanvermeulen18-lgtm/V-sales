#!/usr/bin/env bash
# Build used by Vercel (package.json "vercel-build").
# 1. Applies pending database migrations (additive, never resets data).
#    Neon's pooled connection can't run migrations, so DIRECT_URL (Neon's
#    direct, non-pooled connection string) is used when it is set.
# 2. Optionally runs the baseline seed (roles, permissions, owner account) when
#    SEED_ON_DEPLOY=true. The seed is idempotent and never overwrites an existing
#    password, so it is safe to leave on; it lets the owner account be created
#    without running anything on a computer.
# 3. Builds the app.
set -euo pipefail
npx prisma generate
if [ "${VERCEL_ENV:-}" = "production" ] || [ "${RUN_MIGRATIONS:-}" = "true" ]; then
  DATABASE_URL="${DIRECT_URL:-$DATABASE_URL}" npx prisma migrate deploy
  if [ "${SEED_ON_DEPLOY:-}" = "true" ]; then
    DATABASE_URL="${DIRECT_URL:-$DATABASE_URL}" npm run db:seed
  fi
else
  echo "Preview build: skipping migrations (set RUN_MIGRATIONS=true to run them)."
fi
npx next build
