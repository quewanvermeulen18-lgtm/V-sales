import "server-only";
import { reportError } from "@/server/error-log";
import { Prisma, type NotificationSeverity } from "@prisma/client";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { agencyTimezone, zonedParts } from "@/lib/dates";
import { sumInBase } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import {
  AUTOMATIONS,
  COMMISSION_WAIT_DAYS,
  automationDef,
  dayKey,
  isMonday,
  lastWeekRange,
  outcomeOverdue,
  pickLeastLoaded,
  yesterdayRange,
  type AutomationKey,
} from "@/lib/automation";
import { OPEN_LEAD_STATUSES } from "@/lib/leads";
import { ROLE_DATA_SCOPE, type RoleKey } from "@/lib/rbac/permissions";
import { commissionWhere } from "@/lib/rbac/scope-rules";
import { scopeContextFor } from "@/lib/rbac/scope";
import { baseCurrency } from "@/server/dashboard";
import { loadRates } from "@/server/finance";
import { agencySalesMetrics, totals } from "@/server/performance";
import { computeTargetActual } from "@/server/targets";
import { TARGET_METRIC_LABELS } from "@/lib/sales-ops";

/**
 * Automation engine. Every automation only reads real records and either
 * sends in-app notifications or (for the two marked "changes data") writes
 * records that are themselves derived from real records. Each run is logged
 * in AutomationLog; runs with a de-duplication key happen at most once.
 * Events never break the action that fired them: failures are logged.
 */

const LIVE_DEAL = { notIn: ["CANCELLED", "REFUNDED"] } as Prisma.EnumDealStatusFilter;
/** Sweeps only look this far back, so switching a rule on doesn't flood people with old reminders. */
const SWEEP_LOOKBACK_DAYS = 7;
/** Daily and weekly jobs wait until this hour (agency time) so summaries cover a finished day. */
export const DAILY_RUN_HOUR = 6;

// ---------------------------------------------------------------- rules

export async function ensureAutomationRules() {
  const existing = await db.automationRule.findMany({ where: { key: { not: null } }, select: { key: true } });
  const have = new Set(existing.map((r) => r.key));
  for (const a of AUTOMATIONS) {
    if (have.has(a.key)) continue;
    await db.automationRule
      .create({ data: { key: a.key, name: a.name, description: a.description, trigger: a.trigger, enabled: a.defaultEnabled } })
      .catch((e) => {
        if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e; // created concurrently
      });
  }
}

async function ruleFor(key: AutomationKey) {
  let rule = await db.automationRule.findUnique({ where: { key }, select: { id: true, enabled: true } });
  if (!rule) {
    await ensureAutomationRules();
    rule = await db.automationRule.findUnique({ where: { key }, select: { id: true, enabled: true } });
  }
  return rule!;
}

export type RunResult = { status: "SUCCESS"; output: Prisma.InputJsonValue | null } | { status: "FAILED"; error: string } | { status: "DISABLED" | "DUPLICATE" };

/**
 * Run one automation once. With a dedupeKey the run is claimed first (unique
 * per rule and key), so concurrent or repeated runs can't send twice. A failed
 * run releases its key so the next run retries it.
 */
export async function runOnce(
  key: AutomationKey,
  opts: { dedupeKey?: string; entityType?: string; entityId?: string; force?: boolean },
  fn: () => Promise<Prisma.InputJsonValue | null>,
): Promise<RunResult> {
  const rule = await ruleFor(key);
  if (!rule.enabled && !opts.force) return { status: "DISABLED" };
  let log;
  try {
    log = await db.automationLog.create({
      data: { ruleId: rule.id, status: "SUCCESS", dedupeKey: opts.dedupeKey ?? null, entityType: opts.entityType, entityId: opts.entityId },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return { status: "DUPLICATE" };
    throw e;
  }
  try {
    const output = await fn();
    await db.automationLog.update({ where: { id: log.id }, data: { output: output ?? Prisma.JsonNull, finishedAt: new Date() } });
    await db.automationRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date() } });
    return { status: "SUCCESS", output };
  } catch (e) {
    const error = e instanceof Error ? e.message.slice(0, 500) : "Unknown error";
    await db.automationLog.update({ where: { id: log.id }, data: { status: "FAILED", dedupeKey: null, error, finishedAt: new Date() } });
    await db.automationRule.update({ where: { id: rule.id }, data: { lastRunAt: new Date() } });
    await reportError({ kind: "job", error: e, context: `automation ${key}` });
    return { status: "FAILED", error };
  }
}

// ---------------------------------------------------------------- notifications

interface Note {
  severity?: NotificationSeverity;
  title: string;
  body?: string;
  link?: string;
}

/** Sends a notification to each active user listed (duplicates and inactive users are skipped). */
export async function notify(userIds: (string | null | undefined)[], note: Note): Promise<number> {
  const ids = [...new Set(userIds.filter((x): x is string => !!x))];
  if (!ids.length) return 0;
  const active = await db.user.findMany({ where: { id: { in: ids }, status: "ACTIVE" }, select: { id: true } });
  if (!active.length) return 0;
  await db.notification.createMany({
    data: active.map((u) => ({ userId: u.id, severity: note.severity ?? "INFO", title: note.title.slice(0, 200), body: note.body?.slice(0, 2000), link: note.link })),
  });
  return active.length;
}

async function usersWithRole(...roles: RoleKey[]) {
  return db.user.findMany({ where: { status: "ACTIVE", role: { key: { in: roles } } }, select: { id: true, role: { select: { key: true } }, clientId: true, employee: { select: { id: true } } } });
}

async function usersWithPermission(permission: string) {
  return db.user.findMany({
    where: { status: "ACTIVE", role: { permissions: { some: { permission: { key: permission } } } } },
    select: { id: true, role: { select: { key: true } }, clientId: true, employee: { select: { id: true } } },
  });
}

const fullName = (e: { firstName: string; lastName: string }) => `${e.firstName} ${e.lastName}`.trim();

/** Fire-and-forget wrapper for events raised inside server actions. */
async function safely(label: string, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    console.error(`[automation] ${label} failed`, e);
    await reportError({ kind: "job", error: e, context: `automation ${label}` });
  }
}

// ---------------------------------------------------------------- events

/** New leads (created by hand, imported, or received through the API). */
export async function onLeadsCreated(leadIds: string[], actorUserId: string | null) {
  if (!leadIds.length) return;
  await safely("lead-auto-assign", () => autoAssignLeads(leadIds, actorUserId));
  await safely("lead-new-notify", async () => {
    const leads = await db.lead.findMany({
      where: { id: { in: leadIds }, owner: { userId: { not: null } } },
      select: { id: true, fullName: true, owner: { select: { userId: true } } },
    });
    const byOwner = new Map<string, { id: string; fullName: string }[]>();
    for (const l of leads) {
      const uid = l.owner!.userId!;
      if (uid === actorUserId) continue; // nobody needs an alert for a lead they created themselves
      byOwner.set(uid, [...(byOwner.get(uid) ?? []), l]);
    }
    for (const [userId, list] of byOwner) {
      const first = list[0];
      await runOnce("lead-new-notify", { dedupeKey: `lead:${first.id}:${userId}`, entityType: "Lead", entityId: first.id }, async () => {
        const sent = await notify([userId], {
          title: list.length === 1 ? `New lead: ${first.fullName}` : `${list.length} new leads assigned to you`,
          body: list.length === 1 ? "It has been assigned to you." : list.slice(0, 5).map((l) => l.fullName).join(", ") + (list.length > 5 ? " and more" : ""),
          link: list.length === 1 ? `/crm/${first.id}` : "/crm",
        });
        return { leads: list.length, notified: sent };
      });
    }
  });
}

async function autoAssignLeads(leadIds: string[], actorUserId: string | null) {
  const leads = await db.lead.findMany({ where: { id: { in: leadIds }, ownerId: null, campaignId: { not: null } }, select: { id: true, campaignId: true } });
  for (const lead of leads) {
    await runOnce("lead-auto-assign", { dedupeKey: `lead:${lead.id}`, entityType: "Lead", entityId: lead.id }, async () => {
      const members = await db.campaignMember.findMany({
        where: { campaignId: lead.campaignId!, employee: { position: "APPOINTMENT_SETTER", status: "ACTIVE" } },
        select: { employeeId: true },
        orderBy: { addedAt: "asc" },
      });
      if (!members.length) return { assigned: null, reason: "No active setter on the campaign" };
      const loads = await db.lead.groupBy({
        by: ["ownerId"],
        where: { ownerId: { in: members.map((m) => m.employeeId) }, status: { in: [...OPEN_LEAD_STATUSES] } },
        _count: { _all: true },
      });
      const pick = pickLeastLoaded(members.map((m) => ({ id: m.employeeId, openLeads: loads.find((l) => l.ownerId === m.employeeId)?._count._all ?? 0 })));
      // Only assign if still unowned (a person may have assigned it meanwhile).
      const res = await db.lead.updateMany({ where: { id: lead.id, ownerId: null }, data: { ownerId: pick!.id } });
      if (!res.count) return { assigned: null, reason: "Already assigned" };
      await db.leadActivity.create({ data: { leadId: lead.id, type: "ASSIGNMENT", content: "Assigned automatically to the campaign setter with the fewest open leads.", actorId: null, metadata: { ownerId: pick!.id, automation: "lead-auto-assign" } } });
      await audit({ actorId: actorUserId, action: "automation.lead.assign", entityType: "Lead", entityId: lead.id, after: { ownerId: pick!.id } });
      return { assigned: pick!.id, openLeads: pick!.openLeads };
    });
  }
}

export async function onAppointmentBooked(appointmentId: string, actorUserId: string | null) {
  await safely("appointment-booked", async () => {
    const a = await db.appointment.findUnique({
      where: { id: appointmentId },
      select: { id: true, scheduledAt: true, lead: { select: { fullName: true } }, closer: { select: { userId: true } }, setter: { select: { firstName: true, lastName: true } } },
    });
    if (!a?.closer?.userId || a.closer.userId === actorUserId) return;
    const when = a.scheduledAt.toLocaleString("en-GB", { timeZone: agencyTimezone(), dateStyle: "medium", timeStyle: "short" });
    await runOnce("appointment-booked", { dedupeKey: `appt:${a.id}`, entityType: "Appointment", entityId: a.id }, async () => ({
      notified: await notify([a.closer!.userId], {
        title: `Call booked with ${a.lead.fullName}`,
        body: `${when}${a.setter ? `, booked by ${fullName(a.setter)}` : ""}.`,
        link: `/appointments/${a.id}`,
      }),
    }));
  });
}

export async function onDealConfirmed(dealId: string, actorUserId: string | null) {
  await safely("deal-confirmed", async () => {
    const d = await db.deal.findUnique({
      where: { id: dealId },
      select: {
        id: true,
        title: true,
        dealValue: true,
        currency: true,
        status: true,
        closer: { select: { userId: true } },
        setter: { select: { userId: true } },
        commissions: { select: { employee: { select: { userId: true } }, amount: true, currency: true } },
      },
    });
    if (!d || d.status !== "CONFIRMED") return;
    await runOnce("deal-confirmed", { dedupeKey: `deal:${d.id}`, entityType: "Deal", entityId: d.id }, async () => {
      let sent = 0;
      for (const uid of new Set([d.closer?.userId, d.setter?.userId].filter((x): x is string => !!x && x !== actorUserId))) {
        const mine = d.commissions.filter((c) => c.employee.userId === uid);
        sent += await notify([uid], {
          severity: "SUCCESS",
          title: `Sale confirmed: ${d.title}`,
          body: `${formatMoney(Number(d.dealValue), d.currency)} sale confirmed.${mine.length ? ` Your commission: ${mine.map((c) => formatMoney(Number(c.amount), c.currency)).join(" + ")} (pending verification).` : ""}`,
          link: `/deals/${d.id}`,
        });
      }
      return { notified: sent };
    });
  });
}

// ---------------------------------------------------------------- sweeps

async function sweepFollowUps(now: Date, force: boolean) {
  const leads = await db.lead.findMany({
    where: { followUpAt: { lte: now, gte: new Date(now.getTime() - SWEEP_LOOKBACK_DAYS * 86400_000) }, status: { in: [...OPEN_LEAD_STATUSES] }, owner: { userId: { not: null } } },
    select: { id: true, fullName: true, followUpAt: true, owner: { select: { userId: true } } },
    take: 500,
  });
  let sent = 0;
  for (const l of leads) {
    const r = await runOnce("follow-up-due", { dedupeKey: `lead:${l.id}:${l.followUpAt!.toISOString()}`, entityType: "Lead", entityId: l.id, force }, async () => ({
      notified: await notify([l.owner!.userId], { severity: "WARNING", title: `Follow up with ${l.fullName}`, body: "The follow-up you scheduled is due now.", link: `/crm/${l.id}` }),
    }));
    if (r.status === "SUCCESS") sent++;
    if (r.status === "DISABLED") break;
  }
  return sent;
}

async function sweepMissingOutcomes(now: Date, force: boolean) {
  const appts = await db.appointment.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: now, gte: new Date(now.getTime() - SWEEP_LOOKBACK_DAYS * 86400_000) } },
    select: { id: true, scheduledAt: true, durationMinutes: true, lead: { select: { fullName: true } }, setter: { select: { userId: true } }, closer: { select: { userId: true } } },
    take: 500,
  });
  let sent = 0;
  for (const a of appts.filter((x) => outcomeOverdue(x.scheduledAt, x.durationMinutes, now))) {
    const r = await runOnce("appointment-outcome-missing", { dedupeKey: `appt:${a.id}`, entityType: "Appointment", entityId: a.id, force }, async () => ({
      notified: await notify([a.setter?.userId, a.closer?.userId], {
        severity: "WARNING",
        title: `Record the outcome of the call with ${a.lead.fullName}`,
        body: "It was due to end over an hour ago. Mark it attended or no-show so show rates stay accurate.",
        link: `/appointments/${a.id}`,
      }),
    }));
    if (r.status === "SUCCESS") sent++;
    if (r.status === "DISABLED") break;
  }
  return sent;
}

// ---------------------------------------------------------------- daily / weekly

async function overdueTasks(now: Date) {
  const tasks = await db.task.findMany({
    where: { status: { in: ["OPEN", "IN_PROGRESS"] }, dueAt: { lt: now }, assignee: { userId: { not: null } } },
    select: { title: true, assignee: { select: { userId: true } } },
  });
  const byUser = new Map<string, string[]>();
  for (const t of tasks) byUser.set(t.assignee!.userId!, [...(byUser.get(t.assignee!.userId!) ?? []), t.title]);
  let notified = 0;
  for (const [uid, titles] of byUser)
    notified += await notify([uid], {
      severity: "WARNING",
      title: `${titles.length} overdue task${titles.length === 1 ? "" : "s"}`,
      body: titles.slice(0, 5).join(", ") + (titles.length > 5 ? " and more" : ""),
      link: "/",
    });
  return { tasks: tasks.length, notified };
}

const WAIT_STEP = [
  { status: "PENDING", permission: "commissions.verify", verb: "verify" },
  { status: "VERIFIED", permission: "commissions.approve", verb: "approve" },
  { status: "APPROVED", permission: "commissions.pay", verb: "mark payable" },
] as const;

async function commissionsWaiting(now: Date) {
  const before = new Date(now.getTime() - COMMISSION_WAIT_DAYS * 86400_000);
  let notified = 0;
  const counts: Record<string, number> = {};
  for (const step of WAIT_STEP) {
    const total = await db.commissionRecord.count({ where: { status: step.status, updatedAt: { lt: before } } });
    counts[step.status] = total;
    if (!total) continue;
    for (const u of await usersWithPermission(step.permission)) {
      const ctx = await scopeContextFor({ scope: ROLE_DATA_SCOPE[u.role.key as RoleKey], employeeId: u.employee?.id ?? null, clientId: u.clientId });
      // People never act on their own commissions, so those aren't counted for them.
      const n = await db.commissionRecord.count({
        where: { AND: [commissionWhere(ctx), { status: step.status, updatedAt: { lt: before } }, u.employee ? { employeeId: { not: u.employee.id } } : {}] },
      });
      if (n)
        notified += await notify([u.id], {
          title: `${n} commission${n === 1 ? "" : "s"} waiting for you to ${step.verb}`,
          body: `Waiting more than ${COMMISSION_WAIT_DAYS} days.`,
          link: `/finance/commissions?status=${step.status}`,
        });
    }
  }
  return { waiting: counts, notified };
}

async function targetsMissed(now: Date, tz: string, force: boolean) {
  const today = dayKey(now, tz);
  const todayDate = new Date(`${today}T00:00:00Z`);
  const targets = await db.target.findMany({
    where: { periodEnd: { lt: todayDate, gte: new Date(todayDate.getTime() - SWEEP_LOOKBACK_DAYS * 86400_000) } },
    include: {
      employee: { select: { firstName: true, lastName: true, userId: true, manager: { select: { userId: true } } } },
      team: { select: { name: true, manager: { select: { userId: true } } } },
      campaign: { select: { name: true } },
    },
  });
  let missed = 0;
  for (const t of targets) {
    await runOnce("targets-missed", { dedupeKey: `target:${t.id}`, entityType: "Target", entityId: t.id, force }, async () => {
      const actual = await computeTargetActual(t);
      const goal = Number(t.targetValue);
      if (actual >= goal) return { met: true, actual, goal };
      missed++;
      const who = t.employee ? fullName(t.employee) : t.team ? `Team ${t.team.name}` : t.campaign ? `Campaign ${t.campaign.name}` : "Agency";
      const recipients = t.employee
        ? [t.employee.userId, t.employee.manager?.userId]
        : t.team
          ? [t.team.manager?.userId]
          : (await usersWithRole("FOUNDER", "ADMINISTRATOR")).map((u) => u.id);
      const label = TARGET_METRIC_LABELS[t.metric] ?? t.metric;
      const fmt = (n: number) => (t.metric === "REVENUE" ? formatMoney(n, baseCurrency()) : String(n));
      await notify(recipients, {
        severity: "WARNING",
        title: `Target missed: ${who}`,
        body: `${label}: ${fmt(actual)} of ${fmt(goal)} for the period ending ${t.periodEnd.toISOString().slice(0, 10)}.`,
        link: "/targets",
      });
      return { met: false, actual, goal };
    });
  }
  return { checked: targets.length, missed };
}

/** Agency figures for [start, end), all counted from records. */
export async function agencyFigures(range: { start: Date; end: Date }) {
  const t = { gte: range.start, lt: range.end };
  const base = baseCurrency();
  const [rates, leads, booked, outcomes, deals, cash] = await Promise.all([
    loadRates(),
    db.lead.count({ where: { createdAt: t } }),
    db.appointment.count({ where: { createdAt: t } }),
    db.appointment.groupBy({ by: ["status"], where: { scheduledAt: t, status: { in: ["COMPLETED", "NO_SHOW"] } }, _count: { _all: true } }),
    db.deal.findMany({ where: { closedAt: t, status: LIVE_DEAL }, select: { dealValue: true, agencyRevenue: true, currency: true, closedAt: true } }),
    db.payment.findMany({ where: { direction: "INCOMING", paidAt: t }, select: { amount: true, currency: true, paidAt: true } }),
  ]);
  const value = sumInBase(deals.map((d) => ({ amount: Number(d.dealValue), currency: d.currency, on: d.closedAt })), base, rates);
  const received = sumInBase(cash.map((p) => ({ amount: Number(p.amount), currency: p.currency, on: p.paidAt })), base, rates);
  return {
    base,
    leads,
    appointmentsBooked: booked,
    attended: outcomes.find((o) => o.status === "COMPLETED")?._count._all ?? 0,
    noShows: outcomes.find((o) => o.status === "NO_SHOW")?._count._all ?? 0,
    deals: deals.length,
    salesValue: value.total,
    salesUnconverted: value.unconverted,
    cashReceived: received.total,
    cashUnconverted: received.unconverted,
  };
}

function unconvertedText(u: Record<string, number>) {
  const parts = Object.entries(u).map(([c, v]) => formatMoney(v, c));
  return parts.length ? ` (plus ${parts.join(", ")} without an exchange rate)` : "";
}

async function dailySummary(now: Date, tz: string) {
  const range = yesterdayRange(now, tz);
  const f = await agencyFigures(range);
  const recipients = await usersWithRole("FOUNDER", "ADMINISTRATOR");
  const day = range.start.toLocaleDateString("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "long" });
  const notified = await notify(
    recipients.map((u) => u.id),
    {
      title: `Daily summary for ${day}`,
      body: [
        `${f.leads} new lead${f.leads === 1 ? "" : "s"}, ${f.appointmentsBooked} appointment${f.appointmentsBooked === 1 ? "" : "s"} booked.`,
        `Calls held: ${f.attended} attended, ${f.noShows} no-show${f.noShows === 1 ? "" : "s"}.`,
        `${f.deals} sale${f.deals === 1 ? "" : "s"} worth ${formatMoney(f.salesValue, f.base)}${unconvertedText(f.salesUnconverted)}.`,
        `Cash received: ${formatMoney(f.cashReceived, f.base)}${unconvertedText(f.cashUnconverted)}.`,
      ].join(" "),
      link: "/",
    },
  );
  return { ...f, notified } as unknown as Prisma.InputJsonValue;
}

async function weeklySummary(now: Date, tz: string) {
  const range = lastWeekRange(now, tz);
  const people = await agencySalesMetrics({ start: range.start, end: new Date(range.end.getTime() - 1) });
  const label = `${range.start.toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short" })} to ${new Date(range.end.getTime() - 1).toLocaleDateString("en-GB", { timeZone: tz, day: "numeric", month: "short" })}`;
  const base = baseCurrency();
  const body = (rows: typeof people) => {
    const t = totals(rows);
    const closer = [...rows].filter((r) => r.dealsClosed > 0).sort((a, b) => b.revenue - a.revenue)[0];
    const setter = [...rows].filter((r) => r.appointmentsSet > 0).sort((a, b) => b.appointmentsSet - a.appointmentsSet)[0];
    return [
      `${t.calls} calls, ${t.appointmentsSet} appointments set, show rate ${t.showRate === null ? "n/a" : Math.round(t.showRate * 100) + "%"}.`,
      `${t.dealsClosed} sales worth ${formatMoney(t.salesValue, base)}, agency revenue ${formatMoney(t.revenue, base)}${unconvertedText(t.unconverted)}.`,
      closer ? `Top closer: ${closer.name} (${formatMoney(closer.revenue, base)}).` : "No sales closed.",
      setter ? `Top setter: ${setter.name} (${setter.appointmentsSet} set).` : "",
    ]
      .filter(Boolean)
      .join(" ");
  };
  let notified = 0;
  const leaders = await usersWithRole("FOUNDER", "ADMINISTRATOR");
  notified += await notify(leaders.map((u) => u.id), { title: `Weekly summary, ${label}`, body: body(people), link: "/performance?period=week" });
  // Managers get the same summary for the people they manage only.
  for (const m of await usersWithRole("SALES_MANAGER")) {
    if (!m.employee) continue;
    const ctx = await scopeContextFor({ scope: "TEAM", employeeId: m.employee.id, clientId: null });
    const mine = people.filter((p) => ctx.teamEmployeeIds.includes(p.employeeId));
    if (mine.length) notified += await notify([m.id], { title: `Weekly team summary, ${label}`, body: body(mine), link: "/performance" });
  }
  return { people: people.length, totals: totals(people), notified } as unknown as Prisma.InputJsonValue;
}

async function performanceRollup(now: Date, tz: string) {
  const range = yesterdayRange(now, tz);
  const day = new Date(`${dayKey(range.start, tz)}T00:00:00Z`);
  const t = { gte: range.start, lt: range.end };
  const people = await agencySalesMetrics({ start: range.start, end: new Date(range.end.getTime() - 1) });
  const ids = people.map((p) => p.employeeId);
  const emps = await db.employee.findMany({ where: { id: { in: ids } }, select: { id: true, userId: true } });
  const userOf = new Map(emps.map((e) => [e.id, e.userId]));
  const [qualified, attended] = await Promise.all([
    db.leadActivity.groupBy({ by: ["actorId"], where: { type: "STATUS_CHANGE", createdAt: t, metadata: { path: ["to"], equals: "QUALIFIED" }, actorId: { in: emps.map((e) => e.userId).filter((x): x is string => !!x) } }, _count: { _all: true } }),
    db.appointment.findMany({ where: { scheduledAt: t, status: "COMPLETED", OR: [{ setterId: { in: ids } }, { closerId: { in: ids } }] }, select: { setterId: true, closerId: true } }),
  ]);
  for (const p of people) {
    const data = {
      callsMade: p.calls,
      leadsContacted: p.leadsContacted,
      qualifiedLeads: qualified.find((q) => q.actorId && q.actorId === userOf.get(p.employeeId))?._count._all ?? 0,
      appointmentsBooked: p.appointmentsSet,
      appointmentsAttended: attended.filter((a) => a.setterId === p.employeeId || a.closerId === p.employeeId).length,
      dealsClosed: p.dealsClosed,
      revenue: new Prisma.Decimal(p.revenue.toFixed(2)),
      computedAt: new Date(),
    };
    await db.performanceRecord.upsert({ where: { employeeId_date: { employeeId: p.employeeId, date: day } }, create: { employeeId: p.employeeId, date: day, ...data }, update: data });
  }
  return { date: dayKey(range.start, tz), people: people.length };
}

// ---------------------------------------------------------------- scheduler

export interface ScheduledReport {
  ranAt: string;
  results: Record<string, string>;
}

/**
 * Called by the cron endpoint (and "Run now"). Sweeps run every time; daily
 * jobs once per agency day after DAILY_RUN_HOUR, the weekly one on Mondays.
 * `force` runs switched-off rules too and ignores the hour (still once per day).
 */
export async function runScheduledAutomations(now = new Date(), opts: { force?: boolean; only?: AutomationKey } = {}): Promise<ScheduledReport> {
  await ensureAutomationRules();
  const tz = agencyTimezone();
  const today = dayKey(now, tz);
  const late = opts.force || zonedParts(now, tz).hour >= DAILY_RUN_HOUR;
  const want = (k: AutomationKey) => !opts.only || opts.only === k;
  const results: Record<string, string> = {};
  const rec = (k: string, r: RunResult | string) => (results[k] = typeof r === "string" ? r : r.status === "FAILED" ? `FAILED: ${r.error}` : r.status);
  const force = !!opts.force;

  if (want("follow-up-due")) rec("follow-up-due", `${await sweepFollowUps(now, force)} reminder(s) sent`);
  if (want("appointment-outcome-missing")) rec("appointment-outcome-missing", `${await sweepMissingOutcomes(now, force)} reminder(s) sent`);
  if (late) {
    if (want("tasks-overdue")) rec("tasks-overdue", await runOnce("tasks-overdue", { dedupeKey: today, force }, () => overdueTasks(now)));
    if (want("commissions-waiting")) rec("commissions-waiting", await runOnce("commissions-waiting", { dedupeKey: today, force }, () => commissionsWaiting(now)));
    if (want("targets-missed")) {
      const rule = await ruleFor("targets-missed");
      rec("targets-missed", rule.enabled || force ? JSON.stringify(await targetsMissed(now, tz, force)) : "DISABLED");
    }
    if (want("daily-summary")) rec("daily-summary", await runOnce("daily-summary", { dedupeKey: today, force }, () => dailySummary(now, tz)));
    if (want("performance-rollup")) rec("performance-rollup", await runOnce("performance-rollup", { dedupeKey: today, force }, () => performanceRollup(now, tz)));
    if (want("weekly-summary") && (isMonday(now, tz) || (force && opts.only === "weekly-summary")))
      rec("weekly-summary", await runOnce("weekly-summary", { dedupeKey: `week:${today}`, force }, () => weeklySummary(now, tz)));
  }
  return { ranAt: now.toISOString(), results };
}

export function isAutomationKey(k: string): k is AutomationKey {
  return !!automationDef(k);
}
