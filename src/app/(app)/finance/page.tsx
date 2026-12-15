import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { commissionWhere } from "@/lib/rbac/scope-rules";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "Financial Centre" };

const SPEC: DepartmentSpec = {
  code: "06",
  title: "Financial Centre",
  description: "Revenue, expenses, profit and loss, invoices, payments and the commission engine with a full audit trail.",
  phase: 4,
  features: [
    { label: "Agency, client and campaign revenue" },
    { label: "Operating expenses" },
    { label: "Invoices and outstanding payments" },
    { label: "Payment history" },
    { label: "Profit and loss" },
    { label: "Forecasts" },
    { label: "Commission types: percentage, fixed, tiered" },
    { label: "Setter/closer splits and management overrides" },
    { label: "Workflow PENDING → VERIFIED → APPROVED → PAYABLE → PAID" },
    { label: "Paid only with a recorded payment (enforced in the database)", ready: true },
    { label: "Financial audit log" },
  ],
};

export default async function Page() {
  const user = await requireUser();
  if (!["finance.view", "commissions.view"].some((p) => user.permissions.has(p as never))) notFound();
  const ctx = await getScopeContext(user);
  const values = await Promise.all([
    db.commissionRecord.count({ where: commissionWhere(ctx) }),
    db.commissionRecord.count({ where: { AND: [commissionWhere(ctx), { status: { in: ["PENDING", "VERIFIED"] } }] } }),
    db.commissionRecord.count({ where: { AND: [commissionWhere(ctx), { status: "PAYABLE" }] } }),
    db.commissionRecord.count({ where: { AND: [commissionWhere(ctx), { status: "PAID" }] } }),
  ]);
  const labels = ["Commission records in scope", "Awaiting approval", "Payable", "Paid"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
