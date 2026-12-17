import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/guards";
import { isPeriod, PERIODS } from "@/lib/dates";
import { formatMoney, formatNumber } from "@/lib/format";
import { COMMISSION_STATUS_LABELS } from "@/lib/finance";
import { getFinanceOverview, type BaseMoney } from "@/server/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Empty } from "@/components/ui/empty";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { RevenueChart } from "@/components/dashboard/charts";
import { unconvertedText } from "@/components/finance/money";

export const metadata: Metadata = { title: "Financial Centre" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export default async function FinancePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  if (!user.permissions.has("finance.view")) redirect("/finance/commissions");
  const sp = await searchParams;
  const period = isPeriod(sp.period) ? sp.period : "month";
  const o = await getFinanceOverview(user, period);
  const m = (x: BaseMoney | number) => formatMoney(typeof x === "number" ? x : x.total, o.base, true);
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? "";
  const note = unconvertedText(o.unconverted);
  const statuses = (["PENDING", "VERIFIED", "APPROVED", "PAYABLE", "PAID"] as const).map((s) => ({ s, ...o.commissions[s] }));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="06 · Financial Centre"
        title="Financial Centre"
        description={`Cash in, cash out and what's owed, from recorded payments, expenses and invoices. Totals in ${o.base}.`}
        actions={<PeriodPicker value={period} />}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Cash received" value={m(o.cash)} hint={`${periodLabel} · client payments`} tone="success" />
        <Stat label="Expenses" value={m(o.expenses)} hint={periodLabel} />
        <Stat label="Commission paid out" value={m(o.payouts)} hint={periodLabel} />
        <Stat label="Net profit" value={m(o.net)} hint="Cash received − expenses − commission paid" tone={o.net < 0 ? "danger" : o.net > 0 ? "success" : undefined} />
      </div>
      {note && <p className="text-xs text-warning">{note}. <Link href="/finance/rates" className="underline">Add exchange rates</Link> to include them.</p>}

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card>
          <CardHeader title="Profit and loss, last 6 months" description="Cash received against expenses plus commission payouts, by month." />
          <CardBody>
            <RevenueChart data={o.chart} currency={o.base} costLabel="Costs" />
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-subtle"><th className="py-1 font-medium">Net</th>{o.chart.map((c) => <th key={c.label} className="py-1 text-right font-medium">{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  <tr><td className="py-1 text-muted">{o.base}</td>{o.chart.map((c) => <td key={c.label} className={`py-1 text-right tabular-nums ${c.net < 0 ? "text-danger" : ""}`}>{formatMoney(c.net, o.base, true)}</td>)}</tr>
                </tbody>
              </table>
            </div>
          </CardBody>
        </Card>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Owed to the agency" action={<Link href="/finance/invoices" className="text-xs text-accent hover:underline">Invoices</Link>} />
            <CardBody className="space-y-3">
              <div className="flex items-baseline justify-between"><span className="text-sm text-muted">Outstanding</span><span className="text-lg font-semibold tabular-nums">{m(o.outstanding)}</span></div>
              <div className="flex items-baseline justify-between"><span className="text-sm text-muted">Overdue</span><span className={`text-lg font-semibold tabular-nums ${o.overdue.count ? "text-danger" : ""}`}>{m(o.overdue)}</span></div>
              <p className="text-[11px] text-subtle">{formatNumber(o.outstanding.count)} open invoice{o.outstanding.count === 1 ? "" : "s"}, {formatNumber(o.overdue.count)} past due.</p>
              {o.overdueInvoices.length > 0 && (
                <ul className="divide-y divide-border border-t border-border text-xs">
                  {o.overdueInvoices.map((i) => (
                    <li key={i.id} className="flex items-center gap-2 py-2">
                      <Link href={`/finance/invoices/${i.id}`} className="min-w-0 flex-1 truncate hover:text-accent">{i.number} · {i.client}</Link>
                      <span className="text-danger">due {dateFmt(i.dueAt)}</span>
                      <span className="tabular-nums">{formatMoney(i.remaining, i.currency, true)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Next 30 days" description="Expected, not yet received or paid." />
            <CardBody className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-muted">Invoices falling due ({o.forecast.invoicesDue})</span><span className="tabular-nums">{m(o.forecast.expectedIn)}</span></div>
              <div className="flex justify-between"><span className="text-muted">Approved & payable commission</span><span className="tabular-nums">{m(o.forecast.expectedOut)}</span></div>
              <p className="text-[11px] text-subtle">Based on open invoice balances and commissions already approved. It assumes clients pay on time.</p>
            </CardBody>
          </Card>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-3">
        <Breakdown title="Revenue by client" rows={o.byClient} base={o.base} empty="No client payments in this period." hrefFor={(id) => (id === "_none" ? null : `/clients/${id}`)} />
        <Breakdown title="Revenue by campaign" rows={o.byCampaign} base={o.base} empty="No client payments in this period." hint="Payments settling an invoice for a sale in a campaign." hrefFor={(id) => (id === "_none" ? null : `/campaigns/${id}`)} />
        <Card>
          <CardHeader title="Commissions" description="All records in your access, by stage." action={<Link href="/finance/commissions" className="text-xs text-accent hover:underline">Open</Link>} />
          <ul className="divide-y divide-border text-sm">
            {statuses.map((x) => (
              <li key={x.s} className="flex items-center gap-2 px-5 py-2.5">
                <Link href={`/finance/commissions?status=${x.s}`} className="flex-1 hover:text-accent">{COMMISSION_STATUS_LABELS[x.s]}</Link>
                <span className="text-xs text-muted">{formatNumber(x.count)}</span>
                <span className="w-24 text-right tabular-nums">{m(x)}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>
    </div>
  );
}

function Breakdown({ title, rows, base, empty, hint, hrefFor }: { title: string; rows: (BaseMoney & { id: string; name: string; payments: number })[]; base: string; empty: string; hint?: string; hrefFor: (id: string) => string | null }) {
  const max = Math.max(...rows.map((r) => r.total), 1);
  return (
    <Card>
      <CardHeader title={title} description={hint} />
      {rows.length === 0 ? (
        <CardBody><Empty title={empty} /></CardBody>
      ) : (
        <ul className="space-y-2.5 p-5 text-sm">
          {rows.slice(0, 8).map((r) => {
            const href = hrefFor(r.id);
            const extra = unconvertedText(r.unconverted);
            return (
              <li key={r.id}>
                <div className="flex justify-between gap-2">
                  {href ? <Link href={href} className="truncate hover:text-accent">{r.name}</Link> : <span className="truncate text-muted">{r.name}</span>}
                  <span className="tabular-nums">{formatMoney(r.total, base, true)}</span>
                </div>
                <div className="mt-1 h-1.5 rounded-full bg-surface-3"><div className="h-1.5 rounded-full bg-accent" style={{ width: `${(r.total / max) * 100}%` }} /></div>
                {extra && <div className="mt-0.5 text-[11px] text-warning">{extra}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
