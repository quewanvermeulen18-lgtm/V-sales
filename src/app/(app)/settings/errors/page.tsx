import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { resolveErrorAction } from "@/server/actions/errors";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Error Log" };

export default async function ErrorLogPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePagePermission("audit.view");
  const sp = await searchParams;
  const showResolved = sp.show === "all";
  const where = showResolved ? {} : { resolvedAt: null };
  const [rows, openCount] = await Promise.all([
    db.errorEvent.findMany({ where, orderBy: { lastSeenAt: "desc" }, take: 100 }),
    db.errorEvent.count({ where: { resolvedAt: null } }),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="System"
        title="Error Log"
        description="Server errors, grouped so a repeating fault shows once with a count. Built in and free: no outside service sees your data. Marking one resolved hides it until it happens again."
      />
      <div className="flex items-center gap-3 text-sm">
        <Badge tone={openCount ? "danger" : "success"}>{openCount} open</Badge>
        <Link href={showResolved ? "/settings/errors" : "/settings/errors?show=all"} className="text-muted underline hover:text-fg">
          {showResolved ? "Show open only" : "Include resolved"}
        </Link>
      </div>
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-5"><Empty title={showResolved ? "No errors recorded" : "No open errors"}>Errors from pages, actions, API routes and automation jobs appear here.</Empty></div>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r) => (
              <li key={r.id} className="space-y-2 px-5 py-4" data-error-row>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="neutral">{r.kind}</Badge>
                      {r.resolvedAt ? <Badge tone="success">resolved</Badge> : <Badge tone="danger">open</Badge>}
                      <span className="text-xs text-muted tabular-nums">{r.count}× · last {formatDateTime(r.lastSeenAt)} · first {formatDateTime(r.firstSeenAt)}</span>
                    </div>
                    <p className="mt-1 break-words font-mono text-xs">{r.message}</p>
                    {r.path && <p className="mt-0.5 text-xs text-subtle">{r.path}{r.digest ? ` · digest ${r.digest}` : ""}</p>}
                  </div>
                  {!r.resolvedAt && (
                    <form action={resolveErrorAction}>
                      <input type="hidden" name="id" value={r.id} />
                      <Button size="sm" variant="secondary" type="submit">Mark resolved</Button>
                    </form>
                  )}
                </div>
                {r.stack && (
                  <details>
                    <summary className="cursor-pointer text-xs text-muted">Stack trace</summary>
                    <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-surface-2 p-3 text-[11px] leading-relaxed">{r.stack}</pre>
                  </details>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
