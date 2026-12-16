import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatNumber } from "@/lib/format";
import { ROLE_LABELS, ROLE_KEYS, type RoleKey } from "@/lib/rbac/permissions";
import { EMPLOYMENT_STATUS_TONE } from "@/lib/status-tones";
import { listEmployees, listTeams } from "@/server/employees";
import { allEmployeeOptions } from "@/server/options";
import { saveTeamAction } from "@/server/actions/employees";
import { EMPLOYMENT_STATUS_LABELS } from "@/components/sales/employee-fields";
import { ActionForm, Field } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Stat } from "@/components/ui/stat";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import type { Option } from "@/server/options";

export const metadata: Metadata = { title: "Sales Operations" };

const STAFF_POSITIONS: RoleKey[] = ROLE_KEYS.filter((r) => r !== "CLIENT");

export default async function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePagePermission("employees.view");
  const sp = await searchParams;
  const one = (k: string) => (Array.isArray(sp[k]) ? sp[k]![0] : (sp[k] as string | undefined))?.trim() || undefined;
  const filters = {
    q: one("q")?.slice(0, 80),
    status: ["ONBOARDING", "ACTIVE", "ON_LEAVE", "TERMINATED"].includes(one("status") ?? "") ? one("status") : undefined,
    teamId: one("team")?.slice(0, 40),
    position: STAFF_POSITIONS.includes(one("position") as RoleKey) ? one("position") : undefined,
  };
  const canManage = user.permissions.has("employees.manage");
  const [employees, teams, managerOpts] = await Promise.all([listEmployees(user, filters), listTeams(), canManage ? allEmployeeOptions() : Promise.resolve([] as Option[])]);
  const by = (p: string) => employees.filter((e) => e.position === p && e.status !== "TERMINATED").length;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Department 02"
        title="Sales Operations"
        description="Your sales team: setters, closers, managers and support staff, their teams and current workload."
        actions={
          canManage && (
            <Link href="/sales/employees/new" className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">
              <Plus className="h-4 w-4" /> Add employee
            </Link>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="People shown" value={formatNumber(employees.length)} hint={filters.status ? EMPLOYMENT_STATUS_LABELS[filters.status] : "Excluding terminated"} />
        <Stat label="Appointment setters" value={formatNumber(by("APPOINTMENT_SETTER"))} />
        <Stat label="Sales closers" value={formatNumber(by("SALES_CLOSER"))} />
        <Stat label="Teams" value={formatNumber(teams.length)} />
      </div>

      <form method="get" action="/sales" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
        <Input name="q" defaultValue={filters.q ?? ""} placeholder="Search name or email" aria-label="Search employees" />
        <Select name="position" defaultValue={filters.position ?? ""} aria-label="Position">
          <option value="">Any position</option>
          {STAFF_POSITIONS.map((p) => <option key={p} value={p}>{ROLE_LABELS[p]}</option>)}
        </Select>
        <Select name="team" defaultValue={filters.teamId ?? ""} aria-label="Team">
          <option value="">Any team</option>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </Select>
        <Select name="status" defaultValue={filters.status ?? ""} aria-label="Status">
          <option value="">Current staff</option>
          {Object.entries(EMPLOYMENT_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select>
        <Button type="submit" variant="secondary">Apply</Button>
      </form>

      <Card className="overflow-hidden">
        <CardHeader title="Team directory" description="Deals this month count confirmed sales only." />
        {employees.length === 0 ? (
          <div className="p-5"><Empty title="No employees match">Try different filters.</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Name</th>
                  <th className="px-3 py-2 font-medium">Position</th>
                  <th className="px-3 py-2 font-medium">Team</th>
                  <th className="px-3 py-2 font-medium">Manager</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Open leads</th>
                  <th className="px-3 py-2 text-right font-medium">Set (month)</th>
                  <th className="px-5 py-2 text-right font-medium">Closed (month)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {employees.map((e) => (
                  <tr key={e.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <Link href={`/sales/employees/${e.id}`} className="font-medium hover:text-accent">{e.name}</Link>
                      <div className="text-xs text-muted">{e.email}{!e.user && <span className="ml-1 text-subtle">· no login</span>}</div>
                    </td>
                    <td className="px-3 py-3 text-xs">{ROLE_LABELS[e.position as RoleKey]}</td>
                    <td className="px-3 py-3 text-xs text-muted">{e.team?.name ?? "—"}</td>
                    <td className="px-3 py-3 text-xs text-muted">{e.managerName ?? "—"}</td>
                    <td className="px-3 py-3"><Badge tone={EMPLOYMENT_STATUS_TONE[e.status]}>{EMPLOYMENT_STATUS_LABELS[e.status]}</Badge></td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(e.openLeads)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(e.dealsSetMonth)}</td>
                    <td className="px-5 py-3 text-right font-medium tabular-nums">{formatNumber(e.dealsClosedMonth)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <Card className="overflow-hidden">
          <CardHeader title="Teams" description="Managers see everyone in the teams they manage." />
          {teams.length === 0 ? (
            <div className="p-5"><Empty title="No teams yet">{canManage ? "Create the first team on the right." : undefined}</Empty></div>
          ) : (
            <ul className="divide-y divide-border">
              {teams.map((t) => (
                <li key={t.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Link href={`/sales?team=${t.id}`} className="font-medium hover:text-accent">{t.name}</Link>
                      <div className="text-xs text-muted">{t.managerName ? `Managed by ${t.managerName}` : "No manager"} · {t.memberCount} member{t.memberCount === 1 ? "" : "s"}</div>
                      {t.description && <p className="mt-1 text-xs text-subtle">{t.description}</p>}
                    </div>
                  </div>
                  {canManage && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-accent">Edit team</summary>
                      <div className="mt-3">
                        <ActionForm action={saveTeamAction} submitLabel="Save team">
                          <input type="hidden" name="id" value={t.id} />
                          <TeamFields d={{ name: t.name, description: t.description, managerId: t.manager?.id ?? null }} managers={managerOpts} idPrefix={`t-${t.id}-`} />
                        </ActionForm>
                      </div>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
        {canManage && (
          <Card>
            <CardHeader title="New team" />
            <CardBody>
              <ActionForm action={saveTeamAction} submitLabel="Create team" resetOnSuccess>
                <TeamFields managers={managerOpts} idPrefix="new-team-" />
              </ActionForm>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}

function TeamFields({ d, managers, idPrefix }: { d?: { name: string; description: string | null; managerId: string | null }; managers: Option[]; idPrefix: string }) {
  return (
    <>
      <Field name="name" label="Team name" htmlFor={`${idPrefix}name`}><Input id={`${idPrefix}name`} name="name" defaultValue={d?.name ?? ""} maxLength={80} required /></Field>
      <Field name="managerId" label="Manager" htmlFor={`${idPrefix}manager`}>
        <Select id={`${idPrefix}manager`} name="managerId" defaultValue={d?.managerId ?? ""}>
          <option value="">No manager</option>
          {managers.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </Select>
      </Field>
      <Field name="description" label="Description" htmlFor={`${idPrefix}desc`}><Textarea id={`${idPrefix}desc`} name="description" defaultValue={d?.description ?? ""} maxLength={500} className="min-h-14" /></Field>
    </>
  );
}
