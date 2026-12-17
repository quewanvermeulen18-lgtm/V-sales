import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { getPerformance, getScorecard } = await import("@/server/performance");
const { GET: exportCsv } = await import("@/app/(app)/performance/export/route");

const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

describe.skipIf(!hasTestDb)("Phase 5: performance", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let manager: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let closer: Awaited<ReturnType<typeof makeUser>>;
  let outsider: Awaited<ReturnType<typeof makeUser>>;

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f5@test.dev");
    manager = await makeUser("SALES_MANAGER", "m5@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s5@test.dev");
    closer = await makeUser("SALES_CLOSER", "c5@test.dev");
    outsider = await makeUser("SALES_CLOSER", "x5@test.dev");
    const team = await prisma.team.create({ data: { name: "Alpha", managerId: manager.employee!.id } });
    await prisma.employee.updateMany({ where: { id: { in: [setter.employee!.id, closer.employee!.id] } }, data: { managerId: manager.employee!.id, teamId: team.id } });
    const client = await prisma.client.create({ data: { companyName: "Acme P5", status: "ACTIVE" } });
    const camp = await prisma.campaign.create({ data: { clientId: client.id, name: "Outbound", status: "ACTIVE", startDate: new Date("2026-01-01") } });
    // Fixed "recent" window: a couple of hours ago is inside "today" and this month whatever the clock says, except right after midnight SAST.
    const t = hoursAgo(1);
    const leads = await Promise.all(
      ["WON", "APPOINTMENT_ATTENDED", "APPOINTMENT_BOOKED", "CONTACTED", "LOST", "NEW"].map((status, i) =>
        prisma.lead.create({ data: { fullName: `Lead ${i}`, status: status as never, ownerId: setter.employee!.id, campaignId: camp.id, createdAt: t } }),
      ),
    );
    for (const l of leads.slice(0, 4)) {
      await prisma.leadActivity.create({ data: { leadId: l.id, actorId: setter.user.id, type: "CALL", createdAt: t } });
    }
    await prisma.leadActivity.create({ data: { leadId: leads[0]!.id, actorId: setter.user.id, type: "WHATSAPP", createdAt: t } });
    await prisma.leadActivity.create({ data: { leadId: leads[0]!.id, actorId: setter.user.id, type: "NOTE", createdAt: t } });
    const appt = (leadId: string, status: string) => prisma.appointment.create({ data: { leadId, setterId: setter.employee!.id, closerId: closer.employee!.id, scheduledAt: t, status: status as never, createdAt: t } });
    await appt(leads[0]!.id, "COMPLETED");
    await appt(leads[1]!.id, "COMPLETED");
    await appt(leads[2]!.id, "NO_SHOW");
    await prisma.deal.create({ data: { clientId: client.id, campaignId: camp.id, title: "Won", dealValue: 10000, agencyRevenue: 2000, currency: "USD", status: "CONFIRMED", closedAt: t, setterId: setter.employee!.id, closerId: closer.employee!.id } });
    await prisma.deal.create({ data: { clientId: client.id, campaignId: camp.id, title: "Refunded", dealValue: 9000, agencyRevenue: 1800, currency: "USD", status: "REFUNDED", closedAt: t, closerId: closer.employee!.id } });
    await prisma.deal.create({ data: { clientId: client.id, campaignId: camp.id, title: "Rand sale", dealValue: 20000, agencyRevenue: 4000, currency: "ZAR", status: "PENDING", closedAt: t, closerId: closer.employee!.id } });
    await prisma.deal.create({ data: { clientId: client.id, title: "Outsider", dealValue: 5000, agencyRevenue: 1000, currency: "USD", status: "CONFIRMED", closedAt: t, closerId: outsider.employee!.id } });
  });
  beforeEach(() => {
    currentUser = null;
  });
  afterAll(async () => prisma.$disconnect());

  it("counts each person's activity, appointments and deals from source rows", async () => {
    const d = await getPerformance(founder.session, { period: "year" });
    const s = d.people.find((p) => p.employeeId === setter.employee!.id)!;
    expect(s).toMatchObject({ calls: 4, touches: 5, leadsContacted: 4, appointmentsSet: 3, attendedAsSetter: 2, noShowsAsSetter: 1, dealsSet: 1 });
    expect(s.showRate).toBeCloseTo(2 / 3);
    const c = d.people.find((p) => p.employeeId === closer.employee!.id)!;
    // Refunded deal is excluded; the ZAR deal has no rate, so it's reported as not converted.
    expect(c).toMatchObject({ callsHeld: 2, dealsClosed: 2, salesValue: 10000, revenue: 2000, unconverted: { ZAR: 20000 } });
    expect(c.closeRate).toBe(1);
    expect(c.avgDealValue).toBeNull();
    expect(d.closers[0]!.employeeId).toBe(closer.employee!.id);
    expect(d.setters[0]!.employeeId).toBe(setter.employee!.id);
    expect(d.funnel.map((x) => x.count)).toEqual([6, 5, 3, 3, 2, 1]);
    expect(d.campaigns[0]).toMatchObject({ name: "Outbound", leads: 6, appointments: 3, attended: 2, deals: 2 });
  });

  it("uses exchange rates once they exist", async () => {
    await prisma.exchangeRate.create({ data: { currency: "ZAR", rateToBase: 0.05, effectiveDate: new Date("2026-01-01"), createdById: founder.user.id } });
    const d = await getPerformance(founder.session, { period: "year" });
    const c = d.people.find((p) => p.employeeId === closer.employee!.id)!;
    expect(c.salesValue).toBe(11000);
    expect(c.revenue).toBe(2200);
    expect(c.avgDealValue).toBe(5500);
  });

  it("respects data scope: a manager sees their team, a setter only themselves", async () => {
    const m = await getPerformance(manager.session, { period: "year" });
    expect(m.people.map((p) => p.employeeId).sort()).toEqual([manager.employee!.id, setter.employee!.id, closer.employee!.id].sort());
    expect(m.teams.find((t) => t.name === "Alpha")?.members).toBe(2);
    const s = await getPerformance(setter.session, { period: "year" });
    expect(s.people.map((p) => p.employeeId)).toEqual([setter.employee!.id]);
    expect(await getScorecard(setter.session, outsider.employee!.id, "year")).toBeNull();
    expect((await getScorecard(manager.session, closer.employee!.id, "year"))?.metrics.dealsClosed).toBe(2);
  });

  it("filters by team and campaign", async () => {
    const team = await prisma.team.findFirstOrThrow({ where: { name: "Alpha" } });
    const d = await getPerformance(founder.session, { period: "year", teamId: team.id });
    expect(d.people.every((p) => p.teamId === team.id)).toBe(true);
    const camp = await prisma.campaign.findFirstOrThrow();
    const c = await getPerformance(founder.session, { period: "year", campaignId: camp.id });
    expect(c.people.find((p) => p.employeeId === outsider.employee!.id)?.dealsClosed).toBe(0);
  });

  it("exports a scoped CSV and logs the export", async () => {
    currentUser = null;
    expect((await exportCsv(new Request("http://x/performance/export?period=year"))).status).toBe(404);
    currentUser = setter.session;
    const res = await exportCsv(new Request("http://x/performance/export?period=year"));
    expect(res.headers.get("Content-Type")).toMatch(/text\/csv/);
    const lines = (await res.text()).trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatch(/^s5 Test,Setter,Alpha,4,5,4,3,66.7,1,/);
    expect(await prisma.auditLog.count({ where: { action: "report.export", actorId: setter.user.id } })).toBe(1);
  });
});
