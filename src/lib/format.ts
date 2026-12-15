export function formatMoney(amount: number, currency = "USD", compact = false): string {
  try {
    const useCompact = compact && Math.abs(amount) >= 100_000;
    const digits = useCompact ? 1 : compact && Number.isInteger(amount) ? 0 : 2;
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      notation: useCompact ? "compact" : "standard",
      maximumFractionDigits: digits,
      minimumFractionDigits: useCompact ? 0 : digits,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

/** Ratio as a percentage string; "—" when the denominator is zero (no fabricated 0%). */
export function formatRate(numerator: number, denominator: number): string {
  if (!denominator) return "—";
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
}

export function rate(numerator: number, denominator: number): number | null {
  return denominator ? numerator / denominator : null;
}

export function formatDateTime(d: Date, tz = process.env.AGENCY_TIMEZONE || "Africa/Johannesburg"): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]!.toUpperCase())
    .join("");
}
