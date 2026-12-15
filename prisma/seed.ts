/**
 * Baseline seed — safe to run repeatedly (idempotent) in every environment.
 *  1. Upserts every permission and role from src/lib/rbac/permissions.ts
 *  2. Syncs role → permission links (adds missing, removes revoked)
 *  3. Creates the first FOUNDER account from SEED_FOUNDER_* env vars if no founder exists
 * It never deletes users or business data.
 */
import { PrismaClient, type RoleKey } from "@prisma/client";
import bcrypt from "bcryptjs";
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSIONS,
  ROLE_KEYS,
  ROLE_LABELS,
} from "../src/lib/rbac/permissions";
import { validatePasswordStrength } from "../src/lib/auth/password";

const db = new PrismaClient();

async function main() {
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({ where: { key }, update: { description }, create: { key, description } });
  }
  const perms = await db.permission.findMany();
  const permId = new Map(perms.map((p) => [p.key, p.id]));

  for (const key of ROLE_KEYS) {
    const role = await db.role.upsert({
      where: { key: key as RoleKey },
      update: { name: ROLE_LABELS[key] },
      create: { key: key as RoleKey, name: ROLE_LABELS[key] },
    });
    const wanted = new Set(DEFAULT_ROLE_PERMISSIONS[key].map((p) => permId.get(p)!));
    const current = await db.rolePermission.findMany({ where: { roleId: role.id } });
    const currentIds = new Set(current.map((c) => c.permissionId));
    const toAdd = [...wanted].filter((id) => !currentIds.has(id));
    const toRemove = [...currentIds].filter((id) => !wanted.has(id));
    if (toAdd.length) await db.rolePermission.createMany({ data: toAdd.map((permissionId) => ({ roleId: role.id, permissionId })) });
    if (toRemove.length) await db.rolePermission.deleteMany({ where: { roleId: role.id, permissionId: { in: toRemove } } });
    console.log(`role ${key}: ${wanted.size} permissions (+${toAdd.length} −${toRemove.length})`);
  }

  const founderRole = await db.role.findUniqueOrThrow({ where: { key: "FOUNDER" } });
  const existingFounder = await db.user.findFirst({ where: { roleId: founderRole.id } });
  if (existingFounder) {
    console.log(`founder exists: ${existingFounder.email}`);
    return;
  }
  const email = process.env.SEED_FOUNDER_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_FOUNDER_PASSWORD;
  const name = process.env.SEED_FOUNDER_NAME?.trim() || "Founder";
  if (!email || !password) {
    console.warn("No founder account yet. Set SEED_FOUNDER_EMAIL and SEED_FOUNDER_PASSWORD and re-run `npm run db:seed`.");
    return;
  }
  const weak = validatePasswordStrength(password);
  if (weak) throw new Error(`SEED_FOUNDER_PASSWORD rejected: ${weak}`);

  const [firstName, ...rest] = name.split(/\s+/);
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: { email, name, passwordHash: await bcrypt.hash(password, 12), roleId: founderRole.id },
    });
    await tx.employee.create({
      data: {
        userId: user.id,
        firstName: firstName!,
        lastName: rest.join(" "),
        email,
        position: "FOUNDER",
        status: "ACTIVE",
        startDate: new Date(),
      },
    });
    await tx.auditLog.create({ data: { actorId: user.id, action: "system.founder_created", entityType: "User", entityId: user.id } });
  });
  console.log(`founder created: ${email} — change this password after first sign-in.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
