import { describe, expect, it } from "vitest";
import { lastMonths, periodRange, zonedMidnight } from "@/lib/dates";
import { formatMoney, formatRate } from "@/lib/format";

const TZ = "Africa/Johannesburg"; // UTC+2, no DST

describe("period ranges", () => {
  // Wednesday 2026-12-16 01:30 in Johannesburg = Tuesday 23:30 UTC
  const now = new Date("2026-12-15T23:30:00Z");

  it("computes midnight in the agency timezone", () => {
    expect(zonedMidnight(2026, 12, 16, TZ).toISOString()).toBe("2026-12-15T22:00:00.000Z");
  });
  it("uses the local day, not the UTC day", () => {
    expect(periodRange("today", now, TZ).start?.toISOString()).toBe("2026-12-15T22:00:00.000Z");
  });
  it("starts weeks on Monday", () => {
    expect(periodRange("week", now, TZ).start?.toISOString()).toBe("2026-12-13T22:00:00.000Z"); // Mon 14 Dec local
  });
  it("handles month, quarter and year", () => {
    expect(periodRange("month", now, TZ).start?.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(periodRange("quarter", now, TZ).start?.toISOString()).toBe("2026-09-30T22:00:00.000Z");
    expect(periodRange("year", now, TZ).start?.toISOString()).toBe("2025-12-31T22:00:00.000Z");
    expect(periodRange("all", now, TZ).start).toBeNull();
  });
  it("handles DST zones", () => {
    // London switches to BST on 2026-03-29
    expect(zonedMidnight(2026, 3, 30, "Europe/London").toISOString()).toBe("2026-03-29T23:00:00.000Z");
    expect(zonedMidnight(2026, 1, 15, "Europe/London").toISOString()).toBe("2026-01-15T00:00:00.000Z");
  });
  it("lists the last months oldest first, contiguous", () => {
    const m = lastMonths(6, now, TZ);
    expect(m).toHaveLength(6);
    expect(m[5]!.label).toBe("Dec 26");
    for (let i = 1; i < m.length; i++) expect(m[i]!.start.getTime()).toBe(m[i - 1]!.end.getTime());
  });
});

describe("formatting", () => {
  it("never fabricates a rate from an empty denominator", () => {
    expect(formatRate(0, 0)).toBe("—");
    expect(formatRate(1, 4)).toBe("25.0%");
  });
  it("formats money", () => {
    expect(formatMoney(367.5, "USD", true)).toBe("$367.50");
    expect(formatMoney(7000, "USD", true)).toBe("$7,000");
    expect(formatMoney(150000, "USD", true)).toBe("$150K");
    expect(formatMoney(1234.5, "ZAR")).toContain("1,234.50");
  });
});
