"use server";

import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { DUMMY_HASH, verifyPassword } from "@/lib/auth/password";
import { isLocked, nextLockState } from "@/lib/auth/lockout";
import { createSession, destroySession, getSessionUser, requestMeta } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/rate-limit";
import { CHALLENGE_COOKIE, createLoginChallenge, verifyLoginChallenge } from "@/server/two-factor";

const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

export interface LoginState {
  error?: string;
  /** the second step is gone; show a link back to the password step */
  restart?: boolean;
}

const GENERIC_ERROR = "Invalid email or password.";

export async function loginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const parsed = LoginSchema.safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: GENERIC_ERROR };
  const { email, password } = parsed.data;
  const { ip } = await requestMeta();

  if (!checkRateLimit(`login:${ip ?? "unknown"}`, 20, 15 * 60 * 1000)) {
    return { error: "Too many sign-in attempts. Try again in a few minutes." };
  }

  const user = await db.user.findUnique({ where: { email } });
  const now = new Date();

  if (!user) {
    await verifyPassword(password, DUMMY_HASH); // constant-ish timing
    await audit({ action: "auth.login_failed", after: { email, reason: "unknown_email" }, ipAddress: ip });
    return { error: GENERIC_ERROR };
  }
  if (isLocked(user.lockedUntil, now)) {
    await audit({ actorId: user.id, action: "auth.login_blocked", entityType: "User", entityId: user.id, ipAddress: ip });
    return { error: "This account is temporarily locked after repeated failed sign-ins. Try again later." };
  }

  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok || user.status !== "ACTIVE") {
    if (!ok) {
      const next = nextLockState(user.failedLoginCount, now);
      await db.user.update({ where: { id: user.id }, data: next });
    }
    await audit({
      actorId: user.id,
      action: "auth.login_failed",
      entityType: "User",
      entityId: user.id,
      after: { reason: ok ? "disabled" : "bad_password" },
      ipAddress: ip,
    });
    return { error: GENERIC_ERROR };
  }

  if (user.totpEnabledAt) {
    // Password is right; the session is only created after the second step.
    await db.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    const { token, expiresAt } = await createLoginChallenge(user.id, now);
    (await cookies()).set(CHALLENGE_COOKIE, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/login",
      expires: expiresAt,
    });
    await audit({ actorId: user.id, action: "auth.second_factor_required", entityType: "User", entityId: user.id, ipAddress: ip });
    redirect("/login/verify");
  }

  return completeLogin(user.id, user.roleId, ip, now);
}

async function completeLogin(userId: string, roleId: string, ip: string | null, now: Date, extra?: { secondFactor: string }): Promise<never> {
  await db.user.update({
    where: { id: userId },
    data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
  });
  await createSession(userId);
  await audit({ actorId: userId, action: "auth.login", entityType: "User", entityId: userId, after: extra, ipAddress: ip });

  const role = await db.role.findUnique({ where: { id: roleId }, select: { key: true } });
  redirect(role?.key === "CLIENT" ? "/portal" : "/");
}

const VerifySchema = z.object({ code: z.string().trim().min(6).max(20) });

/** Second sign-in step: authenticator code or one-time recovery code. */
export async function verifyLoginAction(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const store = await cookies();
  const token = store.get(CHALLENGE_COOKIE)?.value ?? "";
  const { ip } = await requestMeta();
  if (!checkRateLimit(`login2fa:${ip ?? "unknown"}`, 30, 15 * 60 * 1000)) {
    return { error: "Too many attempts. Try again in a few minutes." };
  }
  const parsed = VerifySchema.safeParse({ code: formData.get("code") });
  if (!parsed.success) return { error: "Enter the 6-digit code from your authenticator app, or a recovery code." };

  const now = new Date();
  const result = await verifyLoginChallenge(token, parsed.data.code, now);
  if (!result.ok) {
    if (result.userId) {
      await audit({ actorId: result.userId, action: "auth.second_factor_failed", entityType: "User", entityId: result.userId, after: { reason: result.reason }, ipAddress: ip });
    }
    if (result.reason === "invalid_code") {
      return { error: `That code didn't work. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "try" : "tries"} left.` };
    }
    store.delete({ name: CHALLENGE_COOKIE, path: "/login" });
    return {
      error: result.reason === "too_many_attempts"
        ? "Too many wrong codes. Sign in with your password again."
        : "This sign-in step has expired. Sign in with your password again.",
      restart: true,
    };
  }
  store.delete({ name: CHALLENGE_COOKIE, path: "/login" });
  const user = await db.user.findUniqueOrThrow({ where: { id: result.userId }, select: { roleId: true } });
  if (result.method === "recovery") {
    await audit({ actorId: result.userId, action: "auth.recovery_code_used", entityType: "User", entityId: result.userId, after: { left: result.recoveryLeft }, ipAddress: ip });
  }
  return completeLogin(result.userId, user.roleId, ip, now, { secondFactor: result.method });
}

export async function logoutAction() {
  const user = await getSessionUser();
  await destroySession();
  if (user) await audit({ actorId: user.id, action: "auth.logout", entityType: "User", entityId: user.id });
  redirect("/login");
}
