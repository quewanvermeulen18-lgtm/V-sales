import "server-only";
import { redirect, notFound } from "next/navigation";
import type { Permission } from "@/lib/rbac/permissions";
import { getSessionUser, type SessionUser } from "./session";

export class AuthorizationError extends Error {
  constructor(message = "You do not have permission to perform this action.") {
    super(message);
    this.name = "AuthorizationError";
  }
}

export function can(user: SessionUser | null, permission: Permission): boolean {
  return !!user && user.permissions.has(permission);
}

/** For pages/layouts: redirect to login when signed out. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * For pages: signed-out users go to login; signed-in users without the
 * permission get a 404 so the page's existence is not revealed.
 */
export async function requirePagePermission(...permissions: Permission[]): Promise<SessionUser> {
  const user = await requireUser();
  if (!permissions.every((p) => user.permissions.has(p))) notFound();
  return user;
}

/** For server actions and route handlers: throws instead of redirecting. */
export async function authorize(...permissions: Permission[]): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new AuthorizationError("Not signed in.");
  if (!permissions.every((p) => user.permissions.has(p))) throw new AuthorizationError();
  return user;
}
