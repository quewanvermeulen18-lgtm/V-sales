import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "Automation Centre" };

const SPEC: DepartmentSpec = {
  code: "09",
  title: "Automation Centre",
  description: "Trigger → conditions → actions rules with execution history, error handling and on/off controls.",
  phase: 6,
  features: [
    { label: "Auto-assign incoming leads" },
    { label: "Notify employees about new leads" },
    { label: "Follow-up reminders" },
    { label: "Missed appointment alerts" },
    { label: "Pipeline status updates" },
    { label: "Commission statement generation" },
    { label: "Missed target alerts" },
    { label: "Daily reports" },
    { label: "Underperforming campaign alerts" },
    { label: "Execution history and error log per rule" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("automation.manage");
  void user;
  const values = await Promise.all([
    db.automationRule.count(),
    db.automationRule.count({ where: { enabled: true } }),
    db.automationLog.count(),
    db.automationLog.count({ where: { status: "FAILED" } }),
  ]);
  const labels = ["Rules", "Enabled", "Runs logged", "Failed runs"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
