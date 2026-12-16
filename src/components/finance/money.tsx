import { formatMoney } from "@/lib/format";

/** Amounts in other currencies that had no exchange rate, so are not in the total. Server-rendered text. */
export function unconvertedText(u: Record<string, number>): string | null {
  const parts = Object.entries(u).filter(([, v]) => v);
  if (!parts.length) return null;
  return `Not included (no rate): ${parts.map(([c, v]) => formatMoney(v, c, true)).join(", ")}`;
}
