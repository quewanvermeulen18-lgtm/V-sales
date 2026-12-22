/**
 * Picks the database connection string.
 *
 * DATABASE_URL wins when it is a valid Postgres URL. Otherwise (missing, empty,
 * pasted with quotes or a `psql` prefix, or scoped to the wrong environment) we
 * fall back to the variables Vercel's Neon integration sets automatically, so a
 * deploy works without any manual database settings.
 */
const POOLED = ["DATABASE_URL", "POSTGRES_PRISMA_URL", "POSTGRES_URL"] as const;
const DIRECT = ["DIRECT_URL", "DATABASE_URL_UNPOOLED", "POSTGRES_URL_NON_POOLING"] as const;

export function cleanDatabaseUrl(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let v = raw.trim();
  if (v.startsWith("psql ")) v = v.slice(5).trim();
  v = v.replace(/^['"]+|['"]+$/g, "").trim();
  return /^postgres(ql)?:\/\//.test(v) ? v : undefined;
}

function first(names: readonly string[], env: NodeJS.ProcessEnv): string | undefined {
  for (const n of names) {
    const v = cleanDatabaseUrl(env[n]);
    if (v) return v;
  }
  return undefined;
}

/** Pooled string for the running app. */
export function resolveDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return first(POOLED, env);
}

/** Direct (non-pooled) string for migrations and the seed. */
export function resolveDirectUrl(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return first(DIRECT, env) ?? resolveDatabaseUrl(env);
}
