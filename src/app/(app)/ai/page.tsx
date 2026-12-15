import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "AI Intelligence Centre" };

const SPEC: DepartmentSpec = {
  code: "08",
  title: "AI Intelligence Centre",
  description: "A business assistant that answers questions using only the agency's database. It never invents statistics: every number is fetched by a tool call against real records.",
  phase: 6,
  features: [
    { label: "Natural-language questions over agency data" },
    { label: "Daily executive summaries" },
    { label: "Weekly performance reports" },
    { label: "Client report generation" },
    { label: "Sales analysis and recommendations" },
    { label: "Revenue forecasting" },
    { label: "Provider-agnostic adapter (swap AI vendor via config)" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("ai.use");
  void user;
  const values = await Promise.all([
    db.integrationCredential.count({ where: { provider: { in: ["OPENAI", "ANTHROPIC"] }, enabled: true } }),
  ]);
  const labels = ["AI credentials configured"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
