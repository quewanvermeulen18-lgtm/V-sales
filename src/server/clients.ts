import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { appointmentWhere, campaignWhere, clientWhere, dealWhere, leadWhere } from "@/lib/rbac/scope-rules";
import { lastMonths, periodRange, rangeFilter, type Period } from "@/lib/dates";
import { baseCurrency } from "@/server/dashboard";

/**
 * Client sales reporting. Every figure is computed from database rows and
 * filtered by the viewer's data scope (a setter only counts their own deals,
 * a manager their team's). Money totals are in BASE_CURRENCY; other currencies
 * are excluded rather than converted.
 */

const QUALIFIED = ["QUALIFIED", "APPOINTMENT_BOOKED", "APPOINTMENT_ATTENDED", "NEGOTIATION", "WON"] as const;
const LIVE_DEAL: Prisma.DealWhereInput = { status: { notIn: ["CANCELLED", "REFUNDED"] } };
const OPEN_INVOICE: Prisma.InvoiceWhereInput = { status: { in: ["SENT", "PARTIALLY_PAID", "OVERDUE"] } };

const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);

export async function getClientsOverview(user: SessionUser, period: Period) {
  const ctx = await getScopeContext(user);
  const inRange = rangeFilter(periodRange(period));
  const base = baseCurrency();
  const showFinance = user.permissions.has("finance.view");

  const clients = await db.client.findMany({
    where: clientWhere(ctx),
    orderBy: { companyName: "asc" },
    select: {
      id: true,
      companyName: true,
      industry: true,
      status: true,
      ownerFirstName: true,
      ownerLastName: true,
      logoMimeType: true,
      logoUpdatedAt: true,
      accountManager: { select: { firstName: true, lastName: true } },
      _count: { select: { campaigns: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!clients.length) return { clients: [], totals: null, currency: base, showFinance };
  const ids = clients.map((c) => c.id);

  const dealScope: Prisma.DealWhereInput = { AND: [dealWhere(ctx), LIVE_DEAL, { clientId: { in: ids } }, { closedAt: inRange }] };

  const [deals, dealValues, leadRows, apptRows, closerRows, paid, invoiced, invoicePaid] = await Promise.all([
    db.deal.groupBy({ by: ["clientId"], where: dealScope, _count: { _all: true } }),
    db.deal.groupBy({ by: ["clientId"], where: { AND: [dealScope, { currency: base }] }, _sum: { dealValue: true, agencyRevenue: true } }),
    // Leads and appointments are grouped through their campaign's client.
    db.lead.findMany({
      where: { AND: [leadWhere(ctx), { createdAt: inRange }, { campaign: { clientId: { in: ids } } }] },
      select: { status: true, campaign: { select: { clientId: true } } },
    }),
    db.appointment.findMany({
      where: { AND: [appointmentWhere(ctx), { scheduledAt: inRange }, { lead: { campaign: { clientId: { in: ids } } } }] },
      select: { status: true, lead: { select: { campaign: { select: { clientId: true } } } } },
    }),
    db.deal.groupBy({
      by: ["clientId", "closerId"],
      where: { AND: [dealScope, { closerId: { not: null } }] },
      _count: { _all: true },
    }),
    showFinance
      ? db.payment.groupBy({ by: ["clientId"], where: { direction: "INCOMING", currency: base, clientId: { in: ids }, paidAt: inRange }, _sum: { amount: true } })
      : Promise.resolve([]),
    showFinance
      ? db.invoice.groupBy({ by: ["clientId"], where: { ...OPEN_INVOICE, currency: base, clientId: { in: ids } }, _sum: { amount: true } })
      : Promise.resolve([]),
    showFinance
      ? db.payment.groupBy({ by: ["clientId"], where: { direction: "INCOMING", currency: base, clientId: { in: ids }, invoice: OPEN_INVOICE }, _sum: { amount: true } })
      : Promise.resolve([]),
  ]);

  // Top closer per client
  const topCloserIds = new Map<string, { closerId: string; deals: number }>();
  for (const r of closerRows) {
    const cur = topCloserIds.get(r.clientId);
    if (!cur || r._count._all > cur.deals) topCloserIds.set(r.clientId, { closerId: r.closerId!, deals: r._count._all });
  }
  const people = await db.employee.findMany({
    where: { id: { in: [...topCloserIds.values()].map((v) => v.closerId) } },
    select: { id: true, firstName: true, lastName: true },
  });
  const personName = (id: string) => {
    const p = people.find((x) => x.id === id);
    return p ? `${p.firstName} ${p.lastName}`.trim() : "Unknown";
  };

  const rows = clients.map((c) => {
    const leads = leadRows.filter((l) => l.campaign?.clientId === c.id);
    const appts = apptRows.filter((a) => a.lead.campaign?.clientId === c.id);
    const dv = dealValues.find((d) => d.clientId === c.id);
    const top = topCloserIds.get(c.id);
    const outstanding = n(invoiced.find((i) => i.clientId === c.id)?._sum.amount) - n(invoicePaid.find((i) => i.clientId === c.id)?._sum.amount);
    return {
      id: c.id,
      name: c.companyName,
      industry: c.industry,
      status: c.status,
      ownerName: [c.ownerFirstName, c.ownerLastName].filter(Boolean).join(" ") || null,
      logoVersion: c.logoMimeType && c.logoUpdatedAt ? c.logoUpdatedAt.getTime() : null,
      accountManager: c.accountManager ? `${c.accountManager.firstName} ${c.accountManager.lastName}`.trim() : null,
      activeCampaigns: c._count.campaigns,
      leads: leads.length,
      qualified: leads.filter((l) => (QUALIFIED as readonly string[]).includes(l.status)).length,
      appointments: appts.length,
      completed: appts.filter((a) => a.status === "COMPLETED").length,
      deals: deals.find((d) => d.clientId === c.id)?._count._all ?? 0,
      salesValue: n(dv?._sum.dealValue),
      agencyRevenue: n(dv?._sum.agencyRevenue),
      received: n(paid.find((p) => p.clientId === c.id)?._sum.amount),
      outstanding: Math.max(0, outstanding),
      topCloser: top ? { name: personName(top.closerId), deals: top.deals } : null,
    };
  });
  rows.sort((a, b) => b.salesValue - a.salesValue || a.name.localeCompare(b.name));

  const totals = rows.reduce(
    (t, r) => ({
      leads: t.leads + r.leads,
      appointments: t.appointments + r.appointments,
      completed: t.completed + r.completed,
      deals: t.deals + r.deals,
      salesValue: t.salesValue + r.salesValue,
      agencyRevenue: t.agencyRevenue + r.agencyRevenue,
      received: t.received + r.received,
      outstanding: t.outstanding + r.outstanding,
    }),
    { leads: 0, appointments: 0, completed: 0, deals: 0, salesValue: 0, agencyRevenue: 0, received: 0, outstanding: 0 },
  );
  return { clients: rows, totals, currency: base, showFinance };
}

export type ClientsOverview = Awaited<ReturnType<typeof getClientsOverview>>;

/** Returns null when the client doesn't exist or is outside the viewer's scope. */
export async function getClientDetail(user: SessionUser, clientId: string, period: Period) {
  const ctx = await getScopeContext(user);
  const client = await db.client.findFirst({
    where: { AND: [clientWhere(ctx), { id: clientId }] },
    omit: { logo: true },
    include: {
      accountManager: { select: { firstName: true, lastName: true } },
      contacts: { orderBy: { isPrimary: "desc" }, take: 3 },
      campaigns: { where: campaignWhere(ctx), orderBy: { startDate: "desc" }, select: { id: true, name: true, status: true, startDate: true } },
    },
  });
  if (!client) return null;

  const inRange = rangeFilter(periodRange(period));
  const base = baseCurrency();
  const showFinance = user.permissions.has("finance.view");
  const dealScope: Prisma.DealWhereInput = { AND: [dealWhere(ctx), LIVE_DEAL, { clientId }, { closedAt: inRange }] };
  const leadScope: Prisma.LeadWhereInput = { AND: [leadWhere(ctx), { campaign: { clientId } }, { createdAt: inRange }] };
  const apptScope: Prisma.AppointmentWhereInput = { AND: [appointmentWhere(ctx), { lead: { campaign: { clientId } } }, { scheduledAt: inRange }] };

  const [leads, qualified, appts, completed, noShows, dealAgg, byCloser, bySetter, apptsBySetter, apptsByCloser, byCampaign, leadsByCampaign, recent, received, invoiced, invoicePaid] =
    await Promise.all([
      db.lead.count({ where: leadScope }),
      db.lead.count({ where: { AND: [leadScope, { status: { in: [...QUALIFIED] } }] } }),
      db.appointment.count({ where: apptScope }),
      db.appointment.count({ where: { AND: [apptScope, { status: "COMPLETED" }] } }),
      db.appointment.count({ where: { AND: [apptScope, { status: "NO_SHOW" }] } }),
      db.deal.aggregate({ where: { AND: [dealScope, { currency: base }] }, _sum: { dealValue: true, agencyRevenue: true }, _count: { _all: true } }),
      db.deal.groupBy({ by: ["closerId"], where: { AND: [dealScope, { closerId: { not: null } }] }, _count: { _all: true }, _sum: { dealValue: true } }),
      db.deal.groupBy({ by: ["setterId"], where: { AND: [dealScope, { setterId: { not: null } }] }, _count: { _all: true }, _sum: { dealValue: true } }),
      db.appointment.groupBy({ by: ["setterId"], where: { AND: [apptScope, { setterId: { not: null } }] }, _count: { _all: true } }),
      db.appointment.groupBy({ by: ["closerId"], where: { AND: [apptScope, { closerId: { not: null } }, { status: "COMPLETED" }] }, _count: { _all: true } }),
      db.deal.groupBy({ by: ["campaignId"], where: dealScope, _count: { _all: true }, _sum: { dealValue: true } }),
      db.lead.groupBy({ by: ["campaignId"], where: leadScope, _count: { _all: true } }),
      db.deal.findMany({
        where: { AND: [dealWhere(ctx), { clientId }, { closedAt: inRange }] },
        orderBy: { closedAt: "desc" },
        take: 10,
        select: {
          id: true, title: true, dealValue: true, currency: true, status: true, closedAt: true,
          closer: { select: { firstName: true, lastName: true } },
          setter: { select: { firstName: true, lastName: true } },
          campaign: { select: { name: true } },
        },
      }),
      showFinance
        ? db.payment.aggregate({ where: { direction: "INCOMING", currency: base, clientId, paidAt: inRange }, _sum: { amount: true } })
        : null,
      showFinance ? db.invoice.aggregate({ where: { ...OPEN_INVOICE, currency: base, clientId }, _sum: { amount: true } }) : null,
      showFinance
        ? db.payment.aggregate({ where: { direction: "INCOMING", currency: base, clientId, invoice: OPEN_INVOICE }, _sum: { amount: true } })
        : null,
    ]);

  // Salespeople: everyone who closed, set, or ran appointments for this client.
  const ids = new Set<string>();
  for (const r of byCloser) ids.add(r.closerId!);
  for (const r of bySetter) ids.add(r.setterId!);
  for (const r of apptsBySetter) ids.add(r.setterId!);
  for (const r of apptsByCloser) ids.add(r.closerId!);
  const employees = await db.employee.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, firstName: true, lastName: true, position: true },
  });
  const salespeople = employees
    .map((e) => {
      const c = byCloser.find((r) => r.closerId === e.id);
      const s = bySetter.find((r) => r.setterId === e.id);
      const completedAsCloser = apptsByCloser.find((r) => r.closerId === e.id)?._count._all ?? 0;
      return {
        id: e.id,
        name: `${e.firstName} ${e.lastName}`.trim(),
        position: e.position,
        dealsClosed: c?._count._all ?? 0,
        closedValue: n(c?._sum.dealValue),
        dealsSet: s?._count._all ?? 0,
        setValue: n(s?._sum.dealValue),
        appointmentsSet: apptsBySetter.find((r) => r.setterId === e.id)?._count._all ?? 0,
        completedAsCloser,
      };
    })
    .sort((a, b) => b.dealsClosed - a.dealsClosed || b.closedValue - a.closedValue || b.dealsSet - a.dealsSet || b.appointmentsSet - a.appointmentsSet);

  const campaigns = client.campaigns.map((cp) => {
    const d = byCampaign.find((r) => r.campaignId === cp.id);
    return {
      id: cp.id,
      name: cp.name,
      status: cp.status,
      leads: leadsByCampaign.find((r) => r.campaignId === cp.id)?._count._all ?? 0,
      deals: d?._count._all ?? 0,
      value: n(d?._sum.dealValue),
    };
  });

  // Monthly sales value, last 6 months (independent of the period picker).
  const months = lastMonths(6);
  const trend = await Promise.all(
    months.map(async (m) => {
      const r = await db.deal.aggregate({
        where: { AND: [dealWhere(ctx), LIVE_DEAL, { clientId }, { currency: base }, { closedAt: { gte: m.start, lt: m.end } }] },
        _sum: { dealValue: true },
        _count: { _all: true },
      });
      return { label: m.label, value: n(r._sum.dealValue), deals: r._count._all };
    }),
  );

  return {
    currency: base,
    showFinance,
    client: {
      id: client.id,
      name: client.companyName,
      industry: client.industry,
      country: client.country,
      status: client.status,
      website: client.website,
      accountManager: client.accountManager ? `${client.accountManager.firstName} ${client.accountManager.lastName}`.trim() : null,
      ownerName: [client.ownerFirstName, client.ownerLastName].filter(Boolean).join(" ") || null,
      logoVersion: client.logoMimeType && client.logoUpdatedAt ? client.logoUpdatedAt.getTime() : null,
      contacts: client.contacts.map((c) => ({ name: c.name, title: c.title, email: c.email, phone: c.phone, isPrimary: c.isPrimary })),
    },
    kpis: {
      leads,
      qualified,
      appointments: appts,
      completed,
      noShows,
      deals: dealAgg._count._all,
      salesValue: n(dealAgg._sum.dealValue),
      agencyRevenue: n(dealAgg._sum.agencyRevenue),
      received: received ? n(received._sum.amount) : null,
      outstanding: invoiced && invoicePaid ? Math.max(0, n(invoiced._sum.amount) - n(invoicePaid._sum.amount)) : null,
    },
    salespeople,
    campaigns,
    trend,
    recentDeals: recent.map((d) => ({
      id: d.id,
      title: d.title,
      value: n(d.dealValue),
      currency: d.currency,
      status: d.status,
      closedAt: d.closedAt,
      closer: d.closer ? `${d.closer.firstName} ${d.closer.lastName}`.trim() : null,
      setter: d.setter ? `${d.setter.firstName} ${d.setter.lastName}`.trim() : null,
      campaign: d.campaign?.name ?? null,
    })),
  };
}

export type ClientDetail = NonNullable<Awaited<ReturnType<typeof getClientDetail>>>;
