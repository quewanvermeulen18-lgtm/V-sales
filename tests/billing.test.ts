import { describe, expect, it } from "vitest";
import { billableMonths, daysInForce, feeAmounts, parseBillingMonth } from "@/lib/billing";

const TZ = "Africa/Johannesburg";
const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("billing months", () => {
  it("lists only months that have ended, across a year boundary", () => {
    expect(billableMonths(2, new Date("2027-01-10T00:00:00Z"), TZ).map((m) => m.key)).toEqual(["2026-12", "2026-11"]);
  });
  it("follows the agency timezone at the month edge", () => {
    // 22:00 UTC on 31 Dec is midnight on 1 Jan in Johannesburg.
    expect(parseBillingMonth("2026-12", new Date("2026-12-31T21:59:00Z"), TZ)).toBeNull();
    const m = parseBillingMonth("2026-12", new Date("2026-12-31T22:00:00Z"), TZ)!;
    expect(m.days).toBe(31);
    expect(m.start.toISOString()).toBe("2026-11-30T22:00:00.000Z");
  });
  it("rejects malformed months", () => {
    for (const v of ["", "2026-13", "2026-1", "x"]) expect(parseBillingMonth(v, new Date("2027-06-01"), TZ)).toBeNull();
  });
});

describe("fees", () => {
  const nov = parseBillingMonth("2026-11", new Date("2026-12-22"), TZ)!;
  it("counts days in force inclusively", () => {
    expect(daysInForce(nov, d("2026-01-01"), null)).toBe(30);
    expect(daysInForce(nov, d("2026-11-16"), null)).toBe(15);
    expect(daysInForce(nov, d("2026-01-01"), d("2026-11-01"))).toBe(1);
    expect(daysInForce(nov, d("2026-12-01"), null)).toBe(0);
  });
  it("pro-rates the monthly fee and adds meetings held", () => {
    expect(feeAmounts(3000, 100, 15, 30, 4)).toEqual({ base: 1500, meetingTotal: 400, total: 1900 });
    expect(feeAmounts(null, 100, 30, 30, 0).total).toBe(0);
    expect(feeAmounts(1000, null, 10, 31, 5).total).toBe(322.58);
  });
});
