"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { DUMMY_HASH, verifyPassword } from "@/lib/auth/password";
import { isLocked, nextLockState } from "@/lib/auth/lockout";
import { createSession, destroySession, getSessionUser, requestMeta } from "@/lib/auth/session";
import { checkRateLimit } from "@/lib/rate-limit";

const LoginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  password: z.string().min(1).max(128),
});

export interface LoginState {
  error?: string;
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

  await db.user.update({
    where: { id: user.id },
    data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
  });
  await createSession(user.id);
  await audit({ actorId: user.id, action: "auth.login", entityType: "User", entityId: user.id, ipAddress: ip });

  const role = await db.role.findUnique({ where: { id: user.roleId }, select: { key: true } });
  redirect(role?.key === "CLIENT" ? "/portal" : "/");
}

export async function logoutAction() {
  const user = await getSessionUser();
  await destroySession();
  if (user) await audit({ actorId: user.id, action: "auth.logout", entityType: "User", entityId: user.id });
  redirect("/login");
}
