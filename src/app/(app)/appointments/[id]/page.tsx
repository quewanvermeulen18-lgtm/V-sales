import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Video } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatDateTime } from "@/lib/format";
import { LEAD_STATUS_LABELS } from "@/lib/leads";
import { APPOINTMENT_STATUS_LABELS, canChangeAppointment } from "@/lib/sales-ops";
import { APPOINTMENT_STATUS_TONE, LEAD_STATUS_TONE } from "@/lib/status-tones";
import { closerOptions, getAppointmentDetail } from "@/server/appointments";
import { recordAppointmentOutcomeAction, rescheduleAppointmentAction } from "@/server/actions/appointments";
import { ActionForm, Field } from "@/components/forms/form";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input, Select, Textarea } from "@/components/ui/input";

export const metadata: Metadata = { title: "Appointment" };

const name = (p: { firstName: string; lastName: string } | null) => (p ? `${p.firstName} ${p.lastName}`.trim() : null);

export default async function AppointmentPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePagePermission("appointments.view");
  const { id } = await params;
  const a = await getAppointmentDetail(user, id);
  if (!a) notFound();
  const canManage = user.permissions.has("appointments.manage") && canChangeAppointment(a.status);
  const started = a.scheduledAt <= new Date();
  const closers = canManage ? await closerOptions() : [];
  if (a.closer && !closers.some((c) => c.value === a.closer!.id)) closers.unshift({ value: a.closer.id, label: name(a.closer)! });
  const overdue = a.status === "SCHEDULED" && started;

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <PageHeader
        eyebrow={<Link href="/appointments" className="hover:underline">Appointments</Link>}
        title={`${a.lead.fullName} · ${formatDateTime(a.scheduledAt)}`}
        description={`${a.durationMinutes} minutes${a.lead.campaign ? ` · ${a.lead.campaign.client.companyName} · ${a.lead.campaign.name}` : ""}`}
        actions={<Badge tone={overdue ? "warning" : APPOINTMENT_STATUS_TONE[a.status]} className="text-xs">{overdue ? "Needs outcome" : APPOINTMENT_STATUS_LABELS[a.status]}</Badge>}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Info label="Lead"><Link href={`/crm/${a.lead.id}`} className="hover:text-accent">{a.lead.fullName}</Link> <Badge tone={LEAD_STATUS_TONE[a.lead.status]}>{LEAD_STATUS_LABELS[a.lead.status]}</Badge></Info>
        <Info label="Closer">{name(a.closer) ?? <span className="text-warning">Not assigned</span>}</Info>
        <Info label="Booked by">{name(a.setter) ?? "—"}</Info>
        <Info label="Meeting link">
          {a.meetingUrl ? <a href={a.meetingUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-accent hover:underline"><Video className="h-4 w-4" />Join</a> : "—"}
        </Info>
      </div>

      {a.notes && (
        <Card>
          <CardHeader title="Notes" />
          <CardBody><p className="whitespace-pre-wrap text-sm text-muted">{a.notes}</p></CardBody>
        </Card>
      )}

      {canManage && (
        <div className="grid gap-5 md:grid-cols-2">
          <Card>
            <CardHeader title="Record outcome" description={started ? "Attended moves the lead to Appointment attended." : "Attended and no-show can be recorded once the call has started."} />
            <CardBody>
              <ActionForm action={recordAppointmentOutcomeAction} submitLabel="Save outcome">
                <input type="hidden" name="id" value={a.id} />
                <Field name="outcome" label="Outcome">
                  <Select id="outcome" name="outcome" defaultValue={started ? "COMPLETED" : "CANCELLED"}>
                    <option value="COMPLETED" disabled={!started}>Attended</option>
                    <option value="NO_SHOW" disabled={!started}>No-show</option>
                    <option value="CANCELLED">Cancelled</option>
                  </Select>
                </Field>
                <Field name="notes" label="Notes"><Textarea id="notes" name="notes" maxLength={2000} placeholder="What happened on the call" /></Field>
              </ActionForm>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Reschedule" description="The original stays in the history as rescheduled." />
            <CardBody>
              <ActionForm action={rescheduleAppointmentAction} submitLabel="Reschedule">
                <input type="hidden" name="id" value={a.id} />
                <Field name="scheduledAt" label="New date and time (agency time)"><Input id="scheduledAt" name="scheduledAt" type="datetime-local" required /></Field>
                <Field name="closerId" label="Closer">
                  <Select id="closerId" name="closerId" defaultValue={a.closer?.id ?? ""}>
                    <option value="">Keep current</option>
                    {closers.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </Select>
                </Field>
                <Field name="reason" label="Reason"><Input id="reason" name="reason" maxLength={500} placeholder="e.g. lead asked to move it" /></Field>
              </ActionForm>
            </CardBody>
          </Card>
        </div>
      )}
      <p className="text-[11px] text-subtle">Booked {formatDateTime(a.createdAt)}. Times are in agency time.</p>
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-medium">{children}</div>
    </div>
  );
}
