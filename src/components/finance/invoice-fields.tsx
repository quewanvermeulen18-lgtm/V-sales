"use client";

import { useState } from "react";
import { Field } from "@/components/forms/form";
import { Input, Select, Textarea } from "@/components/ui/input";

export interface InvoiceClient {
  value: string;
  label: string;
  currency: string;
}
export interface InvoiceDeal {
  id: string;
  clientId: string;
  label: string;
  amount: string;
  currency: string;
}

/**
 * New-invoice fields. Picking a confirmed sale fills in the agency revenue as
 * the amount and locks the currency to the sale's; the server re-checks both.
 */
export function InvoiceFields({ clients, deals, today, due, initialClient }: { clients: InvoiceClient[]; deals: InvoiceDeal[]; today: string; due: string; initialClient?: string }) {
  const [clientId, setClientId] = useState(initialClient ?? "");
  const [dealId, setDealId] = useState("");
  const [amount, setAmount] = useState("");
  const client = clients.find((c) => c.value === clientId);
  const options = deals.filter((d) => d.clientId === clientId);
  const deal = deals.find((d) => d.id === dealId);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field name="clientId" label="Client" htmlFor="inv-client">
        <Select id="inv-client" name="clientId" value={clientId} onChange={(e) => { setClientId(e.target.value); setDealId(""); }} required>
          <option value="" disabled>Choose…</option>
          {clients.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
      </Field>
      <Field name="dealId" label="For sale" htmlFor="inv-deal" hint={clientId && !options.length ? "No confirmed, un-invoiced sales for this client." : "Optional. Leave empty for a retainer or other fee."}>
        <Select id="inv-deal" name="dealId" value={dealId} disabled={!options.length} onChange={(e) => { setDealId(e.target.value); const d = deals.find((x) => x.id === e.target.value); setAmount(d ? d.amount : ""); }}>
          <option value="">Not linked to a sale</option>
          {options.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </Select>
      </Field>
      <Field name="amount" label="Amount" htmlFor="inv-amount">
        <Input id="inv-amount" name="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
      </Field>
      <Field name="currency" label="Currency" htmlFor="inv-cur" hint={deal ? "Same as the sale." : undefined}>
        {deal ? <Input id="inv-cur" name="currency" value={deal.currency} readOnly className="uppercase" /> : <Input id="inv-cur" name="currency" key={client?.currency} defaultValue={client?.currency ?? ""} maxLength={3} className="uppercase" />}
      </Field>
      <Field name="issuedAt" label="Issue date" htmlFor="inv-issued"><Input id="inv-issued" name="issuedAt" type="date" defaultValue={today} /></Field>
      <Field name="dueAt" label="Due date" htmlFor="inv-due"><Input id="inv-due" name="dueAt" type="date" defaultValue={due} /></Field>
      <Field name="notes" label="Notes" htmlFor="inv-notes" className="sm:col-span-2"><Textarea id="inv-notes" name="notes" rows={2} maxLength={2000} /></Field>
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" name="send" defaultChecked /> Mark as sent now (otherwise it stays a draft)</label>
    </div>
  );
}
