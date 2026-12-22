"use server";

import { logServerError } from "@/server/error-log";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { authorize, AuthorizationError } from "@/lib/auth/guards";
import { requestMeta, type SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere, commissionWhere, dealWhere } from "@/lib/rbac/scope-rules";
import { currencyCode, optDate, optId, optMoney, optText, reqDate, zodFieldErrors, type FormState } from "@/lib/forms";
import { readTierRows } from "@/lib/commission-tiers";
import {
  canVoid,
  COMMISSION_PARTY_LABELS,
  EXPENSE_CATEGORIES,
  invoiceStatusAfterPayments,
  nextInvoiceNumber,
  STEP_LABEL,
  allocateClawbacks,
  STEP_PERMISSION,
  STEP_TO,
  stepRefusal,
  type CommissionStep,
} from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { feeInvoiceNotes, parseBillingMonth } from "@/lib/billing";
import { feesForMonth } from "@/server/billing";

/** Thrown inside a transaction to roll it back and show the message to the user. */
class Refusal extends Error {}

function fail(e: unknown, what: string): FormState {
  if (e instanceof AuthorizationError || e instanceof Refusal) return { error: e.message };
  logServerError("action", what, e);
  return { error: "Something went wrong. Please try again." };
}

const id40 = z.string().trim().min(1).max(40);
const money = (v: string) => v.replace(/[,\s]/g, "");
const cents = (n: number) => Math.round(n * 100);
const n = (v: Prisma.Decimal | number | null | undefined) => Number(v ?? 0);
const today = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");

function revalidateFinance(...extra: string[]) {
  for (const p of ["/finance", "/finance/commissions", "/finance/invoices", "/finance/expenses", "/finance/agreements", "/finance/rates", ...extra]) revalidatePath(p);
}

// ─── Employee commission agreements ─────────────────────────────────────────

const EmployeeAgreementSchema = z
  .object({
    employeeId: id40,
    party: z.enum(["SETTER", "CLOSER", "MANAGER_OVERRIDE"]),
    name: z.string().trim().min(2, "Name the agreement.").max(120),
    type: z.enum(["PERCENTAGE", "FIXED", "TIERED"]),
    basis: z.enum(["DEAL_VALUE", "AGENCY_REVENUE"]),
    percentageRate: optText(12),
    fixedAmount: optText(16),
    currency: currencyCode,
    effectiveFrom: reqDate,
    effectiveTo: optDate,
  })
  .superRefine((v, ctx) => {
    if (v.type === "PERCENTAGE") {
      const r = Number(v.percentageRate);
      if (!v.percentageRate || !/^\d{1,3}(\.\d{1,3})?$/.test(v.percentageRate) || !(r >= 0 && r <= 100)) ctx.addIssue({ code: "custom", path: ["percentageRate"], message: "Enter a rate between 0 and 100." });
    }
    if (v.type === "FIXED" && (!v.fixedAmount || !/^\d{1,12}(\.\d{1,2})?$/.test(money(v.fixedAmount)))) ctx.addIssue({ code: "custom", path: ["fixedAmount"], message: "Enter an amount like 500 or 500.00." });
    if (v.effectiveTo && v.effectiveTo < v.effectiveFrom) ctx.addIssue({ code: "custom", path: ["effectiveTo"], message: "End is before the start." });
  });

/**
 * What an employee earns per sale as setter, closer or manager override.
 * Terms are immutable once created so past commissions stay reproducible:
 * to change terms, end the agreement and add a new one. Overlapping
 * agreements for the same employee and role are refused so a sale can never
 * match two sets of terms.
 */
export async function createEmployeeAgreementAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const parsed = EmployeeAgreementSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const emp = await db.employee.findFirst({ where: { id: v.employeeId, status: { not: "TERMINATED" } }, select: { id: true, firstName: true, lastName: true } });
    if (!emp) return { fieldErrors: { employeeId: "Employee not found." } };
    let tiers: { min: number; max: number | null; rate: number }[] = [];
    if (v.type === "TIERED") {
      const r = readTierRows((k) => (formData.get(k) as string | null) ?? null);
      if (r.error) return { fieldErrors: { tiers: r.error } };
      tiers = r.tiers;
    }
    const far = new Date("9999-12-31T00:00:00Z");
    const overlap = await db.commissionAgreement.findFirst({
      where: {
        employeeId: v.employeeId,
        party: v.party,
        isActive: true,
        effectiveFrom: { lte: v.effectiveTo ?? far },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: v.effectiveFrom } }],
      },
      select: { name: true },
    });
    if (overlap) return { fieldErrors: { effectiveFrom: `Overlaps "${overlap.name}". End that agreement first, or start this one after it ends.` } };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      const a = await tx.commissionAgreement.create({
        data: {
          name: v.name,
          party: v.party,
          type: v.type,
          basis: v.type === "FIXED" ? "DEAL_VALUE" : v.basis,
          percentageRate: v.type === "PERCENTAGE" ? v.percentageRate : null,
          fixedAmount: v.type === "FIXED" ? money(v.fixedAmount!) : null,
          currency: v.currency,
          employeeId: v.employeeId,
          effectiveFrom: v.effectiveFrom,
          effectiveTo: v.effectiveTo,
          tiers: tiers.length ? { create: tiers.map((t) => ({ minAmount: t.min, maxAmount: t.max, rate: t.rate })) } : undefined,
        },
      });
      await audit(
        {
          actorId: user.id,
          action: "commission.agreement.create",
          entityType: "CommissionAgreement",
          entityId: a.id,
          after: { employeeId: v.employeeId, party: v.party, name: v.name, type: v.type, basis: v.basis, percentageRate: v.percentageRate, fixedAmount: v.fixedAmount, currency: v.currency, tiers, effectiveFrom: v.effectiveFrom.toISOString(), effectiveTo: v.effectiveTo?.toISOString() ?? null },
          ipAddress: ip,
        },
        tx,
      );
    });
    revalidatePath("/finance/agreements");
    return { ok: true, message: `${COMMISSION_PARTY_LABELS[v.party]} agreement added for ${emp.firstName} ${emp.lastName}.` };
  } catch (e) {
    return fail(e, "createEmployeeAgreementAction");
  }
}

export async function endEmployeeAgreementAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const { agreementId } = z.object({ agreementId: id40 }).parse(Object.fromEntries(formData));
    const before = await db.commissionAgreement.findFirst({ where: { id: agreementId, party: { in: ["SETTER", "CLOSER", "MANAGER_OVERRIDE"] } } });
    if (!before) return { error: "Agreement not found." };
    if (!before.isActive) return { error: "This agreement has already ended." };
    const t = today();
    const end = before.effectiveTo && before.effectiveTo < t ? before.effectiveTo : t;
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.commissionAgreement.update({ where: { id: before.id }, data: { isActive: false, effectiveTo: end } });
      await audit({ actorId: user.id, action: "commission.agreement.end", entityType: "CommissionAgreement", entityId: before.id, before: { isActive: true, effectiveTo: before.effectiveTo?.toISOString() ?? null }, after: { isActive: false, effectiveTo: end.toISOString() }, ipAddress: ip }, tx);
    });
    revalidatePath("/finance/agreements");
    return { ok: true, message: "Agreement ended. Sales already confirmed keep their commission records." };
  } catch (e) {
    return fail(e, "endEmployeeAgreementAction");
  }
}

// ─── Commission workflow ────────────────────────────────────────────────────

/**
 * Moves one or more commission records one step forward (verify, approve,
 * mark payable). Each record is checked against the actor's data scope and
 * the separation-of-duties rules; refused records are reported, not skipped
 * silently. PAID is never reachable here: only a recorded payout pays.
 */
export async function commissionStepAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const step = z.enum(["verify", "approve", "payable"]).parse(formData.get("step")) as CommissionStep;
    const user = await authorize(STEP_PERMISSION[step]);
    const ids = [...new Set(formData.getAll("ids").map(String).filter((x) => x && x.length <= 40))].slice(0, 200);
    if (!ids.length) return { error: "Select at least one commission." };
    const ctx = await getScopeContext(user);
    const records = await db.commissionRecord.findMany({
      where: { AND: [commissionWhere(ctx), { id: { in: ids } }] },
      select: { id: true, status: true, verifiedById: true, amount: true, currency: true, employee: { select: { userId: true } } },
    });
    const refused: string[] = [];
    const ok: string[] = [];
    for (const r of records) {
      const why = stepRefusal(step, { status: r.status, employeeUserId: r.employee.userId, verifiedById: r.verifiedById }, user.id);
      if (why) refused.push(why);
      else ok.push(r.id);
    }
    const missing = ids.length - records.length;
    if (!ok.length) return { error: refused[0] ?? "Commission not found or outside your access." };
    const { ip } = await requestMeta();
    const now = new Date();
    const to = STEP_TO[step];
    const done = await db.$transaction(async (tx) => {
      let count = 0;
      for (const id of ok) {
        const from = records.find((r) => r.id === id)!.status;
        // Conditional update: a record someone else moved in the meantime is left alone.
        const res = await tx.commissionRecord.updateMany({
          where: { id, status: from },
          data: step === "verify" ? { status: to, verifiedById: user.id, verifiedAt: now } : step === "approve" ? { status: to, approvedById: user.id, approvedAt: now } : { status: to },
        });
        if (!res.count) continue;
        count++;
        await audit({ actorId: user.id, action: `commission.${step}`, entityType: "CommissionRecord", entityId: id, before: { status: from }, after: { status: to }, ipAddress: ip }, tx);
      }
      return count;
    });
    revalidateFinance();
    const skipped = ids.length - done;
    const reason = refused[0] ?? (missing ? "Some records are outside your access." : "Some records changed in the meantime.");
    return { ok: true, message: `${STEP_LABEL[step]}: ${done} commission${done === 1 ? "" : "s"} updated.${skipped ? ` ${skipped} skipped (${reason})` : ""}` };
  } catch (e) {
    return fail(e, "commissionStepAction");
  }
}

export async function voidCommissionAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("commissions.approve");
    const parsed = z.object({ id: id40, reason: z.string().trim().min(3, "Give a reason.").max(500) }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const ctx = await getScopeContext(user);
    const r = await db.commissionRecord.findFirst({ where: { AND: [commissionWhere(ctx), { id: v.id }] }, include: { employee: { select: { userId: true } } } });
    if (!r) return { error: "Commission not found or outside your access." };
    if (!canVoid(r.status)) return { error: r.status === "PAID" ? "A paid commission can't be voided." : "Already void." };
    if (r.employee.userId === user.id) return { error: "You can't void your own commission." };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      const res = await tx.commissionRecord.updateMany({ where: { id: r.id, status: r.status }, data: { status: "VOID" } });
      if (!res.count) throw new Refusal("This commission changed in the meantime. Reload and try again.");
      await audit({ actorId: user.id, action: "commission.void", entityType: "CommissionRecord", entityId: r.id, before: { status: r.status }, after: { status: "VOID", reason: v.reason }, ipAddress: ip }, tx);
    });
    revalidateFinance(`/deals/${r.dealId}`);
    return { ok: true, message: "Commission voided." };
  } catch (e) {
    return fail(e, "voidCommissionAction");
  }
}

const PayoutSchema = z.object({
  employeeId: id40,
  currency: currencyCode,
  paidAt: reqDate,
  method: optText(60),
  reference: z.string().trim().min(2, "Enter the bank or payment reference.").max(120),
  notes: optText(1000),
});

/**
 * Pays every PAYABLE commission of one employee in one currency: records the
 * OUTGOING payment and marks the records PAID against it, in one transaction.
 * A record that stopped being payable in the meantime rolls the whole payout
 * back, so the payment always equals the records it settles.
 */
export async function recordPayoutAction(_prev: FormState, formData: FormData): Promise<FormState> {
  // The queue row disappears once paid, so the confirmation is shown on the page we redirect to.
  const r = await recordPayout(formData);
  if (!r.ok) return r;
  redirect(`/finance/commissions?status=PAID&employee=${encodeURIComponent(String(formData.get("employeeId") ?? ""))}&paid=1`);
}

async function recordPayout(formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("commissions.pay", "finance.manage");
    const parsed = PayoutSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (v.paidAt > new Date()) return { fieldErrors: { paidAt: "A payout can't be dated in the future." } };
    const ctx = await getScopeContext(user);
    const emp = await db.employee.findUnique({ where: { id: v.employeeId }, select: { id: true, userId: true, firstName: true, lastName: true } });
    if (!emp) return { error: "Employee not found." };
    if (emp.userId === user.id) return { error: "You can't pay out your own commissions." };
    const { ip } = await requestMeta();
    const result = await db.$transaction(async (tx) => {
      const recs = await tx.commissionRecord.findMany({
        where: { AND: [commissionWhere(ctx), { employeeId: v.employeeId, currency: v.currency, status: "PAYABLE" }] },
        select: { id: true, amount: true },
      });
      if (!recs.length) throw new Refusal("Nothing payable for this person in that currency.");
      const total = recs.reduce((t, r) => t + cents(n(r.amount)), 0) / 100;
      // Clawbacks owed by this person in this currency are deducted first (oldest first). Rows are locked so two payouts can't recover the same amount.
      const owed = await tx.$queryRaw<{ id: string; outstanding: string }[]>`
        SELECT id, (amount - recovered)::text AS outstanding FROM "CommissionClawback"
        WHERE "employeeId" = ${v.employeeId} AND currency = ${v.currency} AND recovered < amount
        ORDER BY "createdAt" ASC FOR UPDATE`;
      const split = allocateClawbacks(total, owed.map((o) => ({ id: o.id, outstanding: Number(o.outstanding) })));
      const payment = await tx.payment.create({
        data: { direction: "OUTGOING", amount: split.net, currency: v.currency, method: v.method, reference: v.reference, paidAt: v.paidAt, employeeId: v.employeeId, recordedById: user.id, notes: v.notes },
      });
      const res = await tx.commissionRecord.updateMany({ where: { id: { in: recs.map((r) => r.id) }, status: "PAYABLE" }, data: { status: "PAID", paymentId: payment.id, paidAt: v.paidAt } });
      if (res.count !== recs.length) throw new Refusal("Some commissions changed while paying. Nothing was recorded; reload and try again.");
      for (const d of split.deductions) {
        await tx.clawbackDeduction.create({ data: { clawbackId: d.id, paymentId: payment.id, amount: d.amount } });
        await tx.commissionClawback.update({ where: { id: d.id }, data: { recovered: { increment: d.amount } } });
        await audit({ actorId: user.id, action: "commission.clawback.recover", entityType: "CommissionClawback", entityId: d.id, after: { paymentId: payment.id, amount: d.amount }, ipAddress: ip }, tx);
      }
      await audit({ actorId: user.id, action: "payment.payout", entityType: "Payment", entityId: payment.id, after: { employeeId: v.employeeId, gross: total, clawbackDeducted: split.deducted, amount: split.net, currency: v.currency, reference: v.reference, commissionIds: recs.map((r) => r.id) }, ipAddress: ip }, tx);
      for (const r of recs) await audit({ actorId: user.id, action: "commission.paid", entityType: "CommissionRecord", entityId: r.id, before: { status: "PAYABLE" }, after: { status: "PAID", paymentId: payment.id }, ipAddress: ip }, tx);
      return { total: split.net, deducted: split.deducted, count: recs.length };
    });
    revalidateFinance();
    return { ok: true, message: `Paid ${formatMoney(result.total, v.currency)} to ${emp.firstName} ${emp.lastName} for ${result.count} commission${result.count === 1 ? "" : "s"}.` };
  } catch (e) {
    return fail(e, "recordPayout");
  }
}

// ─── Invoices & client payments ─────────────────────────────────────────────

async function scopedClient(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  return db.client.findFirst({ where: { AND: [clientWhere(ctx), { id }] }, select: { id: true, companyName: true, currency: true } });
}

const InvoiceSchema = z
  .object({
    clientId: id40,
    dealId: optId,
    amount: optMoney,
    currency: currencyCode,
    issuedAt: reqDate,
    dueAt: reqDate,
    notes: optText(2000),
    send: z.string().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.dueAt < v.issuedAt) ctx.addIssue({ code: "custom", path: ["dueAt"], message: "Due date is before the issue date." });
  });

const FeeInvoiceSchema = z.object({
  agreementId: id40,
  month: z.string().refine((v) => parseBillingMonth(v) !== null, "Choose a month that has ended."),
  dueAt: reqDate,
});

/**
 * Drafts the invoice for one agreement's monthly and meeting fees. The amount
 * is recalculated here, never taken from the form, and a partial unique index
 * allows only one live invoice per agreement and month.
 */
export async function createFeeInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let to: string | null = null;
  try {
    const user = await authorize("finance.manage");
    const parsed = FeeInvoiceSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const issuedAt = today();
    if (v.dueAt < issuedAt) return { fieldErrors: { dueAt: "Due date is in the past." } };
    const month = parseBillingMonth(v.month)!;
    const row = (await feesForMonth(user, month, v.agreementId))[0];
    if (!row) return { error: "No fees found for this agreement and month." };
    if (row.invoice) return { error: `Already invoiced on ${row.invoice.number}.` };
    if (row.total <= 0) return { error: "Nothing to bill for this month." };
    const { ip } = await requestMeta();
    const year = issuedAt.getUTCFullYear();
    for (let attempt = 0; attempt < 3 && !to; attempt++) {
      try {
        const inv = await db.$transaction(async (tx) => {
          const taken = await tx.invoice.findFirst({ where: { agreementId: row.agreementId, billingMonth: month.first, status: { not: "VOID" } }, select: { number: true } });
          if (taken) throw new Refusal(`Already invoiced on ${taken.number}.`);
          const existing = await tx.invoice.findMany({ where: { number: { startsWith: `INV-${year}-` } }, select: { number: true } });
          const number = nextInvoiceNumber(year, existing.map((e) => e.number));
          const notes = feeInvoiceNotes(row, month);
          const inv = await tx.invoice.create({
            data: { number, clientId: row.clientId, agreementId: row.agreementId, billingMonth: month.first, amount: row.total.toFixed(2), currency: row.currency, status: "DRAFT", issuedAt, dueAt: v.dueAt, notes },
          });
          await audit({ actorId: user.id, action: "invoice.create", entityType: "Invoice", entityId: inv.id, after: { number, clientId: row.clientId, agreementId: row.agreementId, billingMonth: month.key, amount: row.total, currency: row.currency, status: "DRAFT" }, ipAddress: ip }, tx);
          return inv;
        });
        to = `/finance/invoices/${inv.id}`;
        revalidateFinance("/finance/billing", `/clients/${row.clientId}`);
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && attempt < 2) continue;
        throw e;
      }
    }
  } catch (e) {
    return fail(e, "createFeeInvoiceAction");
  }
  redirect(to!);
}

async function createInvoice(formData: FormData): Promise<FormState & { invoiceId?: string }> {
  const user = await authorize("finance.manage");
  const parsed = InvoiceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
  const v = parsed.data;
  const client = await scopedClient(user, v.clientId);
  if (!client) return { fieldErrors: { clientId: "Client not found or outside your access." } };
  let amount = v.amount;
  let currency = v.currency;
  if (v.dealId) {
    const ctx = await getScopeContext(user);
    const deal = await db.deal.findFirst({ where: { AND: [dealWhere(ctx), { id: v.dealId, clientId: v.clientId }] }, select: { status: true, agencyRevenue: true, currency: true, invoices: { where: { status: { not: "VOID" } }, select: { number: true } } } });
    if (!deal) return { fieldErrors: { dealId: "Sale not found for this client." } };
    if (deal.status !== "CONFIRMED") return { fieldErrors: { dealId: "Only confirmed sales can be invoiced." } };
    if (deal.invoices.length) return { fieldErrors: { dealId: `Already invoiced on ${deal.invoices[0]!.number}.` } };
    amount ??= n(deal.agencyRevenue).toFixed(2);
    currency = deal.currency;
  }
  if (amount === null || Number(amount) <= 0) return { fieldErrors: { amount: "Enter the amount to invoice." } };
  const { ip } = await requestMeta();
  const year = v.issuedAt.getUTCFullYear();
  // Numbering: retry on the rare clash when two invoices are created at once.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const inv = await db.$transaction(async (tx) => {
        const existing = await tx.invoice.findMany({ where: { number: { startsWith: `INV-${year}-` } }, select: { number: true } });
        const number = nextInvoiceNumber(year, existing.map((e) => e.number));
        const inv = await tx.invoice.create({
          data: { number, clientId: v.clientId, dealId: v.dealId, amount: amount!, currency, status: v.send === "on" ? invoiceStatusAfterPayments(Number(amount), 0, v.dueAt) : "DRAFT", issuedAt: v.issuedAt, dueAt: v.dueAt, notes: v.notes },
        });
        await audit({ actorId: user.id, action: "invoice.create", entityType: "Invoice", entityId: inv.id, after: { number, clientId: v.clientId, dealId: v.dealId, amount, currency, status: inv.status }, ipAddress: ip }, tx);
        return inv;
      });
      revalidateFinance(`/clients/${v.clientId}`);
      return { ok: true, invoiceId: inv.id };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && attempt < 2) continue;
      throw e;
    }
  }
  return { error: "Couldn't number the invoice. Please try again." };
}

export async function createInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  let to: string | null = null;
  try {
    const r = await createInvoice(formData);
    if (!r.ok) return r;
    to = `/finance/invoices/${r.invoiceId}`;
  } catch (e) {
    return fail(e, "createInvoiceAction");
  }
  redirect(to);
}

async function scopedInvoice(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const inv = await db.invoice.findFirst({ where: { id, client: clientWhere(ctx) }, include: { payments: { select: { amount: true } } } });
  if (!inv) throw new AuthorizationError("Invoice not found or outside your access.");
  return inv;
}

export async function sendInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const id = id40.parse(formData.get("id"));
    const inv = await scopedInvoice(user, id);
    if (inv.status !== "DRAFT") return { error: "Only draft invoices can be marked as sent." };
    const status = invoiceStatusAfterPayments(n(inv.amount), 0, inv.dueAt);
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id }, data: { status } });
      await audit({ actorId: user.id, action: "invoice.send", entityType: "Invoice", entityId: id, before: { status: "DRAFT" }, after: { status }, ipAddress: ip }, tx);
    });
    revalidateFinance(`/finance/invoices/${id}`);
    return { ok: true, message: "Marked as sent. Email delivery comes with the integrations phase; send the PDF yourself for now." };
  } catch (e) {
    return fail(e, "sendInvoiceAction");
  }
}

export async function voidInvoiceAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const parsed = z.object({ id: id40, reason: z.string().trim().min(3, "Give a reason.").max(500) }).safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const inv = await scopedInvoice(user, parsed.data.id);
    if (inv.status === "VOID") return { error: "Already void." };
    if (inv.payments.length) return { error: "This invoice has payments recorded, so it can't be voided." };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id: inv.id }, data: { status: "VOID" } });
      await audit({ actorId: user.id, action: "invoice.void", entityType: "Invoice", entityId: inv.id, before: { status: inv.status }, after: { status: "VOID", reason: parsed.data.reason }, ipAddress: ip }, tx);
    });
    revalidateFinance(`/finance/invoices/${inv.id}`);
    return { ok: true, message: "Invoice voided." };
  } catch (e) {
    return fail(e, "voidInvoiceAction");
  }
}

const InvoicePaymentSchema = z.object({
  id: id40,
  amount: optMoney.refine((x) => x !== null && Number(x) > 0, "Enter the amount received."),
  paidAt: reqDate,
  method: optText(60),
  reference: optText(120),
  notes: optText(1000),
});

/**
 * Records money received against an invoice. The invoice row is locked while
 * the balance is checked so two payments recorded at once can't overpay it.
 */
export async function recordInvoicePaymentAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const parsed = InvoicePaymentSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    if (v.paidAt > new Date()) return { fieldErrors: { paidAt: "A payment can't be dated in the future." } };
    const inv = await scopedInvoice(user, v.id);
    const { ip } = await requestMeta();
    const status = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Invoice" WHERE id = ${inv.id} FOR UPDATE`;
      const cur = await tx.invoice.findUniqueOrThrow({ where: { id: inv.id }, include: { payments: { select: { amount: true } } } });
      if (cur.status === "VOID" || cur.status === "DRAFT") throw new Refusal(cur.status === "VOID" ? "This invoice is void." : "Mark the invoice as sent before recording a payment.");
      const paid = cur.payments.reduce((t, p) => t + cents(n(p.amount)), 0);
      const remaining = cents(n(cur.amount)) - paid;
      const amt = cents(Number(v.amount));
      if (amt > remaining) throw new Refusal(`That's more than the ${formatMoney(remaining / 100, cur.currency)} still owed.`);
      const p = await tx.payment.create({
        data: { direction: "INCOMING", amount: v.amount!, currency: cur.currency, method: v.method, reference: v.reference, paidAt: v.paidAt, clientId: cur.clientId, invoiceId: cur.id, recordedById: user.id, notes: v.notes },
      });
      const status = invoiceStatusAfterPayments(n(cur.amount), (paid + amt) / 100, cur.dueAt);
      if (status !== cur.status) await tx.invoice.update({ where: { id: cur.id }, data: { status } });
      await audit({ actorId: user.id, action: "payment.receive", entityType: "Payment", entityId: p.id, after: { invoiceId: cur.id, number: cur.number, amount: v.amount, currency: cur.currency, reference: v.reference, invoiceStatus: status }, ipAddress: ip }, tx);
      return status;
    });
    revalidateFinance(`/finance/invoices/${inv.id}`, `/clients/${inv.clientId}`, "/");
    return { ok: true, message: status === "PAID" ? "Payment recorded. The invoice is paid in full." : "Payment recorded." };
  } catch (e) {
    return fail(e, "recordInvoicePaymentAction");
  }
}

// ─── Expenses ───────────────────────────────────────────────────────────────

const ExpenseSchema = z.object({
  id: optId,
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().trim().min(2, "Describe the expense.").max(300),
  vendor: optText(120),
  amount: optMoney.refine((x) => x !== null, "Enter the amount."),
  currency: currencyCode,
  incurredAt: reqDate,
  campaignId: optId,
  clientId: optId,
});

export async function saveExpenseAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const parsed = ExpenseSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const { id, ...v } = parsed.data;
    if (v.campaignId && !(await db.campaign.count({ where: { id: v.campaignId } }))) return { fieldErrors: { campaignId: "Campaign not found." } };
    if (v.clientId && !(await db.client.count({ where: { id: v.clientId } }))) return { fieldErrors: { clientId: "Client not found." } };
    const data = { ...v, amount: v.amount! };
    const { ip } = await requestMeta();
    await db.$transaction(async (tx) => {
      if (id) {
        const before = await tx.expense.findUnique({ where: { id } });
        if (!before) throw new Refusal("Expense not found.");
        await tx.expense.update({ where: { id }, data });
        await audit(
          {
            actorId: user.id,
            action: "expense.update",
            entityType: "Expense",
            entityId: id,
            before: { category: before.category, description: before.description, amount: n(before.amount), currency: before.currency, incurredAt: before.incurredAt.toISOString(), campaignId: before.campaignId, clientId: before.clientId },
            after: { ...v, amount: Number(v.amount), incurredAt: v.incurredAt.toISOString() },
            ipAddress: ip,
          },
          tx,
        );
      } else {
        const e = await tx.expense.create({ data: { ...data, recordedById: user.id } });
        await audit({ actorId: user.id, action: "expense.create", entityType: "Expense", entityId: e.id, after: { ...v, amount: Number(v.amount), incurredAt: v.incurredAt.toISOString() }, ipAddress: ip }, tx);
      }
    });
    revalidateFinance();
    return { ok: true, message: id ? "Expense saved." : "Expense recorded." };
  } catch (e) {
    return fail(e, "saveExpenseAction");
  }
}

// ─── Exchange rates ─────────────────────────────────────────────────────────

const RateSchema = z.object({
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Use a 3-letter code like ZAR."),
  rateToBase: z.string().trim().regex(/^\d{1,9}(\.\d{1,8})?$/, "Enter a rate like 0.0552.").refine((x) => Number(x) > 0, "The rate must be above 0."),
  effectiveDate: reqDate,
});

/** Adds (or corrects, with an audited before/after) the rate for a currency on a date. */
export async function saveExchangeRateAction(_prev: FormState, formData: FormData): Promise<FormState> {
  try {
    const user = await authorize("finance.manage");
    const parsed = RateSchema.safeParse(Object.fromEntries(formData));
    if (!parsed.success) return { fieldErrors: zodFieldErrors(parsed.error) };
    const v = parsed.data;
    const base = (process.env.BASE_CURRENCY || "USD").toUpperCase();
    if (v.currency === base) return { fieldErrors: { currency: `${base} is the base currency; it's always 1.` } };
    const { ip } = await requestMeta();
    const updated = await db.$transaction(async (tx) => {
      const before = await tx.exchangeRate.findUnique({ where: { currency_effectiveDate: { currency: v.currency, effectiveDate: v.effectiveDate } } });
      const r = await tx.exchangeRate.upsert({
        where: { currency_effectiveDate: { currency: v.currency, effectiveDate: v.effectiveDate } },
        create: { currency: v.currency, rateToBase: v.rateToBase, effectiveDate: v.effectiveDate, createdById: user.id },
        update: { rateToBase: v.rateToBase },
      });
      await audit({ actorId: user.id, action: before ? "fx.update" : "fx.create", entityType: "ExchangeRate", entityId: r.id, before: before ? { rateToBase: n(before.rateToBase) } : undefined, after: { currency: v.currency, rateToBase: Number(v.rateToBase), effectiveDate: v.effectiveDate.toISOString() }, ipAddress: ip }, tx);
      return !!before;
    });
    revalidateFinance();
    return { ok: true, message: updated ? "Rate corrected." : "Rate added." };
  } catch (e) {
    return fail(e, "saveExchangeRateAction");
  }
}
