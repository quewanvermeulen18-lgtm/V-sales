import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatDateTime, formatNumber } from "@/lib/format";
import { AUTOMATIONS, automationDef, type AutomationKind } from "@/lib/automation";
import { DAILY_RUN_HOUR, ensureAutomationRules } from "@/server/automation/engine";
import { runAutomationsNowAction, setAutomationEnabledAction } from "@/server/actions/automation";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Stat } from "@/components/ui/stat";
import { ActionForm } from "@/components/forms/form";

export const metadata: Metadata = { title: "Automation Centre" };

const WHEN: Record<AutomationKind, string> = {
  event: "When it happens",
  sweep: "Every scheduler run",
  daily: `Daily, after ${String(DAILY_RUN_HOUR).padStart(2, "0")}:00`,
  weekly: "Mondays",
};

const ENTITY_LINK: Record<string, (id: string) => string> = {
  Lead: (id) => `/crm/${id}`,
  Appointment: (id) => `/appointments/${id}`,
  Deal: (id) => `/deals/${id}`,
  Target: () => "/targets",
};

function outputText(o: unknown): string {
  if (!o || typeof o !== "object") return "";
  const v = o as Record<string, unknown>;
  const bits: string[] = [];
  if (typeof v.notified === "number") bits.push(`${v.notified} notified`);
  if (typeof v.assigned === "string") bits.push("assigned");
  if (typeof v.reason === "string") bits.push(v.reason);
  if (typeof v.met === "boolean") bits.push(v.met ? "target met" : `missed (${v.actual} of ${v.goal})`);
  if (typeof v.people === "number" && typeof v.date === "string") bits.push(`${v.people} people, ${v.date}`);
  if (typeof v.tasks === "number") bits.push(`${v.tasks} overdue tasks`);
  return bits.join(" · ");
}

export default async function AutomationPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePagePermission("automation.manage");
  const sp = await searchParams;
  await ensureAutomationRules();
  const now = new Date();
  const since = new Date(now.getTime() - 30 * 86400_000);
  const filterKey = sp.rule && automationDef(sp.rule) ? sp.rule : undefined;
  const [rules, stats, logs, lastRun] = await Promise.all([
    db.automationRule.findMany({ where: { key: { not: null } }, select: { id: true, key: true, enabled: true, lastRunAt: true } }),
    db.automationLog.groupBy({ by: ["ruleId", "status"], where: { startedAt: { gte: since } }, _count: { _all: true } }),
    db.automationLog.findMany({
      where: filterKey ? { rule: { key: filterKey } } : {},
      orderBy: { startedAt: "desc" },
      take: 50,
      select: { id: true, status: true, entityType: true, entityId: true, output: true, error: true, startedAt: true, rule: { select: { key: true } } },
    }),
    db.setting.findUnique({ where: { key: "automation.lastScheduledRun" } }),
  ]);
  const byKey = new Map(rules.map((r) => [r.key!, r]));
  const count = (ruleId: string | undefined, status: string) => stats.find((s) => s.ruleId === ruleId && s.status === status)?._count._all ?? 0;
  const cronConfigured = (process.env.CRON_SECRET ?? "").length >= 16;
  const lastScheduled = (lastRun?.value as { ranAt?: string } | null)?.ranAt;
  const failed30 = stats.filter((s) => s.status === "FAILED").reduce((t, s) => t + s._count._all, 0);
  const ok30 = stats.filter((s) => s.status === "SUCCESS").reduce((t, s) => t + s._count._all, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="08 · Automation Centre"
        title="Automation Centre"
        description="Reminders, alerts, summaries and record-keeping that run by themselves. They only use real records, send in-app notifications, and every run is logged here."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Automations on" value={`${rules.filter((r) => r.enabled).length} of ${AUTOMATIONS.length}`} />
        <Stat label="Runs, last 30 days" value={formatNumber(ok30)} />
        <Stat label="Failed runs, last 30 days" value={formatNumber(failed30)} tone={failed30 ? "danger" : undefined} />
        <Stat label="Last scheduler run" value={lastScheduled ? formatDateTime(new Date(lastScheduled)) : "Never"} hint={cronConfigured ? "Scheduler secret is set" : "Scheduler not connected yet"} tone={cronConfigured ? undefined : "warning"} />
      </div>

      {!cronConfigured && (
        <Card>
          <CardBody className="space-y-1 text-sm">
            <p className="font-medium">Connect the scheduler so reminders and summaries run on their own</p>
            <p className="text-muted">
              Set a <code className="font-mono text-xs">CRON_SECRET</code> (at least 16 characters) in the hosting environment, then have something call{" "}
              <code className="font-mono text-xs">/api/cron/automation</code> every 15 minutes with <code className="font-mono text-xs">Authorization: Bearer &lt;CRON_SECRET&gt;</code>. The repository includes a free GitHub
              Actions workflow for this (see docs/AUTOMATION.md). Until then, alerts for new leads, bookings and sales still work, and you can run the rest with the button below.
            </p>
          </CardBody>
        </Card>
      )}

      <Card className="overflow-hidden">
        <CardHeader
          title="Automations"
          description="Rules marked “Changes records” write data: auto-assign sets a lead’s owner (off until you switch it on), and performance records save counted activity."
          action={
            <ActionForm action={runAutomationsNowAction} submitLabel="Run scheduled automations now" pendingLabel="Running…" submitVariant="secondary" inlineSubmit>
              {null}
            </ActionForm>
          }
        />
        <ul className="divide-y divide-border">
          {AUTOMATIONS.map((a) => {
            const r = byKey.get(a.key);
            const on = !!r?.enabled;
            const fails = count(r?.id, "FAILED");
            return (
              <li key={a.key} className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-start">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{a.name}</span>
                    <Badge tone={on ? "success" : "neutral"}>{on ? "On" : "Off"}</Badge>
                    <Badge>{WHEN[a.kind]}</Badge>
                    {"changesData" in a && a.changesData && <Badge tone="warning">Changes records</Badge>}
                  </div>
                  <p className="text-sm text-muted">{a.description}</p>
                  <p className="text-xs text-subtle">
                    {formatNumber(count(r?.id, "SUCCESS"))} runs in 30 days
                    {fails ? <span className="text-danger"> · {fails} failed</span> : null}
                    {r?.lastRunAt ? ` · last ${formatDateTime(r.lastRunAt)}` : " · never run"}
                    {" · "}
                    <Link href={`/automation?rule=${a.key}`} className="text-accent hover:underline">History</Link>
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-start gap-2">
                  <ActionForm action={setAutomationEnabledAction} submitLabel={on ? "Switch off" : "Switch on"} submitVariant={on ? "secondary" : "primary"} inlineSubmit>
                    <input type="hidden" name="key" value={a.key} />
                    <input type="hidden" name="enabled" value={on ? "off" : "on"} />
                  </ActionForm>
                  {a.kind !== "event" && (
                    <ActionForm action={runAutomationsNowAction} submitLabel="Run now" pendingLabel="Running…" submitVariant="secondary" inlineSubmit>
                      <input type="hidden" name="key" value={a.key} />
                    </ActionForm>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title={filterKey ? `Run history: ${automationDef(filterKey)!.name}` : "Run history"}
          description="The latest 50 runs. Failed runs are retried on the next scheduler run."
          action={filterKey ? <Link href="/automation" className="text-xs text-accent hover:underline">Show all</Link> : undefined}
        />
        {logs.length === 0 ? (
          <CardBody><Empty title="No runs yet">Runs appear here as soon as an automation fires.</Empty></CardBody>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Automation</th>
                  <th className="px-3 py-2 font-medium">Result</th>
                  <th className="px-5 py-2 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {logs.map((l) => {
                  const link = l.entityType && l.entityId && ENTITY_LINK[l.entityType] ? ENTITY_LINK[l.entityType]!(l.entityId) : null;
                  return (
                    <tr key={l.id}>
                      <td className="whitespace-nowrap px-5 py-2.5 text-xs tabular-nums text-muted">{formatDateTime(l.startedAt)}</td>
                      <td className="px-3 py-2.5">{automationDef(l.rule.key ?? "")?.name ?? "Custom rule"}</td>
                      <td className="px-3 py-2.5"><Badge tone={l.status === "FAILED" ? "danger" : l.status === "SKIPPED" ? "neutral" : "success"}>{l.status.toLowerCase()}</Badge></td>
                      <td className="px-5 py-2.5 text-xs text-muted">
                        {l.error ? <span className="text-danger">{l.error}</span> : outputText(l.output)}
                        {link && <> {" · "}<Link href={link} className="text-accent hover:underline">Open {l.entityType!.toLowerCase()}</Link></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
