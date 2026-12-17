import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { OWNER_EMAIL } from "@/lib/owner";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

// Server actions read the session from cookies; here the signed-in user is injected.
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const { createLeadAction, updateLeadAction, changeLeadStatusAction, assignLeadAction, logLeadActivityAction, setFollowUpAction, importLeadsAction } = await import("@/server/actions/leads");
const { updateEmployeeAction, saveTeamAction } = await import("@/server/actions/employees");
const { createClientAction, createClientAgreementAction, saveContactAction, removeContactAction, setAgreementActiveAction, updateClientAction, uploadClientLogoAction, removeClientLogoAction } = await import("@/server/actions/clients");
const { GET: getLogo } = await import("@/app/api/clients/[id]/logo/route");
const { changePasswordAction } = await import("@/server/actions/account");
const { resetUserPasswordAction } = await import("@/server/actions/users");
const { listLeads, getLeadDetail } = await import("@/server/leads");
const { hashPassword, verifyPassword } = await import("@/lib/auth/password");

function form(data: Record<string, string>) {
  const f = new FormData();
  for (const [k, v] of Object.entries(data)) f.set(k, v);
  return f;
}

describe.skipIf(!hasTestDb)("Phase 2 actions", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let admin: Awaited<ReturnType<typeof makeUser>>;
  let manager: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let other: Awaited<ReturnType<typeof makeUser>>;
  let campaignId = "";

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f@test.dev");
    admin = await makeUser("ADMINISTRATOR", "a@test.dev");
    manager = await makeUser("SALES_MANAGER", "m@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s@test.dev");
    other = await makeUser("APPOINTMENT_SETTER", "o@test.dev");
    await prisma.employee.update({ where: { id: setter.employee!.id }, data: { managerId: manager.employee!.id } });
    const c = await prisma.client.create({ data: { companyName: "Client One", status: "ACTIVE" } });
    const camp = await prisma.campaign.create({ data: { clientId: c.id, name: "Q1", status: "ACTIVE", startDate: new Date(), members: { create: [{ employeeId: setter.employee!.id }] } } });
    campaignId = camp.id;
  });
  beforeEach(() => {
    currentUser = null;
  });
  afterAll(async () => prisma.$disconnect());

  it("refuses actions when signed out", async () => {
    expect((await createLeadAction({}, form({ fullName: "X Y" }))).error).toMatch(/signed in/i);
  });

  it("a setter's new lead is always their own, even if they pick another owner", async () => {
    currentUser = setter.session;
    const r = await createLeadAction({}, form({ fullName: "Lead One", email: "Lead.One@Example.test", phone: "+27 82 555 0101", ownerId: other.employee!.id, campaignId }));
    expect(r.ok).toBe(true);
    const lead = await prisma.lead.findFirstOrThrow({ where: { fullName: "Lead One" } });
    expect(lead.ownerId).toBe(setter.employee!.id);
    expect(lead.emailNormalized).toBe("lead.one@example.test");
    expect(lead.phoneNormalized).toBe("27825550101");
    expect(await prisma.auditLog.count({ where: { action: "lead.create", entityId: lead.id } })).toBe(1);
  });

  it("blocks duplicates by email or phone unless confirmed", async () => {
    currentUser = founder.session;
    const dupe = await createLeadAction({}, form({ fullName: "Lead One Again", phone: "0027825550101" }));
    expect(dupe.fieldErrors?.phone).toMatch(/already exists/);
    const ok = await createLeadAction({}, form({ fullName: "Lead One Again", phone: "0027825550101", allowDuplicate: "on" }));
    expect(ok.ok).toBe(true);
  });

  it("enforces row scope on edits and views", async () => {
    const lead = await prisma.lead.findFirstOrThrow({ where: { fullName: "Lead One" } });
    currentUser = other.session;
    expect((await updateLeadAction({}, form({ id: lead.id, fullName: "Hacked" }))).error).toMatch(/outside your access/);
    expect(await getLeadDetail(other.session, lead.id)).toBeNull();
    expect((await listLeads(other.session, {})).total).toBe(0);
    // The setter's manager can see it through the team scope.
    expect(await getLeadDetail(manager.session, lead.id)).not.toBeNull();
  });

  it("setters cannot assign leads; managers can only assign within their team", async () => {
    const lead = await prisma.lead.findFirstOrThrow({ where: { fullName: "Lead One" } });
    currentUser = setter.session;
    expect((await assignLeadAction({}, form({ id: lead.id, ownerId: other.employee!.id }))).error).toMatch(/permission/);
    currentUser = manager.session;
    expect((await assignLeadAction({}, form({ id: lead.id, ownerId: other.employee!.id }))).fieldErrors?.ownerId).toMatch(/cannot assign/);
    expect((await assignLeadAction({}, form({ id: lead.id, ownerId: manager.employee!.id }))).ok).toBe(true);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).ownerId).toBe(manager.employee!.id);
    expect(await prisma.leadActivity.count({ where: { leadId: lead.id, type: "ASSIGNMENT" } })).toBe(1);
  });

  it("status changes are logged and Lost needs a reason", async () => {
    const lead = await prisma.lead.findFirstOrThrow({ where: { fullName: "Lead One" } });
    currentUser = founder.session;
    expect((await changeLeadStatusAction({}, form({ id: lead.id, status: "LOST" }))).fieldErrors?.lostReason).toBeTruthy();
    expect((await changeLeadStatusAction({}, form({ id: lead.id, status: "QUALIFIED" }))).ok).toBe(true);
    const act = await prisma.leadActivity.findFirstOrThrow({ where: { leadId: lead.id, type: "STATUS_CHANGE" } });
    expect(act.content).toBe("New → Qualified");
    expect(await prisma.auditLog.count({ where: { action: "lead.status", entityId: lead.id } })).toBe(1);
  });

  it("logs activities and sets follow-ups in agency time", async () => {
    const lead = await prisma.lead.findFirstOrThrow({ where: { fullName: "Lead One" } });
    currentUser = founder.session;
    expect((await logLeadActivityAction({}, form({ id: lead.id, type: "CALL", outcome: "connected", content: "Booked a demo" }))).ok).toBe(true);
    expect((await setFollowUpAction({}, form({ id: lead.id, followUpAt: "2026-12-20T10:00" }))).ok).toBe(true);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).followUpAt?.toISOString()).toBe("2026-12-20T08:00:00.000Z");
    expect((await setFollowUpAction({}, form({ id: lead.id, clear: "on" }))).ok).toBe(true);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } })).followUpAt).toBeNull();
  });

  it("imports CSV rows, skipping duplicates and invalid rows", async () => {
    currentUser = manager.session;
    const csv = "Name,Email,Phone,Value\nNew One,new1@example.test,,100\nDup Existing,LEAD.ONE@example.test,,\nNew Two,,+44 7700 900123,\nDup In File,,0044 7700 900123,\n,missing@example.test,\nBad Email,bad,,";
    const f = form({ ownerId: setter.employee!.id, campaignId, source: "Expo" });
    f.set("file", new File([csv], "leads.csv", { type: "text/csv" }));
    const r = await importLeadsAction({}, f);
    expect(r.summary?.created).toBe(2);
    expect(r.summary?.duplicates.map((d) => [d.line, d.inFile])).toEqual([[3, false], [5, true]]);
    expect(r.summary?.errors.map((e) => e.line)).toEqual([6, 7]);
    const imported = await prisma.lead.findMany({ where: { source: "Expo" } });
    expect(imported).toHaveLength(2);
    expect(imported.every((l) => l.ownerId === setter.employee!.id && l.campaignId === campaignId)).toBe(true);
    expect(await prisma.notification.count({ where: { userId: setter.user.id, title: { contains: "2 new leads" } } })).toBe(1);
  });

  it("employees: no reporting loops; terminating disables the login; owner is protected", async () => {
    currentUser = founder.session;
    const base = { firstName: "Mgr", startDate: "2026-01-01", status: "ACTIVE" };
    expect((await updateEmployeeAction({}, form({ ...base, id: manager.employee!.id, managerId: setter.employee!.id }))).fieldErrors?.managerId).toMatch(/loop/);
    const r = await updateEmployeeAction({}, form({ firstName: "Other", startDate: "2026-01-01", status: "TERMINATED", id: other.employee!.id }));
    expect(r.ok).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: other.user.id } })).status).toBe("DISABLED");
    expect((await prisma.employee.findUniqueOrThrow({ where: { id: other.employee!.id } })).endDate).not.toBeNull();

    const owner = await makeUser("FOUNDER", OWNER_EMAIL);
    expect((await updateEmployeeAction({}, form({ firstName: "Q", startDate: "2026-01-01", status: "ON_LEAVE", id: owner.employee!.id }))).fieldErrors?.status).toMatch(/owner/);
    currentUser = admin.session;
    expect((await updateEmployeeAction({}, form({ firstName: "F", startDate: "2026-01-01", status: "ACTIVE", id: founder.employee!.id }))).error).toMatch(/cannot edit/);
    expect((await resetUserPasswordAction({}, form({ userId: owner.user.id, password: "Another-Strong-Pass1" }))).error).toBeTruthy();
  });

  it("teams have unique names", async () => {
    currentUser = founder.session;
    expect((await saveTeamAction({}, form({ name: "Closers", managerId: manager.employee!.id }))).ok).toBe(true);
    expect((await saveTeamAction({}, form({ name: "closers" }))).fieldErrors?.name).toBeTruthy();
  });

  it("clients, contacts and commission agreements", async () => {
    currentUser = manager.session;
    expect((await createClientAction({}, form({ companyName: "Nope", status: "ACTIVE" }))).error).toMatch(/permission/);
    currentUser = founder.session;
    const r = await createClientAction({}, form({ companyName: "Client Two", status: "ACTIVE", currency: "zar", country: "za" }));
    expect(r.ok).toBe(true);
    const client = await prisma.client.findFirstOrThrow({ where: { companyName: "Client Two" } });
    expect([client.currency, client.country]).toEqual(["ZAR", "ZA"]);

    await saveContactAction({}, form({ clientId: client.id, name: "Ann", isPrimary: "on" }));
    await saveContactAction({}, form({ clientId: client.id, name: "Bob", isPrimary: "on" }));
    const contacts = await prisma.clientContact.findMany({ where: { clientId: client.id }, orderBy: { name: "asc" } });
    expect(contacts.map((c) => c.isPrimary)).toEqual([false, true]);
    expect((await removeContactAction({}, form({ clientId: client.id, contactId: contacts[0]!.id }))).ok).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "client.contact.remove" } })).toBe(1);

    const tiered = { clientId: client.id, name: "Tiers", type: "TIERED", basis: "DEAL_VALUE", effectiveFrom: "2027-01-01", tierMin0: "0", tierMax0: "50000", tierRate0: "10", tierMin1: "50000", tierRate1: "12.5" };
    expect((await createClientAgreementAction({}, form({ ...tiered, tierMin1: "60000" }))).fieldErrors?.tiers).toMatch(/must start/);
    expect((await createClientAgreementAction({}, form(tiered))).ok).toBe(true);
    expect((await createClientAgreementAction({}, form({ clientId: client.id, name: "Pct", type: "PERCENTAGE", basis: "DEAL_VALUE", percentageRate: "150", effectiveFrom: "2027-01-01" }))).fieldErrors?.percentageRate).toBeTruthy();
    const ag = await prisma.commissionAgreement.findFirstOrThrow({ where: { clientId: client.id }, include: { tiers: true } });
    expect(ag.tiers).toHaveLength(2);
    expect(ag.party).toBe("CLIENT");
    expect((await setAgreementActiveAction({}, form({ clientId: client.id, agreementId: ag.id, active: "false" }))).ok).toBe(true);
    const ended = await prisma.commissionAgreement.findUniqueOrThrow({ where: { id: ag.id } });
    expect(ended.isActive).toBe(false);
    expect(ended.effectiveTo).not.toBeNull();

    // Sales managers have neither clients.manage nor finance.manage.
    currentUser = manager.session;
    expect((await createClientAgreementAction({}, form(tiered))).error).toMatch(/permission/);
  });

  it("changing your own password checks the current one and ends other sessions", async () => {
    await prisma.user.update({ where: { id: setter.user.id }, data: { passwordHash: await hashPassword("Old-Password-123") } });
    const keep = await prisma.session.create({ data: { userId: setter.user.id, tokenHash: "keep", expiresAt: new Date(Date.now() + 3600_000) } });
    await prisma.session.create({ data: { userId: setter.user.id, tokenHash: "other", expiresAt: new Date(Date.now() + 3600_000) } });
    currentUser = { ...setter.session, sessionId: keep.id };
    expect((await changePasswordAction({}, form({ currentPassword: "wrong", newPassword: "New-Password-456", confirmPassword: "New-Password-456" }))).fieldErrors?.currentPassword).toBeTruthy();
    expect((await changePasswordAction({}, form({ currentPassword: "Old-Password-123", newPassword: "weak", confirmPassword: "weak" }))).fieldErrors?.newPassword).toBeTruthy();
    expect((await changePasswordAction({}, form({ currentPassword: "Old-Password-123", newPassword: "New-Password-456", confirmPassword: "New-Password-456" }))).ok).toBe(true);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: setter.user.id } });
    expect(await verifyPassword("New-Password-456", u.passwordHash)).toBe(true);
    expect((await prisma.session.findMany({ where: { userId: setter.user.id } })).map((s) => s.id)).toEqual([keep.id]);
  }, 30_000);

  it("client owner name and profile picture", async () => {
    currentUser = founder.session;
    const client = await prisma.client.findFirstOrThrow({ where: { companyName: "Client One" } });
    expect((await updateClientAction({}, form({ id: client.id, companyName: "Client One", status: "ACTIVE", ownerFirstName: "Thandi", ownerLastName: "Nkosi" }))).ok).toBe(true);
    expect(await prisma.client.findUniqueOrThrow({ where: { id: client.id }, select: { ownerFirstName: true, ownerLastName: true } })).toEqual({ ownerFirstName: "Thandi", ownerLastName: "Nkosi" });

    const up = (bytes: Uint8Array<ArrayBuffer>, name: string, type: string) => {
      const f = form({ clientId: client.id });
      f.set("logo", new File([bytes], name, { type }));
      return uploadClientLogoAction({}, f);
    };
    // An SVG claiming to be a PNG is rejected by its signature.
    expect((await up(new TextEncoder().encode("<svg onload=alert(1)>"), "x.png", "image/png")).fieldErrors?.logo).toMatch(/PNG, JPEG or WebP/);
    expect((await up(new Uint8Array(1024 * 1024 + 1).fill(0xff), "big.jpg", "image/jpeg")).fieldErrors?.logo).toMatch(/1 MB/);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect((await up(png, "logo.png", "image/png")).ok).toBe(true);

    const req = new Request("http://x/api");
    const res = await getLogo(req, { params: Promise.resolve({ id: client.id }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(png);

    // Out-of-scope or signed-out users get 404; managers without the client in scope too.
    currentUser = null;
    expect((await getLogo(req, { params: Promise.resolve({ id: client.id }) })).status).toBe(404);
    currentUser = other.session;
    expect((await getLogo(req, { params: Promise.resolve({ id: client.id }) })).status).toBe(404);
    currentUser = manager.session;
    expect((await up(png, "logo.png", "image/png")).error).toMatch(/permission/);

    currentUser = founder.session;
    expect((await removeClientLogoAction({}, form({ clientId: client.id }))).ok).toBe(true);
    expect((await getLogo(req, { params: Promise.resolve({ id: client.id }) })).status).toBe(404);
    expect(await prisma.auditLog.count({ where: { action: { in: ["client.logo.update", "client.logo.remove"] } } })).toBe(2);
  });
});
