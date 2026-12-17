"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { EmployeePosition } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta } from "@/lib/auth/session";
import { hashPassword, validatePasswordStrength } from "@/lib/auth/password";
import { ROLE_KEYS, type RoleKey } from "@/lib/rbac/permissions";
import { canAssignRole } from "@/lib/rbac/role-hierarchy";
import { isOwnerEmail } from "@/lib/owner";

export interface ActionState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Record<string, string>;
}

const CreateUserSchema = z
  .object({
    name: z.string().trim().min(2, "Enter a name.").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email.").max(254),
    role: z.enum(ROLE_KEYS),
    password: z.string().max(128),
    phone: z.string().trim().max(40).optional().transform((v) => v || undefined),
    clientId: z.string().trim().optional().transform((v) => v || undefined),
    startDate: z.string().trim().optional().transform((v) => v || undefined),
  })
  .superRefine((v, ctx) => {
    const pw = validatePasswordStrength(v.password);
    if (pw) ctx.addIssue({ code: "custom", path: ["password"], message: pw });
    if (v.role === "CLIENT" && !v.clientId) ctx.addIssue({ code: "custom", path: ["clientId"], message: "Choose the client this login belongs to." });
    if (v.startDate && Number.isNaN(Date.parse(v.startDate))) ctx.addIssue({ code: "custom", path: ["startDate"], message: "Invalid date." });
  });

function fieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of err.issues) {
    const k = String(i.path[0] ?? "form");
    out[k] ??= i.message;
  }
  return out;
}

export async function createUserAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorize("users.manage");
    const parsed = CreateUserSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
    const v = parsed.data;

    if (!canAssignRole(actor.role, v.role)) {
      return { fieldErrors: { role: "Your role cannot create accounts with this role." } };
    }
    if (await db.user.findUnique({ where: { email: v.email }, select: { id: true } })) {
      return { fieldErrors: { email: "An account with this email already exists." } };
    }
    if (v.role === "CLIENT" && !(await db.client.findUnique({ where: { id: v.clientId! }, select: { id: true } }))) {
      return { fieldErrors: { clientId: "Client not found." } };
    }

    const role = await db.role.findUniqueOrThrow({ where: { key: v.role } });
    const passwordHash = await hashPassword(v.password);
    const { ip } = await requestMeta();
    const [firstName, ...rest] = v.name.split(/\s+/);

    await db.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email: v.email,
          name: v.name,
          passwordHash,
          roleId: role.id,
          clientId: v.role === "CLIENT" ? v.clientId : null,
        },
      });
      let employeeId: string | undefined;
      if (v.role !== "CLIENT") {
        const existing = await tx.employee.findUnique({ where: { email: v.email } });
        const employee = existing
          ? await tx.employee.update({ where: { id: existing.id }, data: { userId: user.id, position: v.role as EmployeePosition } })
          : await tx.employee.create({
              data: {
                userId: user.id,
                firstName: firstName!,
                lastName: rest.join(" "),
                email: v.email,
                phone: v.phone,
                position: v.role as EmployeePosition,
                status: "ACTIVE",
                startDate: v.startDate ? new Date(v.startDate) : new Date(),
              },
            });
        employeeId = employee.id;
      }
      await audit(
        {
          actorId: actor.id,
          action: "user.create",
          entityType: "User",
          entityId: user.id,
          after: { email: v.email, role: v.role, clientId: v.clientId ?? null, employeeId: employeeId ?? null },
          ipAddress: ip,
        },
        tx,
      );
    });

    revalidatePath("/settings/users");
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthorizationError) return { error: e.message };
    logServerError("action", "createUserAction", e);
    return { error: "Could not create the user. Please try again." };
  }
}

const StatusSchema = z.object({ userId: z.string().min(1).max(40), status: z.enum(["ACTIVE", "DISABLED"]) });

export async function setUserStatusAction(formData: FormData): Promise<void> {
  const actor = await authorize("users.manage");
  const { userId, status } = StatusSchema.parse(Object.fromEntries(formData));
  if (userId === actor.id) throw new AuthorizationError("You cannot change the status of your own account.");

  const target = await db.user.findUniqueOrThrow({ where: { id: userId }, include: { role: true } });
  if (!canAssignRole(actor.role, target.role.key as RoleKey)) {
    throw new AuthorizationError("Your role cannot manage this account.");
  }
  if (isOwnerEmail(target.email)) throw new AuthorizationError("The owner account cannot be disabled.");
  const { ip } = await requestMeta();
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { status } });
    // Disabling a user ends all their sessions immediately.
    if (status === "DISABLED") await tx.session.deleteMany({ where: { userId } });
    await audit(
      {
        actorId: actor.id,
        action: status === "DISABLED" ? "user.disable" : "user.enable",
        entityType: "User",
        entityId: userId,
        before: { status: target.status },
        after: { status },
        ipAddress: ip,
      },
      tx,
    );
  });
  revalidatePath("/settings/users");
}

const ResetSchema = z.object({ userId: z.string().min(1).max(40), password: z.string().max(128) });

/** Sets a new password for another user (e.g. when staff forget theirs). Ends all their sessions. */
export async function resetUserPasswordAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await authorize("users.manage");
    const parsed = ResetSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { error: "Invalid request." };
    const v = parsed.data;
    if (v.userId === actor.id) return { error: "Change your own password from your account page." };
    const weak = validatePasswordStrength(v.password);
    if (weak) return { fieldErrors: { password: weak } };
    const target = await db.user.findUnique({ where: { id: v.userId }, include: { role: true } });
    if (!target) return { error: "User not found." };
    if (!canAssignRole(actor.role, target.role.key as RoleKey)) return { error: "Your role cannot manage this account." };
    if (isOwnerEmail(target.email)) return { error: "Only the owner can change the owner's password." };
    const passwordHash = await hashPassword(v.password);
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.user.update({ where: { id: v.userId }, data: { passwordHash, failedLoginCount: 0, lockedUntil: null } });
      await tx.session.deleteMany({ where: { userId: v.userId } });
      await audit({ actorId: actor.id, action: "user.password_reset", entityType: "User", entityId: v.userId, ipAddress: ip }, tx);
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthorizationError) return { error: e.message };
    logServerError("action", "resetUserPasswordAction", e);
    return { error: "Could not reset the password. Please try again." };
  }
}

/** Turns off two-step sign-in for another user who lost their phone and recovery codes. Ends their sessions. */
export async function resetUserTwoFactorAction(formData: FormData): Promise<void> {
  const actor = await authorize("users.manage");
  const userId = String(formData.get("userId") ?? "");
  if (!userId || userId.length > 40) throw new AuthorizationError("Invalid request.");
  if (userId === actor.id) throw new AuthorizationError("Manage your own two-step sign-in from your account page.");
  const target = await db.user.findUnique({ where: { id: userId }, include: { role: true } });
  if (!target) throw new AuthorizationError("User not found.");
  if (!canAssignRole(actor.role, target.role.key as RoleKey)) throw new AuthorizationError("Your role cannot manage this account.");
  if (isOwnerEmail(target.email)) throw new AuthorizationError("Only the owner can change the owner's two-step sign-in.");
  const { ip } = await requestMeta();
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null, recoveryCodes: [] },
    });
    await tx.loginChallenge.deleteMany({ where: { userId } });
    await tx.session.deleteMany({ where: { userId } });
    await audit({ actorId: actor.id, action: "user.two_factor_reset", entityType: "User", entityId: userId, before: { enabled: !!target.totpEnabledAt }, ipAddress: ip }, tx);
  });
  revalidatePath("/settings/users");
}
