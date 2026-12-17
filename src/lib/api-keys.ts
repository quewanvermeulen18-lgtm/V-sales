import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Scopes an integrations API key can hold. */
export const API_SCOPES = {
  "leads:write": "Create leads (e.g. from web forms, ad platforms, Zapier)",
  "leads:read": "Read leads",
  "deals:read": "Read sales",
  "reports:read": "Read agency summary figures",
} as const;
export type ApiScope = keyof typeof API_SCOPES;
export const API_SCOPE_KEYS = Object.keys(API_SCOPES) as ApiScope[];

export function isApiScope(s: string): s is ApiScope {
  return s in API_SCOPES;
}

const PREFIX = "vsk_";

/** A new key: shown to the person once; only its hash is stored. */
export function generateApiKey() {
  const key = PREFIX + randomBytes(32).toString("base64url");
  return { key, prefix: key.slice(0, PREFIX.length + 6), hash: hashApiKey(key) };
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

/** Key from "Authorization: Bearer <key>" or "X-Api-Key: <key>"; null if missing or malformed. */
export function readApiKey(headers: Headers): string | null {
  const auth = headers.get("authorization");
  const raw = auth?.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : headers.get("x-api-key")?.trim();
  if (!raw || !raw.startsWith(PREFIX) || raw.length > 100) return null;
  return raw;
}

/** Constant-time comparison for shared secrets (e.g. the cron secret). */
export function secretEquals(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
