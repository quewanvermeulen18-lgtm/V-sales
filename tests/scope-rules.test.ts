import { describe, expect, it } from "vitest";
import {
  appointmentWhere,
  campaignWhere,
  clientWhere,
  commissionWhere,
  dealWhere,
  employeeWhere,
  leadWhere,
  type ScopeContext,
} from "@/lib/rbac/scope-rules";

const all: ScopeContext = { scope: "ALL", employeeId: "e0", clientId: null, teamEmployeeIds: [] };
const own: ScopeContext = { scope: "OWN", employeeId: "e1", clientId: null, teamEmployeeIds: [] };
const team: ScopeContext = { scope: "TEAM", employeeId: "m1", clientId: null, teamEmployeeIds: ["m1", "e1", "e2"] };
const client: ScopeContext = { scope: "CLIENT", employeeId: null, clientId: "c1", teamEmployeeIds: [] };
const orphan: ScopeContext = { scope: "OWN", employeeId: null, clientId: null, teamEmployeeIds: [] };
const NOTHING = { id: { in: [] } };

describe("row-level scope rules", () => {
  it("does not filter for agency-wide roles", () => {
    for (const fn of [leadWhere, dealWhere, appointmentWhere, campaignWhere, clientWhere, employeeWhere, commissionWhere]) {
      expect(fn(all)).toEqual({});
    }
  });

  it("restricts reps to records they own or work on", () => {
    expect(dealWhere(own)).toEqual({ OR: [{ setterId: "e1" }, { closerId: "e1" }] });
    expect(commissionWhere(own)).toEqual({ employeeId: "e1" });
    expect(employeeWhere(own)).toEqual({ id: "e1" });
    expect(JSON.stringify(leadWhere(own))).toContain('"ownerId":"e1"');
  });

  it("restricts managers to their team's employee ids", () => {
    expect(dealWhere(team)).toEqual({ OR: [{ setterId: { in: ["m1", "e1", "e2"] } }, { closerId: { in: ["m1", "e1", "e2"] } }] });
    expect(commissionWhere(team)).toEqual({ employeeId: { in: ["m1", "e1", "e2"] } });
  });

  it("pins clients to their own client id and hides internal data", () => {
    expect(clientWhere(client)).toEqual({ id: "c1" });
    expect(dealWhere(client)).toEqual({ clientId: "c1" });
    expect(campaignWhere(client)).toEqual({ clientId: "c1" });
    expect(leadWhere(client)).toEqual({ campaign: { clientId: "c1" } });
    expect(employeeWhere(client)).toEqual(NOTHING);
    expect(commissionWhere(client)).toEqual(NOTHING);
  });

  it("matches nothing when a scoped user has no linked record", () => {
    for (const fn of [leadWhere, dealWhere, appointmentWhere, campaignWhere, clientWhere, employeeWhere, commissionWhere]) {
      expect(fn(orphan)).toEqual(NOTHING);
    }
    expect(dealWhere({ ...client, clientId: null })).toEqual(NOTHING);
  });
});
