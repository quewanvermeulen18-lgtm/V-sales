import "server-only";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import { getScopeContext } from "@/lib/rbac/scope";
import { campaignWhere, clientWhere, employeeWhere } from "@/lib/rbac/scope-rules";

export interface Option {
  value: string;
  label: string;
}

/** Employees the user may assign work to: within their data scope and not terminated. */
export async function assignableEmployees(user: SessionUser): Promise<Option[]> {
  const ctx = await getScopeContext(user);
  const rows = await db.employee.findMany({
    where: { AND: [employeeWhere(ctx), { status: { not: "TERMINATED" } }] },
    select: { id: true, firstName: true, lastName: true, position: true },
    orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
  });
  return rows.map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}`.trim() }));
}

export async function isAssignableEmployee(user: SessionUser, employeeId: string): Promise<boolean> {
  const ctx = await getScopeContext(user);
  const n = await db.employee.count({ where: { AND: [employeeWhere(ctx), { id: employeeId, status: { not: "TERMINATED" } }] } });
  return n > 0;
}

/** Campaigns the user can see, labelled "Client · Campaign". */
export async function campaignOptions(user: SessionUser): Promise<Option[]> {
  const ctx = await getScopeContext(user);
  const rows = await db.campaign.findMany({
    where: campaignWhere(ctx),
    select: { id: true, name: true, status: true, client: { select: { companyName: true } } },
    orderBy: [{ client: { companyName: "asc" } }, { name: "asc" }],
  });
  return rows.map((c) => ({ value: c.id, label: `${c.client.companyName} · ${c.name}${c.status === "COMPLETED" ? " (completed)" : ""}` }));
}

export async function isVisibleCampaign(user: SessionUser, campaignId: string): Promise<boolean> {
  const ctx = await getScopeContext(user);
  return (await db.campaign.count({ where: { AND: [campaignWhere(ctx), { id: campaignId }] } })) > 0;
}

export async function clientOptions(user: SessionUser): Promise<Option[]> {
  const ctx = await getScopeContext(user);
  const rows = await db.client.findMany({ where: clientWhere(ctx), select: { id: true, companyName: true }, orderBy: { companyName: "asc" } });
  return rows.map((c) => ({ value: c.id, label: c.companyName }));
}

/** Every non-terminated employee (for manager pickers; employees.manage only). */
export async function allEmployeeOptions(): Promise<Option[]> {
  const rows = await db.employee.findMany({ where: { status: { not: "TERMINATED" } }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ firstName: "asc" }, { lastName: "asc" }] });
  return rows.map((e) => ({ value: e.id, label: `${e.firstName} ${e.lastName}`.trim() }));
}

export async function teamOptions(): Promise<Option[]> {
  const rows = await db.team.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
  return rows.map((t) => ({ value: t.id, label: t.name }));
}
