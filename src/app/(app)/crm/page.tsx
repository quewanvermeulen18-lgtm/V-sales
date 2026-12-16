import type { Metadata } from "next";
import Link from "next/link";
import { AlarmClock, Plus, Upload } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { LEAD_STATUSES, LEAD_STATUS_LABELS } from "@/lib/leads";
import { LEAD_STATUS_TONE } from "@/lib/status-tones";
import { listLeads, parseLeadFilters, type LeadFilters } from "@/server/leads";
import { assignableEmployees, campaignOptions } from "@/server/options";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";

export const metadata: Metadata = { title: "CRM & Leads" };

function href(f: LeadFilters, patch: Partial<LeadFilters>) {
  const n = { ...f, ...patch };
  const p = new URLSearchParams();
  if (n.q) p.set("q", n.q);
  if (n.status) p.set("status", n.status);
  if (n.owner) p.set("owner", n.owner);
  if (n.campaignId) p.set("campaign", n.campaignId);
  if (n.dueOnly) p.set("due", "1");
  if (n.sort && n.sort !== "recent") p.set("sort", n.sort);
  if (n.page && n.page > 1) p.set("page", String(n.page));
  const s = p.toString();
  return s ? `/crm?${s}` : "/crm";
}

const linkBtn = "inline-flex h-9 items-center gap-2 rounded-md px-4 text-sm font-medium transition-colors";

export default async function CrmPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePagePermission("leads.view");
  const f = parseLeadFilters(await searchParams);
  const [data, campaigns, owners] = await Promise.all([
    listLeads(user, f),
    campaignOptions(user),
    user.permissions.has("leads.assign") || user.scope === "ALL" ? assignableEmployees(user) : Promise.resolve([]),
  ]);
  const canManage = user.permissions.has("leads.manage");
  const canImport = canManage && user.permissions.has("leads.import");
  const allCount = Object.values(data.counts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Department 03"
        title="CRM & Leads"
        description="Every lead you can access, with owner, campaign, status, value and follow-ups."
        actions={
          <>
            {canImport && (
              <Link href="/crm/import" className={cn(linkBtn, "border border-border-strong bg-surface-2 hover:bg-surface-3")}>
                <Upload className="h-4 w-4" /> Import CSV
              </Link>
            )}
            {canManage && (
              <Link href="/crm/new" className={cn(linkBtn, "bg-accent text-white hover:bg-accent-hover")}>
                <Plus className="h-4 w-4" /> New lead
              </Link>
            )}
          </>
        }
      />

      <nav aria-label="Pipeline stages" className="flex gap-1.5 overflow-x-auto pb-1">
        <Link href={href(f, { status: undefined, page: 1 })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", !f.status ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
          All <span className="ml-1 font-semibold tabular-nums">{formatNumber(allCount)}</span>
        </Link>
        {LEAD_STATUSES.map((s) => (
          <Link key={s} href={href(f, { status: s, page: 1 })} className={cn("shrink-0 rounded-lg border px-3 py-2 text-xs", f.status === s ? "border-accent bg-accent-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
            {LEAD_STATUS_LABELS[s]} <span className="ml-1 font-semibold tabular-nums">{formatNumber(data.counts[s])}</span>
          </Link>
        ))}
        <Link href={href(f, { dueOnly: !f.dueOnly, page: 1 })} className={cn("flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs", f.dueOnly ? "border-warning bg-warning-soft text-fg" : "border-border bg-surface text-muted hover:text-fg")}>
          <AlarmClock className="h-3.5 w-3.5 text-warning" /> Follow-ups due <span className="font-semibold tabular-nums">{formatNumber(data.dueCount)}</span>
        </Link>
      </nav>

      <form method="get" action="/crm" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto]">
        {f.status && <input type="hidden" name="status" value={f.status} />}
        {f.dueOnly && <input type="hidden" name="due" value="1" />}
        <Input name="q" defaultValue={f.q ?? ""} placeholder="Search name, email, phone or company" aria-label="Search leads" />
        <Select name="owner" defaultValue={f.owner ?? ""} aria-label="Owner">
          <option value="">Any owner</option>
          {user.employeeId && <option value="me">Mine</option>}
          <option value="none">Unassigned</option>
          {owners.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
        <Select name="campaign" defaultValue={f.campaignId ?? ""} aria-label="Campaign">
          <option value="">Any campaign</option>
          {campaigns.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </Select>
        <Select name="sort" defaultValue={f.sort} aria-label="Sort">
          <option value="recent">Newest first</option>
          <option value="updated">Recently updated</option>
          <option value="followup">Follow-up date</option>
          <option value="value">Highest value</option>
          <option value="name">Name A–Z</option>
        </Select>
        <Button type="submit" variant="secondary">Apply</Button>
      </form>

      <Card className="overflow-hidden">
        {data.leads.length === 0 ? (
          <div className="p-5">
            <Empty title={allCount ? "No leads match these filters" : "No leads yet"}>
              {allCount ? <Link href="/crm" className="text-accent">Clear filters</Link> : canManage ? "Add a lead or import a CSV to get started." : "Leads assigned to you will appear here."}
            </Empty>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">Lead</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Owner</th>
                  <th className="px-3 py-2 font-medium">Campaign</th>
                  <th className="px-3 py-2 text-right font-medium">Value</th>
                  <th className="px-3 py-2 font-medium">Follow-up</th>
                  <th className="px-5 py-2 font-medium">Added</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.leads.map((l) => (
                  <tr key={l.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3">
                      <Link href={`/crm/${l.id}`} className="font-medium hover:text-accent">{l.fullName}</Link>
                      <div className="text-xs text-muted">{[l.company, l.email ?? l.phone].filter(Boolean).join(" · ") || "—"}</div>
                    </td>
                    <td className="px-3 py-3"><Badge tone={LEAD_STATUS_TONE[l.status]}>{LEAD_STATUS_LABELS[l.status]}</Badge></td>
                    <td className="px-3 py-3 text-xs">{l.ownerName ?? <span className="text-subtle">Unassigned</span>}</td>
                    <td className="px-3 py-3 text-xs text-muted">{l.campaign ? `${l.campaign.client.companyName} · ${l.campaign.name}` : "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{l.estimatedValue !== null ? formatMoney(l.estimatedValue, l.currency, true) : <span className="text-subtle">—</span>}</td>
                    <td className={cn("px-3 py-3 text-xs tabular-nums", l.overdue ? "font-medium text-warning" : "text-muted")}>
                      {l.followUpAt ? <>{l.overdue && <AlarmClock className="mr-1 inline h-3.5 w-3.5" aria-label="Overdue" />}{formatDateTime(l.followUpAt)}</> : "—"}
                    </td>
                    <td className="px-5 py-3 text-xs text-muted tabular-nums">{formatDateTime(l.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.total > 0 && (
          <div className="flex items-center justify-between border-t border-border px-5 py-3 text-xs text-muted">
            <span>
              {formatNumber((data.page - 1) * 25 + 1)}–{formatNumber(Math.min(data.page * 25, data.total))} of {formatNumber(data.total)}
            </span>
            <div className="flex gap-2">
              {data.page > 1 && <Link className="rounded border border-border px-2.5 py-1 hover:text-fg" href={href(f, { page: data.page - 1 })}>Previous</Link>}
              {data.page < data.pages && <Link className="rounded border border-border px-2.5 py-1 hover:text-fg" href={href(f, { page: data.page + 1 })}>Next</Link>}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
