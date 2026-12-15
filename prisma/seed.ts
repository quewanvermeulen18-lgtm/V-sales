/**
 * Baseline seed — safe to run repeatedly (idempotent) in every environment.
 *  1. Upserts every permission and role from src/lib/rbac/permissions.ts
 *  2. Syncs role → permission links (adds missing, removes revoked)
 *  3. Ensures the agency owner's account (OWNER_EMAIL below) exists, is a FOUNDER and is active.
 *     Its password comes from the OWNER_PASSWORD env var and is never stored in the repo.
 *  4. Creates the first FOUNDER account from SEED_FOUNDER_* env vars if no founder exists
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
import { OWNER_EMAIL, OWNER_NAME } from "../src/lib/owner";

const db = new PrismaClient();

async function ensureOwner(founderRoleId: string) {
  const existing = await db.user.findUnique({ where: { email: OWNER_EMAIL } });
  const password = process.env.OWNER_PASSWORD;
  if (existing) {
    const data: {
      roleId?: string;
      status?: "ACTIVE";
      clientId?: null;
      passwordHash?: string;
      failedLoginCount?: number;
      lockedUntil?: null;
    } = {};
    if (existing.roleId !== founderRoleId) data.roleId = founderRoleId;
    if (existing.status !== "ACTIVE") data.status = "ACTIVE";
    if (existing.clientId) data.clientId = null;
    // Only resets the password when explicitly asked, so a changed password is never overwritten.
    if (password && process.env.OWNER_PASSWORD_RESET === "true") {
      data.passwordHash = await bcrypt.hash(password, 12);
      data.failedLoginCount = 0;
      data.lockedUntil = null;
    }
    if (Object.keys(data).length) {
      await db.$transaction([
        db.user.update({ where: { id: existing.id }, data }),
        db.auditLog.create({
          data: {
            actorId: existing.id,
            action: "system.owner_ensured",
            entityType: "User",
            entityId: existing.id,
            after: {
              changed: Object.keys(data)
                .filter((k) => k !== "passwordHash")
                .concat(data.passwordHash ? ["password"] : []),
            },
          },
        }),
      ]);
      console.log(`owner account updated: ${OWNER_EMAIL}`);
    } else console.log(`owner account ok: ${OWNER_EMAIL}`);
    return;
  }
  if (!password) {
    console.warn(
      `Owner account ${OWNER_EMAIL} not created yet. Set OWNER_PASSWORD and re-run \`npm run db:seed\`.`,
    );
    return;
  }
  const weak = validatePasswordStrength(password);
  if (weak) throw new Error(`OWNER_PASSWORD rejected: ${weak}`);
  const [firstName, ...rest] = OWNER_NAME.split(/\s+/);
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: OWNER_EMAIL,
        name: OWNER_NAME,
        passwordHash: await bcrypt.hash(password, 12),
        roleId: founderRoleId,
      },
    });
    await tx.employee.create({
      data: {
        userId: user.id,
        firstName: firstName!,
        lastName: rest.join(" "),
        email: OWNER_EMAIL,
        position: "FOUNDER",
        status: "ACTIVE",
        startDate: new Date(),
      },
    });
    await tx.auditLog.create({
      data: {
        actorId: user.id,
        action: "system.owner_created",
        entityType: "User",
        entityId: user.id,
      },
    });
  });
  console.log(`owner account created: ${OWNER_EMAIL}`);
}

async function main() {
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    await db.permission.upsert({
      where: { key },
      update: { description },
      create: { key, description },
    });
  }
  const perms = await db.permission.findMany();
  const permId = new Map(perms.map((p) => [p.key, p.id]));

  for (const key of ROLE_KEYS) {
    const role = await db.role.upsert({
      where: { key: key as RoleKey },
      update: { name: ROLE_LABELS[key] },
      create: { key: key as RoleKey, name: ROLE_LABELS[key] },
    });
    const wanted = new Set(
      DEFAULT_ROLE_PERMISSIONS[key].map((p) => permId.get(p)!),
    );
    const current = await db.rolePermission.findMany({
      where: { roleId: role.id },
    });
    const currentIds = new Set(current.map((c) => c.permissionId));
    const toAdd = [...wanted].filter((id) => !currentIds.has(id));
    const toRemove = [...currentIds].filter((id) => !wanted.has(id));
    if (toAdd.length)
      await db.rolePermission.createMany({
        data: toAdd.map((permissionId) => ({ roleId: role.id, permissionId })),
      });
    if (toRemove.length)
      await db.rolePermission.deleteMany({
        where: { roleId: role.id, permissionId: { in: toRemove } },
      });
    console.log(
      `role ${key}: ${wanted.size} permissions (+${toAdd.length} −${toRemove.length})`,
    );
  }

  const founderRole = await db.role.findUniqueOrThrow({
    where: { key: "FOUNDER" },
  });
  await ensureOwner(founderRole.id);
  const existingFounder = await db.user.findFirst({
    where: { roleId: founderRole.id },
  });
  if (existingFounder) {
    console.log(`founder exists: ${existingFounder.email}`);
    return;
  }
  const email = process.env.SEED_FOUNDER_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_FOUNDER_PASSWORD;
  const name = process.env.SEED_FOUNDER_NAME?.trim() || "Founder";
  if (!email || !password) {
    console.warn(
      "No founder account yet. Set SEED_FOUNDER_EMAIL and SEED_FOUNDER_PASSWORD and re-run `npm run db:seed`.",
    );
    return;
  }
  const weak = validatePasswordStrength(password);
  if (weak) throw new Error(`SEED_FOUNDER_PASSWORD rejected: ${weak}`);

  const [firstName, ...rest] = name.split(/\s+/);
  await db.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        name,
        passwordHash: await bcrypt.hash(password, 12),
        roleId: founderRole.id,
      },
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
    await tx.auditLog.create({
      data: {
        actorId: user.id,
        action: "system.founder_created",
        entityType: "User",
        entityId: user.id,
      },
    });
  });
  console.log(
    `founder created: ${email} — change this password after first sign-in.`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
