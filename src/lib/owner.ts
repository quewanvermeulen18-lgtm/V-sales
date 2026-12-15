/**
 * The agency owner's main account. It is always a Founder (full access) and no
 * other user can disable it. The password is never in the repo: it is set from
 * the OWNER_PASSWORD env var by `npm run db:seed`.
 */
export const OWNER_EMAIL = "quewanvermeulen18@gmail.com";
export const OWNER_NAME = "Quewan Vermeulen";

export function isOwnerEmail(email: string): boolean {
  return email.trim().toLowerCase() === OWNER_EMAIL;
}
