/**
 * Pure rules for Phase 3 sales operations (appointments, pipeline, deals,
 * targets). No database access here, so everything is unit tested in
 * tests/sales-ops.test.ts.
 */
import { LEAD_STATUSES, type LeadStatusKey as LeadStatus } from "@/lib/leads";

// ─── Lead pipeline ───────────────────────────────────────────────────────────

const RANK = Object.fromEntries(LEAD_STATUSES.map((s, i) => [s, i])) as Record<LeadStatus, number>;
const CLOSED: LeadStatus[] = ["WON", "LOST"];

/**
 * When an event implies a later pipeline stage (an appointment is booked or
 * attended), move the lead forward to `to`, but never backwards and never out
 * of a closed stage. Returns the new status, or null when nothing changes.
 */
export function advanceLeadStatus(current: LeadStatus, to: LeadStatus): LeadStatus | null {
  if (CLOSED.includes(current)) return null;
  return RANK[current] < RANK[to] ? to : null;
}

// ─── Appointments ────────────────────────────────────────────────────────────

export const APPOINTMENT_STATUSES = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELLED", "RESCHEDULED"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];
export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatus, string> = {
  SCHEDULED: "Scheduled",
  COMPLETED: "Attended",
  NO_SHOW: "No-show",
  CANCELLED: "Cancelled",
  RESCHEDULED: "Rescheduled",
};
/** Outcomes a user can record on a scheduled appointment. RESCHEDULED is set by the reschedule action only. */
export const APPOINTMENT_OUTCOMES = ["COMPLETED", "NO_SHOW", "CANCELLED"] as const;

/** Only a scheduled appointment can get an outcome or be rescheduled. */
export function canChangeAppointment(status: AppointmentStatus): boolean {
  return status === "SCHEDULED";
}

// ─── Deals ───────────────────────────────────────────────────────────────────

export const DEAL_STATUSES = ["PENDING", "CONFIRMED", "CANCELLED", "REFUNDED"] as const;
export type DealStatus = (typeof DEAL_STATUSES)[number];
export const DEAL_STATUS_LABELS: Record<DealStatus, string> = {
  PENDING: "Pending confirmation",
  CONFIRMED: "Confirmed",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
};

const DEAL_TRANSITIONS: Record<DealStatus, DealStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["REFUNDED", "CANCELLED"],
  CANCELLED: [],
  REFUNDED: [],
};

export function nextDealStatuses(from: DealStatus): DealStatus[] {
  return DEAL_TRANSITIONS[from];
}

export function canTransitionDeal(from: DealStatus, to: DealStatus): boolean {
  return DEAL_TRANSITIONS[from].includes(to);
}

/** Sale values and splits can only be edited before the client confirms the sale. */
export function isDealEditable(status: DealStatus): boolean {
  return status === "PENDING";
}

export interface ClientAgreementTerms {
  type: "PERCENTAGE" | "FIXED" | "TIERED";
  basis: "DEAL_VALUE" | "AGENCY_REVENUE";
  percentageRate: number | null;
  fixedAmount: number | null;
  currency: string;
  tiers: { min: number; max: number | null; rate: number }[];
}

const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * What the agency earns from the client on a sale, per the client's agreement.
 * Percentage: rate × sale value. Fixed: the fixed fee (same currency only).
 * Tiered: marginal, like tax brackets: each band's rate applies to the part
 * of the sale value inside that band.
 * Returns null when the terms can't be applied (basis is agency revenue, which
 * would be circular, or a fixed fee in another currency). The user then
 * enters the amount by hand.
 */
export function suggestAgencyRevenue(terms: ClientAgreementTerms, dealValue: number, dealCurrency: string): number | null {
  if (!(dealValue >= 0)) return null;
  if (terms.type === "FIXED") {
    return terms.fixedAmount !== null && terms.currency === dealCurrency ? cents(terms.fixedAmount) : null;
  }
  if (terms.basis !== "DEAL_VALUE") return null;
  if (terms.type === "PERCENTAGE") {
    return terms.percentageRate === null ? null : cents((dealValue * terms.percentageRate) / 100);
  }
  if (!terms.tiers.length) return null;
  let total = 0;
  for (const t of [...terms.tiers].sort((a, b) => a.min - b.min)) {
    if (dealValue <= t.min) break;
    const top = t.max === null ? dealValue : Math.min(dealValue, t.max);
    total += ((top - t.min) * t.rate) / 100;
  }
  return cents(total);
}

// ─── Targets ─────────────────────────────────────────────────────────────────

export const TARGET_METRICS = [
  "REVENUE",
  "DEALS_CLOSED",
  "APPOINTMENTS_BOOKED",
  "APPOINTMENTS_ATTENDED",
  "QUALIFIED_LEADS",
  "CALLS_MADE",
  "LEADS_CONTACTED",
] as const;
export type TargetMetric = (typeof TARGET_METRICS)[number];
export const TARGET_METRIC_LABELS: Record<TargetMetric, string> = {
  REVENUE: "Sales value",
  DEALS_CLOSED: "Deals closed",
  APPOINTMENTS_BOOKED: "Appointments booked",
  APPOINTMENTS_ATTENDED: "Appointments attended",
  QUALIFIED_LEADS: "Qualified leads",
  CALLS_MADE: "Calls made",
  LEADS_CONTACTED: "Leads contacted",
};

export const TARGET_PERIODS = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"] as const;
export type TargetPeriod = (typeof TARGET_PERIODS)[number];
export const TARGET_PERIOD_LABELS: Record<TargetPeriod, string> = {
  DAILY: "Day",
  WEEKLY: "Week",
  MONTHLY: "Month",
  QUARTERLY: "Quarter",
  YEARLY: "Year",
};

/**
 * Last day (inclusive, UTC date) of a target period starting on `start`.
 * Months, quarters and years are calendar-length from the start day, so a
 * monthly target starting 15 Jan ends 14 Feb.
 */
export function targetPeriodEnd(period: TargetPeriod, start: Date): Date {
  const y = start.getUTCFullYear();
  const m = start.getUTCMonth();
  const d = start.getUTCDate();
  const day = (yy: number, mm: number, dd: number) => new Date(Date.UTC(yy, mm, dd));
  switch (period) {
    case "DAILY":
      return day(y, m, d);
    case "WEEKLY":
      return day(y, m, d + 6);
    case "MONTHLY":
      return addMonthsMinusDay(y, m, d, 1);
    case "QUARTERLY":
      return addMonthsMinusDay(y, m, d, 3);
    case "YEARLY":
      return addMonthsMinusDay(y, m, d, 12);
  }
}

function addMonthsMinusDay(y: number, m: number, d: number, months: number): Date {
  // Clamp to the last day of the target month (31 Jan + 1 month → 28/29 Feb), then step back a day.
  const lastDay = new Date(Date.UTC(y, m + months + 1, 0)).getUTCDate();
  const end = new Date(Date.UTC(y, m + months, Math.min(d, lastDay)));
  end.setUTCDate(end.getUTCDate() - 1);
  return end;
}

/** Progress as a percentage (0 when the target is 0), not capped so over-delivery shows. */
export function targetPercent(actual: number, target: number): number {
  return target > 0 ? Math.round((actual / target) * 100) : 0;
}

/** On-pace check: compares progress with how much of the period has elapsed. */
export function targetPace(actual: number, target: number, start: Date, endInclusive: Date, now = new Date()): "done" | "on-track" | "behind" | "not-started" | "ended" {
  if (target > 0 && actual >= target) return "done";
  const startMs = start.getTime();
  const endMs = endInclusive.getTime() + 86_400_000;
  if (now.getTime() < startMs) return "not-started";
  if (now.getTime() >= endMs) return "ended";
  const elapsed = (now.getTime() - startMs) / (endMs - startMs);
  return target > 0 && actual / target >= elapsed * 0.9 ? "on-track" : "behind";
}
