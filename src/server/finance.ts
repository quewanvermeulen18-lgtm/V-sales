import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere, commissionWhere, dealWhere } from "@/lib/rbac/scope-rules";
import { lastMonths, periodRange, rangeFilter, type Period } from "@/lib/dates";
import { COMMISSION_STATUSES, INVOICE_STATUSES, isPastDue, OPEN_INVOICE_STATUSES, sumInBase, type InvoiceStatus, type Rate } from "@/lib/finance";
import { baseCurrency } from "@/server/dashboard";

const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
const cents = (x: number) => Math.round(x * 100) / 100;
const DAY = 86_400_000;

export async function loadRates(): Promise<Rate[]> {
  const rows = await db.exchangeRate.findMany({ select: { currency: true, rateToBase: true, effectiveDate: true } });
  return rows.map((r) => ({ currency: r.currency, rateToBase: n(r.rateToBase), effectiveDate: r.effectiveDate }));
}

/** Amount in the base currency plus what could not be converted (no rate on file). */
export interface BaseMoney {
  total: number;
  unconverted: Record<string, number>;
}

/** Status shown for an invoice: an open invoice past its due date reads as overdue even before anyone touches it. */
export function displayInvoiceStatus(status: InvoiceStatus, dueAt: Date, today = new Date()): InvoiceStatus {
  return OPEN_INVOICE_STATUSES.includes(status) && isPastDue(dueAt, today) ? "OVERDUE" : status;
}

/**
 * Financial Centre overview. Every figure is a sum of recorded rows:
 *  - Cash received   = INCOMING payments in the period
 *  - Expenses        = Expense rows incurred in the period
 *  - Commission paid = OUTGOING payments to employees in the period
 *  - Net profit      = cash received − expenses − commission paid
 * Other currencies are converted with the manual rates on file; anything
 * without a rate is listed separately, never guessed.
 */
export async function getFinanceOverview(user: SessionUser, period: Period) {
  const ctx = await getScopeContext(user);
  const base = baseCurrency();
  const now = new Date();
  const range = periodRange(period, now);
  const months = lastMonths(6, now);
  const chartStart = months[0]!.start;
  const from = range.start && range.start < chartStart ? range.start : range.start ? chartStart : null;
  // Prisma treats an empty filter on an optional relation as "has none", so only filter when the scope narrows.
  const cw = clientWhere(ctx);
  const paymentClient: Prisma.PaymentWhereInput = Object.keys(cw).length ? { OR: [{ clientId: null }, { client: cw }] } : {};

  const [rates, payments, expenses, openInvoices, commissionGroups] = await Promise.all([
    loadRates(),
    db.payment.findMany({
      where: { AND: [paymentClient, from ? { paidAt: { gte: from, lte: now } } : { paidAt: { lte: now } }] },
      select: {
        direction: true,
        amount: true,
        currency: true,
        paidAt: true,
        employeeId: true,
        client: { select: { id: true, companyName: true } },
        invoice: { select: { deal: { select: { campaign: { select: { id: true, name: true } } } } } },
      },
    }),
    db.expense.findMany({ where: from ? { incurredAt: { gte: from, lte: now } } : { incurredAt: { lte: now } }, select: { amount: true, currency: true, incurredAt: true, category: true } }),
    db.invoice.findMany({
      where: { status: { in: OPEN_INVOICE_STATUSES }, client: clientWhere(ctx) },
      select: { id: true, number: true, amount: true, currency: true, dueAt: true, client: { select: { companyName: true } }, payments: { select: { amount: true } } },
      orderBy: { dueAt: "asc" },
    }),
    db.commissionRecord.groupBy({ by: ["status", "currency"], where: commissionWhere(ctx), _sum: { amount: true }, _count: { _all: true } }),
  ]);

  const inRange = (d: Date) => (!range.start || d >= range.start) && d <= range.end;
  const sum = (rows: { amount: number; currency: string; on: Date }[]) => sumInBase(rows, base, rates);
  const pIn = payments.filter((p) => p.direction === "INCOMING").map((p) => ({ ...p, amount: n(p.amount), on: p.paidAt }));
  const pOut = payments.filter((p) => p.direction === "OUTGOING" && p.employeeId).map((p) => ({ ...p, amount: n(p.amount), on: p.paidAt }));
  const ex = expenses.map((e) => ({ ...e, amount: n(e.amount), on: e.incurredAt }));

  const cash = sum(pIn.filter((p) => inRange(p.on)));
  const spent = sum(ex.filter((e) => inRange(e.on)));
  const payouts = sum(pOut.filter((p) => inRange(p.on)));
  const net = cents(cash.total - spent.total - payouts.total);
  const unconverted = mergeUnconverted(cash.unconverted, spent.unconverted, payouts.unconverted);

  const chart = months.map((m) => {
    const within = (d: Date) => d >= m.start && d < m.end;
    const revenue = sum(pIn.filter((p) => within(p.on))).total;
    const costs = cents(sum(ex.filter((e) => within(e.on))).total + sum(pOut.filter((p) => within(p.on))).total);
    return { label: m.label, revenue, expenses: costs, net: cents(revenue - costs) };
  });

  // Revenue by client and by campaign (campaign known when the payment settles an invoice for a sale).
  const byKey = (key: (p: (typeof pIn)[number]) => { id: string; name: string } | null) => {
    const groups = new Map<string, { name: string; rows: typeof pIn }>();
    for (const p of pIn.filter((x) => inRange(x.on))) {
      const k = key(p) ?? { id: "_none", name: "Not linked" };
      const g = groups.get(k.id) ?? { name: k.name, rows: [] };
      g.rows.push(p);
      groups.set(k.id, g);
    }
    return [...groups.entries()].map(([id, g]) => ({ id, name: g.name, ...sum(g.rows), payments: g.rows.length })).sort((a, b) => b.total - a.total);
  };
  const byClient = byKey((p) => (p.client ? { id: p.client.id, name: p.client.companyName } : null));
  const byCampaign = byKey((p) => p.invoice?.deal?.campaign ?? null);

  // Outstanding: the unpaid balance of open invoices.
  const open = openInvoices.map((i) => {
    const paid = i.payments.reduce((t, p) => t + n(p.amount), 0);
    return { id: i.id, number: i.number, client: i.client.companyName, currency: i.currency, dueAt: i.dueAt, remaining: cents(n(i.amount) - paid), overdue: isPastDue(i.dueAt, now) };
  });
  const outstanding = sum(open.map((i) => ({ amount: i.remaining, currency: i.currency, on: now })));
  const overdue = sum(open.filter((i) => i.overdue).map((i) => ({ amount: i.remaining, currency: i.currency, on: now })));

  // Next 30 days: invoices due (expected in) and commissions already approved/payable (expected out). Labelled as expected, not earned.
  const horizon = new Date(now.getTime() + 30 * DAY);
  const dueSoon = open.filter((i) => i.dueAt <= horizon);
  const expectedIn = sum(dueSoon.map((i) => ({ amount: i.remaining, currency: i.currency, on: now })));
  const commissions = Object.fromEntries(
    COMMISSION_STATUSES.map((s) => {
      const g = commissionGroups.filter((c) => c.status === s);
      return [s, { count: g.reduce((t, c) => t + c._count._all, 0), ...sum(g.map((c) => ({ amount: n(c._sum.amount), currency: c.currency, on: now }))) }];
    }),
  ) as Record<(typeof COMMISSION_STATUSES)[number], BaseMoney & { count: number }>;
  const expectedOut = { total: cents(commissions.APPROVED.total + commissions.PAYABLE.total), unconverted: mergeUnconverted(commissions.APPROVED.unconverted, commissions.PAYABLE.unconverted) };

  return {
    base,
    period,
    cash,
    expenses: spent,
    payouts,
    net,
    unconverted,
    chart,
    byClient,
    byCampaign,
    outstanding: { ...outstanding, count: open.length },
    overdue: { ...overdue, count: open.filter((i) => i.overdue).length },
    overdueInvoices: open.filter((i) => i.overdue).slice(0, 8),
    forecast: { expectedIn, invoicesDue: dueSoon.length, expectedOut },
    commissions,
    hasRates: rates.length > 0,
  };
}

function mergeUnconverted(...parts: Record<string, number>[]) {
  const out: Record<string, number> = {};
  for (const p of parts) for (const [c, v] of Object.entries(p)) out[c] = cents((out[c] ?? 0) + v);
  return out;
}

export type FinanceOverview = Awaited<ReturnType<typeof getFinanceOverview>>;

// ─── Invoices ───────────────────────────────────────────────────────────────

export interface InvoiceFilters {
  status?: InvoiceStatus;
  clientId?: string;
}

export function parseInvoiceFilters(sp: Record<string, string | undefined>): InvoiceFilters {
  return {
    status: INVOICE_STATUSES.includes(sp.status as never) ? (sp.status as InvoiceStatus) : undefined,
    clientId: sp.client?.slice(0, 40) || undefined,
  };
}

export async function listInvoices(user: SessionUser, f: InvoiceFilters) {
  const ctx = await getScopeContext(user);
  const now = new Date();
  const rows = await db.invoice.findMany({
    where: { AND: [{ client: clientWhere(ctx) }, f.clientId ? { clientId: f.clientId } : {}] },
    orderBy: [{ issuedAt: "desc" }, { number: "desc" }],
    take: 500,
    include: { client: { select: { id: true, companyName: true } }, deal: { select: { id: true, title: true } }, payments: { select: { amount: true } } },
  });
  const all = rows.map((i) => {
    const paid = cents(i.payments.reduce((t, p) => t + n(p.amount), 0));
    return { id: i.id, number: i.number, client: i.client, deal: i.deal, amount: n(i.amount), paid, remaining: cents(n(i.amount) - paid), currency: i.currency, status: displayInvoiceStatus(i.status, i.dueAt, now), issuedAt: i.issuedAt, dueAt: i.dueAt };
  });
  const counts = Object.fromEntries(INVOICE_STATUSES.map((s) => [s, all.filter((i) => i.status === s).length])) as Record<InvoiceStatus, number>;
  return { counts, total: all.length, invoices: f.status ? all.filter((i) => i.status === f.status) : all };
}

export async function getInvoiceDetail(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const inv = await db.invoice.findFirst({
    where: { id, client: clientWhere(ctx) },
    include: {
      client: { select: { id: true, companyName: true, legalName: true, email: true, address: true, country: true } },
      deal: { select: { id: true, title: true, dealValue: true, currency: true, closedAt: true } },
      payments: { orderBy: { paidAt: "asc" }, include: { recordedBy: { select: { name: true } } } },
    },
  });
  if (!inv) return null;
  const paid = cents(inv.payments.reduce((t, p) => t + n(p.amount), 0));
  const history = await db.auditLog.findMany({ where: { entityType: "Invoice", entityId: inv.id }, orderBy: { createdAt: "asc" }, include: { actor: { select: { name: true } } } });
  return {
    ...inv,
    amount: n(inv.amount),
    paid,
    remaining: cents(n(inv.amount) - paid),
    shownStatus: displayInvoiceStatus(inv.status, inv.dueAt),
    payments: inv.payments.map((p) => ({ ...p, amount: n(p.amount) })),
    history,
  };
}

/** Confirmed sales of in-scope clients that have no live invoice yet: what can be billed. */
export async function invoiceableDeals(user: SessionUser) {
  const ctx = await getScopeContext(user);
  const deals = await db.deal.findMany({
    where: { AND: [dealWhere(ctx), { status: "CONFIRMED", client: clientWhere(ctx), invoices: { none: { status: { not: "VOID" } } } }] },
    orderBy: { closedAt: "desc" },
    take: 300,
    select: { id: true, title: true, clientId: true, agencyRevenue: true, currency: true, closedAt: true },
  });
  return deals.map((d) => ({ ...d, agencyRevenue: n(d.agencyRevenue) }));
}

// ─── Expenses ───────────────────────────────────────────────────────────────

export async function listExpenses(period: Period) {
  const range = periodRange(period);
  const [rates, rows] = await Promise.all([
    loadRates(),
    db.expense.findMany({
      where: { incurredAt: rangeFilter(range) },
      orderBy: [{ incurredAt: "desc" }, { createdAt: "desc" }],
      take: 500,
      include: { campaign: { select: { id: true, name: true } }, client: { select: { id: true, companyName: true } }, recordedBy: { select: { name: true } } },
    }),
  ]);
  const expenses = rows.map((e) => ({ ...e, amount: n(e.amount) }));
  const base = baseCurrency();
  const byCategory = new Map<string, { amount: number; currency: string; on: Date }[]>();
  for (const e of expenses) byCategory.set(e.category, [...(byCategory.get(e.category) ?? []), { amount: e.amount, currency: e.currency, on: e.incurredAt }]);
  return {
    base,
    expenses,
    total: sumInBase(expenses.map((e) => ({ amount: e.amount, currency: e.currency, on: e.incurredAt })), base, rates),
    categories: [...byCategory.entries()].map(([category, r]) => ({ category, ...sumInBase(r, base, rates), count: r.length })).sort((a, b) => b.total - a.total),
  };
}

// ─── Exchange rates ─────────────────────────────────────────────────────────

export async function listRates() {
  const rows = await db.exchangeRate.findMany({ orderBy: [{ currency: "asc" }, { effectiveDate: "desc" }], include: { createdBy: { select: { name: true } } } });
  const inUse = await Promise.all([
    db.payment.groupBy({ by: ["currency"] }),
    db.expense.groupBy({ by: ["currency"] }),
    db.invoice.groupBy({ by: ["currency"] }),
    db.commissionRecord.groupBy({ by: ["currency"] }),
  ]);
  const currencies = [...new Set(inUse.flat().map((r) => r.currency))].sort();
  return { base: baseCurrency(), rates: rows.map((r) => ({ ...r, rateToBase: n(r.rateToBase) })), currencies };
}
