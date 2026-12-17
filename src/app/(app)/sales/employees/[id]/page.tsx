import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { ROLE_KEYS, ROLE_LABELS, type RoleKey } from "@/lib/rbac/permissions";
import { canAssignRole } from "@/lib/rbac/role-hierarchy";
import { CAMPAIGN_STATUS_TONE, EMPLOYMENT_STATUS_TONE } from "@/lib/status-tones";
import { getEmployeeDetail } from "@/server/employees";
import { allEmployeeOptions, teamOptions } from "@/server/options";
import { updateEmployeeAction } from "@/server/actions/employees";
import { ActionForm } from "@/components/forms/form";
import { EmployeeFields, EMPLOYMENT_STATUS_LABELS } from "@/components/sales/employee-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Stat } from "@/components/ui/stat";

export const metadata: Metadata = { title: "Employee" };

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("employees.view");
  const { id } = await params;
  const e = await getEmployeeDetail(user, id);
  if (!e) notFound();
  const canEdit = user.permissions.has("employees.manage") && canAssignRole(user.role, e.position as RoleKey);
  const [managers, teams] = canEdit ? await Promise.all([allEmployeeOptions(), teamOptions()]) : [[], []];
  const positions = ROLE_KEYS.filter((r) => r !== "CLIENT" && canAssignRole(user.role, r));
  const base = process.env.BASE_CURRENCY || "USD";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/sales" className="hover:underline">Sales Operations</Link>}
        title={e.name}
        description={`${ROLE_LABELS[e.position as RoleKey]}${e.team ? ` · ${e.team.name}` : ""}${e.manager ? ` · reports to ${e.manager.firstName} ${e.manager.lastName}`.trimEnd() : ""}`}
        actions={
          <>
            {user.permissions.has("performance.view") && ["APPOINTMENT_SETTER", "SALES_CLOSER", "SALES_MANAGER"].includes(e.position) && (
              <Link href={`/performance/${e.id}`} className="text-xs text-accent hover:underline">Scorecard</Link>
            )}
            <Badge tone={EMPLOYMENT_STATUS_TONE[e.status]} className="text-xs">{EMPLOYMENT_STATUS_LABELS[e.status]}</Badge>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Open leads" value={formatNumber(e.stats.openLeads)} hint={`${formatNumber(e.stats.wonLeads)} won`} />
        <Stat label="Appointments set" value={formatNumber(e.stats.apptsSet)} hint={`${formatNumber(e.stats.setAll)} became sales`} />
        <Stat label="Sales closed" value={formatNumber(e.stats.closedAll)} hint={`${formatNumber(e.stats.closedMonth)} this month`} />
        <Stat label="Closed value" value={formatMoney(e.stats.closedValue, base, true)} hint={`Confirmed sales in ${base}`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          {canEdit ? (
            <Card>
              <CardHeader title="Profile" description="Changes are recorded in the audit log." />
              <CardBody>
                <ActionForm action={updateEmployeeAction} submitLabel="Save profile">
                  <input type="hidden" name="id" value={e.id} />
                  <EmployeeFields
                    mode="edit"
                    d={e}
                    managers={managers.filter((m) => m.value !== e.id)}
                    teams={teams}
                    positions={positions}
                    positionLocked={!!e.user}
                  />
                </ActionForm>
              </CardBody>
            </Card>
          ) : (
            <Card>
              <CardHeader title="Profile" />
              <CardBody>
                <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                  <Row k="Email" v={e.email} />
                  <Row k="Phone" v={e.phone} />
                  <Row k="Start date" v={e.startDate.toISOString().slice(0, 10)} />
                  <Row k="Country" v={e.country} />
                  <Row k="Timezone" v={e.timezone} />
                  <Row k="Team" v={e.team?.name} />
                </dl>
              </CardBody>
            </Card>
          )}
        </div>
        <div className="space-y-5">
          <Card>
            <CardHeader title="Login" />
            <CardBody className="text-sm">
              {e.user ? (
                <div className="space-y-1">
                  <p>{e.user.role.name} <Badge tone={e.user.status === "ACTIVE" ? "success" : "danger"} className="ml-1">{e.user.status.toLowerCase()}</Badge></p>
                  <p className="text-xs text-muted">Last sign-in: {e.user.lastLoginAt ? formatDateTime(e.user.lastLoginAt) : "never"}</p>
                </div>
              ) : (
                <p className="text-xs text-muted">No login. {user.permissions.has("users.manage") ? <Link href="/settings/users" className="text-accent">Create one in Users & Access</Link> : null}</p>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Direct reports" />
            <CardBody>
              {e.directReports.length === 0 ? <p className="text-xs text-muted">None.</p> : (
                <ul className="space-y-1.5 text-sm">
                  {e.directReports.map((r) => (
                    <li key={r.id}><Link href={`/sales/employees/${r.id}`} className="hover:text-accent">{r.firstName} {r.lastName}</Link> <span className="text-xs text-muted">· {ROLE_LABELS[r.position as RoleKey]}</span></li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Campaigns" />
            <CardBody>
              {e.campaignMemberships.length === 0 ? <p className="text-xs text-muted">Not on any campaign.</p> : (
                <ul className="space-y-1.5 text-sm">
                  {e.campaignMemberships.map(({ campaign: c }) => (
                    <li key={c.id} className="flex items-center justify-between gap-2"><span>{c.client.companyName} · {c.name}</span><Badge tone={CAMPAIGN_STATUS_TONE[c.status]}>{c.status.toLowerCase()}</Badge></li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ k, v }: { k: string; v: string | null | undefined }) {
  return (
    <div>
      <dt className="text-xs text-muted">{k}</dt>
      <dd>{v || "—"}</dd>
    </div>
  );
}
