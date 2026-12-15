import type { RoleKey } from "./permissions";

/**
 * Who may create/manage accounts of which role. Founders manage everyone;
 * administrators manage everyone except founders and other administrators.
 */
export function canAssignRole(actor: RoleKey, target: RoleKey): boolean {
  if (actor === "FOUNDER") return true;
  if (actor === "ADMINISTRATOR") return target !== "FOUNDER" && target !== "ADMINISTRATOR";
  return false;
}
