"use client";

import { useState } from "react";
import { Field } from "@/components/forms/form";
import { Input, Select } from "@/components/ui/input";
import { suggestAgencyRevenue, type ClientAgreementTerms } from "@/lib/sales-ops";

interface Option {
  value: string;
  label: string;
}

export interface DealDefaults {
  title?: string;
  dealValue?: number | null;
  agencyRevenue?: number | null;
  currency?: string;
  closedAt?: string;
  setterId?: string | null;
  closerId?: string | null;
}

function describe(t: ClientAgreementTerms & { name: string }) {
  if (t.type === "PERCENTAGE") return `${t.name}: ${t.percentageRate}% of ${t.basis === "DEAL_VALUE" ? "sale value" : "agency revenue"}`;
  if (t.type === "FIXED") return `${t.name}: fixed ${t.currency} ${t.fixedAmount} per sale`;
  return `${t.name}: tiered (${t.tiers.map((x) => `${x.rate}% ${x.max === null ? `above ${x.min}` : `${x.min}–${x.max}`}`).join(", ")})`;
}

/**
 * Sale fields. Agency revenue is filled in from the client's agreement as the
 * sale value is typed, until the user edits it by hand. The server recomputes
 * it when left empty, so the suggestion is never trusted from the browser.
 */
export function DealFields({ d = {}, people, terms }: { d?: DealDefaults; people: Option[]; terms: (ClientAgreementTerms & { name: string }) | null }) {
  const [value, setValue] = useState(d.dealValue != null ? String(d.dealValue) : "");
  const [currency, setCurrency] = useState(d.currency ?? "");
  const [revenue, setRevenue] = useState(d.agencyRevenue != null ? String(d.agencyRevenue) : "");
  const [manual, setManual] = useState(d.agencyRevenue != null);
  const effectiveCurrency = (currency || terms?.currency || "USD").toUpperCase();
  const num = Number(value.replace(/[,\s]/g, ""));
  const suggestion = terms && value && Number.isFinite(num) ? suggestAgencyRevenue(terms, num, effectiveCurrency) : null;
  const shownRevenue = manual ? revenue : suggestion !== null ? suggestion.toFixed(2) : "";

  return (
    <>
      <Field name="title" label="What was sold"><Input id="title" name="title" defaultValue={d.title ?? ""} maxLength={200} required placeholder="e.g. 12-month coaching programme" /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field name="dealValue" label="Sale value"><Input id="dealValue" name="dealValue" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} required /></Field>
        <Field name="currency" label="Currency"><Input id="currency" name="currency" value={currency} onChange={(e) => setCurrency(e.target.value)} placeholder={terms?.currency ?? "USD"} maxLength={3} className="uppercase" /></Field>
        <Field name="closedAt" label="Closed on"><Input id="closedAt" name="closedAt" type="date" defaultValue={d.closedAt ?? ""} required /></Field>
      </div>
      <Field
        name="agencyRevenue"
        label="Agency revenue"
        hint={terms ? `${describe(terms)}. ${manual ? "Edited by hand." : "Calculated from the agreement; you can override it."}` : "No client agreement is active, so enter what the agency earns on this sale."}
      >
        <Input
          id="agencyRevenue"
          name="agencyRevenue"
          inputMode="decimal"
          value={shownRevenue}
          onChange={(e) => {
            setManual(true);
            setRevenue(e.target.value);
          }}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="setterId" label="Setter (booked the call)">
          <Select id="setterId" name="setterId" defaultValue={d.setterId ?? ""}>
            <option value="">None</option>
            {people.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        </Field>
        <Field name="closerId" label="Closer (closed the sale)">
          <Select id="closerId" name="closerId" defaultValue={d.closerId ?? ""}>
            <option value="">None</option>
            {people.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </Select>
        </Field>
      </div>
    </>
  );
}
