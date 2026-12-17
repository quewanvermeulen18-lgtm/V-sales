import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  AlertTriangle,
  Banknote,
  Building2,
  CalendarCheck,
  Handshake,
  Info,
  UserPlus,
  Users,
  CheckCircle2,
  type LucideIcon,
} from "lucide-react";
import { requireUser } from "@/lib/auth/guards";
import { isPeriod, PERIODS, type Period } from "@/lib/dates";
import { formatDateTime, formatMoney, formatNumber, formatRate } from "@/lib/format";
import { getDashboard, type ActivityKind, type Money } from "@/server/dashboard";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { PipelineChart, RevenueChart } from "@/components/dashboard/charts";

export const metadata: Metadata = { title: "Command Center" };

function MoneyValue({ m }: { m: Money }) {
  return <>{formatMoney(m.amount, m.currency, true)}</>;
}

function otherCurrencies(m: Money) {
  if (!m.other.length) return undefined;
  return `+ ${m.other.map((o) => formatMoney(o.amount, o.currency, true)).join(", ")} (not converted)`;
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{title}</h2>
      {children}
    </section>
  );
}

const ACTIVITY_ICON: Record<ActivityKind, LucideIcon> = {
  client: Building2,
  lead: UserPlus,
  employee: Users,
  appointment: CalendarCheck,
  deal: Handshake,
  payment: Banknote,
  notification: Info,
};

const METRIC_LABEL: Record<string, string> = {
  REVENUE: "Revenue",
  DEALS_CLOSED: "Deals closed",
  APPOINTMENTS_BOOKED: "Appointments booked",
  APPOINTMENTS_ATTENDED: "Appointments attended",
  QUALIFIED_LEADS: "Qualified leads",
  CALLS_MADE: "Calls made",
  LEADS_CONTACTED: "Leads contacted",
};

export default async function CommandCenterPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  if (!user.permissions.has("dashboard.view")) {
    redirect(user.permissions.has("portal.view") ? "/portal" : "/login");
  }
  const sp = await searchParams;
  const period: Period = isPeriod(sp.period) ? sp.period : "month";
  const d = await getDashboard(user, period);
  const periodLabel = PERIODS.find((p) => p.value === period)!.label.toLowerCase();
  const s = d.sales;
  const scopeNote =
    user.scope === "ALL" ? "Agency-wide" : user.scope === "TEAM" ? "Your team" : "Your records";

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow={scopeNote}
        title="Command Center"
        description={`Live view of the agency, ${periodLabel}. Every figure is calculated from database records at the time you load this page.`}
        actions={<PeriodPicker value={period} />}
      />

      {/* BUSINESS */}
      <Section title="Business">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          {d.finance && (
            <>
              <Stat label="Total revenue" value={<MoneyValue m={d.finance.totalRevenue} />} hint={otherCurrencies(d.finance.totalRevenue) ?? "All time, received"} />
              <Stat label="Monthly revenue" value={<MoneyValue m={d.finance.monthlyRevenue} />} hint="This month" />
              <Stat label="Weekly revenue" value={<MoneyValue m={d.finance.weeklyRevenue} />} hint="This week" />
              <Stat label="Expenses" value={<MoneyValue m={d.finance.expenses} />} hint={periodLabel} />
              <Stat
                label="Net profit"
                value={<MoneyValue m={d.finance.netProfit} />}
                tone={d.finance.netProfit.amount < 0 ? "danger" : d.finance.netProfit.amount > 0 ? "success" : undefined}
                hint="After expenses & payouts"
              />
            </>
          )}
          <Stat label="Active clients" value={formatNumber(d.business.activeClients)} />
          <Stat label="Active campaigns" value={formatNumber(d.business.activeCampaigns)} />
          <Stat label={user.scope === "ALL" ? "Total employees" : "Employees in scope"} value={formatNumber(d.business.totalEmployees)} />
        </div>
      </Section>

      {/* SALES */}
      <Section title="Sales">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <Stat label="Total leads" value={formatNumber(s.totalLeads)} hint="All time" />
          <Stat label="New leads" value={formatNumber(s.newLeads)} hint={periodLabel} />
          <Stat label="Qualified leads" value={formatNumber(s.qualifiedLeads)} hint={`${formatRate(s.qualifiedLeads, s.newLeads)} of new`} />
          <Stat label="Appointments booked" value={formatNumber(s.apptsBooked)} hint={periodLabel} />
          <Stat label="Appointments completed" value={formatNumber(s.apptsCompleted)} hint={`${formatNumber(s.apptsNoShow)} no-shows`} />
          <Stat label="Deals closed" value={formatNumber(s.dealsClosed)} hint={periodLabel} />
          <Stat label="Total sales value" value={<MoneyValue m={s.salesValue} />} hint={otherCurrencies(s.salesValue) ?? periodLabel} />
          <Stat label="Lead → won" value={formatRate(s.wonLeads, s.newLeads)} hint="Leads created this period" />
        </div>

        <div className="grid gap-3 lg:grid-cols-5 [&>*]:min-w-0">
          <Card className="lg:col-span-3">
            <CardHeader title="Lead pipeline" description="Current status of every lead you can see" />
            <CardBody>
              {s.totalLeads === 0 ? (
                <Empty title="No leads yet">Leads will appear here once they are added to the CRM.</Empty>
              ) : (
                <PipelineChart data={d.pipeline.map((p) => ({ label: p.label, count: p.count }))} />
              )}
            </CardBody>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader title="Conversion rates" description={`Funnel for ${periodLabel}`} />
            <CardBody className="space-y-3">
              {[
                ["Contact rate", s.contactedLeads, s.newLeads, "contacted / new leads"],
                ["Qualification rate", s.qualifiedLeads, s.contactedLeads, "qualified / contacted"],
                ["Show rate", s.apptsCompleted, s.apptsCompleted + s.apptsNoShow, "completed / (completed + no-show)"],
                ["Close rate", s.dealsClosed, s.apptsCompleted, "deals / completed appointments"],
              ].map(([label, n, dnm, help]) => {
                const pct = (dnm as number) ? Math.min(100, ((n as number) / (dnm as number)) * 100) : 0;
                return (
                  <div key={label as string}>
                    <div className="flex items-baseline justify-between text-sm">
                      <span>{label}</span>
                      <span className="font-semibold tabular-nums">{formatRate(n as number, dnm as number)}</span>
                    </div>
                    <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                      <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="mt-1 text-[11px] text-subtle">{help as string} · {formatNumber(n as number)} of {formatNumber(dnm as number)}</div>
                  </div>
                );
              })}
            </CardBody>
          </Card>
        </div>
      </Section>

      {/* FINANCE */}
      {(d.finance || d.commissions) && (
        <Section title="Finances">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {d.commissions && (
              <>
                <Stat label="Expected commissions" value={<MoneyValue m={d.commissions.expected} />} tone="warning" hint="Pending + verified" />
                <Stat label="Approved commissions" value={<MoneyValue m={d.commissions.approved} />} hint="Awaiting payout run" />
                <Stat label="Outstanding commissions" value={<MoneyValue m={d.commissions.outstanding} />} tone="warning" hint="Payable, not yet paid" />
                <Stat label="Paid commissions" value={<MoneyValue m={d.commissions.paid} />} tone="success" hint="Linked to recorded payments" />
              </>
            )}
            {d.finance && (
              <Stat
                label="Outstanding client payments"
                value={<MoneyValue m={d.finance.outstandingClientPayments} />}
                tone={d.finance.outstandingClientPayments.amount > 0 ? "danger" : undefined}
                hint="Open invoices minus payments"
              />
            )}
          </div>
          {d.revenueTrend && (
            <Card>
              <CardHeader title="Revenue vs expenses" description={`Last 6 months, ${d.currency}`} />
              <CardBody>
                {d.revenueTrend.every((r) => r.revenue === 0 && r.expenses === 0) ? (
                  <Empty title="No payments or expenses recorded yet">The chart fills in as payments and expenses are recorded in the Financial Centre.</Empty>
                ) : (
                  <RevenueChart data={d.revenueTrend} currency={d.currency} />
                )}
              </CardBody>
            </Card>
          )}
        </Section>
      )}

      {/* EMPLOYEES + ACTIVITY */}
      <div className="grid gap-8 xl:grid-cols-3 [&>*]:min-w-0">
        <div className="space-y-8 xl:col-span-2">
          <Section title="Employees">
            <div className="grid gap-3 md:grid-cols-2 [&>*]:min-w-0">
              <Card>
                <CardHeader title="Top closers" description={`By sales value, ${periodLabel}`} />
                <CardBody className="p-0">
                  <Leaderboard rows={d.performers.closers} currency={d.currency} empty="No closed deals in this period." />
                </CardBody>
              </Card>
              <Card>
                <CardHeader title="Top setters" description={`By deals sourced, ${periodLabel}`} />
                <CardBody className="p-0">
                  <Leaderboard rows={d.performers.setters} currency={d.currency} empty="No set deals in this period." />
                </CardBody>
              </Card>
            </div>

            <Card>
              <CardHeader title="Employee activity" description={`Individual performance, ${periodLabel}`} />
              <CardBody className="overflow-x-auto p-0">
                {d.employeeActivity.length === 0 ? (
                  <div className="p-5"><Empty title="No sales employees in scope">Employees are added in Sales Operations.</Empty></div>
                ) : (
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                        <th className="px-5 py-2 font-medium">Employee</th>
                        <th className="px-3 py-2 text-right font-medium">Activities</th>
                        <th className="px-3 py-2 text-right font-medium">Calls</th>
                        <th className="px-3 py-2 text-right font-medium">Appts set</th>
                        <th className="px-3 py-2 text-right font-medium">Deals</th>
                        <th className="px-5 py-2 text-right font-medium">Sales value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {d.employeeActivity.map((e) => (
                        <tr key={e.employeeId}>
                          <td className="px-5 py-2.5">
                            <div className="truncate">{e.name}</div>
                            <div className="text-[11px] text-subtle">{e.position.replaceAll("_", " ").toLowerCase()}</div>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(e.activities)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(e.calls)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(e.appointmentsSet)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(e.dealsClosed)}</td>
                          <td className="px-5 py-2.5 text-right font-medium tabular-nums">{formatMoney(e.revenue, d.currency, true)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader title="Targets" description="Active individual, team and agency targets with actuals from records" />
              <CardBody>
                {d.targets.length === 0 ? (
                  <Empty title="No active targets">Targets set in Sales Operations will be tracked here.</Empty>
                ) : (
                  <ul className="space-y-4">
                    {d.targets.map((t) => {
                      const pct = t.actual !== null && t.target ? Math.min(100, (t.actual / t.target) * 100) : 0;
                      const fmt = (v: number) => (t.isMoney ? formatMoney(v, d.currency, true) : formatNumber(v));
                      return (
                        <li key={t.id}>
                          <div className="flex items-baseline justify-between gap-3 text-sm">
                            <span className="truncate">
                              {t.label} <span className="text-muted">· {METRIC_LABEL[t.metric]} · {t.period.toLowerCase()}</span>
                            </span>
                            <span className="shrink-0 tabular-nums">
                              {t.actual === null ? "—" : fmt(t.actual)} <span className="text-muted">/ {fmt(t.target)}</span>
                            </span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3">
                            <div className={`h-full rounded-full ${pct >= 100 ? "bg-success" : "bg-accent"}`} style={{ width: `${pct}%` }} />
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardBody>
            </Card>

            <Card>
              <CardHeader
                title="Outstanding tasks"
                description={`${formatNumber(d.tasks.count)} open${d.tasks.overdue ? `, ${formatNumber(d.tasks.overdue)} overdue` : ""}`}
              />
              <CardBody className="p-0">
                {d.tasks.items.length === 0 ? (
                  <div className="p-5"><Empty title="No open tasks" /></div>
                ) : (
                  <ul className="divide-y divide-border">
                    {d.tasks.items.map((t) => {
                      const overdue = t.dueAt && t.dueAt < new Date();
                      return (
                        <li key={t.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                          <span className="min-w-0 flex-1 truncate">{t.title}</span>
                          <span className="hidden text-xs text-muted sm:inline">
                            {t.assignee ? `${t.assignee.firstName} ${t.assignee.lastName}` : "Unassigned"}
                          </span>
                          <Badge tone={t.priority === "URGENT" || t.priority === "HIGH" ? "danger" : "neutral"}>{t.priority.toLowerCase()}</Badge>
                          {t.dueAt && <span className={`w-24 text-right text-xs tabular-nums ${overdue ? "text-danger" : "text-muted"}`}>{formatDateTime(t.dueAt)}</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardBody>
            </Card>
          </Section>
        </div>

        <Section title="Activity">
          <Card>
            <CardHeader title="Recent activity" description="Newest first" action={<Link href="/notifications" className="text-xs text-accent hover:underline">Notifications</Link>} />
            <CardBody className="p-0">
              {d.activity.length === 0 ? (
                <div className="p-5"><Empty title="No activity yet">New clients, leads, employees, appointments, deals and payments will show up here.</Empty></div>
              ) : (
                <ul className="divide-y divide-border">
                  {d.activity.map((a) => {
                    const Icon = a.severity === "CRITICAL" || a.severity === "WARNING" ? AlertTriangle : a.kind === "deal" ? CheckCircle2 : ACTIVITY_ICON[a.kind];
                    const tone =
                      a.severity === "CRITICAL" ? "text-danger" : a.severity === "WARNING" ? "text-warning" : a.kind === "deal" || a.kind === "payment" ? "text-success" : "text-accent";
                    return (
                      <li key={a.id} className="flex gap-3 px-5 py-3">
                        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm">{a.title}</div>
                          {a.detail && <div className="truncate text-xs text-muted">{a.detail}</div>}
                        </div>
                        <time className="shrink-0 text-[11px] tabular-nums text-subtle" dateTime={a.at.toISOString()}>{formatDateTime(a.at)}</time>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardBody>
          </Card>
        </Section>
      </div>
    </div>
  );
}

function Leaderboard({
  rows,
  currency,
  empty,
}: {
  rows: { employeeId: string; name: string; deals: number; value: number }[];
  currency: string;
  empty: string;
}) {
  if (!rows.length) return <div className="p-5"><Empty title={empty} /></div>;
  return (
    <ol className="divide-y divide-border">
      {rows.map((r, i) => (
        <li key={r.employeeId} className="flex items-center gap-3 px-5 py-2.5 text-sm">
          <span className={`w-5 text-xs tabular-nums ${i === 0 ? "text-accent" : "text-subtle"}`}>{i + 1}</span>
          <span className="min-w-0 flex-1 truncate">{r.name}</span>
          <span className="text-xs text-muted tabular-nums">{r.deals} deals</span>
          <span className="w-20 text-right font-medium tabular-nums">{formatMoney(r.value, currency, true)}</span>
        </li>
      ))}
    </ol>
  );
}
