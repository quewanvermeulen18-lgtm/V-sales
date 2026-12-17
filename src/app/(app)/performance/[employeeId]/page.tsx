import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS } from "@/lib/dates";
import { formatMoney, formatNumber } from "@/lib/format";
import { pct } from "@/lib/performance";
import { getScorecard } from "@/server/performance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { SalesTrendChart } from "@/components/dashboard/charts";
import { Funnel, KpiTile } from "@/components/performance/bits";

export const metadata: Metadata = { title: "Scorecard" };

const POSITION: Record<string, string> = { APPOINTMENT_SETTER: "Appointment setter", SALES_CLOSER: "Sales closer", SALES_MANAGER: "Sales manager" };

export default async function ScorecardPage({ params, searchParams }: { params: Promise<{ employeeId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("performance.view");
  const { employeeId } = await params;
  const sp = await searchParams;
  const period = isPeriod(sp.period) ? sp.period : "month";
  const s = await getScorecard(user, employeeId.slice(0, 40), period);
  if (!s) notFound();
  const m = s.metrics;
  const p = s.previous;
  const money = (n: number) => formatMoney(n, s.base, true);
  const periodLabel = PERIODS.find((x) => x.value === period)?.label ?? "";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href={`/performance?period=${period}`} className="hover:underline">Performance Centre</Link>}
        title={s.employee.name}
        description={`${POSITION[s.employee.position] ?? s.employee.position}${s.employee.team ? ` · ${s.employee.team}` : ""}`}
        actions={<PeriodPicker value={period} />}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiTile label="Calls" value={formatNumber(m.calls)} cur={m.calls} prev={p?.calls} hint={periodLabel} />
        <KpiTile label="Leads contacted" value={formatNumber(m.leadsContacted)} cur={m.leadsContacted} prev={p?.leadsContacted} hint={periodLabel} />
        <KpiTile label="Appointments set" value={formatNumber(m.appointmentsSet)} cur={m.appointmentsSet} prev={p?.appointmentsSet} hint={periodLabel} />
        <KpiTile label="Show rate (as setter)" value={pct(m.showRate)} cur={m.showRate} prev={p?.showRate} hint="Attended ÷ attended + no-show" />
        <KpiTile label="Calls held (as closer)" value={formatNumber(m.callsHeld)} cur={m.callsHeld} prev={p?.callsHeld} hint={periodLabel} />
        <KpiTile label="Deals closed" value={formatNumber(m.dealsClosed)} cur={m.dealsClosed} prev={p?.dealsClosed} hint={`${formatNumber(m.dealsSet)} set up for others`} />
        <KpiTile label="Close rate" value={pct(m.closeRate)} cur={m.closeRate} prev={p?.closeRate} hint="Deals ÷ calls held" />
        <KpiTile label="Agency revenue" value={money(m.revenue)} cur={m.revenue} prev={p?.revenue} hint={m.avgDealValue !== null ? `Avg sale ${money(m.avgDealValue)}` : "From deals closed"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <Card>
          <CardHeader title="Last 6 months" description="Sales value of deals closed per month (number above each bar = deals)." />
          <CardBody>
            <SalesTrendChart data={s.trend.map((t) => ({ label: t.label, value: t.salesValue, deals: t.dealsClosed }))} currency={s.base} />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-subtle"><th className="py-1 font-medium">Month</th>{s.trend.map((t) => <th key={t.label} className="py-1 text-right font-medium">{t.label}</th>)}</tr>
                </thead>
                <tbody className="tabular-nums">
                  <tr><td className="py-1 text-muted">Calls</td>{s.trend.map((t) => <td key={t.label} className="py-1 text-right">{formatNumber(t.calls)}</td>)}</tr>
                  <tr><td className="py-1 text-muted">Appointments set</td>{s.trend.map((t) => <td key={t.label} className="py-1 text-right">{formatNumber(t.appointmentsSet)}</td>)}</tr>
                  <tr><td className="py-1 text-muted">Deals closed</td>{s.trend.map((t) => <td key={t.label} className="py-1 text-right">{formatNumber(t.dealsClosed)}</td>)}</tr>
                  <tr><td className="py-1 text-muted">Revenue</td>{s.trend.map((t) => <td key={t.label} className="py-1 text-right">{money(t.revenue)}</td>)}</tr>
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Their lead funnel" description={`Leads they own, created ${periodLabel.toLowerCase()}.`} />
          <CardBody><Funnel stages={s.funnel} /></CardBody>
        </Card>
      </div>
      <p className="text-[11px] text-subtle">Targets for this person are on the <Link href="/targets" className="underline">Targets</Link> page. Money in {s.base}.</p>
    </div>
  );
}
