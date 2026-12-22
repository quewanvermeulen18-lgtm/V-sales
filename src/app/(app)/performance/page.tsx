import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS } from "@/lib/dates";
import { formatMoney, formatNumber } from "@/lib/format";
import { formatWait, pct, REPLY_TARGET_MINUTES } from "@/lib/performance";
import { getPerformance, parsePerformanceFilters, type PerformanceFilters } from "@/server/performance";
import { campaignOptions, teamOptions } from "@/server/options";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Empty } from "@/components/ui/empty";
import { Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { Funnel, KpiTile, PersonLink } from "@/components/performance/bits";
import { unconvertedText } from "@/components/finance/money";

export const metadata: Metadata = { title: "Performance Centre" };

function qs(f: PerformanceFilters, extra: Record<string, string> = {}) {
  const p = new URLSearchParams({ period: f.period, ...(f.teamId ? { team: f.teamId } : {}), ...(f.campaignId ? { campaign: f.campaignId } : {}), ...extra });
  return p.toString();
}

export default async function PerformancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("performance.view");
  const f = parsePerformanceFilters(await searchParams, isPeriod);
  const [data, teams, campaigns] = await Promise.all([getPerformance(user, f), teamOptions(), user.permissions.has("campaigns.view") ? campaignOptions(user) : Promise.resolve([])]);
  const t = data.totals;
  const p = data.previous;
  const money = (n: number) => formatMoney(n, data.base, true);
  const periodLabel = PERIODS.find((x) => x.value === f.period)?.label ?? "";
  const narrow = user.scope === "OWN";
  const note = unconvertedText(t.unconverted);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="07 · Performance Centre"
        title="Performance Centre"
        description={narrow ? "Your own results, counted from your logged activity, appointments and sales." : "Leaderboards, funnels and comparisons for everyone in your access, counted from logged activity, appointments and sales."}
        actions={
          <>
            <PeriodPicker value={f.period} />
            <a href={`/performance/export?${qs(f)}`} className="inline-flex h-9 items-center rounded-md border border-border-strong bg-surface-2 px-3 text-xs font-medium hover:bg-surface-3" download>Export CSV</a>
          </>
        }
      />

      {!narrow && (
        <form method="get" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="period" value={f.period} />
          <div className="w-full sm:w-48">
            <Select name="team" defaultValue={f.teamId ?? ""} aria-label="Team">
              <option value="">All teams</option>
              {teams.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </div>
          {campaigns.length > 0 && (
            <div className="w-full sm:w-72">
              <Select name="campaign" defaultValue={f.campaignId ?? ""} aria-label="Campaign">
                <option value="">All campaigns</option>
                {campaigns.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </Select>
            </div>
          )}
          <Button type="submit" variant="secondary">Apply</Button>
          {(f.teamId || f.campaignId) && <Link href={`/performance?period=${f.period}`} className="px-2 text-xs text-muted hover:text-fg">Clear</Link>}
        </form>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <KpiTile label="Calls" value={formatNumber(t.calls)} cur={t.calls} prev={p?.calls} hint={periodLabel} />
        <KpiTile label="Appointments set" value={formatNumber(t.appointmentsSet)} cur={t.appointmentsSet} prev={p?.appointmentsSet} hint={periodLabel} />
        <KpiTile label="Show rate" value={pct(t.showRate)} cur={t.showRate} prev={p?.showRate} hint="Attended ÷ attended + no-show" />
        <KpiTile label="Deals closed" value={formatNumber(t.dealsClosed)} cur={t.dealsClosed} prev={p?.dealsClosed} hint={periodLabel} />
        <KpiTile label="Close rate" value={pct(t.closeRate)} cur={t.closeRate} prev={p?.closeRate} hint="Deals ÷ calls held" />
        <KpiTile label="Agency revenue" value={money(t.revenue)} cur={t.revenue} prev={p?.revenue} hint={`Sales value ${money(t.salesValue)}`} />
      </div>
      <p className="text-[11px] text-subtle">
        {data.hasPrevious ? `Compared with the same stretch of the previous period (${periodLabel.toLowerCase()} so far).` : "No comparison for all time."} Money in {data.base}.{note ? ` ${note}.` : ""}
      </p>

      <Card>
        <CardHeader title="Reply speed" description="First logged call, email or message on enquiries received through the integrations API, counted around the clock." />
        <CardBody>
          {data.response.enquiries === 0 ? (
            <p className="text-sm text-muted">No API enquiries in this period. Leads added by hand or by CSV aren&apos;t timed.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label={`Answered within ${REPLY_TARGET_MINUTES} min`} value={pct(data.response.onTimeRate)} hint={`${formatNumber(data.response.onTime)} of ${formatNumber(data.response.enquiries)} enquiries`} />
              <Stat label="Typical first reply" value={formatWait(data.response.medianMinutes)} hint="Median of answered enquiries" />
              <Stat label="Enquiries" value={formatNumber(data.response.enquiries)} hint={periodLabel} />
              <Stat label="Not answered yet" value={formatNumber(data.response.unanswered)} tone={data.response.unanswered ? "danger" : undefined} hint={`Waiting over ${REPLY_TARGET_MINUTES} min`} />
            </div>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-5 xl:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader title="Closers" description="Ranked by agency revenue from deals closed." />
          {data.closers.length === 0 ? (
            <CardBody><Empty title="No closers in your access" /></CardBody>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                    <th className="w-8 px-5 py-2 font-medium">#</th><th className="py-2 font-medium">Closer</th><th className="px-3 py-2 text-right font-medium">Held</th><th className="px-3 py-2 text-right font-medium">Deals</th><th className="px-3 py-2 text-right font-medium">Close rate</th><th className="px-3 py-2 text-right font-medium">Sales value</th><th className="px-5 py-2 text-right font-medium">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.closers.map((c, i) => (
                    <tr key={c.employeeId} className="hover:bg-surface-2">
                      <td className="px-5 py-2.5 text-xs tabular-nums text-subtle">{i + 1}</td>
                      <td className="py-2.5"><PersonLink id={c.employeeId} name={c.name} /><div className="text-xs text-muted">{c.team ?? "No team"}</div></td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(c.callsHeld)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(c.dealsClosed)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pct(c.closeRate)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{money(c.salesValue)}</td>
                      <td className="px-5 py-2.5 text-right font-medium tabular-nums">{money(c.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="overflow-hidden">
          <CardHeader title="Setters" description="Ranked by appointments set." />
          {data.setters.length === 0 ? (
            <CardBody><Empty title="No setters in your access" /></CardBody>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                    <th className="w-8 px-5 py-2 font-medium">#</th><th className="py-2 font-medium">Setter</th><th className="px-3 py-2 text-right font-medium">Calls</th><th className="px-3 py-2 text-right font-medium">Leads contacted</th><th className="px-3 py-2 text-right font-medium">Set</th><th className="px-3 py-2 text-right font-medium">Show rate</th><th className="px-5 py-2 text-right font-medium">Deals set</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.setters.map((s, i) => (
                    <tr key={s.employeeId} className="hover:bg-surface-2">
                      <td className="px-5 py-2.5 text-xs tabular-nums text-subtle">{i + 1}</td>
                      <td className="py-2.5"><PersonLink id={s.employeeId} name={s.name} /><div className="text-xs text-muted">{s.team ?? "No team"}</div></td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(s.calls)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(s.leadsContacted)}</td>
                      <td className="px-3 py-2.5 text-right font-medium tabular-nums">{formatNumber(s.appointmentsSet)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pct(s.showRate)}</td>
                      <td className="px-5 py-2.5 text-right tabular-nums">{formatNumber(s.dealsSet)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
        <Card>
          <CardHeader title="Lead funnel" description={`Leads created ${periodLabel.toLowerCase()}, by the furthest stage they reached.`} />
          <CardBody><Funnel stages={data.funnel} /></CardBody>
        </Card>
        {!narrow && (
          <Card className="overflow-hidden">
            <CardHeader title="Teams" description="Totals per team for people in your access." />
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                    <th className="px-5 py-2 font-medium">Team</th><th className="px-3 py-2 text-right font-medium">People</th><th className="px-3 py-2 text-right font-medium">Calls</th><th className="px-3 py-2 text-right font-medium">Set</th><th className="px-3 py-2 text-right font-medium">Show rate</th><th className="px-3 py-2 text-right font-medium">Deals</th><th className="px-3 py-2 text-right font-medium">Close rate</th><th className="px-5 py-2 text-right font-medium">Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.teams.map((tm) => (
                    <tr key={tm.teamId ?? "none"}>
                      <td className="px-5 py-2.5">{tm.teamId ? <Link href={`/performance?${qs({ ...f, teamId: tm.teamId })}`} className="hover:text-accent">{tm.name}</Link> : <span className="text-muted">{tm.name}</span>}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{tm.members}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(tm.calls)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(tm.appointmentsSet)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pct(tm.showRate)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(tm.dealsClosed)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{pct(tm.closeRate)}</td>
                      <td className="px-5 py-2.5 text-right font-medium tabular-nums">{money(tm.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>

      {data.campaigns.length > 0 && (
        <Card className="overflow-hidden">
          <CardHeader title="Campaigns" description="Results per campaign in the period." />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Campaign</th><th className="px-3 py-2 text-right font-medium">Leads</th><th className="px-3 py-2 text-right font-medium">Appointments</th><th className="px-3 py-2 text-right font-medium">Show rate</th><th className="px-3 py-2 text-right font-medium">Deals</th><th className="px-3 py-2 text-right font-medium">Lead → deal</th><th className="px-3 py-2 text-right font-medium">Sales value</th><th className="px-5 py-2 text-right font-medium">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-2.5"><Link href={`/campaigns/${c.id}`} className="hover:text-accent">{c.name}</Link><div className="text-xs text-muted">{c.client}</div></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(c.leads)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(c.appointments)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{pct(c.showRate)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(c.deals)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{pct(c.leadToDeal)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(c.salesValue)}</td>
                    <td className="px-5 py-2.5 text-right font-medium tabular-nums">{money(c.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
