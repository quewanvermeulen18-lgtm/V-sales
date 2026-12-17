import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

// Server actions read the session from cookies; here the signed-in user is injected.
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
// redirect() throws in Next; here it's a no-op so the action's FormState (with redirectTo) is returned.
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { createCampaignAction, updateCampaignAction, addCampaignMemberAction, removeCampaignMemberAction } = await import("@/server/actions/campaigns");
const { bookAppointmentAction, recordAppointmentOutcomeAction, rescheduleAppointmentAction } = await import("@/server/actions/appointments");
const { recordDealAction, updateDealAction, setDealStatusAction } = await import("@/server/actions/deals");
const { createTargetAction, deleteTargetAction } = await import("@/server/actions/targets");
const { listCampaigns, getCampaignDetail } = await import("@/server/campaigns");
const { listAppointments } = await import("@/server/appointments");
const { listDeals, getDealDetail } = await import("@/server/deals");
const { listTargets } = await import("@/server/targets");
const { getPipelineBoard } = await import("@/server/pipeline");
const { toLocalDateTimeInput } = await import("@/lib/dates");

function form(data: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return f;
}
const inHours = (h: number) => toLocalDateTimeInput(new Date(Date.now() + h * 3_600_000));
const today = () => new Date().toISOString().slice(0, 10);

describe.skipIf(!hasTestDb)("Phase 3 actions", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let manager: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let other: Awaited<ReturnType<typeof makeUser>>;
  let closer: Awaited<ReturnType<typeof makeUser>>;
  let clientId = "";
  let campaignId = "";
  let leadId = "";
  let otherLeadId = "";
  let appointmentId = "";
  let dealId = "";

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f3@test.dev");
    manager = await makeUser("SALES_MANAGER", "m3@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s3@test.dev");
    other = await makeUser("APPOINTMENT_SETTER", "o3@test.dev");
    closer = await makeUser("SALES_CLOSER", "c3@test.dev");
    await prisma.employee.update({ where: { id: setter.employee!.id }, data: { managerId: manager.employee!.id } });
    const c = await prisma.client.create({ data: { companyName: "Acme Phase3", status: "ACTIVE" } });
    clientId = c.id;
    await prisma.commissionAgreement.create({
      data: { name: "Acme 10%", party: "CLIENT", type: "PERCENTAGE", basis: "DEAL_VALUE", percentageRate: 10, clientId, effectiveFrom: new Date("2026-01-01") },
    });
    const camp = await prisma.campaign.create({ data: { clientId, name: "Seed", status: "ACTIVE", startDate: new Date("2026-01-01"), members: { create: [{ employeeId: setter.employee!.id }] } } });
    campaignId = camp.id;
    leadId = (await prisma.lead.create({ data: { fullName: "Lead Three", ownerId: setter.employee!.id, campaignId, status: "QUALIFIED", estimatedValue: 8000 } })).id;
    otherLeadId = (await prisma.lead.create({ data: { fullName: "Other Lead", ownerId: other.employee!.id, campaignId, status: "NEW" } })).id;
  });
  beforeEach(() => {
    currentUser = null;
  });
  afterAll(async () => prisma.$disconnect());

  describe("campaigns", () => {
    it("setters cannot create campaigns", async () => {
      currentUser = setter.session;
      const r = await createCampaignAction({}, form({ clientId, name: "Nope", status: "ACTIVE", startDate: today() }));
      expect(r.error).toMatch(/permission/i);
    });

    it("a manager's new campaign keeps them as a member so they can still see it", async () => {
      currentUser = manager.session;
      const r = await createCampaignAction({}, form({ clientId, name: "Spring push", status: "ACTIVE", startDate: "2026-03-01", endDate: "2026-02-01" }));
      expect(r.fieldErrors?.endDate).toBeTruthy();
      const ok = await createCampaignAction({}, form({ clientId, name: "Spring push", status: "ACTIVE", startDate: "2026-03-01", targetDeals: "5", budget: "2,500" }));
      expect(ok.ok).toBe(true);
      const id = ok.redirectTo!.split("/").pop()!;
      const members = await prisma.campaignMember.findMany({ where: { campaignId: id } });
      expect(members.map((m) => m.employeeId)).toEqual([manager.employee!.id]);
      expect(Number((await prisma.campaign.findUniqueOrThrow({ where: { id } })).budget)).toBe(2500);
      expect(await prisma.auditLog.count({ where: { action: "campaign.create", entityId: id } })).toBe(1);
      // Duplicate name for the same client
      const dup = await createCampaignAction({}, form({ clientId, name: "Spring push", status: "DRAFT", startDate: "2026-03-01" }));
      expect(dup.fieldErrors?.name).toMatch(/already/);
    });

    it("members: a manager can only add people in their team; founders anyone", async () => {
      currentUser = manager.session;
      expect((await addCampaignMemberAction({}, form({ campaignId, employeeId: closer.employee!.id }))).fieldErrors?.employeeId).toBeTruthy();
      currentUser = founder.session;
      expect((await addCampaignMemberAction({}, form({ campaignId, employeeId: closer.employee!.id }))).ok).toBe(true);
      expect((await addCampaignMemberAction({}, form({ campaignId, employeeId: closer.employee!.id }))).message).toMatch(/Already/);
      const notif = await prisma.notification.findFirst({ where: { userId: closer.user.id, link: `/campaigns/${campaignId}` } });
      expect(notif).not.toBeNull();
      expect((await removeCampaignMemberAction({}, form({ campaignId, employeeId: closer.employee!.id }))).ok).toBe(true);
      expect((await addCampaignMemberAction({}, form({ campaignId, employeeId: closer.employee!.id }))).ok).toBe(true);
    });

    it("updates keep the client fixed and are audited", async () => {
      currentUser = founder.session;
      const other = await prisma.client.create({ data: { companyName: "Other Co", status: "ACTIVE" } });
      const r = await updateCampaignAction({}, form({ id: campaignId, clientId: other.id, name: "Seed renamed", status: "PAUSED", startDate: "2026-01-01" }));
      expect(r.ok).toBe(true);
      const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
      expect(c.clientId).toBe(clientId);
      expect(c.status).toBe("PAUSED");
      expect(await prisma.auditLog.count({ where: { action: "campaign.update", entityId: campaignId } })).toBe(1);
      await prisma.campaign.update({ where: { id: campaignId }, data: { status: "ACTIVE", name: "Seed" } });
    });
  });

  describe("appointments", () => {
    it("a setter books on their own lead; the lead moves to Appointment booked", async () => {
      currentUser = setter.session;
      const past = await bookAppointmentAction({}, form({ leadId, scheduledAt: inHours(-3), durationMinutes: "30", closerId: closer.employee!.id }));
      expect(past.fieldErrors?.scheduledAt).toMatch(/future/);
      const badUrl = await bookAppointmentAction({}, form({ leadId, scheduledAt: inHours(24), durationMinutes: "30", meetingUrl: "javascript:alert(1)" }));
      expect(badUrl.fieldErrors?.meetingUrl).toBeTruthy();
      const r = await bookAppointmentAction({}, form({ leadId, scheduledAt: inHours(24), durationMinutes: "45", closerId: closer.employee!.id, meetingUrl: "https://meet.example.test/abc" }));
      expect(r.ok).toBe(true);
      const a = await prisma.appointment.findFirstOrThrow({ where: { leadId } });
      appointmentId = a.id;
      expect(a.setterId).toBe(setter.employee!.id);
      expect(a.closerId).toBe(closer.employee!.id);
      expect(a.durationMinutes).toBe(45);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).status).toBe("APPOINTMENT_BOOKED");
      expect(await prisma.leadActivity.count({ where: { leadId, type: "STATUS_CHANGE" } })).toBe(1);
      expect(await prisma.notification.count({ where: { userId: closer.user.id, link: `/appointments/${a.id}` } })).toBe(1);
    });

    it("cannot book on a lead outside your scope", async () => {
      currentUser = setter.session;
      const r = await bookAppointmentAction({}, form({ leadId: otherLeadId, scheduledAt: inHours(24), durationMinutes: "30" }));
      expect(r.error).toMatch(/outside your access/);
    });

    it("the closer sees it on their agenda; the other setter does not", async () => {
      expect((await listAppointments(closer.session, "upcoming", false)).rows.map((r) => r.id)).toContain(appointmentId);
      expect((await listAppointments(other.session, "upcoming", false)).rows).toHaveLength(0);
      expect((await listAppointments(manager.session, "upcoming", false)).rows.map((r) => r.id)).toContain(appointmentId);
    });

    it("attended can't be recorded before the call; reschedule keeps history", async () => {
      currentUser = closer.session;
      const early = await recordAppointmentOutcomeAction({}, form({ id: appointmentId, outcome: "COMPLETED" }));
      expect(early.fieldErrors?.outcome).toBeTruthy();
      const r = await rescheduleAppointmentAction({}, form({ id: appointmentId, scheduledAt: inHours(48), reason: "Lead travelling" }));
      expect(r.ok).toBe(true);
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).status).toBe("RESCHEDULED");
      const next = await prisma.appointment.findFirstOrThrow({ where: { leadId, status: "SCHEDULED" } });
      expect(r.redirectTo).toBe(`/appointments/${next.id}`);
      expect(next.closerId).toBe(closer.employee!.id);
      expect(next.notes).toMatch(/Rescheduled from/);
      // The old one can no longer change
      expect((await recordAppointmentOutcomeAction({}, form({ id: appointmentId, outcome: "CANCELLED" }))).error).toMatch(/already rescheduled/);
      appointmentId = next.id;
    });

    it("attended moves the lead to Appointment attended, once", async () => {
      await prisma.appointment.update({ where: { id: appointmentId }, data: { scheduledAt: new Date(Date.now() - 3_600_000) } });
      currentUser = closer.session;
      const r = await recordAppointmentOutcomeAction({}, form({ id: appointmentId, outcome: "COMPLETED", notes: "Great call" }));
      expect(r.ok).toBe(true);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).status).toBe("APPOINTMENT_ATTENDED");
      expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appointmentId } })).notes).toMatch(/Attended: Great call/);
      expect((await recordAppointmentOutcomeAction({}, form({ id: appointmentId, outcome: "NO_SHOW" }))).error).toMatch(/already attended/);
    });
  });

  describe("pipeline board", () => {
    it("shows only leads in scope, grouped by stage", async () => {
      const mine = await getPipelineBoard(setter.session, {});
      const ids = mine.columns.flatMap((c) => c.leads.map((l) => l.id));
      expect(ids).toContain(leadId);
      expect(ids).not.toContain(otherLeadId);
      expect(mine.columns.find((c) => c.status === "APPOINTMENT_ATTENDED")!.count).toBe(1);
      const all = await getPipelineBoard(founder.session, {});
      expect(all.columns.flatMap((c) => c.leads.map((l) => l.id))).toEqual(expect.arrayContaining([leadId, otherLeadId]));
    });
  });

  describe("deals", () => {
    it("setters cannot record sales", async () => {
      currentUser = setter.session;
      expect((await recordDealAction({}, form({ leadId, title: "X", dealValue: "8000", closedAt: today() }))).error).toMatch(/permission/i);
    });

    it("a closer records a sale; agency revenue comes from the client agreement", async () => {
      currentUser = closer.session;
      const tooMuch = await recordDealAction({}, form({ leadId, title: "Programme", dealValue: "8000", agencyRevenue: "9000", closedAt: today() }));
      expect(tooMuch.fieldErrors?.agencyRevenue).toBeTruthy();
      const badCredit = await recordDealAction({}, form({ leadId, title: "Programme", dealValue: "8000", closedAt: today(), setterId: other.employee!.id }));
      expect(badCredit.fieldErrors?.setterId).toBeTruthy();
      const r = await recordDealAction({}, form({ leadId, title: "Programme", dealValue: "8,000", closedAt: today(), setterId: setter.employee!.id, closerId: closer.employee!.id }));
      expect(r.ok).toBe(true);
      dealId = r.redirectTo!.split("/").pop()!;
      const deal = await prisma.deal.findUniqueOrThrow({ where: { id: dealId }, include: { opportunity: true } });
      expect(Number(deal.dealValue)).toBe(8000);
      expect(Number(deal.agencyRevenue)).toBe(800);
      expect(deal.status).toBe("PENDING");
      expect(deal.clientId).toBe(clientId);
      expect(deal.campaignId).toBe(campaignId);
      expect(deal.opportunity?.leadId).toBe(leadId);
      expect((await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).status).toBe("WON");
      expect(await prisma.auditLog.count({ where: { action: "deal.create", entityId: dealId } })).toBe(1);
      expect((await recordDealAction({}, form({ leadId, title: "Again", dealValue: "1", closedAt: today() }))).error).toMatch(/already/);
    });

    it("the other setter can't see the deal; the credited setter can", async () => {
      expect(await getDealDetail(other.session, dealId)).toBeNull();
      expect((await getDealDetail(setter.session, dealId))?.id).toBe(dealId);
      expect((await listDeals(other.session, { period: "all", page: 1 })).total).toBe(0);
    });

    it("pending sales can be edited; closers can't confirm their own", async () => {
      currentUser = closer.session;
      const e = await updateDealAction({}, form({ id: dealId, title: "Programme (12 months)", dealValue: "9000", agencyRevenue: "", closedAt: today(), setterId: setter.employee!.id, closerId: closer.employee!.id }));
      expect(e.ok).toBe(true);
      expect(Number((await prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).agencyRevenue)).toBe(900);
      expect((await setDealStatusAction({}, form({ id: dealId, status: "CONFIRMED" }))).error).toMatch(/manager or admin/);
      currentUser = manager.session;
      expect((await setDealStatusAction({}, form({ id: dealId, status: "REFUNDED", reason: "x" }))).error).toMatch(/can't be marked refunded/);
      expect((await setDealStatusAction({}, form({ id: dealId, status: "CONFIRMED" }))).ok).toBe(true);
      expect((await prisma.deal.findUniqueOrThrow({ where: { id: dealId } })).status).toBe("CONFIRMED");
      currentUser = closer.session;
      expect((await updateDealAction({}, form({ id: dealId, title: "Edit", dealValue: "1", agencyRevenue: "1", closedAt: today() }))).error).toMatch(/can't be edited/);
    });

    it("a refund needs a reason, voids unpaid commissions and turns paid ones into clawbacks", async () => {
      const agreement = await prisma.commissionAgreement.create({ data: { name: "Closer 10%", party: "CLOSER", type: "PERCENTAGE", percentageRate: 10, employeeId: closer.employee!.id, effectiveFrom: new Date("2026-01-01") } });
      const payment = await prisma.payment.create({ data: { direction: "OUTGOING", amount: 90, paidAt: new Date(), employeeId: closer.employee!.id, recordedById: founder.user.id } });
      const paid = await prisma.commissionRecord.create({ data: { dealId, employeeId: closer.employee!.id, agreementId: agreement.id, party: "CLOSER", basisAmount: 900, amount: 90, status: "PAID", paymentId: payment.id, paidAt: new Date() } });
      const open = await prisma.commissionRecord.create({ data: { dealId, employeeId: setter.employee!.id, agreementId: agreement.id, party: "SETTER", basisAmount: 900, amount: 45, status: "APPROVED" } });
      currentUser = manager.session;
      expect((await setDealStatusAction({}, form({ id: dealId, status: "REFUNDED" }))).fieldErrors?.reason).toBeTruthy();
      const r = await setDealStatusAction({}, form({ id: dealId, status: "REFUNDED", reason: "Chargeback" }));
      expect(r.ok).toBe(true);
      expect(r.message).toMatch(/1 unpaid commission voided/);
      expect(r.message).toMatch(/1 paid commission is now a clawback/);
      expect((await prisma.commissionRecord.findUniqueOrThrow({ where: { id: open.id } })).status).toBe("VOID");
      expect((await prisma.commissionRecord.findUniqueOrThrow({ where: { id: paid.id } })).status).toBe("PAID");
      const cb = await prisma.commissionClawback.findUniqueOrThrow({ where: { commissionId: paid.id } });
      expect(Number(cb.amount)).toBe(90);
      expect(cb.employeeId).toBe(closer.employee!.id);
      expect(await prisma.auditLog.count({ where: { action: "commission.void", entityId: open.id } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: "commission.clawback", entityId: cb.id } })).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: "deal.refunded", entityId: dealId } })).toBe(1);
      // Tidy up for the reporting checks below (test only).
      await prisma.commissionClawback.delete({ where: { id: cb.id } });
      await prisma.commissionRecord.delete({ where: { id: paid.id } });
      await prisma.payment.delete({ where: { id: payment.id } });
      // Back to confirmed for the reporting checks below (direct DB edit, test only).
      await prisma.deal.update({ where: { id: dealId }, data: { status: "CONFIRMED" } });
    });
  });

  describe("campaign reporting and targets", () => {
    it("campaign metrics count real records in scope", async () => {
      const all = await listCampaigns(founder.session, "all");
      const seed = all.campaigns.find((c) => c.id === campaignId)!;
      expect(seed.leads).toBe(2);
      expect(seed.deals).toBe(1);
      expect(seed.salesValue).toBe(9000);
      expect(seed.attended).toBe(1);
      expect(seed.appointments).toBe(1); // the rescheduled original isn't double-counted
      const mine = await listCampaigns(other.session, "all");
      // The other setter isn't a member, so can't see the campaign at all.
      expect(mine.campaigns.find((c) => c.id === campaignId)).toBeUndefined();
      const detail = await getCampaignDetail(founder.session, campaignId, "all");
      expect(detail?.people.find((p) => p.id === closer.employee!.id)?.asCloser).toBe(1);
      expect(await getCampaignDetail(other.session, campaignId, "all")).toBeNull();
    });

    it("targets: only managers of people create them; progress is computed", async () => {
      const start = new Date();
      const startStr = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)).toISOString().slice(0, 10);
      currentUser = setter.session;
      expect((await createTargetAction({}, form({ subject: "agency", metric: "DEALS_CLOSED", period: "MONTHLY", periodStart: startStr, targetValue: "4" }))).error).toMatch(/permission/i);
      currentUser = founder.session;
      expect((await createTargetAction({}, form({ subject: "", metric: "DEALS_CLOSED", period: "MONTHLY", periodStart: startStr, targetValue: "4" }))).fieldErrors?.subject).toBeTruthy();
      expect((await createTargetAction({}, form({ subject: `employee:${closer.employee!.id}`, metric: "DEALS_CLOSED", period: "MONTHLY", periodStart: startStr, targetValue: "2.5" }))).fieldErrors?.targetValue).toBeTruthy();
      expect((await createTargetAction({}, form({ subject: `employee:${closer.employee!.id}`, metric: "REVENUE", period: "MONTHLY", periodStart: startStr, targetValue: "18000" }))).ok).toBe(true);
      expect((await createTargetAction({}, form({ subject: `campaign:${campaignId}`, metric: "APPOINTMENTS_ATTENDED", period: "MONTHLY", periodStart: startStr, targetValue: "4" }))).ok).toBe(true);
      const t = await listTargets(founder.session, "current");
      const rev = t.find((x) => x.metric === "REVENUE")!;
      expect(rev.actual).toBe(9000);
      expect(rev.percent).toBe(50);
      expect(t.find((x) => x.metric === "APPOINTMENTS_ATTENDED")!.actual).toBe(1);
      // Visibility: the closer sees their own; the other setter sees neither (not their target, not their campaign).
      expect((await listTargets(closer.session, "current")).some((x) => x.id === rev.id)).toBe(true);
      expect(await listTargets(other.session, "current")).toHaveLength(0);
      currentUser = founder.session;
      expect((await deleteTargetAction({}, form({ id: rev.id }))).ok).toBe(true);
      expect(await prisma.auditLog.count({ where: { action: "target.delete", entityId: rev.id } })).toBe(1);
    });
  });
});
