import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { leadWhere } from "@/lib/rbac/scope-rules";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "CRM & Leads" };

const SPEC: DepartmentSpec = {
  code: "03",
  title: "CRM & Leads",
  description: "Every lead, its owner, campaign, status, value, follow-ups and full communication history.",
  phase: 2,
  features: [
    { label: "Lead records with owner, campaign, source, value" },
    { label: "Pipeline NEW → CONTACTED → QUALIFIED → BOOKED → ATTENDED → NEGOTIATION → WON / LOST" },
    { label: "Lead assignment and ownership" },
    { label: "Bulk CSV import" },
    { label: "Duplicate detection (normalised email and phone)" },
    { label: "Search, filters and sorting" },
    { label: "Follow-up reminders" },
    { label: "Lead activity history" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("leads.view");
  const ctx = await getScopeContext(user);
  const values = await Promise.all([
    db.lead.count({ where: leadWhere(ctx) }),
    db.lead.count({ where: { AND: [leadWhere(ctx), { followUpAt: { lte: new Date() } }, { status: { notIn: ["WON", "LOST"] } }] } }),
    db.lead.count({ where: { AND: [leadWhere(ctx), { status: "WON" }] } }),
    db.lead.count({ where: { AND: [leadWhere(ctx), { status: "LOST" }] } }),
  ]);
  const labels = ["Leads in scope", "Follow-ups due", "Won", "Lost"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
