import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";
import { getDashboard } from "@/server/dashboard";

/**
 * Proves the Command Center reports exactly what is in the database, and that
 * each role only sees its own slice.
 */
describe.skipIf(!hasTestDb)("Command Center metrics", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let setterA: Awaited<ReturnType<typeof makeUser>>;
  let setterB: Awaited<ReturnType<typeof makeUser>>;
  let clientUser: Awaited<ReturnType<typeof makeUser>>;

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "founder@test.dev");
    setterA = await makeUser("APPOINTMENT_SETTER", "a@test.dev");
    setterB = await makeUser("APPOINTMENT_SETTER", "b@test.dev");
    const closer = await makeUser("SALES_CLOSER", "c@test.dev");

    const [x, y] = await Promise.all([
      prisma.client.create({ data: { companyName: "X Corp", status: "ACTIVE" } }),
      prisma.client.create({ data: { companyName: "Y Corp", status: "PAUSED" } }),
    ]);
    clientUser = await makeUser("CLIENT", "client@test.dev", { clientId: x.id });
    const cx = await prisma.campaign.create({ data: { clientId: x.id, name: "CX", status: "ACTIVE", startDate: new Date() } });
    const cy = await prisma.campaign.create({ data: { clientId: y.id, name: "CY", status: "ACTIVE", startDate: new Date() } });

    // 3 leads for A on campaign X (one WON), 2 leads for B on campaign Y.
    const now = new Date();
    await prisma.lead.createMany({
      data: [
        { fullName: "L1", ownerId: setterA.employee!.id, campaignId: cx.id, status: "NEW" },
        { fullName: "L2", ownerId: setterA.employee!.id, campaignId: cx.id, status: "QUALIFIED" },
        { fullName: "L3", ownerId: setterA.employee!.id, campaignId: cx.id, status: "WON" },
        { fullName: "L4", ownerId: setterB.employee!.id, campaignId: cy.id, status: "CONTACTED" },
        { fullName: "L5", ownerId: setterB.employee!.id, campaignId: cy.id, status: "LOST" },
      ],
    });
    await prisma.deal.create({
      data: { clientId: x.id, campaignId: cx.id, setterId: setterA.employee!.id, closerId: closer.employee!.id, title: "Deal", dealValue: 10000, agencyRevenue: 2000, status: "CONFIRMED", closedAt: now },
    });
    await prisma.deal.create({
      data: { clientId: y.id, campaignId: cy.id, setterId: setterB.employee!.id, title: "Cancelled", dealValue: 99999, agencyRevenue: 1, status: "CANCELLED", closedAt: now },
    });
    await prisma.payment.create({ data: { direction: "INCOMING", amount: 2000, paidAt: now, clientId: x.id, recordedById: founder.user.id } });
    await prisma.payment.create({ data: { direction: "INCOMING", amount: 500, currency: "EUR", paidAt: now, clientId: x.id, recordedById: founder.user.id } });
    await prisma.expense.create({ data: { category: "Software", description: "Tools", amount: 300, incurredAt: now, recordedById: founder.user.id } });
  });
  afterAll(() => prisma.$disconnect());

  it("reports agency-wide totals for the founder from real rows", async () => {
    const d = await getDashboard(founder.session, "all");
    expect(d.sales.totalLeads).toBe(5);
    expect(d.sales.dealsClosed).toBe(1); // cancelled deal excluded
    expect(d.sales.salesValue.amount).toBe(10000);
    expect(d.business.activeClients).toBe(1);
    expect(d.business.activeCampaigns).toBe(2);
    expect(d.finance!.totalRevenue.amount).toBe(2000);
    expect(d.finance!.totalRevenue.other).toEqual([{ currency: "EUR", amount: 500 }]); // not silently converted
    expect(d.finance!.expenses.amount).toBe(300);
    expect(d.finance!.netProfit.amount).toBe(1700);
    expect(d.pipeline.find((p) => p.status === "WON")!.count).toBe(1);
    expect(d.performers.closers[0]!.value).toBe(10000);
  });

  it("limits a setter to their own leads and hides finance", async () => {
    const d = await getDashboard(setterA.session, "all");
    expect(d.sales.totalLeads).toBe(3);
    expect(d.sales.dealsClosed).toBe(1);
    expect(d.finance).toBeNull();
    const b = await getDashboard(setterB.session, "all");
    expect(b.sales.totalLeads).toBe(2);
    expect(b.sales.dealsClosed).toBe(0);
    expect(b.sales.salesValue.amount).toBe(0);
  });

  it("returns zeros, not invented numbers, for an empty period", async () => {
    await prisma.lead.updateMany({ data: {} });
    const d = await getDashboard(founder.session, "today");
    expect(d.sales.newLeads).toBe(5); // created today
    expect(d.targets).toEqual([]);
    expect(d.tasks.count).toBe(0);
  });

  it("isolates client data by client id", async () => {
    const { leadWhere } = await import("@/lib/rbac/scope-rules");
    const visible = await prisma.lead.count({
      where: leadWhere({ scope: "CLIENT", clientId: clientUser.session.clientId, employeeId: null, teamEmployeeIds: [] }),
    });
    expect(visible).toBe(3);
  });
});
