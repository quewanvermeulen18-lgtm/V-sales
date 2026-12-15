import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { db } from "@/lib/db";
import type { RoleKey, DataScope } from "@/lib/rbac/permissions";
import { ROLE_DATA_SCOPE } from "@/lib/rbac/permissions";
import {
  SESSION_COOKIE,
  SESSION_RENEW_THRESHOLD_MS,
  SESSION_TTL_MS,
  generateSessionToken,
  hashSessionToken,
} from "./tokens";

export interface SessionUser {
  id: string;
  sessionId: string;
  email: string;
  name: string;
  role: RoleKey;
  roleName: string;
  scope: DataScope;
  permissions: ReadonlySet<string>;
  clientId: string | null;
  employeeId: string | null;
}

export async function requestMeta() {
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
  return { ip, userAgent: h.get("user-agent")?.slice(0, 300) ?? null };
}

export async function createSession(userId: string) {
  const token = generateSessionToken();
  const { ip, userAgent } = await requestMeta();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.session.create({
    data: { tokenHash: hashSessionToken(token), userId, expiresAt, ipAddress: ip, userAgent },
  });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await db.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
  store.delete(SESSION_COOKIE);
}

/**
 * Resolves the signed-in user from the session cookie. Memoised per request.
 * Returns null for missing, expired or disabled sessions.
 */
export const getSessionUser = cache(async (): Promise<SessionUser | null> => {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token || token.length > 100) return null;

  const session = await db.session.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: {
      user: {
        include: {
          role: { include: { permissions: { include: { permission: true } } } },
          employee: { select: { id: true } },
        },
      },
    },
  });
  if (!session) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now || session.user.status !== "ACTIVE") {
    await db.session.delete({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  // Sliding expiry: renew in the DB; the cookie is refreshed on next login.
  if (session.expiresAt.getTime() - now < SESSION_RENEW_THRESHOLD_MS) {
    await db.session
      .update({ where: { id: session.id }, data: { expiresAt: new Date(now + SESSION_TTL_MS) } })
      .catch(() => {});
  }

  const u = session.user;
  const role = u.role.key as RoleKey;
  return {
    id: u.id,
    sessionId: session.id,
    email: u.email,
    name: u.name,
    role,
    roleName: u.role.name,
    scope: ROLE_DATA_SCOPE[role],
    permissions: new Set(u.role.permissions.map((rp) => rp.permission.key)),
    clientId: u.clientId,
    employeeId: u.employee?.id ?? null,
  };
});
