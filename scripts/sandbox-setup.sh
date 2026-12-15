#!/usr/bin/env bash
# Prepares a sandbox database: schema, roles, founder, and demo data (only if empty).
set -euo pipefail
if [ "${ALLOW_DEMO_SEED:-}" != "true" ]; then
  echo "Refusing: sandbox setup requires ALLOW_DEMO_SEED=true (never set this on production)." >&2
  exit 1
fi
# The database container may still be starting: retry for up to ~60s.
for i in $(seq 1 30); do
  if npx prisma migrate deploy; then break; fi
  if [ "$i" = 30 ]; then echo "Database not reachable." >&2; exit 1; fi
  echo "Waiting for database… ($i)"; sleep 2
done
npm run db:seed
npx tsx prisma/seed-demo.ts --if-empty
echo
echo "Sandbox ready. Founder login: ${SEED_FOUNDER_EMAIL:-see SEED_FOUNDER_EMAIL}"
echo "Demo staff and client logins: see docs/SANDBOX.md"
