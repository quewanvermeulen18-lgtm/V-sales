import { Field } from "@/components/forms/form";
import { Input, Select } from "@/components/ui/input";
import { ROLE_LABELS, type RoleKey } from "@/lib/rbac/permissions";
import { dateInput } from "@/lib/forms";
import type { Option } from "@/server/options";

export interface EmployeeDefaults {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string | null;
  position?: string;
  status?: string;
  startDate?: Date | null;
  endDate?: Date | null;
  country?: string | null;
  timezone?: string | null;
  managerId?: string | null;
  teamId?: string | null;
}

export const EMPLOYMENT_STATUS_LABELS: Record<string, string> = { ONBOARDING: "Onboarding", ACTIVE: "Active", ON_LEAVE: "On leave", TERMINATED: "Terminated" };

export function EmployeeFields({
  d = {},
  managers,
  teams,
  positions,
  mode,
  positionLocked,
}: {
  d?: EmployeeDefaults;
  managers: Option[];
  teams: Option[];
  positions: RoleKey[];
  mode: "create" | "edit";
  positionLocked?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field name="firstName" label="First name"><Input id="firstName" name="firstName" defaultValue={d.firstName ?? ""} maxLength={80} required /></Field>
      <Field name="lastName" label="Last name"><Input id="lastName" name="lastName" defaultValue={d.lastName ?? ""} maxLength={80} /></Field>
      {mode === "create" ? (
        <Field name="email" label="Work email"><Input id="email" name="email" type="email" defaultValue={d.email ?? ""} maxLength={254} required /></Field>
      ) : (
        <Field name="email" label="Work email" hint="Email is the login identity and cannot be changed here."><Input id="email" value={d.email ?? ""} disabled readOnly /></Field>
      )}
      <Field name="phone" label="Phone"><Input id="phone" name="phone" type="tel" defaultValue={d.phone ?? ""} maxLength={40} /></Field>
      <Field name="position" label="Position" hint={positionLocked ? "Follows the login role. Change it in Users & Access." : undefined}>
        <Select id="position" name="position" defaultValue={d.position ?? positions[0]} disabled={positionLocked}>
          {(positionLocked && d.position ? [d.position as RoleKey] : positions).map((p) => <option key={p} value={p}>{ROLE_LABELS[p]}</option>)}
        </Select>
      </Field>
      {mode === "edit" && (
        <Field name="status" label="Employment status" hint="Terminating also disables the person's login.">
          <Select id="status" name="status" defaultValue={d.status ?? "ACTIVE"}>
            {Object.entries(EMPLOYMENT_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
        </Field>
      )}
      <Field name="managerId" label="Manager">
        <Select id="managerId" name="managerId" defaultValue={d.managerId ?? ""}>
          <option value="">No manager</option>
          {managers.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </Select>
      </Field>
      <Field name="teamId" label="Team">
        <Select id="teamId" name="teamId" defaultValue={d.teamId ?? ""}>
          <option value="">No team</option>
          {teams.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
        </Select>
      </Field>
      <Field name="startDate" label="Start date"><Input id="startDate" name="startDate" type="date" defaultValue={dateInput(d.startDate ?? new Date())} required /></Field>
      {mode === "edit" && <Field name="endDate" label="End date"><Input id="endDate" name="endDate" type="date" defaultValue={dateInput(d.endDate)} /></Field>}
      <Field name="country" label="Country" hint="2-letter code, e.g. ZA, GB, US"><Input id="country" name="country" defaultValue={d.country ?? ""} maxLength={2} className="uppercase" /></Field>
      <Field name="timezone" label="Timezone" hint="e.g. Africa/Johannesburg"><Input id="timezone" name="timezone" defaultValue={d.timezone ?? ""} maxLength={64} list="timezones" /></Field>
      <datalist id="timezones">
        {["Africa/Johannesburg", "Africa/Lagos", "Africa/Nairobi", "Europe/London", "Europe/Amsterdam", "America/New_York", "America/Chicago", "America/Los_Angeles", "Asia/Dubai", "Asia/Manila", "Australia/Sydney"].map((t) => <option key={t} value={t} />)}
      </datalist>
    </div>
  );
}
