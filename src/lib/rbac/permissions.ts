/**
 * Single source of truth for permissions.
 *
 * The seed script writes these into the Role / Permission / RolePermission
 * tables. At runtime the session loads the user's permissions from the
 * database, so a founder can later customise roles without a code change.
 * This module stays free of server-only imports so it can be unit tested.
 */

export const PERMISSIONS = {
  "dashboard.view": "View the Command Center dashboard",
  "executive.view": "Access the Executive Office",
  "settings.manage": "Change system configuration",
  "users.manage": "Create, edit and disable user accounts",
  "audit.view": "Read audit logs",

  "employees.view": "View employee profiles",
  "employees.manage": "Create and edit employees, teams and targets",

  "clients.view": "View client profiles",
  "clients.manage": "Create and edit clients, contacts and contracts",

  "campaigns.view": "View campaigns",
  "campaigns.manage": "Create and edit campaigns",

  "leads.view": "View leads (scoped by role)",
  "leads.manage": "Create and edit leads",
  "leads.assign": "Assign leads to employees",
  "leads.import": "Bulk import leads",

  "appointments.view": "View appointments (scoped by role)",
  "appointments.manage": "Book and update appointments",

  "deals.view": "View opportunities and deals (scoped by role)",
  "deals.manage": "Create and update opportunities and deals",

  "finance.view": "View the Financial Centre",
  "finance.manage": "Record payments, invoices and expenses",
  "commissions.view": "View commissions (scoped by role)",
  "commissions.verify": "Verify commission records",
  "commissions.approve": "Approve commission records",
  "commissions.pay": "Mark commissions payable / paid",

  "performance.view": "View performance analytics (scoped by role)",
  "ai.use": "Use the AI Intelligence Centre",
  "automation.manage": "Configure automation rules",
  "integrations.manage": "Manage integration credentials",

  "portal.view": "Client portal: own campaigns and reports",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const ROLE_KEYS = [
  "FOUNDER",
  "ADMINISTRATOR",
  "SALES_MANAGER",
  "APPOINTMENT_SETTER",
  "SALES_CLOSER",
  "OPERATIONS",
  "CLIENT",
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, string> = {
  FOUNDER: "Founder",
  ADMINISTRATOR: "Administrator",
  SALES_MANAGER: "Sales Manager",
  APPOINTMENT_SETTER: "Appointment Setter",
  SALES_CLOSER: "Sales Closer",
  OPERATIONS: "Operations",
  CLIENT: "Client",
};

const SALES_REP_BASE: Permission[] = [
  "dashboard.view",
  "leads.view",
  "leads.manage",
  "appointments.view",
  "appointments.manage",
  "deals.view",
  "commissions.view",
  "performance.view",
  "campaigns.view",
];

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleKey, Permission[]> = {
  FOUNDER: ALL_PERMISSIONS.filter((p) => p !== "portal.view"),
  ADMINISTRATOR: ALL_PERMISSIONS.filter(
    (p) => !["portal.view", "settings.manage", "integrations.manage", "commissions.pay"].includes(p),
  ),
  SALES_MANAGER: [
    ...SALES_REP_BASE,
    "employees.view",
    "clients.view",
    "campaigns.manage",
    "leads.assign",
    "leads.import",
    "deals.manage",
    "commissions.verify",
    "ai.use",
  ],
  APPOINTMENT_SETTER: [...SALES_REP_BASE],
  SALES_CLOSER: [...SALES_REP_BASE, "deals.manage"],
  OPERATIONS: [
    "dashboard.view",
    "employees.view",
    "clients.view",
    "campaigns.view",
    "leads.view",
    "leads.manage",
    "leads.import",
    "appointments.view",
    "finance.view",
    "finance.manage",
    "commissions.view",
    "commissions.verify",
  ],
  CLIENT: ["portal.view"],
};

/**
 * How much of the agency's records a role can see. Enforced in every query
 * through `src/lib/rbac/scope.ts`, never only in the UI.
 */
export type DataScope = "ALL" | "TEAM" | "OWN" | "CLIENT";

export const ROLE_DATA_SCOPE: Record<RoleKey, DataScope> = {
  FOUNDER: "ALL",
  ADMINISTRATOR: "ALL",
  OPERATIONS: "ALL",
  SALES_MANAGER: "TEAM",
  APPOINTMENT_SETTER: "OWN",
  SALES_CLOSER: "OWN",
  CLIENT: "CLIENT",
};

export function hasPermission(granted: ReadonlySet<string> | readonly string[], needed: Permission): boolean {
  return Array.isArray(granted) ? granted.includes(needed) : (granted as ReadonlySet<string>).has(needed);
}
