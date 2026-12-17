import "server-only";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { hashApiKey, readApiKey, type ApiScope } from "@/lib/api-keys";

/** Requests per minute per key. */
export const API_RATE_LIMIT = 120;

export function apiError(status: number, error: string, extra?: Record<string, unknown>) {
  return Response.json({ error, ...extra }, { status, headers: { "Cache-Control": "no-store" } });
}

export type ApiCaller = { keyId: string; name: string; scopes: string[] };

/**
 * Authenticates an integrations API request. Returns the caller, or a
 * Response to send back (401 bad key, 403 missing scope, 429 rate limited).
 */
export async function authenticateApi(request: Request, scope: ApiScope): Promise<ApiCaller | Response> {
  const key = readApiKey(request.headers);
  if (!key) return apiError(401, "Missing or malformed API key. Send it as: Authorization: Bearer vsk_...");
  const row = await db.apiKey.findUnique({ where: { keyHash: hashApiKey(key) }, select: { id: true, name: true, scopes: true, revokedAt: true, expiresAt: true, lastUsedAt: true } });
  const now = new Date();
  if (!row || row.revokedAt || (row.expiresAt && row.expiresAt <= now)) return apiError(401, "Invalid, revoked or expired API key.");
  if (!checkRateLimit(`api:${row.id}`, API_RATE_LIMIT, 60_000)) return apiError(429, "Too many requests. Limit is 120 per minute per key.");
  if (!row.scopes.includes(scope)) return apiError(403, `This key lacks the "${scope}" scope.`);
  if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) await db.apiKey.update({ where: { id: row.id }, data: { lastUsedAt: now } });
  return { keyId: row.id, name: row.name, scopes: row.scopes };
}

export function clampLimit(v: string | null, def = 50, max = 100): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : def;
}

export function parseSince(v: string | null): Date | null | "invalid" {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "invalid" : d;
}
