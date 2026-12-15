/**
 * Period maths in the agency's timezone (default Africa/Johannesburg, set via
 * AGENCY_TIMEZONE). Returns UTC instants for querying the database.
 */
export type Period = "today" | "week" | "month" | "quarter" | "year" | "all";
export const PERIODS: { value: Period; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "quarter", label: "This quarter" },
  { value: "year", label: "This year" },
  { value: "all", label: "All time" },
];

export function isPeriod(v: unknown): v is Period {
  return typeof v === "string" && PERIODS.some((p) => p.value === v);
}

export function agencyTimezone(): string {
  return process.env.AGENCY_TIMEZONE || "Africa/Johannesburg";
}

/** Wall-clock parts of `date` in `tz`. */
export function zonedParts(date: Date, tz: string) {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "short",
  });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  return {
    year: +p.year,
    month: +p.month, // 1-12
    day: +p.day,
    hour: +p.hour,
    minute: +p.minute,
    second: +p.second,
    weekday, // 0 = Sunday
  };
}

/** UTC instant of wall-clock midnight y-m-d in tz. */
export function zonedMidnight(y: number, m: number, d: number, tz: string): Date {
  // Start with the UTC guess and correct by the zone offset at that instant (twice for DST edges).
  let guess = Date.UTC(y, m - 1, d);
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    guess -= asUtc - Date.UTC(y, m - 1, d);
  }
  return new Date(guess);
}

export interface DateRange {
  start: Date | null; // null = unbounded
  end: Date;
}

/** Current period range [start, now] in the agency timezone. Weeks start on Monday. */
export function periodRange(period: Period, now = new Date(), tz = agencyTimezone()): DateRange {
  if (period === "all") return { start: null, end: now };
  const p = zonedParts(now, tz);
  let y = p.year,
    m = p.month,
    d = p.day;
  if (period === "week") {
    const back = (p.weekday + 6) % 7; // days since Monday
    const dt = new Date(Date.UTC(y, m - 1, d - back));
    y = dt.getUTCFullYear();
    m = dt.getUTCMonth() + 1;
    d = dt.getUTCDate();
  } else if (period === "month") d = 1;
  else if (period === "quarter") {
    m = Math.floor((m - 1) / 3) * 3 + 1;
    d = 1;
  } else if (period === "year") {
    m = 1;
    d = 1;
  }
  return { start: zonedMidnight(y, m, d, tz), end: now };
}

/** Start instants of the last `count` calendar months (oldest first), in tz. */
export function lastMonths(count: number, now = new Date(), tz = agencyTimezone()) {
  const p = zonedParts(now, tz);
  const out: { label: string; start: Date; end: Date }[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(p.year, p.month - 1 - i, 1));
    const next = new Date(Date.UTC(p.year, p.month - i, 1));
    out.push({
      label: dt.toLocaleString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }),
      start: zonedMidnight(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1, tz),
      end: zonedMidnight(next.getUTCFullYear(), next.getUTCMonth() + 1, 1, tz),
    });
  }
  return out;
}

export function rangeFilter(r: DateRange) {
  return r.start ? { gte: r.start, lte: r.end } : { lte: r.end };
}

export function hoursAgo(hours: number, now = new Date()): Date {
  return new Date(now.getTime() - hours * 3_600_000);
}
