import { describe, expect, it } from "vitest";
import {
  advanceLeadStatus,
  canChangeAppointment,
  canTransitionDeal,
  isDealEditable,
  nextDealStatuses,
  suggestAgencyRevenue,
  targetPace,
  targetPercent,
  targetPeriodEnd,
  type ClientAgreementTerms,
} from "@/lib/sales-ops";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const iso = (x: Date) => x.toISOString().slice(0, 10);

describe("advanceLeadStatus", () => {
  it("moves forward only", () => {
    expect(advanceLeadStatus("NEW", "APPOINTMENT_BOOKED")).toBe("APPOINTMENT_BOOKED");
    expect(advanceLeadStatus("QUALIFIED", "APPOINTMENT_BOOKED")).toBe("APPOINTMENT_BOOKED");
    expect(advanceLeadStatus("NEGOTIATION", "APPOINTMENT_BOOKED")).toBeNull();
    expect(advanceLeadStatus("APPOINTMENT_BOOKED", "APPOINTMENT_BOOKED")).toBeNull();
  });
  it("never reopens closed leads", () => {
    expect(advanceLeadStatus("LOST", "APPOINTMENT_ATTENDED")).toBeNull();
    expect(advanceLeadStatus("WON", "APPOINTMENT_ATTENDED")).toBeNull();
  });
});

describe("appointments and deals", () => {
  it("only scheduled appointments change", () => {
    expect(canChangeAppointment("SCHEDULED")).toBe(true);
    for (const s of ["COMPLETED", "NO_SHOW", "CANCELLED", "RESCHEDULED"] as const) expect(canChangeAppointment(s)).toBe(false);
  });
  it("deal status workflow", () => {
    expect(nextDealStatuses("PENDING")).toEqual(["CONFIRMED", "CANCELLED"]);
    expect(canTransitionDeal("CONFIRMED", "REFUNDED")).toBe(true);
    expect(canTransitionDeal("PENDING", "REFUNDED")).toBe(false);
    expect(canTransitionDeal("CANCELLED", "CONFIRMED")).toBe(false);
    expect(canTransitionDeal("REFUNDED", "CONFIRMED")).toBe(false);
    expect(isDealEditable("PENDING")).toBe(true);
    expect(isDealEditable("CONFIRMED")).toBe(false);
  });
});

describe("suggestAgencyRevenue", () => {
  const base: ClientAgreementTerms = { type: "PERCENTAGE", basis: "DEAL_VALUE", percentageRate: 12.5, fixedAmount: null, currency: "USD", tiers: [] };
  it("percentage of sale value", () => {
    expect(suggestAgencyRevenue(base, 8000, "USD")).toBe(1000);
    expect(suggestAgencyRevenue(base, 33.33, "USD")).toBe(4.17);
  });
  it("percentage of agency revenue is circular, so no suggestion", () => {
    expect(suggestAgencyRevenue({ ...base, basis: "AGENCY_REVENUE" }, 8000, "USD")).toBeNull();
  });
  it("fixed fee only in the same currency", () => {
    const fixed = { ...base, type: "FIXED" as const, percentageRate: null, fixedAmount: 750 };
    expect(suggestAgencyRevenue(fixed, 8000, "USD")).toBe(750);
    expect(suggestAgencyRevenue(fixed, 8000, "ZAR")).toBeNull();
  });
  it("tiers are marginal, like tax brackets", () => {
    const tiered = { ...base, type: "TIERED" as const, percentageRate: null, tiers: [{ min: 0, max: 5000, rate: 10 }, { min: 5000, max: 10000, rate: 15 }, { min: 10000, max: null, rate: 20 }] };
    expect(suggestAgencyRevenue(tiered, 4000, "USD")).toBe(400);
    expect(suggestAgencyRevenue(tiered, 8000, "USD")).toBe(500 + 450);
    expect(suggestAgencyRevenue(tiered, 12000, "USD")).toBe(500 + 750 + 400);
  });
});

describe("targets", () => {
  it("period end dates", () => {
    expect(iso(targetPeriodEnd("DAILY", d("2026-03-10")))).toBe("2026-03-10");
    expect(iso(targetPeriodEnd("WEEKLY", d("2026-03-10")))).toBe("2026-03-16");
    expect(iso(targetPeriodEnd("MONTHLY", d("2026-12-01")))).toBe("2026-12-31");
    expect(iso(targetPeriodEnd("MONTHLY", d("2026-01-15")))).toBe("2026-02-14");
    expect(iso(targetPeriodEnd("MONTHLY", d("2026-01-31")))).toBe("2026-02-27");
    expect(iso(targetPeriodEnd("QUARTERLY", d("2026-01-01")))).toBe("2026-03-31");
    expect(iso(targetPeriodEnd("YEARLY", d("2024-01-01")))).toBe("2024-12-31");
  });
  it("percent and pace", () => {
    expect(targetPercent(5, 10)).toBe(50);
    expect(targetPercent(15, 10)).toBe(150);
    expect(targetPercent(3, 0)).toBe(0);
    const start = d("2026-12-01");
    const end = d("2026-12-30"); // 30 days
    const mid = d("2026-12-16"); // half elapsed
    expect(targetPace(10, 10, start, end, mid)).toBe("done");
    expect(targetPace(5, 10, start, end, mid)).toBe("on-track");
    expect(targetPace(2, 10, start, end, mid)).toBe("behind");
    expect(targetPace(0, 10, start, end, d("2026-11-20"))).toBe("not-started");
    expect(targetPace(2, 10, start, end, d("2027-01-05"))).toBe("ended");
  });
});
