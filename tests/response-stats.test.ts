import { describe, expect, it } from "vitest";
import { formatWait, responseStats } from "@/lib/performance";

const now = new Date("2026-12-22T12:00:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000);

describe("reply speed", () => {
  it("counts late and missing replies against the target, and skips brand-new enquiries", () => {
    const r = responseStats([
      { receivedAt: ago(100), firstReplyAt: ago(98) },
      { receivedAt: ago(100), firstReplyAt: ago(95) },
      { receivedAt: ago(100), firstReplyAt: ago(40) },
      { receivedAt: ago(30), firstReplyAt: null },
      { receivedAt: ago(2), firstReplyAt: null },
    ], now);
    expect(r).toEqual({ enquiries: 4, unanswered: 1, onTime: 2, onTimeRate: 0.5, medianMinutes: 5 });
  });
  it("has no rate or median without data", () => expect(responseStats([], now)).toMatchObject({ onTimeRate: null, medianMinutes: null }));
  it("formats waits", () => expect([null, 0.5, 4, 150, 4320].map(formatWait)).toEqual(["—", "under 1 min", "4 min", "2.5 h", "3.0 days"]));
});
