import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { appointmentWhere } from "@/lib/rbac/scope-rules";
import { agencyTimezone, periodRange } from "@/lib/dates";
import type { Option } from "@/server/options";

export const APPOINTMENT_VIEWS = ["upcoming", "outcome", "past"] as const;
export type AppointmentView = (typeof APPOINTMENT_VIEWS)[number];

const CLOSER_POSITIONS = ["SALES_CLOSER", "SALES_MANAGER", "FOUNDER", "ADMINISTRATOR"] as const;

/**
 * People who can take a sales call. Anyone booking needs to pick from the full
 * list (a setter books for any closer), so this is not limited by data scope;
 * it exposes names only.
 */
export async function closerOptions(): Promise<Option[]> {
  const rows = await db.employee.findMany({
    where: { position: { in: [...CLOSER_POSITIONS] }, status: { in: ["ACTIVE", "ONBOARDING"] } },
    select: { id: true, firstName: true, lastName: true, position: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  return rows.map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}`.trim() }));
}

export async function isCloserOption(id: string): Promise<boolean> {
  return (await db.employee.count({ where: { id, position: { in: [...CLOSER_POSITIONS] }, status: { in: ["ACTIVE", "ONBOARDING"] } } })) > 0;
}

const SELECT = {
  id: true,
  scheduledAt: true,
  durationMinutes: true,
  status: true,
  meetingUrl: true,
  notes: true,
  lead: { select: { id: true, fullName: true, company: true, status: true, campaign: { select: { name: true, client: { select: { companyName: true } } } } } },
  setter: { select: { id: true, firstName: true, lastName: true } },
  closer: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.AppointmentSelect;

export async function listAppointments(user: SessionUser, view: AppointmentView, mineOnly: boolean, now = new Date()) {
  const ctx = await getScopeContext(user);
  const scope = appointmentWhere(ctx);
  const startOfToday = periodRange("today", now).start!;
  const mine: Prisma.AppointmentWhereInput = mineOnly ? { OR: [{ setterId: user.employeeId ?? "__none__" }, { closerId: user.employeeId ?? "__none__" }] } : {};
  const filters: Record<AppointmentView, Prisma.AppointmentWhereInput> = {
    upcoming: { status: "SCHEDULED", scheduledAt: { gte: now } },
    outcome: { status: "SCHEDULED", scheduledAt: { lt: now } },
    past: { status: { not: "SCHEDULED" } },
  };
  const [rows, upcoming, outcome, past, today] = await Promise.all([
    db.appointment.findMany({
      where: { AND: [scope, mine, filters[view]] },
      select: SELECT,
      orderBy: { scheduledAt: view === "upcoming" ? "asc" : "desc" },
      take: 200,
    }),
    db.appointment.count({ where: { AND: [scope, mine, filters.upcoming] } }),
    db.appointment.count({ where: { AND: [scope, mine, filters.outcome] } }),
    db.appointment.count({ where: { AND: [scope, mine, filters.past] } }),
    db.appointment.count({ where: { AND: [scope, mine, { scheduledAt: { gte: startOfToday, lt: new Date(startOfToday.getTime() + 86_400_000) } }, { status: { in: ["SCHEDULED", "COMPLETED", "NO_SHOW"] } }] } }),
  ]);
  return { rows, counts: { upcoming, outcome, past, today } };
}

/** Day heading for agenda grouping, in agency time. */
export function dayKey(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: agencyTimezone(), weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
}

export async function getAppointmentDetail(user: SessionUser, id: string) {
  const ctx = await getScopeContext(user);
  return db.appointment.findFirst({ where: { AND: [appointmentWhere(ctx), { id }] }, select: { ...SELECT, createdAt: true, leadId: true } });
}

export type AppointmentRow = Awaited<ReturnType<typeof listAppointments>>["rows"][number];
