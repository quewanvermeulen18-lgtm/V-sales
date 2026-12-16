import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { getScopeContext } from "@/lib/rbac/scope";
import { db } from "@/lib/db";
import { formatMoney, formatNumber } from "@/lib/format";
import { TARGET_METRICS, TARGET_METRIC_LABELS, TARGET_PERIODS, TARGET_PERIOD_LABELS } from "@/lib/sales-ops";
import { TARGET_PACE_TONE } from "@/lib/status-tones";
import { listTargets, type TargetView } from "@/server/targets";
import { assignableEmployees, campaignOptions } from "@/server/options";
import { baseCurrency } from "@/server/dashboard";
import { createTargetAction, deleteTargetAction } from "@/server/actions/targets";
import { ActionForm, Field } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Input, Select } from "@/components/ui/input";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Targets" };

const VIEWS: { value: TargetView; label: string }[] = [
  { value: "current", label: "Current" },
  { value: "upcoming", label: "Upcoming" },
  { value: "past", label: "Past" },
];
const PACE_LABEL: Record<string, string> = { done: "Hit", "on-track": "On track", behind: "Behind", "not-started": "Not started", ended: "Missed" };
const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default async function TargetsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("performance.view");
  const sp = await searchParams;
  const view: TargetView = VIEWS.some((v) => v.value === sp.view) ? (sp.view as TargetView) : "current";
  const canManage = user.permissions.has("employees.manage");
  const currency = baseCurrency();
  const targets = await listTargets(user, view);

  let people: { value: string; label: string }[] = [];
  let teams: { id: string; name: string }[] = [];
  let campaigns: { value: string; label: string }[] = [];
  let agencyWide = false;
  if (canManage) {
    const ctx = await getScopeContext(user);
    agencyWide = ctx.scope === "ALL";
    [people, teams, campaigns] = await Promise.all([
      assignableEmployees(user),
      db.team.findMany({ where: agencyWide ? {} : { managerId: ctx.employeeId ?? "__none__" }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
      campaignOptions(user),
    ]);
  }
  const today = new Date();
  const firstOfMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1)).toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Sales desk" title="Targets" description="Goals for people, teams, campaigns and the agency. Progress is counted live from deals, appointments and activity; nothing is entered by hand." />

      <nav aria-label="Target period" className="flex gap-1.5">
        {VIEWS.map((v) => (
          <Link key={v.value} href={v.value === "current" ? "/targets" : `/targets?view=${v.value}`} className={cn("rounded-lg border px-3 py-2 text-xs", view === v.value ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            {v.label}
          </Link>
        ))}
      </nav>

      <div className={cn("grid gap-5", canManage && "lg:grid-cols-[1fr_340px]")}>
        <Card className="overflow-hidden">
          {targets.length === 0 ? (
            <div className="p-5"><Empty title={`No ${view} targets`}>{canManage && view === "current" ? "Add one with the form." : null}</Empty></div>
          ) : (
            <ul className="divide-y divide-border">
              {targets.map((t) => {
                const fmt = (v: number) => (t.isMoney ? formatMoney(v, currency, true) : formatNumber(v));
                return (
                  <li key={t.id} className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="text-sm font-medium">{t.label}</span>
                      <span className="text-xs text-muted">{TARGET_METRIC_LABELS[t.metric]} · {TARGET_PERIOD_LABELS[t.period]} {dateFmt(t.periodStart)} – {dateFmt(t.periodEnd)}</span>
                      <Badge tone={TARGET_PACE_TONE[t.pace]} className="ml-auto">{PACE_LABEL[t.pace]}</Badge>
                      {canManage && (
                        <ActionForm action={deleteTargetAction} submitLabel="Remove" pendingLabel="…" submitVariant="secondary" inlineSubmit>
                          <input type="hidden" name="id" value={t.id} />
                        </ActionForm>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-3">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, t.percent)} aria-label={`${t.label} progress`}>
                        <div className={cn("h-full rounded-full", t.pace === "done" ? "bg-success" : t.pace === "behind" || t.pace === "ended" ? "bg-warning" : "bg-accent")} style={{ width: `${Math.min(100, t.percent)}%` }} />
                      </div>
                      <span className="w-44 text-right text-xs tabular-nums"><span className="font-semibold">{fmt(t.actual)}</span> <span className="text-muted">of {fmt(t.target)} · {t.percent}%</span></span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="border-t border-border px-5 py-2.5 text-[11px] text-subtle">Sales value counts live deals in {currency} by close date. &quot;On track&quot; means progress is within 10% of the time elapsed.</p>
        </Card>

        {canManage && (
          <Card className="h-fit">
            <CardHeader title="Add a target" />
            <CardBody>
              <ActionForm action={createTargetAction} submitLabel="Add target" resetOnSuccess>
                <Field name="subject" label="For">
                  <Select id="subject" name="subject" defaultValue={agencyWide ? "agency" : ""}>
                    {agencyWide ? <option value="agency">Whole agency</option> : <option value="">Choose…</option>}
                    {people.length > 0 && <optgroup label="People">{people.map((p) => <option key={p.value} value={`employee:${p.value}`}>{p.label}</option>)}</optgroup>}
                    {teams.length > 0 && <optgroup label="Teams">{teams.map((t) => <option key={t.id} value={`team:${t.id}`}>{t.name}</option>)}</optgroup>}
                    {campaigns.length > 0 && <optgroup label="Campaigns">{campaigns.map((c) => <option key={c.value} value={`campaign:${c.value}`}>{c.label}</option>)}</optgroup>}
                  </Select>
                </Field>
                <Field name="metric" label="Metric">
                  <Select id="metric" name="metric" defaultValue="REVENUE">
                    {TARGET_METRICS.map((m) => <option key={m} value={m}>{TARGET_METRIC_LABELS[m]}{m === "REVENUE" ? ` (${currency})` : ""}</option>)}
                  </Select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field name="period" label="Period">
                    <Select id="period" name="period" defaultValue="MONTHLY">
                      {TARGET_PERIODS.map((p) => <option key={p} value={p}>{TARGET_PERIOD_LABELS[p]}</option>)}
                    </Select>
                  </Field>
                  <Field name="periodStart" label="Starting"><Input id="periodStart" name="periodStart" type="date" defaultValue={firstOfMonth} required /></Field>
                </div>
                <Field name="targetValue" label="Target"><Input id="targetValue" name="targetValue" inputMode="decimal" required /></Field>
              </ActionForm>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
