import { PrismaClient, type RoleKey } from "@prisma/client";
import type { SessionUser } from "@/lib/auth/session";
import { DEFAULT_ROLE_PERMISSIONS, ROLE_DATA_SCOPE } from "@/lib/rbac/permissions";

export const hasTestDb = !!process.env.TEST_DATABASE_URL;
export const prisma = new PrismaClient();

/** Empties every business table. Roles/permissions are kept. Test database only. */
export async function resetDb() {
  if (!process.env.TEST_DATABASE_URL || process.env.DATABASE_URL !== process.env.TEST_DATABASE_URL) {
    throw new Error("resetDb refused: not pointed at TEST_DATABASE_URL");
  }
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public'
    AND tablename NOT IN ('Role', 'Permission', 'RolePermission', '_prisma_migrations')`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

export async function makeUser(role: RoleKey, email: string, extra: { clientId?: string } = {}) {
  const r = await prisma.role.findUniqueOrThrow({ where: { key: role } });
  const user = await prisma.user.create({
    data: { email, name: email.split("@")[0]!, passwordHash: "x", roleId: r.id, clientId: extra.clientId },
  });
  const employee =
    role === "CLIENT"
      ? null
      : await prisma.employee.create({
          data: { userId: user.id, firstName: email.split("@")[0]!, lastName: "Test", email, position: role as never, status: "ACTIVE", startDate: new Date("2026-01-01") },
        });
  const session: SessionUser = {
    id: user.id,
    sessionId: "test",
    email,
    name: user.name,
    role,
    roleName: role,
    scope: ROLE_DATA_SCOPE[role],
    permissions: new Set(DEFAULT_ROLE_PERMISSIONS[role]),
    clientId: extra.clientId ?? null,
    employeeId: employee?.id ?? null,
  };
  return { user, employee, session };
}
