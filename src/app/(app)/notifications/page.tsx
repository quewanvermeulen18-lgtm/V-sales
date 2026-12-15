import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { markAllNotificationsReadAction } from "@/server/actions/notifications";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Notifications" };

const TONE: Record<string, Tone> = { INFO: "accent", SUCCESS: "success", WARNING: "warning", CRITICAL: "danger" };

export default async function NotificationsPage() {
  const user = await requireUser();
  const items = await db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 100 });
  const unread = items.filter((n) => !n.readAt).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications"
        description={`${unread} unread`}
        actions={
          unread > 0 && (
            <form action={markAllNotificationsReadAction}>
              <Button variant="secondary" size="sm" type="submit">Mark all as read</Button>
            </form>
          )
        }
      />
      <Card className="overflow-hidden">
        {items.length === 0 ? (
          <div className="p-5"><Empty title="You're all caught up">Automations and teammates will notify you here.</Empty></div>
        ) : (
          <ul className="divide-y divide-border">
            {items.map((n) => (
              <li key={n.id} className={`flex gap-3 px-5 py-3.5 ${n.readAt ? "opacity-60" : ""}`}>
                <Badge tone={TONE[n.severity]} className="mt-0.5 h-fit">{n.severity.toLowerCase()}</Badge>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? <Link href={n.link} className="hover:underline">{n.title}</Link> : n.title}</div>
                  {n.body && <div className="text-xs text-muted">{n.body}</div>}
                </div>
                <time className="text-[11px] tabular-nums text-subtle">{formatDateTime(n.createdAt)}</time>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
