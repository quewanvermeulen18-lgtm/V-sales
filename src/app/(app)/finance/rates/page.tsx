import type { Metadata } from "next";
import { requirePagePermission } from "@/lib/auth/guards";
import { dateInput } from "@/lib/forms";
import { listRates } from "@/server/finance";
import { saveExchangeRateAction } from "@/server/actions/finance";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { ActionForm, Field } from "@/components/forms/form";

export const metadata: Metadata = { title: "Exchange rates" };

const dateFmt = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function RatesPage() {
  const user = await requirePagePermission("finance.view");
  const { base, rates, currencies } = await listRates();
  const foreign = currencies.filter((c) => c !== base);
  const missing = foreign.filter((c) => !rates.some((r) => r.currency === c));

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="06 · Financial Centre"
        title="Exchange rates"
        description={`Reports total everything in ${base}. Each amount is converted with the latest rate on or before its date. Amounts are stored in their own currency and never changed; without a rate they're shown separately, not guessed.`}
      />

      {foreign.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted">Currencies in your records:</span>
          {foreign.map((c) => <Badge key={c} tone={missing.includes(c) ? "warning" : "success"}>{c}{missing.includes(c) ? " · no rate" : ""}</Badge>)}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <Card className="overflow-hidden">
          <CardHeader title="Rates on file" />
          {rates.length === 0 ? (
            <CardBody><Empty title="No rates yet">Only {base} amounts are in report totals until you add rates.</Empty></CardBody>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Currency</th>
                  <th className="px-3 py-2 text-right font-medium">1 unit = {base}</th>
                  <th className="px-3 py-2 font-medium">From</th>
                  <th className="px-5 py-2 font-medium">Added by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-2.5 font-medium">{r.currency}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.rateToBase}</td>
                    <td className="px-3 py-2.5 text-xs text-muted">{dateFmt(r.effectiveDate)}</td>
                    <td className="px-5 py-2.5 text-xs text-muted">{r.createdBy.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        {user.permissions.has("finance.manage") && (
          <Card>
            <CardHeader title="Add a rate" description="Same currency and date again corrects that rate (logged)." />
            <CardBody>
              <ActionForm action={saveExchangeRateAction} submitLabel="Save rate" pendingLabel="Saving…" resetOnSuccess>
                <Field name="currency" label="Currency" htmlFor="fx-cur"><Input id="fx-cur" name="currency" defaultValue={missing[0] ?? ""} maxLength={3} className="uppercase" placeholder="ZAR" /></Field>
                <Field name="rateToBase" label={`Value of 1 unit in ${base}`} htmlFor="fx-rate" hint={`e.g. 1 ZAR = 0.055 ${base}`}><Input id="fx-rate" name="rateToBase" inputMode="decimal" /></Field>
                <Field name="effectiveDate" label="Applies from" htmlFor="fx-date"><Input id="fx-date" name="effectiveDate" type="date" defaultValue={dateInput(new Date())} /></Field>
              </ActionForm>
            </CardBody>
          </Card>
        )}
      </div>
    </div>
  );
}
