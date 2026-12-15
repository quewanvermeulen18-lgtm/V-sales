"use server";

import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getSessionUser, requestMeta } from "@/lib/auth/session";
import { hashPassword, validatePasswordStrength, verifyPassword } from "@/lib/auth/password";
import { zodFieldErrors, type FormState } from "@/lib/forms";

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
