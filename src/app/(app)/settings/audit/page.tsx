import type { Metadata } from "next";
import Link from "next/link";
import { requirePagePermission } from "@/lib/auth/guards";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Empty } from "@/components/ui/empty";

export const metadata: Metadata = { title: "Audit Log" };
const PAGE_SIZE = 50;

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requirePagePermission("audit.view");
  const sp = await searchParams;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(sp.page ?? "1", 10) || 1));
  const action = sp.action?.slice(0, 64) || undefined;

  const where = action ? { action: { startsWith: action } } : {};
  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      include: { actor: { select: { name: true, email: true } } },
    }),
    db.auditLog.count({ where }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (p: number) => `?${new URLSearchParams({ ...(action ? { action } : {}), page: String(p) })}`;

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="System" title="Audit Log" description="Append-only record of sign-ins, account changes and financial operations. Rows cannot be edited or deleted, even in the database." />
      <form className="flex gap-2" method="get">
        <input name="action" defaultValue={action} placeholder="Filter by action, e.g. auth. or user." className="h-9 w-72 rounded-md border border-border bg-surface-2 px-3 text-sm" />
        <button className="h-9 rounded-md border border-border-strong bg-surface-2 px-4 text-sm hover:bg-surface-3">Filter</button>
      </form>
      <Card className="overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-5"><Empty title="No audit entries" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-subtle">
                  <th className="px-5 py-2 font-medium">When</th>
                  <th className="px-3 py-2 font-medium">Action</th>
                  <th className="px-3 py-2 font-medium">Actor</th>
                  <th className="px-3 py-2 font-medium">Entity</th>
                  <th className="px-5 py-2 font-medium">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-5 py-2.5 text-xs tabular-nums text-muted">{formatDateTime(r.createdAt)}</td>
                    <td className="px-3 py-2.5">
                      <Badge tone={r.action.includes("failed") || r.action.includes("blocked") ? "danger" : r.action.startsWith("auth.") ? "neutral" : "accent"}>{r.action}</Badge>
                    </td>
                    <td className="px-3 py-2.5">{r.actor ? r.actor.name : <span className="text-muted">—</span>}</td>
                    <td className="px-3 py-2.5 text-xs text-muted">{r.entityType ? `${r.entityType} ${r.entityId?.slice(-8) ?? ""}` : "—"}</td>
                    <td className="px-5 py-2.5 text-xs text-muted">{r.ipAddress ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>{total} entries · page {page} of {pages}</span>
        <div className="flex gap-3">
          {page > 1 && <Link className="text-accent hover:underline" href={qs(page - 1)}>Previous</Link>}
          {page < pages && <Link className="text-accent hover:underline" href={qs(page + 1)}>Next</Link>}
        </div>
      </div>
    </div>
  );
}
