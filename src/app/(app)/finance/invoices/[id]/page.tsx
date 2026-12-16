import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatDateTime, formatMoney } from "@/lib/format";
import { dateInput } from "@/lib/forms";
import { INVOICE_STATUS_LABELS } from "@/lib/finance";
import { INVOICE_STATUS_TONE } from "@/lib/status-tones";
import { getInvoiceDetail } from "@/server/finance";
import { recordInvoicePaymentAction, sendInvoiceAction, voidInvoiceAction } from "@/server/actions/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ActionForm, Field } from "@/components/forms/form";

export const metadata: Metadata = { title: "Invoice" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const ACTION: Record<string, string> = { "invoice.create": "Created", "invoice.send": "Marked as sent", "invoice.void": "Voided" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("finance.view");
  const { id } = await params;
  const inv = await getInvoiceDetail(user, id);
  if (!inv) notFound();
  const canManage = user.permissions.has("finance.manage");
  const open = inv.status !== "VOID" && inv.status !== "DRAFT" && inv.remaining > 0;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/finance/invoices" className="hover:underline">Invoices</Link>}
        title={inv.number}
        description={`${inv.client.companyName}${inv.deal ? ` · ${inv.deal.title}` : ""}`}
        actions={<Badge tone={INVOICE_STATUS_TONE[inv.shownStatus]} className="text-xs">{INVOICE_STATUS_LABELS[inv.shownStatus]}</Badge>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Info label="Amount" value={formatMoney(inv.amount, inv.currency)} />
        <Info label="Received" value={formatMoney(inv.paid, inv.currency)} />
        <Info label="Still owed" value={inv.status === "VOID" ? "—" : formatMoney(inv.remaining, inv.currency)} danger={inv.shownStatus === "OVERDUE"} />
        <Info label="Issued · due" value={`${dateFmt(inv.issuedAt)} · ${dateFmt(inv.dueAt)}`} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Payments received" />
            {inv.payments.length === 0 ? (
              <CardBody><p className="text-xs text-muted">No payments recorded yet.</p></CardBody>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {inv.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                    <span className="flex-1">{dateFmt(p.paidAt)} <span className="text-xs text-muted">· {p.method ?? "Payment"}{p.reference ? ` · ref ${p.reference}` : ""} · recorded by {p.recordedBy.name}</span></span>
                    <span className="tabular-nums">{formatMoney(p.amount, p.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <CardHeader title="Details" />
            <CardBody className="grid gap-3 text-sm sm:grid-cols-2">
              <div><div className="text-xs text-muted">Bill to</div><div>{inv.client.legalName ?? inv.client.companyName}</div>{inv.client.address && <div className="whitespace-pre-line text-xs text-muted">{inv.client.address}</div>}{inv.client.email && <div className="text-xs text-muted">{inv.client.email}</div>}</div>
              <div><div className="text-xs text-muted">For</div>{inv.deal ? <Link href={`/deals/${inv.deal.id}`} className="hover:text-accent">{inv.deal.title}</Link> : <span>Not linked to a sale</span>}</div>
              {inv.notes && <div className="sm:col-span-2"><div className="text-xs text-muted">Notes</div><p className="whitespace-pre-line">{inv.notes}</p></div>}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="History" description="From the audit log." />
            <ol className="divide-y divide-border text-sm">
              {inv.history.map((h) => {
                const reason = h.after && typeof h.after === "object" && "reason" in h.after ? String((h.after as { reason?: unknown }).reason ?? "") : "";
                return (
                  <li key={h.id} className="px-5 py-2.5">
                    {ACTION[h.action] ?? h.action} <span className="text-xs text-muted">· {h.actor?.name ?? "System"} · {formatDateTime(h.createdAt)}</span>
                    {reason && <div className="text-xs text-muted">Reason: {reason}</div>}
                  </li>
                );
              })}
              {inv.history.length === 0 && <li className="px-5 py-2.5 text-xs text-muted">No recorded changes (this invoice predates the audit trail).</li>}
            </ol>
          </Card>
        </div>

        {canManage && (
          <div className="space-y-5">
            {open && (
              <Card>
                <CardHeader title="Record a payment" description="Money received from the client. It can't exceed what's still owed." />
                <CardBody>
                  <ActionForm action={recordInvoicePaymentAction} submitLabel="Record payment" pendingLabel="Recording…" resetOnSuccess>
                    <input type="hidden" name="id" value={inv.id} />
                    <Field name="amount" label={`Amount (${inv.currency})`} htmlFor="ip-amount"><Input id="ip-amount" name="amount" inputMode="decimal" defaultValue={inv.remaining.toFixed(2)} /></Field>
                    <Field name="paidAt" label="Received on" htmlFor="ip-date"><Input id="ip-date" name="paidAt" type="date" defaultValue={dateInput(new Date())} /></Field>
                    <Field name="method" label="Method" htmlFor="ip-method"><Input id="ip-method" name="method" defaultValue="Bank transfer" maxLength={60} /></Field>
                    <Field name="reference" label="Reference" htmlFor="ip-ref"><Input id="ip-ref" name="reference" maxLength={120} /></Field>
                  </ActionForm>
                </CardBody>
              </Card>
            )}
            {inv.status === "DRAFT" && (
              <Card>
                <CardHeader title="Draft" description="Mark it as sent once the client has it. Payments can be recorded after that." />
                <CardBody>
                  <ActionForm action={sendInvoiceAction} submitLabel="Mark as sent" pendingLabel="Saving…">
                    <input type="hidden" name="id" value={inv.id} />
                  </ActionForm>
                </CardBody>
              </Card>
            )}
            {inv.status !== "VOID" && inv.payments.length === 0 && (
              <Card>
                <CardHeader title="Void invoice" description="For an invoice issued in error. It stays on record, marked void." />
                <CardBody>
                  <ActionForm action={voidInvoiceAction} submitLabel="Void invoice" pendingLabel="Voiding…" submitVariant="danger">
                    <input type="hidden" name="id" value={inv.id} />
                    <Field name="reason" label="Reason" htmlFor="iv-reason"><Input id="iv-reason" name="reason" maxLength={500} /></Field>
                  </ActionForm>
                </CardBody>
              </Card>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Info({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 text-sm font-semibold tabular-nums ${danger ? "text-danger" : ""}`}>{value}</div>
    </div>
  );
}
