import { describe, expect, it } from "vitest";
import {
  applyTerms,
  canVoid,
  commissionBasis,
  expenseCategoryLabel,
  invoiceStatusAfterPayments,
  isPastDue,
  nextInvoiceNumber,
  stepRefusal,
  sumInBase,
  toBase,
  type AgreementTerms,
} from "@/lib/finance";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const terms = (t: Partial<AgreementTerms>): AgreementTerms => ({ type: "PERCENTAGE", basis: "DEAL_VALUE", percentageRate: null, fixedAmount: null, currency: "USD", tiers: [], ...t });

describe("applyTerms", () => {
  it("percentage of the amount, rounded to cents", () => {
    expect(applyTerms(terms({ percentageRate: 12.5 }), 1999.99, "USD")).toBe(250);
    expect(applyTerms(terms({ percentageRate: 10 }), 0, "USD")).toBe(0);
  });
  it("fixed fee only in the agreement's currency", () => {
    expect(applyTerms(terms({ type: "FIXED", fixedAmount: 500 }), 10_000, "USD")).toBe(500);
    expect(applyTerms(terms({ type: "FIXED", fixedAmount: 500 }), 10_000, "EUR")).toBeNull();
  });
  it("tiered is marginal", () => {
    const t = terms({ type: "TIERED", tiers: [{ min: 0, max: 10_000, rate: 10 }, { min: 10_000, max: null, rate: 20 }] });
    expect(applyTerms(t, 5_000, "USD")).toBe(500);
    expect(applyTerms(t, 15_000, "USD")).toBe(2_000);
  });
  it("rejects negative or missing inputs", () => {
    expect(applyTerms(terms({ percentageRate: 10 }), -1, "USD")).toBeNull();
    expect(applyTerms(terms({}), 100, "USD")).toBeNull();
    expect(applyTerms(terms({ type: "TIERED" }), 100, "USD")).toBeNull();
  });
  it("basis picks sale value or agency revenue", () => {
    expect(commissionBasis("DEAL_VALUE", { dealValue: 10, agencyRevenue: 2 })).toBe(10);
    expect(commissionBasis("AGENCY_REVENUE", { dealValue: 10, agencyRevenue: 2 })).toBe(2);
  });
});

describe("commission workflow", () => {
  const rec = { status: "PENDING" as const, employeeUserId: "emp", verifiedById: null };
  it("moves one step at a time from the right status", () => {
    expect(stepRefusal("verify", rec, "mgr")).toBeNull();
    expect(stepRefusal("approve", rec, "mgr")).toMatch(/verified/);
    expect(stepRefusal("payable", { ...rec, status: "APPROVED" }, "fin")).toBeNull();
  });
  it("nobody moves their own commission forward", () => {
    expect(stepRefusal("verify", rec, "emp")).toMatch(/your own/);
  });
  it("the verifier can't also approve", () => {
    expect(stepRefusal("approve", { ...rec, status: "VERIFIED", verifiedById: "mgr" }, "mgr")).toMatch(/verified/);
    expect(stepRefusal("approve", { ...rec, status: "VERIFIED", verifiedById: "mgr" }, "admin")).toBeNull();
  });
  it("paid and void records can't be voided", () => {
    expect(canVoid("PAID")).toBe(false);
    expect(canVoid("VOID")).toBe(false);
    expect(canVoid("PAYABLE")).toBe(true);
  });
});

describe("invoices", () => {
  const today = d("2026-12-16");
  it("status follows payments and the due date", () => {
    expect(invoiceStatusAfterPayments(1000, 0, d("2026-12-20"), today)).toBe("SENT");
    expect(invoiceStatusAfterPayments(1000, 400, d("2026-12-20"), today)).toBe("PARTIALLY_PAID");
    expect(invoiceStatusAfterPayments(1000, 400, d("2026-12-10"), today)).toBe("OVERDUE");
    expect(invoiceStatusAfterPayments(1000, 999.995, d("2026-12-10"), today)).toBe("PAID");
    expect(invoiceStatusAfterPayments(0.3, 0.1 + 0.2, d("2026-12-10"), today)).toBe("PAID");
  });
  it("due today isn't overdue yet", () => {
    expect(isPastDue(d("2026-12-16"), new Date("2026-12-16T23:00:00Z"))).toBe(false);
    expect(isPastDue(d("2026-12-15"), today)).toBe(true);
  });
  it("numbers run per year", () => {
    expect(nextInvoiceNumber(2026, [])).toBe("INV-2026-0001");
    expect(nextInvoiceNumber(2026, ["INV-2026-0009", "INV-2025-0100", "DEMO-4"])).toBe("INV-2026-0010");
  });
});

describe("currency conversion", () => {
  const rates = [
    { currency: "ZAR", rateToBase: 0.05, effectiveDate: d("2026-01-01") },
    { currency: "ZAR", rateToBase: 0.055, effectiveDate: d("2026-06-01") },
  ];
  it("uses the latest rate on or before the date", () => {
    expect(toBase(1000, "ZAR", "USD", d("2026-03-01"), rates)).toBe(50);
    expect(toBase(1000, "ZAR", "USD", d("2026-07-01"), rates)).toBe(55);
    expect(toBase(1000, "USD", "USD", d("2020-01-01"), rates)).toBe(1000);
  });
  it("never guesses: no rate means not converted", () => {
    expect(toBase(1000, "ZAR", "USD", d("2025-12-31"), rates)).toBeNull();
    expect(toBase(1000, "EUR", "USD", d("2026-07-01"), rates)).toBeNull();
    const s = sumInBase([{ amount: 100, currency: "USD", on: d("2026-07-01") }, { amount: 1000, currency: "ZAR", on: d("2026-07-01") }, { amount: 10, currency: "EUR", on: d("2026-07-01") }], "USD", rates);
    expect(s).toEqual({ total: 155, unconverted: { EUR: 10 } });
  });
});

it("expense category labels fall back to the stored text", () => {
  expect(expenseCategoryLabel("SOFTWARE")).toBe("Software & tools");
  expect(expenseCategoryLabel("Legacy thing")).toBe("Legacy thing");
});

describe("clawbacks", () => {
  it("deducts oldest first, never more than the payout or what's owed", async () => {
    const { allocateClawbacks } = await import("@/lib/finance");
    expect(allocateClawbacks(1000, [{ id: "a", outstanding: 300 }, { id: "b", outstanding: 200 }])).toEqual({ deductions: [{ id: "a", amount: 300 }, { id: "b", amount: 200 }], deducted: 500, net: 500 });
    expect(allocateClawbacks(250, [{ id: "a", outstanding: 300 }, { id: "b", outstanding: 200 }])).toEqual({ deductions: [{ id: "a", amount: 250 }], deducted: 250, net: 0 });
    expect(allocateClawbacks(100.1, [])).toEqual({ deductions: [], deducted: 0, net: 100.1 });
    expect(allocateClawbacks(0.3, [{ id: "a", outstanding: 0.1 }, { id: "b", outstanding: 0.2 }]).net).toBe(0);
  });
});
