/**
 * Pure finance rules for Phase 4: commission maths, the commission workflow,
 * invoice states and currency conversion. No database access; unit tested in
 * tests/finance.test.ts.
 */

export interface AgreementTerms {
  type: "PERCENTAGE" | "FIXED" | "TIERED";
  basis: "DEAL_VALUE" | "AGENCY_REVENUE";
  percentageRate: number | null;
  fixedAmount: number | null;
  currency: string;
  tiers: { min: number; max: number | null; rate: number }[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * Applies agreement terms to an amount (already chosen by the agreement's basis).
 * Percentage: rate × amount. Fixed: the fee, only when the currency matches.
 * Tiered: marginal, like tax brackets. Null when the terms can't be applied.
 */
export function applyTerms(terms: AgreementTerms, amount: number, currency: string): number | null {
  if (!(amount >= 0)) return null;
  if (terms.type === "FIXED") return terms.fixedAmount !== null && terms.currency === currency ? cents(terms.fixedAmount) : null;
  if (terms.type === "PERCENTAGE") return terms.percentageRate === null ? null : cents((amount * terms.percentageRate) / 100);
  if (!terms.tiers.length) return null;
  let total = 0;
  for (const t of [...terms.tiers].sort((a, b) => a.min - b.min)) {
    if (amount <= t.min) break;
    total += (((t.max === null ? amount : Math.min(amount, t.max)) - t.min) * t.rate) / 100;
  }
  return cents(total);
}

/** The amount an employee agreement is calculated on. */
export function commissionBasis(basis: AgreementTerms["basis"], deal: { dealValue: number; agencyRevenue: number }): number {
  return basis === "DEAL_VALUE" ? deal.dealValue : deal.agencyRevenue;
}

// ─── Commission workflow ─────────────────────────────────────────────────────

export const COMMISSION_STATUSES = ["PENDING", "VERIFIED", "APPROVED", "PAYABLE", "PAID", "VOID"] as const;
export type CommissionStatus = (typeof COMMISSION_STATUSES)[number];
export const COMMISSION_STATUS_LABELS: Record<CommissionStatus, string> = {
  PENDING: "Pending",
  VERIFIED: "Verified",
  APPROVED: "Approved",
  PAYABLE: "Payable",
  PAID: "Paid",
  VOID: "Void",
};
export const COMMISSION_PARTY_LABELS: Record<string, string> = {
  SETTER: "Setter",
  CLOSER: "Closer",
  MANAGER_OVERRIDE: "Manager override",
  MANAGEMENT: "Management",
  CLIENT: "Client",
};

/** The single forward step a user action can take. PAID is reached only through a payout (recorded payment). */
export type CommissionStep = "verify" | "approve" | "payable";
export const STEP_FROM: Record<CommissionStep, CommissionStatus> = { verify: "PENDING", approve: "VERIFIED", payable: "APPROVED" };
export const STEP_TO: Record<CommissionStep, CommissionStatus> = { verify: "VERIFIED", approve: "APPROVED", payable: "PAYABLE" };
export const STEP_PERMISSION = { verify: "commissions.verify", approve: "commissions.approve", payable: "commissions.pay" } as const;
export const STEP_LABEL: Record<CommissionStep, string> = { verify: "Verify", approve: "Approve", payable: "Mark payable" };
const STEP_DONE: Record<CommissionStep, string> = { verify: "verified", approve: "approved", payable: "marked payable" };

/**
 * Separation of duties: nobody moves their own commission forward, and the
 * person who verified a record can't also approve it.
 */
export function stepRefusal(
  step: CommissionStep,
  record: { status: CommissionStatus; employeeUserId: string | null; verifiedById: string | null },
  actorUserId: string,
): string | null {
  if (record.status !== STEP_FROM[step]) return `Only ${COMMISSION_STATUS_LABELS[STEP_FROM[step]].toLowerCase()} commissions can be ${STEP_DONE[step]}.`;
  if (record.employeeUserId && record.employeeUserId === actorUserId) return "You can't move your own commission forward.";
  if (step === "approve" && record.verifiedById === actorUserId) return "The person who verified a commission can't also approve it.";
  return null;
}

export function canVoid(status: CommissionStatus): boolean {
  return status !== "PAID" && status !== "VOID";
}

// ─── Invoices ────────────────────────────────────────────────────────────────

export const INVOICE_STATUSES = ["DRAFT", "SENT", "PARTIALLY_PAID", "PAID", "OVERDUE", "VOID"] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  DRAFT: "Draft",
  SENT: "Sent",
  PARTIALLY_PAID: "Part paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
  VOID: "Void",
};
export const OPEN_INVOICE_STATUSES: InvoiceStatus[] = ["SENT", "PARTIALLY_PAID", "OVERDUE"];

/** Status after payments total `paid` against an invoice of `amount` (cents-safe). */
export function invoiceStatusAfterPayments(amount: number, paid: number, dueAt: Date, today = new Date()): InvoiceStatus {
  if (Math.round(paid * 100) >= Math.round(amount * 100)) return "PAID";
  if (isPastDue(dueAt, today)) return "OVERDUE";
  return paid > 0 ? "PARTIALLY_PAID" : "SENT";
}

/** Due dates are calendar days: an invoice due today isn't overdue until tomorrow. */
export function isPastDue(dueAt: Date, today = new Date()): boolean {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return dueAt.getTime() < t;
}

/** Next invoice number for the year, e.g. INV-2026-0042, from the numbers already used that year. */
export function nextInvoiceNumber(year: number, existing: string[]): string {
  const prefix = `INV-${year}-`;
  const max = existing.reduce((m, n) => (n.startsWith(prefix) ? Math.max(m, Number(n.slice(prefix.length)) || 0) : m), 0);
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

// ─── Currency ────────────────────────────────────────────────────────────────

export interface Rate {
  currency: string;
  rateToBase: number;
  effectiveDate: Date;
}

/**
 * Converts to the base currency with the latest rate on or before `on`.
 * Null when no rate applies: callers show such amounts as "not converted"
 * rather than guessing.
 */
export function toBase(amount: number, currency: string, base: string, on: Date, rates: Rate[]): number | null {
  if (currency === base) return amount;
  let best: Rate | null = null;
  for (const r of rates) {
    if (r.currency !== currency || r.effectiveDate.getTime() > on.getTime()) continue;
    if (!best || r.effectiveDate > best.effectiveDate) best = r;
  }
  return best ? cents(amount * best.rateToBase) : null;
}

/** Sums amounts in mixed currencies: converted total plus what couldn't be converted, per currency. */
export function sumInBase(rows: { amount: number; currency: string; on: Date }[], base: string, rates: Rate[]) {
  let total = 0;
  const unconverted: Record<string, number> = {};
  for (const r of rows) {
    const v = toBase(r.amount, r.currency, base, r.on, rates);
    if (v === null) unconverted[r.currency] = cents((unconverted[r.currency] ?? 0) + r.amount);
    else total += v;
  }
  return { total: cents(total), unconverted };
}

// ─── Expenses ────────────────────────────────────────────────────────────────

export const EXPENSE_CATEGORIES = ["ADVERTISING", "SOFTWARE", "PAYROLL", "CONTRACTORS", "TRAVEL", "OFFICE", "FEES", "OTHER"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  ADVERTISING: "Advertising",
  SOFTWARE: "Software & tools",
  PAYROLL: "Payroll",
  CONTRACTORS: "Contractors",
  TRAVEL: "Travel",
  OFFICE: "Office",
  FEES: "Bank & platform fees",
  OTHER: "Other",
};
/** Label for a stored category; older free-text categories show as typed. */
export function expenseCategoryLabel(c: string): string {
  return (EXPENSE_CATEGORY_LABELS as Record<string, string>)[c] ?? c;
}

// ─── Clawbacks ───────────────────────────────────────────────────────────────

/**
 * Splits a payout's gross amount between outstanding clawbacks (oldest first)
 * and what is actually paid. Never deducts more than the gross or than a
 * clawback still owes. Amounts in cents to avoid float drift.
 */
export function allocateClawbacks(gross: number, owed: { id: string; outstanding: number }[]) {
  let left = Math.round(gross * 100);
  const deductions: { id: string; amount: number }[] = [];
  for (const c of owed) {
    if (left <= 0) break;
    const take = Math.min(left, Math.round(c.outstanding * 100));
    if (take <= 0) continue;
    deductions.push({ id: c.id, amount: take / 100 });
    left -= take;
  }
  const deducted = deductions.reduce((t, d) => t + Math.round(d.amount * 100), 0) / 100;
  return { deductions, deducted, net: left / 100 };
}
