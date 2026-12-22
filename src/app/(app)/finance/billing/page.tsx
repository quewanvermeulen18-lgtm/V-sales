import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { billableMonths } from "@/lib/billing";
import { formatMoney } from "@/lib/format";
import { INVOICE_STATUS_LABELS } from "@/lib/finance";
import { INVOICE_STATUS_TONE } from "@/lib/status-tones";
import { feesForMonth } from "@/server/billing";
import { createFeeInvoiceAction } from "@/server/actions/finance";
import { ActionForm, Field } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";

export const metadata: Metadata = { title: "Monthly fees" };

export default async function BillingPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("finance.view");
  const months = billableMonths();
  const wanted = (await searchParams).month;
  const month = months.find((m) => m.key === wanted) ?? months[0]!;
  const rows = await feesForMonth(user, month);
  const canBill = user.permissions.has("finance.manage");
  const dueDate = new Date();
  dueDate.setUTCDate(dueDate.getUTCDate() + 7);
  const due = dueDate.toISOString().slice(0, 10);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="06 · Financial Centre" title="Monthly fees" description="Monthly fees and fees for meetings held, from each client's agreement. Commission on sales is invoiced from the sale itself." />
      <form method="get" className="flex items-end gap-2">
        <div className="w-56">
          <Select name="month" defaultValue={month.key} aria-label="Month">
            {months.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </Select>
        </div>
        <Button type="submit" variant="secondary">Show</Button>
      </form>
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-5"><Empty title={`No fees for ${month.label}`}>Add a monthly fee or meeting fee to a client&apos;s agreement on their Manage page.</Empty></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Client</th><th className="px-3 py-2 text-right font-medium">Monthly fee</th><th className="px-3 py-2 text-right font-medium">Meetings held</th><th className="px-3 py-2 text-right font-medium">Total</th><th className="px-5 py-2 font-medium">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.agreementId}>
                    <td className="px-5 py-3"><Link href={`/clients/${r.clientId}`} className="font-medium hover:text-accent">{r.client}</Link><div className="text-xs text-muted">{r.name}</div></td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.monthlyFee === null ? "—" : formatMoney(r.base, r.currency)}{r.monthlyFee !== null && r.days < month.days && <div className="text-xs text-muted">{r.days} of {month.days} days</div>}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{r.meetingFee === null ? "—" : formatMoney(r.meetingTotal, r.currency)}{r.meetingFee !== null && <div className="text-xs text-muted">{r.meetings} × {formatMoney(r.meetingFee, r.currency)}</div>}</td>
                    <td className="px-3 py-3 text-right font-medium tabular-nums">{formatMoney(r.total, r.currency)}</td>
                    <td className="px-5 py-3">
                      {r.invoice ? (
                        <span className="flex items-center gap-2"><Link href={`/finance/invoices/${r.invoice.id}`} className="hover:text-accent">{r.invoice.number}</Link><Badge tone={INVOICE_STATUS_TONE[r.invoice.status]}>{INVOICE_STATUS_LABELS[r.invoice.status]}</Badge></span>
                      ) : r.total <= 0 ? (
                        <span className="text-xs text-muted">Nothing to bill</span>
                      ) : canBill ? (
                        <ActionForm action={createFeeInvoiceAction} submitLabel="Draft invoice" submitVariant="secondary" inlineSubmit>
                          <input type="hidden" name="agreementId" value={r.agreementId} />
                          <input type="hidden" name="month" value={month.key} />
                          <Field name="dueAt" label="Due" htmlFor={`due-${r.agreementId}`}><Input id={`due-${r.agreementId}`} name="dueAt" type="date" defaultValue={due} /></Field>
                        </ActionForm>
                      ) : (
                        <span className="text-xs text-muted">Not invoiced</span>
                      )}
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
