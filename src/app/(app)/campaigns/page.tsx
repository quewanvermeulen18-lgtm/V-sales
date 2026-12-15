import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { campaignWhere } from "@/lib/rbac/scope-rules";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "Campaign Management" };

const SPEC: DepartmentSpec = {
  code: "05",
  title: "Campaign Management",
  description: "An operational dashboard per campaign, plus side-by-side comparison across campaigns.",
  phase: 3,
  features: [
    { label: "Campaign objectives, dates and assigned employees" },
    { label: "Lead sources" },
    { label: "Leads, qualified leads, appointments, deals" },
    { label: "Revenue and conversion rates" },
    { label: "Campaign costs (linked expenses)" },
    { label: "Campaign comparison" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("campaigns.view");
  const ctx = await getScopeContext(user);
  const values = await Promise.all([
    db.campaign.count({ where: campaignWhere(ctx) }),
    db.campaign.count({ where: { AND: [campaignWhere(ctx), { status: "ACTIVE" }] } }),
    db.campaign.count({ where: { AND: [campaignWhere(ctx), { status: "PAUSED" }] } }),
    db.campaign.count({ where: { AND: [campaignWhere(ctx), { status: "COMPLETED" }] } }),
  ]);
  const labels = ["Campaigns in scope", "Active", "Paused", "Completed"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
