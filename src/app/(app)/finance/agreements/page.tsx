import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatMoney, formatNumber } from "@/lib/format";
import { dateInput } from "@/lib/forms";
import { COMMISSION_PARTY_LABELS, type AgreementTerms } from "@/lib/finance";
import { listEmployeeAgreements } from "@/server/commissions";
import { allEmployeeOptions } from "@/server/options";
import { baseCurrency } from "@/server/dashboard";
import { createEmployeeAgreementAction, endEmployeeAgreementAction } from "@/server/actions/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Select } from "@/components/ui/input";
import { ActionForm, Field } from "@/components/forms/form";
import { AgreementFields } from "@/components/clients/agreement-fields";

export const metadata: Metadata = { title: "Staff commission agreements" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const BASIS: Record<string, string> = { DEAL_VALUE: "sale value", AGENCY_REVENUE: "agency revenue" };

function describe(t: AgreementTerms): string {
  if (t.type === "PERCENTAGE") return `${t.percentageRate}% of ${BASIS[t.basis]}`;
  if (t.type === "FIXED") return `${formatMoney(t.fixedAmount ?? 0, t.currency)} per sale`;
  return `Tiered on ${BASIS[t.basis]}: ${t.tiers.map((x) => `${x.rate}% ${x.max === null ? `above ${formatNumber(x.min)}` : `${formatNumber(x.min)}–${formatNumber(x.max)}`}`).join(", ")}`;
}

export default async function AgreementsPage() {
  const user = await requirePagePermission("finance.view");
  const canManage = user.permissions.has("finance.manage");
  const [agreements, employees] = await Promise.all([listEmployeeAgreements(), canManage ? allEmployeeOptions() : Promise.resolve([])]);
  const now = new Date();
  const live = (a: (typeof agreements)[number]) => a.isActive && a.effectiveFrom <= now && (!a.effectiveTo || a.effectiveTo >= new Date(now.toISOString().slice(0, 10) + "T00:00:00Z"));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="06 · Financial Centre"
        title="Staff commission agreements"
        description="What setters, closers and managers earn per confirmed sale. The agreement in force on the sale's close date is used. Terms can't be edited, so past commissions stay reproducible: end an agreement and add a new one instead."
      />

      <div className="grid gap-5 lg:grid-cols-[1fr_380px]">
        <Card className="overflow-hidden">
          <CardHeader title="Agreements" description={`${formatNumber(agreements.filter(live).length)} in force`} />
          {agreements.length === 0 ? (
            <CardBody><Empty title="No staff agreements yet">Without one, confirmed sales create no commission for that person.</Empty></CardBody>
          ) : (
            <ul className="divide-y divide-border">
              {agreements.map((a) => (
                <li key={a.id} className="flex flex-wrap items-start gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{a.employee ? `${a.employee.firstName} ${a.employee.lastName}` : "—"} <span className="text-xs font-normal text-muted">· {COMMISSION_PARTY_LABELS[a.party] ?? a.party}</span></div>
                    <div className="text-xs text-muted">{a.name} · {describe(a.terms)}</div>
                    <div className="text-[11px] text-subtle">From {dateFmt(a.effectiveFrom)}{a.effectiveTo ? ` to ${dateFmt(a.effectiveTo)}` : ", no end date"} · {formatNumber(a.records)} commission record{a.records === 1 ? "" : "s"}</div>
                  </div>
                  <Badge tone={live(a) ? "success" : a.isActive ? "accent" : "neutral"}>{live(a) ? "In force" : a.isActive ? (a.effectiveFrom > now ? "Starts later" : "Expired") : "Ended"}</Badge>
                  {canManage && a.isActive && (
                    <ActionForm action={endEmployeeAgreementAction} submitLabel="End" pendingLabel="Ending…" submitVariant="secondary" inlineSubmit>
                      <input type="hidden" name="agreementId" value={a.id} />
                    </ActionForm>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {canManage && (
          <Card>
            <CardHeader title="Add an agreement" description="Overlapping agreements for the same person and role are refused." />
            <CardBody>
              <ActionForm action={createEmployeeAgreementAction} submitLabel="Add agreement" pendingLabel="Adding…" resetOnSuccess>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field name="employeeId" label="Employee" htmlFor="ea-emp">
                    <Select id="ea-emp" name="employeeId" defaultValue="" required>
                      <option value="" disabled>Choose…</option>
                      {employees.map((e) => <option key={e.value} value={e.value}>{e.label}</option>)}
                    </Select>
                  </Field>
                  <Field name="party" label="Earns as" htmlFor="ea-party">
                    <Select id="ea-party" name="party" defaultValue="CLOSER">
                      <option value="SETTER">Setter</option>
                      <option value="CLOSER">Closer</option>
                      <option value="MANAGER_OVERRIDE">Manager override</option>
                    </Select>
                  </Field>
                </div>
                <AgreementFields currency={baseCurrency()} today={dateInput(new Date())} defaultBasis="AGENCY_REVENUE" />
              </ActionForm>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
