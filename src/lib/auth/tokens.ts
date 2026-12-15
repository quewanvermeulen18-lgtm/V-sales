import { createHash, randomBytes } from "node:crypto";

export const SESSION_COOKIE = "vs_session";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours
export const SESSION_RENEW_THRESHOLD_MS = 1000 * 60 * 60 * 2; // extend when <2h left

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
