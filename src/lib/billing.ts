/**
 * Pure rules for billing client fees (monthly fee + fee per meeting held).
 * No database access; unit tested in tests/billing.test.ts.
 */
import { agencyTimezone, zonedMidnight, zonedParts } from "@/lib/dates";
import { formatMoney } from "@/lib/format";

const DAY = 86_400_000;
const cents = (n: number) => Math.round(n * 100) / 100;

export interface BillingMonth {
  /** yyyy-mm */
  key: string;
  label: string;
  /** first and last calendar day, UTC midnight (matches DATE columns) */
  first: Date;
  last: Date;
  days: number;
  /** instants bounding the month in the agency timezone: start <= t < end */
  start: Date;
  end: Date;
}

function build(y: number, m: number, tz: string): BillingMonth {
  const first = new Date(Date.UTC(y, m - 1, 1));
  const next = new Date(Date.UTC(y, m, 1));
  return {
    key: first.toISOString().slice(0, 7),
    label: first.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }),
    first,
    last: new Date(next.getTime() - DAY),
    days: Math.round((next.getTime() - first.getTime()) / DAY),
    start: zonedMidnight(y, m, 1, tz),
    end: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, 1, tz),
  };
}

/** Months that have ended in the agency timezone, newest first. Fees are billed once the month is over. */
export function billableMonths(count = 12, now = new Date(), tz = agencyTimezone()): BillingMonth[] {
  const p = zonedParts(now, tz);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(p.year, p.month - 2 - i, 1));
    return build(d.getUTCFullYear(), d.getUTCMonth() + 1, tz);
  });
}

/** Parses yyyy-mm. Null when malformed or when the month hasn't ended. */
export function parseBillingMonth(v: string, now = new Date(), tz = agencyTimezone()): BillingMonth | null {
  const m = /^(20\d{2})-(0[1-9]|1[0-2])$/.exec(v);
  if (!m) return null;
  const b = build(Number(m[1]), Number(m[2]), tz);
  return b.end <= now ? b : null;
}

/** Calendar days of the month on which the agreement was in force (both ends inclusive). */
export function daysInForce(month: BillingMonth, from: Date, to: Date | null): number {
  const a = Math.max(month.first.getTime(), from.getTime());
  const b = Math.min(month.last.getTime(), to?.getTime() ?? Infinity);
  return b < a ? 0 : Math.round((b - a) / DAY) + 1;
}

/** Monthly fee pro-rated by day, plus the fee for each meeting held. */
export function feeAmounts(monthlyFee: number | null, meetingFee: number | null, days: number, daysInMonth: number, meetings: number) {
  const base = cents(((monthlyFee ?? 0) * days) / daysInMonth);
  const meetingTotal = cents((meetingFee ?? 0) * meetings);
  return { base, meetingTotal, total: cents(base + meetingTotal) };
}

export function feeInvoiceNotes(
  r: { name: string; currency: string; monthlyFee: number | null; meetingFee: number | null; days: number; meetings: number; base: number; meetingTotal: number },
  month: BillingMonth,
): string {
  const lines = [`${r.name}: ${month.label}`];
  if (r.monthlyFee !== null) lines.push(`Monthly fee${r.days < month.days ? ` (${r.days} of ${month.days} days)` : ""}: ${formatMoney(r.base, r.currency)}`);
  if (r.meetingFee !== null) lines.push(`Meetings held: ${r.meetings} × ${formatMoney(r.meetingFee, r.currency)} = ${formatMoney(r.meetingTotal, r.currency)}`);
  return lines.join("\n");
}
