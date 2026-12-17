import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatDateTime, formatMoney } from "@/lib/format";
import { dateInput } from "@/lib/forms";
import { DEAL_STATUS_LABELS, isDealEditable, nextDealStatuses } from "@/lib/sales-ops";
import { DEAL_STATUS_TONE } from "@/lib/status-tones";
import { clientAgreementTerms, creditableEmployees, getDealDetail } from "@/server/deals";
import { generateDealCommissionsAction, setDealStatusAction, updateDealAction } from "@/server/actions/deals";
import { ActionForm, Field } from "@/components/forms/form";
import { DealFields } from "@/components/deals/deal-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";

export const metadata: Metadata = { title: "Deal" };

const name = (p: { firstName: string; lastName: string } | null) => (p ? `${p.firstName} ${p.lastName}`.trim() : "—");
const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: process.env.AGENCY_TIMEZONE || "Africa/Johannesburg" });
const ACTION_LABEL: Record<string, string> = {
  "deal.create": "Sale recorded",
  "deal.update": "Sale edited",
  "deal.confirmed": "Confirmed",
  "deal.cancelled": "Cancelled",
  "deal.refunded": "Refunded",
};
const PARTY: Record<string, string> = { SETTER: "Setter", CLOSER: "Closer", MANAGER_OVERRIDE: "Manager override", MANAGEMENT: "Management", CLIENT: "Client" };

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("deals.view");
  const { id } = await params;
  const d = await getDealDetail(user, id);
  if (!d) notFound();
  const canManage = user.permissions.has("deals.manage");
  const ownOnly = user.scope === "OWN" || user.scope === "CLIENT";
  const transitions = canManage ? nextDealStatuses(d.status).filter((s) => !ownOnly || (d.status === "PENDING" && s === "CANCELLED")) : [];
  const editable = canManage && isDealEditable(d.status);
  const leadId = d.opportunity?.lead.id ?? null;
  const [people, terms] = editable ? await Promise.all([creditableEmployees(user, leadId), clientAgreementTerms(d.clientId, d.closedAt)]) : [[], null];

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <PageHeader
        eyebrow={<Link href="/deals" className="hover:underline">Deals</Link>}
        title={d.title}
        description={`${d.client.companyName}${d.campaign ? ` · ${d.campaign.name}` : ""} · closed ${dateFmt(d.closedAt)}`}
        actions={<Badge tone={DEAL_STATUS_TONE[d.status]} className="text-xs">{DEAL_STATUS_LABELS[d.status]}</Badge>}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Info label="Sale value" value={formatMoney(d.dealValue, d.currency)} />
        <Info label="Agency revenue" value={formatMoney(d.agencyRevenue, d.currency)} />
        <Info label="Setter" value={name(d.setter)} />
        <Info label="Closer" value={name(d.closer)} />
        <Info label="Lead" value={d.opportunity ? <Link href={`/crm/${d.opportunity.lead.id}`} className="hover:text-accent">{d.opportunity.lead.fullName}</Link> : "—"} />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          {user.permissions.has("commissions.view") && (
            <Card>
              <CardHeader title="Commissions" description="Created when the sale is confirmed; approved and paid in the Financial Centre." action={<Link href="/finance/commissions" className="text-xs text-accent hover:underline">Open</Link>} />
              {d.commissions.length === 0 ? (
                <CardBody><p className="text-xs text-muted">No commission records for this sale yet.</p></CardBody>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {d.commissions.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 px-5 py-2.5">
                      <span className="min-w-0 flex-1 truncate">{name(c.employee)} <span className="text-xs text-muted">· {PARTY[c.party] ?? c.party}</span></span>
                      <span className="tabular-nums">{formatMoney(c.amount, c.currency)}</span>
                      <Badge tone={c.status === "PAID" ? "success" : c.status === "VOID" ? "danger" : "warning"}>{c.status.toLowerCase()}</Badge>
                    </li>
                  ))}
                </ul>
              )}
              {d.status === "CONFIRMED" && user.permissions.has("finance.manage") && (
                <div className="border-t border-border px-5 py-3">
                  <ActionForm action={generateDealCommissionsAction} submitLabel="Check for missing commissions" pendingLabel="Checking…" submitVariant="secondary" inlineSubmit>
                    <input type="hidden" name="id" value={d.id} />
                    <p className="flex-1 text-xs text-muted">Creates any record that is missing, e.g. after adding an agreement. Existing records never change.</p>
                  </ActionForm>
                </div>
              )}
            </Card>
          )}

          <Card>
            <CardHeader title="History" description="From the audit log." />
            {d.history.length === 0 ? (
              <CardBody><p className="text-xs text-muted">No recorded changes (this sale predates the audit trail).</p></CardBody>
            ) : (
              <ol className="divide-y divide-border">
                {d.history.map((h) => {
                  const reason = h.after && typeof h.after === "object" && "reason" in h.after ? String((h.after as { reason?: unknown }).reason ?? "") : "";
                  return (
                    <li key={h.id} className="px-5 py-2.5 text-sm">
                      <span className="font-medium">{ACTION_LABEL[h.action] ?? h.action}</span>
                      {reason && <span className="text-muted">: {reason}</span>}
                      <div className="text-[11px] text-subtle">{h.actor?.name ?? "System"} · {formatDateTime(h.createdAt)}</div>
                    </li>
                  );
                })}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          {transitions.length > 0 && (
            <Card>
              <CardHeader
                title="Update status"
                description={d.status === "PENDING" ? "Confirm once the client has confirmed the sale. Commissions are only generated for confirmed sales." : "Refunds and cancellations void unpaid commissions; paid ones are deducted from the person's next payout."}
              />
              <CardBody className="space-y-4">
                {transitions.map((s) => (
                  <ActionForm key={s} action={setDealStatusAction} submitLabel={s === "CONFIRMED" ? "Confirm sale" : s === "REFUNDED" ? "Mark refunded" : "Cancel sale"} submitVariant={s === "CONFIRMED" ? "primary" : "danger"}>
                    <input type="hidden" name="id" value={d.id} />
                    <input type="hidden" name="status" value={s} />
                    {s !== "CONFIRMED" && (
                      <Field name="reason" label={s === "REFUNDED" ? "Refund reason" : "Cancellation reason"}><Input id={`reason-${s}`} name="reason" maxLength={500} /></Field>
                    )}
                  </ActionForm>
                ))}
              </CardBody>
            </Card>
          )}
          {!editable && canManage && d.status !== "PENDING" && (
            <p className="text-xs text-muted">Figures are locked once a sale is {DEAL_STATUS_LABELS[d.status].toLowerCase()}, so commissions and reports stay consistent.</p>
          )}
        </div>
      </div>

      {editable && (
        <Card>
          <details>
            <summary className="cursor-pointer px-5 py-4 text-sm font-semibold">Edit sale</summary>
            <div className="border-t border-border p-5">
              <ActionForm action={updateDealAction} submitLabel="Save changes">
                <input type="hidden" name="id" value={d.id} />
                <DealFields
                  people={people}
                  terms={terms}
                  d={{ title: d.title, dealValue: d.dealValue, agencyRevenue: d.agencyRevenue, currency: d.currency, closedAt: dateInput(d.closedAt), setterId: d.setter?.id ?? null, closerId: d.closer?.id ?? null }}
                />
              </ActionForm>
            </div>
          </details>
        </Card>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 truncate text-sm font-medium">{value}</div>
    </div>
  );
}
