"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { onAppointmentBooked } from "@/server/automation/engine";
import { redirect } from "next/navigation";
import { z } from "zod";
import type { LeadStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta, type SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { appointmentWhere, leadWhere } from "@/lib/rbac/scope-rules";
import { optId, optText, zodFieldErrors, type FormState } from "@/lib/forms";
import { parseLocalDateTime } from "@/lib/dates";
import { formatDateTime } from "@/lib/format";
import { LEAD_STATUS_LABELS } from "@/lib/leads";
import { advanceLeadStatus, APPOINTMENT_OUTCOMES, APPOINTMENT_STATUS_LABELS, canChangeAppointment } from "@/lib/sales-ops";
import { isCloserOption } from "@/server/appointments";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

const optUrl = optText(500).refine((v) => v === null || /^https:\/\/\S+$/i.test(v), "Use a meeting link that starts with https://");
const when = z
  .string()
  .trim()
  .min(1, "Choose a date and time.")
  .transform((v, c) => {
    const d = parseLocalDateTime(v);
    if (!d) {
      c.addIssue({ code: "custom", message: "Choose a valid date and time." });
      return z.NEVER;
    }
    return d;
  });

/** Moves the lead forward (never back) and records the stage change in its history. */
async function advanceLead(tx: Prisma.TransactionClient, actorId: string, lead: { id: string; status: LeadStatus }, to: LeadStatus, reason: string) {
  const next = advanceLeadStatus(lead.status, to);
  if (!next) return;
  await tx.lead.update({ where: { id: lead.id }, data: { status: next, statusChangedAt: new Date() } });
  await tx.leadActivity.create({
    data: { leadId: lead.id, actorId, type: "STATUS_CHANGE", content: `${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS[next]} (${reason})`, metadata: { from: lead.status, to: next } },
  });
}

async function notifyCloser(closerId: string | null, bookedBy: SessionUser, title: string, body: string, link: string) {
  if (!closerId || closerId === bookedBy.employeeId) return;
  const emp = await db.employee.findUnique({ where: { id: closerId }, select: { userId: true } });
  if (emp?.userId) await db.notification.create({ data: { userId: emp.userId, title, body, link, severity: "INFO" } });
}

async function personName(id: string | null) {
  if (!id) return "no closer";
  const e = await db.employee.findUnique({ where: { id }, select: { firstName: true, lastName: true } });
  return e ? `${e.firstName} ${e.lastName}`.trim() : "unknown";
}

const BookSchema = z.object({
  leadId: z.string().min(1).max(40),
  scheduledAt: when,
  durationMinutes: z.coerce.number().int("Whole minutes only.").min(10, "At least 10 minutes.").max(240, "At most 4 hours."),
  closerId: optId,
  meetingUrl: optUrl,
  notes: optText(2000),
});

export async function bookAppointmentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("appointments.manage");
    const parsed = BookSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (v.scheduledAt.getTime() < Date.now() - 5 * 60_000) return { fieldErrors: { scheduledAt: "Choose a time in the future." } };
    const ctx = await getScopeContext(user);
    const lead = await db.lead.findFirst({ where: { AND: [leadWhere(ctx), { id: v.leadId }] } });
    if (!lead) throw new AuthorizationError("Lead not found or outside your access.");
    if (lead.status === "WON" || lead.status === "LOST") return { error: `This lead is ${LEAD_STATUS_LABELS[lead.status].toLowerCase()}. Reopen it before booking.` };
    if (v.closerId && !(await isCloserOption(v.closerId))) return { fieldErrors: { closerId: "Choose an active closer." } };
    const { ip } = await requestMeta();
    const closer = await personName(v.closerId);
    const appt = await db.$transaction(async (tx) => {
      const a = await tx.appointment.create({
        data: { leadId: lead.id, setterId: user.employeeId, closerId: v.closerId, scheduledAt: v.scheduledAt, durationMinutes: v.durationMinutes, meetingUrl: v.meetingUrl, notes: v.notes },
      });
      await tx.leadActivity.create({
        data: { leadId: lead.id, actorId: user.id, type: "MEETING", outcome: "booked", content: `Appointment booked for ${formatDateTime(v.scheduledAt)} with ${closer}`, metadata: { appointmentId: a.id } },
      });
      await advanceLead(tx, user.id, lead, "APPOINTMENT_BOOKED", "appointment booked");
      await audit({ actorId: user.id, action: "appointment.book", entityType: "Appointment", entityId: a.id, after: { leadId: lead.id, scheduledAt: v.scheduledAt.toISOString(), closerId: v.closerId, setterId: user.employeeId }, ipAddress: ip }, tx);
      return a;
    });
    await onAppointmentBooked(appt.id, user.id);
    revalidatePath(`/crm/${lead.id}`);
    revalidatePath("/appointments");
    return { ok: true, message: `Booked for ${formatDateTime(v.scheduledAt)}.` };
  } catch (e) {
    return fail(e, "bookAppointmentAction");
  }
}

async function scopedAppointment(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const a = await db.appointment.findFirst({ where: { AND: [appointmentWhere(ctx), { id }] }, include: { lead: { select: { id: true, status: true, fullName: true } } } });
  if (!a) throw new AuthorizationError("Appointment not found or outside your access.");
  return a;
}

const OutcomeSchema = z.object({
  id: z.string().min(1).max(40),
  outcome: z.enum(APPOINTMENT_OUTCOMES, { message: "Choose an outcome." }),
  notes: optText(2000),
});

export async function recordAppointmentOutcomeAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("appointments.manage");
    const parsed = OutcomeSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedAppointment(user, v.id);
    if (!canChangeAppointment(before.status)) return { error: `This appointment is already ${APPOINTMENT_STATUS_LABELS[before.status].toLowerCase()}.` };
    if (v.outcome !== "CANCELLED" && before.scheduledAt.getTime() > Date.now()) return { fieldErrors: { outcome: "You can only mark attended or no-show once the start time has passed." } };
    const { ip } = await requestMeta();
    const label = APPOINTMENT_STATUS_LABELS[v.outcome];
    await db.$transaction(async (tx) => {
      // Conditional update: a concurrent outcome on the same appointment can't overwrite this one.
      const r = await tx.appointment.updateMany({
        where: { id: v.id, status: "SCHEDULED" },
        data: { status: v.outcome, notes: v.notes ? [before.notes, `${label}: ${v.notes}`].filter(Boolean).join("\n") : before.notes },
      });
      if (r.count === 0) throw new AuthorizationError("This appointment was just updated by someone else. Reload the page.");
      await tx.leadActivity.create({
        data: { leadId: before.leadId, actorId: user.id, type: "MEETING", outcome: label.toLowerCase(), content: `Appointment on ${formatDateTime(before.scheduledAt)}: ${label}${v.notes ? `. ${v.notes}` : ""}`, metadata: { appointmentId: v.id } },
      });
      if (v.outcome === "COMPLETED") await advanceLead(tx, user.id, before.lead, "APPOINTMENT_ATTENDED", "appointment attended");
      await audit({ actorId: user.id, action: "appointment.outcome", entityType: "Appointment", entityId: v.id, before: { status: before.status }, after: { status: v.outcome }, ipAddress: ip }, tx);
    });
    revalidatePath(`/appointments/${v.id}`);
    revalidatePath(`/crm/${before.leadId}`);
    revalidatePath("/appointments");
    return { ok: true, message: `Marked as ${label.toLowerCase()}.` };
  } catch (e) {
    return fail(e, "recordAppointmentOutcomeAction");
  }
}

const RescheduleSchema = z.object({
  id: z.string().min(1).max(40),
  scheduledAt: when,
  closerId: optId,
  reason: optText(500),
});

export async function rescheduleAppointmentAction(prev: FormState, formData: FormData): Promise<FormState> {
  const r = await reschedule(prev, formData);
  // The old appointment's page no longer shows this form once it's rescheduled, so a
  // client-side redirect could be lost: redirect from the server (outside the try/catch,
  // because redirect() works by throwing).
  if (r.ok && r.redirectTo) redirect(r.redirectTo);
  return r;
}

async function reschedule(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("appointments.manage");
    const parsed = RescheduleSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedAppointment(user, v.id);
    if (!canChangeAppointment(before.status)) return { error: `This appointment is already ${APPOINTMENT_STATUS_LABELS[before.status].toLowerCase()}.` };
    if (v.scheduledAt.getTime() < Date.now() - 5 * 60_000) return { fieldErrors: { scheduledAt: "Choose a time in the future." } };
    if (v.closerId && v.closerId !== before.closerId && !(await isCloserOption(v.closerId))) return { fieldErrors: { closerId: "Choose an active closer." } };
    const closerId = v.closerId ?? before.closerId;
    const { ip } = await requestMeta();
    // The old appointment keeps its history (status RESCHEDULED); the new time is a new appointment.
    const next = await db.$transaction(async (tx) => {
      const r = await tx.appointment.updateMany({ where: { id: v.id, status: "SCHEDULED" }, data: { status: "RESCHEDULED" } });
      if (r.count === 0) throw new AuthorizationError("This appointment was just updated by someone else. Reload the page.");
      const created = await tx.appointment.create({
        data: {
          leadId: before.leadId,
          setterId: before.setterId,
          closerId,
          scheduledAt: v.scheduledAt,
          durationMinutes: before.durationMinutes,
          meetingUrl: before.meetingUrl,
          notes: [`Rescheduled from ${formatDateTime(before.scheduledAt)}${v.reason ? `: ${v.reason}` : ""}`, before.notes].filter(Boolean).join("\n"),
        },
      });
      await tx.leadActivity.create({
        data: { leadId: before.leadId, actorId: user.id, type: "MEETING", outcome: "rescheduled", content: `Appointment moved from ${formatDateTime(before.scheduledAt)} to ${formatDateTime(v.scheduledAt)}${v.reason ? `. ${v.reason}` : ""}`, metadata: { from: v.id, to: created.id } },
      });
      await audit({ actorId: user.id, action: "appointment.reschedule", entityType: "Appointment", entityId: v.id, before: { scheduledAt: before.scheduledAt.toISOString(), closerId: before.closerId }, after: { appointmentId: created.id, scheduledAt: v.scheduledAt.toISOString(), closerId }, ipAddress: ip }, tx);
      return created;
    });
    await notifyCloser(closerId, user, "Appointment rescheduled", `${before.lead.fullName} · ${formatDateTime(v.scheduledAt)}`, `/appointments/${next.id}`);
    revalidatePath("/appointments");
    revalidatePath(`/crm/${before.leadId}`);
    return { ok: true, message: "Rescheduled.", redirectTo: `/appointments/${next.id}` };
  } catch (e) {
    return fail(e, "rescheduleAppointmentAction");
  }
}
