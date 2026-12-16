import "server-only";
import type { Prisma, Target } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { campaignWhere, employeeWhere } from "@/lib/rbac/scope-rules";
import { targetPace, targetPercent, type TargetMetric } from "@/lib/sales-ops";
import { baseCurrency } from "@/server/dashboard";

/**
 * Target actuals, computed from records (never stored or estimated):
 * - REVENUE: value of live deals (not cancelled/refunded) closed in the period, base currency only
 * - DEALS_CLOSED: live deals closed in the period
 * - APPOINTMENTS_BOOKED: appointments created in the period (credited to the setter)
 * - APPOINTMENTS_ATTENDED: appointments scheduled in the period and marked attended
 * - QUALIFIED_LEADS: status changes to Qualified in the period
 * - CALLS_MADE: call activities logged in the period
 * - LEADS_CONTACTED: distinct leads with a call/email/message logged in the period
 * Employee targets count that person, team targets the team's members,
 * campaign targets the campaign's records, and agency targets everything.
 */
const OUTREACH = ["CALL", "EMAIL", "WHATSAPP", "SMS"] as const;

type TargetLike = Pick<Target, "metric" | "periodStart" | "periodEnd" | "employeeId" | "teamId" | "campaignId">;

export async function computeTargetActual(t: TargetLike): Promise<number> {
  const employeeIds = t.employeeId
    ? [t.employeeId]
    : t.teamId
      ? (await db.employee.findMany({ where: { teamId: t.teamId }, select: { id: true } })).map((e) => e.id)
      : null;
  const window = { gte: t.periodStart, lte: new Date(t.periodEnd.getTime() + 86_400_000 - 1) };
  const campaign = t.campaignId;
  const userIds = async () =>
    employeeIds
      ? (await db.employee.findMany({ where: { id: { in: employeeIds } }, select: { userId: true } })).map((e) => e.userId).filter((x): x is string => !!x)
      : null;
  const dealPeople: Prisma.DealWhereInput = employeeIds ? { OR: [{ closerId: { in: employeeIds } }, { setterId: { in: employeeIds } }] } : {};
  const live: Prisma.DealWhereInput = { status: { notIn: ["CANCELLED", "REFUNDED"] }, closedAt: window, ...(campaign ? { campaignId: campaign } : {}) };

  switch (t.metric as TargetMetric) {
    case "REVENUE": {
      const r = await db.deal.aggregate({ where: { AND: [live, dealPeople, { currency: baseCurrency() }] }, _sum: { dealValue: true } });
      return Number(r._sum.dealValue ?? 0);
    }
    case "DEALS_CLOSED":
      return db.deal.count({ where: { AND: [live, dealPeople] } });
    case "APPOINTMENTS_BOOKED":
      return db.appointment.count({
        where: { createdAt: window, ...(employeeIds ? { setterId: { in: employeeIds } } : {}), ...(campaign ? { lead: { campaignId: campaign } } : {}) },
      });
    case "APPOINTMENTS_ATTENDED":
      return db.appointment.count({
        where: {
          scheduledAt: window,
          status: "COMPLETED",
          ...(employeeIds ? { OR: [{ setterId: { in: employeeIds } }, { closerId: { in: employeeIds } }] } : {}),
          ...(campaign ? { lead: { campaignId: campaign } } : {}),
        },
      });
    case "QUALIFIED_LEADS":
      return db.leadActivity.count({
        where: {
          type: "STATUS_CHANGE",
          createdAt: window,
          metadata: { path: ["to"], equals: "QUALIFIED" },
          ...(employeeIds || campaign ? { lead: { ...(employeeIds ? { ownerId: { in: employeeIds } } : {}), ...(campaign ? { campaignId: campaign } : {}) } } : {}),
        },
      });
    case "CALLS_MADE": {
      const ids = await userIds();
      return db.leadActivity.count({
        where: { type: "CALL", createdAt: window, ...(ids ? { actorId: { in: ids } } : {}), ...(campaign ? { lead: { campaignId: campaign } } : {}) },
      });
    }
    case "LEADS_CONTACTED": {
      const ids = await userIds();
      const rows = await db.leadActivity.groupBy({
        by: ["leadId"],
        where: { type: { in: [...OUTREACH] }, createdAt: window, ...(ids ? { actorId: { in: ids } } : {}), ...(campaign ? { lead: { campaignId: campaign } } : {}) },
      });
      return rows.length;
    }
  }
}

/** Targets the user may see: their own, their team's (per data scope), visible campaigns', and agency-wide. */
export async function targetVisibility(user: SessionUser): Promise<Prisma.TargetWhereInput> {
  const ctx = await getScopeContext(user);
  if (ctx.scope === "ALL") return {};
  if (ctx.scope === "CLIENT") return { id: { in: [] } };
  const ew = employeeWhere(ctx);
  return {
    OR: [
      { employee: { is: ew } },
      { team: { members: { some: ew } } },
      { campaign: { is: campaignWhere(ctx) } },
      { employeeId: null, teamId: null, campaignId: null },
    ],
  };
}

export type TargetView = "current" | "upcoming" | "past";

export async function listTargets(user: SessionUser, view: TargetView, now = new Date()) {
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const when: Prisma.TargetWhereInput =
    view === "current"
      ? { periodStart: { lte: today }, periodEnd: { gte: today } }
      : view === "upcoming"
        ? { periodStart: { gt: today } }
        : { periodEnd: { lt: today } };
  const targets = await db.target.findMany({
    where: { AND: [await targetVisibility(user), when] },
    include: {
      employee: { select: { firstName: true, lastName: true } },
      team: { select: { name: true } },
      campaign: { select: { name: true, client: { select: { companyName: true } } } },
    },
    orderBy: view === "past" ? [{ periodEnd: "desc" }] : [{ periodEnd: "asc" }, { createdAt: "asc" }],
    take: 200,
  });
  return Promise.all(targets.map(async (t) => toProgress(t, await computeTargetActual(t), now)));
}

type TargetWithNames = Target & {
  employee: { firstName: string; lastName: string } | null;
  team: { name: string } | null;
  campaign: { name: string; client: { companyName: string } } | null;
};

function toProgress(t: TargetWithNames, actual: number, now: Date) {
  const target = Number(t.targetValue);
  return {
    id: t.id,
    metric: t.metric as TargetMetric,
    period: t.period,
    periodStart: t.periodStart,
    periodEnd: t.periodEnd,
    scope: t.employeeId ? "employee" : t.teamId ? "team" : t.campaignId ? "campaign" : "agency",
    label: t.employee
      ? `${t.employee.firstName} ${t.employee.lastName}`.trim()
      : t.team
        ? `Team: ${t.team.name}`
        : t.campaign
          ? `${t.campaign.client.companyName} · ${t.campaign.name}`
          : "Whole agency",
    target,
    actual,
    percent: targetPercent(actual, target),
    pace: targetPace(actual, target, t.periodStart, t.periodEnd, now),
    isMoney: t.metric === "REVENUE",
  };
}

export type TargetProgress = Awaited<ReturnType<typeof listTargets>>[number];
