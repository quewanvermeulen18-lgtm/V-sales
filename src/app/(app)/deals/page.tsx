import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS } from "@/lib/dates";
import { formatMoney, formatNumber } from "@/lib/format";
import { DEAL_STATUSES, DEAL_STATUS_LABELS } from "@/lib/sales-ops";
import { DEAL_STATUS_TONE } from "@/lib/status-tones";
import { DEAL_PAGE_SIZE, listDeals, parseDealFilters, type DealFilters } from "@/server/deals";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Stat } from "@/components/ui/stat";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Deals" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: process.env.AGENCY_TIMEZONE || "Africa/Johannesburg" });
const name = (p: { firstName: string; lastName: string } | null) => (p ? `${p.firstName} ${p.lastName}`.trim() : "—");

function href(f: DealFilters, patch: Partial<DealFilters>) {
  const n = { ...f, ...patch };
  const p = new URLSearchParams();
  if (n.status) p.set("status", n.status);
  if (n.q) p.set("q", n.q);
  if (n.period !== "all") p.set("period", n.period);
  if (n.page > 1) p.set("page", String(n.page));
  const s = p.toString();
  return s ? `/deals?${s}` : "/deals";
}

export default async function DealsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("deals.view");
  const f = parseDealFilters(await searchParams, isPeriod);
  const data = await listDeals(user, f);
  const all = Object.values(data.counts).reduce((a, b) => a + b, 0);
  const periodLabel = PERIODS.find((p) => p.value === f.period)?.label ?? "";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Sales desk"
        title="Deals"
        description="Every sale you can access. Record a sale from the lead's page; a manager confirms it once the client confirms."
        actions={<PeriodPicker value={f.period} />}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Confirmed sales value" value={formatMoney(data.totals.confirmedValue, data.currency, true)} tone="success" />
        <Stat label="Awaiting confirmation" value={formatMoney(data.totals.pendingValue, data.currency, true)} hint={`${formatNumber(data.counts.PENDING)} pending`} tone={data.counts.PENDING ? "warning" : undefined} />
        <Stat label="Agency revenue (live deals)" value={formatMoney(data.totals.liveRevenue, data.currency, true)} hint="Pending + confirmed" />
        <Stat label="Cancelled or refunded" value={formatMoney(data.totals.lostValue, data.currency, true)} hint={`${formatNumber(data.counts.CANCELLED + data.counts.REFUNDED)} deals`} />
      </div>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <nav aria-label="Deal status" className="flex gap-1.5 overflow-x-auto pb-1">
          <Link href={href(f, { status: undefined, page: 1 })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", !f.status ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            All <span className="ml-1 font-semibold tabular-nums">{formatNumber(all)}</span>
          </Link>
          {DEAL_STATUSES.map((s) => (
            <Link key={s} href={href(f, { status: s, page: 1 })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", f.status === s ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
              {DEAL_STATUS_LABELS[s]} <span className="ml-1 font-semibold tabular-nums">{formatNumber(data.counts[s])}</span>
            </Link>
          ))}
        </nav>
        <form method="get" action="/deals" className="flex gap-2 lg:ml-auto">
          {f.status && <input type="hidden" name="status" value={f.status} />}
          {f.period !== "all" && <input type="hidden" name="period" value={f.period} />}
          <Input name="q" defaultValue={f.q ?? ""} placeholder="Search sale, client or lead" aria-label="Search deals" className="w-64" />
          <Button type="submit" variant="secondary">Search</Button>
        </form>
      </div>

      <Card className="overflow-hidden">
        {data.deals.length === 0 ? (
          <div className="p-5"><Empty title={all ? "No deals match" : "No deals yet"}>{!all && "Sales recorded from a lead's page appear here."}</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Sale</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">Setter</th>
                  <th className="px-3 py-2 font-medium">Closer</th>
                  <th className="px-3 py-2 text-right font-medium">Value</th>
                  <th className="px-3 py-2 text-right font-medium">Agency revenue</th>
                  <th className="px-5 py-2 font-medium">Closed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.deals.map((d) => (
                  <tr key={d.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <Link href={`/deals/${d.id}`} className="font-medium hover:text-accent">{d.title}</Link>
                      <div className="text-xs text-muted">{d.opportunity?.lead.fullName ?? "No linked lead"}</div>
                    </td>
                    <td className="px-3 py-3"><Badge tone={DEAL_STATUS_TONE[d.status]}>{DEAL_STATUS_LABELS[d.status]}</Badge></td>
                    <td className="px-3 py-3 text-xs">{d.client.companyName}<div className="text-muted">{d.campaign?.name}</div></td>
                    <td className="px-3 py-3 text-xs">{name(d.setter)}</td>
                    <td className="px-3 py-3 text-xs">{name(d.closer)}</td>
                    <td className={cn("px-3 py-3 text-right tabular-nums", (d.status === "CANCELLED" || d.status === "REFUNDED") && "text-subtle line-through")}>{formatMoney(d.dealValue, d.currency, true)}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-muted">{formatMoney(d.agencyRevenue, d.currency, true)}</td>
                    <td className="px-5 py-3 text-xs tabular-nums text-muted">{dateFmt(d.closedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-muted">
          <span>{periodLabel}, by close date. Totals in {data.currency}; other currencies are left out.</span>
          {data.pages > 1 && (
            <div className="flex items-center gap-2">
              <span>{formatNumber((f.page - 1) * DEAL_PAGE_SIZE + 1)}–{formatNumber(Math.min(f.page * DEAL_PAGE_SIZE, data.total))} of {formatNumber(data.total)}</span>
              {f.page > 1 && <Link className="rounded border border-border px-2.5 py-1 hover:text-fg" href={href(f, { page: f.page - 1 })}>Previous</Link>}
              {f.page < data.pages && <Link className="rounded border border-border px-2.5 py-1 hover:text-fg" href={href(f, { page: f.page + 1 })}>Next</Link>}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
