import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

describe.skipIf(!hasTestDb)("database integrity constraints", () => {
  beforeEach(resetDb);
  afterAll(() => prisma.$disconnect());

  async function dealFixture() {
    const { user, employee } = await makeUser("FOUNDER", "f@test.dev");
    const client = await prisma.client.create({ data: { companyName: "Acme" } });
    const agreement = await prisma.commissionAgreement.create({
      data: { name: "closer", party: "CLOSER", type: "PERCENTAGE", percentageRate: 20, employeeId: employee!.id, effectiveFrom: new Date() },
    });
    const deal = await prisma.deal.create({
      data: { clientId: client.id, closerId: employee!.id, title: "D", dealValue: 1000, agencyRevenue: 200, closedAt: new Date() },
    });
    return { user, employee: employee!, client, agreement, deal };
  }

  it("refuses to mark a commission PAID without a recorded payment", async () => {
    const f = await dealFixture();
    await expect(
      prisma.commissionRecord.create({
        data: { dealId: f.deal.id, employeeId: f.employee.id, agreementId: f.agreement.id, party: "CLOSER", basisAmount: 200, amount: 40, status: "PAID", paidAt: new Date() },
      }),
    ).rejects.toThrow(/CommissionRecord_paid_requires_payment/);
  });

  it("allows PAID once linked to a payment", async () => {
    const f = await dealFixture();
    const payment = await prisma.payment.create({
      data: { direction: "OUTGOING", amount: 40, paidAt: new Date(), employeeId: f.employee.id, recordedById: f.user.id },
    });
    const rec = await prisma.commissionRecord.create({
      data: { dealId: f.deal.id, employeeId: f.employee.id, agreementId: f.agreement.id, party: "CLOSER", basisAmount: 200, amount: 40, status: "PAID", paymentId: payment.id, paidAt: new Date() },
    });
    expect(rec.status).toBe("PAID");
  });

  it("rejects negative or zero payments and incoming payments without a client", async () => {
    const f = await dealFixture();
    await expect(
      prisma.payment.create({ data: { direction: "INCOMING", amount: -5, paidAt: new Date(), clientId: f.client.id, recordedById: f.user.id } }),
    ).rejects.toThrow(/Payment_amount_positive/);
    await expect(
      prisma.payment.create({ data: { direction: "INCOMING", amount: 5, paidAt: new Date(), recordedById: f.user.id } }),
    ).rejects.toThrow(/Payment_direction_party/);
  });

  it("requires a rate for percentage agreements", async () => {
    const f = await dealFixture();
    await expect(
      prisma.commissionAgreement.create({ data: { name: "bad", party: "CLOSER", type: "PERCENTAGE", employeeId: f.employee.id, effectiveFrom: new Date() } }),
    ).rejects.toThrow(/CommissionAgreement_type_params/);
  });

  it("allows only one scope per target", async () => {
    const f = await dealFixture();
    const team = await prisma.team.create({ data: { name: "T" } });
    await expect(
      prisma.target.create({
        data: { metric: "REVENUE", period: "MONTHLY", periodStart: new Date("2026-12-01"), periodEnd: new Date("2026-12-31"), targetValue: 1, employeeId: f.employee.id, teamId: team.id },
      }),
    ).rejects.toThrow(/Target_single_scope/);
  });

  it("keeps the audit log append-only", async () => {
    const row = await prisma.auditLog.create({ data: { action: "test.event" } });
    await expect(prisma.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(/append-only/);
  });

  it("blocks deleting a client that has financial history", async () => {
    const f = await dealFixture();
    await expect(prisma.client.delete({ where: { id: f.client.id } })).rejects.toThrow();
  });
});
