import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { billableMonths } from "@/lib/billing";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));

const { createClientAgreementAction, setAgreementActiveAction } = await import("@/server/actions/clients");
const { createFeeInvoiceAction, voidInvoiceAction } = await import("@/server/actions/finance");
const { saveStandardOfferAction } = await import("@/server/actions/offer");
const { standardOffer } = await import("@/server/offer");
const { feesForMonth } = await import("@/server/billing");
const { getPerformance } = await import("@/server/performance");

function form(data: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return f;
}
const month = billableMonths(1)[0]!;
const dueAt = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);

describe.skipIf(!hasTestDb)("client fees, offer and reply speed", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let manager: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let clientId = "";
  let campaignId = "";
  let agreementId = "";

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "ff@test.dev");
    manager = await makeUser("SALES_MANAGER", "fm@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "fs@test.dev");
    clientId = (await prisma.client.create({ data: { companyName: "Fee Client", status: "ACTIVE" } })).id;
    const other = await prisma.client.create({ data: { companyName: "Other Client", status: "ACTIVE" } });
    campaignId = (await prisma.campaign.create({ data: { clientId, name: "Main", startDate: month.first, status: "ACTIVE" } })).id;
    const otherCampaign = await prisma.campaign.create({ data: { clientId: other.id, name: "Other", startDate: month.first, status: "ACTIVE" } });
    const lead = await prisma.lead.create({ data: { fullName: "A", campaignId } });
    const otherLead = await prisma.lead.create({ data: { fullName: "B", campaignId: otherCampaign.id } });
    const mid = new Date(month.start.getTime() + 10 * 86_400_000);
    await prisma.appointment.createMany({
      data: [
        { leadId: lead.id, status: "COMPLETED", scheduledAt: mid },
        { leadId: lead.id, status: "COMPLETED", scheduledAt: month.start },
        { leadId: lead.id, status: "NO_SHOW", scheduledAt: mid },
        { leadId: lead.id, status: "SCHEDULED", scheduledAt: mid },
        { leadId: lead.id, status: "COMPLETED", scheduledAt: month.end }, // next month
        { leadId: otherLead.id, status: "COMPLETED", scheduledAt: mid },
      ],
    });
    currentUser = founder.session;
  });
  afterAll(async () => prisma.$disconnect());

  const terms = { name: "Set and close", type: "PERCENTAGE", basis: "DEAL_VALUE", percentageRate: "15", currency: "USD", monthlyFee: "1,000", meetingFee: "50", effectiveFrom: month.key + "-01" };

  it("adds an agreement with fees and refuses a second that overlaps", async () => {
    expect((await createClientAgreementAction({}, form({ ...terms, clientId }))).ok).toBe(true);
    const again = await createClientAgreementAction({}, form({ ...terms, clientId, name: "Again" }));
    expect(again.fieldErrors?.effectiveFrom).toMatch(/already bills fees/);
    agreementId = (await prisma.commissionAgreement.findFirstOrThrow({ where: { clientId } })).id;
  });

  it("bills the fee plus this client's attended meetings only", async () => {
    const rows = await feesForMonth(founder.session, month);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ meetings: 2, base: 1000, meetingTotal: 100, total: 1100, invoice: null });
  });

  it("needs finance permission and a month that has ended", async () => {
    currentUser = manager.session;
    expect((await createFeeInvoiceAction({}, form({ agreementId, month: month.key, dueAt }))).error).toMatch(/permission/i);
    currentUser = founder.session;
    expect((await createFeeInvoiceAction({}, form({ agreementId, month: "2099-01", dueAt }))).fieldErrors?.month).toBeTruthy();
  });

  it("drafts one invoice even when submitted twice at once; voiding allows a replacement", async () => {
    await Promise.all([1, 2].map(() => createFeeInvoiceAction({}, form({ agreementId, month: month.key, dueAt }))));
    const live = await prisma.invoice.findMany({ where: { agreementId } });
    expect(live).toHaveLength(1);
    expect(Number(live[0]!.amount)).toBe(1100);
    expect(live[0]!.status).toBe("DRAFT");
    expect((await createFeeInvoiceAction({}, form({ agreementId, month: month.key, dueAt })))?.error).toMatch(/Already invoiced/);
    expect((await voidInvoiceAction({}, form({ id: live[0]!.id, reason: "Wrong date" }))).ok).toBe(true);
    await createFeeInvoiceAction({}, form({ agreementId, month: month.key, dueAt }));
    expect(await prisma.invoice.count({ where: { agreementId, status: { not: "VOID" } } })).toBe(1);
  });

  it("won't reopen an ended agreement that has fees", async () => {
    expect((await setAgreementActiveAction({}, form({ clientId, agreementId, active: "false" }))).ok).toBe(true);
    expect((await setAgreementActiveAction({}, form({ clientId, agreementId, active: "true" }))).error).toMatch(/Add a new one/);
  });

  it("saves the standard offer, finance managers only", async () => {
    currentUser = manager.session;
    expect((await saveStandardOfferAction({}, form({ enquiries: "10" }))).error).toMatch(/permission/i);
    currentUser = founder.session;
    expect((await saveStandardOfferAction({}, form({ enquiries: "10", commission: "12.5" }))).ok).toBe(true);
    expect(await standardOffer()).toMatchObject({ enquiries: 10, commission: 12.5, monthlyFee: 0 });
  });

  it("times API enquiries only", async () => {
    const received = new Date(Date.now() - 60_000);
    const make = async (metadata: object | undefined, reply: boolean) => {
      const l = await prisma.lead.create({ data: { fullName: "E", campaignId, createdAt: received } });
      await prisma.leadActivity.create({ data: { leadId: l.id, type: "IMPORT", metadata, createdAt: received } });
      if (reply) await prisma.leadActivity.create({ data: { leadId: l.id, type: "CALL", actorId: setter.user.id } });
    };
    await make({ apiKeyId: "k1" }, true);
    await make(undefined, true); // CSV import
    const p = await getPerformance(founder.session, { period: "all" });
    expect(p.response).toMatchObject({ enquiries: 1, onTime: 1, onTimeRate: 1, unanswered: 0 });
  });
});
