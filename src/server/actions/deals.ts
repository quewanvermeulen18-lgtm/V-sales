"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { onDealConfirmed } from "@/server/automation/engine";
import { redirect } from "next/navigation";
import { z } from "zod";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta, type SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { dealWhere } from "@/lib/rbac/scope-rules";
import { currencyCode, optId, optMoney, optText, reqDate, zodFieldErrors, type FormState } from "@/lib/forms";
import { LEAD_STATUS_LABELS } from "@/lib/leads";
import { formatMoney } from "@/lib/format";
import { canTransitionDeal, DEAL_STATUS_LABELS, isDealEditable, suggestAgencyRevenue } from "@/lib/sales-ops";
import { clientAgreementTerms, creditableEmployees, leadForDeal } from "@/server/deals";
import { generateCommissions } from "@/server/commissions";

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError) return { error: e.message };
  if (typeof e === "object" && e && "code" in e && (e as { code: string }).code === "P2002") return { error: "This lead already has a sale recorded." };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

const reqMoney = optMoney.refine((v): v is string => v !== null, "Enter an amount.");

const DealSchema = z
  .object({
    title: z.string().trim().min(2, "Describe what was sold.").max(200),
    dealValue: reqMoney.refine((v) => Number(v) > 0, "The sale value must be more than 0."),
    agencyRevenue: optMoney,
    currency: currencyCode,
    closedAt: reqDate,
    setterId: optId,
    closerId: optId,
  })
  .refine((v) => !v.closedAt || v.closedAt.getTime() <= Date.now() + 86_400_000, { path: ["closedAt"], message: "The close date can't be in the future." });

type DealInput = z.infer<typeof DealSchema>;

/** Checks the credited people and fills in agency revenue from the client agreement when left empty. */
async function resolveDeal(user: SessionUser, v: DealInput, clientId: string, leadId: string | null): Promise<{ fieldErrors: Record<string, string> } | { agencyRevenue: string }> {
  const allowed = await creditableEmployees(user, leadId);
  const errors: Record<string, string> = {};
  if (v.setterId && !allowed.some((o) => o.value === v.setterId)) errors.setterId = "You can't credit this person.";
  if (v.closerId && !allowed.some((o) => o.value === v.closerId)) errors.closerId = "You can't credit this person.";
  let agencyRevenue = v.agencyRevenue;
  if (agencyRevenue === null) {
    const terms = await clientAgreementTerms(clientId, v.closedAt!);
    const s = terms ? suggestAgencyRevenue(terms, Number(v.dealValue), v.currency) : null;
    if (s === null) errors.agencyRevenue = "Enter what the agency earns on this sale (no client agreement applies automatically).";
    else agencyRevenue = s.toFixed(2);
  }
  if (agencyRevenue !== null && Number(agencyRevenue) > Number(v.dealValue)) errors.agencyRevenue = "Agency revenue can't be more than the sale value.";
  if (Object.keys(errors).length) return { fieldErrors: errors };
  return { agencyRevenue: agencyRevenue! };
}

export async function recordDealAction(prev: FormState, formData: FormData): Promise<FormState> {
  const r = await recordDeal(prev, formData);
  // Redirect from the server: once the sale exists, the "record a sale" page no longer renders
  // its form, so a client-side redirect could be dropped. redirect() throws, so it sits outside try/catch.
  if (r.ok && r.redirectTo) redirect(r.redirectTo);
  return r;
}

async function recordDeal(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("deals.manage");
    const leadId = String(formData.get("leadId") ?? "");
    const parsed = DealSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const found = await leadForDeal(user, leadId);
    if (!found) throw new AuthorizationError("Lead not found or outside your access.");
    const { lead } = found;
    if (lead.opportunity?.deal) return { error: "This lead already has a sale recorded." };
    if (lead.status === "LOST") return { error: "This lead is lost. Reopen it before recording a sale." };
    if (!lead.campaign) return { error: "Link the lead to a campaign first, so the sale is credited to the right client." };
    const r = await resolveDeal(user, v, lead.campaign.client.id, lead.id);
    if ("fieldErrors" in r) return r;
    const { ip } = await requestMeta();
    const deal = await db.$transaction(async (tx) => {
      const opp = await tx.opportunity.upsert({
        where: { leadId: lead.id },
        create: { leadId: lead.id, closerId: v.closerId, stage: "WON", value: v.dealValue, currency: v.currency },
        update: { closerId: v.closerId, stage: "WON", value: v.dealValue, currency: v.currency },
      });
      const d = await tx.deal.create({
        data: {
          opportunityId: opp.id,
          clientId: lead.campaign!.client.id,
          campaignId: lead.campaign!.id,
          setterId: v.setterId,
          closerId: v.closerId,
          title: v.title,
          dealValue: v.dealValue,
          agencyRevenue: r.agencyRevenue,
          currency: v.currency,
          closedAt: v.closedAt!,
          status: "PENDING",
        },
      });
      if (lead.status !== "WON") {
        await tx.lead.update({ where: { id: lead.id }, data: { status: "WON", statusChangedAt: new Date(), lostReason: null } });
        await tx.leadActivity.create({
          data: { leadId: lead.id, actorId: user.id, type: "STATUS_CHANGE", content: `${LEAD_STATUS_LABELS[lead.status]} → ${LEAD_STATUS_LABELS.WON} (sale recorded: ${formatMoney(Number(v.dealValue), v.currency)})`, metadata: { from: lead.status, to: "WON", dealId: d.id } },
        });
      }
      await audit(
        {
          actorId: user.id,
          action: "deal.create",
          entityType: "Deal",
          entityId: d.id,
          after: { leadId: lead.id, clientId: d.clientId, campaignId: d.campaignId, title: v.title, dealValue: v.dealValue, agencyRevenue: r.agencyRevenue, currency: v.currency, closedAt: v.closedAt!.toISOString().slice(0, 10), setterId: v.setterId, closerId: v.closerId, status: "PENDING" },
          ipAddress: ip,
        },
        tx,
      );
      return d;
    });
    revalidatePath("/deals");
    revalidatePath(`/crm/${lead.id}`);
    return { ok: true, message: "Sale recorded.", redirectTo: `/deals/${deal.id}` };
  } catch (e) {
    return fail(e, "recordDealAction");
  }
}

async function scopedDeal(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const d = await db.deal.findFirst({ where: { AND: [dealWhere(ctx), { id }] }, include: { opportunity: { select: { leadId: true } } } });
  if (!d) throw new AuthorizationError("Deal not found or outside your access.");
  return d;
}

export async function updateDealAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("deals.manage");
    const id = String(formData.get("id") ?? "");
    const before = await scopedDeal(user, id);
    if (!isDealEditable(before.status)) return { error: `A ${DEAL_STATUS_LABELS[before.status].toLowerCase()} sale can't be edited. Its figures are locked for commissions and reporting.` };
    const parsed = DealSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const r = await resolveDeal(user, v, before.clientId, before.opportunity?.leadId ?? null);
    if ("fieldErrors" in r) return r;
    const { ip } = await requestMeta();
    const snap = (d: { title: string; dealValue: unknown; agencyRevenue: unknown; currency: string; closedAt: Date; setterId: string | null; closerId: string | null }) => ({
      title: d.title,
      dealValue: String(d.dealValue),
      agencyRevenue: String(d.agencyRevenue),
      currency: d.currency,
      closedAt: d.closedAt.toISOString().slice(0, 10),
      setterId: d.setterId,
      closerId: d.closerId,
    });
    const next = { title: v.title, dealValue: v.dealValue, agencyRevenue: r.agencyRevenue, currency: v.currency, closedAt: v.closedAt!, setterId: v.setterId, closerId: v.closerId };
    await db.$transaction(async (tx) => {
      const u = await tx.deal.updateMany({ where: { id, status: "PENDING" }, data: next });
      if (u.count === 0) throw new AuthorizationError("This sale was just confirmed or cancelled by someone else. Reload the page.");
      if (before.opportunityId) await tx.opportunity.update({ where: { id: before.opportunityId }, data: { value: v.dealValue, currency: v.currency, closerId: v.closerId } });
      await audit({ actorId: user.id, action: "deal.update", entityType: "Deal", entityId: id, before: snap(before), after: snap({ ...next, closedAt: v.closedAt! }), ipAddress: ip }, tx);
    });
    revalidatePath(`/deals/${id}`);
    revalidatePath("/deals");
    return { ok: true, message: "Sale updated." };
  } catch (e) {
    return fail(e, "updateDealAction");
  }
}

const StatusSchema = z
  .object({
    id: z.string().min(1).max(40),
    status: z.enum(["CONFIRMED", "CANCELLED", "REFUNDED"]),
    reason: optText(500),
  })
  .refine((v) => v.status === "CONFIRMED" || !!v.reason, { path: ["reason"], message: "Give a reason." });

/**
 * PENDING → CONFIRMED / CANCELLED, CONFIRMED → REFUNDED / CANCELLED.
 * Confirming or refunding needs team or agency-wide access: closers can
 * cancel their own pending sale but can't confirm their own revenue.
 * Unpaid commissions on a cancelled/refunded sale are voided; paid ones
 * become clawbacks, deducted from that person's next payouts.
 */
export async function setDealStatusAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("deals.manage");
    const parsed = StatusSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const before = await scopedDeal(user, v.id);
    if (!canTransitionDeal(before.status, v.status)) return { error: `A ${DEAL_STATUS_LABELS[before.status].toLowerCase()} sale can't be marked ${DEAL_STATUS_LABELS[v.status].toLowerCase()}.` };
    const ownOnly = user.scope === "OWN" || user.scope === "CLIENT";
    if (ownOnly && !(before.status === "PENDING" && v.status === "CANCELLED")) return { error: "A manager or admin needs to confirm or refund sales." };
    const { ip } = await requestMeta();
    const result = await db.$transaction(async (tx) => {
      let voidedCount = 0;
      let clawbackCount = 0;
      if (v.status !== "CONFIRMED") {
        // Paid commissions stay paid (the money went out); the amount is recovered from the person's next payouts.
        const paid = await tx.commissionRecord.findMany({ where: { dealId: v.id, status: "PAID", clawback: null }, select: { id: true, employeeId: true, amount: true, currency: true } });
        for (const p of paid) {
          const cb = await tx.commissionClawback.create({ data: { commissionId: p.id, employeeId: p.employeeId, amount: p.amount, currency: p.currency, reason: `Sale ${DEAL_STATUS_LABELS[v.status].toLowerCase()}: ${v.reason ?? ""}`.trim(), createdById: user.id } });
          await audit({ actorId: user.id, action: "commission.clawback", entityType: "CommissionClawback", entityId: cb.id, after: { commissionId: p.id, employeeId: p.employeeId, amount: Number(p.amount), currency: p.currency, reason: v.reason }, ipAddress: ip }, tx);
        }
        clawbackCount = paid.length;
        const open = await tx.commissionRecord.findMany({ where: { dealId: v.id, status: { notIn: ["PAID", "VOID"] } }, select: { id: true, status: true } });
        if (open.length) {
          await tx.commissionRecord.updateMany({ where: { id: { in: open.map((o) => o.id) } }, data: { status: "VOID" } });
          for (const o of open)
            await audit({ actorId: user.id, action: "commission.void", entityType: "CommissionRecord", entityId: o.id, before: { status: o.status }, after: { status: "VOID", reason: `Deal ${DEAL_STATUS_LABELS[v.status].toLowerCase()}` }, ipAddress: ip }, tx);
        }
        voidedCount = open.length;
      }
      const u = await tx.deal.updateMany({ where: { id: v.id, status: before.status }, data: { status: v.status } });
      if (u.count === 0) throw new AuthorizationError("This sale was just changed by someone else. Reload the page.");
      await audit({ actorId: user.id, action: `deal.${v.status.toLowerCase()}`, entityType: "Deal", entityId: v.id, before: { status: before.status }, after: { status: v.status, reason: v.reason, commissionsVoided: voidedCount }, ipAddress: ip }, tx);
      // Confirming a sale creates its commission records (PENDING) from the staff agreements.
      const generated = v.status === "CONFIRMED" ? await generateCommissions(tx, v.id, user.id, ip) : null;
      return { voidedCount, clawbackCount, generated };
    });
    if (v.status === "CONFIRMED") await onDealConfirmed(v.id, user.id);
    revalidatePath(`/deals/${v.id}`);
    revalidatePath("/deals");
    const voided = result.voidedCount;
    const gen = result.generated;
    const genMsg = gen ? ` ${gen.created} commission record${gen.created === 1 ? "" : "s"} created.${gen.notes.length ? " " + gen.notes.join(" ") : ""}` : "";
    return { ok: true, message: `Marked ${DEAL_STATUS_LABELS[v.status].toLowerCase()}.${voided ? ` ${voided} unpaid commission${voided === 1 ? "" : "s"} voided.` : ""}${result.clawbackCount ? ` ${result.clawbackCount} paid commission${result.clawbackCount === 1 ? " is" : "s are"} now a clawback, deducted from the next payout.` : ""}${genMsg}` };
  } catch (e) {
    return fail(e, "setDealStatusAction");
  }
}

/** Re-runs commission generation for a confirmed sale (e.g. after an agreement was added). Never changes existing records. */
export async function generateDealCommissionsAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const id = String(formData.get("id") ?? "").slice(0, 40);
    const d = await scopedDeal(user, id);
    if (d.status !== "CONFIRMED") return { error: "Commissions are only generated for confirmed sales." };
    const { ip } = await requestMeta();
    const r = await db.$transaction((tx) => generateCommissions(tx, id, user.id, ip));
    revalidatePath(`/deals/${id}`);
    return { ok: true, message: `${r.created} commission record${r.created === 1 ? "" : "s"} created.${r.notes.length ? " " + r.notes.join(" ") : ""}` };
  } catch (e) {
    return fail(e, "generateDealCommissionsAction");
  }
}
