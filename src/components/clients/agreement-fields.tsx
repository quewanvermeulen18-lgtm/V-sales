"use client";

import { useState } from "react";
import { Field } from "@/components/forms/form";
import { Input, Select } from "@/components/ui/input";
import type { Option } from "@/server/options";

/** Type-dependent inputs for a commission agreement: rate, fixed amount or tier bands. */
export function AgreementFields({ contracts, currency, today, fees = false, defaultBasis = "DEAL_VALUE" }: { contracts?: Option[]; currency: string; today: string; fees?: boolean; defaultBasis?: "DEAL_VALUE" | "AGENCY_REVENUE" }) {
  const [type, setType] = useState("PERCENTAGE");
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="name" label="Agreement name" htmlFor="ag-name"><Input id="ag-name" name="name" placeholder="e.g. Standard 2027 terms" maxLength={120} required /></Field>
        <Field name="type" label="Type" htmlFor="ag-type">
          <Select id="ag-type" name="type" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="PERCENTAGE">Percentage</option>
            <option value="FIXED">Fixed amount per sale</option>
            <option value="TIERED">Tiered percentage</option>
          </Select>
        </Field>
        {type !== "FIXED" && (
          <Field name="basis" label="Percentage of" htmlFor="ag-basis">
            <Select id="ag-basis" name="basis" defaultValue={defaultBasis}>
              <option value="DEAL_VALUE">Sale value</option>
              <option value="AGENCY_REVENUE">Agency revenue</option>
            </Select>
          </Field>
        )}
        {type === "FIXED" && <input type="hidden" name="basis" value="DEAL_VALUE" />}
        {type === "PERCENTAGE" && (
          <Field name="percentageRate" label="Rate (%)" htmlFor="ag-rate"><Input id="ag-rate" name="percentageRate" inputMode="decimal" placeholder="10" /></Field>
        )}
        {type === "FIXED" && (
          <Field name="fixedAmount" label="Amount per sale" htmlFor="ag-fixed"><Input id="ag-fixed" name="fixedAmount" inputMode="decimal" placeholder="500" /></Field>
        )}
        {fees && (
          <>
            <Field name="monthlyFee" label="Monthly fee (optional)" htmlFor="ag-monthly" hint="Billed after each month ends. Part months are charged by the day."><Input id="ag-monthly" name="monthlyFee" inputMode="decimal" /></Field>
            <Field name="meetingFee" label="Fee per meeting held (optional)" htmlFor="ag-meeting" hint="Counts attended appointments only. No sales commission? Use a fixed amount of 0."><Input id="ag-meeting" name="meetingFee" inputMode="decimal" /></Field>
          </>
        )}
        <Field name="currency" label="Currency" htmlFor="ag-cur"><Input id="ag-cur" name="currency" defaultValue={currency} maxLength={3} className="uppercase" /></Field>
        {contracts && <Field name="contractId" label="Contract" htmlFor="ag-contract">
          <Select id="ag-contract" name="contractId" defaultValue="">
            <option value="">Not linked</option>
            {contracts.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>}
        <Field name="effectiveFrom" label="Effective from" htmlFor="ag-from"><Input id="ag-from" name="effectiveFrom" type="date" defaultValue={today} required /></Field>
        <Field name="effectiveTo" label="Effective to" htmlFor="ag-to" hint="Leave empty for no end date."><Input id="ag-to" name="effectiveTo" type="date" /></Field>
      </div>
      {type === "TIERED" && <TierRows />}
    </>
  );
}

function TierRows() {
  return (
    <Field name="tiers" label="Tiers (sale value bands)" htmlFor="tierMin0" hint="Bands start at 0 and follow on from each other. Leave the last 'up to' empty for no limit.">
      <div className="space-y-2">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="grid grid-cols-[auto_1fr_1fr_1fr] items-center gap-2">
            <span className="w-5 text-xs text-subtle">{i + 1}</span>
            <Input id={`tierMin${i}`} name={`tierMin${i}`} inputMode="decimal" placeholder={i === 0 ? "From 0" : "From"} aria-label={`Tier ${i + 1} from`} defaultValue={i === 0 ? "0" : ""} />
            <Input name={`tierMax${i}`} inputMode="decimal" placeholder="Up to" aria-label={`Tier ${i + 1} up to`} />
            <Input name={`tierRate${i}`} inputMode="decimal" placeholder="Rate %" aria-label={`Tier ${i + 1} rate`} />
          </div>
        ))}
      </div>
    </Field>
  );
}

