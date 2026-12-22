import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatMoney } from "@/lib/format";
import { calculateOffer, OFFER_FIELDS, readOffer } from "@/lib/offer";
import { pct } from "@/lib/performance";
import { baseCurrency } from "@/server/dashboard";
import { standardOffer } from "@/server/offer";
import { saveStandardOfferAction } from "@/server/actions/offer";
import { ActionForm } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export const metadata: Metadata = { title: "Offer Calculator" };

const count = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 1 });

export default async function OfferPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePagePermission("finance.view");
  const sp = await searchParams;
  const saved = await standardOffer();
  const fromUrl = OFFER_FIELDS.some((f) => typeof sp[f.key] === "string");
  const raw = (k: (typeof OFFER_FIELDS)[number]["key"]) => {
    if (fromUrl) return typeof sp[k] === "string" ? (sp[k] as string) : "";
    return saved ? String(saved[k]) : "";
  };
  const { inputs, errors } = readOffer(raw);
  const hasErrors = Object.keys(errors).length > 0;
  const ready = !hasErrors && (fromUrl || !!saved);
  const r = calculateOffer(inputs);
  const cur = baseCurrency();
  const money = (n: number) => formatMoney(n, cur);

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Sales desk" title="Offer Calculator" description="Test a price before you quote it: what the client pays, what the team earns and what the agency keeps in a month." />
      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <Card>
          <CardHeader title="Your numbers" description={`An estimate from what you type here, in ${cur}. Nothing is read from client records.`} />
          <CardBody>
            {/* key: remount so the fields show the saved values after Reset */}
            <form method="get" className="space-y-3" key={OFFER_FIELDS.map((f) => raw(f.key)).join("|")}>
              {OFFER_FIELDS.map((f) => (
                <div key={f.key} className="space-y-1.5">
                  <Label htmlFor={`of-${f.key}`}>{f.label}</Label>
                  <Input id={`of-${f.key}`} name={f.key} inputMode="decimal" defaultValue={raw(f.key)} aria-invalid={!!errors[f.key]} />
                  {errors[f.key] && <p className="text-xs text-danger">{errors[f.key]}</p>}
                </div>
              ))}
              <div className="flex items-center gap-3">
                <Button type="submit">Calculate</Button>
                {fromUrl && <Link href="/offer" className="text-xs text-muted hover:text-fg">Reset</Link>}
              </div>
            </form>
          </CardBody>
        </Card>

        <div className="space-y-5">
          {!ready ? (
            <Card><CardBody><p className="text-sm text-muted">{hasErrors ? "Fix the highlighted numbers to see the result." : "Enter your numbers and choose Calculate."}</p></CardBody></Card>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                <Stat label="Agency keeps" value={money(r.agencyKeeps)} tone={r.agencyKeeps < 0 ? "danger" : "success"} hint="After team pay and other costs" />
                <Stat label="If nothing sells" value={money(r.ifNothingSells)} tone={r.ifNothingSells < 0 ? "danger" : undefined} hint="Same meetings, no sales" />
                <Stat label="Client pays" value={money(r.clientPays)} hint={r.clientShare === null ? undefined : `${pct(r.clientShare)} of cash collected`} />
                <Stat label="Team is paid" value={money(r.teamPay)} hint="Setter and closer" />
              </div>
              {inputs.commission < inputs.setterRate + inputs.closerRate && (
                <p role="status" className="rounded-lg border border-warning/40 px-4 py-3 text-sm text-warning">The team earns a bigger share than the client&apos;s commission, so every sale reduces what the agency keeps.</p>
              )}
              <Card>
                <CardHeader title="How the month works out" />
                <CardBody>
                  <dl className="divide-y divide-border text-sm">
                    {[
                      ["Meetings booked", count(r.booked)],
                      ["Meetings held", count(r.held)],
                      ["Sales", count(r.sales)],
                      ["Cash the client collects", money(r.collected)],
                      ["Monthly fee", money(inputs.monthlyFee)],
                      ["Meeting fees", money(r.meetingFees)],
                      ["Commission", money(r.commission)],
                      ["Client keeps after fees", money(r.clientKeeps)],
                      ["Sales needed to cover costs", r.breakEvenSales === null ? "Not reachable at these rates" : count(r.breakEvenSales)],
                    ].map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-muted">{k}</dt><dd className="text-right tabular-nums">{v}</dd></div>
                    ))}
                  </dl>
                </CardBody>
              </Card>
              {user.permissions.has("finance.manage") && fromUrl && (
                <ActionForm action={saveStandardOfferAction} submitLabel="Save as standard offer" submitVariant="secondary" inlineSubmit>
                  {OFFER_FIELDS.map((f) => <input key={f.key} type="hidden" name={f.key} value={raw(f.key)} />)}
                </ActionForm>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
