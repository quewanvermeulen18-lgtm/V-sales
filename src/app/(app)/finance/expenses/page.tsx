import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { isPeriod, PERIODS } from "@/lib/dates";
import { formatMoney, formatNumber } from "@/lib/format";
import { dateInput } from "@/lib/forms";
import { expenseCategoryLabel } from "@/lib/finance";
import { listExpenses } from "@/server/finance";
import { campaignOptions, clientOptions } from "@/server/options";
import { saveExpenseAction } from "@/server/actions/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Empty } from "@/components/ui/empty";
import { Stat } from "@/components/ui/stat";
import { ActionForm } from "@/components/forms/form";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { ExpenseFields } from "@/components/finance/expense-fields";
import { unconvertedText } from "@/components/finance/money";

export const metadata: Metadata = { title: "Expenses" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("finance.view");
  const sp = await searchParams;
  const period = isPeriod(sp.period) ? sp.period : "month";
  const canManage = user.permissions.has("finance.manage");
  const [data, campaigns, clients] = await Promise.all([listExpenses(period), canManage ? campaignOptions(user) : [], canManage ? clientOptions(user) : []]);
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? "";
  const today = dateInput(new Date());
  const note = unconvertedText(data.total.unconverted);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="06 · Financial Centre" title="Expenses" description="Operating costs. Edits keep a before/after record in the audit log." actions={<PeriodPicker value={period} />} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Total expenses" value={formatMoney(data.total.total, data.base, true)} hint={`${periodLabel} · ${formatNumber(data.expenses.length)} entries`} />
        {data.categories.slice(0, 3).map((c) => (
          <Stat key={c.category} label={expenseCategoryLabel(c.category)} value={formatMoney(c.total, data.base, true)} hint={`${formatNumber(c.count)} entries`} />
        ))}
      </div>
      {note && <p className="text-xs text-warning">{note}. <Link href="/finance/rates" className="underline">Add exchange rates</Link> to include them.</p>}

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <Card className="overflow-hidden">
          <CardHeader title="Entries" description={periodLabel} />
          {data.expenses.length === 0 ? (
            <CardBody><Empty title="No expenses in this period" /></CardBody>
          ) : (
            <ul className="divide-y divide-border">
              {data.expenses.map((e) => (
                <li key={e.id} className="px-5 py-3 text-sm">
                  <div className="flex flex-wrap items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{e.description}</div>
                      <div className="text-xs text-muted">
                        {expenseCategoryLabel(e.category)}{e.vendor ? ` · ${e.vendor}` : ""} · {dateFmt(e.incurredAt)}
                        {e.campaign && <> · <Link href={`/campaigns/${e.campaign.id}`} className="hover:text-accent">{e.campaign.name}</Link></>}
                        {e.client && <> · <Link href={`/clients/${e.client.id}`} className="hover:text-accent">{e.client.companyName}</Link></>}
                      </div>
                    </div>
                    <span className="tabular-nums">{formatMoney(e.amount, e.currency)}</span>
                  </div>
                  {canManage && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-accent">Edit</summary>
                      <ActionForm action={saveExpenseAction} submitLabel="Save" pendingLabel="Saving…" className="mt-3">
                        <ExpenseFields e={{ id: e.id, category: e.category, description: e.description, vendor: e.vendor, amount: e.amount.toFixed(2), currency: e.currency, incurredAt: dateInput(e.incurredAt), campaignId: e.campaignId, clientId: e.clientId }} campaigns={campaigns} clients={clients} currency={data.base} today={today} />
                      </ActionForm>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {canManage && (
          <Card>
            <CardHeader title="Record an expense" />
            <CardBody>
              <ActionForm action={saveExpenseAction} submitLabel="Record expense" pendingLabel="Saving…" resetOnSuccess>
                <ExpenseFields campaigns={campaigns} clients={clients} currency={data.base} today={today} />
              </ActionForm>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
