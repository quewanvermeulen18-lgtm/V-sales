import type { Tone } from "@/components/ui/badge";

export const CLIENT_STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", PROSPECT: "accent", PAUSED: "warning", CHURNED: "danger" };
export const CAMPAIGN_STATUS_TONE: Record<string, Tone> = { ACTIVE: "success", DRAFT: "neutral", PAUSED: "warning", COMPLETED: "accent" };
export const DEAL_STATUS_TONE: Record<string, Tone> = { CONFIRMED: "success", PENDING: "warning", CANCELLED: "danger", REFUNDED: "danger" };
