import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere } from "@/lib/rbac/scope-rules";
import { agencyTimezone, zonedParts } from "@/lib/dates";
import { daysInForce, feeAmounts, type BillingMonth } from "@/lib/billing";

const n = (v: unknown) => (v === null ? null : Number(v));

/**
 * What each client agreement with fees owes for a month. Meetings are the
 * client's attended appointments on days the agreement was in force; booked,
 * cancelled and no-show appointments are never billed.
 */
export async function feesForMonth(user: SessionUser, month: BillingMonth, agreementId?: string) {
  const ctx = await getScopeContext(user);
  const agreements = await db.commissionAgreement.findMany({
    where: {
      party: "CLIENT",
      client: clientWhere(ctx),
      effectiveFrom: { lte: month.last },
      AND: [{ OR: [{ effectiveTo: null }, { effectiveTo: { gte: month.first } }] }, { OR: [{ monthlyFee: { not: null } }, { meetingFee: { not: null } }] }],
      ...(agreementId ? { id: agreementId } : {}),
    },
    orderBy: [{ client: { companyName: "asc" } }, { effectiveFrom: "asc" }],
    include: {
      client: { select: { id: true, companyName: true } },
      invoices: { where: { billingMonth: month.first, status: { not: "VOID" } }, select: { id: true, number: true, status: true } },
    },
  });
  if (!agreements.length) return [];
  const held = await db.appointment.findMany({
    where: { status: "COMPLETED", scheduledAt: { gte: month.start, lt: month.end }, lead: { campaign: { clientId: { in: agreements.map((a) => a.clientId!) } } } },
    select: { scheduledAt: true, lead: { select: { campaign: { select: { clientId: true } } } } },
  });
  const tz = agencyTimezone();
  const heldDays = held.map((h) => {
    const p = zonedParts(h.scheduledAt, tz);
    return { clientId: h.lead.campaign!.clientId, day: Date.UTC(p.year, p.month - 1, p.day) };
  });
  return agreements.map((a) => {
    const monthlyFee = n(a.monthlyFee);
    const meetingFee = n(a.meetingFee);
    const days = daysInForce(month, a.effectiveFrom, a.effectiveTo);
    const meetings = heldDays.filter((h) => h.clientId === a.clientId && h.day >= a.effectiveFrom.getTime() && (!a.effectiveTo || h.day <= a.effectiveTo.getTime())).length;
    return {
      agreementId: a.id,
      name: a.name,
      clientId: a.client!.id,
      client: a.client!.companyName,
      currency: a.currency,
      monthlyFee,
      meetingFee,
      days,
      meetings,
      ...feeAmounts(monthlyFee, meetingFee, days, month.days, meetings),
      invoice: a.invoices[0] ?? null,
    };
  });
}
