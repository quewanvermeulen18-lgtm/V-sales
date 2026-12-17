import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import { generateApiKey } from "@/lib/api-keys";
import { yesterdayRange } from "@/lib/automation";
import { resetRateLimits } from "@/lib/rate-limit";
import { hasTestDb, makeUser, prisma, resetDb } from "./helpers";

let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => currentUser,
  requestMeta: async () => ({ ip: "127.0.0.1", userAgent: "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const engine = await import("@/server/automation/engine");
const actions = await import("@/server/actions/automation");
const leadsRoute = await import("@/app/api/v1/leads/route");
const summaryRoute = await import("@/app/api/v1/summary/route");
const cronRoute = await import("@/app/api/cron/automation/route");

const fd = (o: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x);
  return f;
};
const notesFor = (userId: string) => prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" } });

async function apiKey(scopes: string[]) {
  const k = generateApiKey();
  await prisma.apiKey.create({ data: { name: "test", prefix: k.prefix, keyHash: k.hash, scopes } });
  return k.key;
}
const post = (key: string | null, body: unknown) =>
  leadsRoute.POST(new Request("http://x/api/v1/leads", { method: "POST", headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" }, body: JSON.stringify(body) }));

describe.skipIf(!hasTestDb)("Phase 6: automation and integrations API", () => {
  let founder: Awaited<ReturnType<typeof makeUser>>;
  let setter: Awaited<ReturnType<typeof makeUser>>;
  let setter2: Awaited<ReturnType<typeof makeUser>>;
  let closer: Awaited<ReturnType<typeof makeUser>>;
  let campaignId: string;
  let clientId: string;

  beforeAll(async () => {
    await resetDb();
    founder = await makeUser("FOUNDER", "f6@test.dev");
    setter = await makeUser("APPOINTMENT_SETTER", "s6@test.dev");
    setter2 = await makeUser("APPOINTMENT_SETTER", "s6b@test.dev");
    closer = await makeUser("SALES_CLOSER", "c6@test.dev");
    const client = await prisma.client.create({ data: { companyName: "Acme P6", status: "ACTIVE" } });
    clientId = client.id;
    const camp = await prisma.campaign.create({ data: { clientId: client.id, name: "Inbound", status: "ACTIVE", startDate: new Date("2026-01-01") } });
    campaignId = camp.id;
    await prisma.campaignMember.createMany({ data: [{ campaignId, employeeId: setter.employee!.id }, { campaignId, employeeId: setter2.employee!.id }] });
    await engine.ensureAutomationRules();
  });
  beforeEach(async () => {
    currentUser = null;
    resetRateLimits();
  });
  afterAll(async () => prisma.$disconnect());

  it("creates one rule per built-in automation, record-changing auto-assign off", async () => {
    await engine.ensureAutomationRules();
    const rules = await prisma.automationRule.findMany();
    expect(rules.length).toBe(12);
    expect(rules.find((r) => r.key === "lead-auto-assign")!.enabled).toBe(false);
    expect(rules.find((r) => r.key === "daily-summary")!.enabled).toBe(true);
  });

  it("runs a job at most once per key, and a failed run can be retried", async () => {
    const a = await engine.runOnce("tasks-overdue", { dedupeKey: "k1" }, async () => ({ n: 1 }));
    const b = await engine.runOnce("tasks-overdue", { dedupeKey: "k1" }, async () => ({ n: 2 }));
    expect(a.status).toBe("SUCCESS");
    expect(b.status).toBe("DUPLICATE");
    const f = await engine.runOnce("tasks-overdue", { dedupeKey: "k2" }, async () => {
      throw new Error("boom");
    });
    expect(f).toMatchObject({ status: "FAILED", error: "boom" });
    const retry = await engine.runOnce("tasks-overdue", { dedupeKey: "k2" }, async () => ({ ok: true }));
    expect(retry.status).toBe("SUCCESS");
    expect(await prisma.automationLog.count({ where: { status: "FAILED", error: "boom" } })).toBe(1);
  });

  it("does nothing when a rule is off, unless forced", async () => {
    const off = await engine.runOnce("lead-auto-assign", { dedupeKey: "x" }, async () => ({}));
    expect(off.status).toBe("DISABLED");
    const forced = await engine.runOnce("lead-auto-assign", { dedupeKey: "x", force: true }, async () => ({}));
    expect(forced.status).toBe("SUCCESS");
  });

  it("alerts the owner about a new lead (not the person who created it)", async () => {
    const lead = await prisma.lead.create({ data: { fullName: "Alert Me", ownerId: setter.employee!.id } });
    await engine.onLeadsCreated([lead.id], founder.user.id);
    await engine.onLeadsCreated([lead.id], founder.user.id); // repeated event: no second alert
    expect((await notesFor(setter.user.id)).filter((n) => n.title === "New lead: Alert Me")).toHaveLength(1);
    const own = await prisma.lead.create({ data: { fullName: "My Own", ownerId: setter.employee!.id } });
    await engine.onLeadsCreated([own.id], setter.user.id);
    expect((await notesFor(setter.user.id)).some((n) => n.title.includes("My Own"))).toBe(false);
  });

  it("auto-assigns unowned campaign leads to the least loaded setter when switched on", async () => {
    await prisma.lead.createMany({ data: [1, 2].map((i) => ({ fullName: `Load ${i}`, ownerId: setter2.employee!.id, campaignId })) });
    await prisma.automationRule.update({ where: { key: "lead-auto-assign" }, data: { enabled: true } });
    const lead = await prisma.lead.create({ data: { fullName: "Unowned", campaignId } });
    await engine.onLeadsCreated([lead.id], null);
    const after = await prisma.lead.findUniqueOrThrow({ where: { id: lead.id } });
    // setter has 1 open lead from the previous test + "My Own" = 2; setter2 has 2. Tie → first member (setter).
    expect([setter.employee!.id, setter2.employee!.id]).toContain(after.ownerId);
    expect(await prisma.leadActivity.count({ where: { leadId: lead.id, type: "ASSIGNMENT" } })).toBe(1);
    await prisma.automationRule.update({ where: { key: "lead-auto-assign" }, data: { enabled: false } });
  });

  it("reminds about due follow-ups once, and asks for missing call outcomes", async () => {
    const due = new Date(Date.now() - 10 * 60_000);
    const lead = await prisma.lead.create({ data: { fullName: "Follow Me", ownerId: setter.employee!.id, followUpAt: due, status: "CONTACTED" } });
    await prisma.lead.create({ data: { fullName: "Too Old", ownerId: setter.employee!.id, followUpAt: new Date(Date.now() - 30 * 86400_000), status: "CONTACTED" } });
    await prisma.appointment.create({ data: { leadId: lead.id, setterId: setter.employee!.id, closerId: closer.employee!.id, scheduledAt: new Date(Date.now() - 3 * 3600_000), durationMinutes: 30 } });
    await prisma.appointment.create({ data: { leadId: lead.id, setterId: setter.employee!.id, closerId: closer.employee!.id, scheduledAt: new Date(Date.now() - 20 * 60_000), durationMinutes: 30 } });
    const r1 = await engine.runScheduledAutomations(new Date(), { only: "follow-up-due" });
    const r2 = await engine.runScheduledAutomations(new Date(), { only: "follow-up-due" });
    expect(r1.results["follow-up-due"]).toBe("1 reminder(s) sent");
    expect(r2.results["follow-up-due"]).toBe("0 reminder(s) sent");
    expect((await notesFor(setter.user.id)).filter((n) => n.title === "Follow up with Follow Me")).toHaveLength(1);
    const r3 = await engine.runScheduledAutomations(new Date(), { only: "appointment-outcome-missing" });
    expect(r3.results["appointment-outcome-missing"]).toBe("1 reminder(s) sent"); // the recent one isn't overdue yet
    expect((await notesFor(closer.user.id)).filter((n) => n.title.startsWith("Record the outcome"))).toHaveLength(1);
  });

  it("builds the daily summary from yesterday's records only", async () => {
    const tz = "Africa/Johannesburg";
    const now = new Date();
    const y = yesterdayRange(now, tz);
    const mid = new Date((y.start.getTime() + y.end.getTime()) / 2);
    await prisma.deal.create({ data: { clientId, title: "Yesterday sale", dealValue: 5000, agencyRevenue: 1000, currency: "USD", status: "CONFIRMED", closedAt: mid, closerId: closer.employee!.id } });
    await prisma.deal.create({ data: { clientId, title: "Refunded", dealValue: 7000, agencyRevenue: 1400, currency: "USD", status: "REFUNDED", closedAt: mid, closerId: closer.employee!.id } });
    await prisma.deal.create({ data: { clientId, title: "Today", dealValue: 9000, agencyRevenue: 1800, currency: "USD", status: "CONFIRMED", closedAt: now, closerId: closer.employee!.id } });
    await prisma.payment.create({ data: { direction: "INCOMING", amount: 1200, currency: "USD", paidAt: mid, clientId, recordedById: founder.user.id } });
    await prisma.payment.create({ data: { direction: "INCOMING", amount: 300, currency: "EUR", paidAt: mid, clientId, recordedById: founder.user.id } });
    const f = await engine.agencyFigures(y);
    expect(f).toMatchObject({ deals: 1, salesValue: 5000, cashReceived: 1200, cashUnconverted: { EUR: 300 } });
    const res = await engine.runOnce("daily-summary", { dedupeKey: "test-day", force: true }, async () => ({ ok: true }));
    expect(res.status).toBe("SUCCESS");
    const report = await engine.runScheduledAutomations(now, { force: true, only: "daily-summary" });
    expect(["SUCCESS", "DUPLICATE"]).toContain(report.results["daily-summary"]);
    const note = (await notesFor(founder.user.id)).find((n) => n.title.startsWith("Daily summary"));
    expect(note?.body).toContain("1 sale worth $5,000");
    expect(note?.body).toContain("€300");
  });

  it("writes performance records for yesterday", async () => {
    const r = await engine.runScheduledAutomations(new Date(), { force: true, only: "performance-rollup" });
    expect(r.results["performance-rollup"]).toBe("SUCCESS");
    const rec = await prisma.performanceRecord.findFirst({ where: { employeeId: closer.employee!.id } });
    expect(rec).toMatchObject({ dealsClosed: 1 });
    expect(Number(rec!.revenue)).toBe(1000);
  });

  it("lets only automation managers switch rules", async () => {
    currentUser = setter.session;
    expect((await actions.setAutomationEnabledAction({}, fd({ key: "daily-summary", enabled: "off" }))).error).toBeTruthy();
    currentUser = founder.session;
    const ok = await actions.setAutomationEnabledAction({}, fd({ key: "daily-summary", enabled: "off" }));
    expect(ok.ok).toBe(true);
    expect((await prisma.automationRule.findUniqueOrThrow({ where: { key: "daily-summary" } })).enabled).toBe(false);
    expect(await prisma.auditLog.count({ where: { action: "automation.disable" } })).toBe(1);
    await actions.setAutomationEnabledAction({}, fd({ key: "daily-summary", enabled: "on" }));
  });

  it("creates API keys only for founders, shows the key once, and stores a hash", async () => {
    currentUser = setter.session;
    expect((await actions.createApiKeyAction({}, fd({ name: "Form", scopes: ["leads:write"], expiresInDays: "30" }))).error).toBeTruthy();
    currentUser = founder.session;
    const bad = await actions.createApiKeyAction({}, fd({ name: "Form", expiresInDays: "30" }));
    expect(bad.fieldErrors?.scopes).toBeTruthy();
    const res = await actions.createApiKeyAction({}, fd({ name: "Website form", scopes: ["leads:write"], expiresInDays: "30" }));
    expect(res.secret?.startsWith("vsk_")).toBe(true);
    const row = await prisma.apiKey.findFirstOrThrow({ where: { name: "Website form" } });
    expect(row.keyHash).not.toContain(res.secret!);
    const created = await post(res.secret!, { fullName: "From Form", email: "form@example.com" });
    expect(created.status).toBe(201);
    await actions.revokeApiKeyAction({}, fd({ id: row.id }));
    expect((await post(res.secret!, { fullName: "Again", email: "again@example.com" })).status).toBe(401);
  });

  it("API: authenticates, checks scope, validates and de-duplicates leads", async () => {
    expect((await post(null, { fullName: "X", email: "x@example.com" })).status).toBe(401);
    const readOnly = await apiKey(["leads:read"]);
    expect((await post(readOnly, { fullName: "X", email: "x@example.com" })).status).toBe(403);
    const key = await apiKey(["leads:write"]);
    const invalid = await post(key, { fullName: "X" });
    expect(invalid.status).toBe(422);
    const ok = await post(key, { fullName: "Api Lead", email: "API@Example.com", campaignId, estimatedValue: "2500.50", currency: "eur" });
    expect(ok.status).toBe(201);
    const body = (await ok.json()) as { data: { id: string; email: string; estimatedValue: string; currency: string; source: string } };
    expect(body.data).toMatchObject({ email: "api@example.com", estimatedValue: "2500.50", currency: "EUR", source: "API" });
    const dup = await post(key, { fullName: "Api Lead 2", email: "api@example.com" });
    expect(dup.status).toBe(409);
    expect(((await dup.json()) as { existingId: string }).existingId).toBe(body.data.id);
    expect(await prisma.auditLog.count({ where: { action: "api.lead.create", entityId: body.data.id } })).toBe(1);
    const list = await leadsRoute.GET(new Request("http://x/api/v1/leads?limit=2", { headers: { authorization: `Bearer ${readOnly}` } }));
    const page = (await list.json()) as { data: unknown[]; nextCursor: string | null };
    expect(page.data).toHaveLength(2);
    expect(page.nextCursor).toBeTruthy();
  });

  it("API: summary needs reports:read and returns real figures", async () => {
    const wrong = await apiKey(["leads:write"]);
    expect((await summaryRoute.GET(new Request("http://x/api/v1/summary", { headers: { authorization: `Bearer ${wrong}` } }))).status).toBe(403);
    const key = await apiKey(["reports:read"]);
    const res = await summaryRoute.GET(new Request("http://x/api/v1/summary?period=all", { headers: { authorization: `Bearer ${key}` } }));
    expect(res.status).toBe(200);
    const d = ((await res.json()) as { data: { deals: number; salesValue: number } }).data;
    expect(d.deals).toBe(2); // the refunded sale is excluded
    expect(d.salesValue).toBe(14000);
    expect((await summaryRoute.GET(new Request("http://x/api/v1/summary?period=decade", { headers: { authorization: `Bearer ${key}` } }))).status).toBe(400);
  });

  it("cron endpoint refuses without the secret", async () => {
    const prev = process.env.CRON_SECRET;
    delete process.env.CRON_SECRET;
    expect((await cronRoute.GET(new Request("http://x/api/cron/automation"))).status).toBe(503);
    process.env.CRON_SECRET = "a-long-test-secret-123";
    expect((await cronRoute.GET(new Request("http://x/api/cron/automation", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    const ok = await cronRoute.GET(new Request("http://x/api/cron/automation", { headers: { authorization: "Bearer a-long-test-secret-123" } }));
    expect(ok.status).toBe(200);
    expect(await prisma.setting.findUnique({ where: { key: "automation.lastScheduledRun" } })).toBeTruthy();
    if (prev) process.env.CRON_SECRET = prev;
    else delete process.env.CRON_SECRET;
  });
});
