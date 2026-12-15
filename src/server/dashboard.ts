import "server-only";
import { Prisma, type LeadStatus } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import {
  appointmentWhere,
  campaignWhere,
  clientWhere,
  commissionWhere,
  dealWhere,
  employeeWhere,
  leadWhere,
} from "@/lib/rbac/scope-rules";
import { lastMonths, periodRange, rangeFilter, type Period } from "@/lib/dates";

/**
 * Command Center metrics. Every number here is computed from database rows at
 * request time and filtered by the viewer's data scope. Nothing is estimated.
 *
 * Definitions (also in docs/METRICS.md):
 *  - Revenue        = INCOMING payments received in the period (cash basis)
 *  - Expenses       = Expense rows incurred in the period
 *  - Commission paid= OUTGOING payments in the period that settle commissions
 *  - Net profit     = Revenue − Expenses − Commission paid
 *  - Sales value    = dealValue of non-cancelled deals closed in the period
 */

export function baseCurrency(): string {
  return (process.env.BASE_CURRENCY || "USD").toUpperCase();
}

export interface Money {
  amount: number;
  currency: string;
  /** Totals in other currencies that are NOT included in `amount` (no FX conversion yet). */
  other: { currency: string; amount: number }[];
}

function toMoney(rows: { currency: string; _sum: { [k: string]: Prisma.Decimal | null } }[], field: string): Money {
  const base = baseCurrency();
  let amount = 0;
  const other: Money["other"] = [];
  for (const r of rows) {
    const v = Number(r._sum[field] ?? 0);
    if (r.currency === base) amount += v;
    else if (v) other.push({ currency: r.currency, amount: v });
  }
  return { amount, currency: base, other };
}

const QUALIFIED_OR_LATER: LeadStatus[] = [
  "QUALIFIED",
  "APPOINTMENT_BOOKED",
  "APPOINTMENT_ATTENDED",
  "NEGOTIATION",
  "WON",
];
const CONTACTED_OR_LATER: LeadStatus[] = ["CONTACTED", ...QUALIFIED_OR_LATER, "LOST"];

export const PIPELINE: { status: LeadStatus; label: string }[] = [
  { status: "NEW", label: "New" },
  { status: "CONTACTED", label: "Contacted" },
  { status: "QUALIFIED", label: "Qualified" },
  { status: "APPOINTMENT_BOOKED", label: "Appt. booked" },
  { status: "APPOINTMENT_ATTENDED", label: "Appt. attended" },
  { status: "NEGOTIATION", label: "Negotiation" },
  { status: "WON", label: "Won" },
  { status: "LOST", label: "Lost" },
];

export async function getDashboard(user: SessionUser, period: Period) {
  const ctx = await getScopeContext(user);
  const range = periodRange(period);
  const inRange = rangeFilter(range);
  const week = rangeFilter(periodRange("week"));
  const month = rangeFilter(periodRange("month"));
  const showFinance = user.permissions.has("finance.view");

  const lw = leadWhere(ctx);
  const dw: Prisma.DealWhereInput = { AND: [dealWhere(ctx), { status: { notIn: ["CANCELLED", "REFUNDED"] } }] };
  const aw = appointmentWhere(ctx);
  const ew = employeeWhere(ctx);

  // ── Business & sales counts (scoped) ──
  const [
    activeClients,
    activeCampaigns,
    totalEmployees,
    totalLeads,
    newLeads,
    qualifiedLeads,
    contactedLeads,
    wonLeads,
    apptsBooked,
    apptsCompleted,
    apptsNoShow,
    dealsClosed,
    salesValue,
    pipelineGroups,
  ] = await Promise.all([
    db.client.count({ where: { AND: [clientWhere(ctx), { status: "ACTIVE" }] } }),
    db.campaign.count({ where: { AND: [campaignWhere(ctx), { status: "ACTIVE" }] } }),
    db.employee.count({ where: { AND: [ew, { status: { in: ["ACTIVE", "ONBOARDING", "ON_LEAVE"] } }] } }),
    db.lead.count({ where: lw }),
    db.lead.count({ where: { AND: [lw, { createdAt: inRange }] } }),
    db.lead.count({ where: { AND: [lw, { createdAt: inRange }, { status: { in: QUALIFIED_OR_LATER } }] } }),
    db.lead.count({ where: { AND: [lw, { createdAt: inRange }, { status: { in: CONTACTED_OR_LATER } }] } }),
    db.lead.count({ where: { AND: [lw, { createdAt: inRange }, { status: "WON" }] } }),
    db.appointment.count({ where: { AND: [aw, { createdAt: inRange }] } }),
    db.appointment.count({ where: { AND: [aw, { scheduledAt: inRange }, { status: "COMPLETED" }] } }),
    db.appointment.count({ where: { AND: [aw, { scheduledAt: inRange }, { status: "NO_SHOW" }] } }),
    db.deal.count({ where: { AND: [dw, { closedAt: inRange }] } }),
    db.deal.groupBy({ by: ["currency"], where: { AND: [dw, { closedAt: inRange }] }, _sum: { dealValue: true } }),
    db.lead.groupBy({ by: ["status"], where: lw, _count: { _all: true } }),
  ]);

  const pipelineCounts = new Map(pipelineGroups.map((g) => [g.status, g._count._all]));
  const pipeline = PIPELINE.map((p) => ({ ...p, count: pipelineCounts.get(p.status) ?? 0 }));

  // ── Finance (only for finance.view, which is agency-wide) ──
  let finance: Awaited<ReturnType<typeof getFinance>> | null = null;
  if (showFinance) finance = await getFinance(inRange, week, month);

  // ── Commissions (scoped: reps see their own) ──
  const commissionGroups = user.permissions.has("commissions.view")
    ? await db.commissionRecord.groupBy({
        by: ["status", "currency"],
        where: commissionWhere(ctx),
        _sum: { amount: true },
      })
    : [];
  const sumCommission = (statuses: string[]) =>
    toMoney(
      commissionGroups
        .filter((g) => statuses.includes(g.status))
        .map((g) => ({ currency: g.currency, _sum: { amount: g._sum.amount } })),
      "amount",
    );
  const commissions = user.permissions.has("commissions.view")
    ? {
        expected: sumCommission(["PENDING", "VERIFIED"]),
        approved: sumCommission(["APPROVED"]),
        outstanding: sumCommission(["PAYABLE"]),
        paid: sumCommission(["PAID"]),
      }
    : null;

  const [performers, targets, tasks, activity, revenueTrend, employeeActivity] = await Promise.all([
    getTopPerformers(dw, inRange),
    getTargetProgress(ew),
    getTasks(ctx.scope === "ALL" ? {} : { assignee: { is: ew } }),
    getActivityFeed(user, ctx, showFinance),
    showFinance ? getRevenueTrend() : Promise.resolve(null),
    getEmployeeActivity(ew, inRange),
  ]);

  return {
    period,
    range,
    currency: baseCurrency(),
    business: { activeClients, activeCampaigns, totalEmployees },
    sales: {
      totalLeads,
      newLeads,
      qualifiedLeads,
      contactedLeads,
      wonLeads,
      apptsBooked,
      apptsCompleted,
      apptsNoShow,
      dealsClosed,
      salesValue: toMoney(salesValue, "dealValue"),
    },
    pipeline,
    finance,
    commissions,
    performers,
    targets,
    tasks,
    activity,
    revenueTrend,
    employeeActivity,
  };
}

export type DashboardData = Awaited<ReturnType<typeof getDashboard>>;

type DateFilter = ReturnType<typeof rangeFilter>;

async function getFinance(inRange: DateFilter, week: DateFilter, month: DateFilter) {
  const sumPayments = (direction: "INCOMING" | "OUTGOING", paidAt?: DateFilter, extra: Prisma.PaymentWhereInput = {}) =>
    db.payment.groupBy({
      by: ["currency"],
      where: { direction, ...(paidAt ? { paidAt } : {}), ...extra },
      _sum: { amount: true },
    });

  const [revAll, revPeriod, revWeek, revMonth, expenses, payouts, openInvoices, invoicePayments] = await Promise.all([
    sumPayments("INCOMING"),
    sumPayments("INCOMING", inRange),
    sumPayments("INCOMING", week),
    sumPayments("INCOMING", month),
    db.expense.groupBy({ by: ["currency"], where: { incurredAt: inRange }, _sum: { amount: true } }),
    sumPayments("OUTGOING", inRange, { commissions: { some: {} } }),
    db.invoice.groupBy({
      by: ["currency"],
      where: { status: { in: ["SENT", "PARTIALLY_PAID", "OVERDUE"] } },
      _sum: { amount: true },
    }),
    db.payment.groupBy({
      by: ["currency"],
      where: { direction: "INCOMING", invoice: { status: { in: ["SENT", "PARTIALLY_PAID", "OVERDUE"] } } },
      _sum: { amount: true },
    }),
  ]);

  const revenue = toMoney(revPeriod, "amount");
  const exp = toMoney(expenses, "amount");
  const paid = toMoney(payouts, "amount");
  const invoiced = toMoney(openInvoices, "amount");
  const settled = toMoney(invoicePayments, "amount");

  return {
    totalRevenue: toMoney(revAll, "amount"),
    periodRevenue: revenue,
    weeklyRevenue: toMoney(revWeek, "amount"),
    monthlyRevenue: toMoney(revMonth, "amount"),
    expenses: exp,
    commissionPayouts: paid,
    netProfit: { amount: revenue.amount - exp.amount - paid.amount, currency: revenue.currency, other: [] },
    outstandingClientPayments: {
      amount: Math.max(0, invoiced.amount - settled.amount),
      currency: invoiced.currency,
      other: [],
    } satisfies Money,
  };
}

async function getRevenueTrend() {
  const months = lastMonths(6);
  const base = baseCurrency();
  const rows = await Promise.all(
    months.map(async (m) => {
      const [rev, exp] = await Promise.all([
        db.payment.aggregate({
          where: { direction: "INCOMING", currency: base, paidAt: { gte: m.start, lt: m.end } },
          _sum: { amount: true },
        }),
        db.expense.aggregate({
          where: { currency: base, incurredAt: { gte: m.start, lt: m.end } },
          _sum: { amount: true },
        }),
      ]);
      return { label: m.label, revenue: Number(rev._sum.amount ?? 0), expenses: Number(exp._sum.amount ?? 0) };
    }),
  );
  return rows;
}

async function getTopPerformers(dw: Prisma.DealWhereInput, inRange: DateFilter) {
  const base = baseCurrency();
  const where: Prisma.DealWhereInput = { AND: [dw, { closedAt: inRange }, { currency: base }] };
  const [closers, setters] = await Promise.all([
    db.deal.groupBy({
      by: ["closerId"],
      where: { AND: [where, { closerId: { not: null } }] },
      _sum: { dealValue: true },
      _count: { _all: true },
      orderBy: { _sum: { dealValue: "desc" } },
      take: 5,
    }),
    db.deal.groupBy({
      by: ["setterId"],
      where: { AND: [where, { setterId: { not: null } }] },
      _sum: { dealValue: true },
      _count: { _all: true },
      orderBy: { _count: { setterId: "desc" } },
      take: 5,
    }),
  ]);
  const ids = [...closers.map((c) => c.closerId!), ...setters.map((s) => s.setterId!)];
  const people = await db.employee.findMany({
    where: { id: { in: ids } },
    select: { id: true, firstName: true, lastName: true, position: true },
  });
  const name = (id: string) => {
    const p = people.find((x) => x.id === id);
    return p ? `${p.firstName} ${p.lastName}` : "Unknown";
  };
  return {
    closers: closers.map((c) => ({
      employeeId: c.closerId!,
      name: name(c.closerId!),
      deals: c._count._all,
      value: Number(c._sum.dealValue ?? 0),
    })),
    setters: setters.map((s) => ({
      employeeId: s.setterId!,
      name: name(s.setterId!),
      deals: s._count._all,
      value: Number(s._sum.dealValue ?? 0),
    })),
  };
}

/**
 * Targets whose period contains today, with actuals computed from records.
 * Supported here: REVENUE (closed deal value), DEALS_CLOSED, APPOINTMENTS_BOOKED,
 * QUALIFIED_LEADS, CALLS_MADE. Other metrics show the target without an actual.
 */
async function getTargetProgress(ew: Prisma.EmployeeWhereInput) {
  const today = new Date();
  const targets = await db.target.findMany({
    where: {
      periodStart: { lte: today },
      periodEnd: { gte: today },
      OR: [{ employee: { is: ew } }, { teamId: { not: null } }, { employeeId: null, teamId: null, campaignId: null }],
    },
    include: {
      employee: { select: { firstName: true, lastName: true, userId: true } },
      team: { select: { name: true, members: { select: { id: true } } } },
    },
    orderBy: { periodEnd: "asc" },
    take: 12,
  });

  const base = baseCurrency();
  return Promise.all(
    targets.map(async (t) => {
      const employeeIds = t.employeeId ? [t.employeeId] : t.team ? t.team.members.map((m) => m.id) : null;
      const window = { gte: t.periodStart, lte: new Date(t.periodEnd.getTime() + 86_400_000 - 1) };
      const byPerson = <T,>(fn: (ids: string[]) => T) => (employeeIds ? fn(employeeIds) : undefined);
      let actual: number | null = null;
      switch (t.metric) {
        case "REVENUE": {
          const r = await db.deal.aggregate({
            where: {
              closedAt: window,
              currency: base,
              status: { notIn: ["CANCELLED", "REFUNDED"] },
              ...(employeeIds ? { OR: [{ closerId: { in: employeeIds } }, { setterId: { in: employeeIds } }] } : {}),
            },
            _sum: { dealValue: true },
          });
          actual = Number(r._sum.dealValue ?? 0);
          break;
        }
        case "DEALS_CLOSED":
          actual = await db.deal.count({
            where: {
              closedAt: window,
              status: { notIn: ["CANCELLED", "REFUNDED"] },
              ...(byPerson((ids) => ({ OR: [{ closerId: { in: ids } }, { setterId: { in: ids } }] })) ?? {}),
            },
          });
          break;
        case "APPOINTMENTS_BOOKED":
          actual = await db.appointment.count({
            where: { createdAt: window, ...(byPerson((ids) => ({ setterId: { in: ids } })) ?? {}) },
          });
          break;
        case "APPOINTMENTS_ATTENDED":
          actual = await db.appointment.count({
            where: {
              scheduledAt: window,
              status: "COMPLETED",
              ...(byPerson((ids) => ({ OR: [{ setterId: { in: ids } }, { closerId: { in: ids } }] })) ?? {}),
            },
          });
          break;
        case "CALLS_MADE": {
          const userIds = employeeIds
            ? (await db.employee.findMany({ where: { id: { in: employeeIds } }, select: { userId: true } }))
                .map((e) => e.userId)
                .filter((x): x is string => !!x)
            : null;
          actual = await db.leadActivity.count({
            where: { type: "CALL", createdAt: window, ...(userIds ? { actorId: { in: userIds } } : {}) },
          });
          break;
        }
        case "QUALIFIED_LEADS":
          actual = await db.leadActivity.count({
            where: {
              type: "STATUS_CHANGE",
              createdAt: window,
              metadata: { path: ["to"], equals: "QUALIFIED" },
              ...(employeeIds ? { lead: { ownerId: { in: employeeIds } } } : {}),
            },
          });
          break;
        default:
          actual = null;
      }
      return {
        id: t.id,
        label: t.employee
          ? `${t.employee.firstName} ${t.employee.lastName}`
          : t.team
            ? `Team: ${t.team.name}`
            : "Agency",
        scope: t.employeeId ? "employee" : t.teamId ? "team" : t.campaignId ? "campaign" : "agency",
        metric: t.metric,
        period: t.period,
        target: Number(t.targetValue),
        actual,
        isMoney: t.metric === "REVENUE",
      };
    }),
  );
}

async function getTasks(scopeWhere: Prisma.TaskWhereInput) {
  const where: Prisma.TaskWhereInput = { AND: [scopeWhere, { status: { in: ["OPEN", "IN_PROGRESS"] } }] };
  const [count, overdue, items] = await Promise.all([
    db.task.count({ where }),
    db.task.count({ where: { AND: [where, { dueAt: { lt: new Date() } }] } }),
    db.task.findMany({
      where,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { priority: "desc" }],
      take: 6,
      include: { assignee: { select: { firstName: true, lastName: true } } },
    }),
  ]);
  return { count, overdue, items };
}

export type ActivityKind = "client" | "lead" | "employee" | "appointment" | "deal" | "payment" | "notification";

async function getActivityFeed(
  user: SessionUser,
  ctx: Awaited<ReturnType<typeof getScopeContext>>,
  showFinance: boolean,
) {
  const take = 8;
  const [clients, leads, employees, appts, deals, payments, notifications] = await Promise.all([
    db.client.findMany({ where: clientWhere(ctx), orderBy: { createdAt: "desc" }, take, select: { id: true, companyName: true, createdAt: true } }),
    db.lead.findMany({ where: leadWhere(ctx), orderBy: { createdAt: "desc" }, take, select: { id: true, fullName: true, company: true, createdAt: true } }),
    db.employee.findMany({ where: employeeWhere(ctx), orderBy: { createdAt: "desc" }, take, select: { id: true, firstName: true, lastName: true, position: true, createdAt: true } }),
    db.appointment.findMany({ where: appointmentWhere(ctx), orderBy: { createdAt: "desc" }, take, select: { id: true, createdAt: true, scheduledAt: true, lead: { select: { fullName: true } } } }),
    db.deal.findMany({ where: dealWhere(ctx), orderBy: { closedAt: "desc" }, take, select: { id: true, title: true, closedAt: true, dealValue: true, currency: true } }),
    showFinance
      ? db.payment.findMany({ where: { direction: "INCOMING" }, orderBy: { paidAt: "desc" }, take, select: { id: true, paidAt: true, amount: true, currency: true, client: { select: { companyName: true } } } })
      : Promise.resolve([]),
    db.notification.findMany({ where: { userId: user.id, readAt: null }, orderBy: { createdAt: "desc" }, take, select: { id: true, title: true, body: true, severity: true, createdAt: true } }),
  ]);

  type Item = { id: string; kind: ActivityKind; title: string; detail?: string; at: Date; severity?: string };
  const items: Item[] = [
    ...clients.map((c) => ({ id: `c-${c.id}`, kind: "client" as const, title: "New client", detail: c.companyName, at: c.createdAt })),
    ...leads.map((l) => ({ id: `l-${l.id}`, kind: "lead" as const, title: "New lead", detail: [l.fullName, l.company].filter(Boolean).join(" · "), at: l.createdAt })),
    ...employees.map((e) => ({ id: `e-${e.id}`, kind: "employee" as const, title: "New employee", detail: `${e.firstName} ${e.lastName}`, at: e.createdAt })),
    ...appts.map((a) => ({ id: `a-${a.id}`, kind: "appointment" as const, title: "Appointment booked", detail: a.lead.fullName, at: a.createdAt })),
    ...deals.map((d) => ({ id: `d-${d.id}`, kind: "deal" as const, title: "Deal closed", detail: `${d.title} · ${d.currency} ${Number(d.dealValue).toLocaleString("en-US")}`, at: d.closedAt })),
    ...payments.map((p) => ({ id: `p-${p.id}`, kind: "payment" as const, title: "Payment received", detail: `${p.client?.companyName ?? "Client"} · ${p.currency} ${Number(p.amount).toLocaleString("en-US")}`, at: p.paidAt })),
    ...notifications.map((n) => ({ id: `n-${n.id}`, kind: "notification" as const, title: n.title, detail: n.body ?? undefined, at: n.createdAt, severity: n.severity })),
  ];
  return items.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 15);
}

/** Per-employee activity in the period, for employees in the viewer's scope. */
async function getEmployeeActivity(ew: Prisma.EmployeeWhereInput, inRange: DateFilter) {
  const employees = await db.employee.findMany({
    where: { AND: [ew, { status: { in: ["ACTIVE", "ONBOARDING"] } }, { position: { in: ["APPOINTMENT_SETTER", "SALES_CLOSER", "SALES_MANAGER"] } }] },
    select: { id: true, firstName: true, lastName: true, position: true, userId: true },
    take: 200,
  });
  if (!employees.length) return [];
  const ids = employees.map((e) => e.id);
  const userIds = employees.map((e) => e.userId).filter((x): x is string => !!x);
  const base = baseCurrency();
  const [acts, calls, set, closed] = await Promise.all([
    db.leadActivity.groupBy({ by: ["actorId"], where: { actorId: { in: userIds }, createdAt: inRange }, _count: { _all: true } }),
    db.leadActivity.groupBy({ by: ["actorId"], where: { actorId: { in: userIds }, createdAt: inRange, type: "CALL" }, _count: { _all: true } }),
    db.appointment.groupBy({ by: ["setterId"], where: { setterId: { in: ids }, createdAt: inRange }, _count: { _all: true } }),
    db.deal.groupBy({
      by: ["closerId"],
      where: { closerId: { in: ids }, closedAt: inRange, currency: base, status: { notIn: ["CANCELLED", "REFUNDED"] } },
      _count: { _all: true },
      _sum: { dealValue: true },
    }),
  ]);
  const byUser = (rows: { actorId: string | null; _count: { _all: number } }[], uid: string | null) =>
    rows.find((r) => r.actorId === uid)?._count._all ?? 0;
  return employees
    .map((e) => {
      const c = closed.find((r) => r.closerId === e.id);
      return {
        employeeId: e.id,
        name: `${e.firstName} ${e.lastName}`,
        position: e.position,
        activities: e.userId ? byUser(acts, e.userId) : 0,
        calls: e.userId ? byUser(calls, e.userId) : 0,
        appointmentsSet: set.find((r) => r.setterId === e.id)?._count._all ?? 0,
        dealsClosed: c?._count._all ?? 0,
        revenue: Number(c?._sum.dealValue ?? 0),
      };
    })
    .sort((a, b) => b.revenue - a.revenue || b.activities - a.activities)
    .slice(0, 10);
}
