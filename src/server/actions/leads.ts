"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta, type SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { leadWhere } from "@/lib/rbac/scope-rules";
import { currencyCode, optEmail, optId, optMoney, optText, zodFieldErrors, type FormState } from "@/lib/forms";
import { parseLocalDateTime } from "@/lib/dates";
import {
  DuplicateIndex,
  LEAD_ACTIVITY_INPUT_TYPES,
  LEAD_STATUSES,
  LEAD_STATUS_LABELS,
  normalizeEmail,
  normalizePhone,
  parseCsv,
  readImportRows,
} from "@/lib/leads";
import { isAssignableEmployee, isVisibleCampaign } from "@/server/options";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  console.error(`${what} failed`, e);
  return { error: "Something went wrong. Please try again." };
}

async function scopedLead(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const lead = await db.lead.findFirst({ where: { AND: [leadWhere(ctx), { id }] } });
  if (!lead) throw new AuthorizationError("Lead not found or outside your access.");
  return lead;
}

/** Leads (anywhere in the agency) sharing this email or phone, excluding `exceptId`. */
async function findDuplicates(email: string | null, phone: string | null, exceptId?: string) {
  const emailNormalized = normalizeEmail(email);
  const phoneNormalized = normalizePhone(phone);
  const or: Prisma.LeadWhereInput[] = [];
  if (emailNormalized) or.push({ emailNormalized });
  if (phoneNormalized) or.push({ phoneNormalized });
  if (!or.length) return { emailNormalized, phoneNormalized, matches: [] as { id: string; by: "email" | "phone" }[] };
  const rows = await db.lead.findMany({
    where: { OR: or, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true, emailNormalized: true, phoneNormalized: true },
    take: 5,
  });
  return {
    emailNormalized,
    phoneNormalized,
    matches: rows.map((r) => ({ id: r.id, by: (emailNormalized && r.emailNormalized === emailNormalized ? "email" : "phone") as "email" | "phone" })),
  };
}

const LeadSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the lead's name.").max(160),
  email: optEmail,
  phone: optText(40),
  company: optText(160),
  source: optText(80),
  estimatedValue: optMoney,
  currency: currencyCode,
  campaignId: optId,
  notes: optText(5000),
  allowDuplicate: z.string().optional(),
});

export async function createLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("leads.manage");
    const parsed = LeadSchema.extend({ ownerId: optId }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;

    // Without leads.assign you can only create leads for yourself.
    let ownerId = v.ownerId;
    if (!user.permissions.has("leads.assign")) ownerId = user.employeeId;
    else if (ownerId && !(await isAssignableEmployee(user, ownerId))) return { fieldErrors: { ownerId: "You cannot assign leads to this person." } };
    if (v.campaignId && !(await isVisibleCampaign(user, v.campaignId))) return { fieldErrors: { campaignId: "Campaign not found." } };

    const dup = await findDuplicates(v.email, v.phone);
    if (dup.matches.length && v.allowDuplicate !== "on") {
      const by = dup.matches[0]!.by;
      return { fieldErrors: { [by]: `A lead with this ${by} already exists. Tick "Save anyway" to keep both.` } };
    }

    const { ip } = await requestMeta();
    const lead = await db.$transaction(async (tx) => {
      const lead = await tx.lead.create({
        data: {
          fullName: v.fullName,
          email: v.email,
          emailNormalized: dup.emailNormalized,
          phone: v.phone,
          phoneNormalized: dup.phoneNormalized,
          company: v.company,
          source: v.source,
          estimatedValue: v.estimatedValue,
          currency: v.currency,
          campaignId: v.campaignId,
          ownerId,
          notes: v.notes,
        },
      });
      await tx.leadActivity.create({
        data: { leadId: lead.id, actorId: user.id, type: "NOTE", content: "Lead created.", metadata: dup.matches.length ? { possibleDuplicateOf: dup.matches.map((m) => m.id) } : undefined },
      });
      await audit({ actorId: user.id, action: "lead.create", entityType: "Lead", entityId: lead.id, after: { fullName: v.fullName, ownerId, campaignId: v.campaignId }, ipAddress: ip }, tx);
      return lead;
    });
    if (ownerId && ownerId !== user.employeeId) await notifyAssignee(ownerId, lead.id, lead.fullName);
    revalidatePath("/crm");
    return { ok: true, redirectTo: `/crm/${lead.id}` };
  } catch (e) {
    return fail(e, "createLeadAction");
  }
}

export async function updateLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("leads.manage");
    const parsed = LeadSchema.extend({ id: z.string().min(1).max(40) }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedLead(user, v.id);
    if (v.campaignId && v.campaignId !== before.campaignId && !(await isVisibleCampaign(user, v.campaignId))) return { fieldErrors: { campaignId: "Campaign not found." } };

    const dup = await findDuplicates(v.email, v.phone, v.id);
    const changedKeys = dup.emailNormalized !== before.emailNormalized || dup.phoneNormalized !== before.phoneNormalized;
    if (changedKeys && dup.matches.length && v.allowDuplicate !== "on") {
      const by = dup.matches[0]!.by;
      return { fieldErrors: { [by]: `Another lead already has this ${by}. Tick "Save anyway" to keep both.` } };
    }
    const data = {
      fullName: v.fullName,
      email: v.email,
      emailNormalized: dup.emailNormalized,
      phone: v.phone,
      phoneNormalized: dup.phoneNormalized,
      company: v.company,
      source: v.source,
      estimatedValue: v.estimatedValue,
      currency: v.currency,
      campaignId: v.campaignId,
      notes: v.notes,
    };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: v.id }, data });
      await audit(
        {
          actorId: user.id,
          action: "lead.update",
          entityType: "Lead",
          entityId: v.id,
          before: { fullName: before.fullName, email: before.email, phone: before.phone, company: before.company, campaignId: before.campaignId, estimatedValue: before.estimatedValue?.toString() ?? null },
          after: { fullName: v.fullName, email: v.email, phone: v.phone, company: v.company, campaignId: v.campaignId, estimatedValue: v.estimatedValue },
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath(`/crm/${v.id}`);
    return { ok: true, message: "Lead saved." };
  } catch (e) {
    return fail(e, "updateLeadAction");
  }
}

const StatusSchema = z
  .object({ id: z.string().min(1).max(40), status: z.enum(LEAD_STATUSES), lostReason: optText(500) })
  .refine((v) => v.status !== "LOST" || !!v.lostReason, { path: ["lostReason"], message: "Say why the lead was lost." });

export async function changeLeadStatusAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("leads.manage");
    const parsed = StatusSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedLead(user, v.id);
    if (before.status === v.status) return { ok: true, message: "Status unchanged." };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.lead.update({
        where: { id: v.id },
        data: { status: v.status, statusChangedAt: new Date(), lostReason: v.status === "LOST" ? v.lostReason : null },
      });
      await tx.leadActivity.create({
        data: {
          leadId: v.id,
          actorId: user.id,
          type: "STATUS_CHANGE",
          content: `${LEAD_STATUS_LABELS[before.status]} → ${LEAD_STATUS_LABELS[v.status]}${v.status === "LOST" ? `: ${v.lostReason}` : ""}`,
          metadata: { from: before.status, to: v.status },
        },
      });
      await audit({ actorId: user.id, action: "lead.status", entityType: "Lead", entityId: v.id, before: { status: before.status }, after: { status: v.status, lostReason: v.lostReason }, ipAddress: ip }, tx);
    });
    revalidatePath(`/crm/${v.id}`);
    return { ok: true, message: "Status updated." };
  } catch (e) {
    return fail(e, "changeLeadStatusAction");
  }
}

async function notifyAssignee(employeeId: string, leadId: string, leadName: string) {
  const emp = await db.employee.findUnique({ where: { id: employeeId }, select: { userId: true } });
  if (!emp?.userId) return;
  await db.notification.create({
    data: { userId: emp.userId, title: "New lead assigned to you", body: leadName, link: `/crm/${leadId}`, severity: "INFO" },
  });
}

const AssignSchema = z.object({ id: z.string().min(1).max(40), ownerId: optId });

export async function assignLeadAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("leads.assign");
    const parsed = AssignSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedLead(user, v.id);
    if (v.ownerId && !(await isAssignableEmployee(user, v.ownerId))) return { fieldErrors: { ownerId: "You cannot assign leads to this person." } };
    if (before.ownerId === v.ownerId) return { ok: true, message: "Owner unchanged." };
    const names = await db.employee.findMany({ where: { id: { in: [before.ownerId, v.ownerId].filter(Boolean) as string[] } }, select: { id: true, firstName: true, lastName: true } });
    const nameOf = (id: string | null) => {
      const e = names.find((n) => n.id === id);
      return e ? `${e.firstName} ${e.lastName}`.trim() : "Unassigned";
    };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.lead.update({ where: { id: v.id }, data: { ownerId: v.ownerId } });
      await tx.leadActivity.create({
        data: { leadId: v.id, actorId: user.id, type: "ASSIGNMENT", content: `${nameOf(before.ownerId)} → ${nameOf(v.ownerId)}`, metadata: { from: before.ownerId, to: v.ownerId } },
      });
      await audit({ actorId: user.id, action: "lead.assign", entityType: "Lead", entityId: v.id, before: { ownerId: before.ownerId }, after: { ownerId: v.ownerId }, ipAddress: ip }, tx);
    });
    if (v.ownerId && v.ownerId !== user.employeeId) await notifyAssignee(v.ownerId, v.id, before.fullName);
    revalidatePath(`/crm/${v.id}`);
    return { ok: true, message: "Lead reassigned." };
  } catch (e) {
    return fail(e, "assignLeadAction");
  }
}

const ActivitySchema = z.object({
  id: z.string().min(1).max(40),
  type: z.enum(LEAD_ACTIVITY_INPUT_TYPES),
  outcome: optText(60),
  content: z.string().trim().min(1, "Write what happened.").max(5000),
});

export async function logLeadActivityAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("leads.manage");
    const parsed = ActivitySchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    await scopedLead(user, v.id);
    await db.$transaction([
      db.leadActivity.create({ data: { leadId: v.id, actorId: user.id, type: v.type, outcome: v.outcome, content: v.content } }),
      // Touch the lead so "recently updated" sorting reflects the activity.
      db.lead.update({ where: { id: v.id }, data: { updatedAt: new Date() } }),
    ]);
    revalidatePath(`/crm/${v.id}`);
    return { ok: true, message: "Activity logged." };
  } catch (e) {
    return fail(e, "logLeadActivityAction");
  }
}

const FollowUpSchema = z.object({ id: z.string().min(1).max(40), followUpAt: z.string().trim().max(40).optional(), clear: z.string().optional() });

export async function setFollowUpAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("leads.manage");
    const parsed = FollowUpSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedLead(user, v.id);
    let when: Date | null = null;
    if (v.clear !== "on") {
      when = v.followUpAt ? parseLocalDateTime(v.followUpAt) : null;
      if (!when) return { fieldErrors: { followUpAt: "Choose a date and time." } };
    }
    await db.$transaction([
      db.lead.update({ where: { id: v.id }, data: { followUpAt: when } }),
      db.leadActivity.create({
        data: {
          leadId: v.id,
          actorId: user.id,
          type: "FOLLOW_UP_SET",
          content: when ? `Follow-up set for ${new Intl.DateTimeFormat("en-GB", { timeZone: process.env.AGENCY_TIMEZONE || "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" }).format(when)}` : "Follow-up cleared",
          metadata: { from: before.followUpAt?.toISOString() ?? null, to: when?.toISOString() ?? null },
        },
      }),
    ]);
    revalidatePath(`/crm/${v.id}`);
    return { ok: true, message: when ? "Follow-up saved." : "Follow-up cleared." };
  } catch (e) {
    return fail(e, "setFollowUpAction");
  }
}

export interface ImportResult extends FormState {
  summary?: { created: number; duplicates: { line: number; name: string; by: "email" | "phone"; inFile: boolean }[]; errors: { line: number; message: string }[] };
}

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_ROWS = 5000;

export async function importLeadsAction(_prev: ImportResult, formData: FormData): Promise<ImportResult> {
  try {
    const user = await authorize("leads.import", "leads.manage");
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) return { fieldErrors: { file: "Choose a CSV file." } };
    if (file.size > MAX_IMPORT_BYTES) return { fieldErrors: { file: "The file is larger than 2 MB. Split it into smaller files." } };
    const opts = z.object({ ownerId: optId, campaignId: optId, source: optText(80), currency: currencyCode }).safeParse({
      ownerId: formData.get("ownerId") ?? undefined,
      campaignId: formData.get("campaignId") ?? undefined,
      source: formData.get("source") ?? undefined,
      currency: formData.get("currency") ?? undefined,
    });
    if (!opts.success) return { fieldErrors: zodFieldErrors(opts.error) };
    const o = opts.data;
    let ownerId = o.ownerId;
    if (!user.permissions.has("leads.assign")) ownerId = user.employeeId;
    else if (ownerId && !(await isAssignableEmployee(user, ownerId))) return { fieldErrors: { ownerId: "You cannot assign leads to this person." } };
    if (o.campaignId && !(await isVisibleCampaign(user, o.campaignId))) return { fieldErrors: { campaignId: "Campaign not found." } };

    const parsed = readImportRows(parseCsv(await file.text()));
    if (parsed.missingName) return { fieldErrors: { file: 'The first row must be a header with a "Name" column (and optionally Email, Phone, Company, Source, Value, Notes).' } };
    if (parsed.rows.length > MAX_IMPORT_ROWS) return { fieldErrors: { file: `At most ${MAX_IMPORT_ROWS} rows per import.` } };

    // Duplicate detection against every existing lead and within the file itself. Duplicates are skipped, never merged.
    const rows = parsed.rows.map((r) => ({ ...r, emailNormalized: normalizeEmail(r.email), phoneNormalized: normalizePhone(r.phone) }));
    const emails = [...new Set(rows.map((r) => r.emailNormalized).filter(Boolean) as string[])];
    const phones = [...new Set(rows.map((r) => r.phoneNormalized).filter(Boolean) as string[])];
    const existing = emails.length || phones.length
      ? await db.lead.findMany({
          where: { OR: [...(emails.length ? [{ emailNormalized: { in: emails } }] : []), ...(phones.length ? [{ phoneNormalized: { in: phones } }] : [])] },
          select: { id: true, emailNormalized: true, phoneNormalized: true },
        })
      : [];
    const index = new DuplicateIndex();
    for (const e of existing) index.add(e.id, e.emailNormalized, e.phoneNormalized);
    const fresh: typeof rows = [];
    const duplicates: NonNullable<ImportResult["summary"]>["duplicates"] = [];
    for (const r of rows) {
      const hit = index.find(r.emailNormalized, r.phoneNormalized);
      if (hit) {
        duplicates.push({ line: r.line, name: r.fullName, by: hit.by, inFile: hit.id.startsWith("row:") });
        continue;
      }
      index.add(`row:${r.line}`, r.emailNormalized, r.phoneNormalized);
      fresh.push(r);
    }

    const { ip } = await requestMeta();
    let created = 0;
    if (fresh.length) {
      created = await db.$transaction(
        async (tx) => {
          let n = 0;
          for (let i = 0; i < fresh.length; i += 500) {
            const chunk = fresh.slice(i, i + 500);
            const leads = await tx.lead.createManyAndReturn({
              data: chunk.map((r) => ({
                fullName: r.fullName,
                email: r.email,
                emailNormalized: r.emailNormalized,
                phone: r.phone,
                phoneNormalized: r.phoneNormalized,
                company: r.company,
                source: r.source ?? o.source,
                estimatedValue: r.estimatedValue,
                currency: o.currency,
                notes: r.notes,
                ownerId,
                campaignId: o.campaignId,
              })),
              select: { id: true },
            });
            await tx.leadActivity.createMany({
              data: leads.map((l) => ({ leadId: l.id, actorId: user.id, type: "IMPORT" as const, content: `Imported from ${file.name.slice(0, 120)}` })),
            });
            n += leads.length;
          }
          await audit(
            {
              actorId: user.id,
              action: "lead.import",
              entityType: "Lead",
              after: { file: file.name.slice(0, 120), created: n, duplicatesSkipped: duplicates.length, invalidRows: parsed.errors.length, ownerId, campaignId: o.campaignId },
              ipAddress: ip,
            },
            tx,
          );
          return n;
        },
        { timeout: 60_000 },
      );
    }
    if (ownerId && created && ownerId !== user.employeeId) {
      const emp = await db.employee.findUnique({ where: { id: ownerId }, select: { userId: true } });
      if (emp?.userId) await db.notification.create({ data: { userId: emp.userId, title: `${created} imported lead${created === 1 ? "" : "s"} assigned to you`, link: "/crm?owner=me", severity: "INFO" } });
    }
    revalidatePath("/crm");
    return {
      ok: true,
      message: `${created} lead${created === 1 ? "" : "s"} imported.`,
      summary: { created, duplicates, errors: parsed.errors },
    };
  } catch (e) {
    return fail(e, "importLeadsAction");
  }
}
