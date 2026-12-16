import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, Video } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatNumber } from "@/lib/format";
import { APPOINTMENT_STATUS_LABELS } from "@/lib/sales-ops";
import { APPOINTMENT_STATUS_TONE } from "@/lib/status-tones";
import { APPOINTMENT_VIEWS, dayKey, listAppointments, type AppointmentView } from "@/server/appointments";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "Appointments" };

const VIEW_LABEL: Record<AppointmentView, string> = { upcoming: "Upcoming", outcome: "Needs outcome", past: "Past" };
const time = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: process.env.AGENCY_TIMEZONE || "Africa/Johannesburg", hour: "2-digit", minute: "2-digit" }).format(d);
const name = (p: { firstName: string; lastName: string } | null) => (p ? `${p.firstName} ${p.lastName}`.trim() : null);

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requirePagePermission("appointments.view");
  const sp = await searchParams;
  const view: AppointmentView = APPOINTMENT_VIEWS.includes(sp.view as never) ? (sp.view as AppointmentView) : "upcoming";
  const mine = sp.mine === "1" && !!user.employeeId;
  const { rows, counts } = await listAppointments(user, view, mine);
  const qs = (patch: { view?: AppointmentView; mine?: boolean }) => {
    const p = new URLSearchParams();
    const v = patch.view ?? view;
    const m = patch.mine ?? mine;
    if (v !== "upcoming") p.set("view", v);
    if (m) p.set("mine", "1");
    const s = p.toString();
    return s ? `/appointments?${s}` : "/appointments";
  };
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = dayKey(r.scheduledAt);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Sales desk"
        title="Appointments"
        description={`Sales calls booked by setters and taken by closers. ${formatNumber(counts.today)} on the agenda today. Book new appointments from a lead's page.`}
      />

      <div className="flex flex-wrap items-center gap-1.5">
        {APPOINTMENT_VIEWS.map((v) => (
          <Link key={v} href={qs({ view: v })} className={cn("rounded-lg border px-3 py-2 text-xs", view === v ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg", v === "outcome" && counts.outcome > 0 && view !== v && "border-warning/50")}>
            {VIEW_LABEL[v]} <span className={cn("ml-1 font-semibold tabular-nums", v === "outcome" && counts.outcome > 0 && "text-warning")}>{formatNumber(counts[v])}</span>
          </Link>
        ))}
        {user.employeeId && (
          <Link href={qs({ mine: !mine })} className={cn("ml-auto rounded-lg border px-3 py-2 text-xs", mine ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            {mine ? "Showing only mine" : "Only mine"}
          </Link>
        )}
      </div>

      {rows.length === 0 ? (
        <Card className="p-5">
          <Empty title={view === "outcome" ? "Nothing waiting for an outcome" : view === "upcoming" ? "No upcoming appointments" : "No past appointments"}>
            {view === "upcoming" && "Open a lead in the CRM and use Book appointment."}
          </Empty>
        </Card>
      ) : (
        <div className="space-y-4">
          {[...groups.entries()].map(([day, items]) => (
            <Card key={day} className="overflow-hidden">
              <div className="border-b border-border bg-surface-2 px-5 py-2 text-xs font-semibold text-muted">{day}</div>
              <ul className="divide-y divide-border">
                {items.map((a) => (
                  <li key={a.id}>
                    <Link href={`/appointments/${a.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3 hover:bg-surface-2">
                      <span className="flex w-24 items-center gap-1.5 text-sm font-medium tabular-nums"><CalendarClock className="h-4 w-4 text-muted" />{time(a.scheduledAt)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{a.lead.fullName}</span>
                        <span className="block truncate text-xs text-muted">{[a.lead.company, a.lead.campaign ? `${a.lead.campaign.client.companyName} · ${a.lead.campaign.name}` : null].filter(Boolean).join(" · ") || "No campaign"}</span>
                      </span>
                      <span className="text-xs text-muted">Closer: {name(a.closer) ?? <span className="text-warning">none</span>}</span>
                      <span className="text-xs text-muted">Setter: {name(a.setter) ?? "—"}</span>
                      {a.meetingUrl && <Video className="h-4 w-4 text-muted" aria-label="Has a meeting link" />}
                      <Badge tone={a.status === "SCHEDULED" && a.scheduledAt < new Date() ? "warning" : APPOINTMENT_STATUS_TONE[a.status]}>
                        {a.status === "SCHEDULED" && a.scheduledAt < new Date() ? "Needs outcome" : APPOINTMENT_STATUS_LABELS[a.status]}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
          {rows.length === 200 && <p className="text-xs text-subtle">Showing the first 200.</p>}
        </div>
      )}
    </div>
  );
}
