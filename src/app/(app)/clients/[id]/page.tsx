import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Settings2 } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS, type Period } from "@/lib/dates";
import { formatDateTime, formatMoney, formatNumber, formatRate } from "@/lib/format";
import { CAMPAIGN_STATUS_TONE, CLIENT_STATUS_TONE, DEAL_STATUS_TONE } from "@/lib/status-tones";
import { getClientDetail } from "@/server/clients";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { SalesTrendChart } from "@/components/dashboard/charts";
import { ClientAvatar } from "@/components/clients/client-avatar";

export const metadata: Metadata = { title: "Client" };

export default async function ClientDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requirePagePermission("clients.view");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!/^[a-z0-9]{10,40}$/i.test(id)) notFound();
  const period: Period = isPeriod(sp.period) ? sp.period : "month";
  const d = await getClientDetail(user, id, period);
  if (!d) notFound();

  const pl = PERIODS.find((p) => p.value === period)!.label.toLowerCase();
  const money = (v: number) => formatMoney(v, d.currency, true);
  const k = d.kpis;
  const maxClosed = Math.max(1, ...d.salespeople.map((s) => s.dealsClosed + s.dealsSet));

  return (
    <div className="space-y-6">
      <Link href={`/clients?period=${period}`} className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-fg">
        <ArrowLeft className="h-3.5 w-3.5" /> All clients
      </Link>
      <div className="flex items-start gap-4">
        <ClientAvatar id={d.client.id} name={d.client.name} version={d.client.logoVersion} size={72} className="mt-1 hidden sm:flex" />
        <div className="min-w-0 flex-1">
      <PageHeader
        eyebrow={[d.client.industry, d.client.country].filter(Boolean).join(" · ") || "Client"}
        title={d.client.name}
        description={`${d.client.ownerName ? `Owner: ${d.client.ownerName}. ` : ""}Sales results for ${d.client.name}, ${pl}.${d.client.accountManager ? ` Account manager: ${d.client.accountManager}.` : ""}`}
        actions={<><Badge tone={CLIENT_STATUS_TONE[d.client.status]}>{d.client.status.toLowerCase()}</Badge><PeriodPicker value={period} />{user.permissions.has("clients.manage") && <Link href={`/clients/${d.client.id}/manage`} className="inline-flex h-9 items-center gap-2 rounded-md border border-border-strong bg-surface-2 px-4 text-sm font-medium hover:bg-surface-3"><Settings2 className="h-4 w-4" /> Manage</Link>}</>}
      />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Stat label="Leads" value={formatNumber(k.leads)} hint={`${formatNumber(k.qualified)} qualified`} />
        <Stat label="Appointments" value={formatNumber(k.appointments)} hint={`${formatNumber(k.completed)} completed · ${formatNumber(k.noShows)} no-shows`} />
        <Stat label="Sales closed" value={formatNumber(k.deals)} hint={pl} />
        <Stat label="Close rate" value={formatRate(k.deals, k.completed)} hint="Sales / completed appointments" />
        <Stat label="Sales value" value={money(k.salesValue)} hint={k.deals ? `${money(k.salesValue / k.deals)} average` : "No sales yet"} />
        {d.showFinance && <Stat label="Agency revenue" value={money(k.agencyRevenue)} hint="Our commission earned" />}
        {d.showFinance && k.received !== null && <Stat label="Payments received" value={money(k.received)} tone={k.received > 0 ? "success" : undefined} hint={pl} />}
        {d.showFinance && k.outstanding !== null && <Stat label="Outstanding" value={money(k.outstanding)} tone={k.outstanding > 0 ? "danger" : undefined} hint="Open invoices, all time" />}
      </div>

      <Card className="overflow-hidden">
        <CardHeader title="Who made the sales" description={`Each salesperson's results for ${d.client.name}, ${pl}`} />
        {d.salespeople.length === 0 ? (
          <div className="p-5"><Empty title="No sales activity in this period">Try a longer period, such as This year or All time.</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Salesperson</th>
                  <th className="px-3 py-2 text-right font-medium">Sales closed</th>
                  <th className="px-3 py-2 text-right font-medium">Value closed</th>
                  <th className="px-3 py-2 text-right font-medium">Close rate</th>
                  <th className="px-3 py-2 text-right font-medium">Appts set</th>
                  <th className="px-3 py-2 text-right font-medium">Sales set up</th>
                  <th className="w-40 px-5 py-2 font-medium">Share of sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.salespeople.map((s) => (
                  <tr key={s.id}>
                    <td className="px-5 py-3">
                      <div className="font-medium">{s.name}</div>
                      <div className="text-[11px] text-subtle">{s.position.replaceAll("_", " ").toLowerCase()}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-semibold tabular-nums">{formatNumber(s.dealsClosed)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{money(s.closedValue)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.completedAsCloser ? formatRate(s.dealsClosed, s.completedAsCloser) : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(s.appointmentsSet)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(s.dealsSet)}</td>
                    <td className="px-5 py-3">
                      <div className="flex h-2 overflow-hidden rounded-full bg-surface-3" title={`${s.dealsClosed} closed, ${s.dealsSet} set up`}>
                        <div className="h-full bg-accent" style={{ width: `${(s.dealsClosed / maxClosed) * 100}%` }} />
                        <div className="h-full bg-[#d14f8e]" style={{ width: `${(s.dealsSet / maxClosed) * 100}%` }} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="flex gap-4 border-t border-border px-5 py-2.5 text-[11px] text-muted">
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-accent" />Closed (closer)</span>
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-[#d14f8e]" />Set up (setter booked the appointment)</span>
            </div>
          </div>
        )}
      </Card>

      <div className="grid gap-6 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader title="Sales value by month" description={`Last 6 months, ${d.currency}`} />
          <CardBody>
            {d.trend.every((t) => t.value === 0) ? <Empty title="No sales in the last 6 months" /> : <SalesTrendChart data={d.trend} currency={d.currency} />}
          </CardBody>
        </Card>
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader title="Campaigns" description={pl} />
          {d.campaigns.length === 0 ? (
            <div className="p-5"><Empty title="No campaigns" /></div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Campaign</th>
                  <th className="px-3 py-2 text-right font-medium">Leads</th>
                  <th className="px-3 py-2 text-right font-medium">Sales</th>
                  <th className="px-5 py-2 text-right font-medium">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {d.campaigns.map((c) => (
                  <tr key={c.id}>
                    <td className="px-5 py-3">{c.name} <Badge tone={CAMPAIGN_STATUS_TONE[c.status]} className="ml-1">{c.status.toLowerCase()}</Badge></td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.leads)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.deals)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{money(c.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="overflow-hidden xl:col-span-2">
          <CardHeader title="Recent sales" description={`Latest deals for this client, ${pl}`} />
          {d.recentDeals.length === 0 ? (
            <div className="p-5"><Empty title="No sales in this period" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                    <th className="px-5 py-2 font-medium">Deal</th>
                    <th className="px-3 py-2 font-medium">Closer</th>
                    <th className="px-3 py-2 font-medium">Setter</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 text-right font-medium">Value</th>
                    <th className="px-5 py-2 text-right font-medium">Closed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {d.recentDeals.map((r) => (
                    <tr key={r.id}>
                      <td className="px-5 py-3"><div>{r.title}</div>{r.campaign && <div className="text-[11px] text-subtle">{r.campaign}</div>}</td>
                      <td className="px-3 py-3">{r.closer ?? <span className="text-muted">—</span>}</td>
                      <td className="px-3 py-3">{r.setter ?? <span className="text-muted">—</span>}</td>
                      <td className="px-3 py-3"><Badge tone={DEAL_STATUS_TONE[r.status]}>{r.status.toLowerCase()}</Badge></td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatMoney(r.value, r.currency, true)}</td>
                      <td className="px-5 py-3 text-right text-xs tabular-nums text-muted">{formatDateTime(r.closedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Contacts" />
          {d.client.contacts.length === 0 ? (
            <div className="p-5"><Empty title="No contacts recorded" /></div>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {d.client.contacts.map((c, i) => (
                <li key={i} className="px-5 py-3">
                  <div className="font-medium">{c.name} {c.isPrimary && <Badge tone="accent" className="ml-1">primary</Badge>}</div>
                  {c.title && <div className="text-xs text-muted">{c.title}</div>}
                  <div className="mt-1 space-y-0.5 text-xs text-muted">
                    {c.email && <div>{c.email}</div>}
                    {c.phone && <div>{c.phone}</div>}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
