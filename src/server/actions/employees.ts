"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta } from "@/lib/auth/session";
import { canAssignRole } from "@/lib/rbac/role-hierarchy";
import { isOwnerEmail } from "@/lib/owner";
import { optDate, optId, optText, reqDate, zodFieldErrors, type FormState } from "@/lib/forms";

const POSITIONS = ["FOUNDER", "ADMINISTRATOR", "SALES_MANAGER", "APPOINTMENT_SETTER", "SALES_CLOSER", "OPERATIONS"] as const;
const STATUSES = ["ONBOARDING", "ACTIVE", "ON_LEAVE", "TERMINATED"] as const;

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  if (typeof e === "object" && e && "code" in e && (e as { code: string }).code === "P2002") return { error: "That value is already in use." };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

/** Walks up the manager chain to make sure `managerId` does not report to `employeeId`. */
async function createsCycle(employeeId: string, managerId: string): Promise<boolean> {
  let current: string | null = managerId;
  for (let i = 0; current && i < 50; i++) {
    if (current === employeeId) return true;
    const row: { managerId: string | null } | null = await db.employee.findUnique({ where: { id: current }, select: { managerId: true } });
    current = row?.managerId ?? null;
  }
  return false;
}

const BaseSchema = z.object({
  firstName: z.string().trim().min(1, "Enter a first name.").max(80),
  lastName: optText(80),
  phone: optText(40),
  country: optText(2).refine((v) => v === null || /^[A-Za-z]{2}$/.test(v), "Use a 2-letter country code, e.g. ZA."),
  timezone: optText(64).refine((v) => {
    if (v === null) return true;
    try {
      new Intl.DateTimeFormat("en", { timeZone: v });
      return true;
    } catch {
      return false;
    }
  }, "Unknown timezone, e.g. Africa/Johannesburg."),
  managerId: optId,
  teamId: optId,
  startDate: reqDate,
});

export async function createEmployeeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await authorize("employees.manage");
    const parsed = BaseSchema.extend({
      email: z.string().trim().toLowerCase().email("Enter a valid email.").max(254),
      position: z.enum(POSITIONS),
    }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (!canAssignRole(actor.role, v.position)) return { fieldErrors: { position: "Your role cannot add employees in this position." } };
    if (await db.employee.findUnique({ where: { email: v.email }, select: { id: true } })) return { fieldErrors: { email: "An employee with this email already exists." } };
    if (v.managerId && !(await db.employee.count({ where: { id: v.managerId } }))) return { fieldErrors: { managerId: "Manager not found." } };
    if (v.teamId && !(await db.team.count({ where: { id: v.teamId } }))) return { fieldErrors: { teamId: "Team not found." } };
    const { ip } = await requestMeta();
    const e = await db.$transaction(async (tx) => {
      const e = await tx.employee.create({
        data: {
          firstName: v.firstName,
          lastName: v.lastName ?? "",
          email: v.email,
          phone: v.phone,
          position: v.position,
          status: "ONBOARDING",
          startDate: v.startDate,
          country: v.country?.toUpperCase() ?? null,
          timezone: v.timezone,
          managerId: v.managerId,
          teamId: v.teamId,
        },
      });
      await audit({ actorId: actor.id, action: "employee.create", entityType: "Employee", entityId: e.id, after: { email: v.email, position: v.position, teamId: v.teamId, managerId: v.managerId }, ipAddress: ip }, tx);
      return e;
    });
    revalidatePath("/sales");
    return { ok: true, redirectTo: `/sales/employees/${e.id}` };
  } catch (e) {
    return fail(e, "createEmployeeAction");
  }
}

export async function updateEmployeeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await authorize("employees.manage");
    const parsed = BaseSchema.extend({
      id: z.string().min(1).max(40),
      position: z.enum(POSITIONS).optional(),
      status: z.enum(STATUSES),
      endDate: optDate,
    }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await db.employee.findUnique({ where: { id: v.id }, include: { user: { select: { id: true, email: true } } } });
    if (!before) return { error: "Employee not found." };
    if (!canAssignRole(actor.role, before.position)) return { error: "Your role cannot edit this employee." };
    const isOwner = isOwnerEmail(before.email) || (before.user && isOwnerEmail(before.user.email));
    if (isOwner && before.userId !== actor.id && v.status !== before.status) return { fieldErrors: { status: "Only the owner can change the owner's status." } };
    if (isOwner && v.status === "TERMINATED") return { fieldErrors: { status: "The owner account cannot be terminated." } };
    if (before.userId === actor.id && v.status === "TERMINATED") return { fieldErrors: { status: "You cannot terminate yourself." } };

    // A linked login's role defines the position; change it in Users & Access instead.
    let position = before.position;
    if (!before.userId && v.position && v.position !== before.position) {
      if (!canAssignRole(actor.role, v.position)) return { fieldErrors: { position: "Your role cannot assign this position." } };
      position = v.position;
    }
    if (v.managerId) {
      if (v.managerId === v.id) return { fieldErrors: { managerId: "An employee cannot manage themselves." } };
      if (!(await db.employee.count({ where: { id: v.managerId } }))) return { fieldErrors: { managerId: "Manager not found." } };
      if (await createsCycle(v.id, v.managerId)) return { fieldErrors: { managerId: "This would create a reporting loop." } };
    }
    if (v.teamId && !(await db.team.count({ where: { id: v.teamId } }))) return { fieldErrors: { teamId: "Team not found." } };
    if (v.endDate && v.endDate < v.startDate) return { fieldErrors: { endDate: "End date is before the start date." } };
    const endDate = v.status === "TERMINATED" ? (v.endDate ?? new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z")) : v.endDate;

    const data = {
      firstName: v.firstName,
      lastName: v.lastName ?? "",
      phone: v.phone,
      country: v.country?.toUpperCase() ?? null,
      timezone: v.timezone,
      managerId: v.managerId,
      teamId: v.teamId,
      startDate: v.startDate,
      endDate,
      status: v.status,
      position,
    };
    const terminating = v.status === "TERMINATED" && before.status !== "TERMINATED";
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.employee.update({ where: { id: v.id }, data });
      // Terminating someone also disables their login and ends their sessions.
      if (terminating && before.userId) {
        await tx.user.update({ where: { id: before.userId }, data: { status: "DISABLED" } });
        await tx.session.deleteMany({ where: { userId: before.userId } });
      }
      await audit(
        {
          actorId: actor.id,
          action: terminating ? "employee.terminate" : "employee.update",
          entityType: "Employee",
          entityId: v.id,
          before: { status: before.status, position: before.position, managerId: before.managerId, teamId: before.teamId, phone: before.phone },
          after: { status: v.status, position, managerId: v.managerId, teamId: v.teamId, phone: v.phone, loginDisabled: terminating && !!before.userId },
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath(`/sales/employees/${v.id}`);
    revalidatePath("/sales");
    return { ok: true, message: terminating && before.userId ? "Saved. Their login has been disabled." : "Employee saved." };
  } catch (e) {
    return fail(e, "updateEmployeeAction");
  }
}

const TeamSchema = z.object({
  name: z.string().trim().min(2, "Enter a team name.").max(80),
  description: optText(500),
  managerId: optId,
});

export async function saveTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const actor = await authorize("employees.manage");
    const parsed = TeamSchema.extend({ id: optId }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (v.managerId && !(await db.employee.count({ where: { id: v.managerId, status: { not: "TERMINATED" } } }))) return { fieldErrors: { managerId: "Manager not found." } };
    const clash = await db.team.findFirst({ where: { name: { equals: v.name, mode: "insensitive" }, ...(v.id ? { id: { not: v.id } } : {}) }, select: { id: true } });
    if (clash) return { fieldErrors: { name: "A team with this name already exists." } };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      if (v.id) {
        const before = await tx.team.findUnique({ where: { id: v.id } });
        if (!before) throw new AuthorizationError("Team not found.");
        await tx.team.update({ where: { id: v.id }, data: { name: v.name, description: v.description, managerId: v.managerId } });
        await audit({ actorId: actor.id, action: "team.update", entityType: "Team", entityId: v.id, before: { name: before.name, managerId: before.managerId }, after: { name: v.name, managerId: v.managerId }, ipAddress: ip }, tx);
      } else {
        const t = await tx.team.create({ data: { name: v.name, description: v.description, managerId: v.managerId } });
        await audit({ actorId: actor.id, action: "team.create", entityType: "Team", entityId: t.id, after: { name: v.name, managerId: v.managerId }, ipAddress: ip }, tx);
      }
    });
    revalidatePath("/sales");
    return { ok: true, message: v.id ? "Team saved." : "Team created." };
  } catch (e) {
    return fail(e, "saveTeamAction");
  }
}
