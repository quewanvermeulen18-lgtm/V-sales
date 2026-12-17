import Link from "next/link";
import { delta, pct } from "@/lib/performance";
import { cn } from "@/components/ui/cn";

/** KPI tile with a like-for-like comparison against the previous period. */
export function KpiTile({ label, value, cur, prev, hint, invert = false }: { label: string; value: string; cur: number | null; prev: number | null | undefined; hint?: string; invert?: boolean }) {
  const d = cur === null || prev === null || prev === undefined ? null : delta(cur, prev);
  const good = d && d.dir !== "flat" ? (d.dir === "up") !== invert : null;
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3.5">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1.5 text-xl font-semibold tabular-nums tracking-tight">{value}</div>
      <div className="mt-1 text-[11px] text-subtle">
        {d ? (
          <span className={cn(good === true && "text-success", good === false && "text-danger")}>
            {d.dir === "up" ? "▲" : d.dir === "down" ? "▼" : "■"} {d.pct === null ? (d.dir === "flat" ? "no change" : "from zero") : `${Math.abs(d.pct).toFixed(0)}%`}
            <span className="text-subtle"> vs previous</span>
          </span>
        ) : (
          (hint ?? "")
        )}
      </div>
    </div>
  );
}

/** Funnel bars from lead stage counts; widths are relative to the first stage. */
export function Funnel({ stages }: { stages: { key: string; label: string; count: number; fromPrev: number | null }[] }) {
  const top = Math.max(stages[0]?.count ?? 0, 1);
  if (!stages[0]?.count) return <p className="text-sm text-muted">No leads created in this period.</p>;
  return (
    <ol className="space-y-2.5">
      {stages.map((s) => (
        <li key={s.key}>
          <div className="flex justify-between text-xs">
            <span>{s.label}</span>
            <span className="tabular-nums text-muted">
              {s.count.toLocaleString("en-US")}
              {s.fromPrev !== null && <span className="ml-2 text-subtle">{pct(s.fromPrev)} of previous step</span>}
            </span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-surface-3" role="presentation"><div className="h-2 rounded-full bg-accent" style={{ width: `${(s.count / top) * 100}%` }} /></div>
        </li>
      ))}
    </ol>
  );
}

export function PersonLink({ id, name }: { id: string; name: string }) {
  return <Link href={`/performance/${id}`} className="font-medium hover:text-accent">{name}</Link>;
}
