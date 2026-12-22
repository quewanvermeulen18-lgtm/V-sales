// Prints shell `export` lines with the resolved database strings (used by vercel-build.sh).
import { resolveDatabaseUrl, resolveDirectUrl } from "../src/lib/db-url";

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const pooled = resolveDatabaseUrl();
const direct = resolveDirectUrl();
if (pooled) console.log(`export DATABASE_URL=${q(pooled)}`);
if (direct) console.log(`export DIRECT_URL=${q(direct)}`);
