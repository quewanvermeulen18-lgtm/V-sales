import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/auth/guards";
import { dateInput } from "@/lib/forms";
import { isPeriod, PERIODS, type Period } from "@/lib/dates";
import { formatMoney, formatNumber, formatRate } from "@/lib/format";
import { CAMPAIGN_STATUS_TONE } from "@/lib/status-tones";
import { CAMPAIGN_STATUS_LABELS, getCampaignDetail } from "@/server/campaigns";
import { assignableEmployees } from "@/server/options";
import { addCampaignMemberAction, removeCampaignMemberAction, updateCampaignAction } from "@/server/actions/campaigns";
import { ActionForm, Field } from "@/components/forms/form";
import { CampaignFields } from "@/components/campaigns/campaign-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Stat } from "@/components/ui/stat";
import { Select } from "@/components/ui/input";
import { Empty } from "@/components/ui/empty";
import { PeriodPicker } from "@/components/dashboard/period-picker";
import { SalesTrendChart } from "@/components/dashboard/charts";

export const metadata: Metadata = { title: "Campaign" };

const POSITION: Record<string, string> = {
  FOUNDER: "Founder",
  ADMINISTRATOR: "Admin",
  SALES_MANAGER: "Sales manager",
  APPOINTMENT_SETTER: "Setter",
  SALES_CLOSER: "Closer",
  OPERATIONS: "Operations",
};
const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Goal({ label, actual, goal, money, currency }: { label: string; actual: number; goal: number | null; money?: boolean; currency: string }) {
  const fmt = (v: number) => (money ? formatMoney(v, currency, true) : formatNumber(v));
  const pct = goal ? Math.min(100, Math.round((actual / goal) * 100)) : 0;
  return (
    <Stat
      label={label}
      value={fmt(actual)}
      hint={
        goal ? (
          <span className="block">
            <span className="block">of {fmt(goal)} goal ({goal ? Math.round((actual / goal) * 100) : 0}%)</span>
            <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-surface-3" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} /></span>
          </span>
        ) : undefined
      }
    />
  );
}

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("campaigns.view");
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const period: Period = isPeriod(sp.period) ? sp.period : "all";
  const d = await getCampaignDetail(user, id, period);
  if (!d) notFound();
  const { campaign: c, metrics: m } = d;
  const canManage = user.permissions.has("campaigns.manage");
  const people = canManage ? (await assignableEmployees(user)).filter((p) => !c.members.some((x) => x.employee.id === p.value)) : [];
  const periodLabel = PERIODS.find((p) => p.value === period)?.label ?? "";
  // Goals apply to the whole campaign, so they're only compared when viewing all time with full access.
  const showGoals = period === "all";

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/campaigns" className="hover:underline">Campaigns</Link>}
        title={c.name}
        description={`${c.client.companyName} · ${dateFmt(c.startDate)}${c.endDate ? ` – ${dateFmt(c.endDate)}` : " onwards"}`}
        actions={
          <>
            <Badge tone={CAMPAIGN_STATUS_TONE[c.status]} className="text-xs">{CAMPAIGN_STATUS_LABELS[c.status]}</Badge>
            <PeriodPicker value={period} />
          </>
        }
      />
      {c.objective && <p className="max-w-3xl whitespace-pre-wrap text-sm text-muted">{c.objective}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <Goal label="Leads" actual={m.leads} goal={showGoals ? c.targetLeads : null} currency={d.currency} />
        <Stat label="Qualified" value={formatNumber(m.qualified)} hint={`${formatRate(m.qualified, m.leads)} of leads`} />
        <Goal label="Appointments" actual={m.appointments} goal={showGoals ? c.targetAppointments : null} currency={d.currency} />
        <Stat label="Attended" value={formatNumber(m.attended)} hint={`${formatRate(m.attended, m.appointments)} show rate`} />
        <Goal label="Deals" actual={m.deals} goal={showGoals ? c.targetDeals : null} currency={d.currency} />
        <Stat label="Lead → deal" value={formatRate(m.deals, m.leads)} hint={`${formatRate(m.deals, m.attended)} of attended`} />
        <Goal label="Sales value" actual={m.salesValue} goal={showGoals && c.currency === d.currency ? c.targetRevenue : null} money currency={d.currency} />
        {d.showFinance ? (
          <Stat label="Costs" value={formatMoney(m.costs ?? 0, d.currency, true)} hint={c.budget !== null && c.currency === d.currency ? `Budget ${formatMoney(c.budget, d.currency, true)}` : "Linked expenses"} />
        ) : (
          <Stat label="Agency revenue" value={formatMoney(m.agencyRevenue, d.currency, true)} />
        )}
      </div>
      <p className="-mt-2 text-[11px] text-subtle">{periodLabel}. Counts only records you have access to. Money in {d.currency}; cancelled and refunded deals excluded.</p>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          <Card>
            <CardHeader title="Sales by month" description="Last 6 months, by close date." />
            <CardBody>{d.monthly.every((x) => x.value === 0 && x.deals === 0) ? <Empty title="No sales in the last 6 months" /> : <SalesTrendChart data={d.monthly} currency={d.currency} />}</CardBody>
          </Card>
          <div className="grid gap-5 md:grid-cols-2">
            <Card>
              <CardHeader title="Who made the sales" description={periodLabel} />
              {d.people.length === 0 ? (
                <CardBody><p className="text-xs text-muted">No deals yet.</p></CardBody>
              ) : (
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle"><th className="px-5 py-2 font-medium">Person</th><th className="px-3 py-2 text-right font-medium">Closed</th><th className="px-5 py-2 text-right font-medium">Set</th></tr></thead>
                  <tbody className="divide-y divide-border">
                    {d.people.map((p) => <tr key={p.id}><td className="px-5 py-2.5">{p.name}</td><td className="px-3 py-2.5 text-right tabular-nums">{p.asCloser}</td><td className="px-5 py-2.5 text-right tabular-nums">{p.asSetter}</td></tr>)}
                  </tbody>
                </table>
              )}
            </Card>
            <Card>
              <CardHeader title="Lead sources" description={periodLabel} />
              {d.sources.length === 0 ? (
                <CardBody><p className="text-xs text-muted">No leads yet.</p></CardBody>
              ) : (
                <ul className="divide-y divide-border text-sm">
                  {d.sources.map((s) => (
                    <li key={s.source} className="flex justify-between px-5 py-2.5"><span>{s.source}</span><span className="tabular-nums text-muted">{formatNumber(s.leads)} · {formatRate(s.leads, m.leads)}</span></li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <Link href={`/crm?campaign=${c.id}`} className="inline-block text-sm text-accent hover:underline">See this campaign&apos;s leads in the CRM →</Link>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Team" description={`${c.members.length} ${c.members.length === 1 ? "person" : "people"} assigned`} />
            {c.members.length === 0 ? (
              <CardBody><p className="text-xs text-muted">Nobody is assigned yet.</p></CardBody>
            ) : (
              <ul className="divide-y divide-border">
                {c.members.map(({ employee: e }) => (
                  <li key={e.id} className="flex items-center gap-2 px-5 py-2.5 text-sm">
                    <span className="min-w-0 flex-1 truncate">{e.firstName} {e.lastName}</span>
                    <Badge>{POSITION[e.position] ?? e.position}</Badge>
                    {canManage && (
                      <ActionForm action={removeCampaignMemberAction} submitLabel="Remove" pendingLabel="…" submitVariant="secondary" inlineSubmit>
                        <input type="hidden" name="campaignId" value={c.id} />
                        <input type="hidden" name="employeeId" value={e.id} />
                      </ActionForm>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canManage && people.length > 0 && (
              <CardBody className="border-t border-border">
                <ActionForm action={addCampaignMemberAction} submitLabel="Add" inlineSubmit resetOnSuccess>
                  <input type="hidden" name="campaignId" value={c.id} />
                  <Field name="employeeId" label="Add a person" className="min-w-0 flex-1">
                    <Select id="employeeId" name="employeeId" defaultValue="">
                      <option value="">Choose…</option>
                      {people.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
                    </Select>
                  </Field>
                </ActionForm>
              </CardBody>
            )}
          </Card>
        </div>
      </div>

      {canManage && (
        <Card>
          <details>
            <summary className="cursor-pointer px-5 py-4 text-sm font-semibold">Edit campaign</summary>
            <div className="border-t border-border p-5">
              <ActionForm action={updateCampaignAction} submitLabel="Save changes">
                <input type="hidden" name="id" value={c.id} />
                <CampaignFields
                  d={{ ...c, startDate: dateInput(c.startDate), endDate: dateInput(c.endDate) }}
                />
              </ActionForm>
            </div>
          </details>
        </Card>
      )}
    </div>
  );
}
