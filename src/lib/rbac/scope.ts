import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import type { SessionUser } from "@/lib/auth/session";
import type { ScopeContext } from "./scope-rules";

/** Resolves the employees a manager may see (self + direct reports + members of managed teams). */
async function resolveTeam(managerEmployeeId: string): Promise<string[]> {
  const rows = await db.employee.findMany({
    where: {
      OR: [
        { id: managerEmployeeId },
        { managerId: managerEmployeeId },
        { team: { managerId: managerEmployeeId } },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export const getScopeContext = cache(async (user: SessionUser): Promise<ScopeContext> => {
  const teamEmployeeIds =
    user.scope === "TEAM" && user.employeeId ? await resolveTeam(user.employeeId) : [];
  return {
    scope: user.scope,
    employeeId: user.employeeId,
    clientId: user.clientId,
    teamEmployeeIds,
  };
});
