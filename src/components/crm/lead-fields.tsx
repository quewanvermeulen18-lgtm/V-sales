import { Field } from "@/components/forms/form";
import { Input, Select, Textarea } from "@/components/ui/input";
import type { Option } from "@/server/options";

export interface LeadDefaults {
  fullName?: string;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  source?: string | null;
  estimatedValue?: number | null;
  currency?: string;
  campaignId?: string | null;
  ownerId?: string | null;
  notes?: string | null;
}

/** Shared create / edit fields. Rendered on the server inside an <ActionForm>. */
export function LeadFields({ d = {}, campaigns, owners }: { d?: LeadDefaults; campaigns: Option[]; owners?: Option[] }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="fullName" label="Full name">
          <Input id="fullName" name="fullName" defaultValue={d.fullName ?? ""} required maxLength={160} />
        </Field>
        <Field name="company" label="Company">
          <Input id="company" name="company" defaultValue={d.company ?? ""} maxLength={160} />
        </Field>
        <Field name="email" label="Email">
          <Input id="email" name="email" type="email" defaultValue={d.email ?? ""} maxLength={254} />
        </Field>
        <Field name="phone" label="Phone" hint="Include the country code, e.g. +27 82 555 0101.">
          <Input id="phone" name="phone" type="tel" defaultValue={d.phone ?? ""} maxLength={40} />
        </Field>
        <Field name="source" label="Source" hint="e.g. LinkedIn, Meta Ads, Referral">
          <Input id="source" name="source" defaultValue={d.source ?? ""} maxLength={80} list="lead-sources" />
        </Field>
        <Field name="campaignId" label="Campaign">
          <Select id="campaignId" name="campaignId" defaultValue={d.campaignId ?? ""}>
            <option value="">No campaign</option>
            {campaigns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-[1fr_90px] gap-2">
          <Field name="estimatedValue" label="Estimated value">
            <Input id="estimatedValue" name="estimatedValue" inputMode="decimal" defaultValue={d.estimatedValue ?? ""} />
          </Field>
          <Field name="currency" label="Currency">
            <Input id="currency" name="currency" defaultValue={d.currency ?? process.env.BASE_CURRENCY ?? "USD"} maxLength={3} className="uppercase" />
          </Field>
        </div>
        {owners && (
          <Field name="ownerId" label="Owner">
            <Select id="ownerId" name="ownerId" defaultValue={d.ownerId ?? ""}>
              <option value="">Unassigned</option>
              {owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </Select>
          </Field>
        )}
      </div>
      <Field name="notes" label="Notes">
        <Textarea id="notes" name="notes" defaultValue={d.notes ?? ""} maxLength={5000} />
      </Field>
      <label className="flex items-center gap-2 text-xs text-muted">
        <input type="checkbox" name="allowDuplicate" className="accent-accent" />
        Save anyway if another lead has the same email or phone
      </label>
      <datalist id="lead-sources">
        {["LinkedIn", "Meta Ads", "Google Ads", "Referral", "Cold call", "Website", "Event", "Instagram", "TikTok"].map((s) => <option key={s} value={s} />)}
      </datalist>
    </>
  );
}
