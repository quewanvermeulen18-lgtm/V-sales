import type { Prisma } from "@prisma/client";
import type { DataScope } from "./permissions";

/**
 * Pure row-level access rules. Each builder returns a Prisma `where` fragment
 * that must be AND-ed into every query for that entity. Unit tested in
 * tests/scope-rules.test.ts.
 */
export interface ScopeContext {
  scope: DataScope;
  /** employee record of the signed-in user (null for clients / unlinked users) */
  employeeId: string | null;
  /** for CLIENT scope */
  clientId: string | null;
  /** for TEAM scope: the manager plus everyone who reports to them or is in a team they manage */
  teamEmployeeIds: string[];
}

const NOTHING = { id: { in: [] as string[] } };

function team(ctx: ScopeContext) {
  return ctx.teamEmployeeIds.length ? ctx.teamEmployeeIds : ctx.employeeId ? [ctx.employeeId] : [];
}

export function leadWhere(ctx: ScopeContext): Prisma.LeadWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM": {
      const ids = team(ctx);
      return {
        OR: [
          { ownerId: { in: ids } },
          { appointments: { some: { OR: [{ setterId: { in: ids } }, { closerId: { in: ids } }] } } },
          { opportunity: { closerId: { in: ids } } },
        ],
      };
    }
    case "OWN": {
      const me = ctx.employeeId;
      if (!me) return NOTHING;
      return {
        OR: [
          { ownerId: me },
          { appointments: { some: { OR: [{ setterId: me }, { closerId: me }] } } },
          { opportunity: { closerId: me } },
        ],
      };
    }
    case "CLIENT":
      return ctx.clientId ? { campaign: { clientId: ctx.clientId } } : NOTHING;
  }
}

export function dealWhere(ctx: ScopeContext): Prisma.DealWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM": {
      const ids = team(ctx);
      return { OR: [{ setterId: { in: ids } }, { closerId: { in: ids } }] };
    }
    case "OWN":
      return ctx.employeeId ? { OR: [{ setterId: ctx.employeeId }, { closerId: ctx.employeeId }] } : NOTHING;
    case "CLIENT":
      return ctx.clientId ? { clientId: ctx.clientId } : NOTHING;
  }
}

export function appointmentWhere(ctx: ScopeContext): Prisma.AppointmentWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM": {
      const ids = team(ctx);
      return { OR: [{ setterId: { in: ids } }, { closerId: { in: ids } }] };
    }
    case "OWN":
      return ctx.employeeId ? { OR: [{ setterId: ctx.employeeId }, { closerId: ctx.employeeId }] } : NOTHING;
    case "CLIENT":
      return ctx.clientId ? { lead: { campaign: { clientId: ctx.clientId } } } : NOTHING;
  }
}

export function campaignWhere(ctx: ScopeContext): Prisma.CampaignWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM":
      return { members: { some: { employeeId: { in: team(ctx) } } } };
    case "OWN":
      return ctx.employeeId ? { members: { some: { employeeId: ctx.employeeId } } } : NOTHING;
    case "CLIENT":
      return ctx.clientId ? { clientId: ctx.clientId } : NOTHING;
  }
}

export function clientWhere(ctx: ScopeContext): Prisma.ClientWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM": {
      const ids = team(ctx);
      return {
        OR: [
          { accountManagerId: { in: ids } },
          { campaigns: { some: { members: { some: { employeeId: { in: ids } } } } } },
        ],
      };
    }
    case "OWN":
      return ctx.employeeId
        ? { campaigns: { some: { members: { some: { employeeId: ctx.employeeId } } } } }
        : NOTHING;
    case "CLIENT":
      return ctx.clientId ? { id: ctx.clientId } : NOTHING;
  }
}

export function employeeWhere(ctx: ScopeContext): Prisma.EmployeeWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM":
      return { id: { in: team(ctx) } };
    case "OWN":
      return ctx.employeeId ? { id: ctx.employeeId } : NOTHING;
    case "CLIENT":
      return NOTHING;
  }
}

export function commissionWhere(ctx: ScopeContext): Prisma.CommissionRecordWhereInput {
  switch (ctx.scope) {
    case "ALL":
      return {};
    case "TEAM":
      return { employeeId: { in: team(ctx) } };
    case "OWN":
      return ctx.employeeId ? { employeeId: ctx.employeeId } : NOTHING;
    case "CLIENT":
      return NOTHING;
  }
}
