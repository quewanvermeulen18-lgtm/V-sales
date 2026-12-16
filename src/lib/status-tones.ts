import type { Tone } from "@/components/ui/badge";

export const CLIENT_STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", PROSPECT: "accent", PAUSED: "warning", CHURNED: "danger" };
export const CAMPAIGN_STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", DRAFT: "neutral", PAUSED: "warning", COMPLETED: "accent" };
export const DEAL_STATUS_TONE: Record<string, Tone> = { CONFIRMED: "success", PENDING: "warning", CANCELLED: "danger", REFUNDED: "danger" };
export const LEAD_STATUS_TONE: Record<string, Tone> = {
  NEW: "neutral",
  CONTACTED: "accent",
  QUALIFIED: "accent",
  APPOINTMENT_BOOKED: "warning",
  APPOINTMENT_ATTENDED: "warning",
  NEGOTIATION: "warning",
  WON: "success",
  LOST: "danger",
};
export const EMPLOYMENT_STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", ONBOARDING: "accent", ON_LEAVE: "warning", TERMINATED: "danger" };
export const CONTRACT_STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", DRAFT: "neutral", EXPIRED: "warning", TERMINATED: "danger" };
export const APPOINTMENT_STATUS_TONE: Record<string, Tone> = { SCHEDULED: "accent", COMPLETED: "success", NO_SHOW: "danger", CANCELLED: "neutral", RESCHEDULED: "neutral" };
export const TARGET_PACE_TONE: Record<string, Tone> = { done: "success", "on-track": "accent", behind: "warning", "not-started": "neutral", ended: "danger" };
export const INVOICE_STATUS_TONE: Record<string, Tone> = { DRAFT: "neutral", SENT: "accent", PARTIALLY_PAID: "warning", PAID: "success", OVERDUE: "danger", VOID: "neutral" };
