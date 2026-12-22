/**
 * Pure helpers for the Performance Centre (Phase 5): period comparison,
 * ratios and CSV export. No database access; unit tested in
 * tests/performance.test.ts.
 */
import { periodRange, type DateRange, type Period } from "@/lib/dates";

/**
 * The same stretch of the previous period, for like-for-like comparison:
 * this month so far vs the same number of days last month. Null for "all".
 */
export function previousRange(period: Period, now = new Date(), tz?: string): DateRange | null {
  const cur = periodRange(period, now, tz);
  if (!cur.start) return null;
  const prev = periodRange(period, new Date(cur.start.getTime() - 1), tz);
  if (!prev.start) return null;
  const elapsed = now.getTime() - cur.start.getTime();
  return { start: prev.start, end: new Date(Math.min(prev.start.getTime() + elapsed, cur.start.getTime() - 1)) };
}

/** Change from `prev` to `cur`. Percent is null when there's nothing to compare against (never a fabricated ∞ or 100%). */
export function delta(cur: number, prev: number | null | undefined) {
  if (prev === null || prev === undefined) return null;
  const diff = cur - prev;
  return { diff, pct: prev === 0 ? null : (diff / Math.abs(prev)) * 100, dir: diff > 0 ? "up" : diff < 0 ? "down" : "flat" } as const;
}

/** Ratio or null when the denominator is zero. */
export function ratio(n: number, d: number): number | null {
  return d > 0 ? n / d : null;
}

export function pct(v: number | null): string {
  return v === null ? "—" : `${(v * 100).toFixed(1)}%`;
}

/** Ordered pipeline stages for funnels; a lead counts in every stage it reached. */
export const FUNNEL_STAGES = [
  { key: "created", label: "Leads" },
  { key: "contacted", label: "Contacted" },
  { key: "qualified", label: "Qualified" },
  { key: "booked", label: "Appointment booked" },
  { key: "attended", label: "Attended" },
  { key: "won", label: "Won" },
] as const;
const REACHED: Record<string, number> = { NEW: 0, CONTACTED: 1, QUALIFIED: 2, APPOINTMENT_BOOKED: 3, APPOINTMENT_ATTENDED: 4, NEGOTIATION: 4, WON: 5 };

/**
 * Funnel counts from lead statuses. LOST leads count as "created" and
 * "contacted" only (we don't know how far they got before being lost).
 */
export function funnelFromStatuses(counts: Partial<Record<string, number>>) {
  const out = [0, 0, 0, 0, 0, 0];
  for (const [status, n] of Object.entries(counts)) {
    if (!n) continue;
    const reached = status === "LOST" ? 1 : (REACHED[status] ?? 0);
    for (let i = 0; i <= reached; i++) out[i]! += n;
  }
  return FUNNEL_STAGES.map((s, i) => ({ ...s, count: out[i]!, fromPrev: i === 0 ? null : ratio(out[i]!, out[i - 1]!) }));
}

/** CSV with RFC 4180 quoting; cells that a spreadsheet would run as a formula are prefixed with '. */
export function toCsv(header: string[], rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    if (v === null) return "";
    let s = String(v);
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** The reply target for new enquiries, in minutes. */
export const REPLY_TARGET_MINUTES = 5;

/**
 * First-reply speed. An enquiry still waiting counts as missed once the target
 * has passed; one that arrived a moment ago isn't counted yet. The median
 * covers answered enquiries only.
 */
export function responseStats(rows: { receivedAt: Date; firstReplyAt: Date | null }[], now: Date) {
  const target = REPLY_TARGET_MINUTES * 60_000;
  const waits = rows.filter((r) => r.firstReplyAt).map((r) => Math.max(0, r.firstReplyAt!.getTime() - r.receivedAt.getTime()));
  const unanswered = rows.filter((r) => !r.firstReplyAt && now.getTime() - r.receivedAt.getTime() > target).length;
  const onTime = waits.filter((w) => w <= target).length;
  const sorted = [...waits].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = !sorted.length ? null : sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return { enquiries: waits.length + unanswered, unanswered, onTime, onTimeRate: ratio(onTime, waits.length + unanswered), medianMinutes: median === null ? null : median / 60_000 };
}

/** Minutes as "4 min", "2.5 h" or "3.0 days". */
export function formatWait(minutes: number | null): string {
  if (minutes === null) return "—";
  if (minutes < 1) return "under 1 min";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  if (minutes < 1440) return `${(minutes / 60).toFixed(1)} h`;
  return `${(minutes / 1440).toFixed(1)} days`;
}
