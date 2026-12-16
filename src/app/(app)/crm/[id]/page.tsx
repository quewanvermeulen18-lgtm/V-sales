import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlarmClock, CalendarClock, Handshake, Mail, Phone } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatDateTime, formatMoney } from "@/lib/format";
import { toLocalDateTimeInput } from "@/lib/dates";
import { LEAD_ACTIVITY_INPUT_TYPES, LEAD_STATUSES, LEAD_STATUS_LABELS, OPEN_LEAD_STATUSES } from "@/lib/leads";
import { APPOINTMENT_STATUS_TONE, DEAL_STATUS_TONE, LEAD_STATUS_TONE } from "@/lib/status-tones";
import { APPOINTMENT_STATUS_LABELS, DEAL_STATUS_LABELS } from "@/lib/sales-ops";
import { closerOptions } from "@/server/appointments";
import { bookAppointmentAction } from "@/server/actions/appointments";
import { getLeadDetail } from "@/server/leads";
import { assignableEmployees, campaignOptions } from "@/server/options";
import { assignLeadAction, changeLeadStatusAction, logLeadActivityAction, setFollowUpAction, updateLeadAction } from "@/server/actions/leads";
import { ActionForm, Field } from "@/components/forms/form";
import { LeadFields } from "@/components/crm/lead-fields";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Lead" };

const ACTIVITY_LABEL: Record<string, string> = {
  NOTE: "Note",
  CALL: "Call",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  SMS: "SMS",
  MEETING: "Meeting",
  STATUS_CHANGE: "Status",
  ASSIGNMENT: "Assigned",
  FOLLOW_UP_SET: "Follow-up",
  IMPORT: "Import",
};

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("leads.view");
  const { id } = await params;
  const lead = await getLeadDetail(user, id);
  if (!lead) notFound();
  const canManage = user.permissions.has("leads.manage");
  const canAssign = user.permissions.has("leads.assign");
  const [campaigns, owners] = await Promise.all([
    canManage ? campaignOptions(user) : Promise.resolve([]),
    canAssign ? assignableEmployees(user) : Promise.resolve([]),
  ]);
  const ownerName = lead.owner ? `${lead.owner.firstName} ${lead.owner.lastName}`.trim() : null;
  // Keep the current owner selectable even if outside the assignable list (e.g. terminated).
  if (lead.owner && !owners.some((o) => o.value === lead.owner!.id)) owners.unshift({ value: lead.owner.id, label: ownerName! });
  const isOpen = (OPEN_LEAD_STATUSES as readonly string[]).includes(lead.status);
  const canBook = user.permissions.has("appointments.manage") && isOpen;
  const canSeeDeals = user.permissions.has("deals.view");
  const canRecordDeal = user.permissions.has("deals.manage") && !lead.deal && lead.status !== "LOST";
  const closers = canBook ? await closerOptions() : [];
  const overdue = !!lead.followUpAt && lead.followUpAt <= new Date() && (OPEN_LEAD_STATUSES as readonly string[]).includes(lead.status);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={<Link href="/crm" className="hover:underline">CRM & Leads</Link>}
        title={lead.fullName}
        description={[lead.company, lead.campaign ? `${lead.campaign.client.companyName} · ${lead.campaign.name}` : null].filter(Boolean).join(" · ") || undefined}
        actions={<Badge tone={LEAD_STATUS_TONE[lead.status]} className="text-xs">{LEAD_STATUS_LABELS[lead.status]}</Badge>}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Info label="Owner" value={ownerName ?? "Unassigned"} />
        <Info label="Estimated value" value={lead.estimatedValue !== null ? formatMoney(lead.estimatedValue, lead.currency) : "—"} />
        <Info label="Source" value={lead.source ?? "—"} />
        <Info
          label="Next follow-up"
          value={lead.followUpAt ? formatDateTime(lead.followUpAt) : "None set"}
          tone={overdue ? "warning" : undefined}
          icon={overdue ? <AlarmClock className="h-4 w-4" aria-label="Overdue" /> : undefined}
        />
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="space-y-5">
          {canManage && (
            <Card>
              <CardHeader title="Log activity" description="Calls, messages, meetings and notes build the lead's history." />
              <CardBody>
                <ActionForm action={logLeadActivityAction} submitLabel="Log activity" resetOnSuccess>
                  <input type="hidden" name="id" value={lead.id} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field name="type" label="Type">
                      <Select id="type" name="type" defaultValue="CALL">
                        {LEAD_ACTIVITY_INPUT_TYPES.map((t) => <option key={t} value={t}>{ACTIVITY_LABEL[t]}</option>)}
                      </Select>
                    </Field>
                    <Field name="outcome" label="Outcome" hint="e.g. connected, no answer, voicemail">
                      <Input id="outcome" name="outcome" maxLength={60} list="outcomes" />
                    </Field>
                  </div>
                  <Field name="content" label="What happened">
                    <Textarea id="content" name="content" maxLength={5000} required />
                  </Field>
                  <datalist id="outcomes">{["connected", "no answer", "voicemail", "call back", "not interested", "replied", "sent"].map((o) => <option key={o} value={o} />)}</datalist>
                </ActionForm>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title="History" description={`${lead.activities.length} entr${lead.activities.length === 1 ? "y" : "ies"}, newest first.`} />
            {lead.activities.length === 0 ? (
              <div className="p-5"><Empty title="No activity yet" /></div>
            ) : (
              <ol className="divide-y divide-border">
                {lead.activities.map((a) => (
                  <li key={a.id} className="flex gap-3 px-5 py-3">
                    <Badge tone={a.type === "STATUS_CHANGE" ? "accent" : a.type === "ASSIGNMENT" || a.type === "FOLLOW_UP_SET" || a.type === "IMPORT" ? "neutral" : "success"} className="mt-0.5 h-fit shrink-0">
                      {ACTIVITY_LABEL[a.type] ?? a.type}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <p className="whitespace-pre-wrap break-words text-sm">
                        {a.outcome && <span className="mr-1 font-medium">{a.outcome}:</span>}
                        {a.content}
                      </p>
                      <p className="mt-0.5 text-[11px] text-subtle">{a.actor?.name ?? "System"} · {formatDateTime(a.createdAt)}</p>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader title="Contact" />
            <CardBody className="space-y-2 text-sm">
              {lead.email ? <a href={`mailto:${lead.email}`} className="flex items-center gap-2 hover:text-accent"><Mail className="h-4 w-4 text-muted" />{lead.email}</a> : <p className="text-muted">No email</p>}
              {lead.phone ? <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} className="flex items-center gap-2 hover:text-accent"><Phone className="h-4 w-4 text-muted" />{lead.phone}</a> : <p className="text-muted">No phone</p>}
              {lead.lostReason && lead.status === "LOST" && <p className="text-xs text-danger">Lost: {lead.lostReason}</p>}
              {lead.notes && <p className="whitespace-pre-wrap border-t border-border pt-2 text-xs text-muted">{lead.notes}</p>}
            </CardBody>
          </Card>

          {canManage && (
            <Card>
              <CardHeader title="Pipeline stage" />
              <CardBody>
                <ActionForm action={changeLeadStatusAction} submitLabel="Update status">
                  <input type="hidden" name="id" value={lead.id} />
                  <Field name="status" label="Status">
                    <Select id="status" name="status" defaultValue={lead.status}>
                      {LEAD_STATUSES.map((s) => <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>)}
                    </Select>
                  </Field>
                  <Field name="lostReason" label="Lost reason" hint="Required when moving to Lost.">
                    <Input id="lostReason" name="lostReason" defaultValue={lead.lostReason ?? ""} maxLength={500} />
                  </Field>
                </ActionForm>
              </CardBody>
            </Card>
          )}

          {canAssign && (
            <Card>
              <CardHeader title="Owner" description="The owner is notified when a lead is assigned to them." />
              <CardBody>
                <ActionForm action={assignLeadAction} submitLabel="Assign">
                  <input type="hidden" name="id" value={lead.id} />
                  <Field name="ownerId" label="Assign to">
                    <Select id="ownerId" name="ownerId" defaultValue={lead.owner?.id ?? ""}>
                      <option value="">Unassigned</option>
                      {owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </Select>
                  </Field>
                </ActionForm>
              </CardBody>
            </Card>
          )}

          {canManage && (
            <Card>
              <CardHeader title="Follow-up reminder" description="Due and overdue follow-ups are listed under Follow-ups due in the CRM." />
              <CardBody>
                <ActionForm action={setFollowUpAction} submitLabel="Save follow-up">
                  <input type="hidden" name="id" value={lead.id} />
                  <Field name="followUpAt" label="Date and time (agency time)">
                    <Input id="followUpAt" name="followUpAt" type="datetime-local" defaultValue={toLocalDateTimeInput(lead.followUpAt)} />
                  </Field>
                  {lead.followUpAt && (
                    <label className="flex items-center gap-2 text-xs text-muted">
                      <input type="checkbox" name="clear" className="accent-accent" /> Clear the follow-up
                    </label>
                  )}
                </ActionForm>
              </CardBody>
            </Card>
          )}

          {canSeeDeals && (lead.deal || canRecordDeal) && (
            <Card>
              <CardHeader title="Sale" />
              <CardBody className="text-sm">
                {lead.deal ? (
                  <Link href={`/deals/${lead.deal.id}`} className="flex items-center gap-2 hover:text-accent">
                    <Handshake className="h-4 w-4 text-muted" />
                    <span className="min-w-0 flex-1 truncate">{formatMoney(lead.deal.dealValue, lead.deal.currency)}</span>
                    <Badge tone={DEAL_STATUS_TONE[lead.deal.status]}>{DEAL_STATUS_LABELS[lead.deal.status]}</Badge>
                  </Link>
                ) : !lead.campaign ? (
                  <p className="text-xs text-muted">Link this lead to a campaign (Edit lead details) to record a sale: the campaign tells us which client it is for.</p>
                ) : (
                  <Link href={`/deals/new?lead=${lead.id}`} className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">
                    <Handshake className="h-4 w-4" /> Record a sale
                  </Link>
                )}
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title="Appointments" />
            {lead.appointments.length === 0 ? (
              <CardBody><p className="text-xs text-muted">No appointments booked.</p></CardBody>
            ) : (
              <ul className="divide-y divide-border">
                {lead.appointments.map((a) => (
                  <li key={a.id}>
                    <Link href={`/appointments/${a.id}`} className="flex items-center gap-2 px-5 py-2.5 text-xs hover:bg-surface-2">
                      <CalendarClock className="h-4 w-4 text-muted" />
                      <span className="tabular-nums">{formatDateTime(a.scheduledAt)}</span>
                      <Badge tone={APPOINTMENT_STATUS_TONE[a.status]}>{APPOINTMENT_STATUS_LABELS[a.status]}</Badge>
                      <span className="ml-auto truncate text-muted">{a.closer ? `${a.closer.firstName} ${a.closer.lastName}` : "No closer"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {canBook && (
              <details className="border-t border-border">
                <summary className="cursor-pointer px-5 py-3 text-sm font-medium text-accent">Book appointment</summary>
                <CardBody className="pt-0">
                  <ActionForm action={bookAppointmentAction} submitLabel="Book" resetOnSuccess>
                    <input type="hidden" name="leadId" value={lead.id} />
                    <Field name="scheduledAt" label="Date and time (agency time)"><Input id="scheduledAt" name="scheduledAt" type="datetime-local" required /></Field>
                    <div className="grid grid-cols-2 gap-3">
                      <Field name="closerId" label="Closer">
                        <Select id="closerId" name="closerId" defaultValue="">
                          <option value="">Assign later</option>
                          {closers.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                        </Select>
                      </Field>
                      <Field name="durationMinutes" label="Minutes"><Input id="durationMinutes" name="durationMinutes" type="number" min={10} max={240} step={5} defaultValue={30} /></Field>
                    </div>
                    <Field name="meetingUrl" label="Meeting link"><Input id="meetingUrl" name="meetingUrl" type="url" placeholder="https://" maxLength={500} /></Field>
                    <Field name="notes" label="Notes for the closer"><Textarea id="notes" name="notes" maxLength={2000} /></Field>
                  </ActionForm>
                </CardBody>
              </details>
            )}
          </Card>
        </div>
      </div>

      {canManage && (
        <Card>
          <details>
            <summary className="cursor-pointer px-5 py-4 text-sm font-semibold">Edit lead details</summary>
            <div className="border-t border-border p-5">
              <ActionForm action={updateLeadAction} submitLabel="Save changes">
                <input type="hidden" name="id" value={lead.id} />
                <LeadFields
                  campaigns={lead.campaign && !campaigns.some((c) => c.value === lead.campaign!.id) ? [{ value: lead.campaign.id, label: `${lead.campaign.client.companyName} · ${lead.campaign.name}` }, ...campaigns] : campaigns}
                  d={{ ...lead, estimatedValue: lead.estimatedValue }}
                />
              </ActionForm>
            </div>
          </details>
        </Card>
      )}
    </div>
  );
}

function Info({ label, value, tone, icon }: { label: string; value: string; tone?: "warning"; icon?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1 flex items-center gap-1.5 truncate text-sm font-medium ${tone === "warning" ? "text-warning" : ""}`}>{icon}{value}</div>
    </div>
  );
}
