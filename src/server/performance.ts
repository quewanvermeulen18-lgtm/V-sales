import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { campaignWhere, employeeWhere, leadWhere } from "@/lib/rbac/scope-rules";
import { lastMonths, periodRange, type DateRange, type Period } from "@/lib/dates";
import { sumInBase } from "@/lib/finance";
import { funnelFromStatuses, previousRange, ratio, responseStats } from "@/lib/performance";
import { baseCurrency } from "@/server/dashboard";
import { loadRates } from "@/server/finance";

/**
 * Performance Centre metrics. Every figure is counted from source rows
 * (activities, appointments, deals, leads) for the period and filtered by the
 * viewer's data scope. Money is converted to the base currency with the
 * manual exchange rates; amounts without a rate are reported, not guessed.
 *
 * Definitions:
 *  - Calls / touches   = CALL / any outreach activity logged by the person
 *  - Leads contacted   = distinct leads the person logged outreach on
 *  - Appointments set  = appointments booked by the person as setter (by booking date)
 *  - Show rate         = attended ÷ (attended + no-show), setter's appointments due in the period
 *  - Calls held        = closer's attended appointments in the period
 *  - Deals             = sales closed in the period, not cancelled or refunded
 *  - Close rate        = deals closed ÷ calls held (as closer)
 *  - Revenue           = agency revenue on those deals (what the agency earns)
 */

const OUTREACH = ["CALL", "EMAIL", "WHATSAPP", "SMS", "MEETING"] as const;
const LIVE_DEAL = { notIn: ["CANCELLED", "REFUNDED"] } as Prisma.EnumDealStatusFilter;
const SALES_POSITIONS = ["APPOINTMENT_SETTER", "SALES_CLOSER", "SALES_MANAGER"] as const;

export interface PerformanceFilters {
  period: Period;
  teamId?: string;
  campaignId?: string;
}

export function parsePerformanceFilters(sp: Record<string, string | undefined>, isPeriod: (v: unknown) => v is Period): PerformanceFilters {
  return {
    period: isPeriod(sp.period) ? sp.period : "month",
    teamId: sp.team?.slice(0, 40) || undefined,
    campaignId: sp.campaign?.slice(0, 40) || undefined,
  };
}

type Range = DateRange;
const within = (r: Range) => (r.start ? { gte: r.start, lte: r.end } : { lte: r.end });

export interface PersonMetrics {
  employeeId: string;
  name: string;
  position: string;
  teamId: string | null;
  team: string | null;
  calls: number;
  touches: number;
  leadsContacted: number;
  appointmentsSet: number;
  attendedAsSetter: number;
  noShowsAsSetter: number;
  showRate: number | null;
  dealsSet: number;
  callsHeld: number;
  dealsClosed: number;
  closeRate: number | null;
  salesValue: number;
  revenue: number;
  avgDealValue: number | null;
  unconverted: Record<string, number>;
}

/** Metrics per person for a set of employees over one range. */
export async function personMetrics(employees: { id: string; firstName: string; lastName: string; position: string; userId: string | null; teamId: string | null; team: { name: string } | null }[], range: Range, campaignId?: string): Promise<PersonMetrics[]> {
  if (!employees.length) return [];
  const ids = employees.map((e) => e.id);
  const userIds = employees.map((e) => e.userId).filter((x): x is string => !!x);
  const leadF: Prisma.LeadWhereInput = campaignId ? { campaignId } : {};
  const t = within(range);
  const base = baseCurrency();
  const [rates, outreach, contacted, set, setOutcomes, held, deals] = await Promise.all([
    loadRates(),
    db.leadActivity.groupBy({ by: ["actorId", "type"], where: { actorId: { in: userIds }, type: { in: [...OUTREACH] }, createdAt: t, lead: leadF }, _count: { _all: true } }),
    db.leadActivity.groupBy({ by: ["actorId", "leadId"], where: { actorId: { in: userIds }, type: { in: [...OUTREACH] }, createdAt: t, lead: leadF } }),
    db.appointment.groupBy({ by: ["setterId"], where: { setterId: { in: ids }, createdAt: t, lead: leadF }, _count: { _all: true } }),
    db.appointment.groupBy({ by: ["setterId", "status"], where: { setterId: { in: ids }, scheduledAt: t, status: { in: ["COMPLETED", "NO_SHOW"] }, lead: leadF }, _count: { _all: true } }),
    db.appointment.groupBy({ by: ["closerId"], where: { closerId: { in: ids }, scheduledAt: t, status: "COMPLETED", lead: leadF }, _count: { _all: true } }),
    db.deal.findMany({
      where: { OR: [{ closerId: { in: ids } }, { setterId: { in: ids } }], closedAt: t, status: LIVE_DEAL, ...(campaignId ? { campaignId } : {}) },
      select: { closerId: true, setterId: true, dealValue: true, agencyRevenue: true, currency: true, closedAt: true },
    }),
  ]);
  return employees.map((e) => {
    const mine = (r: { actorId: string | null }) => !!e.userId && r.actorId === e.userId;
    const calls = outreach.filter((r) => mine(r) && r.type === "CALL").reduce((s, r) => s + r._count._all, 0);
    const touches = outreach.filter(mine).reduce((s, r) => s + r._count._all, 0);
    const attended = setOutcomes.find((r) => r.setterId === e.id && r.status === "COMPLETED")?._count._all ?? 0;
    const noShows = setOutcomes.find((r) => r.setterId === e.id && r.status === "NO_SHOW")?._count._all ?? 0;
    const closed = deals.filter((d) => d.closerId === e.id);
    const value = sumInBase(closed.map((d) => ({ amount: Number(d.dealValue), currency: d.currency, on: d.closedAt })), base, rates);
    const revenue = sumInBase(closed.map((d) => ({ amount: Number(d.agencyRevenue), currency: d.currency, on: d.closedAt })), base, rates);
    const callsHeld = held.find((r) => r.closerId === e.id)?._count._all ?? 0;
    return {
      employeeId: e.id,
      name: `${e.firstName} ${e.lastName}`.trim(),
      position: e.position,
      teamId: e.teamId,
      team: e.team?.name ?? null,
      calls,
      touches,
      leadsContacted: contacted.filter(mine).length,
      appointmentsSet: set.find((r) => r.setterId === e.id)?._count._all ?? 0,
      attendedAsSetter: attended,
      noShowsAsSetter: noShows,
      showRate: ratio(attended, attended + noShows),
      dealsSet: deals.filter((d) => d.setterId === e.id).length,
      callsHeld,
      dealsClosed: closed.length,
      closeRate: ratio(closed.length, callsHeld),
      salesValue: value.total,
      revenue: revenue.total,
      avgDealValue: closed.length && !Object.keys(value.unconverted).length ? value.total / closed.length : null,
      unconverted: value.unconverted,
    };
  });
}

async function scopedEmployees(user: SessionUser, f: { teamId?: string; employeeId?: string }) {
  const ctx = await getScopeContext(user);
  return db.employee.findMany({
    where: {
      AND: [
        employeeWhere(ctx),
        { status: { in: ["ACTIVE", "ONBOARDING", "ON_LEAVE"] }, position: { in: [...SALES_POSITIONS] } },
        f.teamId ? { teamId: f.teamId } : {},
        f.employeeId ? { id: f.employeeId } : {},
      ],
    },
    select: { id: true, firstName: true, lastName: true, position: true, userId: true, teamId: true, team: { select: { name: true } } },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    take: 300,
  });
}

export function totals(rows: PersonMetrics[]) {
  const s = (k: keyof PersonMetrics) => rows.reduce((t, r) => t + (r[k] as number), 0);
  const attended = s("attendedAsSetter");
  const noShows = s("noShowsAsSetter");
  const deals = s("dealsClosed");
  const unconverted: Record<string, number> = {};
  for (const r of rows) for (const [c, v] of Object.entries(r.unconverted)) unconverted[c] = Math.round(((unconverted[c] ?? 0) + v) * 100) / 100;
  return {
    calls: s("calls"),
    touches: s("touches"),
    leadsContacted: s("leadsContacted"),
    appointmentsSet: s("appointmentsSet"),
    showRate: ratio(attended, attended + noShows),
    callsHeld: s("callsHeld"),
    dealsClosed: deals,
    closeRate: ratio(deals, s("callsHeld")),
    salesValue: Math.round(s("salesValue") * 100) / 100,
    revenue: Math.round(s("revenue") * 100) / 100,
    avgDealValue: deals && !Object.keys(unconverted).length ? s("salesValue") / deals : null,
    unconverted,
  };
}
export type PerformanceTotals = ReturnType<typeof totals>;

/** Metrics for every active sales employee (agency-wide, no viewer scope). For automations only. */
export async function agencySalesMetrics(range: Range) {
  const employees = await db.employee.findMany({
    where: { status: { in: ["ACTIVE", "ONBOARDING", "ON_LEAVE"] }, position: { in: [...SALES_POSITIONS] } },
    select: { id: true, firstName: true, lastName: true, position: true, userId: true, teamId: true, team: { select: { name: true } } },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  return personMetrics(employees, range);
}

async function funnel(user: SessionUser, range: Range, f: { teamId?: string; campaignId?: string; ownerId?: string }) {
  const ctx = await getScopeContext(user);
  const rows = await db.lead.groupBy({
    by: ["status"],
    where: { AND: [leadWhere(ctx), { createdAt: within(range) }, f.campaignId ? { campaignId: f.campaignId } : {}, f.teamId ? { owner: { teamId: f.teamId } } : {}, f.ownerId ? { ownerId: f.ownerId } : {}] },
    _count: { _all: true },
  });
  return funnelFromStatuses(Object.fromEntries(rows.map((r) => [r.status, r._count._all])));
}

/**
 * First-reply speed on enquiries received through the integrations API. Leads
 * typed in or uploaded by staff are left out: their created time isn't when
 * the person enquired.
 */
async function responseTimes(user: SessionUser, range: Range, f: { teamId?: string; campaignId?: string }) {
  const ctx = await getScopeContext(user);
  const leads = await db.lead.findMany({
    where: {
      AND: [
        leadWhere(ctx),
        { createdAt: within(range), activities: { some: { type: "IMPORT", metadata: { path: ["apiKeyId"], string_starts_with: "" } } } },
        f.campaignId ? { campaignId: f.campaignId } : {},
        f.teamId ? { owner: { teamId: f.teamId } } : {},
      ],
    },
    select: { createdAt: true, activities: { where: { type: { in: [...OUTREACH] } }, orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } } },
  });
  return responseStats(leads.map((l) => ({ receivedAt: l.createdAt, firstReplyAt: l.activities[0]?.createdAt ?? null })), new Date());
}

/** Leaderboards, team comparison, campaign comparison and the lead funnel for one period. */
export async function getPerformance(user: SessionUser, f: PerformanceFilters) {
  const now = new Date();
  const range = periodRange(f.period, now);
  const prev = previousRange(f.period, now);
  const employees = await scopedEmployees(user, { teamId: f.teamId });
  const [people, prevPeople, leadFunnel, campaigns, response] = await Promise.all([
    personMetrics(employees, range, f.campaignId),
    prev ? personMetrics(employees, prev, f.campaignId) : Promise.resolve(null),
    funnel(user, range, f),
    campaignComparison(user, range, f.teamId),
    responseTimes(user, range, f),
  ]);

  const teams = new Map<string, { teamId: string | null; name: string; rows: PersonMetrics[] }>();
  for (const p of people) {
    const k = p.teamId ?? "_none";
    const g = teams.get(k) ?? { teamId: p.teamId, name: p.team ?? "No team", rows: [] };
    g.rows.push(p);
    teams.set(k, g);
  }

  const closers = people.filter((p) => p.position !== "APPOINTMENT_SETTER" && (p.dealsClosed || p.callsHeld || p.position === "SALES_CLOSER"));
  const setters = people.filter((p) => p.position !== "SALES_CLOSER" && (p.appointmentsSet || p.touches || p.position === "APPOINTMENT_SETTER"));
  return {
    base: baseCurrency(),
    range,
    hasPrevious: !!prev,
    totals: totals(people),
    previous: prevPeople ? totals(prevPeople) : null,
    people,
    closers: [...closers].sort((a, b) => b.revenue - a.revenue || b.salesValue - a.salesValue || b.dealsClosed - a.dealsClosed),
    setters: [...setters].sort((a, b) => b.appointmentsSet - a.appointmentsSet || b.attendedAsSetter - a.attendedAsSetter || b.touches - a.touches),
    teams: [...teams.values()].map((t) => ({ teamId: t.teamId, name: t.name, members: t.rows.length, ...totals(t.rows) })).sort((a, b) => b.revenue - a.revenue),
    funnel: leadFunnel,
    campaigns,
    response,
  };
}

/** Per-campaign results in the period: leads, appointments, attendance, deals and money. */
async function campaignComparison(user: SessionUser, range: Range, teamId?: string) {
  const ctx = await getScopeContext(user);
  const t = within(range);
  const camps = await db.campaign.findMany({ where: campaignWhere(ctx), select: { id: true, name: true, status: true, client: { select: { companyName: true } } } });
  if (!camps.length) return [];
  const ids = camps.map((c) => c.id);
  const team: Prisma.LeadWhereInput = teamId ? { owner: { teamId } } : {};
  const lw = leadWhere(ctx);
  const [rates, leads, appts, deals] = await Promise.all([
    loadRates(),
    db.lead.groupBy({ by: ["campaignId"], where: { AND: [lw, team, { campaignId: { in: ids }, createdAt: t }] }, _count: { _all: true } }),
    db.appointment.findMany({ where: { scheduledAt: t, lead: { AND: [lw, team, { campaignId: { in: ids } }] } }, select: { status: true, lead: { select: { campaignId: true } } } }),
    db.deal.findMany({ where: { campaignId: { in: ids }, closedAt: t, status: LIVE_DEAL, ...(teamId ? { closer: { teamId } } : {}) }, select: { campaignId: true, dealValue: true, agencyRevenue: true, currency: true, closedAt: true } }),
  ]);
  const base = baseCurrency();
  return camps
    .map((c) => {
      const a = appts.filter((x) => x.lead.campaignId === c.id);
      const attended = a.filter((x) => x.status === "COMPLETED").length;
      const noShow = a.filter((x) => x.status === "NO_SHOW").length;
      const d = deals.filter((x) => x.campaignId === c.id);
      const value = sumInBase(d.map((x) => ({ amount: Number(x.dealValue), currency: x.currency, on: x.closedAt })), base, rates);
      const revenue = sumInBase(d.map((x) => ({ amount: Number(x.agencyRevenue), currency: x.currency, on: x.closedAt })), base, rates);
      const leadCount = leads.find((x) => x.campaignId === c.id)?._count._all ?? 0;
      return { id: c.id, name: c.name, client: c.client.companyName, status: c.status, leads: leadCount, appointments: a.length, attended, showRate: ratio(attended, attended + noShow), deals: d.length, leadToDeal: ratio(d.length, leadCount), salesValue: value.total, revenue: revenue.total, unconverted: value.unconverted };
    })
    .filter((c) => c.leads || c.appointments || c.deals || c.status === "ACTIVE")
    .sort((a, b) => b.revenue - a.revenue || b.deals - a.deals);
}

/** One person's scorecard: this period vs the previous one, 6-month trend and their lead funnel. */
export async function getScorecard(user: SessionUser, employeeId: string, period: Period) {
  const [e] = await scopedEmployees(user, { employeeId });
  if (!e) return null;
  const now = new Date();
  const range = periodRange(period, now);
  const prev = previousRange(period, now);
  const months = lastMonths(6, now);
  const [cur, before, trend, leadFunnel] = await Promise.all([
    personMetrics([e], range),
    prev ? personMetrics([e], prev) : Promise.resolve(null),
    Promise.all(months.map((m) => personMetrics([e], { start: m.start, end: new Date(Math.min(m.end.getTime() - 1, now.getTime())) }).then(([r]) => ({ label: m.label, ...r! })))),
    funnel(user, range, { ownerId: e.id }),
  ]);
  return { base: baseCurrency(), employee: { id: e.id, name: `${e.firstName} ${e.lastName}`.trim(), position: e.position, team: e.team?.name ?? null }, metrics: cur[0]!, previous: before?.[0] ?? null, trend, funnel: leadFunnel };
}
