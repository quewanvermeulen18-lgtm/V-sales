"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { campaignWhere, employeeWhere } from "@/lib/rbac/scope-rules";
import { optId, reqDate, zodFieldErrors, type FormState } from "@/lib/forms";
import { TARGET_METRICS, TARGET_PERIODS, targetPeriodEnd } from "@/lib/sales-ops";
import { targetVisibility } from "@/server/targets";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

const TargetSchema = z
  .object({
    scope: z.enum(["agency", "employee", "team", "campaign"]),
    employeeId: optId,
    teamId: optId,
    campaignId: optId,
    metric: z.enum(TARGET_METRICS),
    period: z.enum(TARGET_PERIODS),
    periodStart: reqDate,
    targetValue: z
      .string()
      .trim()
      .transform((v) => v.replace(/[,\s]/g, ""))
      .refine((v) => /^\d{1,12}(\.\d{1,2})?$/.test(v) && Number(v) > 0, "Enter a target above 0."),
  })
  .refine((v) => v.scope !== "employee" || v.employeeId, { path: ["employeeId"], message: "Choose a person." })
  .refine((v) => v.scope !== "team" || v.teamId, { path: ["teamId"], message: "Choose a team." })
  .refine((v) => v.scope !== "campaign" || v.campaignId, { path: ["campaignId"], message: "Choose a campaign." })
  .refine((v) => v.metric === "REVENUE" || Number.isInteger(Number(v.targetValue)), { path: ["targetValue"], message: "Use a whole number for counts." });

export async function createTargetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("employees.manage");
    // The form sends one "subject" picker: "agency", "employee:<id>", "team:<id>" or "campaign:<id>".
    const raw = Object.fromEntries(formData) as Record<string, string>;
    const [kind, subjectId] = String(raw.subject ?? "").split(":");
    const parsed = TargetSchema.safeParse({ ...raw, scope: kind, [`${kind}Id`]: subjectId ?? "" });
    if (!parsed.success) {
      const errors = zodFieldErrors(parsed.error);
      for (const k of ["scope", "employeeId", "teamId", "campaignId"]) if (errors[k]) errors.subject ??= k === "scope" ? "Choose who the target is for." : errors[k]!;
      return { fieldErrors: errors };
    }
    const v = parsed.data;
    const ctx = await getScopeContext(user);
    // Each target belongs to exactly one subject (or none = agency), matching the Target_single_scope CHECK.
    const subject = {
      employeeId: v.scope === "employee" ? v.employeeId : null,
      teamId: v.scope === "team" ? v.teamId : null,
      campaignId: v.scope === "campaign" ? v.campaignId : null,
    };
    if (subject.employeeId && !(await db.employee.count({ where: { AND: [employeeWhere(ctx), { id: subject.employeeId, status: { not: "TERMINATED" } }] } })))
      return { fieldErrors: { subject: "Person not found or outside your access." } };
    if (subject.teamId) {
      const ok = ctx.scope === "ALL" ? await db.team.count({ where: { id: subject.teamId } }) : await db.team.count({ where: { id: subject.teamId, managerId: ctx.employeeId ?? "__none__" } });
      if (!ok) return { fieldErrors: { subject: "Team not found or not managed by you." } };
    }
    if (subject.campaignId && !(await db.campaign.count({ where: { AND: [campaignWhere(ctx), { id: subject.campaignId }] } })))
      return { fieldErrors: { subject: "Campaign not found or outside your access." } };
    if (v.scope === "agency" && ctx.scope !== "ALL") return { fieldErrors: { subject: "Only agency-wide access can set agency targets." } };
    const periodStart = v.periodStart!;
    const periodEnd = targetPeriodEnd(v.period, periodStart);
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      const t = await tx.target.create({ data: { ...subject, metric: v.metric, period: v.period, periodStart, periodEnd, targetValue: v.targetValue } });
      await audit(
        { actorId: user.id, action: "target.create", entityType: "Target", entityId: t.id, after: { ...subject, metric: v.metric, period: v.period, periodStart: periodStart.toISOString().slice(0, 10), periodEnd: periodEnd.toISOString().slice(0, 10), targetValue: v.targetValue }, ipAddress: ip },
        tx,
      );
    });
    revalidatePath("/targets");
    return { ok: true, message: "Target added." };
  } catch (e) {
    return fail(e, "createTargetAction");
  }
}

export async function deleteTargetAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("employees.manage");
    const id = String(formData.get("id") ?? "").slice(0, 40);
    const t = await db.target.findFirst({ where: { AND: [await targetVisibility(user), { id }] } });
    if (!t) throw new AuthorizationError("Target not found or outside your access.");
    const ctx = await getScopeContext(user);
    if (ctx.scope !== "ALL" && !t.employeeId && !t.teamId && !t.campaignId) return { error: "Only agency-wide access can remove agency targets." };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.target.delete({ where: { id } });
      await audit(
        {
          actorId: user.id,
          action: "target.delete",
          entityType: "Target",
          entityId: id,
          before: { employeeId: t.employeeId, teamId: t.teamId, campaignId: t.campaignId, metric: t.metric, period: t.period, periodStart: t.periodStart.toISOString().slice(0, 10), periodEnd: t.periodEnd.toISOString().slice(0, 10), targetValue: t.targetValue.toString() },
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath("/targets");
    return { ok: true, message: "Target removed." };
  } catch (e) {
    return fail(e, "deleteTargetAction");
  }
}
