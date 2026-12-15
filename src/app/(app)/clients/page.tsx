import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { getScopeContext } from "@/lib/rbac/scope";
import { clientWhere } from "@/lib/rbac/scope-rules";
import { formatNumber } from "@/lib/format";
import { DepartmentRoadmap, type DepartmentSpec } from "@/components/layout/department";

export const metadata: Metadata = { title: "Client Management" };

const SPEC: DepartmentSpec = {
  code: "04",
  title: "Client Management",
  description: "Business profiles for every client: contacts, contracts, commission agreements, campaigns and results.",
  phase: 2,
  features: [
    { label: "Company information and contact persons" },
    { label: "Contracts" },
    { label: "Commission agreements" },
    { label: "Multiple campaigns per client" },
    { label: "Assigned sales team" },
    { label: "Leads, appointments and sales generated" },
    { label: "Revenue generated and payment history" },
    { label: "Performance reports" },
  ],
};

export default async function Page() {
  const user = await requirePagePermission("clients.view");
  const ctx = await getScopeContext(user);
  const values = await Promise.all([
    db.client.count({ where: clientWhere(ctx) }),
    db.client.count({ where: { AND: [clientWhere(ctx), { status: "ACTIVE" }] } }),
    db.contract.count({ where: { status: "ACTIVE", client: clientWhere(ctx) } }),
    db.client.count({ where: { AND: [clientWhere(ctx), { status: "PROSPECT" }] } }),
  ]);
  const labels = ["Clients in scope", "Active", "Active contracts", "Prospects"];
  return <DepartmentRoadmap spec={SPEC} stats={labels.map((label, i) => ({ label, value: formatNumber(values[i]!) }))} />;
}
