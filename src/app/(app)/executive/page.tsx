import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { DELIVERED_PHASE, NAVIGATION } from "@/lib/navigation";
import { formatNumber, formatDateTime } from "@/lib/format";
import { hoursAgo } from "@/lib/dates";
import { PageHeader } from "@/components/ui/page-header";
import { Card, CardHeader } from "@/components/ui/card";
import { Stat } from "@/components/ui/stat";
import { Badge } from "@/components/ui/badge";

export const metadata: Metadata = { title: "Executive Office" };

export default async function ExecutivePage() {
  const user = await requirePagePermission("executive.view");
  const since = hoursAgo(24);
  const [users, activeUsers, employees, clients, campaigns, leads, failedLogins, recent] = await Promise.all([
    db.user.count(),
    db.user.count({ where: { status: "ACTIVE" } }),
    db.employee.count({ where: { status: { not: "TERMINATED" } } }),
    db.client.count(),
    db.campaign.count(),
    db.lead.count(),
    db.auditLog.count({ where: { action: "auth.login_failed", createdAt: { gte: since } } }),
    db.auditLog.findMany({ orderBy: { createdAt: "desc" }, take: 8, include: { actor: { select: { name: true } } } }),
  ]);
  const departments = NAVIGATION.find((s) => s.title === "Departments")!.items;

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Department 01"
        title="Executive Office"
        description="The founder's control room: complete visibility of the agency, people, access and system configuration."
        actions={
          <Link href="/" className="inline-flex h-9 items-center gap-2 rounded-md bg-accent px-4 text-sm font-medium text-white hover:bg-accent-hover">
            Open Command Center <ArrowRight className="h-4 w-4" />
          </Link>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="User accounts" value={formatNumber(users)} hint={`${formatNumber(activeUsers)} active`} />
        <Stat label="Employees" value={formatNumber(employees)} />
        <Stat label="Clients" value={formatNumber(clients)} />
        <Stat label="Campaigns" value={formatNumber(campaigns)} />
        <Stat label="Leads" value={formatNumber(leads)} />
        <Stat label="Failed sign-ins (24h)" value={formatNumber(failedLogins)} tone={failedLogins > 10 ? "danger" : undefined} />
        <Stat label="Your role" value={<span className="text-base">{user.roleName}</span>} />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Departments" description="Delivery status per department" />
          <ul className="divide-y divide-border">
            {departments.map((d) => (
              <li key={d.href}>
                <Link href={d.href} className="flex items-center gap-3 px-5 py-3 text-sm hover:bg-surface-2">
                  <span className="w-6 text-xs tabular-nums text-subtle">{d.code}</span>
                  <span className="flex-1">{d.label}</span>
                  <Badge tone={(d.phase ?? 1) <= DELIVERED_PHASE ? "success" : "warning"}>{(d.phase ?? 1) <= DELIVERED_PHASE ? "Live" : `Phase ${d.phase}`}</Badge>
                </Link>
              </li>
            ))}
          </ul>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader title="System configuration" />
            <ul className="divide-y divide-border text-sm">
              {user.permissions.has("users.manage") && (
                <li><Link href="/settings/users" className="flex justify-between px-5 py-3 hover:bg-surface-2">Users, roles & access <ArrowRight className="h-4 w-4 text-muted" /></Link></li>
              )}
              {user.permissions.has("audit.view") && (
                <li><Link href="/settings/audit" className="flex justify-between px-5 py-3 hover:bg-surface-2">Audit log <ArrowRight className="h-4 w-4 text-muted" /></Link></li>
              )}
            </ul>
          </Card>
          <Card>
            <CardHeader title="Latest system events" action={<Link href="/settings/audit" className="text-xs text-accent hover:underline">View all</Link>} />
            <ul className="divide-y divide-border">
              {recent.map((r) => (
                <li key={r.id} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <Badge tone={r.action.includes("failed") ? "danger" : "neutral"}>{r.action}</Badge>
                  <span className="flex-1 truncate text-muted">{r.actor?.name ?? "—"}</span>
                  <time className="text-[11px] tabular-nums text-subtle">{formatDateTime(r.createdAt)}</time>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
