import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";
import { getClientDetail, getClientsOverview } from "@/server/clients";

describe.skipIf(!hasTestDb)("client sales reporting", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let closerA: Awaited<ReturnType<typeof makeUser>>;
  let closerB: Awaited<ReturnType<typeof makeUser>>;
  let xId = "";
  let yId = "";

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s@test.dev");
    closerA = await makeUser("SALES_CLOSER", "ca@test.dev");
    closerB = await makeUser("SALES_CLOSER", "cb@test.dev");
    const x = await prisma.client.create({ data: { companyName: "X Corp", status: "ACTIVE" } });
    const y = await prisma.client.create({ data: { companyName: "Y Corp", status: "ACTIVE" } });
    xId = x.id;
    yId = y.id;
    const cx = await prisma.campaign.create({
      data: { clientId: x.id, name: "CX", status: "ACTIVE", startDate: new Date(), members: { create: [{ employeeId: setter.employee!.id }] } },
    });
    const cy = await prisma.campaign.create({ data: { clientId: y.id, name: "CY", status: "ACTIVE", startDate: new Date() } });
    const now = new Date();
    const lead = await prisma.lead.create({ data: { fullName: "L", campaignId: cx.id, ownerId: setter.employee!.id, status: "WON" } });
    await prisma.appointment.create({ data: { leadId: lead.id, setterId: setter.employee!.id, closerId: closerA.employee!.id, scheduledAt: now, status: "COMPLETED" } });
    await prisma.appointment.create({ data: { leadId: lead.id, setterId: setter.employee!.id, closerId: closerA.employee!.id, scheduledAt: now, status: "NO_SHOW" } });
    const deal = (clientId: string, campaignId: string, closerId: string, value: number, status: "CONFIRMED" | "CANCELLED" = "CONFIRMED") =>
      prisma.deal.create({ data: { clientId, campaignId, setterId: setter.employee!.id, closerId, title: "D", dealValue: value, agencyRevenue: value / 10, status, closedAt: now } });
    await deal(x.id, cx.id, closerA.employee!.id, 10000);
    await deal(x.id, cx.id, closerA.employee!.id, 5000);
    await deal(x.id, cx.id, closerB.employee!.id, 2000);
    await deal(x.id, cx.id, closerB.employee!.id, 99999, "CANCELLED");
    await deal(y.id, cy.id, closerB.employee!.id, 7000);
    const inv = await prisma.invoice.create({ data: { number: "I-1", clientId: x.id, amount: 1700, status: "SENT", issuedAt: now, dueAt: now } });
    await prisma.payment.create({ data: { direction: "INCOMING", amount: 700, paidAt: now, clientId: x.id, invoiceId: inv.id, recordedById: founder.user.id } });
  });
  afterAll(() => prisma.$disconnect());

  it("totals each client's sales from deal rows, excluding cancelled deals", async () => {
    const o = await getClientsOverview(founder.session, "all");
    const x = o.clients.find((c) => c.name === "X Corp")!;
    expect(x.deals).toBe(3);
    expect(x.salesValue).toBe(17000);
    expect(x.agencyRevenue).toBe(1700);
    expect(x.received).toBe(700);
    expect(x.outstanding).toBe(1000);
    expect(x.topCloser).toEqual({ name: "ca Test", deals: 2 });
    expect(o.clients[0]!.name).toBe("X Corp"); // sorted by sales value
    expect(o.totals!.deals).toBe(4);
  });

  it("shows who made how many sales for a client", async () => {
    const d = (await getClientDetail(founder.session, xId, "all"))!;
    const a = d.salespeople.find((s) => s.name === "ca Test")!;
    const b = d.salespeople.find((s) => s.name === "cb Test")!;
    const s = d.salespeople.find((p) => p.name === "s Test")!;
    expect([a.dealsClosed, a.closedValue, a.completedAsCloser]).toEqual([2, 15000, 1]);
    expect([b.dealsClosed, b.closedValue]).toEqual([1, 2000]);
    expect([s.dealsSet, s.appointmentsSet]).toEqual([3, 2]);
    expect(d.salespeople[0]!.name).toBe("ca Test");
    expect(d.kpis).toMatchObject({ deals: 3, salesValue: 17000, completed: 1, noShows: 1, outstanding: 1000 });
  });

  it("limits a setter to clients and deals they work on", async () => {
    const o = await getClientsOverview(setter.session, "all");
    expect(o.clients.map((c) => c.name)).toEqual(["X Corp"]);
    expect(o.showFinance).toBe(false);
    expect(await getClientDetail(setter.session, yId, "all")).toBeNull();
  });

  it("limits a closer to their own sales", async () => {
    const d = await getClientDetail(closerB.session, xId, "all");
    // closer B is not a campaign member of X, so X is out of scope entirely
    expect(d).toBeNull();
  });
});
