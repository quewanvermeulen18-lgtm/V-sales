import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { employeeWhere } from "@/lib/rbac/scope-rules";
import { periodRange } from "@/lib/dates";

export async function listEmployees(user: SessionUser, opts: { q?: string; status?: string; teamId?: string; position?: string } = {}) {
  const ctx = await getScopeContext(user);
  const monthStart = periodRange("month").start!;
  const rows = await db.employee.findMany({
    where: {
      AND: [
        employeeWhere(ctx),
        opts.q ? { OR: [{ firstName: { contains: opts.q, mode: "insensitive" } }, { lastName: { contains: opts.q, mode: "insensitive" } }, { email: { contains: opts.q, mode: "insensitive" } }] } : {},
        opts.status ? { status: opts.status as never } : { status: { not: "TERMINATED" } },
        opts.teamId ? { teamId: opts.teamId } : {},
        opts.position ? { position: opts.position as never } : {},
      ],
    },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      phone: true,
      position: true,
      status: true,
      startDate: true,
      team: { select: { id: true, name: true } },
      manager: { select: { id: true, firstName: true, lastName: true } },
      user: { select: { id: true, status: true, lastLoginAt: true } },
      _count: { select: { ownedLeads: { where: { status: { notIn: ["WON", "LOST"] } } } } },
    },
  });
  const ids = rows.map((r) => r.id);
  const [closed, set] = await Promise.all([
    db.deal.groupBy({ by: ["closerId"], where: { closerId: { in: ids }, status: "CONFIRMED", closedAt: { gte: monthStart } }, _count: { _all: true } }),
    db.deal.groupBy({ by: ["setterId"], where: { setterId: { in: ids }, status: "CONFIRMED", closedAt: { gte: monthStart } }, _count: { _all: true } }),
  ]);
  const closedBy = new Map(closed.map((c) => [c.closerId, c._count._all]));
  const setBy = new Map(set.map((c) => [c.setterId, c._count._all]));
  return rows.map((r) => ({
    ...r,
    name: `${r.firstName} ${r.lastName}`.trim(),
    managerName: r.manager ? `${r.manager.firstName} ${r.manager.lastName}`.trim() : null,
    openLeads: r._count.ownedLeads,
    dealsClosedMonth: closedBy.get(r.id) ?? 0,
    dealsSetMonth: setBy.get(r.id) ?? 0,
  }));
}

export async function listTeams() {
  const teams = await db.team.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      description: true,
      manager: { select: { id: true, firstName: true, lastName: true } },
      _count: { select: { members: { where: { status: { not: "TERMINATED" } } } } },
    },
  });
  return teams.map((t) => ({ ...t, managerName: t.manager ? `${t.manager.firstName} ${t.manager.lastName}`.trim() : null, memberCount: t._count.members }));
}

export async function getEmployeeDetail(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  const e = await db.employee.findFirst({
    where: { AND: [employeeWhere(ctx), { id }] },
    include: {
      team: { select: { id: true, name: true } },
      manager: { select: { id: true, firstName: true, lastName: true } },
      directReports: { where: { status: { not: "TERMINATED" } }, select: { id: true, firstName: true, lastName: true, position: true }, orderBy: { firstName: "asc" } },
      user: { select: { id: true, status: true, lastLoginAt: true, role: { select: { name: true } } } },
      campaignMemberships: { select: { campaign: { select: { id: true, name: true, status: true, client: { select: { companyName: true } } } } } },
    },
  });
  if (!e) return null;
  const monthStart = periodRange("month").start!;
  const [openLeads, wonLeads, apptsSet, apptsClosed, closedMonth, closedAll, setAll, valueAll] = await Promise.all([
    db.lead.count({ where: { ownerId: id, status: { notIn: ["WON", "LOST"] } } }),
    db.lead.count({ where: { ownerId: id, status: "WON" } }),
    db.appointment.count({ where: { setterId: id } }),
    db.appointment.count({ where: { closerId: id, status: "COMPLETED" } }),
    db.deal.count({ where: { closerId: id, status: "CONFIRMED", closedAt: { gte: monthStart } } }),
    db.deal.count({ where: { closerId: id, status: "CONFIRMED" } }),
    db.deal.count({ where: { setterId: id, status: "CONFIRMED" } }),
    db.deal.aggregate({ where: { closerId: id, status: "CONFIRMED", currency: process.env.BASE_CURRENCY || "USD" }, _sum: { dealValue: true } }),
  ]);
  return {
    ...e,
    name: `${e.firstName} ${e.lastName}`.trim(),
    stats: { openLeads, wonLeads, apptsSet, apptsClosed, closedMonth, closedAll, setAll, closedValue: Number(valueAll._sum.dealValue ?? 0) },
  };
}
