import { Field } from "@/components/forms/form";
import { Input, Select, Textarea } from "@/components/ui/input";
import type { Option } from "@/server/options";

export interface ClientDefaults {
  companyName?: string;
  legalName?: string | null;
  industry?: string | null;
  website?: string | null;
  email?: string | null;
  phone?: string | null;
  country?: string | null;
  address?: string | null;
  status?: string;
  currency?: string;
  accountManagerId?: string | null;
  ownerFirstName?: string | null;
  ownerLastName?: string | null;
  notes?: string | null;
}

export function ClientFields({ d = {}, managers }: { d?: ClientDefaults; managers: Option[] }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field name="companyName" label="Company name"><Input id="companyName" name="companyName" defaultValue={d.companyName ?? ""} maxLength={160} required /></Field>
        <Field name="ownerFirstName" label="Owner first name"><Input id="ownerFirstName" name="ownerFirstName" defaultValue={d.ownerFirstName ?? ""} maxLength={80} /></Field>
        <Field name="ownerLastName" label="Owner surname"><Input id="ownerLastName" name="ownerLastName" defaultValue={d.ownerLastName ?? ""} maxLength={80} /></Field>
        <Field name="legalName" label="Legal name"><Input id="legalName" name="legalName" defaultValue={d.legalName ?? ""} maxLength={200} /></Field>
        <Field name="industry" label="Industry"><Input id="industry" name="industry" defaultValue={d.industry ?? ""} maxLength={80} /></Field>
        <Field name="website" label="Website"><Input id="website" name="website" type="url" placeholder="https://" defaultValue={d.website ?? ""} maxLength={500} /></Field>
        <Field name="email" label="Email"><Input id="email" name="email" type="email" defaultValue={d.email ?? ""} maxLength={254} /></Field>
        <Field name="phone" label="Phone"><Input id="phone" name="phone" type="tel" defaultValue={d.phone ?? ""} maxLength={40} /></Field>
        <Field name="status" label="Status">
          <Select id="status" name="status" defaultValue={d.status ?? "PROSPECT"}>
            <option value="PROSPECT">Prospect</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="CHURNED">Churned</option>
          </Select>
        </Field>
        <Field name="accountManagerId" label="Account manager">
          <Select id="accountManagerId" name="accountManagerId" defaultValue={d.accountManagerId ?? ""}>
            <option value="">None</option>
            {managers.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </Select>
        </Field>
        <Field name="country" label="Country" hint="2-letter code, e.g. ZA"><Input id="country" name="country" defaultValue={d.country ?? ""} maxLength={2} className="uppercase" /></Field>
        <Field name="currency" label="Reporting currency" hint="3-letter code, e.g. USD, ZAR, GBP"><Input id="currency" name="currency" defaultValue={d.currency ?? process.env.BASE_CURRENCY ?? "USD"} maxLength={3} className="uppercase" /></Field>
      </div>
      <Field name="address" label="Address"><Textarea id="address" name="address" defaultValue={d.address ?? ""} maxLength={500} className="min-h-14" /></Field>
      <Field name="notes" label="Internal notes"><Textarea id="notes" name="notes" defaultValue={d.notes ?? ""} maxLength={5000} /></Field>
    </>
  );
}
