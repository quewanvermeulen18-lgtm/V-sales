import "server-only";
import type { LeadStatus, Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { leadWhere } from "@/lib/rbac/scope-rules";
import { LEAD_STATUSES, OPEN_LEAD_STATUSES } from "@/lib/leads";

export const LEAD_PAGE_SIZE = 25;
export const LEAD_SORTS = ["recent", "followup", "value", "name", "updated"] as const;
export type LeadSort = (typeof LEAD_SORTS)[number];

export interface LeadFilters {
  q?: string;
  status?: LeadStatus;
  /** employee id, "me" or "none" */
  owner?: string;
  campaignId?: string;
  dueOnly?: boolean;
  sort?: LeadSort;
  page?: number;
}

export function parseLeadFilters(sp: Record<string, string | string[] | undefined>): LeadFilters {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || undefined;
  };
  const status = one("status");
  const sort = one("sort");
  const page = Number(one("page") ?? 1);
  return {
    q: one("q")?.slice(0, 100),
    status: LEAD_STATUSES.includes(status as never) ? (status as LeadStatus) : undefined,
    owner: one("owner")?.slice(0, 40),
    campaignId: one("campaign")?.slice(0, 40),
    dueOnly: one("due") === "1",
    sort: LEAD_SORTS.includes(sort as never) ? (sort as LeadSort) : "recent",
    page: Number.isInteger(page) && page > 0 ? Math.min(page, 10_000) : 1,
  };
}

function filterWhere(f: LeadFilters, user: SessionUser, now: Date): Prisma.LeadWhereInput[] {
  const and: Prisma.LeadWhereInput[] = [];
  if (f.q) {
    const digits = f.q.replace(/\D/g, "");
    and.push({
      OR: [
        { fullName: { contains: f.q, mode: "insensitive" } },
        { email: { contains: f.q, mode: "insensitive" } },
        { company: { contains: f.q, mode: "insensitive" } },
        ...(digits.length >= 4 ? [{ phoneNormalized: { contains: digits } }] : []),
      ],
    });
  }
  if (f.status) and.push({ status: f.status });
  if (f.owner === "me") and.push({ ownerId: user.employeeId ?? "__none__" });
  else if (f.owner === "none") and.push({ ownerId: null });
  else if (f.owner) and.push({ ownerId: f.owner });
  if (f.campaignId) and.push({ campaignId: f.campaignId });
  if (f.dueOnly) and.push({ followUpAt: { lte: now }, status: { in: [...OPEN_LEAD_STATUSES] } });
  return and;
}

const ORDER: Record<LeadSort, Prisma.LeadOrderByWithRelationInput[]> = {
  recent: [{ createdAt: "desc" }, { id: "desc" }],
  updated: [{ updatedAt: "desc" }, { id: "desc" }],
  followup: [{ followUpAt: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  value: [{ estimatedValue: { sort: "desc", nulls: "last" } }, { id: "asc" }],
  name: [{ fullName: "asc" }, { id: "asc" }],
};

export async function listLeads(user: SessionUser, f: LeadFilters, now = new Date()) {
  const ctx = await getScopeContext(user);
  const scope = leadWhere(ctx);
  const where: Prisma.LeadWhereInput = { AND: [scope, ...filterWhere(f, user, now)] };
  const page = f.page ?? 1;
  const [total, rows, statusCounts, dueCount] = await Promise.all([
    db.lead.count({ where }),
    db.lead.findMany({
      where,
      orderBy: ORDER[f.sort ?? "recent"],
      skip: (page - 1) * LEAD_PAGE_SIZE,
      take: LEAD_PAGE_SIZE,
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        company: true,
        source: true,
        status: true,
        estimatedValue: true,
        currency: true,
        followUpAt: true,
        createdAt: true,
        owner: { select: { id: true, firstName: true, lastName: true } },
        campaign: { select: { id: true, name: true, client: { select: { companyName: true } } } },
      },
    }),
    db.lead.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
    db.lead.count({ where: { AND: [scope, { followUpAt: { lte: now }, status: { in: [...OPEN_LEAD_STATUSES] } }] } }),
  ]);
  const counts = Object.fromEntries(LEAD_STATUSES.map((s) => [s, 0])) as Record<LeadStatus, number>;
  for (const r of statusCounts) counts[r.status] = r._count._all;
  return {
    total,
    page,
    pages: Math.max(1, Math.ceil(total / LEAD_PAGE_SIZE)),
    dueCount,
    counts,
    leads: rows.map((l) => ({
      ...l,
      estimatedValue: l.estimatedValue === null ? null : Number(l.estimatedValue),
      ownerName: l.owner ? `${l.owner.firstName} ${l.owner.lastName}`.trim() : null,
      overdue: !!l.followUpAt && l.followUpAt <= now && (OPEN_LEAD_STATUSES as readonly string[]).includes(l.status),
    })),
  };
}

/** Lead with history, or null when it does not exist or is outside the user's scope. */
export async function getLeadDetail(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const lead = await db.lead.findFirst({
    where: { AND: [leadWhere(ctx), { id }] },
    include: {
      owner: { select: { id: true, firstName: true, lastName: true } },
      campaign: { select: { id: true, name: true, client: { select: { id: true, companyName: true } } } },
      activities: {
        orderBy: { createdAt: "desc" },
        take: 200,
        include: { actor: { select: { name: true } } },
      },
      appointments: {
        orderBy: { scheduledAt: "desc" },
        select: {
          id: true,
          scheduledAt: true,
          status: true,
          setter: { select: { firstName: true, lastName: true } },
          closer: { select: { firstName: true, lastName: true } },
        },
      },
      tasks: { where: { status: { in: ["OPEN", "IN_PROGRESS"] } }, orderBy: { dueAt: "asc" }, select: { id: true, title: true, dueAt: true, status: true } },
      opportunity: { select: { deal: { select: { id: true, title: true, status: true, dealValue: true, currency: true, closedAt: true } } } },
    },
  });
  if (!lead) return null;
  const deal = lead.opportunity?.deal ?? null;
  return {
    ...lead,
    estimatedValue: lead.estimatedValue === null ? null : Number(lead.estimatedValue),
    deal: deal ? { ...deal, dealValue: Number(deal.dealValue) } : null,
  };
}

/** True when the lead exists and is inside the user's data scope. */
export async function leadInScope(user: SessionUser, id: string): Promise<boolean> {
  const ctx = await getScopeContext(user);
  return (await db.lead.count({ where: { AND: [leadWhere(ctx), { id }] } })) > 0;
}
