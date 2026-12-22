import { describe, expect, it } from "vitest";
import { calculateOffer, readOffer, type OfferInputs } from "@/lib/offer";

const base: OfferInputs = { enquiries: 100, bookRate: 50, showRate: 80, closeRate: 25, saleValue: 1000, monthlyFee: 500, meetingFee: 10, commission: 20, setterRate: 5, closerRate: 10, otherCosts: 200 };

describe("offer calculator", () => {
  it("works through the month", () => {
    const r = calculateOffer(base);
    expect([r.booked, r.held, r.sales, r.collected]).toEqual([50, 40, 10, 10000]);
    expect([r.commission, r.meetingFees, r.clientPays, r.teamPay]).toEqual([2000, 400, 2900, 1500]);
    expect(r.agencyKeeps).toBe(1200);
    expect(r.ifNothingSells).toBe(700);
    expect(r.breakEvenSales).toBe(0);
  });
  it("finds break-even sales, or says it can't be reached", () => {
    expect(calculateOffer({ ...base, monthlyFee: 0, meetingFee: 0 }).breakEvenSales).toBe(4); // 200 / 50
    expect(calculateOffer({ ...base, monthlyFee: 0, meetingFee: 0, commission: 10 }).breakEvenSales).toBeNull();
  });
  it("gives no share when nothing is collected", () => expect(calculateOffer({ ...base, enquiries: 0 }).clientShare).toBeNull());
  it("reads and validates inputs", () => {
    const v: Record<string, string> = { enquiries: "1,000", commission: "120", saleValue: "abc" };
    const r = readOffer((k) => v[k]);
    expect(r.inputs.enquiries).toBe(1000);
    expect(r.inputs.monthlyFee).toBe(0);
    expect(Object.keys(r.errors).sort()).toEqual(["commission", "saleValue"]);
  });
});
