"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSessionUser, requestMeta } from "@/lib/auth/session";
import { hashPassword, validatePasswordStrength, verifyPassword } from "@/lib/auth/password";
import { zodFieldErrors, type FormState } from "@/lib/forms";
import { revalidatePath } from "next/cache";
import { encryptSecret } from "@/lib/crypto";
import { consumeRecoveryCode, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode } from "@/lib/auth/totp";
import { checkCodeForSecret } from "@/server/two-factor";

const Schema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(128),
    newPassword: z.string().max(128),
    confirmPassword: z.string().max(128),
  })
  .superRefine((v, ctx) => {
    const weak = validatePasswordStrength(v.newPassword);
    if (weak) ctx.addIssue({ code: "custom", path: ["newPassword"], message: weak });
    if (v.newPassword !== v.confirmPassword) ctx.addIssue({ code: "custom", path: ["confirmPassword"], message: "The passwords do not match." });
    if (v.newPassword && v.newPassword === v.currentPassword) ctx.addIssue({ code: "custom", path: ["newPassword"], message: "Choose a password different from the current one." });
  });

/** Changes the signed-in user's own password and signs out their other sessions. */
export async function changePasswordAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getSessionUser();
  if (!user) return { error: "Not signed in." };
  const parsed = Schema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  const v = parsed.data;
  const row = await db.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
  const { ip } = await requestMeta();
  if (!row || !(await verifyPassword(v.currentPassword, row.passwordHash))) {
    await audit({ actorId: user.id, action: "auth.password_change_failed", entityType: "User", entityId: user.id, ipAddress: ip });
    return { fieldErrors: { currentPassword: "Your current password is not correct." } };
  }
  const passwordHash = await hashPassword(v.newPassword);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null } });
    const ended = await tx.session.deleteMany({ where: { userId: user.id, id: { not: user.sessionId } } });
    await audit({ actorId: user.id, action: "auth.password_changed", entityType: "User", entityId: user.id, after: { otherSessionsEnded: ended.count }, ipAddress: ip }, tx);
  });
  return { ok: true, message: "Password changed. You stay signed in here; other devices were signed out." };
}

const CodeSchema = z.object({ code: z.string().trim().regex(/^\d{3}\s?\d{3}$/, "Enter the 6-digit code from your app.") });

function recoveryBlock(codes: string[]) {
  return codes.join("\n");
}

/** Step 1 of setup: creates a new (not yet active) authenticator secret. */
export async function startTwoFactorSetupAction(): Promise<void> {
  const user = await getSessionUser();
  if (!user) return;
  const row = await db.user.findUnique({ where: { id: user.id }, select: { totpEnabledAt: true } });
  if (!row || row.totpEnabledAt) return; // never overwrite an active secret
  await db.user.update({ where: { id: user.id }, data: { totpSecret: encryptSecret(generateTotpSecret()), totpLastStep: null } });
  revalidatePath("/account");
}

/** Cancels a setup that was started but not confirmed. */
export async function cancelTwoFactorSetupAction(): Promise<void> {
  const user = await getSessionUser();
  if (!user) return;
  await db.user.updateMany({ where: { id: user.id, totpEnabledAt: null }, data: { totpSecret: null } });
  revalidatePath("/account");
}

/** Step 2 of setup: a correct code turns two-step sign-in on and returns recovery codes once. */
export async function confirmTwoFactorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getSessionUser();
  if (!user) return { error: "Not signed in." };
  const parsed = CodeSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  const row = await db.user.findUnique({ where: { id: user.id }, select: { totpSecret: true, totpEnabledAt: true } });
  if (!row?.totpSecret) return { error: "Start the setup again." };
  if (row.totpEnabledAt) return { error: "Two-step sign-in is already on." };
  const step = checkCodeForSecret(row.totpSecret, parsed.data.code, null);
  if (step === null) return { fieldErrors: { code: "That code didn't match. Check your phone's clock and try the newest code." } };
  const codes = generateRecoveryCodes();
  const { ip } = await requestMeta();
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: { totpEnabledAt: new Date(), totpLastStep: step, recoveryCodes: codes.map(hashRecoveryCode) },
    });
    await audit({ actorId: user.id, action: "auth.two_factor_enabled", entityType: "User", entityId: user.id, ipAddress: ip }, tx);
  });
  // No revalidate here: the form must stay on screen so the codes can be saved.
  return {
    ok: true,
    message: "Two-step sign-in is on. Save these recovery codes somewhere safe now: each works once, and they won't be shown again.",
    secret: recoveryBlock(codes),
  };
}

const DisableSchema = z.object({
  password: z.string().min(1, "Enter your password.").max(128),
  code: z.string().trim().min(6, "Enter a code from your app or a recovery code.").max(20),
});

async function checkPasswordAndCode(userId: string, password: string, code: string) {
  const row = await db.user.findUnique({
    where: { id: userId },
    select: { passwordHash: true, totpSecret: true, totpEnabledAt: true, totpLastStep: true, recoveryCodes: true },
  });
  if (!row || !row.totpEnabledAt || !row.totpSecret) return { kind: "error", error: "Two-step sign-in is not on." } as const;
  if (!(await verifyPassword(password, row.passwordHash))) return { kind: "field", field: "password", message: "Your password is not correct." } as const;
  const step = checkCodeForSecret(row.totpSecret, code, row.totpLastStep);
  if (step !== null) return { kind: "ok", step, recoveryCodes: row.recoveryCodes } as const;
  const left = consumeRecoveryCode(row.recoveryCodes, code);
  if (left) return { kind: "ok", step: row.totpLastStep, recoveryCodes: left } as const;
  return { kind: "field", field: "code", message: "That code didn't match." } as const;
}

/** Turns two-step sign-in off (needs the password and a current code). */
export async function disableTwoFactorAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getSessionUser();
  if (!user) return { error: "Not signed in." };
  const parsed = DisableSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  const { ip } = await requestMeta();
  const check = await checkPasswordAndCode(user.id, parsed.data.password, parsed.data.code);
  if (check.kind === "error") return { error: check.error };
  if (check.kind === "field") {
    await audit({ actorId: user.id, action: "auth.two_factor_disable_failed", entityType: "User", entityId: user.id, ipAddress: ip });
    return { fieldErrors: { [check.field]: check.message } };
  }
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null, recoveryCodes: [] } });
    await audit({ actorId: user.id, action: "auth.two_factor_disabled", entityType: "User", entityId: user.id, ipAddress: ip }, tx);
  });
  revalidatePath("/account");
  return { ok: true, message: "Two-step sign-in is off." };
}

/** Replaces all recovery codes (needs the password and a current code). */
export async function regenerateRecoveryCodesAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const user = await getSessionUser();
  if (!user) return { error: "Not signed in." };
  const parsed = DisableSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  const check = await checkPasswordAndCode(user.id, parsed.data.password, parsed.data.code);
  if (check.kind === "error") return { error: check.error };
  if (check.kind === "field") return { fieldErrors: { [check.field]: check.message } };
  const codes = generateRecoveryCodes();
  const { ip } = await requestMeta();
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { recoveryCodes: codes.map(hashRecoveryCode), totpLastStep: check.step } });
    await audit({ actorId: user.id, action: "auth.recovery_codes_regenerated", entityType: "User", entityId: user.id, ipAddress: ip }, tx);
  });
  return { ok: true, message: "New recovery codes. The old ones no longer work. Save these now.", secret: recoveryBlock(codes) };
}
