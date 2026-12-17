"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta, type SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { campaignWhere, clientWhere } from "@/lib/rbac/scope-rules";
import { currencyCode, optDate, optMoney, optText, reqDate, zodFieldErrors, type FormState } from "@/lib/forms";
import { isAssignableEmployee } from "@/server/options";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  if (typeof e === "object" && e && "code" in e && (e as { code: string }).code === "P2002") return { fieldErrors: { name: "This client already has a campaign with that name." } };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

async function scopedCampaign(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const c = await db.campaign.findFirst({ where: { AND: [campaignWhere(ctx), { id }] } });
  if (!c) throw new AuthorizationError("Campaign not found or outside your access.");
  return c;
}

const optInt = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v.replace(/[,\s]/g, "") : null))
  .refine((v) => v === null || /^\d{1,7}$/.test(v), "Enter a whole number.")
  .transform((v) => (v === null ? null : Number(v)));

const CampaignSchema = z
  .object({
    clientId: z.string().trim().min(1, "Choose a client.").max(40),
    name: z.string().trim().min(2, "Enter a campaign name.").max(160),
    objective: optText(2000),
    status: z.enum(["DRAFT", "ACTIVE", "PAUSED", "COMPLETED"]),
    startDate: reqDate,
    endDate: optDate,
    currency: currencyCode,
    budget: optMoney,
    targetLeads: optInt,
    targetAppointments: optInt,
    targetDeals: optInt,
    targetRevenue: optMoney,
  })
  .refine((v) => !v.endDate || !v.startDate || v.endDate >= v.startDate, { path: ["endDate"], message: "The end date must be on or after the start date." });

type CampaignInput = z.infer<typeof CampaignSchema>;

function snapshot(v: Pick<CampaignInput, "name" | "status" | "budget" | "currency" | "targetLeads" | "targetAppointments" | "targetDeals" | "targetRevenue"> & { startDate: Date | null; endDate: Date | null }) {
  return {
    name: v.name,
    status: v.status,
    startDate: v.startDate?.toISOString().slice(0, 10) ?? null,
    endDate: v.endDate?.toISOString().slice(0, 10) ?? null,
    currency: v.currency,
    budget: v.budget === null ? null : String(v.budget),
    targets: { leads: v.targetLeads, appointments: v.targetAppointments, deals: v.targetDeals, revenue: v.targetRevenue === null ? null : String(v.targetRevenue) },
  };
}

/** Clients a campaign can be created for: those in the user's client scope. */
async function canUseClient(user: SessionUser, clientId: string) {
  const ctx = await getScopeContext(user);
  return (await db.client.count({ where: { AND: [clientWhere(ctx), { id: clientId }] } })) > 0;
}

export async function createCampaignAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("campaigns.manage");
    const parsed = CampaignSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (!(await canUseClient(user, v.clientId))) return { fieldErrors: { clientId: "Client not found or outside your access." } };
    const { ip } = await requestMeta();
    const c = await db.$transaction(async (tx) => {
      const created = await tx.campaign.create({
        data: {
          ...v,
          startDate: v.startDate!,
          // Someone without agency-wide access must stay a member, or they'd lose sight of the campaign they just made.
          members: user.scope !== "ALL" && user.employeeId ? { create: [{ employeeId: user.employeeId }] } : undefined,
        },
      });
      await audit({ actorId: user.id, action: "campaign.create", entityType: "Campaign", entityId: created.id, after: { clientId: v.clientId, ...snapshot(v) }, ipAddress: ip }, tx);
      return created;
    });
    revalidatePath("/campaigns");
    return { ok: true, message: "Campaign created.", redirectTo: `/campaigns/${c.id}` };
  } catch (e) {
    return fail(e, "createCampaignAction");
  }
}

export async function updateCampaignAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("campaigns.manage");
    const id = String(formData.get("id") ?? "");
    const before = await scopedCampaign(user, id);
    const parsed = CampaignSchema.safeParse({ ...Object.fromEntries(formData), clientId: before.clientId });
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      // The client is fixed after creation: deals snapshot it, and moving a campaign would rewrite client reports.
      const { clientId: _client, ...data } = v;
      void _client;
      await tx.campaign.update({ where: { id }, data: { ...data, startDate: v.startDate! } });
      await audit(
        {
          actorId: user.id,
          action: "campaign.update",
          entityType: "Campaign",
          entityId: id,
          before: snapshot({ ...before, budget: before.budget === null ? null : before.budget.toString(), targetRevenue: before.targetRevenue === null ? null : before.targetRevenue.toString() }),
          after: snapshot(v),
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath(`/campaigns/${id}`);
    revalidatePath("/campaigns");
    return { ok: true, message: "Campaign saved." };
  } catch (e) {
    return fail(e, "updateCampaignAction");
  }
}

const MemberSchema = z.object({ campaignId: z.string().min(1).max(40), employeeId: z.string().trim().min(1, "Choose a person.").max(40) });

export async function addCampaignMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("campaigns.manage");
    const parsed = MemberSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    await scopedCampaign(user, v.campaignId);
    if (!(await isAssignableEmployee(user, v.employeeId))) return { fieldErrors: { employeeId: "You cannot add this person." } };
    const exists = await db.campaignMember.findUnique({ where: { campaignId_employeeId: { campaignId: v.campaignId, employeeId: v.employeeId } } });
    if (exists) return { ok: true, message: "Already on this campaign." };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.campaignMember.create({ data: v });
      await audit({ actorId: user.id, action: "campaign.member.add", entityType: "Campaign", entityId: v.campaignId, after: { employeeId: v.employeeId }, ipAddress: ip }, tx);
    });
    const emp = await db.employee.findUnique({ where: { id: v.employeeId }, select: { userId: true } });
    const camp = await db.campaign.findUnique({ where: { id: v.campaignId }, select: { name: true } });
    if (emp?.userId && emp.userId !== user.id)
      await db.notification.create({ data: { userId: emp.userId, title: "You were added to a campaign", body: camp?.name, link: `/campaigns/${v.campaignId}`, severity: "INFO" } });
    revalidatePath(`/campaigns/${v.campaignId}`);
    return { ok: true, message: "Added to the campaign." };
  } catch (e) {
    return fail(e, "addCampaignMemberAction");
  }
}

export async function removeCampaignMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("campaigns.manage");
    const parsed = MemberSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    await scopedCampaign(user, v.campaignId);
    if (user.scope !== "ALL" && v.employeeId === user.employeeId) return { error: "You can't remove yourself: you would lose access to this campaign." };
    if (!(await isAssignableEmployee(user, v.employeeId)) && user.scope !== "ALL") return { error: "You cannot remove this person." };
    const { ip } = await requestMeta();
    const removed = await db.$transaction(async (tx) => {
      const r = await tx.campaignMember.deleteMany({ where: v });
      if (r.count) await audit({ actorId: user.id, action: "campaign.member.remove", entityType: "Campaign", entityId: v.campaignId, before: { employeeId: v.employeeId }, ipAddress: ip }, tx);
      return r.count;
    });
    revalidatePath(`/campaigns/${v.campaignId}`);
    return { ok: true, message: removed ? "Removed from the campaign." : "Not on this campaign." };
  } catch (e) {
    return fail(e, "removeCampaignMemberAction");
  }
}
