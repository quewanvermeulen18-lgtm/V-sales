import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { leadWhere, employeeWhere, dealWhere } from "@/lib/rbac/scope-rules";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "Performance Centre" };

const SPEC: DepartmentSpec = {
  code: "07",
  title: "Performance Centre",
  description: "Analytics for every employee, team, campaign and client, with daily, weekly and monthly reports.",
  phase: 5,
  features: [
    { label: "Calls made, leads contacted, contact rate" },
    { label: "Qualified leads, appointments, attendance" },
    { label: "Closing rate, deals, revenue, average deal value" },
    { label: "Revenue per employee" },
    { label: "Daily, weekly and monthly reports" },
    { label: "Agent and team leaderboards" },
    { label: "Campaign and client reports" },
    { label: "Employee and team comparison" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("performance.view");
  const ctx = await getScopeContext(user);
  const values = await Promise.all([
    db.leadActivity.count({ where: { type: "CALL", lead: leadWhere(ctx) } }),
    db.performanceRecord.count({ where: { employee: employeeWhere(ctx) } }),
    db.deal.count({ where: dealWhere(ctx) }),
    db.target.count(),
  ]);
  const labels = ["Calls logged (all time)", "Daily rollups", "Deals in scope", "Targets"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
