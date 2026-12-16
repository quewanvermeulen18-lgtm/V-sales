import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { appointmentWhere, campaignWhere, dealWhere, leadWhere } from "@/lib/rbac/scope-rules";
import { lastMonths, periodRange, rangeFilter, type Period } from "@/lib/dates";
import { baseCurrency } from "@/server/dashboard";

/**
 * Campaign reporting. Every number is counted from rows the viewer can see
 * (leads, appointments and deals are AND-ed with their scope rules), so a
 * setter sees their own contribution to a campaign, a manager their team's.
 * Money is in BASE_CURRENCY; rows in other currencies are left out, not converted.
 * Costs are linked expenses and are only shown to users with finance.view.
 */

const QUALIFIED = ["QUALIFIED", "APPOINTMENT_BOOKED", "APPOINTMENT_ATTENDED", "NEGOTIATION", "WON"] as const;
const LIVE_DEAL: Prisma.DealWhereInput = { status: { notIn: ["CANCELLED", "REFUNDED"] } };
const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);

export const CAMPAIGN_STATUSES = ["DRAFT", "ACTIVE", "PAUSED", "COMPLETED"] as const;
export const CAMPAIGN_STATUS_LABELS: Record<(typeof CAMPAIGN_STATUSES)[number], string> = {
  DRAFT: "Draft",
  ACTIVE: "Active",
  PAUSED: "Paused",
  COMPLETED: "Completed",
};

interface Metrics {
  leads: number;
  qualified: number;
  appointments: number;
  attended: number;
  deals: number;
  salesValue: number;
  agencyRevenue: number;
  costs: number | null;
}

async function metricsFor(user: SessionUser, ids: string[], period: Period): Promise<Map<string, Metrics>> {
  const ctx = await getScopeContext(user);
  const inRange = rangeFilter(periodRange(period));
  const base = baseCurrency();
  const showFinance = user.permissions.has("finance.view");
  const dealScope: Prisma.DealWhereInput = { AND: [dealWhere(ctx), LIVE_DEAL, { campaignId: { in: ids } }, { closedAt: inRange }] };

  const [leads, appts, deals, dealValues, costs] = await Promise.all([
    db.lead.groupBy({ by: ["campaignId", "status"], where: { AND: [leadWhere(ctx), { campaignId: { in: ids } }, { createdAt: inRange }] }, _count: { _all: true } }),
    db.appointment.findMany({
      where: { AND: [appointmentWhere(ctx), { lead: { campaignId: { in: ids } } }, { scheduledAt: inRange }] },
      select: { status: true, lead: { select: { campaignId: true } } },
    }),
    db.deal.groupBy({ by: ["campaignId"], where: dealScope, _count: { _all: true } }),
    db.deal.groupBy({ by: ["campaignId"], where: { AND: [dealScope, { currency: base }] }, _sum: { dealValue: true, agencyRevenue: true } }),
    showFinance
      ? db.expense.groupBy({ by: ["campaignId"], where: { campaignId: { in: ids }, currency: base, incurredAt: inRange }, _sum: { amount: true } })
      : Promise.resolve([]),
  ]);

  const out = new Map<string, Metrics>();
  for (const id of ids) {
    const l = leads.filter((r) => r.campaignId === id);
    const a = appts.filter((r) => r.lead.campaignId === id);
    const dv = dealValues.find((r) => r.campaignId === id);
    out.set(id, {
      leads: l.reduce((s, r) => s + r._count._all, 0),
      qualified: l.filter((r) => (QUALIFIED as readonly string[]).includes(r.status)).reduce((s, r) => s + r._count._all, 0),
      appointments: a.filter((r) => r.status !== "RESCHEDULED").length,
      attended: a.filter((r) => r.status === "COMPLETED").length,
      deals: deals.find((r) => r.campaignId === id)?._count._all ?? 0,
      salesValue: n(dv?._sum.dealValue),
      agencyRevenue: n(dv?._sum.agencyRevenue),
      costs: showFinance ? n(costs.find((r) => r.campaignId === id)?._sum.amount) : null,
    });
  }
  return out;
}

export async function listCampaigns(user: SessionUser, period: Period, status?: string) {
  const ctx = await getScopeContext(user);
  const where: Prisma.CampaignWhereInput = {
    AND: [campaignWhere(ctx), ...(CAMPAIGN_STATUSES.includes(status as never) ? [{ status: status as (typeof CAMPAIGN_STATUSES)[number] }] : [])],
  };
  const [campaigns, counts] = await Promise.all([
    db.campaign.findMany({
      where,
      orderBy: [{ status: "asc" }, { startDate: "desc" }],
      select: {
        id: true,
        name: true,
        status: true,
        startDate: true,
        endDate: true,
        currency: true,
        targetLeads: true,
        targetDeals: true,
        client: { select: { id: true, companyName: true } },
        _count: { select: { members: true } },
      },
    }),
    db.campaign.groupBy({ by: ["status"], where: campaignWhere(ctx), _count: { _all: true } }),
  ]);
  const metrics = await metricsFor(user, campaigns.map((c) => c.id), period);
  return {
    currency: baseCurrency(),
    showFinance: user.permissions.has("finance.view"),
    counts: Object.fromEntries(CAMPAIGN_STATUSES.map((s) => [s, counts.find((c) => c.status === s)?._count._all ?? 0])) as Record<(typeof CAMPAIGN_STATUSES)[number], number>,
    campaigns: campaigns.map((c) => ({ ...c, members: c._count.members, ...metrics.get(c.id)! })),
  };
}

/** Null when the campaign doesn't exist or is outside the viewer's scope. */
export async function getCampaignDetail(user: SessionUser, id: string, period: Period) {
  const ctx = await getScopeContext(user);
  const campaign = await db.campaign.findFirst({
    where: { AND: [campaignWhere(ctx), { id }] },
    include: {
      client: { select: { id: true, companyName: true } },
      members: {
        orderBy: { addedAt: "asc" },
        select: { addedAt: true, employee: { select: { id: true, firstName: true, lastName: true, position: true, status: true } } },
      },
    },
  });
  if (!campaign) return null;
  const metrics = (await metricsFor(user, [id], period)).get(id)!;
  const base = baseCurrency();
  const inRange = rangeFilter(periodRange(period));

  // Lead sources and per-person results inside this campaign (scoped).
  const [sources, closers, setters, monthly] = await Promise.all([
    db.lead.groupBy({
      by: ["source"],
      where: { AND: [leadWhere(ctx), { campaignId: id }, { createdAt: inRange }] },
      _count: { _all: true },
      orderBy: { _count: { source: "desc" } },
    }),
    db.deal.groupBy({
      by: ["closerId"],
      where: { AND: [dealWhere(ctx), LIVE_DEAL, { campaignId: id }, { closedAt: inRange }, { closerId: { not: null } }] },
      _count: { _all: true },
    }),
    db.deal.groupBy({
      by: ["setterId"],
      where: { AND: [dealWhere(ctx), LIVE_DEAL, { campaignId: id }, { closedAt: inRange }, { setterId: { not: null } }] },
      _count: { _all: true },
    }),
    Promise.all(
      lastMonths(6).map(async (m) => {
        const r = await db.deal.aggregate({
          where: { AND: [dealWhere(ctx), LIVE_DEAL, { campaignId: id }, { currency: base }, { closedAt: { gte: m.start, lt: m.end } }] },
          _sum: { dealValue: true },
          _count: { _all: true },
        });
        return { label: m.label, value: n(r._sum.dealValue), deals: r._count._all };
      }),
    ),
  ]);
  const ids = [...closers.map((c) => c.closerId!), ...setters.map((s) => s.setterId!)];
  const people = await db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } });
  const nameOf = (pid: string) => {
    const p = people.find((x) => x.id === pid);
    return p ? `${p.firstName} ${p.lastName}`.trim() : "Unknown";
  };
  const byPerson = new Map<string, { name: string; asCloser: number; asSetter: number }>();
  for (const c of closers) byPerson.set(c.closerId!, { name: nameOf(c.closerId!), asCloser: c._count._all, asSetter: 0 });
  for (const s of setters) {
    const cur = byPerson.get(s.setterId!) ?? { name: nameOf(s.setterId!), asCloser: 0, asSetter: 0 };
    cur.asSetter = s._count._all;
    byPerson.set(s.setterId!, cur);
  }

  return {
    campaign: {
      ...campaign,
      budget: campaign.budget === null ? null : Number(campaign.budget),
      targetRevenue: campaign.targetRevenue === null ? null : Number(campaign.targetRevenue),
    },
    metrics,
    currency: base,
    showFinance: user.permissions.has("finance.view"),
    sources: sources.map((s) => ({ source: s.source ?? "Not recorded", leads: s._count._all })),
    people: [...byPerson.entries()].map(([pid, v]) => ({ id: pid, ...v })).sort((a, b) => b.asCloser + b.asSetter - (a.asCloser + a.asSetter)),
    monthly,
  };
}

export type CampaignDetail = NonNullable<Awaited<ReturnType<typeof getCampaignDetail>>>;
