import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatMoney, formatNumber } from "@/lib/format";
import { INVOICE_STATUSES, INVOICE_STATUS_LABELS } from "@/lib/finance";
import { INVOICE_STATUS_TONE } from "@/lib/status-tones";
import { listInvoices, parseInvoiceFilters, type InvoiceFilters } from "@/server/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Invoices" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function href(f: InvoiceFilters, patch: Partial<InvoiceFilters>) {
  const n = { ...f, ...patch };
  const p = new URLSearchParams();
  if (n.status) p.set("status", n.status);
  if (n.clientId) p.set("client", n.clientId);
  const s = p.toString();
  return s ? `/finance/invoices?${s}` : "/finance/invoices";
}

export default async function InvoicesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("finance.view");
  const f = parseInvoiceFilters(await searchParams);
  const data = await listInvoices(user, f);
  const client = f.clientId ? data.invoices[0]?.client : null;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="06 · Financial Centre"
        title="Invoices"
        description="What clients owe the agency. An invoice is paid by recording the payments received against it."
        actions={user.permissions.has("finance.manage") ? <Link href="/finance/invoices/new" className="inline-flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">New invoice</Link> : undefined}
      />

      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Invoice status" className="flex gap-1.5 overflow-x-auto pb-1">
          <Link href={href(f, { status: undefined })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", !f.status ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            All <span className="ml-1 font-semibold tabular-nums">{formatNumber(data.total)}</span>
          </Link>
          {INVOICE_STATUSES.map((s) => (
            <Link key={s} href={href(f, { status: s })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", f.status === s ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
              {INVOICE_STATUS_LABELS[s]} <span className="ml-1 font-semibold tabular-nums">{formatNumber(data.counts[s])}</span>
            </Link>
          ))}
        </nav>
        {f.clientId && <Link href={href(f, { clientId: undefined })} className="rounded-lg border border-accent bg-accent-soft px-3 py-2 text-xs">{client?.companyName ?? "One client"} ✕</Link>}
      </div>

      <Card className="overflow-hidden">
        {data.invoices.length === 0 ? (
          <div className="p-5"><Empty title={data.total ? "No invoices match" : "No invoices yet"}>{!data.total && "Create one from a confirmed sale, or for a retainer."}</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Invoice</th>
                  <th className="px-3 py-2 font-medium">Client</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Amount</th>
                  <th className="px-3 py-2 text-right font-medium">Still owed</th>
                  <th className="px-3 py-2 font-medium">Issued</th>
                  <th className="px-5 py-2 font-medium">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.invoices.map((i) => (
                  <tr key={i.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <Link href={`/finance/invoices/${i.id}`} className="font-medium hover:text-accent">{i.number}</Link>
                      {i.deal && <div className="text-xs text-muted">{i.deal.title}</div>}
                    </td>
                    <td className="px-3 py-3 text-xs"><Link href={href(f, { clientId: i.client.id })} className="hover:text-accent">{i.client.companyName}</Link></td>
                    <td className="px-3 py-3"><Badge tone={INVOICE_STATUS_TONE[i.status]}>{INVOICE_STATUS_LABELS[i.status]}</Badge></td>
                    <td className={cn("px-3 py-3 text-right tabular-nums", i.status === "VOID" && "text-subtle line-through")}>{formatMoney(i.amount, i.currency)}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{i.status === "VOID" || i.status === "DRAFT" ? <span className="text-subtle">—</span> : i.remaining > 0 ? formatMoney(i.remaining, i.currency) : <span className="text-success">Paid</span>}</td>
                    <td className="px-3 py-3 text-xs tabular-nums text-muted">{dateFmt(i.issuedAt)}</td>
                    <td className={cn("px-5 py-3 text-xs tabular-nums", i.status === "OVERDUE" ? "text-danger" : "text-muted")}>{dateFmt(i.dueAt)}</td>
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
