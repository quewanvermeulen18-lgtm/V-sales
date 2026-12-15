import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Plus } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS, type Period } from "@/lib/dates";
import { formatMoney, formatNumber, formatRate } from "@/lib/format";
import { getClientsOverview } from "@/server/clients";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";
import { CLIENT_STATUS_TONE } from "@/lib/status-tones";
import { Empty } from "@/components/ui/empty";
import { PeriodPicker } from "@/components/dashboard/period-picker";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePagePermission("clients.view");
  const sp = await searchParams;
  const period: Period = isPeriod(sp.period) ? sp.period : "month";
  const { clients, totals, currency, showFinance } = await getClientsOverview(user, period);
  const pl = PERIODS.find((p) => p.value === period)!.label.toLowerCase();
  const money = (v: number) => formatMoney(v, currency, true);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Department 04"
        title="Clients"
        description={`How sales are going for every client, ${pl}. Open a client to see who made how many sales for them.`}
        actions={
          <>
            <PeriodPicker value={period} />
            {user.permissions.has("clients.manage") && (
              <Link href="/clients/new" className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">
                <Plus className="h-4 w-4" /> New client
              </Link>
            )}
          </>
        }
      />

      {totals && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
          <Stat label="Clients" value={formatNumber(clients.length)} hint={`${formatNumber(clients.filter((c) => c.status === "ACTIVE").length)} active`} />
          <Stat label="Leads" value={formatNumber(totals.leads)} hint={pl} />
          <Stat label="Appointments" value={formatNumber(totals.appointments)} hint={`${formatNumber(totals.completed)} completed`} />
          <Stat label="Sales closed" value={formatNumber(totals.deals)} hint={`${formatRate(totals.deals, totals.completed)} close rate`} />
          <Stat label="Sales value" value={money(totals.salesValue)} hint="Value of sales for clients" />
          {showFinance && <Stat label="Agency revenue" value={money(totals.agencyRevenue)} hint="Our commission on those sales" />}
        </div>
      )}

      <Card className="overflow-hidden">
        <CardHeader title="Sales by client" description="Sorted by sales value. Figures are limited to the records your role can see." />
        {clients.length === 0 ? (
          <div className="p-5"><Empty title="No clients yet">Clients you work with will appear here.</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 text-right font-medium">Leads</th>
                  <th className="px-3 py-2 text-right font-medium">Appts</th>
                  <th className="px-3 py-2 text-right font-medium">Sales</th>
                  <th className="px-3 py-2 text-right font-medium">Close rate</th>
                  <th className="px-3 py-2 text-right font-medium">Sales value</th>
                  {showFinance && <th className="px-3 py-2 text-right font-medium">Agency revenue</th>}
                  {showFinance && <th className="px-3 py-2 text-right font-medium">Outstanding</th>}
                  <th className="px-3 py-2 font-medium">Top closer</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {clients.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <Link href={`/clients/${c.id}?period=${period}`} className="font-medium hover:text-accent">{c.name}</Link>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                        <Badge tone={CLIENT_STATUS_TONE[c.status]}>{c.status.toLowerCase()}</Badge>
                        <span>{c.activeCampaigns} active campaign{c.activeCampaigns === 1 ? "" : "s"}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.leads)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.appointments)}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">{formatNumber(c.deals)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatRate(c.deals, c.completed)}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">{money(c.salesValue)}</td>
                    {showFinance && <td className="px-3 py-3 text-right tabular-nums">{money(c.agencyRevenue)}</td>}
                    {showFinance && <td className={`px-3 py-3 text-right tabular-nums ${c.outstanding > 0 ? "text-danger" : "text-muted"}`}>{money(c.outstanding)}</td>}
                    <td className="px-3 py-3 text-xs">{c.topCloser ? <>{c.topCloser.name} <span className="text-muted">· {c.topCloser.deals}</span></> : <span className="text-muted">—</span>}</td>
                    <td className="px-3 py-3 text-right">
                      <Link href={`/clients/${c.id}?period=${period}`} aria-label={`Open ${c.name}`} className="inline-flex rounded p-1 text-muted hover:text-fg"><ChevronRight className="h-4 w-4" /></Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
