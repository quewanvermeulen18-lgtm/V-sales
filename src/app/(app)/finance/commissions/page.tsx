import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatMoney, formatNumber } from "@/lib/format";
import { dateInput } from "@/lib/forms";
import {
  canVoid,
  COMMISSION_PARTY_LABELS,
  COMMISSION_STATUSES,
  COMMISSION_STATUS_LABELS,
  STEP_LABEL,
  STEP_PERMISSION,
  stepRefusal,
  type CommissionStatus,
  type CommissionStep,
} from "@/lib/finance";
import { listCommissions, listOpenClawbacks, parseCommissionFilters, payoutQueue, type CommissionFilters } from "@/server/commissions";
import { recordPayoutAction } from "@/server/actions/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import type { Tone } from "@/components/ui/badge";
import { ActionForm, Field } from "@/components/forms/form";
import { CommissionTable, type CommissionRowView } from "@/components/finance/commission-table";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Commissions" };

const TONE: Record<CommissionStatus, Tone> = { PENDING: "warning", VERIFIED: "accent", APPROVED: "accent", PAYABLE: "success", PAID: "success", VOID: "danger" };
const STEPS: CommissionStep[] = ["verify", "approve", "payable"];
const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: process.env.AGENCY_TIMEZONE || "Africa/Johannesburg" });

function href(f: CommissionFilters, patch: Partial<CommissionFilters>) {
  const n = { ...f, ...patch };
  const p = new URLSearchParams();
  if (n.status) p.set("status", n.status);
  if (n.employeeId) p.set("employee", n.employeeId);
  if (n.mine) p.set("mine", "1");
  const s = p.toString();
  return s ? `/finance/commissions?${s}` : "/finance/commissions";
}

export default async function CommissionsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("commissions.view");
  const sp = await searchParams;
  const f = parseCommissionFilters(sp);
  const canPay = user.permissions.has("commissions.pay") && user.permissions.has("finance.manage");
  const [data, queue, clawbacks] = await Promise.all([listCommissions(user, f), canPay ? payoutQueue(user) : Promise.resolve([]), listOpenClawbacks(user)]);
  const steps = STEPS.filter((s) => user.permissions.has(STEP_PERMISSION[s]));
  const canVoidAny = user.permissions.has("commissions.approve");
  const all = Object.values(data.counts).reduce((a, b) => a + b, 0);
  const filteredEmployee = f.employeeId ? data.rows.find((r) => r.employee.id === f.employeeId)?.employee : null;
  const name = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();

  const rows: CommissionRowView[] = data.rows.map((r) => {
    const trail = [
      r.verifiedBy && `Verified by ${r.verifiedBy.name}`,
      r.approvedBy && `approved by ${r.approvedBy.name}`,
      r.payment && `paid ${dateFmt(r.payment.paidAt)}${r.payment.reference ? ` (ref ${r.payment.reference})` : ""}`,
    ].filter(Boolean).join(", ");
    return {
      id: r.id,
      employee: name(r.employee),
      party: COMMISSION_PARTY_LABELS[r.party] ?? r.party,
      dealId: r.deal.id,
      deal: r.deal.title,
      client: `${r.deal.client.companyName} · closed ${dateFmt(r.deal.closedAt)}`,
      amount: formatMoney(r.amount, r.currency),
      basis: `on ${formatMoney(r.basisAmount, r.currency, true)}`,
      agreement: r.agreement.name,
      status: r.status,
      statusLabel: COMMISSION_STATUS_LABELS[r.status],
      tone: TONE[r.status],
      trail,
      steps: steps.filter((s) => !stepRefusal(s, { status: r.status, employeeUserId: r.employee.userId, verifiedById: r.verifiedById }, user.id)),
      voidable: canVoidAny && canVoid(r.status) && r.employee.userId !== user.id,
    };
  });

  const totals = (s: CommissionStatus) => data.totals[s].map((t) => formatMoney(t.amount, t.currency, true)).join(" + ") || formatMoney(0, process.env.BASE_CURRENCY || "USD", true);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="06 · Financial Centre"
        title="Commissions"
        description="Created automatically when a sale is confirmed. Each record moves Pending → Verified → Approved → Payable, and is only Paid through a recorded payout."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(["PENDING", "APPROVED", "PAYABLE", "PAID"] as const).map((s) => (
          <div key={s} className="rounded-xl border border-border bg-surface px-4 py-3.5">
            <div className="text-xs font-medium text-muted">{s === "PENDING" ? "Waiting for verification" : COMMISSION_STATUS_LABELS[s]}</div>
            <div className="mt-1.5 text-xl font-semibold tabular-nums">{totals(s)}</div>
            <div className="mt-1 text-[11px] text-subtle">{formatNumber(data.counts[s])} record{data.counts[s] === 1 ? "" : "s"}</div>
          </div>
        ))}
      </div>

      {sp.paid && <p role="status" className="rounded-lg border border-success/40 bg-success-soft px-4 py-2.5 text-sm text-success">Payout recorded. The commissions below are now paid against that payment.</p>}

      {canPay && (
        <Card>
          <CardHeader title="Payout queue" description="Payable commissions per person. Recording the payout marks them paid against that payment." />
          {queue.length === 0 ? (
            <div className="p-5"><Empty title="Nothing to pay out">Commissions appear here once they are marked payable.</Empty></div>
          ) : (
            <ul className="divide-y divide-border">
              {queue.map((q) => (
                <li key={`${q.employeeId}-${q.currency}`} className="px-5 py-3">
                  <div className="flex flex-wrap items-center gap-3 text-sm">
                    <Link href={href(f, { employeeId: q.employeeId, status: "PAYABLE" })} className="min-w-0 flex-1 font-medium hover:text-accent">{q.name}</Link>
                    <span className="text-xs text-muted">{formatNumber(q.records)} record{q.records === 1 ? "" : "s"}</span>
                    <span className="font-semibold tabular-nums">{formatMoney(q.amount, q.currency)}</span>
                  </div>
                  {q.deducted > 0 && <p className="mt-1 text-xs text-warning">Less {formatMoney(q.deducted, q.currency)} clawback · pays {formatMoney(q.net, q.currency)}</p>}
                  {q.userId === user.id ? (
                    <p className="mt-1 text-xs text-muted">Your own commissions are paid out by someone else.</p>
                  ) : (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-accent">Record payout</summary>
                      <ActionForm action={recordPayoutAction} submitLabel={`Pay ${formatMoney(q.net, q.currency)}`} pendingLabel="Recording…" inlineSubmit className="mt-2">
                        <input type="hidden" name="employeeId" value={q.employeeId} />
                        <input type="hidden" name="currency" value={q.currency} />
                        <Field name="paidAt" label="Paid on" htmlFor={`pd-${q.employeeId}-${q.currency}`}><Input id={`pd-${q.employeeId}-${q.currency}`} name="paidAt" type="date" defaultValue={dateInput(new Date())} /></Field>
                        <Field name="reference" label="Payment reference" htmlFor={`pr-${q.employeeId}-${q.currency}`}><Input id={`pr-${q.employeeId}-${q.currency}`} name="reference" placeholder="Bank reference" maxLength={120} /></Field>
                        <Field name="method" label="Method" htmlFor={`pm-${q.employeeId}-${q.currency}`}><Input id={`pm-${q.employeeId}-${q.currency}`} name="method" defaultValue="Bank transfer" maxLength={60} /></Field>
                      </ActionForm>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {clawbacks.length > 0 && (
        <Card>
          <CardHeader title="Clawbacks being recovered" description="Paid commissions on sales that were later refunded or cancelled. Deducted automatically from the person's next payouts." />
          <ul className="divide-y divide-border text-sm">
            {clawbacks.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 px-5 py-2.5">
                <span className="min-w-0 flex-1"><span className="font-medium">{c.name}</span> <span className="text-xs text-muted">· <Link href={`/deals/${c.deal.id}`} className="hover:text-accent">{c.deal.title}</Link> · {c.reason}</span></span>
                {c.recovered > 0 && <span className="text-xs text-muted">{formatMoney(c.recovered, c.currency)} recovered</span>}
                <span className="tabular-nums text-warning">{formatMoney(c.outstanding, c.currency)} owed</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <nav aria-label="Commission status" className="flex gap-1.5 overflow-x-auto pb-1">
          <Link href={href(f, { status: undefined })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", !f.status ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            All <span className="ml-1 font-semibold tabular-nums">{formatNumber(all)}</span>
          </Link>
          {COMMISSION_STATUSES.map((s) => (
            <Link key={s} href={href(f, { status: s })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", f.status === s ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
              {COMMISSION_STATUS_LABELS[s]} <span className="ml-1 font-semibold tabular-nums">{formatNumber(data.counts[s])}</span>
            </Link>
          ))}
        </nav>
        <div className="flex gap-2 text-xs lg:ml-auto">
          {user.employeeId && (
            <Link href={href(f, { mine: !f.mine, employeeId: undefined })} className={cn("rounded-lg border px-3 py-2", f.mine ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>Only mine</Link>
          )}
          {f.employeeId && (
            <Link href={href(f, { employeeId: undefined })} className="rounded-lg border border-accent bg-accent-soft px-3 py-2 text-fg">{filteredEmployee ? name(filteredEmployee) : "One person"} ✕</Link>
          )}
        </div>
      </div>

      <Card className="overflow-hidden">
        <CommissionTable
          rows={rows}
          steps={steps.map((s) => ({ step: s, label: STEP_LABEL[s] }))}
          empty={<Empty title={all ? "No commissions match" : "No commissions yet"}>{!all && "Records are created when a sale with a setter or closer is confirmed and they have an agreement."}</Empty>}
        />
        <div className="border-t border-border px-5 py-3 text-xs text-muted">
          Nobody can move their own commission forward, and the person who verifies a record can&apos;t also approve it. Every step is in the audit log.
        </div>
      </Card>
    </div>
  );
}
