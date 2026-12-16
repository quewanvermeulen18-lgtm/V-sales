import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS, type Period } from "@/lib/dates";
import { formatMoney, formatNumber, formatRate } from "@/lib/format";
import { CAMPAIGN_STATUS_TONE } from "@/lib/status-tones";
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS, listCampaigns } from "@/server/campaigns";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Campaigns" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("campaigns.view");
  const sp = await searchParams;
  const period: Period = isPeriod(sp.period) ? sp.period : "all";
  const status = CAMPAIGN_STATUSES.includes(sp.status as never) ? sp.status : undefined;
  const data = await listCampaigns(user, period, status);
  const canManage = user.permissions.has("campaigns.manage");
  const all = Object.values(data.counts).reduce((a, b) => a + b, 0);
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? "";
  const qs = (s?: string) => {
    const p = new URLSearchParams();
    if (s) p.set("status", s);
    if (period !== "all") p.set("period", period);
    const str = p.toString();
    return str ? `/campaigns?${str}` : "/campaigns";
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Department 05"
        title="Campaigns"
        description="Every campaign you can access, compared side by side. Figures count only records you have access to."
        actions={
          <>
            <PeriodPicker value={period} />
            {canManage && (
              <Link href="/campaigns/new" className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">
                <Plus className="h-4 w-4" /> New campaign
              </Link>
            )}
          </>
        }
      />

      <nav aria-label="Campaign status" className="flex gap-1.5 overflow-x-auto pb-1">
        {[undefined, ...CAMPAIGN_STATUSES].map((s) => (
          <Link key={s ?? "all"} href={qs(s)} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", status === s ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            {s ? CAMPAIGN_STATUS_LABELS[s] : "All"} <span className="ml-1 font-semibold tabular-nums">{formatNumber(s ? data.counts[s] : all)}</span>
          </Link>
        ))}
      </nav>

      <Card className="overflow-hidden">
        {data.campaigns.length === 0 ? (
          <div className="p-5">
            <Empty title={all ? "No campaigns with this status" : "No campaigns yet"}>{!all && (canManage ? "Create a campaign to start tracking leads and sales against it." : "Campaigns you are added to will appear here.")}</Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Campaign comparison, {periodLabel}</caption>
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Campaign</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Leads</th>
                  <th className="px-3 py-2 text-right font-medium">Qualified</th>
                  <th className="px-3 py-2 text-right font-medium">Appts</th>
                  <th className="px-3 py-2 text-right font-medium">Attended</th>
                  <th className="px-3 py-2 text-right font-medium">Deals</th>
                  <th className="px-3 py-2 text-right font-medium" title="Deals ÷ leads">Lead → deal</th>
                  <th className="px-3 py-2 text-right font-medium">Sales value</th>
                  <th className="px-3 py-2 text-right font-medium">Agency revenue</th>
                  {data.showFinance && <th className="px-5 py-2 text-right font-medium">Costs</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.campaigns.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <Link href={`/campaigns/${c.id}`} className="font-medium hover:text-accent">{c.name}</Link>
                      <div className="text-xs text-muted">{c.client.companyName} · {dateFmt(c.startDate)}{c.endDate ? ` – ${dateFmt(c.endDate)}` : " onwards"}</div>
                    </td>
                    <td className="px-3 py-3"><Badge tone={CAMPAIGN_STATUS_TONE[c.status]}>{CAMPAIGN_STATUS_LABELS[c.status]}</Badge></td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.leads)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.qualified)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.appointments)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.attended)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatNumber(c.deals)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted">{formatRate(c.deals, c.leads)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatMoney(c.salesValue, data.currency, true)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatMoney(c.agencyRevenue, data.currency, true)}</td>
                    {data.showFinance && <td className="px-5 py-3 text-right tabular-nums text-muted">{formatMoney(c.costs ?? 0, data.currency, true)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-border px-5 py-2.5 text-[11px] text-subtle">
          {periodLabel}: leads by date added, appointments by scheduled date, deals by close date. Money in {data.currency}; other currencies are left out. Cancelled and refunded deals are excluded.
        </p>
      </Card>
    </div>
  );
}
