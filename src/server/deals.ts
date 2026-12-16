import "server-only";
import type { DealStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { commissionWhere, dealWhere, leadWhere } from "@/lib/rbac/scope-rules";
import { periodRange, rangeFilter, type Period } from "@/lib/dates";
import { DEAL_STATUSES, type ClientAgreementTerms } from "@/lib/sales-ops";
import { baseCurrency } from "@/server/dashboard";
import { assignableEmployees, type Option } from "@/server/options";

const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
export const DEAL_PAGE_SIZE = 50;

export interface DealFilters {
  status?: DealStatus;
  q?: string;
  period: Period;
  page: number;
}

export function parseDealFilters(sp: Record<string, string | undefined>, isPeriod: (v: unknown) => v is Period): DealFilters {
  const page = Number(sp.page ?? 1);
  return {
    status: DEAL_STATUSES.includes(sp.status as never) ? (sp.status as DealStatus) : undefined,
    q: sp.q?.trim().slice(0, 100) || undefined,
    period: isPeriod(sp.period) ? sp.period : "all",
    page: Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1,
  };
}

export async function listDeals(user: SessionUser, f: DealFilters) {
  const ctx = await getScopeContext(user);
  const base = baseCurrency();
  const scope: Prisma.DealWhereInput = { AND: [dealWhere(ctx), { closedAt: rangeFilter(periodRange(f.period)) }] };
  const search: Prisma.DealWhereInput = f.q
    ? { OR: [{ title: { contains: f.q, mode: "insensitive" } }, { client: { companyName: { contains: f.q, mode: "insensitive" } } }, { opportunity: { lead: { fullName: { contains: f.q, mode: "insensitive" } } } }] }
    : {};
  const where: Prisma.DealWhereInput = { AND: [scope, search, f.status ? { status: f.status } : {}] };
  const [total, rows, byStatus, sums] = await Promise.all([
    db.deal.count({ where }),
    db.deal.findMany({
      where,
      orderBy: [{ closedAt: "desc" }, { id: "desc" }],
      skip: (f.page - 1) * DEAL_PAGE_SIZE,
      take: DEAL_PAGE_SIZE,
      select: {
        id: true,
        title: true,
        status: true,
        dealValue: true,
        agencyRevenue: true,
        currency: true,
        closedAt: true,
        client: { select: { companyName: true } },
        campaign: { select: { name: true } },
        setter: { select: { firstName: true, lastName: true } },
        closer: { select: { firstName: true, lastName: true } },
        opportunity: { select: { lead: { select: { id: true, fullName: true } } } },
      },
    }),
    db.deal.groupBy({ by: ["status"], where: { AND: [scope, search] }, _count: { _all: true } }),
    db.deal.groupBy({ by: ["status"], where: { AND: [scope, search, { currency: base }] }, _sum: { dealValue: true, agencyRevenue: true } }),
  ]);
  const sum = (statuses: DealStatus[], k: "dealValue" | "agencyRevenue") => sums.filter((s) => statuses.includes(s.status)).reduce((t, s) => t + n(s._sum[k]), 0);
  return {
    currency: base,
    total,
    pages: Math.max(1, Math.ceil(total / DEAL_PAGE_SIZE)),
    counts: Object.fromEntries(DEAL_STATUSES.map((s) => [s, byStatus.find((b) => b.status === s)?._count._all ?? 0])) as Record<DealStatus, number>,
    totals: {
      confirmedValue: sum(["CONFIRMED"], "dealValue"),
      pendingValue: sum(["PENDING"], "dealValue"),
      liveRevenue: sum(["PENDING", "CONFIRMED"], "agencyRevenue"),
      lostValue: sum(["CANCELLED", "REFUNDED"], "dealValue"),
    },
    deals: rows.map((d) => ({ ...d, dealValue: n(d.dealValue), agencyRevenue: n(d.agencyRevenue) })),
  };
}

export async function getDealDetail(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const d = await db.deal.findFirst({
    where: { AND: [dealWhere(ctx), { id }] },
    include: {
      client: { select: { id: true, companyName: true } },
      campaign: { select: { id: true, name: true } },
      setter: { select: { id: true, firstName: true, lastName: true } },
      closer: { select: { id: true, firstName: true, lastName: true } },
      opportunity: { select: { lead: { select: { id: true, fullName: true, company: true } } } },
    },
  });
  if (!d) return null;
  // Commission amounts are only loaded for users who may see them.
  const commissions = user.permissions.has("commissions.view")
    ? await db.commissionRecord.findMany({
        where: { AND: [commissionWhere(ctx), { dealId: id }] },
        orderBy: { createdAt: "asc" },
        select: { id: true, party: true, amount: true, currency: true, status: true, employee: { select: { firstName: true, lastName: true } } },
      })
    : [];
  const history = await db.auditLog.findMany({
    where: { entityType: "Deal", entityId: id },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: { id: true, action: true, createdAt: true, after: true, actor: { select: { name: true } } },
  });
  return {
    ...d,
    dealValue: n(d.dealValue),
    agencyRevenue: n(d.agencyRevenue),
    commissions: commissions.map((c) => ({ ...c, amount: n(c.amount) })),
    history,
  };
}

/** The client's CLIENT-party agreement in force on `on`, as plain terms. */
export async function clientAgreementTerms(clientId: string, on = new Date()): Promise<(ClientAgreementTerms & { name: string }) | null> {
  const day = new Date(Date.UTC(on.getUTCFullYear(), on.getUTCMonth(), on.getUTCDate()));
  const a = await db.commissionAgreement.findFirst({
    where: { clientId, party: "CLIENT", isActive: true, effectiveFrom: { lte: day }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
    orderBy: { effectiveFrom: "desc" },
    include: { tiers: { orderBy: { minAmount: "asc" } } },
  });
  if (!a) return null;
  return {
    name: a.name,
    type: a.type,
    basis: a.basis,
    percentageRate: a.percentageRate === null ? null : Number(a.percentageRate),
    fixedAmount: a.fixedAmount === null ? null : Number(a.fixedAmount),
    currency: a.currency,
    tiers: a.tiers.map((t) => ({ min: Number(t.minAmount), max: t.maxAmount === null ? null : Number(t.maxAmount), rate: Number(t.rate) })),
  };
}

/** Lead plus what's needed to prefill a sale. Null when out of scope. */
export async function leadForDeal(user: SessionUser, leadId: string) {
  const ctx = await getScopeContext(user);
  const lead = await db.lead.findFirst({
    where: { AND: [leadWhere(ctx), { id: leadId }] },
    include: {
      campaign: { select: { id: true, name: true, client: { select: { id: true, companyName: true, currency: true } } } },
      opportunity: { select: { deal: { select: { id: true } } } },
      appointments: { orderBy: { scheduledAt: "desc" }, select: { status: true, setterId: true, closerId: true } },
    },
  });
  if (!lead) return null;
  const attended = lead.appointments.find((a) => a.status === "COMPLETED") ?? lead.appointments[0];
  return {
    lead,
    suggestedSetterId: attended?.setterId ?? lead.ownerId,
    suggestedCloserId: attended?.closerId ?? (user.employeeId && user.permissions.has("deals.manage") ? user.employeeId : null),
  };
}

/**
 * People who may be credited on a sale: anyone in the user's own scope,
 * themselves, plus whoever worked the lead (owner, setters and closers on its
 * appointments). A closer can therefore credit the setter who booked the call
 * without being able to credit arbitrary staff.
 */
export async function creditableEmployees(user: SessionUser, leadId: string | null): Promise<Option[]> {
  const scoped = await assignableEmployees(user);
  const extraIds = new Set<string>();
  if (user.employeeId) extraIds.add(user.employeeId);
  if (leadId) {
    const l = await db.lead.findUnique({ where: { id: leadId }, select: { ownerId: true, appointments: { select: { setterId: true, closerId: true } } } });
    if (l?.ownerId) extraIds.add(l.ownerId);
    for (const a of l?.appointments ?? []) {
      if (a.setterId) extraIds.add(a.setterId);
      if (a.closerId) extraIds.add(a.closerId);
    }
  }
  const missing = [...extraIds].filter((id) => !scoped.some((s) => s.value === id));
  const extra = missing.length
    ? await db.employee.findMany({ where: { id: { in: missing }, status: { not: "TERMINATED" } }, select: { id: true, firstName: true, lastName: true } })
    : [];
  return [...scoped, ...extra.map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}`.trim() }))].sort((a, b) => a.label.localeCompare(b.label));
}

export type DealDetail = NonNullable<Awaited<ReturnType<typeof getDealDetail>>>;
