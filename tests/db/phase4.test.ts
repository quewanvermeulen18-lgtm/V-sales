import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { setDealStatusAction, generateDealCommissionsAction } = await import("@/server/actions/deals");
const fin = await import("@/server/actions/finance");
const { listCommissions, payoutQueue } = await import("@/server/commissions");
const { getFinanceOverview, listInvoices } = await import("@/server/finance");

function form(data: Record<string, string | string[]>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) {
    if (Array.isArray(v)) v.forEach((x) => f.append(k, x));
    else f.set(k, v);
  }
  return f;
}
const today = () => new Date().toISOString().slice(0, 10);

describe.skipIf(!hasTestDb)("Phase 4: finance", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let admin: Awaited<ReturnType<typeof makeUser>>;
  let ops: Awaited<ReturnType<typeof makeUser>>;
  let manager: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let closer: Awaited<ReturnType<typeof makeUser>>;
  let clientId = "";
  let dealId = "";
  const recs = { setter: "", closer: "", override: "" };

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f4@test.dev");
    admin = await makeUser("ADMINISTRATOR", "a4@test.dev");
    ops = await makeUser("OPERATIONS", "o4@test.dev");
    manager = await makeUser("SALES_MANAGER", "m4@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s4@test.dev");
    closer = await makeUser("SALES_CLOSER", "c4@test.dev");
    await prisma.employee.updateMany({ where: { id: { in: [setter.employee!.id, closer.employee!.id] } }, data: { managerId: manager.employee!.id } });
    clientId = (await prisma.client.create({ data: { companyName: "Acme Phase4", status: "ACTIVE" } })).id;
    dealId = (
      await prisma.deal.create({
        data: { clientId, title: "Programme", dealValue: 20000, agencyRevenue: 4000, currency: "USD", status: "PENDING", closedAt: new Date(), setterId: setter.employee!.id, closerId: closer.employee!.id },
      })
    ).id;
  });
  beforeEach(() => {
    currentUser = null;
  });
  afterAll(async () => prisma.$disconnect());

  describe("staff agreements", () => {
    it("only finance managers add them", async () => {
      currentUser = manager.session;
      const r = await fin.createEmployeeAgreementAction({}, form({ employeeId: setter.employee!.id, party: "SETTER", name: "x", type: "PERCENTAGE", basis: "AGENCY_REVENUE", percentageRate: "10", effectiveFrom: "2026-01-01" }));
      expect(r.error).toMatch(/permission/i);
    });

    it("operations adds percentage, tiered and override agreements; overlaps are refused", async () => {
      currentUser = ops.session;
      const base = { type: "PERCENTAGE", basis: "AGENCY_REVENUE", effectiveFrom: "2026-01-01" };
      expect((await fin.createEmployeeAgreementAction({}, form({ ...base, employeeId: setter.employee!.id, party: "SETTER", name: "Setter 10%", percentageRate: "10" }))).ok).toBe(true);
      const overlap = await fin.createEmployeeAgreementAction({}, form({ ...base, employeeId: setter.employee!.id, party: "SETTER", name: "Setter 12%", percentageRate: "12", effectiveFrom: "2026-06-01" }));
      expect(overlap.fieldErrors?.effectiveFrom).toMatch(/Overlaps/);
      const tiered = await fin.createEmployeeAgreementAction(
        {},
        form({ type: "TIERED", basis: "DEAL_VALUE", effectiveFrom: "2026-01-01", employeeId: closer.employee!.id, party: "CLOSER", name: "Closer tiers", tierMin0: "0", tierMax0: "10000", tierRate0: "5", tierMin1: "10000", tierRate1: "10" }),
      );
      expect(tiered.ok).toBe(true);
      expect((await fin.createEmployeeAgreementAction({}, form({ type: "FIXED", basis: "DEAL_VALUE", fixedAmount: "150", currency: "USD", effectiveFrom: "2026-01-01", employeeId: manager.employee!.id, party: "MANAGER_OVERRIDE", name: "Override" }))).ok).toBe(true);
      expect(await prisma.auditLog.count({ where: { action: "commission.agreement.create" } })).toBe(3);
    });
  });

  describe("commission engine", () => {
    it("confirming a sale creates setter, closer and manager-override records", async () => {
      currentUser = founder.session;
      const r = await setDealStatusAction({}, form({ id: dealId, status: "CONFIRMED" }));
      expect(r.ok).toBe(true);
      expect(r.message).toMatch(/3 commission records created/);
      const rows = await prisma.commissionRecord.findMany({ where: { dealId } });
      const by = (p: string) => rows.find((x) => x.party === p)!;
      expect(Number(by("SETTER").amount)).toBe(400); // 10% of 4000 agency revenue
      expect(Number(by("CLOSER").amount)).toBe(1500); // 5% of 10k + 10% of next 10k
      expect(Number(by("MANAGER_OVERRIDE").amount)).toBe(150);
      expect(rows.every((x) => x.status === "PENDING")).toBe(true);
      recs.setter = by("SETTER").id;
      recs.closer = by("CLOSER").id;
      recs.override = by("MANAGER_OVERRIDE").id;
    });

    it("running it again changes nothing", async () => {
      currentUser = ops.session;
      const r = await generateDealCommissionsAction({}, form({ id: dealId }));
      expect(r.message).toMatch(/^0 commission records created/);
      expect(await prisma.commissionRecord.count({ where: { dealId } })).toBe(3);
    });

    it("setters and closers see only their own records", async () => {
      currentUser = setter.session;
      const mine = await listCommissions(setter.session, {});
      expect(mine.rows.map((r) => r.id)).toEqual([recs.setter]);
    });
  });

  describe("workflow", () => {
    it("setters can't verify; managers can't verify their own override", async () => {
      currentUser = setter.session;
      expect((await fin.commissionStepAction({}, form({ step: "verify", ids: [recs.setter] }))).error).toMatch(/permission/i);
      currentUser = manager.session;
      expect((await fin.commissionStepAction({}, form({ step: "verify", ids: [recs.override] }))).error).toMatch(/your own/);
    });

    it("a manager verifies their team's records in bulk", async () => {
      currentUser = manager.session;
      const r = await fin.commissionStepAction({}, form({ step: "verify", ids: [recs.setter, recs.closer, recs.override] }));
      expect(r.message).toMatch(/2 commissions updated.*1 skipped/);
      currentUser = ops.session;
      expect((await fin.commissionStepAction({}, form({ step: "verify", ids: [recs.override] }))).ok).toBe(true);
    });

    it("the verifier can't approve; operations can't approve at all", async () => {
      currentUser = ops.session;
      expect((await fin.commissionStepAction({}, form({ step: "approve", ids: [recs.override] }))).error).toMatch(/permission/i);
      const adminVerified = await prisma.commissionRecord.update({ where: { id: recs.override }, data: { verifiedById: admin.user.id } });
      currentUser = admin.session;
      expect((await fin.commissionStepAction({}, form({ step: "approve", ids: [adminVerified.id] }))).error).toMatch(/verified a commission/);
      await prisma.commissionRecord.update({ where: { id: recs.override }, data: { verifiedById: ops.user.id } });
      expect((await fin.commissionStepAction({}, form({ step: "approve", ids: [recs.setter, recs.closer, recs.override] }))).message).toMatch(/3 commissions updated/);
    });

    it("only the founder (commissions.pay) marks payable; nothing reaches PAID without a payment", async () => {
      currentUser = admin.session;
      expect((await fin.commissionStepAction({}, form({ step: "payable", ids: [recs.setter] }))).error).toMatch(/permission/i);
      currentUser = founder.session;
      expect((await fin.commissionStepAction({}, form({ step: "payable", ids: [recs.setter, recs.closer, recs.override] }))).ok).toBe(true);
      await expect(prisma.commissionRecord.update({ where: { id: recs.setter }, data: { status: "PAID" } })).rejects.toThrow();
    });

    it("a payout records one payment and marks the records paid against it", async () => {
      currentUser = founder.session;
      const q = await payoutQueue(founder.session);
      expect(q.find((x) => x.employeeId === closer.employee!.id)?.amount).toBe(1500);
      const noRef = await fin.recordPayoutAction({}, form({ employeeId: closer.employee!.id, currency: "USD", paidAt: today(), reference: "" }));
      expect(noRef.fieldErrors?.reference).toBeTruthy();
      // Success redirects (mocked as a no-op here), so it returns nothing.
      const r = await fin.recordPayoutAction({}, form({ employeeId: closer.employee!.id, currency: "USD", paidAt: today(), reference: "BANK-1", method: "Bank transfer" }));
      expect(r).toBeUndefined();
      const rec = await prisma.commissionRecord.findUniqueOrThrow({ where: { id: recs.closer }, include: { payment: true } });
      expect(rec.status).toBe("PAID");
      expect(Number(rec.payment!.amount)).toBe(1500);
      expect(rec.payment!.direction).toBe("OUTGOING");
      const again = await fin.recordPayoutAction({}, form({ employeeId: closer.employee!.id, currency: "USD", paidAt: today(), reference: "BANK-2" }));
      expect(again.error).toMatch(/Nothing payable/);
    });

    it("paid commissions can't be voided; others can, with a reason", async () => {
      currentUser = admin.session;
      expect((await fin.voidCommissionAction({}, form({ id: recs.closer, reason: "mistake" }))).error).toMatch(/paid commission/);
      expect((await fin.voidCommissionAction({}, form({ id: recs.override, reason: "" }))).fieldErrors?.reason).toBeTruthy();
      expect((await fin.voidCommissionAction({}, form({ id: recs.override, reason: "Not eligible" }))).ok).toBe(true);
    });
  });

  describe("invoices", () => {
    let invoiceId = "";
    it("an invoice from a confirmed sale defaults to its agency revenue and is numbered per year", async () => {
      currentUser = ops.session;
      await fin.createInvoiceAction({}, form({ clientId, dealId, issuedAt: today(), dueAt: today(), send: "on" }));
      const inv = await prisma.invoice.findFirstOrThrow({ where: { dealId } });
      invoiceId = inv.id;
      expect(Number(inv.amount)).toBe(4000);
      expect(inv.number).toBe(`INV-${new Date().getUTCFullYear()}-0001`);
      expect(inv.status).toBe("SENT");
      const dup = await fin.createInvoiceAction({}, form({ clientId, dealId, issuedAt: today(), dueAt: today() }));
      expect(dup?.fieldErrors?.dealId).toMatch(/Already invoiced/);
    });

    it("payments can't exceed the balance, even when recorded at the same time", async () => {
      currentUser = ops.session;
      expect((await fin.recordInvoicePaymentAction({}, form({ id: invoiceId, amount: "4000.01", paidAt: today() }))).error).toMatch(/still owed/);
      expect((await fin.recordInvoicePaymentAction({}, form({ id: invoiceId, amount: "1000", paidAt: today() }))).ok).toBe(true);
      expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } })).status).toBe("PARTIALLY_PAID");
      const [a, b] = await Promise.all([
        fin.recordInvoicePaymentAction({}, form({ id: invoiceId, amount: "3000", paidAt: today() })),
        fin.recordInvoicePaymentAction({}, form({ id: invoiceId, amount: "3000", paidAt: today() })),
      ]);
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
      const inv = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { payments: true } });
      expect(inv.status).toBe("PAID");
      expect(inv.payments.reduce((t, p) => t + Number(p.amount), 0)).toBe(4000);
    });

    it("an invoice with payments can't be voided; a draft can, and takes no payments", async () => {
      currentUser = ops.session;
      expect((await fin.voidInvoiceAction({}, form({ id: invoiceId, reason: "oops" }))).error).toMatch(/payments recorded/);
      await fin.createInvoiceAction({}, form({ clientId, amount: "500", currency: "USD", issuedAt: today(), dueAt: today() }));
      const draft = await prisma.invoice.findFirstOrThrow({ where: { clientId, dealId: null } });
      expect(draft.status).toBe("DRAFT");
      expect(draft.number).toBe(`INV-${new Date().getUTCFullYear()}-0002`);
      expect((await fin.recordInvoicePaymentAction({}, form({ id: draft.id, amount: "100", paidAt: today() }))).error).toMatch(/sent/);
      expect((await fin.voidInvoiceAction({}, form({ id: draft.id, reason: "Issued in error" }))).ok).toBe(true);
      const list = await listInvoices(ops.session, {});
      expect(list.counts.VOID).toBe(1);
      expect(list.counts.PAID).toBe(1);
    });

    it("setters can't touch invoices", async () => {
      currentUser = setter.session;
      expect((await fin.recordInvoicePaymentAction({}, form({ id: invoiceId, amount: "1", paidAt: today() }))).error).toMatch(/permission/i);
    });
  });

  describe("expenses, rates and the overview", () => {
    it("expenses are recorded and edits are audited", async () => {
      currentUser = ops.session;
      expect((await fin.saveExpenseAction({}, form({ category: "SOFTWARE", description: "Dialer", amount: "200", currency: "USD", incurredAt: today() }))).ok).toBe(true);
      expect((await fin.saveExpenseAction({}, form({ category: "ADVERTISING", description: "Rand ads", amount: "1000", currency: "ZAR", incurredAt: today() }))).ok).toBe(true);
      const e = await prisma.expense.findFirstOrThrow({ where: { description: "Dialer" } });
      expect((await fin.saveExpenseAction({}, form({ id: e.id, category: "SOFTWARE", description: "Dialer", amount: "250", currency: "USD", incurredAt: today() }))).ok).toBe(true);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "expense.update", entityId: e.id } });
      expect(log.before).toMatchObject({ amount: 200 });
      expect(log.after).toMatchObject({ amount: 250 });
    });

    it("the overview leaves out foreign amounts until a rate exists", async () => {
      const before = await getFinanceOverview(founder.session, "month");
      expect(before.cash.total).toBe(4000);
      expect(before.expenses.total).toBe(250);
      expect(before.expenses.unconverted).toEqual({ ZAR: 1000 });
      expect(before.payouts.total).toBe(1500);
      expect(before.net).toBe(4000 - 250 - 1500);

      currentUser = ops.session;
      expect((await fin.saveExchangeRateAction({}, form({ currency: "USD", rateToBase: "1", effectiveDate: "2026-01-01" }))).fieldErrors?.currency).toMatch(/base/);
      expect((await fin.saveExchangeRateAction({}, form({ currency: "zar", rateToBase: "0.05", effectiveDate: "2026-01-01" }))).ok).toBe(true);
      expect((await fin.saveExchangeRateAction({}, form({ currency: "ZAR", rateToBase: "0.055", effectiveDate: "2026-01-01" }))).message).toMatch(/corrected/);
      const after = await getFinanceOverview(founder.session, "month");
      expect(after.expenses.total).toBe(250 + 55);
      expect(after.expenses.unconverted).toEqual({});
      expect(after.commissions.PAID.total).toBe(1500);
    });
  });

  describe("clawbacks", () => {
    it("refunding a sale with a paid commission creates a clawback deducted from the next payout", async () => {
      currentUser = founder.session;
      const r = await setDealStatusAction({}, form({ id: dealId, status: "REFUNDED", reason: "Client chargeback" }));
      expect(r.ok).toBe(true);
      const cb = await prisma.commissionClawback.findFirstOrThrow({ where: { employeeId: closer.employee!.id } });
      expect(Number(cb.amount)).toBe(1500);
      // The setter's payable record was voided, not clawed back.
      expect((await prisma.commissionRecord.findUniqueOrThrow({ where: { id: recs.setter } })).status).toBe("VOID");

      // A new sale for the closer: 5% of 8,000 = 400, less than the 1,500 owed.
      const d2 = await prisma.deal.create({ data: { clientId, title: "Second", dealValue: 8000, agencyRevenue: 1600, currency: "USD", status: "PENDING", closedAt: new Date(), closerId: closer.employee!.id } });
      await setDealStatusAction({}, form({ id: d2.id, status: "CONFIRMED" }));
      const rec = await prisma.commissionRecord.findFirstOrThrow({ where: { dealId: d2.id, party: "CLOSER" } });
      expect(Number(rec.amount)).toBe(400);
      await prisma.commissionRecord.update({ where: { id: rec.id }, data: { status: "PAYABLE" } });
      const q = (await payoutQueue(founder.session)).find((x) => x.employeeId === closer.employee!.id)!;
      expect(q).toMatchObject({ amount: 400, deducted: 400, net: 0 });
      expect(await fin.recordPayoutAction({}, form({ employeeId: closer.employee!.id, currency: "USD", paidAt: today(), reference: "OFFSET-1" }))).toBeUndefined();
      const paidRec = await prisma.commissionRecord.findUniqueOrThrow({ where: { id: rec.id }, include: { payment: true } });
      expect(paidRec.status).toBe("PAID");
      expect(Number(paidRec.payment!.amount)).toBe(0);
      const after = await prisma.commissionClawback.findUniqueOrThrow({ where: { id: cb.id }, include: { deductions: true } });
      expect(Number(after.recovered)).toBe(400);
      expect(after.deductions).toHaveLength(1);
      // Can't over-recover, enforced by the database too.
      await expect(prisma.commissionClawback.update({ where: { id: cb.id }, data: { recovered: 2000 } })).rejects.toThrow();
    });
  });
});
