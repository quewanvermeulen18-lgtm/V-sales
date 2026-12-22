/**
 * Offer calculator: what a price means for the client, the team and the
 * agency. Pure; unit tested in tests/offer.test.ts.
 */
export const OFFER_FIELDS = [
  { key: "enquiries", label: "Enquiries a month", percent: false },
  { key: "bookRate", label: "Booked (%)", percent: true },
  { key: "showRate", label: "Show up (%)", percent: true },
  { key: "closeRate", label: "Buy after the meeting (%)", percent: true },
  { key: "saleValue", label: "Cash collected per sale", percent: false },
  { key: "monthlyFee", label: "Monthly fee", percent: false },
  { key: "meetingFee", label: "Fee per meeting held", percent: false },
  { key: "commission", label: "Commission from the client (%)", percent: true },
  { key: "setterRate", label: "Setter is paid (% of cash collected)", percent: true },
  { key: "closerRate", label: "Closer is paid (% of cash collected)", percent: true },
  { key: "otherCosts", label: "Other monthly costs", percent: false },
] as const;
export type OfferKey = (typeof OFFER_FIELDS)[number]["key"];
export type OfferInputs = Record<OfferKey, number>;

const cents = (n: number) => Math.round(n * 100) / 100;

/** Reads inputs from query or form values. Empty means 0; bad values are reported per field. */
export function readOffer(get: (k: OfferKey) => string | null | undefined): { inputs: OfferInputs; errors: Partial<Record<OfferKey, string>> } {
  const inputs = {} as OfferInputs;
  const errors: Partial<Record<OfferKey, string>> = {};
  for (const f of OFFER_FIELDS) {
    const raw = (get(f.key) ?? "").replace(/[,\s]/g, "");
    const v = raw === "" ? 0 : Number(raw);
    if (!/^\d{0,9}(\.\d{1,2})?$/.test(raw) || !Number.isFinite(v)) errors[f.key] = "Enter a number like 1500 or 12.5.";
    else if (f.percent && v > 100) errors[f.key] = "Use 0 to 100.";
    inputs[f.key] = errors[f.key] ? 0 : v;
  }
  return { inputs, errors };
}

export function calculateOffer(i: OfferInputs) {
  const booked = (i.enquiries * i.bookRate) / 100;
  const held = (booked * i.showRate) / 100;
  const sales = (held * i.closeRate) / 100;
  const collected = sales * i.saleValue;
  const commission = (collected * i.commission) / 100;
  const meetingFees = held * i.meetingFee;
  const clientPays = i.monthlyFee + meetingFees + commission;
  const teamPay = (collected * (i.setterRate + i.closerRate)) / 100;
  const agencyKeeps = clientPays - teamPay - i.otherCosts;
  // Contribution per sale beyond the fees; null when each extra sale doesn't help.
  const perSale = (i.saleValue * (i.commission - i.setterRate - i.closerRate)) / 100;
  const gap = i.otherCosts - i.monthlyFee - meetingFees;
  return {
    booked,
    held,
    sales,
    collected: cents(collected),
    commission: cents(commission),
    meetingFees: cents(meetingFees),
    clientPays: cents(clientPays),
    clientShare: collected > 0 ? clientPays / collected : null,
    clientKeeps: cents(collected - clientPays),
    teamPay: cents(teamPay),
    agencyKeeps: cents(agencyKeeps),
    /** the same month if meetings happen but nothing sells */
    ifNothingSells: cents(i.monthlyFee + meetingFees - i.otherCosts),
    breakEvenSales: gap <= 0 ? 0 : perSale > 0 ? Math.ceil(gap / perSale - 1e-9) : null,
  };
}
