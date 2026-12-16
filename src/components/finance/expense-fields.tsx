import { Field } from "@/components/forms/form";
import { Input, Select } from "@/components/ui/input";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from "@/lib/finance";
import type { Option } from "@/server/options";

export interface ExpenseDefaults {
  id?: string;
  category?: string;
  description?: string;
  vendor?: string | null;
  amount?: string;
  currency?: string;
  incurredAt?: string;
  campaignId?: string | null;
  clientId?: string | null;
}

/** Expense inputs (server-rendered; ids are suffixed so several forms can share a page). */
export function ExpenseFields({ e = {}, campaigns, clients, currency, today }: { e?: ExpenseDefaults; campaigns: Option[]; clients: Option[]; currency: string; today: string }) {
  const k = e.id ?? "new";
  const cat = EXPENSE_CATEGORIES.includes(e.category as never) ? e.category : e.category ? "OTHER" : "SOFTWARE";
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {e.id && <input type="hidden" name="id" value={e.id} />}
      <Field name="description" label="Description" htmlFor={`ex-desc-${k}`} className="sm:col-span-2"><Input id={`ex-desc-${k}`} name="description" defaultValue={e.description ?? ""} maxLength={300} /></Field>
      <Field name="category" label="Category" htmlFor={`ex-cat-${k}`}>
        <Select id={`ex-cat-${k}`} name="category" defaultValue={cat}>
          {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}
        </Select>
      </Field>
      <Field name="vendor" label="Vendor" htmlFor={`ex-vendor-${k}`}><Input id={`ex-vendor-${k}`} name="vendor" defaultValue={e.vendor ?? ""} maxLength={120} /></Field>
      <Field name="amount" label="Amount" htmlFor={`ex-amount-${k}`}><Input id={`ex-amount-${k}`} name="amount" inputMode="decimal" defaultValue={e.amount ?? ""} placeholder="0.00" /></Field>
      <Field name="currency" label="Currency" htmlFor={`ex-cur-${k}`}><Input id={`ex-cur-${k}`} name="currency" defaultValue={e.currency ?? currency} maxLength={3} className="uppercase" /></Field>
      <Field name="incurredAt" label="Date" htmlFor={`ex-date-${k}`}><Input id={`ex-date-${k}`} name="incurredAt" type="date" defaultValue={e.incurredAt ?? today} /></Field>
      <Field name="campaignId" label="Campaign" htmlFor={`ex-camp-${k}`}>
        <Select id={`ex-camp-${k}`} name="campaignId" defaultValue={e.campaignId ?? ""}>
          <option value="">None</option>
          {campaigns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
      </Field>
      <Field name="clientId" label="Client" htmlFor={`ex-client-${k}`}>
        <Select id={`ex-client-${k}`} name="clientId" defaultValue={e.clientId ?? ""}>
          <option value="">None</option>
          {clients.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
      </Field>
    </div>
  );
}
