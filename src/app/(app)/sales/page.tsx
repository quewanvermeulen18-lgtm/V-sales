import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { employeeWhere, appointmentWhere } from "@/lib/rbac/scope-rules";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "Sales Operations" };

const SPEC: DepartmentSpec = {
  code: "02",
  title: "Sales Operations",
  description: "Manage the sales team: profiles, setters, closers, teams, pipeline, appointments, targets and tasks.",
  phase: 2,
  features: [
    { label: "Employee profiles (name, email, phone, role, manager, status, start date)" },
    { label: "Setter and closer management" },
    { label: "Team management" },
    { label: "Sales pipeline board" },
    { label: "Appointment management" },
    { label: "Sales targets" },
    { label: "Performance and activity tracking" },
    { label: "Task management" },
    { label: "Commission structure per employee" },
    { label: "Performance history" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("employees.view");
  const ctx = await getScopeContext(user);
  const values = await Promise.all([
    db.employee.count({ where: employeeWhere(ctx) }),
    db.team.count(),
    db.appointment.count({ where: { AND: [appointmentWhere(ctx), { status: "SCHEDULED", scheduledAt: { gte: new Date() } }] } }),
    db.task.count({ where: { AND: [ctx.scope === "ALL" ? {} : { assignee: { is: employeeWhere(ctx) } }, { status: { in: ["OPEN", "IN_PROGRESS"] } }] } }),
  ]);
  const labels = ["Employees in scope", "Teams", "Upcoming appointments", "Open tasks"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
