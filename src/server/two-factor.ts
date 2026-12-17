import "server-only";
import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { hashSessionToken } from "@/lib/auth/tokens";
import { consumeRecoveryCode, timeStep, verifyTotp } from "@/lib/auth/totp";

export const CHALLENGE_COOKIE = "vs_2fa";
export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const CHALLENGE_MAX_ATTEMPTS = 5;

/** After a correct password: a short-lived, single-use ticket for the second step. */
export async function createLoginChallenge(userId: string, now = new Date()) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + CHALLENGE_TTL_MS);
  // One open challenge per user; older ones are dropped.
  await db.$transaction([
    db.loginChallenge.deleteMany({ where: { userId } }),
    db.loginChallenge.create({ data: { tokenHash: hashSessionToken(token), userId, expiresAt } }),
  ]);
  return { token, expiresAt };
}

export type ChallengeResult =
  | { ok: true; userId: string; method: "totp" | "recovery"; recoveryLeft?: number }
  | { ok: false; reason: "expired" | "invalid_code" | "too_many_attempts" | "unavailable"; attemptsLeft?: number; userId?: string };

/**
 * Checks the second-step code for a challenge. Accepts a 6-digit authenticator
 * code (never the same 30-second code twice) or an unused recovery code.
 * The challenge is deleted on success, on expiry and after too many attempts.
 */
export async function verifyLoginChallenge(token: string, code: string, now = new Date()): Promise<ChallengeResult> {
  if (!token || token.length > 100) return { ok: false, reason: "expired" };
  const ch = await db.loginChallenge.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { select: { id: true, status: true, totpSecret: true, totpEnabledAt: true, totpLastStep: true, recoveryCodes: true } } },
  });
  if (!ch) return { ok: false, reason: "expired" };
  if (ch.expiresAt <= now || ch.attempts >= CHALLENGE_MAX_ATTEMPTS) {
    await db.loginChallenge.delete({ where: { id: ch.id } }).catch(() => {});
    return { ok: false, reason: ch.attempts >= CHALLENGE_MAX_ATTEMPTS ? "too_many_attempts" : "expired", userId: ch.userId };
  }
  const u = ch.user;
  if (u.status !== "ACTIVE" || !u.totpEnabledAt || !u.totpSecret) {
    await db.loginChallenge.delete({ where: { id: ch.id } }).catch(() => {});
    return { ok: false, reason: "unavailable", userId: u.id };
  }

  const trimmed = code.trim();
  if (/^\d{3}\s?\d{3}$/.test(trimmed)) {
    const step = verifyTotp(decryptSecret(u.totpSecret), trimmed, now, u.totpLastStep);
    if (step !== null) {
      // Conditional update guards against two requests racing with the same code.
      const claimed = await db.user.updateMany({
        where: { id: u.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] },
        data: { totpLastStep: step },
      });
      if (claimed.count === 1) {
        await db.loginChallenge.delete({ where: { id: ch.id } }).catch(() => {});
        return { ok: true, userId: u.id, method: "totp" };
      }
    }
  } else {
    const remaining = consumeRecoveryCode(u.recoveryCodes, trimmed);
    if (remaining) {
      const claimed = await db.user.updateMany({
        where: { id: u.id, recoveryCodes: { equals: u.recoveryCodes } },
        data: { recoveryCodes: remaining },
      });
      if (claimed.count === 1) {
        await db.loginChallenge.delete({ where: { id: ch.id } }).catch(() => {});
        return { ok: true, userId: u.id, method: "recovery", recoveryLeft: remaining.length };
      }
    }
  }

  const updated = await db.loginChallenge.update({ where: { id: ch.id }, data: { attempts: { increment: 1 } } });
  const attemptsLeft = Math.max(0, CHALLENGE_MAX_ATTEMPTS - updated.attempts);
  if (attemptsLeft === 0) {
    await db.loginChallenge.delete({ where: { id: ch.id } }).catch(() => {});
    return { ok: false, reason: "too_many_attempts", userId: u.id };
  }
  return { ok: false, reason: "invalid_code", attemptsLeft, userId: u.id };
}

/** Confirms a code against a not-yet-enabled (or enabled) secret during setup/disable. */
export function checkCodeForSecret(encryptedSecret: string, code: string, lastStep: number | null, now = new Date()) {
  return verifyTotp(decryptSecret(encryptedSecret), code, now, lastStep);
}

export { timeStep };
