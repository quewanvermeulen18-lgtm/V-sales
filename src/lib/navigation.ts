import type { Permission } from "@/lib/rbac/permissions";

export interface NavItem {
  href: string;
  label: string;
  code?: string;
  icon: string; // lucide icon name, resolved in the client sidebar
  /** visible when the user holds ANY of these */
  anyOf: Permission[];
  phase?: number; // roadmap phase in which the department is fully delivered
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAVIGATION: NavSection[] = [
  {
    title: "Overview",
    items: [
      { href: "/", label: "Command Center", icon: "LayoutDashboard", anyOf: ["dashboard.view"] },
      { href: "/portal", label: "Client Portal", icon: "Building2", anyOf: ["portal.view"] },
    ],
  },
  {
    title: "Sales desk",
    items: [
      { href: "/pipeline", label: "Pipeline", icon: "Kanban", anyOf: ["leads.view"] },
      { href: "/appointments", label: "Appointments", icon: "CalendarClock", anyOf: ["appointments.view"] },
      { href: "/deals", label: "Deals", icon: "Handshake", anyOf: ["deals.view"] },
      { href: "/targets", label: "Targets", icon: "Target", anyOf: ["performance.view"] },
      { href: "/offer", label: "Offer Calculator", icon: "Calculator", anyOf: ["finance.view"] },
    ],
  },
  {
    title: "Departments",
    items: [
      { href: "/executive", code: "01", label: "Executive Office", icon: "Crown", anyOf: ["executive.view"], phase: 1 },
      { href: "/sales", code: "02", label: "Sales Operations", icon: "Users", anyOf: ["employees.view"], phase: 2 },
      { href: "/crm", code: "03", label: "CRM & Leads", icon: "Contact", anyOf: ["leads.view"], phase: 2 },
      { href: "/clients", code: "04", label: "Clients", icon: "Briefcase", anyOf: ["clients.view"], phase: 1 },
      { href: "/campaigns", code: "05", label: "Campaigns", icon: "Megaphone", anyOf: ["campaigns.view"], phase: 3 },
      { href: "/finance", code: "06", label: "Financial Centre", icon: "Landmark", anyOf: ["finance.view", "commissions.view"], phase: 4 },
      { href: "/performance", code: "07", label: "Performance", icon: "TrendingUp", anyOf: ["performance.view"], phase: 5 },
      { href: "/automation", code: "08", label: "Automation", icon: "Workflow", anyOf: ["automation.manage"], phase: 6 },
    ],
  },
  {
    title: "System",
    items: [
      { href: "/settings/users", label: "Users & Access", icon: "ShieldCheck", anyOf: ["users.manage"] },
      { href: "/settings/audit", label: "Audit Log", icon: "ScrollText", anyOf: ["audit.view"] },
      { href: "/settings/integrations", label: "Integrations", icon: "KeyRound", anyOf: ["integrations.manage"] },
      { href: "/settings/errors", label: "Error Log", icon: "Bug", anyOf: ["audit.view"] },
    ],
  },
];

export function navigationFor(permissions: ReadonlySet<string>): NavSection[] {
  return NAVIGATION.map((s) => ({
    ...s,
    items: s.items.filter((i) => i.anyOf.some((p) => permissions.has(p))),
  })).filter((s) => s.items.length > 0);
}

/** Highest roadmap phase that has shipped; departments up to it show as live. */
export const DELIVERED_PHASE = 7;
