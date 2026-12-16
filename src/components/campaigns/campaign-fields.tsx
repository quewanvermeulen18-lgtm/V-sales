import { Field } from "@/components/forms/form";
import { Input, Select, Textarea } from "@/components/ui/input";
import { CAMPAIGN_STATUSES, CAMPAIGN_STATUS_LABELS } from "@/server/campaigns";
import type { Option } from "@/server/options";

export interface CampaignDefaults {
  clientId?: string;
  name?: string;
  objective?: string | null;
  status?: string;
  startDate?: string;
  endDate?: string;
  currency?: string;
  budget?: number | null;
  targetLeads?: number | null;
  targetAppointments?: number | null;
  targetDeals?: number | null;
  targetRevenue?: number | null;
}

/** Shared create/edit fields. `clients` is omitted when editing: the client can't change after creation. */
export function CampaignFields({ d = {}, clients }: { d?: CampaignDefaults; clients?: Option[] }) {
  const num = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {clients && (
          <Field name="clientId" label="Client">
            <Select id="clientId" name="clientId" defaultValue={d.clientId ?? ""} required>
              <option value="">Choose a client…</option>
              {clients.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </Select>
          </Field>
        )}
        <Field name="name" label="Campaign name"><Input id="name" name="name" defaultValue={d.name ?? ""} maxLength={160} required /></Field>
        <Field name="status" label="Status">
          <Select id="status" name="status" defaultValue={d.status ?? "DRAFT"}>
            {CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{CAMPAIGN_STATUS_LABELS[s]}</option>)}
          </Select>
        </Field>
        <Field name="currency" label="Currency" hint="3-letter code, e.g. USD, ZAR, GBP">
          <Input id="currency" name="currency" defaultValue={d.currency ?? ""} placeholder="USD" maxLength={3} className="uppercase" />
        </Field>
        <Field name="startDate" label="Start date"><Input id="startDate" name="startDate" type="date" defaultValue={d.startDate ?? ""} required /></Field>
        <Field name="endDate" label="End date" hint="Leave empty for ongoing"><Input id="endDate" name="endDate" type="date" defaultValue={d.endDate ?? ""} /></Field>
      </div>
      <Field name="objective" label="Objective"><Textarea id="objective" name="objective" defaultValue={d.objective ?? ""} maxLength={2000} placeholder="What this campaign should achieve" /></Field>
      <fieldset className="rounded-lg border border-border p-3">
        <legend className="px-1 text-xs font-medium text-muted">Goals (optional)</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field name="budget" label="Budget"><Input id="budget" name="budget" inputMode="decimal" defaultValue={num(d.budget)} /></Field>
          <Field name="targetLeads" label="Leads"><Input id="targetLeads" name="targetLeads" inputMode="numeric" defaultValue={num(d.targetLeads)} /></Field>
          <Field name="targetAppointments" label="Appointments"><Input id="targetAppointments" name="targetAppointments" inputMode="numeric" defaultValue={num(d.targetAppointments)} /></Field>
          <Field name="targetDeals" label="Deals"><Input id="targetDeals" name="targetDeals" inputMode="numeric" defaultValue={num(d.targetDeals)} /></Field>
          <Field name="targetRevenue" label="Sales value"><Input id="targetRevenue" name="targetRevenue" inputMode="decimal" defaultValue={num(d.targetRevenue)} /></Field>
        </div>
      </fieldset>
    </>
  );
}
