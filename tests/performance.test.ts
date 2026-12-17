import { describe, expect, it } from "vitest";
import { delta, funnelFromStatuses, previousRange, ratio, toCsv } from "@/lib/performance";

const TZ = "Africa/Johannesburg";

describe("previousRange", () => {
  it("compares month-to-date with the same stretch of last month", () => {
    const now = new Date("2026-12-17T10:00:00Z"); // 12:00 SAST
    const r = previousRange("month", now, TZ)!;
    expect(r.start!.toISOString()).toBe("2026-10-31T22:00:00.000Z"); // 1 Nov 00:00 SAST
    expect(r.end.getTime() - r.start!.getTime()).toBe(now.getTime() - new Date("2026-11-30T22:00:00Z").getTime());
  });
  it("never runs into the current period (long month vs short month)", () => {
    const now = new Date("2026-03-31T20:00:00Z");
    const r = previousRange("month", now, TZ)!;
    expect(r.end.getTime()).toBeLessThan(new Date("2026-02-28T22:00:00Z").getTime());
  });
  it("has no comparison for all time", () => {
    expect(previousRange("all", new Date(), TZ)).toBeNull();
  });
});

describe("delta and ratio", () => {
  it("reports direction and percent, but no percent from zero", () => {
    expect(delta(15, 10)).toEqual({ diff: 5, pct: 50, dir: "up" });
    expect(delta(5, 0)).toEqual({ diff: 5, pct: null, dir: "up" });
    expect(delta(0, 0)?.dir).toBe("flat");
    expect(delta(3, null)).toBeNull();
  });
  it("ratio is null on a zero denominator", () => {
    expect(ratio(1, 0)).toBeNull();
    expect(ratio(1, 4)).toBe(0.25);
  });
});

describe("funnelFromStatuses", () => {
  it("counts each lead in every stage it reached; lost leads only as contacted", () => {
    const f = funnelFromStatuses({ NEW: 4, CONTACTED: 3, QUALIFIED: 1, APPOINTMENT_BOOKED: 1, NEGOTIATION: 1, WON: 2, LOST: 3 });
    expect(f.map((s) => s.count)).toEqual([15, 11, 5, 4, 3, 2]);
    expect(f[0]!.fromPrev).toBeNull();
    expect(f[5]!.fromPrev).toBeCloseTo(2 / 3);
  });
});

describe("toCsv", () => {
  it("quotes and neutralises spreadsheet formulas", () => {
    expect(toCsv(["a", "b"], [["x,y", '=HYPERLINK("z")'], [null, 3]])).toBe('a,b\r\n"x,y","\'=HYPERLINK(""z"")"\r\n,3\r\n');
    expect(toCsv(["n"], [[-5]])).toBe("n\r\n-5\r\n");
  });
});
