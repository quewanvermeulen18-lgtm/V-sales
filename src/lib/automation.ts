import { zonedMidnight, zonedParts } from "@/lib/dates";

/**
 * Built-in automations. Behaviour is defined in code (src/server/automation);
 * each one has a row in AutomationRule (matched by `key`) that stores whether
 * it is switched on and when it last ran, and AutomationLog keeps its history.
 */
export type AutomationKind = "event" | "sweep" | "daily" | "weekly";

export interface AutomationDef {
  key: string;
  name: string;
  description: string;
  trigger:
    | "LEAD_CREATED"
    | "FOLLOW_UP_DUE"
    | "APPOINTMENT_BOOKED"
    | "APPOINTMENT_MISSED"
    | "DEAL_CONFIRMED"
    | "TARGET_MISSED"
    | "SCHEDULE_DAILY"
    | "SCHEDULE_WEEKLY";
  kind: AutomationKind;
  /** Rules that change records (not just notify) start switched off. */
  defaultEnabled: boolean;
  changesData?: boolean;
}

export const AUTOMATIONS = [
  {
    key: "lead-auto-assign",
    name: "Auto-assign new leads",
    description: "A new lead without an owner goes to the active setter on its campaign with the fewest open leads.",
    trigger: "LEAD_CREATED",
    kind: "event",
    defaultEnabled: false,
    changesData: true,
  },
  {
    key: "lead-new-notify",
    name: "New lead alert",
    description: "Tells the lead's owner when a lead is created or imported for them.",
    trigger: "LEAD_CREATED",
    kind: "event",
    defaultEnabled: true,
  },
  {
    key: "follow-up-due",
    name: "Follow-up reminders",
    description: "Reminds the owner when a lead's follow-up time has arrived. One reminder per follow-up.",
    trigger: "FOLLOW_UP_DUE",
    kind: "sweep",
    defaultEnabled: true,
  },
  {
    key: "appointment-booked",
    name: "Appointment booked alert",
    description: "Tells the closer when a call is booked for them.",
    trigger: "APPOINTMENT_BOOKED",
    kind: "event",
    defaultEnabled: true,
  },
  {
    key: "appointment-outcome-missing",
    name: "Missing appointment outcome",
    description: "One hour after a call should have ended without an outcome, asks the setter and closer to record attended or no-show.",
    trigger: "APPOINTMENT_MISSED",
    kind: "sweep",
    defaultEnabled: true,
  },
  {
    key: "deal-confirmed",
    name: "Sale confirmed alert",
    description: "Tells the setter and closer when their sale is confirmed and commissions were created.",
    trigger: "DEAL_CONFIRMED",
    kind: "event",
    defaultEnabled: true,
  },
  {
    key: "tasks-overdue",
    name: "Overdue task reminders",
    description: "Each morning, reminds people of their tasks that are past due.",
    trigger: "SCHEDULE_DAILY",
    kind: "daily",
    defaultEnabled: true,
  },
  {
    key: "commissions-waiting",
    name: "Commissions waiting for review",
    description: "Each morning, tells managers and admins how many commissions have waited more than 3 days for their step.",
    trigger: "SCHEDULE_DAILY",
    kind: "daily",
    defaultEnabled: true,
  },
  {
    key: "targets-missed",
    name: "Missed target alerts",
    description: "When a target period ends below target, tells the person (or team manager) and their manager.",
    trigger: "TARGET_MISSED",
    kind: "daily",
    defaultEnabled: true,
  },
  {
    key: "daily-summary",
    name: "Daily summary",
    description: "Each morning, sends founders and admins yesterday's figures: leads, appointments, sales and cash received.",
    trigger: "SCHEDULE_DAILY",
    kind: "daily",
    defaultEnabled: true,
  },
  {
    key: "weekly-summary",
    name: "Weekly summary",
    description: "Each Monday, sends founders, admins and managers last week's figures and the top closer and setter.",
    trigger: "SCHEDULE_WEEKLY",
    kind: "weekly",
    defaultEnabled: true,
  },
  {
    key: "performance-rollup",
    name: "Daily performance records",
    description: "Each morning, saves yesterday's activity per person (calls, appointments, sales) as performance records.",
    trigger: "SCHEDULE_DAILY",
    kind: "daily",
    defaultEnabled: true,
    changesData: true,
  },
] as const satisfies readonly AutomationDef[];

export type AutomationKey = (typeof AUTOMATIONS)[number]["key"];
export const AUTOMATION_KEYS = AUTOMATIONS.map((a) => a.key) as AutomationKey[];

export function automationDef(key: string): AutomationDef | undefined {
  return (AUTOMATIONS as readonly AutomationDef[]).find((a) => a.key === key);
}

/** Calendar day in the agency timezone, e.g. "2026-12-17". Used as a de-duplication key. */
export function dayKey(date: Date, tz: string): string {
  const p = zonedParts(date, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** [start, end) of the calendar day before `now` in tz. */
export function yesterdayRange(now: Date, tz: string) {
  const p = zonedParts(now, tz);
  const end = zonedMidnight(p.year, p.month, p.day, tz);
  const q = zonedParts(new Date(end.getTime() - 12 * 3600_000), tz);
  return { start: zonedMidnight(q.year, q.month, q.day, tz), end };
}

/** [start, end) of the Monday-to-Sunday week before the one containing `now`. */
export function lastWeekRange(now: Date, tz: string) {
  const p = zonedParts(now, tz);
  const daysSinceMonday = (p.weekday + 6) % 7;
  const thisMonday = zonedMidnight(p.year, p.month, p.day - daysSinceMonday, tz);
  const q = zonedParts(new Date(thisMonday.getTime() - 6.5 * 86400_000), tz);
  return { start: zonedMidnight(q.year, q.month, q.day, tz), end: thisMonday };
}

export function isMonday(now: Date, tz: string): boolean {
  return zonedParts(now, tz).weekday === 1;
}

/** An appointment needs an outcome once this much time has passed after it should have ended. */
export const OUTCOME_GRACE_MINUTES = 60;

export function outcomeOverdue(scheduledAt: Date, durationMinutes: number, now: Date): boolean {
  return scheduledAt.getTime() + (durationMinutes + OUTCOME_GRACE_MINUTES) * 60_000 <= now.getTime();
}

/** Pick the candidate with the fewest open leads; ties go to the earliest in the list (stable). */
export function pickLeastLoaded<T extends { id: string; openLeads: number }>(candidates: T[]): T | null {
  let best: T | null = null;
  for (const c of candidates) if (!best || c.openLeads < best.openLeads) best = c;
  return best;
}

/** Days a commission has waited, measured from its last change. */
export const COMMISSION_WAIT_DAYS = 3;
