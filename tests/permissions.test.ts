import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLE_DATA_SCOPE,
  ROLE_KEYS,
  hasPermission,
} from "@/lib/rbac/permissions";
import { canAssignRole } from "@/lib/rbac/role-hierarchy";
import { navigationFor } from "@/lib/navigation";

describe("role permissions", () => {
  it("only references permissions that exist", () => {
    for (const role of ROLE_KEYS) {
      for (const p of DEFAULT_ROLE_PERMISSIONS[role]) expect(PERMISSIONS).toHaveProperty(p);
    }
  });

  it("gives the founder every internal permission", () => {
    const founder = new Set(DEFAULT_ROLE_PERMISSIONS.FOUNDER);
    for (const p of ALL_PERMISSIONS.filter((p) => p !== "portal.view")) expect(founder.has(p)).toBe(true);
  });

  it("limits clients to the portal only", () => {
    expect(DEFAULT_ROLE_PERMISSIONS.CLIENT).toEqual(["portal.view"]);
    expect(ROLE_DATA_SCOPE.CLIENT).toBe("CLIENT");
  });

  it("keeps sensitive powers away from sales reps", () => {
    for (const role of ["APPOINTMENT_SETTER", "SALES_CLOSER"] as const) {
      const set = DEFAULT_ROLE_PERMISSIONS[role];
      for (const p of ["finance.view", "users.manage", "commissions.approve", "commissions.pay", "audit.view", "executive.view", "leads.assign"] as const) {
        expect(hasPermission(set, p)).toBe(false);
      }
      expect(ROLE_DATA_SCOPE[role]).toBe("OWN");
    }
  });

  it("reserves commission payment and system settings for the founder", () => {
    for (const role of ROLE_KEYS.filter((r) => r !== "FOUNDER")) {
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain("commissions.pay");
      expect(DEFAULT_ROLE_PERMISSIONS[role]).not.toContain("settings.manage");
    }
  });

  it("scopes sales managers to their team", () => {
    expect(ROLE_DATA_SCOPE.SALES_MANAGER).toBe("TEAM");
  });
});

describe("role hierarchy", () => {
  it("lets founders manage every role", () => {
    for (const r of ROLE_KEYS) expect(canAssignRole("FOUNDER", r)).toBe(true);
  });
  it("stops administrators creating founders or administrators", () => {
    expect(canAssignRole("ADMINISTRATOR", "FOUNDER")).toBe(false);
    expect(canAssignRole("ADMINISTRATOR", "ADMINISTRATOR")).toBe(false);
    expect(canAssignRole("ADMINISTRATOR", "SALES_CLOSER")).toBe(true);
  });
  it("gives no one else account powers", () => {
    for (const actor of ["SALES_MANAGER", "APPOINTMENT_SETTER", "SALES_CLOSER", "OPERATIONS", "CLIENT"] as const) {
      for (const r of ROLE_KEYS) expect(canAssignRole(actor, r)).toBe(false);
    }
  });
});

describe("navigation", () => {
  it("shows a client only the portal", () => {
    const nav = navigationFor(new Set(DEFAULT_ROLE_PERMISSIONS.CLIENT));
    expect(nav.flatMap((s) => s.items.map((i) => i.href))).toEqual(["/portal"]);
  });
  it("hides the executive office from setters", () => {
    const hrefs = navigationFor(new Set(DEFAULT_ROLE_PERMISSIONS.APPOINTMENT_SETTER)).flatMap((s) => s.items.map((i) => i.href));
    expect(hrefs).not.toContain("/executive");
    expect(hrefs).not.toContain("/settings/users");
    expect(hrefs).toContain("/crm");
  });
});
