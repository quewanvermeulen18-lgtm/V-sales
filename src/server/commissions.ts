import "server-only";
import type { CommissionParty, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { commissionWhere } from "@/lib/rbac/scope-rules";
import { allocateClawbacks, applyTerms, commissionBasis, COMMISSION_STATUSES, type AgreementTerms, type CommissionStatus } from "@/lib/finance";

type Tx = Prisma.TransactionClient;
const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
const day = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

function termsOf(a: { type: AgreementTerms["type"]; basis: AgreementTerms["basis"]; percentageRate: Prisma.Decimal | null; fixedAmount: Prisma.Decimal | null; currency: string; tiers: { minAmount: Prisma.Decimal; maxAmount: Prisma.Decimal | null; rate: Prisma.Decimal }[] }): AgreementTerms {
  return {
    type: a.type,
    basis: a.basis,
    percentageRate: a.percentageRate === null ? null : n(a.percentageRate),
    fixedAmount: a.fixedAmount === null ? null : n(a.fixedAmount),
    currency: a.currency,
    tiers: a.tiers.map((t) => ({ min: n(t.minAmount), max: t.maxAmount === null ? null : n(t.maxAmount), rate: n(t.rate) })),
  };
}

/** The employee's agreement for `party` in force on `on`, newest first. */
async function activeAgreement(tx: Tx, employeeId: string, party: CommissionParty, on: Date) {
  const d = day(on);
  return tx.commissionAgreement.findFirst({
    where: { employeeId, party, isActive: true, effectiveFrom: { lte: d }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: d } }] },
    orderBy: { effectiveFrom: "desc" },
    include: { tiers: true },
  });
}

/**
 * Creates the commission records for a confirmed deal from the employees'
 * agreements in force on the close date:
 * - the setter's SETTER agreement and the closer's CLOSER agreement;
 * - a MANAGER_OVERRIDE for each manager of the setter or closer who has an
 *   override agreement, except on deals they are credited on themselves.
 * Records start PENDING. Existing records are never touched, so this is safe
 * to run again (e.g. after adding an agreement). Returns what was created and
 * why anything was skipped, so the gap is visible instead of silent.
 */
export async function generateCommissions(tx: Tx, dealId: string, actorId: string, ip: string | null) {
  const deal = await tx.deal.findUniqueOrThrow({
    where: { id: dealId },
    include: {
      setter: { select: { id: true, firstName: true, lastName: true, managerId: true } },
      closer: { select: { id: true, firstName: true, lastName: true, managerId: true } },
      commissions: { select: { employeeId: true, party: true } },
    },
  });
  if (deal.status !== "CONFIRMED") return { created: 0, notes: ["Commissions are only generated for confirmed sales."] };
  const name = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
  const amounts = { dealValue: n(deal.dealValue), agencyRevenue: n(deal.agencyRevenue) };
  const wanted: { employeeId: string; party: CommissionParty; who: string }[] = [];
  if (deal.setter) wanted.push({ employeeId: deal.setter.id, party: "SETTER", who: name(deal.setter) });
  if (deal.closer) wanted.push({ employeeId: deal.closer.id, party: "CLOSER", who: name(deal.closer) });
  const credited = new Set([deal.setterId, deal.closerId].filter(Boolean));
  const managerIds = [...new Set([deal.setter?.managerId, deal.closer?.managerId].filter((x): x is string => !!x && !credited.has(x)))];
  if (managerIds.length) {
    const managers = await tx.employee.findMany({ where: { id: { in: managerIds } }, select: { id: true, firstName: true, lastName: true } });
    for (const m of managers) wanted.push({ employeeId: m.id, party: "MANAGER_OVERRIDE", who: name(m) });
  }

  let created = 0;
  const notes: string[] = [];
  for (const w of wanted) {
    if (deal.commissions.some((c) => c.employeeId === w.employeeId && c.party === w.party)) continue;
    const a = await activeAgreement(tx, w.employeeId, w.party, deal.closedAt);
    if (!a) {
      // A missing override agreement is normal (not every manager earns one); missing setter/closer terms are worth flagging.
      if (w.party !== "MANAGER_OVERRIDE") notes.push(`No active ${w.party.toLowerCase()} agreement for ${w.who}.`);
      continue;
    }
    const terms = termsOf(a);
    const basisAmount = commissionBasis(terms.basis, amounts);
    const amount = applyTerms(terms, basisAmount, deal.currency);
    if (amount === null) {
      notes.push(`${w.who}'s agreement "${a.name}" is a fixed amount in ${a.currency}, but the sale is in ${deal.currency}.`);
      continue;
    }
    const rec = await tx.commissionRecord.create({
      data: { dealId, employeeId: w.employeeId, agreementId: a.id, party: w.party, basisAmount, amount, currency: deal.currency, status: "PENDING" },
    });
    await audit({ actorId, action: "commission.create", entityType: "CommissionRecord", entityId: rec.id, after: { dealId, employeeId: w.employeeId, party: w.party, agreementId: a.id, basisAmount, amount, currency: deal.currency }, ipAddress: ip }, tx);
    created++;
  }
  return { created, notes };
}

export interface CommissionFilters {
  status?: CommissionStatus;
  employeeId?: string;
  mine?: boolean;
}

export function parseCommissionFilters(sp: Record<string, string | undefined>): CommissionFilters {
  return {
    status: COMMISSION_STATUSES.includes(sp.status as never) ? (sp.status as CommissionStatus) : undefined,
    employeeId: sp.employee?.slice(0, 40) || undefined,
    mine: sp.mine === "1",
  };
}

export async function listCommissions(user: SessionUser, f: CommissionFilters) {
  const ctx = await getScopeContext(user);
  const scope = commissionWhere(ctx);
  const extra: Prisma.CommissionRecordWhereInput = {
    ...(f.employeeId ? { employeeId: f.employeeId } : {}),
    ...(f.mine ? { employeeId: user.employeeId ?? "__none__" } : {}),
  };
  const where: Prisma.CommissionRecordWhereInput = { AND: [scope, extra, f.status ? { status: f.status } : {}] };
  const [rows, byStatus] = await Promise.all([
    db.commissionRecord.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 300,
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, userId: true } },
        deal: { select: { id: true, title: true, closedAt: true, client: { select: { companyName: true } } } },
        agreement: { select: { name: true } },
        verifiedBy: { select: { name: true } },
        approvedBy: { select: { name: true } },
        payment: { select: { reference: true, paidAt: true } },
      },
    }),
    db.commissionRecord.groupBy({ by: ["status", "currency"], where: { AND: [scope, extra] }, _count: { _all: true }, _sum: { amount: true } }),
  ]);
  const counts = Object.fromEntries(COMMISSION_STATUSES.map((s) => [s, byStatus.filter((b) => b.status === s).reduce((t, b) => t + b._count._all, 0)])) as Record<CommissionStatus, number>;
  const totals = Object.fromEntries(
    COMMISSION_STATUSES.map((s) => [s, byStatus.filter((b) => b.status === s).map((b) => ({ currency: b.currency, amount: n(b._sum.amount) }))]),
  ) as Record<CommissionStatus, { currency: string; amount: number }[]>;
  return {
    counts,
    totals,
    rows: rows.map((r) => ({ ...r, amount: n(r.amount), basisAmount: n(r.basisAmount) })),
  };
}

export type CommissionRow = Awaited<ReturnType<typeof listCommissions>>["rows"][number];

/** Payable commissions grouped by employee and currency: the payout queue. */
export async function payoutQueue(user: SessionUser) {
  const ctx = await getScopeContext(user);
  const rows = await db.commissionRecord.groupBy({
    by: ["employeeId", "currency"],
    where: { AND: [commissionWhere(ctx), { status: "PAYABLE" }] },
    _sum: { amount: true },
    _count: { _all: true },
  });
  const people = await db.employee.findMany({ where: { id: { in: rows.map((r) => r.employeeId) } }, select: { id: true, firstName: true, lastName: true, userId: true } });
  const owed = await openClawbacks(rows.map((r) => r.employeeId));
  return rows
    .map((r) => {
      const p = people.find((x) => x.id === r.employeeId);
      const amount = n(r._sum.amount);
      const split = allocateClawbacks(amount, owed.filter((c) => c.employeeId === r.employeeId && c.currency === r.currency));
      return { employeeId: r.employeeId, userId: p?.userId ?? null, name: p ? `${p.firstName} ${p.lastName}`.trim() : "Unknown", currency: r.currency, amount, deducted: split.deducted, net: split.net, records: r._count._all };
    })
    .sort((a, b) => b.amount - a.amount);
}

/** Employee (setter/closer/override) agreements, newest first. */
export async function listEmployeeAgreements() {
  const rows = await db.commissionAgreement.findMany({
    where: { party: { in: ["SETTER", "CLOSER", "MANAGER_OVERRIDE"] } },
    orderBy: [{ isActive: "desc" }, { effectiveFrom: "desc" }],
    include: { employee: { select: { id: true, firstName: true, lastName: true, position: true } }, tiers: { orderBy: { minAmount: "asc" } }, _count: { select: { records: true } } },
  });
  return rows.map((a) => ({ ...a, terms: termsOf(a), records: a._count.records }));
}

async function openClawbacks(employeeIds?: string[]) {
  const rows = await db.commissionClawback.findMany({
    where: { ...(employeeIds ? { employeeId: { in: employeeIds } } : {}) },
    orderBy: { createdAt: "asc" },
    include: { employee: { select: { firstName: true, lastName: true } }, commission: { select: { deal: { select: { id: true, title: true } } } } },
  });
  return rows
    .map((c) => ({ id: c.id, employeeId: c.employeeId, name: `${c.employee.firstName} ${c.employee.lastName}`.trim(), currency: c.currency, amount: n(c.amount), recovered: n(c.recovered), outstanding: Math.round((n(c.amount) - n(c.recovered)) * 100) / 100, reason: c.reason, deal: c.commission.deal, createdAt: c.createdAt }))
    .filter((c) => c.outstanding > 0);
}

/** Clawbacks still being recovered, limited to the viewer's commission scope. */
export async function listOpenClawbacks(user: SessionUser) {
  const ctx = await getScopeContext(user);
  const visible = await db.employee.findMany({ where: { commissionRecords: { some: commissionWhere(ctx) } }, select: { id: true } });
  const scoped = ctx.scope === "ALL" ? undefined : visible.map((e) => e.id);
  return openClawbacks(scoped);
}
